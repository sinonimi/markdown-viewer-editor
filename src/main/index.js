import { app, BrowserWindow, Menu, ipcMain, dialog, nativeTheme, protocol, shell } from 'electron'
import { dirname, extname, isAbsolute, join, resolve } from 'path'
import { existsSync, unwatchFile, watchFile } from 'fs'
import { readFile, writeFile } from 'fs/promises'
import { createRecentFiles, createRecovery, describeError, getStamp, readTextFile, writeTextFile } from './files.js'

// One process, any number of windows, each with its own tabs. Per-window state lives on the
// BrowserWindow itself:
//   _ready     the interface has loaded and can receive files
//   _pending   files waiting for that moment
//   _dirty     names of documents with unsaved changes
//   _paths     paths open in its tabs (watched for changes made by other programs)
//   _drafts    ids of its crash-recovery drafts
//   _dark      its current theme

const TEXT_FILE = /\.(md|markdown|mdown|mkd|txt)$/i
const FILE_FILTERS = [
  { name: 'Markdown', extensions: ['md', 'markdown', 'mdown', 'mkd'] },
  { name: 'Text', extensions: ['txt'] },
  { name: 'All Files', extensions: ['*'] }
]
const IMAGE_TYPES = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.avif': 'image/avif',
  '.bmp': 'image/bmp',
  '.ico': 'image/x-icon',
  '.svg': 'image/svg+xml'
}

let recent
let recovery

// Draft deletions still in progress; quitting waits for them.
const cleanups = new Set()

// The renderer may only write to files the user opened or chose themselves.
const granted = new Set()

const backgroundFor = (dark) => (dark ? '#1a1b26' : '#ffffff')
const windowOf = (event) => BrowserWindow.fromWebContents(event.sender)
const liveWindows = () => BrowserWindow.getAllWindows().filter((w) => !w.isDestroyed())
const currentWindow = () => BrowserWindow.getFocusedWindow() || liveWindows()[0]

function send(win, channel, ...args) {
  if (win && !win.isDestroyed()) win.webContents.send(channel, ...args)
}

function filesFromArgs(argv, cwd = process.cwd()) {
  return argv
    .slice(1)
    .filter((arg) => arg && !arg.startsWith('-') && TEXT_FILE.test(arg))
    .map((arg) => resolve(cwd, arg))
    .filter((path) => existsSync(path))
}

// ---- Opening files ----
async function loadFile(path) {
  try {
    const file = await readTextFile(path)
    granted.add(path)
    await recent.add(path)
    buildMenu()
    return file
  } catch (err) {
    if (err.code === 'ENOENT' && recent.has(path)) {
      await recent.remove(path)
      buildMenu()
    }
    return { path, error: describeError(err) }
  }
}

// Show files in a window; if one is already open in another window, go there instead.
async function openInWindow(win, paths) {
  for (const path of paths) {
    const isOpenIn = (w) => w && w._paths.includes(path)
    const owner = isOpenIn(win) ? win : liveWindows().find(isOpenIn) || win
    if (!owner || owner.isDestroyed()) continue
    if (!owner._ready) {
      owner._pending.push(path)
      continue
    }
    send(owner, 'file:opened', await loadFile(path))
    if (owner !== win) owner.focus()
  }
}

function openExternal(url) {
  try {
    if (['http:', 'https:', 'mailto:'].includes(new URL(url).protocol)) shell.openExternal(url)
  } catch {
    // Not a valid address: nothing to open.
  }
}

