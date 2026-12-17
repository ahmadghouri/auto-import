import { existsSync, readFileSync } from 'node:fs'
import { relative, resolve } from 'node:path'
import process from 'node:process'
import { loadConfigSync } from '../core/config'
import { AutoImportContext } from '../core/context'
import { describeDetected } from '../core/describe'
import { importedFolders } from '../core/detect'
import { generateDts } from '../core/generate'
import { isGlobalName } from '../core/globals'
import type { ImportEntry } from '../core/types'
import { slash, supportsNode } from '../core/utils'
import { init, type InitResult, setupTsconfig } from './init'

export type Level = 'ok' | 'info' | 'warn' | 'error'
export interface Check { level: Level, message: string }

export interface DoctorReport {
  root: string
  checks: Check[]
  /** Lines about the names asked for with `doctor <name>`. */
  names: string[]
  /** true when there is a warning or an error. */
  problems: boolean
}

/** `import { useState } from 'react'`, with project files relative to the root. */
export function importLine(entry: ImportEntry, root: string): string {
  const from = entry.file ? `./${slash(relative(root, entry.from))}` : entry.from
  const what = entry.name === 'default'
    ? entry.as
    : entry.name === '*' ? `* as ${entry.as}` : `{ ${entry.name === entry.as ? entry.as : `${entry.name} as ${entry.as}`} }`
  return `import ${entry.type ? 'type ' : ''}${what} from '${from}'`
}

export function doctor(root: string, names: readonly string[] = []): DoctorReport {
  const checks: Check[] = []
  const add = (level: Level, message: string): void => {
    checks.push({ level, message })
  }

  // 1. Node.js
  if (supportsNode(22, 18))
    add('ok', `Node.js ${process.versions.node}`)
  else
    add('error', `Node.js ${process.versions.node}: auto-import needs 22.18 or newer (config files, the Node.js loader)`)

  // 2. Config and what was detected
  const { configFile, ...options } = loadConfigSync(root)
  add('info', configFile ? `config: ${relative(root, configFile)}` : 'config: none, everything is detected')
  const ctx = new AutoImportContext({ ...options, root, silent: true })
  for (const line of describeDetected(ctx))
    add('info', line)

  // 3. dirs that point nowhere
  for (const dir of ctx.options.dirs ?? []) {
    const path = typeof dir === 'string' ? dir : dir.path
    if (!path.startsWith('!') && !/[*?{[]/.test(path) && !existsSync(resolve(root, path)))
      add('warn', `dirs: "${path}" does not exist`)
  }

  // 3b. Folders your code imports from a lot, that `dirs` (set by you) leaves out.
  if (!ctx.detected?.dirs) {
    const covered = (folder: string): boolean => (ctx.options.dirs ?? []).some((dir) => {
      const path = slash(typeof dir === 'string' ? dir : dir.path).replace(/^\.\//, '').replace(/\/+$/, '')
      return !path.startsWith('!') && (folder === path || folder.startsWith(`${path}/`) || path.startsWith(`${folder}/`))
    })
    for (const folder of importedFolders(root)) {
      if (!covered(folder.path))
        add('info', `${folder.path} is imported ${folder.imports} times in ${folder.files} files but is not in dirs: add '${folder.path}' to auto-import it`)
    }
  }

  // 4. The name table, conflicts and skipped names
  ctx.refresh({ write: false })
  const entries = ctx.entries
  const values = entries.filter(e => !e.type)
  const fromDirs = values.filter(e => e.file).length
  add(values.length ? 'ok' : 'warn', `${values.length} names (${fromDirs} from your dirs, ${values.length - fromDirs} from packages)${entries.length > values.length ? ` and ${entries.length - values.length} types` : ''}`)
  for (const message of ctx.diagnostics)
    add('warn', message)

  // 5. The .d.ts
  if (!ctx.dtsFile) {
    add('info', '.d.ts: off (no tsconfig.json or jsconfig.json, and TypeScript is not installed)')
  }
  else {
    const rel = relative(root, ctx.dtsFile)
    const onDisk = existsSync(ctx.dtsFile) ? readFileSync(ctx.dtsFile, 'utf8') : null
    if (onDisk === null)
      add('warn', `${rel} does not exist yet: run \`npx auto-import\` or start the dev server`)
    else if (onDisk !== generateDts(entries, ctx.dtsFile))
      add('warn', `${rel} is out of date: run \`npx auto-import\` or start the dev server`)
    else
      add('ok', `${rel} is up to date`)

    const ts: InitResult = { framework: 'unknown', changes: [], manual: [], skipped: [], install: null }
    setupTsconfig(root, ctx.dtsFile, ts)
    for (const change of ts.changes)
      add('warn', `${relative(root, change.file)} does not include ${slash(relative(root, ctx.dtsFile))}: add it to "include" (or run \`npx auto-import init\`)`)
    for (const line of ts.manual)
      add('warn', line)
    if (!ts.changes.length && !ts.manual.length && existsSync(resolve(root, 'tsconfig.json')))
      add('ok', `tsconfig includes ${rel}`)
  }

  // 6. Is it connected to the build? (what `init` would still change)
  const setup = init(root, { dryRun: true })
  const isSetupFile = (file: string): boolean => /(?:vite|next)\.config\.|package\.json$/.test(file)
  const missing = setup.changes.filter(c => isSetupFile(c.file))
  for (const change of missing)
    add('warn', `not connected to the build: run \`npx auto-import init\` (${relative(root, change.file)}: ${change.what})`)
  for (const line of setup.manual)
    add(setup.framework === 'unknown' ? 'info' : 'warn', line)
  if (!missing.length && !setup.manual.length && setup.framework !== 'unknown')
    add('ok', `connected to ${setup.framework}`)
  if (setup.install)
    add('warn', `${'@ahmadghouri/auto-import'} is not in package.json: ${setup.install}`)

  // 7. `doctor <name>`: where does a name come from?
  const lines: string[] = []
  const ignore = new Set(ctx.options.ignore ?? [])
  for (const name of names) {
    const entry = ctx.entry(name)
    if (entry)
      lines.push(`${name}: ${importLine(entry, root)}  (from ${entry.file ? 'your dirs' : entry.origin}${entry.type ? ', type only: never injected' : ''})`)
    else if (ignore.has(name))
      lines.push(`${name}: not auto-imported, it is in \`ignore\``)
    else if (isGlobalName(name))
      lines.push(`${name}: a JavaScript, Node.js or browser global; auto-import never replaces it`)
    else
      lines.push(`${name}: not found in your presets, imports or dirs`)
  }

  return { root, checks, names: lines, problems: checks.some(c => c.level === 'warn' || c.level === 'error') }
}

const ICON: Record<Level, string> = { ok: '✓', info: '·', warn: '!', error: '✗' }

/** `auto-import doctor [names…]`: returns the exit code (1 when something needs fixing). */
export function runDoctor(root: string, names: readonly string[]): number {
  const report = doctor(root, names)
  console.log(`[auto-import] doctor: ${relative(process.cwd(), root) || '.'}\n`)
  for (const check of report.checks)
    console.log(`  ${ICON[check.level]} ${check.message}`)
  if (report.names.length) {
    console.log('')
    for (const line of report.names)
      console.log(`  ${line}`)
  }
  console.log(report.problems ? '\nSome things need a look (!/✗ above).' : '\nAll good.')
  return report.problems ? 1 : 0
}
