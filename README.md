# Ragnos HUD

Panel lateral para Claude Code, con estética cyberpunk y los colores del tema activo, que muestra cómo vas con tus límites de uso y en qué está trabajando Claude.

- **Límites:** barras de uso de las ventanas de 5 h y 7 días, con un marcador `┃` del tiempo transcurrido para saber si vas por delante (▲) o por detrás (▼) del ritmo esperado, y cuánto falta para cada reinicio.
- **Plan:** el objetivo, el progreso y los pasos de la tarea actual. Solo aparece cuando hay un plan.
- **Caché:** una barra con el % de la entrada del turno actual (o del último) que se leyó de la caché. Aparece con la primera respuesta de Claude y se actualiza con cada una.

Los límites, el plan y la caché se obtienen de la propia sesión de Claude Code. El panel no lee tus logs.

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

## Uso

El panel se abre solo al empezar una sesión en terminales anchas. Si no aparece, ábrelo con `/ragnos`.

Si la terminal es baja, el paso en curso sigue visible y los demás se resumen (`✓ 6 hechos`, `○ 4 más`). Si hace falta más espacio, se recorta el objetivo y se oculta la caché.

## Limitaciones

- El plan muestra lo que informa Claude: el panel no comprueba que un paso esté bien hecho, y alguna actualización puede llegar tarde.
- La instrucción y la herramienta ocupan algo de contexto en todas las sesiones, y cada actualización del plan es una llamada más.
- Las barras de límites solo aparecen cuando Claude Code ya ha recibido esos datos de la API.
