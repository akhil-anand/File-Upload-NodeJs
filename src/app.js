import express from 'express'
import swagger from 'swagger-ui-express'
import { spec } from './docs/swagger.js'
import { mountHttp, errors } from './common/middleware/http.js'
import { fileController } from './modules/files/file.controller.js'
import { fileRepository } from './modules/files/file.repository.js'
import { fileService } from './modules/files/file.service.js'

export function createApp(env) {
  const app = express()
  const repository = fileRepository(env)
  app.locals.close = repository.close
  mountHttp(app, env)
  app.get('/health', (req, res) => {
    repository.health()
    res.json({ status: 'ok' })
  })
  app.get('/openapi.json', (req, res) => res.json(spec))
  app.use('/docs', swagger.serve, swagger.setup(spec))
  app.use('/files', fileController(fileService(repository, env)))
  app.use((req, res) => res.status(404).json({ error: 'Route not found' }))
  app.use(errors)
  return app
}
