// node --test tests/host.test.mjs      (after `node scripts/bundle.mjs <toolchain>`)
// The compiler's WebAssembly module on the in-memory host, and the share links.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { play, run, MemFs, mountToolchain, TOOLCHAIN_ENV, normalize } from '../site/host.js'
import { encode, decode } from '../site/share.js'

const site = join(dirname(dirname(fileURLToPath(import.meta.url))), 'site')
const module = new WebAssembly.Module(readFileSync(join(site, 'eiderc.wasm')))
const bundle = JSON.parse(readFileSync(join(site, 'toolchain.json'), 'utf8'))
const examples = readdirSync(join(site, 'examples')).filter((f) => f.endsWith('.ei')).sort()
const HELLO = 'fn main() uses io {\n    print("hi")\n}\n'

// A compiler older than `eiderc interpret` (eider-lang #117) can check and format but not run.
const canRun = !play(module, bundle, 'run', HELLO).stderr.includes('unknown command')

test('check: a correct program', () => {
  assert.deepEqual(play(module, bundle, 'check', HELLO), { code: 0, stdout: 'ok\n', stderr: '' })
})

test('check: an error names the line of main.ei', () => {
  const r = play(module, bundle, 'check', 'fn main() uses io {\n    print(x)\n}\n')
  assert.equal(r.code, 1)
  assert.match(r.stderr, /^error\[E0110\]: unknown name `x`\n {2}--> main\.ei:2:11\n/)
  assert.doesNotMatch(r.stderr, /\x1b/, 'no colour codes')
})

test('check: std is found in the bundle', () => {
  const r = play(module, bundle, 'check', 'import std.strings\nfn main() uses io {\n    print(strings.trim("  a "))\n}\n')
  assert.equal(r.stderr, '')
  assert.equal(r.code, 0)
})

test('fmt: prints the canonical layout', () => {
  const r = play(module, bundle, 'fmt', 'fn main() uses io {\nprint("hi")\n}\n')
  assert.deepEqual(r, { code: 0, stdout: HELLO, stderr: '' })
})

test('fmt: the examples are already in the canonical layout', () => {
  for (const name of examples) {
    const text = readFileSync(join(site, 'examples', name), 'utf8')
    assert.deepEqual(play(module, bundle, 'fmt', text), { code: 0, stdout: text, stderr: '' }, name)
  }
})

for (const name of examples) {
  test(`example ${name} compiles`, () => {
    const r = play(module, bundle, 'check', readFileSync(join(site, 'examples', name), 'utf8'))
    assert.equal(r.stderr, '')
    assert.equal(r.code, 0)
  })
  test(`example ${name} runs as recorded`, { skip: !canRun && 'this compiler has no `interpret`' }, () => {
    const r = play(module, bundle, 'run', readFileSync(join(site, 'examples', name), 'utf8'))
    assert.equal(r.stderr, '')
    assert.equal(r.code, 0)
    assert.equal(r.stdout, readFileSync(join(site, '..', 'tests', 'examples', name.replace(/\.ei$/, '.out')), 'utf8'))
  })
}

test('run: a trap is exit 101 with the output so far', { skip: !canRun && 'this compiler has no `interpret`' }, () => {
  const r = play(module, bundle, 'run', 'fn main() uses io {\n    print("before")\n    let xs: List[i64] = List[1]\n    print(xs[3])\n}\n')
  assert.equal(r.code, 101)
  assert.equal(r.stdout, 'before\n')
  assert.match(r.stderr, /^eider: runtime error: index out of bounds/)
})

test('run: a program that does not compile prints the errors and nothing else', { skip: !canRun && 'this compiler has no `interpret`' }, () => {
  const r = play(module, bundle, 'run', 'fn main() uses io {\n    print(x)\n}\n')
  assert.equal(r.code, 1)
  assert.equal(r.stdout, '')
  assert.match(r.stderr, /E0110/)
})

test('host: an unknown command is a usage error, not a crash', () => {
  const fs = new MemFs()
  mountToolchain(fs, bundle)
  const r = run(module, { args: ['eiderc', 'no-such-command'], fs, env: TOOLCHAIN_ENV })
  assert.equal(r.code, 2)
  assert.match(r.stderr, /unknown command/)
})

test('host: the compiler cannot start another program', () => {
  const fs = new MemFs()
  mountToolchain(fs, bundle)
  fs.write('/work/main.ei', HELLO)
  const r = run(module, { args: ['eiderc', 'run', 'main.ei'], fs, env: TOOLCHAIN_ENV })
  assert.notEqual(r.code, 0)
  assert.equal(r.stdout, '')
})

test('host: paths', () => {
  assert.equal(normalize('main.ei', '/work'), '/work/main.ei')
  assert.equal(normalize('../eider/./core//sys.ei', '/work'), '/eider/core/sys.ei')
  assert.equal(normalize('/../..', '/work'), '/')
})

test('share: a link gives the same text back', async () => {
  for (const text of [HELLO, '', 'let s = "héllo, 世界 🦆"\n', 'x'.repeat(20000)]) {
    const f = await encode(text)
    assert.match(f, /^c=[A-Za-z0-9_-]*$/)
    assert.equal(await decode('#' + f), text)
  }
  assert.ok((await encode('x'.repeat(20000))).length < 200, 'the text is compressed')
})

test('share: the uncompressed form, and damaged links', async () => {
  assert.equal(await decode('t=' + Buffer.from(HELLO).toString('base64url')), HELLO)
  assert.equal(await decode('#c=!!!'), null)
  assert.equal(await decode('#c=AAAA'), null)
  assert.equal(await decode('#other'), null)
  assert.equal(await decode(''), null)
})
