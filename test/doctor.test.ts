import { execFileSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { doctor } from '../src/commands/doctor'
import { init } from '../src/commands/init'
import { fixture } from './helpers'

const projects: Array<{ cleanup: () => void }> = []
function project(name: string, files: Record<string, string>): ReturnType<typeof fixture> {
  const p = fixture(name, files)
  projects.push(p)
  return p
}
afterAll(() => projects.forEach(p => p.cleanup()))

const PKG = '@ahmadghouri/auto-import'
const messages = (report: ReturnType<typeof doctor>, level: string): string[] =>
  report.checks.filter(c => c.level === level).map(c => c.message)

describe('doctor', () => {
  it('a fresh project: not connected, no .d.ts, missing dir, conflict, skipped global', () => {
    const p = project('doctor-fresh', {
      'package.json': JSON.stringify({ name: 'app', dependencies: { react: '19' }, devDependencies: { vite: '8', typescript: '5' } }),
      'tsconfig.json': JSON.stringify({ include: ['src/main.tsx'] }),
      'auto-import.config.json': JSON.stringify({ imports: ['react'], dirs: ['src/components', 'src/nowhere'] }),
      'src/components/Map.tsx': `export default function Map() { return null }\n`,
      'src/components/hooks.ts': `export function useState() {}\n`,
    })
    const report = doctor(p.root, ['useState', 'Map', 'useNothing', 'Promise'])
    const warns = messages(report, 'warn').join('\n')
    expect(report.problems).toBe(true)
    expect(warns).toContain('"src/nowhere" does not exist')
    expect(warns).toContain('"Map"') // a global: skipped
    expect(warns).toContain('"useState"') // two sources
    expect(warns).toContain('auto-imports.d.ts does not exist yet')
    expect(warns).toContain('tsconfig.json does not include src/auto-imports.d.ts')
    expect(warns).toContain('not connected to the build: run `npx auto-import init` (vite.config.')
    expect(warns).toContain(`npm install -D ${PKG}`)
    expect(report.names).toEqual([
      `useState: import { useState } from './src/components/hooks.ts'  (from your dirs)`,
      'Map: a JavaScript, Node.js or browser global; auto-import never replaces it',
      'useNothing: not found in your presets, imports or dirs',
      'Promise: a JavaScript, Node.js or browser global; auto-import never replaces it',
    ])
    expect(existsSync(join(p.root, 'src/auto-imports.d.ts'))).toBe(false) // doctor writes nothing
  })

  it('after init: all good', () => {
    const p = project('doctor-ok', {
      'package.json': JSON.stringify({ name: 'app', devDependencies: { 'vite': '8', 'typescript': '5', [PKG]: '1' }, dependencies: { react: '19' } }),
      'tsconfig.json': JSON.stringify({ include: ['src'] }),
      'vite.config.ts': `export default { plugins: [] }\n`,
      'src/components/Card.tsx': `export function Card() { return null }\nexport type CardSize = 'sm'\n`,
    })
    init(p.root)
    const report = doctor(p.root, ['Card', 'CardSize'])
    expect(messages(report, 'warn')).toEqual([])
    expect(report.problems).toBe(false)
    expect(messages(report, 'ok').join('\n')).toContain('connected to vite')
    expect(report.names[0]).toBe(`Card: import { Card } from './src/components/Card.tsx'  (from your dirs)`)
    expect(report.names[1]).toContain('type only')
  })

  it('runs from the CLI and exits with 1 when something needs fixing', () => {
    const p = project('doctor-cli', {
      'package.json': JSON.stringify({ name: 'app', dependencies: { react: '19' } }),
    })
    let out = ''
    let code = 0
    try {
      execFileSync(process.execPath, [resolve(__dirname, '../dist/cli.mjs'), 'doctor', 'useState', '--root', p.root], { encoding: 'utf8' })
    }
    catch (error: any) {
      out = error.stdout
      code = error.status
    }
    expect(code).toBe(1)
    expect(out).toContain(`useState: import { useState } from 'react'  (from preset "react")`)
  })
})
