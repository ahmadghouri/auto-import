import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { init, parseJsonc } from '../src/commands/init'
import { fixture } from './helpers'

const projects: Array<{ cleanup: () => void }> = []
function project(name: string, files: Record<string, string>): ReturnType<typeof fixture> {
  const p = fixture(name, files)
  projects.push(p)
  return p
}
afterAll(() => projects.forEach(p => p.cleanup()))

const PKG = '@ahmadghouri/auto-import'
const pkg = (extra: Record<string, unknown>): string => JSON.stringify({ name: 'app', ...extra }, null, 2)
const read = (root: string, file: string): string => readFileSync(join(root, file), 'utf8')

describe('init', () => {
  it('a Vite app: config file, plugin, tsconfig.app.json include, .d.ts', () => {
    const p = project('init-vite', {
      'package.json': pkg({ type: 'module', dependencies: { react: '19' }, devDependencies: { vite: '8', typescript: '5' } }),
      'vite.config.ts': `import react from '@vitejs/plugin-react'\nimport { defineConfig } from 'vite'\n\nexport default defineConfig({\n  plugins: [react()],\n})\n`,
      'tsconfig.json': `{\n  "files": [],\n  "references": [{ "path": "./tsconfig.app.json" }, { "path": "./tsconfig.node.json" }]\n}\n`,
      'tsconfig.app.json': `{\n  // app code\n  "compilerOptions": { "jsx": "react-jsx" },\n  "include": ["src/main.tsx"],\n}\n`,
      'tsconfig.node.json': `{ "include": ["vite.config.ts"] }\n`,
      'src/components/Card.tsx': `export function Card() { return null }\n`,
      'src/main.tsx': '',
    })
    const result = init(p.root)
    expect(result.framework).toBe('vite')
    expect(result.install).toBe(`npm install -D ${PKG}`)
    expect(result.manual).toEqual([])

    const vite = read(p.root, 'vite.config.ts')
    expect(vite).toContain(`import { defineConfig } from 'vite'\nimport AutoImport from '${PKG}/vite'\n`)
    expect(vite).toContain('plugins: [AutoImport(), react()]')

    const tsconfig = parseJsonc(read(p.root, 'tsconfig.app.json'))
    expect(tsconfig.include).toEqual(['src/auto-imports.d.ts', 'src/main.tsx'])
    expect(read(p.root, 'tsconfig.node.json')).toBe(`{ "include": ["vite.config.ts"] }\n`)

    const config = read(p.root, 'auto-import.config.ts')
    expect(config).toContain(`// imports: ['react'],`)
    expect(config).toContain(`// dirs: ['src/components'],`)
    expect(read(p.root, 'src/auto-imports.d.ts')).toContain('Card')
  })

  it('is idempotent: a second run changes nothing', () => {
    const p = project('init-twice', {
      'package.json': pkg({ devDependencies: { vite: '8', [PKG]: '1' } }),
      'vite.config.mjs': `export default {}\n`,
    })
    const first = init(p.root)
    expect(first.install).toBeNull()
    expect(read(p.root, 'vite.config.mjs')).toBe(`import AutoImport from '${PKG}/vite'\nexport default {\n  plugins: [AutoImport()],\n}\n`)
    expect(existsSync(join(p.root, 'auto-import.config.mjs'))).toBe(true) // not "type": "module"

    const second = init(p.root)
    expect(second.changes).toEqual([])
    expect(second.skipped).toHaveLength(2)
  })

  it('--dry-run writes nothing', () => {
    const p = project('init-dry', {
      'package.json': pkg({ devDependencies: { vite: '8' } }),
      'vite.config.js': `export default { plugins: [] }\n`,
    })
    const result = init(p.root, { dryRun: true })
    expect(result.changes.map(c => c.what)).toHaveLength(2)
    expect(read(p.root, 'vite.config.js')).toBe(`export default { plugins: [] }\n`)
    expect(existsSync(join(p.root, 'auto-import.config.mjs'))).toBe(false)
  })

  it('a Next.js app (ESM): wraps the default export', () => {
    const p = project('init-next', {
      'package.json': pkg({ dependencies: { next: '16', react: '19' } }),
      'next.config.mjs': `/** @type {import('next').NextConfig} */\nconst nextConfig = { reactStrictMode: true }\n\nexport default nextConfig\n`,
      'components/Nav.jsx': `export default function Nav() { return null }\n`,
      'pnpm-lock.yaml': '',
    })
    const result = init(p.root)
    expect(result.install).toBe(`pnpm add -D ${PKG}`)
    const next = read(p.root, 'next.config.mjs')
    expect(next).toBe(`import { withAutoImport } from '${PKG}/next'\n/** @type {import('next').NextConfig} */\nconst nextConfig = { reactStrictMode: true }\n\nexport default withAutoImport()(nextConfig)\n`)
  })

  it('a Next.js app (CommonJS): wraps module.exports, adds require', () => {
    const p = project('init-next-cjs', {
      'package.json': pkg({ dependencies: { next: '16' } }),
      'next.config.js': `const path = require('node:path')\nmodule.exports = { output: 'standalone' }\n`,
    })
    init(p.root)
    expect(read(p.root, 'next.config.js')).toBe(`const path = require('node:path')\nconst { withAutoImport } = require('${PKG}/next')\nmodule.exports = withAutoImport()({ output: 'standalone' })\n`)
  })

  it('an Express app: adds --import to the node scripts, keeps the indentation', () => {
    const p = project('init-express', {
      'package.json': JSON.stringify({ name: 'api', type: 'module', dependencies: { express: '5' }, scripts: { dev: 'node --watch src/server.js', start: 'NODE_ENV=production node src/server.js', lint: 'eslint .' } }, null, 4),
      'src/controllers/users.js': `export function list() {}\n`,
    })
    const result = init(p.root)
    expect(result.install).toBe(`npm install ${PKG}`) // a runtime dependency, not -D
    const json = JSON.parse(read(p.root, 'package.json'))
    expect(json.scripts).toEqual({
      dev: `node --import ${PKG}/register --watch src/server.js`,
      start: `NODE_ENV=production node --import ${PKG}/register src/server.js`,
      lint: 'eslint .',
    })
    expect(read(p.root, 'package.json')).toMatch(/^ {4}"name"/m)
    expect(read(p.root, 'auto-import.config.js')).toContain(`{ path: 'src/controllers', namespace: true }`)
  })

  it('says what to do by hand when it cannot patch the file', () => {
    const p = project('init-manual', {
      'package.json': pkg({ devDependencies: { vite: '8' } }),
      'vite.config.js': `import config from './shared.js'\nexport default config\n`,
    })
    const result = init(p.root)
    expect(result.manual).toHaveLength(1)
    expect(result.manual[0]).toContain('AutoImport()')
    expect(read(p.root, 'vite.config.js')).toBe(`import config from './shared.js'\nexport default config\n`)
  })

  it('leaves an existing config alone', () => {
    const p = project('init-existing', {
      'package.json': pkg({ 'devDependencies': { vite: '8' }, 'auto-import': { imports: ['react'] } }),
      'vite.config.js': `export default { plugins: [] }\n`,
    })
    const result = init(p.root)
    expect(result.skipped[0]).toContain('package.json "auto-import"')
    expect(result.changes.map(c => c.file)).toEqual([join(p.root, 'vite.config.js')])
  })

  it('runs from the CLI with --dry-run', () => {
    const p = project('init-cli', {
      'package.json': pkg({ devDependencies: { vite: '8' } }),
    })
    const out = execFileSync(process.execPath, [resolve(__dirname, '../dist/cli.mjs'), 'init', '--dry-run', '--root', p.root], { encoding: 'utf8' })
    expect(out).toContain('Project: vite')
    expect(out).toContain('nothing written')
    expect(out).toContain(`+ import AutoImport from '${PKG}/vite'`)
    expect(existsSync(join(p.root, 'vite.config.mjs'))).toBe(false)
  })
})
