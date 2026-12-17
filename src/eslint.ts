import process from 'node:process'
import { loadConfigSync } from './core/config'
import { AutoImportContext } from './core/context'
import type { Options } from './core/types'

export interface AutoImportEslintConfig {
  name: string
  languageOptions: { globals: Record<string, 'readonly'> }
}

/**
 * The auto-imported names as ESLint globals, so `no-undef` knows them.
 * Reads the same config as the build (`auto-import.config.*`, or what is detected);
 * `options` are merged over it. Writes nothing.
 *
 * ```js
 * // eslint.config.js
 * import autoImport from '@ahmadghouri/auto-import/eslint'
 * export default [autoImport(), ...yourConfigs]
 * ```
 */
export function autoImportGlobals(options: Options = {}): Record<string, 'readonly'> {
  const { configFile: _configFile, ...config } = loadConfigSync(options.root ?? process.cwd())
  const ctx = new AutoImportContext({ ...config, ...options, root: options.root ?? config.root, silent: true })
  ctx.refresh({ write: false })
  const globals: Record<string, 'readonly'> = {}
  for (const entry of ctx.entries) {
    if (!entry.type)
      globals[entry.as] = 'readonly'
  }
  return globals
}

/** A flat-config object: `export default [autoImport(), …]`. */
export default function autoImport(options: Options = {}): AutoImportEslintConfig {
  return { name: 'auto-import/globals', languageOptions: { globals: autoImportGlobals(options) } }
}
