/** Connects the toolbar buttons, and the two groups that fold into menus in narrow windows. */
export function initToolbar({ editor, layout, theme }) {
  document.querySelectorAll('#format-group .tb-btn').forEach((btn) => {
    btn.addEventListener('mousedown', (event) => event.preventDefault()) // keep the selection
    btn.addEventListener('click', () => {
      editor.commands[btn.dataset.cmd]?.()
      closeMenus()
    })
  })
  document.querySelectorAll('#layout-group .tb-btn').forEach((btn) => {
    btn.addEventListener('click', () => layout.setMode(btn.dataset.mode))
  })
  document.getElementById('theme-toggle').addEventListener('click', () => theme.toggle())

  const toggles = [...document.querySelectorAll('.group-toggle')]
  function closeMenus(except) {
    for (const toggle of toggles) {
      if (toggle === except) continue
      toggle.setAttribute('aria-expanded', 'false')
      document.getElementById(toggle.getAttribute('aria-controls')).classList.remove('open')
    }
  }
  for (const toggle of toggles) {
    toggle.addEventListener('click', () => {
      closeMenus(toggle)
      const open = document.getElementById(toggle.getAttribute('aria-controls')).classList.toggle('open')
      toggle.setAttribute('aria-expanded', String(open))
    })
  }
  document.addEventListener('pointerdown', (event) => {
    if (!event.target.closest('.toolbar-group, .group-toggle')) closeMenus()
  })
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') closeMenus()
  })
}
