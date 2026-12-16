import { readFileSync, statSync } from 'node:fs'
import { basename, dirname, extname } from 'node:path'
import { globSync } from 'tinyglobby'
import { collectPatternNames, type Node, parseFile } from './parse'
import type { DirOption, ImportEntry, ModuleFormat } from './types'
import { isValidIdentifier, slash } from './utils'

export const SOURCE_EXTENSIONS = ['js', 'jsx', 'ts', 'tsx', 'mjs', 'cjs', 'mts', 'cts'] as const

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
const SINGLE_FILE = new RegExp(`\\.(?:${SOURCE_EXTENSIONS.join('|')})$`)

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
      patterns.push(`${dir}/**/*.{${SOURCE_EXTENSIONS.join(',')}}`)
  }
  return { patterns, ignore }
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
 */
export function nameFromFile(file: string): string | null {
  const ext = extname(file)
  let base = basename(file, ext)
  if (base === 'index')
    base = basename(dirname(file))
  const words = base.split(/[^a-z0-9$]+/i).filter(Boolean)
  if (!words.length)
    return null
  const pascal = /x$/.test(ext) || /^[A-Z]/.test(base)
  let name = toCamel(words)
  if (pascal)
    name = name.charAt(0).toUpperCase() + name.slice(1)
  return isValidIdentifier(name) ? name : null
}

interface ScannedExport {
  name: string
  as: string
}

function propertyName(key: Node, computed: boolean): string | null {
  if (computed)
    return null
  if (key.type === 'Identifier')
    return key.name
  if (key.type === 'StringLiteral')
    return key.value
  return null
}

function scanEsm(body: Node[], file: string): ScannedExport[] {
  const out: ScannedExport[] = []
  const typeOnly = new Set<string>()
  for (const node of body) {
    const decl = node.type === 'ExportNamedDeclaration' ? node.declaration : node
    if (decl && (decl.type === 'TSInterfaceDeclaration' || decl.type === 'TSTypeAliasDeclaration'))
      typeOnly.add(decl.id.name)
  }

  const fileName = () => nameFromFile(file)

  for (const node of body) {
    if (node.type === 'ExportNamedDeclaration') {
      // Re-exports (`export … from`) are skipped: scan the original file instead,
      // otherwise every barrel index would duplicate its folder's names.
      if (node.source || node.exportKind === 'type')
        continue
      const decl = node.declaration
      if (decl) {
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
        if (spec.type !== 'ExportSpecifier' || spec.exportKind === 'type')
          continue
        const local = spec.local.name as string
        const exported = spec.exported.type === 'Identifier' ? spec.exported.name : spec.exported.value
        if (typeOnly.has(local))
          continue
        if (exported === 'default') {
          out.push({ name: 'default', as: local })
        }
        else {
          out.push({ name: exported, as: exported })
        }
      }
    }
    else if (node.type === 'ExportDefaultDeclaration') {
      const decl = node.declaration
      if (decl.type === 'TSInterfaceDeclaration' || decl.type === 'TSTypeAliasDeclaration')
        continue
      let as: string | null = null
      if ((decl.type === 'FunctionDeclaration' || decl.type === 'ClassDeclaration') && decl.id)
        as = decl.id.name
      else if (decl.type === 'Identifier')
        as = decl.name
      as ??= fileName()
      if (as)
        out.push({ name: 'default', as })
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
function scanCjs(body: Node[], file: string): ScannedExport[] {
  const out = scanCjsNames(body, file)
  const exportsObject = out.length > 0 && out.every(e => e.name !== 'default')
  const fileName = exportsObject ? nameFromFile(file) : null
  if (fileName)
    out.push({ name: 'default', as: fileName })
  return out
}

function scanCjsNames(body: Node[], file: string): ScannedExport[] {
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
        as ??= nameFromFile(file)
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
 */
export function scanFile(file: string, code: string = readFileSync(file, 'utf8'), namespace = false): ImportEntry[] {
  const program = parseFile(code, file)
  if (!program)
    return []
  const ext = extname(file)
  const esm = ext === '.mjs' || ext === '.mts' || (ext !== '.cjs' && ext !== '.cts' && hasEsmSyntax(program.body))
  const format: ModuleFormat = esm ? 'esm' : 'cjs'
  let found: ScannedExport[]
  if (namespace) {
    // CommonJS: `require()` gives the whole `module.exports`, which is a `default` entry here.
    const as = nameFromFile(file)
    found = as ? [{ name: esm ? '*' : 'default', as }] : []
  }
  else {
    found = esm ? scanEsm(program.body, file) : scanCjs(program.body, file)
  }

  const seen = new Set<string>()
  const entries: ImportEntry[] = []
  for (const { name, as } of found) {
    if (!isValidIdentifier(as) || seen.has(as))
      continue
    seen.add(as)
    entries.push({ as, name, from: slash(file), file: true, type: false, format, origin: slash(file) })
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

  constructor(
    private root: string,
    dirs: readonly DirOption[],
    private ignore: readonly string[] = [],
  ) {
    // `!pattern` entries exclude files from both groups.
    const negations = dirs.filter(d => slash(dirPath(d)).startsWith('!'))
    this.namespaced = [...dirs.filter(d => typeof d !== 'string' && d.namespace), ...negations]
    this.plain = dirs.filter(d => typeof d === 'string' || !d.namespace)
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
          scanned = scanFile(file, undefined, namespace)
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
