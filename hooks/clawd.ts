// Clawd, la mascota de Claude Code, dibujado como pixel art: cada celda del panel son 2×2 píxeles (bloques de
// cuadrante), con un color para los píxeles y otro de fondo para el resto. Funciones puras: el panel decide
// cuándo hay sitio y qué ánimo toca según el estado del HUD; las animaciones van por tiempo, no por fotograma.

// greet: saluda al empezar la sesión. work: Claude trabaja; Clawd va y viene y se para a teclear. party: el
// turno acaba de terminar y salta. cheer: el plan terminó. nervous: el uso pasa del aviso. sleep: se alcanzó un
// límite. play: lleva rato sin nada que hacer y juega con una pelota. idle: espera tu mensaje.
export type ClawdMood = 'greet' | 'work' | 'party' | 'cheer' | 'nervous' | 'sleep' | 'play' | 'idle'

// Qué se pinta: el render traduce cada tinta a un color de la paleta. `eye` puede no tener color (hueco).
export type Ink = 'body' | 'shine' | 'eye' | 'spark' | 'sweat' | 'ball' | 'mini' | 'fx'
export type Cell = { ch: string; fg: FineInk | null; bg: FineInk | null }

// Filas del dibujo. La de arriba queda casi siempre libre: es el aire para saltos, zetas y destellos.
export const CLAWD_ROWS = 4
export const NERVOUS_AT = 80
export const PARTY_MS = 3000
export const GREET_MS = 4500
// Tras este rato sin turnos, de vez en cuando juega con una pelota.
export const PLAY_AFTER_MS = 3 * 60_000
// Cada cuánto se redibuja según el ánimo: más seguido cuando se mueve.
export const frameMs = (mood: ClawdMood) => (mood === 'sleep' || mood === 'cheer' || mood === 'idle' ? 200 : 125)

export type ClawdState = {
  isBusy: boolean
  isPlanDone: boolean
  // El mayor % de los límites vigentes, o null si no se sabe.
  usage: number | null
  // Tiempo desde que acabó el último turno, o null si aún no hubo ninguno.
  sinceTurnMs: number | null
  sinceStartMs: number
  // Subagentes activos: le siguen como Clawds diminutos.
  agents?: number
  // El saludo al empezar la sesión, en el idioma del panel.
  hello?: string
}

export function clawdMood(s: ClawdState) {
  const usage = s.usage ?? 0
  const idleFor = s.sinceTurnMs ?? s.sinceStartMs
  const mood: ClawdMood =
    !s.isBusy && usage >= 100
      ? 'sleep'
      : !s.isBusy && s.sinceTurnMs !== null && s.sinceTurnMs < PARTY_MS
        ? 'party'
        : usage >= NERVOUS_AT
          ? 'nervous'
          : s.isBusy
            ? 'work'
            : s.sinceTurnMs === null && s.sinceStartMs < GREET_MS
              ? 'greet'
              : s.isPlanDone
                ? 'cheer'
                : idleFor >= PLAY_AFTER_MS
                  ? 'play'
                  : 'idle'
  return mood
}

// --- Sprites, en píxeles. B cuerpo, E ojo, M mini-Clawd, S destello, W sudor, O pelota. ---

const ART_W = 18
type Eyes = 'ahead' | 'left' | 'right' | 'up' | 'shut'
type Arms = 'down' | 'up' | 'typeL' | 'typeR' | 'wave1' | 'wave2' | 'in'
type Legs = 0 | 1 | null

