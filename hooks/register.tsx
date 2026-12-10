import { atom, read, update } from 'claude-code'
import type { EngineInterface, PluginOptions, Register, SessionRateLimit } from 'claude-code'

import type { BgTask, GaugeProps, ModelReading, Reading } from '../types'

const STORE_KEY = 'lastWeekly'
const WEEK_MS = 7 * 24 * 60 * 60 * 1000
const FIVE_HOURS_MS = 5 * 60 * 60 * 1000
// A reading this many points above the share of the week gone is "ahead of pace".
const PACE_SLACK = 10

const reading = atom({ plugin: 'goldbar', key: 'reading' } as const, null)
const session = atom({ plugin: 'goldbar', key: 'session' } as const, null)
const background = atom({ plugin: 'goldbar', key: 'background' } as const, 0)
const tasks = atom({ plugin: 'goldbar', key: 'tasks' } as const, [] as BgTask[])
const fable = atom({ plugin: 'goldbar', key: 'fable' } as const, null)
const measured = atom({ plugin: 'goldbar', key: 'measured' } as const, false)
const tick = atom({ plugin: 'goldbar', key: 'tick' } as const, 0)

const expired = (resetsAt: string | null, at: number, now: number, windowMs = WEEK_MS) =>
  resetsAt !== null ? !(Date.parse(resetsAt) > now) : now - at >= windowMs

const noWeekly = (limits: readonly SessionRateLimit[]) =>
  limits.some(l => l.kind === 'five_hour') && !limits.some(l => l.kind === 'seven_day')

const FABLE_KEY = 'lastFable'
const FIVE_KEY = 'lastFiveHour'
const POLL_KEY = 'nextPoll'
const BACKOFF_MIN_MS = 2 * 60_000
const BACKOFF_MAX_MS = 15 * 60_000
const HUNG_MS = 2 * 60_000
const USAGE_URL = 'https://api.anthropic.com/api/oauth/usage?skip_spend=1'

/** Every setting, with its default; `userConfig` in plugin.json lists them for the config menu. */
const DEFAULTS = {
  showBackground: true,
  showSession: true,
  showWeekly: true,
  showModel: true,
  sessionLabel: '5-hour',
  weeklyLabel: 'Weekly',
  modelName: 'Fable',
  sessionPills: 5,
  weeklyPills: 5,
  modelPills: 5,
  goldStart: '#d9a400',
  goldEnd: '#6e4700',
  labelColor: '#805500',
  valueColor: '#b88400',
  dividerColor: '#1b1b1b',
  trackColor: '#8b949e',
  showResetTime: true,
  pulse: true,
  pulseSeconds: 1.6,
  refreshSeconds: 30,
  columnPixels: 8,
  islands: true,
  gapColor: '#191919',
  islandGap: 8,
  bandHeight: 40,
  islandHeight: 20,
  bandPadding: 8,
  bounce: true,
  shimmer: true,
  colorMode: 'auto',
  islandColor: '',
}
type Config = typeof DEFAULTS

const LIGHT = {
  gapColor: '#ffffff',
  valueColor: '#8a6200',
  dividerColor: '#d4d4d4',
} satisfies Partial<Config>
const LIGHT_ISLAND = '#f3f3f3'
const EVEN_VALUE = '#a27500'
type Switching = keyof typeof LIGHT
type LightColors = Partial<Record<Switching, string>>

let cfg: Config = DEFAULTS
let light: LightColors = {}

function readConfig(options: PluginOptions): Config {
  const out: Record<string, unknown> = { ...DEFAULTS }
  for (const [k, d] of Object.entries(DEFAULTS)) {
    const v = options[k]
    if (typeof d === 'number' && typeof v === 'number' && Number.isFinite(v)) out[k] = v
    else if (typeof d === 'number' && typeof v === 'string' && v.trim() !== '' && Number.isFinite(Number(v))) out[k] = Number(v)
    else if (typeof d === 'boolean' && typeof v === 'boolean') out[k] = v
    else if (typeof d === 'string' && typeof v === 'string' && v.trim() !== '') out[k] = v.trim()
  }
  const c = out as Config
  c.colorMode = c.colorMode === 'light' || c.colorMode === 'dark' ? c.colorMode : 'auto'
  if (c.colorMode === 'light') {
    for (const k of Object.keys(LIGHT) as Switching[]) {
      if (c[k] === DEFAULTS[k]) c[k] = LIGHT[k]
    }
    if (c.islandColor === '') c.islandColor = LIGHT_ISLAND
  }
  const pills = (n: number) => Math.max(1, Math.min(14, Math.round(n)))
  return { ...c, sessionPills: pills(c.sessionPills), weeklyPills: pills(c.weeklyPills), modelPills: pills(c.modelPills) }
}

function lightColors(c: Config): LightColors {
  const out: LightColors = {}
  if (c.colorMode !== 'auto') return out
  for (const k of Object.keys(LIGHT) as Switching[]) {
    if (c[k] === DEFAULTS[k]) out[k] = LIGHT[k]
  }
  return out
}

const LIGHT_CLASS = { gapColor: 'lg', valueColor: 'lv' } as const
const fillOf = (k: keyof typeof LIGHT_CLASS) =>
  light[k] === undefined ? `fill="${cfg[k]}"` : `fill="${cfg[k]}" class="${LIGHT_CLASS[k]}"`
function lightCss(): string {
  const rules = (Object.keys(LIGHT_CLASS) as Array<keyof typeof LIGHT_CLASS>)
    .filter(k => light[k] !== undefined)
    .map(k => `.${LIGHT_CLASS[k]}{fill:${light[k]}}`)
    .join('')
  return rules === '' ? '' : `<style>@media (prefers-color-scheme: light){${rules}}</style>`
}
const valueText = () => light.valueColor === undefined ? cfg.valueColor : EVEN_VALUE

const hex2rgb = (h: string): [number, number, number] | null => {
  const m = /^#?([0-9a-f]{6})$/i.exec(h)
  if (!m) return null
  const n = parseInt(m[1]!, 16)
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255]
}

/** `n` colors from goldStart to goldEnd. */
function ramp(n: number): string[] {
  const a = hex2rgb(cfg.goldStart) ?? hex2rgb(DEFAULTS.goldStart)!
  const b = hex2rgb(cfg.goldEnd) ?? hex2rgb(DEFAULTS.goldEnd)!
  return Array.from({ length: n }, (_, i) => {
    const k = n === 1 ? 0 : i / (n - 1)
    return '#' + [0, 1, 2].map(j => Math.round(a[j]! + (b[j]! - a[j]!) * k).toString(16).padStart(2, '0')).join('')
  })
}

