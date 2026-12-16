'use client'

export function Counter() {
  const [count, setCount] = useState(0)
  const pathname = usePathname()
  return <button onClick={() => setCount(count + 1)}>COUNTER {count} {pathname}</button>
}
