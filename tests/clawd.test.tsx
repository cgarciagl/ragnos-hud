import { expect, test } from 'claude-code/testing'
import { BIG_ROWS, CLAWD_ROWS, PARTY_MS } from '../hooks/clawd'
import { WIDTH, LIMITS, start, draw, publish, startTurn, endTurn, has, sprite, colors } from './helpers'

test('Clawd aparece solo si sobra alto, camina durante el turno y salta al terminarlo', async ($, on) => {
  const { clock } = await start($, on)
  // Recién empezada la sesión, entra y saluda; solo si cabe.
  expect(sprite(await draw($))).not.toBe('')
  expect(sprite(await draw($, 10))).toBe('')
  // En el escritorio Clawd se pinta con fondos y las filas siguen midiendo el ancho del panel.
  // Allí no hay filas de marco y Clawd va en una sola fila del alto de cuatro, sin bloques de cuadrante.
  const desktop = await draw($, 40, 'desktop')
  // Con 40 filas, en la terminal sale el Clawd grande.
  expect(desktop.length).toBe((await draw($)).length - 2 - (BIG_ROWS - 1))
  expect(sprite(desktop)).toBe('')
  const ui = await $.ui.mount({
    plugin: 'ragnos-hud',
    component: 'Pane',
    requestId: 'ragnos-hud',
    surface: 'desktop',
    props: { title: 'RAGNOS', isFocused: false, bodyColumns: WIDTH, placement: 'dock', scroll: { offset: 0, bodyRows: 40 }, view: {} },
  })
  const boxes = await ui.findAll({ type: 'Box' })
  await ui.unmount()
  expect(boxes.some(b => b.props.height === CLAWD_ROWS && b.props.width === WIDTH - 4)).toBe(true)
  const pixels = boxes.filter(b => b.props.position === 'absolute' && b.props.backgroundColor === 'clawd_body')
  expect(pixels.length).toBeGreaterThan(3)
  // Subpíxeles de un cuarto de celda: el detalle fino.
  for (const p of pixels) expect(p.props.height).toBe(0.25)
  expect(boxes.some(b => b.props.position === 'absolute' && b.props.backgroundColor === '#ffffff')).toBe(true)
  for (let height = 8; height <= 40; height++) {
    expect((await draw($, height)).length, `alto ${height}`).toBeLessThanOrEqual(height)
  }
  expect((await colors($)).has('clawd_body')).toBe(true)
  // El Clawd grande de la terminal lleva el brillo de los ojos; el pequeño, con menos alto, no cabe con él.
  expect((await colors($)).has('#ffffff'), 'brillo').toBe(true)
  const sizes = new Set<number>()
  // Filas con bloques que no son barras ni marcos (las del cuerpo entero solo llevan █).
  const clawdRows = (rows: string[]) => rows.filter(r => /[█▀▄▌▐▖▗▘▝▛▜▙▟▚▞]/.test(r) && !/[%░═]/.test(r)).length
  for (let height = 10; height <= 40; height++) sizes.add(clawdRows(await draw($, height)))
  expect([...sizes].some(n => n > 0 && n <= CLAWD_ROWS), `pequeño ${[...sizes]}`).toBe(true)
  expect([...sizes].some(n => n > CLAWD_ROWS), `grande ${[...sizes]}`).toBe(true)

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
  expect(sparkles, 'destellos').toBe(true)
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
