export type Limit = { kind: string; percentUsed: number; resetsAt?: string }

export type StepStatus = 'pending' | 'in_progress' | 'done'

export type Step = { id: string; text: string; status: StepStatus }

// De dónde salió el plan: la herramienta del HUD, TodoWrite o TaskCreate/TaskUpdate.
export type PlanSource = 'hud' | 'todo' | 'tasks'

export type Plan = { source: PlanSource; goal: string; steps: Step[] }

// Sin durationMs, el turno sigue en curso.
export type Turn = { startedAt: number; durationMs?: number }

// `base`: los tokens al empezar el turno, o el valor más bajo desde entonces si se compactó la conversación.
export type ContextUse = { percent: number; tokens: number; base: number }

// La caché dura `ttlMs` desde que se envió (`at`) la última petición que la usó, y solo sirve para el modelo
// que tenía la sesión entonces (null si no se pudo saber).
export type CacheLife = { at: number; ttlMs: number; model: string | null }

// Una lectura del límite de 5 h. `resetsAt`, en milisegundos, indica a qué ventana pertenece.
export type Sample = { at: number; percent: number; resetsAt: number }

declare module 'claude-code' {
  interface PluginState {
    'ragnos-hud': {
      limits: Shaped<Limit[]>
      plan: Shaped<Plan | null>
      cacheHit: Shaped<number | null>
      cacheLife: Shaped<CacheLife | null>
      model: Shaped<string | null>
      samples: Shaped<Sample[]>
      contextUsed: Shaped<ContextUse | null>
      branch: Shaped<string | null>
      changes: Shaped<number | null>
      turn: Shaped<Turn | null>
      agents: number
      busy: boolean
      tick: number
    }
  }
}
