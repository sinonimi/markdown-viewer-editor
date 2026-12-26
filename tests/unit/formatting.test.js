import { describe, expect, it } from 'vitest'
import { EditorSelection, EditorState } from '@codemirror/state'
import { cycleHeading, insertLink, toggleList, toggleWrap } from '../../src/renderer/formatting.js'

// "|" marks the cursor, or the two ends of the selection.
function run(marked, command, ...args) {
  const a = marked.indexOf('|')
  const b = marked.indexOf('|', a + 1)
  const doc = marked.replaceAll('|', '')
  const selection = b < 0 ? EditorSelection.single(a) : EditorSelection.single(a, b - 1)
  const { state } = command(EditorState.create({ doc, selection }), ...args)
  const { from, to } = state.selection.main
  const s = state.doc.toString()
  return from === to ? `${s.slice(0, from)}|${s.slice(from)}` : `${s.slice(0, from)}|${s.slice(from, to)}|${s.slice(to)}`
}

describe('bold and italic', () => {
  it.each([
    ['|word|', '**', '**|word|**'],
    ['**|word|**', '**', '|word|'],
    ['**|word|**', '*', '***|word|***'], // the old version turned bold into italic here
    ['***|word|***', '*', '**|word|**'],
    ['***|word|***', '**', '*|word|*'],
    ['*|word|*', '**', '***|word|***'],
    ['|**word**|', '**', '|word|'],
    ['a wo|rd b', '**', 'a **wo|rd** b'],
    ['a **wo|rd** b', '**', 'a wo|rd b'],
    ['|', '**', '**|**'],
    ['**|**', '**', '|'],
    ['|x|', '`', '`|x|`']
  ])('%s with %s', (input, marker, output) => expect(run(input, toggleWrap, marker)).toBe(output))
})

describe('lines', () => {
  it('cycles headings', () => {
    expect(run('ti|tle', cycleHeading)).toBe('# ti|tle')
    expect(run('# ti|tle', cycleHeading)).toBe('## ti|tle')
    expect(run('### ti|tle', cycleHeading)).toBe('ti|tle')
  })
  it('toggles lists and tasks', () => {
    expect(run('|a\nb|', toggleList)).toBe('- |a\n- b|')
    expect(run('- |a\n- b|', toggleList)).toBe('|a\nb|')
    expect(run('- a|', toggleList, true)).toBe('- [ ] a|')
    expect(run('- [x] a|', toggleList)).toBe('- a|')
    expect(run('  - [ ] a|', toggleList, true)).toBe('  a|')
  })
  it('inserts a link', () => expect(run('|site|', insertLink)).toBe('[site](|url|)'))
})
