// Every live post update is kept (12 AM, 10 AM, 1 PM, 4 PM), plus the final
// numbers of each day from the crawler's daily gross post. Hidden names are
// left out of everything people see; pins only change the Today tab.
//
// Redis layout
//   snap:<date>   hash  update ISO time → JSON {raw: Stored} (that date's rows in that update)
//   final:<date>  hash  raw name → JSON Stored (final numbers of a finished day)
//   days          hash  date → '1'
//   names         hash  raw name → ISO time first seen
//   hidden        hash  raw name → '1'
//   pinned        hash  raw name → '1'
//   updated       str   ISO time of the last update read
//   ver           int   bumped on any change; the cache reloads when it changes

import {createHash} from 'node:crypto'
import {redis, settings} from '@devvit/web/server'
import {
  type AdminName,
  type DashRsp,
  type DateChip,
  type MovieRsp,
  NO_DAY,
  postDate,
  STEP,
  TOP,
  type TodayRow,
  type TodayRsp,
} from '../shared/api.ts'
import {
  addDays,
  type FinalRow,
  istHour,
  type LiveTable,
  todayIST,
} from './table.ts'

const DAYS = 'days'
const NAMES = 'names'
const HIDDEN = 'hidden'
const PINNED = 'pinned'
const UPDATED = 'updated'
/** When the last final numbers came (the daily gross table's own time). */
const FINAL_AT = 'finalAt'
const VER = 'ver'
const snapKey = (d: string): string => `snap:${d}`
const finalKey = (d: string): string => `final:${d}`

/** [dn, shows, booked, occ %, gross ₹] */
type Stored = [number, number, number, number, number]
type Row = {
  dn: number
  shows: number
  booked: number
  occ: number
  gross: number
}
const toRow = ([dn, shows, booked, occ, gross]: Stored): Row => ({
  booked,
  dn,
  gross,
  occ,
  shows,
})

/* ---------------- writing ---------------- */

/**
 * Claims a one-time job: true for the first caller only (atomic counter), so
 * two requests running at once never both do it. Expires after ttl seconds.
 */
export async function claim(key: string, ttl: number): Promise<boolean> {
  const n = await redis.incrBy(key, 1)
  if (n !== 1) {
    // left without an expiry by a crash: give it one, so it frees itself
    if ((await redis.expireTime(key)) === -1) await redis.expire(key, ttl)
    return false
  }
  await redis.expire(key, ttl)
  return true
}

/** Saves one live post update. Returns false when it was already read. */
export async function saveLive(t: LiveTable): Promise<boolean> {
  if (!t.rows.length || !t.updated) return false
  const last = (await redis.get(UPDATED)) ?? ''
  if (last && Date.parse(t.updated) <= Date.parse(last)) return false
  // the same update read by two requests at once: only one goes on
  if (!(await claim(`upd:${t.updated}`, 3 * 86_400))) return false
  try {
    await writeLive(t)
  } catch (err) {
    await redis.del(`upd:${t.updated}`) // the next read tries again
    throw err
  }
  return true
}

async function writeLive(t: LiveTable): Promise<void> {
  const byDate = new Map<string, Record<string, Stored>>()
  for (const r of t.rows) {
    const m = byDate.get(r.date) ?? {}
    m[r.raw] = [r.dn, r.shows, r.booked, r.occ, r.gross]
    byDate.set(r.date, m)
  }
  for (const [d, rows] of byDate)
    await redis.hSet(snapKey(d), {[t.updated]: JSON.stringify(rows)})
  await redis.hSet(
    DAYS,
    Object.fromEntries([...byDate.keys()].map(d => [d, '1'])),
  )
  const raws = [...new Set(t.rows.map(r => r.raw))]
  const seen = await redis.hMGet(NAMES, raws)
  const fresh = raws.filter((_, i) => seen[i] == null)
  if (fresh.length)
    await redis.hSet(
      NAMES,
      Object.fromEntries(fresh.map(raw => [raw, t.updated])),
    )
  await redis.set(UPDATED, t.updated)
  await redis.incrBy(VER, 1)
}

