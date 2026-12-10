// One post a day with that day's advance booking, made from the 12 AM update
// (or by the 01:00 IST job if that update is late). Plain text, so search
// engines can read it.

import {context, reddit, redis, settings} from '@devvit/web/server'
import {count, type DayRsp, inr} from '../shared/api.ts'
import {dayView, lastUpdated, movieHistory} from './store.ts'
import {md, todayIST} from './table.ts'

const posted = (date: string): string => `daily:${date}`

/** "2026-12-11" → "Fri, 11 Dec 2026". */
export const longDate = (date: string): string =>
  new Date(`${date}T00:00:00Z`).toLocaleDateString('en-GB', {
    day: 'numeric',
    month: 'short',
    timeZone: 'UTC',
    weekday: 'short',
    year: 'numeric',
  })

const istTime = (iso: string): string =>
  new Date(iso).toLocaleTimeString('en-IN', {
    hour: 'numeric',
    minute: '2-digit',
    timeZone: 'Asia/Kolkata',
  })

/** Gross of each movie on the tracked days before a date. */
export async function grossBefore(date: string): Promise<Map<string, number>> {
  const out = new Map<string, number>()
  for (const [name, rows] of await movieHistory())
    out.set(
      name,
      rows.filter(r => r.date < date).reduce((s, r) => s + r.gross, 0),
    )
  return out
}

export function dailyText(
  day: DayRsp,
  updated: string,
  url: string,
  before: Map<string, number> = new Map(),
): string {
  const t = day.total
  const prev = (name: string): number => before.get(name) ?? 0
  const allPrev = day.rows.reduce((s, r) => s + prev(r.name), 0)
  const lines = [
    `Advance booking in Kerala for **${longDate(day.date)}**, as of ${updated ? istTime(updated) : '12 AM'} IST.`,
    `**Total: ${inr(t.gross)}** from ${count(t.shows)} shows, ${count(t.booked)} tickets (${t.occ.toFixed(1)}% occupancy), ${day.rows.length} movies.`,
    `**Running total of these movies: ${inr(allPrev + t.gross)}** (${inr(allPrev)} from earlier days + ${inr(t.gross)} today).`,
    [
      '| # | Movie | Day | Shows | Booked | Occupancy | Gross | Till yesterday | Total |',
      '|--:|---|--:|--:|--:|--:|--:|--:|--:|',
      ...day.rows.map(
        (r, i) =>
          `| ${i + 1} | ${md(r.name)} | D${r.dn} | ${count(r.shows)} | ${count(r.booked)} | ${r.occ.toFixed(1)}% | ${inr(r.gross)} | ${inr(prev(r.name))} | ${inr(prev(r.name) + r.gross)} |`,
      ),
    ].join('\n'),
    'Total = tracked days before today + today. Only movies in at least 15 cinemas with 30+ shows are tracked, so totals are lower than the real collection. Numbers are estimates from online booking and will change through the day.',
    url ? `Charts, history and gross alerts: ${url}` : '',
  ]
  return lines.filter(Boolean).join('\n\n')
}

/** Posts today's advance booking once (if switched on). */
export async function postDaily(): Promise<void> {
  const sub = context.subredditName
  if (!sub || !(await settings.get<boolean>('dailyPost'))) return
  const date = todayIST()
  if (await redis.get(posted(date))) return
  const day = await dayView(date)
  if (!day.rows.length) return
  const tool = await redis.get('tool_post')
  const url = tool
    ? `https://www.reddit.com/r/${sub}/comments/${tool.replace(/^t3_/, '')}/`
    : ''
  await redis.set(posted(date), 'posting', {
    expiration: new Date(Date.now() + 36 * 3600_000),
  })
  try {
    const post = await reddit.submitPost({
      subredditName: sub,
      text: dailyText(day, await lastUpdated(), url, await grossBefore(date)),
      title: `Kerala Box Office: advance booking for ${longDate(date)} (${inr(day.total.gross)})`,
    })
    await redis.set(posted(date), post.id, {
      expiration: new Date(Date.now() + 36 * 3600_000),
    })
    try {
      await post.approve()
      await post.distinguish()
    } catch (err) {
      console.error('approve/distinguish:', err)
    }
    console.log(`daily post ${date}: ${post.id}`)
  } catch (err) {
    await redis.del(posted(date)) // try again at the next chance
    throw err
  }
}

/** The update just read came between 00:00 and 01:59 IST: the advance booking one. */
export function isMidnightUpdate(updated: string): boolean {
  if (!updated) return false
  const h = new Date(Date.parse(updated) + 5.5 * 3600_000).getUTCHours()
  return h < 2
}
