import { expect, mock, test } from 'claude-code/testing'
import type { AgentInfo, AgentStatus, On, TurnUsage } from 'claude-code'
import type { Engine } from 'claude-code/testing'
import { CLAWD_ROWS, clawdCells, clawdMood, clawdText, GREET_MS, PARTY_MS, PLAY_AFTER_MS } from '../hooks/clawd'
import type { ClawdMood } from '../hooks/clawd'
import { clean, isMonoSafe, planRows, widthOf, wrap } from '../hooks/plan'
import { addSample, recentPace, toSamples } from '../hooks/usage'
import type { Sample, Step, StepStatus } from '../types'

const WIDTH = 30
const PLAN_TOOL = 'mcp__ragnos-hud__plan'
const NOW = Date.parse('2026-11-30T12:00:00Z')
const LIMITS = [
  { kind: 'five_hour', percentUsed: 46, resetsAt: '2026-11-30T14:10:00Z' },
  { kind: 'seven_day', percentUsed: 50, resetsAt: '2026-12-03T16:00:00Z' },
]

type World = {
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
async function start($: Engine, on: On, changes: Partial<World> = {}) {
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

async function draw($: Engine, bodyRows = 40, surface: 'terminal' | 'desktop' = 'terminal') {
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
  // Las filas miden el ancho del panel; los Box de una columna que llevan los bloques de Clawd van dentro de ellas.
  const rows = boxes.filter(b => b.props.flexDirection !== 'column' && b.props.width === WIDTH).map(b => b.text)
  // En el escritorio el panel solo cuadra con la fuente monoespaciada.
  expect(boxes[0]?.props.mono).toBe(true)
  await ui.unmount()
  for (const row of rows) expect(widthOf(row), row).toBe(WIDTH)
  return rows
}

const publish = ($: Engine, goal: string, steps: [string, string][], agentId?: string) =>
  $.tool.call({
    tool: PLAN_TOOL,
    goal,
    steps: steps.map(([text, status]) => ({ text, status })),
    ...(agentId ? { agentId } : {}),
  } as never)

const startTurn = ($: Engine, text = 'hazlo') => $.turn.start({ text, turnId: 't1' })
const endTurn = ($: Engine) =>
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

const usageOf = (cached: number, written: number) => ({
  model: 'm',
  input_tokens: 0,
  output_tokens: 1,
  cache_read_input_tokens: cached,
  cache_creation_input_tokens: written,
})

const has = (rows: string[], text: string) => rows.some(r => r.includes(text))

test('sin plan se ven los límites y no aparece la sección PLAN', async ($, on) => {
  await start($, on)
  const rows = await draw($)

  expect(has(rows, 'LÍMITES')).toBe(true)
  expect(has(rows, '46%▼')).toBe(true)
  expect(has(rows, '5h 2h10m · 7d 3d04h')).toBe(true)
  expect(has(rows, 'PLAN')).toBe(false)
  expect(has(rows, 'caché')).toBe(false)
})

test('el plan avanza, se pausa al acabar el turno y se va con el siguiente mensaje', async ($, on) => {
  const { clock } = await start($, on)
  await startTurn($)
  await publish($, 'Rediseñar el HUD', [['Uno', 'done'], ['Dos', 'in_progress'], ['Tres', 'pending']])

  let rows = await draw($)
  for (const text of ['[ PLAN ]', 'Rediseñar el HUD', ' 1/3', '✓ Uno', '► Dos', '○ Tres']) {
    expect(has(rows, text), text).toBe(true)
  }
  await clock.advance(500)
  expect(has(await draw($), '▻ Dos')).toBe(true)

  await endTurn($)
  rows = await draw($)
  expect(has(rows, '‖ Dos')).toBe(true)
  expect(has(rows, '92%')).toBe(true)

  // Un plan sin terminar sigue ahí en el siguiente mensaje.
  await startTurn($)
  expect(has(await draw($), 'Dos')).toBe(true)

  await publish($, 'Rediseñar el HUD', [['Uno', 'done'], ['Dos', 'done'], ['Tres', 'done']])
  await endTurn($)
  expect(has(await draw($), ' 3/3')).toBe(true)
  await startTurn($)
  expect(has(await draw($), 'PLAN')).toBe(false)
})

test('la caché aparece y se acumula durante el turno, aunque se interrumpa', async ($, on) => {
  let usage = usageOf(20, 80)
  on('turn.step', async function* (_, e) {
    return { turnId: e.turnId, index: e.index, answer: '', toolUses: [], stopReason: 'tool_use' as const, usage }
  })
  await start($, on)
  const step = async (turnId: string, index: number, agentId?: string) => {
    const stream = $.turn.step({ turnId, index, model: 'm', messageCount: 1, ...(agentId ? { agentId } : {}) })
    for await (const _ of stream);
  }
  await startTurn($)
  await step('t1', 0)
  await publish($, 'Meta', [['Uno', 'in_progress']])
  let rows = await draw($)
  expect(has(rows, '[ PLAN ]')).toBe(true)
  expect(has(rows, 'caché')).toBe(true)
  expect(has(rows, ' 20%')).toBe(true)

  // 20 + 100 leídos de 200 en el turno.
  usage = usageOf(100, 0)
  await step('t1', 1)
  expect(has(await draw($), ' 60%')).toBe(true)

  // Un subagente no cuenta, y un turno interrumpido sin `usage` conserva el dato.
  usage = usageOf(0, 900)
  await step('a-t1', 0, 'a1')
  await $.turn.complete({ answer: '', durationMs: 1, isAborted: true, turnId: 't1', reason: 'aborted' })
  expect(has(await draw($), ' 60%')).toBe(true)

  // El siguiente turno empieza a contar de cero.
  usage = usageOf(90, 10)
  await step('t2', 0)
  expect(has(await draw($), ' 90%')).toBe(true)
})

test('una lista vacía y /clear quitan el plan; un subagente no lo cambia', async ($, on) => {
  await start($, on)
  await publish($, 'Meta', [['Principal', 'in_progress']])
  const denied = await publish($, 'Otra', [['Intruso', 'in_progress']], 'a1')
  expect(denied.deny).toBeDefined()
  expect(has(await draw($), 'Principal')).toBe(true)

  await publish($, '', [])
  expect(has(await draw($), 'PLAN')).toBe(false)

  await publish($, 'Meta', [['Principal', 'in_progress']])
  await endTurn($)
  await $.session.end({ reason: 'clear', sessionId: 's', resume: {} as never })
  const rows = await draw($)
  expect(has(rows, 'PLAN')).toBe(false)
  expect(has(rows, 'caché')).toBe(false)
})

test('TaskCreate y TaskUpdate también forman un plan, sin pisar el del HUD', async ($, on) => {
  let id = 0
  on('tool.call', { tool: 'TaskCreate' }, (_, e) => ({ result: { task: { id: String(++id), subject: e.subject } } }))
  on('tool.call', { tool: 'TaskUpdate' }, (_, e) => ({
    result: { success: true, taskId: e.taskId, updatedFields: ['status'] },
  }))
  await start($, on)
  await startTurn($)
  await $.tool.call({ tool: 'TaskCreate', subject: 'Compilar', description: '' })
  await $.tool.call({ tool: 'TaskCreate', subject: 'Probar', description: '' })
  await $.tool.call({ tool: 'TaskUpdate', taskId: '1', status: 'completed' })
  await $.tool.call({ tool: 'TaskUpdate', taskId: '2', status: 'in_progress' })
  let rows = await draw($)
  expect(has(rows, '✓ Compilar')).toBe(true)
  expect(has(rows, '► Probar')).toBe(true)

  await publish($, 'Meta', [['Del HUD', 'in_progress']])
  await $.tool.call({ tool: 'TaskCreate', subject: 'Ignorada', description: '' })
  rows = await draw($)
  expect(has(rows, 'Del HUD')).toBe(true)
  expect(has(rows, 'Ignorada')).toBe(false)
})

test('TodoWrite forma un plan', async ($, on) => {
  on('tool.call', { tool: 'TodoWrite' }, (_, e) => ({ result: { oldTodos: [], newTodos: e.todos } }))
  await start($, on)
  await $.tool.call({
    tool: 'TodoWrite',
    todos: [{ content: 'Revisar', status: 'completed', activeForm: 'Revisando' }],
  })
  expect(has(await draw($), '✓ Revisar')).toBe(true)
})

test('la instrucción solo se añade si la herramienta está disponible', async ($, on) => {
  on('prompt.compose', () => ({ sections: [{ id: 'intro', text: 'base', scope: 'shared' }] }))
  const compose = (tools: string[]) =>
    $.prompt.compose({ model: 'm', promptModel: 'm', surfaces: ['terminal'], tools, outputStyle: null, traits: [] })

  expect((await compose([PLAN_TOOL])).sections.map(s => s.id)).toEqual(['intro', 'ragnos-hud:plan'])
  expect((await compose(['Bash'])).sections.map(s => s.id)).toEqual(['intro'])
})

test('el contexto y la rama se ven y se actualizan con cada respuesta', async ($, on) => {
  on('turn.step', async function* (_, e) {
    return {
      turnId: e.turnId,
      index: e.index,
      answer: '',
      toolUses: [],
      stopReason: 'tool_use' as const,
      usage: usageOf(50, 50),
    }
  })
  const { clock, world } = await start($, on, { percent: 42, hasRepo: true, branch: 'main' })
  let rows = await draw($)
  expect(rows.some(r => r.includes('ctx') && r.includes(' 42%'))).toBe(true)
  expect(has(rows, 'rama  main')).toBe(true)

  world.percent = 71
  world.branch = 'feature/una-rama-con-un-nombre-larguísimo'
  await startTurn($)
  for await (const _ of $.turn.step({ turnId: 't1', index: 0, model: 'm', messageCount: 1 }));
  await clock.settle()
  rows = await draw($)
  expect(has(rows, ' 71%')).toBe(true)
  expect(rows.some(r => r.includes('rama  feature/') && r.includes('…'))).toBe(true)

  // Detached HEAD, y después fuera de un repositorio y con el contexto recién compactado.
  world.branch = null
  await clock.advance(30_000)
  expect(has(await draw($), 'rama  @23d63db ')).toBe(true)
  world.hasRepo = false
  world.percent = undefined
  await clock.advance(30_000)
  rows = await draw($)
  expect(has(rows, 'rama')).toBe(false)
  expect(has(rows, 'ctx')).toBe(false)
})

test('la rama muestra cuántos archivos tienen cambios sin commit', async ($, on) => {
  const { clock, world } = await start($, on, { hasRepo: true, branch: 'main', changed: 3 })
  expect(has(await draw($), 'rama  main ±3 ')).toBe(true)

  world.changed = 0
  await clock.advance(30_000)
  expect(has(await draw($), '±')).toBe(false)

  // Si no se puede saber, no debe parecer que no hay cambios.
  world.changed = null
  await clock.advance(30_000)
  expect(has(await draw($), 'rama  main ±? ')).toBe(true)

  world.changed = 1500
  world.branch = 'feature/una-rama-con-un-nombre-larguísimo'
  await clock.advance(30_000)
  expect(has(await draw($), '… ±999+ ║')).toBe(true)
})

test('una consulta lenta de cambios no se lanza dos veces ni retrasa la rama', async ($, on) => {
  let finish = () => {}
  const statusGate = new Promise<void>(resolve => (finish = resolve))
  const { clock, world } = await start($, on, { hasRepo: true, branch: 'main', changed: 1, statusGate })
  world.branch = 'otra'
  await clock.advance(60_000)
  expect(world.statusCalls).toBe(1)
  expect(has(await draw($), 'rama  otra ')).toBe(true)

  finish()
  await clock.settle()
  expect(has(await draw($), 'rama  otra ±1 ')).toBe(true)
  await clock.advance(30_000)
  expect(world.statusCalls).toBe(2)
})

test('el contexto muestra cuánto creció en el turno', async ($, on) => {
  const { clock, world } = await start($, on, {})
  const measure = async (percent: number | undefined) => {
    world.percent = percent
    await clock.advance(30_000)
    return draw($)
  }
  // En el primer turno, el punto de partida es la primera lectura.
  await startTurn($)
  expect(has(await measure(10), '+')).toBe(false)
  expect(has(await measure(13), ' 13% +6k ')).toBe(true)
  await endTurn($)
  expect(has(await draw($), ' 13% +6k ')).toBe(true)

  await startTurn($)
  expect(has(await draw($), '+')).toBe(false)
  expect(has(await measure(60), ' 60% +94k ')).toBe(true)
  // Si al compactar baja del punto de partida, cuenta desde ese valor más bajo.
  expect(has(await measure(8), '+')).toBe(false)
  expect(has(await measure(10), ' 10% +4k ')).toBe(true)
  expect(has(await measure(undefined), 'ctx')).toBe(false)
  expect(has(await measure(20), '+')).toBe(false)

  // Con una ventana de 1M, el dato ocupa una columna más y las barras siguen alineadas.
  world.window = 1_000_000
  await measure(5)
  await startTurn($)
  expect(has(await measure(17), ' 17% +120k ')).toBe(true)
  expect(has(await measure(5), '+')).toBe(false)
})

test('el contexto muestra un crecimiento menor que un punto', async ($, on) => {
  const { clock, world } = await start($, on, { window: 1_000_000, percent: 10 })
  await startTurn($)
  world.percent = 10.8
  await clock.advance(30_000)
  expect(has(await draw($), ' 11% +8k ')).toBe(true)
  world.percent = 10.03
  await startTurn($)
  await clock.advance(30_000)
  expect(has(await draw($), '+')).toBe(false)
})

test('la caché muestra cuánto falta para que caduque', async ($, on) => {
  let usage: ReturnType<typeof usageOf> & Partial<TurnUsage> = usageOf(50, 50)
  let respond = async () => {}
  on('turn.step', async function* (_, e) {
    await respond()
    return { turnId: e.turnId, index: e.index, answer: '', toolUses: [], stopReason: 'end_turn' as const, usage }
  })
  on('session.compact', (_, e) => (e.instructions === 'no' ? { skip: 'no' } : { messages: e.messages }))
  const { clock } = await start($, on)
  const step = async (agentId?: string) => {
    const stream = $.turn.step({ turnId: 't1', index: 0, model: 'm', messageCount: 1, ...(agentId ? { agentId } : {}) })
    for await (const _ of stream);
    await clock.settle()
  }
  const cacheLine = async () => (await draw($)).find(r => r.includes('caché')) ?? ''
  const wrote = (m5: number, h1: number) => ({
    ...usageOf(50, m5 + h1),
    ephemeral_5m_input_tokens: m5,
    ephemeral_1h_input_tokens: h1,
  })

  // Lo escrito sin duración conocida cuenta como 5 minutos, igual que en /cost.
  await step()
  expect(await cacheLine()).toContain('% 5m ')

  usage = wrote(0, 50)
  await step()
  expect(await cacheLine()).toContain('% 60m ')
  await clock.advance(12 * 60_000)
  expect(await cacheLine()).toContain('% 48m ')

  // Un subagente no la renueva. Una respuesta que solo lee, sí, y conserva la duración.
  await step('a1')
  expect(await cacheLine()).toContain('% 48m ')
  usage = usageOf(100, 0)
  await step()
  expect(await cacheLine()).toContain('% 60m ')

  // Cuenta desde que se envió la petición, no desde que llegó la respuesta.
  respond = async () => void (await clock.advance(2 * 60_000))
  await step()
  expect(await cacheLine()).toContain('% 58m ')
  respond = async () => {}

  // Con las dos duraciones cuenta la más corta.
  usage = wrote(10, 40)
  await step()
  expect(await cacheLine()).toContain('% 5m ')
  await clock.advance(4 * 60_000 + 30_000)
  expect(await cacheLine()).toContain('% <1m ')
  await clock.advance(30_000)
  expect(await cacheLine()).toContain('% exp.')

  // Compactar la quita, salvo si se omite o solo se prepara.
  usage = wrote(0, 50)
  await step()
  const compact = (trigger: string, instructions?: string) =>
    $.session.compact({ trigger, messages: [{ role: 'user', text: 'hola', toolUses: [] }], ...(instructions ? { instructions } : {}) } as never)
  await compact('precompute')
  await compact('manual', 'no')
  expect(await cacheLine()).toContain('% 60m ')
  await compact('manual')
  expect(await cacheLine()).toContain('% ║')
})

test('con alerts, avisa una vez del límite alto y de la caché a punto de caducar', { options: { alerts: true } }, async ($, on) => {
  const toasts: string[] = []
  on('ui.toast', (_, e) => {
    toasts.push(e.text)
    return { value: undefined }
  })
  on('turn.step', async function* (_, e) {
    return { turnId: e.turnId, index: e.index, answer: '', toolUses: [], stopReason: 'end_turn' as const, usage: usageOf(50, 50) }
  })
  const { clock, world } = await start($, on, {
    limits: [{ kind: 'five_hour', percentUsed: 92, resetsAt: '2026-11-30T13:20:00Z' }, LIMITS[1]!],
  })
  expect(toasts).toEqual(['Límite 5h al 92 %: se reinicia en 1h20m.'])
  await clock.advance(60_000)
  expect(toasts.length).toBe(1)

  // La caché: nada mientras hay turno ni con tiempo de sobra; un aviso cuando le queda un minuto o menos.
  await startTurn($)
  for await (const _ of $.turn.step({ turnId: 't1', index: 0, model: 'm', messageCount: 1 }));
  await endTurn($)
  await clock.settle()
  await clock.advance(3 * 60_000)
  expect(toasts.length).toBe(1)
  await clock.advance(60_000 + 30_000)
  expect(toasts.at(-1)).toContain('caché caduca')
  await clock.advance(30_000)
  expect(toasts.length).toBe(2)

  // Otra ventana del límite vuelve a avisar.
  world.limits = [{ kind: 'five_hour', percentUsed: 95, resetsAt: '2026-11-30T18:00:00Z' }]
  await clock.advance(30_000)
  expect(toasts.at(-1)).toContain('5h al 95 %')
})

test('sin alerts no hay avisos', async ($, on) => {
  const toasts: string[] = []
  on('ui.toast', (_, e) => {
    toasts.push(e.text)
    return { value: undefined }
  })
  const { clock } = await start($, on, { limits: [{ kind: 'five_hour', percentUsed: 99, resetsAt: '2026-11-30T13:20:00Z' }] })
  await clock.advance(60_000)
  expect(toasts).toEqual([])
})

test('la proyección solo sale si el límite de 5 h se agota antes del reinicio', async ($, on) => {
  const { clock, world } = await start($, on)
  const drawWith = async (percentUsed: number, resetsAt: string) => {
    world.limits = [{ kind: 'five_hour', percentUsed, resetsAt }]
    await $.command.run({ command: 'ragnos', args: '' } as never)
    await clock.settle()
    return draw($)
  }
  expect(has(await draw($), 'al 100%')).toBe(false)

  // 75 % en 3 h: el 25 % restante dura 1 h y faltan 2 h para el reinicio.
  expect(has(await drawWith(75, '2026-11-30T14:00:00Z'), '▲ 5h al 100% en ~1h00m')).toBe(true)
  // A los 20 minutos todavía no hay datos suficientes.
  expect(has(await drawWith(40, '2026-11-30T16:40:00Z'), 'al 100%')).toBe(false)
  expect(has(await drawWith(0, '2026-11-30T14:00:00Z'), 'al 100%')).toBe(false)
  expect(has(await drawWith(100, '2026-11-30T14:00:00Z'), 'al 100%')).toBe(false)
  // El reinicio ya pasó y aún no han llegado datos nuevos.
  expect(has(await drawWith(90, '2026-11-30T11:59:00Z'), 'al 100%')).toBe(false)
})

test('los subagentes activos se cuentan hasta que terminan, aunque acabe el turno', async ($, on) => {
  const { clock, world } = await start($, on)
  expect(has(await draw($), 'agente')).toBe(false)

  await startTurn($)
  world.agents = ['running', 'waiting', 'idle', 'completed']
  await $.turn.start({ text: 'x', turnId: 'a-t1', agentId: 'a0' })
  await clock.settle()
  expect(has(await draw($), '► 2 agentes activos')).toBe(true)

  await endTurn($)
  world.agents = ['running', 'completed']
  await clock.advance(2000)
  expect(has(await draw($), '► 1 agente activo ')).toBe(true)

  world.agents = ['completed', 'killed']
  await clock.advance(2000)
  expect(has(await draw($), 'agente')).toBe(false)
})

test('la duración avanza durante el turno, se queda al acabar y /clear la quita', async ($, on) => {
  const { clock } = await start($, on)
  await startTurn($)
  await clock.advance(45_000)
  expect(has(await draw($), ' 45s ═╣')).toBe(true)

  await publish($, 'Meta', [['Uno', 'in_progress']])
  await clock.advance(147_000)
  let rows = await draw($)
  expect(rows.some(r => r.includes('[ PLAN ]') && r.includes(' 3m12s ═╣'))).toBe(true)
  expect(rows.filter(r => r.includes('3m12s')).length).toBe(1)

  // Un subagente no reinicia la cuenta ni la detiene.
  await $.turn.start({ text: 'x', turnId: 'a-t1', agentId: 'a0' })
  await clock.advance(1000)
  expect(has(await draw($), ' 3m13s ')).toBe(true)

  await $.turn.complete({ answer: '', durationMs: 3_900_000, isAborted: false, turnId: 't1', reason: 'answer' })
  await clock.advance(60_000)
  expect(has(await draw($), ' 1h05m ═╣')).toBe(true)

  await $.session.end({ reason: 'clear', sessionId: 's', resume: {} as never })
  expect(has(await draw($), '1h05m')).toBe(false)
})

test('si falta alto, el pie se recorta desde la caché hasta los agentes', async ($, on) => {
  await start($, on, {
    percent: 42,
    hasRepo: true,
    branch: 'main',
    agents: ['running'],
    limits: [
      { kind: 'five_hour', percentUsed: 75, resetsAt: '2026-11-30T14:00:00Z' },
      { kind: 'seven_day', percentUsed: 58, resetsAt: '2026-12-03T16:00:00Z' },
    ],
  })
  await startTurn($)
  await endTurn($)
  const footer = ['1 agente activo', 'ctx', 'rama', 'caché']
  const check = async () => {
    for (let height = 12; height <= 40; height++) {
      const rows = await draw($, height)
      expect(rows.length, `alto ${height}`).toBeLessThanOrEqual(height)
      expect(has(rows, '5h al 100%'), `alto ${height}`).toBe(true)
      expect(has(rows, '7d al 100%'), `alto ${height}`).toBe(true)
      const visible = footer.map(text => has(rows, text))
      expect(visible, `alto ${height}`).toEqual([...visible].sort((a, b) => Number(b) - Number(a)))
    }
    const tall = await draw($, 40)
    for (const text of footer) expect(has(tall, text), text).toBe(true)
    // La rama es el último renglón antes del marco, justo debajo de la caché.
    expect(tall.at(-3)).toContain('caché')
    expect(tall.at(-2)).toContain('rama  main')
  }
  await check()

  const steps = Array.from({ length: 12 }, (_, i): [string, string] => [
    i === 6 ? 'ACTUAL con una descripción larga que ocupa varias líneas' : `Paso ${i + 1}`,
    i < 6 ? 'done' : i === 6 ? 'in_progress' : 'pending',
  ])
  await publish($, 'Un objetivo bastante largo que no cabe en una sola línea', steps)
  await check()
  for (let height = 12; height <= 40; height++) {
    expect(has(await draw($, height), 'ACTUAL'), `alto ${height}`).toBe(true)
  }
  // Con las dos barras, las dos proyecciones y los cuatro datos del pie, la caché cabe desde 20 filas.
  const short = await draw($, 19)
  expect(has(short, 'caché')).toBe(false)
  expect(short.at(-2)).toContain('rama  main')
  expect(has(await draw($, 20), 'caché')).toBe(true)
})

test('con cualquier alto razonable cabe todo y el paso actual sigue visible', async ($, on) => {
  await start($, on)
  await startTurn($)
  await endTurn($)
  await startTurn($)
  const steps = Array.from({ length: 12 }, (_, i): [string, string] => [
    i === 6 ? 'ACTUAL con una descripción larga que ocupa varias líneas del panel' : `Paso número ${i + 1}`,
    i < 6 ? 'done' : i === 6 ? 'in_progress' : 'pending',
  ])
  await publish($, 'Un objetivo bastante largo que no cabe en una sola línea del panel', steps)

  for (let height = 12; height <= 40; height++) {
    const rows = await draw($, height)
    expect(rows.length, `alto ${height}`).toBeLessThanOrEqual(height)
    expect(has(rows, '► ACTUAL'), `alto ${height}`).toBe(true)
  }
  const short = await draw($, 16)
  expect(has(short, 'hechos')).toBe(true)
  expect(has(short, 'más')).toBe(true)
})

test('emojis, saltos de línea, acentos y caracteres anchos no descuadran el marco', async ($, on) => {
  await start($, on)
  await startTurn($)
  await publish($, '🚀 Añadir\nvalidación 👨‍👩‍👧 日本語のテキストをここに表示する', [
    ['⏸️ Añadir café ▶️', 'done'],
    ['日本語のとても長い説明がここにあります、まだ続きます', 'in_progress'],
    ['palabralarguísimasinningúnespacioparapoderpartirla', 'pending'],
    ['🚀', 'pending'],
  ])
  const rows = await draw($)
  expect(has(rows, '✓ Añadir café')).toBe(true)
  expect(has(rows, ' 1/3')).toBe(true)
})

test('en el escritorio, cada glifo que la fuente puede no tener va en un Box de su ancho', { options: { clawd: false } }, async ($, on) => {
  await start($, on, { percent: 40, hasRepo: true, branch: 'main', changed: 2 })
  await startTurn($)
  await publish($, 'Meta', [
    ['Uno', 'done'],
    ['Dos', 'in_progress'],
    ['Tres', 'pending'],
  ])
  const rows = await draw($, 40, 'desktop')
  expect(has(rows, '✓ Uno')).toBe(true)
  expect(has(rows, '○ Tres')).toBe(true)
  const ui = await $.ui.mount({
    plugin: 'ragnos-hud',
    component: 'Pane',
    requestId: 'ragnos-hud',
    surface: 'desktop',
    props: { title: 'RAGNOS', isFocused: false, bodyColumns: WIDTH, placement: 'dock', scroll: { offset: 0, bodyRows: 40 }, view: {} },
  })
  const texts = await ui.findAll({ type: 'Text' })
  const boxes = await ui.findAll({ type: 'Box' })
  await ui.unmount()
  const isDubious = (text: string) => [...text].some(ch => !isMonoSafe(ch))
  // Un glifo dudoso va solo en su Text, dentro de un Box de su ancho; los bloques llenos se pintan como fondo.
  const dubious = texts.filter(t => isDubious(t.text))
  expect(dubious.length).toBeGreaterThan(0)
  for (const t of dubious) expect([...t.text].length, t.text).toBe(1)
  const narrow = boxes.filter(b => b.props.width === widthOf(b.text) && isDubious(b.text) && [...b.text].length === 1)
  expect(narrow.length).toBe(dubious.length)
  expect(texts.some(t => t.text.includes('█'))).toBe(false)
  expect(boxes.some(b => b.props.backgroundColor && /^ +$/.test(b.text))).toBe(true)
  // En la terminal todo sigue igual: los glifos van con su texto.
  expect(has(await draw($), '║ ✓ Uno')).toBe(true)
})

// Filas del panel que son de Clawd: llevan bloques pero no son barras ni marcos.
const sprite = (rows: string[]) => rows.filter(r => /[▀▄▌▐▖▗▘▝▛▜▙▟▚▞]/.test(r) && !/[%░═]/.test(r)).join('\n')

// Los colores de los textos del panel.
async function colors($: Engine) {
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

test('Clawd aparece solo si sobra alto, camina durante el turno y salta al terminarlo', async ($, on) => {
  const { clock } = await start($, on)
  // Recién empezada la sesión, entra y saluda; solo si cabe.
  expect(sprite(await draw($))).not.toBe('')
  expect(sprite(await draw($, 10))).toBe('')
  // En el escritorio Clawd se pinta con fondos y las filas siguen midiendo el ancho del panel.
  expect((await draw($, 40, 'desktop')).length).toBe((await draw($)).length)
  for (let height = 8; height <= 40; height++) {
    expect((await draw($, height)).length, `alto ${height}`).toBeLessThanOrEqual(height)
  }
  expect((await colors($)).has('clawd_body')).toBe(true)

  // Durante el turno camina: cambia de sitio con el tiempo.
  await startTurn($)
  const first = sprite(await draw($))
  await clock.advance(1000)
  expect(sprite(await draw($))).not.toBe(first)

  // Al acabar el turno salta entre destellos; luego, con el plan terminado, celebra.
  await publish($, 'Meta', [['Uno', 'done']])
  await endTurn($)
  const seen = new Set<string>()
  let sparkles = false
  for (let i = 0; i < 8; i++) {
    const rows = await draw($)
    seen.add(sprite(rows))
    sparkles ||= rows.join('').includes('✦')
    await clock.advance(125)
  }
  expect(seen.size).toBeGreaterThan(2)
  expect(sparkles).toBe(true)
  await clock.advance(PARTY_MS)
  const rows = await draw($)
  expect(sprite(rows)).not.toBe('')
  // Sigue por encima del pie: la caché y el resto no se mueven.
  expect(rows.findIndex(r => sprite([r]) !== '')).toBeLessThan(rows.findIndex(r => r.includes('caché')))
})

test('con clawd desactivado, Clawd no aparece aunque sobre alto', { options: { clawd: false } }, async ($, on) => {
  await start($, on)
  expect(sprite(await draw($))).toBe('')
  await startTurn($)
  expect(sprite(await draw($))).toBe('')
})

test('la paleta sobria quita el acento del marco y los títulos', { options: { palette: 'sobria' } }, async ($, on) => {
  await start($, on)
  await publish($, 'Meta', [['Uno', 'in_progress']])
  const rows = await draw($)
  expect(has(rows, 'RAGNOS HUD')).toBe(true)
  expect(has(rows, '▓▒░')).toBe(false)
  const ui = await $.ui.mount({
    plugin: 'ragnos-hud',
    component: 'Pane',
    requestId: 'ragnos-hud',
    surface: 'terminal',
    props: { title: 'RAGNOS', isFocused: false, bodyColumns: WIDTH, placement: 'dock', scroll: { offset: 0, bodyRows: 40 }, view: {} },
  })
  const colors = new Set((await ui.findAll({ type: 'Text' })).map(t => t.props.color))
  await ui.unmount()
  expect(colors.has('claude')).toBe(false)
  expect(colors.has('promptBorder')).toBe(false)
})

test('con autoOpen desactivado, el panel solo se abre con /ragnos', { options: { autoOpen: false } }, async ($, on) => {
  const { clock, world } = await start($, on)
  expect(world.opens).toBe(0)
  await $.command.run({ command: 'ragnos', args: '' } as never)
  await clock.settle()
  expect(world.opens).toBe(1)
})

test('con lang en, el panel está en inglés', { options: { lang: 'en', clawd: false } }, async ($, on) => {
  await start($, on, { percent: 40, hasRepo: true, branch: 'main', agents: ['running', 'running'] })
  await startTurn($)
  await publish($, 'Goal', [
    ...Array.from({ length: 12 }, (_, i): [string, string] => [`Done ${i}`, 'done']),
    ['Current', 'in_progress'],
    ...Array.from({ length: 12 }, (_, i): [string, string] => [`Next ${i}`, 'pending']),
  ])
  const rows = await draw($, 30)
  expect(has(rows, 'LIMITS')).toBe(true)
  expect(has(rows, 'LÍMITES')).toBe(false)
  expect(has(rows, ' done')).toBe(true)
  expect(has(rows, ' more')).toBe(true)
  const tall = await draw($, 60)
  expect(has(tall, '2 active agents')).toBe(true)
  expect(has(tall, 'git   main')).toBe(true)
  const text = await $.command.run({ command: 'ragnos', args: '' } as never)
  expect(JSON.stringify(text)).toContain('Ragnos HUD opened.')
})

test('por defecto, el panel se abre al empezar y usa la paleta neón', async ($, on) => {
  const { world } = await start($, on)
  expect(world.opens).toBe(1)
  expect(has(await draw($), '▓▒░ RAGNOS HUD ░▒▓')).toBe(true)
})

test('cada fotograma de Clawd mide justo el ancho pedido', () => {
  const moods: ClawdMood[] = ['greet', 'work', 'party', 'cheer', 'nervous', 'sleep', 'play', 'idle']
  const state = { isBusy: false, isPlanDone: false, usage: 40, sinceTurnMs: 1000, sinceStartMs: 0, agents: 3 }
  for (const cols of [9, 10, 12, 26])
    for (const mood of moods)
      for (let now = 0; now < 21_000; now += 125) {
        const rows = clawdText(clawdCells(mood, { ...state, sinceTurnMs: now % PARTY_MS, sinceStartMs: now }, now, cols))
        expect(rows.length).toBe(CLAWD_ROWS)
        for (const row of rows) expect(widthOf(row), `${mood} ${cols} ${now}`).toBe(cols)
      }
})

test('Clawd va y viene, se para a teclear y lo siguen los subagentes', () => {
  const state = { isBusy: true, isPlanDone: false, usage: 40, sinceTurnMs: null, sinceStartMs: 600_000 }
  const at = (now: number, agents = 0) => clawdText(clawdCells('work', { ...state, agents }, now, 26)).join('\n')
  // Recorre 34 píxeles de ida y otros tantos de vuelta, a 125 ms por píxel; después teclea.
  const left = (text: string) => Math.min(...text.split('\n').map(r => r.search(/\S/)).filter(i => i >= 0))
  expect(left(at(0))).toBe(0)
  expect(left(at(4250))).toBe(17)
  expect(at(9000)).toContain('(.')
  // Los mini-Clawds van detrás.
  const cells = clawdCells('work', { ...state, agents: 2 }, 3000, 26).flat()
  expect(cells.some(c => c.fg === 'mini')).toBe(true)
  expect(clawdCells('work', state, 3000, 26).flat().some(c => c.fg === 'mini')).toBe(false)
})

test('el ánimo de Clawd sigue al turno, al plan y al uso', () => {
  const base = { isBusy: false, isPlanDone: false, usage: 40, sinceTurnMs: 60_000, sinceStartMs: 600_000 }
  expect(clawdMood(base)).toBe('idle')
  expect(clawdMood({ ...base, sinceTurnMs: null, sinceStartMs: 0 })).toBe('greet')
  expect(clawdMood({ ...base, sinceTurnMs: null, sinceStartMs: GREET_MS })).toBe('idle')
  expect(clawdMood({ ...base, sinceTurnMs: PLAY_AFTER_MS })).toBe('play')
  expect(clawdMood({ ...base, isBusy: true })).toBe('work')
  expect(clawdMood({ ...base, isPlanDone: true })).toBe('cheer')
  expect(clawdMood({ ...base, sinceTurnMs: 0 })).toBe('party')
  expect(clawdMood({ ...base, sinceTurnMs: PARTY_MS })).toBe('idle')
  expect(clawdMood({ ...base, usage: 80 })).toBe('nervous')
  expect(clawdMood({ ...base, usage: 80, isBusy: true })).toBe('nervous')
  expect(clawdMood({ ...base, usage: 80, sinceTurnMs: 0 })).toBe('party')
  expect(clawdMood({ ...base, usage: 100, sinceTurnMs: 0 })).toBe('sleep')
  // Si Claude sigue trabajando con el límite agotado, no se duerme.
  expect(clawdMood({ ...base, usage: 100, isBusy: true })).toBe('nervous')
  expect(clawdMood({ ...base, usage: null })).toBe('idle')
})

test('Clawd suda con el uso alto y se duerme al llegar al límite', async ($, on) => {
  const { clock, world } = await start($, on, {
    limits: [{ kind: 'five_hour', percentUsed: 86, resetsAt: '2026-11-30T14:10:00Z' }, LIMITS[1]!],
  })
  // Lo que se ve durante 3 s: caracteres y colores.
  const watch = async () => {
    const seen = new Set<string>()
    for (let i = 0; i < 24; i++) {
      for (const ch of (await draw($)).join('')) seen.add(ch)
      for (const color of await colors($)) seen.add(String(color))
      await clock.advance(125)
    }
    return seen
  }
  let seen = await watch()
  expect(seen.has('suggestion')).toBe(true)
  expect(seen.has('z')).toBe(false)

  world.limits = [{ kind: 'five_hour', percentUsed: 100, resetsAt: '2026-11-30T14:10:00Z' }, LIMITS[1]!]
  await clock.advance(30_000)
  seen = await watch()
  expect(seen.has('z')).toBe(true)
  expect(seen.has('suggestion')).toBe(false)

  // Un límite que ya se reinició no cuenta.
  world.limits = [{ kind: 'five_hour', percentUsed: 100, resetsAt: '2026-11-30T11:00:00Z' }, LIMITS[1]!]
  await clock.advance(30_000)
  seen = await watch()
  expect(seen.has('z')).toBe(false)
  expect(seen.has('suggestion')).toBe(false)
})

test('con la paleta sobria, Clawd no usa colores de acento', { options: { palette: 'sobria' } }, async ($, on) => {
  await start($, on, { agents: ['running'] })
  const found = await colors($)
  for (const color of ['clawd_body', 'clawd_background', 'claudeShimmer', 'suggestion']) expect(found.has(color)).toBe(false)
})

test('wrap y clean respetan el ancho', () => {
  expect(wrap('uno dos tres cuatro', 8, 3)).toEqual(['uno dos', 'tres', 'cuatro'])
  expect(wrap('uno dos tres cuatro', 8, 2)).toEqual(['uno dos', 'tres cu…'])
  expect(wrap('hola', 8, 0)).toEqual([])
  expect(wrap('', 8, 2)).toEqual([])
  expect(clean(42)).toBe('')
})

test('planRows nunca supera el alto si hay sitio para el paso y los resúmenes', () => {
  const statuses: StepStatus[] = ['done', 'in_progress', 'pending']
  for (let n = 1; n <= 10; n++) {
    for (let current = 0; current < n; current++) {
      const steps = Array.from({ length: n }, (_, i): Step => ({
        id: String(i),
        text: `Paso ${i} con un texto largo para ocupar varias líneas`,
        status: statuses[i < current ? 0 : i === current ? 1 : 2]!,
      }))
      for (let max = 3; max <= 14; max++) {
        const rows = planRows(steps, 24, max)
        const height = rows.reduce((h, r) => h + (r.kind === 'step' ? r.lines.length : 1), 0)
        expect(height).toBeLessThanOrEqual(max)
        expect(rows.some(r => r.kind === 'step' && r.status === 'in_progress')).toBe(true)
      }
    }
  }
})

test('lo urgente se oculta después, sin cambiar el orden en pantalla', async ($, on) => {
  on('turn.step', async function* (_, e) {
    const usage = { ...usageOf(50, 50), ephemeral_1h_input_tokens: 50 }
    return { turnId: e.turnId, index: e.index, answer: '', toolUses: [], stopReason: 'end_turn' as const, usage }
  })
  const { clock, world } = await start($, on, { percent: 42, hasRepo: true, branch: 'main', agents: ['running'] })
  for await (const _ of $.turn.step({ turnId: 't1', index: 0, model: 'm', messageCount: 1 }));
  await clock.settle()
  // Marco, cabecera, límites y separador ocupan 8 filas: quedan las que se indiquen para el pie.
  const footer = async (rows: number) => {
    const drawn = await draw($, 8 + rows)
    return ['agente', 'ctx', 'caché', 'rama'].filter(text => has(drawn, text))
  }
  expect(await footer(1)).toEqual(['agente'])
  expect(await footer(3)).toEqual(['agente', 'ctx', 'rama'])

  // Faltan 10 minutos de la hora.
  await clock.advance(50 * 60_000)
  expect(await footer(1)).toEqual(['caché'])
  expect(await footer(2)).toEqual(['agente', 'caché'])

  world.percent = 90
  await clock.advance(30_000)
  expect(await footer(1)).toEqual(['ctx'])
  expect(await footer(2)).toEqual(['ctx', 'caché'])
  const tall = await draw($)
  const order = ['agente', 'ctx', 'caché', 'rama'].map(text => tall.findIndex(r => r.includes(text)))
  expect(order).toEqual([...order].sort((a, b) => a - b))

  // Si ya caducó, deja de tener prioridad.
  await clock.advance(10 * 60_000)
  expect(await footer(2)).toEqual(['agente', 'ctx'])
})

test('un límite ya reiniciado no muestra el porcentaje anterior', async ($, on) => {
  const { clock, world } = await start($, on, {
    limits: [
      { kind: 'five_hour', percentUsed: 90, resetsAt: '2026-11-30T12:01:00Z' },
      { kind: 'seven_day', percentUsed: 50, resetsAt: '2026-12-03T16:00:00Z' },
    ],
  })
  expect(has(await draw($), '90%▼')).toBe(true)

  await clock.advance(60_000)
  let rows = await draw($)
  expect(has(rows, '90%')).toBe(false)
  expect(rows.some(r => r.includes('5h ░') && r.includes('-- '))).toBe(true)
  expect(has(rows, '5h -- · 7d 3d03h')).toBe(true)
  expect(has(rows, '50%▼')).toBe(true)

  world.limits = [{ kind: 'five_hour', percentUsed: 2, resetsAt: '2026-11-30T17:00:00Z' }]
  await clock.advance(30_000)
  rows = await draw($)
  expect(has(rows, ' 2%')).toBe(true)
})

test('otras ventanas de límite se muestran debajo de las de 5 h y 7 días', async ($, on) => {
  await start($, on, {
    limits: [
      ...LIMITS,
      { kind: 'seven_day_opus', percentUsed: 30, resetsAt: '2026-12-03T16:00:00Z' },
      { kind: 'spend_limit', percentUsed: 120.5, resetsAt: '2026-12-01T00:00:00Z' },
    ],
  })
  const rows = await draw($)
  const at = (text: string) => rows.findIndex(r => r.includes(text))
  // La variante semanal tiene marcador de ritmo; el gasto no, y puede pasar del 100 %.
  expect(rows[at('7o ')]).toContain('30%▼')
  // Además de los dos bordes, el marcador del tiempo transcurrido.
  const marks = (row?: string) => [...(row ?? '')].filter(ch => ch === '┃').length
  expect(marks(rows[at('7o ')])).toBe(3)
  expect(rows[at('$$ ')]).toContain('121% ')
  expect(marks(rows[at('$$ ')])).toBe(2)
  expect(at('5h ')).toBeLessThan(at('7d '))
  expect(at('7d ')).toBeLessThan(at('7o '))
  expect(at('7o ')).toBeLessThan(at('$$ '))
  expect(has(rows, '5h 2h10m · 7d 3d04h')).toBe(true)
})

test('si solo hay otras ventanas, el reinicio es el suyo', async ($, on) => {
  await start($, on, { limits: [{ kind: 'spend_limit', percentUsed: 40, resetsAt: '2026-11-30T15:00:00Z' }] })
  const rows = await draw($)
  expect(has(rows, '↻ $$ 3h00m')).toBe(true)
  expect(has(rows, 'sin datos')).toBe(false)
})

test('la caché avisa si la sesión usa otro modelo', async ($, on) => {
  on('turn.step', async function* (_, e) {
    const usage = { ...usageOf(50, 50), ephemeral_1h_input_tokens: 50 }
    return { turnId: e.turnId, index: e.index, answer: '', toolUses: [], stopReason: 'end_turn' as const, usage }
  })
  const { clock, world } = await start($, on)
  const step = async () => {
    for await (const _ of $.turn.step({ turnId: 't1', index: 0, model: 'm', messageCount: 1 }));
    await clock.settle()
  }
  await step()
  expect(has(await draw($), '% 60m ')).toBe(true)

  world.model = 'otro'
  await clock.advance(30_000)
  expect(has(await draw($), '% mod.')).toBe(true)
  // Si se vuelve al modelo anterior, su caché sigue sirviendo.
  world.model = 'm'
  await clock.advance(30_000)
  expect(has(await draw($), '% 59m ')).toBe(true)

  world.model = 'otro'
  await step()
  expect(has(await draw($), '% 60m ')).toBe(true)
})

test('los cambios hechos durante una consulta se cuentan al acabar, y también al interrumpir', async ($, on) => {
  on('turn.step', async function* (_, e) {
    return { turnId: e.turnId, index: e.index, answer: '', toolUses: [], stopReason: 'tool_use' as const, usage: null }
  })
  let finish = () => {}
  const statusGate = new Promise<void>(resolve => (finish = resolve))
  const { clock, world } = await start($, on, { hasRepo: true, branch: 'main', changed: 1, statusGate })
  await startTurn($)
  for (let index = 0; index < 3; index++) {
    for await (const _ of $.turn.step({ turnId: 't1', index, model: 'm', messageCount: 1 }));
  }
  await clock.settle()
  expect(world.statusCalls).toBe(1)

  // Varias peticiones durante la consulta solo la repiten una vez.
  finish()
  await clock.settle()
  expect(world.statusCalls).toBe(2)
  expect(has(await draw($), 'rama  main ±1 ')).toBe(true)

  world.changed = 4
  await $.turn.complete({ answer: '', durationMs: 1, isAborted: true, turnId: 't1', reason: 'aborted' })
  await clock.settle()
  expect(has(await draw($), 'rama  main ±4 ')).toBe(true)
})

test('los agentes en espera se consultan con menos frecuencia', async ($, on) => {
  const { clock, world } = await start($, on, { agents: ['waiting'] })
  const callsIn = async (ms: number) => {
    const before = world.agentCalls
    await clock.advance(ms)
    return world.agentCalls - before
  }
  expect(await callsIn(8000)).toBe(0)
  expect(await callsIn(2000)).toBe(1)

  // Si uno vuelve a trabajar, se consultan otra vez cada 2 s.
  world.agents = ['waiting', 'running']
  expect(await callsIn(10_000)).toBe(1)
  expect(await callsIn(4000)).toBe(2)
})

test('el panel solo se redibuja cada 500 ms si hay un paso en curso', { options: { clawd: false } }, async ($, on) => {
  // Cada redibujado cambia `tick`.
  let redraws = 0
  on('state.set', (_, e, next) => {
    if (e.key === 'tick') redraws++
    return next(e)
  })
  const { clock } = await start($, on)
  const redrawsIn = async (ms: number) => {
    const before = redraws
    await clock.advance(ms)
    return redraws - before
  }
  expect(await redrawsIn(4000)).toBe(0)
  await startTurn($)
  expect(await redrawsIn(4000)).toBe(4)
  await publish($, 'Meta', [['Uno', 'in_progress']])
  expect(await redrawsIn(4000)).toBe(8)
  await publish($, 'Meta', [['Uno', 'done']])
  expect(await redrawsIn(4000)).toBe(4)
  await endTurn($)
  expect(await redrawsIn(4000)).toBe(0)
})

test('con Clawd a la vista, el panel se redibuja a su ritmo, y cada segundo si no se ve', async ($, on) => {
  let redraws = 0
  on('state.set', (_, e, next) => {
    if (e.key === 'tick') redraws++
    return next(e)
  })
  const { clock } = await start($, on)
  const redrawsIn = async (ms: number) => {
    const before = redraws
    await clock.advance(ms)
    return redraws - before
  }
  // Sin dibujar el panel (cerrado), una vez por segundo.
  expect(await redrawsIn(4000)).toBe(4)
  // Mientras se dibuja, a 8 cuadros por segundo.
  const before = redraws
  for (let i = 0; i < 24; i++) {
    await draw($)
    await clock.advance(125)
  }
  expect(redraws - before).toBeGreaterThanOrEqual(9)
  // Al dejar de dibujarse, vuelve a una vez por segundo.
  await clock.advance(1000)
  expect(await redrawsIn(4000)).toBe(4)
})

test('la proyección de 5 h usa el ritmo de la última hora', async ($, on) => {
  on('turn.step', async function* (_, e) {
    const usage = usageOf(50, 50)
    return { turnId: e.turnId, index: e.index, answer: '', toolUses: [], stopReason: 'tool_use' as const, usage }
  })
  const resetsAt = '2026-11-30T14:30:00Z'
  const { clock, world } = await start($, on, { limits: [{ kind: 'five_hour', percentUsed: 20, resetsAt }] })
  const respond = async (percentUsed: number) => {
    world.limits = [{ kind: 'five_hour', percentUsed, resetsAt }]
    for await (const _ of $.turn.step({ turnId: 't1', index: 0, model: 'm', messageCount: 1 }));
    await clock.settle()
  }
  await respond(20)
  await clock.advance(30 * 60_000)
  // 40 % en 3 h alcanzaría hasta el reinicio, pero consumió 20 puntos en media hora: quedan 60, o 1 h 30.
  await respond(40)
  expect(has(await draw($), '▲ 5h al 100% en ~1h30m')).toBe(true)

  // Tras una hora sin consumo, el ritmo reciente es cero.
  await clock.advance(60 * 60_000)
  expect(has(await draw($), 'al 100%')).toBe(false)
})

test('la proyección de 7 días usa el ritmo medio y necesita un día de datos', async ($, on) => {
  const { clock, world } = await start($, on)
  const drawWith = async (percentUsed: number, resetsAt: string) => {
    world.limits = [{ kind: 'seven_day', percentUsed, resetsAt }]
    await clock.advance(30_000)
    return draw($)
  }
  // Unas 92 h para el 58 %: el 42 % restante dura unas 66 h y faltan 76 h.
  expect(has(await drawWith(58, '2026-12-03T16:00:00Z'), '▲ 7d al 100% en ~2d18h')).toBe(true)
  expect(has(await drawWith(50, '2026-12-03T16:00:00Z'), 'al 100%')).toBe(false)
  // Con 12 horas no basta.
  expect(has(await drawWith(40, '2026-12-07T00:00:00Z'), 'al 100%')).toBe(false)
})

test('las lecturas del límite se acotan, se interpolan y empiezan de cero en otra ventana', () => {
  const MIN = 60_000
  const resetsAt = NOW + 4 * 60 * MIN
  const limit = (percentUsed: number, reset = resetsAt) => ({
    kind: 'five_hour',
    percentUsed,
    resetsAt: new Date(reset).toISOString(),
  })
  const pointsPerHour = (pace: number | null) => Math.round((pace ?? NaN) * 60 * MIN * 10) / 10
  let list: Sample[] = []
  for (let s = 0; s <= 2 * 3600; s += 5) list = addSample(list, { at: NOW + s * 1000, percent: s / 360, resetsAt })
  expect(list.length).toBeLessThanOrEqual(63)
  const now = NOW + 120 * MIN
  expect(pointsPerHour(recentPace(list, limit(20), now))).toBe(10)

  // 40 puntos tras una pausa de 4 h: a la última hora le toca una cuarta parte.
  const paused = addSample([{ at: NOW - 240 * MIN, percent: 10, resetsAt }], { at: NOW, percent: 50, resetsAt })
  expect(pointsPerHour(recentPace(paused, limit(50), NOW))).toBe(10)

  // Sin media hora de lecturas o con las de otra ventana no hay ritmo reciente.
  expect(recentPace([{ at: NOW, percent: 10, resetsAt }], limit(20), NOW + 29 * MIN)).toBe(null)
  expect(recentPace(list, limit(20, resetsAt + 300 * MIN), now)).toBe(null)
  expect(addSample(list, { at: now, percent: 30, resetsAt: resetsAt + 300 * MIN }).length).toBe(1)
  expect(addSample(list, { at: now, percent: 1, resetsAt }).length).toBe(1)
  // Una bajada de un punto, por redondeo, no borra las lecturas.
  expect(addSample(list, { at: now, percent: (list.at(-1)?.percent ?? 0) - 1, resetsAt }).length).toBeGreaterThan(1)
  // Lo guardado con otra forma no se usa.
  expect(toSamples([{ at: 1, percent: 2, resetsAt: 3 }])).toEqual([{ at: 1, percent: 2, resetsAt: 3 }])
  expect(toSamples([{ at: 1, percent: '2', resetsAt: 3 }])).toBe(null)
  expect(toSamples('x')).toBe(null)
})

test('con muy poco alto nada queda fuera del panel y el paso actual sigue visible', async ($, on) => {
  const { clock, world } = await start($, on)
  await startTurn($)
  await publish($, 'Meta', [['Uno', 'done'], ['Dos', 'in_progress'], ['Tres', 'pending']])
  for (let height = 7; height <= 14; height++) {
    const rows = await draw($, height)
    expect(rows.length, `alto ${height}`).toBeLessThanOrEqual(height)
    expect(has(rows, 'Dos'), `alto ${height}`).toBe(true)
    expect(has(rows, '5h'), `alto ${height}`).toBe(true)
  }
  // Sin plan, la duración del turno tampoco se sale.
  await publish($, 'Meta', [])
  world.limits = [
    { kind: 'five_hour', percentUsed: 75, resetsAt: '2026-11-30T14:00:00Z' },
    { kind: 'seven_day', percentUsed: 58, resetsAt: '2026-12-03T16:00:00Z' },
  ]
  await clock.advance(30_000)
  for (let height = 9; height <= 12; height++) {
    expect((await draw($, height)).length, `alto ${height}`).toBeLessThanOrEqual(height)
  }
})

test('si no se pueden leer los límites, el panel conserva los últimos', async ($, on) => {
  on('turn.step', async function* (_, e) {
    return { turnId: e.turnId, index: e.index, answer: '', toolUses: [], stopReason: 'tool_use' as const, usage: usageOf(1, 1) }
  })
  const { clock, world } = await start($, on)
  Object.defineProperty(world, 'limits', {
    get() {
      throw new Error('sin datos')
    },
  })
  await clock.advance(30_000)
  await startTurn($)
  for await (const _ of $.turn.step({ turnId: 't1', index: 0, model: 'm', messageCount: 1 }));
  await clock.settle()
  expect(has(await draw($), ' 46%')).toBe(true)
})

test('una sesión nueva usa las lecturas del límite que guardaron las anteriores', async ($, on) => {
  const resetsAt = Date.parse('2026-11-30T14:30:00Z')
  // 20 puntos en la última media hora, leídos en otra sesión: quedan 60, o 1 h 30.
  mock.store(on, { samples: [{ at: NOW - 30 * 60_000, percent: 20, resetsAt }] })
  await start($, on, { limits: [{ kind: 'five_hour', percentUsed: 40, resetsAt: new Date(resetsAt).toISOString() }] })
  expect(has(await draw($), '▲ 5h al 100% en ~1h30m')).toBe(true)
})

test('lo guardado con otra forma no se usa', async ($, on) => {
  mock.store(on, { samples: [{ at: 'ayer', percent: 20 }] })
  const { world } = await start($, on)
  expect(world).toBeDefined()
  expect(has(await draw($), 'al 100%')).toBe(false)
})
