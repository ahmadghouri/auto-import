import type { Options } from './core/types'
import { unplugin } from './unplugin'

/**
 * auto-import for rspack.
 * @example rspack({ imports: ['react'], dirs: ['src/components'] })
 */
const rspack: (options?: Options) => any = unplugin.rspack
export default rspack
