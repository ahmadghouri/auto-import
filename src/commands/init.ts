import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, relative, resolve } from 'node:path'
import picomatch from 'picomatch'
import { CONFIG_FILES, loadConfigSync } from '../core/config'
import { AutoImportContext } from '../core/context'
import { detectDefaults, type Framework, readDependencies } from '../core/detect'
import { type Node, parseFile, type Program } from '../core/parse'
import type { DirOption } from '../core/types'
import { parseJsonc } from '../core/jsonc'
import { slash } from '../core/utils'

export { parseJsonc }

const PKG = '@ahmadghouri/auto-import'

export interface FileChange {
  file: string
  /** `null` for a new file. */
  before: string | null
  after: string
  what: string
}

export interface InitResult {
  framework: Framework
  changes: FileChange[]
  /** Things init could not do by itself, with the exact snippet to add. */
  manual: string[]
  /** Already set up, nothing to change. */
  skipped: string[]
  /** The command to install the package, when it is not in package.json yet. */
  install: string | null
}

const read = (file: string): string | null => (existsSync(file) ? readFileSync(file, 'utf8') : null)
const firstExisting = (root: string, names: readonly string[]): string | null =>
  names.map(n => join(root, n)).find(f => existsSync(f)) ?? null

function packageType(root: string): 'module' | 'commonjs' {
  try {
    return JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).type === 'module' ? 'module' : 'commonjs'
  }
  catch {
    return 'commonjs'
  }
}

function installCommand(root: string, framework: Framework): string {
  // A Node.js server loads the package at runtime: it must be a regular dependency.
  const dev = framework !== 'express' && framework !== 'node'
  if (existsSync(join(root, 'pnpm-lock.yaml')))
    return `pnpm add ${dev ? '-D ' : ''}${PKG}`
  if (existsSync(join(root, 'yarn.lock')))
    return `yarn add ${dev ? '-D ' : ''}${PKG}`
  if (existsSync(join(root, 'bun.lock')) || existsSync(join(root, 'bun.lockb')))
    return `bun add ${dev ? '-d ' : ''}${PKG}`
  return `npm install ${dev ? '-D ' : ''}${PKG}`
}

/**
 * Where to add an import/require line: after the last import at the top of the file,
 * else at the top but below `// @ts-check` and a hashbang.
 */
