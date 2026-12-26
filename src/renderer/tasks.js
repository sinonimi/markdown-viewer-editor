import { markdownLanguage } from '@codemirror/lang-markdown'

/** Offsets of every "[ ]" / "[x]" task marker in a piece of Markdown, in document order. */
export function taskOffsets(source) {
  const offsets = []
  markdownLanguage.parser.parse(source).iterate({
    enter: (node) => {
      if (node.name === 'TaskMarker') offsets.push(node.from)
    }
  })
  return offsets
}

/**
 * The change that ticks or unticks task number `index` of a block, or null when it can't be
 * located with certainty. `count` is the number of checkboxes the preview shows for the block:
 * if the two parsers disagree, changing nothing is better than changing the wrong line.
 */
export function toggleTaskChange(text, block, index, count) {
  const offsets = taskOffsets(block.raw)
  if (offsets.length !== count || !(index in offsets)) return null
  const from = block.offset + offsets[index]
  const marker = text.slice(from, from + 3)
  if (!/^\[[ xX]\]$/.test(marker)) return null
  return { from: from + 1, to: from + 2, insert: marker[1] === ' ' ? 'x' : ' ' }
}
