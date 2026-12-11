import type { PluginOptions } from 'claude-code'
import type { Palette } from './config'

// Las opciones de `userConfig` en plugin.json. Claude Code recarga el módulo al cambiarlas, así que basta con
// guardarlas en una variable del módulo cuando `register` las recibe.
export type HudOptions = { clawd: boolean; palette: Palette; autoOpen: boolean; alerts: boolean }

export const DEFAULT_OPTIONS: HudOptions = { clawd: true, palette: 'neon', autoOpen: true, alerts: false }

let current = DEFAULT_OPTIONS

// Un valor que falte o no tenga la forma esperada usa el de por defecto.
export function setOptions(options: PluginOptions | undefined) {
  current = {
    clawd: options?.clawd !== false,
    palette: options?.palette === 'sobria' ? 'sobria' : 'neon',
    autoOpen: options?.autoOpen !== false,
    alerts: options?.alerts === true,
  }
}

export const hudOptions = () => current
