# Ragnos HUD

*[English](README.en.md)*

Panel lateral para Claude Code, con estética cyberpunk y los colores del tema activo, que muestra cómo vas con tus límites de uso, en qué está trabajando Claude y el estado de la sesión.

<p align="center"><img src="assets/panel.gif" alt="Ragnos HUD: límites, plan en curso, Clawd en pixel art caminando con un mini-Clawd mientras Claude trabaja y saltando entre confeti al terminar" width="264"></p>

- **Límites:** barras de uso de las ventanas de 5 h y 7 días, con un marcador `┃` del tiempo transcurrido para saber si vas por delante (▲) o por detrás (▼) del ritmo esperado, y cuánto falta para cada reinicio. Lo consumido por delante del ritmo se pinta en color de aviso, o de error desde el 85 %. Si una ventana ya se reinició y aún no hay datos nuevos, muestra `--`.
- **Otras ventanas:** si Claude Code informa de más límites, como uno semanal por modelo (`7o`) o el de gasto de una pasarela (`$$`), cada uno tiene su barra debajo de las de 5 h y 7 días. El de gasto no tiene marcador de ritmo y puede pasar del 100 %.
- **Proyección:** si vas a agotar una ventana antes de su reinicio, una línea más lo avisa (`▲ 5h al 100% en ~1h20m`). Es una estimación. La de 5 h usa el ritmo de la última hora o, si hay menos de 30 minutos de lecturas, el ritmo medio de la ventana, y no aparece en los primeros 30 minutos. Las lecturas se comparten entre sesiones, así que una sesión nueva no empieza de cero. La de 7 días usa siempre el ritmo medio y no aparece el primer día.
- **Plan:** el objetivo, el progreso y los pasos de la tarea actual. Solo aparece cuando hay un plan.
- **Duración del turno:** cuánto lleva el turno actual o cuánto duró el último. Está en la cabecera del plan o, si no hay plan, en el separador del pie, encima del contexto y la rama.
- **Agentes:** cuántos subagentes y compañeros de equipo siguen activos, incluidos los que esperan algo. Solo aparece si hay alguno.
- **Contexto (`ctx`):** el % de la ventana de contexto en uso y cuántos tokens creció en el turno actual o en el último (`42% +12k`). Si creció menos de unos 500 tokens, no aparece el dato; si se compacta, se cuenta desde el valor más bajo. Pasa a color de aviso al 70 % y de error al 85 %. Aparece en cuanto Claude Code informa del contexto en uso y se actualiza con cada respuesta y cada 30 segundos.
- **Caché:** una barra con el % de la entrada del turno actual (o del último) que se leyó de la caché. Aparece con la primera respuesta de Claude y se actualiza con cada una. A la derecha, cuánto falta para que caduque (`48m`) o `exp.` si ya caducó: entonces, el siguiente mensaje probablemente tendrá que procesar otra vez todo el contexto. Si cambias de modelo, pone `mod.`, porque la caché solo sirve para el modelo que la creó; puede tardar hasta 30 segundos en aparecer, y si vuelves al modelo anterior antes de que caduque, reaparece el tiempo. El tiempo se quita al compactar la conversación, hasta la siguiente respuesta.
- **Rama:** en el último renglón, la rama de git de la carpeta de la sesión, o el commit (`@23d63db`) si no hay ninguna activa, y cuántos archivos tienen cambios sin commit (`main ±3`). Una carpeta nueva cuenta como un solo cambio, y un archivo renombrado, como dos. Sin número no hay cambios, y `±?` significa que no se pudo saber. Se actualiza cada 30 segundos, cada vez que Claude consulta al modelo y al acabar el turno. Fuera de un repositorio no aparece.
- **Clawd:** si sobra alto en el panel, aparece la mascota de Claude Code encima del pie, dibujada como pixel art a color (cada celda son 2×2 píxeles) y animada a 5-8 cuadros por segundo. Si en la terminal sobran al menos 8 filas, sale al doble de tamaño, con brillo en los ojos, una sonrisa y un borde de luz; en la app de escritorio siempre se ve con ese detalle. Reacciona a lo que pasa en la sesión:

  | Qué pasa | Qué hace Clawd |
  | --- | --- |
  | Empieza la sesión | Entra caminando y saluda con un `hola!`. |
  | Claude trabaja | Camina de un lado a otro mirando hacia donde va; tras cada vuelta se para a teclear con una burbuja `(...)`. |
  | Hay subagentes activos | Le siguen hasta tres mini-Clawds dando saltitos. |
  | El turno termina | Salta unos segundos entre destellos y confeti. |
  | El plan está terminado | Levanta los brazos y se mece entre destellos hasta tu siguiente mensaje. |
  | Un límite pasa del 80 % | Tiembla, mira a los lados y suda. |
  | Un límite llega al 100 % | Se duerme, apagado, mientras suben las zetas (si Claude sigue trabajando, solo suda). |
  | Nada | Parpadea, mira alrededor, da un saltito y de vez en cuando se estira. |
  | Nada durante 3 minutos | De vez en cuando bota una pelota. |

  Con la paleta `neon` usa los colores de Clawd del tema; con la `sobria`, el color del texto y grises. Es lo primero que se oculta si falta sitio, y puedes quitarlo con la opción `clawd`. Mientras se ve, el panel se redibuja al ritmo de la animación; si no se ve, una vez por segundo, y con `clawd` desactivado, solo durante el turno.

