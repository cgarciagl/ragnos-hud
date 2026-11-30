import { atom, read, update } from 'claude-code'
import type { AgentStatus, Color, EngineInterface, Register, Timer, TurnUsage, VcsWorkingCopy } from 'claude-code'
import type { CacheLife, ContextUse, Limit, Plan, StepStatus, Turn } from '../types'
import { addTask, clean, isFinished, padTo, planRows, replacePlan, updateTask, widthOf, wrap } from './plan'
import type { PlanRow } from './plan'
import { addSample, exhaustedIn, MIN_PROJECTION_MS, recentPace, resetOf } from './usage'

const PANE = 'ragnos-hud'
const SIDEBAR_W = 30
const INNER = SIDEBAR_W - 4
const H5 = 5 * 3600_000
const D1 = 24 * 3600_000
const D7 = 7 * D1
const REFRESH_MS = 30_000
const BLINK_MS = 500
const SECOND_MS = 1000
const AGENTS_MS = 2000
const WAITING_AGENTS_MS = 10_000
const CACHE_5M = 5 * 60_000
const CACHE_1H = 3600_000
// Filas que se reservan para el plan antes de mostrar las del pie.
const MIN_PLAN_ROWS = 6

// Colores del tema activo de Claude Code: el panel cambia con /theme.
const C = {
  frame: 'promptBorder',
  accent: 'claude',
  text: 'text',
  label: 'inactive',
  faint: 'subtle',
  ok: 'success',
  warn: 'warning',
  bad: 'error',
} as const satisfies Record<string, Color>

const HEADER = '▓▒░ RAGNOS HUD ░▒▓'
// Sin emojis (▶, ⏸): algunas terminales los dibujan a doble ancho y descuadran el marco.
const ACTIVE = ['►', '▻']
const PAUSED = '‖'
const MARK = { done: '✓', pending: '○', mixed: '…' } as const

const ACTIVE_AGENT: readonly AgentStatus[] = ['pending', 'running', 'waiting']

const PLAN_TOOL = 'mcp__ragnos-hud__plan'
const PLAN_SPEC = {
  name: 'plan',
  description:
    "Show your current plan in the user's side panel. Every call replaces the whole plan; an empty `steps` removes it.",
  inputSchema: {
    type: 'object',
    properties: {
      goal: { type: 'string', description: 'What the task achieves, in under 50 characters' },
      steps: {
        type: 'array',
        items: {
          type: 'object',
          properties: {
            text: { type: 'string', description: 'The step, in under 50 characters' },
            status: { type: 'string', enum: ['pending', 'in_progress', 'done'] },
          },
          required: ['text', 'status'],
        },
      },
    },
    required: ['goal', 'steps'],
  },
  isDeferred: false,
}
const PLAN_PROMPT = `# Plan panel
The user relies on a side panel to see what you are doing, what is done and what is left. It shows only the plan you publish with ${PLAN_TOOL}; nothing else you write updates it.
- When a request takes two or more steps (several files, or a change and its check), even if it is small, publish the plan first, in the same response as your first other tool calls: a goal and 2-8 concrete steps, in the user's language. If you need to investigate first, make that the first step and refine the plan afterwards. Don't add a step for writing your reply. Skip the plan only for questions and single-action requests.
- Keep the step you are working on in_progress. Update the plan when a step starts or finishes, or the plan changes, always in the same response as your next tool calls: one call can finish a step and start the next. Only the update that closes or clears the plan may go alone, if no other call is left to make.
- Mark a step done only once it is really finished; one that failed or was skipped is not done. Before your final reply, update the plan to match what was and was not done.
- When the user moves on to something else, publish the new plan, or send no steps if an unfinished plan no longer applies. A finished one clears itself.
- Only the main conversation publishes the plan, not subagents. Don't mention these updates in your replies.`

