#!/usr/bin/env bash
# Comprueba que cada commit del rango sube `version` en .claude-plugin/plugin.json
# (ver AGENTS.md). Uso: check-version.sh <commit-base> [<commit-final>]
set -euo pipefail

FILE=.claude-plugin/plugin.json
BASE=${1:?falta el commit base}
HEAD=${2:-HEAD}

# Vacío si el commit no tiene el archivo o no es JSON válido. Nunca falla, para que el bucle pueda
# mostrar el error con el commit que lo causa en vez de cortarse por `set -e`.
version_at() {
  { git show "$1:$FILE" 2>/dev/null || true; } | node -e '
    let s = ""; process.stdin.on("data", d => s += d).on("end", () => {
      try { process.stdout.write(JSON.parse(s).version || "") } catch { }
    })'
}

# 0 si $1 > $2 en versionado semántico (MAYOR.MENOR.PARCHE); 1 si no; 2 si $1 no tiene ese formato.
greater() {
  node -e '
    const p = v => v.split("-")[0].split(".").map(Number)
    const [a, b] = [p(process.argv[1]), p(process.argv[2])]
    const isValid = v => v.length === 3 && v.every(n => Number.isInteger(n) && n >= 0)
    if (!isValid(a)) process.exit(2)
    if (!isValid(b)) process.exit(0)
    for (let i = 0; i < 3; i++) if (a[i] !== b[i]) process.exit(a[i] > b[i] ? 0 : 1)
    process.exit(1)' "$1" "$2"
}

fail=0
for c in $(git rev-list --reverse --no-merges "$BASE..$HEAD"); do
  subject=$(git log -1 --format=%s "$c")
  new=$(version_at "$c")
  old=$(version_at "$c^")
  if [ -z "$new" ]; then
    echo "::error::${c:0:7} ($subject): no se puede leer version en $FILE"
    fail=1
    continue
  elif [ -z "$old" ]; then
    echo "ok   ${c:0:7} $new (primera versión)"
    continue
  fi
  status=0
  greater "$new" "$old" || status=$?
  if [ "$status" = 0 ]; then
    echo "ok   ${c:0:7} $old -> $new  $subject"
  elif [ "$status" = 2 ]; then
    echo "::error::${c:0:7} ($subject): version \"$new\" no es MAYOR.MENOR.PARCHE en $FILE."
    fail=1
  else
    echo "::error::${c:0:7} ($subject): version no sube ($old -> $new). Súbela en $FILE en este mismo commit."
    fail=1
  fi
done
exit $fail
