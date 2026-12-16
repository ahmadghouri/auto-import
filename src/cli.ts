#!/usr/bin/env node
import { watch } from 'node:fs'
import { relative, resolve } from 'node:path'
import process from 'node:process'
import { parseArgs } from 'node:util'
import { loadConfig } from './core/config'
import { AutoImportContext } from './core/context'
import { dirsToGlobs } from './core/scan'

const HELP = `auto-import by ahmadghouri — write the auto-import type declarations without running a bundler

Usage
  auto-import [--watch] [--root <dir>]

Options
  -w, --watch   Keep running and rewrite the files when your dirs change
  -r, --root    Project root (default: current directory)
  -h, --help    Show this help

Options are read from auto-import.config.{ts,mts,js,mjs,cjs,json}
or the "auto-import" field in package.json.`

const { values } = parseArgs({
  options: {
    watch: { type: 'boolean', short: 'w' },
    root: { type: 'string', short: 'r' },
    help: { type: 'boolean', short: 'h' },
  },
})

if (values.help) {
  console.log(HELP)
  process.exit(0)
}

const { configFile, ...options } = await loadConfig(resolve(values.root ?? process.cwd()))
const ctx = new AutoImportContext(options)
const rel = (file: string): string => relative(process.cwd(), file) || '.'

let first = true
function run(): void {
  ctx.markDirty()
  const changed = ctx.refresh()
  if (!changed && !first)
    return
  first = false
  const written = changed ? ctx.lastWritten : []
  const entries = ctx.entries
  const fromDirs = entries.filter(e => e.file).length
  console.log(`[auto-import] ${entries.length} names (${fromDirs} from your dirs, ${entries.length - fromDirs} from packages)`)
  for (const file of [ctx.dtsFile, ctx.registryFile, ctx.eslintFile]) {
    if (file)
      console.log(`  ${written.includes(file) ? 'wrote' : 'up to date'}  ${rel(file)}`)
  }
}

if (!configFile)
  console.log('[auto-import] No config found, using defaults (add auto-import.config.js to configure).')
run()

if (values.watch) {
  // Watch the fixed part of each dir pattern: `src/components/**/*.tsx` → `src/components`.
  const bases = new Set(dirsToGlobs(options.dirs ?? []).patterns.map((p) => {
    const fixed = p.split('/').filter((_part, i, parts) => !parts.slice(0, i + 1).some(s => /[*?{}[\]]/.test(s)))
    return resolve(ctx.root, fixed.join('/') || '.')
  }))
  let timer: ReturnType<typeof setTimeout> | undefined
  for (const base of bases) {
    try {
      watch(base, { recursive: true }, () => {
        clearTimeout(timer)
        timer = setTimeout(run, 100)
      })
      console.log(`[auto-import] watching ${rel(base)}`)
    }
    catch (error) {
      console.warn(`[auto-import] cannot watch ${rel(base)}: ${(error as Error).message}`)
    }
  }
}
