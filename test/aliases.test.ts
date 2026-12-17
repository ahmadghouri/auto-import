import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { doctor } from '../src/commands/doctor'
import { cleanProject } from '../src/commands/rewrite'
import { readPathAliases, resolveImport } from '../src/core/aliases'
import { detectDefaults, importedFolders } from '../src/core/detect'
import { fixture } from './helpers'

const projects: Array<{ cleanup: () => void }> = []
function project(name: string, files: Record<string, string>): ReturnType<typeof fixture> {
  const p = fixture(name, files)
  projects.push(p)
  return p
}
afterAll(() => projects.forEach(p => p.cleanup()))

const PAGE = [
  `'use client'`,
  `import { useState } from 'react'`,
  `import { PageHeader } from '@/components/PageHeader'`,
  `import { useAuth } from '@/features/auth/auth-context'`,
  `import { MANAGEMENT_ROLES } from '@/features/auth/roles'`,
  `import { useCashCounts } from '@/features/cash-counts/use-cash-counts'`,
  `import { formatDateTime, formatMoney } from '@/lib/format'`,
  ``,
  `export default function Page() {`,
  `  const { user } = useAuth()`,
  `  const [n] = useState(0)`,
  `  const counts = useCashCounts()`,
  `  return <PageHeader title={formatMoney(n) + formatDateTime(counts) + MANAGEMENT_ROLES + user} />`,
  `}`,
  ``,
].join('\n')

/** A Next.js app laid out by feature, with `@/*` → `src/*`, like many real projects. */
const featureApp = {
  'package.json': JSON.stringify({ name: 'app', dependencies: { next: '16', react: '19' } }),
  'tsconfig.json': `{\n  // Next.js default\n  "compilerOptions": { "paths": { "@/*": ["./src/*"] } },\n}\n`,
  'src/app/cash-counts/page.tsx': PAGE,
  'src/app/reports/page.tsx': `import { useAuth } from '@/features/auth/auth-context'\nexport default function R() { return useAuth() }\n`,
  'src/components/PageHeader.tsx': `export function PageHeader(p: { title: string }) { return null }\n`,
  'src/features/auth/auth-context.ts': `export function useAuth() { return { user: 1 } }\n`,
  'src/features/auth/roles.ts': `export const MANAGEMENT_ROLES = ['admin']\n`,
  'src/features/cash-counts/use-cash-counts.ts': `import { useAuth } from '../auth/auth-context'\nexport function useCashCounts() { return useAuth() }\n`,
  'src/lib/format.ts': `export const formatMoney = (n: number) => String(n)\nexport const formatDateTime = (d: unknown) => String(d)\n`,
  'src/scripts/once.ts': `import { formatMoney } from '../lib/format'\nformatMoney(1)\n`,
  'src/legacy/only-once.ts': `export const x = 1\n`,
  'src/app/legacy-user.ts': `import { x } from '@/legacy/only-once'\nx\n`,
}

describe('tsconfig path aliases', () => {
  it('reads paths, also from referenced configs and extends', () => {
    const p = project('aliases-read', {
      'tsconfig.json': `{ "files": [], "references": [{ "path": "./tsconfig.app.json" }] }`,
      'tsconfig.app.json': `{ "extends": "./tsconfig.base.json", "include": ["src"] }`,
      'tsconfig.base.json': `{ "compilerOptions": { "baseUrl": ".", "paths": { "~/*": ["src/*"], "@ui": ["src/ui/index.ts"] } } }`,
      'src/ui/index.ts': '',
      'src/x/y.tsx': '',
    })
    const aliases = readPathAliases(p.root)
    expect(resolveImport(`${p.root}/src/a.ts`, '~/x/y', aliases)).toBe(`${p.root}/src/x/y.tsx`)
    expect(resolveImport(`${p.root}/src/a.ts`, '@ui', aliases)).toBe(`${p.root}/src/ui/index.ts`)
    expect(resolveImport(`${p.root}/src/a.ts`, 'react', aliases)).toBeNull()
  })
})

describe('folders found from your imports', () => {
  it('a feature-based layout: features is found, routes and one-off folders are not', () => {
    const p = project('aliases-detect', featureApp)
    expect(importedFolders(p.root)).toEqual([
      { path: 'src/features', imports: 4, files: 2 },
      { path: 'src/lib', imports: 2, files: 2 },
    ]) // components: one file only; legacy: one file; app: a route folder
    expect(detectDefaults(p.root).dirs).toEqual(['src/components', 'src/lib', 'src/features'])
  })

  it('doctor suggests a folder that dirs leaves out', () => {
    const p = project('aliases-doctor', {
      ...featureApp,
      'auto-import.config.json': JSON.stringify({ dirs: ['src/components'] }),
    })
    const info = doctor(p.root).checks.filter(c => c.level === 'info').map(c => c.message)
    expect(info).toContain(`src/features is imported 4 times in 2 files but is not in dirs: add 'src/features' to auto-import it`)
    expect(info).toContain(`src/lib is imported 2 times in 2 files but is not in dirs: add 'src/lib' to auto-import it`)
  })
})

describe('clean with @/ imports', () => {
  it('removes every @/ import auto-import gives back, with no config at all', () => {
    const p = project('aliases-clean', featureApp)
    const edits = cleanProject(p.root, { write: true })
    const page = edits.find(e => e.file.endsWith('cash-counts/page.tsx'))!
    expect(page.names.sort()).toEqual(['MANAGEMENT_ROLES', 'PageHeader', 'formatDateTime', 'formatMoney', 'useAuth', 'useCashCounts', 'useState'])
    expect(readFileSync(join(p.root, 'src/app/cash-counts/page.tsx'), 'utf8')).toBe(PAGE.split('\n').filter(l => !l.startsWith('import')).join('\n'))
  })
})
