import { expect, test } from 'claude-code/testing'
import { isMonoSafe, widthOf } from '../hooks/plan'
import { WIDTH, start, draw, publish, startTurn, endTurn, usageOf, has } from './helpers'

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
  // Las rayas de los separadores tienen medida fija y caben en la fila con su título y su tiempo.
  const strokes = boxes.filter(b => b.props.height === 0.1)
  expect(strokes.length).toBeGreaterThan(1)
  for (const s of strokes) expect((s.props.width as number) <= WIDTH - 4).toBe(true)
  expect(rows.some(r => r.startsWith(' LÍMITES '))).toBe(true)
  // El marcador de ritmo es una raya fina sobre el color de su celda, no un glifo.
  expect(texts.some(t => t.text.includes('┃'))).toBe(false)
  expect(boxes.some(b => b.props.width === 0.2 && b.props.height === 1)).toBe(true)
  // En la terminal todo sigue igual: los glifos van con su texto.
  expect(has(await draw($), '║ ✓ Uno')).toBe(true)
})

test('lo urgente se oculta después, sin cambiar el orden en pantalla', { timeoutMs: 30_000 }, async ($, on) => {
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
