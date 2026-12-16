import type { Options } from './core/types'
import { unplugin } from './unplugin'

/**
 * auto-import for rolldown.
 * @example rolldown({ imports: ['react'], dirs: ['src/components'] })
 */
const rolldown: (options?: Options) => any = unplugin.rolldown
export default rolldown
