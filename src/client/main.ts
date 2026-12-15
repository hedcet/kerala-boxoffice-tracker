import {showToast} from '@devvit/web/client'
import {
  ADMIN_PAGE,
  type AdminName,
  type AdminRsp,
  type AlertRsp,
  chipParts,
  count,
  type DashRsp,
  dayLabel,
  Endpoint,
  type InitRsp,
  inr,
  type MovieRsp,
  postDate,
  STEP,
  type TodayRsp,
} from '../shared/api.ts'

// All numbers come from the server; this page only draws them.

const app = document.getElementById('app') as HTMLElement

const svg = (body: string, extra = ''): string =>
  `<svg class="i" ${extra} viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${body}</svg>`

const BELL =
  '<path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9"/><path d="M10.3 21a1.9 1.9 0 0 0 3.4 0"/>'
const ICON = {
  back: svg('<path d="m15 18-6-6 6-6"/>', 'style="width:20px;height:20px"'),
  bell: svg(BELL),
  bellOn: `<svg class="i" viewBox="0 0 24 24" fill="currentColor" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9"/><path d="M10.3 21a1.9 1.9 0 0 0 3.4 0" fill="none"/></svg>`,
  dash: svg(
    '<rect x="3" y="3" width="7" height="9" rx="1.5"/><rect x="14" y="3" width="7" height="5" rx="1.5"/><rect x="14" y="12" width="7" height="9" rx="1.5"/><rect x="3" y="16" width="7" height="5" rx="1.5"/>',
  ),
  eye: svg(
    '<path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>',
  ),
  eyeOff: svg(
    '<path d="M10.6 5.1A10 10 0 0 1 12 5c6.5 0 10 7 10 7a17 17 0 0 1-2.2 3.2M6.6 6.6A17 17 0 0 0 2 12s3.5 7 10 7a9.7 9.7 0 0 0 5.4-1.6"/><path d="M9.9 9.9a3 3 0 0 0 4.2 4.2"/><path d="M3 3l18 18"/>',
  ),
  next: svg('<path d="m9 18 6-6-6-6"/>'),
  pin: svg('<path d="M12 17v5M9 3h6l-1 6 4 4v2H6v-2l4-4z"/>'),
  prev: svg('<path d="m15 18-6-6 6-6"/>'),
  sliders: svg(
    '<path d="M4 6h9M17 6h3M4 12h3M11 12h9M4 18h11M19 18h1"/><circle cx="15" cy="6" r="2"/><circle cx="9" cy="12" r="2"/><circle cx="17" cy="18" r="2"/>',
  ),
  ticket: svg(
    '<path d="M3 8a2 2 0 0 0 2-2h14a2 2 0 0 0 2 2v2a2 2 0 0 0 0 4v2a2 2 0 0 0-2 2H5a2 2 0 0 0-2-2v-2a2 2 0 0 0 0-4z"/><path d="M14 6v12" stroke-dasharray="2 2"/>',
  ),
}

/* ---------------- helpers ---------------- */

