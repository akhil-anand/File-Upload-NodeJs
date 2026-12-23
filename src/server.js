import pino from 'pino'
import { createApp } from './app.js'
import { readEnvironment } from './config/environment.js'
const env = readEnvironment()
const log = pino({ level: env.LOG_LEVEL })
const app = createApp(env)
const server = app.listen(env.PORT, env.HOST, (error) => {
  if (error) throw error
  log.info({ port: env.PORT, host: env.HOST }, 'File upload service ready')
})
server.requestTimeout = 120000
function shutdown() {
  log.info('Draining requests')
  server.close(() => app.locals.close())
  setTimeout(() => server.closeAllConnections(), 30000).unref()
}
process.once('SIGTERM', shutdown)
process.once('SIGINT', shutdown)
