import type { PluginOptions } from 'claude-code'
import type { Palette } from './config'
import { WORDS } from './text'
import type { Lang } from './text'

// Las opciones de `userConfig` en plugin.json. Claude Code recarga el módulo al cambiarlas, así que basta con
// guardarlas en una variable del módulo cuando `register` las recibe.
export type HudOptions = { clawd: boolean; palette: Palette; autoOpen: boolean; alerts: boolean; lang: Lang }

export const DEFAULT_OPTIONS: HudOptions = { clawd: true, palette: 'neon', autoOpen: true, alerts: false, lang: 'es' }

let current = DEFAULT_OPTIONS

// Un valor que falte o no tenga la forma esperada usa el de por defecto.
export function setOptions(options: PluginOptions | undefined) {
  current = {
    clawd: options?.clawd !== false,
    palette: options?.palette === 'sobria' ? 'sobria' : 'neon',
    autoOpen: options?.autoOpen !== false,
    alerts: options?.alerts === true,
    lang: options?.lang === 'en' ? 'en' : 'es',
  }
}

export const hudOptions = () => current

// Los textos en el idioma elegido.
export const words = () => WORDS[current.lang]
