# Instrucciones para agentes

## Versión en cada commit

En **cada commit**, sube `version` en `.claude-plugin/plugin.json` en ese mismo commit. `claude plugin update` solo compara ese número: si no cambia, los usuarios no reciben la actualización.

Usa versionado semántico (`MAYOR.MENOR.PARCHE`):

- **PARCHE** (0.2.0 → 0.2.1): correcciones, ajustes visuales menores, documentación.
- **MENOR** (0.2.1 → 0.3.0): funciones nuevas (secciones, animaciones, comandos).
- **MAYOR** (0.3.0 → 1.0.0): cambios incompatibles (por ejemplo, el formato del estado guardado).

Si cambias la forma de un valor guardado (`Plan`, `Limit`…) en `types/index.d.ts`, sube también el `shape` de su atom en `hooks/register.tsx` (por ejemplo, `plan-1` → `plan-2`).

## Antes de hacer commit

- Ejecuta `claude plugin validate .` si tienes Claude Code disponible. Si falla, Claude Code no carga el mod.
- Llama a `$.env.get` siempre con el nombre de la variable como texto literal (`$.env.get('HOME')`), nunca con una variable o un helper: Claude Code rechaza el módulo completo.
- Ejecuta las pruebas con `claude plugin test .`. Comprueban, entre otras cosas, el ancho de cada línea.
- Comprueba que `hooks/register.tsx` compila, por ejemplo con `pnpm dlx esbuild hooks/register.tsx --loader:.tsx=tsx --jsx=preserve > /dev/null`.
- Cada línea del panel debe medir exactamente 30 columnas (`SIDEBAR_W`). Pasa por `clean` todo texto que venga de fuera y no uses emojis como símbolos.
- `PLAN_PROMPT` y la descripción de la herramienta `plan` ocupan contexto en todas las sesiones: mantenlos breves.
- Si cambias lo que muestra el panel o cómo se instala, actualiza el `README.md`.

## CI

`.github/workflows/ci.yml` repite estas comprobaciones en cada push a `main` y en cada PR, y falla si algún commit no sube `version`. Puedes comprobarlo antes con `.github/scripts/check-version.sh origin/main`.
