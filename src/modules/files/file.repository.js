import { mkdirSync, unlinkSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { HttpError } from '../../common/errors/http-error.js'

export function fileRepository(env) {
  const root = resolve(env.STORAGE_DIR)
  mkdirSync(root, { recursive: true, mode: 0o700 })
  const db = new DatabaseSync(join(root, 'metadata.sqlite'))
  db.exec(`
 PRAGMA busy_timeout=3000;
 CREATE TABLE IF NOT EXISTS files(
 id TEXT PRIMARY KEY, name TEXT NOT NULL, size INTEGER NOT NULL, sha256 TEXT NOT NULL, createdAt TEXT NOT NULL
 ) STRICT;`)
  const path = (id) => join(root, id + '.blob')
  function get(id) {
    const row = db.prepare('SELECT * FROM files WHERE id=?').get(id)
    if (!row) throw new HttpError(404, 'File not found')
    return row
  }
  return {
    path,
    get,
    close: () => db.close(),
    health: () => db.prepare('SELECT id FROM files LIMIT 1').get(),
    list: ({ limit, offset }) =>
      db.prepare('SELECT * FROM files ORDER BY rowid DESC LIMIT ? OFFSET ?').all(limit, offset),
    save({ id, name, size, sha256 }) {
      // The single INSERT checks the quota and publishes the completed upload atomically.
      const row = db
        .prepare(
          `INSERT INTO files(id,name,size,sha256,createdAt)
 SELECT ?,?,?,?,? WHERE (SELECT COALESCE(SUM(size),0) FROM files) <= ?
 RETURNING *`,
        )
        .get(id, name, size, sha256, new Date().toISOString(), env.MAX_STORAGE_BYTES - size)
      if (!row) throw new HttpError(507, 'Storage quota exceeded')
      return row
    },
    remove(id) {
      get(id)
      try {
        unlinkSync(path(id))
      } catch (err) {
        if (err.code !== 'ENOENT') throw err
      }
      db.prepare('DELETE FROM files WHERE id=?').run(id)
    },
  }
}
