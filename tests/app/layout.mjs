import { SHOTS, equal, file, launch, ok, sleep } from './harness.mjs'
import { join } from 'path'

export const SAMPLE = `# Sample document

Some **bold** text, a [link](https://example.com) and \`code\`.

- [ ] first task
- [x] second task
  - [ ] nested task

- [ ] loose task

> [!NOTE]
> An alert box

| Name | Description | Price | Quantity | Supplier | Notes about it |
|---|---|---|---|---|---|
| Alpha | A long description of the product | 10 | 5 | Somebody | nothing |

\`\`\`js
const answer = 42 // comment
\`\`\`

Maths $e^{i\\pi} + 1 = 0$ and a footnote[^1].

[^1]: The note.

${Array.from({ length: 80 }, (_, i) => `## Section ${i + 1}\n\nParagraph ${i + 1} with enough words in it to wrap onto a second line when the pane is narrow.\n`).join('\n')}`

export default async function () {
  const t = await launch({ files: [file('sample.md', SAMPLE)] })
  const { page } = t
  try {
    const measure = () => page.evaluate(() => {
      const W = innerWidth
      const visible = (e) => e.getClientRects().length > 0
      const inside = (e) => {
        const r = e.getBoundingClientRect()
        return r.left >= -1 && r.right <= W + 1
      }
      const controls = [...document.querySelectorAll('#toolbar > button, #toolbar button, #toolbar select, #tabbar > button, #statusbar button')].filter(visible)
      const px = (s) => parseFloat(getComputedStyle(document.querySelector(s)).fontSize)
      return {
        W,
        cut: controls.filter((e) => !inside(e)).map((e) => e.id || e.title),
        panes: ['#editor-pane', '#preview-pane', '#statusbar', '#toolbar'].map((s) => document.querySelector(s)).filter(visible).every(inside),
        overflow: document.getElementById('preview-pane').scrollWidth - document.getElementById('preview-pane').clientWidth,
        editor: px('.cm-editor'), preview: px('#preview')
      }
    })
    const problems = []
    const sizes = {}
    for (const mode of ['split', 'focus', 'preview']) {
      await t.menu('mode', mode)
      for (const width of [480, 541, 640, 681, 900, 1080, 1182, 1500]) {
        await t.size(width)
        const m = await measure()
        if (mode === 'split') sizes[width] = [m.editor, m.preview]
        if (m.cut.length || !m.panes || (mode !== 'focus' && m.overflow > 0)) problems.push({ mode, width, ...m })
      }
    }
    equal(problems, [], 'nothing is cut off at 8 widths in all 3 layouts')
    await t.menu('mode', 'split')
    await t.size(1080)
    const zoomed = []
    for (const zoom of [0.5, 0.8, 1.25, 1.5, 2]) {
      await page.evaluate((z) => window.api.zoom.set(z), zoom)
      await sleep(250)
      const m = await measure()
      if (m.cut.length || !m.panes || m.overflow > 0) zoomed.push({ zoom, ...m })
    }
    await page.evaluate(() => window.api.zoom.set(1))
    equal(zoomed, [], 'nothing is cut off from 50% to 200% zoom')
    console.log('       split text sizes (editor, preview):', JSON.stringify(sizes))
    const editorSizes = Object.values(sizes).map((s) => s[0])
    ok(editorSizes.every((s, i) => i === 0 || s >= editorSizes[i - 1]) && new Set(editorSizes.slice(2)).size === 6, 'text grows with the window at every step from 640px', editorSizes)
    ok(Math.min(...editorSizes) >= 13, 'text is never smaller than 13px', editorSizes)

    // Reading position
    await t.size(1080)
    await page.hover('#editor-pane')
    await page.mouse.wheel(0, 2600)
    await sleep(400)
    const topLine = () => page.evaluate(() => {
      const top = document.querySelector('.cm-scroller').getBoundingClientRect().top
      return [...document.querySelectorAll('.cm-line')].find((l) => l.getBoundingClientRect().bottom > top + 2).textContent.slice(0, 24)
    })
    const topBlock = () => page.evaluate(() => {
      const top = document.getElementById('preview-pane').getBoundingClientRect().top
      return [...document.querySelectorAll('.md-block > *')].find((l) => l.getBoundingClientRect().bottom > top + 2).textContent.slice(0, 24)
    })
    const before = [await topLine(), await topBlock()]
    const places = []
    for (const width of [640, 1400, 520, 1080]) {
      await t.size(width)
      await sleep(150)
      places.push([await topLine(), await topBlock()])
    }
    equal(places, places.map(() => before), 'the same text stays at the top while resizing')

    // Divider, text size, folded menus
    const divider = await page.locator('#divider').boundingBox()
    await page.mouse.move(divider.x, 500)
    await page.mouse.down()
    await page.mouse.move(divider.x - 200, 500, { steps: 4 })
    await page.mouse.up()
    const width = await page.evaluate(() => document.getElementById('editor-pane').clientWidth)
    ok(Math.abs(width - (divider.x - 200)) < 6, 'the divider can be dragged', width)
    await page.dblclick('#divider', { position: { x: 0, y: 300 } })
    const old = (await measure()).preview
    await page.click('#settings-toggle')
    await page.click('#text-larger')
    ok((await measure()).preview > old, 'the text size setting works')
    await page.click('#text-size')
    await page.keyboard.press('Escape')
    await t.size(500)
    await page.click('#format-toggle')
    ok(await page.isVisible('[data-cmd=bold]'), 'formatting stays reachable in a narrow window')
    await page.click('#settings-toggle')
    ok((await page.isVisible('#editor-font')) && !(await page.isVisible('[data-cmd=bold]')), 'settings stay reachable, one menu at a time')
    await page.screenshot({ path: join(SHOTS, 'narrow-menu.png') })
    await page.keyboard.press('Escape')

    // Pictures for a look by eye
    await page.hover('#editor-pane')
    await page.mouse.wheel(0, -9000)
    await sleep(300)
    for (const w of [640, 1080]) {
      await t.size(w)
      await page.screenshot({ path: join(SHOTS, `w${w}.png`) })
    }
    await t.menu('toggle-theme')
    await sleep(250)
    await page.screenshot({ path: join(SHOTS, 'w1080-dark.png') })
    equal(t.errors, [], 'no errors in the console')
  } finally {
    await t.close()
  }
}
