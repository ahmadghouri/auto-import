import type { Options } from './core/types'
import { unplugin } from './unplugin'

/**
 * auto-import for vite.
 * @example vite({ imports: ['react'], dirs: ['src/components'] })
 */
const vite: (options?: Options) => any = unplugin.vite
export default vite
