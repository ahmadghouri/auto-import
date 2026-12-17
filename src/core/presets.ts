import type { ImportsGroup, PresetName } from './types'

/*
 * Presets only list names that cannot collide with a browser or Node global.
 * For example `Image` (next/image) is left out because `Image` is already a DOM
 * global, and Express's `Request`/`Response` types clash with the fetch globals.
 * Add those yourself with an alias if you want them.
 */

const react: ImportsGroup[] = [
  {
    from: 'react',
    imports: [
      'use',
      'useActionState',
      'useCallback',
      'useContext',
      'useDebugValue',
      'useDeferredValue',
      'useEffect',
      'useEffectEvent',
      'useId',
      'useImperativeHandle',
      'useInsertionEffect',
      'useLayoutEffect',
      'useMemo',
      'useOptimistic',
      'useReducer',
      'useRef',
      'useState',
      'useSyncExternalStore',
      'useTransition',
      'Activity',
      'Children',
      'Component',
      'Fragment',
      'Profiler',
      'PureComponent',
      'StrictMode',
      'Suspense',
      'cloneElement',
      'createContext',
      'createElement',
      'createRef',
      'forwardRef',
      'isValidElement',
      'lazy',
      'memo',
      'startTransition',
    ],
  },
  {
    from: 'react',
    type: true,
    imports: [
      'ChangeEvent',
      'ComponentProps',
      'ComponentPropsWithRef',
      'ComponentPropsWithoutRef',
      'ComponentType',
      'CSSProperties',
      'Dispatch',
      'FC',
      'FormEvent',
      'PropsWithChildren',
      'ReactElement',
      'ReactNode',
      'Ref',
      'RefObject',
      'SetStateAction',
    ],
  },
]

const reactDom: ImportsGroup[] = [
  { from: 'react-dom', imports: ['createPortal', 'flushSync', 'useFormStatus'] },
]

const reactRouter: ImportsGroup[] = [
  {
    from: 'react-router',
    imports: [
      'BrowserRouter',
      'HashRouter',
      'Link',
      'MemoryRouter',
      'NavLink',
      'Navigate',
      'Outlet',
      'Route',
      'RouterProvider',
      'Routes',
      'createBrowserRouter',
      'createMemoryRouter',
      'redirect',
      'useActionData',
      'useFetcher',
      'useHref',
      'useLoaderData',
      'useLocation',
      'useMatches',
      'useNavigate',
      'useNavigation',
      'useOutletContext',
      'useParams',
      'useResolvedPath',
      'useRouteError',
      'useSearchParams',
      'useSubmit',
    ],
  },
]

const next: ImportsGroup[] = [
  { from: 'next/link', imports: [['default', 'Link']] },
  { from: 'next/script', imports: [['default', 'Script']] },
  { from: 'next/dynamic', imports: [['default', 'dynamic']] },
  {
    from: 'next/navigation',
    imports: [
      'notFound',
      'permanentRedirect',
      'redirect',
      'useParams',
      'usePathname',
      'useRouter',
      'useSearchParams',
      'useSelectedLayoutSegment',
      'useSelectedLayoutSegments',
    ],
  },
  { from: 'next/headers', imports: ['cookies', 'headers', 'draftMode'] },
  { from: 'next/server', imports: ['NextResponse', 'after', 'connection'] },
  { from: 'next/server', type: true, imports: ['NextRequest'] },
  { from: 'next', type: true, imports: ['Metadata', 'Viewport'] },
]

const express: ImportsGroup[] = [
  { from: 'express', imports: [['default', 'express'], 'Router'] },
  { from: 'express', type: true, imports: ['ErrorRequestHandler', 'NextFunction', 'RequestHandler'] },
]

const node: ImportsGroup[] = [
  {
    from: 'node:path',
    imports: ['basename', 'dirname', 'extname', 'isAbsolute', 'join', 'relative', 'resolve'],
  },
  {
    from: 'node:fs/promises',
    imports: ['access', 'appendFile', 'mkdir', 'readFile', 'readdir', 'rm', 'stat', 'writeFile'],
  },
  { from: 'node:fs', imports: ['existsSync'] },
  { from: 'node:url', imports: ['fileURLToPath', 'pathToFileURL'] },
  { from: 'node:crypto', imports: ['createHash', 'randomUUID'] },
]

const zustand: ImportsGroup[] = [
  { from: 'zustand', imports: ['create', 'createStore', 'useStore'] },
  { from: 'zustand/middleware', imports: ['persist', 'devtools', 'createJSONStorage'] },
]

