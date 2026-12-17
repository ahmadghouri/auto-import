import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { analyze } from '../src/core/analyze'
import { AutoImportContext } from '../src/core/context'
import { slash } from '../src/core/utils'

const R = slash(resolve('/project'))
const root = R

function ctx(): AutoImportContext {
  return new AutoImportContext({
    root,
    dts: false,
    imports: [
      'react',
      'express',
      { 'framer-motion': ['motion'], 'lodash-es': [['*', '_']] },
    ],
  })
}

const run = (code: string, file = `${R}/src/App.tsx`): string | undefined => ctx().transform(code, file)?.code

describe('analyze', () => {
  it('finds JSX components, member roots and plain references', () => {
    const a = analyze(`const x = <Button onClick={go}><motion.div /><div /></Button>`, 'a.tsx')!
    expect([...a.referenced]).toEqual(expect.arrayContaining(['Button', 'go', 'motion']))
    expect(a.referenced.has('div')).toBe(false)
    expect(a.referenced.has('onClick')).toBe(false)
  })

  it('ignores property keys, member properties and type positions', () => {
    const a = analyze(`
      const o = { useState: 1 }; o.useEffect; class A { useRef() {} }
      let t: ReactNode; function f(p: FC): Ref<number> { return p as Dispatch }
      type X = typeof useMemo
    `, 'a.ts')!
    for (const name of ['useState', 'useEffect', 'useRef', 'ReactNode', 'FC', 'Ref', 'Dispatch', 'useMemo'])
      expect(a.referenced.has(name), name).toBe(false)
  })

  it('collects every kind of module-scope declaration', () => {
    const a = analyze(`
      import Def, { a as b } from 'x'; import * as ns from 'y'
      const { c, d: [e], ...f } = obj; function g(h, { i } = {}, ...j) {} class K {}
      try {} catch ({ l }) {} enum M { N } namespace O {} interface P {} type Q = 1
      class R { constructor(private s: string) {} }
      if (x) { var hoisted = 1; function blockFn() {} let blockLet = 1 }
      declare function df(): void; import IE = require('ie')
    `, 'a.ts')!
    for (const name of ['Def', 'b', 'ns', 'c', 'e', 'f', 'g', 'K', 'M', 'O', 'P', 'Q', 'R', 'hoisted', 'blockFn', 'df', 'IE'])
      expect(a.declared.has(name), name).toBe(true)
    // Parameters, catch bindings and block-scoped names cannot clash with an import.
    for (const name of ['h', 'i', 'j', 'l', 's', 'blockLet'])
      expect(a.declared.has(name), name).toBe(false)
  })

  it('resolves references through function and block scopes', () => {
    const a = analyze(`
      function A() { const useState = 1; return useState }
      function B(useRef) { return useRef }
      function C() { return useState + useMemo }
      { let useId = 1; useId }
      try {} catch (useEffect) { useEffect }
      const D = function useCallback() { return useCallback }
      function E() { return hoistedLater; var hoistedLater }
      for (const useContext of []) useContext
    `, 'a.ts')!
    expect([...a.referenced].sort()).toEqual(['useMemo', 'useState'])
  })

  it('detects module syntax', () => {
    expect(analyze(`import x from 'y'`, 'a.js')!.esmSyntax).toBe(true)
    expect(analyze(`console.log(import.meta.url)`, 'a.js')!.esmSyntax).toBe(true)
    expect(analyze(`const x = require('y'); module.exports = x`, 'a.js')!.cjsSyntax).toBe(true)
    expect(analyze(`const require = () => {}; require()`, 'a.js')!.cjsSyntax).toBe(false)
  })

  it('returns null for code that does not parse', () => {
    expect(analyze('const = ;', 'a.js')).toBeNull()
  })
})

