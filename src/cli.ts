#!/usr/bin/env node
import { relative, resolve } from 'node:path'
import process from 'node:process'
import { parseArgs } from 'node:util'
import { findConfigRoot, loadConfig } from './core/config'
import { AutoImportContext } from './core/context'
import { describeDetected } from './core/describe'
import { watchDirs } from './core/watch'

const HELP = `auto-import by ahmadghouri — use components, hooks and helpers without import lines

Usage
  auto-import [--watch]        Write auto-imports.d.ts (and the other files you enabled)
  auto-import init [--dry-run] Set up auto-import in this project: config file, plugin, tsconfig
  auto-import doctor [names…]  Check the setup; with names, show where each one comes from
  auto-import clean [paths…]   Remove import lines that auto-import adds by itself (preview; --write to apply)
  auto-import eject [paths…]   Write the auto-imports into your files, to stop using auto-import (preview; --write)

Options
  -w, --watch     Keep running and rewrite the files when your dirs change
  -n, --dry-run   init: show what would change, write nothing
      --write     clean / eject: change the files (without it, only show the changes)
      --extensions  eject: keep | strip | js, for imports of your own files
                  (default: keep for Node.js projects, strip for bundlers)
  -r, --root      Project root (default: the nearest folder with a config, else the current one)
  -h, --help      Show this help

Options are read from auto-import.config.{ts,mts,js,mjs,cjs,json}
or the "auto-import" field in package.json. Without them, presets and
folders are detected from package.json and the folders that exist.`

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    'watch': { type: 'boolean', short: 'w' },
    'dry-run': { type: 'boolean', short: 'n' },
    'write': { type: 'boolean' },
    'extensions': { type: 'string' },
    'root': { type: 'string', short: 'r' },
    'help': { type: 'boolean', short: 'h' },
  },
})

if (values.help) {
  console.log(HELP)
  process.exit(0)
}

const command = positionals[0] ?? 'generate'
if (!['generate', 'init', 'doctor', 'clean', 'eject'].includes(command)) {
  console.error(`[auto-import] Unknown command "${command}". Run auto-import --help.`)
  process.exit(1)
}

if (command === 'init') {
  const { runInit } = await import('./commands/init-cli')
  process.exit(runInit(values.root ? resolve(values.root) : process.cwd(), !!values['dry-run']))
}

if (command === 'clean' || command === 'eject') {
  const { runClean, runEject } = await import('./commands/rewrite-cli')
  const root = values.root ? resolve(values.root) : (findConfigRoot([process.cwd()]) ?? process.cwd())
  const paths = positionals.slice(1).map(p => resolve(p))
  process.exit(command === 'clean'
    ? runClean(root, paths, !!values.write)
    : runEject(root, paths, !!values.write, values.extensions))
}

if (command === 'doctor') {
  const { runDoctor } = await import('./commands/doctor')
  process.exit(runDoctor(values.root ? resolve(values.root) : (findConfigRoot([process.cwd()]) ?? process.cwd()), positionals.slice(1)))
}

// Without --root, use the nearest folder above that has a config (run it from src/ and it still works).
const root = values.root ? resolve(values.root) : (findConfigRoot([process.cwd()]) ?? process.cwd())
const { configFile, ...options } = await loadConfig(root)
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

console.log(configFile ? `[auto-import] Config: ${rel(configFile)}` : '[auto-import] No config file: using what was detected.')
for (const line of describeDetected(ctx))
  console.log(`  ${line}`)
run()

if (values.watch) {
  const watcher = watchDirs(ctx.root, ctx.options.dirs ?? [], run)
  const failed = new Set(watcher.failed.map(([base]) => base))
  for (const base of watcher.bases) {
    if (!failed.has(base))
      console.log(`[auto-import] watching ${rel(base)}`)
  }
  for (const [base, message] of watcher.failed)
    console.warn(`[auto-import] cannot watch ${rel(base)}: ${message}`)
}
