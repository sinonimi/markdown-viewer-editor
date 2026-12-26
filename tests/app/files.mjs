import { chmodSync, existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'fs'
import { join } from 'path'
import { equal, file, launch, ok, sleep, until, work } from './harness.mjs'

const banner = (t) => t.page.evaluate(() => !document.getElementById('banner').hidden && document.getElementById('banner-text').textContent)
const windows = (t) => t.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().length)

export default async function () {
  const crlf = file('crlf.md', '# Windows\r\nfile\r\n')
  let t = await launch({ files: [crlf] })
  const { profile } = t
  try {
    await t.typeAtEnd('x')
    await t.menu('save')
    await until(async () => (await t.tabs())[0] === 'crlf.md', 'save')
    equal(readFileSync(crlf, 'utf-8'), '# Windows\r\nfile\r\nx', 'Windows line endings are kept')

    // Another program changes the file
    writeFileSync(crlf, '# Changed outside\n')
    await until(async () => (await t.text()).includes('Changed outside'), 'automatic reload')
    ok(true, 'an unmodified document follows changes on disk')
    await t.typeAtEnd('mine')
    writeFileSync(crlf, '# Changed again, longer\n')
    ok(await until(() => banner(t), 'banner'), 'with unsaved changes, a warning appears instead')
    ok((await t.text()).includes('mine'), 'and my text is untouched')
    await t.answer('Cancel')
    await t.menu('save')
    await until(async () => (await t.asked()).some((q) => q.includes('changed by another program')), 'question')
    equal(readFileSync(crlf, 'utf-8'), '# Changed again, longer\n', 'saving asks first; Cancel leaves the other version')
    await t.page.click('#banner-reload')
    await until(async () => (await t.text()).includes('Changed again'), 'reload')
    await t.page.focus('.cm-content')
    await t.page.keyboard.press('Control+z')
    ok((await t.text()).includes('mine'), 'reloading can be undone')
    await t.page.keyboard.press('Control+y')
    rmSync(crlf)
    ok((await until(() => banner(t), 'deleted banner')).includes('deleted'), 'a deleted file is reported')
    await t.menu('save')
    ok(await until(() => existsSync(crlf), 'file to come back'), 'and saving creates it again')

    // Errors are shown
    const locked = file('locked.md', 'locked')
    chmodSync(locked, 0o444)
    await t.openLater(locked)
    await until(async () => (await t.active()) === 'locked.md', 'locked file')
    await t.typeAtEnd('!')
    await t.menu('save')
    ok(await until(async () => (await t.toasts()).some((x) => x.includes('permission')), 'error'), 'a failed save shows why')
    equal(await t.tabs(), ['crlf.md', '*locked.md'], 'and the document stays marked as unsaved')

    // The interface may only write to files the user opened
    const secret = join(work, 'secret.txt')
    const refused = await t.page.evaluate((p) => window.api.saveFile(p, 'x', {}), secret)
    ok(refused.error && !existsSync(secret), 'writing to a file that was never opened is refused')

    // Save As, from an untitled tab
    await t.menu('new')
    await until(async () => (await t.active()) === 'Untitled', 'new tab')
    await t.typeAtEnd('# Brand new')
    await t.savePath(join(work, 'saved-as'))
    await t.menu('save')
    await until(async () => (await t.active()) === 'saved-as.md', 'save as')
    equal(readFileSync(join(work, 'saved-as.md'), 'utf-8'), '# Brand new', 'Save As works and adds .md')

    // Closing the window
    await t.answer('Cancel')
    await t.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].close())
    await until(async () => (await t.asked()).some((q) => q.includes('locked.md')), 'close question')
    equal(await windows(t), 1, 'closing the window asks about unsaved work')

    // Power cut: kill the app with unsaved work, then start again
    await t.menu('new')
    await until(async () => (await t.active()) === 'Untitled', 'new tab')
    await t.typeAtEnd('never saved')
    await until(() => readdirSync(join(profile, 'recovery')).length === 2, 'drafts on disk')
    const gone = new Promise((done) => t.app.process().once('exit', done))
    t.app.process().kill('SIGKILL')
    await gone
    await sleep(500)
    t = await launch({ profile })
    await until(async () => (await t.tabs()).length === 2, 'recovered tabs')
    equal((await t.tabs()).sort(), ['*Untitled', '*locked.md'], 'after a crash, unsaved documents come back')
    equal(await t.text(), 'never saved', 'with their text')
    equal(readFileSync(locked, 'utf-8'), 'locked', 'and the files on disk were not touched')

    // If only the interface crashes, it restarts with the work
    await t.typeAtEnd(' yet')
    await sleep(1500)
    await t.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].webContents.forcefullyCrashRenderer())
    const text = await until(() => t.app.evaluate(({ BrowserWindow }) =>
      BrowserWindow.getAllWindows()[0].webContents.executeJavaScript("[...document.querySelectorAll('.tab')].length === 2 && document.querySelector('.cm-content').textContent")), 'interface restart', 8000)
    equal(text, 'never saved yet', 'an interface crash loses nothing')

    // Discarding removes the drafts
    await t.answer('Discard')
    const exited = new Promise((done) => t.app.process().once('exit', done))
    await t.app.evaluate(({ BrowserWindow }) => void setTimeout(() => BrowserWindow.getAllWindows()[0].close(), 50))
    await Promise.race([exited, sleep(5000)])
    equal(readdirSync(join(profile, 'recovery')), [], 'discarded work leaves no drafts behind')
  } finally {
    await t.close()
  }
}
