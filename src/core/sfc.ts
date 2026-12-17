import MagicString from 'magic-string'
import type { AutoImportContext } from './context'
import { buildImports } from './inject'
import type { ImportEntry, TransformResult } from './types'
import { slash } from './utils'

/**
 * Vue and Svelte single-file components.
 *
 * Imports go into the component's script: `<script setup>` in Vue (its imports are visible
 * in the template), the instance `<script>` in Svelte. The names come from the scripts and
 * from the template: component tags (`<UserCard>`, `<user-card>`) and the expressions in
 * `{{ … }}`, `:prop="…"`, `@event="…"`, `v-if="…"` (Vue) or `{…}` (Svelte).
 */

export const SFC_RE: RegExp = /\.(?:vue|svelte)$/

interface Block {
  /** Offset of the first character inside the block. */
  start: number
  content: string
  attrs: string
}

const SCRIPT_RE = /<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi
const STYLE_RE = /<style\b[^>]*>[\s\S]*?<\/style\s*>/gi
const COMMENT_RE = /<!--[\s\S]*?-->/g

/** Names Vue's compiler handles itself: never imported. */
const VUE_RESERVED = new Set([
  'defineProps', 'defineEmits', 'defineExpose', 'defineOptions', 'defineSlots', 'defineModel', 'withDefaults',
  'Transition', 'TransitionGroup', 'KeepAlive', 'Teleport', 'Suspense', 'Component', 'Slot', 'Template',
])

const IDENT_RE = /(?<![\p{ID_Continue}$.]|\?\.)[\p{ID_Start}$_][\p{ID_Continue}$]*/gu

function scripts(code: string): Block[] {
  const blocks: Block[] = []
  const masked = code.replace(COMMENT_RE, m => ' '.repeat(m.length))
  for (const m of masked.matchAll(SCRIPT_RE)) {
    const open = m[0].indexOf('>') + 1
    blocks.push({ start: m.index! + open, content: code.slice(m.index! + open, m.index! + open + m[2]!.length), attrs: m[1]! })
  }
  return blocks
}

