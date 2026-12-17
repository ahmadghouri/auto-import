import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { svelte } from '@sveltejs/vite-plugin-svelte'
import vue from '@vitejs/plugin-vue'
import { build } from 'vite'
import { afterAll, describe, expect, it } from 'vitest'
import { AutoImportContext } from '../src/core/context'
import { svelteMarkupNames, vueTemplateNames } from '../src/core/sfc'
import AutoImport from '../src/vite'
import { fixture } from './helpers'

const projects: Array<{ cleanup: () => void }> = []
function project(name: string, files: Record<string, string>): ReturnType<typeof fixture> {
  const p = fixture(name, files)
  projects.push(p)
  return p
}
afterAll(() => projects.forEach(p => p.cleanup()))

async function bundle(root: string, plugins: any[]): Promise<string> {
  const result = await build({
    root,
    configFile: false,
    logLevel: 'silent',
    plugins,
    build: { write: false, minify: false, rollupOptions: { external: [/^vue/, /^svelte/] } },
  })
  const outputs = (Array.isArray(result) ? result : [result]) as Array<{ output: Array<{ type: string, code?: string }> }>
  return outputs.flatMap(r => r.output).filter(c => c.type === 'chunk').map(c => c.code).join('\n')
}

describe('template names', () => {
  it('vue: component tags, mustaches and directive values', () => {
    const names = vueTemplateNames(`<script setup>const x = 1</script>
<template>
  <!-- <Commented /> -->
  <UserCard :user="current" @click="select(user)" v-if="isReady" />
  <user-avatar v-for="(item, i) in items" :key="item.id" />
  <p class="note">{{ formatPrice(total) }} and {{ 'literal' }} {{ obj.prop }}</p>
  <Transition><div v-show="visible" /></Transition>
</template>`)
    // `item` comes from `:key="item.id"`: extra names are harmless, only known ones are imported.
    expect([...names].sort()).toEqual(['Transition', 'UserAvatar', 'UserCard', 'current', 'formatPrice', 'isReady', 'item', 'items', 'obj', 'select', 'total', 'user', 'visible'].sort())
  })

  it('svelte: component tags, {expressions}, blocks and $store', () => {
    const names = svelteMarkupNames(`<script>let a = 1</script>
<Button on:click={() => save(form)} label={title} />
{#each todos as todo (todo.id)}<Row {todo} />{/each}
{#if $count > 0}<p>{formatPrice(total)}</p>{:else}<p>none</p>{/if}
<svelte:window />
<style>.x { color: red }</style>`)
    expect([...names].sort()).toEqual(['$count', 'Button', 'Row', 'count', 'form', 'formatPrice', 'save', 'title', 'todo', 'todos', 'total'].sort())
  })
})