const limits = atom({ plugin: 'ragnos-hud', key: 'limits' } as const, [], { shape: 'limits-1' })
const plan = atom({ plugin: 'ragnos-hud', key: 'plan' } as const, null, { shape: 'plan-1' })
const cacheHit = atom({ plugin: 'ragnos-hud', key: 'cacheHit' } as const, null, { shape: 'cacheHit-1' })
const cacheLife = atom({ plugin: 'ragnos-hud', key: 'cacheLife' } as const, null, { shape: 'cacheLife-2' })
// El modelo de la sesión, como lo muestra /model; null si no se pudo saber.
const model = atom({ plugin: 'ragnos-hud', key: 'model' } as const, null, { shape: 'model-1' })
// Lecturas del límite de 5 h en la última hora, para la proyección.
const samples = atom({ plugin: 'ragnos-hud', key: 'samples' } as const, [], { shape: 'samples-1' })
const contextUsed = atom({ plugin: 'ragnos-hud', key: 'contextUsed' } as const, null, { shape: 'contextUsed-3' })
const branch = atom({ plugin: 'ragnos-hud', key: 'branch' } as const, null, { shape: 'branch-1' })
// Archivos con cambios sin commit; null si no se pudo saber.
const changes = atom({ plugin: 'ragnos-hud', key: 'changes' } as const, 0, { shape: 'changes-1' })
const turn = atom({ plugin: 'ragnos-hud', key: 'turn' } as const, null, { shape: 'turn-1' })
const agents = atom({ plugin: 'ragnos-hud', key: 'agents' } as const, 0)
const busy = atom({ plugin: 'ragnos-hud', key: 'busy' } as const, false)
const tick = atom({ plugin: 'ragnos-hud', key: 'tick' } as const, 0)

// Temporizador que puede cambiar de ritmo. Con `null` se detiene.
type Pulse = { timer?: Timer; ms: number | null }
function setPulse($: EngineInterface, pulse: Pulse, ms: number | null, fn: () => void) {
  if (pulse.ms === ms) return
  pulse.timer?.cancel()
  pulse.timer = ms === null ? undefined : $.clock.every(ms, fn)
  pulse.ms = ms
}

let refreshTimer: Timer | undefined
const redrawPulse: Pulse = { ms: null }
const agentsPulse: Pulse = { ms: null }
let isCheckingChanges = false
// Consulta de cambios pedida mientras había otra en marcha.
let queuedCheck: { copy: VcsWorkingCopy | null } | undefined
// Entrada acumulada de las respuestas del turno en curso.
let turnInput = { turnId: '', cached: 0, sent: 0 }

const redraw = ($: EngineInterface) => void update($, tick, n => (n + 1) % 1_000_000)

async function setContext($: EngineInterface, { percent, tokens }: { percent?: number; tokens?: number }) {
  await update($, contextUsed, (last): ContextUse | null =>
    percent === undefined || tokens === undefined
      ? null
      : { percent, tokens, base: Math.min(last?.base ?? tokens, tokens) },
  )
}

const currentModel = ($: EngineInterface) => $.session.model().catch(() => null)

async function refreshModel($: EngineInterface) {
  const name = await currentModel($)
  await update($, model, () => name)
}

async function refreshUsage($: EngineInterface) {
  const { context, rateLimits } = await $.session.usage()
  await update($, limits, () => rateLimits)
  await setContext($, context)
  return rateLimits
}

// Solo tras una respuesta: es cuando los límites están al día.
async function sampleUsage($: EngineInterface) {
  const l5 = (await refreshUsage($)).find(l => l.kind === 'five_hour')
  const at = await $.clock.now()
  const resetsAt = resetOf(l5)
  if (l5 && resetsAt > at) await update($, samples, list => addSample(list, { at, percent: l5.percentUsed, resetsAt }))
}

// Sin rama (detached HEAD) se muestra el commit. Fuera de un repositorio, o si falla, nada.
async function refreshBranch($: EngineInterface, canQueue = false) {
  const copy = await $.vcs.detect({ path: '.' }).catch(() => null)
  const name = copy?.branch ?? (copy?.revision ? `@${copy.revision.slice(0, 7)}` : '')
  await update($, branch, () => clean(name) || null)
  await refreshChanges($, copy, canQueue)
}