// Clawd de 18×5 píxeles: cabeza (2 filas), cuerpo con brazos (2) y patas (1).
function clawd(eyes: Eyes, arms: Arms, legs: Legs): string[] {
  const g = Array.from({ length: 5 }, () => Array<string>(ART_W).fill('.'))
  const fill = (row: number, from: number, to: number, ch = 'B') => {
    for (let x = from; x <= to; x++) g[row]![x] = ch
  }
  fill(0, 3, 14)
  fill(1, 3, 14)
  fill(3, 3, 14)
  const eyeAt = { ahead: [1, 5, 12], left: [1, 4, 11], right: [1, 6, 13], up: [0, 5, 12], shut: null }[eyes]
  if (eyeAt) {
    g[eyeAt[0]!]![eyeAt[1]!] = 'E'
    g[eyeAt[0]!]![eyeAt[2]!] = 'E'
  }
  if (arms === 'down') fill(2, 1, 16)
  if (arms === 'in') fill(2, 2, 15)
  if (arms === 'up') {
    fill(2, 2, 15)
    g[1]![1] = g[1]![16] = 'B'
  }
  if (arms === 'typeL' || arms === 'typeR') {
    fill(2, 2, 15)
    g[arms === 'typeL' ? 3 : 2]![1] = 'B'
    g[arms === 'typeR' ? 3 : 2]![16] = 'B'
  }
  if (arms === 'wave1' || arms === 'wave2') {
    fill(2, 1, 15)
    if (arms === 'wave1') g[1]![16] = 'B'
    else g[1]![16] = g[0]![17] = 'B'
  }
  for (const x of legs === null ? [] : legs === 0 ? [4, 6, 11, 13] : [2, 4, 13, 15]) g[4]![x] = 'B'
  return g.map(row => row.join(''))
}

// Un subagente: un Clawd diminuto de 6×3.
const MINI = [
  ['.MMMM.', 'MEMMEM', '.M..M.'],
  ['.MMMM.', 'MEMMEM', 'M....M'],
]

const INK: Record<string, Ink> = { B: 'body', H: 'shine', E: 'eye', M: 'mini', S: 'spark', W: 'sweat', O: 'ball' }

// Los píxeles (2 por celda en cada sentido) y los textos sueltos, en celdas.
export type Canvas = { px: (Ink | null)[][]; text: { row: number; col: number; text: string; ink: Ink }[] }

function stamp(c: Canvas, sprite: string[], x: number, y: number) {
  sprite.forEach((line, dy) =>
    Array.from(line).forEach((ch, dx) => {
      const row = c.px[y + dy]
      if (ch !== '.' && row && x + dx >= 0 && x + dx < row.length) row[x + dx] = INK[ch]!
    }),
  )
}
// Un píxel suelto (confeti, sudor), solo donde no hay nada.
const dot = (c: Canvas, x: number, y: number, ink: Ink) => {
  const row = c.px[y]
  if (row && x >= 0 && x < row.length && row[x] === null) row[x] = ink
}
// Texto sobre celdas sin píxeles (zetas, burbuja, destellos ✦).
const say = (c: Canvas, row: number, col: number, text: string, ink: Ink = 'fx') => c.text.push({ row, col, text, ink })

// Salto parabólico de `h` píxeles; `p` va de 0 a 1.
const hop = (p: number, h: number) => Math.round(4 * h * p * (1 - p))
// Pseudoaleatorio estable a partir de un entero.
const rand = (n: number) => {
  const s = Math.sin(n * 12.9898) * 43758.5453
  return s - Math.floor(s)
}
// Ojos que parpadean un instante cada `every` ms.
const blink = (now: number, every: number, eyes: Eyes = 'ahead'): Eyes => (now % every < 160 ? 'shut' : eyes)

type Ctx = { c: Canvas; now: number; W: number; span: number; center: number; ground: number }

// Los subagentes activos le siguen como Clawds diminutos que dan saltitos (hasta tres).
function minis(c: Canvas, now: number, s: ClawdState, x: number, side: number, ground: number) {
  const n = Math.min(3, s.agents ?? 0)
  for (let i = 0; i < n; i++) {
    const mx = side < 0 ? x - 8 * (i + 1) : x + ART_W + 2 + 8 * i
    const p = ((now + i * 170) % 500) / 500
    stamp(c, MINI[Math.floor((now + i * 90) / 250) % 2]!, mx, ground + 2 - hop(p, 1))
  }
}

// Va y viene a 8 píxeles por segundo mirando hacia donde va; tras cada vuelta se para a teclear con una burbuja.
const STEP_MS = 125
const TYPE_MS = 3500
function work({ c, now, span, ground }: Ctx, s: ClawdState) {
  const lap = 2 * span * STEP_MS
  const p = now % (lap + TYPE_MS)
  if (p < lap) {
    const step = Math.floor(p / STEP_MS)
    const x = step <= span ? step : 2 * span - step
    const goingRight = step < span
    const stride = Math.floor(p / 250) % 2
    stamp(c, clawd(blink(now, 4100, goingRight ? 'right' : 'left'), 'down', stride as Legs), x, ground - stride)
    minis(c, now, s, x, goingRight ? -1 : 1, ground)
    return
  }
  const k = p - lap
  stamp(c, clawd(blink(now, 1700), Math.floor(k / 150) % 2 ? 'typeL' : 'typeR', 0), 0, ground)
  say(c, 1, 10, `(${'.'.repeat(1 + (Math.floor(k / 400) % 3)).padEnd(3)})`)
  minis(c, now, s, 0, 1, ground)
}

