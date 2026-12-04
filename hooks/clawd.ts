// Clawd, la mascota de Claude Code, en bloques de 9 columnas por 3 filas. Funciones puras: el panel decide
// cuándo hay sitio y qué ánimo toca según el estado del HUD.

// work: Claude trabaja; Clawd va y viene y se para a teclear. party: el turno acaba de terminar y salta.
// cheer: el plan terminó. nervous: el uso pasa del aviso. sleep: se alcanzó un límite. idle: espera tu mensaje.
export type ClawdMood = 'work' | 'party' | 'cheer' | 'nervous' | 'sleep' | 'idle'

export const CLAWD_ROWS = 3
// Desde qué % de uso se pone nervioso y cuánto dura el salto al terminar un turno.
export const NERVOUS_AT = 80
export const PARTY_MS = 4000

// Qué ánimo toca. `usage`: el mayor % de los límites vigentes. `sinceTurnMs`: tiempo desde que acabó el turno.
export function clawdMood(s: { isBusy: boolean; isPlanDone: boolean; usage: number | null; sinceTurnMs: number | null }) {
  const usage = s.usage ?? 0
  const mood: ClawdMood =
    !s.isBusy && usage >= 100
      ? 'sleep'
      : !s.isBusy && s.sinceTurnMs !== null && s.sinceTurnMs < PARTY_MS
        ? 'party'
        : usage >= NERVOUS_AT
          ? 'nervous'
          : s.isBusy
            ? 'work'
            : s.isPlanDone
              ? 'cheer'
              : 'idle'
  return mood
}

const ART_W = 9
// Los ojos son los huecos de ▛ y ▜.
const FACE = { ahead: '▐▛███▜▌', right: '▐█▛██▛▌', left: '▐▜██▜█▌', shut: '▐█████▌' }
const BODY = '▝▜█████▛▘'
const BODY_ARMS_UP = ' ▜█████▛ '
// Al teclear, los brazos bajan por turnos.
const BODY_TYPING = ['▖▜█████▛▘', '▝▜█████▛▗']
const LEGS = ['  ▘▘ ▝▝  ', ' ▘▘   ▝▝ ']
const BLANK = ' '.repeat(ART_W)
const ARMS_UP = (face: string) => `▗${face}▖`
const HEAD = (face: string) => ` ${face} `

// Lo que no es el cuerpo (destellos, burbuja, sudor, zetas) se dibuja en otro color. Los destellos, en el de
// acento de los avisos.
const SPARKLES = ['✦', '·']
export const isSparkle = (ch: string) => SPARKLES.includes(ch)
export const isBody = (ch: string) => ch >= '▀' && ch <= '▟'

// Cuadros de cada ánimo. `t` avanza con cada redibujado.
type Art = { x: number; rows: string[]; marks?: [row: number, col: number, text: string][] }

// Ida y vuelta de un borde al otro, una columna por paso, mirando hacia donde va y parpadeando de vez en
// cuando. Tras cada vuelta se para a teclear en el borde izquierdo, con una burbuja de puntos suspensivos.
const TYPE_STEPS = 10
function work(t: number, span: number): Art {
  const lap = 2 * span
  const p = t % (lap + TYPE_STEPS)
  if (p < lap) {
    const x = p <= span ? p : lap - p
    const face = t % 9 === 8 ? FACE.shut : p < span ? FACE.right : FACE.left
    return { x, rows: [HEAD(face), BODY, LEGS[t % 2]!] }
  }
  const k = p - lap
  const dots = '.'.repeat(1 + (k % 3)).padEnd(3)
  return { x: 0, rows: [HEAD(k % 5 === 4 ? FACE.shut : FACE.ahead), BODY_TYPING[k % 2]!, LEGS[0]!], marks: [[0, 9, `(${dots})`]] }
}

