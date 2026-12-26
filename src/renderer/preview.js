import DOMPurify from 'dompurify'
import {
  TASK_MARK, localImageUrl, needsHighlight, needsMath, renderBlock, setHighlighter, setMath, slugify, splitBlocks
} from './markdown.js'

const ID_PREFIX = 'user-content-' // keeps ids from documents apart from the app's own
const SLICE_MS = 10 // rendering time per frame while a large document fills in…
const IDLE_SLICE_MS = 45 // …and when the user is not doing anything
const COPY_ICON =
  '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="9" y="9" width="11" height="11" rx="2"/><path d="M5 15V6a2 2 0 0 1 2-2h9"/></svg>'

let documentPath = null // folder that relative images are resolved against

DOMPurify.addHook('afterSanitizeAttributes', (node) => {
  if (node.tagName === 'IMG') {
    const local = localImageUrl(node.getAttribute('src') || '', documentPath)
    if (local) node.setAttribute('src', local)
    node.removeAttribute('srcset')
    node.setAttribute('loading', 'lazy')
  }
  if (node.tagName === 'INPUT' && node.dataset.task !== TASK_MARK) node.setAttribute('disabled', '')
})

function toFragment(html) {
  const fragment = DOMPurify.sanitize(html, {
    RETURN_DOM_FRAGMENT: true,
    SANITIZE_NAMED_PROPS: true,
    FORBID_TAGS: ['style', 'form'] // these could restyle or replace parts of the app
  })
  for (const box of fragment.querySelectorAll('input[data-task]')) {
    const item = box.closest('li')
    if (item) item.classList.add('task-item')
  }
  for (const table of fragment.querySelectorAll('table')) {
    const wrap = document.createElement('div')
    wrap.className = 'table-wrap'
    table.replaceWith(wrap)
    wrap.append(table)
  }
  for (const pre of fragment.querySelectorAll('pre')) {
    const wrap = document.createElement('div')
    wrap.className = 'code-wrap'
    const button = document.createElement('button')
    button.className = 'copy-btn'
    button.type = 'button'
    button.title = 'Copy code'
    button.innerHTML = COPY_ICON
    pre.replaceWith(wrap)
    wrap.append(pre, button)
  }
  return fragment
}

const sameLinks = (a, b) => JSON.stringify(a) === JSON.stringify(b)

/**
 * Shows Markdown in `container`. Each document keeps its own list of rendered blocks, so
 * switching tabs is instant and an edit only touches the blocks that changed.
 */
