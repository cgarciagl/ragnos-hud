export type Limit = { kind: string; percentUsed: number; resetsAt?: string }

export type StepStatus = 'pending' | 'in_progress' | 'done'

export type Step = { id: string; text: string; status: StepStatus }

// De dónde salió el plan: la herramienta del HUD, TodoWrite o TaskCreate/TaskUpdate.
export type PlanSource = 'hud' | 'todo' | 'tasks'

export type Plan = { source: PlanSource; goal: string; steps: Step[] }

declare module 'claude-code' {
  interface PluginState {
    'ragnos-hud': {
      limits: Shaped<Limit[]>
      plan: Shaped<Plan | null>
      cacheHit: Shaped<number | null>
      busy: boolean
      tick: number
    }
  }
}
