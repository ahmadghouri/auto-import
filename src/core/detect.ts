import { readFileSync, statSync } from 'node:fs'
import { relative, resolve } from 'node:path'
import { globSync } from 'tinyglobby'
import { type PathAlias, readPathAliases, resolveImport } from './aliases'
import { slash } from './utils'
import type { DirOption, ImportsOption, PresetName } from './types'

export type Framework = 'next' | 'vite' | 'express' | 'webpack' | 'rspack' | 'node' | 'unknown'

export interface Detected {
  framework: Framework
  /** Presets picked from the packages in package.json. */
  imports: PresetName[]
  /** Folders that exist and usually hold auto-importable code. */
  dirs: DirOption[]
}

/** package.json dependency → the preset it turns on. */
const PACKAGE_PRESETS: Array<[pkg: string, preset: PresetName]> = [
  ['react', 'react'],
  ['react-dom', 'react-dom'],
  ['react-router', 'react-router'],
  ['next', 'next'],
  ['express', 'express'],
  ['zustand', 'zustand'],
  ['@tanstack/react-query', '@tanstack/react-query'],
  ['react-hook-form', 'react-hook-form'],
  ['zod', 'zod'],
  ['clsx', 'clsx'],
  ['axios', 'axios'],
  ['date-fns', 'date-fns'],
  ['mongoose', 'mongoose'],
  ['framer-motion', 'framer-motion'],
  ['motion', 'motion'],
  ['vue', 'vue'],
  ['vue-router', 'vue-router'],
  ['pinia', 'pinia'],
  ['svelte', 'svelte'],
]

/** Folders that usually hold code to share. Route folders (app, pages, routes) are left out on purpose. */
const SHARED_FOLDERS = ['components', 'composables', 'hooks', 'utils', 'lib', 'helpers', 'stores', 'store', 'services', 'middleware', 'models', 'controllers']

/** In a server, these folders often export the same names (`login` in a controller and a service). */
const NAMESPACE_FOLDERS = new Set(['services', 'controllers'])

export function readDependencies(root: string): Set<string> {
  try {
    const pkg = JSON.parse(readFileSync(resolve(root, 'package.json'), 'utf8'))
    return new Set([
      ...Object.keys(pkg.dependencies ?? {}),
      ...Object.keys(pkg.devDependencies ?? {}),
      ...Object.keys(pkg.peerDependencies ?? {}),
    ])
  }
  catch {
    return new Set()
  }
}

export function detectFramework(deps: ReadonlySet<string>): Framework {
  if (deps.has('next'))
    return 'next'
  if (deps.has('vite'))
    return 'vite'
  if (deps.has('express'))
    return 'express'
  if (deps.has('webpack'))
    return 'webpack'
  if (deps.has('@rspack/core') || deps.has('@rspack/cli'))
    return 'rspack'
  if (deps.size && !deps.has('react'))
    return 'node'
  return 'unknown'
}

function isDir(path: string): boolean {
  try {
    return statSync(path).isDirectory()
  }
  catch {
    return false
  }
}

/** Never shared code, even when imported a lot: routes, static files, tests. */
const NOT_SHARED = new Set(['app', 'pages', 'routes', 'api', 'assets', 'styles', 'public', 'static', 'test', 'tests', '__tests__', 'e2e', '__mocks__', 'mocks', 'generated'])

