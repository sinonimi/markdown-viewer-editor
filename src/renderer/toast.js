/** Short messages in the corner. Errors stay longer and are announced straight away. */
export function createToast(container) {
  return function toast(message, kind = 'info') {
    const el = document.createElement('div')
    el.className = `toast toast-${kind}`
    el.setAttribute('role', kind === 'error' ? 'alert' : 'status')
    el.textContent = message
    el.title = 'Click to dismiss'
    el.addEventListener('click', () => el.remove())
    container.append(el)
    while (container.children.length > 4) container.firstElementChild.remove()
    setTimeout(() => el.remove(), kind === 'info' ? 3500 : 8000)
  }
}
