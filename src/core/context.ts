import { createHash } from 'node:crypto'
import { existsSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { isAbsolute, join, relative, resolve } from 'node:path'
import { MagicString } from 'magic-string'
import picomatch from 'picomatch'
import { analyze, type Analysis } from './analyze'
import { generateDts, generateEslintGlobals, generateRegistry } from './generate'
import { SFC_RE, transformSfc } from './sfc'
import { isGlobalName } from './globals'
import { buildImports } from './inject'
import { resolveImports } from './resolve'
import { DirScanner, dirsToGlobs } from './scan'
import { optionsKey } from './serialize'
import { detectDefaults, type Framework } from './detect'
import type { DirOption, ImportEntry, ModuleFormat, Options, PresetName, TransformResult } from './types'
import { createFilter, slash, stripQuery, writeIfChanged } from './utils'

const SOURCE_RE = /\.(?:[cm]?[jt]sx?|vue|svelte)$/
const ALWAYS_EXCLUDE = [/[\\/]node_modules[\\/]/, /[\\/]\.git[\\/]/, /[\\/]\.next[\\/]/, /\.d\.[cm]?ts$/]

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

/** Matches any of `names` as a whole identifier. */
export function namesPattern(names: Iterable<string>): RegExp | null {
  const list = [...names].sort((a, b) => b.length - a.length).map(escapeRegExp)
  // Unicode-aware edges, so `Größe` is not found inside `MaxGröße`.
  return list.length ? new RegExp(`(?<![\\p{ID_Continue}$\\u200C\\u200D])(?:${list.join('|')})(?![\\p{ID_Continue}$\\u200C\\u200D])`, 'u') : null
}

const ANALYSIS_CACHE_SIZE = 500

/**
 * Where the code proper starts: after a BOM, a hashbang, whitespace, comments and directives
 * ('use client', "use strict"). Nothing in that part can reference an import.
 */
export function prologueEnd(code: string): number {
  let i = code.charCodeAt(0) === 0xFEFF ? 1 : 0
  if (code.startsWith('#!', i)) {
    const nl = code.indexOf('\n', i)
    if (nl === -1)
      return code.length
    i = nl + 1
  }
  while (i < code.length) {
    const ch = code[i]!
    if (/\s/.test(ch)) {
      i++
    }
    else if (code.startsWith('//', i)) {
      const nl = code.indexOf('\n', i)
      if (nl === -1)
        return code.length
      i = nl + 1
    }
    else if (code.startsWith('/*', i)) {
      const end = code.indexOf('*/', i + 2)
      if (end === -1)
        return i // unterminated: let the parser report it
      i = end + 2
    }
    else if (ch === '\'' || ch === '"') {
      // A directive: a plain string on its own, then `;`, a line break or the end.
      const close = code.indexOf(ch, i + 1)
      const body = close === -1 ? '' : code.slice(i + 1, close)
      if (close === -1 || /[\\\n\r]/.test(body))
        return i
      const after = code.slice(close + 1).match(/^[ \t]*(?:;|\r?\n|\/\/|\/\*|$)/)
      if (!after)
        return i // `'a' + useState`: an expression, not a directive
      i = close + 1
      if (code[i] === ';')
        i++
    }
    else {
      return i
    }
  }
  return i
}

function entryKey(e: ImportEntry): string {
  return `${e.as}|${e.name}|${e.from}|${e.type ? 't' : 'v'}|${e.format ?? ''}`
}

export function detectFormat(
  file: string,
  analysis: Pick<Analysis, 'esmSyntax' | 'cjsSyntax'>,
  fallback: ModuleFormat = 'esm',
): ModuleFormat {
  if (/\.m[jt]s$/.test(file))
    return 'esm'
  if (/\.c[jt]s$/.test(file))
    return 'cjs'
  if (analysis.esmSyntax)
    return 'esm'
  return analysis.cjsSyntax ? 'cjs' : fallback
}

function outputPath(
  value: string | boolean | undefined,
  enabledByDefault: boolean,
  root: string,
  defaultPath: () => string,
): string | null {
  if (value === false || (value === undefined && !enabledByDefault))
    return null
  const file = typeof value === 'string' ? value : defaultPath()
  return slash(isAbsolute(file) ? file : resolve(root, file))
}

export interface ImportPlan {
  file: string
  format: ModuleFormat
  /** The import/require statements, on one line. */
  statements: string
  insertAt: number
  insertPrefix: string
  injected: string[]
}

export interface TransformOptions {
  /** Module format of the file, when the caller knows it (Node.js loader). Otherwise detected from the code. */
  format?: ModuleFormat
  /**
   * Format for a file with no `import`, `export`, `require` or `module.exports`
   * (often the case once every import is automatic). Default `'esm'`, which bundlers accept.
   */
  defaultFormat?: ModuleFormat
}

export class AutoImportContext {
  readonly root: string
  /** The options in effect: what you passed, plus what `detect` filled in. */
  readonly options: Options
  /** What `detect` filled in (`null` for the parts you set yourself), or `null` when nothing was detected. */
  readonly detected: { framework: Framework, imports: PresetName[] | null, dirs: DirOption[] | null } | null
  readonly dtsFile: string | null
  readonly registryFile: string | null
  readonly eslintFile: string | null
  /**
   * A file that changes exactly when the set of auto-importable names changes: the .d.ts
   * (or the registry / ESLint file), else a small file in the OS temp folder.
   * webpack, Rspack and Turbopack make every transformed module depend on it, so a new
   * component rebuilds the files that use it. Other processes with the same config
   * rescan when they see it change.
   */
  readonly stampFile: string
  /**
   * Rescan `dirs` when the last scan is older than this (ms). Bundler plugins
   * rescan on watcher events instead and leave this at Infinity.
   */
  staleAfter: number = Number.POSITIVE_INFINITY

  private custom: ImportEntry[]
  private preset: ImportEntry[]
  private scanner: DirScanner | null
  private dirMatcher: (file: string) => boolean
  private filter: (id: string) => boolean
  private all = new Map<string, ImportEntry>()
  private values = new Map<string, ImportEntry>()
  /** Every value name, as a global (`g`) regex for `mayNeedImports`. */
  private scanPattern: RegExp | null = null
  private analyses = new Map<string, Analysis | null>()
  private signature: string | null = null
  private dirty = true
  private lastRefresh = 0
  private stampMtime = -1
  private warned = new Set<string>()

  constructor(givenOptions: Options = {}) {
    this.root = slash(resolve(givenOptions.root ?? process.cwd()))
    // Fill in only what was left out: `imports: []` or `dirs: []` keeps that part empty.
    const wantsDetect = givenOptions.detect !== false && (givenOptions.imports === undefined || givenOptions.dirs === undefined)
    const detected = wantsDetect ? detectDefaults(this.root) : null
    this.detected = detected && {
      framework: detected.framework,
      imports: givenOptions.imports === undefined ? detected.imports : null,
      dirs: givenOptions.dirs === undefined ? detected.dirs : null,
    }
    const options: Options = {
      ...givenOptions,
      imports: givenOptions.imports ?? this.detected?.imports ?? undefined,
      dirs: givenOptions.dirs ?? this.detected?.dirs ?? undefined,
    }
    this.options = options
    const has = (file: string): boolean => existsSync(resolve(this.root, file))
    // TypeScript project, JS project with editor config, or TypeScript installed (tsconfig may come later).
    const wantsTypes = has('tsconfig.json') || has('jsconfig.json') || has('node_modules/typescript/package.json')
    const isTs = has('tsconfig.json') || has('node_modules/typescript/package.json')
    const base = has('src') ? 'src/' : ''

    this.dtsFile = outputPath(options.dts, wantsTypes, this.root, () => `${base}auto-imports.d.ts`)
    this.registryFile = outputPath(options.registry, false, this.root, () => `${base}auto-imports.registry.${isTs ? 'ts' : 'js'}`)
    this.eslintFile = outputPath(options.eslintGlobals, false, this.root, () => '.eslint-auto-import.json')
    const configHash = createHash('sha256').update(`${this.root}\n${optionsKey(options)}`).digest('hex').slice(0, 16)
    this.stampFile = this.dtsFile ?? this.registryFile ?? this.eslintFile ?? slash(join(tmpdir(), 'auto-import', `${configHash}.stamp`))

    const { custom, preset } = resolveImports(options.imports)
    this.custom = custom
    this.preset = preset

    const generated = [this.dtsFile, this.registryFile, this.eslintFile].filter((f): f is string => !!f)
    const dirs = options.dirs ?? []
    // Globs are matched against paths relative to the root: the root itself may contain
    // characters that mean something in a glob, like "New folder (5)".
    const toRelative = (file: string): string => slash(relative(this.root, file))
    this.scanner = dirs.length ? new DirScanner(this.root, dirs, generated.map(toRelative)) : null
    const { patterns, ignore } = dirsToGlobs(dirs)
    const isDirFile = picomatch(patterns, { dot: true, ignore })
    this.dirMatcher = (file) => {
      const rel = toRelative(file)
      return !rel.startsWith('../') && !isAbsolute(rel) && isDirFile(rel)
    }

    const userFilter = createFilter(options.include, options.exclude, this.root)
    this.filter = (id) => {
      if (id.startsWith('\0'))
        return false
      const [path, query] = id.split('?', 2) as [string, string | undefined]
      if (query !== undefined && !/^[vt]=/.test(query))
        return false
      if (!SOURCE_RE.test(path) || ALWAYS_EXCLUDE.some(re => re.test(path)))
        return false
      const file = slash(path)
      if (generated.includes(file))
        return false
      return userFilter(file)
    }
  }

  /** Every resolved entry, values and types, sorted by name. */
  get entries(): ImportEntry[] {
    return [...this.all.values()].sort((a, b) => (a.as < b.as ? -1 : 1))
  }

  /** Names that can be injected (types excluded). */
  get valueNames(): Set<string> {
    return new Set(this.values.keys())
  }

  entry(name: string): ImportEntry | undefined {
    return this.all.get(name)
  }

  /** Should this module id go through `transform`? */
  shouldTransform(id: string): boolean {
    return this.filter(id)
  }

  /** Is `file` inside one of the scanned `dirs`? */
  isDirFile(file: string): boolean {
    return this.scanner !== null && this.dirMatcher(file)
  }

  markDirty(): void {
    this.dirty = true
  }

  /**
   * Rescan if a watcher reported changes, if another process rewrote `stampFile`
   * (a new name it found), or if the last scan is older than `staleAfter`.
   */
  refreshIfNeeded(): boolean {
    // A generated file could not be written last time (a Windows lock): try again, at most every 2s.
    if (this.writeFailedAt && Date.now() - this.writeFailedAt > 2000)
      this.writeFiles()
    const mtime = this.stampMtimeOnDisk()
    if (mtime !== this.stampMtime) {
      this.stampMtime = mtime
      this.dirty = true
    }
    if (this.dirty || Date.now() - this.lastRefresh > this.staleAfter)
      return this.refresh()
    return false
  }

  private stampMtimeOnDisk(): number {
    try {
      return statSync(this.stampFile).mtimeMs
    }
    catch {
      return -1
    }
  }

  /**
   * Rebuild the name table from imports + dirs. Writes the .d.ts / registry / ESLint
   * file when something changed. Returns true when the table changed.
   * `write: false` only builds the table (the ESLint helper, `doctor`).
   */
  refresh({ write = true }: { write?: boolean } = {}): boolean {
    this.dirty = false
    this.lastRefresh = Date.now()
    const scanned = this.scanner?.scan() ?? []
    const ignore = new Set(this.options.ignore ?? [])
    const all = new Map<string, ImportEntry>()

    for (const entry of [...this.custom, ...scanned, ...this.preset]) {
      if (ignore.has(entry.as))
        continue
      // Your own `imports` map may shadow a global on purpose; a file in `dirs` never does.
      if (entry.file && isGlobalName(entry.as)) {
        this.warn(`"${entry.as}" from ${entry.origin} is not auto-imported: it would replace the global ${entry.as} in every file. Rename the export, or import it by hand.`)
        continue
      }
      const existing = all.get(entry.as)
      if (!existing) {
        all.set(entry.as, entry)
        continue
      }
      if (existing.from !== entry.from || existing.name !== entry.name)
        this.warn(`"${entry.as}" from ${entry.origin} is ignored: ${existing.origin} already provides it. Rename one, or list it in \`ignore\`.`)
    }

    const signature = [...all.values()].map(entryKey).sort().join('\n')
    if (signature === this.signature)
      return false

    this.signature = signature
    this.all = all
    this.values = new Map([...all].filter(([, e]) => !e.type))
    const pattern = namesPattern(this.values.keys())
    this.scanPattern = pattern && new RegExp(pattern.source, 'gu')
    if (write)
      this.writeFiles()
    return true
  }

  /** Files the last `writeFiles()` actually changed on disk. */
  lastWritten: string[] = []
  private writeFailedAt = 0

  /** Write the .d.ts, registry and ESLint globals (only the ones that are enabled and changed). */
  writeFiles(): string[] {
    this.writeFailedAt = 0
    const written: string[] = []
    const entries = this.entries
    // A read-only file system (a production container, say) must not stop the build or the server:
    // the files are only for editors and linters, so warn and go on.
    const write = (file: string | null, content: () => string): void => {
      if (!file)
        return
      try {
        if (writeIfChanged(file, content()))
          written.push(file)
      }
      catch (error) {
        this.writeFailedAt = Date.now()
        this.warn(`Could not write ${file}: ${(error as Error).message}`)
      }
    }
    write(this.dtsFile, () => generateDts(entries, this.dtsFile!))
    write(this.registryFile, () => generateRegistry(entries, this.registryFile!))
    write(this.eslintFile, () => generateEslintGlobals(entries))
    // No generated file to use as the stamp: keep a separate one up to date (not reported in `written`).
    if (![this.dtsFile, this.registryFile, this.eslintFile].includes(this.stampFile)) {
      try {
        writeIfChanged(this.stampFile, `${createHash('sha256').update(this.signature ?? '').digest('hex')}\n`)
      }
      catch {}
    }
    this.stampMtime = this.stampMtimeOnDisk()
    this.lastWritten = written
    return written
  }

  /**
   * Add the missing imports to one file. Returns null when nothing needs to change.
   * Imports go on the first line (after any hashbang or 'use client'), so line numbers do not move.
   */
  transform(code: string, id: string, options: TransformOptions = {}): TransformResult | null {
    if (SFC_RE.test(stripQuery(id))) {
      if (this.signature === null)
        this.refresh()
      return this.mayNeedImports(code) ? transformSfc(this, code, stripQuery(id)) : null
    }
    const plan = this.plan(code, id, options)
    if (!plan)
      return null
    const s = new MagicString(code)
    s.appendLeft(plan.insertAt, plan.insertPrefix + plan.statements)
    return {
      code: s.toString(),
      map: s.generateMap({ source: plan.file, includeContent: true, hires: 'boundary' }),
      injected: plan.injected,
    }
  }

  /**
   * Work out which imports a file is missing, without changing the code.
   * Used by `transform`, and by the Babel plugin, which inserts the statements as AST nodes.
   */
  plan(code: string, id: string, options: TransformOptions = {}): ImportPlan | null {
    if (this.signature === null)
      this.refresh()
    if (!this.mayNeedImports(code))
      return null

    const file = stripQuery(id)
    const analysis = this.analyzeCached(code, file)
    if (!analysis)
      return null

    const importer = isAbsolute(file) ? slash(file) : null
    const missing: ImportEntry[] = []
    for (const name of analysis.referenced) {
      if (analysis.declared.has(name))
        continue
      const entry = this.values.get(name)
      if (!entry || (entry.file && entry.from === importer))
        continue
      missing.push(entry)
    }
    if (!missing.length)
      return null

    missing.sort((a, b) => (a.as < b.as ? -1 : 1))
    const format = options.format ?? detectFormat(file, analysis, options.defaultFormat)
    return {
      file,
      format,
      statements: buildImports(missing, importer, format),
      insertAt: analysis.insertAt,
      insertPrefix: analysis.insertPrefix,
      injected: missing.map(e => e.as),
    }
  }

  /**
   * A cheap text check before the full parse: could this file use one of the names as a value?
   * It only rules out what is certain, so it never skips a file that needs an import:
   * - the start of the file: a hashbang, comments, and directives such as 'use client';
   * - a name right after a single `.` on the same line, like `list.join()` or `promise.then`,
   *   which is a property (but `...name` is a spread, so it counts).
   * Matches inside strings and comments further down still count: telling those apart from
   * JSX text and regular expressions would need the parser.
   */
  mayNeedImports(code: string): boolean {
    if (this.signature === null)
      this.refresh()
    const pattern = this.scanPattern
    if (!pattern)
      return false
    pattern.lastIndex = prologueEnd(code)
    for (let m = pattern.exec(code); m; m = pattern.exec(code)) {
      // Only on the same line: in `// see the docs.\nuseState()` the dot belongs to a comment.
      let i = m.index - 1
      while (i >= 0 && (code[i] === ' ' || code[i] === '\t'))
        i--
      const isProperty = code[i] === '.' && !(code[i - 1] === '.' && code[i - 2] === '.')
      if (!isProperty)
        return true
    }
    return false
  }

  /** Bundlers often transform the same file twice (client and server, client and SSR): parse it once. */
  /** Parse and analyse a file (cached by content). */
  analyze(code: string, file: string): Analysis | null {
    return this.analyzeCached(code, file)
  }

  private analyzeCached(code: string, file: string): Analysis | null {
    const key = `${file}\0${createHash('sha1').update(code).digest('base64')}`
    if (this.analyses.has(key)) {
      const hit = this.analyses.get(key)!
      // Move to the end: the oldest entries are dropped first.
      this.analyses.delete(key)
      this.analyses.set(key, hit)
      return hit
    }
    const analysis = analyze(code, file)
    this.analyses.set(key, analysis)
    if (this.analyses.size > ANALYSIS_CACHE_SIZE)
      this.analyses.delete(this.analyses.keys().next().value!)
    return analysis
  }

  /** Every warning so far (conflicts, skipped names, failed writes), also when `silent`. */
  get diagnostics(): string[] {
    return [...this.warned]
  }

  private warn(message: string): void {
    if (this.warned.has(message))
      return
    this.warned.add(message)
    if (!this.options.silent)
      console.warn(`[auto-import] ${message}`)
  }
}

/** Names whose entry was added, removed or now points somewhere else. */
export function changedNames(before: Map<string, ImportEntry>, after: Map<string, ImportEntry>): string[] {
  const names = new Set([...before.keys(), ...after.keys()])
  return [...names].filter((n) => {
    const a = before.get(n)
    const b = after.get(n)
    return !a || !b || entryKey(a) !== entryKey(b)
  })
}

export function snapshot(ctx: AutoImportContext): Map<string, ImportEntry> {
  return new Map(ctx.entries.filter(e => !e.type).map(e => [e.as, e]))
}
