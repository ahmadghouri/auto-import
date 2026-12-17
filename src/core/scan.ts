import { readFileSync, statSync } from 'node:fs'
import { basename, dirname, extname, resolve } from 'node:path'
import { globSync } from 'tinyglobby'
import { collectPatternNames, type Node, parseFile } from './parse'
import type { DirOption, ImportEntry, ModuleFormat } from './types'
import { isValidIdentifier, slash } from './utils'

export const SOURCE_EXTENSIONS = ['js', 'jsx', 'ts', 'tsx', 'mjs', 'cjs', 'mts', 'cts'] as const
/** Single-file components: each one is a component named after its file. */
export const COMPONENT_EXTENSIONS = ['vue', 'svelte'] as const
const SCANNED_EXTENSIONS = [...SOURCE_EXTENSIONS, ...COMPONENT_EXTENSIONS]

const DEFAULT_IGNORE = [
  '**/node_modules/**',
  '**/*.d.ts',
  '**/*.d.mts',
  '**/*.d.cts',
  '**/*.{test,spec,stories}.*',
  '**/__tests__/**',
]

const GLOB_MAGIC = /[*?{}[\]!]/
/** `src/app.js`: one file, not a folder. */
const SINGLE_FILE = new RegExp(`\\.(?:${SCANNED_EXTENSIONS.join('|')})$`)

function dirPath(dir: DirOption): string {
  return typeof dir === 'string' ? dir : dir.path
}

