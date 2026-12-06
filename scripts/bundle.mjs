// Builds what the site needs from an Eider toolchain checkout (eider-lang):
//   site/toolchain.json   the sources of core/ and std/ the compiler reads
//   site/eiderc.wasm      the compiler as a WebAssembly core module (the toolchain's seed)
// Usage: node scripts/bundle.mjs [<toolchain dir>]   (default: $EIDER_TOOLCHAIN, else ../eider-lang)
import { readFileSync, writeFileSync, readdirSync, statSync, copyFileSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = dirname(dirname(fileURLToPath(import.meta.url)))
const root = process.argv[2] ?? process.env.EIDER_TOOLCHAIN ?? join(here, '..', 'eider-lang')
const wasm = process.env.EIDERC_WASM ?? join(root, 'seed', 'eiderc.wasm')

const files = {}
function walk(rel) {
  for (const name of readdirSync(join(root, rel)).sort()) {
    const r = rel + '/' + name
    if (statSync(join(root, r)).isDirectory()) {
      if (name !== 'wasm' && name !== 'tests' && !name.startsWith('.')) walk(r)
    } else if (name.endsWith('.ei') || name === 'eider.toml') {
      files[r] = readFileSync(join(root, r), 'utf8')
    }
  }
}
walk('core')
walk('std')
const version = readFileSync(join(root, 'VERSION'), 'utf8').trim()
files['VERSION'] = version + '\n'

writeFileSync(join(here, 'site', 'toolchain.json'), JSON.stringify({ version, files }))
copyFileSync(wasm, join(here, 'site', 'eiderc.wasm'))
const size = Object.values(files).reduce((n, t) => n + t.length, 0)
console.log(`toolchain ${version}: ${Object.keys(files).length} files, ${size} bytes; compiler: ${wasm}`)