/** Finds Fable's own weekly limit in the usage endpoint's answer, whichever shape it has. */
function findFable(body: unknown): Omit<ModelReading, 'at'> | null {
  if (typeof body !== 'object' || body === null) return null
  const b = body as Record<string, unknown>
  const pick = (name: unknown, pct: unknown, resets: unknown) =>
    typeof name === 'string' && name.toLowerCase().includes(cfg.modelName.toLowerCase()) && typeof pct === 'number'
      ? { name, percentUsed: Math.round(pct * 10) / 10, resetsAt: typeof resets === 'string' ? resets : null }
      : null
  for (const m of Array.isArray(b.model_scoped) ? b.model_scoped : []) {
    const r = m as Record<string, unknown>
    const hit = pick(r.display_name, r.utilization, r.resets_at)
    if (hit) return hit
  }
  for (const m of Array.isArray(b.limits) ? b.limits : []) {
    const r = m as { scope?: { model?: { display_name?: unknown } }; percent?: unknown; resets_at?: unknown }
    const hit = pick(r.scope?.model?.display_name, r.percent, r.resets_at)
    if (hit) return hit
  }
  for (const [k, v] of Object.entries(b)) {
    if (k === `seven_day_${cfg.modelName.toLowerCase()}` && v && typeof v === 'object') {
      const r = v as Record<string, unknown>
      const hit = pick(cfg.modelName, r.utilization, r.resets_at)
      if (hit) return hit
    }
  }
  return null
}

let nextLocal = -Infinity
let backoffMs = 0
let pollingSince: number | null = null
let timer: { cancel: () => void } | null = null
let shineAt = -Infinity
const RECENT_MESSAGES = 50

const periodMs = () => Math.max(15, cfg.refreshSeconds) * 1000

function findWindow(body: unknown, key: 'five_hour' | 'seven_day'): Pick<Reading, 'percentUsed' | 'resetsAt'> | null {
  if (typeof body !== 'object' || body === null) return null
  const w = (body as Record<string, unknown>)[key]
  if (typeof w !== 'object' || w === null) return null
  const r = w as Record<string, unknown>
  if (typeof r.utilization !== 'number' || !Number.isFinite(r.utilization)) return null
  return { percentUsed: Math.round(r.utilization), resetsAt: typeof r.resets_at === 'string' ? r.resets_at : null }
}

const due = (r: { at: number; isStale?: boolean } | null, now: number) =>
  r === null || r.isStale === true || now - r.at >= periodMs()

async function wanted($: EngineInterface, now: number) {
  const five = await read($, session)
  const week = await read($, reading)
  const noWeeklyPlan = week === null && five !== null && !five.isStale
  return {
    five: cfg.showSession && due(five, now),
    week: cfg.showWeekly && !noWeeklyPlan && due(week, now),
    model: cfg.showModel && due(await read($, fable), now),
  }
}

function isModelReading(v: unknown): v is ModelReading {
  if (typeof v !== 'object' || v === null) return false
  const r = v as Record<string, unknown>
  return typeof r.name === 'string' && typeof r.percentUsed === 'number' && typeof r.at === 'number'
}

async function adopt($: EngineInterface, now: number): Promise<void> {
  const recent = (at: number) => now - at < 2 * periodMs()
  const newer = (s: Reading, cur: Reading | null) => cur === null || cur.isStale || cur.at < s.at
  const w = await $.store.get(STORE_KEY)
  if (isReading(w) && !w.isStale && recent(w.at) && newer(w, await read($, reading))) {
    await update($, reading, () => ({ ...w, isStale: false }))
  }
  const f5 = await $.store.get(FIVE_KEY)
  if (isReading(f5) && !f5.isStale && recent(f5.at) && newer(f5, await read($, session))) {
    await update($, session, () => ({ ...f5, isStale: false }))
  }
  if (!cfg.showModel) return
  const f = await $.store.get(FABLE_KEY)
  if (!isModelReading(f) || !recent(f.at)) return
  const cur = await read($, fable)
  if (cur === null || cur.at < f.at) await update($, fable, () => f)
}

async function fetchUsage($: EngineInterface, start: number): Promise<{ ok: boolean; retryAfterMs: number }> {
  try {
    const auth = await $.session.authorize()
    if (!auth) return { ok: true, retryAfterMs: 0 }
    const res = await $.http.fetch(USAGE_URL, {
      auth: auth.handle,
      headers: { 'anthropic-beta': 'oauth-2025-04-20' },
    })
    if (!res.ok) {
      const ra = Number(Object.entries(res.headers).find(([k]) => k.toLowerCase() === 'retry-after')?.[1])
      return { ok: false, retryAfterMs: Number.isFinite(ra) && ra > 0 ? ra * 1000 : 0 }
    }
    const body: unknown = JSON.parse(res.text)
    const week = findWindow(body, 'seven_day')
    if (week !== null && due(await read($, reading), start)) {
      const fresh: Reading = { ...week, at: start, isStale: false }
      await update($, reading, () => fresh)
      await $.store.set(STORE_KEY, fresh)
    }
    const five = findWindow(body, 'five_hour')
    if (five !== null && due(await read($, session), start)) {
      const fresh: Reading = { ...five, at: start, isStale: false }
      await update($, session, () => fresh)
      await $.store.set(FIVE_KEY, fresh)
    }
    if (!cfg.showModel) return { ok: true, retryAfterMs: 0 }
    const hit = findFable(body)
    if (!hit) {
      await update($, fable, () => null)
      await $.store.set(FABLE_KEY, null)
      return { ok: true, retryAfterMs: 0 }
    }
    const next: ModelReading = { ...hit, at: start }
    await update($, fable, () => next)
    await $.store.set(FABLE_KEY, next)
    return { ok: true, retryAfterMs: 0 }
  } catch {
    return { ok: false, retryAfterMs: 0 }
  }
}

async function refresh($: EngineInterface): Promise<void> {
  const now = await $.clock.now()
  if (pollingSince !== null && now - pollingSince < HUNG_MS) return
  pollingSince = now
  try {
    await adopt($, now)
    const want = await wanted($, now)
    if (!want.five && !want.week && !want.model) return
    if (now < nextLocal) return
    const shared = await $.store.get(POLL_KEY)
    if (typeof shared === 'number' && now < shared) return
    nextLocal = now + periodMs()
    await $.store.set(POLL_KEY, nextLocal)
    const result = await fetchUsage($, now)
    if (result.ok) {
      backoffMs = 0
      return
    }
    backoffMs = Math.min(BACKOFF_MAX_MS, Math.max(BACKOFF_MIN_MS, backoffMs * 2))
    nextLocal = now + Math.max(backoffMs, result.retryAfterMs)
    await $.store.set(POLL_KEY, nextLocal)
  } catch {
    return
  } finally {
    if (pollingSince === now) pollingSince = null
  }
}

