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

export const presets: Record<PresetName, ImportsGroup[]> = {
  'react': react,
  'react-dom': reactDom,
  'react-router': reactRouter,
  'next': next,
  'express': express,
  'node': node,
}

export const presetNames: PresetName[] = Object.keys(presets) as PresetName[]