describe('transform (ESM)', () => {
  it('injects hooks and components on the first line', () => {
    const code = `export default function App() {\n  const [n, setN] = useState(0)\n  useEffect(() => {}, [])\n  return <Suspense><p>{n}</p></Suspense>\n}\n`
    const out = run(code)!
    expect(out.split('\n')[0]).toBe('import { Suspense, useEffect, useState } from "react";export default function App() {')
    expect(out.split('\n').length).toBe(code.split('\n').length)
  })

  it('does nothing when names are already imported or declared', () => {
    expect(run(`import { useState } from 'react'\nuseState()`)).toBeUndefined()
    expect(run(`const useState = () => 1\nuseState()`)).toBeUndefined()
    expect(run(`function f(useState) { return useState() }`)).toBeUndefined()
    expect(run(`const obj = { useState: 1 }; obj.useState`)).toBeUndefined()
  })

  it('injects a name that only another function declares locally', () => {
    const out = run(`function Local() { const useState = () => 0; return useState() }\nexport function App() { const [n] = useState(0); return n }`)!
    expect(out).toMatch(/^import \{ useState \} from "react";function Local/)
  })

  it('never injects a name the module scope declares, even in a block', () => {
    expect(run(`if (dev) { var useState = () => 0 }\nuseState()`)).toBeUndefined()
    expect(run(`if (dev) { function useState() {} }\nuseState()`, `${R}/a.js`)).toBeUndefined()
    expect(run(`interface useState {}\nuseState()`)).toBeUndefined()
  })

  it('handles default and namespace imports', () => {
    const out = run(`const app = express(); app.use(Router()); _.debounce(fn)`, `${R}/server.js`)!
    expect(out).toContain('import express, { Router } from "express";')
    expect(out).toContain('import * as _ from "lodash-es";')
  })

  it('keeps \'use client\' and hashbangs first', () => {
    expect(run(`'use client'\nuseState()`)).toMatch(/^'use client';import \{ useState \} from "react";\n/)
    expect(run(`"use client";\nuseState()`)).toMatch(/^"use client";import \{ useState \} from "react";\n/)
    expect(run(`#!/usr/bin/env node\nconst app = express()`, `${R}/cli.js`)).toMatch(/^#!\/usr\/bin\/env node\nimport express from "express";const app/)
  })

  it('injects for JSX member expressions like <motion.div>', () => {
    expect(run(`export const A = () => <motion.div animate={{}} />`)).toContain('import { motion } from "framer-motion";')
  })

  it('does not inject type-only names', () => {
    expect(run(`export const A: FC = () => null`)).toBeUndefined()
  })

  it('returns a source map', () => {
    const result = ctx().transform(`useState()`, `${R}/a.ts`)!
    expect(result.map.mappings).not.toBe('')
    expect(result.injected).toEqual(['useState'])
  })
})

describe('transform (CommonJS)', () => {
  it('uses require in CommonJS files', () => {
    const out = run(`'use strict'\nconst app = express()\napp.use(Router())\nmodule.exports = app\n`, `${R}/server.js`)!
    expect(out.split('\n')[0]).toBe(`'use strict';function __autoImportDefault(m){return m&&m.__esModule?m.default:m}const { Router } = require("express");const express = __autoImportDefault(require("express"));`)
  })

  it('respects an explicit format (Node loader)', () => {
    const out = ctx().transform(`const app = express()`, `${R}/server.js`, { format: 'cjs' })!
    expect(out.code).toContain('require("express")')
  })

  it('treats .cjs as CommonJS and .mjs as ESM', () => {
    expect(run(`useState()`, `${R}/a.cjs`)).toContain('require("react")')
    expect(run(`useState()`, `${R}/a.mjs`)).toContain('import { useState } from "react"')
  })
})

describe('filter', () => {
  it('only transforms project source files', () => {
    const c = ctx()
    expect(c.shouldTransform(`${R}/src/App.tsx`)).toBe(true)
    expect(c.shouldTransform(`${R}/src/main.ts?t=123`)).toBe(true)
    expect(c.shouldTransform(`${R}/node_modules/react/index.js`)).toBe(false)
    expect(c.shouldTransform(`${R}/src/types.d.ts`)).toBe(false)
    expect(c.shouldTransform(`${R}/src/style.css`)).toBe(false)
    expect(c.shouldTransform(`${R}/src/App.tsx?raw`)).toBe(false)
    expect(c.shouldTransform('\0virtual:thing.js')).toBe(false)
  })

  it('works when the project folder name looks like glob syntax', () => {
    const weird = slash(resolve('/work/New folder (5)/[app]'))
    const c = new AutoImportContext({ root: weird, dts: false, dirs: ['src/components'], exclude: ['src/legacy/**'] })
    expect(c.isDirFile(`${weird}/src/components/Button.tsx`)).toBe(true)
    expect(c.isDirFile(`${weird}/src/pages/Home.tsx`)).toBe(false)
    expect(c.shouldTransform(`${weird}/src/legacy/old.js`)).toBe(false)
    expect(c.shouldTransform(`${weird}/src/App.tsx`)).toBe(true)
  })

  it('respects include and exclude', () => {
    const c = new AutoImportContext({ root, dts: false, exclude: ['src/legacy/**', /\.config\.js$/] })
    expect(c.shouldTransform(`${R}/src/legacy/old.js`)).toBe(false)
    expect(c.shouldTransform(`${R}/vite.config.js`)).toBe(false)
    expect(c.shouldTransform(`${R}/src/new.js`)).toBe(true)
  })
})

describe('options', () => {
  it('rejects unknown presets with a helpful message', () => {
    expect(() => new AutoImportContext({ root, imports: ['angular' as any] })).toThrow(/Unknown preset "angular".*react/)
  })

  it('requires a local name for default imports', () => {
    expect(() => new AutoImportContext({ root, imports: [{ axios: ['default'] }] })).toThrow(/needs a local name/)
  })

  it('honours ignore', () => {
    const c = new AutoImportContext({ root, dts: false, imports: ['react'], ignore: ['useState'] })
    expect(c.transform('useState(); useRef()', `${R}/a.ts`)!.code).toMatch(/^import \{ useRef \} from "react";/)
  })
})
