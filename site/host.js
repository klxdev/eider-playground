// The host of the compiler's WebAssembly module (eiderc.wasm, a "core module": eider-lang
// core/wasm/README.md). Its only imports are the C core's functions, `env.ec_*` (eider-lang
// core/ABI.md). This file implements the ones the compiler calls over a file system held in
// memory, so the compiler runs in a browser worker or in node with nothing else.
//
// Data crosses through two byte buffers, as in the C core: the module pushes bytes to `in`
// (arguments separated by NUL), calls an operation, and reads the result from `out`.
// Errors are `-errno` with Linux numbers.

const ENOENT = 2, EEXIST = 17, ENOTDIR = 20, EISDIR = 21, EINVAL = 22, ENOSYS = 38, ENOTEMPTY = 39
const ERRTEXT = {
  [ENOENT]: 'No such file or directory', [EEXIST]: 'File exists', [ENOTDIR]: 'Not a directory',
  [EISDIR]: 'Is a directory', [EINVAL]: 'Invalid argument', [ENOSYS]: 'Function not implemented',
  [ENOTEMPTY]: 'Directory not empty',
}

const enc = new TextEncoder()
const dec = new TextDecoder()

class Exit extends Error {
  constructor(code) { super('exit ' + code); this.code = code }
}

/** `path` made absolute against `cwd`, with `.` and `..` resolved. */
export function normalize(path, cwd = '/') {
  const parts = []
  for (const seg of (path.startsWith('/') ? path : cwd + '/' + path).split('/')) {
    if (seg === '' || seg === '.') continue
    if (seg === '..') parts.pop()
    else parts.push(seg)
  }
  return '/' + parts.join('/')
}

/** A file system in memory: files are byte arrays, directories exist once something is in them. */
export class MemFs {
  constructor() {
    this.files = new Map()
    this.dirs = new Set(['/'])
    this.misses = new Set()
  }
  mkdirs(dir) {
    while (dir !== '/' && dir !== '' && !this.dirs.has(dir)) {
      this.dirs.add(dir)
      dir = dir.slice(0, dir.lastIndexOf('/')) || '/'
    }
  }
  write(path, data) {
    const bytes = typeof data === 'string' ? enc.encode(data) : data
    this.files.set(path, bytes)
    this.mkdirs(path.slice(0, path.lastIndexOf('/')) || '/')
  }
  /** 0 missing, 1 file, 2 directory. */
  kind(path) {
    if (this.files.has(path)) return 1
    if (this.dirs.has(path)) return 2
    this.misses.add(path)
    return 0
  }
  list(dir) {
    const prefix = dir === '/' ? '/' : dir + '/'
    const names = new Set()
    for (const p of [...this.files.keys(), ...this.dirs]) {
      if (p !== dir && p.startsWith(prefix)) names.add(p.slice(prefix.length).split('/')[0])
    }
    return [...names]
  }
  text(path) {
    const b = this.files.get(path)
    return b === undefined ? undefined : dec.decode(b)
  }
}

/**
 * Runs the module once: `_start` with the given arguments, until it calls `ec_exit`.
 * `module` is a compiled WebAssembly.Module; `fs` a MemFs, which the run may change.
 * Returns `{ code, stdout, stderr }` (text). A crash of the module itself (a trap, or the
 * JavaScript stack running out) is code 134 with the reason at the end of stderr.
 */
