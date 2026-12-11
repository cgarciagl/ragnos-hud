# Cambios

Cada versión de `.claude-plugin/plugin.json` tiene aquí su sección. Al llegar a `main`, la CI crea la etiqueta `vX.Y.Z` y una release de GitHub con el texto de esa sección.

## [0.18.4] - 2026-12-11

- El Clawd grande de la terminal también muestra el saludo `hola!` al empezar la sesión.

## [0.18.3] - 2026-12-11

- Corrige la prueba que distingue el Clawd grande del pequeño.

## [0.18.2] - 2026-12-11

- Mensajes más claros en las pruebas de Clawd.

## [0.18.1] - 2026-12-11

- Los destellos y textos de Clawd también salen cuando se ve en grande en la terminal.

## [0.18.0] - 2026-12-11

- En la terminal, si sobran al menos 8 filas, Clawd sale al doble de tamaño con el mismo detalle que en la app de escritorio: brillo en los ojos, sonrisa y borde de luz. Con menos sitio sigue el Clawd de 4 filas.

## [0.17.1] - 2026-12-11

- Corrige una prueba de Clawd en la app de escritorio tras el nuevo detalle fino.

## [0.17.0] - 2026-12-11

- Los ojos de Clawd son negros en la terminal y en la app de escritorio, con cualquier tema.
- En la app de escritorio Clawd se dibuja con el doble de detalle: brillo en los ojos, una sonrisa y un borde de luz en la cabeza y los brazos.

## [0.16.5] - 2026-12-11

- En la app de escritorio las rayas de los separadores ya no se salen del marco y se alinean con el texto, y el marcador de ritmo de las barras es una raya fina sin hueco alrededor.

## [0.16.4] - 2026-12-11

- En la app de escritorio el panel se dibuja de otra forma: el marco es un borde redondeado, los separadores son rayas continuas, las barras van pintadas sin el fondo a cuadros y Clawd se pinta píxel a píxel, sin huecos entre filas.

## [0.16.3] - 2026-12-11

- Las pruebas de funciones puras corren también con Node, sin Claude Code (`.github/scripts/pure-tests.sh`), y cubren las etiquetas de límites, la proyección, los glifos del escritorio y los textos en inglés.

## [0.16.2] - 2026-12-11

- Las consultas en segundo plano ya no dejan errores sin atender si el plugin se descarga mientras terminan (al cerrar la sesión o recargar).

## [0.16.1] - 2026-12-11

- Las pruebas se dividen por áreas (plan, límites, pie, diseño, Clawd, opciones y funciones puras).

## [0.16.0] - 2026-12-11

- Nueva opción `lang`: el panel, el comando `/ragnos` y los avisos pueden ir en inglés (`en`). Por defecto siguen en español.
- README en inglés (README.en.md).

## [0.15.0] - 2026-12-11

- Nueva opción `alerts` (desactivada por defecto): avisa cuando un límite pasa del 90 % y cuando la caché está a punto de caducar mientras no escribes.

## [0.14.0] - 2026-12-11

- Si Claude Code informa de otras ventanas de límite (semanal por modelo, gasto de una pasarela), el panel les da su propia barra.

## [0.13.6] - 2026-12-11

- La CI prueba cada lunes el plugin con la última versión de Claude Code y abre un issue si algo deja de funcionar.

## [0.13.5] - 2026-12-11

- En la app de escritorio, los símbolos del panel (✓ ► ○ ▲ ↻ ┃…) van cada uno en su celda y las barras se pintan como fondo, así que las filas ya no se descuadran si la fuente no tiene algún símbolo.

## [0.13.4] - 2026-12-10

- En la app de escritorio Clawd se pinta con bloques de fondo que llenan cada fila, sin las rayas blancas entre renglones.

## [0.13.3] - 2026-12-10

- En la app de escritorio el panel usa la fuente monoespaciada, así que el marco, las barras y el plan quedan alineados como en la terminal.
- Los bloques de Clawd ocupan siempre una columna, aunque la fuente del escritorio no los tenga.

## [0.13.2] - 2026-12-04

- El GIF del README muestra al nuevo Clawd en pixel art, con un mini-Clawd y el salto con confeti.

## [0.13.1] - 2026-12-04

- Corrige una prueba del ánimo de Clawd: recién terminado el saludo, espera en reposo.

## [0.13.0] - 2026-12-04

- Clawd se dibuja como pixel art a color, con el doble de detalle, y se anima a 5-8 cuadros por segundo mientras se ve. Las animaciones van por tiempo, así que su velocidad no depende del ritmo del panel.
- Animaciones nuevas: saluda al empezar la sesión, le siguen mini-Clawds mientras hay subagentes, lanza confeti al terminar el turno, se mece al terminar el plan, da saltitos en reposo y bota una pelota tras un rato sin turnos.
- Si el panel está cerrado o Clawd no cabe, el panel no se redibuja más de una vez por segundo.

