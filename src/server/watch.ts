// Movie alerts: the bell on the movie page. A message from the subreddit each
// time a movie's total (all days so far + tomorrow's advance) passes another
// ₹10Cr. Limits and grouping are CBFC Tracker's: at most 2 messages an hour and
// 8 a day per user; more go out as one grouped message (hourly, or daily).
//
// Redis layout
//   fans:<name>  hash  username → '1'
//   tracked      hash  movie name → '1' (movies with at least one bell on)
//   step:<name>  str   last ₹10Cr step alerted for the movie
//   dm:<user>    str   modmail conversation id of the user's alerts
//   dmc:<id>     str   username of an alerts conversation
//   ack:<user>   str   set for a day after an automatic answer to a reply
//   rate         hash  username → JSON [times] of messages in the last day
//   digest       hash  username → JSON Held
//   mode         hash  username → JSON {at, m: 'hourly' | 'daily'}

import {context, reddit, redis, settings} from '@devvit/web/server'
import {
  type AlertRsp,
  APP_NAME,
  count,
  inr,
  type MeRsp,
  STEP,
} from '../shared/api.ts'
import {activeNames, alertTotal, claim} from './store.ts'
import {istHour, todayIST} from './table.ts'

export const TOOL_POST = 'tool_post'
const fans = (name: string): string => `fans:${name}`
const stepKey = (name: string): string => `step:${name}`
const dm = (user: string): string => `dm:${user}`
const dmc = (id: string): string => `dmc:${id.replace(/^.*_/, '')}`
const TRACKED = 'tracked'
const RATE = 'rate'
const DIGEST = 'digest'
const MODE = 'mode'
const HOUR_MS = 3600_000
const DAY_MS = 24 * HOUR_MS
const PER_HOUR = 2
const PER_DAY = 8
const SLACK_MS = 5 * 60_000
const MAX_LINES = 5
const BR = '  \n'

type Line = {name: string; text: string}
type State = 'on' | 'off'
type Held = {lines: Line[]; msgs: number; notes: Record<string, State>}
type Mode = {at: number; m: 'daily' | 'hourly'}

export const DEFAULT_TITLE = `🎬 ${APP_NAME}: Live Tracking & Alerts`
export const postTitle = async (): Promise<string> =>
  (await settings.get<string>('postTitle'))?.trim() || DEFAULT_TITLE

/** Who is looking at the post. */
export async function viewer(): Promise<MeRsp> {
  const user = await reddit.getCurrentUser()
  if (!user) return {isMod: false, username: null}
  const perms = context.subredditName
    ? await user.getModPermissionsForSubreddit(context.subredditName)
    : []
  return {isMod: perms.length > 0, username: user.username}
}

export const fanCount = async (name: string): Promise<number> =>
  redis.hLen(fans(name))

export const isFan = async (
  name: string,
  user: string | null,
): Promise<boolean> => !!user && (await redis.hGet(fans(name), user)) != null

async function trackerUrl(): Promise<string> {
  const id = await redis.get(TOOL_POST)
  const sub = context.subredditName ?? ''
  return id
    ? `https://www.reddit.com/r/${sub}/comments/${id.replace(/^t3_/, '')}/`
    : `https://www.reddit.com/r/${sub}/`
}

/* ---------------- message text ---------------- */

/** "**Mayan** · ₹30.5Cr Tracked (1.6L Bookings)" */
export const movieLine = (
  name: string,
  t: {gross: number; booked: number; released: boolean},
): string =>
  `**${name}** · ${inr(t.gross)} ${t.released ? 'Tracked' : 'Advance'} (${count(t.booked)} Bookings)`

/** Movie lines sorted by name, at most 5, then "+N more". */
export function linesText(lines: Line[]): string {
  const sorted = [...lines].sort((a, b) => a.name.localeCompare(b.name))
  const more = sorted.length - MAX_LINES
  return [
    ...sorted.slice(0, MAX_LINES).map(l => l.text),
    ...(more > 0 ? [`+${more} more`] : []),
  ].join(BR)
}

const slot = (h: number): string =>
  h === 0 ? '12 AM' : h < 12 ? `${h} AM` : h === 12 ? '12 PM' : `${h - 12} PM`

export const updateText = (iso: string): string =>
  `${slot(istHour(iso))} update`

const onText = (name: string, url: string): string =>
  [
    `**Alerts on: ${name}**`,
    `🔔 Alerts **ON** every ${inr(STEP)} gross.`,
    `Not interested? [Unsubscribe](${url})`,
  ].join(BR)

const offText = (name: string): string =>
  [`**Alerts off: ${name}**`, '🔕 Alerts **OFF**.'].join(BR)

