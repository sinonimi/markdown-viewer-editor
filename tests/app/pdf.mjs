import { existsSync, readFileSync } from 'fs'
import { join } from 'path'
import { execFileSync } from 'child_process'
import { SHOTS, equal, file, launch, ok, until, work } from './harness.mjs'
import { SAMPLE } from './layout.mjs'

export default async function () {
  const t = await launch({ files: [file('report.md', SAMPLE)] })
  try {
    await t.menu('toggle-theme') // from light to dark, where the old border bug appeared
    const dark = await until(() => t.page.evaluate(() => document.documentElement.dataset.theme), 'theme')
    if (dark !== 'dark') await t.menu('toggle-theme')
    await t.menu('mode', 'focus')
    await t.typeAtEnd('UNSAVED')
    await t.menu('export-pdf')
    const pdf = join(work, 'report.pdf')
    await until(() => existsSync(pdf), 'PDF', 15000)
    ok(await until(async () => (await t.toasts()).some((x) => x.includes('without your unsaved changes')), 'message'), 'the PDF is written, and unsaved changes are mentioned')
    equal(await t.page.evaluate(() => [document.documentElement.className, document.getElementById('print-root').children.length, getComputedStyle(document.getElementById('app')).display]), ['', 0, 'flex'], 'the screen returns to normal')
    ok(readFileSync(pdf).subarray(0, 5).toString() === '%PDF-', 'it is a real PDF')

    const text = execFileSync('pdftotext', ['-layout', pdf, '-']).toString()
    ok(text.includes('Sample document') && text.includes('Section 80') && !text.includes('UNSAVED'), 'it holds the whole saved document')
    execFileSync('pdftoppm', ['-png', '-r', '40', pdf, join(SHOTS, 'pdf')])
    const script = `
import glob, sys
from PIL import Image
bad = []
files = sorted(glob.glob(sys.argv[1] + '/pdf-*.png'))
for f in files:
    im = Image.open(f).convert('L'); w, h = im.size
    edge = [im.getpixel((x, y)) for x in range(w) for y in (0, 5, h - 6, h - 1)] + [im.getpixel((x, y)) for y in range(h) for x in (0, 5, w - 6, w - 1)]
    if min(edge) < 250: bad.append(f)
print(len(files), len(bad))`
    const [pages, bad] = execFileSync('python3', ['-I', '-c', script, SHOTS]).toString().split(' ').map(Number)
    ok(pages > 2 && bad === 0, `all ${pages} pages have white edges in dark mode`, bad)
    equal(t.errors, [], 'no errors in the console')
  } finally {
    await t.close()
  }
}
