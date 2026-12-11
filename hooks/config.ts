import type { AgentStatus, Color } from 'claude-code'
import type { Ink } from './clawd'

export const PANE = 'ragnos-hud'
export const SIDEBAR_W = 30
export const INNER = SIDEBAR_W - 4
export const H5 = 5 * 3600_000
export const D1 = 24 * 3600_000
export const D7 = 7 * D1
export const REFRESH_MS = 30_000
export const BLINK_MS = 500
// Ritmo mínimo del panel en reposo con Clawd activado: basta para notar que vuelve a tener sitio. Mientras se
// ve, va más rápido (ver `frameMs` en clawd.ts).
export const IDLE_MS = 1000
export const SECOND_MS = 1000
export const AGENTS_MS = 2000
export const WAITING_AGENTS_MS = 10_000
export const CACHE_5M = 5 * 60_000
export const CACHE_1H = 3600_000
// Avisos (opción `alerts`): un límite desde este %, y la caché cuando le queda esto o menos. El margen de la caché
// es el doble del ritmo de REFRESH_MS, para que siempre haya una comprobación dentro.
export const ALERT_LIMIT_AT = 90
export const ALERT_CACHE_MS = 60_000
// Filas que se reservan para el plan antes de mostrar las del pie.
export const MIN_PLAN_ROWS = 6

// Colores del tema activo de Claude Code: el panel cambia con /theme. `neon` es la paleta de siempre; `sobria`
// pinta el marco en gris y los títulos en el color del texto, y solo colorea los avisos.
export type Palette = 'neon' | 'sobria'
const NEON = {
  frame: 'promptBorder',
  accent: 'claude',
  // Bordes y cabecera de LÍMITES.
  hot: 'claude',
  text: 'text',
  label: 'inactive',
  faint: 'subtle',
  ok: 'success',
  warn: 'warning',
  bad: 'error',
} as const satisfies Record<string, Color>
const SOBER = { ...NEON, frame: 'subtle', accent: 'text', hot: 'inactive', ok: 'inactive' } as const satisfies Record<string, Color>
export type Colors = { [K in keyof typeof NEON]: Color }
// Colores de Clawd. Con la paleta sobria los ojos son huecos: con el tema claro, el cuerpo es negro como ellos.
const NEON_INK: Record<Ink, Color | null> = {
  body: 'clawd_body',
  shine: 'claudeShimmer',
  // Negros con cualquier tema, como en la terminal oscura: `clawd_background` sale blanco con el tema claro.
  eye: '#000000',
  spark: 'warning',
  sweat: 'suggestion',
  ball: 'suggestion',
  mini: 'claudeShimmer',
  fx: 'inactive',
}
const SOBER_INK: Record<Ink, Color | null> = {
  ...NEON_INK,
  body: 'text',
  shine: 'inactive',
  eye: null,
  spark: 'inactive',
  sweat: 'inactive',
  ball: 'inactive',
  mini: 'inactive',
}
export const PALETTES: Record<Palette, { colors: Colors; header: string; ink: Record<Ink, Color | null> }> = {
  neon: { colors: NEON, header: '▓▒░ RAGNOS HUD ░▒▓', ink: NEON_INK },
  sobria: { colors: SOBER, header: 'RAGNOS HUD', ink: SOBER_INK },
}

// Sin emojis (▶, ⏸): algunas terminales los dibujan a doble ancho y descuadran el marco.
export const ACTIVE = ['►', '▻']
export const PAUSED = '‖'
export const MARK = { done: '✓', pending: '○', mixed: '…' } as const

export const ACTIVE_AGENT: readonly AgentStatus[] = ['pending', 'running', 'waiting']
