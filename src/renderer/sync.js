// Keeps the editor and the preview at the same place in the document, by source line.
const AUTO_KEY = 'md:auto-sync'

export function createSync({ editor, preview, editorPane, previewPane, getMode }) {
  const isSplit = () => getMode() === 'split'
  let auto = localStorage.getItem(AUTO_KEY) !== 'off'
  let leader = 'editor' // the pane the user touched last; the other one follows it
  let settling = 0 // until this time, scroll events come from a resize and not from the user
  const place = { editor: 1, preview: 1 } // line at the top of each pane

  // ---- Preview position ↔ source line ----
  function blockSpan(blocks, i) {
    const top = blocks[i].el.offsetTop
    const next = blocks[i + 1]
    return { top, height: Math.max(1, (next ? next.el.offsetTop : top + blocks[i].el.offsetHeight) - top) }
  }
  function lastWhere(blocks, test) {
    let low = 0
    let high = blocks.length - 1
    while (low < high) {
      const mid = (low + high + 1) >> 1
      if (test(blocks[mid])) low = mid
      else high = mid - 1
    }
    return low
  }
  function getPreviewLine() {
    const { blocks } = preview
    const y = previewPane.scrollTop
    if (!blocks.length || y <= 0) return 1
    const i = lastWhere(blocks, (b) => b.el.offsetTop <= y)
    const { top, height } = blockSpan(blocks, i)
    return blocks[i].line + Math.min(1, Math.max(0, (y - top) / height)) * blocks[i].lines
  }
  function setPreviewLine(line) {
    const { blocks } = preview
    if (!blocks.length) return
    let target = 0
    if (line > 1) {
      const i = lastWhere(blocks, (b) => b.line <= line)
      const { top, height } = blockSpan(blocks, i)
      target = top + Math.min(1, Math.max(0, (line - blocks[i].line) / blocks[i].lines)) * height
    }
    if (Math.abs(previewPane.scrollTop - target) > 1) previewPane.scrollTop = target
  }

  const toPreview = () => setPreviewLine((place.preview = place.editor = editor.getTopLine()))
  const toEditor = () => editor.setTopLine((place.editor = place.preview = getPreviewLine()))

  // ---- Following the leader ----
  for (const type of ['wheel', 'pointerdown', 'keydown', 'touchstart']) {
    editorPane.addEventListener(type, () => (leader = 'editor'), { capture: true, passive: true })
    previewPane.addEventListener(type, () => (leader = 'preview'), { capture: true, passive: true })
  }
  // One pane moved by itself. A hidden pane has no position of its own, so it takes this one
  // and is in the right place when it is shown again.
  function remember(pane) {
    place[pane] = pane === 'editor' ? editor.getTopLine() : getPreviewLine()
    if (!isSplit()) place.editor = place.preview = place[pane]
  }
  const queue = new Set()
  function onScroll(pane) {
    if (performance.now() < settling) return
    if (pane !== leader && auto && isSplit()) return // this pane is following
    if (queue.has(pane)) return
    queue.add(pane)
    requestAnimationFrame(() => {
      queue.delete(pane)
      if (performance.now() < settling) return
      if (auto && isSplit()) (leader === 'editor' ? toPreview : toEditor)()
      else remember(pane)
    })
  }
  editor.view.scrollDOM.addEventListener('scroll', () => onScroll('editor'), { passive: true })
  previewPane.addEventListener('scroll', () => onScroll('preview'), { passive: true })

  // ---- Staying in place when the panes change size ----
  function restore() {
    editor.setTopLine(place.editor)
    setPreviewLine(place.preview)
  }
  function settle() {
    settling = performance.now() + 200
    requestAnimationFrame(() => requestAnimationFrame(restore))
  }
  const observer = new ResizeObserver(settle)
  observer.observe(editorPane)
  observer.observe(previewPane)

  /** The preview was redrawn: put it back beside the editor, once any resize has settled. */
  let refreshTimer = null
  function refresh() {
    clearTimeout(refreshTimer)
    const wait = settling - performance.now()
    if (wait > 0) refreshTimer = setTimeout(refresh, wait + 20)
    else if (auto && isSplit() && leader === 'editor') toPreview()
  }

  return {
    toPreview,
    toEditor,
    settle,
    get auto() {
      return auto
    },
    setAuto(on) {
      auto = on
      localStorage.setItem(AUTO_KEY, on ? 'on' : 'off')
      if (on && isSplit()) toPreview()
    },
    getPlace: () => ({ ...place }),
    setPlace(next) {
      Object.assign(place, next)
      leader = 'editor'
      settle()
    },
    refresh
  }
}
