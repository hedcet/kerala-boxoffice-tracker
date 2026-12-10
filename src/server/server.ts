import type {IncomingMessage, ServerResponse} from 'node:http'
import {reddit, redis, settings} from '@devvit/web/server'
import type {PartialJsonValue, UiResponse} from '@devvit/web/shared'
import {
  type AdminReq,
  Endpoint,
  EndpointMethod,
  type FollowReq,
  type MeRsp,
  type MovieRsp,
  type MoviesRsp,
} from '../shared/api.ts'
import {isMidnightUpdate, postDaily} from './daily.ts'
import {
  dates,
  dayView,
  grossToDate,
  lastUpdated,
  movieHistory,
  rawNames,
  saveLive,
  setName,
} from './store.ts'
import {parseLive, postId, todayIST} from './table.ts'
import {follow, following, sendAlerts, TOOL_POST, viewer} from './watch.ts'

type Rsp = {status?: number; [key: string]: unknown}

const MAX_BODY = 1024 * 1024

async function readJson(req: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = []
  let size = 0
  for await (const chunk of req) {
    size += (chunk as Buffer).length
    if (size <= MAX_BODY) chunks.push(chunk as Buffer)
  }
  if (size > MAX_BODY) throw new Error('request body too large')
  const text = Buffer.concat(chunks).toString('utf8')
  return text ? JSON.parse(text) : {}
}

function writeJson(status: number, json: Rsp, rsp: ServerResponse): void {
  const body = JSON.stringify(json as PartialJsonValue)
  rsp.writeHead(status, {
    'Content-Length': Buffer.byteLength(body),
    'Content-Type': 'application/json',
  })
  rsp.end(body)
}

async function step(name: string, run: () => Promise<unknown>): Promise<void> {
  try {
    await run()
  } catch (err) {
    console.error(`${name}:`, err)
  }
}

/** Reads the live post; on a new update: alerts, and the daily post after 12 AM. */
async function syncLive(): Promise<boolean> {
  const id = postId((await settings.get<string>('livePost')) ?? '')
  if (!id) return false
  const post = await reddit.getPostById(id as `t3_${string}`)
  const table = parseLive(post.body ?? '')
  const fresh = await saveLive(table)
  console.log(`live post: ${table.rows.length} rows, ${fresh ? 'new' : 'seen'}`)
  if (fresh) {
    await step('alerts', sendAlerts)
    if (isMidnightUpdate(table.updated)) await step('daily', postDaily)
  }
  return fresh
}

// "Add Box Office Dashboard": one dashboard post per subreddit.
async function menuNewPost(): Promise<UiResponse> {
  const old = await redis.get(TOOL_POST)
  if (old) {
    try {
      const post = await reddit.getPostById(old as `t3_${string}`)
      if (!post.removed && post.authorName !== '[deleted]')
        return {
          navigateTo: post.url,
          showToast: {appearance: 'neutral', text: 'Dashboard already added'},
        }
    } catch {
      // gone: make a new one
    }
  }
  const title =
    (await settings.get<string>('postTitle'))?.trim() ||
    '🎬 Kerala Box Office Dashboard'
  const post = await reddit.submitCustomPost({title})
  try {
    await post.approve()
    await post.distinguish()
  } catch (err) {
    console.error('approve/distinguish:', err)
  }
  await redis.set(TOOL_POST, post.id)
  return {
    navigateTo: post.url,
    showToast: {appearance: 'success', text: 'Dashboard added'},
  }
}

async function validateLivePost(
  body: unknown,
): Promise<{success: boolean; error?: string}> {
  const value = String((body as {value?: unknown}).value ?? '').trim()
  if (!value) return {success: true}
  const id = postId(value)
  if (!id) return {error: 'Post ID like 1nccqjv', success: false}
  let text = ''
  try {
    text = (await reddit.getPostById(id as `t3_${string}`)).body ?? ''
  } catch {
    return {error: 'Post not found', success: false}
  }
  const table = parseLive(text)
  if (!table.rows.length)
    return {error: 'No box office table found', success: false}
  await saveLive(table) // stored right away
  return {success: true}
}

