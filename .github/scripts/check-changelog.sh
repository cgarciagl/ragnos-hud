#!/usr/bin/env bash
# Comprueba que CHANGELOG.md tiene una sección para la versión de .claude-plugin/plugin.json.
set -euo pipefail
version=$(node -p 'require("./.claude-plugin/plugin.json").version')
if ! grep -q "^## \[$version\]" CHANGELOG.md; then
  echo "::error::CHANGELOG.md no tiene la sección '## [$version]'. Añádela en este mismo commit."
  exit 1
fi
echo "ok   CHANGELOG.md tiene la sección de $version"
