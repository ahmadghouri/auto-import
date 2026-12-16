import type { ImportEntry, ModuleFormat } from './types'
import { relativeSpecifier } from './utils'

const INTEROP = '__autoImportDefault'
const INTEROP_FN = `function ${INTEROP}(m){return m&&m.__esModule?m.default:m}`

function alias(e: ImportEntry, sep: string): string {
  return e.name === e.as ? e.as : `${e.name}${sep}${e.as}`
}

/**
 * Build the import (ESM) or require (CommonJS) statements for `entries`,
 * as one line with no line breaks so the file's line numbers stay the same.
 */
export function buildImports(entries: readonly ImportEntry[], importer: string | null, format: ModuleFormat): string {
  const groups = new Map<string, ImportEntry[]>()
  for (const e of entries) {
    const spec = e.file && importer ? relativeSpecifier(importer, e.from) : e.from
    groups.set(spec, [...(groups.get(spec) ?? []), e])
  }

  const out: string[] = []
  let needsInterop = false
  for (const [spec, group] of groups) {
    const s = JSON.stringify(spec)
    const defaults = group.filter(e => e.name === 'default')
    const stars = group.filter(e => e.name === '*')
    const named = group.filter(e => e.name !== 'default' && e.name !== '*')

    if (format === 'esm') {
      const [first, ...restDefaults] = defaults
      const parts: string[] = []
      if (first)
        parts.push(first.as)
      if (named.length)
        parts.push(`{ ${named.map(e => alias(e, ' as ')).join(', ')} }`)
      if (parts.length)
        out.push(`import ${parts.join(', ')} from ${s};`)
      for (const e of restDefaults)
        out.push(`import ${e.as} from ${s};`)
      for (const e of stars)
        out.push(`import * as ${e.as} from ${s};`)
      continue
    }

    // CommonJS
    if (named.length)
      out.push(`const { ${named.map(e => alias(e, ': ')).join(', ')} } = require(${s});`)
    for (const e of stars)
      out.push(`const ${e.as} = require(${s});`)
    for (const e of defaults) {
      if (e.file && e.format === 'cjs') {
        out.push(`const ${e.as} = require(${s});`)
      }
      else if (e.file) {
        out.push(`const ${e.as} = require(${s}).default;`)
      }
      else {
        // A package can be CommonJS or ESM: pick `.default` only when it is an ES module.
        needsInterop = true
        out.push(`const ${e.as} = ${INTEROP}(require(${s}));`)
      }
    }
  }
  if (needsInterop)
    out.unshift(INTEROP_FN)
  return out.join('')
}
