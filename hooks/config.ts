import type { AgentStatus, Color } from 'claude-code'

export const PANE = 'ragnos-hud'
export const SIDEBAR_W = 30
export const INNER = SIDEBAR_W - 4
export const H5 = 5 * 3600_000
export const D1 = 24 * 3600_000
export const D7 = 7 * D1
export const REFRESH_MS = 30_000
export const BLINK_MS = 500
export const SECOND_MS = 1000
export const AGENTS_MS = 2000
export const WAITING_AGENTS_MS = 10_000
export const CACHE_5M = 5 * 60_000
export const CACHE_1H = 3600_000
// Filas que se reservan para el plan antes de mostrar las del pie.
export const MIN_PLAN_ROWS = 6

// Colores del tema activo de Claude Code: el panel cambia con /theme.
export const C = {
  frame: 'promptBorder',
  accent: 'claude',
  text: 'text',
  label: 'inactive',
  faint: 'subtle',
  ok: 'success',
  warn: 'warning',
  bad: 'error',
} as const satisfies Record<string, Color>

export const HEADER = '▓▒░ RAGNOS HUD ░▒▓'
// Sin emojis (▶, ⏸): algunas terminales los dibujan a doble ancho y descuadran el marco.
export const ACTIVE = ['►', '▻']
export const PAUSED = '‖'
export const MARK = { done: '✓', pending: '○', mixed: '…' } as const

export const ACTIVE_AGENT: readonly AgentStatus[] = ['pending', 'running', 'waiting']
