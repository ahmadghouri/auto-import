import type { Options } from './core/types'

export { AutoImportContext } from './core/context'
export { presetNames, presets } from './core/presets'
export type {
  DirOption,
  FilterPattern,
  ImportEntry,
  ImportItem,
  ImportsGroup,
  ImportsMap,
  ImportsOption,
  ModuleFormat,
  Options,
  PresetName,
  TransformResult,
} from './core/types'
export { unplugin, unpluginFactory } from './unplugin'

/** Typed helper for `auto-import.config.*` files. */
export function defineConfig(options: Options): Options {
  return options
}