export function createPreview(container, { onRendered, onToggleTask, onLink, onCopy } = {}) {
  const views = new Map()
  let view = null
  let frame = 0
  let loading = false // a library is on its way
  let lastInput = 0
  for (const type of ['keydown', 'pointerdown', 'pointermove', 'wheel']) {
    window.addEventListener(type, () => (lastInput = performance.now()), { capture: true, passive: true })
  }

  function newView(path) {
    return { path, text: null, blocks: [], links: {}, footnotes: new Map(), notesKey: '', notes: null }
  }

  // ---- Large libraries, loaded the first time a document needs them ----
  let mathLoad = null
  let codeLoad = null
  const failed = new Set()
  const attempt = (name, job) => job.catch((err) => (failed.add(name), console.error(`Could not load ${name}:`, err)))

  /** Load what `text` still needs; null when there is nothing (more) to load. */
  function loadLibraries(text) {
    const jobs = []
    if (needsMath(text) && !failed.has('maths')) {
      mathLoad ||= attempt('maths', Promise.all([import('katex'), import('katex/dist/katex.css')]).then(([m]) => setMath(m.default)))
      jobs.push(mathLoad)
    }
    if (needsHighlight(text) && !failed.has('code colours')) {
      codeLoad ||= attempt('code colours', import('highlight.js/lib/common').then((m) => setHighlighter(m.default)))
      jobs.push(codeLoad)
    }
    return jobs.length ? Promise.all(jobs) : null
  }

  function fill(block, owner) {
    documentPath = owner.path
    block.pending = false
    block.el.style.minHeight = ''
    block.plain = needsMath(block.raw) || needsHighlight(block.raw) // drawn without its library
    block.el.replaceChildren(toFragment(renderBlock(block, owner.links)))
  }

  function makeBlock(block) {
    block.el = document.createElement('div')
    block.el.className = 'md-block'
    block.pending = true
    return block
  }

  // ---- Heading ids and footnotes depend on the whole document ----
  function finish(owner, root) {
    const used = new Map()
    for (const heading of root.querySelectorAll('h1, h2, h3, h4, h5, h6')) {
      const slug = slugify(heading.textContent) || 'section'
      const n = used.get(slug) || 0
      used.set(slug, n + 1)
      const id = `${ID_PREFIX}${n ? `${slug}-${n}` : slug}`
      if (heading.id !== id) heading.id = id
    }

    const order = []
    for (const ref of root.querySelectorAll('sup[data-footnote]')) {
      if (ref.closest('.footnotes')) continue
      const id = ref.dataset.footnote
      if (!owner.footnotes.has(id)) {
        if (ref.firstElementChild) ref.textContent = `[^${id}]` // its definition was deleted
        continue
      }
      let n = order.indexOf(id) + 1
      if (!n) n = order.push(id)
      if (ref.textContent === String(n) && ref.firstElementChild) continue
      const link = document.createElement('a')
      link.href = `#fn-${encodeURIComponent(id)}`
      link.textContent = n
      ref.id = `${ID_PREFIX}fnref-${id}`
      ref.replaceChildren(link)
    }

    const key = JSON.stringify([order.map((id) => [id, owner.footnotes.get(id)]), owner.links])
    if (key === owner.notesKey && owner.notes?.isConnected === order.length > 0) return
    owner.notesKey = key
    owner.notes?.remove()
    owner.notes = null
    if (!order.length) return
    documentPath = owner.path
    owner.notes = document.createElement('section')
    owner.notes.className = 'footnotes'
    const list = document.createElement('ol')
    for (const id of order) {
      const item = document.createElement('li')
      item.id = `${ID_PREFIX}fn-${id}`
      item.append(toFragment(renderBlock({ raw: owner.footnotes.get(id) }, owner.links)))
      for (const box of item.querySelectorAll('input')) box.disabled = true
      const back = document.createElement('a')
      back.href = `#fnref-${encodeURIComponent(id)}`
      back.className = 'footnote-back'
      back.textContent = '↩'
      ;(item.querySelector(':scope > p:last-of-type') || item).append(' ', back)
      list.append(item)
    }
    owner.notes.append(list)
    root.append(owner.notes)
  }

  // ---- Filling in blocks a little at a time, starting with what is on screen ----
  function nextPending(blocks) {
    const top = container.parentElement.scrollTop
    let first = null
    for (const block of blocks) {
      if (!block.pending) continue
      first ||= block
      if (block.el.offsetTop + block.el.offsetHeight >= top) return blocks.indexOf(block)
    }
    return first ? blocks.indexOf(first) : -1
  }

  function fillSlice() {
    frame = 0
    const owner = view
    const now = performance.now()
    const end = now + (now - lastInput > 400 ? IDLE_SLICE_MS : SLICE_MS)
    // While a library loads, draw only what is on screen; the rest would be drawn twice.
    const pane = container.parentElement
    const limit = loading ? pane.scrollTop + 1.5 * pane.clientHeight : Infinity
    let i = nextPending(owner.blocks)
    while (i >= 0 && i < owner.blocks.length && performance.now() < end) {
      if (loading && owner.blocks[i].el.offsetTop > limit) return // continues when it has loaded
      if (owner.blocks[i].pending) fill(owner.blocks[i], owner)
      i++
    }
    if (owner.blocks.some((b) => b.pending)) frame = requestAnimationFrame(fillSlice)
    else {
      finish(owner, container)
      onRendered?.()
    }
  }

  function update(text) {
    const next = splitBlocks(text)
    const old = view.blocks
    // A changed link definition can affect any block, so nothing is reused then.
    const reusable = sameLinks(next.links, view.links)
    const same = (a, b) => reusable && a.raw === b.raw && a.type === b.type
    const adopt = (block, from) => Object.assign(block, { el: from.el, pending: from.pending, plain: from.plain })

    const blocks = next.blocks
    let start = 0
    while (start < old.length && start < blocks.length && same(old[start], blocks[start])) {
      adopt(blocks[start], old[start])
      start++
    }
    let end = 0
    while (end < old.length - start && end < blocks.length - start && same(old[old.length - 1 - end], blocks[blocks.length - 1 - end])) {
      adopt(blocks[blocks.length - 1 - end], old[old.length - 1 - end])
      end++
    }
    const removed = old.slice(start, old.length - end)
    const added = blocks.slice(start, blocks.length - end)
    const lineHeight = 26
    for (const block of added) {
      makeBlock(block)
      if (added.length > 50) block.el.style.minHeight = `${block.lines * lineHeight}px`
    }

    view.text = text
    view.blocks = blocks
    view.links = next.links
    view.footnotes = next.footnotes

    // Small edits are drawn at once; only big batches are spread over several frames.
    const deadline = performance.now() + 2 * SLICE_MS
    if (added.length <= 50) for (const block of added) if (performance.now() < deadline) fill(block, view)

    const before = blocks[start + added.length]?.el || view.notes
    for (const block of removed) block.el.remove()
    const fragment = document.createDocumentFragment()
    fragment.append(...added.map((b) => b.el))
    container.insertBefore(fragment, before?.isConnected ? before : null)

    const libraries = loadLibraries(text)
    loading = Boolean(libraries)
    if (frame) cancelAnimationFrame(frame)
    frame = 0
    if (blocks.some((b) => b.pending)) fillSlice()
    else {
      finish(view, container)
      onRendered?.()
    }

    libraries?.then(() => {
      loading = false
      for (const v of views.values()) {
        for (const b of v.blocks) if (b.plain) b.pending = true
        v.notesKey = '' // footnotes can hold formulas too
      }
      if (view && !frame) fillSlice()
    })
  }

  // ---- Clicks ----
  container.addEventListener('click', (event) => {
    const { target } = event
    if (target.matches('input[data-task]')) {
      event.preventDefault() // the box changes when the document does
      const el = target.closest('.md-block')
      const block = el && view.blocks.find((b) => b.el === el)
      if (!block) return
      const boxesIn = (root) => [...root.querySelectorAll(`input[data-task="${TASK_MARK}"]`)]
      const boxes = boxesIn(el)
      const at = view.blocks.indexOf(block)
      const index = boxes.indexOf(target)
      onToggleTask?.({ text: view.text, block, index, count: boxes.length })
      const redrawn = view.blocks[at]
      if (redrawn) boxesIn(redrawn.el)[index]?.focus({ preventScroll: true }) // for keyboard use
      return
    }
    const copy = target.closest('.copy-btn')
    if (copy) {
      onCopy?.(copy.previousElementSibling.textContent.replace(/\n$/, ''), copy)
      return
    }
    const link = target.closest('a[href]')
    if (!link) return
    event.preventDefault()
    const href = link.getAttribute('href')
    if (href.startsWith('#')) {
      let id = href.slice(1)
      try {
        id = decodeURIComponent(id)
      } catch {
        // Not an encoded address: use it as written.
      }
      const goal = container.querySelector(`[id="${CSS.escape(ID_PREFIX + id)}"], [name="${CSS.escape(ID_PREFIX + id)}"]`)
      goal?.scrollIntoView({ block: 'start', behavior: 'smooth' })
    } else onLink?.(href)
  })
  // Middle-click would otherwise try to open a window for the raw address.
  container.addEventListener('auxclick', (event) => {
    if (event.target.closest('a[href]')) event.preventDefault()
  })

  return {
    /** Show the document with this id, drawing only what changed since it was last shown. */
    show(id, path, text) {
      let next = views.get(id)
      if (!next || next.path !== path) views.set(id, (next = newView(path)))
      if (next !== view) {
        if (frame) cancelAnimationFrame(frame)
        frame = 0
        view = next
        container.replaceChildren(...view.blocks.map((b) => b.el), ...(view.notes ? [view.notes] : []))
      }
      if (view.text !== text) update(text)
      else if (view.blocks.some((b) => b.pending)) fillSlice()
      else onRendered?.()
    },
    forget: (id) => views.delete(id),
    get blocks() {
      return view?.blocks || []
    },

    /** Draw a complete, separate copy of a document into `root`, for the PDF. */
    async renderInto(root, path, text) {
      await loadLibraries(text)
      const { blocks, links, footnotes } = splitBlocks(text)
      const owner = { ...newView(path), links, footnotes }
      root.replaceChildren(...blocks.map((block) => {
        fill(makeBlock(block), owner)
        return block.el
      }))
      finish(owner, root)
      const images = [...root.querySelectorAll('img')]
      for (const img of images) img.loading = 'eager'
      const loaded = Promise.all(images.map((img) => img.decode().catch(() => {})))
      await Promise.race([loaded, new Promise((r) => setTimeout(r, 8000))])
      await document.fonts.ready
    }
  }
}
