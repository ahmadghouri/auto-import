# Changelog

All notable changes to `@ahmadghouri/auto-import` are listed here.
The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and versions follow [Semantic Versioning](https://semver.org/).

## [Unreleased]

### Breaking

- Node.js **22.18** or newer is required (was 22.15). 22.18 is the first 22.x release that runs `.ts` files without a flag, which `auto-import.config.ts` and the Node.js loader need. Older versions now get a clear error instead of a failed config load.
- A file in `dirs` no longer provides a name that is a JavaScript, Node.js or browser global (`Map`, `Image`, `Event`, `fetch`, …). Such a name used to be imported into every file that used the built-in. It is now skipped with a warning: rename the export, or import it by hand. Names in your own `imports` maps are not affected.
- `imports` and `dirs` are detected when you leave them out (see Added). A project that relied on an empty default now gets presets and folders: set `imports: []` or `dirs: []` to keep them empty, or `detect: false` for both.
- An anonymous default export in an `index` file directly inside a `dirs` folder (`src/index.ts` with `dirs: ['src']`) no longer gets the folder's name (`src`). Name the export, or move it into its own folder.

### Added

- Folders are also detected from your code: any top-level folder (`features`, `modules`, `shared`, …) that at least two files import from, through relative paths or tsconfig/jsconfig `paths` aliases like `@/features/…`. `doctor` suggests such folders when your own `dirs` leave them out, and `clean` removes `@/…` imports too.
- Zero config: without `imports`, a preset is used for each package in `package.json` that has one; without `dirs`, the `components`, `hooks`, `utils`, `lib`, `helpers`, `stores`, `services`, `middleware`, `models` and `controllers` folders that exist (under `src/` or the root). The new `detect` option turns this off. The CLI prints what was detected.
- `auto-import init` (`--dry-run`): detects the framework, creates `auto-import.config.ts` (or `.js`), adds the plugin to `vite.config.*`, wraps `next.config.*` in `withAutoImport()`, adds `--import @ahmadghouri/auto-import/register` to the `node` scripts of an Express or Node.js app, adds `auto-imports.d.ts` to the tsconfig `include` when it is not covered, and writes the files. Safe to run twice. Prints what it could not change by itself.
- `@ahmadghouri/auto-import/eslint`: `export default [autoImport(), …]` in `eslint.config.js` gives ESLint every auto-imported name as a global, from the same config or detection as the build. Writes no file. `autoImportGlobals()` returns only the globals.
- `auto-import doctor [names…]`: checks the Node.js version, the config, missing `dirs`, conflicts, skipped globals, the `.d.ts`, the tsconfig `include` and the build setup; exits with 1 when something needs fixing. With names, prints where each name comes from.
- `auto-import clean [paths…]` removes import lines that auto-import adds by itself, and `auto-import eject [paths…]` writes the auto-imports into your files (`--extensions keep|strip|js`). Both preview by default; `--write` applies.
- Vue and Svelte: `.vue` and `.svelte` files get imports in their script, also for names used in the template (component tags, expressions). `.vue`/`.svelte` files in `dirs` become components; Vue components are added to `GlobalComponents` in the `.d.ts`. New presets `vue`, `vue-router`, `pinia`, `svelte`; `composables` folders are detected.
- Bun: `@ahmadghouri/auto-import/bun-register` for Bun's runtime (`preload` in `bunfig.toml`), and `@ahmadghouri/auto-import/bun` for `Bun.build`. CI installs Bun to run their tests.
- Presets: `zustand`, `@tanstack/react-query`, `react-hook-form`, `zod`, `clsx`, `axios`, `date-fns`, `mongoose`, `framer-motion` and `motion`.
- Interfaces and type aliases exported from `dirs` (`export interface`, `export type`, `export type { X }`, `export { type X }`, `export default interface`) are available without imports, through `auto-imports.d.ts` and the registry. Nothing is injected for them.
- webpack and Rspack in watch mode, and Next.js with Turbopack, pick up a component created while the dev server runs, without saving the files that use it.
- `findConfigRoot`: the Node.js loader looks for `auto-import.config.*` next to the script you run and in its parent folders, then in the current folder and its parents. The CLI does the same when `--root` is not given.
- Unicode names (`Größe`, `مقدار`) in your exports and file names.
- Optional `peerDependencies` for the supported build tools.
- Tests for webpack, Rspack, Rollup, Rolldown, esbuild, the Next.js config, the Turbopack loader and the CLI, and a CI workflow (Linux, Windows, macOS; Node.js 22.18, 24, 26).

### Fixed

- Vite dev server: a new file in `dirs` that the watcher reported while it was still empty is read again a moment later, so its names are not missed until the next change.
- The Node.js loader loads `.ts` files with neither `import` nor `require` as ES modules. On Node.js 22.18 to 22.22, a script like that crashed when it got an import from an ES module file.
- `npm run build` works in `sh` (Linux, macOS): the clean step no longer uses backticks.
- A generated file that could not be written (a Windows lock) is written again on the next rebuild, instead of staying out of date until a name changes.

- A name declared only inside one function no longer blocks the import of the same name in the rest of the file. Scopes are now resolved properly.
- Babel: two configs that differ only in a RegExp (`exclude: [/a/]` vs `exclude: [/b/]`) no longer share one cached context.
- Generated files are written to a temporary file and renamed, so parallel Turbopack workers never leave a half-written `.d.ts`. On Windows, where a rename fails while another process (an editor, a virus scanner) holds the file, the write is retried for about 1.5 seconds. It then writes in place only if no other process changed the file meanwhile; with a competing writer it gives up with a warning and writes again on the next rebuild, so two writers never mix their versions. Only a reader that keeps the file open for the whole 1.5 seconds can see an in-place write.
- A read-only file system (a production container) no longer stops a build or `next start`: a failed write of a generated file is a warning.
- `withAutoImport()` no longer writes files during `next start` or `next lint`, and only watches folders during `next dev`.

### Changed

- Faster: the quick text check skips names that only appear after a `.` (`list.join()`, `promise.then`) or in the file's opening comments and directives (`'use client'`), and a file transformed twice (client and server builds) is parsed once. On a sample of 925 library files, 56% fewer files reach the parser.
- The README was rewritten: a step-by-step quick start, npm / pnpm / Yarn / Bun, every framework, the CLI, Git and troubleshooting.

## [0.1.0] - 2026-12-17

### Added

- First release: auto-imports for Vite, webpack, Rspack, Rollup, Rolldown, esbuild, Next.js (Turbopack and webpack), Babel (Jest, React Native) and plain Node.js through `node --import @ahmadghouri/auto-import/register`.
- Presets: `react`, `react-dom`, `react-router`, `next`, `express`, `node`.
- `dirs`: your own components, hooks, services and utils, including CommonJS files and namespace folders.
- `auto-imports.d.ts`, an optional registry module and ESLint globals.
- A shared `auto-import.config.*` file and the `auto-import` CLI.

[Unreleased]: https://github.com/ahmadghouri/auto-import/compare/v0.1.0...HEAD
[0.1.0]: https://github.com/ahmadghouri/auto-import/releases/tag/v0.1.0