// Salta varias veces: agachado al tocar el suelo y con los brazos arriba en el aire, entre destellos y confeti.
function party({ c, center, ground, W }: Ctx, s: ClawdState) {
  const t = s.sinceTurnMs ?? 0
  const p = (t % 600) / 600
  const h = hop(p, 3)
  if (p < 0.12) stamp(c, clawd('shut', 'in', null), center, ground + 1)
  else stamp(c, clawd('ahead', h > 1 ? 'up' : 'down', h > 0 ? 1 : 0), center, ground - h)
  const col = center / 2
  const on = Math.floor(t / 250) % 2
  say(c, on ? 0 : 1, col - 2, '✦', 'spark')
  say(c, on ? 1 : 0, col + 10, '✦', 'spark')
  say(c, 0, col + (on ? 12 : -4), '·', 'spark')
  // Confeti: cae un píxel cada 125 ms desde arriba, en columnas al azar.
  const colors: Ink[] = ['spark', 'shine', 'sweat']
  for (let i = 0; i < 12; i++) {
    const born = i * 200
    if (t < born) continue
    const y = Math.floor((t - born) / STEP_MS) % 9
    dot(c, Math.floor(rand(i + Math.floor((t - born) / 1125) * 13) * W), y, colors[i % 3]!)
  }
}

// Brazos arriba, meciéndose, con destellos que titilan.
function cheer({ c, now, center, ground }: Ctx) {
  const sway = [0, 1, 0, -1][Math.floor(now / 400) % 4]!
  stamp(c, clawd(blink(now, 3300), 'up', 0), center + sway, ground)
  const col = center / 2
  const on = Math.floor(now / 400) % 2
  say(c, 1, col - 2, on ? '✦' : '·', 'spark')
  say(c, 1, col + 10, on ? '·' : '✦', 'spark')
  say(c, 0, col + (on ? -1 : 9), '✦', 'spark')
}

// Tiembla, mira a un lado y a otro y le caen gotas de sudor, una de cada lado.
function nervous({ c, now, center, ground }: Ctx, s: ClawdState) {
  const x = center + [0, 1, 0, -1][Math.floor(now / 125) % 4]!
  stamp(c, clawd(Math.floor(now / 250) % 2 ? 'left' : 'right', 'in', 0), x, ground)
  const k = Math.floor(now / 125) % 12
  const side = Math.floor(now / 1500) % 2
  if (k < 6) dot(c, side ? x + 16 : x + 1, ground - 1 + k, 'sweat')
  minis(c, now, s, x, -1, ground)
}

// Agachado, con los ojos cerrados y respirando despacio; las zetas suben en diagonal.
function sleep({ c, now, center, ground }: Ctx) {
  stamp(c, clawd('shut', Math.floor(now / 1500) % 2 ? 'in' : 'down', null), center, ground + 1)
  const col = center / 2 + 9
  for (let i = 0; i < 3; i++) {
    const rise = Math.floor(((now + i * 1000) % 3000) / 1000)
    say(c, 2 - rise, col + rise, rise === 2 ? 'Z' : 'z')
  }
}

// Al empezar la sesión entra caminando desde la izquierda y saluda con la mano.
function greet({ c, center, ground }: Ctx, s: ClawdState) {
  const t = s.sinceStartMs
  const x = Math.min(center, Math.floor(t / STEP_MS))
  if (x < center) {
    const stride = Math.floor(t / 250) % 2
    stamp(c, clawd('right', 'down', stride as Legs), x, ground - stride)
    return
  }
  stamp(c, clawd('ahead', Math.floor(t / 200) % 2 ? 'wave1' : 'wave2', 0), center, ground)
  say(c, 0, center / 2 + 10, s.hello ?? 'hola!')
}

