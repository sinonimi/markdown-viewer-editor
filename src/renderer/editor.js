import { EditorState } from '@codemirror/state'
import { EditorView, drawSelection, dropCursor, highlightActiveLine, keymap } from '@codemirror/view'
import { defaultKeymap, history, historyKeymap, indentWithTab } from '@codemirror/commands'
import { markdown, markdownLanguage } from '@codemirror/lang-markdown'
import { HighlightStyle, syntaxHighlighting } from '@codemirror/language'
import { languages } from '@codemirror/language-data'
import { highlightSelectionMatches, openSearchPanel, search, searchKeymap } from '@codemirror/search'
import { tags as t } from '@lezer/highlight'
import { cycleHeading, insertLink, toggleList, toggleWrap } from './formatting.js'

// Colours are CSS variables, so switching theme needs no work in the editor.
const highlightStyle = HighlightStyle.define([
  { tag: t.heading, color: 'var(--syn-heading)', fontWeight: '700' },
  { tag: t.strong, fontWeight: '700' },
  { tag: t.emphasis, fontStyle: 'italic' },
  { tag: t.strikethrough, textDecoration: 'line-through' },
  { tag: [t.link, t.url], color: 'var(--syn-link)' },
  { tag: t.monospace, color: 'var(--syn-string)' },
  { tag: [t.quote, t.comment, t.meta], color: 'var(--syn-comment)' },
  { tag: [t.processingInstruction, t.contentSeparator], color: 'var(--syn-mark)' },
  { tag: [t.keyword, t.operatorKeyword, t.modifier, t.tagName], color: 'var(--syn-keyword)' },
  { tag: [t.string, t.special(t.string), t.regexp], color: 'var(--syn-string)' },
  { tag: [t.number, t.bool, t.null, t.atom], color: 'var(--syn-number)' },
  { tag: [t.function(t.variableName), t.typeName, t.className, t.attributeName, t.propertyName], color: 'var(--syn-name)' }
])

const theme = EditorView.theme({
  '&': { height: '100%', color: 'var(--text)', backgroundColor: 'var(--bg-editor)', fontSize: 'var(--pane-font-size)' },
  '&.cm-focused': { outline: 'none' },
  '.cm-scroller': { fontFamily: 'var(--editor-font)', lineHeight: '1.7' },
  '.cm-content': { caretColor: 'var(--accent)', padding: '20px 0 40vh' },
  '.cm-line': { padding: '0 24px' },
  '.cm-cursor': { borderLeftColor: 'var(--accent)', borderLeftWidth: '2px' },
  '.cm-activeLine': { backgroundColor: 'var(--active-line)' },
  '&.cm-focused > .cm-scroller > .cm-selectionLayer .cm-selectionBackground, .cm-selectionBackground': {
    backgroundColor: 'var(--selection)'
  },
  '.cm-selectionMatch': { backgroundColor: 'var(--accent-soft)' },
  '.cm-searchMatch': { backgroundColor: 'var(--search-match)' },
  '.cm-searchMatch-selected': { backgroundColor: 'var(--search-current)' }
})

export function createEditor({ parent, onChange }) {
  const command = (make) => (view) => {
    view.dispatch(make(view.state))
    return true
  }
  const actions = {
    bold: command((s) => toggleWrap(s, '**')),
    italic: command((s) => toggleWrap(s, '*')),
    code: command((s) => toggleWrap(s, '`')),
    heading: command(cycleHeading),
    list: command((s) => toggleList(s)),
    task: command((s) => toggleList(s, true)),
    link: command(insertLink)
  }

  const extensions = [
    history(),
    drawSelection(),
    dropCursor(),
    highlightActiveLine(),
    highlightSelectionMatches({ minSelectionLength: 2 }),
    search({ top: true }),
    EditorState.allowMultipleSelections.of(true),
    EditorView.lineWrapping,
    EditorView.contentAttributes.of({ 'aria-label': 'Markdown editor', spellcheck: 'false' }),
    markdown({ base: markdownLanguage, codeLanguages: languages }),
    syntaxHighlighting(highlightStyle),
    keymap.of([
      { key: 'Mod-b', run: actions.bold },
      { key: 'Mod-i', run: actions.italic },
      { key: 'Mod-h', run: actions.heading },
      { key: 'Mod-k', run: actions.link },
      ...searchKeymap,
      indentWithTab,
      ...historyKeymap,
      ...defaultKeymap
    ]),
    theme,
    EditorView.updateListener.of((update) => {
      if (update.docChanged) onChange(update.state)
    })
  ]

  const createState = (text) => EditorState.create({ doc: text, extensions })
  const view = new EditorView({ state: createState(''), parent })

  // Height of the top edge of the visible area, measured from the start of the text.
  const topOffset = () => view.scrollDOM.getBoundingClientRect().top - view.documentTop

  return {
    view,
    createState,
    showState: (state) => view.setState(state),
    commands: Object.fromEntries(
      Object.entries(actions).map(([name, run]) => [name, () => (run(view), view.focus())])
    ),
    openSearch: () => openSearchPanel(view),
    focus: () => view.focus(),

    /** The line at the top of the visible area; 12.5 means halfway through line 12. */
    getTopLine() {
      const y = Math.max(0, topOffset())
      const block = view.lineBlockAtHeight(y)
      const line = view.state.doc.lineAt(block.from).number
      return line + Math.min(0.999, Math.max(0, (y - block.top) / block.height))
    },
    setTopLine(value) {
      const { doc } = view.state
      const number = Math.min(doc.lines, Math.max(1, Math.floor(value)))
      const move = () => {
        if (number > doc.lines || view.state.doc !== doc) return
        const block = view.lineBlockAt(doc.line(number).from)
        const target = value <= 1 ? 0 : view.scrollDOM.scrollTop + block.top + (value - number) * block.height - topOffset()
        if (Math.abs(target - view.scrollDOM.scrollTop) > 1) view.scrollDOM.scrollTop = target
      }
      move()
      // Heights of lines that were never on screen are estimates; correct once they are measured.
      view.requestMeasure({ read: () => {}, write: () => requestAnimationFrame(move) })
    }
  }
}

/** The smallest single change that turns `doc` into `text`, so cursor and undo stay useful. */
export function minimalChange(doc, text) {
  const old = doc.toString()
  let from = 0
  const max = Math.min(old.length, text.length)
  while (from < max && old[from] === text[from]) from++
  let end = 0
  while (end < max - from && old[old.length - 1 - end] === text[text.length - 1 - end]) end++
  return { from, to: old.length - end, insert: text.slice(from, text.length - end) }
}
