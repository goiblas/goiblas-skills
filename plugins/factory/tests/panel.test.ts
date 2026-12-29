// The side panel, in the kit of `claude plugin test`. What goes in the file is in panel-state.test.mjs.
import { expect, mock, test } from 'claude-code/testing'

const PANE = {
  plugin: 'factory',
  component: 'Pane',
  requestId: 'factory',
  viewport: { columns: 160, rows: 40 },
  props: { title: 'Factory', isFocused: true, bodyColumns: 44, placement: 'dock', scroll: { offset: 0, bodyRows: 30 }, view: {} },
} as const

const STATE = {
  project: 'acme/app',
  task: 42,
  title: 'Cupones en el carrito',
  phase: 'Revisando la PR',
  step: 'arreglando',
  round: 2,
  maxRounds: 10,
  plan: ['Cálculo', 'Resumen', 'Tests'],
  at: 2,
  needs: [],
  decisions: [{ text: 'Reutilizo el servicio', doubtful: false }, { text: 'Redondeo por línea', doubtful: true }],
  missing: ['Reintentar el envío'],
  extra: ['Botón de exportar'],
  links: [{ label: 'PR #7', url: 'https://github.com/acme/app/pull/7' }],
  last: { text: 'Ronda 2', at: '26/12 14:32' },
}

const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGNgYGAAAAAEAAH2FzhVAAAAAElFTkSuQmCC' // one pixel

function stub(on, files) {
  const seen = { opened: 0, isShown: false, toasts: [] as string[], clock: mock.clock(on) }
  mock.env(on, { HOME: '/home/me' })
  on('session.start', () => ({ cwd: '/work' }))
  on('session.id', () => ({ value: files.session ?? 's1' }))
  on('command.register', () => ({ value: undefined }))
  on('fs.exists', ($, e) => ({ value: e.path === '/home/me/.goiblas-factory/panels/s1.json' && files.state !== null }))
  on('fs.stat', () => ({ value: { kind: 'file', size: 1, mtimeMs: files.version, isLink: false, version: files.version } }))
  on('fs.read', ($, e) => ({ value: e.path.endsWith('.png') ? { base64: files.png ?? PNG } : JSON.stringify(files.state) }))
  on('ui.open', ($, e) => {
    seen.opened += 1
    seen.isShown = !files.isNarrow || Boolean(e.focus)
    return { value: files.isNarrow && !e.focus ? { isPlaced: false, reason: 'unasked below 144' } : { isPlaced: true } }
  })
  on('ui.panes', () => ({ value: seen.isShown ? [{ id: 'factory', title: 'Factory', isPlaced: true }] : [] }))
  on('ui.toast', ($, e) => {
    seen.toasts.push(e.text)
    return { value: undefined }
  })
  return seen
}
const start = ($) => $.session.start({ surface: 'terminal', isInteractive: true, cwd: '/work' })

