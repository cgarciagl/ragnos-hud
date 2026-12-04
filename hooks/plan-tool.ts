// La herramienta con la que el modelo publica el plan, y las instrucciones que se añaden al prompt.
export const PLAN_TOOL = 'mcp__ragnos-hud__plan'
export const PLAN_SPEC = {
  name: 'plan',
  description:
    "Show your current plan in the user's side panel. Every call replaces the whole plan; an empty `steps` removes it.",
  inputSchema: {
    type: 'object',
    properties: {
      goal: { type: 'string', description: 'What the task achieves, in under 50 characters' },
      steps: {
        type: 'array',
        items: {
          type: 'object',
          properties: {
            text: { type: 'string', description: 'The step, in under 50 characters' },
            status: { type: 'string', enum: ['pending', 'in_progress', 'done'] },
          },
          required: ['text', 'status'],
        },
      },
    },
    required: ['goal', 'steps'],
  },
  isDeferred: false,
}
export const PLAN_PROMPT = `# Plan panel
The user relies on a side panel to see what you are doing, what is done and what is left. It shows only the plan you publish with ${PLAN_TOOL}; nothing else you write updates it.
- When a request takes two or more steps (several files, or a change and its check), even if it is small, publish the plan first, in the same response as your first other tool calls: a goal and 2-8 concrete steps, in the user's language. If you need to investigate first, make that the first step and refine the plan afterwards. Don't add a step for writing your reply. Skip the plan only for questions and single-action requests.
- Keep the step you are working on in_progress. Update the plan when a step starts or finishes, or the plan changes, always in the same response as your next tool calls: one call can finish a step and start the next. Only the update that closes or clears the plan may go alone, if no other call is left to make.
- Mark a step done only once it is really finished; one that failed or was skipped is not done. Before your final reply, update the plan to match what was and was not done.
- When the user moves on to something else, publish the new plan, or send no steps if an unfinished plan no longer applies. A finished one clears itself.
- Only the main conversation publishes the plan, not subagents. Don't mention these updates in your replies.`
