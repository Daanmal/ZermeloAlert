import { createApp } from './app.js'

const port = Number(process.env.PORT) || 3000
const host = process.env.HOST || '127.0.0.1'

let app
let server
try {
  app = createApp({ onStop: () => shutdown(), port, host })
} catch (error) {
  console.error(`Zermelo Alert could not start: ${error.message}`)
  process.exit(1)
}

server = app.listen(port, host, () => {
  const address = server.address()
  const boundHost = address && typeof address === 'object' ? address.address : host
  const boundPort = address && typeof address === 'object' ? address.port : port
  const shownHost = boundHost === '0.0.0.0' || boundHost === '::' ? 'localhost' : boundHost
  console.log(`Zermelo Alert is running on http://${shownHost}:${boundPort} (listening on ${boundHost})`)
  console.log('Open the dashboard to link Zermelo and set up push warnings.')
  app.locals.watcher.start()
})

server.on('error', (error) => {
  console.error(`Zermelo Alert could not start on ${host}:${port}: ${error.message}`)
  process.exit(1)
})

let stopping = false
function shutdown() {
  if (stopping) return
  stopping = true
  console.log('\nStopping Zermelo Alert.')
  app.locals.watcher.stop()
  server.close(() => process.exit(0))
  setTimeout(() => process.exit(0), 5000).unref()
}

process.on('SIGINT', () => shutdown())
process.on('SIGTERM', () => shutdown())
