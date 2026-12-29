// The side panel: what the workflow is doing in this session, readable at a glance.
//
// It only draws. The state is written by scripts/lib/panel.mjs, in a file per session. What it
// adds is the plan while the user decides on it: no skill can write at that moment.

const PANE = 'factory'
// Without a background of its own, it looks like the rest of the terminal.
const OPEN = { id: PANE, title: 'Factory', columns: 50, backgroundColor: 'transparent' }
const PADDING = 2
const COMMAND = 'factory-panel'
const EVERY_MS = 2000
const QUEUE_EVERY_MS = 15000
const LINKS_EVERY_MS = 60000
const MAX_IMAGE_BYTES = 2 * 1024 * 1024 // for all the images of a drawing: the limit of Claude Code
const MAX_IMAGE_ROWS = 24
const PNG_START = 'iVBORw0KGgoAAAANSUhEU' // its signature and its first header, in base64

let session = ''
let version // of the file last read
let state = null
let opened = '' // session whose panel already opened by itself
let isWaiting = false // Claude Code only lets a panel open by itself in a wide terminal
let tab = 'summary'
let queue = null // the tab of the project's queue: its label and its lines
let queueReadAt = 0
let linksReadAt = 0
let images = new Map() // the bytes of the screenshots already read
let canDraw // whether this terminal draws images: undefined until it is asked
let unsaved = null // the answer to a plan, until it is written

async function panelFile($) {
  const home = (await $.env.get('FACTORY_HOME')) || (await $.env.get('HOME')) + '/.goiblas-factory'
  return home + '/panels/' + session + '.json'
}

/** Reads the file if it has changed. Without one, this session has nothing to show. */
async function refresh($) {
  const id = await $.session.id()
  const isNewSession = id !== session // also after /clear
  if (isNewSession) {
    session = id
    version = undefined
    state = null
    isWaiting = false
    linksReadAt = 0
    tab = 'summary'
    images = new Map()
    $.ui.invalidate('ui.render')
  }
  const file = await panelFile($)
  if (!(await $.fs.exists(file))) return
  const stat = await $.fs.stat(file)
  if (stat.version === version) return
  const isFirst = version === undefined
  const before = state
  state = JSON.parse(await $.fs.read(file))
  version = stat.version
  $.ui.invalidate('ui.render')

  if (opened !== session && !state.done) {
    opened = session
    const { isPlaced } = await $.ui.open(OPEN)
    isWaiting = !isPlaced
    $.ui.invalidate('ui.render')
  }
  // With the panel closed or the terminal narrow, this is how the user finds out.
  const asks = (state.needs ?? [])[0]
  if (asks && !isFirst && asks !== (before?.needs ?? [])[0]) $.ui.toast('Te necesita: ' + asks)
}

/** Changes the state through its script. The panel must never stop a tool. */
async function save($, id, data) {
  try {
    await $.process.run(['node', $.plugin.root + '/scripts/panel.mjs', 'set', '--session', id], { stdin: JSON.stringify(data) })
    await refresh($)
    return true
  } catch {
    return false // the panel stays as it was
  }
}

/** With Esc, the hook that waits for the answer can no longer write: the timer does it. */
async function saveAnswer($) {
  if (!unsaved) return
  const { id, data } = unsaved
  unsaved = null
  await save($, id, data)
}

/** Asked and not remembered: closing the panel can draw it once more. */
const isDrawn = async ($) => (await $.ui.panes()).some((pane) => pane.id === PANE && pane.isPlaced)

/** The queue belongs to the project, not to the session. Looking at it starts a process: only with the panel open. */
async function refreshQueue($) {
  queueReadAt = await $.clock.now()
  try {
    const { exitCode, stdout } = await $.process.run(['node', $.plugin.root + '/scripts/next.mjs', 'view'])
    if (exitCode !== 0) return
    queue = JSON.parse(stdout)
    $.ui.invalidate('ui.render')
  } catch {
    // it stays as it was
  }
}

/** Whether the app can be tried is asked to GitHub and to this machine: only with the panel open. */
async function refreshTryLinks($) {
  linksReadAt = await $.clock.now()
  if (!state || state.done || !(state.pr || state.local)) return
  try {
    await $.process.run(['node', $.plugin.root + '/scripts/panel.mjs', 'links', '--session', session])
    await refresh($)
  } catch {
    // they stay as they were
  }
}

const imageKey = (shot) => 'shot-' + shot.path + '-' + shot.version

