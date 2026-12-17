import { execFileSync, spawn } from 'node:child_process'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { afterAll, describe, expect, it, vi } from 'vitest'
import { findConfigRoot } from '../src/core/config'
import { AutoImportContext, prologueEnd } from '../src/core/context'
import { nameFromFile, scanFile } from '../src/core/scan'
import { isValidIdentifier, slash } from '../src/core/utils'
import { detectPhase, withAutoImport } from '../src/next'
import { fixture } from './helpers'

const dist = resolve(__dirname, '../dist')
const projects: Array<{ cleanup: () => void }> = []
function project(name: string, files: Record<string, string>): ReturnType<typeof fixture> {
  const p = fixture(name, files)
  projects.push(p)
  return p
}
afterAll(() => projects.forEach(p => p.cleanup()))

describe('writing generated files', () => {
  it('never shows another process half a file', async () => {
    const p = project('atomic', {})
    const dts = join(p.root, 'auto-imports.d.ts')
    // Each writer flips the .d.ts between two contents as fast as it can.
    const writer = `
      const { AutoImportContext } = await import(${JSON.stringify(pathToFileURL(join(dist, 'index.mjs')).href)})
      const a = new AutoImportContext({ root: ${JSON.stringify(p.root)}, dts: ${JSON.stringify(dts)}, imports: ['react'] })
      const b = new AutoImportContext({ root: ${JSON.stringify(p.root)}, dts: ${JSON.stringify(dts)}, imports: ['react', 'node', 'next', 'express'] })
      a.refresh(); b.refresh()
      for (let i = 0; i < 150; i++) { a.markDirty(); a.writeFiles(); b.writeFiles() }
    `
    const children = Array.from({ length: 3 }, () => spawn(process.execPath, ['--input-type=module', '-e', writer], { stdio: 'inherit' }))
    const done = Promise.all(children.map(c => new Promise(r => c.on('exit', r))))
    let finished = false
    void done.then(() => { finished = true })

    const seen = new Set<string>()
    while (!finished) {
      try {
        seen.add(readFileSync(dts, 'utf8'))
      }
      catch {} // not created yet, or Windows refused the read during a rename
      // Read as often as a busy editor or bundler would. A reader that never lets go for
      // 1.5 s makes writeIfChanged fall back to writing in place (see utils.ts).
      await new Promise(r => setTimeout(r, 1))
    }
    // Every read was one of the two complete files: no empty or cut-off content.
    expect(seen.size).toBeGreaterThan(0)
    for (const content of seen) {
      expect(content.startsWith('/* eslint-disable */')).toBe(true)
      expect(content.endsWith('}\n')).toBe(true)
    }
    expect(seen.size).toBeLessThanOrEqual(2)
    expect(readdirSync(p.root).filter(f => f.endsWith('.tmp'))).toEqual([])
  }, 60_000)

  it('warns instead of failing when a file cannot be written', () => {
    const p = project('readonly', { 'blocked': 'a file where a folder should be' })
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const ctx = new AutoImportContext({ root: p.root, dts: 'blocked/auto-imports.d.ts', imports: ['react'] })
    expect(() => ctx.refresh()).not.toThrow()
    expect(String(warn.mock.calls[0]?.[0])).toContain('Could not write')
    expect(ctx.transform('useState()', `${p.root}/a.ts`)?.code).toContain('from "react"')
    warn.mockRestore()
  })
})