// ---- Windows ----
function createWindow(files = []) {
  const dark = nativeTheme.shouldUseDarkColors
  const win = new BrowserWindow({
    width: 1080,
    height: 720,
    minWidth: 480,
    minHeight: 360,
    show: false,
    backgroundColor: backgroundFor(dark),
    title: 'Markdown Editor',
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true
    }
  })
  Object.assign(win, { _ready: false, _pending: [...files], _dirty: [], _paths: [], _drafts: new Set(), _dark: dark })

  win.once('ready-to-show', () => win.show())

  // Links go to the default browser; the app window itself never navigates away.
  win.webContents.setWindowOpenHandler(({ url }) => {
    openExternal(url)
    return { action: 'deny' }
  })
  win.webContents.on('will-navigate', (event) => event.preventDefault())
  win.webContents.on('did-start-navigation', (details) => {
    if (details.isMainFrame && !details.isSameDocument) win._ready = false
  })

  // If the interface crashes, start it again: its drafts bring the unsaved work back.
  win.webContents.on('render-process-gone', (_event, { reason }) => {
    if (reason === 'clean-exit' || win.isDestroyed()) return
    console.error('Interface stopped:', reason)
    const now = Date.now()
    if (win._lastCrash && now - win._lastCrash < 10000) return // avoid a crash loop
    win._lastCrash = now
    win.webContents.reload()
  })

  let asking = false
  win.on('close', async (event) => {
    if (win._closeConfirmed || win._dirty.length === 0) return
    event.preventDefault()
    if (asking) return
    asking = true
    const names = win._dirty
    const { response } = await dialog.showMessageBox(win, {
      type: 'warning',
      buttons: ['Save', 'Discard', 'Cancel'],
      defaultId: 0,
      cancelId: 2,
      message: names.length === 1 ? `Save changes to ${names[0]}?` : `Save changes to ${names.length} documents?`,
      detail:
        names.length === 1
          ? 'Your changes will be lost if you discard them.'
          : `${names.slice(0, 8).join('\n')}\n\nYour changes will be lost if you discard them.`
    })
    asking = false
    if (response === 0) send(win, 'app:save-all-and-close')
    if (response === 1) {
      win._closeConfirmed = true
      win.close()
    }
  })
  win.on('closed', () => {
    // A window that closed normally has nothing left to recover.
    const cleanup = Promise.all([...win._drafts].map((id) => recovery.remove(id)))
    cleanups.add(cleanup)
    cleanup.finally(() => cleanups.delete(cleanup))
    updateWatches()
  })

  if (process.env.ELECTRON_RENDERER_URL) win.loadURL(process.env.ELECTRON_RENDERER_URL)
  else win.loadFile(join(__dirname, '../renderer/index.html'))
  return win
}

