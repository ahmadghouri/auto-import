import { defineConfig } from 'tsdown'

const shared = {
  platform: 'node',
  target: 'node22',
  dts: true,
  clean: false,
  fixedExtension: true,
} as const

export default defineConfig([
  {
    ...shared,
    entry: {
      'index': 'src/index.ts',
      'vite': 'src/vite.ts',
      'webpack': 'src/webpack.ts',
      'rollup': 'src/rollup.ts',
      'rolldown': 'src/rolldown.ts',
      'esbuild': 'src/esbuild.ts',
      'rspack': 'src/rspack.ts',
      'next': 'src/next.ts',
      'turbopack-loader': 'src/turbopack-loader.ts',
      'babel': 'src/babel.ts',
      'eslint': 'src/eslint.ts',
      'bun': 'src/bun.ts',
    },
    // CommonJS too: next.config.js and loaders are often loaded with require().
    format: ['esm', 'cjs'],
  },
  {
    ...shared,
    // Uses top-level await, so ES module only.
    entry: { 'register': 'src/register.ts', 'bun-register': 'src/bun-register.ts', 'cli': 'src/cli.ts' },
    format: ['esm'],
  },
])
