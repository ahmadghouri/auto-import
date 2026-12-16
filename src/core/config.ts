import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import type { Options } from './types'

export const CONFIG_FILES: readonly string[] = [
  'auto-import.config.ts',
  'auto-import.config.mts',
  'auto-import.config.js',
  'auto-import.config.mjs',
  'auto-import.config.cjs',
  'auto-import.config.json',
]

/**
 * Options for the Node.js loader and the CLI, from `auto-import.config.*`
 * or the `"auto-import"` field of package.json.
 */
export async function loadConfig(root: string = process.cwd()): Promise<Options & { root: string, configFile: string | null }> {
  for (const name of CONFIG_FILES) {
    const file = resolve(root, name)
    if (!existsSync(file))
      continue
    let options: Options
    if (name.endsWith('.json')) {
      options = JSON.parse(readFileSync(file, 'utf8'))
    }
    else {
      const mod = await import(pathToFileURL(file).href)
      options = mod.default ?? mod
    }
    return { ...options, root: options.root ? resolve(root, options.root) : root, configFile: file }
  }

  const pkgFile = resolve(root, 'package.json')
  if (existsSync(pkgFile)) {
    const field = JSON.parse(readFileSync(pkgFile, 'utf8'))['auto-import'] as Options | undefined
    if (field)
      return { ...field, root: field.root ? resolve(root, field.root) : root, configFile: pkgFile }
  }
  return { root, configFile: null }
}
