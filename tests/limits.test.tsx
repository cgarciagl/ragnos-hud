import { expect, mock, test } from 'claude-code/testing'
import { NOW, LIMITS, start, draw, startTurn, usageOf, has } from './helpers'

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

test('la proyección de 5 h usa el ritmo de la última hora', { timeoutMs: 30_000 }, async ($, on) => {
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
