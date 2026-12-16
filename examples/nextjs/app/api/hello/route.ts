export function GET() {
  return NextResponse.json({ ok: true, name: formatName('api') })
}
