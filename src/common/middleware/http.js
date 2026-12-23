import { createHash, randomUUID, timingSafeEqual } from 'node:crypto'
import cors from 'cors'
import helmet from 'helmet'
import pinoHttp from 'pino-http'
import { rateLimit } from 'express-rate-limit'
import { HttpError } from '../errors/http-error.js'
const digest = (value) => createHash('sha256').update(value).digest()
export function mountHttp(app, env) {
  app.disable('x-powered-by')
  app.disable('etag')
  app.use(helmet({ contentSecurityPolicy: { directives: { upgradeInsecureRequests: null } } }))
  app.use(
    pinoHttp({
      level: env.LOG_LEVEL,
      genReqId: () => randomUUID(),
      serializers: {
        req: (r) => ({ id: r.id, method: r.method }),
        res: (r) => ({ status: r.statusCode }),
      },
    }),
  )
  app.use(
    cors({ origin: env.CORS_ORIGIN ?? false, exposedHeaders: ['Content-Disposition', 'Location'] }),
  )
  const expected = digest(env.API_TOKEN)
  const limit = rateLimit({
    windowMs: 60000,
    limit: env.RATE_LIMIT,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    message: { error: 'Too many requests' },
  })
  app.use('/files', limit, (req, res, next) => {
    res.set('Cache-Control', 'no-store')
    const token = req.headers.authorization?.match(/^Bearer (\S+)$/i)?.[1]
    if (!token || !timingSafeEqual(expected, digest(token))) {
      res.set('WWW-Authenticate', 'Bearer')
      return next(new HttpError(401, 'Unauthorized'))
    }
    next()
  })
}
export function errors(err, req, res, next) {
  if (res.headersSent) return next(err)
  if (err instanceof HttpError) return res.status(err.status).json({ error: err.message })
  if (err instanceof URIError) return res.status(400).json({ error: 'Invalid path' })
  req.log.error({ type: err.name, code: err.code }, 'Storage operation failed')
  if (err.code === 'ENOSPC') return res.status(507).json({ error: 'Storage full' })
  res.status(500).json({ error: 'Internal server error' })
}