/** Turn `dirs` into glob patterns: a plain folder becomes `folder/**\/*.{js,ts,…}`. */
export function dirsToGlobs(dirs: readonly DirOption[]): { patterns: string[], ignore: string[] } {
  const patterns: string[] = []
  const ignore: string[] = []
  for (const entry of dirs) {
    const dir = slash(dirPath(entry)).replace(/\/+$/, '').replace(/^\.\//, '')
    if (dir.startsWith('!'))
      ignore.push(dir.slice(1))
    else if (GLOB_MAGIC.test(dir) || SINGLE_FILE.test(dir))
      patterns.push(dir)
    else
      patterns.push(`${dir}/**/*.{${SCANNED_EXTENSIONS.join(',')}}`)
  }
  return { patterns, ignore }
}

/**
 * The fixed folder behind each `dirs` pattern: `src/components` → `<root>/src/components`,
 * `src/features/*\/hooks/*.ts` → `<root>/src/features`, `src/app.js` → `<root>/src`.
 */
export function dirBases(root: string, dirs: readonly DirOption[]): string[] {
  return [...new Set(dirsToGlobs(dirs).patterns.map((p) => {
    const fixed = p.split('/').filter((_part, i, parts) => !parts.slice(0, i + 1).some(s => /[*?{}[\]]/.test(s)))
    // A single file (`src/app.js`): its folder.
    if (fixed.length && SINGLE_FILE.test(fixed[fixed.length - 1]!))
      fixed.pop()
    return slash(resolve(root, fixed.join('/') || '.'))
  }))]
}

export function listFiles(root: string, dirs: readonly DirOption[], extraIgnore: readonly string[] = []): string[] {
  const { patterns, ignore } = dirsToGlobs(dirs)
  if (!patterns.length)
    return []
  return globSync(patterns, {
    cwd: root,
    absolute: true,
    onlyFiles: true,
    ignore: [...DEFAULT_IGNORE, ...ignore, ...extraIgnore],
  }).map(slash).sort()
}

function toCamel(words: string[]): string {
  return words
    .map((w, i) => (i === 0 ? w.charAt(0).toLowerCase() : w.charAt(0).toUpperCase()) + w.slice(1))
    .join('')
}

/**
 * Name for an anonymous default export, from its file name:
 * `Button.tsx` → `Button`, `user-card.tsx` → `UserCard`, `user.service.ts` → `userService`,
 * `Card/index.tsx` → `Card`.
 *
 * With `folderName: false`, an `index` file gets no name: it sits right in a `dirs` folder
 * (`src/index.ts` with `dirs: ['src']`), whose name (`src`, `utils`) says nothing about the export.
 */
export function nameFromFile(file: string, folderName = true): string | null {
  const ext = extname(file)
  let base = basename(file, ext)
  if (base === 'index') {
    if (!folderName)
      return null
    base = basename(dirname(file))
  }
  const words = base.split(/[^\p{L}\p{N}$]+/u).filter(Boolean)
  if (!words.length)
    return null
  const pascal = /x$|^\.(?:vue|svelte)$/.test(ext) || /^\p{Lu}/u.test(base)
  let name = toCamel(words)
  if (pascal)
    name = name.charAt(0).toUpperCase() + name.slice(1)
  return isValidIdentifier(name) ? name : null
}

interface ScannedExport {
  name: string
  as: string
  /** An interface or type alias: goes into the .d.ts, never into your code. */
  type?: boolean
}

const TYPE_DECLARATIONS = new Set(['TSInterfaceDeclaration', 'TSTypeAliasDeclaration'])

function propertyName(key: Node, computed: boolean): string | null {
  if (computed)
    return null
  if (key.type === 'Identifier')
    return key.name
  if (key.type === 'StringLiteral')
    return key.value
  return null
}

function scanEsm(body: Node[], file: string, folderName: boolean): ScannedExport[] {
  const out: ScannedExport[] = []
  const typeOnly = new Set<string>()
  for (const node of body) {
    const decl = node.type === 'ExportNamedDeclaration' ? node.declaration : node
    if (decl && TYPE_DECLARATIONS.has(decl.type))
      typeOnly.add(decl.id.name)
  }

  const fileName = () => nameFromFile(file, folderName)

  for (const node of body) {
    if (node.type === 'ExportNamedDeclaration') {
      // Re-exports (`export … from`) are skipped: scan the original file instead,
      // otherwise every barrel index would duplicate its folder's names.
      if (node.source)
        continue
      const decl = node.declaration
      if (decl) {
        if (TYPE_DECLARATIONS.has(decl.type)) {
          out.push({ name: decl.id.name, as: decl.id.name, type: true })
          continue
        }
        if (decl.declare)
          continue
        if (decl.type === 'VariableDeclaration') {
          const names = new Set<string>()
          for (const d of decl.declarations)
            collectPatternNames(d.id, names)
          for (const n of names)
            out.push({ name: n, as: n })
        }
        else if (['FunctionDeclaration', 'ClassDeclaration', 'TSEnumDeclaration', 'TSModuleDeclaration'].includes(decl.type)) {
          if (decl.id?.type === 'Identifier')
            out.push({ name: decl.id.name, as: decl.id.name })
        }
        continue
      }
      for (const spec of node.specifiers ?? []) {
        if (spec.type !== 'ExportSpecifier')
          continue
        const local = spec.local.name as string
        const exported = spec.exported.type === 'Identifier' ? spec.exported.name : spec.exported.value
        // `export type { T }`, `export { type T }`, or `export { T }` where T is an interface or type alias.
        const type = node.exportKind === 'type' || spec.exportKind === 'type' || typeOnly.has(local)
        if (exported === 'default')
          out.push({ name: 'default', as: local, type })
        else
          out.push({ name: exported, as: exported, type })
      }
    }
    else if (node.type === 'ExportDefaultDeclaration') {
      const decl = node.declaration
      if (TYPE_DECLARATIONS.has(decl.type)) {
        out.push({ name: 'default', as: decl.id.name, type: true })
        continue
      }
      let as: string | null = null
      if ((decl.type === 'FunctionDeclaration' || decl.type === 'ClassDeclaration') && decl.id)
        as = decl.id.name
      else if (decl.type === 'Identifier')
        as = decl.name
      as ??= fileName()
      if (as)
        out.push({ name: 'default', as, type: decl.type === 'Identifier' && typeOnly.has(decl.name) })
    }
    else if (node.type === 'TSExportAssignment') {
      const as = node.expression.type === 'Identifier' ? node.expression.name : fileName()
      if (as)
        out.push({ name: 'default', as })
    }
  }
  return out
}

function isModuleExports(node: Node): boolean {
  return node.type === 'MemberExpression'
    && node.object.type === 'Identifier' && node.object.name === 'module'
    && propertyName(node.property, node.computed) === 'exports'
}

/**
 * CommonJS: `module.exports = …`, `module.exports.x = …`, `exports.x = …`.
 *
 * When a file exports an object of names, the whole object is also available under
 * the file's name, for the common `const sessionService = require('./session.service')`
 * style: `sessionService.revoke()` works as well as plain `revoke()`.
 */
function scanCjs(body: Node[], file: string, folderName: boolean): ScannedExport[] {
  const out = scanCjsNames(body, file, folderName)
  const exportsObject = out.length > 0 && out.every(e => e.name !== 'default')
  const fileName = exportsObject ? nameFromFile(file, folderName) : null
  if (fileName)
    out.push({ name: 'default', as: fileName })
  return out
}

function scanCjsNames(body: Node[], file: string, folderName: boolean): ScannedExport[] {
  const out: ScannedExport[] = []
  for (const stmt of body) {
    if (stmt.type !== 'ExpressionStatement' || stmt.expression.type !== 'AssignmentExpression')
      continue
    const { left, right } = stmt.expression
    if (left.type !== 'MemberExpression')
      continue

    if (isModuleExports(left)) {
      if (right.type === 'ObjectExpression') {
        for (const prop of right.properties) {
          if (prop.type !== 'ObjectProperty' && prop.type !== 'ObjectMethod')
            continue
          const name = propertyName(prop.key, prop.computed)
          if (name)
            out.push({ name, as: name })
        }
      }
      else {
        let as: string | null = null
        if (right.type === 'Identifier')
          as = right.name
        else if ((right.type === 'FunctionExpression' || right.type === 'ClassExpression') && right.id)
          as = right.id.name
        as ??= nameFromFile(file, folderName)
        if (as)
          out.push({ name: 'default', as })
      }
      continue
    }

    const target = left.object
    const isExportsObject = (target.type === 'Identifier' && target.name === 'exports') || isModuleExports(target)
    const name = propertyName(left.property, left.computed)
    if (isExportsObject && name && name !== '__esModule')
      out.push({ name, as: name })
  }
  return out
}

function hasEsmSyntax(body: Node[]): boolean {
  return body.some(n => n.type === 'ImportDeclaration'
    || n.type === 'ExportNamedDeclaration'
    || n.type === 'ExportDefaultDeclaration'
    || n.type === 'ExportAllDeclaration'
    || n.type === 'TSExportAssignment')
}

/**
 * Read one project file and return what it exports as auto-import entries.
 * With `namespace`, the whole file is one entry named after the file.
 * With `folderName: false`, an `index` file is not named after its folder (see `nameFromFile`).
 */
export function scanFile(file: string, code?: string, namespace = false, folderName = true): ImportEntry[] {
  // A .vue or .svelte file is one component: its default export, named after the file.
  if (/\.(?:vue|svelte)$/.test(file)) {
    const as = nameFromFile(file, folderName)
    return as ? [{ as, name: 'default', from: slash(file), file: true, type: false, format: 'esm', origin: slash(file) }] : []
  }
  code ??= readFileSync(file, 'utf8')
  const program = parseFile(code, file)
  if (!program)
    return []
  const ext = extname(file)
  const esm = ext === '.mjs' || ext === '.mts' || (ext !== '.cjs' && ext !== '.cts' && hasEsmSyntax(program.body))
  const format: ModuleFormat = esm ? 'esm' : 'cjs'
  let found: ScannedExport[]
  if (namespace) {
    // CommonJS: `require()` gives the whole `module.exports`, which is a `default` entry here.
    const as = nameFromFile(file, folderName)
    found = as ? [{ name: esm ? '*' : 'default', as }] : []
  }
  else {
    found = esm ? scanEsm(program.body, file, folderName) : scanCjs(program.body, file, folderName)
  }

  // Values first: when a value and a type share a name (`export const Foo` + `export type Foo`), keep the value.
  const ordered = [...found.filter(e => !e.type), ...found.filter(e => e.type)]
  const seen = new Set<string>()
  const entries: ImportEntry[] = []
  for (const { name, as, type = false } of ordered) {
    if (!isValidIdentifier(as) || seen.has(as))
      continue
    seen.add(as)
    entries.push({ as, name, from: slash(file), file: true, type, format, origin: slash(file) })
  }
  return entries
}

interface CacheItem {
  mtimeMs: number
  size: number
  namespace: boolean
  entries: ImportEntry[]
}

/** Scans `dirs` and re-reads only files whose size or modification time changed. */
export class DirScanner {
  private cache = new Map<string, CacheItem>()
  private plain: DirOption[]
  private namespaced: DirOption[]
  /** Folders named in `dirs`: an `index` file right inside one is not named after it. */
  private bases: Set<string>

  constructor(
    private root: string,
    dirs: readonly DirOption[],
    private ignore: readonly string[] = [],
  ) {
    // `!pattern` entries exclude files from both groups.
    const negations = dirs.filter(d => slash(dirPath(d)).startsWith('!'))
    this.namespaced = [...dirs.filter(d => typeof d !== 'string' && d.namespace), ...negations]
    this.plain = dirs.filter(d => typeof d === 'string' || !d.namespace)
    this.bases = new Set(dirBases(root, dirs))
  }

  scan(): ImportEntry[] {
    const namespaced = new Set(listFiles(this.root, this.namespaced, this.ignore))
    const files = [...new Set([...listFiles(this.root, this.plain, this.ignore), ...namespaced])].sort()
    const next = new Map<string, CacheItem>()
    const entries: ImportEntry[] = []
    for (const file of files) {
      let stat
      try {
        stat = statSync(file)
      }
      catch {
        continue
      }
      const namespace = namespaced.has(file)
      let item = this.cache.get(file)
      if (!item || item.mtimeMs !== stat.mtimeMs || item.size !== stat.size || item.namespace !== namespace) {
        let scanned: ImportEntry[] = []
        try {
          scanned = scanFile(file, undefined, namespace, !this.bases.has(slash(dirname(file))))
        }
        catch {}
        item = { mtimeMs: stat.mtimeMs, size: stat.size, namespace, entries: scanned }
      }
      next.set(file, item)
      entries.push(...item.entries)
    }
    this.cache = next
    return entries
  }
}
