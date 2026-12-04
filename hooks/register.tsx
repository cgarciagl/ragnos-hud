import type { Register, Timer } from 'claude-code'
import { PANE, REFRESH_MS, SIDEBAR_W } from './config'
import { addTask, replacePlan, updateTask } from './plan'
import { hudOptions, setOptions } from './options'
import { PLAN_PROMPT, PLAN_SPEC, PLAN_TOOL } from './plan-tool'
import { renderPane } from './render'
import {
  changePlan,
  clearConversation,
  completeTurn,
  currentModel,
  forgetCache,
  loadSamples,
  measure,
  recordResponse,
  redraw,
  refreshAgents,
  refreshAll,
  refreshBranch,
  startSession,
  startTurn,
  syncRedraw,
} from './state'

// Solo enlaza los eventos de Claude Code: el estado está en state.ts y el dibujo en render.tsx.

let refreshTimer: Timer | undefined

export const register: Register = (on, options) => {
  setOptions(options)

  on('session.start', async ($, e, next) => {
    await startSession($)
    await loadSamples($)
    await $.tool.register(PLAN_SPEC)
    await $.command.register({ name: 'ragnos', description: 'Abre el panel Ragnos HUD: límites de uso, plan y estado de la sesión' })
    if (hudOptions().autoOpen) void $.ui.open({ id: PANE, title: 'RAGNOS', columns: SIDEBAR_W })
    refreshAll($)
    // Mantiene al día los datos, la cuenta atrás y el marcador de ritmo de los límites.
    refreshTimer ??= $.clock.every(REFRESH_MS, () => {
      refreshAll($)
      void syncRedraw($)
      redraw($)
    })
    return next(e)
  })

  on('session.end', async ($, e, next) => {
    // /clear no vuelve a lanzar session.start: la conversación nueva empieza sin los datos de la anterior.
    if (e.reason === 'clear') {
      await clearConversation($)
    }
    return next(e)
  })

  on('session.measure', async ($, e, next) => {
    await measure($, e.rateLimits, e.context)
    return next(e)
  })

  // Al compactar, la caché de la conversación anterior deja de servir. `precompute` no la cambia.
  on('session.compact', async ($, e, next) => {
    const result = await next(e)
    if (e.agentId === undefined && e.trigger !== 'precompute' && result.skip === undefined) {
      await forgetCache($)
    }
    return result
  })

  on('command.run', { command: 'ragnos' }, async $ => {
    await $.ui.open({ id: PANE, title: 'RAGNOS', columns: SIDEBAR_W })
    refreshAll($)
    return { text: 'Ragnos HUD abierto.' }
  })

  on('prompt.compose', async ($, e, next) => {
    const composed = await next(e)
    if (!e.tools.includes(PLAN_TOOL)) return composed
    return { sections: [...composed.sections, { id: 'ragnos-hud:plan', text: PLAN_PROMPT, scope: 'session' as const }] }
  })

  on('turn.start', async ($, e, next) => {
    if (e.agentId !== undefined) {
      void refreshAgents($)
      return next(e)
    }
    await startTurn($, !!e.text)
    return next(e)
  })

  // La caché y el contexto cambian con cada respuesta: así también se ven en un turno largo o interrumpido.
  on('turn.step', async function* ($, e, next) {
    // Las herramientas de la respuesta anterior pueden haber cambiado la rama o los archivos.
    if (e.agentId === undefined) void refreshBranch($, true)
    // El modelo se consulta en paralelo para no retrasar la petición.
    const at = await $.clock.now()
    const model = e.agentId === undefined ? currentModel($) : null
    const response = yield* next(e)
    if (e.agentId === undefined && response.usage) {
      await recordResponse($, e.turnId, response.usage, { at, model: await model })
    }
    return response
  })

  on('turn.complete', async ($, e, next) => {
    if (e.agentId !== undefined) {
      const ended = await next(e)
      void refreshAgents($)
      return ended
    }
    await completeTurn($, e.durationMs, e.usage)
    return next(e)
  })

  // Se responde en tool.call para no pedir permiso: solo cambia lo que muestra el panel.
  on('tool.call', { tool: 'mcp__ragnos-hud__plan' }, async ($, e) => {
    if (e.agentId !== undefined) return { deny: 'Only the main conversation publishes the plan.' }
    const { goal, steps } = e as { goal?: unknown; steps?: unknown }
    if (!Array.isArray(steps)) return { deny: '`steps` must be an array.' }
    await changePlan($, current => replacePlan(current, 'hud', goal, steps))
    return { result: 'Plan updated.' }
  })

  on('tool.call', { tool: 'TodoWrite' }, async ($, e, next) => {
    const ran = await next(e)
    if (ran.deny === undefined && !ran.isError && e.agentId === undefined) {
      await changePlan($, current => replacePlan(current, 'todo', '', e.todos))
    }
    return ran
  })

  // Los subagentes comparten la lista de tareas de la sesión, así que las suyas también cuentan.
  on('tool.call', { tool: 'TaskCreate' }, async ($, e, next) => {
    const ran = await next(e)
    if (ran.deny === undefined && !ran.isError) {
      const task = ran.result?.task
      await changePlan($, current => addTask(current, task?.id, task?.subject))
    }
    return ran
  })

  on('tool.call', { tool: 'TaskUpdate' }, async ($, e, next) => {
    const ran = await next(e)
    if (ran.deny === undefined && !ran.isError && ran.result?.success) {
      const { taskId, subject, status } = e
      await changePlan($, current => updateTask(current, { taskId, subject, status }))
    }
    return ran
  })

  on('ui.render', { component: 'Pane', requestId: PANE }, ($, e) => renderPane($, e))
}
