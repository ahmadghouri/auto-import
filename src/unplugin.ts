import { existsSync, readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join, resolve } from 'node:path'
import { createUnplugin, type UnpluginFactory, type UnpluginInstance } from 'unplugin'
import { loadConfigSync } from './core/config'
import { AutoImportContext, changedNames, namesPattern, snapshot } from './core/context'
import type { Options } from './core/types'
import { slash } from './core/utils'
import { type DirWatcher, watchDirs } from './core/watch'

interface ViteModuleNode { file?: string | null }
interface ViteModuleGraph {
  idToModuleMap: Map<string, ViteModuleNode>
  invalidateModule: (mod: any) => void
}

/** Is `spec` an installed package (not an alias like `@/config/env`)? */
function isInstalled(spec: string, root: string): boolean {
  const parts = spec.split('/')
  const name = spec.startsWith('@') ? parts.slice(0, 2).join('/') : parts[0]!
  const paths = createRequire(`${root}/package.json`).resolve.paths(name) ?? []
  return paths.some(dir => existsSync(join(dir, name, 'package.json')))
}

export const unpluginFactory: UnpluginFactory<Options | undefined> = (rawOptions) => {
  // No options: read auto-import.config.* (shared with the Babel plugin and the CLI).
  const optionsFor = (root: string): Options => {
    if (rawOptions)
      return { ...rawOptions, root: rawOptions.root ?? root }
    const { configFile: _configFile, ...fromFile } = loadConfigSync(root)
    return fromFile
  }
  let ctx = new AutoImportContext(optionsFor(process.cwd()))
  const useRoot = (root: string): void => {
    if (!rawOptions?.root && ctx.root !== slash(resolve(root)))
      ctx = new AutoImportContext(optionsFor(root))
  }

  // webpack/Rspack only watch files that are already in the module graph, so a new component
  // goes unnoticed until something imports it. Watch `dirs` ourselves while in watch mode:
  // a rescan that finds new names rewrites the stamp file, which webpack does watch.
  let watcher: DirWatcher | null = null
  const onWatchRun = (): void => {
    ctx.markDirty()
    watcher ??= watchDirs(ctx.root, ctx.options.dirs ?? [], () => {
      ctx.markDirty()
      ctx.refresh()
    }, { persistent: false })
  }
  const stopWatching = (): void => {
    watcher?.close()
    watcher = null
  }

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
      // webpack/Rspack cache each module until one of its dependencies changes. The stamp file
      // changes when a name appears or disappears, so a file that uses a component created
      // while the dev server runs is transformed again without being saved.
      const framework = this.getNativeBuildContext?.().framework
      if (framework === 'webpack' || framework === 'rspack')
        this.addWatchFile(ctx.stampFile)
      const result = ctx.transform(code, id)
      return result ? { code: result.code, map: result.map } : undefined
    },

    vite: {
      config(config, env) {
        useRoot(config.root ? resolve(config.root) : process.cwd())
        ctx.refreshIfNeeded()
        // Pre-bundle the packages we inject, so Vite does not discover them late and reload the page.
        if (env.command !== 'serve')
          return
        const include = [...new Set(ctx.entries.filter(e => !e.file && !e.type && !e.from.startsWith('node:')).map(e => e.from))]
          .filter(spec => isInstalled(spec, ctx.root))
        return include.length ? { optimizeDeps: { include } } : undefined
      },

      configResolved(config) {
        useRoot(config.root)
        ctx.refreshIfNeeded()
      },

      configureServer(server) {
        const update = (): void => {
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
        }

        // A watcher can report a new file while it is still empty, and the `change` for its
        // content can be dropped (seen with chokidar on Linux): look once more a moment later.
        // Only files whose size or time changed are read again, so this is cheap.
        let recheck: ReturnType<typeof setTimeout> | undefined
        server.watcher.on('all', (event, file) => {
          if (!['add', 'unlink', 'change'].includes(event) || !ctx.isDirFile(file))
            return
          update()
          clearTimeout(recheck)
          recheck = setTimeout(update, 250)
          recheck.unref?.()
        })
        server.httpServer?.once('close', () => clearTimeout(recheck))
      },
    },

    webpack(compiler) {
      compiler.hooks.watchRun.tap('auto-import', () => onWatchRun())
      compiler.hooks.watchClose.tap('auto-import', () => stopWatching())
    },

    rspack(compiler) {
      compiler.hooks.watchRun.tap('auto-import', () => onWatchRun())
      compiler.hooks.watchClose.tap('auto-import', () => stopWatching())
    },

    // Rollup / Rolldown / esbuild watch mode: rescan on each rebuild.
    watchChange() {
      ctx.markDirty()
    },
  }
}

export const unplugin: UnpluginInstance<Options | undefined, boolean> = /* #__PURE__ */ createUnplugin(unpluginFactory)
