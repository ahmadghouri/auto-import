# Contributing to auto-import

Thanks for helping. Bug reports, fixes, new presets and docs improvements are all welcome.

## Before you start

- **Bugs**: open an issue with the bug report form first, unless the fix is tiny and obvious.
- **Features and bigger changes**: open a feature request and wait for a reply before writing code, so your time is not spent on something that will not be merged.
- **Questions**: open an issue; there is no separate forum.

## Setup

You need Node.js **22.18 or newer** (22.23+ recommended) and npm. [Bun](https://bun.sh) is optional: its tests are skipped when it is not installed.

```bash
git clone https://github.com/<your-name>/auto-import   # your fork
cd auto-import
npm install
git checkout -b fix/short-description
```

| Command | What it does |
| --- | --- |
| `npm test` | Builds `dist/`, then runs every test with Vitest |
| `npx vitest run test/dirs.test.ts` | Runs one test file (run `npm run build` first if you changed `src/`) |
| `npm run typecheck` | TypeScript check, no output files |
| `npm run build` | Builds `dist/` with tsdown |
| `npm run dev` | Rebuilds on every change |

Set `BUN_BIN` to the path of a `bun` binary to run the Bun tests when `bun` is not on your `PATH`.

## Where things live

```
src/
  core/            shared logic, used by every integration
    context.ts     AutoImportContext: config, registry, transform, .d.ts writing
    config.ts      loading auto-import.config.*, options
    detect.ts      zero config: presets from package.json, folders from disk and imports
    presets.ts     the preset lists (react, next, vue, zod, …)
    scan.ts        reading exports from files in `dirs`
    parse.ts       parsing with @babel/parser
    analyze.ts     finding the names a file uses but does not declare
    inject.ts      writing the import / require lines
    generate.ts    auto-imports.d.ts
    sfc.ts         Vue and Svelte files
    aliases.ts     tsconfig / jsconfig `paths`
  commands/        CLI commands: init, doctor, clean, eject
  unplugin.ts      the unplugin factory; vite.ts, webpack.ts, rspack.ts, … wrap it
  next.ts          withAutoImport() for Next.js, plus turbopack-loader.ts
  babel.ts         the Babel plugin (Jest, React Native, Metro)
  register.ts      the Node.js loader (`node --import …/register`)
  bun.ts, bun-register.ts   Bun.build plugin and Bun runtime preload
  eslint.ts        ESLint flat-config globals
  cli.ts           the `auto-import` command
test/              one file per area; helpers.ts creates temporary projects
examples/          small apps for manual checks (Vite + React, Next.js, Express)
```

## Adding a preset

1. Add the list to `src/core/presets.ts` and to the `presets` object at the end of that file. Leave out names that are already JavaScript, browser or Node.js globals (`Image`, `Request`, `Event`, …): they would be imported into every file that uses the built-in.
2. Add the name to `PresetName` in `src/core/types.ts`.
3. Map the npm package to the preset in `PACKAGE_PRESETS` in `src/core/detect.ts`, so zero config picks it up.
4. Add a test (see `test/detect.test.ts` and `test/transform.test.ts`) and list the preset in the README.

## Writing tests

- Every fix needs a test that fails without it; every feature needs tests for its main cases.
- Use `fixture()` from `test/helpers.ts` to create a temporary project and `cleanup()` it at the end.
- Tests must pass on Linux, macOS and Windows: build paths with `node:path`, and do not rely on `/` separators or file-system timing.

## Pull requests

1. Keep a pull request to one change. Split unrelated fixes.
2. Run `npm test` and `npm run typecheck` before pushing.
3. Add a line to the `Unreleased` section of [CHANGELOG.md](CHANGELOG.md) under `Added`, `Changed`, `Fixed` or `Breaking`. Write it for users: what changed for them, not how the code changed.
4. Update [README.md](README.md) when an option, command or behaviour that users see changes.
5. Push to your fork and open a pull request against `main`. Fill in the template.

CI runs the tests on Linux, macOS and Windows with Node.js 22.18, 24 and 26. A maintainer reviews the pull request and may ask for changes: push new commits to the same branch. Pull requests are squash-merged.

## Code style

- TypeScript, ES modules, no semicolons, single quotes, 2-space indent: follow the file you are editing.
- No new runtime dependencies without discussing them in an issue first.
- Comments explain why, not what.

## License

By contributing, you agree that your contributions are licensed under the [MIT License](LICENSE).
