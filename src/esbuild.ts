import type { Options } from './core/types'
import { unplugin } from './unplugin'

/**
 * auto-import for esbuild.
 * @example esbuild({ imports: ['react'], dirs: ['src/components'] })
 */
const esbuild: (options?: Options) => any = unplugin.esbuild
export default esbuild
