import { existsSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { Linter } from 'eslint'
import { afterAll, describe, expect, it } from 'vitest'
import autoImport, { autoImportGlobals } from '../src/eslint'
import { fixture } from './helpers'

const project = fixture('eslint', {
  'package.json': JSON.stringify({ name: 'app', dependencies: { react: '19' } }),
  'tsconfig.json': '{}',
  'auto-import.config.json': JSON.stringify({ dirs: ['src/components'] }),
  'src/components/Button.tsx': `export function Button() { return null }\nexport interface ButtonProps { size: number }\n`,
})
afterAll(() => project.cleanup())

describe('eslint helper', () => {
  it('reads the config (and detects presets) and returns value names only', () => {
    const globals = autoImportGlobals({ root: project.root })
    expect(globals.Button).toBe('readonly')
    expect(globals.useState).toBe('readonly') // react, detected from package.json
    expect(globals.ButtonProps).toBeUndefined() // a type: never a global
  })

  it('writes nothing', () => {
    autoImport({ root: project.root })
    expect(existsSync(join(project.root, 'src/auto-imports.d.ts'))).toBe(false)
    expect(readdirSync(project.root).sort()).toEqual(['auto-import.config.json', 'package.json', 'src', 'tsconfig.json'])
  })

  it('options override the config', () => {
    const globals = autoImportGlobals({ root: project.root, imports: [], ignore: ['Button'] })
    expect(globals).toEqual({})
  })

  it('silences no-undef in a real ESLint flat config', () => {
    const linter = new Linter({ configType: 'flat' })
    const code = 'export const App = () => { const [n] = useState(0); return Button(n) + missing }\n'
    const config = [autoImport({ root: project.root }), { rules: { 'no-undef': 'error' } }]
    const messages = linter.verify(code, config as any)
    expect(messages.map(m => m.message)).toEqual([`'missing' is not defined.`])
  })
})
