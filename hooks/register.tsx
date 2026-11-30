import { atom, read, update } from 'claude-code'
import type { AgentStatus, Color, EngineInterface, Register, Timer, TurnUsage, VcsWorkingCopy } from 'claude-code'
import type { CacheLife, Limit, Plan, StepStatus, Turn } from '../types'
import { addTask, clean, isFinished, padTo, planRows, replacePlan, updateTask, widthOf, wrap } from './plan'
import type { PlanRow } from './plan'

const PANE = 'ragnos-hud'
const SIDEBAR_W = 30
const INNER = SIDEBAR_W - 4
const H5 = 5 * 3600_000
const D7 = 7 * 24 * 3600_000
const REFRESH_MS = 30_000
const BLINK_MS = 500
const AGENTS_MS = 2000
const CACHE_5M = 5 * 60_000
const CACHE_1H = 3600_000
// Al empezar la ventana de 5 h, la proyección variaría demasiado.
const MIN_PROJECTION_MS = 30 * 60_000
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
- When a request takes two or more steps (several files, or a change and its check), even if it is small, publish the plan as your first action, before any other tool call: a goal and 2-8 concrete steps, in the user's language. If you need to investigate first, make that the first step and refine the plan afterwards. Skip it only for questions and single-action requests.
- Keep the step you are working on in_progress. Call again as soon as a step starts or finishes, or the plan changes: one call can finish a step and start the next, alongside your other tool calls.
- Mark a step done only once it is really finished; one that failed or was skipped is not done. Before your final reply, update the plan to match what was and was not done.
- When the user moves on to something else, publish the new plan, or send no steps if it needs none.
- Only the main conversation publishes the plan, not subagents. Don't mention these updates in your replies.`

const limits = atom({ plugin: 'ragnos-hud', key: 'limits' } as const, [], { shape: 'limits-1' })
const plan = atom({ plugin: 'ragnos-hud', key: 'plan' } as const, null, { shape: 'plan-1' })
const cacheHit = atom({ plugin: 'ragnos-hud', key: 'cacheHit' } as const, null, { shape: 'cacheHit-1' })
const cacheLife = atom({ plugin: 'ragnos-hud', key: 'cacheLife' } as const, null, { shape: 'cacheLife-1' })
const contextUsed = atom({ plugin: 'ragnos-hud', key: 'contextUsed' } as const, null, { shape: 'contextUsed-2' })
const branch = atom({ plugin: 'ragnos-hud', key: 'branch' } as const, null, { shape: 'branch-1' })
// Archivos con cambios sin commit; null si no se pudo saber.
const changes = atom({ plugin: 'ragnos-hud', key: 'changes' } as const, 0, { shape: 'changes-1' })
const turn = atom({ plugin: 'ragnos-hud', key: 'turn' } as const, null, { shape: 'turn-1' })
const agents = atom({ plugin: 'ragnos-hud', key: 'agents' } as const, 0)
const busy = atom({ plugin: 'ragnos-hud', key: 'busy' } as const, false)
const tick = atom({ plugin: 'ragnos-hud', key: 'tick' } as const, 0)

let refreshTimer: Timer | undefined
let blinkTimer: Timer | undefined
let agentsTimer: Timer | undefined
let isCheckingChanges = false
// Entrada acumulada de las respuestas del turno en curso.
let turnInput = { turnId: '', cached: 0, sent: 0 }

const redraw = ($: EngineInterface) => void update($, tick, n => (n + 1) % 1_000_000)

async function setContext($: EngineInterface, percent: number | undefined) {
  await update($, contextUsed, last =>
    percent === undefined ? null : { percent, base: Math.min(last?.base ?? percent, percent) },
  )
}

async function refreshUsage($: EngineInterface) {
  const { context, rateLimits } = await $.session.usage()
  await update($, limits, () => rateLimits)
  await setContext($, context.percent)
}

// Sin rama (detached HEAD) se muestra el commit. Fuera de un repositorio, o si falla, nada.
async function refreshBranch($: EngineInterface) {
  const copy = await $.vcs.detect({ path: '.' }).catch(() => null)
  const name = copy?.branch ?? (copy?.revision ? `@${copy.revision.slice(0, 7)}` : '')
  await update($, branch, () => clean(name) || null)
  await refreshChanges($, copy)
}

// Se usa vcs.status y no vcs.diff, que en Windows cuenta como cambios los finales de línea CRLF.
// En un repositorio grande puede tardar: no se lanza otra consulta hasta que acabe la anterior.
async function refreshChanges($: EngineInterface, copy: VcsWorkingCopy | null) {
  if (isCheckingChanges) return
  isCheckingChanges = true
  const status = copy && (await $.vcs.status({ path: copy.root, vcs: copy.vcs }).catch(() => null))
  isCheckingChanges = false
  await update($, changes, () => status?.changes?.length ?? null)
}