Todos los datos se obtienen de Claude Code. El panel no lee tus logs.

### Privacidad

El plugin no se conecta a ningún servicio, no lee ni escribe archivos y no ejecuta comandos. Lo único que guarda fuera de la sesión son las lecturas del límite de 5 h de la última hora (hora y porcentaje), en el almacén local que Claude Code da a cada plugin, para que la proyección no empiece de cero en una sesión nueva.

### Qué envía y qué cambia

El panel es un mod (`hooks/register.tsx`) que solo usa operaciones de Claude Code. No hace peticiones de red propias.

| Qué envía | A dónde |
| --- | --- |
| La instrucción del plan (unas 250 palabras, en inglés) y la definición de la herramienta `plan` | Al modelo, dentro de cada petición de la sesión principal, como el resto del system prompt y las herramientas. Solo si la herramienta `plan` está disponible. |
| Las lecturas del límite de 5 h de la última hora (hora y porcentaje) | Al almacén local del plugin en tu equipo (`$.store`), que comparten tus sesiones. No sale de tu equipo. |

Lo demás solo lo lee: el uso y los límites de la sesión (`$.session.usage`), el modelo (`$.session.model`), los subagentes activos (`$.agent.list`), y la rama y los archivos con cambios de la carpeta de la sesión (`$.vcs.detect` y `$.vcs.status`, que consultan git sin cambiar nada).

Cómo trata cada evento:

- **`turn.step`:** no cambia la petición al modelo ni su respuesta, y no añade ni cambia llamadas a herramientas. Deja pasar la petición, lee de la respuesta cuántos tokens de entrada vinieron de la caché y la devuelve tal cual. Usa `turn.step` porque es el único evento con el uso de cada respuesta; con `turn.complete` la caché y el contexto no se verían durante un turno largo.
- **`prompt.compose`:** añade la instrucción del plan al final del system prompt. No cambia ni quita nada más.
- **`tool.call` de `plan`:** responde él mismo a la herramienta `plan`, que es del propio plugin y solo cambia lo que muestra el panel. No sustituye a ninguna otra herramienta.
- **`tool.call` de `TodoWrite`, `TaskCreate` y `TaskUpdate`:** dejan que la herramienta se ejecute y devuelven su resultado sin cambios; solo leen las tareas para mostrarlas en el plan.
- **`turn.start`, `turn.complete`, `session.*` y `command.run` de `/ragnos`:** solo actualizan o abren el panel.
- **Avisos (`alerts`):** si activas la opción, muestra avisos breves en la interfaz de Claude Code (`$.ui.toast`). No llegan al modelo ni a la conversación.

## El plan

| Símbolo | Significado |
| --- | --- |
| `✓` | Hecho |
| `►` | En curso (parpadea mientras Claude trabaja) |
| `‖` | Empezado, pero Claude no está trabajando |
| `○` | Pendiente |

- El plugin añade la herramienta `plan`, con la que Claude publica y actualiza los pasos, y una instrucción breve en el system prompt para que la use en tareas de varios pasos. La herramienta solo cambia el panel y no pide permiso.
- Si la sesión usa `TodoWrite` o `TaskCreate`/`TaskUpdate`, el panel también muestra esas tareas, salvo que haya un plan sin terminar publicado con la herramienta `plan`.
- Un plan sin terminar se conserva entre mensajes. Uno terminado sigue visible hasta tu siguiente mensaje, y `/clear` siempre lo quita.

## Instalación

En el prompt de una sesión de Claude Code en la terminal:

```
/plugin install ragnos-hud --marketplace cgarciagl/ragnos-hud
```

Responde `y` para añadir el marketplace y elige el ámbito (el de usuario es el primero).

Desde una shell:

```
claude plugin install ragnos-hud --marketplace cgarciagl/ragnos-hud
```

