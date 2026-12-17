import type { AutoImportContext } from './context'
import type { DirOption } from './types'

function dirLabel(dir: DirOption): string {
  return typeof dir === 'string' ? dir : `${dir.path}${dir.namespace ? ' (namespace)' : ''}`
}

/** Human-readable lines about what `detect` filled in, for the CLI. Empty when nothing was detected. */
export function describeDetected(ctx: AutoImportContext): string[] {
  const d = ctx.detected
  if (!d)
    return []
  const lines: string[] = []
  if (d.imports)
    lines.push(`detected presets: ${d.imports.length ? d.imports.join(', ') : '(none: no known package in package.json)'}`)
  if (d.dirs)
    lines.push(`detected dirs:    ${d.dirs.length ? d.dirs.map(dirLabel).join(', ') : '(none: no components, hooks, lib, utils, … folder)'}`)
  return lines
}
