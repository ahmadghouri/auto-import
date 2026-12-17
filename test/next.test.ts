import { existsSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { withAutoImport } from '../src/next'
import { serializeOptions } from '../src/core/serialize'
import autoImportLoader from '../src/turbopack-loader'
import { fixture } from './helpers'

const project = fixture('next', {
  'tsconfig.json': '{}',
  'app/page.tsx': `export default function Page() { const [n] = useState(0); return <Hello name={formatName(n)} /> }\n`,
  'components/Hello.tsx': `export default function Hello(p: { name: string }) { return <p>{p.name}</p> }\n`,
  'lib/format.ts': `export const formatName = (n: number) => 'n' + n\n`,
})
afterAll(() => project.cleanup())

const options = { root: project.root, imports: ['react' as const, 'next' as const], dirs: ['components', 'lib'], exclude: [/\.config\./] }

/** Run the Turbopack loader the way Turbopack's loader-runner does. */
function runLoader(file: string, loaderOptions: object): Promise<{ code: string, map?: object, deps: string[] }> {
  const deps: string[] = []
  return new Promise((resolve, reject) => {
    autoImportLoader.call({
      resourcePath: file,
      getOptions: () => loaderOptions,
      addDependency: (dep: string) => deps.push(dep),
      callback: (error, code, map) => (error ? reject(error) : resolve({ code: code!, map, deps })),
    }, readFileSync(file, 'utf8'))
  })
}

async function waitFor(check: () => boolean, ms = 10_000): Promise<void> {
  const end = Date.now() + ms
  while (!check()) {
    if (Date.now() > end)
      throw new Error('timed out')
    await new Promise(r => setTimeout(r, 50))
  }
}

describe('withAutoImport', () => {
  const config = withAutoImport(options)({ reactStrictMode: true, turbopack: { rules: { '*.svg': { loaders: ['@svgr/webpack'] } } } }) as Record<string, any>

  it('keeps your config and adds a Turbopack rule for every source extension', () => {
    expect(config.reactStrictMode).toBe(true)
    expect(config.turbopack.rules['*.svg']).toEqual({ loaders: ['@svgr/webpack'] })
    for (const ext of ['js', 'jsx', 'ts', 'tsx', 'mjs', 'cjs', 'mts', 'cts']) {
      const rule = config.turbopack.rules[`*.${ext}`]
      expect(rule.loaders[0].loader).toBe('@ahmadghouri/auto-import/turbopack-loader')
      expect(rule.condition).toEqual({ not: 'foreign' })
    }
  })

  it('sends options to Turbopack as plain JSON, RegExps included', () => {
    const sent = config.turbopack.rules['*.tsx'].loaders[0].options
    expect(JSON.parse(JSON.stringify(sent))).toEqual(sent)
    expect(sent.exclude).toEqual([{ __regexp: ['\\.config\\.', ''] }])
    expect(sent.dts).toBe(true)
  })

  it('appends to an existing rule for the same extension', () => {
    const c = withAutoImport(options)({ turbopack: { rules: { '*.tsx': { loaders: ['other-loader'] } } } }) as Record<string, any>
    expect(c.turbopack.rules['*.tsx']).toHaveLength(2)
    expect(c.turbopack.rules['*.tsx'][0]).toEqual({ loaders: ['other-loader'] })
  })

  it('adds the webpack plugin and still calls your webpack function', () => {
    let called = false
    const c = withAutoImport(options)({
      webpack: (wc: { plugins: unknown[] }) => {
        called = true
        return wc
      },
    }) as Record<string, any>
    const result = c.webpack({ plugins: [] }, {})
    expect(called).toBe(true)
    expect(result.plugins).toHaveLength(1)
    expect(typeof result.plugins[0].apply).toBe('function')
  })

  it('supports a config function', async () => {
    const fn = withAutoImport(options)(async (phase: string) => ({ env: { phase } }))
    const c = await (fn as (phase: string, ctx: { defaultConfig: object }) => Promise<Record<string, any>>)('phase-development-server', { defaultConfig: {} })
    expect(c.env.phase).toBe('phase-development-server')
    expect(c.turbopack.rules['*.ts']).toBeDefined()
  })

  it('writes the .d.ts right away', () => {
    const dts = readFileSync(join(project.root, 'auto-imports.d.ts'), 'utf8')
    expect(dts).toContain('const Hello:')
    expect(dts).toContain('const formatName:')
    expect(dts).toContain('const usePathname:')
  })
})

describe('turbopack loader', () => {
  const loaderOptions = serializeOptions({ ...options, dts: true })

  it('injects imports and returns a source map', async () => {
    const { code, map } = await runLoader(join(project.root, 'app/page.tsx'), loaderOptions)
    expect(code.split('\n')[0]).toContain('import Hello from "../components/Hello.tsx";')
    expect(code.split('\n')[0]).toContain('import { formatName } from "../lib/format.ts";')
    expect(code.split('\n')[0]).toContain('import { useState } from "react";')
    expect(map).toBeTypeOf('object')
  })

  it('makes each file depend on the stamp file (the .d.ts)', async () => {
    const { deps } = await runLoader(join(project.root, 'app/page.tsx'), loaderOptions)
    expect(deps).toEqual([`${project.root}/auto-imports.d.ts`])
  })

  it('leaves excluded files alone', async () => {
    project.write('next.config.mjs', `export default withAutoImport()({})\n`)
    const { code, deps } = await runLoader(join(project.root, 'next.config.mjs'), loaderOptions)
    expect(code).toBe(`export default withAutoImport()({})\n`)
    expect(deps).toEqual([])
  })

  it('picks up a component created while the dev server runs, without saving the page', async () => {
    const page = join(project.root, 'app/about.tsx')
    project.write(page.slice(project.root.length + 1), `export default function About() { return <Fresh /> }\n`)
    expect((await runLoader(page, loaderOptions)).code).not.toContain('Fresh.tsx')

    // withAutoImport() above started a watcher on components/ and lib/.
    const dts = join(project.root, 'auto-imports.d.ts')
    const before = statSync(dts).mtimeMs
    project.write('components/Fresh.tsx', `export default function Fresh() { return <i /> }\n`)
    await waitFor(() => statSync(dts).mtimeMs !== before && readFileSync(dts, 'utf8').includes('const Fresh:'))

    // Turbopack re-runs the loader because the .d.ts it depends on changed; the loader's own
    // context (another process in real life) sees the new stamp and rescans at once.
    expect((await runLoader(page, loaderOptions)).code).toContain('import Fresh from "../components/Fresh.tsx";')
    expect(existsSync(join(project.root, 'components/Fresh.tsx'))).toBe(true)
  })
})
