import { loadConfigSync } from './core/config'
import { AutoImportContext } from './core/context'
import { SOURCE_EXTENSIONS } from './core/scan'
import { serializeOptions } from './core/serialize'
import type { Options } from './core/types'
import { unplugin } from './unplugin'

type NextConfigObject = Record<string, any>
type NextConfigFunction = (phase: string, context: { defaultConfig: NextConfigObject }) => NextConfigObject | Promise<NextConfigObject>
type NextConfigInput = NextConfigObject | NextConfigFunction

const LOADER = '@ahmadghouri/auto-import/turbopack-loader'

function apply(config: NextConfigObject, explicit: Options | undefined): NextConfigObject {
  // No options: read auto-import.config.* from the project root.
  const { configFile: _configFile, ...options }: Options & { configFile?: string | null } = explicit ?? loadConfigSync(process.cwd())
  // Next.js projects are TypeScript (or jsconfig) projects, so the .d.ts is on by default.
  const resolved: Options = { ...options, root: options.root ?? process.cwd(), dts: options.dts ?? true }

  // Write the .d.ts now, so the editor knows the names before the first compile.
  new AutoImportContext(resolved).refresh()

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
 */
export function withAutoImport(options?: Options): <T extends NextConfigInput>(nextConfig?: T) => T {
  return <T extends NextConfigInput>(nextConfig: T = {} as T): T => {
    if (typeof nextConfig === 'function') {
      const wrapped: NextConfigFunction = async (phase, context) => apply(await nextConfig(phase, context), options)
      return wrapped as T
    }
    return apply(nextConfig, options) as T
  }
}
