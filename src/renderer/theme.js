const THEME_KEY = 'md:theme-override' // 'light' | 'dark' | null (follow OS)
const EDITOR_FONT_KEY = 'md:editor-font'
const PREVIEW_FONT_KEY = 'md:preview-font'
const TEXT_SIZE_KEY = 'md:text-size'
const TEXT_SIZES = [80, 90, 100, 110, 125, 140, 160, 180]

export const EDITOR_FONTS = [
  { label: 'JetBrains Mono', value: "'JetBrains Mono', ui-monospace, monospace" },
  { label: 'System Mono', value: 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace' },
  { label: 'Inter', value: "'Inter', system-ui, sans-serif" }
]

export const PREVIEW_FONTS = [
  { label: 'Inter', value: "'Inter', system-ui, sans-serif" },
  { label: 'Georgia (Serif)', value: 'Georgia, Cambria, "Times New Roman", serif' },
  { label: 'System UI', value: 'system-ui, -apple-system, Segoe UI, Roboto, sans-serif' }
]

export function createTheme({ api, onTextChange } = {}) {
  const root = document.documentElement
  let override = localStorage.getItem(THEME_KEY) // null = follow OS
  let osDark = false

  function effectiveDark() {
    if (override === 'dark') return true
    if (override === 'light') return false
    return osDark
  }

  function apply() {
    const dark = effectiveDark()
    root.dataset.theme = dark ? 'dark' : 'light'
    api.setTheme(dark) // the window's own background follows, so resizing never flashes white
  }

  async function init() {
    osDark = await api.getOSTheme()
    api.onOSThemeChange((isDark) => {
      osDark = isDark
      apply() // only changes appearance when following the OS
    })
    apply()
    initFonts()
    initTextSize()
  }

  function toggle() {
    // Manual toggle pins an override and stops following the OS.
    override = effectiveDark() ? 'light' : 'dark'
    localStorage.setItem(THEME_KEY, override)
    apply()
  }

  // ---- Fonts ----
  function applyFont(varName, value) {
    root.style.setProperty(varName, value)
    onTextChange?.()
  }

  function initFonts() {
    const editorSel = document.getElementById('editor-font')
    const previewSel = document.getElementById('preview-font')

    fillSelect(editorSel, EDITOR_FONTS)
    fillSelect(previewSel, PREVIEW_FONTS)

    const savedEditor = localStorage.getItem(EDITOR_FONT_KEY) || EDITOR_FONTS[0].value
    const savedPreview = localStorage.getItem(PREVIEW_FONT_KEY) || PREVIEW_FONTS[0].value
    editorSel.value = savedEditor
    previewSel.value = savedPreview
    // A saved font that is no longer offered falls back to the first one.
    if (!editorSel.value) editorSel.selectedIndex = 0
    if (!previewSel.value) previewSel.selectedIndex = 0
    applyFont('--editor-font', editorSel.value)
    applyFont('--preview-font', previewSel.value)

    editorSel.addEventListener('change', () => {
      applyFont('--editor-font', editorSel.value)
      localStorage.setItem(EDITOR_FONT_KEY, editorSel.value)
    })
    previewSel.addEventListener('change', () => {
      applyFont('--preview-font', previewSel.value)
      localStorage.setItem(PREVIEW_FONT_KEY, previewSel.value)
    })
  }

  // ---- Text size (both panes) ----
  function initTextSize() {
    const label = document.getElementById('text-size')
    let size = Number(localStorage.getItem(TEXT_SIZE_KEY))
    if (!TEXT_SIZES.includes(size)) size = 100
    const set = (value) => {
      size = value
      localStorage.setItem(TEXT_SIZE_KEY, String(size))
      label.textContent = `${size}%`
      applyFont('--text-scale', String(size / 100))
    }
    const step = (delta) => {
      const i = TEXT_SIZES.indexOf(size) + delta
      if (TEXT_SIZES[i]) set(TEXT_SIZES[i])
    }
    document.getElementById('text-smaller').addEventListener('click', () => step(-1))
    document.getElementById('text-larger').addEventListener('click', () => step(1))
    label.addEventListener('click', () => set(100))
    set(size)
  }

  function fillSelect(select, fonts) {
    select.innerHTML = ''
    for (const font of fonts) {
      const opt = document.createElement('option')
      opt.value = font.value
      opt.textContent = font.label
      select.appendChild(opt)
    }
  }

  return { init, toggle, isDark: effectiveDark }
}
