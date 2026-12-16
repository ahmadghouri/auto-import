import { existsSync, readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { resolve } from 'node:path'
import type { Options } from './types'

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
 * ES modules loaded with `require()` (Node.js 22.12+), `.ts`/`.mts` use Node's type stripping.
 * A config file must not use top-level await.
 */
export function loadConfigSync(root: string = process.cwd()): LoadedConfig {
  for (const name of CONFIG_FILES) {
    const file = resolve(root, name)
    if (!existsSync(file))
      continue
    if (name.endsWith('.json'))
      return withRoot(JSON.parse(readFileSync(file, 'utf8')), root, file)
    const mod = createRequire(file)(file)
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

/** Same as `loadConfigSync`, for callers that prefer a promise. */
export async function loadConfig(root: string = process.cwd()): Promise<LoadedConfig> {
  return loadConfigSync(root)
}
