import { type FSWatcher, watch } from 'node:fs'
import { dirBases } from './scan'
import type { DirOption } from './types'

export interface DirWatcher {
  bases: string[]
  /** Folders that could not be watched, with the reason. */
  failed: Array<[base: string, message: string]>
  close: () => void
}

/**
 * Watch the folders behind `dirs` and call `onChange` (debounced) when something in them changes.
 * With `persistent: false` the watcher does not keep the process alive, so `next build` still exits.
 */
export function watchDirs(
  root: string,
  dirs: readonly DirOption[],
  onChange: () => void,
  { persistent = true, delay = 100 }: { persistent?: boolean, delay?: number } = {},
): DirWatcher {
  const bases = dirBases(root, dirs)
  const watchers: FSWatcher[] = []
  const failed: Array<[string, string]> = []
  let timer: ReturnType<typeof setTimeout> | undefined
  for (const base of bases) {
    try {
      const w = watch(base, { recursive: true, persistent }, () => {
        clearTimeout(timer)
        timer = setTimeout(onChange, delay)
        if (!persistent)
          timer.unref?.()
      })
      w.on('error', () => {})
      watchers.push(w)
    }
    catch (error) {
      failed.push([base, (error as Error).message])
    }
  }
  return {
    bases,
    failed,
    close() {
      clearTimeout(timer)
      for (const w of watchers)
        w.close()
    },
  }
}
