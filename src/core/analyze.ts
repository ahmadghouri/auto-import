import { collectPatternNames, isNode, type Node, parseFile, type Program } from './parse'

export interface Analysis {
  /**
   * Names declared in the module scope (imports, top-level variables, functions, classes, types…).
   * An injected import with one of these names would clash, so they are never injected.
   * `var` and block-level functions outside any function count too: they can end up in the module scope.
   */
  declared: Set<string>
  /**
   * Names used as values (including `<Component />` in JSX) that no enclosing function or block declares:
   * an import could supply them. A name declared only inside one function is still listed when
   * another part of the file uses it freely.
   */
  referenced: Set<string>
  /** The file uses import/export syntax or `import.meta`. */
  esmSyntax: boolean
  /** The file uses a free `require`, `module` or `exports`. */
  cjsSyntax: boolean
  /** Offset where import statements can be inserted (after a hashbang and directives like 'use client'). */
  insertAt: number
  /** Text to put before the injected statements at `insertAt` (`;` after a directive without one). */
  insertPrefix: string
}

const SKIP_KEYS = new Set([
  'type',
  'start',
  'end',
  'loc',
  'range',
  'extra',
  'leadingComments',
  'trailingComments',
  'innerComments',
  'comments',
  'tokens',
  // TypeScript type positions: never need a runtime import.
  'typeAnnotation',
  'returnType',
  'typeParameters',
  'typeArguments',
  'superTypeParameters',
  'superTypeArguments',
  'implements',
  'predicate',
])

/** TypeScript nodes that still contain runtime code we must walk into. */
const RUNTIME_TS_NODES = new Set([
  'TSAsExpression',
  'TSSatisfiesExpression',
  'TSNonNullExpression',
  'TSTypeAssertion',
  'TSInstantiationExpression',
  'TSParameterProperty',
  'TSEnumDeclaration',
  'TSEnumBody',
  'TSEnumMember',
  'TSModuleDeclaration',
  'TSModuleBlock',
  'TSExportAssignment',
])

/** Type-level declarations: they clash with an import of the same name in the module scope. */
const TS_DECLARATIONS = new Set([
  'TSInterfaceDeclaration',
  'TSTypeAliasDeclaration',
  'TSImportEqualsDeclaration',
  'TSDeclareFunction',
])

/** Functions get their own scope (parameters, `var`, the name of a function expression). */
const FUNCTION_NODES = new Set([
  'FunctionDeclaration',
  'FunctionExpression',
  'ArrowFunctionExpression',
  'ObjectMethod',
  'ClassMethod',
  'ClassPrivateMethod',
])

/** Statements whose `let`, `const`, `class` or catch parameter live in a block scope. */
const BLOCK_NODES = new Set([
  'BlockStatement',
  'ForStatement',
  'ForInStatement',
  'ForOfStatement',
  'SwitchStatement',
  'CatchClause',
  'ClassExpression',
])

const KEYED_MEMBERS = new Set([
  'ObjectProperty',
  'ObjectMethod',
  'ClassProperty',
  'ClassMethod',
  'ClassAccessorProperty',
  'ClassPrivateProperty',
  'ClassPrivateMethod',
  'TSDeclareMethod',
])

interface Scope {
  parent: Scope | null
  names: Set<string>
  /** A function, static block, namespace or the module: where `var` ends up. */
  isFunction: boolean
}

function functionScope(scope: Scope): Scope {
  let s = scope
  while (!s.isFunction)
    s = s.parent!
  return s
}

/** Is this Identifier a value reference (something an import could provide)? */
function isReference(parent: Node, key: string): boolean {
  switch (parent.type) {
    case 'MemberExpression':
    case 'OptionalMemberExpression':
      return key !== 'property' || parent.computed
    case 'LabeledStatement':
    case 'BreakStatement':
    case 'ContinueStatement':
      return key !== 'label'
    case 'ImportSpecifier':
    case 'ImportDefaultSpecifier':
    case 'ImportNamespaceSpecifier':
    case 'ExportNamespaceSpecifier':
    case 'ExportDefaultSpecifier':
    case 'MetaProperty':
    case 'PrivateName':
    case 'ImportAttribute':
      return false
    case 'ExportSpecifier':
      return key === 'local'
    case 'TSEnumMember':
      return key !== 'id'
  }
  if (KEYED_MEMBERS.has(parent.type))
    return key !== 'key' || parent.computed
  return true
}

function isJsxReference(name: string, parent: Node, key: string): boolean {
  if (parent.type === 'JSXMemberExpression')
    return key === 'object' && name !== 'this'
  if ((parent.type === 'JSXOpeningElement' || parent.type === 'JSXClosingElement') && key === 'name')
    return !/^[a-z]/.test(name) && !name.includes('-')
  return false
}

function insertionPoint(code: string, program: Program): { at: number, prefix: string } {
  const directives = program.directives ?? []
  if (directives.length) {
    const last = directives[directives.length - 1]!
    const end = last.end ?? 0
    return { at: end, prefix: code[end - 1] === ';' ? '' : ';' }
  }
  if (program.interpreter) {
    const lineEnd = code.indexOf('\n', program.interpreter.end ?? 0)
    return lineEnd === -1 ? { at: code.length, prefix: '\n' } : { at: lineEnd + 1, prefix: '' }
  }
  return { at: 0, prefix: '' }
}

