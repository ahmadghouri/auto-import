import { presetNames, presets } from './presets'
import type { ImportEntry, ImportItem, ImportsGroup, ImportsOption } from './types'
import { isValidIdentifier } from './utils'

function normalizeItem(item: ImportItem, from: string, groupType: boolean): { name: string, as: string, type: boolean } {
  let name: string
  let as: string | undefined
  let type = groupType
  if (typeof item === 'string') {
    name = item
  }
  else if (Array.isArray(item)) {
    [name, as] = item as readonly [string, string]
  }
  else {
    const obj = item as { name: string, as?: string, type?: boolean }
    name = obj.name
    as = obj.as
    type = obj.type ?? groupType
  }
  as ??= name
  if ((name === 'default' || name === '*') && as === name)
    throw new Error(`[auto-import] "${from}": a ${name === '*' ? 'namespace' : 'default'} import needs a local name, e.g. ['${name}', 'myName']`)
  if (!isValidIdentifier(as))
    throw new Error(`[auto-import] "${from}": "${as}" is not a valid JavaScript identifier`)
  return { name, as, type }
}

function groupToEntries(group: ImportsGroup, origin: string): ImportEntry[] {
  return group.imports.map((item) => {
    const { name, as, type } = normalizeItem(item, group.from, group.type ?? false)
    return { as, name, from: group.from, file: false, type, origin }
  })
}

function isGroup(value: object): value is ImportsGroup {
  return 'from' in value && 'imports' in value && Array.isArray((value as ImportsGroup).imports)
}

/** Split the `imports` option into your own maps (high priority) and presets (low priority). */
export function resolveImports(imports: readonly ImportsOption[] = []): { custom: ImportEntry[], preset: ImportEntry[] } {
  const custom: ImportEntry[] = []
  const preset: ImportEntry[] = []
  for (const option of imports) {
    if (typeof option === 'string') {
      const groups = presets[option]
      if (!groups)
        throw new Error(`[auto-import] Unknown preset "${option}". Available presets: ${presetNames.join(', ')}`)
      for (const group of groups)
        preset.push(...groupToEntries(group, `preset "${option}"`))
    }
    else if (isGroup(option)) {
      custom.push(...groupToEntries(option, `"${option.from}"`))
    }
    else {
      for (const [from, items] of Object.entries(option))
        custom.push(...groupToEntries({ from, imports: items }, `"${from}"`))
    }
  }
  return { custom, preset }
}
