import { expect, test } from 'claude-code/testing'
import type { TurnUsage } from 'claude-code'
import { start, draw, publish, startTurn, endTurn, usageOf, has } from './helpers'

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
