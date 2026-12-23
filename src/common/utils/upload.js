import busboy from 'busboy'
import { Transform } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { createHash } from 'node:crypto'
import { z } from 'zod'
import { HttpError } from '../errors/http-error.js'

const filename = z
  .string()
  .trim()
  .min(1)
  .max(200)
  .refine((name) => !/[\p{Cc}\p{Cf}\\/]/u.test(name) && !['.', '..'].includes(name))
export async function receiveFile(req, destination, maxBytes) {
  const invalid = new HttpError(400, 'Send one file in the file field')
  const large = new HttpError(413, 'File too large')
  const envelopeLimit = maxBytes + 65536
  if (!req.is('multipart/form-data')) throw new HttpError(415, 'Expected multipart/form-data')
  if (Number(req.headers['content-length']) > envelopeLimit) throw large
  let parser
  try {
    parser = busboy({
      headers: req.headers,
      defParamCharset: 'utf8',
      preservePath: true,
      limits: { fileSize: maxBytes + 1, files: 1, fields: 0, parts: 2 },
    })
  } catch {
    throw invalid
  }
  let remaining = envelopeLimit
  const cap = new Transform({
    transform(chunk, encoding, done) {
      remaining -= chunk.length
      done(remaining < 0 ? large : null, chunk)
    },
  })
  let failure,
    writing,
    name,
    size = 0
  const hash = createHash('sha256')
  const reject = () => {
    failure = invalid
  }
  parser.on('fieldsLimit', reject).on('filesLimit', reject).on('partsLimit', reject)
  parser.on('file', (field, file, info) => {
    const parsed = filename.safeParse(info.filename)
    if (field !== 'file' || !parsed.success) {
      reject()
      file.on('error', reject).resume()
      return
    }
    name = parsed.data
    const meter = new Transform({
      transform(chunk, encoding, done) {
        size += chunk.length
        hash.update(chunk)
        done(null, chunk)
      },
    })
    writing = pipeline(file, meter, destination()).catch((err) => {
      failure = err === large || err.code ? err : invalid
      parser.destroy(failure)
    })
  })
  // Keep the request socket open long enough to send a useful 4xx on parser errors.
  const abort = () => cap.destroy(invalid)
  req.once('aborted', abort)
  try {
    await pipeline(req.pipe(cap), parser)
  } catch (err) {
    failure ??= err === large ? large : invalid
    req.unpipe(cap)
    req.resume()
  } finally {
    req.off('aborted', abort)
    await writing
  }
  if (failure) throw failure
  if (!name || !size) throw invalid
  if (size > maxBytes) throw large
  return { name, size, sha256: hash.digest('hex') }
}
