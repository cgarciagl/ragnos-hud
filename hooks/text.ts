// Los textos del panel en cada idioma (opción `lang`). Cada uno cabe en el mismo ancho que su versión en español.
export type Lang = 'es' | 'en'

export type Words = {
  limits: string
  noLimits: string
  exhausts: (label: string, time: string) => string
  agents: (n: number) => string
  // Etiquetas de las barras del pie: 6 columnas.
  ctx: string
  cache: string
  branch: string
  done: (n: number) => string
  more: (n: number) => string
  earlier: (n: number) => string
  later: (n: number) => string
  hello: string
  opened: string
  command: string
  limitAlert: (label: string, percent: number, time: string) => string
  cacheAlert: string
}

export const WORDS: Record<Lang, Words> = {
  es: {
    limits: 'LÍMITES',
    noLimits: 'sin datos de límites aún',
    exhausts: (label, time) => `▲ ${label} al 100% en ~${time}`,
    agents: n => (n === 1 ? '1 agente activo' : `${n} agentes activos`),
    ctx: 'ctx   ',
    cache: 'caché ',
    branch: 'rama  ',
    done: n => (n === 1 ? '1 hecho' : `${n} hechos`),
    more: n => `${n} más`,
    earlier: n => `${n} ${n === 1 ? 'anterior' : 'anteriores'}`,
    later: n => `${n} ${n === 1 ? 'siguiente' : 'siguientes'}`,
    hello: 'hola!',
    opened: 'Ragnos HUD abierto.',
    command: 'Abre el panel Ragnos HUD: límites de uso, plan y estado de la sesión',
    limitAlert: (label, percent, time) => `Límite ${label} al ${percent} %: se reinicia en ${time}.`,
    cacheAlert: 'La caché caduca en menos de 1 min: si escribes ya, el siguiente mensaje la aprovecha.',
  },
  en: {
    limits: 'LIMITS',
    noLimits: 'no limit data yet',
    exhausts: (label, time) => `▲ ${label} at 100% in ~${time}`,
    agents: n => (n === 1 ? '1 active agent' : `${n} active agents`),
    ctx: 'ctx   ',
    cache: 'cache ',
    branch: 'git   ',
    done: n => `${n} done`,
    more: n => `${n} more`,
    earlier: n => `${n} earlier`,
    later: n => `${n} later`,
    hello: 'hi!',
    opened: 'Ragnos HUD opened.',
    command: 'Open the Ragnos HUD panel: usage limits, plan and session status',
    limitAlert: (label, percent, time) => `${label} limit at ${percent}%: resets in ${time}.`,
    cacheAlert: 'The prompt cache expires in under 1 min: write now and the next message reuses it.',
  },
}
