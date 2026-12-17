import { spawnSync } from 'node:child_process'
import { resolve } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { fixture } from './helpers'

// Bun is optional: these tests run when `bun` is on the PATH, or BUN_BIN points to it (CI installs it).
const bunBin = process.env.BUN_BIN ?? 'bun'
const hasBun = spawnSync(bunBin, ['--version']).status === 0
const dist = resolve(__dirname, '../dist').replace(/\\/g, '/')

const project = fixture('bun', {
  'package.json': JSON.stringify({ name: 'api', type: 'module', dependencies: { express: '5' } }),
  'src/utils/greet.ts': 'export function greet(name: string) { return `BUN_OK ${name} ${basename("/a/b.txt")}` }\n',
  'src/services/users.ts': 'export function list() { return [1, 2] }\n',
  'src/server.ts': 'console.log(greet("x"), users.list().length, typeof Router)\n',
  // CommonJS: Bun treats plugin output as ESM, so these go through the native-load wrapper.
  'src/lib/hello.cjs': 'module.exports = function hello() { return "HELLO" }\n',
  'src/utils/legacy.js': 'function formatName(n) { return "NAME:" + n }\nmodule.exports = { formatName }\n',
  'src/legacy-server.js': 'const hello = require("./lib/hello.cjs")\nconsole.log(typeof Router(), formatName("a"), hello(), basename("/x/y.txt"))\nmodule.exports = { ok: 1 }\n',
  'src/esm-entry.ts': 'import legacy from "./legacy-server.js"\nimport { formatName as f } from "./utils/legacy.js"\nconsole.log(legacy.ok, f("b"))\n',
  'build.ts': [
    `import AutoImport from '${dist}/bun.mjs'`,
    `const out = await Bun.build({ entrypoints: ['./src/server.ts'], target: 'bun', plugins: [AutoImport()], external: ['express'] })`,
    `if (!out.success) { console.error(out.logs); process.exit(1) }`,
    `const code = await out.outputs[0].text()`,
    `console.log(code.includes('BUN_OK'), /from ["']express["']/.test(code))`,
  ].join('\n'),
})
afterAll(() => project.cleanup())

const run = (args: string[]): { status: number | null, out: string } => {
  const r = spawnSync(bunBin, args, { cwd: project.root, encoding: 'utf8' })
  return { status: r.status, out: `${r.stdout}${r.stderr}` }
}

describe.skipIf(!hasBun)('bun', () => {
  it('bun --preload …/bun-register: dirs, namespace folders, presets, CommonJS packages', () => {
    const r = run(['--preload', `${dist}/bun-register.mjs`, 'src/server.ts'])
    expect(r.out.trim()).toBe('BUN_OK x b.txt 2 function')
    expect(r.status).toBe(0)
  })

  it('CommonJS files: require(), module.exports, and auto-imported names', () => {
    const r = run(['--preload', `${dist}/bun-register.mjs`, 'src/esm-entry.ts'])
    expect(r.out.trim()).toBe('function NAME:a HELLO y.txt\n1 NAME:b')
    expect(r.status).toBe(0)
  })

  it('Bun.build with @ahmadghouri/auto-import/bun', () => {
    const r = run(['build.ts'])
    expect(r.out.trim()).toBe('true true')
  })
})
