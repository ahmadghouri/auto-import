/**
 * webpack-style loader used by `@ahmadghouri/auto-import/next` for Turbopack.
 * You do not need to reference it yourself: `withAutoImport()` adds it to `turbopack.rules`.
 */
import { AutoImportContext } from './core/context'
import { deserializeOptions } from './core/serialize'

interface LoaderContext {
  resourcePath: string
  getOptions?: () => unknown
  query?: unknown
  addDependency?: (file: string) => void
  callback: (error: Error | null, code?: string, map?: object) => void
}

// One context per options object, kept for the life of the loader worker.
const contexts = new Map<string, AutoImportContext>()

/** Turbopack gives us no file watcher hook, so rescan `dirs` at most once a second. */
const RESCAN_MS = 1000

export default function autoImportLoader(this: LoaderContext, source: string): void {
  const raw = this.getOptions?.() ?? this.query ?? {}
  const key = JSON.stringify(raw)
  let ctx = contexts.get(key)
  if (!ctx) {
    ctx = new AutoImportContext(deserializeOptions(raw))
    ctx.staleAfter = RESCAN_MS
    contexts.set(key, ctx)
  }

  try {
    ctx.refreshIfNeeded()
    const include = ctx.shouldTransform(this.resourcePath)
    // `withAutoImport()` watches `dirs` and rewrites the stamp file (the .d.ts by default) when
    // a name appears or disappears; depending on it makes Turbopack run this loader again.
    if (include)
      this.addDependency?.(ctx.stampFile)
    const result = include ? ctx.transform(source, this.resourcePath) : null
    if (!result) {
      this.callback(null, source)
      return
    }
    this.callback(null, result.code, JSON.parse(result.map.toString()))
  }
  catch (error) {
    this.callback(error as Error)
  }
}
