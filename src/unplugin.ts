import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { createUnplugin, type UnpluginFactory, type UnpluginInstance } from 'unplugin'
import { changedNames, namesPattern, AutoImportContext, snapshot } from './core/context'
import type { Options } from './core/types'

interface ViteModuleNode { file?: string | null }
interface ViteModuleGraph {
  idToModuleMap: Map<string, ViteModuleNode>
  invalidateModule: (mod: any) => void
}

export const unpluginFactory: UnpluginFactory<Options | undefined> = (options = {}) => {
  let ctx = new AutoImportContext(options)

  return {
    name: 'auto-import',
    // Run before TypeScript/JSX are compiled away, on the code you wrote.
    enforce: 'pre',

    buildStart() {
      ctx.refreshIfNeeded()
    },

    transformInclude(id) {
      return ctx.shouldTransform(id)
    },

    transform(code, id) {
      ctx.refreshIfNeeded()
      const result = ctx.transform(code, id)
      return result ? { code: result.code, map: result.map } : undefined
    },

    vite: {
      config(_config, env) {
        // Pre-bundle the packages we inject, so Vite does not discover them late and reload the page.
        if (env.command !== 'serve')
          return
        const req = createRequire(`${ctx.root}/package.json`)
        const include = [...new Set(ctx.entries.filter(e => !e.file && !e.type && !e.from.startsWith('node:')).map(e => e.from))]
          .filter((spec) => {
            try {
              req.resolve(spec)
              return true
            }
            catch {
              return false
            }
          })
        return include.length ? { optimizeDeps: { include } } : undefined
      },

      configResolved(config) {
        if (!options.root && ctx.root !== config.root.replace(/\\/g, '/'))
          ctx = new AutoImportContext({ ...options, root: config.root })
        ctx.refreshIfNeeded()
      },

      configureServer(server) {
        server.watcher.on('all', (event, file) => {
          if (!['add', 'unlink', 'change'].includes(event) || !ctx.isDirFile(file))
            return
          const before = snapshot(ctx)
          ctx.markDirty()
          if (!ctx.refresh())
            return
          const pattern = namesPattern(changedNames(before, snapshot(ctx)))
          if (!pattern)
            return

          // Files that use a name that just appeared or disappeared must be transformed again.
          const graphs: ViteModuleGraph[] = server.environments
            ? Object.values(server.environments).map(env => env.moduleGraph as unknown as ViteModuleGraph)
            : [server.moduleGraph as unknown as ViteModuleGraph]
          let reload = false
          for (const graph of graphs) {
            for (const mod of graph.idToModuleMap.values()) {
              if (!mod.file || !ctx.shouldTransform(mod.file))
                continue
              try {
                if (pattern.test(readFileSync(mod.file, 'utf8'))) {
                  graph.invalidateModule(mod)
                  reload = true
                }
              }
              catch {}
            }
          }
          if (reload)
            server.ws.send({ type: 'full-reload' })
        })
      },
    },

    webpack(compiler) {
      compiler.hooks.watchRun.tap('auto-import', () => ctx.markDirty())
    },

    rspack(compiler) {
      compiler.hooks.watchRun.tap('auto-import', () => ctx.markDirty())
    },

    // Rollup / Rolldown / esbuild watch mode: rescan on each rebuild.
    watchChange() {
      ctx.markDirty()
    },
  }
}

export const unplugin: UnpluginInstance<Options | undefined, boolean> = /* #__PURE__ */ createUnplugin(unpluginFactory)
