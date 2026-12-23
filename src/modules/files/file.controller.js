import { Router } from 'express'
import { pipeline } from 'node:stream/promises'
import { z } from 'zod'
import { HttpError } from '../../common/errors/http-error.js'
const page = z.strictObject({
  limit: z.string().regex(/^\d+$/).pipe(z.coerce.number().int().min(1).max(100)).default(20),
  offset: z.string().regex(/^\d+$/).pipe(z.coerce.number().int().nonnegative()).default(0),
})
export function fileController(service) {
  const router = Router()
  router.param('id', (req, res, next, id) => {
    if (!z.uuidv4().safeParse(id).success) throw new HttpError(400, 'Invalid file ID')
    next()
  })
  router.post('/', async (req, res) => {
    const saved = await service.upload(req)
    res
      .status(201)
      .location('/files/' + saved.id)
      .json(saved)
  })
  router.get('/', (req, res) => {
    const query = page.safeParse(req.query)
    if (!query.success) throw new HttpError(400, 'Invalid pagination')
    res.json(service.list(query.data))
  })
  router.get('/:id', (req, res) => res.json(service.get(req.params.id)))
  router.get('/:id/download', async (req, res) => {
    const { metadata, stream } = await service.download(req.params.id)
    res
      .attachment(metadata.name)
      .type('application/octet-stream')
      .set('Content-Length', String(metadata.size))
    await pipeline(stream, res)
  })
  router.delete('/:id', (req, res) => {
    service.remove(req.params.id)
    res.status(204).end()
  })
  return router
}
