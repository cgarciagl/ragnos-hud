#!/usr/bin/env bash
# Comprueba que cada commit del rango sube `version` en .claude-plugin/plugin.json
# (ver AGENTS.md). Uso: check-version.sh <commit-base> [<commit-final>]
set -euo pipefail

FILE=.claude-plugin/plugin.json
BASE=${1:?falta el commit base}
HEAD=${2:-HEAD}

version_at() {
  git show "$1:$FILE" 2>/dev/null | node -e '
    let s = ""; process.stdin.on("data", d => s += d).on("end", () => {
      try { process.stdout.write(JSON.parse(s).version || "") } catch { }
    })'
}

# 0 si $1 > $2 en versionado semántico (MAYOR.MENOR.PARCHE).
greater() {
  node -e '
    const p = v => v.split("-")[0].split(".").map(Number)
    const [a, b] = [p(process.argv[1]), p(process.argv[2])]
    if (a.length !== 3 || a.some(isNaN)) process.exit(2)
    for (let i = 0; i < 3; i++) if (a[i] !== b[i]) process.exit(a[i] > b[i] ? 0 : 1)
    process.exit(1)' "$1" "$2"
}

fail=0
for c in $(git rev-list --reverse --no-merges "$BASE..$HEAD"); do
  subject=$(git log -1 --format=%s "$c")
  new=$(version_at "$c")
  old=$(version_at "$c^" || true)
  if [ -z "$new" ]; then
    echo "::error::${c:0:7} ($subject): no se puede leer version en $FILE"
    fail=1
  elif [ -z "$old" ]; then
    echo "ok   ${c:0:7} $new (primera versión)"
  elif greater "$new" "$old"; then
    echo "ok   ${c:0:7} $old -> $new  $subject"
  else
    echo "::error::${c:0:7} ($subject): version no sube ($old -> $new). Súbela en $FILE en este mismo commit."
    fail=1
  fi
done
exit $fail
