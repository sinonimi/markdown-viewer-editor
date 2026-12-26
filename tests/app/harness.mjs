// Runs the built app (out/) with a throwaway profile, so real settings are never touched.
import { _electron } from 'playwright-core'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { dirname, join, resolve } from 'path'
import { fileURLToPath } from 'url'

export const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..')
export const SHOTS = process.env.SHOTS || join(tmpdir(), 'markdown-editor-shots')
mkdirSync(SHOTS, { recursive: true })

export const work = mkdtempSync(join(tmpdir(), 'mde-app-'))
process.on('exit', () => rmSync(work, { recursive: true, force: true }))
export function file(name, content) {
  const path = join(work, name)
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, content)
  return path
}

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
export async function until(check, what, timeout = 5000) {
  const end = Date.now() + timeout
  let last
  while (Date.now() < end) {
    try {
      if ((last = await check())) return last
    } catch (err) {
      last = err
    }
    await sleep(60)
  }
  throw new Error(`Timed out waiting for: ${what} (last: ${last})`)
}

let failures = 0
export function ok(condition, name, detail = '') {
  if (!condition) failures++
  console.log(`${condition ? '  ok  ' : ' FAIL '} ${name}${condition || detail === '' ? '' : `  → ${JSON.stringify(detail)}`}`)
}
export const equal = (actual, expected, name) => ok(JSON.stringify(actual) === JSON.stringify(expected), name, { actual, expected })
export const failed = () => failures

export async function launch({ files = [], profile = mkdtempSync(join(work, 'profile-')), args = [] } = {}) {
  const app = await _electron.launch({
    // APP_BIN tests a packaged app instead of the build in out/.
    ...(process.env.APP_BIN && { executablePath: process.env.APP_BIN }),
    args: [...(process.env.APP_BIN ? [] : [ROOT]), `--user-data-dir=${profile}`, '--force-color-profile=srgb', ...args, ...files],
    cwd: ROOT,
    timeout: 30000
  })
  const page = await app.firstWindow()
  page.setDefaultTimeout(5000) // fail quickly rather than keep a window open
  const errors = []
  page.on('pageerror', (err) => errors.push(String(err)))
  page.on('console', (msg) => msg.type() === 'error' && errors.push(msg.text()))
  await page.waitForSelector('.tab')
  // System dialogs can't be clicked by a test: answer them from a list, and note what was asked.
  await app.evaluate(({ dialog, shell }) => {
    globalThis.test = { answers: [], asked: [], savePath: null, external: [] }
    dialog.showMessageBox = async (_win, options) => {
      const answer = globalThis.test.answers.shift() ?? 'Cancel'
      globalThis.test.asked.push(options.message)
      return { response: options.buttons.indexOf(answer) }
    }
    dialog.showSaveDialog = async () => ({ canceled: !globalThis.test.savePath, filePath: globalThis.test.savePath })
    shell.openExternal = async (url) => void globalThis.test.external.push(url)
  })
  const t = {
    app, page, errors, profile,
    answer: (...answers) => app.evaluate((_e, a) => void globalThis.test.answers.push(...a), answers),
    asked: () => app.evaluate(() => globalThis.test.asked.splice(0)),
    external: () => app.evaluate(() => globalThis.test.external.splice(0)),
    savePath: (path) => app.evaluate((_e, p) => void (globalThis.test.savePath = p), path),
    menu: (action, ...rest) =>
      app.evaluate(({ BrowserWindow }, [a, r]) => BrowserWindow.getAllWindows()[0].webContents.send(`menu:${a}`, ...r), [action, rest]),
    size: async (width, height = 720) => {
      await app.evaluate(({ BrowserWindow }, [w, h]) => BrowserWindow.getAllWindows()[0].setContentSize(w, h), [width, height])
      await sleep(320)
    },
    // Open another file the way the file manager does: by launching the app again.
    openLater: (path) =>
      app.evaluate(({ app }, [p, cwd]) => void app.emit('second-instance', {}, ['app', p], cwd), [path, ROOT]),
    text: () => page.evaluate(() => [...document.querySelectorAll('.cm-line')].map((l) => l.textContent).join('\n')),
    tabs: () => page.evaluate(() => [...document.querySelectorAll('.tab')].map((x) => (x.classList.contains('dirty') ? '*' : '') + x.querySelector('.tab-name').textContent)),
    active: () => page.evaluate(() => document.querySelector('.tab[aria-selected=true] .tab-name').textContent),
    toasts: () => page.evaluate(() => [...document.querySelectorAll('.toast')].map((x) => x.textContent)),
    typeAtEnd: async (text) => {
      await page.focus('.cm-content')
      await page.keyboard.press('Control+End')
      await page.keyboard.type(text)
    },
    close: async () => {
      await app.evaluate(({ app }) => app.exit(0)).catch(() => {})
      await sleep(200)
    }
  }
  return t
}
