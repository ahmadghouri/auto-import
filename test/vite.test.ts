import { readFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import { build, createServer } from 'vite'
import { afterAll, describe, expect, it, vi } from 'vitest'
import { slash } from '../src/core/utils'
import AutoImport from '../src/vite'
import { fixture } from './helpers'

const project = fixture('vite', {
  'tsconfig.json': '{}',
  'index.html': '<div id="app"></div><script type="module" src="/src/main.tsx"></script>',
  'src/main.tsx': [
    `const root = document.getElementById('app')!`,
    `export function App() {`,
    `  const [count] = useState(PRICE)`,
    `  return <Card title="hello"><Button onClick={() => console.log(formatPrice(count))} /></Card>`,
    `}`,
    `console.log(root, <App />)`,
  ].join('\n'),
  'src/components/Button.tsx': `export default function Button(p: { onClick: () => void }) { return <button onClick={p.onClick}>BUTTON_MARKER</button> }`,
  'src/components/Card.tsx': `export const Card = (p: { title: string, children?: ReactNode }) => <section data-title={p.title}>{p.children}</section>`,
  'src/utils/money.ts': `export const PRICE = 42\nexport function formatPrice(n: number) { return 'FORMAT_MARKER' + n }`,
})

afterAll(() => project.cleanup())

describe('vite plugin', () => {
  it('builds a React app with no import statements', async () => {
    const result = await build({
      root: project.root,
      configFile: false,
      logLevel: 'silent',
      plugins: [AutoImport({ imports: ['react'], dirs: ['src/components', 'src/utils'] })],
      build: {
        write: false,
        minify: false,
        rollupOptions: { external: [/^react/] },
      },
    })
    const outputs = (Array.isArray(result) ? result : [result]) as Array<{ output: Array<{ type: string, code?: string }> }>
    const code = outputs.flatMap(r => r.output).filter(c => c.type === 'chunk').map(c => c.code).join('\n')

    // Local components and helpers were bundled in…
    expect(code).toContain('BUTTON_MARKER')
    expect(code).toContain('FORMAT_MARKER')
    expect(code).toContain('data-title')
    // …and React's useState was imported from the package.
    expect(code).toMatch(/import \{[^}]*useState[^}]*\} from "react"/)

    // Types were written for the editor.
    const dts = readFileSync(join(project.root, 'src/auto-imports.d.ts'), 'utf8')
    expect(dts).toContain(`const Button: typeof import('./components/Button.js') extends { default: infer D } ? D : typeof import('./components/Button.js')`)
  })

  it('dev server: a component added while running is picked up', async () => {
    const server = await createServer({
      root: project.root,
      configFile: false,
      logLevel: 'silent',
      // On Linux with Node.js 26, Vite's bundled chokidar saw the new files but sent no events
      // at all (CI). This test checks the plugin, not fs.watch: poll there.
      server: { port: 0, ws: false, watch: process.platform === 'linux' ? { usePolling: true, interval: 50 } : undefined },
      optimizeDeps: { noDiscovery: true, include: [] },
      plugins: [AutoImport({ imports: ['react'], dirs: ['src/components', 'src/utils'] })],
    })
    // When the new component is not picked up, say why: what the watcher saw and the warnings.
    const events: string[] = []
    let ready = false
    server.watcher.on('all', (event, file) => events.push(`${event} ${slash(relative(project.root, file))}`))
    server.watcher.on('error', error => events.push(`error ${String(error)}`))
    const watcherReady = new Promise<void>((resolve) => {
      server.watcher.once('ready', () => {
        ready = true
        resolve()
      })
      setTimeout(resolve, 5_000)
    })
    const warn = vi.spyOn(console, 'warn')
    const report = (): string => {
      const watched = Object.entries(server.watcher.getWatched())
        .filter(([dir]) => slash(dir).includes('/src'))
        .map(([dir, names]) => `${slash(relative(project.root, dir)) || '.'}: ${names.join(' ')}`)
      return [
        `watcher ready: ${ready}`,
        `watcher events: ${events.join(', ') || 'none'}`,
        `watched: ${watched.join('; ') || 'nothing under src'}`,
        `warnings: ${warn.mock.calls.map(call => String(call[0])).join(' | ') || 'none'}`,
      ].join('\n')
    }
    try {
      await watcherReady
      const first = await server.transformRequest('/src/main.tsx')
      expect(first?.code).toMatch(/import Button from "\/src\/components\/Button\.tsx"|components\/Button\.tsx/)

      project.write('src/Uses.tsx', `export const Uses = () => <Badge />\n`)
      const before = await server.transformRequest('/src/Uses.tsx')
      expect(before?.code).not.toContain('Badge.tsx')

      project.write('src/components/Badge.tsx', `export const Badge = () => <i>BADGE</i>\n`)
      await vi.waitFor(() => {
        expect(readFileSync(join(project.root, 'src/auto-imports.d.ts'), 'utf8').includes('const Badge:'), report()).toBe(true)
      }, { timeout: 10_000, interval: 100 })

      const after = await server.transformRequest('/src/Uses.tsx')
      expect(after?.code).toContain('components/Badge.tsx')
    }
    finally {
      warn.mockRestore()
      await server.close()
    }
  })

  it('dev server: a new file reported while still empty is read again', async () => {
    const p = fixture('vite-empty', {
      'tsconfig.json': '{}',
      'src/main.tsx': `export const App = () => <Badge />\n`,
      'src/components/Card.tsx': `export const Card = () => <b />\n`,
    })
    const server = await createServer({
      root: p.root,
      configFile: false,
      logLevel: 'silent',
      server: { port: 0, ws: false },
      optimizeDeps: { noDiscovery: true, include: [] },
      plugins: [AutoImport({ imports: [], dirs: ['src/components'] })],
    })
    try {
      // What chokidar can do on Linux: report `add` for a file that is still empty, then
      // never report the `change` for its content. Stop the real watcher and play that.
      await server.watcher.unwatch(join(p.root, 'src/components'))
      const badge = join(p.root, 'src/components/Badge.tsx')
      p.write('src/components/Badge.tsx', '')
      server.watcher.emit('all', 'add', badge)
      p.write('src/components/Badge.tsx', `export const Badge = () => <i />\n`)

      await vi.waitFor(() => {
        expect(readFileSync(join(p.root, 'src/auto-imports.d.ts'), 'utf8')).toContain('const Badge:')
      }, { timeout: 3_000, interval: 50 })
    }
    finally {
      await server.close()
      p.cleanup()
    }
  })
})