// Los subagentes en segundo plano pueden seguir tras el turno: se consultan hasta que no quede ninguno.
async function refreshAgents($: EngineInterface) {
  const all = await $.agent.list().catch(() => [])
  const count = all.filter(a => ACTIVE_AGENT.includes(a.status)).length
  await update($, agents, () => count)
  if (count > 0) {
    agentsTimer ??= $.clock.every(AGENTS_MS, () => void refreshAgents($))
  } else {
    agentsTimer?.cancel()
    agentsTimer = undefined
  }
}

function refreshAll($: EngineInterface) {
  void refreshUsage($)
  void refreshBranch($)
  void refreshAgents($)
}

// El panel solo se redibuja seguido durante un turno: por la duración y el paso en curso.
async function syncBlink($: EngineInterface) {
  const isWorking = await read($, busy)
  if (isWorking && !blinkTimer) {
    blinkTimer = $.clock.every(BLINK_MS, () => redraw($))
  } else if (!isWorking && blinkTimer) {
    blinkTimer.cancel()
    blinkTimer = undefined
  }
}

function inputOf(usage: TurnUsage) {
  const cached = usage.cache_read_input_tokens
  return { cached, sent: usage.input_tokens + cached + usage.cache_creation_input_tokens }
}

// Si escribió con las dos duraciones, cuenta la más corta. Si solo leyó, sigue la de la última escritura.
async function renewCache($: EngineInterface, usage: TurnUsage, at: number) {
  if (usage.cache_read_input_tokens + usage.cache_creation_input_tokens === 0) return
  const written = usage.ephemeral_5m_input_tokens ? CACHE_5M : usage.ephemeral_1h_input_tokens ? CACHE_1H : undefined
  await update($, cacheLife, (last): CacheLife | null => {
    const ttlMs = written ?? last?.ttlMs
    return ttlMs === undefined ? null : { at, ttlMs }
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
      void syncBlink($)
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
      await update($, plan, () => null)
      await syncBlink($)
    }
    return next(e)
  })

  on('session.measure', async ($, e, next) => {
    await update($, limits, () => e.rateLimits)
    await setContext($, e.context.percent)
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
    await update($, contextUsed, last => last && { ...last, base: last.percent })
    await update($, busy, () => true)
    await syncBlink($)
    // Un plan terminado se queda a la vista hasta el siguiente mensaje.
    await update($, plan, current => (current && e.text && isFinished(current) ? null : current))
    return next(e)
  })

  // La caché y el contexto cambian con cada respuesta: así también se ven en un turno largo o interrumpido.
  on('turn.step', async function* ($, e, next) {
    // Las herramientas de la respuesta anterior pueden haber cambiado la rama o los archivos.
    if (e.agentId === undefined) void refreshBranch($)
    const sentAt = await $.clock.now()
    const response = yield* next(e)
    if (e.agentId === undefined && response.usage) {
      await renewCache($, response.usage, sentAt)
      const { cached, sent } = inputOf(response.usage)
      const before = turnInput.turnId === e.turnId ? turnInput : { cached: 0, sent: 0 }
      turnInput = { turnId: e.turnId, cached: before.cached + cached, sent: before.sent + sent }
      await showCache($, turnInput)
      void refreshUsage($)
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
    await syncBlink($)
    if (e.usage) await showCache($, inputOf(e.usage))
    return next(e)
  })

  // Se responde en tool.call para no pedir permiso: solo cambia lo que muestra el panel.
  on('tool.call', { tool: 'mcp__ragnos-hud__plan' }, async ($, e) => {
    if (e.agentId !== undefined) return { deny: 'Only the main conversation publishes the plan.' }
    const { goal, steps } = e as { goal?: unknown; steps?: unknown }
    if (!Array.isArray(steps)) return { deny: '`steps` must be an array.' }
    await update($, plan, current => replacePlan(current, 'hud', goal, steps))
    return { result: 'Plan updated.' }
  })

  on('tool.call', { tool: 'TodoWrite' }, async ($, e, next) => {
    const ran = await next(e)
    if (ran.deny === undefined && !ran.isError && e.agentId === undefined) {
      await update($, plan, current => replacePlan(current, 'todo', '', e.todos))
    }
    return ran
  })

  // Los subagentes comparten la lista de tareas de la sesión, así que las suyas también cuentan.
  on('tool.call', { tool: 'TaskCreate' }, async ($, e, next) => {
    const ran = await next(e)
    if (ran.deny === undefined && !ran.isError) {
      const task = ran.result?.task
      await update($, plan, current => addTask(current, task?.id, task?.subject))
    }
    return ran
  })

  on('tool.call', { tool: 'TaskUpdate' }, async ($, e, next) => {
    const ran = await next(e)
    if (ran.deny === undefined && !ran.isError && ran.result?.success) {
      const { taskId, subject, status } = e
      await update($, plan, current => updateTask(current, { taskId, subject, status }))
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
    const rateGauge = (label: string, l: Limit, windowMs: number) => {
      const p = Math.min(100, l.percentUsed)
      const resets = l.resetsAt ? Date.parse(l.resetsAt) : NaN
      const elapsed = Number.isFinite(resets) ? Math.max(0, Math.min(1, 1 - (resets - now) / windowMs)) : NaN
      const pace = Number.isFinite(elapsed) ? (p / 100 > elapsed ? '▲' : p / 100 < elapsed ? '▼' : '=') : ' '
      const len = INNER - label.length - 1 - 6
      const fill = Math.round((p / 100) * len)
      const mark = Number.isFinite(elapsed) ? Math.min(len - 1, Math.round(elapsed * len)) : -1
      const ahead = mark >= 0 && p / 100 > elapsed
      const over = p >= 85 ? C.bad : C.warn
      const cells = []
      for (let i = 0; i < len; i++) {
        if (i === mark) cells.push(T('┃', C.text, { bold: true }))
        else if (i < fill) cells.push(T('█', ahead && i > mark ? over : C.ok))
        else if (mark >= 0 && i < mark) cells.push(T('▒', C.faint))
        else cells.push(T('░', C.faint))
      }
      const pct = `${Math.round(p)}%${pace}`.padStart(6)
      return hot([T(label + ' ', C.text, { bold: true }), ...cells, T(pct, ahead ? over : C.ok, { bold: true })])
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
      const r = l?.resetsAt ? Date.parse(l.resetsAt) : NaN
      return Number.isFinite(r) ? dur(r - now) : '--'
    }

    // Cuánto falta para agotar la ventana al ritmo medio actual; null si alcanza hasta el reinicio.
    const exhaustedIn = (l: Limit | undefined, windowMs: number) => {
      const left = l?.resetsAt ? Date.parse(l.resetsAt) - now : NaN
      const elapsed = windowMs - left
      if (!l || !(left > 0) || elapsed < MIN_PROJECTION_MS || l.percentUsed <= 0 || l.percentUsed >= 100) return null
      const ms = ((100 - l.percentUsed) * elapsed) / l.percentUsed
      return ms < left ? ms : null
    }

    const l5 = rateLimits.find(l => l.kind === 'five_hour')
    const l7 = rateLimits.find(l => l.kind === 'seven_day')
    const exhausted = exhaustedIn(l5, H5)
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
      ...(exhausted === null
        ? []
        : [hot(T(`▲ 5h al 100% en ~${dur(exhausted)}`.padEnd(INNER), C.warn, { bold: true }))]),
    ]

    // Dato a la derecha del % de una barra, de hasta 4 columnas.
    type Extra = { text: string; color: Color }
    const growth = context ? context.percent - context.base : 0
    const contextExtra: Extra | null = growth > 0 ? { text: `+${growth}`, color: C.label } : null
    const cacheExtra = ((): Extra | null => {
      if (!life) return null
      const leftMs = life.at + life.ttlMs - now
      if (leftMs <= 0) return { text: 'exp.', color: C.bad }
      const text = leftMs < 60_000 ? '<1m' : `${Math.floor(leftMs / 60_000)}m`
      return { text, color: leftMs < life.ttlMs / 5 ? C.warn : C.label }
    })()
    // Si una barra lleva un dato extra, las dos le dejan sitio para quedar alineadas.
    const extraWidth = contextExtra || cacheExtra ? 5 : 0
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
    const branchLine = branchName ? branchRow(branchName) : null
    // De más a menos importante: si falta alto, se quitan desde el final.
    const footerRows = [
      ...(agentCount > 0 ? [agentsRow()] : []),
      ...(context ? [contextRow(context)] : []),
      ...(branchLine ? [branchLine] : []),
      ...(hit === null ? [] : [cacheRow(hit)]),
    ]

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
    const kept = footerRows.slice(0, Math.max(0, room - 1 - (currentPlan ? MIN_PLAN_ROWS : 0)))
    // La rama se dibuja al final, debajo de las barras, aunque la caché se oculte antes.
    const shown = [...kept.filter(r => r !== branchLine), ...kept.filter(r => r === branchLine)]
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
