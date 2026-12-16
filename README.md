# auto-import

**by [ahmadghouri](https://github.com/ahmadghouri)** · `@ahmadghouri/auto-import`

Use your components, hooks and helpers **without writing `import` lines**: in React, Next.js (Turbopack and webpack), Vite, and plain Node.js / Express.

```tsx
// Before
import { useState } from 'react'
import Link from 'next/link'
import Button from '../components/Button'
import { Card, CardHeader } from '../components/Card'
import { formatPrice } from '../lib/format'

// After: just write the code
export default function Product({ price }: { price: number }) {
  const [qty, setQty] = useState(1)
  return (
    <Card>
      <CardHeader />
      <Button onClick={() => setQty(qty + 1)}>{formatPrice(price * qty)}</Button>
      <Link href="/cart">Cart</Link>
    </Card>
  )
}
```

auto-import adds the missing `import` (or `require`) lines when your code is compiled or loaded, and writes one `auto-imports.d.ts` file so TypeScript and your editor know every name.

Inspired by [`unplugin-auto-import`](https://github.com/unplugin/unplugin-auto-import) and [`unplugin-vue-components`](https://github.com/unplugin/unplugin-vue-components). auto-import adds:

- **Next.js with Turbopack** (the default bundler since Next.js 16), as well as webpack.
- **Plain Node.js and Express with no bundler**, through `node --import @ahmadghouri/auto-import/register`.
- **CommonJS files**: they get `const { x } = require('…')` instead of `import`.
- **Your own folders**: React components, hooks, services and utils become auto-importable, including old `module.exports` files.
- **Jest and React Native** through a Babel plugin.
- **A real parser** (Babel) instead of regular expressions. It knows local variables, function parameters, object keys, JSX tags (`<Button />`, `<motion.div>`) and TypeScript type positions, so it does not add an import that would clash with your own code.

## Install

```bash
npm install -D @ahmadghouri/auto-import
```

For a Node.js server that runs with `--import @ahmadghouri/auto-import/register` in production, install it as a regular dependency (`npm install @ahmadghouri/auto-import`).

Requires Node.js 22.15 or newer.

## Setup

### Vite (React)

```ts
// vite.config.ts
import react from '@vitejs/plugin-react'
import AutoImport from '@ahmadghouri/auto-import/vite'
import { defineConfig } from 'vite'

export default defineConfig({
  plugins: [
    AutoImport({
      imports: ['react', 'react-dom'],
      dirs: ['src/components', 'src/hooks', 'src/utils'],
    }),
    react(),
  ],
})
```

### Next.js (Turbopack and webpack)

```ts
// next.config.ts
import { withAutoImport } from '@ahmadghouri/auto-import/next'

export default withAutoImport({
  imports: ['react', 'next'],
  dirs: ['components', 'lib', 'hooks'],
})({
  // your Next.js config
})
```

This works with `next dev`, `next build` (Turbopack), and `--webpack`. `'use client'` and `'use server'` stay on the first line. Server Components, Client Components and route handlers all work.

With Turbopack the options travel to the loader as JSON: use strings and regular expressions, not functions.

### Node.js / Express (no bundler)

```js
// auto-import.config.js
export default {
  imports: ['express', 'node'],
  dirs: ['src/services', 'src/middleware', 'src/models'],
}
```

```jsonc
// package.json
{
  "scripts": {
    "dev": "node --watch --import @ahmadghouri/auto-import/register src/server.ts",
    "start": "node --import @ahmadghouri/auto-import/register src/server.ts"
  }
}
```

```ts
// src/server.ts: no imports
const app = express()
app.use(logger)
app.get('/users/:id', (req, res) => res.json(getUser(Number(req.params.id))))
app.listen(3000)
```

- ES modules get `import`. CommonJS files get `require()`, and `module.exports = fn` default exports are handled.
- `.ts` files run through Node's built-in type stripping, so only erasable TypeScript is allowed (no `enum` or `namespace`).
- The config can also be `auto-import.config.{ts,mts,mjs,cjs,json}` or an `"auto-import"` field in package.json.

### webpack, Rspack, Rollup, Rolldown, esbuild

```js
// webpack.config.js
const AutoImport = require('@ahmadghouri/auto-import/webpack')
module.exports = { plugins: [AutoImport({ imports: ['react'], dirs: ['src/components'] })] }
```

The same options work for `@ahmadghouri/auto-import/rspack`, `@ahmadghouri/auto-import/rollup`, `@ahmadghouri/auto-import/rolldown` and `@ahmadghouri/auto-import/esbuild`.

### Babel: Jest, React Native, any Babel build

```js
// babel.config.cjs
module.exports = {
  plugins: ['@ahmadghouri/auto-import/babel'],
}
```

With no options the plugin reads `auto-import.config.*`, so your app bundler and your tests can share one config. This makes **Jest** work: `babel-jest` runs the plugin, and `jest.mock()` calls are still hoisted above the added imports. React Native (Metro) works the same way. You can also pass options inline: `['@ahmadghouri/auto-import/babel', { imports: ['react'], dirs: ['src/components'] }]`.

A file with no `import`, `export`, `require` or `module.exports` (a test file whose imports are all automatic, say) gets the module style its caller runs: `require()` under `babel-jest`, `import` under bundlers and Jest's native ESM mode. Without caller information the nearest `package.json` `"type"` decides.

### One config file for everything

Every integration accepts options inline. If you call it **without options** (`AutoImport()`, `withAutoImport()`, the Babel plugin, the Node.js loader, the CLI), it reads `auto-import.config.{ts,mts,js,mjs,cjs,json}` or the `"auto-import"` field in package.json from the project root:

```js
// auto-import.config.js
export default {
  imports: ['react', 'react-router'],
  dirs: ['src/components', 'src/hooks'],
}
```

### CLI: write the types without running anything

```bash
npx auto-import          # writes auto-imports.d.ts (and the other files you enabled)
npx auto-import --watch  # keeps it up to date while you add files
```

The CLI reads the same `auto-import.config.*` file as the Node.js loader.

## Options

| Option | Default | |
| --- | --- | --- |
| `imports` | `[]` | Presets and your own maps, see below |
| `dirs` | `[]` | Folders, single files (`src/app.js`) or globs whose exports become auto-importable. Folders are scanned recursively; `!pattern` excludes; `{ path, namespace: true }` exposes each file only under its file name ([namespace folders](#namespace-folders)). |
| `dts` | `true` if there is a tsconfig/jsconfig or TypeScript is installed | Path of the global type file. `true` = `src/auto-imports.d.ts`, or `auto-imports.d.ts` when there is no `src` folder |
| `registry` | `false` | Also write a normal module that re-exports everything, see below |
| `eslintGlobals` | `false` | Write `{ "globals": { … } }` for ESLint's `no-undef`. `true` = `.eslint-auto-import.json` |
| `ignore` | `[]` | Names never to auto-import |
| `include` / `exclude` | all `.js .jsx .ts .tsx .mjs .cjs .mts .cts` | Globs (relative to the root) or RegExps. `node_modules`, `.git`, `.next` and `.d.ts` files are always skipped. |
| `root` | bundler root / `process.cwd()` | Project root |
| `silent` | `false` | Hide warnings about two sources exporting the same name |

### `imports`

```ts
AutoImport({
  imports: [
    'react',                                   // a preset
    { 'clsx': [['default', 'clsx']] },          // import clsx from 'clsx'
    { 'zod': ['z'] },                           // import { z } from 'zod'
    { 'lodash-es': [['*', '_']] },              // import * as _ from 'lodash-es'
    { from: 'react', imports: ['JSX'], type: true }, // type only: goes into the .d.ts, never into your code
  ],
})
```

Presets:

| Preset | Names |
| --- | --- |
| `react` | Every hook (`useState`, `useEffect`, `useRef`, `useMemo`, `useCallback`, `useContext`, `useReducer`, `use`, `useActionState`, `useOptimistic`, …), `Suspense`, `Fragment`, `StrictMode`, `memo`, `forwardRef`, `lazy`, `createContext`, … and the types `ReactNode`, `FC`, `PropsWithChildren`, `ComponentProps`, `CSSProperties`, … |
| `react-dom` | `createPortal`, `flushSync`, `useFormStatus` |
| `react-router` | `BrowserRouter`, `MemoryRouter`, `Routes`, `Route`, `RouterProvider`, `createBrowserRouter`, `Link`, `NavLink`, `Navigate`, `Outlet`, `useNavigate`, `useParams`, `useLocation`, `useSearchParams`, `useLoaderData`, … |
| `next` | `Link`, `Script`, `dynamic`, `useRouter`, `usePathname`, `useSearchParams`, `useParams`, `redirect`, `notFound`, `cookies`, `headers`, `NextResponse`, `after` and the types `Metadata`, `Viewport`, `NextRequest` |
| `express` | `express` (default import), `Router` and the types `NextFunction`, `RequestHandler`, `ErrorRequestHandler` |
| `node` | `join`, `resolve`, `dirname`, `basename`, `extname`, `relative`, `readFile`, `writeFile`, `mkdir`, `readdir`, `stat`, `rm`, `existsSync`, `fileURLToPath`, `pathToFileURL`, `randomUUID`, `createHash` |

Presets leave out names that clash with browser or Node.js globals. `next/image` (`Image` is a DOM global) and Express's `Request`/`Response` (fetch globals) are examples. Add them under another name if you want them, for example `{ 'next/image': [['default', 'NextImage']] }`.

### `dirs`: your own files

Every file in these folders is read, and these exports become auto-importable:

| In the file | Name you use |
| --- | --- |
| `export function Card()`, `export const CardHeader = …` | `Card`, `CardHeader` |
| `export default function UserCard()` | `UserCard` |
| `export default () => …` in `user-avatar.tsx` | `UserAvatar` (from the file name; `.jsx`/`.tsx` files and capitalised names give PascalCase) |
| `export default …` in `Card/index.tsx` | `Card` (from the folder name) |
| `export default …` in `user.service.ts` | `userService` |
| `module.exports = { createUser, getUser }` in `user.service.js` | `createUser`, `getUser`, and `userService` (the whole object, for `userService.createUser()` style code) |
| `module.exports = function connect() {}` | `connect` |
| `exports.port = 3000` | `port` |

Skipped: type-only exports (`export type`, `export interface`), re-exports (`export … from`, so barrel `index.ts` files do not create duplicates), `*.d.ts`, `*.test.*`, `*.spec.*`, `*.stories.*`, `__tests__`.

#### Namespace folders

In an Express app, controllers and services often export the same function names (`login` in `auth.controller.js` and in `auth.service.js`). Mark such folders with `namespace: true`: each file is then available only under its file name, not its single exports.

```js
dirs: [
  'src/middleware',
  { path: 'src/controllers', namespace: true }, // authController.login
  { path: 'src/services', namespace: true },    // authService.login()
]
```

CommonJS files come in as `const authService = require('./services/auth.service.js')`, ES modules as `import * as authService from …`.

If two sources export the same name, the first one wins and you get a warning. Priority: your own `imports` maps, then `dirs`, then presets. So `src/hooks/useId.ts` beats React's `useId`.

## TypeScript

`auto-imports.d.ts` declares every name as a global, so type checking, autocomplete and "go to definition" work. Make sure your tsconfig `include` covers it (the default `src/` location is covered by most templates). Commit it, so CI can type-check without building first.

## ESLint

With `eslintGlobals: true`:

```js
// eslint.config.js
import autoImports from './.eslint-auto-import.json' with { type: 'json' }
export default [{ languageOptions: { globals: autoImports.globals } }]
```

## Registry file

With `registry: true` you also get `src/auto-imports.registry.ts`, a normal module that re-exports everything:

```ts
export { default as Button } from './components/Button.tsx'
export { Card, CardHeader } from './components/Card/index.tsx'
export { useEffect, useState } from 'react'
```

Use it to import things explicitly from one place (`import { Button, useState } from '@/auto-imports.registry'`), for example in files that you exclude from the transform.

## How it works

1. **Collect names**: from presets, your import maps, and the exports of every file in `dirs`. Files are re-read only when their size or modification time changes.
2. **Transform each file**: a quick text check skips files that mention none of the names. Otherwise the file is parsed, and every name that is used but not declared anywhere in the file gets an import. Imports go on the first line (after a hashbang or `'use client'`) without adding line breaks, so line numbers in stack traces do not change. A source map is returned too.
3. **Stay in sync**:
   - Vite: its file watcher, plus a reload of the pages that use a new or deleted name.
   - webpack/Rspack: rescans on every rebuild.
   - Turbopack: rescans at most once a second.
   - Node.js: scans once at startup (`node --watch` restarts on changes).
   - Babel: rescans at most once a second.

## Limitations

- If a name is declared anywhere in a file (even inside one function), it is not auto-imported in that file. This is deliberate: auto-import never adds an import that could clash with your code.
- With webpack and Turbopack, a component you create while the dev server runs is picked up when the file that uses it is saved again. Vite reloads by itself.
- Vue and Svelte single-file components are not handled. Use `unplugin-auto-import` and `unplugin-vue-components` there.

## Development

```bash
npm install
npm test          # builds, then runs the tests (parser, folders, Vite build + dev server, Node.js/Express)
npm run typecheck
npm run build
```

## Using auto-import in your project?

The generated `auto-imports.d.ts` starts with a line that credits **auto-import by ahmadghouri**. Please keep it, and add a line to your README if you like:

```md
Imports are handled by [auto-import by ahmadghouri](https://github.com/ahmadghouri/auto-import).
```

## License

MIT © Muhammad Ahmad ([ahmadghouri](https://github.com/ahmadghouri))