const SCAN_LIMIT = 3000
const SPECIFIER_RE = /(?:\bfrom\s*|\bimport\s*\(\s*|\brequire\s*\(\s*|^\s*import\s+)(['"])([^'"\n]+)\1/gm

export interface ImportedFolder {
  /** Relative to the root: `src/features`. */
  path: string
  /** Import statements that point into it from files outside it. */
  imports: number
  /** Files outside it that import from it. */
  files: number
}

const importedCache = new Map<string, ImportedFolder[]>()

/**
 * Which folders your code imports from, found by reading the import lines of your files
 * (relative and tsconfig-alias specifiers such as `@/features/auth`). Only imports from
 * outside a folder count, and only top-level folders (under `src/`, else the root).
 * Most imported first.
 */
export function importedFolders(root: string, aliases: readonly PathAlias[] = readPathAliases(root)): ImportedFolder[] {
  const key = slash(resolve(root))
  const cached = importedCache.get(key)
  if (cached)
    return cached
  const base = isDir(resolve(root, 'src')) ? 'src' : ''
  const files = globSync(`${base || '.'}/**/*.{js,jsx,ts,tsx,mjs,cjs,mts,cts,vue,svelte}`, {
    cwd: root,
    absolute: true,
    ignore: ['**/node_modules/**', '**/.git/**', '**/dist/**', '**/build/**', '**/.next/**', '**/out/**', '**/coverage/**', '**/*.d.ts'],
  }).slice(0, SCAN_LIMIT)

  /** `src/features/auth/x.ts` → `src/features` (null for `src/main.ts` or anything outside). */
  const topFolder = (file: string): string | null => {
    const rel = slash(relative(root, file))
    if (rel.startsWith('../'))
      return null
    const parts = rel.split('/')
    const depth = base ? 2 : 1
    if (base && parts[0] !== base)
      return null
    return parts.length > depth ? parts.slice(0, depth).join('/') : null
  }

  const counts = new Map<string, { imports: number, files: Set<string> }>()
  for (const file of files) {
    let code: string
    try {
      code = readFileSync(file, 'utf8')
    }
    catch {
      continue
    }
    const own = topFolder(file)
    for (const m of code.matchAll(SPECIFIER_RE)) {
      const spec = m[2]!
      if (!spec.startsWith('.') && !aliases.some(a => spec.startsWith(a.prefix)))
        continue
      const target = resolveImport(file, spec, aliases)
      const folder = target && topFolder(target)
      if (!folder || folder === own || NOT_SHARED.has(folder.split('/').pop()!))
        continue
      const c = counts.get(folder) ?? { imports: 0, files: new Set() }
      c.imports++
      c.files.add(file)
      counts.set(folder, c)
    }
  }
  const result = [...counts]
    // Shared code: used by at least two files.
    .filter(([, c]) => c.files.size >= 2)
    .map(([path, c]) => ({ path, imports: c.imports, files: c.files.size }))
    .sort((a, b) => b.imports - a.imports || (a.path < b.path ? -1 : 1))
  importedCache.set(key, result)
  return result
}

/**
 * What `detect: true` fills in for `root`: presets from package.json; the usual shared folders
 * that exist, then the other folders your files import from (see `importedFolders`).
 */
export function detectDefaults(root: string): Detected {
  const deps = readDependencies(root)
  const framework = detectFramework(deps)

  const imports: PresetName[] = PACKAGE_PRESETS.filter(([pkg]) => deps.has(pkg)).map(([, preset]) => preset)
  // A server without a frontend gets the Node.js helpers (join, readFile, …) too.
  const server = framework === 'express' || framework === 'node'
  if (server)
    imports.push('node')

  const dirs: DirOption[] = []
  for (const base of ['src/', '']) {
    for (const folder of SHARED_FOLDERS) {
      const path = `${base}${folder}`
      if (!isDir(resolve(root, path)))
        continue
      dirs.push(server && NAMESPACE_FOLDERS.has(folder) ? { path, namespace: true } : path)
    }
  }
  // Any other folder your code imports from in several files: `features`, `modules`, `shared`, …
  const known = new Set(dirs.map(d => (typeof d === 'string' ? d : d.path)))
  for (const { path } of importedFolders(root)) {
    if (known.has(path))
      continue
    const name = path.split('/').pop()!
    dirs.push(server && NAMESPACE_FOLDERS.has(name) ? { path, namespace: true } : path)
  }
  return { framework, imports, dirs }
}
