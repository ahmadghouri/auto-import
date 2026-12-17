import type { Options } from './core/types'
import { unplugin } from './unplugin'

/**
 * auto-import for Bun's bundler (`Bun.build`).
 * For `bun run` without bundling, preload `@ahmadghouri/auto-import/bun-register` instead.
 * @example Bun.build({ entrypoints: ['src/index.tsx'], plugins: [AutoImport()] })
 */
const bun: (options?: Options) => any = unplugin.bun
export default bun
