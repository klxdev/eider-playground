// The page in a real browser: node tests/browser.mjs
// Needs Playwright with Chromium (`require('playwright')` must resolve); exits 0 with a
// "skip" line when it is not installed, so `sh scripts/test.sh` works without a browser.
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { serve } from './serve.mjs'

let chromium
try {
  ({ chromium } = createRequire(import.meta.url)('playwright'))
} catch {
  console.log('skip browser: playwright is not installed')
  process.exit(0)
}

const server = await serve(0)
const url = 'http://127.0.0.1:' + server.address().port + '/'
const browser = await chromium.launch()
const context = await browser.newContext({ viewport: { width: 1200, height: 700 } })
await context.grantPermissions(['clipboard-read', 'clipboard-write'])
const page = await context.newPage()
const problems = []
page.on('pageerror', (e) => problems.push(e.message))
page.on('console', (m) => { if (m.type() === 'error') problems.push(m.text()) })

const status = () => page.textContent('#status')
const settled = (re) => page.waitForFunction((src) => new RegExp(src).test(document.getElementById('status').textContent), re.source, { timeout: 30000 })

await page.goto(url)
await settled(/Ready/)
assert.match(await page.textContent('#version'), /^Eider \d+\.\d+\.\d+$/)
assert.match(await page.inputValue('#source'), /Hello, \{name\}!/, 'the first visit shows the hello example')

await page.click('#check')
await settled(/No errors/)

await page.fill('#source', 'fn main() uses io {\n    print(x)\n}\n')
await page.click('#check')
await settled(/does not compile/)
assert.match(await page.textContent('#output'), /E0110.*main\.ei:2:11/s)
assert.equal(await page.textContent('#gutter'), '1\n2\n3\n4')

await page.fill('#source', 'fn main() uses io {\nprint("shared")\n}\n')
await page.click('#fmt')
await settled(/Formatted/)
const program = 'fn main() uses io {\n    print("shared")\n}\n'
assert.equal(await page.inputValue('#source'), program)

await page.click('#share')
await settled(/Link copied|address bar/)
const link = page.url()
assert.match(link, /#c=[A-Za-z0-9_-]+$/)
const other = await context.newPage()
await other.goto(link)
await other.waitForFunction(() => document.getElementById('source').value.includes('shared'))
assert.equal(await other.inputValue('#source'), program, 'a shared link opens the same program')

const canRun = await (async () => {
  await other.waitForFunction(() => !document.getElementById('run').disabled)
  await other.click('#run')
  await other.waitForFunction(() => !/Running|Ready/.test(document.getElementById('status').textContent))
  return !(await other.textContent('#output')).includes('unknown command')
})()
if (canRun) {
  assert.equal(await other.textContent('#output'), 'shared\n')
  assert.match(await other.textContent('#status'), /Finished/)

  await page.selectOption('#examples', 'shapes')
  await page.waitForFunction(() => document.getElementById('source').value.includes('type Shape'))
  assert.doesNotMatch(page.url(), /#/, 'choosing an example drops the shared program from the address')
  await page.keyboard.press('Control+Enter').catch(() => {})
  await page.focus('#source')
  await page.keyboard.press('Control+Enter')
  await settled(/Finished/)
  assert.equal(await page.textContent('#output'), '9\n10\n0\n')

  await page.fill('#source', 'fn main() uses io {\n    let mut i = 0\n    while true { i += 1 }\n}\n')
  await page.click('#run')
  await settled(/Stopped after/)
  await settled(/Stopped after/)
  await page.waitForFunction(() => !document.getElementById('run').disabled, null, { timeout: 30000 })
  await page.fill('#source', program)
  await page.click('#run')
  await settled(/Finished/)
} else {
  console.log('skip browser run: this compiler has no `interpret`')
}

await page.reload()
await settled(/Ready/)
assert.equal(await page.inputValue('#source'), program, 'the last program comes back after a reload')

if (process.argv[2]) await page.screenshot({ path: process.argv[2] })
await browser.close()
server.close()
assert.deepEqual(problems, [], 'no errors in the page')
console.log('ok browser')
