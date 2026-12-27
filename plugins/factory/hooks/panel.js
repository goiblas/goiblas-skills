// The side panel: what the workflow is doing in this session, readable at a glance.
//
// It only draws. The state is written by scripts/lib/panel.mjs, in a file per session. What it
// adds is the plan while the user decides on it: no skill can write at that moment.

const PANE = 'factory'
const COMMAND = 'factory-panel'
const EVERY_MS = 2000
const QUEUE_EVERY_MS = 15000

let session = ''
let version // of the file last read
let state = null
let opened = '' // session whose panel already opened by itself
let isWaiting = false // Claude Code only lets a panel open by itself in a wide terminal
let tab = 'summary'
let queue = null // the tab of the project's queue: its label and its lines
let queueReadAt = 0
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
    tab = 'summary'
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
    const { isPlaced } = await $.ui.open({ id: PANE, title: 'Factory', columns: 46 })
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

/** At the user's request it opens at any width. */
async function openPanel($) {
  opened = session
  isWaiting = false
  $.ui.invalidate('ui.render')
  await $.ui.open({ id: PANE, title: 'Factory', columns: 46, focus: true })
}

const planOf = ({ plan = [], at = 1 }) => {
  const current = Math.min(at, plan.length + 1)
  return { plan, current, done: current - 1 }
}

const nameOf = (s) => [s.task ? '#' + s.task : '', s.title ?? ''].filter(Boolean).join(' ')
const stepOf = (s) =>
  [s.phase, s.step].filter(Boolean).join(': ') + (s.round > 0 ? ' · ronda ' + s.round + (s.maxRounds ? ' de ' + s.maxRounds : '') : '')

/** The lines of each tab, as data: [style, text] or [style, text, url]. */
function summary(s) {
  const lines = []
  const section = (title, items) => {
    if (items.length > 0) lines.push(['blank', ' '], ['title', title], ...items)
  }
  const needs = s.needs ?? []
  if (needs.length > 0) lines.push(['alert', 'Te necesita'], ...needs.map((text) => ['item', '• ' + text]))
  else lines.push(['dim', s.done ? 'Terminado: nada pendiente de ti' : 'No necesita nada de ti'])

  section(nameOf(s) || 'Sin título', [['text', stepOf(s)]])
  const { plan, current, done } = planOf(s)
  if (plan.length > 0) {
    lines.push(['text', 'Plan: ' + done + ' de ' + plan.length + (done < plan.length ? ' · ' + plan[current - 1] : ' hechos')])
  }
  if (s.last) lines.push(['dim', s.last.at + ' · ' + s.last.text])

  const decisions = s.decisions ?? []
  const doubtful = decisions.filter((item) => item.doubtful)
  const sure = decisions.filter((item) => !item.doubtful)
  section('Decisiones', [
    ...doubtful.map((item) => ['doubt', '? ' + item.text]),
    ...sure.map((item) => ['item', '• ' + item.text]),
  ])
  section('Enlaces', [
    ...(s.links ?? []).map((link) => ['link', link.label, link.url]),
    ...(s.worktree ? [['dim', s.worktree]] : []),
  ])
  return lines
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
  return [...steps, ...(steps.length > 0 ? [['blank', ' ']] : []), ['markdown', s.planText]]
}

const STYLES = {
  alert: { bold: true, color: 'warning' },
  title: { bold: true },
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
      if ((await $.clock.now()) - queueReadAt >= QUEUE_EVERY_MS && (await isDrawn($))) await refreshQueue($)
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
    const { Box, Text, Button, Link, Markdown } = $.ui.resolve(e)
    if (!state && !queue) return Text({ dimColor: true, children: ['Esta sesión no tiene ninguna tarea de factory.'] })

    const shown = !state ? 'queue' : tab === 'queue' && !queue ? 'summary' : tab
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
    const line = ([style, text, url]) => {
      if (style === 'link') return Link({ href: url, label: text })
      if (style === 'markdown') return Markdown({ text })
      return Text({ ...STYLES[style], children: [text] })
    }

    return Box({
      flexDirection: 'column',
      children: [
        Box({
          flexDirection: 'row',
          columnGap: 3,
          children: [
            ...(state
              ? [
                  tabButton('summary', 'Resumen', '1'),
                  tabButton('plan', plan.length > 0 ? 'Plan ' + done + '/' + plan.length : 'Plan', '2'),
                ]
              : []),
            ...(queue ? [tabButton('queue', queue.label, '3')] : []),
          ],
        }),
        Text({ children: [' '] }),
        ...(shown === 'queue' ? queue.lines : shown === 'plan' ? planLines(state) : summary(state)).map(line),
      ],
    })
  })
}
