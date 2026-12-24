# eider-playground

The Eider playground: a web page where you write an Eider program, check it, run it, and
share it as a link. It is a static site. The compiler runs in the page, so there is no
server to keep up and nothing a visitor types leaves their browser.

## How it works

- **The compiler** is `eiderc.wasm`, the same WebAssembly module eider-lang keeps as its seed
  (`eiderc build --wasm-core compiler/main.ei`). Its only imports are the C core's functions,
  `env.ec_*` (eider-lang `core/ABI.md`).
- **`site/host.js`** implements those functions in JavaScript over a file system held in
  memory: the toolchain's `core/` and `std/` sources (`toolchain.json`) under `/eider`, and
  the visitor's program at `/work/main.ei`. There are no real files, no network and no other
  programs; anything the host does not provide stops the run with a message.
- **Run** is `eiderc interpret main.ei`: the compiler checks the program and runs `main` in
  its own interpreter, the one that evaluates comptime constants. No C compiler is involved.
  `print` works; files, the network, the clock, tasks, floating point and `Drop` do not, and
  say so. Output appears when the program ends. A run that takes longer than 15 seconds is
  stopped.
- **Check** is `eiderc check`, **Format** is `eiderc fmt`.
- **Share** puts the program in the link's fragment (`#c=...`: deflate, then base64url). A
  browser never sends the fragment to a server, so a shared program is stored nowhere but in
  the link. `site/share.js`.
- The compiler works in a Web Worker (`site/worker.js`), so the page stays responsive.

The page is plain HTML, CSS and JavaScript modules: no framework and no build step beyond
copying the compiler in.

## Build and test

Needs node 20 or newer and a checkout of eider-lang (0.9.0 or newer for Run).

```sh
node scripts/bundle.mjs ../eider-lang     # writes site/eiderc.wasm and site/toolchain.json
node tests/serve.mjs                      # http://127.0.0.1:8117/
sh scripts/test.sh ../eider-lang          # bundle, then every test
```

`tests/host.test.mjs` runs the compiler module on the host in node (check, format, run, every
example against its recorded output in `tests/examples/`, the share links).
`tests/browser.mjs` drives the page in Chromium through Playwright, and is skipped when
Playwright is not installed.

To publish, serve the `site/` directory from any static host, with `.wasm` as
`application/wasm`.

## Examples

`site/examples/*.ei`, listed in `site/app.js`. Each must run in the interpreter; record its
output with `eiderc interpret site/examples/<name>.ei > tests/examples/<name>.out`.

## Licence

Copyright 2026 klxdev. Licensed under the [Apache License, Version 2.0](LICENSE).
