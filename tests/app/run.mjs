// node tests/app/run.mjs [group …]   Groups run one after another, one window at a time.
import { failed } from './harness.mjs'

const GROUPS = ['layout', 'narrow', 'tabs', 'files', 'markdown', 'sync', 'pdf']
const chosen = process.argv.slice(2).length ? process.argv.slice(2) : GROUPS
for (const name of chosen) {
  console.log(`\n${name}`)
  const { default: run } = await import(`./${name}.mjs`)
  await run()
}
console.log(failed() ? `\n${failed()} check(s) failed` : '\nAll checks passed')
process.exit(failed() ? 1 : 0)