const esc = (s: string): string =>
  s.replace(
    /[&<>"']/g,
    c =>
      ({"'": '&#39;', '"': '&quot;', '&': '&amp;', '<': '&lt;', '>': '&gt;'})[
        c
      ] ?? c,
  )

const toast = (text: string): void => {
  try {
    showToast(text)
  } catch {
    console.log(text)
  }
}

async function call<T>(path: string, body?: unknown): Promise<T> {
  const rsp = await fetch(
    path,
    body === undefined
      ? undefined
      : {
          body: JSON.stringify(body),
          headers: {'Content-Type': 'application/json'},
          method: 'POST',
        },
  )
  const json = (await rsp.json()) as T & {error?: string}
  if (!rsp.ok) throw new Error(json.error ?? `HTTP ${rsp.status}`)
  return json
}

/** "▲12%" / "▼8%" in its colour; '' when unknown. */
function change(p: number | null): string {
  if (p == null || !Number.isFinite(p)) return ''
  const n = Math.round(p)
  return n >= 0
    ? `<span class="up">▲${n}%</span>`
    : `<span class="down">▼${Math.abs(n)}%</span>`
}

/** ISO time → "4:01 PM" in IST. */
function clock(iso: string): string {
  const t = new Date(Date.parse(iso) + 5.5 * 3600_000)
  const h = t.getUTCHours()
  return `${h % 12 || 12}:${String(t.getUTCMinutes()).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`
}

/**
 * Items joined by " · " that fit in `lines` lines of the element's width; the
 * rest become "+N". A line only breaks after a "·", never inside an item.
 */
function fitList(el: HTMLElement, items: string[], lines = 2): string[] {
  const width = el.clientWidth || 340
  const ctx = document.createElement('canvas').getContext('2d')
  if (!ctx) return items
  const cs = getComputedStyle(el)
  ctx.font = `${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`
  const w = (t: string): number => ctx.measureText(t).width
  const lineCount = (toks: string[]): number => {
    let n = 1
    let x = 0
    for (const t of toks) {
      const tw = w(t)
      const add = x === 0 ? tw : 4 + tw
      if (x > 0 && x + add > width) {
        n++
        x = tw
      } else x += add
    }
    return n
  }
  const build = (k: number): string[] => {
    const shown = items
      .slice(0, k)
      .map((s, i) => (i < k - 1 || k < items.length ? `${s} ·` : s))
    return k < items.length ? [...shown, `+${items.length - k}`] : shown
  }
  let k = 0
  while (k < items.length && lineCount(build(k + 1)) <= lines) k++
  return build(k)
}

/** Nice 1-2-5 step for about `n` ticks (the d3.ticks rule). */
function niceStep(max: number, n: number): number {
  const raw = max / n
  const p = 10 ** Math.floor(Math.log10(raw))
  const r = raw / p
  return (r >= 5 ? 10 : r >= 2 ? 5 : r >= 1 ? 2 : 1) * p
}

/* ---------------- state ---------------- */

type Tab = 'dash' | 'today' | 'admin'
let init: InitRsp
let tab: Tab = 'dash'
let date = ''
let movie: string | null = null
let adminPage = 0
let adminNames: AdminName[] = []
const adminSel = new Set<string>()

const footer = (): string =>
  init.updated
    ? `<footer>Updated ${clock(init.updated)} IST</footer>`
    : '<footer>No data yet</footer>'

function tabs(): string {
  const list: [Tab, string, string][] = [
    ['dash', ICON.dash, 'Dashboard'],
    ['today', ICON.ticket, 'Movies'],
  ]
  if (init.me.isMod) list.push(['admin', ICON.sliders, 'Admin'])
  return `<nav class="tabs" role="tablist">${list
    .map(
      ([k, icon, label]) =>
        `<button role="tab" data-tab="${k}" aria-selected="${tab === k}">${icon}${label}</button>`,
    )
    .join('')}</nav>`
}

const dateRow = (): string =>
  `<div class="dates">${init.dates
    .map(c => {
      const [wd, dd] = chipParts(c.date)
      return `<button data-date="${c.date}" class="${c.adv ? 'adv' : ''}" aria-pressed="${c.date === date}"><span>${wd}</span><b>${dd}</b></button>`
    })
    .join('')}</div>`

function wireTop(): void {
  for (const b of app.querySelectorAll<HTMLButtonElement>('.tabs button'))
    b.onclick = () => {
      tab = b.dataset.tab as Tab
      movie = null
      void draw()
    }
  for (const b of app.querySelectorAll<HTMLButtonElement>('.dates button'))
    b.onclick = () => {
      date = b.dataset.date ?? date
      void draw()
    }
}

function fail(err: unknown): void {
  console.error(err) // the technical detail stays in the logs
  app.innerHTML = '<div class="empty">Couldn’t load, try again</div>'
}

/* ---------------- Dashboard ---------------- */

async function drawDash(): Promise<void> {
  const d = await call<DashRsp>(`${Endpoint.Dash}?d=${date}`)
  const max = Math.max(
    ...d.chart.map(c => Math.max(c.gross, c.lastWeek ?? 0)),
    1,
  )
  const cols = d.chart
    .map(c => {
      const cls = c.adv ? 'adv' : c.date === init.today ? 'today' : ''
      const lw =
        c.lastWeek != null
          ? `<div class="lw" style="bottom:${(c.lastWeek / max) * 100}%"></div>`
          : ''
      return `<div class="col"><div class="bar ${cls}" style="height:${(c.gross / max) * 100}%"></div>${lw}</div>`
    })
    .join('')
  const dots = d.chart
    .map(c => `<span>${c.release ? '<i class="dot"></i>' : ''}</span>`)
    .join('')
  const at = (i: number): string => {
    const x = d.chart.at(i)?.date
    return x ? postDate(x) : ''
  }
  app.innerHTML = `${tabs()}${dateRow()}
    <section class="card">
      <span class="mute" style="font-size:12px">${postDate(d.date)} · ${d.movies} Movies</span>
      <span class="big num">${inr(d.gross)}</span>
      <div class="meter"><div class="track"><i style="width:${Math.min(d.occ, 100).toFixed(1)}%"></i></div><b class="num" style="font-size:12px">${d.occ.toFixed(1)}%</b></div>
      <span style="font-size:13px">${count(d.shows)} Shows · ${count(d.booked)} Bookings${d.change == null ? '' : ` · ${change(d.change)}`}</span>
    </section>
    <section class="chart">
      <div class="legend"><span>Last 14 days</span><span class="tip" hidden></span><span class="keys"><span><i class="sw" style="height:2px;width:12px;background:var(--blue)"></i>Last week</span><span><i class="dot"></i>Release</span><span><i style="width:12px;border-top:1px dashed var(--mute)"></i>Avg ${inr(d.avg)}</span></span></div>
      <div class="plot" id="plot" style="gap:3px">${cols}<div class="avg" style="bottom:${(d.avg / max) * 100}%"></div></div>
      <div class="dots" style="gap:3px;height:6px">${dots}</div>
      <div class="xaxis"><span>${at(0)}</span><span>${at(7)}</span><span>${at(-1)}</span></div>
    </section>
    ${footer()}`
  barTips(
    'plot',
    '.col',
    d.chart.map(
      c =>
        `${postDate(c.date)} · ${inr(c.gross)} ${c.adv ? 'Advance' : 'Tracked'} (${count(c.booked)} Bookings)`,
    ),
  )
  wireTop()
}

/**
 * Tap (or hover) a bar: its numbers replace the chart's legend line; tapping
 * the same bar again, or the mouse leaving it, hides them.
 */
function barTips(plotId: string, sel: string, texts: string[]): void {
  const plot = document.getElementById(plotId)
  const tip = plot?.closest('.chart')?.querySelector<HTMLElement>('.tip')
  if (!plot || !tip) return
  const cols = [...plot.querySelectorAll<HTMLElement>(sel)]
  let on = -1
  const show = (i: number): void => {
    on = i
    for (const [k, c] of cols.entries()) c.classList.toggle('sel', k === i)
    tip.hidden = i < 0
    tip.textContent = texts[i] ?? ''
  }
  for (const [i, c] of cols.entries()) {
    c.onpointerenter = e => {
      if (e.pointerType === 'mouse') show(i)
    }
    c.onpointerleave = e => {
      if (e.pointerType === 'mouse') show(-1)
    }
    // touch: tap toggles; mouse: hover already shows it, a click keeps it
    c.onclick = e =>
      show((e as PointerEvent).pointerType !== 'mouse' && on === i ? -1 : i)
  }
}

/* ---------------- Today ---------------- */

async function drawToday(): Promise<void> {
  const t = await call<TodayRsp>(`${Endpoint.Today}?d=${date}`)
  const rows = t.top
    .map(
      r => `<a class="row" data-movie="${esc(r.name)}">
        <div class="l1"><span class="name"><span class="faint" style="font-weight:500">${r.rank}</span> ${esc(r.name)} ${dayLabel(r.dn) ? `<span class="faint" style="font-weight:400;font-size:11px">(${dayLabel(r.dn)})</span>` : ''}</span><b class="num">${inr(r.gross)}</b></div>
        <div class="meter"><div class="track thin"><i style="width:${Math.min(r.occ, 100).toFixed(1)}%"></i></div><span class="pct num">${r.occ.toFixed(r.occ < 10 ? 2 : 1)}%</span></div>
        <div class="l3">${count(r.shows)} Shows · ${count(r.booked)} Bookings${r.change == null ? '' : ` · ${change(r.change)}`}</div>
      </a>`,
    )
    .join('')
  app.innerHTML = `${tabs()}${dateRow()}
    ${t.top.length ? `<section class="rows">${rows}</section>` : '<div class="empty">No movies on this date</div>'}
    <p class="rest" id="rest"></p>
    ${footer()}`
  const rest = document.getElementById('rest') as HTMLElement
  const section = app.querySelector<HTMLElement>('section.rows')
  const names = [...t.rest]
  // the names list always keeps room for its 2 lines, so every date fits the
  // same number of rows (a short list doesn't make room for an extra one)
  const lh = Number.parseFloat(getComputedStyle(rest).lineHeight)
  if (lh) rest.style.minHeight = `${2 * lh}px`
  const fill = (): void => {
    rest.style.visibility = names.length ? '' : 'hidden'
    rest.innerHTML = fitList(rest, names)
      .map(s => {
        if (/^\+\d+$/.test(s)) return `<span class="more">${s}</span>`
        const name = s.replace(/ ·$/, '')
        return `<span><a data-movie="${esc(name)}">${esc(name)}</a>${s.endsWith(' ·') ? ' ·' : ''}</span>`
      })
      .join('')
  }
  fill()
  // whatever the post's height: rows that don't fit with even spacing move to
  // the names list (lowest first), so nothing is squeezed against it
  while (section && section.children.length > 1) {
    const rows = [...section.children] as HTMLElement[]
    // each row's own height plus at least 4px between rows
    const need =
      rows.reduce((s, r) => s + r.offsetHeight, 0) + (rows.length - 1) * 4
    if (need <= section.clientHeight) break
    const lastRow = section.lastElementChild as HTMLElement
    names.unshift(lastRow.dataset.movie ?? '')
    lastRow.remove()
    fill()
  }
  // rows from the top, with the gap a full list would have: as many rows as
  // fit (5 at most) fill the space evenly; fewer keep that gap, not spread out
  if (section?.children.length) {
    const rows = [...section.children] as HTMLElement[]
    const h = Math.max(...rows.map(r => r.offsetHeight))
    const room = section.clientHeight
    const fit = Math.max(1, Math.min(5, Math.floor((room + 4) / (h + 4))))
    const gap = fit > 1 ? Math.max(4, (room - fit * h) / (fit - 1)) : 0
    section.style.justifyContent = 'flex-start'
    section.style.gap = `${Math.floor(gap)}px`
  }
  for (const el of app.querySelectorAll<HTMLElement>('[data-movie]'))
    el.onclick = () => {
      movie = el.dataset.movie ?? null
      void draw()
    }
  wireTop()
}

/* ---------------- Movie page ---------------- */

async function drawMovie(name: string): Promise<void> {
  const m = await call<MovieRsp>(
    `${Endpoint.Movie}?n=${encodeURIComponent(name)}`,
  )
  const n = m.days.length
  const max = Math.max(...m.days.map(d => d.gross), 1)
  const step = niceStep(max, 4)
  const top = Math.ceil(max / step) * step
  const ticks: number[] = []
  for (let v = step; v <= top * 1.0001; v += step) ticks.push(v)
  const gap = n > 70 ? 0 : n > 30 ? 1 : n > 15 ? 2 : 4
  const every = n <= 10 ? 1 : n <= 20 ? 3 : n <= 35 ? 5 : n <= 70 ? 10 : 20
  const bars = m.days
    .map(d => {
      const h = (d.gross / top) * 100
      if (d.advance)
        return `<div class="mcol"><div class="mbar tomorrow" style="height:${h}%"><div class="live" style="flex:1"></div></div></div>`
      const adv = Math.min(d.adv, d.gross)
      const live = d.gross - adv
      // fuller shows: solid; emptier: faded
      const op = Math.max(0.35, Math.min(1, 0.35 + d.occ / 50))
      return `<div class="mcol"><div class="mbar" style="height:${h}%;opacity:${op}"><div class="live" style="flex:${adv ? live : 1}"></div>${adv ? `<div class="advp" style="flex:${adv}"></div>` : ''}</div></div>`
    })
    .join('')
  const grid = ticks
    .map(v => `<div class="grid" style="bottom:${(v / top) * 100}%"></div>`)
    .join('')
  const ylab = ticks
    .map(v => `<span style="bottom:${(v / top) * 100}%">${inr(v)}</span>`)
    .join('')
  const x = m.days
    .map(
      (d, i) =>
        `<span>${i === 0 || (i + 1) % every === 0 ? dayLabel(d.dn) : ''}</span>`,
    )
    .join('')
  const a = m.alerts
  // third tile, from the live post's two days: tomorrow's advance; else
  // today's (still advance until the day ends); else the latest day, tracked
  const todayRow = m.days.find(d => d.date === init.today)
  const last = m.days.filter(d => !d.advance).at(-1)
  const third = m.advance
    ? {...m.advance, kind: 'Advance'}
    : todayRow
      ? {dn: todayRow.dn, gross: todayRow.gross, kind: 'Advance'}
      : last
        ? {dn: last.dn, gross: last.gross, kind: 'Tracked'}
        : null
  app.innerHTML = `
    <div class="head">
      <button class="chev" id="back" aria-label="Back to Movies">${ICON.back}</button>
      <h1>${esc(m.name)}</h1>
      <button class="icon${a.on ? ' on' : ''}${a.count ? ' count' : ''}" id="bell" aria-pressed="${a.on}" aria-label="${a.on ? 'Stop alerts' : 'Get alerts'}">${a.on ? ICON.bellOn : ICON.bell}${a.count ? `<span class="num">${a.count}</span>` : ''}</button>
    </div>
    <div class="tiles">
      <div class="tile"><b class="num">${inr(m.total)}</b><span>Total</span></div>
      <div class="tile"><b class="num">${m.peak ? inr(m.peak.gross) : '–'}</b><span>Peak${m.peak && dayLabel(m.peak.dn) ? ` (${dayLabel(m.peak.dn)})` : ''}</span></div>
      ${third ? `<div class="tile"><b class="num">${inr(third.gross)}</b><span>${[dayLabel(third.dn), third.kind].filter(Boolean).join(' ')}</span></div>` : ''}
    </div>
    <section class="chart">
      <div class="legend" style="justify-content:flex-end"><span class="tip" hidden></span><span style="font-size:11px">Gross per day</span><span class="keys" style="font-size:10px"><span><i class="sw" style="background:var(--amber-dim)"></i>Advance</span><span><i class="sw" style="background:var(--amber)"></i>Live</span></span></div>
      <div class="mplot"><div class="yaxis">${ylab}</div><div class="mbars" id="mbars" style="gap:${gap}px">${grid}${bars}</div></div>
      <div class="axisrow"><span></span><div class="mlabels" id="mlabels"></div></div>
      <div class="axisrow"><span></span><div class="mx" style="gap:${gap}px">${x}</div></div>
      <p class="rest" id="weeks"></p>
    </section>
    ${footer()}`
  drawMilestones(m, gap)
  barTips(
    'mbars',
    '.mcol',
    m.days.map(
      d =>
        `${postDate(d.date)} · ${inr(d.gross)} ${d.advance ? 'Advance' : 'Tracked'} (${count(d.booked)} Bookings)`,
    ),
  )
  const weeksEl = document.getElementById('weeks') as HTMLElement
  weeksEl.innerHTML = fitList(
    weeksEl,
    m.weeks.map((v, i) => `W${i + 1} ~ ${inr(v)}`),
  )
    .map(
      (s, i) =>
        `<span${/^\+\d+$/.test(s) ? ' class="more"' : i === 0 ? ' style="color:var(--ink)"' : ''}>${esc(s)}</span>`,
    )
    .join('')
  ;(document.getElementById('back') as HTMLButtonElement).onclick = () => {
    movie = null
    void draw()
  }
  const bell = document.getElementById('bell') as HTMLButtonElement
  bell.onclick = async () => {
    if (!init.me.username) return toast('Log in to get alerts')
    bell.disabled = true
    try {
      const r = await call<AlertRsp>(Endpoint.Alert, {name: m.name, on: !a.on})
      toast(
        'error' in r
          ? r.error
          : r.on
            ? `Alerts every ${inr(STEP)}`
            : 'Alerts off',
      )
    } catch (err) {
      console.error(err)
      toast('Couldn’t save, try again')
    }
    await draw()
  }
}

/**
 * Milestones (every ₹10Cr step reached): a dashed line through the chart and a
 * label under it. Placed right to left so the latest always shows; a step whose
 * label would touch another (or the edge) is left out, line and label.
 */
function drawMilestones(m: MovieRsp, gap: number): void {
  const plot = document.getElementById('mbars') as HTMLElement
  const labels = document.getElementById('mlabels') as HTMLElement
  const n = m.days.length
  const W = plot.clientWidth || 300
  const ctx = document.createElement('canvas').getContext('2d')
  if (ctx) ctx.font = `700 9px ${getComputedStyle(document.body).fontFamily}`
  let nextLeft = Number.POSITIVE_INFINITY
  for (const s of [...m.milestones].reverse()) {
    const i = m.days.findIndex(d => d.date === s.date && !d.advance)
    if (i < 0) continue
    const frac = (i + 0.5) / n
    const cx = frac * W + (frac * gap - gap / 2)
    const w = Math.max(
      ctx?.measureText(s.label).width ?? 0,
      s.label.length * 6.5,
    )
    const left = frac < 0.05 ? cx : frac > 0.95 ? cx - w : cx - w / 2
    if (left < 0 || left + w > W || left + w > nextLeft - 8) continue
    nextLeft = left
    plot.insertAdjacentHTML(
      'beforeend',
      `<div class="ms" style="left:${cx}px"></div>`,
    )
    labels.insertAdjacentHTML(
      'beforeend',
      `<span style="left:${left}px">${esc(s.label)}</span>`,
    )
  }
}

/* ---------------- Admin ---------------- */

// rows a page holds: as many full 44px rows as the post's height allows (8 at most)
let adminPer = ADMIN_PAGE

function drawAdmin(): void {
  const first = adminPage * adminPer
  const pages = Math.max(1, Math.ceil(adminNames.length / adminPer))
  adminPage = Math.min(Math.floor(first / adminPer), pages - 1)
  const page = adminNames.slice(
    adminPage * adminPer,
    adminPage * adminPer + adminPer,
  )
  const picked = adminNames.filter(n => adminSel.has(n.name))
  const unhide = picked.length > 0 && picked.every(n => n.hidden)
  const on = picked.length ? ' on' : ''
  const off = picked.length ? '' : 'disabled'
  const rows = page
    .map(
      n =>
        `<label class="${n.hidden ? 'hidden' : ''}"><input type="checkbox" data-name="${esc(n.name)}" ${adminSel.has(n.name) ? 'checked' : ''}><span class="n">${esc(n.name)}${n.hidden ? `<span class="mute">${ICON.eyeOff}</span>` : ''}${n.pinned ? `<span style="color:var(--amber)">${ICON.pin}</span>` : ''}</span></label>`,
    )
    .join('')
  app.innerHTML = `${tabs()}
    <div class="bar2"><span>Last 14 days${picked.length ? ` · <b style="color:var(--ink)">${picked.length}</b> Selected` : ''}</span>
      <span class="acts">
        <button class="icon${on}" id="pin" aria-label="Pin or unpin selected" ${off}>${ICON.pin}</button>
        <button class="icon${on}" id="hide" aria-label="${unhide ? 'Unhide' : 'Hide'} selected" ${off}>${unhide ? ICON.eye : ICON.eyeOff}</button>
      </span></div>
    ${adminNames.length ? `<div class="list">${rows}</div>` : '<div class="empty">No movies in the last 14 days</div>'}
    <div class="pager" style="visibility:${pages > 1 ? 'visible' : 'hidden'}">
      <button class="chev" id="prev" aria-label="Previous page" ${adminPage ? '' : 'disabled'}>${ICON.prev}</button>
      <span aria-live="polite">${adminPage + 1} / ${pages}</span>
      <button class="chev" id="next" aria-label="Next page" ${adminPage < pages - 1 ? '' : 'disabled'}>${ICON.next}</button>
    </div>`
  wireTop()
  // fewer rows per page when the post is too short for 8 full rows
  const list = app.querySelector<HTMLElement>('.list')
  if (list && page.length) {
    const fit = Math.max(3, Math.floor(list.clientHeight / 44))
    if (fit < adminPer || (fit > adminPer && adminPer < ADMIN_PAGE)) {
      adminPer = Math.min(ADMIN_PAGE, fit)
      drawAdmin()
      return
    }
  }
  for (const cb of app.querySelectorAll<HTMLInputElement>('.list input'))
    cb.onchange = () => {
      const n = cb.dataset.name ?? ''
      if (cb.checked) adminSel.add(n)
      else adminSel.delete(n)
      drawAdmin()
    }
  const act = (kind: 'pin' | 'hide') => async (): Promise<void> => {
    try {
      const r = await call<AdminRsp>(Endpoint.AdminAct, {
        act: kind,
        names: [...adminSel],
      })
      if ('error' in r) throw new Error(r.error)
      adminNames = r.names
      adminSel.clear()
    } catch (err) {
      console.error(err)
      toast('Couldn’t save, try again')
    }
    drawAdmin()
  }
  ;(document.getElementById('pin') as HTMLButtonElement).onclick = act('pin')
  ;(document.getElementById('hide') as HTMLButtonElement).onclick = act('hide')
  ;(document.getElementById('prev') as HTMLButtonElement).onclick = () => {
    adminPage--
    drawAdmin()
  }
  ;(document.getElementById('next') as HTMLButtonElement).onclick = () => {
    adminPage++
    drawAdmin()
  }
}

/* ---------------- start ---------------- */

async function draw(): Promise<void> {
  try {
    if (movie) await drawMovie(movie)
    else if (tab === 'dash') await drawDash()
    else if (tab === 'today') await drawToday()
    else {
      const r = await call<AdminRsp>(Endpoint.Admin)
      if ('error' in r) throw new Error(r.error)
      adminNames = r.names
      drawAdmin()
    }
  } catch (err) {
    fail(err)
  }
}

async function start(): Promise<void> {
  try {
    init = await call<InitRsp>(Endpoint.Init)
  } catch (err) {
    return fail(err)
  }
  if (!init.dates.length) {
    app.innerHTML = '<div class="empty">No data yet</div>'
    return
  }
  date =
    init.dates.find(c => c.date === init.today)?.date ??
    init.dates.at(-1)?.date ??
    init.today
  await draw()
}

void start()
