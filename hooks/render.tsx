import type { Color, EngineInterface, RenderInput } from 'claude-code'
import type { Limit, Plan, StepStatus } from '../types'
import { ACTIVE, BLINK_MS, D1, D7, H5, INNER, MARK, MIN_PLAN_ROWS, PALETTES, PAUSED, SIDEBAR_W } from './config'
import { BIG_ROWS, CLAWD_ROWS, clawdBigCells, clawdCanvas, clawdCells, clawdFine, clawdMood, fitsText, frameMs } from './clawd'
import type { Cell, FineInk, Ink } from './clawd'
import { hudOptions, words } from './options'
import { isFinished, isMonoSafe, padTo, planRows, widthOf, wrap } from './plan'
import type { PlanRow } from './plan'
import { noteClawd, readHud } from './state'
import { dur, exhaustedIn, limitLabel, limitWindow, MIN_PROJECTION_MS, recentPace, resetOf } from './usage'

// La del turno también cuenta los segundos mientras dura menos de una hora.
const turnTime = (ms: number) => {
  const s = Math.max(0, Math.floor(ms / 1000))
  return s >= 3600 ? dur(ms) : s >= 60 ? `${Math.floor(s / 60)}m${String(s % 60).padStart(2, '0')}s` : `${s}s`
}

