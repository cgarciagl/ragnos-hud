import { atom, read, update } from 'claude-code'
import type { EngineInterface, TurnUsage, VcsWorkingCopy } from 'claude-code'
import type { CacheLife, ContextUse, Limit, Plan, Sample, Turn } from '../types'
import {
  ACTIVE_AGENT,
  AGENTS_MS,
  ALERT_CACHE_MS,
  ALERT_LIMIT_AT,
  BLINK_MS,
  CACHE_1H,
  CACHE_5M,
  IDLE_MS,
  REFRESH_MS,
  SECOND_MS,
  WAITING_AGENTS_MS,
} from './config'
import { hudOptions, words } from './options'
import { clean, isFinished } from './plan'
import { addSample, dur, limitLabel, resetOf, toSamples } from './usage'

// --- Valores que lee el panel. Cada escritura lo redibuja. ---
// Claude Code solo acepta read y update en el archivo que define el atom: todo acceso pasa por aquí.

export const limits = atom({ plugin: 'ragnos-hud', key: 'limits' } as const, [], { shape: 'limits-1' })
export const plan = atom({ plugin: 'ragnos-hud', key: 'plan' } as const, null, { shape: 'plan-1' })
export const cacheHit = atom({ plugin: 'ragnos-hud', key: 'cacheHit' } as const, null, { shape: 'cacheHit-1' })
export const cacheLife = atom({ plugin: 'ragnos-hud', key: 'cacheLife' } as const, null, { shape: 'cacheLife-2' })
// El modelo de la sesión, como lo muestra /model; null si no se pudo saber.
export const model = atom({ plugin: 'ragnos-hud', key: 'model' } as const, null, { shape: 'model-1' })
// Lecturas del límite de 5 h en la última hora, para la proyección.
export const samples = atom({ plugin: 'ragnos-hud', key: 'samples' } as const, [], { shape: 'samples-1' })
export const contextUsed = atom({ plugin: 'ragnos-hud', key: 'contextUsed' } as const, null, { shape: 'contextUsed-3' })
export const branch = atom({ plugin: 'ragnos-hud', key: 'branch' } as const, null, { shape: 'branch-1' })
// Archivos con cambios sin commit; null si no se pudo saber.
export const changes = atom({ plugin: 'ragnos-hud', key: 'changes' } as const, 0, { shape: 'changes-1' })
export const turn = atom({ plugin: 'ragnos-hud', key: 'turn' } as const, null, { shape: 'turn-1' })
export const agents = atom({ plugin: 'ragnos-hud', key: 'agents' } as const, 0)
export const busy = atom({ plugin: 'ragnos-hud', key: 'busy' } as const, false)
export const tick = atom({ plugin: 'ragnos-hud', key: 'tick' } as const, 0)

// Para el trabajo que se lanza sin esperarlo: si falla (por ejemplo, porque el módulo ya se descargó al cerrar la
// sesión o en una prueba), el panel conserva los datos anteriores y no queda una promesa rechazada sin atender.
export function ignore() {
  return undefined
}

// --- Temporizadores y consultas: estado propio del módulo, que se pierde al recargarlo. ---

// Temporizador que puede cambiar de ritmo. Con `null` se detiene. Es un bucle de $.clock.sleep y no un
// $.clock.every con una función flecha, porque el directorio de plugins solo acepta $ como argumento entero
// de una función declarada. Cada cambio de ritmo empieza otra vuelta (`run`); la anterior acaba al despertar.
type PulseJob = 'refresh' | 'redraw' | 'agents'
type Pulse = { job: PulseJob; ms: number | null; run: number }

function setPulse($: EngineInterface, pulse: Pulse, ms: number | null) {
  if (pulse.ms === ms) return
  pulse.ms = ms
  pulse.run += 1
  if (ms !== null) void pulseLoop($, pulse, pulse.run).catch(() => undefined)
}

async function pulseLoop($: EngineInterface, pulse: Pulse, run: number) {
  while (pulse.run === run && pulse.ms !== null) {
    await $.clock.sleep(pulse.ms)
    if (pulse.run !== run) return
    // Sin esperar al trabajo, para que el ritmo no se retrase si una consulta tarda.
    void runPulse($, pulse.job).catch(ignore)
  }
}

async function runPulse($: EngineInterface, job: PulseJob) {
  if (job === 'agents') return refreshAgents($)
  if (job === 'redraw') {
    // Si el panel no se dibujó desde el último redibujado (está cerrado), Clawd ya no pide ritmo.
    if (!clawdFrame.seen) clawdFrame.ms = null
    clawdFrame.seen = false
    redraw($)
    return syncRedraw($)
  }
  // Mantiene al día los datos, la cuenta atrás y el marcador de ritmo de los límites.
  refreshAll($)
  void checkAlerts($).catch(ignore)
  void syncRedraw($).catch(ignore)
  redraw($)
}

