#!/usr/bin/env bash
# Corre con Node, sin Claude Code, las pruebas de funciones puras (tests/pure.test.ts): el plan, el texto, la
# proyección de uso y Clawd. Sirve donde `claude plugin test` no puede cargar el mod. esbuild sustituye
# 'claude-code/testing' por .github/scripts/node-testing.mjs. Uso: .github/scripts/pure-tests.sh
set -euo pipefail

out=$(mktemp -d)
trap 'rm -rf "$out"' EXIT
npx --yes esbuild tests/pure.test.ts --bundle --platform=node --format=esm --log-level=warning \
  --alias:claude-code/testing=./.github/scripts/node-testing.mjs --outfile="$out/pure.test.mjs"
node --test "$out/pure.test.mjs"
