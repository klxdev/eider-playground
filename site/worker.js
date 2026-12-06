// Runs the compiler off the page's thread. One message in, one out:
//   in:  { id, action: 'run' | 'check' | 'fmt', source }
//   out: { id, code, stdout, stderr, ms } | { ready: true, version } | { failed: text }
import { play } from './host.js'

let module, bundle

const ready = (async () => {
  const [wasm, json] = await Promise.all([fetch('eiderc.wasm'), fetch('toolchain.json')])
  if (!wasm.ok || !json.ok) throw new Error('could not load the compiler')
  bundle = await json.json()
  module = await WebAssembly.compile(await wasm.arrayBuffer())
  postMessage({ ready: true, version: bundle.version })
})()
ready.catch((e) => postMessage({ failed: String(e && e.message ? e.message : e) }))

onmessage = async (ev) => {
  const { id, action, source } = ev.data
  try {
    await ready
    const t = performance.now()
    const r = play(module, bundle, action, source)
    postMessage({ id, ...r, ms: Math.round(performance.now() - t) })
  } catch (e) {
    postMessage({ id, code: 134, stdout: '', stderr: 'playground: ' + String(e && e.message ? e.message : e) + '\n', ms: 0 })
  }
}
