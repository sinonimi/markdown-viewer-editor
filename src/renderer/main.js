// Bundled fonts + styles
import '@fontsource/inter/400.css'
import '@fontsource/inter/600.css'
import '@fontsource/inter/700.css'
import '@fontsource/jetbrains-mono/400.css'
import '@fontsource/jetbrains-mono/700.css'
import './styles/themes.css'
import './styles/main.css'
import './styles/editor.css'

import { createDocuments } from './documents.js'
import { createEditor } from './editor.js'
import { createLayout } from './layout.js'
import { createPreview } from './preview.js'
import { createSync } from './sync.js'
import { createTabs } from './tabs.js'
import { toggleTaskChange } from './tasks.js'
import { createTheme } from './theme.js'
import { createToast } from './toast.js'
import { initToolbar } from './toolbar.js'
import { createZoom } from './zoom.js'

const { api } = window
const $ = (id) => document.getElementById(id)
const toast = createToast($('toasts'))

// ---- Preview: updates while you type, less often if the document is heavy ----
let renderTimer = null
let renderCost = 0
let renderedId = null

const previewVisible = () => layout.getMode() !== 'focus'

function renderPreview() {
  clearTimeout(renderTimer)
  renderTimer = null
  const doc = documents.active
  if (!doc || !previewVisible()) return
  const isEdit = renderedId === doc.id // the first drawing says nothing about the cost of edits
  renderedId = doc.id
  const started = performance.now()
  preview.show(doc.id, doc.path, doc.state.doc.toString())
  renderCost = isEdit ? performance.now() - started : 0
}

function schedulePreview() {
  if (previewVisible()) renderTimer ||= setTimeout(renderPreview, Math.min(500, Math.max(30, renderCost * 2)))
}

// ---- Status bar ----
let countTimer = null
function countWords() {
  countTimer = null
  const { doc } = documents.active.state
  let words = 0
  for (const part of doc.iter()) words += part.match(/\S+/g)?.length ?? 0
  $('status-words').textContent = `${words.toLocaleString('en')} ${words === 1 ? 'word' : 'words'}`
}
const scheduleCount = () => (countTimer ||= setTimeout(countWords, 300))

// ---- Build the interface ----
const editor = createEditor({
  parent: $('editor'),
  onChange: (state) => {
    documents.edited(state)
    schedulePreview()
    scheduleCount()
  }
})