/** The screenshots that fit in what Claude Code lets draw. The rest can still be opened. */
async function readImages($, shots) {
  const read = new Map()
  let bytes = 0
  for (const shot of shots) {
    if (!shot.width || bytes + shot.bytes > MAX_IMAGE_BYTES) continue
    try {
      const key = imageKey(shot)
      const png = images.get(key) ?? (await $.fs.read(shot.path, { as: 'bytes' })).base64
      if (!png.startsWith(PNG_START)) continue // Claude Code would refuse the whole panel
      read.set(key, png)
      bytes += shot.bytes
    } catch {
      // deleted: its button says so when it is pressed
    }
  }
  images = read
  return read
}

/** Pixels to cells, which are twice as tall as wide. A phone takes less room than a desktop. */
function cellsFor(shot, width) {
  const share = shot.width < 600 ? 0.4 : shot.width < 1000 ? 0.55 : 1
  let columns = Math.max(1, Math.floor(width * share))
  let rows = Math.max(1, Math.round((columns * shot.height) / shot.width / 2))
  if (rows > MAX_IMAGE_ROWS) {
    columns = Math.max(1, Math.round((columns * MAX_IMAGE_ROWS) / rows))
    rows = MAX_IMAGE_ROWS
  }
  return { columns, rows }
}

/** Only a terminal that draws images takes a new one. In the others, their boxes would be empty space. */
async function askIfItDraws($) {
  const [first] = images
  if (canDraw !== undefined || tab !== 'shots' || !first) return
  const [key, png] = first
  const { deny } = await $.ui.blit({ requestId: PANE, key, source: { png } })
  canDraw = !deny
  if (deny) $.ui.invalidate('ui.render')
}

async function openShot($, number) {
  const { exitCode } = await $.process.run(['node', $.plugin.root + '/scripts/panel.mjs', 'open', '--session', session, String(number)])
  if (exitCode !== 0) $.ui.toast('No se ha podido abrir la captura')
}

/** At the user's request it opens at any width. */
async function openPanel($) {
  opened = session
  isWaiting = false
  $.ui.invalidate('ui.render')
  await $.ui.open({ ...OPEN, focus: true })
}

const planOf = ({ plan = [], at = 1 }) => {
  const current = Math.min(at, plan.length + 1)
  return { plan, current, done: current - 1 }
}

const PREVIEW = 'Versión de prueba'

/** Only what can be opened now. A project can also give its preview by hand, among the links. */
function tryLinksOf(s) {
  const previews = s.previews ?? []
  return [
    ...(s.local && s.isLocalUp ? [{ label: 'En tu ordenador', url: s.local }] : []),
    ...(previews.length > 0 ? previews : (s.links ?? []).filter((link) => link.label === PREVIEW)),
  ]
}

const linkLine = (link) => ['link', '↗ ' + link.label, link.url]
const nameOf = (s) => [s.task ? '#' + s.task : '', s.title ?? ''].filter(Boolean).join(' ')
const stepOf = (s) =>
  [s.phase, s.step].filter(Boolean).join(': ') + (s.round > 0 ? ' · ronda ' + s.round + (s.maxRounds ? ' de ' + s.maxRounds : '') : '')

/** The lines of each tab, as data: [style, text] or [style, text, url]. */
function summary(s) {
  const lines = []
  const section = (title, items) => {
    if (items.length > 0) lines.push(['blank', ' '], ['head', title], ...items)
  }
  const needs = s.needs ?? []
  if (needs.length > 0) lines.push(['alert', 'Te necesita'], ...needs.map((text) => ['item', '• ' + text]))
  else lines.push(['ok', s.done ? '✓ Terminado: nada pendiente de ti' : '✓ No necesita nada de ti'])

  lines.push(['blank', ' '], ['title', nameOf(s) || 'Sin título'], ['text', stepOf(s)])
  if (s.last) lines.push(['dim', s.last.at + ' · ' + s.last.text])

  // The app is not left running: with several tasks waiting, it would use up the memory.
  const tryLinks = tryLinksOf(s)
  const canAsk = tryLinks.length === 0 && s.runnable
  section('Pruébala', canAsk ? [['item', 'Di «levántala» y te la abro en tu ordenador']] : tryLinks.map(linkLine))

  const { plan, current, done } = planOf(s)
  if (plan.length > 0) {
    section('Plan', [
      ['ok', '▰'.repeat(done) + '▱'.repeat(plan.length - done) + ' ' + done + ' de ' + plan.length],
      ...(done < plan.length ? [['now', '▸ ' + plan[current - 1]]] : []),
    ])
  }

  section('Pedido y sin hacer', (s.missing ?? []).map((text) => ['doubt', '✗ ' + text]))
  section('Hecho sin pedirlo', (s.extra ?? []).map((text) => ['item', '+ ' + text]))

  const decisions = s.decisions ?? []
  const doubtful = decisions.filter((item) => item.doubtful)
  const sure = decisions.filter((item) => !item.doubtful)
  section('Decisiones', [
    ...doubtful.map((item) => ['doubt', '? ' + item.text]),
    ...sure.map((item) => ['item', '• ' + item.text]),
  ])
  section('Enlaces', [
    ...(s.links ?? []).filter((link) => link.label !== PREVIEW).map(linkLine),
    ...(s.worktree ? [['dim', 'Carpeta: ' + s.worktree.split('/').at(-1)]] : []),
  ])
  return lines
}

