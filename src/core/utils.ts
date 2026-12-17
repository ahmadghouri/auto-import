import { mkdirSync, readFileSync, renameSync, statSync, unlinkSync, writeFileSync } from 'node:fs'
import { dirname, isAbsolute, relative } from 'node:path'
import picomatch from 'picomatch'
import type { FilterPattern } from './types'

export function slash(p: string): string {
  return p.replace(/\\/g, '/')
}

/** Is this Node.js `major.minor` or newer? */
export function supportsNode(major: number, minor: number, version: string = process.versions.node): boolean {
  const [a = 0, b = 0] = version.split('.').map(Number)
  return a > major || (a === major && b >= minor)
}

export function stripQuery(id: string): string {
  return id.replace(/[?#].*$/, '')
}

const RESERVED = new Set(
  ('break case catch class const continue debugger default delete do else enum export extends false finally for function if '
    + 'import in instanceof new null return super switch this throw true try typeof var void while with yield let static '
    + 'implements interface package private protected public await arguments eval undefined NaN Infinity').split(' '),
)

/** A JavaScript identifier, Unicode letters included (`Größe`, `مقدار`, `ñandú`). */
const IDENTIFIER = /^[\p{ID_Start}$_][\p{ID_Continue}$\u200C\u200D]*$/u

export function isValidIdentifier(name: string): boolean {
  return IDENTIFIER.test(name) && !RESERVED.has(name)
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

const SLEEP = new Int32Array(new SharedArrayBuffer(4))

/**
 * Write only when the content changed, so file watchers are not woken up for nothing.
 *
 * The content goes to a temporary file first, which is then renamed over the target.
 * Several processes (Turbopack loader workers, the Next.js config, the webpack plugin)
 * may write the same file at once: a rename is atomic, so nobody ever reads half a file.
 */
export function writeIfChanged(file: string, content: string): boolean {
  const current = (): string | null => {
    try {
      return readFileSync(file, 'utf8')
    }
    catch {
      return null
    }
  }
  // Which version of the file is this? Every write (a rename or in place) changes it.
  const version = (): string | null => {
    try {
      const st = statSync(file, { bigint: true })
      return `${st.ino}:${st.mtimeNs}:${st.size}`
    }
    catch {
      return null
    }
  }
  const initial = version()
  if (current() === content)
    return false
  mkdirSync(dirname(file), { recursive: true })
  const tmp = `${file}.${process.pid}.${Math.random().toString(36).slice(2, 8)}.tmp`
  writeFileSync(tmp, content, 'utf8')
  // On Windows a rename fails while another process has the target (or the new temporary file)
  // open: an editor, the TypeScript server, a virus scanner, another worker. Such locks are
  // short: retry with a growing pause, for up to about 1.5 seconds.
  try {
    for (let attempt = 0; ; attempt++) {
      try {
        renameSync(tmp, file)
        return true
      }
      catch (error) {
        const code = (error as NodeJS.ErrnoException).code
        if (code !== 'EPERM' && code !== 'EACCES' && code !== 'EBUSY')
          throw error
        const now = current()
        // Another process (a parallel worker) may already have written the same content.
        if (now === content)
          return false
        if (attempt < 40) {
          Atomics.wait(SLEEP, 0, 0, Math.min(1 + attempt * 2, 60))
          continue
        }
        // Still locked. If another writer changed the file meanwhile, writing in place could
        // leave a mix of both: give up (the caller warns and writes again later). If nobody
        // else wrote it, the lock is a reader or a virus scanner: write in place.
        if (version() !== initial)
          throw error
        writeFileSync(file, content, 'utf8')
        return true
      }
    }
  }
  finally {
    try {
      unlinkSync(tmp)
    }
    catch {} // renamed: already gone
  }
}
