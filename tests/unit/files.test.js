import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { chmodSync, linkSync, lstatSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, symlinkSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { createRecentFiles, createRecovery, readTextFile, writeTextFile } from '../../src/main/files.js'

let dir
const at = (name) => join(dir, name)
beforeEach(() => (dir = mkdtempSync(join(process.env.TMPDIR || tmpdir(), 'mde-files-'))))
afterEach(() => {
  chmodSync(dir, 0o755)
  rmSync(dir, { recursive: true, force: true })
})

describe('text files', () => {
  it.each([
    ['LF', 'a\nb\n'],
    ['CRLF', 'a\r\nb\r\n'],
    ['BOM', '\ufeffa\nb'],
    ['empty', '']
  ])('%s survives opening and saving unchanged', async (_name, text) => {
    writeFileSync(at('f.md'), text)
    const f = await readTextFile(at('f.md'))
    expect(f.content).not.toMatch(/\r|\ufeff/)
    await writeTextFile(at('f.md'), f.content, { eol: f.eol, bom: f.bom, expected: f.stamp })
    expect(readFileSync(at('f.md'), 'utf-8')).toBe(text)
  })

  it('reads other encodings and flags them; refuses binary files', async () => {
    writeFileSync(at('old.txt'), Buffer.from([0x70, 0x65, 0x72, 0x63, 0x68, 0xe9]))
    expect(await readTextFile(at('old.txt'))).toMatchObject({ content: 'perché', encoding: 'windows-1252' })
    writeFileSync(at('bin.md'), Buffer.from([1, 0, 2]))
    await expect(readTextFile(at('bin.md'))).rejects.toThrow('binary')
  })

  it('does not overwrite a file that changed or disappeared', async () => {
    writeFileSync(at('f.md'), 'one')
    const { stamp } = await readTextFile(at('f.md'))
    writeFileSync(at('f.md'), 'changed elsewhere')
    expect(await writeTextFile(at('f.md'), 'mine', { expected: stamp })).toEqual({ conflict: true })
    expect(readFileSync(at('f.md'), 'utf-8')).toBe('changed elsewhere')
    rmSync(at('f.md'))
    expect(await writeTextFile(at('f.md'), 'mine', { expected: stamp })).toEqual({ conflict: true })
  })

  it('keeps permissions, symlinks and hard links, and leaves no temporary files', async () => {
    writeFileSync(at('real.md'), 'x', { mode: 0o640 })
    chmodSync(at('real.md'), 0o640)
    symlinkSync(at('real.md'), at('link.md'))
    await writeTextFile(at('link.md'), 'via link')
    expect(lstatSync(at('link.md')).isSymbolicLink()).toBe(true)
    expect(readFileSync(at('real.md'), 'utf-8')).toBe('via link')
    expect(statSync(at('real.md')).mode & 0o777).toBe(0o640)
    linkSync(at('real.md'), at('hard.md'))
    await writeTextFile(at('real.md'), 'both')
    expect(readFileSync(at('hard.md'), 'utf-8')).toBe('both')
    expect(readdirSync(dir).sort()).toEqual(['hard.md', 'link.md', 'real.md'])
  })

  it('refuses read-only files, and still saves in a read-only folder', async () => {
    writeFileSync(at('ro.md'), 'keep', { mode: 0o444 })
    await expect(writeTextFile(at('ro.md'), 'new')).rejects.toMatchObject({ code: 'EACCES' })
    writeFileSync(at('ok.md'), 'old')
    chmodSync(dir, 0o555)
    await writeTextFile(at('ok.md'), 'new')
    expect(readFileSync(at('ok.md'), 'utf-8')).toBe('new')
  })
})

describe('recent files and recovery', () => {
  it('keeps the newest first, without duplicates, across restarts', async () => {
    const recent = createRecentFiles(at('recent.json'), 2)
    await recent.load()
    for (const p of ['/a', '/b', '/a', '/c']) await recent.add(p)
    const again = createRecentFiles(at('recent.json'), 2)
    await again.load()
    expect(again.list()).toEqual(['/c', '/a'])
  })

  it('stores drafts, and a delete wins over an earlier save', async () => {
    const recovery = createRecovery(at('drafts'))
    const id = '123e4567-e89b-12d3-a456-426614174000'
    await recovery.save({ id, content: 'work' })
    expect(await recovery.list()).toMatchObject([{ id, content: 'work' }])
    recovery.save({ id, content: 'late' })
    await recovery.remove(id)
    expect(await recovery.list()).toEqual([])
    writeFileSync(join(at('drafts'), '.half.json.abc.tmp'), '{')
    await recovery.cleanUp()
    expect(readdirSync(at('drafts'))).toEqual([])
    expect(() => recovery.save({ id: '../../evil', content: '' })).toThrow('Invalid')
  })
})
