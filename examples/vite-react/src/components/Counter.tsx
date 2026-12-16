export default function Counter({ start = 0 }: { start?: number }) {
  const [count, setCount] = useState(start)
  return <p><button onClick={() => setCount(c => c + 1)}>count is {count}</button></p>
}
