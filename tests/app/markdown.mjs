import { SHOTS, equal, file, launch, ok, sleep, until } from './harness.mjs'
import { join } from 'path'

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64')
const DOC = `---
title: Test
---

# Top

- [ ] one
- [x] two

  - [ ] nested

Text

- [ ] loose

[jump](#far-away) · [site](https://example.com/page) · [other](sub/other.md#x) · [bad](file:///etc/passwd)

![local](img/pic%201.png) ![up](./img/../img/pic%201.png)

> [!WARNING]
> Careful

Note[^a] and again[^b], missing[^zzz].

[^a]: First *note*
[^b]: Second

\`\`\`js
const a = 1
\`\`\`

$$
\\int_0^1 x\\,dx
$$

It costs $5 and $10.

<details><summary>More</summary>

Hidden **bold**

</details>

<img src=x onerror="window.hacked = 1"><script>window.hacked = 1</script><style>#toolbar { display: none }</style>
<a href="javascript:window.hacked=1">js</a> <input type="checkbox">

${'filler\n\n'.repeat(60)}

## Far away
`

export default async function () {
  file('img/pic 1.png', PNG)
  file('sub/other.md', '# Other\n')
  const t = await launch({ files: [file('md.md', DOC)] })
  const { page } = t
  const line = (n) => page.evaluate((i) => document.querySelectorAll('.cm-line')[i].textContent, n - 1)
  const box = (n) => page.locator('#preview input[data-task]').nth(n)
  try {
    await until(() => page.evaluate(() => document.querySelector('.katex') && document.querySelector('.hljs-keyword')), 'maths and code colours')
    ok(true, 'maths and code colours load')
    await page.screenshot({ path: join(SHOTS, 'markdown.png') })

    await box(0).click()
    equal(await line(7), '- [x] one', 'clicking a checkbox changes the text')
    ok(await box(0).isChecked(), 'and the box shows it')
    await box(2).click()
    equal(await line(10), '  - [x] nested', 'nested checkboxes work')
    await box(3).click()
    equal(await line(14), '- [x] loose', 'checkboxes in spaced lists work')
    await page.focus('.cm-content')
    await page.keyboard.press('Control+z')
    ok(!(await until(async () => (await box(3).isChecked()) === false, 'undo')) === false, 'undo unticks it again')
    equal(await page.evaluate(() => getComputedStyle(document.querySelector('.task-item')).listStyleType), 'none', 'no bullet beside a checkbox')

    const facts = await page.evaluate(() => {
      const p = document.getElementById('preview')
      return {
        front: p.querySelector('.front-matter pre').textContent.trim(),
        alert: p.querySelector('.alert-warning .alert-title')?.textContent,
        refs: [...p.querySelectorAll('sup[data-footnote]')].map((x) => x.textContent),
        notes: [...p.querySelectorAll('.footnotes li')].map((x) => x.textContent.trim()),
        price: p.textContent.includes('It costs $5 and $10.'),
        details: p.querySelector('details:not(.front-matter) strong')?.textContent,
        rawBox: p.querySelector('input:not([data-task])').disabled,
        script: Boolean(p.querySelector('script, style, [onerror], a[href^="javascript"]')),
        toolbar: getComputedStyle(document.getElementById('toolbar')).display
      }
    })
    equal(facts, {
      front: 'title: Test', alert: 'Warning', refs: ['1', '2', '[^zzz]'], notes: ['First note ↩', 'Second ↩'], price: true,
      details: 'bold', rawBox: true, script: false, toolbar: 'flex'
    }, 'front matter, alerts, footnotes, prices, HTML blocks; unsafe HTML removed')
    equal(await page.evaluate(() => window.hacked), undefined, 'no script from the document ran')

    await page.evaluate(() => document.querySelector('#preview img').scrollIntoView())
    ok(await until(() => page.evaluate(() => [...document.querySelectorAll('#preview img')].slice(0, 2).every((i) => i.naturalWidth === 1)), 'local images'), 'local images load')

    await page.click('#preview a:has-text("site")')
    await until(async () => (await t.external()).join() === 'https://example.com/page', 'external link')
    ok(true, 'web links go to the default browser')
    await page.click('#preview a:has-text("jump")')
    ok(await until(() => page.evaluate(() => {
      const r = [...document.querySelectorAll('#preview h2')].find((h) => h.textContent === 'Far away').getBoundingClientRect()
      return r.top > 0 && r.top < innerHeight
    }), 'heading link'), 'heading links jump to the heading')

    // A stand-in clipboard: tests must not overwrite what the user has copied.
    await page.evaluate(() => Object.defineProperty(navigator, 'clipboard', { value: { writeText: async (x) => void (window.copied = x) } }))
    await page.locator('#preview .code-wrap', { hasText: 'const a = 1' }).hover()
    await page.locator('#preview .code-wrap', { hasText: 'const a = 1' }).locator('.copy-btn').click()
    equal(await page.evaluate(() => window.copied), 'const a = 1', 'the copy button copies the code')

    // Typing only redraws what changed
    await page.evaluate(() => { document.querySelectorAll('.md-block').forEach((b) => (b.seen = true)) })
    await t.typeAtEnd('new words')
    await until(() => page.evaluate(() => document.getElementById('preview').textContent.includes('new words')), 'typing')
    const fresh = await page.evaluate(() => [...document.querySelectorAll('.md-block')].filter((b) => !b.seen).length)
    ok(fresh <= 2, 'typing redraws only the changed block', fresh)

    await page.click('#preview a:has-text("other")')
    await until(async () => (await t.active()) === 'other.md', 'linked file')
    ok(true, 'links to other Markdown files open in a tab')
    // Expected here: the hostile <img src=x onerror=…> above is refused twice.
    const unexpected = t.errors.filter((e) => !/Executing inline event handler|status of 403/.test(e))
    equal(unexpected, [], 'no errors in the console')
  } finally {
    await t.close()
  }
}