async function onTick($: EngineInterface): Promise<void> {
  shineAt = await $.clock.now()
  await update($, tick, n => (n ?? 0) + 1)
  await refresh($)
}

const PILL_MAX = 22
const PILL_MIN = 10
const PILL_H = 10
const BAR_H = 14
const BAR_PAD = 3
const pillGap = (pw: number) => (pw >= 16 ? 4 : 3)
const barW = (n: number, pw = PILL_MAX) => n * pw + (n - 1) * pillGap(pw) + BAR_PAD * 2

/** A one-shot squish-and-bounce, staggered by `i`, for when a shape changes. */
const popAnim = (i: number) =>
  `<animateTransform attributeName="transform" type="scale" values="1 1;0.55 0.7;1.14 1.12;0.97 0.98;1 1" keyTimes="0;0.25;0.6;0.82;1" dur="0.5s" begin="${(i * 0.045).toFixed(3)}s" calcMode="spline" keySplines="0.3 0 0.7 1;0.3 0 0.5 1;0.3 0 0.7 1;0.3 0 0.7 1"/>`

/** A row of rounded pills, each `pw` wide (at PILL_MIN they are round beads);
 * the fill runs through them in golds. While a turn runs, a swell travels
 * left to right. `pop` adds the one-shot bounce. */
