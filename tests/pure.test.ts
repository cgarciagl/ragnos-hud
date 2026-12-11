import { expect, test } from 'claude-code/testing'
import { BIG_ROWS, CLAWD_ROWS, clawdBigCells, clawdCanvas, clawdCells, clawdFine, clawdMood, clawdText, GREET_MS, PARTY_MS, PLAY_AFTER_MS } from '../hooks/clawd'
import type { ClawdMood } from '../hooks/clawd'
import { clean, isMonoSafe, planRows, widthOf, wrap } from '../hooks/plan'
import { WORDS } from '../hooks/text'
import { addSample, dur, exhaustedIn, limitLabel, limitWindow, recentPace, toSamples } from '../hooks/usage'
import type { Sample, Step, StepStatus } from '../types'

const NOW = Date.parse('2026-11-30T12:00:00Z')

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

test('las ventanas de límite tienen etiqueta de dos columnas y, si se conoce, su duración', () => {
  const cases: [string, string, number][] = [
    ['five_hour', '5h', 5 * 3600_000],
    ['seven_day', '7d', 7 * 24 * 3600_000],
    ['seven_day_opus', '7o', 7 * 24 * 3600_000],
    ['five_hour_sonnet', '5s', 5 * 3600_000],
    ['spend_limit', '$$', NaN],
    ['monthly', 'mo', NaN],
    ['x', 'x ', NaN],
    ['ñ', '??', NaN],
  ]
  for (const [kind, label, windowMs] of cases) {
    expect(limitLabel(kind), kind).toBe(label)
    expect(limitWindow(kind), kind).toBe(windowMs)
  }
})

test('dur y exhaustedIn', () => {
  expect(dur(7 * 60_000)).toBe('7m')
  expect(dur(125 * 60_000)).toBe('2h05m')
  expect(dur((3 * 24 * 60 + 4 * 60) * 60_000)).toBe('3d04h')
  const H5 = 5 * 3600_000
  const l = { kind: 'five_hour', percentUsed: 50, resetsAt: new Date(NOW + 2 * 3600_000).toISOString() }
  // 3 h para el 50 %: al mismo ritmo, el resto llega en 3 h, después del reinicio.
  expect(exhaustedIn(l, NOW, { windowMs: H5, minElapsedMs: 0, pace: null })).toBe(null)
  // Al doble de ritmo, se agota en 1 h 30 min, antes del reinicio.
  const pace = 50 / (3 * 3600_000)
  expect(exhaustedIn(l, NOW, { windowMs: H5, minElapsedMs: 0, pace: pace * 2 })).toBe(1.5 * 3600_000)
})

test('isMonoSafe deja sueltos los glifos que la fuente del escritorio puede no tener', () => {
  for (const ch of ['a', 'Ñ', 'á', '±', '·', '║', '═', '┃', '━', '╠']) expect(isMonoSafe(ch), ch).toBe(true)
  for (const ch of ['✓', '►', '▻', '‖', '○', '…', '↻', '▲', '▼', '█', '░', '▒', '▓', '日']) expect(isMonoSafe(ch), ch).toBe(false)
})

test('los textos en inglés miden lo mismo que en español donde el panel lo necesita', () => {
  const { es, en } = WORDS
  for (const key of ['ctx', 'cache', 'branch'] as const) expect(widthOf(en[key]), key).toBe(widthOf(es[key]))
  const steps: Step[] = Array.from({ length: 20 }, (_, i) => ({ id: `${i}`, text: `p${i}`, status: i < 8 ? 'done' : i === 8 ? 'in_progress' : 'pending' }))
  const rows = planRows(steps, 24, 6, en)
  const texts = rows.flatMap(r => (r.kind === 'summary' ? [r.text] : []))
  expect(texts.some(t => t.endsWith(' done'))).toBe(true)
  expect(texts.some(t => t.endsWith(' more'))).toBe(true)
  for (const lang of [es, en]) {
    for (const t of [lang.noLimits, lang.exhausts('7d', '3d04h'), lang.agents(12), lang.done(30), lang.earlier(30), lang.later(30)]) {
      expect(widthOf(t) <= 24, t).toBe(true)
    }
  }
})

test('el detalle fino de Clawd dobla la resolución y le pone brillo en los ojos, boca y luz arriba', () => {
  const state = { isBusy: false, isPlanDone: false, usage: 40, sinceTurnMs: null, sinceStartMs: 60_000 }
  const canvas = clawdCanvas('idle', state, 1000, 26)
  const fine = clawdFine(canvas)
  expect(fine.length).toBe(canvas.px.length * 2)
  expect(fine[0]!.length).toBe(canvas.px[0]!.length * 2)
  const count = (ink: string) => fine.flat().filter(p => p === ink).length
  expect(count('glint')).toBe(2)
  expect(count('mouth')).toBe(4)
  expect(count('shine')).toBeGreaterThan(10)
  expect(count('eye')).toBe(6)
})

test('el Clawd grande de la terminal mide el doble de alto, cabe en el ancho y lleva brillo en los ojos', () => {
  const state = { isBusy: false, isPlanDone: false, usage: 40, sinceTurnMs: null, sinceStartMs: 60_000 }
  const moods: ClawdMood[] = ['greet', 'work', 'party', 'cheer', 'nervous', 'sleep', 'play', 'idle']
  for (const mood of moods) {
    for (const now of [0, 1000, 5000, 9000]) {
      const rows = clawdBigCells(mood, { ...state, sinceStartMs: now }, now, 26)
      expect(rows.length).toBe(BIG_ROWS)
      for (const row of clawdText(rows)) expect(widthOf(row), `${mood} ${now}`).toBe(26)
    }
  }
  const idle = clawdBigCells('idle', state, 1000, 26).flat()
  expect(idle.some(c => c.fg === 'eye' && c.bg === 'glint')).toBe(true)
  expect(idle.some(c => c.fg === 'mouth' || c.bg === 'mouth')).toBe(true)
  expect(idle.some(c => c.fg === 'shine' || c.bg === 'shine')).toBe(true)
  // El saludo y los destellos de la fiesta también salen en grande.
  const greet = [1000, 3000, 4000].flatMap(now => clawdText(clawdBigCells('greet', { ...state, sinceStartMs: now }, now, 26)))
  expect(greet.some(row => row.includes('hola!'))).toBe(true)
  const party = [0, 250, 500, 750].flatMap(now => clawdText(clawdBigCells('party', { ...state, sinceTurnMs: now }, now, 26)))
  expect(party.some(row => row.includes('✦'))).toBe(true)
})
