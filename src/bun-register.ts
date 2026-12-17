/**
 * Auto-imports for the Bun runtime (`bun run`, `bun --watch`, `bun test`), without a bundler:
 *
 *   # bunfig.toml
 *   preload = ["@ahmadghouri/auto-import/bun-register"]
 *
 * or `bun --preload @ahmadghouri/auto-import/bun-register src/server.ts`.
 * Options come from auto-import.config.* or package.json, found like the Node.js loader does.
 */
import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { findConfigRoot, loadConfigSync } from './core/config'
import { AutoImportContext } from './core/context'
import { buildImports } from './core/inject'
import { scanFile } from './core/scan'
import { slash } from './core/utils'

interface BunLike {
  plugin: (plugin: { name: string, setup: (build: any) => void }) => void
}

const Bun = (globalThis as { Bun?: BunLike }).Bun
if (!Bun)
  throw new TypeError('[auto-import] @ahmadghouri/auto-import/bun-register runs in Bun only. For Node.js, use --import @ahmadghouri/auto-import/register.')

const entry = process.argv[1]
const configRoot = findConfigRoot([...(entry ? [dirname(resolve(entry))] : []), process.cwd()])
const { configFile: _configFile, ...options } = loadConfigSync(configRoot ?? process.cwd())
const ctx = new AutoImportContext(options)
ctx.refresh()

const LOADERS: Record<string, string> = { js: 'js', mjs: 'js', cjs: 'js', jsx: 'jsx', ts: 'ts', mts: 'ts', cts: 'ts', tsx: 'tsx' }
const NATIVE = '?auto-import-native'
const GLOBALS = '?auto-import-globals'

// Only files of this project reach the plugin (Bun gives Windows paths with either separator):
// packages in node_modules are loaded by Bun as usual.
const escapedRoot = ctx.root.replace(/\/$/, '').split('/').map(part => part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('[\\\\/]')
const filter = new RegExp(`^${escapedRoot}[\\\\/](?!(?:.*[\\\\/])?node_modules[\\\\/]).*\\.(?:[cm]?[jt]sx?)$`, process.platform === 'win32' ? 'i' : '')

function isCommonJs(file: string, code: string): boolean {
  if (/\.c[jt]s$/.test(file))
    return true
  if (/\.m[jt]s$/.test(file))
    return false
  const analysis = ctx.analyze(code, file)
  return !!analysis && analysis.cjsSyntax && !analysis.esmSyntax
}

const names = (file: string, code: string): string[] => ctx.plan(code, file, { format: 'esm' })?.injected ?? []

/** `exports.a = …`, `module.exports = { a, b }`: the names an ES module can import by name. */
const exportedNames = (file: string, code: string): string[] =>
  scanFile(file, code).filter(e => !e.type && e.name !== 'default' && e.name !== '*').map(e => e.name)

Bun.plugin({
  name: 'auto-import',
  setup(build) {
    // Sync: Bun's require() cannot wait for an async onLoad.
    build.onLoad({ filter }, ({ path }: { path: string }) => {
      const file = slash(path)
      const code = readFileSync(path, 'utf8')
      const transform = ctx.shouldTransform(file)
      if (transform)
        ctx.refreshIfNeeded()
      if (!isCommonJs(file, code))
        return { contents: (transform && ctx.transform(code, file)?.code) || code, loader: LOADERS[file.slice(file.lastIndexOf('.') + 1)] }

      // Bun treats what a plugin returns as an ES module, so a CommonJS file would lose
      // `module.exports`. Let Bun load the file itself (the query keeps it away from this
      // filter) and re-export it.
      const spec = (query: string): string => JSON.stringify(`${file}${query}`)
      const lines = !transform || !names(file, code).length
        ? [
            `import m from ${spec(NATIVE)};`,
            'export default m;',
            'export { m as "module.exports" };',
            `export * from ${spec(NATIVE)};`,
          ]
        : [
            // It needs auto-imported names: put them on globalThis first (the .d.ts declares
            // them as globals already), then run the file. Bun runs an imported CommonJS
            // module before the ES modules next to it, hence require() in the body.
            `import ${spec(GLOBALS)};`,
            `const m = require(${spec(NATIVE)});`,
            'export default m;',
            'export { m as "module.exports" };',
            ...exportedNames(file, code).map(n => `export const ${n} = m.${n};`),
          ]
      return { contents: lines.join('\n'), loader: 'js' }
    })

    build.onLoad({ filter: /\?auto-import-globals$/ }, ({ path }: { path: string }) => {
      const file = slash(path.slice(0, -GLOBALS.length))
      const used = names(file, readFileSync(file, 'utf8'))
      const entries = used.map(n => ctx.entry(n)!).filter(Boolean)
      return {
        contents: `${buildImports(entries, file, 'esm')}\nObject.assign(globalThis, { ${used.join(', ')} });\n`,
        loader: 'js',
      }
    })
  },
})