/** Saves a finished day's final numbers (the daily gross post), made at `at`. */
export async function saveFinal(
  date: string,
  rows: FinalRow[],
  at: string = new Date().toISOString(),
): Promise<void> {
  if (!rows.length) return
  // the day number is not in the gross post: take it from the snapshots
  const snaps = await redis.hGetAll(snapKey(date))
  const dn = new Map<string, number>()
  for (const json of Object.values(snaps))
    for (const [raw, s] of Object.entries(
      JSON.parse(json) as Record<string, Stored>,
    ))
      dn.set(raw, s[0])
  await redis.hSet(
    finalKey(date),
    Object.fromEntries(
      rows.map(r => [
        r.raw,
        JSON.stringify([
          dn.get(r.raw) ?? NO_DAY,
          r.shows,
          r.booked,
          r.occ,
          r.gross,
        ] satisfies Stored),
      ]),
    ),
  )
  await redis.hSet(DAYS, {[date]: '1'})
  const prev = (await redis.get(FINAL_AT)) ?? ''
  if (!prev || Date.parse(at) > Date.parse(prev)) await redis.set(FINAL_AT, at)
  await redis.incrBy(VER, 1)
}

/** "Updated …": the later of the live post's update and the final numbers. */
export async function lastUpdated(): Promise<string> {
  const [live, final] = await Promise.all([
    redis.get(UPDATED),
    redis.get(FINAL_AT),
  ])
  if (!final) return live ?? ''
  if (!live) return final
  return Date.parse(final) > Date.parse(live) ? final : live
}

/* ---------------- reading, cached per version ---------------- */

type DayData = {
  // update ISO → rows of that update (sorted oldest first)
  snaps: [string, Map<string, Row>][]
  final: Map<string, Row> | null
}
type Cache = {
  ver: string
  dates: string[] // oldest first
  data: Map<string, DayData>
  hidden: Set<string>
  pinned: Set<string>
  names: Map<string, string> // raw → first seen
}
let cache: Cache | null = null

async function load(): Promise<Cache> {
  const ver = (await redis.get(VER)) ?? '0'
  if (cache?.ver === ver) return cache
  const dates = (await redis.hKeys(DAYS)).sort()
  const data = new Map<string, DayData>()
  for (const d of dates) {
    const snaps = Object.entries(await redis.hGetAll(snapKey(d)))
      .map(([at, json]): [string, Map<string, Row>] => [
        at,
        new Map(
          Object.entries(JSON.parse(json) as Record<string, Stored>).map(
            ([raw, s]) => [raw, toRow(s)],
          ),
        ),
      ])
      .sort((a, b) => Date.parse(a[0]) - Date.parse(b[0]))
    const f = await redis.hGetAll(finalKey(d))
    const final = Object.keys(f).length
      ? new Map(
          Object.entries(f).map(([raw, json]) => [
            raw,
            toRow(JSON.parse(json) as Stored),
          ]),
        )
      : null
    data.set(d, {final, snaps})
  }
  cache = {
    data,
    dates,
    hidden: new Set(await redis.hKeys(HIDDEN)),
    names: new Map(Object.entries(await redis.hGetAll(NAMES))),
    pinned: new Set(await redis.hKeys(PINNED)),
    ver,
  }
  return cache
}

/** Snapshots taken on the date itself (IST), oldest first. */
const sameDay = (d: DayData, date: string): DayData['snaps'] =>
  d.snaps.filter(([iso]) => todayIST(new Date(iso)) === date)

/** A date's rows: final numbers when known, else the latest update (hidden left out). */
function rowsOf(c: Cache, date: string): Map<string, Row> {
  const d = c.data.get(date)
  const src = new Map<string, Row>(d?.snaps.at(-1)?.[1] ?? [])
  for (const [raw, r] of d?.final ?? [])
    src.set(raw, {
      ...r,
      dn: r.dn !== NO_DAY ? r.dn : (src.get(raw)?.dn ?? NO_DAY),
    })
  return new Map([...src].filter(([raw]) => !c.hidden.has(raw)))
}

/**
 * The same date's rows as they stood at a given IST hour (for ▲/▼ at the same
 * update time); finals for a finished day when no snapshot is that early.
 */
