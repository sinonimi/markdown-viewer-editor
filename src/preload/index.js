import { contextBridge, ipcRenderer, webFrame, webUtils } from 'electron'

// Everything the interface can ask of the system goes through this one object. A different
// backend only has to provide the same functions.
const MENU_ACTIONS = [
  'new', 'open', 'save', 'save-as', 'reload-file', 'export-pdf', 'close-tab', 'next-tab',
  'find', 'mode', 'toggle-theme', 'zoom'
]

const subscribe = (channel, callback) => {
  const handler = (_event, ...args) => callback(...args)
  ipcRenderer.on(channel, handler)
  return () => ipcRenderer.removeListener(channel, handler)
}

contextBridge.exposeInMainWorld('api', {
  // Startup: returns { drafts, files } to show, and tells main that files can now be sent
  ready: () => ipcRenderer.invoke('app:ready'),

  // Files. Opened files arrive through onFileOpened, however they were opened.
  openDialog: () => ipcRenderer.invoke('file:open-dialog'),
  openDropped: (files) =>
    ipcRenderer.invoke('file:open-dropped', [...files].map((f) => webUtils.getPathForFile(f)).filter(Boolean)),
  openRecent: (path) => ipcRenderer.invoke('file:open-recent', path),
  openLink: (from, target) => ipcRenderer.invoke('file:open-link', { from, target }),
  recentFiles: () => ipcRenderer.invoke('file:recent'),
  readFile: (path) => ipcRenderer.invoke('file:read', path),
  saveFile: (path, content, options) => ipcRenderer.invoke('file:save', { path, content, options }),
  chooseSavePath: (suggestion) => ipcRenderer.invoke('file:choose-save-path', suggestion),
  exportPdf: (path) => ipcRenderer.invoke('pdf:export', path),
  onFileOpened: (callback) => subscribe('file:opened', callback),
  onFileChanged: (callback) => subscribe('file:changed', callback),

  // Window and unsaved work
  setDocuments: (info) => ipcRenderer.send('app:documents', info),
  ask: (question, name) => ipcRenderer.invoke('app:ask', { question, name }),
  onSaveAllAndClose: (callback) => subscribe('app:save-all-and-close', callback),
  closeWindow: () => ipcRenderer.send('app:close-window'),
  saveDraft: (draft) => ipcRenderer.invoke('recovery:save', draft),
  removeDraft: (id) => ipcRenderer.invoke('recovery:remove', id),

  // Links, theme, zoom, menu
  openExternal: (url) => ipcRenderer.send('link:open', url),
  getOSTheme: () => ipcRenderer.invoke('theme:get'),
  onOSThemeChange: (callback) => subscribe('theme:os-changed', callback),
  setTheme: (dark) => ipcRenderer.send('theme:applied', dark),
  zoom: {
    set: (factor) => webFrame.setZoomFactor(factor),
    get: () => webFrame.getZoomFactor()
  },
  onMenu: (action, callback) => (MENU_ACTIONS.includes(action) ? subscribe(`menu:${action}`, callback) : () => {})
})
