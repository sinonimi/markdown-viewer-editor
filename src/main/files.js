// File access for the main process: safe reads and writes, recent files and crash recovery.
// Nothing here imports Electron, so it can be unit-tested (and later ported) on its own.
import { randomBytes } from 'crypto'
import { constants } from 'fs'
import { access, chmod, mkdir, open, readFile, readdir, realpath, rename, stat, unlink, writeFile } from 'fs/promises'
import { basename, dirname, join } from 'path'

export const MAX_FILE_BYTES = 50 * 1024 * 1024
const UTF8_BOM = Buffer.from([0xef, 0xbb, 0xbf])

/** Identifies a version of a file on disk; a different stamp means someone changed it. */
const stampOf = (st) => ({ mtimeMs: st.mtimeMs, size: st.size })
export const sameStamp = (a, b) => Boolean(a && b) && a.mtimeMs === b.mtimeMs && a.size === b.size

export async function getStamp(path) {
  try {
    return stampOf(await stat(path))
  } catch {
    return null
  }
}

/** Turn a Node error into a sentence a person can act on. */
export function describeError(err) {
  const known = {
    ENOENT: 'The file or its folder no longer exists.',
    EACCES: 'You do not have permission to access this file.',
    EPERM: 'You do not have permission to access this file.',
    EROFS: 'The disk is read-only.',
    ENOSPC: 'The disk is full.',
    EISDIR: 'This is a folder, not a file.'
  }
  return known[err?.code] || err?.message || String(err)
}

function detectEol(text) {
  const crlf = (text.match(/\r\n/g) || []).length
  const lf = (text.match(/\n/g) || []).length - crlf
  return { eol: crlf > lf ? '\r\n' : '\n', mixedEol: crlf > 0 && lf > 0 }
}

/**
 * Read a text file. Line endings become \n for editing; `eol` and `bom` record the original
 * form so that saving puts them back.
 */
export async function readTextFile(path) {
  const st = await stat(path)
  if (!st.isFile()) throw new Error('This is not a regular file.')
  if (st.size > MAX_FILE_BYTES) throw new Error('This file is larger than 50 MB.')
  let bytes = await readFile(path)
  if (bytes.includes(0)) throw new Error('This looks like a binary file, not text.')

  const bom = bytes.subarray(0, 3).equals(UTF8_BOM)
  if (bom) bytes = bytes.subarray(3)

  let text
  let encoding = 'utf-8'
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(bytes)
  } catch {
    // Not UTF-8: decode so it is readable, and flag it. The UI asks before converting it.
    encoding = 'windows-1252'
    text = new TextDecoder(encoding).decode(bytes)
  }
  return { path, content: text.replace(/\r\n?/g, '\n'), ...detectEol(text), bom, encoding, stamp: stampOf(st) }
}

/**
 * Replace a file in one step: write a temporary file beside it, flush it, then rename it over
 * the original. A crash or power cut leaves either the old or the new file, never half of one.
 */
async function writeAtomic(target, data, mode) {
  const tmp = join(dirname(target), `.${basename(target).slice(0, 80)}.${randomBytes(6).toString('hex')}.tmp`)
  const handle = await open(tmp, 'wx', mode ?? 0o666)
  try {
    try {
      await handle.writeFile(data)
      await handle.sync()
    } finally {
      await handle.close()
    }
    if (mode !== undefined) await chmod(tmp, mode)
    await rename(tmp, target)
  } catch (err) {
    await unlink(tmp).catch(() => {})
    throw err
  }
}

/**
 * Save text. Returns { stamp }, or { conflict: true } without writing when the file on disk is
 * no longer the version described by `expected`.
 */
