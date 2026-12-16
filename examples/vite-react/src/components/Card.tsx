export function Card({ title, children }: { title: string, children?: ReactNode }) {
  return (
    <section style={{ border: '1px solid #ccc', padding: 16, borderRadius: 8 }}>
      <h2>{title}</h2>
      {children}
    </section>
  )
}
