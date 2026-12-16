import type { Options } from './core/types'
import { unplugin } from './unplugin'

/**
 * auto-import for webpack.
 * @example webpack({ imports: ['react'], dirs: ['src/components'] })
 */
const webpack: (options?: Options) => any = unplugin.webpack
export default webpack