function rowsAtHour(c: Cache, date: string, hour: number): Map<string, Row> {
  const d = c.data.get(date)
  if (!d) return new Map()
  if (hour >= 23 && d.final) {
    // a finished day: its final numbers, over its last update per movie
    return rowsOf(c, date)
  }
  const at = sameDay(d, date)
    .filter(([iso]) => istHour(iso) <= hour)
    .at(-1)
  // no update from that day at the same time: nothing to compare (no ▲/▼),
  // never a whole finished day against a morning figure
  if (!at) return new Map()
  return new Map([...at[1]].filter(([raw]) => !c.hidden.has(raw)))
}

/** The date's own 12 AM update (its advance booking), if stored. */
function midnight(c: Cache, date: string): Map<string, Row> | null {
  const d = c.data.get(date)
  return (d && sameDay(d, date).find(([iso]) => istHour(iso) < 2)?.[1]) ?? null
}

/** Part of a date's gross booked by its 12 AM update (the advance). */
function advanceOf(c: Cache, date: string, raw: string): number {
  return midnight(c, date)?.get(raw)?.gross ?? 0
}

const sum = (rows: Iterable<Row>): Row & {cap: number} => {
  const t = {booked: 0, cap: 0, dn: 0, gross: 0, occ: 0, shows: 0}
  for (const r of rows) {
    t.booked += r.booked
    t.gross += r.gross
    t.shows += r.shows
    t.cap += r.occ > 0 ? r.booked / (r.occ / 100) : 0
  }
  t.occ = t.cap ? (t.booked / t.cap) * 100 : 0
  return t
}

const pct = (now: number, before: number): number | null =>
  before > 0 ? ((now - before) / before) * 100 : null

/** Hour of the latest update (for "same time yesterday" comparisons). */
function latestHour(c: Cache, date: string): number {
  const d = c.data.get(date)
  const at = d ? sameDay(d, date).at(-1)?.[0] : undefined
  return at ? istHour(at) : 23
}

/* ---------------- views ---------------- */

/** 5 days back, today, tomorrow: only dates with data. */
export async function chips(today: string): Promise<DateChip[]> {
  const c = await load()
  const out: DateChip[] = []
  for (let k = -5; k <= 1; k++) {
    const date = addDays(today, k)
    if (c.data.has(date)) out.push({adv: k === 1, date, label: postDate(date)})
  }
  return out
}

export async function dash(date: string, today: string): Promise<DashRsp> {
  const c = await load()
  const rows = rowsOf(c, date)
  const t = sum(rows.values())
  const hour = date >= today ? latestHour(c, date) : 23
  const before = sum(rowsAtHour(c, addDays(date, -1), hour).values())
  const comparable = date <= today
  const chart: DashRsp['chart'] = []
  for (let k = -13; k <= 1; k++) {
    const d = addDays(today, k)
    const r = rowsOf(c, d)
    const lw = c.data.has(addDays(d, -7))
      ? sum(rowsOf(c, addDays(d, -7)).values()).gross
      : null
    const day = sum(r.values())
    chart.push({
      adv: k === 1,
      booked: day.booked,
      date: d,
      gross: day.gross,
      lastWeek: lw,
      release: [...r.values()].some(x => x.dn === 1),
    })
  }
  // finished days only: today's partial number would pull the average down
  const done = chart.filter(x => x.date < today && x.gross > 0)
  return {
    avg: done.length ? done.reduce((s, x) => s + x.gross, 0) / done.length : 0,
    booked: t.booked,
    change: comparable ? pct(t.gross, before.gross) : null,
    chart,
    date,
    gross: t.gross,
    movies: rows.size,
    occ: t.occ,
    shows: t.shows,
  }
}

/**
 * Today tab: top movies by bookings. A pinned movie outside the top takes the
 * place of the lowest unpinned one; the shown rows stay in bookings order.
 */
