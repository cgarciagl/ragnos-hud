# Instrucciones para agentes

## Versión en cada commit

En **cada commit**, sube `version` en `.claude-plugin/plugin.json` en ese mismo commit. `claude plugin update` solo compara ese número: si no cambia, los usuarios no reciben la actualización.

Usa versionado semántico (`MAYOR.MENOR.PARCHE`):

- **PARCHE** (0.2.0 → 0.2.1): correcciones, ajustes visuales menores, documentación.
- **MENOR** (0.2.1 → 0.3.0): funciones nuevas (secciones, animaciones, comandos).
- **MAYOR** (0.3.0 → 1.0.0): cambios incompatibles (por ejemplo, el formato del estado guardado).

Añade también una sección `## [X.Y.Z] - AAAA-MM-DD` arriba de `CHANGELOG.md` con los cambios del commit, en frases breves para quien usa el plugin. Al llegar a `main`, la CI crea con ese texto la etiqueta `vX.Y.Z` y la release de GitHub.

Si cambias la forma de un valor guardado (`Plan`, `Limit`…) en `types/index.d.ts`, sube también el `shape` de su atom en `hooks/state.ts` (por ejemplo, `plan-1` → `plan-2`).

## Estructura de `hooks/`

- `register.tsx`: solo enlaza los eventos de Claude Code con las funciones de los demás archivos.
- `state.ts`: los atoms y todo lo que los lee o cambia (consultas, temporizadores, turno, caché).
- `render.tsx`: dibuja el panel a partir de `readHud`.
- `text.ts`: los textos del panel en español e inglés (opción `lang`). Un texto nuevo va en los dos idiomas y cabe en el mismo ancho.
- `config.ts`: medidas, tiempos, colores y símbolos. `plan-tool.ts`: la herramienta `plan` y `PLAN_PROMPT`.
- `plan.ts` y `usage.ts`: funciones puras del plan, el texto y la proyección de uso.
- `clawd.ts`: los fotogramas de Clawd, la mascota; funciones puras.
- `options.ts`: las opciones de `userConfig` (en `plugin.json`). `register` las guarda al cargar; Claude Code recarga el módulo cuando cambian. Una opción nueva va en los dos sitios, en el README y en una prueba con `test(nombre, { options }, …)`.

Los atoms (`$.state`) duran la sesión y sobreviven a `/reload-plugins`; lo que deba pasar a otras sesiones va también en `$.store` (como las lecturas del límite de 5 h). Las variables del módulo se reinician al recargar.

`tsconfig.json` extiende `.claude-plugin/types/tsconfig.json`, que no está en git: Claude Code genera esa carpeta al cargar el plugin (por ejemplo con `claude --plugin-dir .`). Hasta entonces, `tsc` no encuentra los tipos y esbuild avisa de que falta el archivo; el aviso no impide compilar.

Claude Code impone dos reglas al repartir el código (si no, rechaza el módulo):

- `read` y `update` solo se aceptan en el archivo que define el atom: desde otro archivo, llama a una función de `state.ts`.
- Una función que recibe `$` desde otro archivo debe ser una declaración `function`, no una función flecha.

## Antes de hacer commit

- Ejecuta `claude plugin validate .` si tienes Claude Code disponible. Si falla, Claude Code no carga el mod.
- Llama a `$.env.get` siempre con el nombre de la variable como texto literal (`$.env.get('HOME')`), nunca con una variable o un helper: Claude Code rechaza el módulo completo.
- Ejecuta las pruebas con `claude plugin test .`. Comprueban, entre otras cosas, el ancho de cada línea. Están en `tests/`, una por área (`plan`, `limits`, `footer`, `layout`, `clawd`, `options`, `pure`), y comparten el motor simulado y los atajos de `tests/helpers.tsx`. Las de funciones puras (`tests/pure.test.ts`) corren también con Node, sin Claude Code: `.github/scripts/pure-tests.sh`. Úsalo donde `claude plugin test` no pueda cargar el mod; esas pruebas solo pueden usar `test`, `expect` y los comparadores que implementa `.github/scripts/node-testing.mjs`.
- Comprueba que el módulo compila con todo lo que importa, por ejemplo con `pnpm dlx esbuild hooks/register.tsx --bundle --external:claude-code --loader:.tsx=tsx --jsx=preserve --format=esm > /dev/null`.
- Cada línea del panel debe medir exactamente 30 columnas (`SIDEBAR_W`). Pasa por `clean` todo texto que venga de fuera y no uses emojis como símbolos.
- `PLAN_PROMPT` y la descripción de la herramienta `plan` ocupan contexto en todas las sesiones: mantenlos breves.
- Si cambias lo que muestra el panel o cómo se instala, actualiza el `README.md` y su versión en inglés, `README.en.md`.

## CI

`.github/workflows/ci.yml` repite estas comprobaciones en cada push a `main` y en cada PR, y falla si algún commit no sube `version` o si `CHANGELOG.md` no tiene la sección de la versión. En cada push a `main` que pase, crea la etiqueta y la release de la versión si aún no existen (`.github/scripts/release.sh`). Puedes comprobarlo antes con `.github/scripts/check-version.sh origin/main`.

La CI instala una versión fija de Claude Code. Para usar una más nueva, cambia el número en `ci.yml` y comprueba antes que `claude plugin validate .` y `claude plugin test .` pasen con ella. Cada lunes, el job `latest` repite `validate` y `test` con la última versión y, si fallan, abre un issue: es la señal para revisar el cambio de API y subir la versión fija. También se lanza a mano desde la pestaña Actions (`workflow_dispatch`).