describe('Next.js phases', () => {
  it('reads the phase from Next.js, NEXT_PHASE or the next command', () => {
    expect(detectPhase('phase-development-server')).toBe('phase-development-server')
    expect(detectPhase(undefined, [], { NEXT_PHASE: 'phase-production-build' })).toBe('phase-production-build')
    expect(detectPhase(undefined, ['node', '/app/node_modules/.bin/next', 'start', '-p', '3000'], {})).toBe('phase-production-server')
    expect(detectPhase(undefined, ['node', 'C:\\app\\node_modules\\next\\dist\\bin\\next', '--turbopack', 'dev'], {})).toBe('phase-development-server')
    expect(detectPhase(undefined, ['node', '/app/node_modules/.bin/next', 'lint'], {})).toBe('command-lint')
    expect(detectPhase(undefined, ['node', '/app/server.js'], {})).toBeNull()
  })

  it('writes nothing during `next start`, but still configures the loaders', async () => {
    const p = project('next-start', { 'tsconfig.json': '{}', 'components/Hello.tsx': 'export const Hello = () => null\n' })
    const config = withAutoImport({ root: p.root, imports: ['react'], dirs: ['components'] })(
      async () => ({ reactStrictMode: true }),
    ) as unknown as (phase: string, ctx: { defaultConfig: object }) => Promise<Record<string, any>>
    const started = await config('phase-production-server', { defaultConfig: {} })
    expect(started.turbopack.rules['*.tsx']).toBeDefined()
    expect(existsSync(join(p.root, 'auto-imports.d.ts'))).toBe(false)

    await config('phase-production-build', { defaultConfig: {} })
    expect(readFileSync(join(p.root, 'auto-imports.d.ts'), 'utf8')).toContain('const Hello:')
  })
})

describe('finding the config', () => {
  const p = project('find-config', {
    'package.json': JSON.stringify({ name: 'monorepo', private: true }),
    'apps/api/auto-import.config.json': JSON.stringify({ imports: ['node'], dirs: ['src/services'], dts: true }),
    'apps/api/tsconfig.json': '{}',
    'apps/api/src/services/greet.ts': `export const greet = (name: string): string => 'hello ' + name\n`,
    'apps/api/src/server.ts': `console.log(greet(basename('/x/' + 'api')))\n`,
    'apps/web/package.json': JSON.stringify({ 'auto-import': { imports: ['react'] } }),
  })

  it('walks up from each start folder and stops at the first config', () => {
    expect(slash(findConfigRoot([join(p.root, 'apps/api/src/services')])!)).toBe(`${p.root}/apps/api`)
    expect(slash(findConfigRoot([join(p.root, 'apps/web')])!)).toBe(`${p.root}/apps/web`)
    // The first start folder with a config wins.
    expect(slash(findConfigRoot([join(p.root, 'apps'), join(p.root, 'apps/web')])!)).toBe(`${p.root}/apps/web`)
    expect(findConfigRoot([join(p.root, 'node_modules/x')])).toBeNull()
  })

  it('the Node.js loader finds the config next to the script, run from the monorepo root', () => {
    const register = pathToFileURL(join(dist, 'register.mjs')).href
    const out = execFileSync(process.execPath, ['--import', register, 'apps/api/src/server.ts'], { cwd: p.root, encoding: 'utf8' })
    expect(out.trim()).toBe('hello api')
  })

  it('the CLI finds the config from a subfolder', () => {
    const out = execFileSync(process.execPath, [join(dist, 'cli.mjs')], { cwd: join(p.root, 'apps/api/src'), encoding: 'utf8' })
    expect(out).toContain('1 from your dirs')
    expect(readFileSync(join(p.root, 'apps/api/src/auto-imports.d.ts'), 'utf8')).toContain('const greet:')
  })
})

