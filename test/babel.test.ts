import { join } from 'node:path'
import { transformSync } from '@babel/core'
import { afterAll, describe, expect, it } from 'vitest'
import autoImportBabel from '../src/babel'
import { loadConfigSync } from '../src/core/config'
import { fixture } from './helpers'

const project = fixture('babel', {
  'package.json': JSON.stringify({ type: 'module' }),
  'auto-import.config.js': `export default { imports: ['react'], dirs: ['src/components', 'src/services'], dts: false }\n`,
  'src/components/Button.jsx': `export function Button() { return null }\n`,
  'src/services/session.service.cjs': `module.exports = { revoke() { return 'revoked' }, list() { return [] } }\n`,
})

afterAll(() => project.cleanup())

const babel = (code: string, file: string, extra: object = {}): string => transformSync(code, {
  filename: join(project.root, file),
  cwd: project.root,
  babelrc: false,
  configFile: false,
  plugins: [autoImportBabel],
  ...extra,
})!.code!

describe('loadConfigSync', () => {
  it('reads an ES module config file synchronously', () => {
    const config = loadConfigSync(project.root)
    expect(config.imports).toEqual(['react'])
    expect(config.configFile).toBe(join(project.root, 'auto-import.config.js'))
  })
})

describe('babel plugin', () => {
  it('adds imports as real AST nodes (options from auto-import.config.js)', () => {
    const out = babel(`'use client'\nexport const App = () => { const [n] = useState(0); return <Button n={n} /> }`, 'src/App.jsx', {
      parserOpts: { plugins: ['jsx'] },
    })
    expect(out).toMatch(/^'use client';\s*\nimport \{ Button \} from "\.\/components\/Button\.jsx";\nimport \{ useState \} from "react";/)
  })

  it('adds require() in CommonJS files, including the file-name namespace', () => {
    const out = babel(`module.exports = () => sessionService.revoke()`, 'src/routes.cjs')
    expect(out).toContain('const sessionService = require("./services/session.service.cjs");')
  })

  it('works with babel-jest style ESM → CommonJS and keeps jest.mock hoisted first', () => {
    const out = babel(`jest.mock('./x')\ntest('a', () => useState())`, 'src/a.test.js', {
      plugins: [autoImportBabel, require.resolve('babel-plugin-jest-hoist')],
      presets: [['@babel/preset-env', { targets: { node: 'current' } }]],
    })
    const mockAt = out.indexOf(".mock('./x')")
    const requireAt = out.indexOf('require("react")')
    expect(mockAt).toBeGreaterThan(-1)
    expect(requireAt).toBeGreaterThan(mockAt)
  })

  it('follows the caller for files with no import, export or require', () => {
    const jest = babel(`test('a', () => sessionService.list())`, 'src/b.test.js', { caller: { name: 'babel-jest', supportsStaticESM: false } })
    expect(jest).toMatch(/^const sessionService = require\("\.\/services\/session\.service\.cjs"\);/)
    const bundler = babel(`test('a', () => sessionService.list())`, 'src/c.test.js', { caller: { name: 'babel-loader', supportsStaticESM: true } })
    expect(bundler).toMatch(/^import sessionService from "\.\/services\/session\.service\.cjs";/)
    // No caller information: the fixture's package.json says "type": "module".
    expect(babel(`sessionService.list()`, 'src/d.js')).toMatch(/^import sessionService/)
  })

  it('keeps configs apart that differ only in a RegExp', () => {
    const withOptions = (exclude: RegExp) => (code: string, file: string): string =>
      babel(code, file, { plugins: [[autoImportBabel, { imports: ['react'], dts: false, exclude: [exclude] }]] })
    // JSON.stringify turns both RegExps into `{}`: they must still get their own context.
    expect(withOptions(/legacy/)(`useState()`, 'src/legacy.js')).toBe('useState();')
    expect(withOptions(/other/)(`useState()`, 'src/legacy.js')).toContain('from "react"')
  })

  it('leaves files without auto-imported names alone', () => {
    expect(babel(`export const x = 1`, 'src/x.js')).toBe('export const x = 1;')
  })
})
