# Ragnos HUD

*[Español](README.md)*

A side panel for Claude Code, with a cyberpunk look in the colours of your active theme, that shows how you are doing against your usage limits, what Claude is working on and the state of the session.

The panel speaks Spanish by default. For English, set the `lang` option to `en` (see [Options](#options)).

<p align="center"><img src="assets/panel.gif" alt="Ragnos HUD: limits, the current plan, and Clawd in pixel art walking with a mini-Clawd while Claude works, then jumping among confetti when it finishes" width="264"></p>

- **Limits:** usage bars for the 5-hour and 7-day windows, with a `┃` marker for the time elapsed so you can tell whether you are ahead of (▲) or behind (▼) the expected pace, and how long until each reset. Usage ahead of the pace is painted in the warning colour, or the error colour from 85 %. If a window has reset and there is no new data yet, it shows `--`.
- **Other windows:** if Claude Code reports more limits, such as a weekly one per model (`7o`) or a gateway's spend limit (`$$`), each gets its own bar below the 5-hour and 7-day ones. The spend limit has no pace marker and can go past 100 %.
- **Projection:** if you are going to run out of a window before it resets, an extra line says so (`▲ 5h at 100% in ~1h20m`). It is an estimate. The 5-hour one uses the pace of the last hour or, with less than 30 minutes of readings, the window's average pace, and does not appear in the first 30 minutes. Readings are shared between sessions, so a new session does not start from zero. The 7-day one always uses the average pace and does not appear on the first day.
- **Plan:** the goal, the progress and the steps of the current task. It only appears when there is a plan.
- **Turn time:** how long the current turn has been running, or how long the last one took. It sits in the plan's header or, without a plan, in the footer's separator above the context and the branch.
- **Agents:** how many subagents and teammates are still active, including those waiting for something. It only appears when there is at least one.
- **Context (`ctx`):** the % of the context window in use and how many tokens it grew in the current or last turn (`42% +12k`). Growth under about 500 tokens is not shown; after a compaction it counts from the lowest value. It turns to the warning colour at 70 % and the error colour at 85 %.
- **Cache:** a bar with the % of the current (or last) turn's input that was read from the prompt cache. On the right, how long until it expires (`48m`), or `exp.` once it has: the next message will then probably have to process the whole context again. If you switch models it shows `mod.`, because the cache only serves the model that wrote it.
- **Branch:** on the last row, the git branch of the session's folder, or the commit (`@23d63db`) if none is checked out, and how many files have uncommitted changes (`main ±3`). `±?` means it could not be found out. Outside a repository it does not appear.
- **Clawd:** if there is room to spare, Claude Code's mascot appears above the footer, drawn as colour pixel art and animated at 5-8 frames per second. If the terminal has at least 8 spare rows, it is drawn at twice the size, with glints in its eyes, a smile and a lighter top edge; the desktop app always shows that detail. It walks and types while Claude works, is followed by mini-Clawds while subagents run, jumps among confetti when a turn ends, cheers when the plan is done, sweats when a limit passes 80 %, falls asleep at 100 %, and idles, stretches and bounces a ball when nothing happens. It is the first thing hidden when space runs short, and the `clawd` option removes it.

All data comes from Claude Code. The panel does not read your logs.

### Privacy

The plugin does not connect to any service, does not read or write files and does not run commands. The only thing it keeps beyond the session is the 5-hour limit readings of the last hour (time and percentage), in the local store Claude Code gives each plugin, so the projection does not start from zero in a new session.

### What it sends and what it changes

The panel is a mod (`hooks/register.tsx`) that only uses Claude Code operations. It makes no network requests of its own.

| What it sends | Where |
| --- | --- |
| The plan instruction (about 250 words, in English) and the definition of the `plan` tool | To the model, inside each request of the main session, like the rest of the system prompt and the tools. Only if the `plan` tool is available. |
| The 5-hour limit readings of the last hour (time and percentage) | To the plugin's local store on your machine (`$.store`), shared by your sessions. It does not leave your machine. |

Everything else it only reads: the session's usage and limits (`$.session.usage`), the model (`$.session.model`), the active subagents (`$.agent.list`), and the branch and changed files of the session's folder (`$.vcs.detect` and `$.vcs.status`, which query git without changing anything).

- **`turn.step`:** does not change the request to the model or its response, and adds or changes no tool calls. It reads from the response how many input tokens came from the cache and returns it unchanged.
- **`prompt.compose`:** appends the plan instruction to the end of the system prompt. It changes or removes nothing else.
- **`tool.call` for `plan`:** answers the plugin's own `plan` tool, which only changes what the panel shows.
- **`tool.call` for `TodoWrite`, `TaskCreate` and `TaskUpdate`:** let the tool run and return its result unchanged; they only read the tasks to show them in the plan.
- **`turn.start`, `turn.complete`, `session.*` and `command.run` for `/ragnos`:** only update or open the panel.
- **Alerts (`alerts`):** if you turn the option on, it shows short notices in Claude Code's interface (`$.ui.toast`). They never reach the model or the conversation.

## The plan

| Symbol | Meaning |
| --- | --- |
| `✓` | Done |
| `►` | In progress (blinks while Claude works) |
| `‖` | Started, but Claude is not working |
| `○` | Pending |

- The plugin adds the `plan` tool, which Claude uses to publish and update the steps, and a short instruction in the system prompt so it uses it in multi-step tasks. The tool only changes the panel and asks for no permission.
- If the session uses `TodoWrite` or `TaskCreate`/`TaskUpdate`, the panel shows those tasks too, unless there is an unfinished plan published with the `plan` tool.
- An unfinished plan is kept between messages. A finished one stays visible until your next message, and `/clear` always removes it.

## Installation

At the prompt of a Claude Code session in the terminal:

```
/plugin install ragnos-hud --marketplace cgarciagl/ragnos-hud
```

Answer `y` to add the marketplace and pick the scope (user is the first one).

From a shell:

```
claude plugin install ragnos-hud --marketplace cgarciagl/ragnos-hud
```

In the desktop app: press + next to the prompt box, then Plugins, Add marketplace with `cgarciagl/ragnos-hud`, then Add plugin.

### Updating

```
claude plugin marketplace update ragnos-hud
claude plugin update ragnos-hud@ragnos-hud
```

The new version loads in the next session, or right away with `/reload-plugins` in an open session.

## Options

| Option | Default | What it does |
| --- | --- | --- |
| `clawd` | on | Shows Clawd when there is room to spare. |
| `palette` | `neon` | `neon` paints the frame and titles in the theme's accent colour. `sobria` leaves the frame grey, titles in the text colour and bars grey, and only colours warnings and uncommitted changes. |
| `autoOpen` | on | Opens the panel when each session starts. If you turn it off, open it with `/ragnos`. |
| `lang` | `es` | Language of the panel, the `/ragnos` command and the alerts: `es` (Spanish) or `en` (English). |
| `alerts` | off | Shows a short notice when a limit passes 90 % (once per window) and when the prompt cache has a minute or less left while you are not writing (once each time it is renewed). |

Change them in `/config`, in the Ragnos HUD rows (`ragnos-hud.clawd`, `ragnos-hud.palette`, `ragnos-hud.autoOpen`, `ragnos-hud.lang` and `ragnos-hud.alerts`). Changes apply without restarting the session.

## Usage

The panel opens by itself when a session starts in a wide terminal, unless you turn `autoOpen` off. If it does not appear, open it with `/ragnos`.

If the terminal is short, the current step stays visible and the rest are summarised (`✓ 6 done`, `○ 4 more`). To make room for the plan, the cache is hidden first, then the branch, the context and the agents, and the goal is shortened. Urgent things are hidden last: the context from 85 % and the cache when less than a fifth of its lifetime is left.

## Development

The rules for changing the code are in [AGENTS.md](AGENTS.md) (in Spanish). Before each commit:

```
claude plugin validate .
claude plugin test .
```

The pure-function tests also run with Node, without Claude Code: `.github/scripts/pure-tests.sh`.

Every commit must bump `version` in `.claude-plugin/plugin.json`, because `claude plugin update` only compares that number. GitHub CI repeats these checks on every push to `main` and every PR, publishes a release per version with its [CHANGELOG.md](CHANGELOG.md) section, and every Monday tests the plugin against the latest Claude Code.

## Limitations

- The plan shows what Claude reports: the panel does not check that a step was done well, and an update may arrive late.
- The instruction and the tool take some context in every session, and each plan update is one more tool call.
- The branch and uncommitted changes use an experimental Claude Code feature (`$.vcs`). If it changes or fails, they may stop showing.
- The cache expiry is an estimate: it uses the lifetime Claude Code reports (5 minutes or 1 hour) and counts from when the last request was sent.
- The limit bars only appear once Claude Code has received that data from the API.
