import { expect, mock, test } from 'claude-code/testing'

const DAY = 24 * 60 * 60 * 1000
const NOW = Date.parse('2026-11-19T12:00:00Z')

const BAND = {
  plugin: 'goldbar',
  component: 'AbovePrompt',
  requestId: 'above-prompt',
  props: {
    hasSurvey: false,
    isCollapsed: false,
    isWorking: false,
    maxRows: 10,
    bodyColumns: 140,
    scroll: { offset: 0, bodyRows: 10 },
    view: {},
  },
} as const

const percent = async (ui: { find: (q: { type: string; text: RegExp; in?: string }) => Promise<{ text: string } | undefined> }, surface: 'terminal' | 'desktop') =>
  surface === 'desktop'
    ? (await ui.find({ type: 'Text', text: /^\d+%$/ }))?.text
    : (await ui.find({ type: 'Text', text: /^\d+%$/, in: 'gauge' }))?.text

const usage = (rateLimits: { kind: string; percentUsed: number; resetsAt?: string }[]) => ({
  value: { startedAt: 0, context: { window: 200_000 }, rateLimits },
})

test('draws the weekly reading with pace, on terminal and desktop', async ($, on) => {
  mock.clock(on, { now: NOW })
  mock.store(on)
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  // Three days left of seven: 4/7 of the week, 57%, is gone.
  on('session.usage', () =>
    usage([
      { kind: 'seven_day', percentUsed: 80, resetsAt: new Date(NOW + 3 * DAY).toISOString() },
    ]),
  )

  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })

  for (const surface of ['terminal', 'desktop'] as const) {
    const ui = await $.ui.mount({ ...BAND, surface })
    expect((await percent(ui, surface))).toBe('80%')
    const details = await ui.find({ type: 'Text', text: /↻/, in: surface === 'desktop' ? undefined : 'gauge' })
    expect(details?.text).toBe(
      surface === 'desktop' ? '↻ 3d 0h' : '↻ 3d 0h · 57% of week gone',
    )
    await ui.unmount()
  }
})

test('shows a placeholder before any reading', async ($, on) => {
  mock.clock(on, { now: NOW })
  mock.store(on)
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('session.usage', () => usage([]))

  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })

  const ui = await $.ui.mount({ ...BAND, surface: 'desktop' })
  expect((await ui.find({ type: 'Text', text: /no reading yet/ }))?.text).toMatch(/^Usage limits/)
  await ui.unmount()
})

const FIVE_ONLY = () =>
  usage([{ kind: 'five_hour', percentUsed: 12, resetsAt: new Date(NOW + 2 * 3600000).toISOString() }])
const BOTH = () =>
  usage([
    { kind: 'five_hour', percentUsed: 12, resetsAt: new Date(NOW + 2 * 3600000).toISOString() },
    { kind: 'seven_day', percentUsed: 30, resetsAt: new Date(NOW + 3 * DAY).toISOString() },
  ])

