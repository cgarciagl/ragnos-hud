import { expect, test } from 'claude-code/testing'
import { PLAN_TOOL, start, draw, publish, startTurn, endTurn, has } from './helpers'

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