function days(percent: number, isWorking: boolean, isStale: boolean, N = 5, pw = PILL_MAX, pop = false): string {
  const gap = pillGap(pw)
  const W = barW(N, pw)
  const golds = ramp(N)
  const filled = (Math.max(0, Math.min(100, percent)) / 100) * N
  const op = isStale ? 0.45 : 1
  const DUR = Math.max(0.3, cfg.pulseSeconds)
  const delay = pop ? 0.6 : 0
  const swell = (i: number) =>
    isWorking && cfg.pulse
      ? `<animateTransform attributeName="transform" type="scale" values="1 1;${(1 + 4 / pw).toFixed(3)} 1;1 1;1 1" keyTimes="0;0.12;0.26;1" dur="${DUR}s" begin="${(delay + i * 0.12).toFixed(2)}s" repeatCount="indefinite"/>`
      : ''
  const x0 = -pw / 2, y0 = -PILL_H / 2
  let out = ''
  for (let i = 0; i < N; i++) {
    const cx = BAR_PAD + i * (pw + gap) + pw / 2
    const f = Math.max(0, Math.min(1, filled - i))
    const fill = f > 0
      ? `<rect x="${x0}" y="${y0}" width="${(f * pw).toFixed(2)}" height="${PILL_H}" fill="${golds[i]}" opacity="${op}" clip-path="url(#p)"/>`
      : ''
    out += `<g transform="translate(${cx} ${BAR_H / 2})"><g>${pop ? popAnim(i) : ''}<g>${swell(i)}<rect x="${x0}" y="${y0}" width="${pw}" height="${PILL_H}" rx="${PILL_H / 2}" fill="${cfg.trackColor}" opacity="0.22"/>${fill}</g></g></g>`
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${BAR_H}" viewBox="0 0 ${W} ${BAR_H}"><defs><clipPath id="p"><rect x="${x0}" y="${y0}" width="${pw}" height="${PILL_H}" rx="${PILL_H / 2}"/></clipPath></defs>${out}</svg>`
}

/** A bar rolled up into a ring: the arc is the share used. `pop` draws the
 * arc in from nothing with a bounce; a running turn makes the ring breathe. */
function ring(percent: number, isWorking: boolean, isStale: boolean, pop = false): string {
  const r = 5, c = 2 * Math.PI * r
  const p = Math.max(0, Math.min(100, percent)) / 100
  const golds = ramp(5)
  const color = golds[Math.min(4, Math.floor(p * 5))]
  const len = (p * c).toFixed(2)
  const DUR = Math.max(0.3, cfg.pulseSeconds)
  const roll = pop ? `<animate attributeName="stroke-dasharray" values="0 ${c.toFixed(2)};${len} ${c.toFixed(2)}" dur="0.55s" calcMode="spline" keySplines="0.2 0.7 0.3 1"/>` : ''
  const breathe = isWorking && cfg.pulse
    ? `<animateTransform attributeName="transform" type="scale" values="1;1.16;1;1" keyTimes="0;0.2;0.45;1" dur="${DUR}s" begin="${pop ? 0.6 : 0}s" repeatCount="indefinite"/>`
    : ''
  const arc = p > 0
    ? `<circle r="${r}" fill="none" stroke="${color}" stroke-width="2.6" stroke-linecap="round" stroke-dasharray="${len} ${c.toFixed(2)}" transform="rotate(-90)" opacity="${isStale ? 0.45 : 1}">${roll}</circle>`
    : ''
  return `<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 16 16"><g transform="translate(8 8)"><g>${pop ? popAnim(0) : ''}<g>${breathe}<circle r="${r}" fill="none" stroke="${cfg.trackColor}" stroke-opacity="0.3" stroke-width="2.6"/>${arc}</g></g></g></svg>`
}

type BarShape = { mode: 'pills'; pw: number } | { mode: 'ring' } | { mode: 'none' }
type Shape = { side: BarShape; lead: BarShape; hasReset: boolean; hasLabel: boolean; hasDividers: boolean; pad: number }
type BarSize = [label: number, pct: number, pills: number]
type Sizes = { cols: number; spinner: number; lead: BarSize; sides: BarSize[]; reset: number }

/** How many columns a shape needs. Text counts a column a character; a
 * drawing its pixels over `columnPixels`. */
function shapeCols(sh: Shape, z: Sizes): number {
  const px = (n: number) => n / Math.max(4, cfg.columnPixels)
  const bar = (b: BarShape, [label, pct, pills]: BarSize, withLabel = true) =>
    b.mode === 'none' ? 0
    : b.mode === 'ring' ? px(16) + 1 + (withLabel ? label + 1 : 0) + pct
    : label + 1 + px(barW(pills, b.pw)) + 1 + pct
  const bars = [
    ...z.sides.map(s => bar(sh.side, s)),
    bar(sh.lead, z.lead, sh.hasLabel) + (sh.hasReset && z.reset ? 1 + z.reset : 0),
  ].filter(n => n > 0)
  // With a bar beside it, the background-task island is a ring of fixed size.
  const isRing = cfg.islands && z.spinner > 0 && bars.length > 0
  const parts = z.spinner > 0 ? [isRing ? px(ringBox()) : z.spinner, ...bars] : bars
  const between = sh.hasDividers ? 3 : 2
  // Islands: two columns of padding each side, a column between, and the ends.
  // The ring has no padding, no end piece and no gap piece of its own.
  const around = !cfg.islands ? (parts.length - 1) * between
    : isRing ? bars.length * sh.pad * 2 + (bars.length - 1) + 4
    : parts.length * sh.pad * 2 + (parts.length - 1) + 6
  return parts.reduce((a, n) => a + n, 0) + around + 1
}

/** The richest shape that fits: side bars squish first, then roll up into
 * rings and step aside; the weekly bar then gives up its countdown,
 * squishes, and at the very last rolls up too. Pill widths are solved, so they shrink smoothly. */
function fit(z: Sizes): Shape {
  const pills = (pw: number): BarShape => ({ mode: 'pills', pw })
  const R: BarShape = { mode: 'ring' }, X: BarShape = { mode: 'none' }
  const full = pills(PILL_MAX)
  // Each rung only ever takes away, so nothing shrinks and then grows back.
  type Rung = Omit<Shape, 'pad'>
  const ladder: Array<(pw: number) => Rung> = [
    pw => ({ side: pills(pw), lead: full, hasReset: true, hasLabel: true, hasDividers: true }),
    () => ({ side: R, lead: full, hasReset: true, hasLabel: true, hasDividers: true }),
    () => ({ side: X, lead: full, hasReset: true, hasLabel: true, hasDividers: false }),
    pw => ({ side: X, lead: pills(pw), hasReset: false, hasLabel: true, hasDividers: false }),
  ]
  for (const step of ladder) {
    for (let pw = PILL_MAX; pw >= PILL_MIN; pw--) {
      // An island's inner padding gives way before its pills do.
      for (const pad of [2, 1]) {
        const sh = { ...step(pw), pad }
        if (shapeCols(sh, z) <= z.cols) return sh
      }
    }
  }
  const small: Shape = { side: X, lead: R, hasReset: false, hasLabel: true, hasDividers: false, pad: 1 }
  return shapeCols(small, z) <= z.cols ? small : { ...small, hasLabel: false }
}

// --- Islands: the band's own panel shows through as separate rounded islands;
// the gaps between them are painted in the page's color, over the panel.
const COVER = 4
const coverH = () => cfg.bandHeight + COVER * 2

/** The islands' height: `islandHeight`, no more than the band's own. */
const islandH = () => Math.max(12, Math.min(cfg.bandHeight, cfg.islandHeight))

/** Where the islands sit down a cover piece: centered in the band, `r` the
 * radius of their round ends. */
function zone(): { r: number; top: number; bot: number } {
  const hi = islandH(), top = COVER + (cfg.bandHeight - hi) / 2
  return { r: hi / 2, top, bot: top + hi }
}

/** The band above and below the islands, painted in the page's color: one
 * tile `w` wide of a run laid across the whole band. */
function trimSvg(w: number): string {
  const { top, bot } = zone(), h = coverH(), mid = h / 2
  const edges = cfg.islandColor === '' || top >= mid - CONTENT_HALF ? ''
    : `<path fill="${cfg.islandColor}" d="M0 ${top}H${w}V${mid - CONTENT_HALF}H0Z M0 ${mid + CONTENT_HALF}H${w}V${bot}H0Z"/>`
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">${lightCss()}${edges}<path ${fillOf('gapColor')} d="M0 0H${w}V${top}H0Z M0 ${bot}H${w}V${h}H0Z"/></svg>`
}
const CONTENT_HALF = 8
const TRIM_W = 600, TRIM_TILES = 4

const SHINE_S = 1.5
const SHINE_W = 44
const SHINE_OPACITY = 0.8
const SHINE_REST = -9999

type SheenPath = { from: number; to: number; tiles: number; seconds: number }

function sheenPath(bandPx: number): SheenPath {
  const light = SHINE_W + Math.round(coverH() * 0.35)
  const reach = Math.round(bandPx * 0.12) + 40
  const span = bandPx + 2 * reach + light
  const tiles = Math.max(TRIM_TILES, Math.ceil((span + light) / TRIM_W))
  const mid = (tiles * TRIM_W) / 2
  return {
    from: mid - bandPx / 2 - reach - light,
    to: mid + bandPx / 2 + reach,
    tiles,
    seconds: (SHINE_S * span) / (bandPx + light),
  }
}

function sheenTiles(begin: number, token: number, path: SheenPath): string[] {
  const h = coverH()
  const lean = Math.round(h * 0.35)
  const base = hex2rgb(cfg.goldStart) ?? hex2rgb(DEFAULTS.goldStart)!
  const tint = (k: number) => '#' + base.map(v => Math.round(v + (255 - v) * k).toString(16).padStart(2, '0')).join('')
  const rich = tint(0.2)
  const core = tint(0.55)
  const stop = (offset: number, color: string, k: number) =>
    `<stop offset="${offset}" stop-color="${color}" stop-opacity="${+(k * SHINE_OPACITY).toFixed(2)}"/>`
  const grad =
    `<linearGradient id="g${token}" x1="0" y1="0" x2="1" y2="0">` +
    stop(0, rich, 0) + stop(0.3, rich, 0.6) + stop(0.5, core, 1) + stop(0.7, rich, 0.6) + stop(1, rich, 0) +
    `</linearGradient>`
  return Array.from({ length: path.tiles }, (_, k) => {
    const a = path.from - k * TRIM_W
    const b = path.to - k * TRIM_W
    return `<svg xmlns="http://www.w3.org/2000/svg" width="${TRIM_W}" height="${h}" viewBox="0 0 ${TRIM_W} ${h}"><defs>${grad}</defs><g transform="translate(${SHINE_REST} 0)">` +
      `<animateTransform attributeName="transform" type="translate" values="${a} 0;${b} 0" dur="${path.seconds.toFixed(2)}s" begin="${begin.toFixed(2)}s" fill="remove"/>` +
      `<path d="M${lean} 0H${lean + SHINE_W}L${SHINE_W} ${h}H0Z" fill="url(#g${token})"/></g></svg>`
  })
}

/** The gap between two islands, with both neighbours' round ends cut out. */
function cutSvg(): { source: string; width: number } {
  const { r, top, bot } = zone()
  const g = Math.max(2, cfg.islandGap), w = 2 * r + g, h = coverH()
  const d = `M0 0H${w}V${h}H0Z M0 ${top}A${r} ${r} 0 0 1 0 ${bot}Z M${w} ${top}A${r} ${r} 0 0 0 ${w} ${bot}Z`
  return { width: w, source: `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">${lightCss()}<path fill-rule="evenodd" ${fillOf('gapColor')} d="${d}"/></svg>` }
}

/** The band's own end, rounded into an island's end: it covers the panel's
 * padding and corner, and leaves a half-circle of the panel showing. */
function endSvg(side: 'left' | 'right'): { source: string; width: number } {
  const { r, top, bot } = zone()
  const pad = cfg.bandPadding, cell = Math.max(4, cfg.columnPixels), h = coverH()
  const half = Math.max(cell / 2 + pad + COVER, r - pad - cell / 2)
  const w = half * 2
  const cx = half - cell / 2 - pad + r
  const d = `M0 0H${w}V${h}H0Z M${cx} ${top}A${r} ${r} 0 0 0 ${cx} ${bot}H${w}V${top}Z`
  const flip = side === 'right' ? ` transform="translate(${w} 0) scale(-1 1)"` : ''
  const tip = cfg.islandColor === '' ? '' : `<rect${flip} x="0" y="${top}" width="${half + cell / 2}" height="${bot - top}" fill="${cfg.islandColor}"/>`
  return { width: w, source: `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">${lightCss()}${tip}<path${flip} fill-rule="evenodd" ${fillOf('gapColor')} d="${d}"/></svg>` }
}

/** The ring island's width in the flow: the island less the band's padding,
 * which the island reaches across to the band's edge. */
const ringBox = () => Math.max(8, islandH() - cfg.bandPadding)

/** Mixes a hex color toward white by `k` (0 to 1). */
function tint(color: string, k: number): string {
  const c = hex2rgb(color) ?? hex2rgb(DEFAULTS.goldStart)!
  return '#' + c.map(v => Math.round(v + (255 - v) * k).toString(16).padStart(2, '0')).join('')
}

/** The background-task island: the island itself is the ring, with the count
 * in its middle. Its rim sits still and faint while nothing runs; while
 * something does, the rim breathes and a bright comet runs around it.
 *
 * Drawn out of the flow, centered on a spacer `box` pixels wide, it also
 * covers the band's left end and the gap to the next island, whose round end
 * it cuts. */
function ringIsland(bg: number): { source: string; width: number; box: number } {
  const { r, top, bot } = zone()
  const P = cfg.bandPadding, g = Math.max(2, cfg.islandGap), h = coverH(), mid = h / 2
  const box = ringBox()
  const m = Math.max(P + COVER, g + r)
  const w = box + 2 * m
  const xL = m - P, xR = m + box, cx = (xL + xR) / 2
  const x0 = xL - COVER, x1 = xR + g + r
  const hole = `M${xL + r} ${top}H${xR - r}A${r} ${r} 0 0 1 ${xR - r} ${bot}H${xL + r}A${r} ${r} 0 0 1 ${xL + r} ${top}Z`
  const next = `M${x1} ${top}A${r} ${r} 0 0 0 ${x1} ${bot}Z`
  const body = cfg.islandColor === '' ? '' : `<rect x="${xL}" y="${top}" width="${xR - xL}" height="${bot - top}" rx="${r}" fill="${cfg.islandColor}"/>`
  const cover = `${body}<path fill-rule="evenodd" ${fillOf('gapColor')} d="M${x0} 0H${x1}V${h}H${x0}Z ${hole} ${next}"/>`

  // A thin island gets a thinner rim, a softer glow and smaller digits.
  const SW = r >= 16 ? 2.5 : 2
  const rim = (attrs: string, inner = '') =>
    `<rect x="${xL + SW / 2}" y="${top + SW / 2}" width="${xR - xL - SW}" height="${2 * r - SW}" rx="${r - SW / 2}" fill="none" pathLength="100" ${attrs}>${inner}</rect>`
  // A dash `len` long whose leading end runs once around the rim.
  const run = (len: number) =>
    `<animate attributeName="stroke-dashoffset" values="${len};${len - 100}" dur="1.5s" repeatCount="indefinite"/>`
  const dash = (len: number) => `stroke-dasharray="${len} ${100 - len}" stroke-dashoffset="${len}"`
  const gold = cfg.goldStart
  const rings = bg === 0
    ? rim(`stroke="${cfg.labelColor}" stroke-opacity="0.35" stroke-width="${SW}"`)
    : rim(
        `stroke="${cfg.labelColor}" stroke-opacity="0.4" stroke-width="${SW}"`,
        `<animate attributeName="stroke-opacity" values="0.3;0.7;0.3" dur="1.8s" repeatCount="indefinite"/>`,
      ) +
      rim(`stroke="${gold}" stroke-opacity="0.55" stroke-width="${SW + (r >= 16 ? 3 : 2)}" stroke-linecap="round" filter="url(#glow)" ${dash(16)}`, run(16)) +
      rim(`stroke="${gold}" stroke-opacity="0.3" stroke-width="${SW}" stroke-linecap="round" ${dash(44)}`, run(44)) +
      rim(`stroke="${gold}" stroke-opacity="0.6" stroke-width="${SW}" stroke-linecap="round" ${dash(30)}`, run(30)) +
      rim(`stroke="${gold}" stroke-width="${SW}" stroke-linecap="round" ${dash(16)}`, run(16)) +
      rim(`stroke="${tint(gold, 0.6)}" stroke-width="${SW}" stroke-linecap="round" ${dash(4)}`, run(4))

  const label = bg > 99 ? '99+' : `${bg}`
  const inner = 2 * r - 2 * SW - 2
  const size = +(label.length >= 3 ? Math.min(10.5, inner * 0.52) : label.length === 2 ? Math.min(13, inner * 0.68) : Math.min(14, inner * 0.8)).toFixed(1)
  const count = `<text x="${cx}" y="${mid}" dy="0.36em" text-anchor="middle" font-family="-apple-system, BlinkMacSystemFont, 'Segoe UI', system-ui, sans-serif" font-size="${size}" font-weight="600" ${fillOf('valueColor')}${bg === 0 ? ' opacity="0.5"' : ''}>${label}</text>`
  const defs = bg === 0 ? '' : `<defs><filter id="glow" x="-30%" y="-30%" width="160%" height="160%"><feGaussianBlur stdDeviation="${r >= 16 ? 1.8 : 1.2}"/></filter></defs>`
  return {
    box,
    width: w,
    source: `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">${lightCss()}${defs}${cover}${rings}${count}</svg>`,
  }
}

/** The last shape drawn per bar, to bounce only when one changes. */
const lastShape: Record<string, { key: string; at: number } | undefined> = {}
const POP_MS = 700

function changed(id: string, b: BarShape, now: number): boolean {
  const key = b.mode === 'pills' ? `pills:${b.pw}` : b.mode
  const prev = lastShape[id]
  if (prev === undefined) {
    lastShape[id] = { key, at: -Infinity }
    return false
  }
  if (prev.key !== key) lastShape[id] = { key, at: now }
  return cfg.bounce && now - lastShape[id]!.at < POP_MS
}

/** A see-through drawing, to hold a width in pixels in the flow. It has a
 * shape in it and is given an `alt`: the app drew a wholly empty one with no
 * `alt` at no width at all. */
const blank = (w: number, h: number) => `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}"><rect width="${w}" height="${h}" fill="#000000" fill-opacity="0"/></svg>`

/** The same ring, still and faint, while nothing runs: it keeps the space. */
const spinnerIdle = () => `<svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 14 14"><circle cx="7" cy="7" r="5.5" fill="none" stroke="${cfg.labelColor}" stroke-opacity="0.35" stroke-width="2"/></svg>`

/** A small gold arc that spins. */
const spinner = () => `<svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 14 14"><circle cx="7" cy="7" r="5.5" fill="none" stroke="${cfg.labelColor}" stroke-opacity="0.35" stroke-width="2"/><path d="M7 1.5 A5.5 5.5 0 0 1 12.5 7" fill="none" stroke="${cfg.goldStart}" stroke-width="2" stroke-linecap="round"><animateTransform attributeName="transform" type="rotate" from="0 7 7" to="360 7 7" dur="0.9s" repeatCount="indefinite"/></path></svg>`

function isReading(value: unknown): value is Reading {
  if (typeof value !== 'object' || value === null) return false
  const r = value as Record<string, unknown>
  return (
    typeof r.percentUsed === 'number' &&
    typeof r.at === 'number' &&
    (r.resetsAt === null || typeof r.resetsAt === 'string')
  )
}

/** Saves the `seven_day` window, if the limits have one. */
async function record(
  $: EngineInterface,
  limits: readonly SessionRateLimit[],
): Promise<boolean> {
  const five = limits.find(l => l.kind === 'five_hour')
  if (five) {
    const at = await $.clock.now()
    const fresh: Reading = { percentUsed: five.percentUsed, resetsAt: five.resetsAt ?? null, at, isStale: false }
    await update($, session, () => fresh)
    await $.store.set(FIVE_KEY, fresh)
  }
  const weekly = limits.find(l => l.kind === 'seven_day')
  if (!weekly) {
    if (noWeekly(limits) && (await read($, reading))?.isStale) {
      await update($, reading, () => null)
      await $.store.set(STORE_KEY, null)
    }
    return false
  }

  const next: Reading = {
    percentUsed: weekly.percentUsed,
    resetsAt: weekly.resetsAt ?? null,
    at: await $.clock.now(),
    isStale: false,
  }
  await update($, reading, () => next)
  await $.store.set(STORE_KEY, next)
  return true
}

function span(ms: number): string {
  const minutes = Math.max(0, Math.round(ms / 60_000))
  const days = Math.floor(minutes / 1440)
  const hours = Math.floor((minutes % 1440) / 60)
  if (days > 0) return `${days}d ${hours}h`
  if (hours > 0) return `${hours}h ${minutes % 60}m`
  return `${minutes}m`
}




const STALE_MS = 6 * 60 * 60 * 1000

async function setTasks($: EngineInterface, fn: (list: BgTask[]) => BgTask[]): Promise<void> {
  const now = await $.clock.now()
  let count = 0
  await update($, tasks, list => {
    const next = fn(list ?? []).filter(t => now - t.at < STALE_MS)
    count = next.length
    return next
  })
  await update($, background, () => count)
}

/** Drops the tasks a task-notification text names as finished. */
async function clearFinished($: EngineInterface, text: string): Promise<void> {
  if (!text.includes('task-notification')) return
  const ids = new Set<string>()
  for (const m of text.matchAll(/<(?:task-id|tool-use-id)>([^<]+)</g)) ids.add(m[1]!)
  if (ids.size === 0) return
  await setTasks($, list =>
    list.filter(t => !(t.taskId && ids.has(t.taskId)) && !(t.toolUseId && ids.has(t.toolUseId))),
  )
}

export const register: Register = (on, options) => {
  cfg = readConfig(options)
  light = lightColors(cfg)

  on('session.start', async ($, e, next) => {
    const result = await next(e)
    const now = await $.clock.now()
    if ((await read($, fable)) === null) {
      const kept = await $.store.get(FABLE_KEY)
      if (kept && typeof kept === 'object' && typeof (kept as ModelReading).percentUsed === 'number') {
        const k = kept as ModelReading
        if (!expired(k.resetsAt ?? null, typeof k.at === 'number' ? k.at : 0, now)) {
          await update($, fable, () => k)
        }
      }
    }
    const { rateLimits } = await $.session.usage()
    const hasWeekly = await record($, rateLimits)
    if (!rateLimits.some(l => l.kind === 'five_hour') && (await read($, session)) === null) {
      const kept = await $.store.get(FIVE_KEY)
      if (isReading(kept) && !expired(kept.resetsAt, kept.at, now, FIVE_HOURS_MS)) {
        await update($, session, () => ({ ...kept, isStale: true }))
      }
    }
    timer?.cancel()
    shineAt = -Infinity
    timer = $.clock.every(periodMs(), () => void onTick($))
    void refresh($)
    if (hasWeekly) return result
    if (noWeekly(rateLimits)) {
      await $.store.set(STORE_KEY, null)
      return result
    }

    // No reading yet this session: show the last one, marked as old,
    // unless its week has already reset.
    if ((await read($, reading)) !== null) return result
    const stored = await $.store.get(STORE_KEY)
    if (!isReading(stored)) return result
    if (!expired(stored.resetsAt, stored.at, now)) {
      await update($, reading, () => ({ ...stored, isStale: true }))
    }
    return result
  })

  // Background work, tracked from the calls that start it and the
  // notifications that end it.
  on('tool.call', async ($, e, next) => {
    const input = e as unknown as { run_in_background?: boolean; task_id?: string; shell_id?: string }
    const starts =
      e.tool === 'Monitor' ||
      ((e.tool === 'Bash' || e.tool === 'Agent') && input.run_in_background === true)
    const result = await next(e)
    try {
      if (starts) {
        const text = JSON.stringify(result)
        const id = /(?:with ID|agentId|task_id|taskId)["\\:\s]*["']?([A-Za-z0-9_-]{5,})/.exec(text)?.[1] ?? null
        const at = await $.clock.now()
        await setTasks($, list => [...list, { toolUseId: e.tool_use_id ?? null, taskId: id, at }])
      } else if (e.tool === 'TaskStop') {
        const id = input.task_id ?? input.shell_id
        if (id) await setTasks($, list => list.filter(t => t.taskId !== id))
      }
    } catch {
      // Never get in the way of the call itself.
    }
    return result
  })

  // A finished task's notice reaches the session as a queued prompt too.
  on('prompt.submit', async ($, e, next) => {
    try {
      await clearFinished($, e.text)
    } catch {
      // ignore
    }
    return next(e)
  })

  on('session.append', async ($, e, next) => {
    try {
      await clearFinished($, JSON.stringify(e.message))
    } catch {
      // ignore
    }
    return next(e)
  })

  on('turn.complete', async ($, e, next) => {
    if (e.agentId === undefined) {
      try {
        const all = await $.session.messages()
        if (!('deny' in all)) await clearFinished($, JSON.stringify(all.slice(-RECENT_MESSAGES)))
      } catch {
        // ignore
      }
    }
    void refresh($)
    await update($, measured, () => true)
    return next(e)
  })

  on('session.measure', async ($, e, next) => {
    await record($, e.rateLimits)
    return next(e)
  })

  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    if (e.props.hasSurvey) return next(e)

    const { Box, Text } = $.ui.resolve(e)
    const r = cfg.showWeekly ? await read($, reading) : null
    const f = cfg.showModel ? await read($, fable) : null
    const five = cfg.showSession ? await read($, session) : null
    const bg = await read($, background)
    const t = await read($, tick)

    type Lead = { id: 'weekly' | 'session' | 'model'; label: string; used: number; resetsAt: string | null; ms: number; period: string; staleAt: number | null }
    const lead: Lead | null =
      r ? { id: 'weekly', label: cfg.weeklyLabel, used: r.percentUsed, resetsAt: r.resetsAt, ms: WEEK_MS, period: 'week', staleAt: r.isStale ? r.at : null }
      : five ? { id: 'session', label: cfg.sessionLabel, used: five.percentUsed, resetsAt: five.resetsAt, ms: FIVE_HOURS_MS, period: '5 hours', staleAt: five.isStale ? five.at : null }
      : f ? { id: 'model', label: f.name, used: f.percentUsed, resetsAt: f.resetsAt, ms: WEEK_MS, period: 'week', staleAt: null }
      : null

    if (lead === null) {
      const hidden = (await read($, reading)) !== null || (await read($, session)) !== null || (await read($, fable)) !== null
      const done = await read($, measured)
      return (
        <Box>
          <Text dimColor wrap="truncate-end">
            {hidden
              ? 'Usage limits: the bars for this plan are turned off in settings'
              : done
                ? 'Usage limits: none reported for this sign-in'
                : 'Usage limits: no reading yet, they show after your next message'}
          </Text>
        </Box>
      )
    }

    const now = await $.clock.now()
    const used = lead.used
    const resetsAt = lead.resetsAt === null ? null : Date.parse(lead.resetsAt)
    const left = resetsAt === null || !(resetsAt > now) ? null : resetsAt - now
    const gone =
      left === null
        ? null
        : Math.min(100, Math.max(0, Math.round(((lead.ms - left) / lead.ms) * 100)))

    const gauge: GaugeProps = {
      label: lead.label,
      period: lead.period,
      used,
      gone,
      pace:
        gone === null
          ? null
          : used > gone + PACE_SLACK
            ? 'ahead'
            : used < gone - PACE_SLACK
              ? 'under'
              : 'on',
      resetIn: left === null ? null : span(left),
      staleFor: lead.staleAt === null ? null : span(now - lead.staleAt),
      isWorking: e.props.isWorking,
      width: Math.max(12, Math.min(28, e.props.bodyColumns - 72)),
      shine: cfg.shimmer ? t : 0,
    }

    if (e.surface === 'desktop') {
      const { Svg } = $.ui.resolve(e)
      const stale = gauge.staleFor
      const working = e.props.isWorking
      const pct = (n: number) => `${n}%`
      const resetText = [
        gauge.resetIn !== null && cfg.showResetTime ? `↻ ${gauge.resetIn}` : '',
        stale !== null ? `(last seen ${stale} ago)` : '',
      ].filter(t => t !== '').join(' ')
      type Spec = { id: Lead['id']; label: string; value: number; pills: number; isOld: boolean }
      const specs = ([
        five ? { id: 'session', label: cfg.sessionLabel, value: five.percentUsed, pills: cfg.sessionPills, isOld: five.isStale } : null,
        r ? { id: 'weekly', label: cfg.weeklyLabel, value: r.percentUsed, pills: cfg.weeklyPills, isOld: r.isStale } : null,
        f ? { id: 'model', label: f.name, value: f.percentUsed, pills: cfg.modelPills, isOld: false } : null,
      ] as Array<Spec | null>).filter((s): s is Spec => s !== null)
      const size = (s: Spec): BarSize => [s.label.length, pct(s.value).length, s.pills]
      const sh = fit({
        cols: e.props.bodyColumns,
        spinner: cfg.showBackground ? 14 / Math.max(4, cfg.columnPixels) + 1 + `${bg}`.length : 0,
        lead: size(specs.find(s => s.id === lead.id)!),
        sides: specs.filter(s => s.id !== lead.id).map(size),
        reset: resetText.length,
      })
      const divider = !sh.hasDividers ? null
        : light.dividerColor === undefined ? <Text color={cfg.dividerColor}>│</Text>
        : <Text dimColor>│</Text>
      const ground = cfg.islandColor === '' ? {} : { backgroundColor: cfg.islandColor }

      const since = now - shineAt
      const sweep = sheenPath(e.props.bodyColumns * Math.max(4, cfg.columnPixels))
      const sheen = !cfg.shimmer || since < 0 || since >= sweep.seconds * 1000 ? null : (
        <Box position="absolute" top={-2} bottom={-2} left={-220} right={-220} flexDirection="row" justifyContent="center" alignItems="center">
          {sheenTiles(-since / 1000, t, sweep).map(source => (
            <Svg source={source} alt="shimmer" width={TRIM_W} height={coverH()} />
          ))}
        </Box>
      )
      const bar = (id: string, b: BarShape, label: string, value: number, pills: number, isOld: boolean, extra: string) => {
        if (b.mode === 'none') return null
        const pop = changed(id, b, now)
        const alt = `${value}% of the ${label} limit used`
        return (
          <Box flexDirection="row" gap={1} alignItems="center">
            {b.mode === 'ring' ? (
              <Svg source={ring(value, working, isOld, pop)} alt={alt} width={16} height={16} />
            ) : (
              <Text bold color={cfg.labelColor}>{label}</Text>
            )}
            {b.mode === 'ring' ? (
              id !== lead.id || sh.hasLabel ? <Text bold color={cfg.labelColor}>{label}</Text> : null
            ) : (
              <Svg source={days(value, working, isOld, pills, b.pw, pop)} alt={alt} width={barW(pills, b.pw)} height={BAR_H} />
            )}
            <Text bold color={valueText()} dimColor={isOld}>{pct(value)}</Text>
            {extra === '' ? null : <Text color={valueText()}>{extra}</Text>}
          </Box>
        )
      }

      const bars = specs
        .map(s => s.id === lead.id
          ? bar(s.id, sh.lead, s.label, s.value, s.pills, s.isOld, sh.hasReset ? resetText : '')
          : bar(s.id, sh.side, s.label, s.value, s.pills, s.isOld, ''))
        .filter(node => node !== null)

      const bgAlt = bg === 0 ? 'No background tasks running' : `${bg} background task${bg === 1 ? '' : 's'} running`
      const spinnerGroup = !cfg.showBackground ? null : (
        <Box flexDirection="row" gap={1} alignItems="center">
          <Svg
            source={bg === 0 ? spinnerIdle() : spinner()}
            alt={bgAlt}
            width={14}
            height={14}
          />
          <Text color={valueText()} dimColor={bg === 0}>{`${bg}`}</Text>
        </Box>
      )

      if (cfg.islands) {
        // Each group is an island; a piece drawn over the band's padding sits
        // between them and at both ends, out of the flow, centered on the row.
        // The app fits an image to the box that holds it, so the box reaches
        // past its one-cell slot far enough to hold the piece at full size:
        // `reach` columns each side, two rows above and below.
        const over = (piece: { source: string; width: number }) => {
          const reach = Math.ceil(piece.width / 2 / Math.max(4, cfg.columnPixels)) + 1
          return (
            <Box position="relative" width={1} flexShrink={0}>
              <Box
                position="absolute"
                top={-2}
                bottom={-2}
                left={-reach}
                right={-reach}
                justifyContent="center"
                alignItems="center"
              >
                <Svg source={piece.source} alt="gap" width={piece.width} height={coverH()} />
              </Box>
            </Box>
          )
        }
        // Beside a bar, the background-task island is itself the ring: one
        // piece drawn over a spacer, which also rounds off the band's left end
        // and cuts the gap to the first bar.
        const isRing = spinnerGroup !== null && bars.length > 0
        const ringNode = () => {
          const piece = ringIsland(bg)
          const reach = Math.ceil((piece.width - piece.box) / 2 / 6) + 1
          return (
            // `minWidth` keeps the ring near its place should the spacer not draw.
            <Box position="relative" flexShrink={0} minWidth={Math.max(1, Math.floor(piece.box / 10))}>
              <Svg source={blank(piece.box, BAR_H)} alt="spacer" width={piece.box} height={BAR_H} />
              <Box
                position="absolute"
                top={-2}
                bottom={-2}
                left={-reach}
                right={-reach}
                justifyContent="center"
                alignItems="center"
              >
                <Svg source={piece.source} alt={bgAlt} width={piece.width} height={coverH()} />
              </Box>
            </Box>
          )
        }
        const groups = [
          ...(isRing ? [] : [{ node: spinnerGroup, grows: false }]),
          ...bars.map(node => ({ node, grows: true })),
        ].filter(g => g.node !== null)
        const anyGrows = groups.some(g => g.grows)
        const last = groups.length - 1
        // Islands lower than the band: the band's top and bottom are painted
        // out along its whole length by a run of tiles, in a box far wider
        // than the band so the app draws them at full size; the band clips it.
        const trim = islandH() >= cfg.bandHeight && cfg.islandColor === '' ? null : (
          <Box position="absolute" top={-2} bottom={-2} left={-220} right={-220} flexDirection="row" justifyContent="center" alignItems="center">
            {Array.from({ length: TRIM_TILES }, () => (
              <Svg source={trimSvg(TRIM_W)} alt="trim" width={TRIM_W} height={coverH()} />
            ))}
          </Box>
        )
        return (
          <Box position="relative" flexDirection="row" alignItems="center" {...ground}>
            {sheen}
            {trim}
            {isRing ? ringNode() : over(endSvg('left'))}
            {groups.flatMap((g, i) => [
              i === 0 ? null : over(cutSvg()),
              // The end islands reach past their box to the band's edge, so
              // their content leans the other way to sit centered. The island
              // after the ring starts under the gap the ring's piece paints.
              <Box
                flexDirection="row"
                flexGrow={g.grows || (!anyGrows && i === last) ? 1 : 0}
                justifyContent="center"
                alignItems="center"
                paddingLeft={sh.pad + (i === last && (last > 0 || isRing) ? 2 : 0) + (isRing && i === 0 ? 1 : 0)}
                paddingRight={sh.pad + (i === 0 && last > 0 && !isRing ? 2 : 0)}
              >
                {g.node}
              </Box>,
            ])}
            {over(endSvg('right'))}
          </Box>
        )
      }

      return (
        <Box position="relative" flexDirection="row" gap={sh.hasDividers ? 1 : 2} justifyContent={sh.hasDividers ? 'space-between' : 'flex-start'} alignItems="center" {...ground}>
          {[spinnerGroup, ...bars].filter(node => node !== null).flatMap((node, i) => [i === 0 ? null : divider, node])}
          {sheen}
        </Box>
      )
    }

    if (e.surface === 'terminal') {
      const { Client } = $.ui.resolve(e)
      return (
        <Box>
          <Client key="gauge" module="./gauge.tsx" props={gauge} />
          {f === null || lead.id === 'model' ? null : <Text bold>{`  ${f.name} ${f.percentUsed}%`}</Text>}
          {bg === 0 || !cfg.showBackground ? null : <Text color={cfg.valueColor}>{`  ⟳ ${bg} running`}</Text>}
        </Box>
      )
    }

    // No Client here: a still line.
    return (
      <Box>
        <Text dimColor wrap="truncate-end">
          {`${lead.label}: ${used}% used${gone === null ? '' : `, ${gone}% of ${lead.period} gone`}`}
        </Text>
      </Box>
    )
  })
}