test('a plan with only the 5-hour limit draws the band without a weekly bar', async ($, on) => {
  mock.clock(on, { now: NOW })
  mock.store(on)
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('session.usage', FIVE_ONLY)

  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })

  const ui = await $.ui.mount({ ...BAND, surface: 'desktop' })
  expect(await ui.find({ type: 'Text', text: /no reading yet/ })).toBeUndefined()
  expect(await ui.find({ type: 'Text', text: 'Weekly' })).toBeUndefined()
  expect((await percent(ui, 'desktop'))).toBe('12%')
  const svgs = await ui.findAll({ type: 'Svg' })
  const bars = svgs.filter(b => /used/.test(String(b.props.alt)))
  expect(bars).toHaveLength(1)
  expect(String(bars[0]!.props.alt)).toContain('5-hour')
  expect((String(bars[0]!.props.source).match(/<g transform="translate/g) ?? []).length).toBe(5)
  expect(svgs.some(b => b.props.alt === 'No background tasks running')).toBe(true)
  expect(await ui.find({ type: 'Text', text: '↻ 2h 0m' })).toBeTruthy()
  await ui.unmount()

  const term = await $.ui.mount({ ...BAND, surface: 'terminal' })
  expect((await percent(term, 'terminal'))).toBe('12%')
  expect(await term.find({ type: 'Text', text: '5-hour', in: 'gauge' })).toBeTruthy()
  expect(await term.find({ type: 'Text', text: 'Weekly', in: 'gauge' })).toBeUndefined()
  expect((await term.find({ type: 'Text', text: /↻/, in: 'gauge' }))?.text).toBe('↻ 2h 0m · 60% of 5 hours gone')
  await term.unmount()
})

test('a 5-hour-only reading after a turn replaces the placeholder', async ($, on) => {
  mock.clock(on, { now: NOW })
  mock.store(on)
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('session.usage', () => usage([]))
  on('session.measure', (_, e) => ({ changed: e.changed }))

  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  const ui = await $.ui.mount({ ...BAND, surface: 'desktop' })
  expect(await ui.find({ type: 'Text', text: /no reading yet/ })).toBeTruthy()

  await $.session.measure({
    context: { window: 200_000 },
    rateLimits: [{ kind: 'five_hour', percentUsed: 7, resetsAt: new Date(NOW + 3600000).toISOString() }],
    changed: ['rateLimits'],
  })

  expect(await ui.find({ type: 'Text', text: /no reading yet/ })).toBeUndefined()
  expect((await percent(ui, 'desktop'))).toBe('7%')
  expect(await ui.find({ type: 'Text', text: '5-hour' })).toBeTruthy()
  await ui.unmount()
})

test('with no weekly bar, the 5-hour bar holds on longest as the band narrows', async ($, on) => {
  const clock = mock.clock(on, { now: NOW })
  mock.store(on)
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('session.usage', FIVE_ONLY)
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  const ui = await $.ui.mount({ ...BAND, surface: 'desktop' })
  const at = async (bodyColumns: number) => {
    await clock.advance(5000)
    await ui.redraw({ ...BAND.props, bodyColumns })
    const svg = (await ui.findAll({ type: 'Svg' })).find(x => /5-hour/.test(String(x.props.alt)))
    const texts = (await ui.findAll({ type: 'Text' })).map(t => t.text)
    return { svg, texts, width: Number(svg?.props.width) }
  }

  const wide = await at(140)
  expect(wide.texts).toContain('↻ 2h 0m')
  for (const cols of [72, 58, 41, 34, 28, 20]) {
    const now = await at(cols)
    expect(now.svg).toBeDefined()
    expect(now.texts).toContain('12%')
    expect(now.width).toBeLessThanOrEqual(wide.width)
  }
  const tiny = await at(20)
  expect(String(tiny.svg?.props.source)).toContain('<circle')
  await ui.unmount()
})

test('a 5-hour-only snapshot drops a weekly reading carried over from an earlier plan', async ($, on) => {
  mock.clock(on, { now: NOW })
  mock.store(on, {
    lastWeekly: { percentUsed: 30, resetsAt: null, at: NOW - 2 * 60 * 60 * 1000, isStale: false },
  })
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('session.usage', () => usage([]))
  on('session.measure', (_, e) => ({ changed: e.changed }))

  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  const ui = await $.ui.mount({ ...BAND, surface: 'desktop' })
  expect(await ui.find({ type: 'Text', text: '(last seen 2h 0m ago)' })).toBeTruthy()

  await $.session.measure({
    context: { window: 200_000 },
    rateLimits: [{ kind: 'five_hour', percentUsed: 9 }],
    changed: ['rateLimits'],
  })

  expect(await ui.find({ type: 'Text', text: 'Weekly' })).toBeUndefined()
  expect(await ui.find({ type: 'Text', text: /last seen/ })).toBeUndefined()
  expect((await percent(ui, 'desktop'))).toBe('9%')
  await ui.unmount()

  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  const again = await $.ui.mount({ ...BAND, surface: 'desktop' })
  expect(await again.find({ type: 'Text', text: /last seen/ })).toBeUndefined()
  await again.unmount()
})

test('a 5-hour-only snapshot at start skips the stored weekly reading', async ($, on) => {
  mock.clock(on, { now: NOW })
  mock.store(on, {
    lastWeekly: { percentUsed: 30, resetsAt: new Date(NOW + 5 * DAY).toISOString(), at: NOW - 3600000, isStale: false },
  })
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('session.usage', FIVE_ONLY)

  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  const ui = await $.ui.mount({ ...BAND, surface: 'desktop' })
  expect(await ui.find({ type: 'Text', text: 'Weekly' })).toBeUndefined()
  expect((await percent(ui, 'desktop'))).toBe('12%')
  await ui.unmount()
})

test('a stored weekly reading with no reset time expires after a week', async ($, on) => {
  mock.clock(on, { now: NOW })
  mock.store(on, {
    lastWeekly: { percentUsed: 30, resetsAt: null, at: NOW - 8 * DAY, isStale: false },
  })
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('session.usage', () => usage([]))

  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  const ui = await $.ui.mount({ ...BAND, surface: 'desktop' })
  expect(await ui.find({ type: 'Text', text: /no reading yet/ })).toBeTruthy()
  await ui.unmount()
})

test('the model bar goes when the account reports no limit for that model', async ($, on) => {
  const clock = mock.clock(on, { now: NOW })
  mock.store(on, {
    lastFable: { name: 'Fable', percentUsed: 50, resetsAt: new Date(NOW + 3 * DAY).toISOString(), at: NOW - 3600000 },
  })
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('session.usage', BOTH)
  on('session.authorize', () => ({ value: { handle: 'h', kind: 'bearer' } }))
  on('http.fetch', () => ({
    value: { status: 200, ok: true, headers: {}, text: JSON.stringify({ five_hour: { utilization: 12 }, model_scoped: [] }) },
  }))

  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await clock.advance(0)

  const ui = await $.ui.mount({ ...BAND, surface: 'desktop' })
  expect(await ui.find({ type: 'Text', text: 'Fable' })).toBeUndefined()
  expect((await ui.findAll({ type: 'Svg' })).filter(b => /used/.test(String(b.props.alt)))).toHaveLength(2)
  await ui.unmount()
})

test('a stored model reading whose week has reset is not shown', async ($, on) => {
  mock.clock(on, { now: NOW })
  mock.store(on, {
    lastFable: { name: 'Fable', percentUsed: 50, resetsAt: new Date(NOW - DAY).toISOString(), at: NOW - 3 * DAY },
  })
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('session.usage', BOTH)

  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  const ui = await $.ui.mount({ ...BAND, surface: 'desktop' })
  expect(await ui.find({ type: 'Text', text: 'Weekly' })).toBeTruthy()
  expect(await ui.find({ type: 'Text', text: 'Fable' })).toBeUndefined()
  await ui.unmount()
})

test('after a turn with no limits reported, the placeholder stops promising one', async ($, on) => {
  mock.clock(on, { now: NOW })
  mock.store(on)
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('session.usage', () => usage([]))
  on('turn.complete', () => ({ text: '' }))

  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  const ui = await $.ui.mount({ ...BAND, surface: 'desktop' })
  expect(await ui.find({ type: 'Text', text: /no reading yet/ })).toBeTruthy()
  // eslint-disable-next-line
  await ($.turn.complete as (a: unknown) => Promise<unknown>)({ answer: 'done' })
  expect(await ui.find({ type: 'Text', text: /none reported/ })).toBeTruthy()
  await ui.unmount()
})

test('carries the last reading over from an earlier session, marked old', async ($, on) => {
  mock.clock(on, { now: NOW })
  mock.store(on, {
    lastWeekly: {
      percentUsed: 30,
      resetsAt: new Date(NOW + 5 * DAY).toISOString(),
      at: NOW - 2 * 60 * 60 * 1000,
      isStale: false,
    },
  })
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('session.usage', () => usage([]))

  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })

  const ui = await $.ui.mount({ ...BAND, surface: 'desktop' })
  expect((await percent(ui, 'desktop'))).toBe('30%')
  expect(await ui.find({ type: 'Text', text: '(last seen 2h 0m ago)' })).toBeTruthy()
  await ui.unmount()
})

test('ignores a stored reading whose week has reset', async ($, on) => {
  mock.clock(on, { now: NOW })
  mock.store(on, {
    lastWeekly: {
      percentUsed: 95,
      resetsAt: new Date(NOW - DAY).toISOString(),
      at: NOW - 3 * DAY,
      isStale: false,
    },
  })
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('session.usage', () => usage([]))

  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })

  const ui = await $.ui.mount({ ...BAND, surface: 'desktop' })
  expect(await ui.find({ type: 'Text', text: /no reading yet/ })).toBeTruthy()
  await ui.unmount()
})

test('yields the band to a survey', async ($, on) => {
  mock.clock(on, { now: NOW })
  mock.store(on)
  on('ui.render', ($, e) => {
    const { Text } = $.ui.resolve(e)
    return <Text>survey</Text>
  })

  const ui = await $.ui.mount({ ...BAND, surface: 'desktop', props: { ...BAND.props, hasSurvey: true } })
  expect((await ui.find({ type: 'Text' }))?.text).toBe('survey')
  await ui.unmount()
})

test('a reading after a turn redraws the mounted band', async ($, on) => {
  mock.clock(on, { now: NOW })
  mock.store(on)
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('session.usage', () => usage([]))
  on('session.measure', (_, e) => ({ changed: e.changed }))

  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  const ui = await $.ui.mount({ ...BAND, surface: 'desktop' })
  expect(await ui.find({ type: 'Text', text: /no reading yet/ })).toBeTruthy()

  await $.session.measure({
    context: { window: 200_000 },
    rateLimits: [
      { kind: 'seven_day', percentUsed: 41, resetsAt: new Date(NOW + 4 * DAY).toISOString() },
    ],
    changed: ['rateLimits'],
  })

  expect((await percent(ui, 'desktop'))).toBe('41%')
  await ui.unmount()
})

test('the gauge pulses while a turn runs, and sits still otherwise', async ($, on) => {
  mock.clock(on, { now: NOW })
  mock.store(on)
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('session.usage', () =>
    usage([{ kind: 'seven_day', percentUsed: 60, resetsAt: new Date(NOW + 3 * DAY).toISOString() }]),
  )
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })

  {
    const ui = await $.ui.mount({ ...BAND, surface: 'desktop', props: { ...BAND.props, isWorking: true } })
    const pill = async () => (await ui.findAll({ type: 'Svg' })).map(s => String(s.props.source)).join('')
    expect(await pill()).toContain('<animate')
    await ui.redraw({ ...BAND.props, isWorking: false })
    expect(await pill()).not.toContain('<animate')
    await ui.unmount()
  }

  for (const surface of ['terminal'] as const) {
    const colors = async () =>
      JSON.stringify(
        (await ui.findAll({ type: 'Text', in: 'gauge' })).map(t => [t.text, t.props.color]),
      )

    const ui = await $.ui.mount({ ...BAND, surface, props: { ...BAND.props, isWorking: true } })
    const first = await colors()
    await ui.advance(350)
    expect(await colors()).not.toBe(first)

    await ui.redraw({ ...BAND.props, isWorking: false })
    const idle = await colors()
    await ui.advance(350)
    expect(await colors()).toBe(idle)
    await ui.unmount()
  }
})

