import { execFileSync, spawn } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { fixture } from './helpers'

const cli = resolve(__dirname, '../dist/cli.mjs')

const project = fixture('cli', {
  'tsconfig.json': '{}',
  'auto-import.config.json': JSON.stringify({ imports: ['react'], dirs: ['src/components'], eslintGlobals: true }),
  'src/components/Button.tsx': `export default function Button() { return null }\n`,
})
afterAll(() => project.cleanup())

async function waitFor(check: () => boolean, ms = 10_000): Promise<void> {
  const end = Date.now() + ms
  while (!check()) {
    if (Date.now() > end)
      throw new Error('timed out')
    await new Promise(r => setTimeout(r, 50))
  }
}

describe('cli', () => {
  it('prints help', () => {
    expect(execFileSync(process.execPath, [cli, '--help'], { encoding: 'utf8' })).toContain('Usage')
  })

  it('writes the .d.ts and ESLint globals from the config file', () => {
    const out = execFileSync(process.execPath, [cli, '--root', project.root], { encoding: 'utf8', cwd: project.root })
    expect(out).toMatch(/\d+ names \(1 from your dirs/)
    expect(out).toContain('wrote')
    expect(readFileSync(join(project.root, 'src/auto-imports.d.ts'), 'utf8')).toContain('const Button:')
    expect(JSON.parse(readFileSync(join(project.root, '.eslint-auto-import.json'), 'utf8')).globals.Button).toBe('readonly')

    const again = execFileSync(process.execPath, [cli, '--root', project.root], { encoding: 'utf8', cwd: project.root })
    expect(again).toContain('up to date')
  })

  it('reports a config file that fails to load', () => {
    const broken = fixture('cli-broken', { 'auto-import.config.js': `export default {\n` })
    try {
      execFileSync(process.execPath, [cli, '--root', broken.root], { encoding: 'utf8', stdio: 'pipe' })
      expect.unreachable()
    }
    catch (error) {
      expect(String((error as { stderr?: string }).stderr)).toContain('[auto-import] Could not load')
    }
    finally {
      broken.cleanup()
    }
  })

  it('--watch rewrites the files when a component is added', async () => {
    const child = spawn(process.execPath, [cli, '--watch', '--root', project.root], { cwd: project.root, stdio: 'pipe' })
    let output = ''
    child.stdout.on('data', (d) => { output += d })
    try {
      await waitFor(() => output.includes('watching'))
      project.write('src/components/Card.tsx', `export const Card = () => null\n`)
      const dts = join(project.root, 'src/auto-imports.d.ts')
      await waitFor(() => existsSync(dts) && readFileSync(dts, 'utf8').includes('const Card:'))
    }
    finally {
      child.kill()
    }
  })
})