export function run(module, { args, fs, env = {}, cwd = '/work', stdin = '' }) {
  let input = []
  let out = new Uint8Array(0)
  const stdout = [], stderr = []
  const start = Date.now()

  const setOut = (bytes) => { out = bytes }
  const inBytes = () => Uint8Array.from(input)
  const inArgs = () => dec.decode(inBytes()).split('\0')
  const path0 = () => normalize(inArgs()[0], cwd)
  const err = (n) => BigInt(-n)
  const u64s = (...vals) => {
    const b = new Uint8Array(8 * vals.length)
    const v = new DataView(b.buffer)
    vals.forEach((x, i) => v.setBigUint64(8 * i, BigInt.asUintN(64, BigInt(x)), true))
    return b
  }
  const cstrs = (list) => enc.encode(list.map((s) => s + '\0').join(''))

  const ops = {
    ec_in_clear() { input = [] },
    ec_in_push(b) { input.push(b & 0xff) },
    ec_out_len() { return BigInt(out.length) },
    ec_out_byte(i) { return i >= 0n && i < BigInt(out.length) ? out[Number(i)] : -1 },

    ec_read_file() {
      const p = path0()
      const b = fs.files.get(p)
      if (b === undefined) return err(fs.kind(p) === 2 ? EISDIR : ENOENT)
      setOut(b)
      return BigInt(b.length)
    },
    ec_write_file(append) {
      const all = inBytes()
      const nul = all.indexOf(0)
      if (nul < 0) return err(EINVAL)
      const p = normalize(dec.decode(all.subarray(0, nul)), cwd)
      if (fs.dirs.has(p)) return err(EISDIR)
      let data = all.slice(nul + 1)
      const old = fs.files.get(p)
      if (append && old) {
        const joined = new Uint8Array(old.length + data.length)
        joined.set(old)
        joined.set(data, old.length)
        data = joined
      }
      fs.write(p, data)
      return 0n
    },
    ec_list_dir() {
      const p = path0()
      if (fs.kind(p) !== 2) return err(fs.files.has(p) ? ENOTDIR : ENOENT)
      setOut(cstrs(fs.list(p)))
      return 0n
    },
    ec_kind(_follow) { return fs.kind(path0()) },
    ec_stat(_follow) {
      const p = path0()
      const k = fs.kind(p)
      if (k === 0) return err(ENOENT)
      const size = k === 1 ? fs.files.get(p).length : 0
      setOut(u64s(size, k, k === 1 ? 0o644 : 0o755, BigInt(start) * 1000000n, size))
      return 0n
    },
    ec_mkdir() {
      const p = path0()
      if (fs.kind(p) !== 0) return err(EEXIST)
      fs.mkdirs(p)
      return 0n
    },
    ec_remove() {
      const p = path0()
      if (fs.files.delete(p)) return 0n
      if (!fs.dirs.has(p)) return err(ENOENT)
      if (fs.list(p).length > 0) return err(ENOTEMPTY)
      fs.dirs.delete(p)
      return 0n
    },
    ec_rename() {
      const [a, b] = inArgs()
      const from = normalize(a, cwd), to = normalize(b, cwd)
      const data = fs.files.get(from)
      if (data === undefined) return err(ENOENT)
      fs.files.delete(from)
      fs.write(to, data)
      return 0n
    },
    ec_touch() { return fs.kind(path0()) === 0 ? err(ENOENT) : 0n },
    ec_cwd() { setOut(enc.encode(cwd)); return 0n },
    ec_realpath() {
      const p = path0()
      if (fs.kind(p) === 0) return err(ENOENT)
      setOut(enc.encode(p))
      return 0n
    },
    ec_args() { setOut(cstrs(args)); return 0n },
    ec_getenv() {
      const v = env[inArgs()[0]]
      if (v === undefined) return 0
      setOut(enc.encode(v))
      return 1
    },
    ec_write_fd(fd) {
      (fd === 2 ? stderr : stdout).push(inBytes())
      return 0n
    },
    ec_read_fd(fd, max) {
      if (fd !== 0 || max <= 0n) return err(EINVAL)
      const b = enc.encode(stdin)
      stdin = ''
      setOut(b)
      return BigInt(b.length)
    },
    ec_errstr(status) {
      setOut(enc.encode(ERRTEXT[Number(-status)] ?? 'Unknown error ' + -status))
    },
    ec_err_kind(status) {
      const e = Number(-status)
      return e === ENOENT ? 4 : e === EEXIST ? 5 : 0
    },
    ec_exit(code) { throw new Exit(code) },

    ec_time_mono_ns() { return BigInt(Math.round(performance.now() * 1e6)) },
    ec_time_wall_ns() { return BigInt(Date.now()) * 1000000n },
    ec_sleep_ns(_ns) { return 0n },

    // There are no other programs here: nothing to run, signal or wait for.
    ec_run(_o, _e, _t) { return err(ENOENT) },
    ec_spawn(_i, _o, _e) { return err(ENOENT) },
    ec_wait(_pid, _nohang) { return err(10) }, // ECHILD
    ec_kill(_pid, _sig) { return err(3) }, // ESRCH
    ec_signal_set(_sig, _how) { return 0n },
    ec_signal_fd() { return err(ENOSYS) },
  }

  const imports = {}
  for (const im of WebAssembly.Module.imports(module)) {
    if (im.module !== 'env' || im.kind !== 'function') continue
    imports[im.name] = ops[im.name] ?? (() => {
      throw new Error('the playground does not provide `' + im.name + '`')
    })
  }

  let code = 0
  let crash = ''
  try {
    const instance = new WebAssembly.Instance(module, { env: imports })
    instance.exports._start()
  } catch (e) {
    if (e instanceof Exit) code = e.code
    else {
      code = 134
      crash = e instanceof RangeError
        ? 'the compiler ran out of stack (the program nests too deeply for the playground)'
        : 'the compiler stopped: ' + (e && e.message ? e.message : String(e))
    }
  }
  const text = (chunks) => chunks.map((c) => dec.decode(c)).join('')
  let errText = text(stderr)
  if (crash) errText += (errText && !errText.endsWith('\n') ? '\n' : '') + 'playground: ' + crash + '\n'
  return { code, stdout: text(stdout), stderr: errText }
}

/** The toolchain bundle (toolchain.json: `{ version, files: { "core/sys.ei": "...", ... } }`) under `/eider`. */
export function mountToolchain(fs, bundle) {
  for (const [rel, text] of Object.entries(bundle.files)) fs.write('/eider/' + rel, text)
}

export const TOOLCHAIN_ENV = { EIDER_ROOT: '/eider', EIDER_CACHE: 'off', NO_COLOR: '1', HOME: '/home' }

/**
 * One playground action on one source text. `action`: `run` (`eiderc interpret`), `check`
 * or `fmt`. Returns `{ code, stdout, stderr }`; for `fmt`, stdout is the formatted source.
 */
export function play(module, bundle, action, source) {
  const fs = new MemFs()
  mountToolchain(fs, bundle)
  fs.write('/work/main.ei', source)
  const cmd = action === 'run' ? 'interpret' : action
  return run(module, { args: ['eiderc', cmd, 'main.ei'], fs, env: TOOLCHAIN_ENV })
}
