import { existsSync, readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, resolve } from 'node:path'
import type { Options } from './types'
import { supportsNode } from './utils'

export const CONFIG_FILES: readonly string[] = [
  'auto-import.config.ts',
  'auto-import.config.mts',
  'auto-import.config.js',
  'auto-import.config.mjs',
  'auto-import.config.cjs',
  'auto-import.config.json',
]

export type LoadedConfig = Options & { root: string, configFile: string | null }

function withRoot(options: Options, root: string, configFile: string | null): LoadedConfig {
  return { ...options, root: options.root ? resolve(root, options.root) : root, configFile }
}

/**
 * Options from `auto-import.config.*` or the `"auto-import"` field of package.json.
 *
 * Synchronous, so Babel plugins and loaders can use it too: `.js`/`.mjs` config files are
 * ES modules loaded with `require()`, `.ts`/`.mts` use Node's type stripping (Node.js 22.18+).
 * A config file must not use top-level await.
 */
export function loadConfigSync(root: string = process.cwd()): LoadedConfig {
  for (const name of CONFIG_FILES) {
    const file = resolve(root, name)
    if (!existsSync(file))
      continue
    if (name.endsWith('.json'))
      return withRoot(JSON.parse(readFileSync(file, 'utf8')), root, file)
    let mod
    try {
      mod = createRequire(file)(file)
    }
    catch (error) {
      if (/\.[cm]?ts$/.test(name) && !supportsNode(22, 18)) {
        throw new Error(
          `[auto-import] ${name} needs Node.js 22.18 or newer, which runs .ts files without a flag (you are running ${process.version}). Upgrade Node.js, or rename it to auto-import.config.js.`,
          { cause: error },
        )
      }
      throw new Error(`[auto-import] Could not load ${file}: ${(error as Error).message}`, { cause: error })
    }
    return withRoot(mod?.default ?? mod, root, file)
  }

  const pkgFile = resolve(root, 'package.json')
  if (existsSync(pkgFile)) {
    const field = JSON.parse(readFileSync(pkgFile, 'utf8'))['auto-import'] as Options | undefined
    if (field)
      return withRoot(field, root, pkgFile)
  }
  return { root, configFile: null }
}

function hasConfig(dir: string): boolean {
  if (CONFIG_FILES.some(name => existsSync(resolve(dir, name))))
    return true
  try {
    return JSON.parse(readFileSync(resolve(dir, 'package.json'), 'utf8'))['auto-import'] !== undefined
  }
  catch {
    return false
  }
}

/**
 * The nearest folder, from each start folder upwards, that holds `auto-import.config.*` or a
 * package.json with an `"auto-import"` field. Start folders are tried in order; `null` when
 * none of them has a config above it. Never looks inside or above a `node_modules` folder.
 */
export function findConfigRoot(starts: readonly string[]): string | null {
  for (const start of starts) {
    let dir = resolve(start)
    while (true) {
      if (/[\\/]node_modules(?:[\\/]|$)/.test(dir))
        break
      if (hasConfig(dir))
        return dir
      const parent = dirname(dir)
      if (parent === dir)
        break
      dir = parent
    }
  }
  return null
}

/** Same as `loadConfigSync`, for callers that prefer a promise. */
export async function loadConfig(root: string = process.cwd()): Promise<LoadedConfig> {
  return loadConfigSync(root)
}
