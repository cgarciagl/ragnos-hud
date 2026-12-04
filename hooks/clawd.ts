// Clawd, la mascota de Claude Code, en bloques de 9 columnas por 3 filas. Funciones puras: el panel decide
// cuándo hay sitio y qué ánimo toca.

// walk: Claude trabaja y Clawd va y viene. cheer: el plan terminó. idle: esperando tu mensaje.
export type ClawdMood = 'walk' | 'idle' | 'cheer'

export const CLAWD_ROWS = 3
const ART_W = 9
const FACE = { ahead: '▐▛███▜▌', right: '▐█▛██▛▌', left: '▐▜██▜█▌', shut: '▐█████▌' }
const BODY = '▝▜█████▛▘'
const BODY_ARMS_UP = ' ▜█████▛ '
const LEGS = ['  ▘▘ ▝▝  ', ' ▘▘   ▝▝ ']
// Los destellos se dibujan en otro color: `isSparkle` los distingue.
const SPARKLES = ['✦', '·']
export const isSparkle = (ch: string) => SPARKLES.includes(ch)

// Las filas de Clawd para un ancho dado, cada una de exactamente `width` columnas. `t` avanza la animación.
export function clawdRows(mood: ClawdMood, t: number, width: number): string[] {
  const span = Math.max(0, width - ART_W)
  const place = (x: number, rows: string[]) => rows.map(row => ' '.repeat(x) + row + ' '.repeat(span - x))
  const center = Math.floor(span / 2)
  if (mood === 'walk') {
    // Ida y vuelta de un borde al otro, una columna por paso, mirando hacia donde va y parpadeando de vez en cuando.
    const period = Math.max(1, 2 * span)
    const p = t % period
    const x = p <= span ? p : period - p
    const face = t % 9 === 8 ? FACE.shut : p < span ? FACE.right : FACE.left
    return place(x, [` ${face} `, BODY, LEGS[t % 2]!])
  }
  if (mood === 'cheer') {
    // Brazos arriba, con un destello a cada lado que se alterna con cada redibujado.
    const [a, b] = t % 2 ? SPARKLES : [...SPARKLES].reverse()
    const rows = place(center, [`▗${FACE.ahead}▖`, BODY_ARMS_UP, LEGS[0]!])
    const fits = center >= 2 && span - center >= 2
    const spark = (row: string, left: string, right: string) =>
      fits ? row.slice(0, center - 2) + left + row.slice(center - 1, center + ART_W + 1) + right + row.slice(center + ART_W + 2) : row
    return [spark(rows[0]!, a!, b!), spark(rows[1]!, b!, a!), rows[2]!]
  }
  return place(center, [` ${FACE.ahead} `, BODY, LEGS[0]!])
}
