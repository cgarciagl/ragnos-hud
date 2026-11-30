export type Limit = { kind: string; percentUsed: number; resetsAt?: string }

export type StepStatus = 'pending' | 'in_progress' | 'done'

export type Step = { id: string; text: string; status: StepStatus }

// De dónde salió el plan: la herramienta del HUD, TodoWrite o TaskCreate/TaskUpdate.
export type PlanSource = 'hud' | 'todo' | 'tasks'

export type Plan = { source: PlanSource; goal: string; steps: Step[] }

// Sin durationMs, el turno sigue en curso.
export type Turn = { startedAt: number; durationMs?: number }

declare module 'claude-code' {
  interface PluginState {
    'ragnos-hud': {
      limits: Shaped<Limit[]>
      plan: Shaped<Plan | null>
      cacheHit: Shaped<number | null>
      contextUsed: Shaped<number | null>
      branch: Shaped<string | null>
      turn: Shaped<Turn | null>
      agents: number
      busy: boolean
      tick: number
    }
  }
}