const hasAttr = (attrs: string, name: string): boolean => new RegExp(`(?:^|\\s)${name}(?:\\s|=|$)`).test(attrs)
const langOf = (attrs: string): string | null => attrs.match(/\blang\s*=\s*["']?(\w+)/)?.[1] ?? null

/** Identifiers in a template expression; strings and property names after `.` are skipped. */
function expressionNames(expr: string, into: Set<string>): void {
  const code = expr
    .replace(/'(?:[^'\\]|\\.)*'|"(?:[^"\\]|\\.)*"/g, '""')
    .replace(/`(?:[^`\\$]|\\.|\$(?!\{))*`/g, '""')
  for (const m of code.matchAll(IDENT_RE)) {
    into.add(m[0])
    // Svelte's `$count` reads the store `count`.
    if (m[0].length > 1 && m[0].startsWith('$'))
      into.add(m[0].slice(1))
  }
}

function pascal(tag: string): string {
  return tag.split('-').filter(Boolean).map(w => w.charAt(0).toUpperCase() + w.slice(1)).join('')
}

/** Component and value names used in a Vue template. */
export function vueTemplateNames(code: string): Set<string> {
  const names = new Set<string>()
  const open = code.search(/<template\b[^>]*>/)
  const close = code.lastIndexOf('</template>')
  if (open === -1 || close <= open)
    return names
  const template = code.slice(open, close).replace(COMMENT_RE, '')

  for (const m of template.matchAll(/<([A-Za-z][\w.-]*)/g)) {
    const tag = m[1]!.split('.')[0]!
    if (tag.includes('-'))
      names.add(pascal(tag))
    else if (/^[A-Z]/.test(tag))
      names.add(tag)
  }
  for (const m of template.matchAll(/\{\{([\s\S]*?)\}\}/g))
    expressionNames(m[1]!, names)
  // :prop="…", v-bind:prop, @event, v-on:event, #slot="…", v-if, v-for, v-model, v-show, v-html, …
  for (const m of template.matchAll(/\s(?::|@|#|v-)[^\s=/>]*\s*=\s*(?:"([^"]*)"|'([^']*)')/g)) {
    let expr = m[1] ?? m[2] ?? ''
    if (/^\s*v-for\b/.test(m[0]))
      expr = expr.split(/\s+(?:in|of)\s+/).slice(1).join(' ')
    expressionNames(expr, names)
  }
  return names
}

/** Component and value names used in a Svelte component's markup. */
export function svelteMarkupNames(code: string): Set<string> {
  const names = new Set<string>()
  const markup = code.replace(COMMENT_RE, '').replace(SCRIPT_RE, '').replace(STYLE_RE, '')
  for (const m of markup.matchAll(/<([A-Z][\w.]*)/g))
    names.add(m[1]!.split('.')[0]!)
  // `{…}` blocks, braces balanced.
  for (let i = markup.indexOf('{'); i !== -1; i = markup.indexOf('{', i + 1)) {
    let depth = 0
    let j = i
    for (; j < markup.length; j++) {
      if (markup[j] === '{')
        depth++
      else if (markup[j] === '}' && --depth === 0)
        break
    }
    let expr = markup.slice(i + 1, j).trim()
    i = j
    if (/^[/:](?:else\s*$|then|catch)|^\/|^#snippet\b/.test(expr))
      continue
    expr = expr.replace(/^(?:#if|:else\s+if|#key|#await|@html|@render|@debug)\b/, '')
    if (/^#each\b/.test(expr))
      expr = expr.slice(5).split(/\s+as\s+/)[0]!
    if (/^@const\b/.test(expr))
      expr = expr.replace(/^@const\s+[^=]+=/, '')
    expressionNames(expr, names)
  }
  return names
}

/** The missing imports for a .vue or .svelte file, added to its script. */
export function transformSfc(ctx: AutoImportContext, code: string, file: string): TransformResult | null {
  const vue = file.endsWith('.vue')
  const blocks = scripts(code)
  // Svelte: `<script module>` / `<script context="module">` is the module script; Vue: `<script setup>`.
  const isMain = (b: Block): boolean => vue ? hasAttr(b.attrs, 'setup') : !hasAttr(b.attrs, 'module') && !/context\s*=\s*["']module/.test(b.attrs)
  const main = blocks.find(isMain) ?? null
  const lang = blocks.map(b => langOf(b.attrs)).find(Boolean) ?? null
  const ext = lang === 'ts' || lang === 'tsx' || lang === 'jsx' ? lang : 'js'

  const declared = new Set<string>()
  const referenced = new Set<string>()
  let insertAt = 0
  let insertPrefix = ''
  for (const block of blocks) {
    const analysis = ctx.analyze(block.content, `${file}.${blocks.indexOf(block)}.${ext}`)
    if (!analysis)
      return null // a syntax error: leave it to the compiler to report
    analysis.declared.forEach(n => declared.add(n))
    analysis.referenced.forEach(n => referenced.add(n))
    if (block === (main ?? blocks[0])) {
      insertAt = block.start + analysis.insertAt
      insertPrefix = analysis.insertPrefix
    }
  }
  // Vue: the template sees only `<script setup>` bindings, so only then (or with no script at all).
  if (!vue || main || !blocks.length)
    (vue ? vueTemplateNames(code) : svelteMarkupNames(code)).forEach(n => referenced.add(n))

  const importer = slash(file)
  const missing: ImportEntry[] = []
  for (const name of referenced) {
    if (declared.has(name) || (vue && VUE_RESERVED.has(name)))
      continue
    const entry = ctx.entry(name)
    if (!entry || entry.type || (entry.file && entry.from === importer))
      continue
    missing.push(entry)
  }
  if (!missing.length)
    return null
  missing.sort((a, b) => (a.as < b.as ? -1 : 1))
  const statements = buildImports(missing, importer, 'esm')

  const s = new MagicString(code)
  if (main ?? blocks[0]) {
    s.appendLeft(insertAt, insertPrefix + statements)
  }
  else {
    // No script yet: add one at the end (Vue and Svelte do not mind where it is).
    const tag = vue ? `script setup${lang ? ` lang="${lang}"` : ''}` : `script${lang ? ` lang="${lang}"` : ''}`
    s.append(`${code.endsWith('\n') ? '' : '\n'}<${tag}>${statements}</script>\n`)
  }
  return {
    code: s.toString(),
    map: s.generateMap({ source: file, includeContent: true, hires: 'boundary' }),
    injected: missing.map(e => e.as),
  }
}