// ---- Menu ----
function buildMenu() {
  const isMac = process.platform === 'darwin'
  const toUI = (label, accelerator, action, ...args) => ({
    label,
    accelerator,
    click: () => send(currentWindow(), `menu:${action}`, ...args)
  })
  const recentItems = recent.list().map((path) => ({
    label: path.replace(/&/g, '&&'),
    click: () => openInWindow(currentWindow() || createWindow(), [path])
  }))
  const template = [
    ...(isMac ? [{ role: 'appMenu' }] : []),
    {
      label: 'File',
      submenu: [
        toUI('New Tab', 'CmdOrCtrl+N', 'new'),
        { label: 'New Window', accelerator: 'CmdOrCtrl+Shift+N', click: () => createWindow() },
        toUI('Open…', 'CmdOrCtrl+O', 'open'),
        {
          label: 'Open Recent',
          enabled: recentItems.length > 0,
          submenu: [
            ...recentItems,
            { type: 'separator' },
            { label: 'Clear List', click: () => recent.clear().then(buildMenu) }
          ]
        },
        { type: 'separator' },
        toUI('Save', 'CmdOrCtrl+S', 'save'),
        toUI('Save As…', 'CmdOrCtrl+Shift+S', 'save-as'),
        toUI('Reload From Disk', 'CmdOrCtrl+R', 'reload-file'),
        toUI('Export to PDF', 'CmdOrCtrl+Shift+E', 'export-pdf'),
        { type: 'separator' },
        toUI('Close Tab', 'CmdOrCtrl+W', 'close-tab'),
        isMac ? { role: 'close', accelerator: 'Cmd+Shift+W' } : { role: 'quit' }
      ]
    },
    {
      label: 'Edit',
      submenu: [
        { role: 'undo' },
        { role: 'redo' },
        { type: 'separator' },
        { role: 'cut' },
        { role: 'copy' },
        { role: 'paste' },
        { role: 'selectAll' },
        { type: 'separator' },
        toUI('Find and Replace', 'CmdOrCtrl+F', 'find')
      ]
    },
    {
      label: 'View',
      submenu: [
        toUI('Split View', 'CmdOrCtrl+1', 'mode', 'split'),
        toUI('Editor Only (Focus)', 'CmdOrCtrl+2', 'mode', 'focus'),
        toUI('Preview Only', 'CmdOrCtrl+3', 'mode', 'preview'),
        { type: 'separator' },
        toUI('Next Tab', 'Ctrl+Tab', 'next-tab', 1),
        toUI('Previous Tab', 'Ctrl+Shift+Tab', 'next-tab', -1),
        { type: 'separator' },
        toUI('Toggle Theme', 'CmdOrCtrl+Shift+T', 'toggle-theme'),
        // The zoom keys are handled in the interface (zoom.js), so they are only named here.
        toUI('Zoom In  (Ctrl +)', undefined, 'zoom', 'in'),
        toUI('Zoom Out  (Ctrl −)', undefined, 'zoom', 'out'),
        toUI('Reset Zoom  (Ctrl 0)', undefined, 'zoom', 'reset'),
        { type: 'separator' },
        { role: 'togglefullscreen' },
        { role: 'toggleDevTools' }
      ]
    }
  ]
  Menu.setApplicationMenu(Menu.buildFromTemplate(template))
}

// ---- Watching open files for changes made by other programs ----
const watched = new Map()

function updateWatches() {
  const wanted = new Set(liveWindows().flatMap((w) => w._paths))
  for (const [path, listener] of watched) {
    if (wanted.has(path)) continue
    unwatchFile(path, listener)
    watched.delete(path)
  }
  for (const path of wanted) {
    if (watched.has(path)) continue
    // Polling every 2 s is cheap for a few files and, unlike fs.watch, keeps working when
    // another editor replaces the file instead of rewriting it.
    const listener = async () => {
      const stamp = await getStamp(path)
      for (const win of liveWindows()) {
        if (win._paths.includes(path)) send(win, 'file:changed', { path, stamp })
      }
    }
    watchFile(path, { interval: 2000 }, listener)
    watched.set(path, listener)
  }
}

// ---- IPC: files ----
ipcMain.handle('file:open-dialog', async (event) => {
  const { canceled, filePaths } = await dialog.showOpenDialog(windowOf(event), {
    properties: ['openFile', 'multiSelections'],
    filters: FILE_FILTERS
  })
  if (!canceled) await openInWindow(windowOf(event), filePaths)
})

// Files dropped on the window. The preload script takes these paths from real File objects.
ipcMain.handle('file:open-dropped', (event, paths) =>
  openInWindow(windowOf(event), paths.filter((p) => typeof p === 'string' && isAbsolute(p)))
)

ipcMain.handle('file:open-recent', async (event, path) => {
  if (recent.has(path)) await openInWindow(windowOf(event), [path])
})

ipcMain.handle('file:recent', () => recent.list())

// A relative link to another document, clicked in the preview of `from`.
ipcMain.handle('file:open-link', async (event, { from, target }) => {
  if (!granted.has(from) || !TEXT_FILE.test(target)) return { error: 'Only links to Markdown and text files can be opened.' }
  const path = resolve(dirname(from), target)
  if (!existsSync(path)) return { error: `File not found: ${path}` }
  await openInWindow(windowOf(event), [path])
  return {}
})

