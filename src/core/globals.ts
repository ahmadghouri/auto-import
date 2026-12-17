/*
 * Names that already mean something everywhere: JavaScript built-ins, Node.js globals and
 * common browser globals. A file in `dirs` that exports one of these (`components/Map.tsx`,
 * `lib/fetch.ts`) would otherwise be imported into every file that uses the built-in,
 * and `new Map()` would silently become your component.
 */

// Lower-case window properties that are rarely used on purpose (name, status, open, find, …)
// are left out: they are common export names for your own helpers.
const BROWSER = `
window document navigator location history localStorage sessionStorage indexedDB caches crypto
performance console customElements alert confirm prompt postMessage
matchMedia getComputedStyle getSelection requestAnimationFrame cancelAnimationFrame
requestIdleCallback cancelIdleCallback setTimeout clearTimeout setInterval clearInterval
queueMicrotask structuredClone fetch atob btoa addEventListener removeEventListener dispatchEvent
Image Audio Option Text Comment Attr Node NodeList Element HTMLElement SVGElement Document
DocumentFragment ShadowRoot Range Selection Event CustomEvent UIEvent MouseEvent KeyboardEvent
FocusEvent InputEvent PointerEvent TouchEvent Touch DragEvent WheelEvent ClipboardEvent
SubmitEvent ErrorEvent ProgressEvent MessageEvent StorageEvent AnimationEvent TransitionEvent
EventTarget AbortController AbortSignal Blob File FileList FileReader FormData Headers Request Response
URL URLSearchParams WebSocket EventSource Worker SharedWorker ServiceWorker BroadcastChannel
MessageChannel MessagePort Notification MutationObserver IntersectionObserver ResizeObserver
PerformanceObserver Animation KeyframeEffect History Location Navigator Screen Storage Window
Clipboard Geolocation Permissions Cache CacheStorage Credential Lock Report Highlight Path2D
CanvasRenderingContext2D OffscreenCanvas ImageData ImageBitmap DOMParser XMLSerializer
XMLHttpRequest TextEncoder TextDecoder ReadableStream WritableStream TransformStream
Crypto CryptoKey SubtleCrypto MediaQueryList MediaStream MediaRecorder AudioContext
Plugin PluginArray MimeType Selection Gamepad VideoFrame
`

const JAVASCRIPT = `
globalThis undefined NaN Infinity eval isFinite isNaN parseFloat parseInt
decodeURI decodeURIComponent encodeURI encodeURIComponent escape unescape
Object Function Array Number Boolean String Symbol BigInt Date RegExp Error AggregateError
EvalError RangeError ReferenceError SyntaxError TypeError URIError SuppressedError
Map Set WeakMap WeakSet WeakRef FinalizationRegistry Promise Proxy Reflect JSON Math Intl Atomics
ArrayBuffer SharedArrayBuffer DataView Int8Array Uint8Array Uint8ClampedArray Int16Array
Uint16Array Int32Array Uint32Array Float16Array Float32Array Float64Array BigInt64Array
BigUint64Array Iterator AsyncIterator Generator Temporal DisposableStack AsyncDisposableStack
WebAssembly arguments
`

const NODE = `
global process Buffer require module exports __dirname __filename setImmediate clearImmediate
`

// A fixed list, not `Object.keys(globalThis)`: the result must not depend on which
// process (Vite, a Turbopack worker, the CLI) happens to run the scan.
const NAMES = new Set(`${BROWSER} ${JAVASCRIPT} ${NODE}`.split(/\s+/).filter(Boolean))

/** Is `name` a JavaScript, Node.js or browser global? */
export function isGlobalName(name: string): boolean {
  return NAMES.has(name)
}