function notesText(notes: [string, State][], url: string): string {
  const of = (st: State): string =>
    notes
      .filter(([, s]) => s === st)
      .map(([n]) => n)
      .sort()
      .join(', ')
  const on = of('on')
  const off = of('off')
  return [
    ...(on ? [`🔔 Alerts **ON**: ${on}`] : []),
    ...(off ? [`🔕 Alerts **OFF**: ${off}`] : []),
    ...(on ? [`Not interested? [Unsubscribe](${url})`] : []),
  ].join(BR)
}

const digestHead = (n: number, m: Mode['m']): string =>
  `📦 **${n} update${n === 1 ? '' : 's'}, grouped** · ${
    m === 'daily'
      ? `Max ${PER_DAY} messages/day`
      : `Max ${PER_HOUR} messages/hour`
  }`

/* ---------------- sending, limits, grouping (as CBFC Tracker) ---------------- */

async function send(user: string, body: string): Promise<boolean> {
  const sub = context.subredditName
  if (!sub) return false
  try {
    let id = await redis.get(dm(user))
    if (id) {
      try {
        await reddit.modMail.reply({
          body,
          conversationId: id,
          isAuthorHidden: true,
        })
      } catch (err) {
        console.error(`modmail reply to ${user}:`, err)
        id = undefined
      }
    }
    if (!id) {
      const rsp = await reddit.modMail.createConversation({
        body,
        isAuthorHidden: true,
        subject: (await postTitle()).slice(0, 100),
        subredditName: sub,
        to: user,
      })
      id = rsp.conversation.id
      if (!id) return true
      await redis.set(dm(user), id)
    }
    await redis.set(dmc(id), user)
    try {
      await reddit.modMail.archiveConversation(id)
    } catch {
      // stays in the inbox
    }
    return true
  } catch (err) {
    console.error(`modmail to ${user}:`, err)
    return false
  }
}

async function recentTimes(user: string): Promise<number[]> {
  const json = await redis.hGet(RATE, user)
  const since = Date.now() - DAY_MS
  return (json ? (JSON.parse(json) as number[]) : []).filter(t => t > since)
}

async function getMode(user: string): Promise<Mode | null> {
  const json = await redis.hGet(MODE, user)
  return json ? (JSON.parse(json) as Mode) : null
}

async function getHeld(user: string): Promise<Held> {
  const json = await redis.hGet(DIGEST, user)
  return json ? (JSON.parse(json) as Held) : {lines: [], msgs: 0, notes: {}}
}

async function canSend(user: string): Promise<boolean> {
  if (await getMode(user)) return false
  const times = await recentTimes(user)
  const hour = times.filter(t => t > Date.now() - HOUR_MS).length
  return hour < PER_HOUR && times.length < PER_DAY
}

async function deliver(user: string, body: string): Promise<boolean> {
  const times = await recentTimes(user)
  if (!(await send(user, body))) return false
  await redis.hSet(RATE, {[user]: JSON.stringify([...times, Date.now()])})
  return true
}

// held for the grouped message: the latest line per movie, the last ON/OFF per movie
async function hold(
  user: string,
  add: Line[],
  notes: Held['notes'] = {},
): Promise<void> {
  const mode = await getMode(user)
  const daily =
    mode?.m === 'daily' || (await recentTimes(user)).length >= PER_DAY
  if (!mode || (daily && mode.m !== 'daily'))
    await redis.hSet(MODE, {
      [user]: JSON.stringify({at: Date.now(), m: daily ? 'daily' : 'hourly'}),
    })
  const held = await getHeld(user)
  const lines = new Map(held.lines.map(l => [l.name, l]))
  for (const l of add) lines.set(l.name, l)
  const next: Held = {
    lines: [...lines.values()],
    msgs: held.msgs + 1,
    notes: {...held.notes, ...notes},
  }
  await redis.hSet(DIGEST, {[user]: JSON.stringify(next)})
}

const told = (user: string): string => `told:${user}`

async function setTold(user: string, notes: [string, State][]): Promise<void> {
  const on = notes.filter(([, s]) => s === 'on').map(([n]) => [n, '1'])
  const off = notes.filter(([, s]) => s === 'off').map(([n]) => n)
  if (on.length) await redis.hSet(told(user), Object.fromEntries(on))
  if (off.length) await redis.hDel(told(user), off)
}

async function note(user: string, name: string, state: State): Promise<void> {
  const body = state === 'on' ? onText(name, await trackerUrl()) : offText(name)
  if ((await canSend(user)) && (await deliver(user, body)))
    return setTold(user, [[name, state]])
  await hold(user, [], {[name]: state})
}

/* ---------------- bell on / off ---------------- */

