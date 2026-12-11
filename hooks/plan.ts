import type { Plan, PlanSource, Step, StepStatus } from '../types'

const MAX_STEPS = 30
const MAX_TEXT = 160
const FOCUS_LINES = 3

// --- Texto: el panel mide 30 columnas exactas, así que cada carácter cuenta. ---

const isWide = (ch: string) => {
  const c = ch.codePointAt(0) ?? 0
  return (
    (c >= 0x1100 && c <= 0x115f) ||
    (c >= 0x2e80 && c <= 0xa4cf) ||
    (c >= 0xac00 && c <= 0xd7a3) ||
    (c >= 0xf900 && c <= 0xfaff) ||
    (c >= 0xfe30 && c <= 0xfe6f) ||
    (c >= 0xff00 && c <= 0xff60) ||
    (c >= 0xffe0 && c <= 0xffe6) ||
    c >= 0x1f000
  )
}

export const widthOf = (s: string) => [...s].reduce((n, ch) => n + (isWide(ch) ? 2 : 1), 0)

// Glifos que toda fuente monoespaciada tiene: los de una columna hasta U+1FFF (ASCII, acentos, ± ·) y los de
// dibujo de cajas (║ ═ ┃). Los demás (✓ ► ▲ █ ↻…) pueden faltar en la del escritorio y descuadrar la fila.
export const isMonoSafe = (ch: string) => {
  const c = ch.codePointAt(0) ?? 0
  return !isWide(ch) && (c < 0x2000 || (c >= 0x2500 && c <= 0x257f))
}

export const padTo = (s: string, width: number) => s + ' '.repeat(Math.max(0, width - widthOf(s)))

// Una sola línea, sin caracteres de control, emojis ni marcas combinables: su ancho varía
// según la terminal y descuadraría el marco. NFC conserva los acentos.
export function clean(value: unknown): string {
  const text = typeof value === 'string' ? value : ''
  const flat = text
    .normalize('NFC')
    .replace(/\s+/g, ' ')
    .replace(/[\p{C}\p{M}\p{Extended_Pictographic}\u{1f1e6}-\u{1f1ff}]/gu, '')
    .replace(/ +/g, ' ')
    .trim()
  return [...flat].slice(0, MAX_TEXT).join('')
}

function takeWidth(s: string, width: number): string {
  let out = ''
  let used = 0
  for (const ch of s) {
    used += isWide(ch) ? 2 : 1
    if (used > width) break
    out += ch
  }
  return out
}

// Parte el texto por palabras en hasta maxLines líneas; si no cabe, la última acaba en «…».
export function wrap(text: string, width: number, maxLines: number): string[] {
  const lines: string[] = []
  let rest = text
  while (rest && lines.length < maxLines) {
    if (widthOf(rest) <= width) {
      lines.push(rest)
      break
    }
    if (lines.length === maxLines - 1) {
      lines.push(takeWidth(rest, width - 1).trimEnd() + '…')
      break
    }
    const head = takeWidth(rest, width)
    const space = head.lastIndexOf(' ')
    const cut = rest.charAt(head.length) === ' ' || space <= 0 ? head.length : space
    lines.push(rest.slice(0, cut))
    rest = rest.slice(cut).trimStart()
  }
  return lines
}

// --- Plan: qué se guarda y cómo cambia. ---

export const isFinished = (plan: Plan) => plan.steps.every(s => s.status === 'done')

// El plan que Claude publica en el HUD manda sobre las listas de tareas nativas hasta que acaba.
const canReplace = (plan: Plan | null, source: PlanSource) =>
  !plan || plan.source === source || source === 'hud' || isFinished(plan)

function toStatus(value: unknown): StepStatus {
  if (value === 'done' || value === 'completed') return 'done'
  return value === 'in_progress' ? 'in_progress' : 'pending'
}

// Lista completa de pasos, de la herramienta del HUD o de TodoWrite. Sin pasos no hay plan.
export function replacePlan(
  plan: Plan | null,
  source: 'hud' | 'todo',
  goal: unknown,
  items: readonly unknown[],
): Plan | null {
  if (!canReplace(plan, source)) return plan
  const steps = items
    .map(item => {
      const raw = (item ?? {}) as { text?: unknown; content?: unknown; status?: unknown }
      return { text: clean(raw.text ?? raw.content), status: toStatus(raw.status) }
    })
    .filter(step => step.text)
    .slice(0, MAX_STEPS)
    .map((step, i): Step => ({ id: String(i + 1), ...step }))
  return steps.length ? { source, goal: clean(goal), steps } : null
}