## [0.12.0] - 2026-12-04

- Clawd reacciona a la sesión: teclea con una burbuja mientras Claude trabaja, salta al terminar cada turno, suda si un límite pasa del 80 %, se duerme si llega al 100 % y, en reposo, parpadea, mira alrededor y se estira.
- Con Clawd activado, el panel se redibuja cada segundo también en reposo para animarlo. Con `clawd` desactivado, nada cambia.

## [0.11.1] - 2026-12-04

- Los temporizadores del panel usan `$.clock.sleep` en lugar de funciones flecha con `$`, como pide el directorio de plugins. El panel se actualiza igual.
- El README explica qué envía el mod y a dónde, y qué hace con cada evento (`turn.step`, `prompt.compose`, `tool.call`).

## [0.11.0] - 2026-12-04

- Opciones en `/config`: `clawd` para ocultar a Clawd, `palette` con una paleta `sobria` en grises y `autoOpen` para no abrir el panel al empezar.

## [0.10.5] - 2026-12-04

- La CI también etiqueta las versiones anteriores que no tenían etiqueta.

## [0.10.4] - 2026-12-04

- CHANGELOG con el historial de versiones.
- La CI crea la etiqueta y la release de GitHub de cada versión nueva, y comprueba que el CHANGELOG tiene su sección.

## [0.10.3] - 2026-12-04

- GIF del panel en el README, dibujado con el código real del panel.

## [0.10.2] - 2026-12-04

- Icono del plugin y datos para el directorio de plugins de Claude (`displayName`, `homepage`, `repository`, `keywords`).
- Sección de privacidad en el README y guía para enviarlo al directorio (`docs/PUBLICAR.md`).

## [0.10.1] - 2026-12-04

- README corregido y completo: duración del turno, contexto, colores de las barras y sección de desarrollo.

## [0.10.0] - 2026-12-04

- Las lecturas del límite de 5 h se comparten entre sesiones, así que una sesión nueva no empieza la proyección de cero.
- Con muy poco alto nada queda fuera del panel: ceden su fila el título, la cabecera de límites y la línea de reinicios.
- La caché escrita sin duración conocida cuenta como 5 minutos, igual que `/cost`.
- Corrige promesas sin manejar cada 30 s y una consulta de cambios que podía quedarse bloqueada.
- La CI fija la versión de Claude Code.

## [0.9.0] - 2026-12-04

- Clawd animado cuando sobra alto: camina mientras Claude trabaja, celebra el plan terminado y espera quieto el resto del tiempo.

## [0.8.3] - 2026-12-04

- `register.tsx` dividido en módulos, sin cambios de comportamiento.

## [0.8.2] - 2026-12-04

- CI con GitHub Actions: valida el plugin, ejecuta las pruebas, compila el módulo y exige subir la versión en cada commit.

## [0.8.1] - 2026-12-04

- Sin avisos de `claude plugin validate`.

## [0.8.0] - 2026-11-30

- Proyección de 7 días, y la de 5 h con el ritmo de la última hora.
- `--` en los límites ya reiniciados, aviso si la caché es de otro modelo y crecimiento del contexto en tokens.
- Menos consultas: los agentes en espera se consultan menos y el panel se redibuja cada segundo si no hay un paso en curso.

## [0.7.0] - 2026-11-30

- Cuenta atrás de la caché, archivos con cambios sin commit junto a la rama y crecimiento del contexto en el turno.

## [0.6.0] - 2026-11-30

- Contexto en uso, aviso de agotamiento del límite de 5 h, subagentes activos, duración del turno y rama de git.

## [0.5.1] - 2026-11-30

- La caché se ve desde la primera respuesta del turno.

## [0.5.0] - 2026-11-30

- Sección PLAN y herramienta `plan`; también lee `TodoWrite` y `TaskCreate`/`TaskUpdate`.
- Quita las secciones que leían los logs, que daban cifras incompletas.
- Pruebas con `claude plugin test`.

## [0.4.2] - 2026-11-07

- Ajusta el alto útil del panel y el estado vacío del tanque de aciertos.

## [0.4.1] - 2026-11-07

- Quita la sección SEMANA 7D para dar más alto al tanque.

## [0.4.0] - 2026-11-07

- Quita el mapa de 7 días; el tanque de aciertos crece con el alto sobrante.

## [0.3.0] - 2026-11-07

- Con alto intermedio, prioriza el mapa de 7 días.

## [0.2.3] - 2026-11-07

- Corrige la carga del módulo: `$.env.get` con nombres literales.

## [0.2.2] - 2026-11-07

- README: cómo actualizar el plugin.

## [0.2.1] - 2026-11-07

- AGENTS.md con la regla de subir la versión en cada commit.

## [0.2.0] - 2026-11-07

- Modo compacto, mapa de actividad de 7 × 24 horas y su resumen.

## [0.1.0] - 2026-11-06

- Primera versión: panel lateral de uso, límites y caché.