const refreshPulse: Pulse = { job: 'refresh', ms: null, run: 0 }
const redrawPulse: Pulse = { job: 'redraw', ms: null, run: 0 }
const agentsPulse: Pulse = { job: 'agents', ms: null, run: 0 }
let isCheckingChanges = false
// Consulta de cambios pedida mientras había otra en marcha.
let queuedCheck: { copy: VcsWorkingCopy | null } | undefined
// Cuándo empezó la sesión y terminó el último turno de la conversación principal, para Clawd.
let sessionStartedAt: number | null = null
let turnEndedAt: number | null = null
// Cada cuánto pide redibujarse Clawd mientras se ve (lo anota el panel al dibujarlo), y si se dibujó desde el
// último redibujado.
const clawdFrame: { ms: number | null; seen: boolean } = { ms: null, seen: false }

// La llama el panel cada vez que dibuja: sin $, porque solo anota el ritmo para el siguiente redibujado.
export function noteClawd(ms: number | null) {
  clawdFrame.ms = ms
  clawdFrame.seen = true
}
// Entrada acumulada de las respuestas del turno en curso.
let turnInput = { turnId: '', cached: 0, sent: 0 }

// Suma la entrada de una respuesta a la del turno; si el turno es otro, empieza de cero.
function addTurnInput(turnId: string, input: { cached: number; sent: number }) {
  const before = turnInput.turnId === turnId ? turnInput : { cached: 0, sent: 0 }
  turnInput = { turnId, cached: before.cached + input.cached, sent: before.sent + input.sent }
  return turnInput
}

// Las funciones que reciben $ desde otro archivo deben ser declaraciones `function`: Claude Code no sigue
// $ hacia funciones flecha importadas y rechaza el módulo.
export function redraw($: EngineInterface) {
  void update($, tick, n => (n + 1) % 1_000_000).catch(ignore)
}

async function setContext($: EngineInterface, { percent, tokens }: { percent?: number; tokens?: number }) {
  await update($, contextUsed, (last): ContextUse | null =>
    percent === undefined || tokens === undefined
      ? null
      : { percent, tokens, base: Math.min(last?.base ?? tokens, tokens) },
  )
}

export function currentModel($: EngineInterface) {
  return $.session.model().catch(() => null)
}

async function refreshModel($: EngineInterface) {
  const name = await currentModel($)
  await update($, model, () => name)
}

// Si la consulta falla, se conservan los datos anteriores y devuelve null.
async function refreshUsage($: EngineInterface): Promise<Limit[] | null> {
  const usage = await $.session.usage().catch(() => null)
  if (!usage) return null
  await update($, limits, () => usage.rateLimits)
  await setContext($, usage.context)
  void checkAlerts($).catch(ignore)
  return usage.rateLimits
}

// Las lecturas se guardan también en $.store, que comparten todas las sesiones: el límite es de la cuenta,
// y así una sesión nueva no empieza la proyección de cero.
async function storedSamples($: EngineInterface): Promise<Sample[] | null> {
  return toSamples(await $.store.get('samples').catch(() => undefined))
}

export async function loadSamples($: EngineInterface) {
  const stored = await storedSamples($)
  if (stored?.length) await update($, samples, () => stored)
}

// Solo tras una respuesta: es cuando los límites están al día.
async function sampleUsage($: EngineInterface) {
  const l5 = (await refreshUsage($))?.find(l => l.kind === 'five_hour')
  const at = await $.clock.now()
  const resetsAt = resetOf(l5)
  if (!l5 || !(resetsAt > at)) return
  const next: Sample = { at, percent: l5.percentUsed, resetsAt }
  const base = (await storedSamples($)) ?? (await read($, samples))
  const list = addSample(base, next)
  await update($, samples, () => list)
  await $.store.set('samples', list).catch(() => undefined)
}

// Sin rama (detached HEAD) se muestra el commit. Fuera de un repositorio, o si falla, nada.
export async function refreshBranch($: EngineInterface, canQueue = false) {
  const copy = await $.vcs.detect({ path: '.' }).catch(() => null)
  const name = copy?.branch ?? (copy?.revision ? `@${copy.revision.slice(0, 7)}` : '')
  await update($, branch, () => clean(name) || null)
  await refreshChanges($, copy, canQueue)
}

