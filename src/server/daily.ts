// One post a day with that day's advance booking, from the 12 AM update (or by
// the 01:00 IST job if that update is late). Plain text, so search engines can
// read it:
//   KeralaBoxOffice · Dec11Fri · ₹37L Advance (19.6K Bookings) · ▲12%
//   | # | Movie | Date | Shows | Occupancy↓ | Gross |   (the live post's rows for that date)
//   [rebrand.ly/kbo-live](https://rebrand.ly/kbo-live) · last updated at …

import {context, reddit, redis} from '@devvit/web/server'
import {APP_NAME, count, inr, postDate} from '../shared/api.ts'
import {claim, isHidden, midnightTotal} from './store.ts'
import {addDays, inDailyWindow, type LiveTable, todayIST} from './table.ts'

const posted = (date: string): string => `daily:${date}`
const LINK = 'rebrand.ly/kbo-live'

/** "▲12%" / "▼8%", or '' when there is nothing to compare with. */
export function changeText(now: number, before: number | null): string {
  if (!before || before <= 0) return ''
  const p = Math.round(((now - before) / before) * 100)
  return `${p >= 0 ? '▲' : '▼'}${Math.abs(p)}%`
}

/** Title, table and footer of the daily post; null when the date has no rows. */
export function dailyText(
  date: string,
  table: LiveTable,
  hidden: Set<string>,
  before: number | null,
  link: string,
): {title: string; text: string; gross: number} | null {
  const rows = table.rows.filter(r => r.date === date && !hidden.has(r.raw))
  if (!rows.length) return null
  const gross = rows.reduce((s, r) => s + r.gross, 0)
  const booked = rows.reduce((s, r) => s + r.booked, 0)
  const change = changeText(gross, before)
  const title = [
    APP_NAME,
    postDate(date),
    `${inr(gross)} Advance (${count(booked)} Bookings)`,
    ...(change ? [change] : []),
  ].join(' · ')
  // the live post's own rows, numbered, in the live post's order
  const lines = [
    '| # | Movie | Date | Shows | Occupancy↓ | Gross |',
    '| -: | :- | :- | -: | -: | -: |',
    ...rows.map((r, i) => `| ${i + 1} ${r.line}`),
  ].join('\n')
  const url = link.replace(/^https?:\/\//, '')
  const footer = [
    ...(url ? [`[${url}](https://${url})`] : []),
    ...(table.updated ? [`last updated at ${table.updated}`] : []),
  ].join(' · ')
  return {gross, text: [lines, footer].filter(Boolean).join('\n\n'), title}
}

/** Posts today's advance booking once, from the live post's update between 12:00 and 12:15 AM IST. */
export async function postDaily(table: LiveTable): Promise<void> {
  const sub = context.subredditName
  if (!sub) return
  const date = todayIST()
  // only the 12 AM update of today: an older table would post stale numbers
  // only the update that came by 12:15 AM; none by then: no daily post
  if (
    !inDailyWindow(table.updated) ||
    todayIST(new Date(table.updated)) !== date
  )
    return
  if (await redis.get(posted(date))) return
  const hidden = new Set<string>()
  for (const r of table.rows) if (await isHidden(r.raw)) hidden.add(r.raw)
  const yesterday = await redis.get(`dailyGross:${addDays(date, -1)}`)
  const before = yesterday
    ? Number(yesterday)
    : await midnightTotal(addDays(date, -1))
  const out = dailyText(date, table, hidden, before, LINK)
  if (!out) return
  const expiration = new Date(Date.now() + 3 * 86_400_000)
  // two requests at once: only one posts
  if (!(await claim(`dailyClaim:${date}`, 600))) return
  await redis.set(posted(date), 'posting', {expiration})
  try {
    const post = await reddit.submitPost({
      subredditName: sub,
      text: out.text,
      title: out.title,
    })
    await redis.set(posted(date), post.id, {expiration})
    await redis.set(`dailyGross:${date}`, String(out.gross), {expiration})
    try {
      await post.approve()
      await post.distinguish()
    } catch (err) {
      console.error('approve/distinguish:', err)
    }
    console.log(`daily post ${date}: ${post.id}`)
  } catch (err) {
    await redis.del(posted(date), `dailyClaim:${date}`) // try again next time
    throw err
  }
}

/**
 * Mod menu "Repost advance booking": posts today's advance booking post again,
 * same title, table and footer, unchanged. For when Reddit removed the first
 * one (Dec 12: "Banned Domain" for its rebrand.ly link; this checks it again).
 */
export async function repostDaily(): Promise<string> {
  const sub = context.subredditName
  const date = todayIST()
  const id = await redis.get(posted(date))
  if (!sub || !id?.startsWith('t3_')) return 'No advance booking post today'
  const old = await reddit.getPostById(id as `t3_${string}`)
  const text = old.body ?? ''
  if (!text.trim() || text === '[removed]') return 'Couldn’t read today’s post'
  // two taps at once: only one posts
  if (!(await claim(`repostClaim:${date}`, 60))) return 'Already reposting'
  const post = await reddit.submitPost({
    subredditName: sub,
    text,
    title: old.title,
  })
  const expiration = new Date(Date.now() + 3 * 86_400_000)
  await redis.set(posted(date), post.id, {expiration})
  try {
    await post.approve()
    await post.distinguish()
  } catch (err) {
    console.error('approve/distinguish:', err)
  }
  console.log(`daily post ${date} reposted: ${post.id} (was ${id})`)
  return 'Advance booking reposted'
}