// Bota una pelota a su lado y la sigue con la mirada; después descansa como en reposo.
function play(ctx: Ctx) {
  const { c, now, center, ground } = ctx
  const p = now % 20_000
  if (p >= 8000) return idle(ctx)
  const h = hop((p % 700) / 700, 5)
  // La mano baja cuando la pelota sube hasta ella.
  stamp(c, clawd(h > 2 ? 'right' : 'ahead', h > 3 ? 'typeR' : 'down', 0), center, ground)
  stamp(c, ['OO'], center + 18, ground + 4 - h)
}

// Casi siempre quieto; de vez en cuando parpadea, mira a los lados, da un saltito y se estira.
function idle({ c, now, center, ground }: Ctx) {
  const p = now % 20_000
  const look: Eyes = p > 5000 && p < 6200 ? 'left' : p > 6600 && p < 7800 ? 'right' : 'ahead'
  if (p >= 12_000 && p < 12_500) {
    const h = hop((p - 12_000) / 500, 2)
    stamp(c, clawd('ahead', h ? 'up' : 'down', h ? 1 : 0), center, ground - h)
    return
  }
  if (p >= 16_500 && p < 18_300) {
    stamp(c, clawd('shut', 'up', 0), center, ground)
    say(c, 1, center / 2 + 10, p < 17_400 ? 'o' : 'O')
    return
  }
  stamp(c, clawd(blink(p, 3700, look), 'down', 0), center, ground)
}

// Las celdas de Clawd para `cols` columnas y CLAWD_ROWS filas. `now`: la hora, que mueve todo.
export function clawdCells(mood: ClawdMood, s: ClawdState, now: number, cols: number): Cell[][] {
  return toCells(clawdCanvas(mood, s, now, cols), cols)
}

// Los píxeles de Clawd, para las superficies que los pintan uno a uno en vez de con bloques de cuadrante.
export function clawdCanvas(mood: ClawdMood, s: ClawdState, now: number, cols: number): Canvas {
  const W = cols * 2
  const c: Canvas = { px: Array.from({ length: CLAWD_ROWS * 2 }, () => Array<Ink | null>(W).fill(null)), text: [] }
  const span = Math.max(0, W - ART_W)
  // Centrado en una columna par, para que los bordes caigan en medio bloque igual que en reposo.
  const center = 2 * Math.floor(span / 4)
  const ctx: Ctx = { c, now, W, span, center, ground: CLAWD_ROWS * 2 - 5 }
  if (mood === 'work') work(ctx, s)
  else if (mood === 'party') party(ctx, s)
  else if (mood === 'cheer') cheer(ctx)
  else if (mood === 'nervous') nervous(ctx, s)
  else if (mood === 'sleep') sleep(ctx)
  else if (mood === 'greet') greet(ctx, s)
  else if (mood === 'play') play(ctx)
  else idle(ctx)
  if (mood !== 'work' && mood !== 'nervous') minis(c, now, s, center, -1, ctx.ground)
  return c
}

// Bloque de cuadrante según los píxeles encendidos: arriba-izq. 1, arriba-der. 2, abajo-izq. 4, abajo-der. 8.
const QUAD = ' ▘▝▀▖▌▞▛▗▚▐▜▄▙▟█'
// Si una celda tiene más de dos tintas, gana la que más ocupa y, a igualdad, la de más arriba en esta lista.
const RANK: FineInk[] = ['body', 'mini', 'eye', 'shine', 'mouth', 'glint', 'spark', 'sweat', 'ball', 'fx']

// --- Detalle fino: fuera de la terminal cada píxel se dibuja con 2×2 subpíxeles, y caben más rasgos. ---

// `glint`: el brillo de cada ojo; `mouth`: la boca, del color de los ojos.
export type FineInk = Ink | 'glint' | 'mouth'

// Los píxeles al doble de resolución, con brillo en los ojos, boca entre ellos y un borde de luz arriba de
// cada parte del cuerpo.
export function clawdFine(c: Canvas): (FineInk | null)[][] {
  const fine: (FineInk | null)[][] = c.px.flatMap(row => {
    const line = row.flatMap(ink => [ink, ink])
    return [line, [...line]]
  })
  const at = (y: number, x: number) => fine[y]?.[x] ?? null
  // Luz en el borde de arriba del cuerpo.
  for (let y = 0; y < fine.length; y++) {
    for (let x = 0; x < fine[y]!.length; x++) {
      if (at(y, x) === 'body' && at(y - 1, x) === null) fine[y]![x] = 'shine'
    }
  }
  c.px.forEach((row, y) => {
    const eyes = row.flatMap((ink, x) => (ink === 'eye' ? [x] : []))
    for (const x of eyes) fine[2 * y]![2 * x] = 'glint'
    // Una sonrisa centrada entre cada par de ojos, justo debajo de ellos: las comisuras arriba y el centro abajo.
    for (let i = 0; i + 1 < eyes.length; i += 2) {
      const mid = eyes[i]! + eyes[i + 1]! + 1
      const smile: [number, number][] = [[0, -2], [0, 1], [1, -1], [1, 0]]
      for (const [dy, dx] of smile) {
        const fy = 2 * y + 2 + dy
        if (at(fy, mid + dx) === 'body') fine[fy]![mid + dx] = 'mouth'
      }
    }
  })
  return fine
}

