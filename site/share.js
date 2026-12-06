// Share links: the whole program is in the URL fragment, which browsers never send to a
// server. `#c=` is the text deflated and base64url-encoded; `#t=` the text alone, for
// browsers without CompressionStream. Both are read back by `decode`.

const b64 = (bytes) => {
  let s = ''
  for (const b of bytes) s += String.fromCharCode(b)
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}
const unb64 = (text) => {
  const s = atob(text.replace(/-/g, '+').replace(/_/g, '/'))
  const out = new Uint8Array(s.length)
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i)
  return out
}
const pipe = async (bytes, stream) =>
  new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(stream)).arrayBuffer())

/** The fragment (without `#`) for a source text. */
export async function encode(source) {
  const bytes = new TextEncoder().encode(source)
  if (typeof CompressionStream === 'undefined') return 't=' + b64(bytes)
  return 'c=' + b64(await pipe(bytes, new CompressionStream('deflate-raw')))
}

/** The source in a fragment (with or without `#`), or null when there is none or it is damaged. */
export async function decode(fragment) {
  const f = fragment.replace(/^#/, '')
  try {
    if (f.startsWith('t=')) return new TextDecoder('utf-8', { fatal: true }).decode(unb64(f.slice(2)))
    if (f.startsWith('c=')) {
      const bytes = await pipe(unb64(f.slice(2)), new DecompressionStream('deflate-raw'))
      return new TextDecoder('utf-8', { fatal: true }).decode(bytes)
    }
  } catch {
    return null
  }
  return null
}