// Se usa vcs.status y no vcs.diff, que en Windows cuenta como cambios los finales de línea CRLF.
// En un repositorio grande puede tardar, así que nunca hay dos consultas a la vez. Si Claude pudo cambiar
// algo mientras tanto (`canQueue`), se repite al acabar. El temporizador no la repite, para no consultar
// sin parar.
async function refreshChanges($: EngineInterface, copy: VcsWorkingCopy | null, canQueue: boolean) {
  if (isCheckingChanges) {
    if (canQueue) queuedCheck = { copy }
    return
  }
  isCheckingChanges = true
  const status = copy && (await $.vcs.status({ path: copy.root, vcs: copy.vcs }).catch(() => null))
  await update($, changes, () => status?.changes?.length ?? null)
  isCheckingChanges = false
  const queued = queuedCheck
  queuedCheck = undefined
  if (queued) await refreshChanges($, queued.copy, false)
}

// Los subagentes en segundo plano pueden seguir tras el turno: se consultan hasta que no quede ninguno,
// y con menos frecuencia si todos están en espera.
async function refreshAgents($: EngineInterface) {
  const all = await $.agent.list().catch(() => [])
  const active = all.filter(a => ACTIVE_AGENT.includes(a.status))
  await update($, agents, () => active.length)
  const areWaiting = active.every(a => a.status === 'waiting')
  const ms = active.length === 0 ? null : areWaiting ? WAITING_AGENTS_MS : AGENTS_MS
  setPulse($, agentsPulse, ms, () => void refreshAgents($))
}

function refreshAll($: EngineInterface) {
  void refreshUsage($)
  void refreshModel($)
  void refreshBranch($)
  void refreshAgents($)
}

// Durante un turno, el panel se redibuja cada segundo por la duración, o más seguido si hay un paso
// parpadeando.
async function syncRedraw($: EngineInterface) {
  const isWorking = await read($, busy)
  const current = await read($, plan)
  const isBlinking = current?.steps.some(s => s.status === 'in_progress')
  setPulse($, redrawPulse, isWorking ? (isBlinking ? BLINK_MS : SECOND_MS) : null, () => redraw($))
}

async function changePlan($: EngineInterface, change: (current: Plan | null) => Plan | null) {
  await update($, plan, change)
  await syncRedraw($)
}

function inputOf(usage: TurnUsage) {
  const cached = usage.cache_read_input_tokens
  return { cached, sent: usage.input_tokens + cached + usage.cache_creation_input_tokens }
}

// Si escribió con las dos duraciones, cuenta la más corta. Si solo leyó, sigue la de la última escritura.
async function renewCache($: EngineInterface, usage: TurnUsage, sent: { at: number; model: string | null }) {
  if (usage.cache_read_input_tokens + usage.cache_creation_input_tokens === 0) return
  const written = usage.ephemeral_5m_input_tokens ? CACHE_5M : usage.ephemeral_1h_input_tokens ? CACHE_1H : undefined
  await update($, cacheLife, (last): CacheLife | null => {
    const ttlMs = written ?? last?.ttlMs
    return ttlMs === undefined ? null : { ...sent, ttlMs }
  })
}

