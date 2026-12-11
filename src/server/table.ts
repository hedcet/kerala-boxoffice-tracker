// Reads the live post the crawler edits:
//   last updated at 2026-12-10T16:01:06+05:30
//   | Movie | Date | Shows | Occupancy↓ | Gross |
//   | [Mayan](https://…) | **D8** Dec10Thu | 1.2K | 46K(13.9%) | ₹80L |
// Pure functions: no Devvit calls, so they run in unit tests.

import {NO_DAY} from '../shared/api.ts'

export type LiveRow = {
  raw: string // movie name as the post shows it
  date: string // YYYY-MM-DD
  dn: number
  shows: number
  booked: number
  occ: number // %
  gross: number // ₹
  line: string // the row exactly as the post has it
}

export type LiveTable = {updated: string; rows: LiveRow[]}

const IST_MS = 5.5 * 3600_000

/** YYYY-MM-DD in IST. */
export const todayIST = (now: Date = new Date()): string =>
  new Date(now.getTime() + IST_MS).toISOString().slice(0, 10)

/** "1.4L" → 140000, "₹3.9Cr" → 39000000, "967" → 967. NaN when unreadable. */
export function parseAmount(text: string): number {
  const m = /([\d.,]+)\s*(cr|l|k)?/i.exec(text.replace(/₹/g, ''))
  if (!m?.[1]) return Number.NaN
  const n = Number(m[1].replace(/,/g, ''))
  const unit = (m[2] ?? '').toLowerCase()
  const mul = unit === 'cr' ? 1e7 : unit === 'l' ? 1e5 : unit === 'k' ? 1e3 : 1
  return Math.round(n * mul)
}

function cells(line: string): string[] {
  const out = line.split('|').map(c => c.trim())
  if (line.trim().startsWith('|')) out.shift()
  if (line.trim().endsWith('|')) out.pop()
  return out
}

/** "[Mayan](https://…)" or "**Mayan**" → "Mayan". */
export const movieName = (cell: string): string =>
  cell
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/[*_\\]/g, '')
    .trim()

const MONTHS = 'JanFebMarAprMayJunJulAugSepOctNovDec'

/**
 * "**D8** Dec10Thu" → {dn: 8, date}. The year is the one that puts the date
 * nearest to the update time (the post covers about −1…+21 days).
 *
 * As the crawler writes it (b-api reddit(): day − release + 1): D1 on release,
 * D0 the day before, "-D1" two days before; no D at all when the movie has no
 * release date (dn = NO_DAY).
 */
export function parseDay(
  cell: string,
  updated: Date,
): {dn: number; date: string} | null {
  const m = /(?:(-?)D(-?\d+)\s*)?([A-Z][a-z]{2})(\d{1,2})[A-Z][a-z]{2}/.exec(
    cell.replace(/\*/g, ''),
  )
  if (!m?.[3] || !m[4]) return null
  const dn = m[2] == null ? NO_DAY : (m[1] ? -1 : 1) * Number(m[2])
  const mon = MONTHS.indexOf(m[3]) / 3
  if (mon < 0 || !Number.isInteger(mon)) return null
  const ref = new Date(updated.getTime() + IST_MS)
  let best = ''
  let gap = Infinity
  for (const y of [-1, 0, 1].map(d => ref.getUTCFullYear() + d)) {
    const t = Date.UTC(y, mon, Number(m[4]))
    const d = Math.abs(t - ref.getTime())
    if (d < gap) {
      gap = d
      best = new Date(t).toISOString().slice(0, 10)
    }
  }
  return {date: best, dn}
}

/** The whole post; rows that do not parse are skipped. */
export function parseLive(markdown: string, now: Date = new Date()): LiveTable {
  const stamp = /last updated at\s*([0-9T:+\-.Z]+)/i.exec(markdown)?.[1] ?? ''
  const when = stamp && !Number.isNaN(Date.parse(stamp)) ? new Date(stamp) : now
  const lines = markdown.split(/\r?\n/)
  const head = lines.findIndex(l => /\|\s*movie\s*\|/i.test(`|${l}|`))
  if (head < 0) return {rows: [], updated: stamp}
  const names = cells(lines[head] ?? '').map(n =>
    n.toLowerCase().replace(/[^a-z]/g, ''),
  )
  const col = (name: string): number => names.indexOf(name)
  const at = {
    date: col('date'),
    gross: col('gross'),
    movie: col('movie'),
    occ: col('occupancy'),
    shows: col('shows'),
  }
  if (Object.values(at).some(i => i < 0)) return {rows: [], updated: stamp}
  const rows: LiveRow[] = []
  for (const line of lines.slice(head + 1)) {
    if (!line.includes('|')) {
      if (rows.length) break
      continue
    }
    if (/^[\s|:-]+$/.test(line)) continue // the --- separator
    const c = cells(line)
    const raw = movieName(c[at.movie] ?? '')
    const day = parseDay(c[at.date] ?? '', when)
    const occCell = c[at.occ] ?? ''
    const row = {
      booked: parseAmount(occCell.split('(')[0] ?? ''),
      date: day?.date ?? '',
      dn: day?.dn ?? 0,
      gross: parseAmount(c[at.gross] ?? ''),
      line: line.trim(),
      occ: Number(/\(([\d.]+)%\)/.exec(occCell)?.[1] ?? Number.NaN),
      raw,
      shows: parseAmount(c[at.shows] ?? ''),
    }
    if (
      raw &&
      day &&
      [row.booked, row.gross, row.occ, row.shows].every(Number.isFinite)
    )
      rows.push(row)
  }
  return {rows, updated: stamp}
}

