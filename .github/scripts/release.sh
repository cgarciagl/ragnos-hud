#!/usr/bin/env bash
# Crea la etiqueta vX.Y.Z y la release de GitHub de la versión de .claude-plugin/plugin.json si aún no
# existen. El texto es la sección de esa versión en CHANGELOG.md. Necesita GH_TOKEN con contents: write.
set -euo pipefail
version=$(node -p 'require("./.claude-plugin/plugin.json").version')
tag="v$version"
if git ls-remote --exit-code --tags origin "refs/tags/$tag" >/dev/null; then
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
