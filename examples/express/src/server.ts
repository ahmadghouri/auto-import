// No imports: express, logger, getUser, listUsers and legacyHealth are added for you.
const app = express()
app.use(logger)

app.get('/users', (_req, res) => {
  res.json(listUsers())
})

app.get('/users/:id', (req, res) => {
  const user = getUser(Number(req.params.id))
  if (!user) {
    res.status(404).json({ error: 'not found' })
    return
  }
  res.json(user)
})

app.get('/health', (_req, res) => {
  res.json(legacyHealth())
})

const port = Number(process.env.PORT ?? 3000)
app.listen(port, () => console.log(`http://localhost:${port}`))
