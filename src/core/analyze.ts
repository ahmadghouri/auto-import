import { collectPatternNames, isNode, type Node, parseFile, type Program } from './parse'

export interface Analysis {
  /** Every name the file declares anywhere (imports, variables, params, functions, classes, types…). */
  declared: Set<string>
  /** Names used as values (including `<Component />` in JSX) in places where an import could supply them. */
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

const FUNCTION_NODES = new Set([
  'FunctionDeclaration',
  'FunctionExpression',
  'ArrowFunctionExpression',
  'ObjectMethod',
  'ClassMethod',
  'ClassPrivateMethod',
  'TSDeclareFunction',
  'TSDeclareMethod',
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

function collectDeclarations(node: Node, declared: Set<string>): void {
  switch (node.type) {
    case 'VariableDeclarator':
      collectPatternNames(node.id, declared)
      break
    case 'ClassDeclaration':
    case 'ClassExpression':
    case 'TSEnumDeclaration':
    case 'TSInterfaceDeclaration':
    case 'TSTypeAliasDeclaration':
    case 'TSImportEqualsDeclaration':
      if (node.id?.type === 'Identifier')
        declared.add(node.id.name)
      break
    case 'TSModuleDeclaration':
      if (node.id?.type === 'Identifier')
        declared.add(node.id.name)
      break
    case 'CatchClause':
      collectPatternNames(node.param, declared)
      break
    case 'ImportDefaultSpecifier':
    case 'ImportSpecifier':
    case 'ImportNamespaceSpecifier':
      declared.add(node.local.name)
      break
  }
  if (FUNCTION_NODES.has(node.type)) {
    if (node.id?.type === 'Identifier' && node.type !== 'ArrowFunctionExpression')
      declared.add(node.id.name)
    for (const param of node.params ?? [])
      collectPatternNames(param, declared)
  }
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

  const declared = new Set<string>()
  const referenced = new Set<string>()
  let esmSyntax = false

  // Iterative walk: deeply nested code must not overflow the call stack.
  const stack: Array<[node: Node, parent: Node | null, key: string]> = [[program, null, '']]
  while (stack.length) {
    const [node, parent, key] = stack.pop()!
    const type = node.type

    if (type.startsWith('TS') && !RUNTIME_TS_NODES.has(type)) {
      collectDeclarations(node, declared)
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
            stack.push([node.declaration, node, 'declaration'])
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
          referenced.add(node.name)
        break
      case 'JSXIdentifier':
        if (parent && isJsxReference(node.name, parent, key))
          referenced.add(node.name)
        break
    }

    collectDeclarations(node, declared)

    for (const childKey in node) {
      if (SKIP_KEYS.has(childKey))
        continue
      const value = node[childKey]
      if (Array.isArray(value)) {
        for (let i = value.length - 1; i >= 0; i--) {
          if (isNode(value[i]))
            stack.push([value[i], node, childKey])
        }
      }
      else if (isNode(value)) {
        stack.push([value, node, childKey])
      }
    }
  }

  const cjsSyntax = ['require', 'module', 'exports'].some(name => referenced.has(name) && !declared.has(name))
  const { at, prefix } = insertionPoint(code, program)

  return { declared, referenced, esmSyntax, cjsSyntax, insertAt: at, insertPrefix: prefix }
}
