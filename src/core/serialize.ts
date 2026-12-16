import type { Options } from './types'

/*
 * Turbopack passes loader options as JSON, so RegExp values in include/exclude
 * are wrapped as { __regexp: [source, flags] } on the way in and rebuilt on the way out.
 */

export function serializeOptions(options: Options): Record<string, unknown> {
  return JSON.parse(JSON.stringify(options, (_key, value) => {
    if (value instanceof RegExp)
      return { __regexp: [value.source, value.flags] }
    if (typeof value === 'function')
      throw new TypeError('[auto-import] Options passed to Turbopack must be plain data (no functions).')
    return value
  }))
}

export function deserializeOptions(raw: unknown): Options {
  const revive = (value: unknown): unknown => {
    if (Array.isArray(value))
      return value.map(revive)
    if (value && typeof value === 'object') {
      const re = (value as { __regexp?: [string, string] }).__regexp
      if (re)
        return new RegExp(re[0], re[1])
      return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, revive(v)]))
    }
    return value
  }
  return revive(raw) as Options
}
