import type { Options } from './core/types'
import { unplugin } from './unplugin'

/**
 * auto-import for rollup.
 * @example rollup({ imports: ['react'], dirs: ['src/components'] })
 */
const rollup: (options?: Options) => any = unplugin.rollup
export default rollup
