import { build } from 'vite'
import { afterAll, describe, expect, it } from 'vitest'
import { AutoImportContext } from '../src/core/context'
import { detectDefaults } from '../src/core/detect'
import AutoImport from '../src/vite'
import { fixture } from './helpers'

const projects: Array<{ cleanup: () => void }> = []
function project(name: string, files: Record<string, string>): ReturnType<typeof fixture> {
  const p = fixture(name, files)
  projects.push(p)
  return p
}
afterAll(() => projects.forEach(p => p.cleanup()))

const pkg = (deps: Record<string, string>, devDeps: Record<string, string> = {}): string =>
  JSON.stringify({ name: 'app', dependencies: deps, devDependencies: devDeps })

describe('detectDefaults', () => {
  it('a Next.js app: presets from package.json, folders at the root', () => {
    const p = project('detect-next', {
      'package.json': pkg({ 'next': '16', 'react': '19', 'react-dom': '19', 'zustand': '5', 'clsx': '2' }),
      'components/Button.tsx': '',
      'lib/format.ts': '',
      'hooks/useX.ts': '',
      'app/page.tsx': '',
    })
    const d = detectDefaults(p.root)
    expect(d.framework).toBe('next')
    expect(d.imports).toEqual(['react', 'react-dom', 'next', 'zustand', 'clsx'])
    expect(d.dirs).toEqual(['components', 'hooks', 'lib']) // never app/ or pages/
  })

  it('a Vite app: folders under src', () => {
    const p = project('detect-vite', {
      'package.json': pkg({ 'react': '19', '@tanstack/react-query': '5', 'react-hook-form': '7', 'zod': '4', 'motion': '12' }, { vite: '8' }),
      'src/components/Card.tsx': '',
      'src/utils/money.ts': '',
      'src/services/api.ts': '',
    })
    const d = detectDefaults(p.root)
    expect(d.framework).toBe('vite')
    expect(d.imports).toEqual(['react', '@tanstack/react-query', 'react-hook-form', 'zod', 'motion'])
    expect(d.dirs).toEqual(['src/components', 'src/utils', 'src/services'])
  })

  it('an Express server: node helpers, and namespaces for services and controllers', () => {
    const p = project('detect-express', {
      'package.json': pkg({ express: '5', mongoose: '8', axios: '1' }),
      'src/middleware/auth.js': '',
      'src/models/User.js': '',
      'src/services/auth.service.js': '',
      'src/controllers/auth.controller.js': '',
    })
    const d = detectDefaults(p.root)
    expect(d.framework).toBe('express')
    expect(d.imports).toEqual(['express', 'axios', 'mongoose', 'node'])
    expect(d.dirs).toEqual([
      { path: 'src/services', namespace: true },
      'src/middleware',
      'src/models',
      { path: 'src/controllers', namespace: true },
    ])
  })

  it('nothing to detect without a package.json or folders', () => {
    const p = project('detect-empty', { 'readme.md': '' })
    expect(detectDefaults(p.root)).toEqual({ framework: 'unknown', imports: [], dirs: [] })
  })
})

describe('detect in the context', () => {
  const p = project('detect-ctx', {
    'package.json': pkg({ react: '19', clsx: '2' }, { vite: '8' }),
    'src/components/Button.tsx': `export default function Button() { return null }\n`,
  })

  it('fills in imports and dirs you leave out', () => {
    const ctx = new AutoImportContext({ root: p.root, dts: false })
    expect(ctx.detected).toEqual({ framework: 'vite', imports: ['react', 'clsx'], dirs: ['src/components'] })
    const out = ctx.transform(`export const A = () => <Button className={clsx('a')} onClick={useCallback(() => {}, [])} />`, `${p.root}/src/A.tsx`)!.code
    expect(out).toContain('import Button from "./components/Button.tsx";')
    expect(out).toContain('import clsx from "clsx";')
    expect(out).toContain('import { useCallback } from "react";')
  })

  it('keeps what you set, and fills in only the rest', () => {
    const ctx = new AutoImportContext({ root: p.root, dts: false, imports: ['react'] })
    expect(ctx.detected).toEqual({ framework: 'vite', imports: null, dirs: ['src/components'] })
    expect(ctx.options.imports).toEqual(['react'])
  })

  it('`[]` and `detect: false` turn it off', () => {
    const empty = new AutoImportContext({ root: p.root, dts: false, imports: [], dirs: [] })
    empty.refresh()
    expect(empty.detected).toBeNull()
    expect(empty.entries).toEqual([])

    const off = new AutoImportContext({ root: p.root, dts: false, detect: false })
    off.refresh()
    expect(off.detected).toBeNull()
    expect(off.entries).toEqual([])
  })

  it('a Vite build works with AutoImport() and no config at all', async () => {
    const app = project('detect-zero-config', {
      'package.json': pkg({ react: '19' }, { vite: '8' }),
      'index.html': '<script type="module" src="/src/main.ts"></script>',
      'src/main.ts': `console.log(formatPrice(PRICE), useState)`,
      'src/utils/money.ts': `export const PRICE = 42\nexport function formatPrice(n: number) { return 'ZERO_CONFIG_MARKER' + n }\n`,
    })
    const result = await build({
      root: app.root,
      configFile: false,
      logLevel: 'silent',
      plugins: [AutoImport()],
      build: { write: false, minify: false, rollupOptions: { external: [/^react/] } },
    })
    const outputs = (Array.isArray(result) ? result : [result]) as Array<{ output: Array<{ type: string, code?: string }> }>
    const code = outputs.flatMap(r => r.output).filter(c => c.type === 'chunk').map(c => c.code).join('\n')
    expect(code).toContain('ZERO_CONFIG_MARKER')
    expect(code).toMatch(/from ["']react["']/)
  })
})
