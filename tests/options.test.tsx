import { expect, test } from 'claude-code/testing'
import { WIDTH, LIMITS, start, draw, publish, startTurn, endTurn, usageOf, has, colors } from './helpers'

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
