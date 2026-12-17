import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import esbuildPlugin from '../src/esbuild'
import rolldownPlugin from '../src/rolldown'
import rollupPlugin from '../src/rollup'
import rspackPlugin from '../src/rspack'
import webpackPlugin from '../src/webpack'
import { fixture } from './helpers'

// The same small app for every bundler: no import statements, a preset name kept external,
// a named export, a default export and a CommonJS file from `dirs`.
const files = {
  'src/main.js': [
    `export const hook = useState`,
    `export const price = formatPrice(PRICE)`,
    `export const greeting = greet('bundler')`,
    `export const legacy = legacyInfo()`,
  ].join('\n'),
  'src/utils/money.js': `export const PRICE = 42\nexport function formatPrice(n) { return 'FORMAT_MARKER' + n }\n`,
  'src/utils/greet.js': `export default function greet(name) { return 'GREET_MARKER ' + name }\n`,
  'src/utils/legacy.cjs': `module.exports = { legacyInfo() { return 'LEGACY_MARKER' } }\n`,
}

const options = { imports: ['react'] as const, dirs: ['src/utils'], dts: false } as const

function expectApp(code: string, { cjs = true } = {}): void {
  expect(code).toContain('FORMAT_MARKER')
  expect(code).toContain('GREET_MARKER')
  if (cjs)
    expect(code).toContain('LEGACY_MARKER')
  expect(code).toMatch(/["']react["']/) // kept external, so the injected import survives
}

const projects: Array<{ cleanup: () => void }> = []
function project(name: string): ReturnType<typeof fixture> {
  const p = fixture(name, files)
  projects.push(p)
  return p
}
afterAll(() => projects.forEach(p => p.cleanup()))

interface Stats { hasErrors: () => boolean, toString: (o?: unknown) => string }

function webpackConfig(root: string, plugin: unknown): object {
  return {
    mode: 'development',
    devtool: false,
    context: root,
    entry: './src/main.js',
    target: 'node',
    output: { path: join(root, 'dist'), filename: 'main.js', library: { type: 'commonjs2' } },
    externals: { react: 'commonjs react' },
    plugins: [plugin],
    infrastructureLogging: { level: 'error' },
  }
}

function runCompiler(compiler: { run: (cb: (err: Error | null, stats?: Stats) => void) => void, close?: (cb: () => void) => void }): Promise<void> {
  return new Promise((resolve, reject) => {
    compiler.run((err, stats) => {
      compiler.close?.(() => {})
      if (err)
        return reject(err)
      if (stats?.hasErrors())
        return reject(new Error(stats.toString({ all: false, errors: true })))
      resolve()
    })
  })
}

async function waitFor(check: () => boolean, ms = 20_000): Promise<void> {
  const end = Date.now() + ms
  while (!check()) {
    if (Date.now() > end)
      throw new Error('timed out')
    await new Promise(r => setTimeout(r, 100))
  }
}

describe('rollup', () => {
  it('builds with no import statements', async () => {
    const { rollup } = await import('rollup')
    const p = project('rollup')
    // Rollup reads CommonJS only with @rollup/plugin-commonjs: leave the .cjs file out.
    p.write('src/main.js', files['src/main.js'].replace(/\n.*legacyInfo.*/, ''))
    const bundle = await rollup({
      input: join(p.root, 'src/main.js'),
      external: ['react'],
      plugins: [rollupPlugin({ ...options, root: p.root })],
      onwarn: () => {},
    })
    const { output } = await bundle.generate({ format: 'es' })
    expectApp(output[0].code, { cjs: false })
  })
})

describe('rolldown', () => {
  it('builds with no import statements', async () => {
    const { rolldown } = await import('rolldown')
    const p = project('rolldown')
    const bundle = await rolldown({
      input: join(p.root, 'src/main.js'),
      external: ['react'],
      plugins: [rolldownPlugin({ ...options, root: p.root })],
      onwarn: () => {},
    })
    const { output } = await bundle.generate({ format: 'es' })
    expectApp(output[0].code)
  })
})

describe('esbuild', () => {
  it('builds with no import statements', async () => {
    const { build } = await import('esbuild')
    const p = project('esbuild')
    const result = await build({
      absWorkingDir: p.root,
      entryPoints: ['src/main.js'],
      bundle: true,
      write: false,
      format: 'esm',
      platform: 'node',
      external: ['react'],
      logLevel: 'silent',
      plugins: [esbuildPlugin({ ...options, root: p.root })],
    })
    expectApp(result.outputFiles[0]!.text)
  })
})

describe.each([
  ['webpack', async () => (await import('webpack')).default as unknown as (config: object) => any, webpackPlugin],
  ['rspack', async () => (await import('@rspack/core')).rspack as unknown as (config: object) => any, rspackPlugin],
] as const)('%s', (name, load, plugin) => {
  it('builds with no import statements', async () => {
    const create = await load()
    const p = project(name)
    await runCompiler(create(webpackConfig(p.root, plugin({ ...options, root: p.root }))))
    expectApp(readFileSync(join(p.root, 'dist/main.js'), 'utf8'))
  })

  it('in watch mode, rebuilds a file when a name it uses is created', async () => {
    const create = await load()
    const p = project(`${name}-watch`)
    p.write('src/main.js', `export const later = typeof freshHelper === 'function' ? freshHelper() : 'NOT_YET'\nexport const price = formatPrice(1)\n`)
    const compiler = create(webpackConfig(p.root, plugin({ ...options, root: p.root })))
    const out = join(p.root, 'dist/main.js')
    let builds = 0
    let failure: string | null = null
    const watching = compiler.watch({ aggregateTimeout: 50 }, (err: Error | null, stats?: Stats) => {
      builds++
      if (err || stats?.hasErrors())
        failure = err?.message ?? stats!.toString({ all: false, errors: true })
    })
    try {
      await waitFor(() => builds > 0 && existsSync(out))
      expect(failure).toBeNull()
      expect(readFileSync(out, 'utf8')).not.toContain('FRESH_MARKER')

      // A new file in `dirs`. main.js itself is not touched.
      p.write('src/utils/fresh.js', `export function freshHelper() { return 'FRESH_MARKER' }\n`)
      await waitFor(() => existsSync(out) && readFileSync(out, 'utf8').includes('FRESH_MARKER'))
      expect(failure).toBeNull()
    }
    finally {
      await new Promise<void>(resolve => watching.close(() => resolve()))
    }
  })
})