async function moviesRsp(me: MeRsp): Promise<MoviesRsp> {
  const mineList = me.username ? await following(me.username) : []
  const today = todayIST()
  const movies = [...(await movieHistory())].map(([name, rows]) => ({
    days: rows.length,
    first: rows[0]?.date ?? '',
    following: mineList.includes(name),
    gross: grossToDate(rows, today),
    last: rows.at(-1)?.date ?? '',
    name,
  }))
  movies.sort((a, b) => b.last.localeCompare(a.last) || b.gross - a.gross)
  return {movies}
}

async function movieRsp(me: MeRsp, name: string): Promise<MovieRsp | Rsp> {
  const rows = (await movieHistory()).get(name)
  if (!rows) return {error: 'Unknown movie', status: 404}
  let run = 0
  const today = todayIST()
  return {
    days: rows.map(r => {
      if (r.date <= today) run += r.gross
      return {...r, total: run}
    }),
    following: me.username
      ? (await following(me.username)).includes(name)
      : false,
    name,
  }
}

const OPEN: string[] = [Endpoint.OnPostUpdate]

async function route(req: IncomingMessage, out: ServerResponse): Promise<void> {
  const url = new URL(req.url ?? '/', 'http://localhost')
  const endpoint = url.pathname.slice(1) as Endpoint
  const q = url.searchParams
  if (EndpointMethod[endpoint] !== req.method)
    return writeJson(404, {error: 'not found', status: 404}, out)

  const adminOnly =
    endpoint === Endpoint.Admin || endpoint === Endpoint.AdminSet
  if (endpoint.startsWith('internal/') && !OPEN.includes(endpoint)) {
    const me = await viewer()
    if (me.username && !me.isMod)
      return writeJson(403, {error: 'forbidden', status: 403}, out)
  }
  if (adminOnly && !(await viewer()).isMod)
    return writeJson(403, {error: 'mods only', status: 403}, out)

  let rsp: Rsp
  switch (endpoint) {
    case Endpoint.Init:
      await step('sync', syncLive) // catches a missed update when the post opens
      rsp = {
        dates: await dates(),
        me: await viewer(),
        today: todayIST(),
        updated: await lastUpdated(),
      }
      break
    case Endpoint.Day:
      rsp = await dayView(q.get('d') ?? todayIST())
      break
    case Endpoint.Movies:
      rsp = await moviesRsp(await viewer())
      break
    case Endpoint.Movie:
      rsp = await movieRsp(await viewer(), q.get('n') ?? '')
      break
    case Endpoint.Follow: {
      const b = (await readJson(req)) as Partial<FollowReq>
      rsp = await follow(await viewer(), String(b.name ?? ''), !!b.on)
      break
    }
    case Endpoint.Admin:
      rsp = {names: await rawNames()}
      break
    case Endpoint.AdminSet: {
      const b = (await readJson(req)) as Partial<AdminReq>
      try {
        await setName(String(b.raw ?? ''), String(b.group ?? ''), !!b.hidden)
        rsp = {names: await rawNames()}
      } catch (err) {
        rsp = {
          error: err instanceof Error ? err.message : 'failed',
          status: 400,
        }
      }
      break
    }
    case Endpoint.OnMenuNewPost:
      rsp = await menuNewPost()
      break
    case Endpoint.OnPostUpdate: {
      const post = ((await readJson(req)) as {post?: {id?: string}}).post
      const live = postId((await settings.get<string>('livePost')) ?? '')
      if (post?.id && post.id === live) await syncLive()
      rsp = {}
      break
    }
    case Endpoint.OnSchedulerAlerts:
      await sendAlerts()
      rsp = {}
      break
    case Endpoint.OnSchedulerDaily:
      await step('sync', syncLive)
      await postDaily() // fallback when the 12 AM update was missed
      rsp = {}
      break
    case Endpoint.OnSchedulerSync:
      await step('sync', syncLive)
      rsp = {}
      break
    case Endpoint.ValidateLivePost:
      rsp = await validateLivePost(await readJson(req))
      break
    default:
      endpoint satisfies never
      rsp = {error: 'not found', status: 404}
  }
  writeJson(rsp.status ?? 200, rsp, out)
}

export async function onReq(
  req: IncomingMessage,
  out: ServerResponse,
): Promise<void> {
  try {
    await route(req, out)
  } catch (err) {
    console.error('server error;', err instanceof Error ? err.stack : err)
    writeJson(500, {error: 'server error', status: 500}, out)
  }
}
