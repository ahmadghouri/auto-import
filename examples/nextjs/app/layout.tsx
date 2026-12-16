export const metadata: Metadata = { title: 'auto-import + Next.js' }

export default function RootLayout({ children }: { children: ReactNode }) {
  return <html lang="en"><body>{children}</body></html>
}
