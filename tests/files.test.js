import test from 'node:test'
import assert from 'node:assert/strict'
import { randomBytes, createHash } from 'node:crypto'
import { mkdtempSync, rmSync, readdirSync, unlinkSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { PassThrough } from 'node:stream'
import { setImmediate as tick } from 'node:timers/promises'
import request from 'supertest'
import { createApp } from '../src/app.js'
import { readEnvironment } from '../src/config/environment.js'
import { fileRepository } from '../src/modules/files/file.repository.js'
import { fileService } from '../src/modules/files/file.service.js'
import { errors } from '../src/common/middleware/http.js'

const token = randomBytes(32).toString('hex')
const auth = { Authorization: 'Bearer ' + token }
function setup(t, overrides = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'upload-test-'))
  const env = readEnvironment({
    API_TOKEN: token,
    STORAGE_DIR: dir,
    LOG_LEVEL: 'silent',
    ...overrides,
  })
  const app = createApp(env)
  t.after(() => {
    app.locals.close()
    rmSync(dir, { recursive: true, force: true })
  })
  return {
    api: request(app),
    env,
    dir,
    blobs: () => readdirSync(dir).filter((name) => name.endsWith('.blob')),
  }
}
test('invalid configuration fails without printing the token', () => {
  for (const config of [
    { PORT: 0 },
    { MAX_FILE_BYTES: -1 },
    { CORS_ORIGIN: '*' },
    { RATE_LIMIT: 'bad' },
  ])
    assert.throws(() => readEnvironment({ API_TOKEN: token, ...config }))
  assert.throws(
    () => readEnvironment({ API_TOKEN: 'secret' }),
    (err) => !err.message.includes('secret'),
  )
})
test('public documentation and protected file routes', async (t) => {
  const origin = 'https://example.org'
  const { api } = setup(t, { CORS_ORIGIN: origin, RATE_LIMIT: 3 })
  await api
    .get('/health')
    .set('Origin', origin)
    .expect(200, { status: 'ok' })
    .expect('Access-Control-Allow-Origin', origin)
  await api.get('/docs/').expect(200)
  const { body } = await api.get('/openapi.json').expect(200)
  assert.ok(body.paths['/files'].post.requestBody.content['multipart/form-data'])
  await api.get('/unknown').expect(404)
  await api.get('/files').expect(401)
  await api.post('/files').set('Authorization', 'Bearer wrong').expect(401)
  await api.get('/files').set(auth).expect(200, [])
  await api.get('/files').set(auth).expect(429)
})
test('binary round trip, duplicate filenames, pagination and deletion', async (t) => {
  const bytes = randomBytes(256 * 1024)
  const { api, blobs, env } = setup(t, { MAX_FILE_BYTES: bytes.length })
  const { body: file } = await api
    .post('/files')
    .set(auth)
    .attach('file', bytes, 'data.bin')
    .expect(201)
    .expect('Location', /^\/files\//)
  assert.equal(file.sha256, createHash('sha256').update(bytes).digest('hex'))
  assert.equal(file.size, bytes.length)
  assert.equal(file.name, 'data.bin')
  const path = '/files/' + file.id
  await api.get(path).set(auth).expect(200, file)
  const result = await api
    .get(path + '/download')
    .set(auth)
    .expect(200)
    .expect('Content-Disposition', /attachment/)
    .expect('Content-Type', 'application/octet-stream')
    .expect('X-Content-Type-Options', 'nosniff')
  assert.deepEqual(result.body, bytes)
  const other = await api
    .post('/files')
    .set(auth)
    .attach('file', Buffer.from('other'), 'data.bin')
    .expect(201)
  assert.notEqual(file.id, other.body.id)
  await api.get('/files?limit=1&offset=1').set(auth).expect(200, [file])
  const reopened = fileRepository(env)
  try {
    assert.equal(reopened.get(file.id).sha256, file.sha256)
  } finally {
    reopened.close()
  }
  assert.equal(blobs().length, 2)
  await api.delete(path).set(auth).expect(204)
  assert.equal(blobs().length, 1)
  await api
    .get(path + '/download')
    .set(auth)
    .expect(404)
  await api.delete(path).set(auth).expect(404)
})
test('file limit, quota and cleanup', async (t) => {
  const { api, blobs } = setup(t, { MAX_FILE_BYTES: 8, MAX_STORAGE_BYTES: 9 })
  const upload = (n) => api.post('/files').set(auth).attach('file', Buffer.alloc(n), 'a.bin')
  await upload(9).expect(413)
  await upload(70000).expect(413)
  assert.deepEqual(blobs(), [])
  const { body } = await upload(8).expect(201)
  await upload(2).expect(507)
  assert.equal(blobs().length, 1)
  await api
    .delete('/files/' + body.id)
    .set(auth)
    .expect(204)
  await upload(2).expect(201)
})
test('reject malformed uploads, extra fields and invalid IDs', async (t) => {
  const { api, blobs } = setup(t)
  const post = () => api.post('/files').set(auth)
  await post().send('raw').expect(415)
  await post().type('multipart/form-data').send('broken').expect(400)
  await post().field('anything', 'value').expect(400)
  await post().attach('other', Buffer.from('abc'), 'a').expect(400)
  await post().attach('file', Buffer.alloc(0), 'empty').expect(400)
  await post()
    .attach('file', Buffer.from('abc'), 'one')
    .attach('file', Buffer.from('abc'), 'two')
    .expect(400)
  const header = '--part\r\nContent-Disposition: form-data; name="file"; filename="'
  const multipart = (raw) =>
    post().set('Content-Type', 'multipart/form-data; boundary=part').send(raw)
  await multipart(header + '../outside"\r\n\r\ntext\r\n--part--\r\n').expect(400)
  await multipart(header + 'test"\r\n\r\nmissing end').expect(400)
  await api.get('/files/bad').set(auth).expect(400)
  await api.get('/files/%FF').set(auth).expect(400)
  await api.get('/files?limit=101').set(auth).expect(400)
  assert.deepEqual(blobs(), [])
})
test('aborted stream releases its slot and removes its partial file', async (t) => {
  const { env, blobs } = setup(t, { MAX_UPLOADS: 1 })
  const repo = fileRepository(env)
  try {
    const service = fileService(repo, env)
    const req = new PassThrough()
    req.is = () => true
    req.headers = { 'content-type': 'multipart/form-data; boundary=part' }
    const pending = service.upload(req)
    req.write(
      '--part\r\nContent-Disposition: form-data; name="file"; filename="sample"\r\n\r\n' +
        'a'.repeat(4096),
    )
    await assert.rejects(service.upload(req), { status: 503 })
    await tick()
    req.emit('aborted')
    await assert.rejects(pending, { status: 400 })
    await assert.rejects(service.upload({ ...req, is: () => false }), { status: 415 })
    assert.deepEqual(blobs(), [])
  } finally {
    repo.close()
  }
})
test('missing storage bytes produce a safe failure and metadata can be deleted', async (t) => {
  const { api, dir, blobs } = setup(t)
  const { body } = await api
    .post('/files')
    .set(auth)
    .attach('file', Buffer.from('abc'), 'data')
    .expect(201)
  unlinkSync(join(dir, blobs()[0]))
  await api
    .get('/files/' + body.id + '/download')
    .set(auth)
    .expect(500, { error: 'Internal server error' })
  await api
    .delete('/files/' + body.id)
    .set(auth)
    .expect(204)
})
test('error middleware handles full disks and started responses', () => {
  const failure = Object.assign(new Error('private'), { code: 'ENOSPC' })
  errors(failure, {}, { headersSent: true }, (err) => assert.equal(err, failure))
  errors(
    failure,
    { log: { error() {} } },
    {
      status(code) {
        assert.equal(code, 507)
        return this
      },
      json(body) {
        assert.equal(body.error, 'Storage full')
      },
    },
  )
})

test('chunked multipart requests cannot bypass the envelope limit', async (t) => {
  const { env, blobs } = setup(t, { MAX_FILE_BYTES: 8 })
  const repo = fileRepository(env)
  try {
    const req = new PassThrough()
    req.is = () => true
    req.headers = { 'content-type': 'multipart/form-data; boundary=part' }
    const result = fileService(repo, env).upload(req)
    req.write('--part\r\nContent-Disposition: form-data; name="file"; filename="a"\r\n\r\nabc')
    req.end(Buffer.alloc(70000))
    await assert.rejects(result, { status: 413 })
    assert.deepEqual(blobs(), [])
  } finally {
    repo.close()
  }
})
