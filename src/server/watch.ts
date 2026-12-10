// Follow a movie: a message from the subreddit when its gross to date passes
// ₹1Cr, ₹5Cr, ₹10Cr… (MILESTONES). Same idea as the CBFC Tracker watchlist.
//
// Redis layout
//   fans:<name>  hash  username → '1'
//   mine:<user>  hash  name → '1'
//   told:<name>  str   milestones already announced (count)

import {context, reddit, redis} from '@devvit/web/server'
import {
  type FollowRsp,
  inr,
  MAX_FOLLOW,
  type MeRsp,
  MILESTONES,
} from '../shared/api.ts'
import {grossToDate, movieHistory} from './store.ts'

const fans = (name: string): string => `fans:${name}`
const mine = (user: string): string => `mine:${user}`
const told = (name: string): string => `told:${name}`
export const TOOL_POST = 'tool_post'

/** Who is looking at the post. */
export async function viewer(): Promise<MeRsp> {
  const user = await reddit.getCurrentUser()
  if (!user) return {isMod: false, username: null}
  const perms = context.subredditName
    ? await user.getModPermissionsForSubreddit(context.subredditName)
    : []
  return {isMod: perms.length > 0, username: user.username}
}

/** How many milestones a gross has passed. */
export const reached = (gross: number): number =>
  MILESTONES.filter(m => gross >= m).length

export const following = async (user: string): Promise<string[]> =>
  (await redis.hKeys(mine(user))).sort()

export async function follow(
  me: MeRsp,
  name: string,
  on: boolean,
): Promise<FollowRsp> {
  if (!me.username) return {error: 'Log in to follow', status: 401}
  const user = me.username
  if (on) {
    const history = await movieHistory()
    const rows = history.get(name)
    if (!rows) return {error: 'Unknown movie', status: 404}
    const now = await following(user)
    if (!now.includes(name) && !me.isMod && now.length >= MAX_FOLLOW)
      return {error: `Follow up to ${MAX_FOLLOW} movies`, status: 400}
    // milestones already passed are not news: start from here
    if (!(await redis.get(told(name))))
      await redis.set(told(name), String(reached(grossToDate(rows))))
    await redis.hSet(fans(name), {[user]: '1'})
    await redis.hSet(mine(user), {[name]: '1'})
  } else {
    await redis.hDel(fans(name), [user])
    await redis.hDel(mine(user), [name])
  }
  return {following: await following(user)}
}

async function trackerUrl(): Promise<string> {
  const id = await redis.get(TOOL_POST)
  return id && context.subredditName
    ? `https://www.reddit.com/r/${context.subredditName}/comments/${id.replace(/^t3_/, '')}/`
    : ''
}

async function send(
  user: string,
  subject: string,
  body: string,
): Promise<void> {
  const sub = context.subredditName
  if (!sub) return
  try {
    await reddit.modMail.createConversation({
      body,
      isAuthorHidden: true, // from the subreddit, not the app account
      subject: subject.slice(0, 100),
      subredditName: sub,
      to: user,
    })
  } catch (err) {
    console.error(`alert to ${user}:`, err)
  }
}

/** After an update: tell fans of every movie that passed a new milestone. */
export async function sendAlerts(): Promise<void> {
  const history = await movieHistory()
  const url = await trackerUrl()
  for (const [name, rows] of history) {
    const users = await redis.hKeys(fans(name))
    if (!users.length) continue
    const gross = grossToDate(rows)
    const now = reached(gross)
    const was = Number((await redis.get(told(name))) ?? now)
    if (now <= was) continue
    await redis.set(told(name), String(now)) // first: a crash never sends twice
    const mark = inr(MILESTONES[now - 1] ?? 0)
    const body = [
      `**${name}** has crossed **${mark}** gross in Kerala (${inr(gross)} so far, estimate from tracked shows).`,
      url ? `See the numbers or stop alerts: ${url}` : '',
    ]
      .filter(Boolean)
      .join('\n\n')
    for (const user of users) await send(user, `${name} crossed ${mark}`, body)
    console.log(`alert: ${name} ${mark} → ${users.length} users`)
  }
}
