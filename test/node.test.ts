import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { fixture } from './helpers'

const dist = resolve(__dirname, '../dist')
const register = pathToFileURL(join(dist, 'register.mjs')).href

// An Express app, half ES modules, half CommonJS, with a TypeScript service, and no imports anywhere.
const project = fixture('node', {
  'package.json': JSON.stringify({
    'type': 'module',
    'auto-import': {
      imports: ['express', 'node'],
      dirs: ['src/services', 'src/middleware'],
      dts: true,
    },
  }),
  'tsconfig.json': '{}',
  'src/server.js': `
const app = express()
app.use(logger)
app.get('/users/:id', async (req, res) => res.json(await getUser(req.params.id)))
app.get('/legacy', (req, res) => res.json(legacyInfo()))
const server = app.listen(0, async () => {
  const base = 'http://127.0.0.1:' + server.address().port
  const user = await fetch(base + '/users/7')
  const legacy = await (await fetch(base + '/legacy')).json()
  console.log(JSON.stringify({ user: await user.json(), logged: user.headers.get('x-logged'), legacy }))
  server.close()
})
`,
  'src/services/users.ts': `
export async function getUser(id: string): Promise<{ id: string, file: string }> {
  return { id, file: basename(fileURLToPath(import.meta.url)) }
}
`,
  'src/services/legacy.cjs': `
'use strict'
module.exports = { legacyInfo() { return { cjs: true, uuidLength: randomUUID().length, router: typeof Router } } }
`,
  'src/middleware/logger.js': `
export default function logger(req, res, next) {
  res.setHeader('x-logged', 'yes')
  next()
}
`,
  'src/cjs-app.cjs': `
const app = express()
app.get('/', (req, res) => res.send('ok'))
console.log(typeof app.listen, typeof legacyInfo, legacyInfo().cjs)
`,
})

afterAll(() => project.cleanup())

beforeAll(() => {
  if (!existsSync(join(dist, 'register.mjs')))
    throw new Error('Run `npm run build` before these tests (npm test does it for you).')
})

const node = (file: string): string => execFileSync(process.execPath, ['--import', register, file], {
  cwd: project.root,
  encoding: 'utf8',
})

describe('node --import @ahmadghouri/auto-import/register', () => {
  it('runs an Express app mixing ESM, CommonJS and TypeScript', () => {
    const out = JSON.parse(node('src/server.js').trim().split('\n').pop()!)
    expect(out).toEqual({
      user: { id: '7', file: 'users.ts' },
      logged: 'yes',
      legacy: { cjs: true, uuidLength: 36, router: 'function' },
    })
  })

  it('injects require() into CommonJS entry files', () => {
    expect(node('src/cjs-app.cjs').trim()).toBe('function function true')
  })

  it('writes the .d.ts on startup', () => {
    const dts = readFileSync(join(project.root, 'src/auto-imports.d.ts'), 'utf8')
    expect(dts).toContain(`const getUser: typeof import('./services/users.js')['getUser']`)
    expect(dts).toContain(`const express: typeof import('express') extends { default: infer D } ? D : typeof import('express')`)
    expect(dts).toContain(`export type { ErrorRequestHandler, NextFunction, RequestHandler } from 'express'`)
  })

  it('the CLI writes the same files without running the app', () => {
    const out = execFileSync(process.execPath, [join(dist, 'cli.mjs')], { cwd: project.root, encoding: 'utf8' })
    expect(out).toMatch(/\[auto-import\] \d+ names \(3 from your dirs/)
    expect(out).toMatch(/up to date\s+src[\\/]auto-imports\.d\.ts/)
  })
})