test('shows what matters first and the plan in its own tab', async ($, on) => {
  const seen = stub(on, { state: STATE, version: 1 })
  await start($)
  expect(seen.opened).toBe(1)
  for (const surface of ['terminal', 'desktop', 'vscode'] as const) {
    const ui = await $.ui.mount({ ...PANE, surface })
    expect(await ui.find({ type: 'Text', text: 'No necesita nada de ti' })).toBeDefined()
    expect(await ui.find({ type: 'Text', text: 'Revisando la PR: arreglando · ronda 2 de 10' })).toBeDefined()
    expect(await ui.find({ type: 'Text', text: '▰▱▱ 1 de 3' })).toBeDefined()
    expect(await ui.find({ type: 'Link' })).toBeDefined()
    expect(await ui.find({ type: 'Text', text: 'Tests' })).toBeUndefined()
    for (const text of ['Pedido y sin hacer', 'Reintentar el envío', 'Hecho sin pedirlo', 'Botón de exportar']) {
      expect(await ui.find({ type: 'Text', text })).toBeDefined()
    }
    // The doubtful decision goes before the other one.
    const drawn = JSON.stringify(await ui.drawn())
    expect(drawn.indexOf('Redondeo') < drawn.indexOf('Reutilizo')).toBe(true)

    await ui.press({ key: 'tab-plan' })
    expect(await ui.find({ type: 'Text', text: 'Cálculo' })).toBeDefined()
    expect(await ui.find({ type: 'Text', text: 'Resumen' })).toBeDefined()
    expect(await ui.find({ type: 'Text', text: 'Tests' })).toBeDefined()
    await ui.press({ key: 'tab-summary' })
    expect(await ui.find({ type: 'Text', text: /^Cupones en el carrito$/ })).toBeUndefined() // it carries the number
    expect(await ui.find({ type: 'Text', text: /^#42 Cupones en el carrito$/ })).toBeDefined()
    await ui.unmount()
  }
})

test('a table of the plan is drawn as a list, and code is left alone', async ($, on) => {
  const planText = ['| Archivo | Cambio |', '|---|:--:|', '| `a.ts` | uno \\| dos |', '| `b.ts` | |', '', '```', '| x | y |', '|---|---|', '```'].join('\n')
  stub(on, { state: { ...STATE, planText }, version: 1 })
  await start($)
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  await ui.press({ key: 'tab-plan' })
  const { text } = (await ui.find({ type: 'Markdown' })).props
  expect(text).toBe(['- `a.ts` · Cambio: uno \\| dos', '- `b.ts`', '', '```', '| x | y |', '|---|---|', '```'].join('\n'))
  await ui.unmount()
})

test('in a narrow terminal, one line above the prompt says how it goes and opens the panel', async ($, on) => {
  const files = { state: STATE as unknown, version: 1, isNarrow: true }
  const seen = stub(on, files)
  await start($)
  const BAND = { plugin: 'factory', component: 'AbovePrompt', surface: 'terminal', viewport: { columns: 143, rows: 40 }, props: { hasSurvey: false, isCollapsed: false, isWorking: true, bodyColumns: 141 } } as const
  const ui = await $.ui.mount(BAND)
  expect(await ui.find({ type: 'Text', text: '#42 Revisando la PR: arreglando · ronda 2 de 10' })).toBeDefined()

  files.state = { ...STATE, needs: ['Mira el total en móvil'] }
  files.version = 2
  await seen.clock.advance(2000)
  expect(await ui.find({ type: 'Text', text: 'Te necesita: Mira el total en móvil' })).toBeDefined()

  await ui.press({ key: 'open-panel' })
  expect(seen.opened).toBe(2)
  await ui.unmount()
  const after = await $.ui.mount(BAND)
  expect(await after.find({ key: 'open-panel' })).toBeUndefined() // the panel says it all
})

test('stays away without a task, appears with one and warns once when it needs the user', async ($, on) => {
  const files = { state: null as unknown, version: 1 }
  const seen = stub(on, files)
  await start($)
  await seen.clock.advance(4000)
  expect(seen.opened).toBe(0)
  const answer = await $.command.run({ command: 'factory-panel', args: '' })
  expect(answer.text).toMatch(/no tiene ninguna tarea/)

  files.state = STATE
  await seen.clock.advance(2000)
  expect(seen.opened).toBe(1)

  files.state = { ...STATE, needs: ['Mira el total en móvil'] }
  files.version = 2
  await seen.clock.advance(6000)
  expect(seen.toasts).toEqual(['Te necesita: Mira el total en móvil'])
  expect(seen.opened).toBe(1) // if the user closes it, it does not come back alone

  await $.command.run({ command: 'factory-panel', args: '' })
  expect(seen.opened).toBe(2)
})

test('while the user decides on the plan, the panel shows it whole and asks for the answer', async ($, on) => {
  const files = { state: { ...STATE, phase: 'Implementando', step: 'planificando', round: 0, plan: [] } as Record<string, unknown>, version: 1 }
  const seen = stub(on, files)
  on('process.run', ($, e) => {
    files.state = { ...files.state, ...JSON.parse(e.init.stdin) }
    files.version += 1
    return { value: { exitCode: 0, stdout: '', stderr: '' } }
  })
  const answers = [{ deny: 'Falta el móvil' }, { result: 'ok' }]
  const during = [] as unknown[]
  on('tool.call', () => {
    during.push(files.state)
    return answers.shift()
  })
  await start($)
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  await ui.press({ key: 'tab-plan' })
  expect(await ui.find({ type: 'Text', text: 'Todavía no hay plan' })).toBeDefined()

  await $.tool.call({ tool: 'ExitPlanMode', plan: '## Qué cambia' })
  expect(during[0]).toMatchObject({ needs: ['Aprueba el plan'], planText: '## Qué cambia' })
  expect(seen.toasts).toEqual(['Te necesita: Aprueba el plan'])
  expect(files.state).toMatchObject({ needs: [], step: 'planificando' }) // the user asked for changes
  expect(await ui.find({ type: 'Markdown' })).toBeDefined()

  await $.tool.call({ tool: 'ExitPlanMode', plan: '## Otro' })
  expect(files.state).toMatchObject({ needs: [], step: 'construyendo', planText: '## Otro' })
})

test('Esc on the plan cuts the hook, and the timer takes the request away', async ($, on) => {
  const files = { state: { ...STATE, phase: 'Implementando', step: 'planificando', plan: [] } as Record<string, unknown>, version: 1 }
  const seen = stub(on, files)
  let isCut = false
  on('process.run', ($, e) => {
    if (isCut) throw new Error('aborted')
    files.state = { ...files.state, ...JSON.parse(e.init.stdin) }
    files.version += 1
    return { value: { exitCode: 0, stdout: '', stderr: '' } }
  })
  on('tool.call', () => {
    isCut = true
    return { deny: 'interrupted' }
  })
  await start($)
  await $.tool.call({ tool: 'ExitPlanMode', plan: 'x' })
  expect(files.state).toMatchObject({ needs: ['Aprueba el plan'] })
  isCut = false
  await seen.clock.advance(2000)
  expect(files.state).toMatchObject({ needs: [], step: 'planificando' })
})

test('a plan outside a factory task is left alone', async ($, on) => {
  stub(on, { state: null, version: 1 })
  let runs = 0
  on('process.run', () => {
    runs += 1
    return { value: { exitCode: 0, stdout: '', stderr: '' } }
  })
  on('tool.call', () => ({ result: 'ok' }))
  await start($)
  await $.tool.call({ tool: 'ExitPlanMode', plan: 'x' })
  expect(runs).toBe(0)
})

test('the queue of the project has its own tab, also in a session without a task', async ($, on) => {
  const files = { state: null as unknown, version: 1 }
  const seen = stub(on, files)
  let label = 'Cola 1/3'
  let runs = 0
  on('process.run', () => {
    runs += 1
    return { value: { exitCode: 0, stdout: JSON.stringify({ label, lines: [['item', '#7 Cupones'], ['link', 'PR #8 · 20 min', 'https://github.com/acme/app/pull/8']] }), stderr: '' } }
  })
  await start($)
  await seen.clock.advance(60000)
  expect(runs).toBe(0) // nobody is looking

  await $.command.run({ command: 'factory-panel', args: '' })
  expect(seen.opened).toBe(1)
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  expect(await ui.find({ key: 'tab-summary' })).toBeUndefined()
  expect(await ui.find({ type: 'Text', text: '#7 Cupones' })).toBeDefined()
  expect(await ui.find({ type: 'Link' })).toBeDefined()

  label = 'Cola 2/3'
  await seen.clock.advance(16000)
  expect(JSON.stringify(await ui.drawn())).toMatch(/Cola 2\/3/)

  files.state = STATE
  await seen.clock.advance(2000)
  expect(await ui.find({ type: 'Text', text: 'No necesita nada de ti' })).toBeDefined()
  await ui.press({ key: 'tab-queue' })
  expect(await ui.find({ type: 'Text', text: '#7 Cupones' })).toBeDefined()

  seen.isShown = false
  const before = runs
  await seen.clock.advance(60000)
  expect(runs).toBe(before) // closed, although it was drawn before
})

test('a finished task does not open the panel, and /clear empties it', async ($, on) => {
  const files = { state: { ...STATE, done: true }, version: 1, session: 's1' }
  const seen = stub(on, files)
  await start($)
  expect(seen.opened).toBe(0)
  files.session = 's2'
  await seen.clock.advance(2000)
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  expect(await ui.find({ type: 'Text', text: /no tiene ninguna tarea/ })).toBeDefined()
})

test('says where to try the app, asks again while it is open and shows nothing without links', async ($, on) => {
  const files = { state: { ...STATE, pr: 7, local: 'http://localhost:3001', isLocalUp: true, previews: [] } as unknown, version: 1 }
  const seen = stub(on, files)
  let runs = 0
  on('process.run', ($, e) => {
    if (!e.argv.includes('links')) return { value: { exitCode: 1, stdout: '', stderr: '' } }
    runs += 1
    files.state = { ...STATE, pr: 7, local: 'http://localhost:3001', isLocalUp: false, previews: [{ label: 'Versión de prueba', url: 'https://pr-7.example.com' }] }
    files.version = 2
    return { value: { exitCode: 0, stdout: '', stderr: '' } }
  })
  await start($)
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  expect(await ui.find({ type: 'Text', text: 'En tu ordenador' })).toBeDefined()
  await seen.clock.advance(62000)
  expect(runs > 0).toBe(true)
  expect(await ui.find({ type: 'Text', text: 'En tu ordenador' })).toBeUndefined()
  expect(await ui.find({ type: 'Text', text: 'Versión de prueba' })).toBeDefined()
  expect(JSON.stringify(await ui.drawn())).toMatch(/pr-7\.example\.com/)

  seen.isShown = false
  const before = runs
  await seen.clock.advance(120000)
  expect(runs).toBe(before)

  files.state = { ...STATE, runnable: true }
  files.version = 3
  await seen.clock.advance(2000)
  expect(await ui.find({ type: 'Text', text: /levántala/ })).toBeDefined()

  files.state = STATE
  files.version = 4
  await seen.clock.advance(2000)
  expect(await ui.find({ type: 'Text', text: 'Pruébala' })).toBeUndefined()
})

const SHOTS = [
  { label: 'Carrito', size: 'Móvil', path: '/r/cart-mobile.png', bytes: 1000, version: 1, width: 390, height: 844 },
  { label: 'Carrito', size: 'Escritorio', path: '/r/cart-desktop.png', bytes: 1000, version: 1, width: 1440, height: 900 },
  { label: 'Pago', size: 'Escritorio', path: '/r/pay.png', bytes: 3 * 1024 * 1024, version: 1, width: 1440, height: 900 },
]

function stubShots(on, blit) {
  const files = { state: { ...STATE, shots: SHOTS } as unknown, version: 1, png: undefined as string | undefined }
  const seen = { ...stub(on, files), files, runs: [] as string[][] }
  on('ui.blit', () => ({ value: blit }))
  on('process.run', ($, e) => {
    seen.runs.push(e.argv)
    return { value: { exitCode: 0, stdout: '', stderr: '' } }
  })
  return seen
}

test('the screenshots have their tab, are drawn while they fit and open when pressed', async ($, on) => {
  const seen = stubShots(on, {})
  await start($)
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  await ui.press({ key: 'tab-shots' })
  expect(await ui.find({ type: 'Text', text: 'Carrito' })).toBeDefined()
  expect((await ui.findAll({ type: 'Image' })).length).toBe(2) // the third is too big, and stays as a button
  await seen.clock.advance(4000)
  expect((await ui.findAll({ type: 'Image' })).length).toBe(2)
  await ui.press({ key: 'open-shot-/r/pay.png-1' })
  expect(seen.runs.some((argv) => argv.includes('open') && argv.at(-1) === '3')).toBe(true)

  seen.files.state = STATE
  seen.files.version = 2
  await seen.clock.advance(2000)
  expect(await ui.find({ key: 'tab-shots' })).toBeUndefined()
  expect(await ui.find({ type: 'Text', text: 'No necesita nada de ti' })).toBeDefined()
})

test('a broken picture does not take the panel away', async ($, on) => {
  const seen = stubShots(on, {})
  seen.files.png = 'iVBORw0KGgo='
  await start($)
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  await ui.press({ key: 'tab-shots' })
  expect(await ui.find({ type: 'Image' })).toBeUndefined()
  expect(await ui.find({ key: 'open-shot-/r/cart-mobile.png-1' })).toBeDefined()
})

test('a terminal that cannot draw them leaves no empty boxes, only the buttons', async ($, on) => {
  const seen = stubShots(on, { deny: 'it draws its alt' })
  await start($)
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  await ui.press({ key: 'tab-shots' })
  await seen.clock.advance(4000)
  expect(await ui.find({ type: 'Image' })).toBeUndefined()
  expect(await ui.find({ key: 'open-shot-/r/cart-mobile.png-1' })).toBeDefined()
})

test('with nothing to tell, the panel has no empty headings', async ($, on) => {
  stub(on, { state: { ...STATE, missing: [], extra: [], decisions: [], plan: [] }, version: 1 })
  await start($)
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  for (const text of ['Pedido y sin hacer', 'Hecho sin pedirlo', 'Decisiones', 'Plan']) {
    expect(JSON.stringify(await ui.drawn()).includes('"' + text + '"')).toBe(false)
  }
})
