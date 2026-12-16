import { parse, type ParserPlugin } from '@babel/parser'

/** Loose Babel AST node: we only read `type`, positions and child keys. */
export interface Node {
  type: string
  start?: number | null
  end?: number | null
  [key: string]: any
}

export interface Program extends Node {
  body: Node[]
  directives?: Node[]
  interpreter?: Node | null
}

const TS_EXT = /\.[cm]?ts$/
const TSX_EXT = /\.tsx$/

function pluginSets(file: string): ParserPlugin[][] {
  const clean = file.replace(/[?#].*$/, '')
  if (TSX_EXT.test(clean))
    return [['typescript', 'jsx', 'decorators-legacy'], ['typescript', 'jsx', 'decorators']]
  if (TS_EXT.test(clean))
    return [['typescript', 'decorators-legacy'], ['typescript', 'decorators']]
  // .js / .jsx / .mjs / .cjs (and anything unknown): JSX is common in React .js files.
  return [['jsx'], ['jsx', 'typescript'], []]
}

/**
 * Parse a JS/TS/JSX/TSX file. Returns null when the code does not parse,
 * so the bundler can report the syntax error itself.
 */
export function parseFile(code: string, file: string): Program | null {
  for (const plugins of pluginSets(file)) {
    for (const sourceType of ['module', 'script'] as const) {
      try {
        const ast = parse(code, {
          sourceType,
          plugins,
          errorRecovery: true,
          allowReturnOutsideFunction: true,
          allowImportExportEverywhere: true,
          allowUndeclaredExports: true,
          allowSuperOutsideMethod: true,
          allowNewTargetOutsideFunction: true,
          createParenthesizedExpressions: false,
        } as Parameters<typeof parse>[1])
        return ast.program as unknown as Program
      }
      catch {
        // try the next combination
      }
    }
  }
  return null
}

export function isNode(value: unknown): value is Node {
  return typeof value === 'object' && value !== null && typeof (value as Node).type === 'string'
}

/** Add every name bound by a declaration pattern (`{ a, b: [c] = d, ...e }`). */
export function collectPatternNames(pattern: Node | null | undefined, into: Set<string>): void {
  if (!pattern)
    return
  switch (pattern.type) {
    case 'Identifier':
      into.add(pattern.name)
      break
    case 'ObjectPattern':
      for (const prop of pattern.properties)
        collectPatternNames(prop.type === 'RestElement' ? prop.argument : prop.value, into)
      break
    case 'ArrayPattern':
      for (const el of pattern.elements)
        collectPatternNames(el, into)
      break
    case 'AssignmentPattern':
      collectPatternNames(pattern.left, into)
      break
    case 'RestElement':
      collectPatternNames(pattern.argument, into)
      break
    case 'TSParameterProperty':
      collectPatternNames(pattern.parameter, into)
      break
  }
}