export async function todayView(
  date: string,
  today: string,
): Promise<TodayRsp> {
  const c = await load()
  const rows = [...rowsOf(c, date)].sort((a, b) => b[1].booked - a[1].booked)
  const hour = date >= today ? latestHour(c, date) : 23
  const prev = rowsAtHour(c, addDays(date, -1), hour)
  const ranked = rows.map(([name, r], i) => ({name, r, rank: i + 1}))
  const pins = ranked.filter(x => c.pinned.has(x.name)).slice(0, TOP)
  const keep = new Set(pins.map(x => x.name))
  for (const x of ranked) if (keep.size < TOP) keep.add(x.name)
  const top: TodayRow[] = ranked
    .filter(x => keep.has(x.name))
    .map(({name, r, rank}) => ({
      booked: r.booked,
      change: date <= today ? pct(r.gross, prev.get(name)?.gross ?? 0) : null,
      dn: r.dn,
      gross: r.gross,
      name,
      occ: r.occ,
      pinned: c.pinned.has(name),
      rank,
      shows: r.shows,
    }))
  return {
    date,
    rest: ranked.filter(x => !keep.has(x.name)).map(x => x.name),
    top,
  }
}

/** A movie's days, oldest first (finals where known), tomorrow last. */
export async function movieDays(
  name: string,
  today: string,
): Promise<MovieRsp['days']> {
  const c = await load()
  if (c.hidden.has(name)) return []
  const out: MovieRsp['days'] = []
  for (const d of c.dates) {
    if (d > addDays(today, 1)) continue
    const r = rowsOf(c, d).get(name)
    if (!r) continue
    out.push({
      adv: advanceOf(c, d, name),
      advance: d > today,
      booked: r.booked,
      date: d,
      dn: r.dn,
      gross: r.gross,
      occ: r.occ,
    })
  }
  return out
}

/** W1 = release day to the first Sunday, then Mon–Sun (completed days only). */
export function weeks(days: MovieRsp['days']): number[] {
  const out: number[] = []
  let wk = -1
  let lastSunday = ''
  for (const d of days.filter(x => !x.advance)) {
    if (wk < 0 || d.date > lastSunday) {
      wk++
      out.push(0)
      const dow = new Date(`${d.date}T00:00:00Z`).getUTCDay()
      lastSunday = addDays(d.date, (7 - dow) % 7)
    }
    out[wk] = (out[wk] ?? 0) + d.gross
  }
  return out
}

/** Every ₹10Cr step the running total reached, on the day it was reached. */
export function milestones(days: MovieRsp['days']): MovieRsp['milestones'] {
  const out: MovieRsp['milestones'] = []
  let run = 0
  let done = 0
  for (const d of days.filter(x => !x.advance)) {
    run += d.gross
    const step = Math.floor(run / STEP)
    if (step > done) {
      out.push({date: d.date, dn: d.dn, label: `${(step * STEP) / 1e7}Cr`})
      done = step
    }
  }
  return out
}

/** Total for alerts: all days so far plus tomorrow's advance, with bookings. */
export async function alertTotal(
  name: string,
  today: string,
): Promise<{gross: number; booked: number; released: boolean} | null> {
  const c = await load()
  if (c.hidden.has(name)) return null
  let gross = 0
  let booked = 0
  let released = false
  for (const d of c.dates) {
    if (d > addDays(today, 1)) continue
    const r = rowsOf(c, d).get(name)
    if (!r) continue
    gross += r.gross
    booked += r.booked
    // shows have run (D-1 previews count too): "Tracked"; only future days: "Advance"
    if (d <= today) released = true
  }
  return gross ? {booked, gross, released} : null
}

/** Visible movies with numbers from today on (for alerts). */
export async function activeNames(today: string): Promise<string[]> {
  const c = await load()
  const out = new Set<string>()
  for (const d of [today, addDays(today, 1)])
    for (const raw of rowsOf(c, d).keys()) out.add(raw)
  return [...out]
}

/** Rows of a date for the daily post: visible names only. */
export async function isHidden(raw: string): Promise<boolean> {
  return (await load()).hidden.has(raw)
}

/** A date's total gross and bookings as of its 12 AM update (daily post ▲/▼). */
export async function midnightTotal(date: string): Promise<number | null> {
  const c = await load()
  const at = midnight(c, date)
  if (!at) return null
  return sum([...at].filter(([r]) => !c.hidden.has(r)).map(([, r]) => r)).gross
}

/* ---------------- admin ---------------- */