// Salta entre destellos: un cuadro agachado y otro en el aire con los brazos arriba.
function party(t: number, center: number): Art {
  if (t % 2)
    return {
      x: center,
      rows: [BLANK, HEAD(FACE.ahead), BODY],
      marks: [[0, 1, '·'], [0, 7, '·'], [2, -2, '✦'], [2, 10, '✦']],
    }
  return {
    x: center,
    rows: [ARMS_UP(FACE.ahead), BODY_ARMS_UP, LEGS[1]!],
    marks: [[0, -2, '✦'], [0, 10, '✦'], [1, -2, '·'], [1, 10, '·']],
  }
}

// Brazos arriba, con un destello a cada lado que se alterna con cada redibujado.
function cheer(t: number, center: number): Art {
  const [a, b] = t % 2 ? SPARKLES : [...SPARKLES].reverse()
  return {
    x: center,
    rows: [ARMS_UP(FACE.ahead), BODY_ARMS_UP, LEGS[0]!],
    marks: [[0, -2, a!], [0, 10, b!], [1, -2, b!], [1, 10, a!]],
  }
}

// Tiembla, mira a un lado y a otro y le caen gotas de sudor, una por cada lado.
const SWEAT: [number, number, string][] = [[0, 8, "'"], [1, 9, ','], [2, 9, '.'], [0, 0, "'"], [1, -1, ','], [2, -1, '.']]
function nervous(t: number, center: number, span: number): Art {
  const shake = [0, 1, 0, -1][t % 4]!
  const x = Math.max(0, Math.min(span, center + shake))
  return { x, rows: [HEAD(t % 2 ? FACE.left : FACE.right), BODY, LEGS[0]!], marks: [SWEAT[t % SWEAT.length]!] }
}

// Agachado con los ojos cerrados; las zetas suben una a una.
const ZS: [number, number, string][] = [[1, 9, 'z'], [0, 10, 'z'], [0, 12, 'Z']]
function sleep(t: number, center: number): Art {
  const breath = t % 4 < 2 ? BODY : ' ▜█████▛ '
  return { x: center, rows: [BLANK, HEAD(FACE.shut), breath], marks: ZS.slice(0, t % (ZS.length + 1)) }
}

// Casi siempre quieto; de vez en cuando parpadea, mira a los lados y se estira como si bostezara.
const IDLE: (keyof typeof FACE | 'yawn')[] = [
  ...Array<'ahead'>(8).fill('ahead'),
  'shut',
  ...Array<'ahead'>(4).fill('ahead'),
  'left',
  'left',
  'ahead',
  'right',
  'right',
  ...Array<'ahead'>(6).fill('ahead'),
  'shut',
  ...Array<'ahead'>(8).fill('ahead'),
  'yawn',
  'yawn',
  'yawn',
  ...Array<'ahead'>(3).fill('ahead'),
]
function idle(t: number, center: number): Art {
  const look = IDLE[t % IDLE.length]!
  if (look === 'yawn') return { x: center, rows: [ARMS_UP(FACE.shut), BODY_ARMS_UP, LEGS[0]!], marks: [[0, 10, 'o']] }
  return { x: center, rows: [HEAD(FACE[look]), BODY, LEGS[0]!] }
}

// Las filas de Clawd para un ancho dado, cada una de exactamente `width` columnas. Lo que no cabe a los lados
// del dibujo se omite.
export function clawdRows(mood: ClawdMood, t: number, width: number): string[] {
  const span = Math.max(0, width - ART_W)
  const center = Math.floor(span / 2)
  const art =
    mood === 'work'
      ? work(t, span)
      : mood === 'party'
        ? party(t, center)
        : mood === 'cheer'
          ? cheer(t, center)
          : mood === 'nervous'
            ? nervous(t, center, span)
            : mood === 'sleep'
              ? sleep(t, center)
              : idle(t, center)
  const rows = art.rows.map(row => Array.from(' '.repeat(art.x) + row + ' '.repeat(span - art.x)))
  for (const [r, col, text] of art.marks ?? []) {
    const chars = Array.from(text)
    const at = art.x + col
    if (at < 0 || at + chars.length > width) continue
    chars.forEach((ch, i) => {
      if (rows[r]![at + i] === ' ') rows[r]![at + i] = ch
    })
  }
  return rows.map(row => row.join(''))
}