/** Post ID ("1nccqjv", "t3_1nccqjv" or a post link) → "t3_1nccqjv"; '' if none. */
export function postId(text: string): string {
  const s = text.trim()
  const id =
    /\/comments\/([a-z0-9]+)/i.exec(s)?.[1] ??
    /^(?:t3_)?([a-z0-9]+)$/i.exec(s)?.[1]
  return id ? `t3_${id.toLowerCase()}` : ''
}

/** Escapes a cell for a markdown table. */
export const md = (s: string): string => s.replace(/[|\\]/g, m => `\\${m}`)

export type FinalRow = {
  raw: string
  shows: number
  booked: number
  occ: number
  gross: number
}

/** Default title pattern of the daily gross post; {date} is like Dec10Thu. */
export const GROSS_TITLE = '#Kerala #BoxOffice {date}'

/**
 * A title pattern → regex: the text is matched as written (spaces loosely) at
 * the start of the title; {date} is the day, like Dec10Thu. Null without {date}.
 */
export function titleRegex(pattern: string): RegExp | null {
  const p = pattern.trim()
  if (!p.includes('{date}')) return null
  const [before = '', after = ''] = p.split('{date}', 2)
  const esc = (s: string): string =>
    s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/g, '\\s+')
  return new RegExp(
    `^${esc(before)}([A-Z][a-z]{2})(\\d{1,2})([A-Z][a-z]{2})${esc(after)}`,
  )
}

/**
 * The crawler's daily gross post: title like "#Kerala #BoxOffice Dec10Thu #Mayan …"
 * (pattern in settings), stickied comment "| Movie | Shows | Occupancy↓ | Gross |"
 * with cells like "[Mayan](…) **D8**". Returns the day's final numbers, or null
 * when it is not one.
 */
export function parseFinal(
  title: string,
  body: string,
  now: Date = new Date(),
  pattern: string = GROSS_TITLE,
): {date: string; rows: FinalRow[]} | null {
  const tag = titleRegex(pattern)?.exec(title.trim())
  if (!tag?.[1] || !tag[2]) return null
  const day = parseDay(`${tag[1]}${tag[2]}${tag[3]}`, now)
  if (!day) return null
  const lines = body.split(/\r?\n/)
  const head = lines.findIndex(l => /\|\s*movie\s*\|/i.test(`|${l}|`))
  if (head < 0) return null
  const names = cells(lines[head] ?? '').map(n =>
    n.toLowerCase().replace(/[^a-z]/g, ''),
  )
  const col = (name: string): number => names.indexOf(name)
  const at = {
    gross: col('gross'),
    movie: col('movie'),
    occ: col('occupancy'),
    shows: col('shows'),
  }
  if (Object.values(at).some(i => i < 0) || col('date') >= 0) return null
  const rows: FinalRow[] = []
  for (const line of lines.slice(head + 1)) {
    if (!line.includes('|')) {
      if (rows.length) break
      continue
    }
    if (/^[\s|:-]+$/.test(line)) continue
    const c = cells(line)
    // "[Mayan](…) **D8**" / "**-D1**" / "**D0**" → "Mayan"
    const raw = movieName(c[at.movie] ?? '').replace(/\s+-?D-?\d+$/, '')
    const occCell = c[at.occ] ?? ''
    const row = {
      booked: parseAmount(occCell.split('(')[0] ?? ''),
      gross: parseAmount(c[at.gross] ?? ''),
      occ: Number(/\(([\d.]+)%\)/.exec(occCell)?.[1] ?? Number.NaN),
      raw,
      shows: parseAmount(c[at.shows] ?? ''),
    }
    if (
      raw &&
      [row.booked, row.gross, row.occ, row.shows].every(Number.isFinite)
    )
      rows.push(row)
  }
  return rows.length ? {date: day.date, rows} : null
}

/** IST hour (0–23) of an ISO time. */
/** The daily post waits for the live post's update until 12:15 AM IST. */
export const DAILY_WINDOW_MIN = 15

/** True when an update came between 12:00 and 12:15 AM IST. */
export const inDailyWindow = (iso: string): boolean => {
  const t = new Date(Date.parse(iso) + IST_MS)
  return t.getUTCHours() === 0 && t.getUTCMinutes() <= DAILY_WINDOW_MIN
}

export const istHour = (iso: string): number =>
  new Date(Date.parse(iso) + IST_MS).getUTCHours()

/** YYYY-MM-DD plus n days. */
export const addDays = (date: string, n: number): string =>
  new Date(Date.parse(`${date}T00:00:00Z`) + n * 86_400_000)
    .toISOString()
    .slice(0, 10)
