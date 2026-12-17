/**
 * Auto-imports for plain Node.js (Express, scripts, servers) without a bundler:
 *
 *   node --import @ahmadghouri/auto-import/register src/server.js
 *
 * Options come from auto-import.config.* or the "auto-import" field in package.json, found in
 * the folder of the script you run or above it, else in the current folder or above it.
 * Works for ES modules and CommonJS, .js and .ts (Node's built-in type stripping).
 */
import { readFileSync } from 'node:fs'
import * as nodeModule from 'node:module'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { findConfigRoot, loadConfig } from './core/config'
import { AutoImportContext } from './core/context'
import type { ModuleFormat } from './core/types'
import { slash, supportsNode } from './core/utils'

const FORMATS: Record<string, ModuleFormat> = {
  'module': 'esm',
  'module-typescript': 'esm',
  'commonjs': 'cjs',
  'commonjs-typescript': 'cjs',
}

const { registerHooks } = nodeModule as typeof nodeModule & { registerHooks?: (hooks: object) => unknown }
if (typeof registerHooks !== 'function' || !supportsNode(22, 18)) {
  throw new TypeError(
    `[auto-import] @ahmadghouri/auto-import/register needs Node.js 22.18 or newer. You are running ${process.version}.`,
  )
}

// The config next to the script being run wins, so `node --import … apps/api/src/server.ts`
// from a monorepo root finds apps/api/auto-import.config.*. Then the current folder and its parents.
const entry = process.argv[1]
const configRoot = findConfigRoot([...(entry ? [dirname(resolve(entry))] : []), process.cwd()])
const { configFile: _configFile, ...options } = await loadConfig(configRoot ?? process.cwd())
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
    // A file with neither import/export nor require/module.exports is CommonJS to Node only by
    // default. Give it `import` and load it as an ES module: requiring an ES module from such
    // a file through loader hooks crashes Node 22.18 (fixed in later versions).
    if (format === 'cjs') {
      const analysis = ctx.analyze(code, file)
      if (analysis && !analysis.cjsSyntax && !analysis.esmSyntax) {
        const out = ctx.transform(code, file, { format: 'esm' })
        return out ? { ...result, format: result.format!.replace('commonjs', 'module'), source: out.code } : result
      }
    }
    const out = ctx.transform(code, file, { format })
    return out ? { ...result, source: out.code } : result
  },
})
