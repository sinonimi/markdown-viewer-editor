import { describe, expect, it } from 'vitest'
import katex from 'katex'
import hljs from 'highlight.js/lib/common'
import { TASK_MARK, localImageUrl, renderBlock, setHighlighter, setMath, slugify, splitBlocks } from '../../src/renderer/markdown.js'
import { toggleTaskChange } from '../../src/renderer/tasks.js'

setMath(katex)
setHighlighter(hljs)

const whole = (text) => renderBlock({ raw: text, type: 'any' }, splitBlocks(text).links)
const byBlock = (text) => {
  const { blocks, links } = splitBlocks(text)
  return blocks.map((b) => renderBlock(b, links)).join('')
}
const squash = (html) => html.replace(/\s*\n\s*/g, '')
const boxes = (html) => html.split(`data-task="${TASK_MARK}"`).length - 1

// Small repeatable random generator, so a failure can be reproduced from its seed.
const random = (seed) => () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff)

const PIECES = [
  '# Heading *one*', 'Setext\n===', 'Plain text with **bold**, `code` and [a link][ref].', 'line one\nline two',
  '- [ ] todo\n- [x] done', '- [ ] a\n\n- [X] b', '1. [ ] one\n2. [x] two\n   - [ ] nested', '- item\n  - [ ] deep\n\n    text',
  '> quote\n> - [ ] quoted task', '> [!NOTE]\n> Be **careful**\n> - [ ] in alert', '```\n- [ ] not a task\n```', '    - [ ] indented code',
  '~~~js\nconst a = "$1"\n~~~', '| a | b |\n|---|:-:|\n| 1 | `x` |', '---', '$$\nx^2 + y^2\n$$', 'Inline $a_1$ and $b_1$.',
  '<details>\n<summary>More</summary>\n\n**inside**\n\n- [ ] in details\n\n</details>', '<div align="center">\n\ncentred\n\n</div>', '<br>',
  '<!-- comment -->', '[ref]: https://example.com "Title"', 'Note[^1] here', '[^1]: The note\n    continues', '- [ ]', '* [ ] star\n+ [ ] plus',
  'para\n- [ ] straight after', '\\- [ ] escaped', '- [ ] `code` task\n  second line', '- [ ]no space', '<p>open paragraph', '-   [ ] wide\n\n\n- [x] gap'
]

describe('block rendering', () => {
  it('keeps every character and knows where each block is', () => {
    const next = random(7)
    for (let i = 0; i < 300; i++) {
      const text = Array.from({ length: 1 + Math.floor(next() * 7) }, () => PIECES[Math.floor(next() * PIECES.length)]).join(next() < 0.8 ? '\n\n' : '\n')
      for (const b of splitBlocks(text).blocks) {
        expect(text.slice(b.offset, b.offset + b.raw.length)).toBe(b.raw)
        expect(text.slice(0, b.offset).split('\n').length).toBe(b.line)
      }
    }
  })

  it('gives the same page as rendering the whole document', () => {
    const next = random(42)
    for (let i = 0; i < 400; i++) {
      const text = Array.from({ length: 1 + Math.floor(next() * 7) }, () => PIECES[Math.floor(next() * PIECES.length)]).join(next() < 0.8 ? '\n\n' : '\n')
      expect(squash(byBlock(text)), JSON.stringify(text)).toBe(squash(whole(text)))
    }
  })
})

