import { SHOTS, equal, file, launch, sleep } from './harness.mjs'
import { join } from 'path'
import { SAMPLE } from './layout.mjs'

// Every width down to the smallest window, at several zoom levels and with everything open.
export default async function () {
  const files = ['a-rather-long-file-name-for-a-tab.md', 'second.md', 'third.md'].map((n) => file(n, SAMPLE))
  const t = await launch({ files })
  const { page } = t
  try {
    await t.menu('find')
    const bad = []
    for (const zoom of [1, 1.25, 1.5, 2, 3]) {
      await page.evaluate((z) => window.api.zoom.set(z), zoom)
      for (const width of [800, 700, 640, 600, 560, 520, 480]) {
        await t.size(width)
        const found = await page.evaluate(() => {
          const W = innerWidth
          const out = []
          for (const e of document.querySelectorAll('#app, #toolbar, #toolbar button, #toolbar select, #tabbar, #tabbar > button, #panes, .pane, .cm-search > *, #statusbar, #statusbar > *')) {
            if (!e.getClientRects().length) continue
            const r = e.getBoundingClientRect()
            if (r.right > W + 1 || r.left < -1) out.push(`${e.id || e.name || e.title || e.className || e.tagName}:${Math.round(r.right)}`)
          }
          return { W, out }
        })
        const real = await t.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].getContentSize()[0])
        if (found.out.length || Math.abs(found.W * zoom - real) > 3) bad.push({ zoom, width, real, ...found })
      }
      await page.screenshot({ path: join(SHOTS, `narrow-zoom-${zoom}.png`) })
    }
    equal(bad, [], 'nothing is cut off in narrow windows at any zoom')

    // The divider, dragged with the mouse to both of its limits
    await page.evaluate(() => window.api.zoom.set(1))
    const squeezed = []
    for (const width of [1080, 640, 480]) {
      await t.size(width)
      for (const target of [0, width]) {
        const box = await page.locator('#divider').boundingBox()
        await page.mouse.move(box.x, 500)
        await page.mouse.down()
        await page.mouse.move(target, 500, { steps: 6 })
        await page.mouse.up()
        await sleep(350)
        const found = await page.evaluate(() => {
          const out = []
          for (const pane of document.querySelectorAll('.pane')) {
            const edge = pane.getBoundingClientRect()
            if (edge.right > innerWidth + 1) out.push(`${pane.id} leaves the window`)
            // Tables, code and formulas scroll inside their own box, so they are not counted.
            for (const e of pane.querySelectorAll('.md-block > *, li, .cm-line, .cm-search > *')) {
              const r = e.getBoundingClientRect()
              const scrolls = getComputedStyle(e).overflowX === 'auto' || e.closest('.code-wrap, .table-wrap')
              if (r.width && !scrolls && (r.right > edge.right + 1 || e.scrollWidth > e.clientWidth + 2) && getComputedStyle(e).display !== 'inline') out.push(`${pane.id} ${Math.round(edge.width)}px: ${(e.name || e.textContent).slice(0, 18)}`)
            }
          }
          return [...new Set(out)].slice(0, 6)
        })
        if (found.length) squeezed.push({ width, side: target ? 'right' : 'left', found })
        await page.screenshot({ path: join(SHOTS, `divider-${width}-${target ? 'right' : 'left'}.png`) })
      }
    }
    equal(squeezed, [], 'nothing is cut off with the divider at either limit')
  } finally {
    await t.close()
  }
}
