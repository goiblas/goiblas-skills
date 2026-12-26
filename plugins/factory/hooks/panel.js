// The side panel: what the workflow is doing in this session, readable at a glance.
//
// It only draws. The state is written by scripts/lib/panel.mjs, in a file per session.

const PANE = 'factory'
const COMMAND = 'factory-panel'
const EVERY_MS = 2000

let session = ''
let version // of the file last read
let state = null
let opened = '' // session whose panel already opened by itself
let tab = 'summary'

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
    await $.ui.open({ id: PANE, title: 'Factory', columns: 46 })
  }
  // With the panel closed or the terminal narrow, this is how the user finds out.
  const asks = (state.needs ?? [])[0]
  if (asks && !isFirst && asks !== (before?.needs ?? [])[0]) $.ui.toast('Te necesita: ' + asks)
}

const planOf = ({ plan = [], at = 1 }) => {
  const current = Math.min(at, plan.length + 1)
  return { plan, current, done: current - 1 }
}

/** The lines of each tab, as data: [style, text] or [style, text, url]. */
function summary(s) {
  const lines = []
  const section = (title, items) => {
    if (items.length > 0) lines.push(['blank', ' '], ['title', title], ...items)
  }
  const needs = s.needs ?? []
  if (needs.length > 0) lines.push(['alert', 'Te necesita'], ...needs.map((text) => ['item', '• ' + text]))
  else lines.push(['dim', s.done ? 'Terminado: nada pendiente de ti' : 'No necesita nada de ti'])

  const name = [s.task ? '#' + s.task : '', s.title ?? ''].filter(Boolean).join(' ')
  const round = s.round > 0 ? ' · ronda ' + s.round + (s.maxRounds ? ' de ' + s.maxRounds : '') : ''
  section(name || 'Sin título', [['text', [s.phase, s.step].filter(Boolean).join(': ') + round]])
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

function planLines(s) {
  const { plan, current } = planOf(s)
  if (plan.length === 0) return [['dim', 'Todavía no hay plan']]
  return plan.map((text, index) => {
    if (index + 1 < current) return ['dim', '✓ ' + text]
    return index + 1 === current ? ['now', '▸ ' + text] : ['item', '○ ' + text]
  })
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
    $.clock.every(EVERY_MS, () => refresh($))
    try {
      await $.command.register({ name: COMMAND, description: 'Abre el panel de factory de esta sesión', immediate: true })
    } catch {
      // the name is taken: the panel still opens by itself
    }
    return next(e)
  })

  on('command.run', { command: COMMAND }, async ($) => {
    await refresh($)
    if (!state) return { text: 'Esta sesión no tiene ninguna tarea de factory.' }
    opened = session
    await $.ui.open({ id: PANE, title: 'Factory', columns: 46, focus: true })
    return {}
  })

  on('ui.render', { component: 'Pane' }, async ($, e, next) => {
    if (e.requestId !== PANE) return next(e)
    const { Box, Text, Button, Link } = $.ui.resolve(e)
    if (!state) return Text({ dimColor: true, children: ['Esta sesión no tiene ninguna tarea de factory.'] })

    const { plan, done } = planOf(state)
    const tabButton = (name, label, hotkey) =>
      Button({
        key: 'tab-' + name,
        label,
        hotkey,
        plain: true,
        dimColor: tab !== name,
        onPress: () => {
          tab = name
          $.ui.invalidate('ui.render')
        },
      })
    const line = ([style, text, url]) =>
      style === 'link' ? Link({ href: url, label: text }) : Text({ ...STYLES[style], children: [text] })

    return Box({
      flexDirection: 'column',
      children: [
        Box({
          flexDirection: 'row',
          columnGap: 3,
          children: [
            tabButton('summary', 'Resumen', '1'),
            tabButton('plan', plan.length > 0 ? 'Plan ' + done + '/' + plan.length : 'Plan', '2'),
          ],
        }),
        Text({ children: [' '] }),
        ...(tab === 'plan' ? planLines(state) : summary(state)).map(line),
      ],
    })
  })
}