export function analyze(code: string, file: string): Analysis | null {
  const program = parseFile(code, file)
  if (!program)
    return null

  const moduleScope: Scope = { parent: null, names: new Set(), isFunction: true }
  const declared = new Set<string>()
  const references: Array<[name: string, scope: Scope]> = []
  let esmSyntax = false

  /** Bind `name` in `scope`; names that reach the module scope also go into `declared`. */
  const bind = (scope: Scope, name: string): void => {
    scope.names.add(name)
    if (scope === moduleScope)
      declared.add(name)
  }

  // Iterative walk: deeply nested code must not overflow the call stack.
  const stack: Array<[node: Node, parent: Node | null, key: string, scope: Scope]> = [[program, null, '', moduleScope]]
  while (stack.length) {
    const [node, parent, key, scope] = stack.pop()!
    const type = node.type

    if (type.startsWith('TS') && !RUNTIME_TS_NODES.has(type)) {
      if (TS_DECLARATIONS.has(type) && node.id?.type === 'Identifier') {
        if (scope === moduleScope)
          declared.add(node.id.name)
        // `import x = require('y')` and `declare function f()` are values too.
        if (type === 'TSImportEqualsDeclaration' || type === 'TSDeclareFunction')
          scope.names.add(node.id.name)
      }
      continue
    }

    switch (type) {
      case 'ImportDeclaration':
      case 'ExportDefaultDeclaration':
      case 'ExportAllDeclaration':
        esmSyntax = true
        break
      case 'ExportNamedDeclaration':
        esmSyntax = true
        // `export { a } from './x'` and `export type { T }` reference nothing locally.
        if (node.source || node.exportKind === 'type') {
          if (node.declaration)
            stack.push([node.declaration, node, 'declaration', scope])
          continue
        }
        break
      case 'ExportSpecifier':
        if (node.exportKind === 'type')
          continue
        break
      case 'MetaProperty':
        if (node.meta?.name === 'import')
          esmSyntax = true
        break
      case 'Identifier':
        if (parent && isReference(parent, key))
          references.push([node.name, scope])
        break
      case 'JSXIdentifier':
        if (parent && isJsxReference(node.name, parent, key))
          references.push([node.name, scope])
        break
      case 'ImportDefaultSpecifier':
      case 'ImportSpecifier':
      case 'ImportNamespaceSpecifier':
        bind(moduleScope, node.local.name)
        break
      case 'VariableDeclaration': {
        const target = node.kind === 'var' ? functionScope(scope) : scope
        const names = new Set<string>()
        for (const d of node.declarations ?? [])
          collectPatternNames(d.id, names)
        for (const name of names)
          bind(target, name)
        break
      }
      case 'FunctionDeclaration':
        if (node.id?.type === 'Identifier') {
          bind(scope, node.id.name)
          // Outside strict mode a function in a block is also hoisted to the enclosing function.
          if (functionScope(scope) === moduleScope)
            declared.add(node.id.name)
        }
        break
      case 'ClassDeclaration':
      case 'TSEnumDeclaration':
      case 'TSModuleDeclaration':
        if (node.id?.type === 'Identifier')
          bind(scope, node.id.name)
        break
    }

    // The scope this node's children see.
    let inner = scope
    if (FUNCTION_NODES.has(type) || type === 'StaticBlock' || type === 'TSModuleBlock') {
      inner = { parent: scope, names: new Set(), isFunction: true }
      if (type === 'FunctionExpression' && node.id?.type === 'Identifier')
        inner.names.add(node.id.name)
      for (const param of node.params ?? [])
        collectPatternNames(param, inner.names)
    }
    else if (BLOCK_NODES.has(type)) {
      inner = { parent: scope, names: new Set(), isFunction: false }
      if (type === 'CatchClause')
        collectPatternNames(node.param, inner.names)
      if (type === 'ClassExpression' && node.id?.type === 'Identifier')
        inner.names.add(node.id.name)
    }

    for (const childKey in node) {
      if (SKIP_KEYS.has(childKey))
        continue
      const value = node[childKey]
      if (Array.isArray(value)) {
        for (let i = value.length - 1; i >= 0; i--) {
          if (isNode(value[i]))
            stack.push([value[i], node, childKey, inner])
        }
      }
      else if (isNode(value)) {
        stack.push([value, node, childKey, inner])
      }
    }
  }

  // Resolve after the walk, so hoisted declarations below their first use still count.
  const referenced = new Set<string>()
  for (const [name, scope] of references) {
    let s: Scope | null = scope
    while (s && !s.names.has(name))
      s = s.parent
    if (!s)
      referenced.add(name)
  }

  const cjsSyntax = ['require', 'module', 'exports'].some(name => referenced.has(name) && !declared.has(name))
  const { at, prefix } = insertionPoint(code, program)

  return { declared, referenced, esmSyntax, cjsSyntax, insertAt: at, insertPrefix: prefix }
}
