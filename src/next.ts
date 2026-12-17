import { loadConfigSync } from './core/config'
import { AutoImportContext } from './core/context'
import { SOURCE_EXTENSIONS } from './core/scan'
import { serializeOptions } from './core/serialize'
import type { Options } from './core/types'
import { watchDirs } from './core/watch'
import { unplugin } from './unplugin'

type NextConfigObject = Record<string, any>
type NextConfigFunction = (phase: string, context: { defaultConfig: NextConfigObject }) => NextConfigObject | Promise<NextConfigObject>
type NextConfigInput = NextConfigObject | NextConfigFunction

const LOADER = '@ahmadghouri/auto-import/turbopack-loader'

const watched = new Set<string>()

/**
 * Turbopack loaders only run for files Turbopack already builds, so nothing notices a component
 * created while `next dev` runs. Watch `dirs` from the process that loaded next.config and
 * rewrite the stamp file on changes: the loader depends on it, so Turbopack runs it again.
 * The watcher does not keep the process alive, so `next build` exits as usual.
 */
function watchForNewNames(ctx: AutoImportContext): void {
  const key = `${ctx.root}\n${ctx.stampFile}`
  if (watched.has(key) || !ctx.options.dirs?.length)
    return
  watched.add(key)
  watchDirs(ctx.root, ctx.options.dirs, () => {
    ctx.markDirty()
    ctx.refresh()
  }, { persistent: false })
}

const COMMAND_PHASES: Record<string, string> = {
  dev: 'phase-development-server',
  build: 'phase-production-build',
  start: 'phase-production-server',
}

/**
 * The Next.js phase this process runs in, when it can be told: the phase Next.js passes to a
 * config function, else `NEXT_PHASE`, else the command after the `next` binary (`next start`).
 * `null` when unknown, for example in a worker process Next.js started itself.
 * @internal Exported for tests.
 */
export function detectPhase(phase?: string, argv: readonly string[] = process.argv, env: NodeJS.ProcessEnv = process.env): string | null {
  if (phase)
    return phase
  if (env.NEXT_PHASE)
    return env.NEXT_PHASE
  const bin = argv.findIndex(a => /[\\/]next(?:[\\/]dist[\\/]bin[\\/]next)?(?:\.[cm]?js)?$/.test(a))
  const command = bin === -1 ? undefined : argv.slice(bin + 1).find(a => !a.startsWith('-'))
  if (!command)
    return null
  return COMMAND_PHASES[command] ?? `command-${command}`
}

function apply(config: NextConfigObject, explicit: Options | undefined, phase: string | null): NextConfigObject {
  // No options: read auto-import.config.* from the project root.
  const { configFile: _configFile, ...options }: Options & { configFile?: string | null } = explicit ?? loadConfigSync(process.cwd())
  // Next.js projects are TypeScript (or jsconfig) projects, so the .d.ts is on by default.
  const resolved: Options = { ...options, root: options.root ?? process.cwd(), dts: options.dts ?? true }

  // `next dev` and `next build` (which type-checks) need the .d.ts before the first compile, so write
  // it now. `next start`, `next lint` and other commands compile nothing: leave the files alone.
  const compiles = phase === null || phase === COMMAND_PHASES.dev || phase === COMMAND_PHASES.build
  if (compiles) {
    const ctx = new AutoImportContext(resolved)
    ctx.refresh()
    // Only `next dev` needs to notice new components (and an unknown phase might be `next dev`).
    if (phase !== COMMAND_PHASES.build)
      watchForNewNames(ctx)
  }

  // Turbopack (default for `next dev` and `next build` since Next.js 16)
  const rule = {
    loaders: [{ loader: LOADER, options: serializeOptions(resolved) }],
    condition: { not: 'foreign' }, // skip node_modules
  }
  const rules: Record<string, unknown> = { ...config.turbopack?.rules }
  for (const ext of SOURCE_EXTENSIONS) {
    const key = `*.${ext}`
    const existing = rules[key]
    rules[key] = existing === undefined ? rule : [...(Array.isArray(existing) ? existing : [existing]), rule]
  }

  // webpack (`next dev --webpack`, `next build --webpack`, and Next.js 15 and older)
  const userWebpack = config.webpack
  return {
    ...config,
    turbopack: { ...config.turbopack, rules },
    webpack(webpackConfig: any, context: any) {
      webpackConfig.plugins.push(unplugin.webpack(resolved))
      return typeof userWebpack === 'function' ? userWebpack(webpackConfig, context) : webpackConfig
    },
  }
}

/**
 * Auto-imports for Next.js, with Turbopack and webpack.
 *
 * @example
 * // next.config.ts
 * import { withAutoImport } from '@ahmadghouri/auto-import/next'
 * export default withAutoImport({ imports: ['react', 'next'], dirs: ['components', 'lib'] })({
 *   // your Next.js config
 * })
 *
 * With Turbopack the options are sent to the loader as JSON: use strings and RegExps, not functions.
 * The .d.ts is written when next.config loads in `next dev` and `next build`, never in `next start`.
 */
export function withAutoImport(options?: Options): <T extends NextConfigInput>(nextConfig?: T) => T {
  return <T extends NextConfigInput>(nextConfig: T = {} as T): T => {
    if (typeof nextConfig === 'function') {
      const wrapped: NextConfigFunction = async (phase, context) => apply(await nextConfig(phase, context), options, detectPhase(phase))
      return wrapped as T
    }
    return apply(nextConfig, options, detectPhase()) as T
  }
}
