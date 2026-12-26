// Formatting commands as pure functions: editor state in, transaction out.
import { EditorSelection } from '@codemirror/state'

function runLength(text, char, fromEnd) {
  let n = 0
  while (n < text.length && text[fromEnd ? text.length - 1 - n : n] === char) n++
  return n
}

// With * characters on both sides: 1 is italic, 2 is bold, 3 is both.
function hasMarker(count, marker) {
  if (marker === '*') return count === 1 || count >= 3
  return count >= marker.length
}

/** Add or remove `marker` (such as ** or `) around each selection, or the word at the cursor. */
export function toggleWrap(state, marker) {
  const char = marker[0]
  const len = marker.length
  return state.update(
    state.changeByRange((range) => {
      const word = range.empty ? state.wordAt(range.head) : null
      const { from, to } = word || range
      const moved = (delta) =>
        range.empty ? EditorSelection.cursor(range.head + delta) : EditorSelection.range(from + delta, to + delta)

      // Markers just outside the selection.
      const before = state.sliceDoc(Math.max(0, from - 3), from)
      const after = state.sliceDoc(to, to + 3)
      if (hasMarker(Math.min(runLength(before, char, true), runLength(after, char, false)), marker)) {
        return { changes: [{ from: from - len, to: from }, { from: to, to: to + len }], range: moved(-len) }
      }
      // Markers inside the selection.
      const text = state.sliceDoc(from, to)
      const inner = Math.min(runLength(text, char, false), runLength(text, char, true))
      if (text.length > 2 * inner && hasMarker(inner, marker)) {
        return {
          changes: [{ from, to: from + len }, { from: to - len, to }],
          range: EditorSelection.range(from, to - 2 * len)
        }
      }
      return { changes: [{ from, insert: marker }, { from: to, insert: marker }], range: moved(len) }
    }),
    { userEvent: 'input.format', scrollIntoView: true }
  )
}

function selectedLines(state) {
  const lines = new Map()
  for (const range of state.selection.ranges) {
    for (let pos = range.from; ; ) {
      const line = state.doc.lineAt(pos)
      lines.set(line.number, line)
      if (line.to >= range.to) break
      pos = line.to + 1
    }
  }
  return [...lines.values()]
}

/** Cycle the selected lines through #, ##, ### and plain text. */
export function cycleHeading(state) {
  const lines = selectedLines(state)
  const level = /^(#{1,6})\s/.exec(lines[0].text)?.[1].length ?? 0
  const prefix = level >= 3 ? '' : `${'#'.repeat(level + 1)} `
  const changes = lines
    .filter((line) => line.text.trim() || lines.length === 1)
    .map((line) => ({
      from: line.from,
      to: line.from + (/^#{1,6}\s+/.exec(line.text)?.[0].length ?? 0),
      insert: prefix
    }))
  return state.update({ changes, userEvent: 'input.format' })
}

/** Turn the selected lines into list items ("- ") or tasks ("- [ ] "), or back into text. */
export function toggleList(state, task = false) {
  const parse = (line) => /^(\s*)(?:([-*+])\s+(\[[ xX]\]\s+)?)?/.exec(line.text)
  const lines = selectedLines(state).filter((line, _i, all) => line.text.trim() || all.length === 1)
  const isKind = (m) => Boolean(m[2]) && Boolean(m[3]) === task
  const remove = lines.every((line) => isKind(parse(line)))
  const changes = []
  for (const line of lines) {
    const m = parse(line)
    if (!remove && isKind(m)) continue
    const from = line.from + m[1].length
    changes.push({ from, to: line.from + m[0].length, insert: remove ? '' : task ? '- [ ] ' : '- ' })
  }
  return state.update({ changes, userEvent: 'input.format' })
}

export function insertLink(state) {
  return state.update(
    state.changeByRange((range) => {
      const text = state.sliceDoc(range.from, range.to) || 'text'
      const url = range.from + text.length + 3 // just past "[text]("
      return {
        changes: { from: range.from, to: range.to, insert: `[${text}](url)` },
        range: EditorSelection.range(url, url + 3)
      }
    }),
    { userEvent: 'input.format', scrollIntoView: true }
  )
}