// Un texto suelto solo se pone si cabe y no tapa ningún píxel.
// Píxeles de cualquier detalle (2×2 por celda) y textos sueltos, en celdas.
type Grid = { px: (FineInk | null)[][]; text: Canvas['text'] }

export function fitsText(c: Grid, row: number, col: number, length: number, cols: number) {
  if (row < 0 || row >= c.px.length / 2 || col < 0 || col + length > cols) return false
  for (let x = 2 * col; x < 2 * (col + length); x++) {
    if (c.px[2 * row]?.[x] !== null || c.px[2 * row + 1]?.[x] !== null) return false
  }
  return true
}

function toCells(c: Grid, cols: number): Cell[][] {
  const rows: Cell[][] = []
  for (let r = 0; r < c.px.length / 2; r++) {
    const row: Cell[] = []
    const top = c.px[2 * r]!
    const bottom = c.px[2 * r + 1]!
    for (let col = 0; col < cols; col++) {
      const px: (FineInk | null)[] = [top[2 * col] ?? null, top[2 * col + 1] ?? null, bottom[2 * col] ?? null, bottom[2 * col + 1] ?? null]
      const inks = [...new Set(px.filter((p): p is FineInk => p !== null))]
      if (!inks.length) {
        row.push({ ch: ' ', fg: null, bg: null })
        continue
      }
      const count = (ink: FineInk) => px.filter(p => p === ink).length
      inks.sort((a, b) => count(b) - count(a) || RANK.indexOf(a) - RANK.indexOf(b))
      const [fg, bg] = inks
      // Con huecos, los píxeles de otras tintas se pintan con la principal; sin huecos, la segunda va de fondo.
      const isFull = px.every(p => p !== null)
      const mask = px.reduce((m, p, i) => (p !== null && (!isFull || p === fg) ? m | (1 << i) : m), 0)
      row.push({ ch: QUAD[mask]!, fg: fg!, bg: isFull && bg ? bg : null })
    }
    rows.push(row)
  }
  for (const { row, col, text, ink } of c.text) {
    const chars = Array.from(text)
    const cells = rows[row]
    if (!cells || !fitsText(c, row, col, chars.length, cols)) continue
    chars.forEach((ch, i) => (cells[col + i] = { ch, fg: ink, bg: null }))
  }
  return rows
}

// En la terminal, si sobra alto: Clawd al doble de tamaño (CLAWD_ROWS × 2 filas) con el detalle fino de la app,
// en bloques de cuadrante. La escena se calcula a media anchura y cada píxel ocupa una celda entera.
export const BIG_ROWS = CLAWD_ROWS * 2

export function clawdBigCells(mood: ClawdMood, s: ClawdState, now: number, cols: number): Cell[][] {
  const canvas = clawdCanvas(mood, s, now, Math.floor(cols / 2))
  const fine = clawdFine(canvas).map(row => [...row, ...Array<FineInk | null>(Math.max(0, 2 * cols - row.length)).fill(null)])
  // Los textos (saludo, zetas, destellos) van en la celda de arriba a la izquierda de las cuatro que ocupan ahora,
  // sin salirse por la derecha (el saludo, junto a la mano, quedaría fuera); toCells quita los que tapan un píxel.
  const text = canvas.text.map(t => ({ ...t, row: 2 * t.row, col: Math.max(0, Math.min(2 * t.col, cols - [...t.text].length)) }))
  return toCells({ px: fine, text }, cols)
}

// Las filas como texto, para las pruebas.
export const clawdText = (rows: Cell[][]) => rows.map(row => row.map(cell => cell.ch).join(''))
