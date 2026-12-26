// The open documents (tabs) and what can be done with them. Each has its own editor state, so
// text, cursor and undo history never mix between files.
import { minimalChange } from './editor.js'

const WELCOME = `# Welcome to Markdown Editor

A distraction-free editor with **live preview**.

- [ ] Click this checkbox in the preview
- [ ] Open a file with **Ctrl+O**, or drop one on the window
- [ ] Try *Ctrl+I*, **Ctrl+B** and Ctrl+K for links
- [ ] Find and replace with **Ctrl+F**

> [!TIP]
> Switch between **Split**, **Editor** and **Preview** with Ctrl+1, 2 and 3.

\`\`\`js
console.log('Happy writing!')
\`\`\`
`

const sameStamp = (a, b) => Boolean(a && b) && a.mtimeMs === b.mtimeMs && a.size === b.size
export const baseName = (path) => path.split(/[\\/]/).pop()

export function createDocuments({ api, editor, sync, preview, toast, onUpdate }) {
  const docs = []
  let active = null
  let reported = ''

  const isDirty = (doc) => !doc.state.doc.eq(doc.saved)
  const nameOf = (doc) => (doc.path ? baseName(doc.path) : doc.title)
  const find = (path) => docs.find((d) => d.path === path)

  function untitledName() {
    const used = new Set(docs.filter((d) => !d.path).map((d) => d.title))
    let n = 1
    while (used.has(n === 1 ? 'Untitled' : `Untitled ${n}`)) n++
    return n === 1 ? 'Untitled' : `Untitled ${n}`
  }

  /** Tell the tab bar and the main process what is open, but only when something changed. */
  function report() {
    onUpdate()
    const info = { dirty: docs.filter(isDirty).map(nameOf), paths: docs.map((d) => d.path).filter(Boolean) }
    const key = JSON.stringify(info)
    if (key !== reported) api.setDocuments(info)
    reported = key
  }

  // ---- Crash recovery ----
  function saveDraft(doc) {
    clearTimeout(doc.draftTimer)
    doc.draftTimer = null
    if (!docs.includes(doc) || !isDirty(doc)) return
    doc.hasDraft = true
    const { id, path, title, eol, bom, encoding, stamp } = doc
    api.saveDraft({ id, path, title, eol, bom, encoding, stamp, content: doc.state.doc.toString() })
  }
  function dropDraft(doc) {
    clearTimeout(doc.draftTimer)
    doc.draftTimer = null
    if (doc.hasDraft) api.removeDraft(doc.id)
    doc.hasDraft = false
  }

  // ---- Tabs ----
  function add(props) {
    const state = editor.createState(props.content)
    const doc = {
      id: crypto.randomUUID(), path: null, title: '', eol: '\n', bom: false, encoding: 'utf-8', stamp: null,
      place: { editor: 1, preview: 1 }, warning: null, draftTimer: null, hasDraft: false, pristine: false,
      ...props,
      state, saved: state.doc
    }
    delete doc.content
    docs.push(doc)
    return doc
  }

  function activate(doc) {
    if (active === doc) return
    if (active) {
      active.state = editor.view.state // includes the latest cursor and selection
      active.place = sync.getPlace()
    }
    active = doc
    editor.showState(doc.state)
    sync.setPlace(doc.place)
    report()
  }

  function create() {
    activate(add({ content: '', title: untitledName() }))
    editor.focus()
  }

  function remove(doc) {
    const i = docs.indexOf(doc)
    if (i < 0) return
    dropDraft(doc)
    preview.forget(doc.id)
    docs.splice(i, 1)
    if (active === doc) {
      active = null
      if (docs.length) activate(docs[Math.min(i, docs.length - 1)])
      else create()
    }
    report()
  }

  async function close(doc) {
    if (isDirty(doc)) {
      activate(doc)
      const answer = await api.ask('close-tab', nameOf(doc))
      if (answer === 'Cancel') return
      if (answer === 'Save' && (!(await save(doc)) || isDirty(doc))) return
    }
    remove(doc)
  }

  // ---- Opening ----
  function open(file) {
    if (file.error) {
      toast(`Could not open ${baseName(file.path)}. ${file.error}`, 'error')
      return
    }
    const existing = find(file.path)
    if (existing) {
      activate(existing)
      if (!sameStamp(existing.stamp, file.stamp)) changedOnDisk(file.path, file.stamp)
      return
    }
    const { path, content, eol, bom, encoding, stamp } = file
    const unused = docs.length === 1 && docs[0].pristine && !isDirty(docs[0]) ? docs[0] : null
    const doc = add({ path, content, eol, bom, encoding, stamp })
    activate(doc)
    if (unused) remove(unused)
    if (encoding !== 'utf-8') toast(`${nameOf(doc)} is not UTF-8. You will be asked before it is converted.`, 'warning')
    else if (file.mixedEol) toast(`${nameOf(doc)} mixes two kinds of line endings. Saving makes them the same.`, 'warning')
    editor.focus()
  }

  async function restoreDrafts(drafts) {
    for (const draft of drafts) {
      const { id, path, eol, bom, encoding } = draft
      const file = path ? await api.readFile(path) : null
      const onDisk = file && !file.error
      const doc = add({ id, path, title: draft.title || untitledName(), eol, bom, encoding, content: onDisk ? file.content : '' })
      doc.stamp = draft.stamp // so saving asks first if the file has changed since
      doc.diskStamp = file?.stamp ?? null
      doc.hasDraft = true
      doc.state = doc.state.update({ changes: minimalChange(doc.state.doc, draft.content) }).state
      if (path && !onDisk) doc.warning = 'deleted'
      else if (path && !sameStamp(file.stamp, draft.stamp)) doc.warning = 'changed'
      if (!isDirty(doc) && !doc.warning) dropDraft(doc)
    }
    if (!drafts.length) return
    activate(docs[docs.length - 1])
    toast(drafts.length === 1 ? 'Recovered 1 document with unsaved work.' : `Recovered ${drafts.length} documents with unsaved work.`)
  }

  // ---- Saving ----
  async function write(doc, path, { force = doc.warning === 'deleted', converted = false } = {}) {
    if (doc.encoding !== 'utf-8' && path === doc.path && !converted) {
      if ((await api.ask('convert-encoding', nameOf(doc))) !== 'Convert and Save') return false
    }
    const text = doc.state.doc
    const expected = force || path !== doc.path ? null : doc.stamp
    doc.saving = true
    const result = await api.saveFile(path, text.toString(), { eol: doc.eol, bom: doc.bom, expected })
    doc.saving = false
    if (result.error) {
      toast(`Could not save ${baseName(path)}. ${result.error}`, 'error')
      return false
    }
    if (result.conflict) {
      if ((await api.ask('overwrite-changed', nameOf(doc))) !== 'Overwrite') return false
      return write(doc, path, { force: true, converted: true })
    }
    Object.assign(doc, { path, stamp: result.stamp, saved: text, encoding: 'utf-8', warning: null, pristine: false })
    if (!isDirty(doc)) dropDraft(doc) // typing may have continued during the save
    report()
    return true
  }

  async function saveAs(doc) {
    const path = await api.chooseSavePath(doc.path || `${doc.title}.md`)
    if (!path) return false
    const other = find(path)
    if (other && other !== doc) {
      toast(`${baseName(path)} is open in another tab. Close it first, or choose another name.`, 'error')
      return false
    }
    return write(doc, path, { force: true })
  }
  /** One save at a time per document: a second Ctrl+S must see the result of the first. */
  function inTurn(doc, job) {
    const run = (doc.lastSave || Promise.resolve()).then(job)
    doc.lastSave = run.catch(() => {})
    return run
  }
  const save = (doc) => inTurn(doc, () => (doc.path ? write(doc, doc.path) : saveAs(doc)))

  async function saveAll() {
    for (const doc of docs.filter(isDirty)) {
      activate(doc)
      if (!(await save(doc))) return false
    }
    return !docs.some(isDirty)
  }

  // ---- Changes made by other programs ----
  function replaceText(doc, file) {
    const spec = { changes: minimalChange(doc.state.doc, file.content), userEvent: 'input.reload' }
    if (doc === active) editor.view.dispatch(spec)
    else doc.state = doc.state.update(spec).state
    const { eol, bom, encoding, stamp } = file
    Object.assign(doc, { eol, bom, encoding, stamp, saved: doc.state.doc, warning: null })
    dropDraft(doc)
    report()
  }

  async function reload(doc, { ask = true } = {}) {
    if (!doc.path) return
    if (ask && isDirty(doc) && (await api.ask('reload-file', nameOf(doc))) !== 'Reload') return
    const file = await api.readFile(doc.path)
    if (file.error) toast(`Could not reload ${nameOf(doc)}. ${file.error}`, 'error')
    else replaceText(doc, file)
  }

  async function changedOnDisk(path, stamp) {
    const doc = find(path)
    if (!doc || doc.saving) return
    if (sameStamp(doc.stamp, stamp)) {
      if (doc.warning === 'deleted') doc.warning = null // it is back, unchanged
    } else if (!stamp) Object.assign(doc, { warning: 'deleted', diskStamp: null })
    else if (isDirty(doc)) Object.assign(doc, { warning: 'changed', diskStamp: stamp })
    else {
      const file = await api.readFile(path)
      if (file.error) return
      // It may have been edited here while the file was being read.
      if (isDirty(doc)) Object.assign(doc, { warning: 'changed', diskStamp: stamp })
      else {
        replaceText(doc, file)
        toast(`${nameOf(doc)} was updated by another program.`)
      }
    }
    report()
  }

  return {
    get all() {
      return docs
    },
    get active() {
      return active
    },
    isDirty,
    nameOf,
    activate,
    create,
    close,
    open,
    save: () => save(active),
    saveAs() {
      const doc = active
      return inTurn(doc, () => saveAs(doc))
    },
    saveAll,
    reload: (options) => reload(active, options),
    changedOnDisk,
    /** "Keep mine": the next save may replace the version on disk that the banner was about. */
    keepMine() {
      active.stamp = active.diskStamp
      active.warning = null
      report()
    },
    step(delta) {
      activate(docs[(docs.indexOf(active) + delta + docs.length) % docs.length])
    },
    /** The text of the active document changed. */
    edited(state) {
      const wasDirty = isDirty(active)
      active.state = state
      const dirty = isDirty(active)
      if (dirty) active.draftTimer ||= setTimeout(saveDraft, state.doc.length > 300000 ? 5000 : 1000, active)
      else dropDraft(active)
      if (dirty !== wasDirty) report()
    },
    async start({ drafts, files }) {
      await restoreDrafts(drafts)
      files.forEach(open)
      if (!docs.length) activate(add({ content: WELCOME, title: 'Untitled', pristine: true }))
    }
  }
}
