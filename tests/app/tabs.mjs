import { equal, file, launch, ok, sleep, until } from './harness.mjs'
import { readFileSync } from 'fs'

export default async function () {
  const a = file('a.md', '# File A\n')
  const b = file('b.md', '# File B\n')
  const t = await launch({ files: [a] })
  const { page } = t
  try {
    equal(await t.tabs(), ['a.md'], 'an opened file replaces the welcome page')
    await t.typeAtEnd('text in A')
    await t.openLater(b)
    await until(async () => (await t.active()) === 'b.md', 'b.md to open')
    equal(await t.tabs(), ['*a.md', 'b.md'], 'a second file opens in a new tab, and unsaved tabs are marked')
    await page.focus('.cm-content')
    for (let i = 0; i < 5; i++) await page.keyboard.press('Control+z')
    equal(await t.text(), '# File B\n', 'undo in B cannot bring back text from A')

    await t.menu('next-tab', 1)
    await until(async () => (await t.active()) === 'a.md', 'switch to a.md')
    ok((await t.text()).includes('text in A'), 'A still has its text')
    ok(await until(() => page.evaluate(() => document.getElementById('preview').textContent.includes('text in A')), 'preview of A'), 'the preview follows the tab')
    await page.keyboard.press('Control+z')
    equal(await t.text(), '# File A\n', 'A kept its own undo history')
    equal(await t.tabs(), ['a.md', 'b.md'], 'undoing everything removes the unsaved mark')

    await t.typeAtEnd('more')
    await t.answer('Cancel', 'Save')
    await t.menu('close-tab')
    await until(async () => (await t.asked()).length === 1, 'question')
    equal(await t.tabs(), ['*a.md', 'b.md'], 'Cancel keeps the tab open')
    await t.menu('close-tab')
    await until(async () => (await t.tabs()).length === 1, 'tab to close')
    equal(readFileSync(a, 'utf-8'), '# File A\nmore', 'Save writes the file, then closes the tab')

    await t.openLater(b)
    await sleep(300)
    equal(await t.tabs(), ['b.md'], 'opening a file twice does not make two tabs')
    await t.menu('new')
    await until(async () => (await t.active()) === 'Untitled', 'new tab')
    await t.typeAtEnd('draft')
    await t.answer('Discard')
    await page.click('.tab[aria-selected=true] .tab-close')
    await until(async () => (await t.active()) === 'b.md', 'tab to close')
    await t.menu('close-tab')
    await until(async () => (await t.active()) === 'Untitled', 'empty tab')
    ok(true, 'closing the last tab leaves an empty one')

    await page.click('#recent-files')
    const recent = await page.evaluate(() => [...document.querySelectorAll('#recent-menu span')].map((x) => x.textContent))
    equal(recent.slice().sort(), ['a.md', 'b.md'], 'recent files are listed')
    await page.click('#recent-menu button:has-text("a.md")')
    await until(async () => (await t.active()) === 'a.md', 'recent file')
    ok(true, 'a recent file can be opened')
    equal(t.errors, [], 'no errors in the console')
  } finally {
    await t.close()
  }
}
