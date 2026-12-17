import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync, rmSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { afterAll, describe, expect, it, vi } from 'vitest'
import { AutoImportContext } from '../src/core/context'
import { nameFromFile, scanFile } from '../src/core/scan'
import { fixture } from './helpers'

const project = fixture('dirs', {
  'tsconfig.json': JSON.stringify({
    compilerOptions: {
      target: 'es2022',
      module: 'esnext',
      moduleResolution: 'bundler',
      jsx: 'react-jsx',
      strict: true,
      noEmit: true,
      allowJs: true,
      skipLibCheck: false,
      types: ['react'],
      typeRoots: [resolve(__dirname, '../node_modules/@types')],
    },
    include: ['src'],
  }),
  'src/components/Button.tsx': `export default function Button(props: { label: string }) { return <button>{props.label}</button> }\n`,
  'src/components/Button.test.tsx': `export const NotAComponent = 1\n`,
  'src/components/Card/index.tsx': `export function Card(p: { children?: ReactNode }) { return <div>{p.children}</div> }\nexport const CardHeader = () => <h2 />\nexport type CardProps = { a: 1 }\nexport interface CardOptions { b: 2 }\n`,
  'src/components/user-avatar.tsx': `export default () => <img alt="" />\n`,
  'src/components/index.ts': `export * from './Card'\nexport { default as Button } from './Button'\n`,
  'src/hooks/useToggle.ts': `export default function useToggle(initial = false) { const [on, set] = useState(initial); return [on, () => set(v => !v)] as const }\n`,
  'src/utils/format.ts': `export const formatPrice = (n: number): string => \`$\${n.toFixed(2)}\`\nexport function slugify(s: string): string { return s.toLowerCase() }\nconst local = 1\nexport { local as renamedLocal }\n`,
  'src/services/user.service.cjs': `function createUser(name) { return { name } }\nmodule.exports = { createUser, getUser() { return null } }\n`,
  'src/services/db.cjs': `module.exports = function connect() { return 'db' }\n`,
  'src/services/config.cjs': `exports.port = 3000\nmodule.exports.host = 'localhost'\n`,
})

afterAll(() => project.cleanup())

function makeCtx(extra: object = {}): AutoImportContext {
  return new AutoImportContext({
    root: project.root,
    imports: ['react'],
    dirs: ['src/components', 'src/hooks', 'src/utils', 'src/services'],
    registry: true,
    eslintGlobals: true,
    ...extra,
  })
}

describe('nameFromFile', () => {
  it('derives names for anonymous default exports', () => {
    expect(nameFromFile('/a/Button.tsx')).toBe('Button')
    expect(nameFromFile('/a/user-avatar.tsx')).toBe('UserAvatar')
    expect(nameFromFile('/a/user.service.ts')).toBe('userService')
    expect(nameFromFile('/a/Card/index.tsx')).toBe('Card')
    expect(nameFromFile('/a/404.ts')).toBeNull()
  })
})

describe('scanFile', () => {
  it('reads ESM exports, marks types and skips re-exports', () => {
    const names = (file: string) => scanFile(join(project.root, file)).map(e => `${e.as}:${e.name}${e.type ? ':type' : ''}`)
    expect(names('src/components/Card/index.tsx')).toEqual(['Card:Card', 'CardHeader:CardHeader', 'CardProps:CardProps:type', 'CardOptions:CardOptions:type'])
    expect(names('src/components/index.ts')).toEqual([])
    expect(names('src/utils/format.ts')).toEqual(['formatPrice:formatPrice', 'slugify:slugify', 'renamedLocal:renamedLocal'])
    expect(names('src/components/user-avatar.tsx')).toEqual(['UserAvatar:default'])
  })

  it('reads CommonJS exports', () => {
    const scan = (file: string) => scanFile(join(project.root, file)).map(e => `${e.as}:${e.name}:${e.format}`)
    expect(scan('src/services/user.service.cjs')).toEqual(['createUser:createUser:cjs', 'getUser:getUser:cjs', 'userService:default:cjs'])
    expect(scan('src/services/db.cjs')).toEqual(['connect:default:cjs'])
    expect(scan('src/services/config.cjs')).toEqual(['port:port:cjs', 'host:host:cjs', 'config:default:cjs'])
  })
})

