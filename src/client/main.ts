import {showToast} from '@devvit/web/client'
import {
  type AdminRsp,
  count,
  type DayRsp,
  Endpoint,
  type FollowRsp,
  type InitRsp,
  inr,
  type MovieRsp,
  type MoviesRsp,
  type RawName,
} from '../shared/api.ts'

// All numbers come from the server; this page only draws them.

const $ = (id: string): HTMLElement =>
  document.getElementById(id) as HTMLElement
const esc = (s: string): string =>
  s.replace(
    /[&<>"']/g,
    c =>
      ({"'": '&#39;', '"': '&quot;', '&': '&amp;', '<': '&lt;', '>': '&gt;'})[
        c
      ] ?? c,
  )

async function get<T>(path: string): Promise<T> {
  const rsp = await fetch(path)
  const json = (await rsp.json()) as T & {error?: string}
  if (!rsp.ok) throw new Error(json.error ?? `HTTP ${rsp.status}`)
  return json
}

async function post<T>(path: string, body: unknown): Promise<T> {
  const rsp = await fetch(path, {
    body: JSON.stringify(body),
    headers: {'Content-Type': 'application/json'},
    method: 'POST',
  })
  const json = (await rsp.json()) as T & {error?: string}
  if (!rsp.ok) throw new Error(json.error ?? `HTTP ${rsp.status}`)
  return json
}

const toast = (text: string): void => {
  try {
    showToast(text)
  } catch {
    console.log(text)
  }
}

/** "2026-12-11" → "Fri 11 Dec". */
const short = (d: string): string =>
  new Date(`${d}T00:00:00Z`).toLocaleDateString('en-GB', {
    day: 'numeric',
    month: 'short',
    timeZone: 'UTC',
    weekday: 'short',
  })

let init: InitRsp
type Tab = 'day' | 'movies' | 'admin'
let tab: Tab = 'day'
let date = ''

/* ---------------- tooltip ---------------- */
const tip = $('tip')
function hover(el: Element, text: string): void {
  el.addEventListener('pointermove', e => {
    const ev = e as PointerEvent
    tip.textContent = text
    tip.style.display = 'block'
    const x = Math.min(ev.clientX + 12, window.innerWidth - tip.offsetWidth - 4)
    tip.style.left = `${x}px`
    tip.style.top = `${ev.clientY + 12}px`
  })
  el.addEventListener('pointerleave', () => {
    tip.style.display = 'none'
  })
}

/* ---------------- tabs ---------------- */
function drawTabs(): void {
  const tabs: [Tab, string][] = [
    ['day', 'By date'],
    ['movies', 'Movies'],
  ]
  if (init.me.isMod) tabs.push(['admin', 'Admin'])
  $('tabs').innerHTML = tabs
    .map(
      ([k, label]) =>
        `<button data-tab="${k}" aria-selected="${tab === k}">${label}</button>`,
    )
    .join('')
  for (const b of $('tabs').querySelectorAll<HTMLButtonElement>('button'))
    b.onclick = () => {
      tab = b.dataset.tab as Tab
      drawTabs()
      void show()
    }
}

async function show(): Promise<void> {
  tip.style.display = 'none'
  try {
    if (tab === 'day') await showDay()
    else if (tab === 'movies') await showMovies()
    else await showAdmin()
  } catch (err) {
    $('main').innerHTML =
      `<div class="empty">Could not load: ${esc(err instanceof Error ? err.message : String(err))}</div>`
  }
}

/* ---------------- by date ---------------- */
async function showDay(): Promise<void> {
  if (!init.dates.length) {
    $('main').innerHTML =
      '<div class="empty">No data yet. A mod sets the live post ID in the app settings.</div>'
    return
  }
  const day = await get<DayRsp>(`${Endpoint.Day}?d=${date}`)
  const max = day.rows[0]?.gross ?? 1
  const label = (d: string): string =>
    d === init.today ? 'Today' : d > init.today ? `${short(d)} (adv)` : short(d)
  // newest dates first; the strip scrolls sideways
  const chips = init.dates
    .slice(0, 30)
    .map(
      d =>
        `<button class="chip" data-d="${d}" aria-pressed="${d === date}">${label(d)}</button>`,
    )
    .join('')
  const t = day.total
  $('main').innerHTML = `
    <div class="chips">${chips}</div>
    <div class="tiles">
      <div class="tile"><b>${inr(t.gross)}</b><span>Total gross</span></div>
      <div class="tile"><b>${count(t.shows)}</b><span>Shows</span></div>
      <div class="tile"><b>${count(t.booked)}</b><span>Tickets</span></div>
      <div class="tile"><b>${t.occ.toFixed(1)}%</b><span>Occupancy</span></div>
    </div>
    <div id="rows">${
      day.rows
        .map(
          (r, i) => `
      <div class="row" data-i="${i}">
        <span class="name">${i + 1}. ${esc(r.name)}</span><span class="val">${inr(r.gross)}</span>
        <div class="track"><div class="fill" style="width:${((r.gross / max) * 100).toFixed(1)}%"></div></div>
        <span class="meta">D${r.dn} · ${count(r.shows)} shows · ${count(r.booked)} tickets · ${r.occ.toFixed(1)}%</span>
      </div>`,
        )
        .join('') || '<div class="empty">No movies on this date</div>'
    }</div>
    <div class="note">${date > init.today ? 'Advance booking: will change until the day ends. ' : ''}Estimates from online booking; only movies in 15+ cinemas with 30+ shows.</div>`
  for (const c of $('main').querySelectorAll<HTMLButtonElement>('.chip'))
    c.onclick = () => {
      date = c.dataset.d ?? date
      void show()
    }
  for (const el of $('main').querySelectorAll<HTMLElement>('.row')) {
    const r = day.rows[Number(el.dataset.i)]
    if (!r) continue
    hover(el, `${r.name}: ${inr(r.gross)} · ${r.occ.toFixed(1)}% full`)
    el.onclick = () => void showMovie(r.name)
  }
}

/* ---------------- movies ---------------- */
async function showMovies(): Promise<void> {
  const {movies} = await get<MoviesRsp>(Endpoint.Movies)
  $('main').innerHTML = movies.length
    ? `<table><thead><tr><th>Movie</th><th class="n">Days</th><th class="n">Gross to date</th></tr></thead><tbody>${movies
        .map(
          (m, i) =>
            `<tr class="row-m" data-i="${i}" style="cursor:pointer"><td>${m.following ? '🔔 ' : ''}${esc(m.name)}<div class="sub">${short(m.first)} – ${short(m.last)}</div></td><td class="n">${m.days}</td><td class="n">${inr(m.gross)}</td></tr>`,
        )
        .join('')}</tbody></table>
      <div class="note">Gross to date adds up the tracked days, so it is lower than the real total. Tap a movie for its chart.</div>`
    : '<div class="empty">No movies yet</div>'
  for (const tr of $('main').querySelectorAll<HTMLElement>('.row-m')) {
    const m = movies[Number(tr.dataset.i)]
    if (m) tr.onclick = () => void showMovie(m.name)
  }
}

/** Daily gross bars; advance booking days drawn hollow. */
function chart(days: MovieRsp['days']): string {
  const W = 320
  const H = 180
  const top = 10
  const base = H - 22
  const n = days.length
  const max = Math.max(...days.map(d => d.gross), 1)
  const slot = W / Math.max(n, 1)
  const bw = Math.max(2, Math.min(28, slot - 2)) // 2px gap between bars
  const every = Math.ceil(n / 8) // label at most 8 dates
  const bars = days
    .map((d, i) => {
      const h = Math.max(1, ((base - top) * d.gross) / max)
      const x = i * slot + (slot - bw) / 2
      const adv = d.date > init.today
      const lbl =
        i % every === 0
          ? `<text x="${x + bw / 2}" y="${H - 6}" text-anchor="middle">D${d.dn}</text>`
          : ''
      return `<rect class="${adv ? 'adv' : 'b'}" data-i="${i}" x="${x}" y="${base - h}" width="${bw}" height="${h}" rx="2"/>${lbl}`
    })
    .join('')
  return `<svg class="chart" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" role="img" aria-label="Daily gross">
    <line x1="0" x2="${W}" y1="${base}" y2="${base}"/>${bars}</svg>`
}

async function showMovie(name: string): Promise<void> {
  tip.style.display = 'none'
  const m = await get<MovieRsp>(
    `${Endpoint.Movie}?n=${encodeURIComponent(name)}`,
  )
  const last = m.days.filter(d => d.date <= init.today).at(-1)
  const best = [...m.days].sort((a, b) => b.gross - a.gross)[0]
  $('main').innerHTML = `
    <button class="back" id="back">‹ Back</button>
    <div class="bar-head"><h1>${esc(m.name)}</h1>
      <button class="follow" id="follow" aria-pressed="${m.following}">${m.following ? '🔔 Following' : 'Follow'}</button></div>
    <div class="tiles">
      <div class="tile"><b>${inr(last?.total ?? 0)}</b><span>Gross to date</span></div>
      <div class="tile"><b>${best ? inr(best.gross) : '–'}</b><span>Best day${best ? ` (D${best.dn})` : ''}</span></div>
      <div class="tile"><b>${m.days.length}</b><span>Days tracked</span></div>
    </div>
    <div class="sub">Gross per day</div>
    ${chart(m.days)}
    <table><thead><tr><th>Date</th><th class="n">Shows</th><th class="n">Occ.</th><th class="n">Gross</th><th class="n">Total</th></tr></thead><tbody>${[
      ...m.days,
    ]
      .reverse()
      .map(
        d =>
          `<tr><td>D${d.dn} ${short(d.date)}${d.date > init.today ? ' (adv)' : ''}</td><td class="n">${count(d.shows)}</td><td class="n">${d.occ.toFixed(1)}%</td><td class="n">${inr(d.gross)}</td><td class="n">${d.date > init.today ? '' : inr(d.total)}</td></tr>`,
      )
      .join('')}</tbody></table>
    <div class="note">Follow to get a message when the gross to date passes ₹1Cr, ₹5Cr, ₹10Cr, ₹25Cr…</div>`
  for (const r of $('main').querySelectorAll<SVGRectElement>('rect')) {
    const d = m.days[Number(r.dataset.i)]
    if (d)
      hover(
        r,
        `D${d.dn} ${short(d.date)}: ${inr(d.gross)} · ${count(d.shows)} shows · ${d.occ.toFixed(1)}%`,
      )
  }
  $('back').onclick = () => void show()
  $('follow').onclick = async () => {
    if (!init.me.username) return toast('Log in to follow')
    try {
      const rsp = await post<FollowRsp>(Endpoint.Follow, {
        name: m.name,
        on: !m.following,
      })
      if ('following' in rsp)
        toast(m.following ? 'Alerts off' : `Alerts on for ${m.name}`)
      await showMovie(name)
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Failed')
    }
  }
}

/* ---------------- admin ---------------- */
async function showAdmin(): Promise<void> {
  const rsp = await get<AdminRsp>(Endpoint.Admin)
  if (!('names' in rsp)) throw new Error(rsp.error)
  drawAdmin(rsp.names)
}

function drawAdmin(names: RawName[]): void {
  $('main').innerHTML = `
    <div class="note" style="margin:0 0 8px">Every name the live post has shown. <b>Show as</b> merges names into one movie (e.g. Annamalai 1993 → Annamalai). <b>Hide</b> keeps it out of the charts, alerts and daily post.</div>
    <table class="admin"><thead><tr><th>Name in post</th><th>Show as</th><th>Hide</th><th></th></tr></thead><tbody>${names
      .map(
        (n, i) =>
          `<tr data-i="${i}"><td>${esc(n.raw)}<div class="sub">${short(n.first)} – ${short(n.last)}</div></td><td><input type="text" value="${esc(n.group)}" placeholder="${esc(n.raw)}"></td><td><input type="checkbox" ${n.hidden ? 'checked' : ''}></td><td><button class="chip">Save</button></td></tr>`,
      )
      .join('')}</tbody></table>`
  for (const tr of $('main').querySelectorAll<HTMLElement>('tr[data-i]')) {
    const n = names[Number(tr.dataset.i)]
    const btn = tr.querySelector('button')
    if (!n || !btn) continue
    btn.onclick = async () => {
      const group = tr.querySelector<HTMLInputElement>('input[type=text]')
      const hide = tr.querySelector<HTMLInputElement>('input[type=checkbox]')
      try {
        const r = await post<AdminRsp>(Endpoint.AdminSet, {
          group: group?.value ?? '',
          hidden: !!hide?.checked,
          raw: n.raw,
        })
        if ('names' in r) drawAdmin(r.names)
        toast('Saved')
      } catch (err) {
        toast(err instanceof Error ? err.message : 'Failed')
      }
    }
  }
}

/* ---------------- start ---------------- */
async function start(): Promise<void> {
  try {
    init = await get<InitRsp>(Endpoint.Init)
  } catch (err) {
    $('main').innerHTML =
      `<div class="empty">Could not load: ${esc(err instanceof Error ? err.message : String(err))}</div>`
    return
  }
  $('updated').textContent = init.updated
    ? `Updated ${new Date(init.updated).toLocaleString('en-IN', {day: 'numeric', hour: 'numeric', minute: '2-digit', month: 'short', timeZone: 'Asia/Kolkata'})} IST`
    : 'Waiting for the first update'
  date = init.dates.includes(init.today) ? init.today : (init.dates[0] ?? '')
  drawTabs()
  await show()
}

void start()