describe('vue', () => {
  const p = project('vue', {
    'package.json': JSON.stringify({ name: 'app', dependencies: { vue: '3' } }),
    'src/components/UserCard.vue': `<template><div class="card">USER_CARD_MARKER</div></template>\n`,
    'src/composables/useCounter.ts': `export function useCounter() { return ref(0) }\n`,
    'src/utils/price.ts': `export const formatPrice = (n: number) => 'PRICE_MARKER' + n\n`,
  })
  const ctx = new AutoImportContext({ root: p.root, dts: false })

  it('<script setup>: script and template names, injected on the first line', () => {
    const file = `${p.root}/src/App.vue`
    const code = `<script setup lang="ts">\nconst count = useCounter()\nconst total = computed(() => count.value * 2)\n</script>\n\n<template>\n  <UserCard />\n  <p>{{ formatPrice(total) }}</p>\n</template>\n`
    const out = ctx.transform(code, file)!
    expect(out.injected).toEqual(['UserCard', 'computed', 'formatPrice', 'useCounter'])
    const lines = out.code.split('\n')
    expect(lines[0]).toBe(`<script setup lang="ts">import UserCard from "./components/UserCard.vue";import { computed } from "vue";import { formatPrice } from "./utils/price.ts";import { useCounter } from "./composables/useCounter.ts";`)
    expect(lines.length).toBe(code.split('\n').length) // line numbers kept
  })

  it('no script: adds <script setup> for the template', () => {
    const out = ctx.transform(`<template><UserCard /></template>\n`, `${p.root}/src/Page.vue`)!
    expect(out.code).toBe(`<template><UserCard /></template>\n<script setup>import UserCard from "./components/UserCard.vue";</script>\n`)
  })

  it('Options API <script>: only the script names (its imports do not reach the template)', () => {
    const out = ctx.transform(`<script>\nexport default { setup() { return { n: ref(0) } } }\n</script>\n<template><UserCard /></template>\n`, `${p.root}/src/Old.vue`)!
    expect(out.injected).toEqual(['ref'])
  })

  it('leaves declared names and compiler macros alone', () => {
    const out = ctx.transform(`<script setup>\nimport { ref as formatPrice } from 'vue'\nconst props = defineProps<{ a: number }>()\n</script>\n<template>{{ formatPrice(props.a) }}</template>\n`, `${p.root}/src/D.vue`)
    expect(out).toBeNull()
  })

  it('.vue files in dirs: in the .d.ts, also as GlobalComponents', () => {
    const c = new AutoImportContext({ root: p.root, dts: 'auto-imports.d.ts' })
    c.refresh()
    const dts = readFileSync(join(p.root, 'auto-imports.d.ts'), 'utf8')
    expect(dts).toContain(`const UserCard: typeof import('./src/components/UserCard.vue')`)
    expect(dts).toMatch(/declare module 'vue' \{\n {2}export interface GlobalComponents \{\n {4}UserCard: /)
  })

  it('a real Vite build with @vitejs/plugin-vue', async () => {
    const app = project('vue-build', {
      'package.json': JSON.stringify({ name: 'app', dependencies: { vue: '3' }, devDependencies: { vite: '8' } }),
      'index.html': '<div id="app"></div><script type="module" src="/src/main.ts"></script>',
      'src/main.ts': `import App from './App.vue'\ncreateApp(App).mount('#app')\n`,
      'src/App.vue': `<script setup lang="ts">\nconst n = ref(2)\n</script>\n<template><UserCard /><p>{{ formatPrice(n) }}</p></template>\n`,
      'src/components/UserCard.vue': `<template><div>USER_CARD_MARKER</div></template>\n`,
      'src/utils/price.ts': `export const formatPrice = (n: number) => 'PRICE_MARKER' + n\n`,
    })
    const code = await bundle(app.root, [AutoImport({ dts: false }), vue()])
    expect(code).toContain('USER_CARD_MARKER')
    expect(code).toContain('PRICE_MARKER')
    expect(code).not.toContain('resolveComponent') // UserCard is a real import, not a runtime lookup
    expect(code).toMatch(/import \{[^}]*\bcreateApp\b[^}]*\} from ["']vue["']/)
  })
})

describe('svelte', () => {
  const p = project('svelte', {
    'package.json': JSON.stringify({ name: 'app', dependencies: { svelte: '5' } }),
    'src/lib/Button.svelte': `<button>BUTTON_MARKER</button>\n`,
    'src/stores/count.ts': `export const count = writable(0)\n`,
    'src/utils/price.ts': `export const formatPrice = (n: number) => 'PRICE_MARKER' + n\n`,
  })
  const ctx = new AutoImportContext({ root: p.root, dts: false, dirs: ['src/lib', 'src/stores', 'src/utils'] })

  it('instance script gets the imports; the module script is left alone', () => {
    const code = `<script module>\nexport const x = 1\n</script>\n<script lang="ts">\nonMount(() => {})\n</script>\n<Button />\n<p>{formatPrice($count)}</p>\n`
    const out = ctx.transform(code, `${p.root}/src/App.svelte`)!
    expect(out.injected).toEqual(['Button', 'count', 'formatPrice', 'onMount'])
    expect(out.code.split('\n')[3]).toBe(`<script lang="ts">import Button from "./lib/Button.svelte";import { count } from "./stores/count.ts";import { formatPrice } from "./utils/price.ts";import { onMount } from "svelte";`)
  })

  it('a real Vite build with @sveltejs/vite-plugin-svelte', async () => {
    const app = project('svelte-build', {
      'package.json': JSON.stringify({ name: 'app', dependencies: { svelte: '5' }, devDependencies: { vite: '8' } }),
      'index.html': '<div id="app"></div><script type="module" src="/src/main.ts"></script>',
      'src/main.ts': `import App from './App.svelte'\nmount(App, { target: document.getElementById('app')! })\n`,
      'src/App.svelte': `<script lang="ts">\nlet n = $state(2)\n</script>\n<Button />\n<p>{formatPrice(n)} {$count}</p>\n`,
      'src/lib/Button.svelte': `<button>BUTTON_MARKER</button>\n`,
      'src/stores/count.ts': `export const count = writable(0)\n`,
      'src/utils/price.ts': `export const formatPrice = (n: number) => 'PRICE_MARKER' + n\n`,
    })
    // AutoImport() first: vite-plugin-svelte also runs early ('pre').
    const code = await bundle(app.root, [AutoImport({ dts: false, dirs: ['src/lib', 'src/stores', 'src/utils'] }), svelte()])
    expect(code).toContain('BUTTON_MARKER')
    expect(code).toContain('PRICE_MARKER')
    expect(code).toMatch(/import \{[^}]*\bwritable\b[^}]*\} from ["']svelte\/store["']/)
  })
})
