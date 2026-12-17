import { relative } from 'node:path'
import process from 'node:process'
import { type FileChange, init } from './init'

/** Lines added and removed, for the --dry-run preview (whole lines, no context). */
function lineDiff(change: FileChange): string[] {
  const after = change.after.split('\n')
  if (change.before === null)
    return after.filter((l, i) => l || i < after.length - 1).map(l => `    + ${l}`)
  const before = change.before.split('\n')
  const kept = new Set(before)
  const now = new Set(after)
  return [
    ...before.filter(l => !now.has(l)).map(l => `    - ${l}`),
    ...after.filter(l => !kept.has(l)).map(l => `    + ${l}`),
  ]
}

/** `auto-import init`: returns the exit code. */
export function runInit(root: string, dryRun: boolean): number {
  const rel = (file: string): string => relative(process.cwd(), file) || '.'
  let result
  try {
    result = init(root, { dryRun })
  }
  catch (error) {
    console.error(`[auto-import] init failed: ${(error as Error).message}`)
    return 1
  }

  console.log(`[auto-import] Project: ${result.framework === 'unknown' ? 'no framework detected' : result.framework}`)
  if (result.install)
    console.log(`\n  First install the package:  ${result.install}`)

  if (result.changes.length) {
    console.log(dryRun ? '\nWould change (nothing written, --dry-run):' : '\nChanged:')
    for (const change of result.changes) {
      console.log(`  ${change.before === null ? 'create' : 'update'}  ${rel(change.file)}  — ${change.what}`)
      if (dryRun)
        console.log(lineDiff(change).join('\n'))
    }
  }
  for (const line of result.skipped)
    console.log(`  skip    ${line}`)
  if (result.manual.length) {
    console.log('\nDo these by hand:')
    for (const line of result.manual)
      console.log(`  • ${line}`)
  }
  if (!result.changes.length && !result.manual.length)
    console.log('\nAlready set up. Nothing to do.')
  else if (!dryRun)
    console.log('\nDone. Use your components, hooks and helpers without import lines.')
  return 0
}