async function showCache($: EngineInterface, { cached, sent }: { cached: number; sent: number }) {
  if (sent > 0) await update($, cacheHit, () => (cached / sent) * 100)
}

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    await update($, busy, () => false)
    await update($, turn, last => (last?.durationMs === undefined ? null : last))
    await $.tool.register(PLAN_SPEC)
    await $.command.register({ name: 'ragnos', description: 'Abre el panel Ragnos HUD: límites de uso, plan y estado de la sesión' })
    void $.ui.open({ id: PANE, title: 'RAGNOS', columns: SIDEBAR_W })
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
      await update($, busy, () => false)
      await update($, cacheHit, () => null)
      await update($, cacheLife, () => null)
      await update($, contextUsed, () => null)
      await update($, turn, () => null)
      await changePlan($, () => null)
    }
    return next(e)
  })

  on('session.measure', async ($, e, next) => {
    await update($, limits, () => e.rateLimits)
    await setContext($, e.context)
    return next(e)
  })

  // Al compactar, la caché de la conversación anterior deja de servir. `precompute` no la cambia.
  on('session.compact', async ($, e, next) => {
    const result = await next(e)
    if (e.agentId === undefined && e.trigger !== 'precompute' && result.skip === undefined) {
      await update($, cacheLife, () => null)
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
    const startedAt = await $.clock.now()
    await update($, turn, (): Turn => ({ startedAt }))
    await update($, contextUsed, last => last && { ...last, base: last.tokens })
    await update($, busy, () => true)
    // Un plan terminado se queda a la vista hasta el siguiente mensaje.
    await changePlan($, current => (current && e.text && isFinished(current) ? null : current))
    return next(e)
  })

  // La caché y el contexto cambian con cada respuesta: así también se ven en un turno largo o interrumpido.
  on('turn.step', async function* ($, e, next) {
    // Las herramientas de la respuesta anterior pueden haber cambiado la rama o los archivos.
    if (e.agentId === undefined) void refreshBranch($, true)
    const sent = { at: await $.clock.now(), model: await currentModel($) }
    const response = yield* next(e)
    if (e.agentId === undefined && response.usage) {
      await update($, model, () => sent.model)
      await renewCache($, response.usage, sent)
      const input = inputOf(response.usage)
      const before = turnInput.turnId === e.turnId ? turnInput : { cached: 0, sent: 0 }
      turnInput = { turnId: e.turnId, cached: before.cached + input.cached, sent: before.sent + input.sent }
      await showCache($, turnInput)
      void sampleUsage($)
    }
    return response
  })

  on('turn.complete', async ($, e, next) => {
    if (e.agentId !== undefined) {
      const ended = await next(e)
      void refreshAgents($)
      return ended
    }
    const { durationMs } = e
    await update($, turn, (last): Turn => ({ startedAt: last?.startedAt ?? 0, durationMs }))
    await update($, busy, () => false)
    await syncRedraw($)
    // Si se interrumpe una herramienta, no hay otra respuesta que actualice la rama y los cambios.
    void refreshBranch($, true)
    if (e.usage) await showCache($, inputOf(e.usage))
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

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const { Box, Text } = $.ui.resolve(e)
    const rateLimits = await read($, limits)
    const currentPlan = await read($, plan)
    const hit = await read($, cacheHit)
    const context = await read($, contextUsed)
    const life = await read($, cacheLife)
    const modelName = await read($, model)
    const paceSamples = await read($, samples)
    const branchName = await read($, branch)
    const changeCount = await read($, changes)
    const agentCount = await read($, agents)
    const lastTurn = await read($, turn)
    const isBusy = await read($, busy)
    const t = await read($, tick)
    const now = await $.clock.now()
    const W = SIDEBAR_W

    const T = (txt: string, color: Color, o: { bold?: boolean } = {}) => (
      <Text color={color} bold={o.bold}>
        {txt}
      </Text>
    )
    const edge = (children: any) => (
      <Box width={W}>
        {T('║ ', C.frame)}
        {children}
        {T(' ║', C.frame)}
      </Box>
    )
    // Bordes de la sección LÍMITES: gruesos y en el color de acento para distinguirla.
    const hot = (children: any) => (
      <Box width={W}>
        {T('┃ ', C.accent, { bold: true })}
        {children}
        {T(' ┃', C.accent, { bold: true })}
      </Box>
    )
    // Separador con un título a la izquierda y la duración del turno a la derecha, ambos opcionales.
    const rule = (title: string, time: string) => {
      const start = title ? `╠═[ ${title} ]` : '╠'
      const end = time ? '═╣' : '╣'
      return (
        <Box width={W}>
          {T(start, title ? C.accent : C.frame, { bold: !!title })}
          {T('═'.repeat(W - start.length - time.length - end.length), C.frame)}
          {T(time, isBusy ? C.accent : C.label)}
          {T(end, C.frame)}
        </Box>
      )
    }
    const frame = (l: string, r: string) => <Box width={W}>{T(l + '═'.repeat(W - 2) + r, C.frame)}</Box>
    const bar = (fraction: number, len: number, color: Color) => {
      const n = Math.round(Math.max(0, Math.min(1, fraction)) * len)
      return [T('█'.repeat(n), color), T('░'.repeat(len - n), C.faint)]
    }

    // Barra de rate con "ritmo": un marcador ┃ indica cuánto de la ventana ha transcurrido.
    //  - Consumo por detrás del tiempo: el tramo entre el relleno y el marcador sale ▒ (margen libre).
    //  - Consumo por delante: lo que rebasa el marcador se pinta en ámbar/rojo (exceso).
    // El % lleva ▲ (adelantado) o ▼ (con margen) respecto al ritmo esperado.
    // Si la ventana ya se reinició, el % es de la anterior: se muestra -- hasta que lleguen datos nuevos.
    const rateGauge = (label: string, l: Limit, windowMs: number) => {
      const resets = resetOf(l)
      const len = INNER - label.length - 1 - 6
      const name = T(label + ' ', C.text, { bold: true })
      if (resets <= now) return hot([name, T('░'.repeat(len), C.faint), T('-- '.padStart(6), C.label)])
      const p = Math.min(100, l.percentUsed)
      const elapsed = Number.isFinite(resets) ? Math.max(0, Math.min(1, 1 - (resets - now) / windowMs)) : NaN
      const pace = Number.isFinite(elapsed) ? (p / 100 > elapsed ? '▲' : p / 100 < elapsed ? '▼' : '=') : ' '
      const fill = Math.round((p / 100) * len)
      const mark = Number.isFinite(elapsed) ? Math.min(len - 1, Math.round(elapsed * len)) : -1
      const ahead = mark >= 0 && p / 100 > elapsed
      const over = p >= 85 ? C.bad : C.warn
      // Las celdas seguidas con el mismo aspecto van en un solo Text.
      const runs: { cell: string; count: number; color: Color }[] = []
      const add = (cell: string, color: Color) => {
        const last = runs.at(-1)
        if (last?.cell === cell && last.color === color) last.count++
        else runs.push({ cell, count: 1, color })
      }
      for (let i = 0; i < len; i++) {
        if (i === mark) add('┃', C.text)
        else if (i < fill) add('█', ahead && i > mark ? over : C.ok)
        else if (i < mark) add('▒', C.faint)
        else add('░', C.faint)
      }
      const cells = runs.map(({ cell, count, color }) => T(cell.repeat(count), color, { bold: cell === '┃' }))
      const pct = `${Math.round(p)}%${pace}`.padStart(6)
      return hot([name, ...cells, T(pct, ahead ? over : C.ok, { bold: true })])
    }

    const dur = (ms: number) => {
      const m = Math.max(0, Math.floor(ms / 60_000))
      const d = Math.floor(m / 1440)
      const hh = Math.floor((m % 1440) / 60)
      return d ? `${d}d${String(hh).padStart(2, '0')}h` : hh ? `${hh}h${String(m % 60).padStart(2, '0')}m` : `${m}m`
    }
    const turnTime = (ms: number) => {
      const s = Math.max(0, Math.floor(ms / 1000))
      return s >= 3600 ? dur(ms) : s >= 60 ? `${Math.floor(s / 60)}m${String(s % 60).padStart(2, '0')}s` : `${s}s`
    }
    const resetIn = (l?: Limit) => {
      const left = resetOf(l) - now
      return left > 0 ? dur(left) : '--'
    }

    const l5 = rateLimits.find(l => l.kind === 'five_hour')
    const l7 = rateLimits.find(l => l.kind === 'seven_day')
    // En 7 días se usa el ritmo medio: el de la última hora no cuenta las pausas ni las noches.
    const pace5 = recentPace(paceSamples, l5, now)
    const exhausted = [
      { label: '5h', ms: exhaustedIn(l5, now, { windowMs: H5, minElapsedMs: MIN_PROJECTION_MS, pace: pace5 }) },
      { label: '7d', ms: exhaustedIn(l7, now, { windowMs: D7, minElapsedMs: D1, pace: null }) },
    ]
    const limitsHead = '┣━┫ LÍMITES ┣'
    const limitsSection = [
      <Box width={W}>{T(limitsHead + '━'.repeat(W - limitsHead.length - 1) + '┫', C.accent, { bold: true })}</Box>,
      ...(l5 ? [rateGauge('5h', l5, H5)] : []),
      ...(l7 ? [rateGauge('7d', l7, D7)] : []),
      l5 || l7
        ? hot([
            T('↻ ', C.accent, { bold: true }),
            T(`5h ${resetIn(l5)} · 7d ${resetIn(l7)}`.padEnd(INNER - 2), C.label),
          ])
        : hot(T('sin datos de límites aún'.padEnd(INNER), C.faint)),
      ...exhausted.flatMap(({ label, ms }) =>
        ms === null ? [] : [hot(T(`▲ ${label} al 100% en ~${dur(ms)}`.padEnd(INNER), C.warn, { bold: true }))],
      ),
    ]

    // Dato a la derecha del % de una barra.
    type Extra = { text: string; color: Color }
    const grownK = context ? Math.round((context.tokens - context.base) / 1000) : 0
    const grown = grownK >= 1000 ? `${(grownK / 1000).toFixed(1)}M` : `${grownK}k`
    const contextExtra: Extra | null = grownK > 0 ? { text: `+${grown}`, color: C.label } : null
    // La caché solo sirve para el modelo que la creó: si se vuelve a él, la cuenta atrás reaparece.
    const isOtherModel = !!life?.model && !!modelName && life.model !== modelName
    const cacheLeftMs = life ? life.at + life.ttlMs - now : 0
    const isCacheExpiring = !!life && !isOtherModel && cacheLeftMs > 0 && cacheLeftMs < life.ttlMs / 5
    const cacheExtra = ((): Extra | null => {
      if (!life) return null
      if (cacheLeftMs <= 0) return { text: 'exp.', color: C.bad }
      if (isOtherModel) return { text: 'mod.', color: C.bad }
      const text = cacheLeftMs < 60_000 ? '<1m' : `${Math.floor(cacheLeftMs / 60_000)}m`
      return { text, color: isCacheExpiring ? C.warn : C.label }
    })()
    // Si una barra lleva un dato extra, las dos le dejan sitio para quedar alineadas. El ancho mínimo evita
    // que las barras cambien de tamaño a cada momento.
    const extras = [contextExtra, cacheExtra].flatMap(extra => (extra ? [extra.text.length + 1] : []))
    const extraWidth = extras.length ? Math.max(5, ...extras) : 0
    const meter = (label: string, percent: number, color: Color, extra: Extra | null) => {
      const pct = `${Math.round(percent)}%`.padStart(5)
      return edge([
        T(label, C.label),
        ...bar(percent / 100, INNER - label.length - pct.length - extraWidth, color),
        T(pct, color, { bold: true }),
        T((extra ? ` ${extra.text}` : '').padEnd(extraWidth), extra?.color ?? C.label),
      ])
    }
    const contextRow = ({ percent }: { percent: number }) =>
      meter('ctx   ', percent, percent >= 85 ? C.bad : percent >= 70 ? C.warn : C.ok, contextExtra)
    const cacheRow = (percent: number) =>
      meter('caché ', percent, percent >= 80 ? C.ok : percent >= 50 ? C.warn : C.bad, cacheExtra)
    const agentsRow = () => {
      const text = agentCount === 1 ? '1 agente activo' : `${agentCount} agentes activos`
      return edge([T('► ', C.accent, { bold: true }), T(padTo(text, INNER - 2), C.text)])
    }
    const branchRow = (name: string) => {
      const label = 'rama  '
      const count = changeCount === null ? ' ±?' : changeCount > 999 ? ' ±999+' : changeCount ? ` ±${changeCount}` : ''
      const width = INNER - label.length - count.length
      const text = wrap(name, width, 1).join('')
      return edge([
        T(label, C.label),
        T(text, C.text),
        T(count, changeCount === null ? C.label : C.warn),
        T(padTo('', width - widthOf(text)), C.text),
      ])
    }
    const agentsLine = agentCount > 0 ? agentsRow() : null
    const contextLine = context ? contextRow(context) : null
    const cacheLine = hit === null ? null : cacheRow(hit)
    const branchLine = branchName ? branchRow(branchName) : null
    // De más a menos importante, con lo urgente primero: si falta alto, se quitan desde el final.
    const byPriority = new Set([
      context && context.percent >= 85 ? contextLine : null,
      isCacheExpiring ? cacheLine : null,
      agentsLine,
      contextLine,
      branchLine,
      cacheLine,
    ])
    byPriority.delete(null)

    const stepLook = (status: StepStatus): { mark: string; markColor: Color; color: Color; bold: boolean } => {
      if (status === 'done') return { mark: MARK.done, markColor: C.ok, color: C.label, bold: false }
      if (status === 'pending') return { mark: MARK.pending, markColor: C.label, color: C.text, bold: false }
      return isBusy
        ? { mark: ACTIVE[t % ACTIVE.length]!, markColor: C.accent, color: C.text, bold: true }
        : { mark: PAUSED, markColor: C.warn, color: C.text, bold: true }
    }
    const planRow = (row: PlanRow) => {
      if (row.kind === 'summary') {
        return [edge(T(padTo(`${MARK[row.status]} ${row.text}`, INNER), C.label))]
      }
      const look = stepLook(row.status)
      return row.lines.map((line, i) =>
        edge([
          T(i === 0 ? look.mark + ' ' : '  ', look.markColor, { bold: true }),
          T(padTo(line, INNER - 2), look.color, { bold: look.bold }),
        ]),
      )
    }
    const turnMs = lastTurn && (lastTurn.durationMs ?? now - lastTurn.startedAt)
    const time = turnMs === null ? '' : ` ${turnTime(turnMs)} `
    // `room`: filas disponibles para toda la sección. Si faltan, primero se recorta el objetivo.
    const planSection = ({ goal, steps }: Plan, room: number) => {
      const done = steps.filter(s => s.status === 'done').length
      const count = ` ${done}/${steps.length}`
      const isDone = done === steps.length
      const goalLines = room >= 10 ? 2 : room >= 6 ? 1 : 0
      const goalRows = wrap(goal, INNER, goalLines).map(line => edge(T(padTo(line, INNER), C.text, { bold: true })))
      return [
        rule('PLAN', time),
        ...goalRows,
        edge([
          ...bar(done / steps.length, INNER - count.length, isDone ? C.ok : C.accent),
          T(count, isDone ? C.ok : C.text, { bold: true }),
        ]),
        ...planRows(steps, INNER - 2, room - 2 - goalRows.length).flatMap(planRow),
      ]
    }

    // Filas fijas: marco (2), cabecera (1) y límites. El pie usa lo que sobra tras reservar las del plan.
    const bodyRows = e.props.scroll.bodyRows
    const room = (bodyRows > 0 ? bodyRows : Infinity) - 3 - limitsSection.length
    const kept = [...byPriority].slice(0, Math.max(0, room - 1 - (currentPlan ? MIN_PLAN_ROWS : 0)))
    // El orden en pantalla es fijo, aunque cambie la prioridad.
    const shown = [agentsLine, contextLine, cacheLine, branchLine].filter(row => kept.includes(row))
    // La duración va en la cabecera del plan o, si no hay plan, en el separador del pie.
    const hasFooter = shown.length > 0 || (!currentPlan && time !== '')
    const footer = hasFooter ? [rule('', currentPlan ? '' : time), ...shown] : []
    const left = Math.floor((INNER - HEADER.length) / 2)

    return (
      <Box flexDirection="column" width={W} flexShrink={0} flexGrow={0}>
        {frame('╔', '╗')}
        {edge(T((' '.repeat(left) + HEADER).padEnd(INNER), C.accent, { bold: true }))}
        {limitsSection}
        {currentPlan ? planSection(currentPlan, room - footer.length) : null}
        {footer}
        {frame('╚', '╝')}
      </Box>
    )
  })
}
