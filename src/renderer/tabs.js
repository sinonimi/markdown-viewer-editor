import { baseName } from './documents.js'

const CLOSE_ICON = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m7 7 10 10M17 7 7 17"/></svg>'

/** The tab bar, with the "new tab" and "recent files" buttons. */
export function createTabs({ api, getDocuments }) {
  const list = document.getElementById('tab-list')
  const recentButton = document.getElementById('recent-files')
  const recentMenu = document.getElementById('recent-menu')
  const docOf = (event) => {
    const tab = event.target.closest('.tab')
    return tab && getDocuments().all.find((d) => d.id === tab.dataset.id)
  }

  list.addEventListener('click', (event) => {
    const doc = docOf(event)
    if (!doc) return
    if (event.target.closest('.tab-close')) getDocuments().close(doc)
    else getDocuments().activate(doc)
  })
  list.addEventListener('mousedown', (event) => {
    if (event.button === 1) event.preventDefault() // no scroll cursor on middle-click
  })
  list.addEventListener('auxclick', (event) => {
    const doc = event.button === 1 && docOf(event)
    if (doc) getDocuments().close(doc)
  })
  list.addEventListener('keydown', (event) => {
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return
    event.preventDefault()
    getDocuments().step(event.key === 'ArrowLeft' ? -1 : 1)
    list.querySelector('[aria-selected="true"]').focus()
  })
  list.addEventListener('wheel', (event) => {
    if (!event.ctrlKey && event.deltaY) list.scrollLeft += event.deltaY
  }, { passive: true })
  document.getElementById('new-tab').addEventListener('click', () => getDocuments().create())

  recentMenu.addEventListener('toggle', async (event) => {
    recentButton.setAttribute('aria-expanded', String(event.newState === 'open'))
  })
  recentButton.addEventListener('click', async () => {
    const paths = await api.recentFiles()
    recentMenu.replaceChildren(
      ...paths.map((path) => {
        const item = document.createElement('button')
        const name = document.createElement('span')
        const folder = document.createElement('small')
        name.textContent = baseName(path)
        folder.textContent = path.slice(0, -baseName(path).length - 1) || '/'
        item.title = path
        item.append(name, folder)
        item.addEventListener('click', () => {
          recentMenu.hidePopover()
          api.openRecent(path)
        })
        return item
      })
    )
    if (!paths.length) recentMenu.textContent = 'No recent files yet'
    const box = recentButton.getBoundingClientRect()
    recentMenu.style.top = `${box.bottom + 4}px`
    recentMenu.style.right = `${Math.max(8, innerWidth - box.right)}px`
    recentMenu.showPopover()
  })

  return {
    render() {
      const documents = getDocuments()
      const names = documents.all.map(documents.nameOf)
      const existing = new Map([...list.children].map((el) => [el.dataset.id, el]))
      const tabs = documents.all.map((doc) => {
        let tab = existing.get(doc.id)
        if (!tab) {
          tab = document.createElement('div')
          tab.className = 'tab'
          tab.dataset.id = doc.id
          tab.setAttribute('role', 'tab')
          tab.innerHTML = `<span class="tab-dot" aria-hidden="true"></span><span class="tab-name"></span><button class="tab-close" tabindex="-1" title="Close (Ctrl+W)" aria-label="Close tab">${CLOSE_ICON}</button>`
        }
        const name = documents.nameOf(doc)
        const selected = doc === documents.active
        // Two files with the same name: show the folder as well.
        const twin = doc.path && names.filter((n) => n === name).length > 1
        tab.querySelector('.tab-name').textContent = twin ? `${name} — ${doc.path.split('/').slice(-2, -1)[0] || '/'}` : name
        tab.title = doc.path || name
        tab.setAttribute('aria-selected', String(selected))
        tab.tabIndex = selected ? 0 : -1
        tab.classList.toggle('dirty', documents.isDirty(doc))
        return tab
      })
      if (tabs.length !== list.children.length || tabs.some((t, i) => t !== list.children[i])) list.replaceChildren(...tabs)
      list.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
    }
  }
}
