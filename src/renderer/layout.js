const MODES = ['split', 'focus', 'preview']
const MODE_KEY = 'md:layout-mode'
const SPLIT_KEY = 'md:split'
const clamp = (value) => Math.min(80, Math.max(20, value))

/**
 * Split / Focus (editor only) / Preview layouts, and the draggable divider between the panes.
 * The active mode is `data-mode` on #app; both settings are remembered.
 */
export function createLayout(appEl, { onChange } = {}) {
  const divider = document.getElementById('divider')
  const panes = document.getElementById('panes')

  function setMode(mode) {
    if (!MODES.includes(mode)) return
    appEl.dataset.mode = mode
    localStorage.setItem(MODE_KEY, mode)
    document.querySelectorAll('#layout-group .tb-btn').forEach((btn) => {
      const active = btn.dataset.mode === mode
      btn.classList.toggle('active', active)
      btn.setAttribute('aria-pressed', String(active))
    })
    onChange?.(mode)
  }

  function setSplit(percent) {
    const value = clamp(percent)
    panes.style.setProperty('--left', `${value}fr`)
    panes.style.setProperty('--right', `${100 - value}fr`)
    divider.setAttribute('aria-valuenow', String(Math.round(value)))
    localStorage.setItem(SPLIT_KEY, String(value))
  }
  const getSplit = () => Number(divider.getAttribute('aria-valuenow'))

  divider.addEventListener('pointerdown', (event) => {
    if (event.button !== 0 || event.target.closest('button')) return
    event.preventDefault()
    divider.setPointerCapture(event.pointerId)
    divider.classList.add('dragging')
  })
  divider.addEventListener('pointermove', (event) => {
    if (!divider.hasPointerCapture(event.pointerId)) return
    const box = panes.getBoundingClientRect()
    setSplit(((event.clientX - box.left) / box.width) * 100)
  })
  divider.addEventListener('lostpointercapture', () => divider.classList.remove('dragging'))
  divider.addEventListener('dblclick', (event) => {
    if (!event.target.closest('button')) setSplit(50)
  })
  divider.addEventListener('keydown', (event) => {
    if (event.target !== divider) return
    const step = { ArrowLeft: -2, ArrowRight: 2 }[event.key]
    if (!step) return
    event.preventDefault()
    setSplit(getSplit() + step)
  })

  return {
    setMode,
    getMode: () => appEl.dataset.mode,
    init() {
      setSplit(parseFloat(localStorage.getItem(SPLIT_KEY)) || 50)
      const saved = localStorage.getItem(MODE_KEY)
      setMode(MODES.includes(saved) ? saved : 'split')
    }
  }
}