// Read a file again, for "Reload From Disk" and after changes made by other programs.
ipcMain.handle('file:read', async (_event, path) => {
  if (!granted.has(path)) return { path, error: 'This file was not opened by you.' }
  try {
    return await readTextFile(path)
  } catch (err) {
    return { path, error: describeError(err) }
  }
})

ipcMain.handle('file:choose-save-path', async (event, suggestion) => {
  const { canceled, filePath } = await dialog.showSaveDialog(windowOf(event), {
    filters: FILE_FILTERS,
    defaultPath: suggestion || 'untitled.md'
  })
  if (canceled || !filePath) return null
  const path = extname(filePath) ? filePath : `${filePath}.md`
  // The system dialog only asked about the name as typed, not the one with .md added.
  if (path !== filePath && existsSync(path)) {
    const { response } = await dialog.showMessageBox(windowOf(event), {
      type: 'warning',
      buttons: ['Replace', 'Cancel'],
      defaultId: 1,
      cancelId: 1,
      message: `Replace ${path}?`,
      detail: 'A file with this name already exists.'
    })
    if (response !== 0) return null
  }
  granted.add(path)
  return path
})

ipcMain.handle('file:save', async (_event, { path, content, options }) => {
  if (!granted.has(path)) return { error: 'This file was not opened by you.' }
  try {
    const result = await writeTextFile(path, content, options)
    if (result.stamp) {
      await recent.add(path)
      buildMenu()
    }
    return result
  } catch (err) {
    return { error: describeError(err) }
  }
})

// ---- IPC: questions ----
const QUESTIONS = {
  'close-tab': (name) => ({
    buttons: ['Save', 'Discard', 'Cancel'],
    message: `Save changes to ${name}?`,
    detail: 'Your changes will be lost if you discard them.'
  }),
  'reload-file': (name) => ({
    buttons: ['Reload', 'Cancel'],
    message: `Reload ${name} from disk?`,
    detail: 'Your unsaved changes will be replaced. You can still undo this.'
  }),
  'overwrite-changed': (name) => ({
    buttons: ['Overwrite', 'Cancel'],
    message: `${name} was changed by another program.`,
    detail: 'Saving now replaces that version with yours.'
  }),
  'convert-encoding': (name) => ({
    buttons: ['Convert and Save', 'Cancel'],
    message: `${name} is not a UTF-8 file.`,
    detail: 'Saving converts it to UTF-8. If any characters look wrong in the editor, cancel and use Save As.'
  })
}
ipcMain.handle('app:ask', async (event, { question, name }) => {
  const options = QUESTIONS[question]?.(name)
  if (!options) return 'Cancel'
  const cancelId = options.buttons.length - 1
  const defaultId = question === 'close-tab' ? 0 : cancelId
  const { response } = await dialog.showMessageBox(windowOf(event), { type: 'warning', ...options, defaultId, cancelId })
  return options.buttons[response] ?? 'Cancel'
})

// ---- IPC: window state ----
ipcMain.handle('app:ready', async (event) => {
  const win = windowOf(event)
  // Bring back drafts left by a crash, but not those another open window is still using.
  const inUse = new Set(liveWindows().filter((w) => w !== win).flatMap((w) => [...w._drafts]))
  const drafts = (await recovery.list()).filter((draft) => !inUse.has(draft.id))
  for (const draft of drafts) {
    win._drafts.add(draft.id)
    if (draft.path) granted.add(draft.path)
  }
  win._ready = true
  // After an interface crash, also reopen the files that had no unsaved changes.
  const recovered = new Set(drafts.map((draft) => draft.path))
  const files = [...win._paths, ...win._pending.splice(0)].filter((path) => !recovered.has(path))
  return { drafts, files: await Promise.all(files.map(loadFile)) }
})

ipcMain.on('app:documents', (event, { dirty, paths }) => {
  const win = windowOf(event)
  if (!win) return
  win._dirty = dirty
  win._paths = paths
  updateWatches()
})

