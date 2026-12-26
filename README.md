# Markdown Editor

A distraction-free Markdown editor with live preview, for Linux.

- **Three layouts:** split, editor only, preview only, with a draggable divider
- **Tabs**, recent files, drag and drop, several windows
- **Rich Markdown:** clickable checkboxes, tables, footnotes, note/warning boxes, formulas (KaTeX), coloured code, front matter, local images, links between files
- **Find and replace**, and the editor and preview scroll together
- **Careful with your files:** saves are all-or-nothing, line endings are kept, changes made by other programs are noticed, and unsaved work comes back after a crash
- **PDF export**, light and dark theme, adjustable fonts and text size

Shortcuts are listed in [keyboard_shortcut.md](keyboard_shortcut.md).

## Development

Needs Node.js 22.12 or newer.

```sh
npm install
npm run dev        # run with live reload
npm test           # unit tests
npm run test:app   # build, then test the real app (opens windows; needs pdftotext, pdftoppm, Python + Pillow)
npm run package    # AppImage and .deb in release/
```

`node tests/app/run.mjs files sync` runs only those groups (`layout`, `narrow`, `tabs`, `files`, `markdown`, `sync`, `pdf`).

If Electron says its program file is missing, run `node node_modules/electron/install.js`.

## How it fits together

| Where | What |
|---|---|
| `src/main/index.js` | Windows, menu, dialogs, PDF, file watching |
| `src/main/files.js` | Reading and saving, recent files, crash recovery (no Electron code) |
| `src/preload/index.js` | `window.api`, the only link between the interface and the system |
| `src/renderer/documents.js` | Open documents: open, save, close, recover |
| `src/renderer/markdown.js` | Markdown to HTML, block by block |
| `src/renderer/preview.js` | Shows the blocks and redraws only those that changed |
| `src/renderer/sync.js` | Scroll sync, and keeping your place when the window is resized |

Documents are treated as untrusted: their HTML is sanitized, scripts never run, and the interface can only write to files you opened or chose.
