import { existsSync } from 'node:fs'
import { isAbsolute, relative, resolve } from 'node:path'
import { MagicString } from 'magic-string'
import picomatch from 'picomatch'
import { analyze, type Analysis } from './analyze'
import { generateDts, generateEslintGlobals, generateRegistry } from './generate'
import { buildImports } from './inject'
import { resolveImports } from './resolve'
import { DirScanner, dirsToGlobs } from './scan'
import type { ImportEntry, ModuleFormat, Options, TransformResult } from './types'
import { createFilter, slash, stripQuery, writeIfChanged } from './utils'

const SOURCE_RE = /\.(?:[cm]?[jt]sx?)$/
const ALWAYS_EXCLUDE = [/[\\/]node_modules[\\/]/, /[\\/]\.git[\\/]/, /[\\/]\.next[\\/]/, /\.d\.[cm]?ts$/]

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

/** Matches any of `names` as a whole identifier. */
export function namesPattern(names: Iterable<string>): RegExp | null {
  const list = [...names].sort((a, b) => b.length - a.length).map(escapeRegExp)
  return list.length ? new RegExp(`(?<![\\w$])(?:${list.join('|')})(?![\\w$])`) : null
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
  readonly options: Options
  readonly dtsFile: string | null
  readonly registryFile: string | null
  readonly eslintFile: string | null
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
  private pattern: RegExp | null = null
  private signature: string | null = null
  private dirty = true
  private lastRefresh = 0
  private warned = new Set<string>()

  constructor(options: Options = {}) {
    this.options = options
    this.root = slash(resolve(options.root ?? process.cwd()))
    const has = (file: string): boolean => existsSync(resolve(this.root, file))
    // TypeScript project, JS project with editor config, or TypeScript installed (tsconfig may come later).
    const wantsTypes = has('tsconfig.json') || has('jsconfig.json') || has('node_modules/typescript/package.json')
    const isTs = has('tsconfig.json') || has('node_modules/typescript/package.json')
    const base = has('src') ? 'src/' : ''

    this.dtsFile = outputPath(options.dts, wantsTypes, this.root, () => `${base}auto-imports.d.ts`)
    this.registryFile = outputPath(options.registry, false, this.root, () => `${base}auto-imports.registry.${isTs ? 'ts' : 'js'}`)
    this.eslintFile = outputPath(options.eslintGlobals, false, this.root, () => '.eslint-auto-import.json')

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

  /** Rescan if a watcher reported changes, or if the last scan is older than `staleAfter`. */
  refreshIfNeeded(): boolean {
    if (this.dirty || Date.now() - this.lastRefresh > this.staleAfter)
      return this.refresh()
    return false
  }

  /**
   * Rebuild the name table from imports + dirs. Writes the .d.ts / registry / ESLint
   * file when something changed. Returns true when the table changed.
   */
  refresh(): boolean {
    this.dirty = false
    this.lastRefresh = Date.now()
    const scanned = this.scanner?.scan() ?? []
    const ignore = new Set(this.options.ignore ?? [])
    const all = new Map<string, ImportEntry>()

    for (const entry of [...this.custom, ...scanned, ...this.preset]) {
      if (ignore.has(entry.as))
        continue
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
    this.pattern = namesPattern(this.values.keys())
    this.writeFiles()
    return true
  }

  /** Files the last `writeFiles()` actually changed on disk. */
  lastWritten: string[] = []

  /** Write the .d.ts, registry and ESLint globals (only the ones that are enabled and changed). */
  writeFiles(): string[] {
    const written: string[] = []
    const entries = this.entries
    if (this.dtsFile && writeIfChanged(this.dtsFile, generateDts(entries, this.dtsFile)))
      written.push(this.dtsFile)
    if (this.registryFile && writeIfChanged(this.registryFile, generateRegistry(entries, this.registryFile)))
      written.push(this.registryFile)
    if (this.eslintFile && writeIfChanged(this.eslintFile, generateEslintGlobals(entries)))
      written.push(this.eslintFile)
    this.lastWritten = written
    return written
  }

  /**
   * Add the missing imports to one file. Returns null when nothing needs to change.
   * Imports go on the first line (after any hashbang or 'use client'), so line numbers do not move.
   */
  transform(code: string, id: string, options: TransformOptions = {}): TransformResult | null {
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
    if (!this.pattern || !this.pattern.test(code))
      return null

    const file = stripQuery(id)
    const analysis = analyze(code, file)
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

  private warn(message: string): void {
    if (this.options.silent || this.warned.has(message))
      return
    this.warned.add(message)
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