export async function setAlert(
  me: MeRsp,
  name: string,
  on: boolean,
): Promise<AlertRsp> {
  if (!me.username) return {error: 'Log in to get alerts', status: 401}
  const user = me.username
  const was = await isFan(name, user)
  if (on && !was) {
    const t = await alertTotal(name, todayIST())
    if (!t) return {error: 'Unknown movie', status: 404}
    // steps already passed are not news: start from here
    if ((await redis.get(stepKey(name))) == null)
      await redis.set(stepKey(name), String(Math.floor(t.gross / STEP)))
    await redis.hSet(fans(name), {[user]: '1'})
    await redis.hSet(TRACKED, {[name]: '1'})
    await note(user, name, 'on')
  } else if (!on && was) {
    await redis.hDel(fans(name), [user])
    await note(user, name, 'off')
  }
  return {count: await fanCount(name), on}
}

/** After an update: one message per follower with every movie that passed a step. */
export async function sendAlerts(updated: string): Promise<void> {
  const today = todayIST()
  const byUser = new Map<string, Line[]>()
  for (const name of await activeNames(today)) {
    const users = await redis.hKeys(fans(name))
    if (!users.length) continue
    const t = await alertTotal(name, today)
    if (!t) continue
    const step = Math.floor(t.gross / STEP)
    const was = Number((await redis.get(stepKey(name))) ?? step)
    if (step <= was) {
      if ((await redis.get(stepKey(name))) == null)
        await redis.set(stepKey(name), String(step))
      continue
    }
    // claimed first: a crash or a second request never sends twice
    if (!(await claim(`stepClaim:${name}:${step}`, 30 * 86_400))) continue
    await redis.set(stepKey(name), String(step))
    const line = {name, text: movieLine(name, t)}
    for (const u of users) byUser.set(u, [...(byUser.get(u) ?? []), line])
  }
  const tail = updated ? updateText(updated) : ''
  for (const [user, lines] of byUser) {
    const body = [linesText(lines), ...(tail ? [tail] : [])].join(BR)
    if (!((await canSend(user)) && (await deliver(user, body))))
      await hold(user, lines)
  }
  if (byUser.size) console.log(`alerts: ${byUser.size} users`)
}

/** Every hour: grouped messages (hourly mode each hour, daily mode once a day). */
/**
 * Once a day: a movie gone from the live post for 14 days drops its alerts
 * (nobody can reach its page to turn the bell off any more). Only movies with
 * a bell on are checked, so this stays small.
 */
export async function dropOldAlerts(recent: Set<string>): Promise<void> {
  for (const name of await redis.hKeys(TRACKED)) {
    if (recent.has(name)) continue
    await redis.del(fans(name), stepKey(name))
    await redis.hDel(TRACKED, [name])
    console.log(`alerts dropped: ${name} (not in the last 14 days)`)
  }
}

export async function sendDigests(): Promise<void> {
  const now = Date.now()
  for (const [user, json] of Object.entries(await redis.hGetAll(MODE))) {
    try {
      const mode = JSON.parse(json) as Mode
      const period = mode.m === 'daily' ? DAY_MS : HOUR_MS
      const full = now - mode.at >= period - SLACK_MS
      if (mode.m === 'daily' && !full) continue
      const held = await getHeld(user)
      const last = await redis.hGetAll(told(user))
      const notes = Object.entries(held.notes).filter(
        ([name, state]) => (last[name] ? 'on' : 'off') !== state,
      )
      const parts = notes.length ? [notesText(notes, await trackerUrl())] : []
      if (held.lines.length) parts.push(linesText(held.lines))
      if (parts.length) {
        const n = notes.length + held.lines.length
        const body = [digestHead(n, mode.m), ...parts].join('\n\n')
        if (!(await deliver(user, body))) continue
        await setTold(user, notes)
      }
      await redis.hDel(DIGEST, [user])
      const limit = mode.m === 'daily' ? PER_DAY : PER_HOUR
      if (full && held.msgs <= limit) await redis.hDel(MODE, [user])
      else await redis.hSet(MODE, {[user]: JSON.stringify({...mode, at: now})})
    } catch (err) {
      console.error(`grouped message for ${user}:`, err)
    }
  }
}

const REPLY = '🤖 **Automated alerts thread** · Replies aren’t read, sorry.'

/** A reply in an alerts thread: one automatic answer a day. */
export async function onModMail(body: unknown): Promise<void> {
  const b = body as {
    conversationId?: string
    messageAuthor?: {name?: string}
    messageAuthorType?: string
  }
  const id = b.conversationId
  if (b.messageAuthorType !== 'participant_user' || !id) return
  const user = await redis.get(dmc(id))
  if (!user || (b.messageAuthor?.name && b.messageAuthor.name !== user)) return
  try {
    if (!(await redis.get(`ack:${user}`))) {
      await redis.set(`ack:${user}`, '1', {
        expiration: new Date(Date.now() + DAY_MS),
      })
      await reddit.modMail.reply({
        body: REPLY,
        conversationId: id,
        isAuthorHidden: true,
      })
    }
  } catch (err) {
    console.error('auto answer:', err)
  }
  // archived again, so modmail stays clean (as CBFC Tracker)
  try {
    await reddit.modMail.archiveConversation(id)
  } catch {
    // not archivable
  }
}