export function addTask(plan: Plan | null, id: unknown, subject: unknown): Plan | null {
  const text = clean(subject)
  if (!id || !text || !canReplace(plan, 'tasks')) return plan
  const steps = plan?.source === 'tasks' && !isFinished(plan) ? plan.steps : []
  if (steps.length >= MAX_STEPS) return plan
  return { source: 'tasks', goal: '', steps: [...steps, { id: String(id), text, status: 'pending' }] }
}

export function updateTask(
  plan: Plan | null,
  change: { taskId: string; subject?: string; status?: string },
): Plan | null {
  if (plan?.source !== 'tasks') return plan
  if (change.status === 'deleted') {
    const steps = plan.steps.filter(s => s.id !== change.taskId)
    return steps.length ? { ...plan, steps } : null
  }
  const steps = plan.steps.map(s =>
    s.id === change.taskId
      ? {
          ...s,
          text: clean(change.subject) || s.text,
          status: change.status === undefined ? s.status : toStatus(change.status),
        }
      : s,
  )
  return { ...plan, steps }
}

// --- Vista: qué pasos caben en el alto disponible. ---

export type PlanRow =
  | { kind: 'step'; status: StepStatus; lines: string[] }
  | { kind: 'summary'; status: 'done' | 'pending' | 'mixed'; text: string }

function summary(hidden: Step[], side: 'before' | 'after'): PlanRow[] {
  const n = hidden.length
  if (!n) return []
  if (hidden.every(s => s.status === 'done')) {
    return [{ kind: 'summary', status: 'done', text: n === 1 ? '1 hecho' : `${n} hechos` }]
  }
  if (hidden.every(s => s.status === 'pending')) {
    return [{ kind: 'summary', status: 'pending', text: `${n} más` }]
  }
  const [one, many] = side === 'before' ? ['anterior', 'anteriores'] : ['siguiente', 'siguientes']
  return [{ kind: 'summary', status: 'mixed', text: `${n} ${n === 1 ? one : many}` }]
}

// El paso actual (o el próximo pendiente) siempre se ve, completo si cabe. Alrededor se muestran
// tantos pasos como quepan, primero los que siguen, y el resto se resume en una línea por lado.
export function planRows(steps: Step[], width: number, maxRows: number): PlanRow[] {
  if (!steps.length) return []
  const last = steps.length - 1
  const active = steps.findIndex(s => s.status === 'in_progress')
  const next = steps.findIndex(s => s.status === 'pending')
  const focus = active >= 0 ? active : next >= 0 ? next : last
  const current = steps[focus]!

  const summaries = (lo: number, hi: number) => (lo > 0 ? 1 : 0) + (hi < last ? 1 : 0)
  // Un paso hecho o pendiente ocupa una línea; solo el que está en curso se muestra completo.
  let lines = wrap(current.text, width, active >= 0 ? FOCUS_LINES : 1)
  while (lines.length > 1 && lines.length + summaries(focus, focus) > maxRows) {
    lines = wrap(current.text, width, lines.length - 1)
  }
  const focusRow: PlanRow = { kind: 'step', status: current.status, lines }
  if (lines.length + summaries(focus, focus) > maxRows) return [focusRow]

  // Descubrir el último paso oculto de un lado no cuesta filas: ocupa el lugar de su resumen.
  const fits = (lo: number, hi: number) => lines.length + (hi - lo) + summaries(lo, hi) <= maxRows
  let lo = focus
  let hi = focus
  for (;;) {
    const canGrowDown = hi < last && fits(lo, hi + 1)
    if (canGrowDown) hi++
    const canGrowUp = lo > 0 && fits(lo - 1, hi)
    if (canGrowUp) lo--
    if (!canGrowDown && !canGrowUp) break
  }

  const shown = steps
    .slice(lo, hi + 1)
    .map((s, i): PlanRow =>
      lo + i === focus ? focusRow : { kind: 'step', status: s.status, lines: wrap(s.text, width, 1) },
    )
  return [...summary(steps.slice(0, lo), 'before'), ...shown, ...summary(steps.slice(hi + 1), 'after')]
}