const cellsOf = (row) => row.trim().replace(/^\||(?<!\\)\|$/g, '').split(/(?<!\\)\|/).map((cell) => cell.trim())

/** Claude Code measures a table with the whole terminal and it breaks in the panel: each row becomes a list item. */
function withoutTables(markdown) {
  const lines = []
  let headers = null // of the table being read
  let isCode = false
  for (const line of markdown.split('\n')) {
    if (/^\s*(```|~~~)/.test(line)) isCode = !isCode
    const isRow = !isCode && line.includes('|')
    if (!isRow) headers = null
    if (isRow && headers) {
      const cells = cellsOf(line).map((cell, index) => (index > 0 && cell && headers[index] ? headers[index] + ': ' + cell : cell))
      lines.push('- ' + cells.filter(Boolean).join(' · '))
    } else if (isRow && /^[\s|:-]*-[\s|:-]*$/.test(line) && lines.at(-1)?.includes('|')) headers = cellsOf(lines.pop())
    else lines.push(line)
  }
  return lines.join('\n')
}

/** The steps first, which say how it goes, and then the whole plan. */
function planLines(s) {
  const { plan, current } = planOf(s)
  if (plan.length === 0 && !s.planText) return [['dim', 'Todavía no hay plan']]
  const steps = plan.map((text, index) => {
    if (index + 1 < current) return ['dim', '✓ ' + text]
    return index + 1 === current ? ['now', '▸ ' + text] : ['item', '○ ' + text]
  })
  if (!s.planText) return steps
  return [...steps, ...(steps.length > 0 ? [['blank', ' '], ['head', 'Plan completo']] : []), ['markdown', withoutTables(s.planText)]]
}

const STYLES = {
  alert: { bold: true, color: 'warning' },
  head: { bold: true },
  title: { bold: true },
  ok: { color: 'success' },
  link: { color: 'permission' },
  now: { bold: true, color: 'claude' },
  doubt: { color: 'warning' },
  dim: { dimColor: true },
}

export function register(on) {
  on('session.start', async ($, e, next) => {
    // Before the timer: a session that is resumed shows where it was from the start.
    try {
      await refresh($)
    } catch {
      // the timer tries again
    }
    $.clock.every(EVERY_MS, async () => {
      await saveAnswer($)
      await refresh($)
      const now = await $.clock.now()
      if (now - queueReadAt >= QUEUE_EVERY_MS && (await isDrawn($))) await refreshQueue($)
      if (now - linksReadAt >= LINKS_EVERY_MS && (await isDrawn($))) await refreshTryLinks($)
      if (await isDrawn($)) await askIfItDraws($)
    })
    try {
      await $.command.register({ name: COMMAND, description: 'Abre el panel de factory de esta sesión', immediate: true })
    } catch {
      // the name is taken: the panel still opens by itself
    }
    return next(e)
  })

  on('command.run', { command: COMMAND }, async ($) => {
    await refresh($)
    await refreshQueue($)
    if (!state && !queue) return { text: 'Esta sesión no tiene ninguna tarea de factory, y el proyecto no tiene cola.' }
    await openPanel($)
    return {}
  })

  // The answer to the plan arrives when next() ends, however long the user takes.
  on('tool.call', { tool: 'ExitPlanMode' }, async ($, e, next) => {
    const id = session
    if (e.agentId || state?.phase !== 'Implementando' || state.done) return next(e)
    unsaved = null
    await save($, id, {
      step: 'esperando tu aprobación',
      needs: ['Aprueba el plan'],
      ...(typeof e.plan === 'string' && { planText: e.plan }),
    })
    let isApproved = false
    try {
      const result = await next(e)
      isApproved = !result.deny && !result.isError
      return result
    } finally {
      unsaved = { id, data: { step: isApproved ? 'construyendo' : 'planificando', needs: [] } }
      if (await save($, id, unsaved.data)) unsaved = null
    }
  })

  // One line above the prompt while the panel has no room to open by itself.
  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    if (!isWaiting || !state || state.done || e.props.hasSurvey) return next(e)
    const { Box, Text, Button } = $.ui.resolve(e)
    const asks = (state.needs ?? [])[0]
    return Box({
      flexDirection: 'row',
      columnGap: 1,
      children: [
        Button({ key: 'open-panel', label: '/' + COMMAND, plain: true, onPress: () => openPanel($) }),
        asks
          ? Text({ ...STYLES.alert, wrap: 'truncate', children: ['Te necesita: ' + asks] })
          : Text({ ...STYLES.dim, wrap: 'truncate', children: [(state.task ? '#' + state.task + ' ' : '') + stepOf(state)] }),
      ],
    })
  })

  on('ui.render', { component: 'Pane' }, async ($, e, next) => {
    if (e.requestId !== PANE) return next(e)
    isWaiting = false // the terminal was widened
    const { Box, Text, Button, Link, Markdown, Image } = $.ui.resolve(e)
    if (!state && !queue) return Text({ dimColor: true, children: ['Esta sesión no tiene ninguna tarea de factory.'] })

    const shots = state?.shots ?? []
    const isGone = (tab === 'queue' && !queue) || (tab === 'shots' && shots.length === 0)
    const shown = !state ? 'queue' : isGone ? 'summary' : tab
    const { plan, done } = planOf(state ?? {})
    const tabButton = (name, label, hotkey) =>
      Button({
        key: 'tab-' + name,
        label,
        hotkey,
        plain: true,
        dimColor: shown !== name,
        onPress: () => {
          tab = name
          $.ui.invalidate('ui.render')
        },
      })
    const width = e.props.bodyColumns - PADDING * 2
    const line = ([style, text, url]) => {
      if (style === 'markdown') return Markdown({ text })
      if (style === 'head' || style === 'alert') {
        const rule = '─'.repeat(Math.max(0, width - text.length - 1))
        return Box({ flexDirection: 'row', columnGap: 1, children: [Text({ ...STYLES[style], children: [text] }), Text({ dimColor: true, wrap: 'truncate', children: [rule] })] })
      }
      // The mark goes apart, so that a long text wraps under itself and not under the mark.
      const [, mark, rest] = /^([•?✗+✓▸○↗]|  ) ?(.*)$/s.exec(text) ?? [null, '', text]
      const words = Text({ ...STYLES[style], children: [rest] })
      const body = style === 'link' ? Link({ href: url, children: [words] }) : words
      if (!mark) return body
      return Box({ flexDirection: 'row', children: [Box({ width: 2, flexShrink: 0, children: [Text({ ...STYLES[style], children: [mark] })] }), Box({ flexShrink: 1, children: [body] })] })
    }

    /** One block per screen, with its sizes side by side when they fit. */
    const shotBlocks = async () => {
      const withImages = Image && (e.surface === 'desktop' || (e.surface === 'terminal' && canDraw !== false))
      const read = withImages ? await readImages($, shots) : new Map()
      const card = (shot) => {
        const png = read.get(imageKey(shot))
        const name = Text({ ...STYLES.link, children: ['↗ ' + shot.size] })
        const image = png && Image({ key: imageKey(shot), source: { png }, ...cellsFor(shot, width), alt: ' ' })
        return Button({
          key: 'open-' + imageKey(shot),
          label: shot.label + ', ' + shot.size,
          plain: true,
          onPress: () => openShot($, shots.indexOf(shot) + 1),
          children: image ? [Box({ flexDirection: 'column', children: [name, image] })] : [name],
        })
      }
      const labels = [...new Set(shots.map((shot) => shot.label))]
      return [
        line(['dim', 'Pulsa una para verla entera']),
        ...labels.flatMap((label) => [
          line(['blank', ' ']),
          line(['head', label]),
          Box({ flexDirection: 'row', flexWrap: 'wrap', columnGap: 2, children: shots.filter((shot) => shot.label === label).map(card) }),
        ]),
      ]
    }

    return Box({
      flexDirection: 'column',
      paddingX: PADDING,
      paddingY: 1,
      children: [
        Box({
          flexDirection: 'row',
          flexWrap: 'wrap',
          columnGap: 3,
          children: [
            ...(state
              ? [
                  tabButton('summary', 'Resumen', '1'),
                  tabButton('plan', plan.length > 0 ? 'Plan ' + done + '/' + plan.length : 'Plan', '2'),
                ]
              : []),
            ...(queue ? [tabButton('queue', queue.label, '3')] : []),
            ...(shots.length > 0 ? [tabButton('shots', 'Capturas ' + shots.length, '4')] : []),
          ],
        }),
        Text({ children: [' '] }),
        ...(shown === 'shots' ? await shotBlocks() : (shown === 'queue' ? queue.lines : shown === 'plan' ? planLines(state) : summary(state)).map(line)),
      ],
    })
  })
}