// Se usa vcs.status y no vcs.diff, que en Windows cuenta como cambios los finales de línea CRLF.
// En un repositorio grande puede tardar, así que nunca hay dos consultas a la vez. Si Claude pudo cambiar
// algo mientras tanto (`canQueue`), se repite al acabar. El temporizador no la repite, para no consultar
// sin parar.
async function refreshChanges($: EngineInterface, copy: VcsWorkingCopy | null, canQueue: boolean) {
  if (isCheckingChanges) {
    if (canQueue) queuedCheck = { copy }
    return
  }
  isCheckingChanges = true
  try {
    const status = copy && (await $.vcs.status({ path: copy.root, vcs: copy.vcs }).catch(() => null))
    await update($, changes, () => status?.changes?.length ?? null)
  } finally {
    // Si algo falla a medias, la siguiente consulta no debe quedar bloqueada para siempre.
    isCheckingChanges = false
  }
  const queued = queuedCheck
  queuedCheck = undefined
  if (queued) await refreshChanges($, queued.copy, false)
}

// Los subagentes en segundo plano pueden seguir tras el turno: se consultan hasta que no quede ninguno,
// y con menos frecuencia si todos están en espera.
export async function refreshAgents($: EngineInterface) {
  const all = await $.agent.list().catch(() => [])
  const active = all.filter(a => ACTIVE_AGENT.includes(a.status))
  await update($, agents, () => active.length)
  const areWaiting = active.every(a => a.status === 'waiting')
  const ms = active.length === 0 ? null : areWaiting ? WAITING_AGENTS_MS : AGENTS_MS
  setPulse($, agentsPulse, ms)
}

// Empieza la actualización periódica de todo el panel. Si ya está en marcha, no hace nada.
export function startRefresh($: EngineInterface) {
  setPulse($, refreshPulse, REFRESH_MS)
}

export function refreshAll($: EngineInterface) {
  void refreshUsage($).catch(ignore)
  void refreshModel($).catch(ignore)
  void refreshBranch($).catch(ignore)
  void refreshAgents($).catch(ignore)
}

// Durante un turno, el panel se redibuja cada segundo por la duración, o más seguido si hay un paso
// parpadeando. Mientras Clawd se ve, al ritmo que pide su animación; si está activado pero no se ve, cada
// segundo, para notar cuándo vuelve a tener sitio.
export async function syncRedraw($: EngineInterface) {
  const isWorking = await read($, busy)
  const current = await read($, plan)
  const isBlinking = current?.steps.some(s => s.status === 'in_progress')
  const base = isWorking ? (isBlinking ? BLINK_MS : SECOND_MS) : hudOptions().clawd ? IDLE_MS : null
  const ms = clawdFrame.ms === null ? base : Math.min(base ?? Infinity, clawdFrame.ms)
  setPulse($, redrawPulse, ms)
}

export async function changePlan($: EngineInterface, change: (current: Plan | null) => Plan | null) {
  await update($, plan, change)
  await syncRedraw($)
}

function inputOf(usage: TurnUsage) {
  const cached = usage.cache_read_input_tokens
  return { cached, sent: usage.input_tokens + cached + usage.cache_creation_input_tokens }
}

// Si escribió con las dos duraciones, cuenta la más corta. Lo escrito sin duración conocida cuenta como 5 min,
// igual que en /cost. Si solo leyó, sigue la de la última escritura.
async function renewCache($: EngineInterface, usage: TurnUsage, sent: { at: number; model: string | null }) {
  const created = usage.cache_creation_input_tokens
  if (usage.cache_read_input_tokens + created === 0) return
  const written = created > (usage.ephemeral_1h_input_tokens ?? 0) ? CACHE_5M : created > 0 ? CACHE_1H : undefined
  await update($, cacheLife, (last): CacheLife | null => {
    const ttlMs = written ?? last?.ttlMs
    return ttlMs === undefined ? null : { ...sent, ttlMs }
  })
}

async function showCache($: EngineInterface, { cached, sent }: { cached: number; sent: number }) {
  if (sent > 0) await update($, cacheHit, () => (cached / sent) * 100)
}

// --- Cambios que piden los eventos de la sesión y del turno. ---

// Un turno que no terminó (la sesión se cerró a medias) no se arrastra a la nueva.
export async function startSession($: EngineInterface) {
  await update($, busy, () => false)
  await update($, turn, last => (last?.durationMs === undefined ? null : last))
  sessionStartedAt = await $.clock.now()
  await syncRedraw($)
}

