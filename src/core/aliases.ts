import { existsSync, readFileSync, statSync } from 'node:fs'
import { dirname, extname, join, resolve } from 'node:path'
import { parseJsonc } from './jsonc'
import { slash } from './utils'

/** One `compilerOptions.paths` entry, e.g. `"@/*": ["./src/*"]`, with absolute targets. */
export interface PathAlias {
  /** `@/` for `@/*`, or the whole key when it has no `*`. */
  prefix: string
  suffix: string
  wildcard: boolean
  targets: string[]
}

const CONFIG_NAMES = ['tsconfig.json', 'jsconfig.json']

function readConfig(file: string): any | null {
  try {
    return parseJsonc(readFileSync(file, 'utf8'))
  }
  catch {
    return null
  }
}

/** `paths` (and the folder they are relative to) of one config, following a relative `extends`. */
function pathsOf(file: string, depth = 0): { paths: Record<string, string[]>, base: string } | null {
  const json = readConfig(file)
  if (!json)
    return null
  const options = json.compilerOptions ?? {}
  if (options.paths) {
    const base = options.baseUrl ? resolve(dirname(file), options.baseUrl) : dirname(file)
    return { paths: options.paths, base }
  }
  const parent = typeof json.extends === 'string' && json.extends.startsWith('.') ? resolve(dirname(file), json.extends) : null
  if (parent && depth < 5)
    return pathsOf(/\.json$/.test(parent) ? parent : `${parent}.json`, depth + 1)
  return null
}

const cache = new Map<string, PathAlias[]>()

/**
 * Path aliases from tsconfig.json / jsconfig.json in `root`, and the configs they reference
 * (Vite keeps them in tsconfig.app.json). The first config that defines a key wins.
 */
export function readPathAliases(root: string): PathAlias[] {
  const key = slash(resolve(root))
  const cached = cache.get(key)
  if (cached)
    return cached
  const files: string[] = []
  for (const name of CONFIG_NAMES) {
    const file = join(root, name)
    if (!existsSync(file))
      continue
    files.push(file)
    for (const ref of readConfig(file)?.references ?? []) {
      const path = resolve(root, String(ref.path ?? ''))
      files.push(/\.json$/.test(path) ? path : join(path, 'tsconfig.json'))
    }
  }
  const seen = new Set<string>()
  const aliases: PathAlias[] = []
  for (const file of files) {
    const found = pathsOf(file)
    if (!found)
      continue
    for (const [pattern, targets] of Object.entries(found.paths)) {
      if (seen.has(pattern) || !Array.isArray(targets))
        continue
      seen.add(pattern)
      const star = pattern.indexOf('*')
      aliases.push({
        prefix: star === -1 ? pattern : pattern.slice(0, star),
        suffix: star === -1 ? '' : pattern.slice(star + 1),
        wildcard: star !== -1,
        targets: targets.map(t => slash(resolve(found.base, t))),
      })
    }
  }
  // Longest prefix first, as TypeScript does.
  aliases.sort((a, b) => b.prefix.length - a.prefix.length)
  cache.set(key, aliases)
  return aliases
}

const EXTENSIONS = ['.ts', '.tsx', '.mts', '.cts', '.js', '.jsx', '.mjs', '.cjs', '.vue', '.svelte']

function isFile(path: string): boolean {
  try {
    return statSync(path).isFile()
  }
  catch {
    return false
  }
}

/** The file a path without (or with a `.js`-style) extension names: `x`, `x.ts`, `x/index.ts`. */
export function resolveFile(base: string): string | null {
  const ext = extname(base)
  const mapped = { '.js': ['.ts', '.tsx'], '.jsx': ['.tsx'], '.mjs': ['.mts'], '.cjs': ['.cts'] }[ext] ?? []
  const candidates = [
    base,
    ...EXTENSIONS.map(e => base + e),
    ...mapped.map(e => base.slice(0, -ext.length) + e),
    ...EXTENSIONS.map(e => join(base, `index${e}`)),
  ]
  const found = candidates.find(isFile)
  return found ? slash(found) : null
}

/**
 * The project file an import specifier names, for relative specifiers (`./Button`) and
 * tsconfig path aliases (`@/components/Button`). Packages and unknown aliases give null.
 */
export function resolveImport(importer: string, spec: string, aliases: readonly PathAlias[]): string | null {
  if (spec.startsWith('./') || spec.startsWith('../'))
    return resolveFile(resolve(dirname(importer), spec))
  for (const alias of aliases) {
    let rest: string
    if (alias.wildcard) {
      if (!spec.startsWith(alias.prefix) || !spec.endsWith(alias.suffix) || spec.length < alias.prefix.length + alias.suffix.length)
        continue
      rest = spec.slice(alias.prefix.length, spec.length - alias.suffix.length)
    }
    else {
      if (spec !== alias.prefix)
        continue
      rest = ''
    }
    for (const target of alias.targets) {
      const found = resolveFile(alias.wildcard ? target.replace('*', rest) : target)
      if (found)
        return found
    }
  }
  return null
}
