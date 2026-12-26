// Markdown → HTML, one top-level block at a time. No DOM here: preview.js sanitizes the HTML
// and only touches the blocks that changed.
import { Lexer, Marked, Parser } from 'marked'

// Marks the checkboxes we generate, so raw <input> tags in a document can't pass as tasks.
export const TASK_MARK = `t${Math.random().toString(36).slice(2)}`

const escapeHtml = (s) =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

// KaTeX and highlight.js are large, so they are loaded only when a document needs them.
let katex = null
let hljs = null
export const needsMath = (text) => !katex && text.includes('$')
export const needsHighlight = (text) => !hljs && /^ {0,3}(?:`{3}|~{3})/m.test(text)
export const setMath = (lib) => (katex = lib)
export const setHighlighter = (lib) => (hljs = lib)

const MAX_HIGHLIGHT = 30000
let currentLinks = Object.create(null)

function mathHtml(tex, displayMode) {
  if (katex) return katex.renderToString(tex, { displayMode, throwOnError: false, output: 'html' })
  const mark = displayMode ? '$$' : '$'
  return `<span class="math-pending">${escapeHtml(mark + tex + mark)}</span>`
}

const math = (name, level, extra) => ({
  name,
  level,
  renderer: (token) => (level === 'block' ? `<p>${mathHtml(token.text, token.display)}</p>\n` : mathHtml(token.text, token.display)),
  ...extra
})

const ALERTS = { note: 'Note', tip: 'Tip', important: 'Important', warning: 'Warning', caution: 'Caution' }

const md = new Marked({ gfm: true, breaks: true })
md.use({
  extensions: [
    math('mathBlock', 'block', {
      tokenizer(src) {
        const m = /^ {0,3}\$\$((?:\\[\s\S]|[^\\])+?)\$\$[ \t]*(?:\n|$)/.exec(src) || /^\$\n([^$]+?)\n\$[ \t]*(?:\n|$)/.exec(src)
        if (m && m[1].trim()) return { type: 'mathBlock', raw: m[0], text: m[1].trim(), display: m[0].trimStart().startsWith('$$') }
      }
    }),
    math('mathInline', 'inline', {
      start: (src) => {
        const i = src.indexOf('$')
        return i < 0 ? undefined : i
      },
      tokenizer(src) {
        let m = /^\$\$((?:\\[\s\S]|[^\\$])+?)\$\$/.exec(src)
        if (m && m[1].trim()) return { type: 'mathInline', raw: m[0], text: m[1].trim(), display: true }
        // "$x$" and "$ x $" are formulas. "$5 and $10" is money: a space on one side only, or a
        // digit straight after the closing sign.
        m = /^\$((?:\\[^\n]|[^\\$\n])+?)\$(?!\d)/.exec(src)
        if (m && m[1].trim() && /^\s/.test(m[1]) === /\s$/.test(m[1])) {
          return { type: 'mathInline', raw: m[0], text: m[1].trim(), display: false }
        }
      }
    }),
    {
      name: 'footnoteDef',
      level: 'block',
      tokenizer(src) {
        const m = /^\[\^([^\]\s]+)\]:[ \t]*([^\n]*(?:\n(?!\[\^|[ \t]*(?:\n|$))[^\n]+|(?:\n[ \t]*)+\n(?: {2,}|\t)[^\n]+)*)(?:\n|$)/.exec(src)
        if (m) return { type: 'footnoteDef', raw: m[0], id: m[1], text: m[2].replace(/\n(?: {1,4}|\t)/g, '\n') }
      },
      renderer: () => '' // shown together at the end of the document
    },
    {
      name: 'footnoteRef',
      level: 'inline',
      start: (src) => {
        const i = src.indexOf('[^')
        return i < 0 ? undefined : i
      },
      tokenizer(src) {
        const m = /^\[\^([^\]\s]+)\]/.exec(src)
        if (m) return { type: 'footnoteRef', raw: m[0], id: m[1] }
      },
      renderer: (token) => `<sup data-footnote="${escapeHtml(token.id)}">${escapeHtml(token.raw)}</sup>`
    }
  ],
  renderer: {
    checkbox: ({ checked }) => `<input type="checkbox" data-task="${TASK_MARK}"${checked ? ' checked' : ''}> `,
    code({ text, lang }) {
      const name = (lang || '').match(/^[^\s{,]*/)[0].toLowerCase()
      const code = `${text.replace(/\n$/, '')}\n`
      const known = hljs && name && code.length <= MAX_HIGHLIGHT && hljs.getLanguage(name)
      const body = known ? hljs.highlight(code, { language: name, ignoreIllegals: true }).value : escapeHtml(code)
      return `<pre><code${name ? ` class="language-${escapeHtml(name)}"` : ''}>${body}</code></pre>\n`
    },
    blockquote({ text }) {
      const m = /^\[!(note|tip|important|warning|caution)\][ \t]*(?:\n|$)/i.exec(text)
      if (!m) return false // use the standard rendering
      const kind = m[1].toLowerCase()
      return `<div class="alert alert-${kind}"><p class="alert-title">${ALERTS[kind]}</p>\n${toHtml(text.slice(m[0].length))}</div>\n`
    }
  }
})

function toHtml(source) {
  const lexer = new Lexer(md.defaults)
  lexer.tokens.links = currentLinks
  return Parser.parse(lexer.lex(source), md.defaults)
}

/** Render one block (or any piece of Markdown) using the document's link definitions. */
export function renderBlock({ raw, type }, links = Object.create(null)) {
  currentLinks = links
  if (type === 'frontMatter') {
    const body = raw.replace(/^---[ \t]*\n/, '').replace(/\n(?:---|\.\.\.)[ \t]*\n?$/, '')
    return `<details class="front-matter"><summary>Document properties</summary><pre><code>${escapeHtml(body)}\n</code></pre></details>`
  }
  return toHtml(raw)
}

const FRONT_MATTER = /^---[ \t]*\n(?=[\w"'-][^\n]*:|#)[\s\S]*?\n(?:---|\.\.\.)[ \t]*(?:\n|$)/
const VOID_TAG = /^(?:area|base|br|col|embed|hr|img|input|link|meta|source|track|wbr)$/i

// Follow which HTML tags are still open after `html`, e.g. <details> … Markdown … </details>.
function trackTags(html, open) {
  const text = html.replace(/<!--[\s\S]*?(?:-->|$)/g, '')
  for (const m of text.matchAll(/<(\/?)([a-z][\w-]*)(?:"[^"]*"|'[^']*'|[^'">])*?(\/?)>/gi)) {
    const tag = m[2].toLowerCase()
    if (VOID_TAG.test(tag) || (m[3] && !m[1])) continue
    if (!m[1]) open.push(tag)
    else if (open.includes(tag)) open.length = open.lastIndexOf(tag)
  }
}

const countLines = (s) => {
  let n = 0
  for (let i = s.indexOf('\n'); i >= 0; i = s.indexOf('\n', i + 1)) n++
  return n
}

/**
 * Split a document into top-level blocks. Each has its source text, its position, and the lines
 * it covers (`lines` includes the blank lines after it). Blocks between an opening and a closing
 * HTML tag stay together, so that rendering them separately gives the same page.
 */
export function splitBlocks(text) {
  const blocks = []
  const footnotes = new Map()
  let offset = 0
  let line = 1

  const front = FRONT_MATTER.exec(text)
  if (front) {
    blocks.push({ type: 'frontMatter', raw: front[0], offset: 0, line: 1, lines: 0 })
    offset = front[0].length
    line += countLines(front[0])
  }

  const lexer = new Lexer(md.defaults)
  lexer.blockTokens(text.slice(offset), lexer.tokens)

  const open = []
  for (const token of lexer.tokens) {
    if (token.type === 'footnoteDef' && !footnotes.has(token.id)) footnotes.set(token.id, token.text)
    const last = blocks[blocks.length - 1]
    if (open.length && last) last.raw += token.raw
    else if (token.type !== 'space') blocks.push({ type: token.type, raw: token.raw, offset, line, lines: 0 })
    if (token.type === 'html') trackTags(token.raw, open)
    offset += token.raw.length
    line += countLines(token.raw)
  }
  const total = countLines(text) + 1
  blocks.forEach((block, i) => {
    block.lines = Math.max(1, (blocks[i + 1]?.line ?? total + 1) - block.line)
  })
  return { blocks, footnotes, links: lexer.tokens.links }
}

/** GitHub-style heading id: "My Title!" → "my-title". */
export const slugify = (text) =>
  text.trim().toLowerCase().replace(/[^\p{L}\p{M}\p{N}\p{Pc}\- ]/gu, '').replace(/ /g, '-')

/** Address for a local image named in a document, or null if it is remote or can't be found. */
export function localImageUrl(src, documentPath) {
  if (/^(?:https?|data|blob|mdimg):/i.test(src) || src.startsWith('//')) return null
  if (!documentPath && !src.startsWith('/') && !/^file:/i.test(src)) return null
  try {
    const base = `file://${(documentPath || '/').split('/').map(encodeURIComponent).join('/')}`
    const url = new URL(src, base)
    if (url.protocol !== 'file:') return null
    return `mdimg://file/?p=${encodeURIComponent(decodeURIComponent(url.pathname))}`
  } catch {
    return null
  }
}
