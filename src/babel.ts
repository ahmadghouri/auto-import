/**
 * Babel plugin: auto-imports for anything that compiles with Babel, such as Jest
 * (babel-jest), React Native (Metro) or a custom Babel build.
 *
 * @example
 * // babel.config.cjs
 * module.exports = {
 *   plugins: ['@ahmadghouri/auto-import/babel'], // options from auto-import.config.*
 *   // or: plugins: [['@ahmadghouri/auto-import/babel', { imports: ['react'], dirs: ['src/components'] }]]
 * }
 */
import { loadConfigSync } from './core/config'
import { AutoImportContext } from './core/context'
import type { Options } from './core/types'

interface BabelApi {
  template: { statements: { ast: (code: string) => unknown[] } }
}

interface BabelState {
  filename?: string
  cwd?: string
  file: { code: string }
}

interface ProgramPath {
  unshiftContainer: (key: 'body', nodes: unknown[]) => unknown
}

const contexts = new Map<string, AutoImportContext>()

/** Babel has no file watcher: rescan `dirs` at most once a second in long-running processes. */
const RESCAN_MS = 1000

function getContext(options: Options, cwd: string): AutoImportContext {
  const explicit = Object.keys(options).length > 0
  const key = `${cwd}\n${explicit ? JSON.stringify(options) : '<config file>'}`
  let ctx = contexts.get(key)
  if (!ctx) {
    const { configFile: _configFile, ...fromFile } = explicit ? { configFile: null } : loadConfigSync(cwd)
    ctx = new AutoImportContext({ root: cwd, ...(explicit ? options : fromFile) })
    ctx.staleAfter = RESCAN_MS
    contexts.set(key, ctx)
  }
  return ctx
}

export default function autoImportBabelPlugin(api: BabelApi, options: Options = {}): { name: string, visitor: Record<string, (path: ProgramPath, state: BabelState) => void> } {
  return {
    name: 'auto-import',
    visitor: {
      Program(path, state) {
        const file = state.filename
        if (!file)
          return
        const ctx = getContext(options, options.root ?? state.cwd ?? process.cwd())
        if (!ctx.shouldTransform(file))
          return
        ctx.refreshIfNeeded()
        const plan = ctx.plan(state.file.code, file)
        if (plan)
          path.unshiftContainer('body', api.template.statements.ast(plan.statements))
      },
    },
  }
}
