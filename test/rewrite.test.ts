import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { cleanProject, ejectProject } from '../src/commands/rewrite'
import { fixture } from './helpers'

const projects: Array<{ cleanup: () => void }> = []
function project(name: string, files: Record<string, string>): ReturnType<typeof fixture> {
  const p = fixture(name, files)
  projects.push(p)
  return p
}
afterAll(() => projects.forEach(p => p.cleanup()))

const read = (root: string, file: string): string => readFileSync(join(root, file), 'utf8')

const viteApp = {
  'package.json': JSON.stringify({ name: 'app', dependencies: { 'react': '19', '@tanstack/react-query': '5' }, devDependencies: { vite: '8' } }),
  'tsconfig.json': '{}',
  'src/components/Button.tsx': `export function Button() { return null }\n`,
  'src/components/Card/index.tsx': `export default function Card() { return null }\n`,
}

describe('clean', () => {
  it('removes the imports auto-import adds back, keeps everything else', () => {
    const p = project('clean', {
      ...viteApp,
      'src/App.tsx': [
        `'use client'`,
        `import { useState, useEffect, version } from 'react'`,
        `import type { ReactNode } from 'react'`,
        `import { Button } from './components/Button'`,
        `import Card from './components/Card'`,
        `import { useState as useLocal } from 'react'`,
        `import Other from '@/components/Button'`,
        `import { QueryClient } from '@tanstack/react-query'`,
        `import './styles.css'`,
        ``,
        `const client: QueryClient = new QueryClient()`,
        `export function App({ children }: { children: ReactNode }) {`,
        `  const [n] = useState(0)`,
        `  useEffect(() => {}, [])`,
        `  return <Card><Button />{children}{version}{useLocal}{Other}{client}{n}</Card>`,
        `}`,
        ``,
      ].join('\n'),
      'src/reexport.ts': `import { Button } from './components/Button'\nexport { Button }\n`,
    })

    const preview = cleanProject(p.root)
    expect(read(p.root, 'src/App.tsx')).toContain(`import { Button }`) // preview writes nothing
    const app = preview.find(e => e.file.endsWith('App.tsx'))!
    expect(app.names.sort()).toEqual(['Button', 'Card', 'ReactNode', 'useEffect', 'useState'])
    expect(app.kept).toEqual(['QueryClient (also used as a type)'])
    // `export { Button }` alone: the transform adds the import back, so it can go too.
    expect(preview.find(e => e.file.endsWith('reexport.ts'))?.names).toEqual(['Button'])

    cleanProject(p.root, { write: true })
    expect(read(p.root, 'src/App.tsx')).toBe([
      `'use client'`,
      `import { version } from 'react'`,
      `import { useState as useLocal } from 'react'`,
      `import Other from '@/components/Button'`,
      `import { QueryClient } from '@tanstack/react-query'`,
      `import './styles.css'`,
      ``,
      `const client: QueryClient = new QueryClient()`,
      `export function App({ children }: { children: ReactNode }) {`,
      `  const [n] = useState(0)`,
      `  useEffect(() => {}, [])`,
      `  return <Card><Button />{children}{version}{useLocal}{Other}{client}{n}</Card>`,
      `}`,
      ``,
    ].join('\n'))
    // Twice: nothing more to remove.
    expect(cleanProject(p.root).filter(e => e.names.length)).toEqual([])
  })

  it('only the paths given', () => {
    const p = project('clean-paths', {
      ...viteApp,
      'src/a.ts': `import { useState } from 'react'\nuseState()\n`,
      'src/b.ts': `import { useState } from 'react'\nuseState()\n`,
    })
    const edits = cleanProject(p.root, { paths: ['src/a.ts'], write: true })
    expect(edits.map(e => e.file)).toEqual([`${p.root}/src/a.ts`.replace(/\\/g, '/')])
    expect(read(p.root, 'src/a.ts')).toBe('useState()\n')
    expect(read(p.root, 'src/b.ts')).toContain('import')
  })
})

describe('eject', () => {
  it('a Vite app: real import lines, without file extensions', () => {
    const p = project('eject-vite', {
      ...viteApp,
      'src/App.tsx': `'use client'\nexport function App({ children }: { children: ReactNode }) {\n  const [n] = useState(0)\n  return <Card><Button />{children}{n}</Card>\n}\n`,
      'src/plain.ts': `export const x = 1\n`,
    })
    const edits = ejectProject(p.root, { write: true })
    expect(edits.map(e => e.file.split('/').pop())).toEqual(['App.tsx'])
    expect(read(p.root, 'src/App.tsx')).toBe([
      `'use client'`,
      `import { Button } from './components/Button'`,
      `import Card from './components/Card'`,
      `import { useState } from 'react'`,
      `import type { ReactNode } from 'react'`,
      `export function App({ children }: { children: ReactNode }) {`,
      `  const [n] = useState(0)`,
      `  return <Card><Button />{children}{n}</Card>`,
      `}`,
      ``,
    ].join('\n'))
    // Ejected: nothing is left for auto-import to add, and clean finds nothing to remove twice.
    expect(ejectProject(p.root)).toEqual([])
  })

  it('an Express app (CommonJS): require() with the real file name', () => {
    const p = project('eject-express', {
      'package.json': JSON.stringify({ name: 'api', dependencies: { express: '5' } }),
      'src/utils/users.js': `exports.listUsers = () => []\n`,
      'src/server.js': `const app = express()\napp.get('/', (req, res) => res.json(listUsers()))\nmodule.exports = app\n`,
    })
    ejectProject(p.root, { write: true })
    const server = read(p.root, 'src/server.js')
    expect(server).toContain(`const express = require('express')`)
    expect(server).toMatch(/const \{ listUsers \} = require\('\.\/utils\/users\.js'\)/)
  })

  it('--extensions js for TypeScript NodeNext style', () => {
    const p = project('eject-js-ext', { ...viteApp, 'src/main.ts': `Button()\n` })
    const [edit] = ejectProject(p.root, { extensions: 'js' })
    expect(edit!.after).toBe(`import { Button } from './components/Button.js'\nButton()\n`)
  })

  it('clean, then eject, gives the imports back', () => {
    const code = `import { useState } from 'react'\nimport { Button } from './components/Button'\nexport const f = () => [useState, Button]\n`
    const p = project('round-trip', { ...viteApp, 'src/f.ts': code })
    cleanProject(p.root, { write: true })
    expect(read(p.root, 'src/f.ts')).toBe('export const f = () => [useState, Button]\n')
    ejectProject(p.root, { write: true })
    expect(read(p.root, 'src/f.ts')).toBe(`import { Button } from './components/Button'\nimport { useState } from 'react'\nexport const f = () => [useState, Button]\n`)
  })

  it('runs from the CLI: preview by default', () => {
    const p = project('eject-cli', { ...viteApp, 'src/main.ts': `Button()\n` })
    const out = execFileSync(process.execPath, [resolve(__dirname, '../dist/cli.mjs'), 'eject', '--root', p.root], { encoding: 'utf8' })
    expect(out).toContain(`+ import { Button } from './components/Button'`)
    expect(out).toContain('add --write')
    expect(read(p.root, 'src/main.ts')).toBe('Button()\n')
  })
})
