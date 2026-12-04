#!/usr/bin/env bash
# Crea la etiqueta vX.Y.Z y la release de GitHub de la versión de .claude-plugin/plugin.json si aún no
# existen. El texto es la sección de esa versión en CHANGELOG.md. Necesita GH_TOKEN con contents: write.
set -euo pipefail
version=$(node -p 'require("./.claude-plugin/plugin.json").version')
tag="v$version"

# Las versiones anteriores sin etiqueta la reciben en el último commit que las tuvo (sin release).
existing=$(git ls-remote --tags origin | sed -n 's#.*refs/tags/\([^^]*\)$#\1#p')
prev=""
missing=()
for c in $(git rev-list --reverse HEAD -- .claude-plugin/plugin.json); do
  v=$(git show "$c:.claude-plugin/plugin.json" | node -e '
    let s = ""; process.stdin.on("data", d => s += d).on("end", () => {
      try { process.stdout.write(JSON.parse(s).version || "") } catch { }
    })')
  if [ -n "$prev" ] && [ "$v" != "$prev" ] && ! grep -qx "v$prev" <<<"$existing"; then
    git tag "v$prev" "$(git rev-list -n1 "$c^")"
    missing+=("v$prev")
  fi
  prev=$v
done
if [ ${#missing[@]} -gt 0 ]; then
  git push origin "${missing[@]}"
fi

if grep -qx "$tag" <<<"$existing"; then
  echo "La etiqueta $tag ya existe: no hay nada que publicar."
  exit 0
fi
notes=$(mktemp)
# Desde la línea siguiente a "## [versión]" hasta la próxima sección.
awk -v v="$version" '
  index($0, "## [" v "]") == 1 { on = 1; next }
  on && /^## / { exit }
  on { print }
' CHANGELOG.md > "$notes"
gh release create "$tag" --target "${GITHUB_SHA:-$(git rev-parse HEAD)}" --title "$tag" --notes-file "$notes" --latest
