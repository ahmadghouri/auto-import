import { relative } from 'node:path'
import process from 'node:process'
import { cleanProject, type ExtensionMode, ejectProject, type FileEdit } from './rewrite'

function changedLines(edit: FileEdit): string[] {
  const before = edit.before.split('\n')
  const after = edit.after.split('\n')
  const was = new Set(before)
  const now = new Set(after)
  return [
    ...before.filter(l => !now.has(l)).map(l => `    - ${l}`),
    ...after.filter(l => !was.has(l)).map(l => `    + ${l}`),
  ]
}

function report(edits: FileEdit[], write: boolean, verb: string): void {
  const rel = (file: string): string => relative(process.cwd(), file) || file
  const changed = edits.filter(e => e.after !== e.before)
  for (const edit of edits) {
    if (edit.after !== edit.before) {
      console.log(`\n  ${rel(edit.file)}  (${verb}: ${edit.names.join(', ')})`)
      if (!write)
        console.log(changedLines(edit).join('\n'))
    }
    for (const line of edit.kept)
      console.log(`  ${edit.after === edit.before ? `${rel(edit.file)}: ` : '    '}kept ${line}`)
  }
  const count = changed.reduce((n, e) => n + e.names.length, 0)
  if (!changed.length)
    console.log('\n[auto-import] Nothing to change.')
  else if (write)
    console.log(`\n[auto-import] ${changed.length} files changed (${count} names).`)
  else
    console.log(`\n[auto-import] ${changed.length} files would change (${count} names). Nothing written: add --write to apply.`)
}

/** `auto-import clean [paths…] [--write]` */
export function runClean(root: string, paths: string[], write: boolean): number {
  console.log(`[auto-import] clean: imports that auto-import adds by itself${write ? '' : ' (preview)'}`)
  report(cleanProject(root, { paths, write }), write, 'removed')
  return 0
}

/** `auto-import eject [paths…] [--write] [--extensions keep|strip|js]` */
export function runEject(root: string, paths: string[], write: boolean, extensions: string | undefined): number {
  if (extensions && !['keep', 'strip', 'js'].includes(extensions)) {
    console.error(`[auto-import] --extensions must be keep, strip or js (got "${extensions}")`)
    return 1
  }
  console.log(`[auto-import] eject: write the auto-imports into your files${write ? '' : ' (preview)'}`)
  const edits = ejectProject(root, { paths, write, extensions: extensions as ExtensionMode | undefined })
  report(edits, write, 'added')
  if (write && edits.length)
    console.log('Now remove the auto-import plugin from your build config, and auto-imports.d.ts.')
  return 0
}
