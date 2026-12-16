import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { slash } from '../src/core/utils'

const TMP = resolve(__dirname, '.tmp')

/** Create a throwaway project inside test/.tmp (so it can resolve the repo's node_modules). */
export function fixture(name: string, files: Record<string, string>): { root: string, write: (file: string, code: string) => void, cleanup: () => void } {
  const root = slash(join(TMP, `${name}-${process.pid}-${Math.random().toString(36).slice(2, 8)}`))
  const write = (file: string, code: string): void => {
    const full = join(root, file)
    mkdirSync(dirname(full), { recursive: true })
    writeFileSync(full, code)
  }
  for (const [file, code] of Object.entries(files))
    write(file, code)
  const cleanup = (): void => {
    try {
      rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
    }
    catch {
      // Sync tools (OneDrive, Dropbox) may hold the folder for a moment; test/.tmp is git-ignored.
    }
  }
  return { root, write, cleanup }
}