// Dibuja el panel con los valores guardados. Cada línea mide exactamente SIDEBAR_W columnas.
export async function renderPane($: EngineInterface, e: RenderInput<'Pane'>) {
  const { Box, Text } = $.ui.resolve(e)
  const {
    rateLimits,
    currentPlan,
    hit,
    context,
    life,
    modelName,
    paceSamples,
    branchName,
    changeCount,
    agentCount,
    lastTurn,
    isBusy,
    t,
    sinceTurnMs,
    sinceStartMs,
  } = await readHud($)
  const now = await $.clock.now()
  const W = SIDEBAR_W
  const options = hudOptions()
  const w = words()
  const { colors: C, header: HEADER, ink: INK } = PALETTES[options.palette]

  // Fuera de la terminal (app de escritorio, VS Code, móvil) el panel usa la fuente monoespaciada del cliente.
  const isPainted = e.surface !== 'terminal'
  const plain = (txt: string, color: Color, o: { bold?: boolean }) => (
    <Text color={color} bold={o.bold}>
      {txt}
    </Text>
  )
  // Fuera de la terminal, cada glifo que la fuente puede no tener va en un Box de su ancho, para que no desplace
  // la fila; los bloques de las barras (█ ▒ ░) se pintan como fondo de su color, que llena la celda.
  const isShade = (ch: string) => ch === '█' || ch === '▒' || ch === '░'
  const T = (txt: string, color: Color, o: { bold?: boolean } = {}) => {
    if (!isPainted || [...txt].every(isMonoSafe)) return plain(txt, color, o)
    // Tramos de glifos seguros, de bloques llenos y de un solo glifo dudoso.
    const first = (s: string) => [...s][0] ?? ''
    const pieces = [...txt].reduce<string[]>((list, ch) => {
      const last = list.at(-1)
      const isSame = last !== undefined && (isMonoSafe(ch) ? isMonoSafe(first(last)) : isShade(ch) && first(last) === ch)
      if (isSame) list[list.length - 1] += ch
      else list.push(ch)
      return list
    }, [])
    return pieces.map(piece => {
      if (isMonoSafe(first(piece))) return plain(piece, color, o)
      const width = widthOf(piece)
      return isShade(first(piece)) ? (
        <Box width={width} backgroundColor={color}>
          <Text>{' '.repeat(width)}</Text>
        </Box>
      ) : (
        <Box width={width}>{plain(piece, color, o)}</Box>
      )
    })
  }
  // Fuera de la terminal el alto de línea deja huecos entre filas, así que no se dibuja nada vertical con
  // caracteres: el marco es el borde del Box raíz, las filas miden dos columnas menos y llevan un espacio a cada
  // lado, y los separadores son una raya de fondo.
  const RW = isPainted ? W - 2 : W
  const padded = (children: any) => (
    <Box width={RW}>
      {plain(' ', C.frame, {})}
      {children}
      {plain(' ', C.frame, {})}
    </Box>
  )
  // Una raya fina a media altura, de `width` columnas: medidas fijas, para que no se salga del marco.
  const stroke = (width: number, color: Color) => (
    <Box width={width} height={1}>
      <Box position="absolute" top={0.45} left={0} width={width} height={0.1} backgroundColor={color} />
    </Box>
  )
  // Alineado con el texto de las demás filas: un espacio a cada lado.
  const paintedRule = (title: string, titleColor: Color, lineColor: Color, time: string) => {
    const head = title ? `${title} ` : ''
    return padded([
      head ? plain(head, titleColor, { bold: true }) : null,
      stroke(INNER - widthOf(head) - widthOf(time), lineColor),
      time ? plain(time, isBusy ? C.accent : C.label, {}) : null,
    ])
  }
  const edge = (children: any) =>
    isPainted ? (
      padded(children)
    ) : (
      <Box width={W}>
        {T('║ ', C.frame)}
        {children}
        {T(' ║', C.frame)}
      </Box>
    )
  // Bordes de la sección LÍMITES: gruesos y en el color de acento para distinguirla.
  const hot = (children: any) =>
    isPainted ? (
      padded(children)
    ) : (
      <Box width={W}>
        {T('┃ ', C.hot, { bold: true })}
        {children}
        {T(' ┃', C.hot, { bold: true })}
      </Box>
    )
  // Separador con un título a la izquierda y la duración del turno a la derecha, ambos opcionales.
  const rule = (title: string, time: string) => {
    if (isPainted) return paintedRule(title, C.accent, C.frame, time)
    const start = title ? `╠═[ ${title} ]` : '╠'
    const end = time ? '═╣' : '╣'
    return (
      <Box width={W}>
        {T(start, title ? C.accent : C.frame, { bold: !!title })}
        {T('═'.repeat(W - start.length - time.length - end.length), C.frame)}
        {T(time, isBusy ? C.accent : C.label)}
        {T(end, C.frame)}
      </Box>
    )
  }
  const frame = (l: string, r: string) => (isPainted ? null : <Box width={W}>{T(l + '═'.repeat(W - 2) + r, C.frame)}</Box>)
  const bar = (fraction: number, len: number, color: Color) => {
    const n = Math.round(Math.max(0, Math.min(1, fraction)) * len)
    return [T('█'.repeat(n), color), T('░'.repeat(len - n), C.faint)]
  }

  // Barra de rate con "ritmo": un marcador ┃ indica cuánto de la ventana ha transcurrido.
  //  - Consumo por detrás del tiempo: el tramo entre el relleno y el marcador sale ▒ (margen libre).
  //  - Consumo por delante: lo que rebasa el marcador se pinta en ámbar/rojo (exceso).
  // El % lleva ▲ (adelantado) o ▼ (con margen) respecto al ritmo esperado.
  // Si la ventana ya se reinició, el % es de la anterior: se muestra -- hasta que lleguen datos nuevos.
  const rateGauge = (label: string, l: Limit, windowMs: number) => {
    const resets = resetOf(l)
    const len = INNER - label.length - 1 - 6
    const name = T(label + ' ', C.text, { bold: true })
    if (resets <= now) return hot([name, T('░'.repeat(len), C.faint), T('-- '.padStart(6), C.label)])
    const p = Math.min(100, l.percentUsed)
    const elapsed = Number.isFinite(resets) ? Math.max(0, Math.min(1, 1 - (resets - now) / windowMs)) : NaN
    const hasPace = Number.isFinite(elapsed)
    const pace = hasPace ? (p / 100 > elapsed ? '▲' : p / 100 < elapsed ? '▼' : '=') : ' '
    const fill = Math.round((p / 100) * len)
    const mark = hasPace ? Math.min(len - 1, Math.round(elapsed * len)) : -1
    const ahead = mark >= 0 && p / 100 > elapsed
    const over = p >= 85 ? C.bad : C.warn
    // Sin duración de ventana conocida no hay ritmo: el color sigue solo al porcentaje.
    const base = hasPace || p < 70 ? C.ok : over
    // Las celdas seguidas con el mismo aspecto van en un solo Text.
    const runs: { cell: string; count: number; color: Color }[] = []
    const add = (cell: string, color: Color) => {
      const last = runs.at(-1)
      if (last?.cell === cell && last.color === color) last.count++
      else runs.push({ cell, count: 1, color })
    }
    for (let i = 0; i < len; i++) {
      if (i === mark) add('┃', C.text)
      else if (i < fill) add('█', ahead && i > mark ? over : base)
      // Fuera de la terminal el ▒ se pinta como fondo: va en otro gris para distinguirlo de lo que queda.
      else if (i < mark) add('▒', isPainted ? C.label : C.faint)
      else add('░', C.faint)
    }
    // Fuera de la terminal, el marcador es una raya fina sobre el color de su celda, sin hueco alrededor.
    const markOver = mark < fill ? base : C.faint
    const cells = runs.map(({ cell, count, color }) =>
      isPainted && cell === '┃' ? (
        <Box width={1} height={1} backgroundColor={markOver}>
          <Box position="absolute" top={0} left={0.4} width={0.2} height={1} backgroundColor={color} />
        </Box>
      ) : (
        T(cell.repeat(count), color, { bold: cell === '┃' })
      ),
    )
    // Un límite de gasto puede pasar del 100 %: la barra se llena y el número dice cuánto.
    const pct = `${Math.round(Math.min(999, l.percentUsed))}%${pace}`.padStart(6)
    return hot([name, ...cells, T(pct, ahead ? over : base, { bold: true })])
  }

  const resetIn = (l?: Limit) => {
    const left = resetOf(l) - now
    return left > 0 ? dur(left) : '--'
  }

  const l5 = rateLimits.find(l => l.kind === 'five_hour')
  const l7 = rateLimits.find(l => l.kind === 'seven_day')
  // Otras ventanas que informe Claude Code (por modelo, de gasto), debajo de las dos de siempre.
  const otherLimits = rateLimits.filter(l => l.kind !== 'five_hour' && l.kind !== 'seven_day')
  // En 7 días se usa el ritmo medio: el de la última hora no cuenta las pausas ni las noches.
  const pace5 = recentPace(paceSamples, l5, now)
  const exhausted = [
    { label: '5h', ms: exhaustedIn(l5, now, { windowMs: H5, minElapsedMs: MIN_PROJECTION_MS, pace: pace5 }) },
    { label: '7d', ms: exhaustedIn(l7, now, { windowMs: D7, minElapsedMs: D1, pace: null }) },
  ]
  const limitsHead = `┣━┫ ${w.limits} ┣`
  const limitsHeadLine = isPainted ? (
    paintedRule(w.limits, C.hot, C.hot, '')
  ) : (
    <Box width={W}>{T(limitsHead + '━'.repeat(W - limitsHead.length - 1) + '┫', C.hot, { bold: true })}</Box>
  )
  // Los reinicios de 5 h y 7 días o, si solo hay otras ventanas, los de las dos primeras.
  const resets =
    l5 || l7
      ? `5h ${resetIn(l5)} · 7d ${resetIn(l7)}`
      : otherLimits
          .slice(0, 2)
          .map(l => `${limitLabel(l.kind)} ${resetIn(l)}`)
          .join(' · ')
  const resetLine = resets
    ? hot([T('↻ ', C.accent, { bold: true }), T(resets.padEnd(INNER - 2), C.label)])
    : hot(T(w.noLimits.padEnd(INNER), C.faint))
  const limitsSection = [
    limitsHeadLine,
    ...(l5 ? [rateGauge('5h', l5, H5)] : []),
    ...(l7 ? [rateGauge('7d', l7, D7)] : []),
    ...otherLimits.map(l => rateGauge(limitLabel(l.kind), l, limitWindow(l.kind))),
    resetLine,
    ...exhausted.flatMap(({ label, ms }) =>
      ms === null ? [] : [hot(T(w.exhausts(label, dur(ms)).padEnd(INNER), C.warn, { bold: true }))],
    ),
  ]

  // Dato a la derecha del % de una barra.
  type Extra = { text: string; color: Color }
  const grownK = context ? Math.round((context.tokens - context.base) / 1000) : 0
  const grown = grownK >= 1000 ? `${(grownK / 1000).toFixed(1)}M` : `${grownK}k`
  const contextExtra: Extra | null = grownK > 0 ? { text: `+${grown}`, color: C.label } : null
  // La caché solo sirve para el modelo que la creó: si se vuelve a él, la cuenta atrás reaparece.
  const isOtherModel = !!life?.model && !!modelName && life.model !== modelName
  const cacheLeftMs = life ? life.at + life.ttlMs - now : 0
  const isCacheExpiring = !!life && !isOtherModel && cacheLeftMs > 0 && cacheLeftMs < life.ttlMs / 5
  const cacheExtra = ((): Extra | null => {
    if (!life) return null
    if (cacheLeftMs <= 0) return { text: 'exp.', color: C.bad }
    if (isOtherModel) return { text: 'mod.', color: C.bad }
    const text = cacheLeftMs < 60_000 ? '<1m' : `${Math.floor(cacheLeftMs / 60_000)}m`
    return { text, color: isCacheExpiring ? C.warn : C.label }
  })()
  // Si una barra lleva un dato extra, las dos le dejan sitio para quedar alineadas. El ancho mínimo evita
  // que las barras cambien de tamaño a cada momento.
  const extras = [contextExtra, cacheExtra].flatMap(extra => (extra ? [extra.text.length + 1] : []))
  const extraWidth = extras.length ? Math.max(5, ...extras) : 0
  const meter = (label: string, percent: number, color: Color, extra: Extra | null) => {
    const pct = `${Math.round(percent)}%`.padStart(5)
    return edge([
      T(label, C.label),
      ...bar(percent / 100, INNER - label.length - pct.length - extraWidth, color),
      T(pct, color, { bold: true }),
      T((extra ? ` ${extra.text}` : '').padEnd(extraWidth), extra?.color ?? C.label),
    ])
  }
  const contextRow = ({ percent }: { percent: number }) =>
    meter(w.ctx, percent, percent >= 85 ? C.bad : percent >= 70 ? C.warn : C.ok, contextExtra)
  const cacheRow = (percent: number) =>
    meter(w.cache, percent, percent >= 80 ? C.ok : percent >= 50 ? C.warn : C.bad, cacheExtra)
  const agentsRow = () => {
    const text = w.agents(agentCount)
    return edge([T('► ', C.accent, { bold: true }), T(padTo(text, INNER - 2), C.text)])
  }
  const branchRow = (name: string) => {
    const label = w.branch
    const count = changeCount === null ? ' ±?' : changeCount > 999 ? ' ±999+' : changeCount ? ` ±${changeCount}` : ''
    const width = INNER - label.length - count.length
    const text = wrap(name, width, 1).join('')
    return edge([
      T(label, C.label),
      T(text, C.text),
      T(count, changeCount === null ? C.label : C.warn),
      T(padTo('', width - widthOf(text)), C.text),
    ])
  }
  const agentsLine = agentCount > 0 ? agentsRow() : null
  const contextLine = context ? contextRow(context) : null
  const cacheLine = hit === null ? null : cacheRow(hit)
  const branchLine = branchName ? branchRow(branchName) : null
  // De más a menos importante, con lo urgente primero: si falta alto, se quitan desde el final.
  const byPriority = new Set([
    context && context.percent >= 85 ? contextLine : null,
    isCacheExpiring ? cacheLine : null,
    agentsLine,
    contextLine,
    branchLine,
    cacheLine,
  ])
  byPriority.delete(null)

  const stepLook = (status: StepStatus): { mark: string; markColor: Color; color: Color; bold: boolean } => {
    if (status === 'done') return { mark: MARK.done, markColor: C.ok, color: C.label, bold: false }
    if (status === 'pending') return { mark: MARK.pending, markColor: C.label, color: C.text, bold: false }
    return isBusy
      ? { mark: ACTIVE[Math.floor(now / BLINK_MS) % ACTIVE.length]!, markColor: C.accent, color: C.text, bold: true }
      : { mark: PAUSED, markColor: C.warn, color: C.text, bold: true }
  }
  const planRow = (row: PlanRow) => {
    if (row.kind === 'summary') {
      return [edge(T(padTo(`${MARK[row.status]} ${row.text}`, INNER), C.label))]
    }
    const look = stepLook(row.status)
    return row.lines.map((line, i) =>
      edge([
        T(i === 0 ? look.mark + ' ' : '  ', look.markColor, { bold: true }),
        T(padTo(line, INNER - 2), look.color, { bold: look.bold }),
      ]),
    )
  }
  const turnMs = lastTurn && (lastTurn.durationMs ?? now - lastTurn.startedAt)
  const time = turnMs === null ? '' : ` ${turnTime(turnMs)} `
  // `room`: filas disponibles para toda la sección. Si faltan, primero se recorta el objetivo, luego la barra
  // de progreso y por último el separador: el paso actual siempre se ve.
  const planSection = ({ goal, steps }: Plan, room: number) => {
    const done = steps.filter(s => s.status === 'done').length
    const count = ` ${done}/${steps.length}`
    const isDone = done === steps.length
    const goalLines = room >= 10 ? 2 : room >= 6 ? 1 : 0
    const goalRows = wrap(goal, INNER, goalLines).map(line => edge(T(padTo(line, INNER), C.text, { bold: true })))
    const head = room >= 2 ? [rule('PLAN', time)] : []
    const progress =
      room >= 3
        ? [
            edge([
              ...bar(done / steps.length, INNER - count.length, isDone ? C.ok : C.accent),
              T(count, isDone ? C.ok : C.text, { bold: true }),
            ]),
          ]
        : []
    return [
      ...head,
      ...goalRows,
      ...progress,
      ...planRows(steps, INNER - 2, room - head.length - progress.length - goalRows.length, w).flatMap(planRow),
    ]
  }

  // Filas fijas: marco (2), cabecera (1) y límites. El pie usa lo que sobra tras reservar las del plan.
  const bodyRows = e.props.scroll.bodyRows
  const room = (bodyRows > 0 ? bodyRows : Infinity) - 3 - limitsSection.length
  const kept = [...byPriority].slice(0, Math.max(0, room - 1 - (currentPlan ? MIN_PLAN_ROWS : 0)))
  // El orden en pantalla es fijo, aunque cambie la prioridad.
  const shown = [agentsLine, contextLine, cacheLine, branchLine].filter(row => kept.includes(row))
  // La duración va en la cabecera del plan o, si no hay plan, en el separador del pie.
  const hasFooter = room > 0 && (shown.length > 0 || (!currentPlan && time !== ''))
  const footer = hasFooter ? [rule('', currentPlan ? '' : time), ...shown] : []
  // Fuera de la terminal, sin los degradados ▓▒░, que allí se ven como un fondo a cuadros.
  const title = isPainted ? PALETTES.sobria.header : HEADER
  const headerLine = edge(T((' '.repeat(Math.floor((INNER - title.length) / 2)) + title).padEnd(INNER), C.accent, { bold: true }))
  // Con muy poco alto, estas filas ceden su sitio, en este orden, para que nada quede fuera del panel.
  const optional = [resetLine, limitsHeadLine, headerLine]
  const PLAN_MIN = 3
  const planRoom = room - footer.length
  const lent = currentPlan && bodyRows > 0 ? Math.min(optional.length, Math.max(0, PLAN_MIN - planRoom)) : 0
  const planLines = currentPlan ? planSection(currentPlan, planRoom + lent) : []

  // Clawd solo sale si sobra alto conocido para él; su fila de arriba es el aire para saltos y destellos.
  // Camina sobre el separador del pie, o sobre el marco si no hay pie, para que la rama siga en el último renglón.
  const spare = room - planLines.length - footer.length
  // Reacciona al mayor uso de los límites vigentes: nervioso desde el 80 % y dormido al llegar al 100 %.
  const usage = Math.max(-1, ...rateLimits.flatMap(l => (!(resetOf(l) <= now) ? [l.percentUsed] : [])))
  const clawdState = {
    isBusy,
    isPlanDone: !!currentPlan && isFinished(currentPlan),
    usage: usage < 0 ? null : usage,
    sinceTurnMs,
    sinceStartMs,
    agents: agentCount,
    hello: w.hello,
  }
  const mood = clawdMood(clawdState)
  // Dormido se ve apagado.
  const inkColor = (ink: Ink | null) => (ink === null ? null : mood === 'sleep' && ink === 'body' ? C.label : INK[ink])
  // El brillo de los ojos y la boca solo salen con detalle fino.
  const fineColor = (ink: FineInk | null): Color | null => {
    if (ink === 'glint') return INK.eye ? '#ffffff' : null
    if (ink === 'mouth') return INK.eye
    // Dormido, apagado también el borde de luz.
    if (ink === 'shine' && mood === 'sleep') return C.label
    return inkColor(ink)
  }
  // En la terminal: las celdas seguidas con los mismos colores van en un solo Text, con bloques de cuadrante.
  const clawdLine = (row: Cell[]) => {
    const runs: { text: string; color: Color | null; bg: Color | null }[] = []
    for (const cell of row) {
      const color = fineColor(cell.fg)
      const bg = cell.ch === ' ' ? null : fineColor(cell.bg)
      const last = runs.at(-1)
      if (last && last.color === color && last.bg === bg) last.text += cell.ch
      else runs.push({ text: cell.ch, color, bg })
    }
    return edge(
      runs.map(({ text, color, bg }) => (
        <Text color={color ?? C.label} backgroundColor={bg ?? undefined}>
          {text}
        </Text>
      )),
    )
  }
  // Fuera de la terminal, los bloques de cuadrante dejan huecos y rayas: cada tramo de píxeles es un Box con
  // fondo, colocado en medias celdas dentro de un Box del alto de Clawd, sin huecos entre filas.
  // Con el detalle fino: subpíxeles de un cuarto de celda, con brillo en los ojos, boca y luz arriba.
  const clawdArt = (canvas: ReturnType<typeof clawdCanvas>) => {
    const parts: any[] = []
    clawdFine(canvas).forEach((row, y) => {
      for (let x = 0; x < row.length; ) {
        const color = fineColor(row[x] ?? null)
        let end = x + 1
        while (end < row.length && fineColor(row[end] ?? null) === color) end++
        if (color) {
          parts.push(
            <Box position="absolute" top={y / 4} left={x / 4} width={(end - x) / 4} height={0.25} backgroundColor={color} />,
          )
        }
        x = end
      }
    })
    for (const { row, col, text, ink } of canvas.text) {
      if (!fitsText(canvas, row, col, [...text].length, INNER)) continue
      parts.push(
        <Box position="absolute" top={row} left={col}>
          {T(text, inkColor(ink) ?? C.label)}
        </Box>,
      )
    }
    return padded(
      <Box width={INNER} height={CLAWD_ROWS}>
        {parts}
      </Box>,
    )
  }
  const isClawdShown = options.clawd && bodyRows > 0 && spare >= CLAWD_ROWS
  // En la terminal, con alto de sobra, Clawd al doble de tamaño y con el detalle de la app.
  const isClawdBig = isClawdShown && !isPainted && spare >= BIG_ROWS
  const clawdRows = isClawdBig ? BIG_ROWS : isClawdShown ? CLAWD_ROWS : 0
  const clawd = !isClawdShown
    ? []
    : isPainted
      ? [clawdArt(clawdCanvas(mood, clawdState, now, INNER))]
      : (isClawdBig ? clawdBigCells : clawdCells)(mood, clawdState, now, INNER).map(clawdLine)
  // El ritmo de redibujado sigue a la animación solo mientras Clawd se ve.
  noteClawd(isClawdShown ? frameMs(mood) : null)
  const total = 3 + limitsSection.length + planLines.length + clawdRows + footer.length
  const dropped = bodyRows > 0 ? optional.slice(0, Math.max(0, total - bodyRows)) : []
  const keep = (row: (typeof optional)[number]) => !dropped.includes(row)

  // `mono`: en el escritorio el panel usa la fuente monoespaciada, como en la terminal, para que las filas cuadren.
  // Allí el marco es el borde del Box.
  return (
    <Box
      mono
      flexDirection="column"
      width={W}
      flexShrink={0}
      flexGrow={0}
      borderStyle={isPainted ? 'round' : undefined}
      borderColor={isPainted ? C.frame : undefined}
    >
      {frame('╔', '╗')}
      {[headerLine, ...limitsSection].filter(keep)}
      {planLines}
      {clawd}
      {footer}
      {frame('╚', '╝')}
    </Box>
  )
}
