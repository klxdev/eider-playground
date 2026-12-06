#!/bin/sh
# Builds site/ from a toolchain checkout and runs the tests.
#   sh scripts/test.sh [<toolchain dir>]     (default: $EIDER_TOOLCHAIN, else ../eider-lang)
# EIDERC_WASM=<file> uses that compiler module instead of the toolchain's seed.
set -eu
cd "$(dirname "$0")/.."
node scripts/bundle.mjs ${1:+"$1"}
node --test tests/host.test.mjs
node tests/browser.mjs