export async function writeTextFile(path, content, { eol = '\n', bom = false, expected = null } = {}) {
  let target = path
  let current = null
  try {
    target = await realpath(path) // follow symlinks so the link itself survives
    current = await stat(target)
  } catch (err) {
    if (err.code !== 'ENOENT') throw err
  }
  if (current && !current.isFile()) throw new Error('This is not a regular file.')
  if (expected && !(current && sameStamp(expected, stampOf(current)))) return { conflict: true }

  const body = Buffer.from(eol === '\r\n' ? content.replace(/\n/g, '\r\n') : content, 'utf-8')
  const data = bom ? Buffer.concat([UTF8_BOM, body]) : body

  if (current) {
    await access(target, constants.W_OK) // a rename would silently bypass a read-only file
    // Renaming would break hard links and change the owner; write those files in place.
    const inPlace = current.nlink > 1 || (process.getuid && current.uid !== process.getuid())
    if (inPlace) {
      await writeFile(target, data)
    } else {
      try {
        await writeAtomic(target, data, current.mode & 0o7777)
      } catch (err) {
        // The file is writable but its folder is not: writing in place is the only option.
        if (!['EACCES', 'EPERM', 'EROFS'].includes(err.code)) throw err
        await writeFile(target, data)
      }
    }
  } else {
    await writeAtomic(target, data)
  }
  return { stamp: await getStamp(target) }
}

async function readJson(path, fallback) {
  try {
    return JSON.parse(await readFile(path, 'utf-8'))
  } catch {
    return fallback
  }
}

/** The list of recently used files, newest first, stored as a small JSON file. */
export function createRecentFiles(file, limit = 12) {
  let items = []
  let queue = Promise.resolve()
  const persist = () => {
    const data = JSON.stringify(items)
    queue = queue.then(() => writeAtomic(file, data)).catch((err) => console.error('Recent files:', err))
    return queue
  }
  return {
    async load() {
      const saved = await readJson(file, [])
      items = Array.isArray(saved) ? saved.filter((p) => typeof p === 'string').slice(0, limit) : []
    },
    list: () => [...items],
    has: (path) => items.includes(path),
    add(path) {
      items = [path, ...items.filter((p) => p !== path)].slice(0, limit)
      return persist()
    },
    remove(path) {
      items = items.filter((p) => p !== path)
      return persist()
    },
    clear() {
      items = []
      return persist()
    }
  }
}

const DRAFT_ID = /^[0-9a-f-]{36}$/

/** Unsaved work, one JSON file per document, so it survives a crash or a power cut. */
export function createRecovery(dir) {
  const fileFor = (id) => {
    if (!DRAFT_ID.test(id)) throw new Error('Invalid draft id')
    return join(dir, `${id}.json`)
  }
  // Operations on one draft run in order, so a late save can never undo a delete.
  const queues = new Map()
  const enqueue = (id, job) => {
    const next = (queues.get(id) || Promise.resolve()).then(job, job)
    queues.set(id, next)
    const done = () => queues.get(id) === next && queues.delete(id)
    next.then(done, done)
    return next
  }
  return {
    save(draft) {
      const file = fileFor(draft.id)
      const data = JSON.stringify({ ...draft, savedAt: Date.now() })
      return enqueue(draft.id, async () => {
        await mkdir(dir, { recursive: true, mode: 0o700 })
        await writeAtomic(file, data, 0o600)
      })
    },
    remove(id) {
      const file = fileFor(id)
      return enqueue(id, () => unlink(file).catch(() => {}))
    },
    /** Remove half-written files left by a power cut. Only safe before any draft is saved. */
    async cleanUp() {
      const names = await readdir(dir).catch(() => [])
      await Promise.all(names.filter((n) => n.endsWith('.tmp')).map((n) => unlink(join(dir, n)).catch(() => {})))
    },
    /** All drafts, the most recently edited last. */
    async list() {
      const names = await readdir(dir).catch(() => [])
      const drafts = []
      for (const name of names) {
        if (!name.endsWith('.json') || !DRAFT_ID.test(name.slice(0, -5))) continue
        const draft = await readJson(join(dir, name), null)
        if (draft && draft.id === name.slice(0, -5) && typeof draft.content === 'string') drafts.push(draft)
      }
      return drafts.sort((a, b) => a.savedAt - b.savedAt)
    }
  }
}
