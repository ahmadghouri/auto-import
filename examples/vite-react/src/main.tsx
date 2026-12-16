import { createRoot } from 'react-dom/client'

// Card, Counter and useToggle (your folders) and useState/useCallback (React) are imported for you.
createRoot(document.getElementById('root')!).render(<App />)

function App() {
  const [open, toggle] = useToggle(true)
  return (
    <Card title="auto-import">
      <button onClick={toggle}>{open ? 'Hide' : 'Show'} counter</button>
      {open && <Counter start={5} />}
    </Card>
  )
}
