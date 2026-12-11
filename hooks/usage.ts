import type { Limit, Sample } from '../types'
import { D7, H5 } from './config'

const RECENT_MS = 60 * 60_000
// Con menos tiempo de datos, la proyección variaría demasiado.
export const MIN_PROJECTION_MS = 30 * 60_000
const SAMPLE_GAP_MS = 60_000
// Margen por si la hora de reinicio de una misma ventana varía un poco entre respuestas.
const SAME_WINDOW_MS = 5 * 60_000
// Una lectura puede bajar un poco por redondeo sin que empiece otra ventana.
const DROP_TOLERANCE = 1
const MAX_SAMPLES = 120

// Duración corta: 3d04h, 2h05m o 7m.
export const dur = (ms: number) => {
  const m = Math.max(0, Math.floor(ms / 60_000))
  const d = Math.floor(m / 1440)
  const hh = Math.floor((m % 1440) / 60)
  return d ? `${d}d${String(hh).padStart(2, '0')}h` : hh ? `${hh}h${String(m % 60).padStart(2, '0')}m` : `${m}m`
}

export const resetOf = (l?: Limit) => (l?.resetsAt ? Date.parse(l.resetsAt) : NaN)

const isSameWindow = (a: number, b: number) => Math.abs(a - b) < SAME_WINDOW_MS

// Guarda más o menos una lectura por minuto de la última hora, y la anterior para poder interpolar.
// Si empieza otra ventana, las lecturas anteriores ya no sirven.
export function addSample(samples: Sample[], next: Sample): Sample[] {
  const last = samples.at(-1)
  if (!last || !isSameWindow(last.resetsAt, next.resetsAt) || next.percent < last.percent - DROP_TOLERANCE) {
    return [next]
  }
  const previous = samples.at(-2)
  const isTooClose = previous !== undefined && last.at - previous.at < SAMPLE_GAP_MS
  const all = [...(isTooClose ? samples.slice(0, -1) : samples), next]
  return all.filter((_, i) => i === all.length - 1 || all[i + 1]!.at > next.at - RECENT_MS)
}

// Las lecturas guardadas en $.store, si tienen la forma esperada; null si no.
export function toSamples(value: unknown): Sample[] | null {
  if (!Array.isArray(value)) return null
  const isNumber = (n: unknown) => typeof n === 'number' && Number.isFinite(n)
  const list = value.filter(
    (s): s is Sample => !!s && typeof s === 'object' && isNumber(s.at) && isNumber(s.percent) && isNumber(s.resetsAt),
  )
  return list.length === value.length ? list.slice(-MAX_SAMPLES) : null
}

// Entre dos lecturas se interpola: lo consumido en otra sesión durante una pausa larga no cuenta como reciente.
function percentAt(samples: Sample[], at: number): number {
  const i = samples.findIndex(s => s.at > at)
  const after = samples[i]
  const before = samples[i - 1]
  if (!after) return samples.at(-1)?.percent ?? 0
  if (!before) return after.percent
  return before.percent + ((after.percent - before.percent) * (at - before.at)) / (after.at - before.at)
}

// Puntos por milisegundo en la última hora; null si hay menos de 30 minutos de lecturas de esta ventana.
export function recentPace(samples: Sample[], l: Limit | undefined, now: number): number | null {
  const first = samples[0]
  if (!l || !first || !isSameWindow(first.resetsAt, resetOf(l))) return null
  const start = Math.max(first.at, now - RECENT_MS)
  if (now - start < MIN_PROJECTION_MS) return null
  return Math.max(0, l.percentUsed - percentAt(samples, start)) / (now - start)
}

// Cuánto falta para agotar la ventana al ritmo indicado o, si es null, al ritmo medio desde que empezó.
// Devuelve null si alcanza hasta el reinicio o aún no han pasado `minElapsedMs`.
export function exhaustedIn(
  l: Limit | undefined,
  now: number,
  { windowMs, minElapsedMs, pace }: { windowMs: number; minElapsedMs: number; pace: number | null },
): number | null {
  const left = resetOf(l) - now
  const elapsed = windowMs - left
  if (!l || !(left > 0) || elapsed < minElapsedMs || l.percentUsed <= 0 || l.percentUsed >= 100) return null
  const ms = (100 - l.percentUsed) / (pace ?? l.percentUsed / elapsed)
  return ms < left ? ms : null
}

// Claude Code informa de `five_hour` y `seven_day`, y puede informar de otras ventanas: variantes de esas dos
// (`seven_day_opus`) o el límite de gasto de una pasarela (`spend_limit`). Etiqueta de dos columnas, en ASCII.
export function limitLabel(kind: string): string {
  if (kind === 'five_hour') return '5h'
  if (kind === 'seven_day') return '7d'
  if (kind === 'spend_limit') return '$$'
  const variant = /^(five_hour|seven_day)_([a-z0-9])/i.exec(kind)
  if (variant) return (variant[1] === 'five_hour' ? '5' : '7') + variant[2]!.toLowerCase()
  return (kind.replace(/[^a-z0-9]/gi, '').slice(0, 2).toLowerCase() || '??').padEnd(2)
}

// Duración de la ventana, para el marcador de ritmo; NaN si no se conoce.
export function limitWindow(kind: string): number {
  if (/^five_hour(_|$)/.test(kind)) return H5
  if (/^seven_day(_|$)/.test(kind)) return D7
  return NaN
}
