export default function logger(req: { method: string, url: string }, _res: unknown, next: NextFunction): void {
  console.log(req.method, req.url)
  next()
}
