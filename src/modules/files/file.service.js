import { randomUUID } from 'node:crypto'
import { createWriteStream } from 'node:fs'
import { open, unlink } from 'node:fs/promises'
import { receiveFile } from '../../common/utils/upload.js'
import { HttpError } from '../../common/errors/http-error.js'

export function fileService(repository, env) {
  let active = 0
  return {
    list: repository.list,
    get: repository.get,
    remove: repository.remove,
    async upload(req) {
      if (active >= env.MAX_UPLOADS) throw new HttpError(503, 'Upload slots full')
      active++
      const id = randomUUID()
      const path = repository.path(id)
      let created = false
      try {
        const data = await receiveFile(
          req,
          () => {
            const stream = createWriteStream(path, { flags: 'wx', mode: 0o600 })
            stream.once('open', () => {
              created = true
            })
            return stream
          },
          env.MAX_FILE_BYTES,
        )
        return repository.save({ id, ...data })
      } catch (err) {
        if (created) await unlink(path)
        throw err
      } finally {
        active--
      }
    },
    async download(id) {
      const metadata = repository.get(id)
      const handle = await open(repository.path(id), 'r')
      return { metadata, stream: handle.createReadStream() }
    },
  }
}