describe('dirs', () => {
  const ctx = makeCtx()
  ctx.refresh()

  it('collects names from folders, ignoring tests and barrels', () => {
    const fromDirs = ctx.entries.filter(e => e.file).map(e => e.as)
    expect(fromDirs).toEqual(['Button', 'Card', 'CardHeader', 'CardOptions', 'CardProps', 'UserAvatar', 'config', 'connect', 'createUser', 'formatPrice', 'getUser', 'host', 'port', 'renamedLocal', 'slugify', 'useToggle', 'userService'])
  })

  it('injects relative imports with real extensions', () => {
    const app = join(project.root, 'src/App.tsx')
    const out = ctx.transform(`export function App() { const [on, toggle] = useToggle(); return <Card><CardHeader /><Button label={formatPrice(1)} /><UserAvatar /></Card> }`, app)!
    const firstLine = out.code.split('\n')[0]!
    expect(firstLine).toContain('import Button from "./components/Button.tsx";')
    expect(firstLine).toContain('import { Card, CardHeader } from "./components/Card/index.tsx";')
    expect(firstLine).toContain('import UserAvatar from "./components/user-avatar.tsx";')
    expect(firstLine).toContain('import useToggle from "./hooks/useToggle.ts";')
    expect(firstLine).toContain('import { formatPrice } from "./utils/format.ts";')
  })

  it('a component file can use another one, but never imports itself', () => {
    const file = join(project.root, 'src/components/Card/index.tsx')
    const out = ctx.transform(readFileSync(file, 'utf8').replace('<h2 />', '<h2><Button label="x" /></h2>'), file)!
    expect(out.code).toContain('import Button from "../Button.tsx";')
    expect(out.code).not.toContain('import { Card')
  })

  it('injects require() for CommonJS files', () => {
    const file = join(project.root, 'src/services/order.cjs')
    const out = ctx.transform(`module.exports = function order() { connect(); return createUser(host) }`, file)!
    expect(out.code).toContain('const { host } = require("./config.cjs");')
    expect(out.code).toContain('const connect = require("./db.cjs");')
    expect(out.code).toContain('const { createUser } = require("./user.service.cjs");')
  })

  it('writes the .d.ts, registry and ESLint globals', () => {
    const dts = readFileSync(ctx.dtsFile!, 'utf8')
    expect(ctx.dtsFile).toBe(`${project.root}/src/auto-imports.d.ts`)
    expect(dts).toContain(`const Button: typeof import('./components/Button.js') extends { default: infer D } ? D : typeof import('./components/Button.js')`)
    expect(dts).toContain(`const Card: typeof import('./components/Card/index.js')['Card']`)
    expect(dts).toContain(`const connect: typeof import('./services/db.cjs') extends { default: infer D } ? D : typeof import('./services/db.cjs')`)
    expect(dts).toContain(`const useState: typeof import('react')['useState']`)
    expect(dts).toMatch(/export type \{ [^}]*ChangeEvent, ComponentProps[^}]* \} from 'react'/)

    const registry = readFileSync(ctx.registryFile!, 'utf8')
    expect(ctx.registryFile).toBe(`${project.root}/src/auto-imports.registry.ts`)
    expect(registry).toContain(`export { default as Button } from './components/Button.tsx'`)
    expect(registry).toContain(`export { Card, CardHeader } from './components/Card/index.tsx'`)
    expect(registry).toMatch(/export \{ [^}]*useState[^}]* \} from 'react'/)
    expect(registry).toContain(`export type { CardOptions, CardProps } from './components/Card/index.tsx'`)
    expect(dts).toContain(`export type { CardOptions, CardProps } from './components/Card/index.js'`)

    const eslint = JSON.parse(readFileSync(ctx.eslintFile!, 'utf8'))
    expect(eslint.globals.Button).toBe('readonly')
    expect(eslint.globals.ReactNode).toBeUndefined()
  })

  it('the generated .d.ts and registry type-check with real TypeScript', () => {
    project.write('src/App.tsx', [
      `export function App() {`,
      `  const [on, toggle] = useToggle()`,
      `  const [count, setCount] = useState<number>(0)`,
      `  const node: ReactNode = <Card><CardHeader /><Button label={formatPrice(count)} /><UserAvatar /></Card>`,
      `  const props: CardProps = { a: 1 }, options: CardOptions = { b: 2 }`,
      `  console.log(props, options)`,
      `  return <div onClick={() => { toggle(); setCount(c => c + 1) }}>{on ? node : slugify('A')}</div>`,
      `}`,
      `export const wrong = () => <Button label={42} />`,
    ].join('\n'))
    project.write('src/Manual.tsx', `import { Button, useState } from './auto-imports.registry'\nexport const M = () => { useState(0); return <Button label="ok" /> }\n`)
    const tsc = resolve(__dirname, '../node_modules/typescript/bin/tsc')
    let output = ''
    try {
      execFileSync(process.execPath, [tsc, '-p', project.root], { encoding: 'utf8' })
    }
    catch (error) {
      output = String((error as { stdout?: string }).stdout)
    }
    // Exactly one error: the deliberate `label={42}`. Everything else resolved through the globals.
    expect(output).toContain('src/App.tsx(9,')
    expect(output.trim().split('\n').filter(l => l.includes('error TS'))).toHaveLength(1)
  })

  it('picks up new and deleted files on refresh', () => {
    project.write('src/components/Badge.tsx', `export const Badge = () => <span />\n`)
    ctx.markDirty()
    expect(ctx.refresh()).toBe(true)
    expect(ctx.entry('Badge')?.from).toBe(`${project.root}/src/components/Badge.tsx`)
    expect(readFileSync(ctx.dtsFile!, 'utf8')).toContain('const Badge:')

    rmSync(join(project.root, 'src/components/Badge.tsx'))
    ctx.markDirty()
    expect(ctx.refresh()).toBe(true)
    expect(ctx.entry('Badge')).toBeUndefined()

    ctx.markDirty()
    expect(ctx.refresh()).toBe(false)
  })

  it('warns once on conflicts; your own files beat presets', () => {
    project.write('src/hooks/useId.ts', `export const useId = () => 'mine'\n`)
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const c = makeCtx({ dts: false, registry: false, eslintGlobals: false })
    c.refresh()
    c.markDirty()
    c.refresh()
    expect(c.entry('useId')?.from).toBe(`${project.root}/src/hooks/useId.ts`)
    expect(warn).toHaveBeenCalledTimes(1)
    expect(String(warn.mock.calls[0]![0])).toContain('"useId" from preset "react" is ignored')
    warn.mockRestore()
    rmSync(join(project.root, 'src/hooks/useId.ts'))
  })

  it('reads every way of exporting a type, and prefers the value on a name clash', () => {
    project.write('src/types/all.ts', [
      `interface Local { a: 1 }`,
      `type Alias = string`,
      `export { Local, type Alias as Renamed }`,
      `type Hidden = number`,
      `export type { Hidden }`,
      `export default interface Settings { c: 3 }`,
      `export const Both = 1`,
      `export type Both = number`,
    ].join('\n'))
    const entries = scanFile(join(project.root, 'src/types/all.ts')).map(e => `${e.as}:${e.name}:${e.type ? 'type' : 'value'}`)
    expect(entries).toEqual(['Both:Both:value', 'Local:Local:type', 'Renamed:Renamed:type', 'Hidden:Hidden:type', 'Settings:default:type'])
    rmSync(join(project.root, 'src/types'), { recursive: true })
  })

  it('never lets a file in dirs replace a built-in global', () => {
    project.write('src/globals/Map.tsx', `export default function Map() { return <div /> }\n`)
    project.write('src/globals/fetch.ts', `export function fetch() { return 1 }\nexport const Event = 1\nexport const status = 'ok'\n`)
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const c = new AutoImportContext({ root: project.root, dts: false, dirs: ['src/globals'], imports: [{ 'my-lib': ['Image'] }] })
    c.refresh()
    expect(c.entries.map(e => e.as)).toEqual(['Image', 'status'])
    expect(c.transform('const m = new Map(); fetch("/"); new Event("x")', `${project.root}/src/a.ts`)).toBeNull()
    expect(warn.mock.calls.map(call => String(call[0]))).toEqual(expect.arrayContaining([
      expect.stringContaining('"Map" from'),
      expect.stringContaining('"fetch" from'),
      expect.stringContaining('"Event" from'),
    ]))
    warn.mockRestore()
    rmSync(join(project.root, 'src/globals'), { recursive: true })
  })

  it('rewrites the stamp file only when the names change, and other contexts notice', async () => {
    const options = { root: project.root, dts: false, dirs: ['src/hooks'] } as const
    const a = new AutoImportContext(options)
    const b = new AutoImportContext(options)
    expect(a.stampFile).toBe(b.stampFile)
    expect(a.stampFile.startsWith(project.root)).toBe(false) // no generated file: a temp file instead
    a.refresh()
    b.refresh()
    const before = readFileSync(a.stampFile, 'utf8')

    a.markDirty()
    a.refresh()
    expect(readFileSync(a.stampFile, 'utf8')).toBe(before)
    expect(b.refreshIfNeeded()).toBe(false)

    await new Promise(r => setTimeout(r, 20)) // a different mtime on coarse file systems
    project.write('src/hooks/useFresh.ts', `export const useFresh = () => 1\n`)
    a.markDirty()
    expect(a.refresh()).toBe(true)
    expect(readFileSync(a.stampFile, 'utf8')).not.toBe(before)
    // b has no watcher and staleAfter = Infinity: the stamp alone makes it rescan.
    expect(b.refreshIfNeeded()).toBe(true)
    expect(b.entry('useFresh')).toBeDefined()
    rmSync(join(project.root, 'src/hooks/useFresh.ts'))
  })

  it('accepts a single file in dirs', () => {
    const c = new AutoImportContext({ root: project.root, dts: false, dirs: ['src/hooks/useToggle.ts'] })
    c.refresh()
    expect(c.entries.map(e => e.as)).toEqual(['useToggle'])
    expect(c.isDirFile(`${project.root}/src/hooks/useToggle.ts`)).toBe(true)
    expect(c.isDirFile(`${project.root}/src/utils/format.ts`)).toBe(false)
  })

  it('exposes a namespace folder only under file names', () => {
    const c = new AutoImportContext({
      root: project.root,
      dts: false,
      dirs: ['src/hooks', { path: 'src/services', namespace: true }, { path: 'src/utils', namespace: true }, '!src/services/db.cjs'],
    })
    c.refresh()
    expect(c.entries.map(e => `${e.as}:${e.name}`)).toEqual(['config:default', 'format:*', 'useToggle:default', 'userService:default'])
    expect(c.isDirFile(`${project.root}/src/services/config.cjs`)).toBe(true)
    expect(c.isDirFile(`${project.root}/src/services/db.cjs`)).toBe(false)

    const esm = c.transform('export const a = format.slugify(userService.getUser())', `${project.root}/src/pages/a.ts`)!.code
    expect(esm).toContain('import * as format from "../utils/format.ts";')
    expect(esm).toContain('import userService from "../services/user.service.cjs";')
    const cjs = c.transform('module.exports = format.slugify(config.port)', `${project.root}/src/pages/b.cjs`)!.code
    expect(cjs).toContain('const format = require("../utils/format.ts");')
    expect(cjs).toContain('const config = require("../services/config.cjs");')
  })

  it('does not write files that are switched off', () => {
    const c = new AutoImportContext({ root: project.root, dts: 'types/custom.d.ts', imports: ['react'] })
    c.refresh()
    expect(existsSync(join(project.root, 'types/custom.d.ts'))).toBe(true)
    expect(c.registryFile).toBeNull()
  })
})
