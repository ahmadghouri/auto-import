export type FilterPattern = string | RegExp | ReadonlyArray<string | RegExp>

/**
 * One name to import from a module.
 *
 * - `'useState'`                      → `import { useState } from '…'`
 * - `['default', 'express']`          → `import express from '…'`
 * - `['*', 'path']`                   → `import * as path from '…'`
 * - `{ name: 'z' }` / `{ name: 'default', as: 'dayjs' }`
 * - `{ name: 'FC', type: true }`       → type only: goes into the .d.ts, never into your code
 */
export type ImportItem =
  | string
  | readonly [name: string, as: string]
  | { name: string, as?: string, type?: boolean }

/** `{ 'react': ['useState', 'useEffect'], 'axios': [['default', 'axios']] }` */
export interface ImportsMap {
  [from: string]: readonly ImportItem[]
}

/** Same shape `unplugin-auto-import` uses for type-only imports. */
export interface ImportsGroup {
  from: string
  imports: readonly ImportItem[]
  /** Mark every name in this group as type-only. */
  type?: boolean
}

export type PresetName =
  | 'react'
  | 'react-dom'
  | 'react-router'
  | 'next'
  | 'express'
  | 'node'
  | 'zustand'
  | '@tanstack/react-query'
  | 'react-hook-form'
  | 'zod'
  | 'clsx'
  | 'axios'
  | 'date-fns'
  | 'mongoose'
  | 'framer-motion'
  | 'motion'
  | 'vue'
  | 'vue-router'
  | 'pinia'
  | 'svelte'

export type ImportsOption = PresetName | ImportsMap | ImportsGroup

/** One `dirs` entry: a folder, file or glob, or one with options. */
export type DirOption = string | {
  /** Folder, single file or glob, the same as a plain string entry. */
  path: string
  /**
   * Make each file available only as one object named after the file
   * (`auth.service.js` → `authService`), not its single exports.
   * Use it for folders whose files export the same names, like controllers and services.
   * ES modules come in as `import * as authService`, CommonJS as `require()`.
   */
  namespace?: boolean
}

export interface Options {
  /** Project root. Defaults to the bundler's root, or `process.cwd()`. */
  root?: string
  /**
   * Presets and your own import maps.
   * @example ['react', 'next', { 'clsx': [['default', 'clsx']] }]
   */
  imports?: readonly ImportsOption[]
  /**
   * Folders, single files or globs whose exports become auto-importable.
   * A plain folder is scanned recursively.
   * @example ['src/components', 'src/hooks', { path: 'src/services', namespace: true }]
   */
  dirs?: readonly DirOption[]
  /**
   * Where to write the global type declarations.
   * `true` = `src/auto-imports.d.ts` (or `auto-imports.d.ts` without a `src` folder).
   * Defaults to `true` when a tsconfig.json or jsconfig.json exists.
   */
  dts?: string | boolean
  /**
   * Also write one plain module that re-exports everything that can be auto-imported,
   * so you can still `import { Button } from '@/auto-imports.registry'` by hand.
   * `true` = `src/auto-imports.registry.ts` (or `.js` in a JavaScript project). Default `false`.
   */
  registry?: string | boolean
  /**
   * Write an ESLint globals file (`{ "globals": { "useState": "readonly" } }`)
   * so `no-undef` knows about auto-imported names. `true` = `.eslint-auto-import.json`. Default `false`.
   */
  eslintGlobals?: string | boolean
  /** Names that must never be auto-imported. */
  ignore?: readonly string[]
  /** Files to transform. Default: every .js/.jsx/.ts/.tsx/.mjs/.cjs/.mts/.cts file. */
  include?: FilterPattern
  /** Files to leave alone. node_modules, .git, .next and .d.ts files are always skipped. */
  exclude?: FilterPattern
  /** Hide warnings about names that two sources both export. */
  silent?: boolean
  /**
   * Fill in what you leave out: `imports` from the packages in package.json (react, next,
   * express, zustand, …) and `dirs` from the folders that exist (src/components, hooks,
   * lib, utils, …). Only options you did not set are filled in. Default `true`.
   */
  detect?: boolean
}

export type ModuleFormat = 'esm' | 'cjs'

/** A single auto-importable name after presets, maps and folders are resolved. */
export interface ImportEntry {
  /** The name your code uses. */
  as: string
  /** The exported name: `'default'`, `'*'` or a named export. */
  name: string
  /** Package specifier, or an absolute file path (forward slashes) when `file` is true. */
  from: string
  /** `from` is a file in your project, found by scanning `dirs`. */
  file: boolean
  /** Type-only: written to the .d.ts, never injected. */
  type: boolean
  /** For project files: whether the file itself is ES module or CommonJS. */
  format?: ModuleFormat
  /** Where the entry came from, for warnings. */
  origin: string
}

export interface TransformResult {
  code: string
  map: ReturnType<import('magic-string').MagicString['generateMap']>
  /** Names that were injected. */
  injected: string[]
}