describe('tasks', () => {
  const toggle = (text, blockIndex, index) => {
    const { blocks, links } = splitBlocks(text)
    const block = blocks[blockIndex]
    const change = toggleTaskChange(text, block, index, boxes(renderBlock(block, links)))
    return change && text.slice(0, change.from) + change.insert + text.slice(change.to)
  }

  it('ticks and unticks the right one', () => {
    const text = 'Intro\n\n- [ ] a\n- [x] b\n  - [ ] c\n'
    expect(toggle(text, 1, 0)).toBe('Intro\n\n- [x] a\n- [x] b\n  - [ ] c\n')
    expect(toggle(text, 1, 1)).toBe('Intro\n\n- [ ] a\n- [ ] b\n  - [ ] c\n')
    expect(toggle(text, 1, 2)).toBe('Intro\n\n- [ ] a\n- [x] b\n  - [x] c\n')
  })

  it('ignores task-like text in code', () => {
    const text = '- [ ] real\n\n  ```\n  - [ ] fake\n  ```\n- [ ] second'
    expect(toggle(text, 0, 1)).toBe(text.replace('- [ ] second', '- [x] second'))
  })

  it('only ever changes the box that was clicked, or nothing', () => {
    const next = random(99)
    let changed = 0
    let refused = 0
    for (let i = 0; i < 400; i++) {
      const text = Array.from({ length: 1 + Math.floor(next() * 6) }, () => PIECES[Math.floor(next() * PIECES.length)]).join(next() < 0.8 ? '\n\n' : '\n')
      const { blocks, links } = splitBlocks(text)
      const state = (t) => {
        const parsed = splitBlocks(t)
        const html = parsed.blocks.map((b) => renderBlock(b, parsed.links)).join('')
        return [...html.matchAll(new RegExp(`data-task="${TASK_MARK}"( checked)?`, 'g'))].map((m) => Boolean(m[1]))
      }
      const before = state(text)
      let position = 0
      blocks.forEach((block) => {
        const count = boxes(renderBlock(block, links))
        for (let k = 0; k < count; k++, position++) {
          const change = toggleTaskChange(text, block, k, count)
          if (!change) { refused++; continue }
          changed++
          const after = state(text.slice(0, change.from) + change.insert + text.slice(change.to))
          const expected = before.map((v, n) => (n === position ? !v : v))
          expect(after, `${JSON.stringify(text)} box ${position}`).toEqual(expected)
        }
      })
    }
    console.log(`task toggles checked: ${changed}, refused as uncertain: ${refused}`)
    expect(changed).toBeGreaterThan(200)
    expect(refused / (changed + refused)).toBeLessThan(0.1)
  })
})

describe('Markdown features', () => {
  const html = (text) => byBlock(text)
  it('renders maths but leaves prices alone', () => {
    for (const t of ['$x^2$', '$ x $', '$$x$$', '$$\nx\n$$', 'a $x$, b']) expect(html(t), t).toContain('class="katex')
    for (const t of ['costs $5 and $10', '\\$x\\$', '`$x$`', 'only $5']) expect(html(t), t).not.toContain('class="katex')
  })
  it('renders alerts, footnotes, front matter and code colours', () => {
    expect(html('> [!WARNING]\n> Hot **stuff**')).toMatch(/alert-warning.*Warning.*<strong>stuff/s)
    expect(html('> normal')).toContain('<blockquote>')
    expect(html('a[^n]\n\n[^n]: note')).toBe('<p>a<sup data-footnote="n">[^n]</sup></p>\n')
    expect(splitBlocks('a[^n]\n\n[^n]: one\n    two\n\nend').footnotes.get('n')).toBe('one\ntwo')
    expect(html('---\ntitle: x\n---\n\n# Hi')).toMatch(/front-matter.*title: x.*<h1>Hi/s)
    expect(html('---\n\ntext\n\n---')).not.toContain('front-matter')
    expect(html('```js\nconst a = 1\n```')).toContain('hljs-keyword')
    expect(html('```unknown\n<b>\n```')).toContain('&lt;b&gt;')
  })
  it('makes heading ids', () => {
    expect(slugify('My Title!')).toBe('my-title')
    expect(slugify('Perché è così?')).toBe('perché-è-così')
  })
  it('finds local images', () => {
    const p = (u) => u && new URL(u).searchParams.get('p')
    expect(p(localImageUrl('img/a b.png', '/home/me/My #1 docs/x.md'))).toBe('/home/me/My #1 docs/img/a b.png')
    expect(p(localImageUrl('../a%20b.png', '/home/me/docs/x.md'))).toBe('/home/me/a b.png')
    expect(p(localImageUrl('/abs/a.png', null))).toBe('/abs/a.png')
    expect(localImageUrl('a.png', null)).toBe(null)
    expect(localImageUrl('https://x.y/a.png', '/a/b.md')).toBe(null)
  })
})