describe('unicode names', () => {
  it('accepts Unicode identifiers and file names', () => {
    expect(isValidIdentifier('Größe')).toBe(true)
    expect(isValidIdentifier('مقدار')).toBe(true)
    expect(isValidIdentifier('ñandú')).toBe(true)
    expect(isValidIdentifier('9lives')).toBe(false)
    expect(isValidIdentifier('my-name')).toBe(false)
    expect(isValidIdentifier('class')).toBe(false)
    expect(nameFromFile('/a/größen-rechner.ts')).toBe('größenRechner')
    expect(nameFromFile('/a/Über.tsx')).toBe('Über')
  })

  it('scans and injects Unicode exports, but not inside longer names', () => {
    const p = project('unicode', { 'src/utils/maße.ts': `export const Größe = 1\nexport default function berechne() { return 2 }\n` })
    const ctx = new AutoImportContext({ root: p.root, dts: false, dirs: ['src/utils'] })
    ctx.refresh()
    expect(ctx.entries.map(e => e.as)).toEqual(['Größe', 'berechne'])
    const out = ctx.transform('export const x = Größe + berechne()', `${p.root}/src/a.ts`)!.code
    expect(out).toContain('import berechne, { Größe } from "./utils/maße.ts";')
    expect(ctx.transform('export const MaxGröße = 1', `${p.root}/src/b.ts`)).toBeNull()
  })
})

describe('index files in a dirs folder', () => {
  it('are not named after the dirs folder itself, only after their own subfolder', () => {
    const p = project('index-names', {
      'src/lib/index.ts': `export default () => 'root index'\nexport const named = 1\n`,
      'src/lib/Card/index.tsx': `export default () => null\n`,
      'src/app.ts': `export default () => 'single file'\n`,
    })
    const ctx = new AutoImportContext({ root: p.root, dts: false, dirs: ['src/lib', 'src/app.ts'] })
    ctx.refresh()
    expect(ctx.entries.map(e => `${e.as}:${e.name}`)).toEqual(['Card:default', 'app:default', 'named:named'])
    // Outside the scanner, the old naming still applies.
    expect(scanFile(join(p.root, 'src/lib/index.ts')).map(e => e.as)).toEqual(['lib', 'named'])
    expect(scanFile(join(p.root, 'src/lib/index.ts'), undefined, false, false).map(e => e.as)).toEqual(['named'])
  })
})

describe('quick check (performance)', () => {
  const ctx = new AutoImportContext({ root: '/p', dts: false, imports: ['react', 'node'] })
  ctx.refresh()

  it('finds where the code starts', () => {
    expect(prologueEnd(`'use client'\nuseState()`)).toBe(13)
    expect(prologueEnd(`#!/usr/bin/env node\n// c\n/* d */\n"use strict";\nx`)).toBe(`#!/usr/bin/env node\n// c\n/* d */\n"use strict";\n`.length)
    expect(prologueEnd(`'a' + useState`)).toBe(0) // an expression, not a directive
    expect(prologueEnd('\uFEFF  x')).toBe(3)
  })

  it('skips files whose names only appear as properties or in the prologue', () => {
    expect(ctx.mayNeedImports(`'use client'\nexport const a = 1`)).toBe(false)
    expect(ctx.mayNeedImports(`export const s = list.join(',') + p.then(x).resolve + a?.stat`)).toBe(false)
    expect(ctx.mayNeedImports(`export const s = list\n  .join(',')`)).toBe(false)
  })

  it('never skips a real reference', () => {
    expect(ctx.mayNeedImports(`'use client'\nuseState()`)).toBe(true)
    expect(ctx.mayNeedImports(`const a = [...useState]`)).toBe(true)
    expect(ctx.mayNeedImports(`const a = [... useState]`)).toBe(true)
    expect(ctx.mayNeedImports(`// read the docs.\nuseState()`)).toBe(true)
    expect(ctx.mayNeedImports(`x.y; join('a')`)).toBe(true)
    expect(ctx.mayNeedImports(`'a' + useState`)).toBe(true)
  })

  it('gives the same result for files transformed twice', () => {
    const code = `export const A = () => useState(0)`
    const first = ctx.transform(code, '/p/src/A.tsx')!.code
    expect(ctx.transform(code, '/p/src/A.tsx')!.code).toBe(first)
    expect(ctx.transform(code.replace('useState', 'useRef'), '/p/src/A.tsx')!.code).toContain('useRef')
  })
})
