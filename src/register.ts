/**
 * Auto-imports for plain Node.js (Express, scripts, servers) without a bundler:
 *
 *   node --import @ahmadghouri/auto-import/register src/server.js
 *
 * Options come from auto-import.config.* or the "auto-import" field in package.json.
 * Works for ES modules and CommonJS, .js and .ts (Node's built-in type stripping).
 */
import { readFileSync } from 'node:fs'
import * as nodeModule from 'node:module'
import { fileURLToPath } from 'node:url'
import { loadConfig } from './core/config'
import { AutoImportContext } from './core/context'
import type { ModuleFormat } from './core/types'
import { slash } from './core/utils'

const FORMATS: Record<string, ModuleFormat> = {
  'module': 'esm',
  'module-typescript': 'esm',
  'commonjs': 'cjs',
  'commonjs-typescript': 'cjs',
}

const { registerHooks } = nodeModule as typeof nodeModule & { registerHooks?: (hooks: object) => unknown }
if (typeof registerHooks !== 'function') {
  throw new TypeError(
    `[auto-import] @ahmadghouri/auto-import/register needs Node.js 22.15 or newer (module.registerHooks). You are running ${process.version}.`,
  )
}

const { configFile: _configFile, ...options } = await loadConfig()
const ctx = new AutoImportContext(options)
ctx.refresh()
const rootPrefix = `${ctx.root.replace(/\/$/, '')}/`

interface LoadResult {
  format?: string | null
  source?: string | ArrayBuffer | ArrayBufferView | null
  shortCircuit?: boolean
}

registerHooks({
  load(url: string, context: object, nextLoad: (url: string, context: object) => LoadResult): LoadResult {
    const result = nextLoad(url, context)
    if (!url.startsWith('file:'))
      return result
    const format = FORMATS[result.format ?? '']
    if (!format)
      return result
    const file = slash(fileURLToPath(url))
    if (!file.startsWith(rootPrefix) || !ctx.shouldTransform(file))
      return result

    let source = result.source
    source ??= readFileSync(file)
    const code = typeof source === 'string'
      ? source
      : Buffer.from(source as Uint8Array).toString('utf8')
    const out = ctx.transform(code, file, { format })
    return out ? { ...result, source: out.code } : result
  },
})
