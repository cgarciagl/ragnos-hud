export type Limit = { kind: string; percentUsed: number; resetsAt?: string }

export type StepStatus = 'pending' | 'in_progress' | 'done'

export type Step = { id: string; text: string; status: StepStatus }

// De dónde salió el plan: la herramienta del HUD, TodoWrite o TaskCreate/TaskUpdate.
export type PlanSource = 'hud' | 'todo' | 'tasks'

export type Plan = { source: PlanSource; goal: string; steps: Step[] }

// Sin durationMs, el turno sigue en curso.
export type Turn = { startedAt: number; durationMs?: number }

// `base`: el % al empezar el turno, o el menor desde entonces si se compactó la conversación.
export type ContextUse = { percent: number; base: number }

// La caché dura `ttlMs` desde que se envió (`at`) la última petición que la usó.
export type CacheLife = { at: number; ttlMs: number }

declare module 'claude-code' {
  interface PluginState {
    'ragnos-hud': {
      limits: Shaped<Limit[]>
      plan: Shaped<Plan | null>
      cacheHit: Shaped<number | null>
      cacheLife: Shaped<CacheLife | null>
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