const reactQuery: ImportsGroup[] = [
  {
    from: '@tanstack/react-query',
    imports: [
      'QueryClient',
      'QueryClientProvider',
      'useInfiniteQuery',
      'useIsFetching',
      'useMutation',
      'useQueries',
      'useQuery',
      'useQueryClient',
      'useSuspenseQuery',
    ],
  },
]

const reactHookForm: ImportsGroup[] = [
  {
    from: 'react-hook-form',
    imports: ['Controller', 'FormProvider', 'useController', 'useFieldArray', 'useForm', 'useFormContext', 'useFormState', 'useWatch'],
  },
  { from: 'react-hook-form', type: true, imports: ['FieldValues', 'SubmitHandler'] },
]

const zod: ImportsGroup[] = [
  { from: 'zod', imports: ['z'] },
]

const clsx: ImportsGroup[] = [
  { from: 'clsx', imports: [['default', 'clsx']] },
]

const axios: ImportsGroup[] = [
  { from: 'axios', imports: [['default', 'axios']] },
]

const dateFns: ImportsGroup[] = [
  {
    from: 'date-fns',
    imports: [
      'addDays',
      'addMonths',
      'differenceInDays',
      'endOfDay',
      'format',
      'formatDistance',
      'formatDistanceToNow',
      'isAfter',
      'isBefore',
      'isSameDay',
      'parseISO',
      'startOfDay',
      'subDays',
    ],
  },
]

const mongoose: ImportsGroup[] = [
  { from: 'mongoose', imports: [['default', 'mongoose'], 'Schema', 'model', 'Types'] },
]

const motionNames = ['AnimatePresence', 'motion', 'useAnimation', 'useInView', 'useMotionValue', 'useScroll', 'useSpring', 'useTransform']

const framerMotion: ImportsGroup[] = [
  { from: 'framer-motion', imports: motionNames },
]

/** The `motion` package, the successor of framer-motion. */
const motion: ImportsGroup[] = [
  { from: 'motion/react', imports: motionNames },
]

const vue: ImportsGroup[] = [
  {
    from: 'vue',
    imports: [
      'computed',
      'createApp',
      'customRef',
      'defineAsyncComponent',
      'defineComponent',
      'effectScope',
      'h',
      'inject',
      'isRef',
      'markRaw',
      'nextTick',
      'onActivated',
      'onBeforeMount',
      'onBeforeUnmount',
      'onBeforeUpdate',
      'onDeactivated',
      'onErrorCaptured',
      'onMounted',
      'onUnmounted',
      'onUpdated',
      'provide',
      'reactive',
      'readonly',
      'ref',
      'shallowReactive',
      'shallowRef',
      'toRaw',
      'toRef',
      'toRefs',
      'toValue',
      'triggerRef',
      'unref',
      'useAttrs',
      'useId',
      'useSlots',
      'useTemplateRef',
      'watch',
      'watchEffect',
    ],
  },
  { from: 'vue', type: true, imports: ['Component', 'ComputedRef', 'MaybeRef', 'PropType', 'Ref'] },
]

const vueRouter: ImportsGroup[] = [
  {
    from: 'vue-router',
    imports: ['RouterLink', 'RouterView', 'createRouter', 'createWebHashHistory', 'createWebHistory', 'onBeforeRouteLeave', 'onBeforeRouteUpdate', 'useLink', 'useRoute', 'useRouter'],
  },
  { from: 'vue-router', type: true, imports: ['RouteRecordRaw'] },
]

const pinia: ImportsGroup[] = [
  { from: 'pinia', imports: ['createPinia', 'defineStore', 'storeToRefs'] },
]

/** Svelte 5. Runes (`$state`, `$derived`, …) need no import. `get` from svelte/store is left out: too common a name. */
const svelte: ImportsGroup[] = [
  { from: 'svelte', imports: ['createEventDispatcher', 'getContext', 'hasContext', 'mount', 'onDestroy', 'onMount', 'setContext', 'tick', 'unmount', 'untrack'] },
  { from: 'svelte/store', imports: ['derived', 'readable', 'writable'] },
]

export const presets: Record<PresetName, ImportsGroup[]> = {
  'react': react,
  'react-dom': reactDom,
  'react-router': reactRouter,
  'next': next,
  'express': express,
  'node': node,
  'zustand': zustand,
  '@tanstack/react-query': reactQuery,
  'react-hook-form': reactHookForm,
  'zod': zod,
  'clsx': clsx,
  'axios': axios,
  'date-fns': dateFns,
  'mongoose': mongoose,
  'framer-motion': framerMotion,
  'motion': motion,
  'vue': vue,
  'vue-router': vueRouter,
  'pinia': pinia,
  'svelte': svelte,
}

export const presetNames: PresetName[] = Object.keys(presets) as PresetName[]