En la app de escritorio: pulsa + junto al cuadro del prompt, luego Plugins, Add marketplace con `cgarciagl/ragnos-hud` y después Add plugin.

### Actualizar

Si ya lo tienes instalado, en el prompt de una sesión de Claude Code en la terminal:

```
/plugin marketplace update ragnos-hud
/plugin manage
```

El primero trae la versión nueva del marketplace; el segundo abre la pestaña **Installed**, donde eliges `ragnos-hud` para actualizarlo. Luego ejecuta `/reload-plugins`.

Desde una shell:

```
claude plugin marketplace update ragnos-hud
claude plugin update ragnos-hud@ragnos-hud
```

La nueva versión se carga en la siguiente sesión, o al instante con `/reload-plugins` en una sesión abierta.

## Opciones

| Opción | Por defecto | Qué hace |
| --- | --- | --- |
| `clawd` | activada | Muestra a Clawd cuando sobra alto. Desactívala si prefieres el panel sin mascota. |
| `palette` | `neon` | `neon` pinta el marco y los títulos con el color de acento del tema. `sobria` deja el marco en gris, los títulos en el color del texto y las barras en gris, y solo colorea los avisos (ámbar y rojo) y los cambios sin commit. |
| `autoOpen` | activada | Abre el panel al empezar cada sesión. Si la desactivas, ábrelo con `/ragnos`. |
| `lang` | `es` | Idioma del panel, del comando `/ragnos` y de los avisos: `es` (español) o `en` (inglés). |
| `alerts` | desactivada | Muestra un aviso breve cuando un límite pasa del 90 % (uno por ventana) y cuando a la caché le queda un minuto o menos mientras no escribes (uno por cada vez que se renueva). Así te enteras aunque no mires el panel. |

Cámbialas en `/config`, en las filas de Ragnos HUD (`ragnos-hud.clawd`, `ragnos-hud.palette`, `ragnos-hud.autoOpen`, `ragnos-hud.lang` y `ragnos-hud.alerts`). El cambio se aplica sin reiniciar la sesión.

<p align="center"><img src="assets/paletas.png" alt="Paleta neon a la izquierda y paleta sobria a la derecha" width="528"></p>

## Uso

El panel se abre solo al empezar una sesión en terminales anchas, salvo que desactives `autoOpen`. Si no aparece, ábrelo con `/ragnos`.

Si la terminal es baja, el paso en curso sigue visible y los demás se resumen (`✓ 6 hechos`, `○ 4 más`). Para dejar sitio al plan, se ocultan primero la caché, luego la rama, el contexto y los agentes, y también se recorta el objetivo. Lo urgente se oculta al final: el contexto desde el 85 % y la caché cuando le queda menos de una quinta parte de su duración. Si el panel es muy bajo, se quitan además la barra de progreso del plan, la línea de reinicios, la cabecera de límites y el título, para que nada quede fuera.

## Desarrollo

Las reglas para cambiar el código están en [AGENTS.md](AGENTS.md). Antes de cada commit:

```
claude plugin validate .
claude plugin test .
```

Las pruebas de funciones puras también corren con Node, sin Claude Code: `.github/scripts/pure-tests.sh`.

Cada commit debe subir `version` en `.claude-plugin/plugin.json`, porque `claude plugin update` solo compara ese número. La CI de GitHub repite estas comprobaciones en cada push a `main` y en cada PR, y publica una release por versión con su sección de [CHANGELOG.md](CHANGELOG.md). Cada lunes prueba además el plugin con la última versión de Claude Code y abre un issue si algo deja de funcionar.

Cómo enviarlo al directorio de plugins de Claude: [docs/PUBLICAR.md](docs/PUBLICAR.md).

## Limitaciones

- El plan muestra lo que informa Claude: el panel no comprueba que un paso esté bien hecho, y alguna actualización puede llegar tarde.
- La instrucción y la herramienta ocupan algo de contexto en todas las sesiones, y cada actualización del plan es una llamada más. La instrucción pide a Claude que las envíe junto con otras herramientas, para no hacer peticiones extra, aunque el cierre del plan puede ir solo.
- La rama y los cambios sin commit usan una función experimental de Claude Code (`$.vcs`). Si cambia o falla, pueden dejar de mostrarse. En un repositorio muy grande, el número de cambios puede tardar en actualizarse.
- La caducidad de la caché es una estimación: usa la duración que indica Claude Code (5 minutos o 1 hora) y cuenta desde que se envió la última petición. Si no indica la duración, supone 5 minutos, igual que `/cost`.
- Las barras de límites solo aparecen cuando Claude Code ya ha recibido esos datos de la API.
