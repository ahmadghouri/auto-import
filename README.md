# auto-import

**by [ahmadghouri](https://github.com/ahmadghouri)** · `@ahmadghouri/auto-import`

Use your components, hooks and helpers **without writing `import` lines**: in React, Next.js (Turbopack and webpack), Vue, Svelte, Vite, webpack, Rspack, Rollup, Rolldown, esbuild, Jest, React Native, plain Node.js / Express, and Bun.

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

auto-import adds the missing `import` (or `require`) lines while your code is compiled or loaded. It also writes one `auto-imports.d.ts` file, so TypeScript and your editor know every name: autocomplete, type checking and "go to definition" keep working.

## Contents

- [Why auto-import](#why-auto-import)
- [Requirements](#requirements)
- [Quick start: A to Z](#quick-start-a-to-z)
- [Install with npm, pnpm, Yarn or Bun](#install-with-npm-pnpm-yarn-or-bun)
- [Setup for your framework](#setup-for-your-framework)
  - [Vite + React](#vite--react)
  - [Next.js (Turbopack and webpack)](#nextjs-turbopack-and-webpack)
  - [Node.js / Express (no bundler)](#nodejs--express-no-bundler)
  - [Vue and Svelte](#vue-and-svelte)
  - [Bun](#bun)
  - [webpack](#webpack) · [Rspack](#rspack) · [Rollup](#rollup) · [Rolldown](#rolldown) · [esbuild](#esbuild)
  - [Jest, React Native and other Babel builds](#jest-react-native-and-other-babel-builds)
- [The config file](#the-config-file)
  - [Zero config: what is detected](#zero-config-what-is-detected)
- [CLI](#cli)
- [TypeScript, ESLint and Git](#typescript-eslint-and-git)
- [Options](#options)
  - [`imports` and presets](#imports-and-presets)
  - [`dirs`: your own files](#dirs-your-own-files)
- [How it works](#how-it-works)
- [Troubleshooting](#troubleshooting)
- [Limitations](#limitations)
- [Development](#development)

## Why auto-import

Inspired by [`unplugin-auto-import`](https://github.com/unplugin/unplugin-auto-import) and [`unplugin-vue-components`](https://github.com/unplugin/unplugin-vue-components), and built for the React and Node.js world:

- **Next.js with Turbopack** (the default bundler since Next.js 16), as well as webpack.
- **Plain Node.js and Express with no bundler**, through `node --import @ahmadghouri/auto-import/register`, and Bun's runtime through a preload.
- **Vue and Svelte** components, including names used in templates.
- **CommonJS files**: they get `const { x } = require('…')` instead of `import`.
- **Your own folders**: components, hooks, services, utils and their TypeScript types become auto-importable, including old `module.exports` files.
- **Jest and React Native** through a Babel plugin.
- **A real parser** (Babel) instead of regular expressions. It understands scopes, function parameters, object keys, JSX tags (`<Button />`, `<motion.div>`) and TypeScript type positions, so it never adds an import that would clash with your own code.
- **Safe with built-ins**: a file named `Map.tsx` or `fetch.ts` in your folders never replaces `Map` or `fetch`.

## Requirements

| | |
| --- | --- |
| Node.js | **22.18 or newer** (22.18 is the first 22.x release that runs `.ts` files without a flag) |
| Package manager | npm, pnpm, Yarn or Bun (see [the notes](#package-manager-notes)) |
| Languages | `.js` `.jsx` `.ts` `.tsx` `.mjs` `.cjs` `.mts` `.cts`, and `.vue` `.svelte` with Vite |

Check your Node.js version with `node -v`.

## Quick start: A to Z

This is the whole flow, from an empty install to code without imports. Each step links to the details.

**The short way:** install, then let `init` do steps 2 and 3 for you.

```bash
npm install -D @ahmadghouri/auto-import
npx auto-import init          # add --dry-run to see the changes first
```

`init` finds your framework (Vite, Next.js, Express / Node.js), creates `auto-import.config.ts`, adds the plugin to `vite.config.*` or wraps `next.config.*`, adds `--import @ahmadghouri/auto-import/register` to the `node` scripts of an Express app, adds `auto-imports.d.ts` to your tsconfig `include` when it is missing, and writes the `.d.ts`. Running it again changes nothing. What it cannot edit safely, it prints for you to add by hand. Then go to step 4.

**The same steps by hand:**

**1. Install the package** as a dev dependency ([all package managers](#install-with-npm-pnpm-yarn-or-bun)). For a Node.js server without a bundler, install it as a regular dependency, since it runs with your app.

```bash
npm install -D @ahmadghouri/auto-import
```

**2. (Optional) create `auto-import.config.ts`** in your project root. Without it, auto-import [detects what to use](#zero-config-what-is-detected): presets for the packages in your `package.json`, your `components`, `hooks`, `utils`, `lib`, … folders, and any other folder your code imports from (`features`, `modules`, …, also through `@/` aliases). Write a config only to change that ([all options](#options)):

```ts
// auto-import.config.ts
import { defineConfig } from '@ahmadghouri/auto-import'

export default defineConfig({
  imports: ['react'],                          // presets for packages
  dirs: ['src/components', 'src/hooks'],       // your own folders
})
```

**3. Connect it to your build tool.** One line, for example in Vite ([every framework](#setup-for-your-framework)):

```ts
// vite.config.ts
import AutoImport from '@ahmadghouri/auto-import/vite'
export default { plugins: [AutoImport()] } // no options: it reads auto-import.config.ts, or detects
```

**4. Start your dev server once.** auto-import writes `src/auto-imports.d.ts`. Your editor now knows every name.

```bash
npm run dev
```

**5. Delete your import lines and write code.** Use `useState`, `<Button />` or `useToggle()` anywhere: the imports are added while the file is compiled. In an existing project, `npx auto-import clean` removes the import lines for you ([CLI](#cli)).

**6. Commit `auto-imports.d.ts`** so CI can type-check without building first ([TypeScript, ESLint and Git](#typescript-eslint-and-git)).

That is it. New files in `dirs` are picked up while the dev server runs. Something not working? Run `npx auto-import doctor` ([Troubleshooting](#troubleshooting)).

## Install with npm, pnpm, Yarn or Bun

Install it as a **dev dependency** when a bundler (Vite, Next.js, webpack, …) or Babel uses it, because it only runs at build time:

| Package manager | Dev dependency (bundlers, Jest, React Native) | Regular dependency (Node.js loader in production) |
| --- | --- | --- |
| npm | `npm install -D @ahmadghouri/auto-import` | `npm install @ahmadghouri/auto-import` |
| pnpm | `pnpm add -D @ahmadghouri/auto-import` | `pnpm add @ahmadghouri/auto-import` |
| Yarn | `yarn add -D @ahmadghouri/auto-import` | `yarn add @ahmadghouri/auto-import` |
| Bun | `bun add -d @ahmadghouri/auto-import` | `bun add @ahmadghouri/auto-import` |

Install it as a **regular dependency** when your production server starts with `node --import @ahmadghouri/auto-import/register` ([Node.js / Express](#nodejs--express-no-bundler)). The package must then exist after `npm install --omit=dev`.

Running the [CLI](#cli):

| npm | pnpm | Yarn | Bun |
| --- | --- | --- | --- |
| `npx auto-import` | `pnpm exec auto-import` | `yarn auto-import` | `bunx auto-import` |

### Package manager notes

- **npm and pnpm** work out of the box, including pnpm's strict `node_modules` and pnpm workspaces. Install the package in the workspace package that runs the build, not only in the workspace root.
- **Yarn 1 (classic)** works out of the box. **Yarn 2+ (Berry)** works with `nodeLinker: node-modules` in `.yarnrc.yml`. Plug'n'Play mode is not tested, and Next.js with Turbopack does not support it.
- **Bun as a package manager** works: `bun install`, and `bun run dev` with Vite, Next.js or webpack. **Bun as a runtime** (`bun src/server.ts`) has its own preload, see [Bun](#bun).
- **Monorepos**: `root` is the folder that holds `auto-import.config.*` and the `dirs`. Bundler plugins use the bundler's root. The Node.js loader looks next to the script you run and in its parent folders, then in the current folder and its parents, so `node --import … apps/api/src/server.ts` from the repo root finds `apps/api/auto-import.config.*`. The CLI looks in the current folder and its parents. Set `root` when this is not what you want.

## Setup for your framework

Every integration works **without options**: `AutoImport()` reads [the config file](#the-config-file), or [detects](#zero-config-what-is-detected) what to use when there is none, so your app and your tests share one setup. The examples below pass the options inline to show what they look like.

### Vite + React

```bash
npm install -D @ahmadghouri/auto-import @vitejs/plugin-react
```

```ts
// vite.config.ts
import react from '@vitejs/plugin-react'
import AutoImport from '@ahmadghouri/auto-import/vite'
import { defineConfig } from 'vite'

export default defineConfig({
  plugins: [
    AutoImport({
      imports: ['react', 'react-dom', 'react-router'],
      dirs: ['src/components', 'src/hooks', 'src/utils'],
    }),
    react(),
  ],
})
```

Run `npm run dev`. A new component in `src/components` is picked up right away, and the pages that use it reload. `vite build` needs no extra step.

### Next.js (Turbopack and webpack)

```ts
// next.config.ts
import { withAutoImport } from '@ahmadghouri/auto-import/next'

export default withAutoImport({
  imports: ['react', 'next'],
  dirs: ['components', 'lib', 'hooks'],
})({
  // your Next.js config
  reactStrictMode: true,
})
```

`next.config.mjs` works the same way. `next.config.js` (CommonJS) uses `const { withAutoImport } = require('@ahmadghouri/auto-import/next')`. A config function, `withAutoImport(…)(async (phase) => ({ … }))`, is supported too.

- Works with `next dev`, `next build` (Turbopack), and `next dev --webpack` / `next build --webpack`.
- `'use client'` and `'use server'` stay on the first line. Server Components, Client Components and route handlers all work.
- The `.d.ts` is written as soon as `next.config` loads in `next dev` and `next build` (which type-checks), and kept up to date while `next dev` runs. Keep `dts` on (the default): Turbopack uses this file to notice new components.
- `next start` and `next lint` leave your files alone. If a generated file cannot be written (a read-only container, say), you get a warning, never a failed build or server.
- With Turbopack, the options travel to the loader as JSON: use strings and regular expressions, not functions.

### Node.js / Express (no bundler)

Install it as a **regular dependency** (see [the table](#install-with-npm-pnpm-yarn-or-bun)), then:

```ts
// auto-import.config.ts
import { defineConfig } from '@ahmadghouri/auto-import'

export default defineConfig({
  imports: ['express', 'node'],
  dirs: [
    'src/middleware',
    'src/models',
    { path: 'src/services', namespace: true },    // userService.create()
    { path: 'src/controllers', namespace: true }, // userController.list
  ],
})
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
app.get('/users', userController.list)
app.listen(3000)
```

- ES modules get `import`, CommonJS files get `require()`. `module.exports = fn` default exports are handled.
- `.ts` files run through Node's built-in type stripping, so only erasable TypeScript is allowed (no `enum` or `namespace`).
- `node --watch` restarts the server when you add a file, and the new names come with it.
- The same works for scripts: `node --import @ahmadghouri/auto-import/register scripts/seed.ts`.
- [Namespace folders](#namespace-folders) explain the `namespace: true` entries.

### webpack

```js
// webpack.config.js
const AutoImport = require('@ahmadghouri/auto-import/webpack')

module.exports = {
  plugins: [AutoImport({ imports: ['react'], dirs: ['src/components'] })],
}
```

In ES module configs use `import AutoImport from '@ahmadghouri/auto-import/webpack'`. In watch mode and with `webpack serve`, a new component is picked up without saving the files that use it.

### Rspack

```js
// rspack.config.js
const AutoImport = require('@ahmadghouri/auto-import/rspack')

module.exports = {
  plugins: [AutoImport({ imports: ['react'], dirs: ['src/components'] })],
}
```

### Rollup

```js
// rollup.config.mjs
import AutoImport from '@ahmadghouri/auto-import/rollup'

export default {
  input: 'src/main.js',
  plugins: [AutoImport({ imports: ['react'], dirs: ['src/components'] })],
}
```

Rollup reads CommonJS files only with `@rollup/plugin-commonjs`. Add it if your `dirs` contain `.cjs` or `module.exports` files.

### Rolldown

```js
// rolldown.config.mjs
import AutoImport from '@ahmadghouri/auto-import/rolldown'

export default {
  input: 'src/main.js',
  plugins: [AutoImport({ imports: ['react'], dirs: ['src/components'] })],
}
```

### esbuild

```js
// build.mjs
import AutoImport from '@ahmadghouri/auto-import/esbuild'
import { build } from 'esbuild'

await build({
  entryPoints: ['src/main.tsx'],
  bundle: true,
  outdir: 'dist',
  plugins: [AutoImport({ imports: ['react'], dirs: ['src/components'] })],
})
```

### Vue and Svelte

`.vue` and `.svelte` files work with the Vite plugin, next to `@vitejs/plugin-vue` or `@sveltejs/vite-plugin-svelte`:

```ts
// vite.config.ts
import AutoImport from '@ahmadghouri/auto-import/vite'
import vue from '@vitejs/plugin-vue'            // or: import { svelte } from '@sveltejs/vite-plugin-svelte'

export default {
  plugins: [AutoImport(), vue()],               // AutoImport() first (Svelte's plugin also runs early)
}
```

- The imports go into the component's script: `<script setup>` in Vue, the instance `<script>` in Svelte. If there is none, one is added at the end of the file.
- Names in the **template** count too: component tags (`<UserCard />`, `<user-card>`) and the names in `{{ … }}`, `:prop="…"`, `@click="…"`, `v-if="…"`, `v-for="…"` (Vue) or `{…}` blocks (Svelte, where `$count` reads the store `count`).
- `.vue` and `.svelte` files in `dirs` are components named after the file (`user-card.vue` → `UserCard`). For Vue they are also written to `GlobalComponents` in `auto-imports.d.ts`, so Vue's editor tools type-check `<UserCard />` in templates.
- Presets: `vue` (`ref`, `computed`, `watch`, `onMounted`, `createApp`, …), `vue-router`, `pinia` and `svelte` (`onMount`, `tick`, and `writable`, `readable`, `derived` from `svelte/store`). Detected from `package.json`, like the others. A `composables` folder is detected too.
- Vue's compiler macros (`defineProps`, `defineEmits`, …) and built-in components (`<Transition>`, `<KeepAlive>`, …) and Svelte's runes (`$state`, `$derived`, …) need no import and are never imported.
- In a Vue component with only an Options API `<script>` (no `<script setup>`), template names are not imported: Vue's template cannot see that script's imports. Register those components as usual.
- Tested with Vite. Nuxt and SvelteKit (which run on Vite) and webpack's `vue-loader` are not tested yet.

### Bun

**Bun's runtime** (`bun src/server.ts`, `bun --watch`, `bun test`): preload the Bun plugin in `bunfig.toml`. Options come from `auto-import.config.*`, as for the Node.js loader.

```toml
# bunfig.toml
preload = ["@ahmadghouri/auto-import/bun-register"]
```

Or per command: `bun --preload @ahmadghouri/auto-import/bun-register src/server.ts`.

**Bun's bundler** (`Bun.build`):

```ts
import AutoImport from '@ahmadghouri/auto-import/bun'

await Bun.build({ entrypoints: ['./src/index.tsx'], outdir: './dist', plugins: [AutoImport()] })
```

Only the files of your project go through the plugin; packages in `node_modules` are loaded by Bun as usual. CommonJS files work too (`require`, `module.exports`), see [Limitations](#limitations).

### Jest, React Native and other Babel builds

```js
// babel.config.cjs
module.exports = {
  presets: [/* your presets */],
  plugins: ['@ahmadghouri/auto-import/babel'], // reads auto-import.config.*
  // or inline: plugins: [['@ahmadghouri/auto-import/babel', { imports: ['react'], dirs: ['src/components'] }]]
}
```

- **Jest**: `babel-jest` runs the plugin, and `jest.mock()` calls are still hoisted above the added imports. A test file with no `import` or `require` of its own gets `require()` under `babel-jest`, and `import` under Jest's native ESM mode.
- **React Native**: Metro uses your Babel config, so nothing else is needed.
- Without caller information, the nearest `package.json` `"type"` decides between `import` and `require()`.

## The config file

All integrations, the Node.js loader and the CLI can share one config. auto-import looks in the project root for the first of these (the Node.js loader and the CLI also look in parent folders, see [Monorepos](#package-manager-notes)):

1. `auto-import.config.ts`
2. `auto-import.config.mts`
3. `auto-import.config.js`
4. `auto-import.config.mjs`
5. `auto-import.config.cjs`
6. `auto-import.config.json`
7. an `"auto-import"` field in `package.json`

```ts
// auto-import.config.ts
import { defineConfig } from '@ahmadghouri/auto-import'

export default defineConfig({
  imports: ['react', 'react-router', { clsx: [['default', 'clsx']] }],
  dirs: ['src/components', 'src/hooks', 'src/utils'],
  eslintGlobals: true,
})
```

```jsonc
// package.json, the same thing without a separate file
{
  "auto-import": {
    "imports": ["react"],
    "dirs": ["src/components", "src/hooks"]
  }
}
```

The config is loaded synchronously, so it must not use top-level `await`. A `.ts` config may use only erasable TypeScript.

### Zero config: what is detected

Leave out `imports` or `dirs` (in the config file and in the plugin options) and auto-import fills it in each time it starts:

- **`imports`:** a preset for each package in `dependencies` or `devDependencies` that has one (`react`, `react-dom`, `react-router`, `next`, `express`, `zustand`, `@tanstack/react-query`, `react-hook-form`, `zod`, `clsx`, `axios`, `date-fns`, `mongoose`, `framer-motion`, `motion`, `vue`, `vue-router`, `pinia`, `svelte`), plus `node` for an Express or plain Node.js project.
- **`dirs`:** two sources, together:
  1. the folders that exist among `components`, `composables`, `hooks`, `utils`, `lib`, `helpers`, `stores`, `store`, `services`, `middleware`, `models` and `controllers`, under `src/` or else at the root;
  2. **any other folder your code imports from**, whatever its name (`features`, `modules`, `shared`, `domains`, …). auto-import reads the import lines of your files, follows relative paths and your tsconfig/jsconfig `paths` aliases (`@/features/auth/auth-context`), and adds each top-level folder (under `src/`, else the root) that at least two files outside it import from.

  Route and static folders (`app`, `pages`, `routes`, `api`, `assets`, `styles`, `public`, test folders) are never added. In an Express or Node.js project, `services` and `controllers` become [namespace folders](#namespace-folders).

The CLI prints what was detected. A value you set always wins: `imports: ['react']` turns off the preset detection only, `dirs: []` turns off the folder detection only, and `detect: false` turns off both.

## CLI

Writes the `.d.ts` (and the registry and ESLint files, if you enabled them) without running a bundler. This is useful in CI before `tsc`, or in projects that only use the Node.js loader.

```bash
npx auto-import            # write the files once
npx auto-import --watch    # keep them up to date while you add files
npx auto-import --root ./apps/web
npx auto-import init       # set up auto-import in this project (see the Quick start)
npx auto-import init --dry-run
npx auto-import doctor     # check the setup
npx auto-import doctor useState Button   # where does each name come from?
npx auto-import clean      # preview: import lines auto-import adds by itself
npx auto-import clean --write
npx auto-import eject      # preview: write the auto-imports into your files
npx auto-import eject --write
```

`doctor` checks the Node.js version, the config (or what was detected), `dirs` that do not exist, folders your code imports from a lot that your `dirs` leave out, name conflicts and skipped globals, whether `auto-imports.d.ts` exists and is up to date, whether your tsconfig `include` covers it, and whether the plugin is connected to Vite, Next.js or your `node` scripts. It writes nothing, and exits with code 1 when something needs fixing, so it also works in CI. With names, it prints the import line each one becomes:

```text
  ✓ Node.js 24.4.0
  · config: none, everything is detected
  · detected presets: react, zustand
  ✓ 43 names (1 from your dirs, 42 from packages) and 15 types
  ! src/auto-imports.d.ts is out of date: run `npx auto-import` or start the dev server

  Card: import { Card } from './src/components/Card.jsx'  (from your dirs)
  create: import { create } from 'zustand'  (from preset "zustand")
```

| Flag | |
| --- | --- |
| `-w, --watch` | Keep running and rewrite the files when your `dirs` change |
| `-n, --dry-run` | `init` only: print what would change, write nothing |
| `--write` | `clean` and `eject`: change the files. Without it they only print the changes |
| `--extensions <keep\|strip\|js>` | `eject`: how to write imports of your own files. `keep`: `./Button.tsx` (default for Node.js projects), `strip`: `./Button` (default with a bundler), `js`: `./Button.js` (TypeScript `NodeNext`) |
| `-r, --root <dir>` | Project root (default: the nearest folder with a config, else the current folder) |
| `-h, --help` | Show help |

**`clean`** is for a project that starts using auto-import: it removes the import lines auto-import would add by itself, file by file. A specifier is only removed when auto-import adds the very same import back (same name, same module), which it checks by planning the transform on the result. It follows relative paths and your tsconfig/jsconfig `paths` aliases (`@/components/Button`). It keeps imports with another local name (`useState as useS`), aliases it cannot resolve (set only in `vite.config`), imports with attributes, side-effect imports, and values that are also used as types (`const c: QueryClient`). Pass files or folders to limit it: `npx auto-import clean src/pages`.

**`eject`** is the way out: it writes every import auto-import adds into the file itself, as normal multi-line `import` (or `require`) statements, plus `import type` for the types your code uses from the `.d.ts`. Afterwards remove the plugin and `auto-imports.d.ts`; nothing else changes.

Both print a preview first and need `--write` to change files. Commit before running them. `.vue` and `.svelte` files are not changed by either.

A common CI setup:

```jsonc
// package.json
{
  "scripts": {
    "typecheck": "auto-import && tsc --noEmit"
  }
}
```

## TypeScript, ESLint and Git

### TypeScript

`auto-imports.d.ts` declares every auto-imported name as a global. It goes to `src/auto-imports.d.ts`, or to the root when there is no `src` folder. It is written by default when the project has a `tsconfig.json` or `jsconfig.json`, or has TypeScript installed.

Make sure your `tsconfig.json` `include` covers it. The defaults of Vite, Next.js and most templates already do:

```jsonc
{
  "include": ["src", "auto-imports.d.ts"]
}
```

Types from presets (`ReactNode`, `FC`, `Metadata`, …) and the interfaces and type aliases exported from your `dirs` are available too, without imports.

### ESLint

One line in your flat config tells `no-undef` about every auto-imported name. It reads the same config (or detection) as your build, and writes nothing:

```js
// eslint.config.js
import autoImport from '@ahmadghouri/auto-import/eslint'

export default [
  autoImport(),        // or autoImport({ root: './apps/web' }), any option to override
  // …your other configs
]
```

`autoImportGlobals()` from the same entry returns only the `{ name: 'readonly' }` object. In CommonJS: `const { default: autoImport } = require('@ahmadghouri/auto-import/eslint')`.

Prefer a file? Turn on `eslintGlobals: true` and import `.eslint-auto-import.json`:

```js
import autoImports from './.eslint-auto-import.json' with { type: 'json' }
export default [{ languageOptions: { globals: autoImports.globals } }]
```

### Git

| File | Commit it? |
| --- | --- |
| `auto-imports.d.ts` | **Yes**, so editors and CI know the names before the first build |
| `auto-imports.registry.ts` | Yes, if you import from it by hand |
| `.eslint-auto-import.json` | Yes, if your ESLint config imports it |

All three are rewritten only when the names change, so they do not cause noise in diffs.

## Options

| Option | Default | |
| --- | --- | --- |
| `imports` | detected | Presets and your own maps, see [below](#imports-and-presets). Left out: a preset for each package in `package.json` that has one ([details](#zero-config-what-is-detected)) |
| `dirs` | detected | Left out: your `components`, `hooks`, `utils`, `lib`, … folders, and the other folders your code imports from ([details](#zero-config-what-is-detected)). Folders, single files (`src/app.js`) or globs whose exports become auto-importable. Folders are scanned recursively. `!pattern` excludes, and `{ path, namespace: true }` exposes each file only under its file name ([namespace folders](#namespace-folders)). |
| `dts` | `true` if there is a tsconfig/jsconfig or TypeScript is installed | Path of the global type file. `true` = `src/auto-imports.d.ts`, or `auto-imports.d.ts` when there is no `src` folder |
| `registry` | `false` | Also write a normal module that re-exports everything, see [the registry file](#registry-file) |
| `eslintGlobals` | `false` | Write `{ "globals": { … } }` for ESLint's `no-undef`. `true` = `.eslint-auto-import.json` |
| `ignore` | `[]` | Names never to auto-import |
| `include` / `exclude` | all `.js .jsx .ts .tsx .mjs .cjs .mts .cts .vue .svelte` | Globs (relative to the root) or RegExps. `node_modules`, `.git`, `.next` and `.d.ts` files are always skipped. |
| `root` | bundler root / `process.cwd()` | Project root |
| `detect` | `true` | `false` turns off the detection of `imports` and `dirs`: what you leave out is then empty |
| `silent` | `false` | Hide warnings about name conflicts and skipped names |

### `imports` and presets

```ts
AutoImport({
  imports: [
    'react',                                         // a preset
    { 'clsx': [['default', 'clsx']] },               // import clsx from 'clsx'
    { 'zod': ['z'] },                                // import { z } from 'zod'
    { 'lodash-es': [['*', '_']] },                   // import * as _ from 'lodash-es'
    { 'next/image': [['default', 'NextImage']] },    // import NextImage from 'next/image'
    { from: 'react', imports: ['JSX'], type: true }, // type only: goes into the .d.ts, never into your code
  ],
})
```

| Preset | Names |
| --- | --- |
| `react` | Every hook (`useState`, `useEffect`, `useRef`, `useMemo`, `useCallback`, `useContext`, `useReducer`, `use`, `useActionState`, `useOptimistic`, …), `Suspense`, `Fragment`, `StrictMode`, `memo`, `forwardRef`, `lazy`, `createContext`, … and the types `ReactNode`, `FC`, `PropsWithChildren`, `ComponentProps`, `CSSProperties`, … |
| `react-dom` | `createPortal`, `flushSync`, `useFormStatus` |
| `react-router` | `BrowserRouter`, `MemoryRouter`, `Routes`, `Route`, `RouterProvider`, `createBrowserRouter`, `Link`, `NavLink`, `Navigate`, `Outlet`, `useNavigate`, `useParams`, `useLocation`, `useSearchParams`, `useLoaderData`, … |
| `next` | `Link`, `Script`, `dynamic`, `useRouter`, `usePathname`, `useSearchParams`, `useParams`, `redirect`, `notFound`, `cookies`, `headers`, `NextResponse`, `after` and the types `Metadata`, `Viewport`, `NextRequest` |
| `express` | `express` (default import), `Router` and the types `NextFunction`, `RequestHandler`, `ErrorRequestHandler` |
| `node` | `join`, `resolve`, `dirname`, `basename`, `extname`, `relative`, `readFile`, `writeFile`, `mkdir`, `readdir`, `stat`, `rm`, `existsSync`, `fileURLToPath`, `pathToFileURL`, `randomUUID`, `createHash` |
| `zustand` | `create`, `createStore`, `useStore`, and from `zustand/middleware`: `persist`, `devtools`, `createJSONStorage` |
| `@tanstack/react-query` | `QueryClient`, `QueryClientProvider`, `useQuery`, `useMutation`, `useQueryClient`, `useInfiniteQuery`, `useSuspenseQuery`, `useQueries`, `useIsFetching` |
| `react-hook-form` | `useForm`, `useFormContext`, `useController`, `useFieldArray`, `useFormState`, `useWatch`, `Controller`, `FormProvider` and the types `FieldValues`, `SubmitHandler` |
| `zod` | `z` |
| `clsx` | `clsx` (default import) |
| `axios` | `axios` (default import) |
| `date-fns` | `format`, `formatDistance`, `formatDistanceToNow`, `parseISO`, `addDays`, `addMonths`, `subDays`, `differenceInDays`, `isAfter`, `isBefore`, `isSameDay`, `startOfDay`, `endOfDay` |
| `mongoose` | `mongoose` (default import), `Schema`, `model`, `Types` |
| `framer-motion` | `motion`, `AnimatePresence`, `useAnimation`, `useInView`, `useMotionValue`, `useScroll`, `useSpring`, `useTransform` |
| `motion` | The same names as `framer-motion`, from `motion/react` |
| `vue` | `ref`, `reactive`, `computed`, `watch`, `watchEffect`, `onMounted`, `onUnmounted`, `nextTick`, `provide`, `inject`, `createApp`, `defineComponent`, `h`, `toRef`, `toRefs`, `useTemplateRef`, … and the types `Ref`, `ComputedRef`, `MaybeRef`, `PropType`, `Component` |
| `vue-router` | `RouterLink`, `RouterView`, `createRouter`, `createWebHistory`, `createWebHashHistory`, `useRoute`, `useRouter`, `useLink`, `onBeforeRouteLeave`, `onBeforeRouteUpdate` and the type `RouteRecordRaw` |
| `pinia` | `createPinia`, `defineStore`, `storeToRefs` |
| `svelte` | `onMount`, `onDestroy`, `tick`, `setContext`, `getContext`, `hasContext`, `createEventDispatcher`, `mount`, `unmount`, `untrack`, and from `svelte/store`: `writable`, `readable`, `derived` |

Presets leave out names that clash with browser or Node.js globals. `next/image` (`Image` is a DOM global) and Express's `Request`/`Response` (fetch globals) are examples. Add them under another name, as `NextImage` above.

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
| `export interface CardProps`, `export type Size = …`, `export type { Theme }` | `CardProps`, `Size`, `Theme` as types (in the `.d.ts` only: nothing is ever injected for them) |

Skipped: re-exports (`export … from`, so barrel `index.ts` files do not create duplicates), `*.d.ts`, `*.test.*`, `*.spec.*`, `*.stories.*` and `__tests__`. An anonymous default export in an `index` file right inside a `dirs` folder (`src/lib/index.ts` with `dirs: ['src/lib']`) gets no name, because `lib` says nothing about it: give the export a name.

Names may use any Unicode letters (`Größe`, `مقدار`), in exports and in file names.

```ts
dirs: [
  'src/components',            // a folder, scanned recursively
  'src/app.ts',                // a single file
  'src/features/*/hooks/*.ts', // a glob
  '!src/components/legacy',    // excluded
]
```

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

#### When two sources export the same name

The first one wins and you get a warning. The priority is: your own `imports` maps, then `dirs`, then presets. So `src/hooks/useId.ts` beats React's `useId`. Use `ignore` to drop a name completely.

#### Names that are already globals

A file in `dirs` never replaces a JavaScript, Node.js or browser global. Without this rule, `components/Map.tsx` or `lib/fetch.ts` would be imported into every file that uses `new Map()` or `fetch()`. Such names are skipped with a warning: rename the export (`MapView`), or import it by hand. Your own `imports` maps may still use a global name on purpose.

#### Registry file

With `registry: true` you also get `src/auto-imports.registry.ts`, a normal module that re-exports everything:

```ts
export { default as Button } from './components/Button.tsx'
export { Card, CardHeader } from './components/Card/index.tsx'
export type { CardProps } from './components/Card/index.tsx'
export { useEffect, useState } from 'react'
```

Use it to import things explicitly from one place (`import { Button, useState } from '@/auto-imports.registry'`). This is useful in files that you exclude from the transform, or for tools that do not run your bundler.

## How it works

```
 auto-import.config.ts ──┐
 presets ('react', …) ───┼──▶ 1. Collect names ──▶ auto-imports.d.ts (+ registry, ESLint globals)
 dirs (your files) ──────┘           │
                                     ▼
 src/App.tsx ───────────────▶ 2. Transform each file ──▶ code with import lines + source map
                                     ▲
 new / deleted files ───────▶ 3. Stay in sync
```

1. **Collect names** from presets, your import maps, and the exports of every file in `dirs`. Files are re-read only when their size or modification time changes.
2. **Transform each file** (in `.vue` and `.svelte` files, the script plus the names used in the template). A quick text check skips files that mention none of the names, ignoring the file's opening comments and directives (`'use client'`) and names right after a `.` (`list.join()`, which is a property). Otherwise the file is parsed. A name gets an import when it is used, no enclosing function or block declares it, and the file does not declare it at the top level. Imports go on the first line (after a hashbang or `'use client'`) without adding line breaks, so line numbers in stack traces do not change. A source map is returned too. A file transformed twice with the same content (client and server builds) is parsed once.
3. **Stay in sync**:
   - **Vite**: its file watcher, plus a reload of the pages that use a new or deleted name.
   - **webpack / Rspack**: rescans on every rebuild, and in watch mode also watches `dirs`. When a name appears or disappears, a small stamp file changes (the `.d.ts` when it is on). Every transformed module depends on it, so the files that use the name are rebuilt without being saved.
   - **Turbopack**: `withAutoImport()` watches `dirs` and rewrites the `.d.ts`. The loader adds the `.d.ts` as a dependency, so Turbopack runs it again. The loader also rescans at most once a second.
   - **Node.js** and **Bun's runtime**: scan once at startup (`node --watch` / `bun --watch` restart on changes).
   - **Babel**: rescans at most once a second.

## Troubleshooting

**Start with `npx auto-import doctor`.** It checks the setup in one go and says what to fix. `npx auto-import doctor <name>` tells you where a name comes from, or why it is not available.

**A name is not imported.**
- Is it in `imports` or exported from a file in `dirs`? Run `npx auto-import` and look for it in `auto-imports.d.ts`.
- Does the file declare the same name at the top level (a variable, function, class, type or import)? Then auto-import leaves it alone on purpose.
- Is the name a global like `Map`, `Image` or `fetch`? Check the warning in the terminal, and rename the export.
- Is the file excluded by `include` / `exclude`, or inside `node_modules`?

**TypeScript says "Cannot find name".** The `.d.ts` is missing or not covered by your tsconfig `include`. Run the dev server or `npx auto-import` once, then check `include`. Restart the TypeScript server in your editor if it still complains.

**`X is not defined` at runtime, but TypeScript is happy.** The file is not transformed: it is excluded, or it is loaded by a tool that is not set up (a script run with plain `node` without `--import`, or a test runner without the Babel plugin).

**A new component is not picked up.**
- Vite, webpack, Rspack and Next.js pick it up while the dev server runs. With Next.js and Turbopack, keep `dts` on.
- Node.js: use `node --watch`, or restart.
- Jest and Metro cache transformed files. Run `jest --clearCache` or `npx react-native start --reset-cache` after adding new names.

**"needs Node.js 22.18 or newer".** Upgrade Node.js, or rename `auto-import.config.ts` to `.js`.

**"Options passed to Turbopack must be plain data".** Next.js sends the options to Turbopack as JSON. Replace functions with strings or regular expressions, or move them into `auto-import.config.*`.

**A warning that `"x" from … is ignored`.** Two sources export the same name. Rename one, add it to `ignore`, or set `silent: true`.

## Limitations

- A name the file declares at the top level (or with `var`, or as a function inside a top-level block) is never auto-imported in that file, because the import would clash. A name declared only inside one function is still imported for the rest of the file.
- Turbopack notices a component created while `next dev` runs through the `.d.ts`. With `dts: false`, the stamp file lives in the OS temp folder, which Turbopack may not watch: save the file that uses the new component.
- In Vue and Svelte templates, names are read with patterns, not a full template parser: a name that only appears in a template as a local (`v-for="format in formats"`) can get an unused import. `clean` and `eject` skip `.vue` and `.svelte` files.
- In Bun's runtime, a plugin can only hand Bun ES modules. A CommonJS file of your project is therefore loaded by Bun itself, and the auto-imported names it uses are put on `globalThis` just before it runs (the `.d.ts` declares them as globals already). ES module and TypeScript files get real imports, as everywhere else.
- Node.js 22.18 to 22.22 crash (`translators:152 … reading 'exports'`) when a CommonJS file (`require`, `module.exports`) loads an ES module `.ts` file while any loader hook is active, the auto-import loader included. This is a Node.js bug, fixed in 22.23. Use Node.js 22.23 or newer, or write that file as an ES module. Files with neither `import` nor `require` are loaded as ES modules by the loader, so they are not affected.

## Development

```bash
npm install
npm test           # builds, then runs the tests (parser, folders, detection, Vite, webpack, Rspack, Rollup, Rolldown, esbuild, Next.js + Turbopack loader, Babel, Node.js/Express, Vue, Svelte, ESLint, CLI commands; Bun when installed)
npm run typecheck
npm run build
```

Examples live in [`examples/`](examples): Vite + React, Next.js, and Express.

Releasing: move the `Unreleased` notes in [CHANGELOG.md](CHANGELOG.md) under the new version, run `npm version <patch|minor|major>`, and push the tag (`git push --follow-tags`). The release workflow tests and publishes it to npm with provenance; it needs an npm token in the `NPM_TOKEN` repository secret.

## Using auto-import in your project?

The generated `auto-imports.d.ts` starts with a line that credits **auto-import by ahmadghouri**. Please keep it, and add a line to your README if you like:

```md
Imports are handled by [auto-import by ahmadghouri](https://github.com/ahmadghouri/auto-import).
```

## License

MIT © Muhammad Ahmad ([ahmadghouri](https://github.com/ahmadghouri))
