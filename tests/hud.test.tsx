import { expect, mock, test } from 'claude-code/testing'
import type { On } from 'claude-code'
import type { Engine } from 'claude-code/testing'
import { clean, planRows, widthOf, wrap } from '../hooks/plan'
import type { Step, StepStatus } from '../types'

const WIDTH = 30
const PLAN_TOOL = 'mcp__ragnos-hud__plan'
const NOW = Date.parse('2026-11-30T12:00:00Z')
const LIMITS = [
  { kind: 'five_hour', percentUsed: 46, resetsAt: '2026-11-30T14:10:00Z' },
  { kind: 'seven_day', percentUsed: 58, resetsAt: '2026-12-03T16:00:00Z' },
]

// Los hooks de la prueba hacen de motor: nada más responde por debajo del plugin.
async function start($: Engine, on: On) {
  const clock = mock.clock(on, { now: NOW })
  on('command.register', () => ({ value: { command: 'ragnos' } }))
  on('tool.register', () => ({ value: { tool: PLAN_TOOL } }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('session.usage', () => ({
    value: { startedAt: NOW, context: {} as never, rateLimits: LIMITS },
  }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('session.end', (_, e) => ({ reason: e.reason, sessionId: e.sessionId }))
  on('turn.start', (_, e) => ({ turnId: e.turnId }))
  on('turn.complete', (_, e) => ({ text: e.answer }))
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  await clock.settle()
  return clock
}

async function draw($: Engine, bodyRows = 40) {
  const ui = await $.ui.mount({
    plugin: 'ragnos-hud',
    component: 'Pane',
    requestId: 'ragnos-hud',
    surface: 'terminal',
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
  const rows = boxes.filter(b => b.props.flexDirection !== 'column').map(b => b.text)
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
  const clock = await start($, on)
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