ipcMain.on('app:close-window', (event) => {
  const win = windowOf(event)
  win._closeConfirmed = true
  win.close()
})

ipcMain.handle('recovery:save', (event, draft) => {
  windowOf(event)?._drafts.add(draft.id)
  return recovery.save(draft).catch((err) => console.error('Recovery draft:', err))
})
ipcMain.handle('recovery:remove', (event, id) => {
  windowOf(event)?._drafts.delete(id)
  return recovery.remove(id)
})

// ---- IPC: links and theme ----
ipcMain.on('link:open', (_event, url) => openExternal(url))

ipcMain.handle('theme:get', () => nativeTheme.shouldUseDarkColors)
ipcMain.on('theme:applied', (event, dark) => {
  const win = windowOf(event)
  if (!win) return
  win._dark = Boolean(dark)
  win.setBackgroundColor(backgroundFor(win._dark))
})
nativeTheme.on('updated', () => {
  for (const win of liveWindows()) send(win, 'theme:os-changed', nativeTheme.shouldUseDarkColors)
})

// ---- IPC: PDF ----
// The interface shows a light, full-width copy of the document (the `exporting` class) and this
// prints it. printToPDF paints the page margins with the WINDOW's background colour, which no
// CSS can reach, so it is white during the capture; otherwise dark mode gives a dark border.
ipcMain.handle('pdf:export', async (event, sourcePath) => {
  const win = windowOf(event)
  if (!granted.has(sourcePath)) return { error: 'This file was not opened by you.' }
  const outPath = `${sourcePath.replace(/\.[^./\\]+$/, '')}.pdf`
  try {
    win.setBackgroundColor('#ffffff')
    const data = await event.sender.printToPDF({
      pageSize: 'A4',
      printBackground: true,
      margins: { top: 0.6, bottom: 0.6, left: 0.6, right: 0.6 }
    })
    await writeFile(outPath, data)
    return { path: outPath }
  } catch (err) {
    console.error('PDF export failed:', err)
    return { error: describeError(err) }
  } finally {
    if (!win.isDestroyed()) win.setBackgroundColor(backgroundFor(win._dark))
  }
})

// ---- Local images in the preview: mdimg://file/?p=<absolute path>, image files only ----
protocol.registerSchemesAsPrivileged([{ scheme: 'mdimg', privileges: { standard: true, secure: true } }])

async function serveImage(request) {
  const path = new URL(request.url).searchParams.get('p') || ''
  const type = IMAGE_TYPES[extname(path).toLowerCase()]
  if (!type || !isAbsolute(path)) return new Response(null, { status: 403 })
  try {
    return new Response(await readFile(path), {
      headers: { 'Content-Type': type, 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'no-cache' }
    })
  } catch {
    return new Response(null, { status: 404 })
  }
}

// ---- Startup ----
// A second launch (such as opening a file from the file manager) uses the running process.
if (!app.requestSingleInstanceLock()) {
  app.quit()
} else {
  app.on('second-instance', (_event, argv, cwd) => {
    const win = currentWindow()
    const files = filesFromArgs(argv, cwd)
    if (!win) {
      createWindow(files)
      return
    }
    if (win.isMinimized()) win.restore()
    win.focus()
    openInWindow(win, files)
  })

  app.whenReady().then(async () => {
    const data = app.getPath('userData')
    recent = createRecentFiles(join(data, 'recent-files.json'))
    recovery = createRecovery(join(data, 'recovery'))
    await Promise.all([recent.load(), recovery.cleanUp()])
    protocol.handle('mdimg', serveImage)
    buildMenu()
    createWindow(filesFromArgs(process.argv))
    app.on('activate', () => {
      if (liveWindows().length === 0) createWindow()
    })
  })

  app.on('will-quit', (event) => {
    if (cleanups.size === 0) return
    event.preventDefault()
    Promise.allSettled([...cleanups]).then(() => app.quit())
  })

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit()
  })
}