function importInsertPoint(code: string, program: Program): number {
  let last: Node | null = null
  for (const stmt of program.body) {
    const isRequire = stmt.type === 'VariableDeclaration'
      && stmt.declarations.some((d: Node) => d.init?.type === 'CallExpression' && d.init.callee?.name === 'require')
    if (stmt.type === 'ImportDeclaration' || isRequire)
      last = stmt
    else break
  }
  if (last) {
    const nl = code.indexOf('\n', last.end!)
    return nl === -1 ? code.length : nl + 1
  }
  let i = 0
  for (const line of code.split('\n')) {
    if (/^#!|^\s*\/\/\s*@ts-(?:check|nocheck)\b/.test(line))
      i += line.length + 1
    else break
  }
  return Math.min(i, code.length)
}

function insertAt(code: string, at: number, text: string): string {
  return code.slice(0, at) + text + code.slice(at)
}

/** Walk every node (iteratively), stopping at the first for which `visit` returns true. */
function find(program: Program, visit: (node: Node) => boolean): Node | null {
  const stack: Node[] = [program]
  while (stack.length) {
    const node = stack.pop()!
    if (visit(node))
      return node
    for (const key in node) {
      if (key === 'loc' || key === 'leadingComments' || key === 'trailingComments')
        continue
      const value = node[key]
      for (const child of Array.isArray(value) ? [...value].reverse() : [value]) {
        if (child && typeof child === 'object' && typeof child.type === 'string')
          stack.push(child)
      }
    }
  }
  return null
}

/* ── next.config ──────────────────────────────────────────────────────────── */

function setupNext(root: string, ts: boolean, result: InitResult): void {
  const file = firstExisting(root, ['next.config.ts', 'next.config.mts', 'next.config.mjs', 'next.config.js', 'next.config.cjs'])
  if (!file) {
    const name = ts ? 'next.config.ts' : 'next.config.mjs'
    result.changes.push({
      file: join(root, name),
      before: null,
      after: `import { withAutoImport } from '${PKG}/next'\n\nexport default withAutoImport()({\n  // your Next.js config\n})\n`,
      what: 'created with withAutoImport()',
    })
    return
  }
  const code = readFileSync(file, 'utf8')
  if (code.includes(PKG)) {
    result.skipped.push(`${relative(root, file)} already uses ${PKG}`)
    return
  }
  const program = parseFile(code, file)
  const manual = `${relative(root, file)}: wrap your config, e.g. \`export default withAutoImport()(nextConfig)\` with \`import { withAutoImport } from '${PKG}/next'\``
  if (!program) {
    result.manual.push(manual)
    return
  }

  const esmDefault = program.body.find(s => s.type === 'ExportDefaultDeclaration')
  const cjsExport = program.body.find(s => s.type === 'ExpressionStatement'
    && s.expression.type === 'AssignmentExpression'
    && s.expression.left.type === 'MemberExpression'
    && s.expression.left.object?.name === 'module'
    && s.expression.left.property?.name === 'exports')
  let target: Node | null = null
  let esm = true
  if (esmDefault && !/Declaration$/.test(esmDefault.declaration.type))
    target = esmDefault.declaration
  else if (cjsExport) {
    target = cjsExport.expression.right
    esm = false
  }
  if (!target) {
    result.manual.push(manual)
    return
  }
  let after = `${code.slice(0, target.start!)}withAutoImport()(${code.slice(target.start!, target.end!)})${code.slice(target.end!)}`
  const line = esm
    ? `import { withAutoImport } from '${PKG}/next'\n`
    : `const { withAutoImport } = require('${PKG}/next')\n`
  after = insertAt(after, importInsertPoint(code, program), line)
  result.changes.push({ file, before: code, after, what: 'wrapped the config in withAutoImport()' })
}

/* ── vite.config ──────────────────────────────────────────────────────────── */

function setupVite(root: string, ts: boolean, result: InitResult): void {
  const file = firstExisting(root, ['vite.config.ts', 'vite.config.mts', 'vite.config.js', 'vite.config.mjs', 'vite.config.cts', 'vite.config.cjs'])
  const snippet = `import AutoImport from '${PKG}/vite'  …  plugins: [AutoImport(), …]`
  if (!file) {
    const name = ts ? 'vite.config.ts' : 'vite.config.mjs'
    result.changes.push({
      file: join(root, name),
      before: null,
      after: `import AutoImport from '${PKG}/vite'\nimport { defineConfig } from 'vite'\n\nexport default defineConfig({\n  plugins: [AutoImport()],\n})\n`,
      what: 'created with the AutoImport() plugin',
    })
    return
  }
  const code = readFileSync(file, 'utf8')
  if (code.includes(PKG)) {
    result.skipped.push(`${relative(root, file)} already uses ${PKG}`)
    return
  }
  const program = parseFile(code, file)
  if (!program) {
    result.manual.push(`${relative(root, file)}: ${snippet}`)
    return
  }
  const isKey = (n: Node, name: string): boolean => n.key?.type === 'Identifier' ? n.key.name === name : n.key?.value === name
  const plugins = find(program, n => n.type === 'ObjectProperty' && !n.computed && isKey(n, 'plugins') && n.value.type === 'ArrayExpression')
  let after: string
  if (plugins) {
    const array = plugins.value
    const open = array.start! + 1
    after = insertAt(code, open, array.elements.length ? 'AutoImport(), ' : 'AutoImport()')
  }
  else {
    // No plugins yet: add them to the exported config object.
    const def = program.body.find(s => s.type === 'ExportDefaultDeclaration')?.declaration
    const obj = def?.type === 'ObjectExpression'
      ? def
      : def?.type === 'CallExpression' && def.arguments[0]?.type === 'ObjectExpression' ? def.arguments[0] : null
    if (!obj) {
      result.manual.push(`${relative(root, file)}: ${snippet}`)
      return
    }
    after = insertAt(code, obj.start! + 1, obj.properties.length ? '\n  plugins: [AutoImport()],' : '\n  plugins: [AutoImport()],\n')
  }
  const cjs = /\.c[jt]s$/.test(file) || (!/\.m[jt]s$/.test(file) && !program.body.some(s => s.type === 'ImportDeclaration' || s.type.startsWith('Export')))
  const line = cjs ? `const AutoImport = require('${PKG}/vite')\n` : `import AutoImport from '${PKG}/vite'\n`
  after = insertAt(after, importInsertPoint(code, program), line)
  result.changes.push({ file, before: code, after, what: 'added the AutoImport() plugin' })
}

/* ── package.json scripts (Node.js / Express) ─────────────────────────────── */

const REGISTER = `--import ${PKG}/register`

function setupNodeScripts(root: string, result: InitResult): void {
  const file = join(root, 'package.json')
  const code = read(file)
  const example = `"dev": "node --watch ${REGISTER} src/server.js"`
  if (!code) {
    result.manual.push(`package.json: start Node.js with ${REGISTER}, e.g. ${example}`)
    return
  }
  const pkg = JSON.parse(code)
  const scripts: Record<string, string> = pkg.scripts ?? {}
  let changed = false
  for (const [name, script] of Object.entries(scripts)) {
    if (script.includes(`${PKG}/register`))
      continue
    // `node file`, `node --watch file`, also after `&&`, `;` or `NODE_ENV=x` (never ts-node or nodemon).
    const next = script.replace(/(^|[\s;&|(])node(?=\s)/g, `$1node ${REGISTER}`)
    if (next !== script) {
      scripts[name] = next
      changed = true
    }
  }
  if (Object.values(scripts).some(s => s.includes(`${PKG}/register`)) && !changed) {
    result.skipped.push(`package.json scripts already use ${PKG}/register`)
    return
  }
  if (!changed) {
    result.manual.push(`package.json: no script starts with \`node\`. Add ${REGISTER} to the command that starts your server, e.g. ${example}`)
    return
  }
  // Keep the file's own indentation.
  const indent = code.match(/^[ \t]+(?=")/m)?.[0] ?? '  '
  result.changes.push({ file, before: code, after: `${JSON.stringify(pkg, null, indent)}\n`, what: `added ${REGISTER} to the node scripts` })
}

/* ── tsconfig include ─────────────────────────────────────────────────────── */

function includeCovers(include: unknown, relPath: string): boolean {
  if (!Array.isArray(include))
    return true // no include: TypeScript takes every file
  return include.some((entry) => {
    if (typeof entry !== 'string')
      return false
    const e = slash(entry).replace(/^\.\//, '').replace(/\/+$/, '')
    const glob = /[*?{[]/.test(e) || /\.[cm]?[jt]sx?$/.test(e) ? e : `${e}/**/*`
    return picomatch(glob, { dot: true })(relPath)
  })
}

export function setupTsconfig(root: string, dtsFile: string | null, result: InitResult): void {
  const main = join(root, 'tsconfig.json')
  if (!dtsFile || !existsSync(main))
    return
  // Vite's templates keep the real `include` in referenced configs (tsconfig.app.json).
  const configs: string[] = [main]
  try {
    for (const ref of parseJsonc(readFileSync(main, 'utf8')).references ?? []) {
      const path = resolve(root, ref.path)
      configs.push(/\.json$/.test(path) ? path : join(path, 'tsconfig.json'))
    }
  }
  catch {
    return
  }

  const candidates: Array<{ file: string, code: string, include: string[] }> = []
  for (const file of configs) {
    const code = read(file)
    if (!code)
      continue
    let json
    try {
      json = parseJsonc(code)
    }
    catch {
      continue
    }
    const rel = slash(relative(dirname(file), dtsFile))
    // A solution-style config (`"files": []` with references) compiles nothing itself.
    const compilesFiles = !(Array.isArray(json.files) && json.files.length === 0 && json.include === undefined)
    if (compilesFiles && includeCovers(json.include, rel))
      return // covered
    if (Array.isArray(json.include))
      candidates.push({ file, code, include: json.include })
  }
  const target = candidates.find(c => c.include.some(i => /^(?:\.\/)?src\b/.test(i))) ?? candidates[0]
  if (!target)
    return
  const rel = slash(relative(dirname(target.file), dtsFile))
  const m = target.code.match(/"include"\s*:\s*\[/)
  if (!m) {
    result.manual.push(`${relative(root, target.file)}: add "${rel}" to "include"`)
    return
  }
  const at = m.index! + m[0].length
  const empty = /^\s*\]/.test(target.code.slice(at))
  result.changes.push({
    file: target.file,
    before: target.code,
    after: insertAt(target.code, at, empty ? `"${rel}"` : `"${rel}", `),
    what: `added ${rel} to "include"`,
  })
}

/* ── auto-import.config ───────────────────────────────────────────────────── */

function dirSource(dir: DirOption): string {
  return typeof dir === 'string' ? `'${dir}'` : `{ path: '${dir.path}', namespace: true }`
}

function setupConfig(root: string, ts: boolean, result: InitResult): void {
  const existing = CONFIG_FILES.map(n => join(root, n)).find(f => existsSync(f))
  let inPackage = false
  try {
    inPackage = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))['auto-import'] !== undefined
  }
  catch {}
  if (existing || inPackage) {
    result.skipped.push(`${existing ? relative(root, existing) : 'package.json "auto-import"'} already configures auto-import`)
    return
  }
  const { imports, dirs } = detectDefaults(root)
  // Always an ES module: .mts/.mjs unless package.json says "type": "module".
  const esmPackage = packageType(root) === 'module'
  const name = `auto-import.config.${ts ? (esmPackage ? 'ts' : 'mts') : (esmPackage ? 'js' : 'mjs')}`
  const list = (items: string[]): string => `[${items.join(', ')}]`
  // Type-only: the config still loads before the package is installed (or from npx).
  const content = [
    ...(ts ? [`import type { Options } from '${PKG}'`, ''] : []),
    '// Everything is optional. Left out, `imports` and `dirs` are detected each time:',
    '// presets from the packages in package.json, folders from the ones that exist.',
    ...(ts ? [] : [`/** @type {import('${PKG}').Options} */`]),
    'export default {',
    `  // imports: ${list(imports.map(i => `'${i}'`))},`,
    `  // dirs: ${list(dirs.map(dirSource))},`,
    `}${ts ? ' satisfies Options' : ''}`,
    '',
  ].join('\n')
  result.changes.push({ file: join(root, name), before: null, after: content, what: 'created (what was detected is in the comments)' })
}

/* ── init ─────────────────────────────────────────────────────────────────── */

export function init(root: string, { dryRun = false }: { dryRun?: boolean } = {}): InitResult {
  const deps = readDependencies(root)
  const { framework } = detectDefaults(root)
  const ts = existsSync(join(root, 'tsconfig.json')) || deps.has('typescript')
  const result: InitResult = { framework, changes: [], manual: [], skipped: [], install: deps.has(PKG) ? null : installCommand(root, framework) }

  setupConfig(root, ts, result)
  switch (framework) {
    case 'next':
      setupNext(root, ts, result)
      break
    case 'vite':
      setupVite(root, ts, result)
      break
    case 'express':
    case 'node':
      setupNodeScripts(root, result)
      break
    case 'webpack':
    case 'rspack':
      result.manual.push(`${framework}.config.js: \`const AutoImport = require('${PKG}/${framework}')\` and add \`AutoImport()\` to \`plugins\``)
      break
    default:
      result.manual.push(`No Vite, Next.js, webpack or Express found in package.json. See the README for your build tool: https://github.com/ahmadghouri/auto-import#setup-for-your-framework`)
  }

  // The .d.ts path depends on the final options; work it out without writing anything yet.
  const { configFile: _c, ...options } = loadConfigSync(root)
  const ctx = new AutoImportContext({ ...options, root, ...(framework === 'next' ? { dts: options.dts ?? true } : {}) })
  setupTsconfig(root, ctx.dtsFile, result)

  if (!dryRun) {
    for (const change of result.changes)
      writeFileSync(change.file, change.after)
    ctx.refresh()
  }
  return result
}