const preview = createPreview($('preview'), {
  onRendered: () => sync.refresh(),
  onToggleTask({ text, block, index, count }) {
    const { doc } = editor.view.state
    // The preview may be a moment behind the text; never edit from an outdated position.
    const change = doc.toString() === text && toggleTaskChange(text, block, index, count)
    if (change) {
      editor.view.dispatch({ changes: change, userEvent: 'input.task' })
      renderPreview()
    } else {
      renderPreview()
      toast('This checkbox could not be matched to the text. Change it in the editor.', 'warning')
    }
  },
  onLink: async (href) => {
    if (/^(?:https?|mailto):/i.test(href)) return api.openExternal(href)
    const { path } = documents.active
    if (/^[a-z][\w+.-]*:/i.test(href)) return toast('This kind of link cannot be opened.', 'warning')
    if (!path) return toast('Save this document first to follow links to other files.', 'warning')
    let target = href.replace(/[?#].*$/, '')
    try {
      target = decodeURIComponent(target)
    } catch {
      // Not an encoded address: use it as written.
    }
    const { error } = await api.openLink(path, target)
    if (error) toast(error, 'warning')
  },
  onCopy: async (text, button) => {
    try {
      await navigator.clipboard.writeText(text)
    } catch {
      return toast('The code could not be copied.', 'error')
    }
    button.classList.add('done')
    setTimeout(() => button.classList.remove('done'), 1200)
  }
})

const layout = createLayout($('app'), {
  onChange: () => {
    sync.settle()
    renderPreview()
  }
})

const sync = createSync({
  editor,
  preview,
  editorPane: $('editor-pane'),
  previewPane: $('preview-pane'),
  isSplit: () => layout.getMode() === 'split'
})

const theme = createTheme({ api, onTextChange: () => sync.settle() })
const tabs = createTabs({ api, getDocuments: () => documents })

let shown = null
const documents = createDocuments({
  api, editor, sync, preview, toast,
  onUpdate() {
    const doc = documents?.active
    if (!doc) return
    tabs.render()
    const name = documents.nameOf(doc)
    document.title = `${documents.isDirty(doc) ? '● ' : ''}${name} — Markdown Editor`
    $('status-filename').textContent = doc.path || name
    $('banner').hidden = !doc.warning
    $('banner-text').textContent =
      doc.warning === 'deleted'
        ? 'This file was deleted or moved. Save to create it again.'
        : 'This file was changed by another program, and you have unsaved changes.'
    $('banner-reload').hidden = doc.warning === 'deleted'
    // The document or its folder changed: draw it, and count its words.
    const key = `${doc.id} ${doc.path}`
    if (key !== shown) {
      shown = key
      renderPreview()
      countWords()
    }
  }
})
createZoom().init()
initToolbar({ editor, layout, theme })

// ---- Scroll sync controls ----
$('sync-to-preview').addEventListener('click', sync.toPreview)
$('sync-to-editor').addEventListener('click', sync.toEditor)
function showAuto() {
  $('app').classList.toggle('auto-sync', sync.auto)
  $('status-sync').setAttribute('aria-pressed', String(sync.auto))
  $('status-sync').textContent = `Scroll sync: ${sync.auto ? 'on' : 'off'}`
}
$('status-sync').addEventListener('click', () => {
  sync.setAuto(!sync.auto)
  showAuto()
})
showAuto()

// ---- Files dropped on the window ----
const hasFiles = (event) => event.dataTransfer?.types.includes('Files')
for (const type of ['dragover', 'drop']) {
  // Capture phase: the editor would otherwise insert the file's text at the cursor.
  window.addEventListener(type, (event) => {
    if (!hasFiles(event)) return
    event.preventDefault()
    event.stopPropagation()
    if (type === 'dragover') event.dataTransfer.dropEffect = 'copy'
    else api.openDropped(event.dataTransfer.files)
  }, true)
}

// ---- Export to PDF ----
let exporting = false
async function exportPdf() {
  const doc = documents.active
  if (!doc.path) return toast('Save the file first. The PDF is written next to it.', 'warning')
  if (exporting) return
  exporting = true
  $('loading-overlay').hidden = false
  const root = $('print-root')
  try {
    // The saved version is exported, not unsaved edits.
    await preview.renderInto(root, doc.path, doc.saved.toString())
    document.documentElement.classList.add('exporting')
    await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)))
    const result = await api.exportPdf(doc.path)
    if (result.error) toast(`PDF export failed. ${result.error}`, 'error')
    else toast(`Saved ${result.path}${documents.isDirty(doc) ? ' (without your unsaved changes)' : ''}`)
  } catch (err) {
    toast(`PDF export failed. ${err.message}`, 'error')
  } finally {
    document.documentElement.classList.remove('exporting')
    root.replaceChildren()
    $('loading-overlay').hidden = true
    exporting = false
    sync.settle()
  }
}
$('export-pdf').addEventListener('click', exportPdf)
$('open-search').addEventListener('click', openSearch)
function openSearch() {
  if (layout.getMode() === 'preview') layout.setMode('split')
  editor.openSearch()
}

// ---- Banner: the file changed on disk ----
$('banner-reload').addEventListener('click', () => documents.reload({ ask: false }))
$('banner-dismiss').addEventListener('click', () => documents.dismissWarning())

// ---- Menu and system events ----
api.onMenu('new', () => documents.create())
api.onMenu('open', () => api.openDialog())
api.onMenu('save', () => documents.save())
api.onMenu('save-as', () => documents.saveAs())
api.onMenu('reload-file', () => documents.reload())
api.onMenu('export-pdf', exportPdf)
api.onMenu('close-tab', () => documents.close(documents.active))
api.onMenu('next-tab', (delta) => documents.step(delta))
api.onMenu('find', openSearch)
api.onMenu('mode', (mode) => layout.setMode(mode))
api.onMenu('toggle-theme', () => theme.toggle())
api.onFileOpened((file) => documents.open(file))
api.onFileChanged(({ path, stamp }) => documents.changedOnDisk(path, stamp))
api.onSaveAllAndClose(async () => {
  if (await documents.saveAll()) api.closeWindow()
})

// ---- Start ----
async function start() {
  await theme.init()
  layout.init()
  await documents.start(await api.ready())
  editor.focus()
}
start()
