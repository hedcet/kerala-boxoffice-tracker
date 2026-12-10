// Every live post update is kept: the latest numbers per movie per date.
// Names are grouped and hidden by mods before anything is shown or posted.
//
// Redis layout
//   day:<date>  hash  raw name → JSON Stored (latest seen for that date)
//   days        hash  date → '1'
//   names       hash  raw name → JSON {first, last}
//   group       hash  raw name → display name (only when set)
//   hidden      hash  raw name → '1'
//   updated     str   ISO time of the last update read
//   ver         int   bumped on any change; the cache reloads when it changes

import {redis} from '@devvit/web/server'
import type {DayRow, DayRsp, RawName} from '../shared/api.ts'
import {type LiveRow, type LiveTable, todayIST} from './table.ts'

const DAYS = 'days'
const NAMES = 'names'
const GROUP = 'group'
const HIDDEN = 'hidden'
const UPDATED = 'updated'
const VER = 'ver'
const day = (d: string): string => `day:${d}`

type Stored = [
  dn: number,
  shows: number,
  booked: number,
  occ: number,
  gross: number,
]

/** Saves one live post table. Returns false when it was already read. */
export async function saveLive(t: LiveTable): Promise<boolean> {
  if (!t.rows.length) return false
  const last = (await redis.get(UPDATED)) ?? ''
  // the same update twice (trigger + hourly sync), or an older one: skip
  if (t.updated && last && Date.parse(t.updated) <= Date.parse(last))
    return false
  const byDate = new Map<string, Record<string, string>>()
  for (const r of t.rows) {
    const fields = byDate.get(r.date) ?? {}
    fields[r.raw] = JSON.stringify([
      r.dn,
      r.shows,
      r.booked,
      r.occ,
      r.gross,
    ] satisfies Stored)
    byDate.set(r.date, fields)
  }
  for (const [d, fields] of byDate) await redis.hSet(day(d), fields)
  await redis.hSet(
    DAYS,
    Object.fromEntries([...byDate.keys()].map(d => [d, '1'])),
  )
  await noteNames(t.rows)
  await redis.set(UPDATED, t.updated || new Date().toISOString())
  await redis.incrBy(VER, 1)
  return true
}

async function noteNames(rows: LiveRow[]): Promise<void> {
  const raws = [...new Set(rows.map(r => r.raw))]
  const known = await redis.hMGet(NAMES, raws)
  const fields: Record<string, string> = {}
  raws.forEach((raw, i) => {
    const dates = rows
      .filter(r => r.raw === raw)
      .map(r => r.date)
      .sort()
    const old = known[i]
      ? (JSON.parse(known[i] as string) as {first: string; last: string})
      : null
    const first = [old?.first, dates[0]].filter(Boolean).sort()[0] ?? ''
    const last = [old?.last, dates.at(-1)].filter(Boolean).sort().at(-1) ?? ''
    fields[raw] = JSON.stringify({first, last})
  })
  if (raws.length) await redis.hSet(NAMES, fields)
}

export const lastUpdated = async (): Promise<string> =>
  (await redis.get(UPDATED)) ?? ''

/* ---------------- grouped view, cached per version ---------------- */

type Cache = {
  ver: string
  dates: string[] // newest first
  byDate: Map<string, DayRow[]> // visible, grouped, biggest gross first
}
let cache: Cache | null = null

/** Rows of one date merged by display name; hidden names left out. */
export function groupRows(
  raw: Record<string, string>,
  group: Record<string, string>,
  hidden: Record<string, string>,
): DayRow[] {
  const out = new Map<string, DayRow>()
  for (const [name, json] of Object.entries(raw)) {
    if (hidden[name]) continue
    const [dn, shows, booked, occ, gross] = JSON.parse(json) as Stored
    const key = group[name] || name
    const cap = occ > 0 ? booked / (occ / 100) : 0
    const o = out.get(key)
    if (!o) {
      out.set(key, {booked, dn, gross, name: key, occ, shows})
      continue
    }
    // two names of one movie: add up; occupancy from the summed capacity
    const oldCap = o.occ > 0 ? o.booked / (o.occ / 100) : 0
    o.booked += booked
    o.gross += gross
    o.shows += shows
    o.dn = Math.max(o.dn, dn)
    o.occ = oldCap + cap > 0 ? (o.booked / (oldCap + cap)) * 100 : 0
  }
  return [...out.values()].sort((a, b) => b.gross - a.gross)
}

async function view(): Promise<Cache> {
  const ver = (await redis.get(VER)) ?? '0'
  if (cache?.ver === ver) return cache
  const dates = (await redis.hKeys(DAYS)).sort().reverse()
  const group = await redis.hGetAll(GROUP)
  const hidden = await redis.hGetAll(HIDDEN)
  const byDate = new Map<string, DayRow[]>()
  for (const d of dates)
    byDate.set(d, groupRows(await redis.hGetAll(day(d)), group, hidden))
  cache = {byDate, dates, ver}
  return cache
}

export const dates = async (): Promise<string[]> => (await view()).dates

export function total(rows: DayRow[]): DayRsp['total'] {
  const t = {booked: 0, cap: 0, gross: 0, shows: 0}
  for (const r of rows) {
    t.booked += r.booked
    t.gross += r.gross
    t.shows += r.shows
    t.cap += r.occ > 0 ? r.booked / (r.occ / 100) : 0
  }
  return {
    booked: t.booked,
    gross: t.gross,
    occ: t.cap ? (t.booked / t.cap) * 100 : 0,
    shows: t.shows,
  }
}

export async function dayView(date: string): Promise<DayRsp> {
  const rows = (await view()).byDate.get(date) ?? []
  return {date, rows, total: total(rows)}
}

/** Every visible movie with its rows per date, oldest date first. */
export async function movieHistory(): Promise<
  Map<string, (DayRow & {date: string})[]>
> {
  const v = await view()
  const out = new Map<string, (DayRow & {date: string})[]>()
  for (const d of [...v.dates].reverse())
    for (const r of v.byDate.get(d) ?? []) {
      const list = out.get(r.name) ?? []
      list.push({...r, date: d})
      out.set(r.name, list)
    }
  return out
}

/** Gross up to today (later dates are advance booking, not counted). */
export function grossToDate(
  rows: {date: string; gross: number}[],
  today: string = todayIST(),
): number {
  return rows.filter(r => r.date <= today).reduce((s, r) => s + r.gross, 0)
}

/* ---------------- admin ---------------- */

export async function rawNames(): Promise<RawName[]> {
  const names = await redis.hGetAll(NAMES)
  const group = await redis.hGetAll(GROUP)
  const hidden = await redis.hGetAll(HIDDEN)
  return Object.entries(names)
    .map(([raw, json]) => {
      const {first, last} = JSON.parse(json) as {first: string; last: string}
      return {first, group: group[raw] ?? '', hidden: !!hidden[raw], last, raw}
    })
    .sort((a, b) => b.last.localeCompare(a.last) || a.raw.localeCompare(b.raw))
}

export async function setName(
  raw: string,
  displayName: string,
  hide: boolean,
): Promise<void> {
  if (!(await redis.hGet(NAMES, raw))) throw new Error('unknown name')
  const g = displayName.trim().slice(0, 60)
  if (g && g !== raw) await redis.hSet(GROUP, {[raw]: g})
  else await redis.hDel(GROUP, [raw])
  if (hide) await redis.hSet(HIDDEN, {[raw]: '1'})
  else await redis.hDel(HIDDEN, [raw])
  await redis.incrBy(VER, 1)
}
