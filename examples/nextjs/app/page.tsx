export default function Home() {
  return (
    <main>
      <Hello name={formatName('next')} />
      <Counter />
      <Link href="/about">about</Link>
    </main>
  )
}
