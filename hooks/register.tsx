import { atom, read, update } from 'claude-code'
import type { Color, EngineInterface, Register, Timer, TurnUsage } from 'claude-code'
import type { Limit, Plan, StepStatus } from '../types'
import { addTask, isFinished, padTo, planRows, replacePlan, updateTask, wrap } from './plan'
import type { PlanRow } from './plan'

const PANE = 'ragnos-hud'
const SIDEBAR_W = 30
const INNER = SIDEBAR_W - 4
const H5 = 5 * 3600_000
const D7 = 7 * 24 * 3600_000
const REFRESH_MS = 30_000
const BLINK_MS = 500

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
const busy = atom({ plugin: 'ragnos-hud', key: 'busy' } as const, false)
const tick = atom({ plugin: 'ragnos-hud', key: 'tick' } as const, 0)

let refreshTimer: Timer | undefined
let blinkTimer: Timer | undefined
// Entrada acumulada de las respuestas del turno en curso.
let turnInput = { turnId: '', cached: 0, sent: 0 }

const redraw = ($: EngineInterface) => void update($, tick, n => (n + 1) % 1_000_000)

async function refreshLimits($: EngineInterface) {
  const { rateLimits } = await $.session.usage()
  await update($, limits, () => rateLimits)
}

// El panel solo se redibuja seguido mientras Claude trabaja en un paso.
async function syncBlink($: EngineInterface) {
  const current = await read($, plan)
  const isWorking = (await read($, busy)) && !!current?.steps.some(s => s.status === 'in_progress')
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

async function showCache($: EngineInterface, { cached, sent }: { cached: number; sent: number }) {
  if (sent > 0) await update($, cacheHit, () => (cached / sent) * 100)
}

async function changePlan($: EngineInterface, change: (current: Plan | null) => Plan | null) {
  await update($, plan, change)
  await syncBlink($)
}

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    await update($, busy, () => false)
    await $.tool.register(PLAN_SPEC)
    await $.command.register({ name: 'ragnos', description: 'Abre el panel Ragnos HUD: límites de uso y plan actual' })
    void $.ui.open({ id: PANE, title: 'RAGNOS', columns: SIDEBAR_W })
    void refreshLimits($)
    // Mantiene al día la cuenta atrás y el marcador de ritmo de los límites.
    refreshTimer ??= $.clock.every(REFRESH_MS, () => {
      void refreshLimits($)
      void syncBlink($)
      redraw($)
    })
    return next(e)
  })

  on('session.end', async ($, e, next) => {
    // /clear no vuelve a lanzar session.start: la conversación nueva empieza sin plan ni caché.
    if (e.reason === 'clear') {
      await update($, busy, () => false)
      await update($, cacheHit, () => null)
      await changePlan($, () => null)
    }
    return next(e)
  })

  on('session.measure', async ($, e, next) => {
    await update($, limits, () => e.rateLimits)
    return next(e)
  })

  on('command.run', { command: 'ragnos' }, async $ => {
    await $.ui.open({ id: PANE, title: 'RAGNOS', columns: SIDEBAR_W })
    void refreshLimits($)
    return { text: 'Ragnos HUD abierto.' }
  })

  on('prompt.compose', async ($, e, next) => {
    const composed = await next(e)
    if (!e.tools.includes(PLAN_TOOL)) return composed
    return { sections: [...composed.sections, { id: 'ragnos-hud:plan', text: PLAN_PROMPT, scope: 'session' as const }] }
  })

  on('turn.start', async ($, e, next) => {
    if (e.agentId !== undefined) return next(e)
    await update($, busy, () => true)
    // Un plan terminado se queda a la vista hasta el siguiente mensaje.
    await changePlan($, current => (current && e.text && isFinished(current) ? null : current))
    return next(e)
  })

  // La caché se actualiza con cada respuesta: un turno largo o interrumpido también la muestra.
  on('turn.step', async function* ($, e, next) {
    const response = yield* next(e)
    if (e.agentId === undefined && response.usage) {
      const { cached, sent } = inputOf(response.usage)
      const before = turnInput.turnId === e.turnId ? turnInput : { cached: 0, sent: 0 }
      turnInput = { turnId: e.turnId, cached: before.cached + cached, sent: before.sent + sent }
      await showCache($, turnInput)
    }
    return response
  })

  on('turn.complete', async ($, e, next) => {
    if (e.agentId !== undefined) return next(e)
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
    const resetIn = (l?: Limit) => {
      const r = l?.resetsAt ? Date.parse(l.resetsAt) : NaN
      return Number.isFinite(r) ? dur(r - now) : '--'
    }

    const l5 = rateLimits.find(l => l.kind === 'five_hour')
    const l7 = rateLimits.find(l => l.kind === 'seven_day')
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
    ]

    const cacheSection = () => {
      if (hit === null) return []
      const color = hit >= 80 ? C.ok : hit >= 50 ? C.warn : C.bad
      const label = 'caché '
      const pct = `${Math.round(hit)}%`.padStart(5)
      return [
        frame('╠', '╣'),
        edge([
          T(label, C.label),
          ...bar(hit / 100, INNER - label.length - pct.length, color),
          T(pct, color, { bold: true }),
        ]),
      ]
    }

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
    // `room`: filas disponibles para toda la sección. Si faltan, primero se recorta el objetivo.
    const planSection = ({ goal, steps }: Plan, room: number) => {
      const done = steps.filter(s => s.status === 'done').length
      const count = ` ${done}/${steps.length}`
      const isDone = done === steps.length
      const goalLines = room >= 10 ? 2 : room >= 6 ? 1 : 0
      const goalRows = wrap(goal, INNER, goalLines).map(line => edge(T(padTo(line, INNER), C.text, { bold: true })))
      const head = '╠═[ PLAN ]'
      return [
        <Box width={W}>
          {T(head, C.accent, { bold: true })}
          {T('═'.repeat(W - head.length - 1) + '╣', C.frame)}
        </Box>,
        ...goalRows,
        edge([
          ...bar(done / steps.length, INNER - count.length, isDone ? C.ok : C.accent),
          T(count, isDone ? C.ok : C.text, { bold: true }),
        ]),
        ...planRows(steps, INNER - 2, room - 2 - goalRows.length).flatMap(planRow),
      ]
    }

    // Filas fijas: marco (2), cabecera (1) y límites. Con poco alto, el plan desplaza a la caché.
    const bodyRows = e.props.scroll.bodyRows
    const room = (bodyRows > 0 ? bodyRows : Infinity) - 3 - limitsSection.length
    const cache = cacheSection()
    const footer = !currentPlan || room - cache.length >= 6 ? cache : []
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
