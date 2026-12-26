import { join } from 'path'
import { SHOTS, equal, file, launch, ok, sleep, until } from './harness.mjs'

// Text and code of very different heights, so matching by percentage would fail.
const DOC = Array.from({ length: 60 }, (_, i) =>
  `## Part ${i + 1}\n\n${i % 3 ? 'Short.' : 'A much longer paragraph. '.repeat(30)}\n\n${i % 4 ? '' : '```\n' + 'code\n'.repeat(12) + '```\n'}`
).join('\n')

export default async function () {
  const t = await launch({ files: [file('sync.md', DOC)] })
  const { page } = t
  const part = (selector, pane) => page.evaluate(([s, p]) => {
    const top = document.querySelector(p).getBoundingClientRect().top
    const seen = [...document.querySelectorAll(s)].filter((e) => /Part \d+/.test(e.textContent) && e.getBoundingClientRect().bottom > top)
    return seen.length ? Number(/Part (\d+)/.exec(seen[0].textContent)[1]) : null
  }, [selector, pane])
  const both = async () => [await part('.cm-line', '.cm-scroller'), await part('#preview h2', '#preview-pane')]
  try {
    await sleep(400)
    const seen = []
    await page.hover('#editor-pane')
    for (let i = 0; i < 4; i++) {
      await page.mouse.wheel(0, 1300)
      await sleep(350)
      seen.push(await both())
    }
    ok(seen.every(([a, b]) => Math.abs(a - b) <= 1) && seen.at(-1)[0] > 10, 'the preview follows the editor', seen)
    const back = []
    await page.hover('#preview-pane')
    for (let i = 0; i < 4; i++) {
      await page.mouse.wheel(0, i < 2 ? 1500 : -900)
      await sleep(350)
      back.push(await both())
    }
    ok(back.every(([a, b]) => Math.abs(a - b) <= 1), 'the editor follows the preview', back)

    await page.click('#status-sync')
    const [editorBefore] = await both()
    await page.hover('#preview-pane')
    await page.mouse.wheel(0, 3000)
    await sleep(350)
    equal((await both())[0], editorBefore, 'with sync off, each side scrolls alone')
    await page.click('#sync-to-editor')
    await sleep(300)
    const [a, b] = await both()
    ok(Math.abs(a - b) <= 1, 'the arrow buttons still sync by hand', [a, b])
    await page.click('#status-sync')

    // Changing layout keeps the place, including after scrolling with only one pane visible
    await page.hover('#editor-pane')
    await page.mouse.wheel(0, -20000)
    await sleep(300)
    await t.menu('mode', 'preview')
    await sleep(400)
    await page.hover('#preview-pane')
    await page.mouse.wheel(0, 6000)
    await sleep(350)
    const alone = await part('#preview h2', '#preview-pane')
    await t.menu('mode', 'split')
    await sleep(700)
    const after = await both()
    ok(alone > 5 && after.every((n) => Math.abs(n - alone) <= 1), 'changing the layout keeps the place in both panes', [alone, after])

    // Find and replace
    await page.focus('.cm-content')
    await page.keyboard.press('Control+f')
    await page.keyboard.type('Part 42')
    await page.keyboard.press('Enter')
    ok(await until(() => page.evaluate(() => document.querySelector('.cm-searchMatch-selected')?.textContent === 'Part 42'), 'match'), 'find jumps to the match')
    await page.click('.cm-search [name=replace]')
    await page.keyboard.type('Chapter 42')
    await page.screenshot({ path: join(SHOTS, 'find.png') })
    await page.click('.cm-search [name=replaceAll]')
    ok(await until(() => page.evaluate(() => document.getElementById('preview').textContent.includes('Chapter 42')), 'replace'), 'replace all works and updates the preview')
    await page.keyboard.press('Escape')
    equal(t.errors, [], 'no errors in the console')
  } finally {
    await t.close()
  }
}
