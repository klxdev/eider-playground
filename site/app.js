import { encode, decode } from './share.js'

const EXAMPLES = [
  ['hello', 'Hello'],
  ['shapes', 'Enums and match'],
  ['errors', 'Errors as values'],
  ['values', 'Values and inout'],
  ['traits', 'Traits and generics'],
  ['capabilities', 'Capabilities'],
  ['sequences', 'Lazy sequences'],
]
const RUN_LIMIT_MS = 15000
const SAVED = 'eider-playground.source'

const $ = (id) => document.getElementById(id)
const source = $('source'), gutter = $('gutter'), output = $('output'), status = $('status')
const buttons = ['run', 'check', 'fmt'].map($)

let worker, pending = null, nextId = 1, compilerReady = false, timer = 0

function setStatus(text, kind = '') {
  status.textContent = text
  status.className = 'status' + (kind ? ' ' + kind : '')
}

function show(stdout, stderr) {
  output.textContent = stdout
  if (stderr) {
    const e = document.createElement('span')
    e.className = 'err'
    e.textContent = stderr
    output.append(e)
  }
}

function startWorker() {
  compilerReady = false
  buttons.forEach((b) => (b.disabled = true))
  worker = new Worker('worker.js', { type: 'module' })
  worker.onmessage = (ev) => {
    const m = ev.data
    if (m.ready) {
      compilerReady = true
      buttons.forEach((b) => (b.disabled = false))
      $('version').textContent = 'Eider ' + m.version
      if (!pending) setStatus('Ready. Ctrl+Enter runs the program.')
      return
    }
    if (m.failed) return setStatus('The compiler did not load: ' + m.failed, 'err')
    if (!pending || m.id !== pending.id) return
    clearTimeout(timer)
    const done = pending
    pending = null
    buttons.forEach((b) => (b.disabled = false))
    done.finish(m)
  }
  worker.onerror = () => setStatus('The compiler did not load.', 'err')
}

function ask(action, finish) {
  if (pending || !compilerReady) return
  pending = { id: nextId++, finish }
  buttons.forEach((b) => (b.disabled = true))
  setStatus(action === 'run' ? 'Running…' : action === 'check' ? 'Checking…' : 'Formatting…')
  worker.postMessage({ id: pending.id, action, source: source.value })
  timer = setTimeout(() => {
    // A program that doesn't end: the only way to stop it is to end the worker.
    worker.terminate()
    pending = null
    show('', '')
    setStatus(`Stopped after ${RUN_LIMIT_MS / 1000} seconds.`, 'err')
    startWorker()
  }, RUN_LIMIT_MS)
}

const actions = {
  run: () => ask('run', (m) => {
    show(m.stdout, m.stderr)
    if (m.code === 0) setStatus(`Finished in ${m.ms} ms.`, 'ok')
    else if (m.code === 101) setStatus('The program stopped with a runtime error.', 'err')
    else setStatus(m.stdout === '' ? 'The program does not compile.' : `Exit code ${m.code}.`, 'err')
  }),
  check: () => ask('check', (m) => {
    show(m.code === 0 ? '' : m.stdout, m.stderr)
    if (m.code === 0) setStatus(`No errors (${m.ms} ms).`, 'ok')
    else setStatus('The program does not compile.', 'err')
  }),
  fmt: () => ask('fmt', (m) => {
    if (m.code === 0) {
      if (m.stdout !== source.value) setSource(m.stdout)
      show('', '')
      setStatus('Formatted.', 'ok')
    } else {
      show('', m.stderr)
      setStatus('Not formatted: the program does not parse.', 'err')
    }
  }),
}

function setSource(text) {
  source.value = text
  edited()
}

function edited() {
  const lines = source.value.split('\n').length
  if (gutter.childElementCount !== lines) {
    gutter.textContent = Array.from({ length: lines }, (_, i) => i + 1).join('\n')
  }
  try { localStorage.setItem(SAVED, source.value) } catch {}
}

source.addEventListener('input', edited)
source.addEventListener('scroll', () => { gutter.scrollTop = source.scrollTop })
source.addEventListener('keydown', (ev) => {
  if (ev.key === 'Enter' && (ev.ctrlKey || ev.metaKey)) {
    ev.preventDefault()
    actions.run()
  } else if (ev.key === 'Tab' && !ev.shiftKey && !ev.ctrlKey && !ev.altKey && !ev.metaKey) {
    // Tab indents; Escape then Tab leaves the editor, so the keyboard is never trapped.
    if (source.dataset.escaped) return delete source.dataset.escaped
    ev.preventDefault()
    source.setRangeText('    ', source.selectionStart, source.selectionEnd, 'end')
    edited()
  } else if (ev.key === 'Escape') {
    source.dataset.escaped = '1'
  } else if (ev.key === 'Enter' && !ev.shiftKey) {
    // keep the current line's indentation
    const before = source.value.slice(0, source.selectionStart)
    const indent = /(^|\n)([ \t]*)[^\n]*$/.exec(before)[2]
    const more = /\{\s*$/.test(before) ? '    ' : ''
    ev.preventDefault()
    source.setRangeText('\n' + indent + more, source.selectionStart, source.selectionEnd, 'end')
    edited()
  }
})

for (const name of ['run', 'check', 'fmt']) $(name).addEventListener('click', actions[name])

$('share').addEventListener('click', async () => {
  const fragment = await encode(source.value)
  history.replaceState(null, '', '#' + fragment)
  const link = location.href
  try {
    await navigator.clipboard.writeText(link)
    setStatus(`Link copied (${link.length} characters). The program is in the link itself.`, 'ok')
  } catch {
    setStatus('The link is in the address bar: copy it from there.', 'ok')
  }
})

const picker = $('examples')
for (const [file, title] of EXAMPLES) picker.add(new Option(title, file))
picker.addEventListener('change', async () => {
  if (!picker.value) return
  const r = await fetch(`examples/${picker.value}.ei`)
  if (r.ok) {
    setSource(await r.text())
    history.replaceState(null, '', location.pathname + location.search)
    show('', '')
  }
  picker.value = ''
})

async function fromLink() {
  if (location.hash.length < 3) return false
  const text = await decode(location.hash)
  if (text === null) {
    setStatus('This link does not hold a program (it may have been cut short).', 'err')
    return false
  }
  setSource(text)
  return true
}
window.addEventListener('hashchange', fromLink)

async function start() {
  startWorker()
  if (await fromLink()) return
  let saved = null
  try { saved = localStorage.getItem(SAVED) } catch {}
  if (saved !== null && saved.trim() !== '') return setSource(saved)
  const r = await fetch('examples/hello.ei')
  setSource(r.ok ? await r.text() : 'fn main() uses io {\n    print("Hello!")\n}\n')
}
start()
