// Lo que comparten las pruebas: el motor simulado, cómo dibujar el panel y atajos para el turno y el plan.
import { expect, mock } from 'claude-code/testing'
import type { AgentInfo, AgentStatus, On } from 'claude-code'
import type { Engine } from 'claude-code/testing'
import { widthOf } from '../hooks/plan'

export const WIDTH = 30
export const PLAN_TOOL = 'mcp__ragnos-hud__plan'
export const NOW = Date.parse('2026-11-30T12:00:00Z')
export const LIMITS = [
  { kind: 'five_hour', percentUsed: 46, resetsAt: '2026-11-30T14:10:00Z' },
  { kind: 'seven_day', percentUsed: 50, resetsAt: '2026-12-03T16:00:00Z' },
]

export type World = {
  limits: typeof LIMITS
  percent?: number
  window: number
  model: string
  agentCalls: number
  branch: string | null
  hasRepo: boolean
  agents: AgentStatus[]
  // null: no se puede saber.
  changed: number | null
  statusGate?: Promise<void>
  statusCalls: number
  opens: number
}

// Los hooks de la prueba hacen de motor: nada más responde por debajo del plugin.
export async function start($: Engine, on: On, changes: Partial<World> = {}) {
  const world: World = {
    limits: LIMITS,
    window: 200_000,
    model: 'm',
    agentCalls: 0,
    branch: null,
    hasRepo: false,
    agents: [],
    changed: 0,
    statusCalls: 0,
    opens: 0,
    ...changes,
  }
  const clock = mock.clock(on, { now: NOW })
  on('command.register', () => ({ value: { command: 'ragnos' } }))
  on('tool.register', () => ({ value: { tool: PLAN_TOOL } }))
  on('ui.open', () => {
    world.opens++
    return { value: { isPlaced: true } }
  })
  on('session.usage', () => ({
    value: {
      startedAt: NOW,
      context: {
        window: world.window,
        percent: world.percent,
        tokens: world.percent === undefined ? undefined : (world.percent * world.window) / 100,
      },
      rateLimits: world.limits,
    },
  }))
  on('session.model', () => ({ value: world.model }))
  on('vcs.detect', () =>
    world.hasRepo
      ? {
          vcs: 'git',
          root: '/',
          mainRoot: '/',
          revision: '23d63dbc88530398d62dedd029432f7092602d19',
          branch: world.branch,
          defaultBranch: 'main',
          remote: null,
        }
      : null,
  )
  on('vcs.status', async () => {
    world.statusCalls++
    await world.statusGate
    if (world.changed === null) return { unknown: 'sin permiso' }
    const changes = Array.from({ length: world.changed }, (_, i) => ({ path: `f${i}`, state: 'modified' as const }))
    return { changes, unpublished: 0 }
  })
  on('agent.list', () => {
    world.agentCalls++
    return { value: world.agents.map((status, i) => ({ id: `a${i}`, status }) as AgentInfo) }
  })
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('session.end', (_, e) => ({ reason: e.reason, sessionId: e.sessionId }))
  on('turn.start', (_, e) => ({ turnId: e.turnId }))
  on('turn.complete', (_, e) => ({ text: e.answer }))
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  await clock.settle()
  return { clock, world }
}

export async function draw($: Engine, bodyRows = 40, surface: 'terminal' | 'desktop' = 'terminal') {
  const ui = await $.ui.mount({
    plugin: 'ragnos-hud',
    component: 'Pane',
    requestId: 'ragnos-hud',
    surface,
    props: {
      title: 'RAGNOS',
      isFocused: false,
      bodyColumns: WIDTH,
      placement: 'dock',
      scroll: { offset: 0, bodyRows },
      view: {},
    },
  })
  const boxes = await ui.findAll({ type: 'Box' })
  // En la terminal las filas miden el ancho del panel. En el escritorio, dos columnas menos: el marco es el borde
  // del Box raíz, y los separadores son una raya de fondo, así que su texto es más corto.
  const isTerminal = surface === 'terminal'
  const rowWidth = isTerminal ? WIDTH : WIDTH - 2
  const rows = boxes.filter(b => b.props.flexDirection !== 'column' && b.props.width === rowWidth).map(b => b.text)
  // En el escritorio el panel solo cuadra con la fuente monoespaciada.
  expect(boxes[0]?.props.mono).toBe(true)
  expect(boxes[0]?.props.borderStyle).toBe(isTerminal ? undefined : 'round')
  await ui.unmount()
  for (const row of rows) {
    if (isTerminal) expect(widthOf(row), row).toBe(WIDTH)
    else expect(widthOf(row) <= rowWidth, row).toBe(true)
  }
  return rows
}

export const publish = ($: Engine, goal: string, steps: [string, string][], agentId?: string) =>
  $.tool.call({
    tool: PLAN_TOOL,
    goal,
    steps: steps.map(([text, status]) => ({ text, status })),
    ...(agentId ? { agentId } : {}),
  } as never)

export const startTurn = ($: Engine, text = 'hazlo') => $.turn.start({ text, turnId: 't1' })
export const endTurn = ($: Engine) =>
  $.turn.complete({
    answer: 'listo',
    durationMs: 1,
    isAborted: false,
    turnId: 't1',
    reason: 'answer',
    usage: {
      model: 'm',
      input_tokens: 5,
      output_tokens: 9,
      cache_read_input_tokens: 92,
      cache_creation_input_tokens: 3,
    },
  })

export const usageOf = (cached: number, written: number) => ({
  model: 'm',
  input_tokens: 0,
  output_tokens: 1,
  cache_read_input_tokens: cached,
  cache_creation_input_tokens: written,
})

export const has = (rows: string[], text: string) => rows.some(r => r.includes(text))

// Filas del panel que son de Clawd: llevan bloques pero no son barras ni marcos.
export const sprite = (rows: string[]) => rows.filter(r => /[▀▄▌▐▖▗▘▝▛▜▙▟▚▞]/.test(r) && !/[%░═]/.test(r)).join('\n')

// Los colores de los textos del panel.
export async function colors($: Engine) {
  const ui = await $.ui.mount({
    plugin: 'ragnos-hud',
    component: 'Pane',
    requestId: 'ragnos-hud',
    surface: 'terminal',
    props: { title: 'RAGNOS', isFocused: false, bodyColumns: WIDTH, placement: 'dock', scroll: { offset: 0, bodyRows: 40 }, view: {} },
  })
  const found = new Set((await ui.findAll({ type: 'Text' })).flatMap(t => [t.props.color, t.props.backgroundColor]))
  await ui.unmount()
  return found
}