test('shows the Fable weekly limit as a second bar', async ($, on) => {
  const clock = mock.clock(on, { now: NOW })
  mock.store(on)
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('session.usage', () =>
    usage([{ kind: 'seven_day', percentUsed: 30, resetsAt: new Date(NOW + 3 * DAY).toISOString() }]),
  )
  on('session.authorize', () => ({ value: { handle: 'h', kind: 'bearer' } }))
  on('http.fetch', () => ({
    value: {
      status: 200,
      ok: true,
      headers: {},
      text: JSON.stringify({ model_scoped: [{ display_name: 'Fable', utilization: 44, resets_at: null }] }),
    },
  }))

  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await clock.advance(0)

  const ui = await $.ui.mount({ ...BAND, surface: 'desktop' })
  expect(await ui.find({ type: 'Text', text: 'Fable' })).toBeTruthy()
  expect(await ui.find({ type: 'Text', text: '44%' })).toBeTruthy()
  const bars = (await ui.findAll({ type: 'Svg' })).filter(b => /used/.test(String(b.props.alt)))
  expect(bars).toHaveLength(2)
  expect((String(bars[0]!.props.source).match(/<g transform="translate/g) ?? []).length).toBe(5)
  await ui.unmount()
})

test('shows the 5-hour window first', async ($, on) => {
  mock.clock(on, { now: NOW })
  mock.store(on)
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('session.usage', () =>
    usage([
      { kind: 'five_hour', percentUsed: 12, resetsAt: new Date(NOW + 2 * 3600000).toISOString() },
      { kind: 'seven_day', percentUsed: 30, resetsAt: new Date(NOW + 3 * DAY).toISOString() },
    ]),
  )
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  const ui = await $.ui.mount({ ...BAND, surface: 'desktop' })
  const texts = (await ui.findAll({ type: 'Text' })).map(t => t.text)
  expect(texts.slice(0, 3)).toEqual(['5-hour', '12%', 'Weekly'])
  const bars = await ui.findAll({ type: 'Svg' })
  // The ring island comes first and holds the count; it rounds the left end
  // and cuts the first gap itself, leaving one gap piece and the right end.
  const ringAt = bars.findIndex(b => b.props.alt === 'No background tasks running')
  expect(ringAt).toBeGreaterThanOrEqual(0)
  expect(ringAt).toBeLessThan(bars.findIndex(b => /used/.test(String(b.props.alt))))
  expect(String(bars[ringAt]!.props.source)).toMatch(/<text[^>]*>0<\/text>/)
  expect(String(bars[ringAt]!.props.source)).not.toContain('<animate')
  expect(bars.filter(b => b.props.alt === 'gap')).toHaveLength(2)
  // A spacer holds the ring's place in the row: it has a shape and an alt,
  // since the app draws an empty one with no alt at no width.
  const spacer = bars[ringAt - 1]!
  expect(spacer.props.alt).toBe('spacer')
  expect(spacer.props.width).toBe(12)
  expect(String(spacer.props.source)).toContain('<rect')
  // Islands are half the band's height: a run of tiles paints out the band
  // above and below them, and the round ends are cut to the lower height.
  const trim = bars.filter(b => b.props.alt === 'trim')
  expect(trim.length).toBeGreaterThan(1)
  expect(String(trim[0]!.props.source)).toContain('V14H0Z M0 34H')
  expect(String(bars.find(b => b.props.alt === 'gap')!.props.source)).toContain('A10 10')
  expect((String(bars.filter(b => /used/.test(String(b.props.alt)))[0]!.props.source).match(/<g transform="translate/g) ?? []).length).toBe(5)
  await ui.unmount()
})

test('a spinner shows while background work runs', async ($, on) => {
  mock.clock(on, { now: NOW })
  mock.store(on)
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('session.usage', () =>
    usage([{ kind: 'seven_day', percentUsed: 30, resetsAt: new Date(NOW + 3 * DAY).toISOString() }]),
  )
  on('tool.call', () => ({ result: { text: 'Command running in background with ID: b0u74psa3.' } }))
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  const ui = await $.ui.mount({ ...BAND, surface: 'desktop' })
  expect((await ui.findAll({ type: 'Svg' })).some(x => x.props.alt === 'No background tasks running')).toBe(true)

  await $.tool.call({ tool: 'Bash', command: 'sleep 90', run_in_background: true })
  const running = (await ui.findAll({ type: 'Svg' })).find(x => x.props.alt === '1 background task running')
  expect(running).toBeDefined()
  // The island's rim is the spinner: the count sits inside it and a dash runs around it.
  expect(String(running!.props.source)).toMatch(/<text[^>]*>1<\/text>/)
  expect(String(running!.props.source)).toContain('stroke-dashoffset')

  // eslint-disable-next-line
  await ($.session.append as (a: unknown) => Promise<unknown>)({
    door: 'engine', origin: { kind: 'engine' }, uuid: 'u1',
    message: {
      type: 'user',
      content: [{ type: 'text', text: '<task-notification><task-id>b0u74psa3</task-id><status>completed</status></task-notification>' }],
    },
  })
  expect((await ui.findAll({ type: 'Svg' })).some(x => x.props.alt === 'No background tasks running')).toBe(true)
  await ui.unmount()
})

test('a finished background task is cleared at the end of the turn when no append reached goldbar', async ($, on) => {
  mock.clock(on, { now: NOW })
  mock.store(on)
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('session.usage', () =>
    usage([{ kind: 'seven_day', percentUsed: 30, resetsAt: new Date(NOW + 3 * DAY).toISOString() }]),
  )
  on('tool.call', () => ({ result: { text: 'Command running in background with ID: b0u74psa3.' } }))
  on('session.messages', () => ({
    value: [
      { role: 'user', uuid: 'm1', text: '<task-notification><task-id>b0u74psa3</task-id><status>completed</status></task-notification>', toolUses: [] },
    ],
  }))
  on('turn.complete', () => ({ text: '' }))
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  const ui = await $.ui.mount({ ...BAND, surface: 'desktop' })
  await $.tool.call({ tool: 'Bash', command: 'sleep 90', run_in_background: true })
  expect((await ui.findAll({ type: 'Svg' })).some(x => x.props.alt === '1 background task running')).toBe(true)

  // eslint-disable-next-line
  await ($.turn.complete as (a: unknown) => Promise<unknown>)({ answer: 'done' })
  expect((await ui.findAll({ type: 'Svg' })).some(x => x.props.alt === 'No background tasks running')).toBe(true)
  await ui.unmount()
})

test(
  'options change pill counts, labels, colors and which bars show',
  { options: { weeklyPills: 7, weeklyLabel: 'Week', labelColor: '#123456', showSession: false, showBackground: false } },
  async ($, on) => {
    mock.clock(on, { now: NOW })
    mock.store(on)
    on('session.start', (_, e) => ({ cwd: e.cwd }))
    on('session.usage', () =>
      usage([
        { kind: 'five_hour', percentUsed: 12 },
        { kind: 'seven_day', percentUsed: 30, resetsAt: new Date(NOW + 3 * DAY).toISOString() },
      ]),
    )
    await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
    const ui = await $.ui.mount({ ...BAND, surface: 'desktop' })
    const label = await ui.find({ type: 'Text', text: 'Week' })
    expect(label?.props.color).toBe('#123456')
    expect(await ui.find({ type: 'Text', text: '5-hour' })).toBeUndefined()
    const bars = (await ui.findAll({ type: 'Svg' })).filter(b => /used/.test(String(b.props.alt)))
    expect(bars).toHaveLength(1)
    expect((String(bars[0]!.props.source).match(/<g transform="translate/g) ?? []).length).toBe(7)
    await ui.unmount()
  },
)

const grounds = async (ui: { findAll: (q: { type: string }) => Promise<{ props: Record<string, unknown> }[]> }) =>
  (await ui.findAll({ type: 'Box' })).map(b => b.props.backgroundColor).filter(c => c !== undefined)
const piece = async (ui: { findAll: (q: { type: string }) => Promise<{ props: Record<string, unknown> }[]> }, alt: RegExp) =>
  (await ui.findAll({ type: 'Svg' })).filter(b => alt.test(String(b.props.alt))).map(b => String(b.props.source))
const covers = async (ui: { findAll: (q: { type: string }) => Promise<{ props: Record<string, unknown> }[]> }) =>
  (await ui.findAll({ type: 'Svg' }))
    .filter(b => ['gap', 'trim'].includes(String(b.props.alt)) || /background task/.test(String(b.props.alt)))
    .map(b => String(b.props.source))

test('by default the colors follow the app: dark, with a light override the app\'s light mode picks', async ($, on) => {
  mock.clock(on, { now: NOW })
  mock.store(on)
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('session.usage', BOTH)
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  const ui = await $.ui.mount({ ...BAND, surface: 'desktop' })
  const pieces = await covers(ui)
  expect(pieces.length).toBeGreaterThan(4)
  expect(pieces.every(s => s.includes('fill="#191919" class="lg"'))).toBe(true)
  expect(pieces.every(s => s.includes('<style>@media (prefers-color-scheme: light){.lg{fill:#ffffff}.lv{fill:#8a6200}}</style>'))).toBe(true)
  expect((await piece(ui, /background task/))[0]).toContain('fill="#b88400" class="lv"')
  expect((await ui.find({ type: 'Text', text: /^\d+%$/ }))?.props.color).toBe('#a27500')
  expect((await ui.find({ type: 'Text', text: 'Weekly' }))?.props.color).toBe('#805500')
  await ui.unmount()
})

test(
  'colorMode dark keeps the dark colors whatever the app shows',
  { options: { colorMode: 'dark' } },
  async ($, on) => {
    mock.clock(on, { now: NOW })
    mock.store(on)
    on('session.start', (_, e) => ({ cwd: e.cwd }))
    on('session.usage', BOTH)
    await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
    const ui = await $.ui.mount({ ...BAND, surface: 'desktop' })
    const pieces = await covers(ui)
    expect(pieces.every(s => s.includes('fill="#191919"'))).toBe(true)
    expect(pieces.some(s => s.includes('<style>') || s.includes('class='))).toBe(false)
    expect((await ui.find({ type: 'Text', text: /^\d+%$/ }))?.props.color).toBe('#b88400')
    await ui.unmount()
  },
)

test(
  'following the app, a color the person set stays the same in both modes',
  { options: { gapColor: '#faf9f5', valueColor: '#333333' } },
  async ($, on) => {
    mock.clock(on, { now: NOW })
    mock.store(on)
    on('session.start', (_, e) => ({ cwd: e.cwd }))
    on('session.usage', BOTH)
    await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
    const ui = await $.ui.mount({ ...BAND, surface: 'desktop' })
    const pieces = await covers(ui)
    expect(pieces.every(s => s.includes('fill="#faf9f5"') && !s.includes('<style>'))).toBe(true)
    expect((await ui.find({ type: 'Text', text: /^\d+%$/ }))?.props.color).toBe('#333333')
    await ui.unmount()
  },
)

test(
  'following the app, the flat band\'s divider lines switch too',
  { options: { islands: false } },
  async ($, on) => {
    mock.clock(on, { now: NOW })
    mock.store(on)
    on('session.start', (_, e) => ({ cwd: e.cwd }))
    on('session.usage', BOTH)
    await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
    const ui = await $.ui.mount({ ...BAND, surface: 'desktop' })
    const line = await ui.find({ type: 'Text', text: '│' })
    expect(line?.props.color).toBeUndefined()
    expect(line?.props.dimColor).toBe(true)
    expect(await grounds(ui)).toEqual([])
    await ui.unmount()
  },
)

test(
  'colorMode light paints the space around the islands white and darkens the numbers',
  { options: { colorMode: 'light' } },
  async ($, on) => {
    mock.clock(on, { now: NOW })
    mock.store(on)
    on('session.start', (_, e) => ({ cwd: e.cwd }))
    on('session.usage', BOTH)
    await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
    const ui = await $.ui.mount({ ...BAND, surface: 'desktop' })
    const pieces = await covers(ui)
    expect(pieces.length).toBeGreaterThan(4)
    expect(pieces.every(s => s.includes('fill="#ffffff"'))).toBe(true)
    expect(pieces.some(s => s.includes('#191919'))).toBe(false)
    expect((await ui.find({ type: 'Text', text: /^\d+%$/ }))?.props.color).toBe('#8a6200')
    expect((await ui.find({ type: 'Text', text: 'Weekly' }))?.props.color).toBe('#805500')
    await ui.unmount()
  },
)

test('by default the islands are the app\'s own band showing through, with nothing painted in them', async ($, on) => {
  mock.clock(on, { now: NOW })
  mock.store(on)
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('session.usage', BOTH)
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  const ui = await $.ui.mount({ ...BAND, surface: 'desktop' })
  expect(await grounds(ui)).toEqual([])
  expect((await covers(ui)).some(s => s.includes('#f3f3f3'))).toBe(false)
  await ui.unmount()
})

test(
  'colorMode light paints the islands light: the row, the edges the row may not reach, and both ends',
  { options: { colorMode: 'light' } },
  async ($, on) => {
    mock.clock(on, { now: NOW })
    mock.store(on)
    on('session.start', (_, e) => ({ cwd: e.cwd }))
    on('session.usage', BOTH)
    await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
    const ui = await $.ui.mount({ ...BAND, surface: 'desktop' })
    expect(await grounds(ui)).toEqual(['#f3f3f3'])
    const trim = await piece(ui, /^trim$/)
    expect(trim).toHaveLength(4)
    expect(trim[0]).toContain('<path fill="#f3f3f3" d="M0 14H600V16H0Z M0 32H600V34H0Z"/>')
    const ring = await piece(ui, /background task/)
    expect(ring[0]).toContain('<rect x="10" y="14" width="20" height="20" rx="10" fill="#f3f3f3"/>')
    const gaps = await piece(ui, /^gap$/)
    expect(gaps.at(-1)).toContain('x="0" y="14" width="20" height="20" fill="#f3f3f3"/>')
    expect(gaps[0]).not.toContain('#f3f3f3')
    await ui.unmount()
  },
)

test(
  'colorMode light with no ring paints the plain left end too',
  { options: { colorMode: 'light', showBackground: false } },
  async ($, on) => {
    mock.clock(on, { now: NOW })
    mock.store(on)
    on('session.start', (_, e) => ({ cwd: e.cwd }))
    on('session.usage', BOTH)
    await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
    const ui = await $.ui.mount({ ...BAND, surface: 'desktop' })
    const gaps = await piece(ui, /^gap$/)
    expect(gaps[0]).toContain('<rect x="0" y="14" width="20" height="20" fill="#f3f3f3"/>')
    expect(gaps.at(-1)).toContain('fill="#f3f3f3"/>')
    await ui.unmount()
  },
)

test(
  'islandColor paints the islands in any mode, and full-height islands get their edges from the trim',
  { options: { islandColor: '#202830', islandHeight: 40 } },
  async ($, on) => {
    mock.clock(on, { now: NOW })
    mock.store(on)
    on('session.start', (_, e) => ({ cwd: e.cwd }))
    on('session.usage', BOTH)
    await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
    const ui = await $.ui.mount({ ...BAND, surface: 'desktop' })
    expect(await grounds(ui)).toEqual(['#202830'])
    const trim = await piece(ui, /^trim$/)
    expect(trim).toHaveLength(4)
    expect(trim[0]).toContain('<path fill="#202830" d="M0 4H600V16H0Z M0 32H600V44H0Z"/>')
    expect(trim[0]).toContain('fill="#191919"')
    await ui.unmount()
  },
)

test(
  'colorMode light gives the flat band a light row',
  { options: { colorMode: 'light', islands: false } },
  async ($, on) => {
    mock.clock(on, { now: NOW })
    mock.store(on)
    on('session.start', (_, e) => ({ cwd: e.cwd }))
    on('session.usage', BOTH)
    await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
    const ui = await $.ui.mount({ ...BAND, surface: 'desktop' })
    expect(await grounds(ui)).toEqual(['#f3f3f3'])
    await ui.unmount()
  },
)

test(
  'colorMode light keeps a color the person set themselves',
  { options: { colorMode: 'light', gapColor: '#faf9f5', valueColor: '#333333', islandColor: '#eeeeee' } },
  async ($, on) => {
    mock.clock(on, { now: NOW })
    mock.store(on)
    on('session.start', (_, e) => ({ cwd: e.cwd }))
    on('session.usage', BOTH)
    await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
    const ui = await $.ui.mount({ ...BAND, surface: 'desktop' })
    const pieces = await covers(ui)
    expect(pieces.every(s => s.includes('fill="#faf9f5"'))).toBe(true)
    expect(await grounds(ui)).toEqual(['#eeeeee'])
    expect((await ui.find({ type: 'Text', text: /^\d+%$/ }))?.props.color).toBe('#333333')
    await ui.unmount()
  },
)

test(
  'colorMode light lightens the flat band\'s divider lines',
  { options: { colorMode: 'light', islands: false } },
  async ($, on) => {
    mock.clock(on, { now: NOW })
    mock.store(on)
    on('session.start', (_, e) => ({ cwd: e.cwd }))
    on('session.usage', BOTH)
    await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
    const ui = await $.ui.mount({ ...BAND, surface: 'desktop' })
    expect((await ui.find({ type: 'Text', text: '│' }))?.props.color).toBe('#d4d4d4')
    await ui.unmount()
  },
)

test(
  'islandHeight at the band height keeps full-height islands, with no trim',
  { options: { islandHeight: 40 } },
  async ($, on) => {
    mock.clock(on, { now: NOW })
    mock.store(on)
    on('session.start', (_, e) => ({ cwd: e.cwd }))
    on('session.usage', () =>
      usage([{ kind: 'seven_day', percentUsed: 30, resetsAt: new Date(NOW + 3 * DAY).toISOString() }]),
    )
    await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
    const ui = await $.ui.mount({ ...BAND, surface: 'desktop' })
    const svgs = await ui.findAll({ type: 'Svg' })
    expect(svgs.filter(b => b.props.alt === 'trim')).toHaveLength(0)
    expect(svgs.find(b => b.props.alt === 'spacer')?.props.width).toBe(32)
    expect(String(svgs.find(b => b.props.alt === 'gap')!.props.source)).toContain('A20 20')
    await ui.unmount()
  },
)

test('the bars squish, roll up into rings and drop out as the band narrows', async ($, on) => {
  const clock = mock.clock(on, { now: NOW })
  mock.store(on)
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('session.usage', () =>
    usage([
      { kind: 'five_hour', percentUsed: 12 },
      { kind: 'seven_day', percentUsed: 30, resetsAt: new Date(NOW + 3 * DAY).toISOString() },
    ]),
  )
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  const ui = await $.ui.mount({ ...BAND, surface: 'desktop' })
  const at = async (bodyColumns: number) => {
    await clock.advance(5000)
    await ui.redraw({ ...BAND.props, bodyColumns })
    const svgs = (await ui.findAll({ type: 'Svg' })).filter(x => /used/.test(String(x.props.alt)))
    const texts = (await ui.findAll({ type: 'Text' })).map(t => t.text)
    const of = (name: string) => svgs.find(x => String(x.props.alt).includes(name))
    const src = (name: string) => String(of(name)?.props.source ?? '')
    return { texts, of, src, width: (name: string) => Number(of(name)?.props.width) }
  }

  const wide = await at(140)
  expect(wide.width('5-hour')).toBe(wide.width('Weekly'))
  expect(wide.src('Weekly')).not.toContain('<animate')

  // A little narrower: the 5-hour pills squish, with a bounce; weekly does not.
  const snug = await at(72)
  expect(snug.width('5-hour')).toBeLessThan(wide.width('5-hour'))
  expect(snug.width('Weekly')).toBe(wide.width('Weekly'))
  expect(snug.src('5-hour')).toContain('<animateTransform')
  expect(snug.src('Weekly')).not.toContain('<animate')

  // Narrower: the 5-hour bar rolls up into a ring; weekly keeps pills and countdown.
  const rings = await at(63)
  expect(rings.src('5-hour')).toContain('<circle')
  expect(rings.width('Weekly')).toBe(wide.width('Weekly'))
  expect(rings.texts).toContain('↻ 3d 0h')

  // Then the side bars step aside: weekly stands alone, full size, with its countdown.
  const alone = await at(58)
  expect(alone.of('5-hour')).toBeUndefined()
  expect(alone.width('Weekly')).toBe(wide.width('Weekly'))
  expect(alone.texts).toContain('↻ 3d 0h')

  // Then the countdown goes.
  const solo = await at(41)
  expect(solo.width('Weekly')).toBe(wide.width('Weekly'))
  expect(solo.texts).not.toContain('↻ 3d 0h')

  // Then its own pills squish into beads.
  const beads = await at(34)
  expect(beads.width('Weekly')).toBeLessThan(wide.width('Weekly'))

  // Tiny: weekly rolls up too.
  const tiny = await at(20)
  expect(tiny.src('Weekly')).toContain('<circle')
  expect(tiny.texts).toContain('30%')
  await ui.unmount()
})

const KEPT_FIVE = (over: Record<string, unknown> = {}) => ({
  lastFiveHour: { percentUsed: 20, resetsAt: new Date(NOW + 3600000).toISOString(), at: NOW - 3600000, isStale: false, ...over },
})
const EXPIRED_FIVE = () => KEPT_FIVE({ resetsAt: new Date(NOW - 3600000).toISOString(), at: NOW - 6 * 3600000 })
const endpoint = (on: Parameters<Parameters<typeof test>[1]>[1], body: unknown, calls = { n: 0 }) => {
  on('session.authorize', () => ({ value: { handle: 'h', kind: 'bearer' } }))
  on('http.fetch', () => {
    calls.n++
    return { value: { status: 200, ok: true, headers: {}, text: JSON.stringify(body) } }
  })
  return calls
}

test('the 5-hour reading carries over to a new session in the same window, marked old', async ($, on) => {
  mock.clock(on, { now: NOW })
  mock.store(on, KEPT_FIVE())
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('session.usage', () => usage([]))

  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  const ui = await $.ui.mount({ ...BAND, surface: 'desktop' })
  expect(await ui.find({ type: 'Text', text: /no reading yet/ })).toBeUndefined()
  const value = await ui.find({ type: 'Text', text: '20%' })
  expect(value?.props.dimColor).toBe(true)
  expect(await ui.find({ type: 'Text', text: '↻ 1h 0m (last seen 1h 0m ago)' })).toBeTruthy()
  await ui.unmount()
})

test('a saved 5-hour reading whose window has reset is not shown', async ($, on) => {
  mock.clock(on, { now: NOW })
  mock.store(on, EXPIRED_FIVE())
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('session.usage', () => usage([]))

  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  const ui = await $.ui.mount({ ...BAND, surface: 'desktop' })
  expect(await ui.find({ type: 'Text', text: /no reading yet/ })).toBeTruthy()
  await ui.unmount()
})

test('at session start the usage endpoint gives a fresh 5-hour reading', async ($, on) => {
  const clock = mock.clock(on, { now: NOW })
  mock.store(on, EXPIRED_FIVE())
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('session.usage', () => usage([]))
  endpoint(on, { five_hour: { utilization: 3.4, resets_at: null }, seven_day: null })

  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await clock.advance(0)
  const ui = await $.ui.mount({ ...BAND, surface: 'desktop' })
  const value = await ui.find({ type: 'Text', text: '3%' })
  expect(value).toBeTruthy()
  expect(value?.props.dimColor).toBeFalsy()
  expect(await ui.find({ type: 'Text', text: /last seen/ })).toBeUndefined()
  await ui.unmount()
})

test('a 5-hour reading from the response headers wins over the endpoint', async ($, on) => {
  const clock = mock.clock(on, { now: NOW })
  mock.store(on)
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('session.usage', FIVE_ONLY)
  endpoint(on, { five_hour: { utilization: 40, resets_at: null } })

  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await clock.advance(0)
  const ui = await $.ui.mount({ ...BAND, surface: 'desktop' })
  expect((await percent(ui, 'desktop'))).toBe('12%')
  await ui.unmount()
})

test('an endpoint answer with no 5-hour window keeps the carried-over reading', async ($, on) => {
  const clock = mock.clock(on, { now: NOW })
  mock.store(on, KEPT_FIVE())
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('session.usage', () => usage([]))
  endpoint(on, { five_hour: null })

  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await clock.advance(0)
  const ui = await $.ui.mount({ ...BAND, surface: 'desktop' })
  expect((await percent(ui, 'desktop'))).toBe('20%')
  expect(await ui.find({ type: 'Text', text: /last seen 1h 0m ago/ })).toBeTruthy()
  await ui.unmount()
})

test(
  'with the model bar off, the endpoint is read only while the 5-hour reading is missing or old',
  { options: { showModel: false } },
  async ($, on) => {
    const clock = mock.clock(on, { now: NOW })
    mock.store(on, EXPIRED_FIVE())
    on('session.start', (_, e) => ({ cwd: e.cwd }))
    on('session.usage', () => usage([]))
    const calls = endpoint(on, { five_hour: { utilization: 8, resets_at: null } })

    await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
    await clock.advance(0)
    expect(calls.n).toBe(1)
    const ui = await $.ui.mount({ ...BAND, surface: 'desktop' })
    expect((await percent(ui, 'desktop'))).toBe('8%')
    await ui.unmount()
  },
)

test(
  'with the model bar off and a fresh 5-hour reading, the endpoint is not called',
  { options: { showModel: false } },
  async ($, on) => {
    const clock = mock.clock(on, { now: NOW })
    mock.store(on)
    on('session.start', (_, e) => ({ cwd: e.cwd }))
    on('session.usage', FIVE_ONLY)
    const calls = endpoint(on, { five_hour: { utilization: 8, resets_at: null } })

    await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
    await clock.advance(0)
    expect(calls.n).toBe(0)
  },
)

test('a 5-hour reading taken this session is saved for the next one', async ($, on) => {
  mock.clock(on, { now: NOW })
  const kv: Record<string, unknown> = {}
  // eslint-disable-next-line
  const hook = on as any
  hook('store.get', (_: unknown, e: { key: string }) => ({ value: kv[e.key] ?? null }))
  hook('store.set', (_: unknown, e: { key: string; value: unknown }) => {
    kv[e.key] = e.value
    return { value: null }
  })
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('session.usage', () => usage([]))
  on('session.measure', (_, e) => ({ changed: e.changed }))

  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await $.session.measure({
    context: { window: 200_000 },
    rateLimits: [{ kind: 'five_hour', percentUsed: 33, resetsAt: new Date(NOW + 3600000).toISOString() }],
    changed: ['rateLimits'],
  })

  expect(kv.lastFiveHour).toEqual({ percentUsed: 33, resetsAt: new Date(NOW + 3600000).toISOString(), at: NOW, isStale: false })
})

const KEPT_WEEK = () => ({
  lastWeekly: { percentUsed: 30, resetsAt: new Date(NOW + 5 * DAY).toISOString(), at: NOW - 2 * 3600000, isStale: false },
})

test('at session start the usage endpoint replaces a carried-over weekly reading', async ($, on) => {
  const clock = mock.clock(on, { now: NOW })
  mock.store(on, KEPT_WEEK())
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('session.usage', () => usage([]))
  endpoint(on, {
    five_hour: { utilization: 6, resets_at: new Date(NOW + 3 * 3600000).toISOString() },
    seven_day: { utilization: 41.6, resets_at: new Date(NOW + 3 * DAY).toISOString() },
  })

  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await clock.advance(0)
  const ui = await $.ui.mount({ ...BAND, surface: 'desktop' })
  const weekly = await ui.find({ type: 'Text', text: '42%' })
  expect(weekly).toBeTruthy()
  expect(weekly?.props.dimColor).toBeFalsy()
  expect(await ui.find({ type: 'Text', text: /last seen/ })).toBeUndefined()
  expect(await ui.find({ type: 'Text', text: '↻ 3d 0h' })).toBeTruthy()
  expect(await ui.find({ type: 'Text', text: '6%' })).toBeTruthy()
  await ui.unmount()
})

test('with nothing saved, the endpoint fills the weekly bar before the first message', async ($, on) => {
  const clock = mock.clock(on, { now: NOW })
  mock.store(on)
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('session.usage', () => usage([]))
  endpoint(on, { five_hour: null, seven_day: { utilization: 18, resets_at: new Date(NOW + 2 * DAY).toISOString() } })

  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await clock.advance(0)
  const ui = await $.ui.mount({ ...BAND, surface: 'desktop' })
  expect(await ui.find({ type: 'Text', text: /no reading yet/ })).toBeUndefined()
  expect(await ui.find({ type: 'Text', text: 'Weekly' })).toBeTruthy()
  expect((await percent(ui, 'desktop'))).toBe('18%')
  await ui.unmount()
})

test('a weekly reading from the response headers wins over the endpoint', async ($, on) => {
  const clock = mock.clock(on, { now: NOW })
  mock.store(on)
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('session.usage', () => usage([{ kind: 'seven_day', percentUsed: 30, resetsAt: new Date(NOW + 3 * DAY).toISOString() }]))
  endpoint(on, { seven_day: { utilization: 70, resets_at: null } })

  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await clock.advance(0)
  const ui = await $.ui.mount({ ...BAND, surface: 'desktop' })
  expect(await ui.find({ type: 'Text', text: '30%' })).toBeTruthy()
  expect(await ui.find({ type: 'Text', text: '70%' })).toBeUndefined()
  await ui.unmount()
})

test(
  'with the model bar off and a carried-over weekly reading, the endpoint is read',
  { options: { showModel: false } },
  async ($, on) => {
    const clock = mock.clock(on, { now: NOW })
    mock.store(on, KEPT_WEEK())
    on('session.start', (_, e) => ({ cwd: e.cwd }))
    on('session.usage', () => usage([]))
    const calls = endpoint(on, { seven_day: { utilization: 44, resets_at: new Date(NOW + 2 * DAY).toISOString() } })

    await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
    await clock.advance(0)
    expect(calls.n).toBe(1)
    const ui = await $.ui.mount({ ...BAND, surface: 'desktop' })
    expect((await percent(ui, 'desktop'))).toBe('44%')
    expect(await ui.find({ type: 'Text', text: /last seen/ })).toBeUndefined()
    await ui.unmount()
  },
)

test(
  'on a plan with no weekly limit and only the weekly bar on, the timer never asks for a weekly figure',
  { options: { showModel: false, showSession: false } },
  async ($, on) => {
    const clock = mock.clock(on, { now: NOW })
    mock.store(on)
    on('session.start', (_, e) => ({ cwd: e.cwd }))
    on('session.usage', () => usage([]))
    on('turn.complete', () => ({ text: '' }))
    const calls = endpoint(on, { five_hour: { utilization: 5, resets_at: null }, seven_day: null })

    await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
    await clock.advance(0)
    expect(calls.n).toBe(1)

    await clock.advance(10 * 60_000)
    // eslint-disable-next-line
    await ($.turn.complete as (a: unknown) => Promise<unknown>)({ answer: 'done' })
    await clock.advance(0)
    expect(calls.n).toBe(1)

    const ui = await $.ui.mount({ ...BAND, surface: 'desktop' })
    expect(await ui.find({ type: 'Text', text: 'Weekly' })).toBeUndefined()
    expect(await ui.find({ type: 'Text', text: /turned off in settings/ })).toBeTruthy()
    await ui.unmount()
  },
)

test('every 30 seconds the timer refreshes the figures from the endpoint', async ($, on) => {
  const clock = mock.clock(on, { now: NOW })
  mock.store(on)
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('session.usage', FIVE_ONLY)
  let n = 0
  on('session.authorize', () => ({ value: { handle: 'h', kind: 'bearer' } }))
  on('http.fetch', () => {
    n++
    return { value: { status: 200, ok: true, headers: {}, text: JSON.stringify({ five_hour: { utilization: 20 + n, resets_at: null } }) } }
  })

  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await clock.advance(0)
  const ui = await $.ui.mount({ ...BAND, surface: 'desktop' })
  expect((await percent(ui, 'desktop'))).toBe('12%')

  await clock.advance(29_000)
  expect((await percent(ui, 'desktop'))).toBe('12%')
  await clock.advance(1_000)
  expect((await percent(ui, 'desktop'))).toBe(`${20 + n}%`)
  const after = n
  await clock.advance(30_000)
  expect(n).toBe(after + 1)
  await ui.unmount()
})

test(
  'refreshSeconds sets the period, with a floor of 15 seconds',
  { options: { refreshSeconds: 5 } },
  async ($, on) => {
    const clock = mock.clock(on, { now: NOW })
    mock.store(on)
    on('session.start', (_, e) => ({ cwd: e.cwd }))
    on('session.usage', () => usage([]))
    const calls = endpoint(on, { five_hour: { utilization: 3, resets_at: null } })

    await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
    await clock.advance(0)
    expect(calls.n).toBe(1)
    await clock.advance(60_000)
    expect(calls.n).toBe(5)
  },
)

test('the countdown keeps time while idle, with no request', async ($, on) => {
  const clock = mock.clock(on, { now: NOW })
  mock.store(on)
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('session.usage', FIVE_ONLY)
  let fetched = 0
  on('http.fetch', () => {
    fetched++
    return { value: { status: 200, ok: true, headers: {}, text: '{}' } }
  })

  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  const ui = await $.ui.mount({ ...BAND, surface: 'desktop' })
  expect(await ui.find({ type: 'Text', text: '↻ 2h 0m' })).toBeTruthy()
  await clock.advance(10 * 60_000)
  expect(await ui.find({ type: 'Text', text: '↻ 1h 50m' })).toBeTruthy()
  expect(fetched).toBe(0)
  await ui.unmount()
})

test('a fresh reading from a turn is not replaced by a fetch made for the model bar', async ($, on) => {
  const clock = mock.clock(on, { now: NOW })
  mock.store(on)
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('session.usage', FIVE_ONLY)
  on('session.measure', (_, e) => ({ changed: e.changed }))
  const calls = endpoint(on, { five_hour: { utilization: 99, resets_at: null }, model_scoped: [] })

  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await clock.advance(20_000)
  await $.session.measure({
    context: { window: 200_000 },
    rateLimits: [{ kind: 'five_hour', percentUsed: 13 }],
    changed: ['rateLimits'],
  })
  await clock.advance(10_000)
  expect(calls.n).toBe(2)
  const ui = await $.ui.mount({ ...BAND, surface: 'desktop' })
  expect((await percent(ui, 'desktop'))).toBe('13%')
  await ui.unmount()
})

test('a refused request backs off, honouring Retry-After', async ($, on) => {
  const clock = mock.clock(on, { now: NOW })
  mock.store(on)
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('session.usage', () => usage([]))
  let n = 0
  let retryAfter: string | undefined
  on('session.authorize', () => ({ value: { handle: 'h', kind: 'bearer' } }))
  on('http.fetch', () => {
    n++
    return { value: { status: 429, ok: false, headers: retryAfter ? { 'Retry-After': retryAfter } : {}, text: '' } }
  })

  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await clock.advance(0)
  expect(n).toBe(1)
  await clock.advance(90_000)
  expect(n).toBe(1)
  await clock.advance(30_000)
  expect(n).toBe(2)
  await clock.advance(3 * 60_000)
  expect(n).toBe(2)
  retryAfter = '600'
  await clock.advance(60_000)
  expect(n).toBe(3)
  await clock.advance(9 * 60_000)
  expect(n).toBe(3)
  await clock.advance(60_000)
  expect(n).toBe(4)
})

test('a session uses what another session fetched moments ago instead of asking again', async ($, on) => {
  const clock = mock.clock(on, { now: NOW })
  mock.store(on, {
    nextPoll: NOW + 20_000,
    lastFiveHour: { percentUsed: 44, resetsAt: new Date(NOW + 3600000).toISOString(), at: NOW - 10_000, isStale: false },
  })
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('session.usage', () => usage([]))
  const calls = endpoint(on, { five_hour: { utilization: 45, resets_at: null } })

  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await clock.advance(0)
  expect(calls.n).toBe(0)
  const ui = await $.ui.mount({ ...BAND, surface: 'desktop' })
  const value = await ui.find({ type: 'Text', text: '44%' })
  expect(value?.props.dimColor).toBeFalsy()
  expect(await ui.find({ type: 'Text', text: /last seen/ })).toBeUndefined()

  await clock.advance(30_000)
  expect(calls.n).toBe(1)
  expect((await percent(ui, 'desktop'))).toBe('45%')
  await ui.unmount()
})

const usedBars = async (ui: { findAll: (q: { type: string }) => Promise<{ props: Record<string, unknown> }[]> }) =>
  (await ui.findAll({ type: 'Svg' })).filter(b => /used/.test(String(b.props.alt))).map(b => String(b.props.source))
const sheen = async (ui: { findAll: (q: { type: string }) => Promise<{ props: Record<string, unknown> }[]> }) =>
  (await ui.findAll({ type: 'Svg' })).filter(b => b.props.alt === 'shimmer').map(b => String(b.props.source))
const sweepFrom = (source: string) => Number(/values="(-?[\d.]+) 0;/.exec(source)?.[1])
const sweepTo = (source: string) => Number(/values="-?[\d.]+ 0;(-?[\d.]+) 0"/.exec(source)?.[1])
const gaugeBar = async (ui: { findAll: (q: { type: string; in?: string }) => Promise<{ text: string; props: Record<string, unknown> }[]> }) =>
  JSON.stringify(
    (await ui.findAll({ type: 'Text', in: 'gauge' }))
      .filter(t => /^[█░▏▎▍▌▋▊▉┃]+$/.test(t.text))
      .map(t => [t.text, t.props.color, t.props.dimColor]),
  )
const quietEndpoint = (on: Parameters<Parameters<typeof test>[1]>[1]) =>
  on('http.fetch', () => ({ value: { status: 200, ok: true, headers: {}, text: '{}' } }))

test('each tick sweeps one light across the whole band without redrawing the bars', async ($, on) => {
  const clock = mock.clock(on, { now: NOW })
  mock.store(on)
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('session.usage', BOTH)
  quietEndpoint(on)

  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  const working = { ...BAND.props, isWorking: true }
  const ui = await $.ui.mount({ ...BAND, surface: 'desktop', props: working })
  const bars = await usedBars(ui)
  expect(bars).toHaveLength(2)
  expect(await sheen(ui)).toHaveLength(0)

  await clock.advance(30_000)
  const first = await sheen(ui)
  expect(first).toHaveLength(4)
  expect(first.every(s => s.includes('begin="0.00s"'))).toBe(true)
  expect(sweepFrom(first[0]!) - sweepFrom(first[1]!)).toBe(600)
  expect(sweepFrom(first[0]!) + 61).toBeLessThan(1200 - 560)
  expect(sweepTo(first[0]!)).toBeGreaterThan(1200 + 560)
  expect(first.some(s => /<g[^>]*\sopacity=/.test(s))).toBe(false)
  expect(first.every(s => s.includes('translate(-9999 0)') && s.includes('fill="remove"'))).toBe(true)
  expect(await usedBars(ui)).toEqual(bars)

  await clock.advance(400)
  await ui.redraw(working)
  expect((await sheen(ui))[0]).toContain('begin="-0.40s"')

  await clock.advance(2000)
  await ui.redraw(working)
  expect(await sheen(ui)).toHaveLength(0)

  await clock.advance(30_000 - 2400)
  const second = await sheen(ui)
  expect(second[0]).toContain('begin="0.00s"')
  expect(second[0]).not.toBe(first[0])
  expect(await usedBars(ui)).toEqual(bars)
  await ui.unmount()
})

test('a band wider than four tiles gets enough tiles to hold the whole sweep', async ($, on) => {
  const clock = mock.clock(on, { now: NOW })
  mock.store(on)
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('session.usage', BOTH)
  quietEndpoint(on)

  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  const ui = await $.ui.mount({ ...BAND, surface: 'desktop', props: { ...BAND.props, bodyColumns: 400 } })
  await clock.advance(30_000)
  const tiles = await sheen(ui)
  const run = tiles.length * 600
  expect(tiles.length).toBeGreaterThan(4)
  expect(sweepFrom(tiles[0]!)).toBeGreaterThanOrEqual(0)
  expect(sweepFrom(tiles[0]!) + 61).toBeLessThan(run / 2 - 1600)
  expect(sweepTo(tiles[0]!)).toBeGreaterThan(run / 2 + 1600)
  expect(sweepTo(tiles[0]!) + 61).toBeLessThanOrEqual(run)
  await ui.unmount()
})

test(
  'the flat band gets the light too',
  { options: { islands: false } },
  async ($, on) => {
    const clock = mock.clock(on, { now: NOW })
    mock.store(on)
    on('session.start', (_, e) => ({ cwd: e.cwd }))
    on('session.usage', BOTH)
    quietEndpoint(on)

    await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
    const ui = await $.ui.mount({ ...BAND, surface: 'desktop' })
    await clock.advance(30_000)
    expect(await sheen(ui)).toHaveLength(4)
    await ui.unmount()
  },
)

test('on the terminal a tick runs a glint along the gauge, which then comes to rest', async ($, on) => {
  const clock = mock.clock(on, { now: NOW })
  mock.store(on)
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('session.usage', () =>
    usage([{ kind: 'seven_day', percentUsed: 60, resetsAt: new Date(NOW + 3 * DAY).toISOString() }]),
  )
  quietEndpoint(on)

  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  const ui = await $.ui.mount({ ...BAND, surface: 'terminal' })
  const rest = await gaugeBar(ui)
  await ui.advance(350)
  expect(await gaugeBar(ui)).toBe(rest)

  await clock.advance(30_000)
  await ui.advance(210)
  expect(await gaugeBar(ui)).not.toBe(rest)
  await ui.advance(5000)
  expect(await gaugeBar(ui)).toBe(rest)
  await ui.unmount()
})

test(
  'with the shimmer turned off, a tick draws no light',
  { options: { shimmer: false } },
  async ($, on) => {
    const clock = mock.clock(on, { now: NOW })
    mock.store(on)
    on('session.start', (_, e) => ({ cwd: e.cwd }))
    on('session.usage', BOTH)
    quietEndpoint(on)

    await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
    const desk = await $.ui.mount({ ...BAND, surface: 'desktop' })
    const term = await $.ui.mount({ ...BAND, surface: 'terminal' })
    const rest = await gaugeBar(term)
    await clock.advance(30_000)
    expect(await sheen(desk)).toHaveLength(0)
    await term.advance(210)
    expect(await gaugeBar(term)).toBe(rest)
    await desk.unmount()
    await term.unmount()
  },
)
