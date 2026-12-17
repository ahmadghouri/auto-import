import { existsSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { extname, resolve } from 'node:path'
import { globSync } from 'tinyglobby'
import { type PathAlias, readPathAliases, resolveImport } from '../core/aliases'
import { loadConfigSync } from '../core/config'
import { AutoImportContext } from '../core/context'
import { detectDefaults } from '../core/detect'
import { type Node, parseFile, type Program } from '../core/parse'
import { SOURCE_EXTENSIONS } from '../core/scan'
import type { ImportEntry, ModuleFormat } from '../core/types'
import { relativeSpecifier, slash } from '../core/utils'

export interface FileEdit {
  file: string
  before: string
  after: string
  /** Names whose import was removed (clean) or added (eject). */
  names: string[]
  /** Names whose import was kept although auto-import provides them, with the reason (clean). */
  kept: string[]
}

export interface RewriteOptions {
  /** Files or globs to look at (relative to the root). Default: every source file. */
  paths?: readonly string[]
  /** Write the changes. Default: only report them. */
  write?: boolean
}

const IGNORE = ['**/node_modules/**', '**/.git/**', '**/dist/**', '**/build/**', '**/out/**', '**/.next/**', '**/.output/**', '**/coverage/**', '**/*.d.ts', '**/*.d.mts', '**/*.d.cts']

export function contextFor(root: string): AutoImportContext {
  const { configFile: _configFile, ...options } = loadConfigSync(root)
  const ctx = new AutoImportContext({ ...options, root, silent: true })
  ctx.refresh({ write: false })
  return ctx
}

/** The source files `clean` and `eject` look at: the given paths, else every file auto-import would transform. */
export function sourceFiles(ctx: AutoImportContext, paths: readonly string[] = []): string[] {
  const exts = SOURCE_EXTENSIONS.join(',')
  const patterns = paths.length
    ? paths.map((p) => {
        const abs = resolve(ctx.root, p)
        if (existsSync(abs) && statSync(abs).isDirectory())
          return `${slash(abs)}/**/*.{${exts}}`
        return slash(abs)
      })
    : [`**/*.{${exts}}`]
  const ignore = [...IGNORE, ...[ctx.dtsFile, ctx.registryFile].filter((f): f is string => !!f)]
  return globSync(patterns, { cwd: ctx.root, absolute: true, ignore, dot: false })
    .map(slash)
    .filter(file => ctx.shouldTransform(file))
    .sort()
}

/* ── Shared helpers ───────────────────────────────────────────────────────── */

/** `./Button` from `src/app.tsx` → the absolute file, as `dirs` entries store it. Only relative specifiers. */
export function resolveRelative(importer: string, spec: string): string | null {
  return resolveImport(importer, spec, [])
}

/**
 * Names used in type positions, ignoring scopes: `'type'` for `: QueryClient` or `extends Base`,
 * `'typeof'` when only used as `typeof Button` (which a global value declaration satisfies).
 */
export function typeReferences(program: Program): Map<string, 'type' | 'typeof'> {
  const names = new Map<string, 'type' | 'typeof'>()
  const leftmost = (n: Node | null | undefined): string | null => {
    while (n && (n.type === 'TSQualifiedName' || n.type === 'MemberExpression'))
      n = n.type === 'TSQualifiedName' ? n.left : n.object
    return n?.type === 'Identifier' ? n.name : null
  }
  const stack: Node[] = [program]
  while (stack.length) {
    const node = stack.pop()!
    let name: string | null = null
    let kind: 'type' | 'typeof' = 'type'
    if (node.type === 'TSTypeReference')
      name = leftmost(node.typeName)
    else if (node.type === 'TSTypeQuery')
      [name, kind] = [leftmost(node.exprName), 'typeof']
    else if (node.type === 'TSExpressionWithTypeArguments' || node.type === 'TSInterfaceHeritage' || node.type === 'TSClassImplements')
      name = leftmost(node.expression)
    if (name && names.get(name) !== 'type')
      names.set(name, kind)
    for (const key in node) {
      if (key === 'loc' || key === 'leadingComments' || key === 'trailingComments' || key === 'innerComments')
        continue
      const value = node[key]
      for (const child of Array.isArray(value) ? value : [value]) {
        if (child && typeof child === 'object' && typeof child.type === 'string')
          stack.push(child)
      }
    }
  }
  return names
}

/** Start of the line `start` is on, and the end of its line break when only whitespace follows `end`. */
function lineRange(code: string, start: number, end: number): [number, number] {
  let s = start
  while (s > 0 && (code[s - 1] === ' ' || code[s - 1] === '\t'))
    s--
  let e = end
  while (e < code.length && (code[e] === ' ' || code[e] === '\t'))
    e++
  if (code[e] === '\r')
    e++
  if (code[e] === '\n')
    return [s === 0 || code[s - 1] === '\n' ? s : start, e + 1]
  return [start, end]
}

/* ── clean ────────────────────────────────────────────────────────────────── */

interface Spec { node: Node, imported: string, local: string, type: boolean }

function importedName(spec: Node): string {
  if (spec.type === 'ImportDefaultSpecifier')
    return 'default'
  if (spec.type === 'ImportNamespaceSpecifier')
    return '*'
  return spec.imported.type === 'Identifier' ? spec.imported.name : spec.imported.value
}

/** The import statement without the specifiers in `drop`, or '' when none is left. */
function rebuildImport(code: string, decl: Node, drop: Set<Node>): string {
  const kept = decl.specifiers.filter((s: Node) => !drop.has(s))
  if (!kept.length)
    return ''
  const def = kept.find((s: Node) => s.type === 'ImportDefaultSpecifier')
  const ns = kept.find((s: Node) => s.type === 'ImportNamespaceSpecifier')
  const named = kept.filter((s: Node) => s.type === 'ImportSpecifier')
  const parts: string[] = []
  if (def)
    parts.push(def.local.name)
  if (ns)
    parts.push(`* as ${ns.local.name}`)
  if (named.length)
    parts.push(`{ ${named.map((s: Node) => code.slice(s.start!, s.end!)).join(', ')} }`)
  const semi = code[decl.end! - 1] === ';' ? ';' : ''
  return `import ${decl.importKind === 'type' ? 'type ' : ''}${parts.join(', ')} from ${code.slice(decl.source.start!, decl.source.end!)}${semi}`
}

/** Does the import specifier `spec` in `file` give exactly what `entry` gives? */
function sameSource(entry: ImportEntry, source: string, file: string, aliases: readonly PathAlias[]): boolean {
  if (!entry.file)
    return entry.from === source
  return resolveImport(file, source, aliases) === entry.from
}

/**
 * Import lines auto-import makes unnecessary, removed from one file.
 * A specifier goes only when auto-import would add the very same import back
 * (same name, same module) — checked by planning the transform on the result.
 */
export function cleanFile(ctx: AutoImportContext, file: string, code: string, aliases: readonly PathAlias[] = readPathAliases(ctx.root)): FileEdit | null {
  const program = parseFile(code, file)
  if (!program)
    return null
  const typeRefs = typeReferences(program)
  const candidates: Spec[] = []
  const decls = new Map<Node, Node>()
  for (const decl of program.body) {
    if (decl.type !== 'ImportDeclaration' || decl.attributes?.length || decl.phase)
      continue
    for (const spec of decl.specifiers) {
      const imported = importedName(spec)
      const local = spec.local.name
      const type = decl.importKind === 'type' || spec.importKind === 'type'
      const entry = ctx.entry(local)
      if (!entry || entry.name !== imported || !sameSource(entry, decl.source.value, file, aliases))
        continue
      if (type !== entry.type)
        continue
      candidates.push({ node: spec, imported, local, type })
      decls.set(spec, decl)
    }
  }
  if (!candidates.length)
    return null

  const kept: string[] = []
  // A value used as a type too: the .d.ts declares it as a value only, so the type would break.
  let drop = candidates.filter((c) => {
    if (!c.type && typeRefs.get(c.local) === 'type') {
      kept.push(`${c.local} (also used as a type)`)
      return false
    }
    return true
  })

  const apply = (remove: Spec[]): string => {
    const dropSet = new Set(remove.map(c => c.node))
    const touched = [...new Set(remove.map(c => decls.get(c.node)!))].sort((a, b) => b.start! - a.start!)
    let out = code
    for (const decl of touched) {
      const text = rebuildImport(code, decl, dropSet)
      const [s, e] = text ? [decl.start!, decl.end!] : lineRange(code, decl.start!, decl.end!)
      out = out.slice(0, s) + text + out.slice(e)
    }
    return out
  }

  // Keep only what the transform really adds back (e.g. not a name used only in `export { X }`).
  for (;;) {
    const values = drop.filter(c => !c.type)
    if (!values.length)
      break
    const after = apply(drop)
    const injected = new Set(ctx.plan(after, file)?.injected ?? [])
    const missing = values.filter(c => !injected.has(c.local))
    if (!missing.length)
      break
    for (const c of missing)
      kept.push(`${c.local} (auto-import would not add it back here)`)
    drop = drop.filter(c => !missing.includes(c))
  }
  if (!drop.length)
    return kept.length ? { file, before: code, after: code, names: [], kept } : null
  return { file, before: code, after: apply(drop), names: drop.map(c => c.local), kept }
}

/* ── eject ────────────────────────────────────────────────────────────────── */

export type ExtensionMode = 'keep' | 'strip' | 'js'

function ejectSpecifier(entry: ImportEntry, importer: string, mode: ExtensionMode): string {
  if (!entry.file)
    return entry.from
  let spec = relativeSpecifier(importer, entry.from)
  const ext = extname(spec)
  if (mode === 'strip') {
    spec = spec.slice(0, -ext.length).replace(/\/index$/, '')
    if (spec === '.' || spec === '..')
      spec += '/'
  }
  else if (mode === 'js') {
    const mapped = { '.ts': '.js', '.tsx': '.js', '.mts': '.mjs', '.cts': '.cjs', '.jsx': '.js' }[ext]
    if (mapped)
      spec = spec.slice(0, -ext.length) + mapped
  }
  return spec
}

/** Readable import lines, one per module, for code that keeps them. */
export function formatImports(values: ImportEntry[], types: ImportEntry[], importer: string, format: ModuleFormat, mode: ExtensionMode): string[] {
  const groups = new Map<string, { values: ImportEntry[], types: ImportEntry[] }>()
  for (const [list, key] of [[values, 'values'], [types, 'types']] as const) {
    for (const e of list) {
      const spec = ejectSpecifier(e, importer, mode)
      const g = groups.get(spec) ?? { values: [], types: [] }
      g[key].push(e)
      groups.set(spec, g)
    }
  }
  const alias = (e: ImportEntry, sep: string): string => (e.name === e.as ? e.as : `${e.name}${sep}${e.as}`)
  const lines: string[] = []
  for (const [spec, g] of [...groups].sort(([a], [b]) => (a < b ? -1 : 1))) {
    const s = `'${spec}'`
    const defaults = g.values.filter(e => e.name === 'default')
    const stars = g.values.filter(e => e.name === '*')
    const named = g.values.filter(e => e.name !== 'default' && e.name !== '*')
    if (format === 'esm') {
      const [first, ...more] = defaults
      const parts = [first?.as, named.length ? `{ ${named.map(e => alias(e, ' as ')).join(', ')} }` : null].filter(Boolean)
      if (parts.length)
        lines.push(`import ${parts.join(', ')} from ${s}`)
      for (const e of more) lines.push(`import ${e.as} from ${s}`)
      for (const e of stars) lines.push(`import * as ${e.as} from ${s}`)
      if (g.types.length)
        lines.push(`import type { ${g.types.map(e => alias(e, ' as ')).join(', ')} } from ${s}`)
      continue
    }
    if (named.length)
      lines.push(`const { ${named.map(e => alias(e, ': ')).join(', ')} } = require(${s})`)
    for (const e of stars) lines.push(`const ${e.as} = require(${s})`)
    for (const e of defaults)
      lines.push(`const ${e.as} = require(${s})${e.file && e.format === 'esm' ? '.default' : ''}`)
  }
  return lines
}

/** Write the imports auto-import adds to one file into the file itself. */
export function ejectFile(ctx: AutoImportContext, file: string, code: string, mode: ExtensionMode): FileEdit | null {
  const plan = ctx.plan(code, file)
  const analysis = ctx.analyze(code, file)
  if (!analysis)
    return null
  const values = (plan?.injected ?? []).map(n => ctx.entry(n)!).filter(Boolean)

  // Types come from the global .d.ts: after an eject they need an import too.
  const types: ImportEntry[] = []
  if (/\.[cm]?tsx?$/.test(file)) {
    const program = parseFile(code, file)
    const injected = new Set(plan?.injected ?? [])
    for (const name of program ? typeReferences(program).keys() : []) {
      const entry = ctx.entry(name)
      if (!entry || analysis.declared.has(name) || injected.has(name) || (entry.file && entry.from === slash(file)))
        continue
      // A value used only as a type (`typeof Button`) is imported as a type.
      types.push(entry.type ? entry : { ...entry, type: true })
    }
  }
  if (!values.length && !types.length)
    return null
  const format = plan?.format ?? (analysis.cjsSyntax && !analysis.esmSyntax ? 'cjs' : 'esm')
  const lines = formatImports(values, format === 'esm' ? types : [], file, format, mode)
  const at = analysis.insertAt
  // On their own lines, so no `;` is needed after a directive like 'use client'.
  const block = at > 0 ? `\n${lines.join('\n')}` : `${lines.join('\n')}\n`
  const after = code.slice(0, at) + block + code.slice(at)
  return { file, before: code, after, names: [...values, ...types].map(e => e.as), kept: [] }
}

/** The extension style that suits the project: Node.js needs real file names, bundlers do not. */
export function defaultExtensionMode(root: string): ExtensionMode {
  const { framework } = detectDefaults(root)
  return framework === 'express' || framework === 'node' ? 'keep' : 'strip'
}

/* ── Running over a project ───────────────────────────────────────────────── */

export function cleanProject(root: string, options: RewriteOptions = {}): FileEdit[] {
  const ctx = contextFor(root)
  const aliases = readPathAliases(ctx.root)
  const edits: FileEdit[] = []
  for (const file of sourceFiles(ctx, options.paths)) {
    const code = readFileSync(file, 'utf8')
    const edit = cleanFile(ctx, file, code, aliases)
    if (!edit)
      continue
    edits.push(edit)
    if (options.write && edit.after !== code)
      writeFileSync(file, edit.after)
  }
  return edits
}

export function ejectProject(root: string, options: RewriteOptions & { extensions?: ExtensionMode } = {}): FileEdit[] {
  const ctx = contextFor(root)
  const mode = options.extensions ?? defaultExtensionMode(root)
  const edits: FileEdit[] = []
  for (const file of sourceFiles(ctx, options.paths)) {
    const code = readFileSync(file, 'utf8')
    const edit = ejectFile(ctx, file, code, mode)
    if (!edit)
      continue
    edits.push(edit)
    if (options.write)
      writeFileSync(file, edit.after)
  }
  return edits
}