export async function clearConversation($: EngineInterface) {
  await update($, busy, () => false)
  await update($, cacheHit, () => null)
  await update($, cacheLife, () => null)
  await update($, contextUsed, () => null)
  await update($, turn, () => null)
  turnEndedAt = null
  await changePlan($, () => null)
}

export async function measure($: EngineInterface, rateLimits: Limit[], context: { percent?: number; tokens?: number }) {
  await update($, limits, () => rateLimits)
  await setContext($, context)
  await checkAlerts($)
}

// Avisos ya mostrados: uno por ventana de límite y uno por escritura de la caché. Tras recargar el módulo
// puede repetirse alguno.
const alerted = new Set<string>()

function alertOnce($: EngineInterface, key: string, text: string) {
  if (alerted.has(key)) return
  alerted.add(key)
  $.ui.toast(text, { timeoutMs: 8000 })
}

// Con la opción `alerts`: un aviso cuando un límite pasa del 90 % y otro cuando la caché está a punto de
// caducar mientras no hay turno. Durante un turno no hace falta: cada respuesta la renueva.
export async function checkAlerts($: EngineInterface) {
  if (!hudOptions().alerts) return
  const now = await $.clock.now()
  for (const l of await read($, limits)) {
    const resetsAt = resetOf(l)
    if (!(resetsAt > now) || l.percentUsed < ALERT_LIMIT_AT) continue
    const text = words().limitAlert(limitLabel(l.kind).trim(), Math.round(l.percentUsed), dur(resetsAt - now))
    alertOnce($, `limit:${l.kind}:${resetsAt}`, text)
  }
  const life = await read($, cacheLife)
  if (!life || (await read($, busy))) return
  const current = await read($, model)
  if (life.model && current && life.model !== current) return
  const left = life.at + life.ttlMs - now
  if (left > 0 && left <= ALERT_CACHE_MS) {
    alertOnce($, `cache:${life.at}`, words().cacheAlert)
  }
}

export async function forgetCache($: EngineInterface) {
  await update($, cacheLife, () => null)
}

// `hasText`: el turno empieza con un mensaje de la persona.
export async function startTurn($: EngineInterface, hasText: boolean) {
  const startedAt = await $.clock.now()
  await update($, turn, (): Turn => ({ startedAt }))
  await update($, contextUsed, last => last && { ...last, base: last.tokens })
  await update($, busy, () => true)
  // Un plan terminado se queda a la vista hasta el siguiente mensaje.
  await changePlan($, current => (current && hasText && isFinished(current) ? null : current))
}

// `sent`: cuándo y con qué modelo se envió la petición de la respuesta.
export async function recordResponse(
  $: EngineInterface,
  turnId: string,
  usage: TurnUsage,
  sent: { at: number; model: string | null },
) {
  await update($, model, () => sent.model)
  await renewCache($, usage, sent)
  await showCache($, addTurnInput(turnId, inputOf(usage)))
  void sampleUsage($).catch(ignore)
}

export async function completeTurn($: EngineInterface, durationMs: number, usage: TurnUsage | undefined) {
  await update($, turn, (last): Turn => ({ startedAt: last?.startedAt ?? 0, durationMs }))
  turnEndedAt = await $.clock.now()
  await update($, busy, () => false)
  await syncRedraw($)
  // Si se interrumpe una herramienta, no hay otra respuesta que actualice la rama y los cambios.
  void refreshBranch($, true).catch(ignore)
  if (usage) await showCache($, inputOf(usage))
}

// Todo lo que dibuja el panel, leído de una vez.
export async function readHud($: EngineInterface) {
  return {
    rateLimits: await read($, limits),
    currentPlan: await read($, plan),
    hit: await read($, cacheHit),
    context: await read($, contextUsed),
    life: await read($, cacheLife),
    modelName: await read($, model),
    paceSamples: await read($, samples),
    branchName: await read($, branch),
    changeCount: await read($, changes),
    agentCount: await read($, agents),
    lastTurn: await read($, turn),
    isBusy: await read($, busy),
    t: await read($, tick),
    ...(await clawdClock($)),
  }
}

// Para Clawd: cuánto hace que acabó el último turno (null si aún no hubo) y que empezó la sesión. Tras recargar
// el módulo no se sabe cuándo empezó: cuenta como hace mucho, para que no vuelva a saludar.
async function clawdClock($: EngineInterface) {
  const now = await $.clock.now()
  return {
    sinceTurnMs: turnEndedAt === null ? null : now - turnEndedAt,
    sinceStartMs: sessionStartedAt === null ? Infinity : now - sessionStartedAt,
  }
}