/** Names seen in the last 14 days, newest first. */
export async function adminNames(today: string): Promise<AdminName[]> {
  const c = await load()
  const from = addDays(today, -13)
  const recent = new Set<string>()
  for (const d of c.dates)
    if (d >= from) {
      const day = c.data.get(d)
      for (const [, rows] of day?.snaps ?? [])
        for (const raw of rows.keys()) recent.add(raw)
      for (const raw of day?.final?.keys() ?? []) recent.add(raw)
    }
  return [...recent]
    .map(name => ({
      first: c.names.get(name) ?? '',
      hidden: c.hidden.has(name),
      name,
      pinned: c.pinned.has(name),
    }))
    .sort(
      (a, b) => b.first.localeCompare(a.first) || a.name.localeCompare(b.name),
    )
    .map(({hidden, name, pinned}) => ({hidden, name, pinned}))
}

/** Pin/unpin or hide/unhide: all on, unless all are on already (then all off). */
export async function toggle(
  act: 'pin' | 'hide',
  names: string[],
): Promise<void> {
  const key = act === 'pin' ? PINNED : HIDDEN
  if (!names.length) return
  const now = await redis.hMGet(key, names)
  const allOn = now.every(v => v != null)
  if (allOn) await redis.hDel(key, names)
  else await redis.hSet(key, Object.fromEntries(names.map(n => [n, '1'])))
  await redis.incrBy(VER, 1)
}

/** For tests. */
export const _internal = {advanceOf, rowsAtHour, rowsOf, sum}

/* ---------------- one-time history import ---------------- */

/**
 * Initial data (JSON): {"2026-12-01": {"Mayan": [dn, shows, booked, occ %, gross ₹], …}, …}
 * Saved as final numbers of each day. Throws a short message when malformed.
 */
export async function importFinals(raw: string): Promise<number> {
  const text = raw.trim()
  if (!text) return 0
  // as CBFC Tracker: the same text is imported once
  const sum = createHash('sha1').update(text).digest('hex')
  if ((await redis.get('import')) === sum) return 0
  let data: unknown
  try {
    data = JSON.parse(text)
  } catch (err) {
    throw new Error(err instanceof Error ? err.message : String(err))
  }
  if (!data || typeof data !== 'object' || Array.isArray(data))
    throw new Error(
      'Expected {"YYYY-MM-DD": {"Movie": [dn, shows, booked, occ, gross]}}',
    )
  // check everything first: a rejected import writes nothing
  let n = 0
  const all: [string, Record<string, string>][] = []
  for (const [date, movies] of Object.entries(
    data as Record<string, unknown>,
  )) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new Error(`Bad date: ${date}`)
    if (!movies || typeof movies !== 'object')
      throw new Error(`${date}: expected an object of movies`)
    const fields: Record<string, string> = {}
    for (const [raw, v] of Object.entries(movies as Record<string, unknown>)) {
      const ok =
        Array.isArray(v) &&
        v.length === 5 &&
        v.every(
          (x, i) =>
            typeof x === 'number' &&
            Number.isFinite(x) &&
            (i === 0 ? Number.isInteger(x) : x >= 0), // day number may be D-1 / D0
        )
      if (!ok || !raw.trim() || raw.length > 80)
        throw new Error(
          `${date} ${raw.slice(0, 40)}: expected [dn, shows, booked, occ, gross]`,
        )
      fields[raw.trim()] = JSON.stringify(v)
      n++
    }
    all.push([date, fields])
  }
  for (const [date, fields] of all) {
    if (Object.keys(fields).length) {
      await redis.hSet(finalKey(date), fields)
      await redis.hSet(DAYS, {[date]: '1'})
      const seen = await redis.hMGet(NAMES, Object.keys(fields))
      const fresh = Object.keys(fields).filter((_, i) => seen[i] == null)
      if (fresh.length)
        await redis.hSet(
          NAMES,
          Object.fromEntries(fresh.map(r => [r, `${date}T00:00:00+05:30`])),
        )
    }
  }
  await redis.incrBy(VER, 1)
  await redis.set('import', sum)
  return n
}

/** The hourly sync imports the setting too (once per distinct text), as CBFC Tracker. */
export async function importSetting(): Promise<void> {
  const text = (await settings.get<string>('initialData')) ?? ''
  const n = await importFinals(text)
  if (n) console.log(`initial data: ${n} rows`)
}
