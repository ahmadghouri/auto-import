import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, isAbsolute, relative } from 'node:path'
import picomatch from 'picomatch'
import type { FilterPattern } from './types'

export function slash(p: string): string {
  return p.replace(/\\/g, '/')
}

export function stripQuery(id: string): string {
  return id.replace(/[?#].*$/, '')
}

const RESERVED = new Set(
  ('break case catch class const continue debugger default delete do else enum export extends false finally for function if '
    + 'import in instanceof new null return super switch this throw true try typeof var void while with yield let static '
    + 'implements interface package private protected public await arguments eval undefined NaN Infinity').split(' '),
)

export function isValidIdentifier(name: string): boolean {
  return /^[A-Z_$][\w$]*$/i.test(name) && !RESERVED.has(name)
}

export function toArray<T>(value: T | readonly T[] | undefined | null): T[] {
  if (value == null)
    return []
  return Array.isArray(value) ? [...value] : [value as T]
}

/**
 * include/exclude filter for file paths. String globs are relative to `root` and are
 * matched against the path relative to `root` (so a root like "New folder (5)" is not
 * read as glob syntax). RegExps are tested against the absolute path with forward slashes.
 */
export function createFilter(
  include: FilterPattern | undefined,
  exclude: FilterPattern | undefined,
  root: string,
): (id: string) => boolean {
  const compile = (pattern: FilterPattern | undefined): Array<(file: string) => boolean> =>
    toArray<string | RegExp>(pattern as any).map((p) => {
      if (p instanceof RegExp)
        return (file: string) => { p.lastIndex = 0; return p.test(file) }
      if (isAbsolute(p)) {
        const match = picomatch(slash(p), { dot: true })
        return (file: string) => match(file)
      }
      const match = picomatch(slash(p).replace(/^\.\//, ''), { dot: true })
      return (file: string) => {
        const rel = slash(relative(root, file))
        return !rel.startsWith('../') && match(rel)
      }
    })
  const inc = compile(include)
  const exc = compile(exclude)
  return (id: string) => {
    const file = slash(stripQuery(id))
    if (exc.some(test => test(file)))
      return false
    return inc.length === 0 || inc.some(test => test(file))
  }
}

/** Relative import specifier from one file to another, e.g. `../components/Button.tsx`. */
export function relativeSpecifier(fromFile: string, toFile: string): string {
  const rel = slash(relative(dirname(fromFile), toFile))
  if (/^[A-Z]:/i.test(rel) || rel.startsWith('/'))
    return slash(toFile) // different drive on Windows: no relative path exists
  return rel.startsWith('.') ? rel : `./${rel}`
}

/** Write only when the content changed, so file watchers are not woken up for nothing. */
export function writeIfChanged(file: string, content: string): boolean {
  try {
    if (existsSync(file) && readFileSync(file, 'utf8') === content)
      return false
  }
  catch {}
  mkdirSync(dirname(file), { recursive: true })
  writeFileSync(file, content, 'utf8')
  return true
}
