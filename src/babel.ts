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
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { loadConfigSync } from './core/config'
import { AutoImportContext } from './core/context'
import { optionsKey } from './core/serialize'
import type { ModuleFormat, Options } from './core/types'

interface BabelApi {
  template: { statements: { ast: (code: string) => unknown[] } }
  caller?: <T>(read: (caller: { supportsStaticESM?: boolean } | undefined) => T) => T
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
  const key = `${cwd}\n${explicit ? optionsKey(options) : '<config file>'}`
  let ctx = contexts.get(key)
  if (!ctx) {
    const { configFile: _configFile, ...fromFile } = explicit ? { configFile: null } : loadConfigSync(cwd)
    ctx = new AutoImportContext({ root: cwd, ...(explicit ? options : fromFile) })
    ctx.staleAfter = RESCAN_MS
    contexts.set(key, ctx)
  }
  return ctx
}

const packageTypes = new Map<string, ModuleFormat>()

/** What Node.js would load a `.js` file as: the `type` of the nearest package.json. */
function packageFormat(file: string): ModuleFormat {
  const dir = dirname(file)
  let format = packageTypes.get(dir)
  if (format)
    return format
  let type: unknown
  try {
    type = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')).type
  }
  catch {}
  const parent = dirname(dir)
  format = type !== undefined || parent === dir ? (type === 'module' ? 'esm' : 'cjs') : packageFormat(join(parent, 'x'))
  packageTypes.set(dir, format)
  return format
}

export default function autoImportBabelPlugin(api: BabelApi, options: Options = {}): { name: string, visitor: Record<string, (path: ProgramPath, state: BabelState) => void> } {
  // A file with no import/export/require (a test file, say) is loaded the way the caller
  // runs code: babel-jest says CommonJS unless Jest runs native ESM, bundlers say ESM.
  const supportsEsm = api.caller?.(caller => caller?.supportsStaticESM)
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
        const defaultFormat = supportsEsm === undefined ? packageFormat(file) : supportsEsm ? 'esm' : 'cjs'
        const plan = ctx.plan(state.file.code, file, { defaultFormat })
        if (plan)
          path.unshiftContainer('body', api.template.statements.ast(plan.statements))
      },
    },
  }
}
