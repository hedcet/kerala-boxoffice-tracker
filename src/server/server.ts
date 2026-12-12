import type {IncomingMessage, ServerResponse} from 'node:http'
import {reddit, redis, settings} from '@devvit/web/server'
import type {PartialJsonValue, UiResponse} from '@devvit/web/shared'
import {
  type AdminReq,
  type AlertReq,
  APP_NAME,
  Endpoint,
  EndpointMethod,
  type InitRsp,
  type MeRsp,
  type MovieRsp,
} from '../shared/api.ts'
import {postDaily, repostDaily} from './daily.ts'
import {
  adminNames,
  chips,
  claim,
  dash,
  importFinals,
  importSetting,
  lastUpdated,
  milestones,
  movieDays,
  saveFinal,
  saveLive,
  todayView,
  toggle,
  weeks,
} from './store.ts'
import {
  GROSS_TITLE,
  inDailyWindow,
  istHour,
  type LiveTable,
  parseFinal,
  parseLive,
  postId,
  titleRegex,
  todayIST,
} from './table.ts'
import {
  dropOldAlerts,
  fanCount,
  isFan,
  onModMail,
  postTitle,
  sendAlerts,
  sendDigests,
  setAlert,
  TOOL_POST,
  viewer,
} from './watch.ts'

type Rsp = {status?: number; [key: string]: unknown}

const MAX_BODY = 1024 * 1024
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/
const NAME_MAX = 80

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

/** "12 AM" … the next scheduled crawler update after now (IST). */
export function nextSlot(now: Date = new Date()): string {
  const h = istHour(now.toISOString())
  const next = [10, 13, 16].find(s => s > h) ?? 0
  return next === 0 ? '12 AM' : next < 12 ? `${next} AM` : `${next - 12} PM`
}

/* ---------------- live post ---------------- */

async function readLive(): Promise<LiveTable | null> {
  const id = postId((await settings.get<string>('livePost')) ?? '')
  if (!id) return null
  const post = await reddit.getPostById(id as `t3_${string}`)
  return parseLive(post.body ?? '')
}

/** Reads the live post; on a new update: alerts, and the daily post after 12 AM. */
async function syncLive(): Promise<void> {
  const table = await readLive()
  if (!table) return
  if (!(await saveLive(table))) return
  console.log(`live post: ${table.rows.length} rows (${table.updated})`)
  await step('alerts', () => sendAlerts(table.updated))
  if (inDailyWindow(table.updated)) await step('daily', () => postDaily(table))
}

/* ---------------- menu, settings, triggers ---------------- */

// "Add KeralaBoxOffice Tracker": one tracker post per subreddit.
async function menuNewPost(): Promise<UiResponse> {
  const old = await redis.get(TOOL_POST)
  if (old) {
    try {
      const post = await reddit.getPostById(old as `t3_${string}`)
      if (!post.removed && post.authorName !== '[deleted]')
        return {
          navigateTo: post.url,
          showToast: {appearance: 'neutral', text: 'Tracker already added'},
        }
    } catch {
      // gone: make a new one
    }
  }
  const post = await reddit.submitCustomPost({title: await postTitle()})
  try {
    await post.approve()
    await post.distinguish()
  } catch (err) {
    console.error('approve/distinguish:', err)
  }
  await redis.set(TOOL_POST, post.id)
  return {
    navigateTo: post.url,
    showToast: {appearance: 'success', text: `${APP_NAME} Tracker added`},
  }
}

type Validation = {success: boolean; error?: string}
const settingValue = (body: unknown): string =>
  String((body as {value?: unknown}).value ?? '').trim()

async function validateLivePost(body: unknown): Promise<Validation> {
  const value = settingValue(body)
  if (!value) return {success: true}
  const id = postId(value)
  if (!id) return {error: 'Post ID only, like 1nccqjv', success: false}
  let text = ''
  try {
    text = (await reddit.getPostById(id as `t3_${string}`)).body ?? ''
  } catch {
    return {error: 'Post not found', success: false}
  }
  const table = parseLive(text)
  if (!table.rows.length) return {error: 'Post has no table', success: false}
  return {success: true} // read by the next sync (with alerts and the daily post)
}

async function validateInitialData(body: unknown): Promise<Validation> {
  const value = settingValue(body)
  if (!value) return {success: true}
  try {
    console.log(`initial data: ${await importFinals(value)} rows`)
    return {success: true}
  } catch (err) {
    return {
      error: err instanceof Error ? err.message : String(err),
      success: false,
    }
  }
}

/**
 * A new comment. The crawler's daily gross table gives a day's final numbers.
 * The comment is read again from Reddit (the request body is not trusted) and
 * accepted only from the account that writes the live post (the crawler).
 */
async function onComment(body: unknown): Promise<void> {
  const id = (body as {comment?: {id?: string}}).comment?.id
  const live = postId((await settings.get<string>('livePost')) ?? '')
  if (!id || !live) return
  const crawler = (
    await reddit.getPostById(live as `t3_${string}`)
  ).authorName.toLowerCase()
  const c = await reddit.getCommentById(
    (id.startsWith('t1_') ? id : `t1_${id}`) as `t1_${string}`,
  )
  if (c.authorName.toLowerCase() !== crawler) return
  const p = await reddit.getPostById(c.postId as `t3_${string}`)
  const pattern =
    (await settings.get<string>('grossTitlePattern'))?.trim() || GROSS_TITLE
  const final = parseFinal(p.title, c.body, new Date(), pattern)
  if (!final) return
  await saveFinal(final.date, final.rows)
  console.log(`final numbers ${final.date}: ${final.rows.length} movies`)
  await step('alerts', () => sendAlerts(''))
}

/* ---------------- views ---------------- */

const cleanName = (s: unknown): string =>
  String(s ?? '')
    .trim()
    .slice(0, NAME_MAX)

async function movieRsp(
  name: string,
  today: string,
  me: MeRsp,
): Promise<MovieRsp | Rsp> {
  const days = await movieDays(name, today)
  if (!days.length) return {error: 'Unknown movie', status: 404}
  const done = days.filter(d => !d.advance)
  const tomorrow = days.find(d => d.advance)
  let peak: (typeof done)[number] | null = null
  for (const d of done) if (!peak || d.gross > peak.gross) peak = d
  return {
    advance: tomorrow ? {dn: tomorrow.dn, gross: tomorrow.gross} : null,
    alerts: {count: await fanCount(name), on: await isFan(name, me.username)},
    days,
    milestones: milestones(days),
    name,
    peak: peak ? {dn: peak.dn, gross: peak.gross} : null,
    total: done.reduce((s, d) => s + d.gross, 0),
    weeks: weeks(days),
  }
}

// Internal endpoints are for Reddit (scheduler, triggers, menu, settings): a
// logged-in non-mod calling one from the page is refused. Triggers stay open:
// a fake call can only re-read the live post, re-read a comment from Reddit
// (accepted only from the crawler account), or answer a user's own thread.
const OPEN: string[] = [
  Endpoint.OnCommentCreate,
  Endpoint.OnModMail,
  Endpoint.OnPostUpdate,
]

async function route(req: IncomingMessage, out: ServerResponse): Promise<void> {
  const url = new URL(req.url ?? '/', 'http://localhost')
  const endpoint = url.pathname.slice(1) as Endpoint
  const q = url.searchParams
  if (EndpointMethod[endpoint] !== req.method)
    return writeJson(404, {error: 'not found', status: 404}, out)
  // the viewer is looked up once per request (two Reddit calls)
  let who: MeRsp | null = null
  const me = async (): Promise<MeRsp> => {
    who ??= await viewer()
    return who
  }
  if (endpoint.startsWith('internal/') && !OPEN.includes(endpoint)) {
    const v = await me()
    if (v.username && !v.isMod)
      return writeJson(403, {error: 'forbidden', status: 403}, out)
  }
  // Admin, and endpoints a mod triggers (menu, settings): mods only. Settings
  // saves and the menu always come with the mod who made them.
  const MODS: string[] = [
    Endpoint.Admin,
    Endpoint.AdminAct,
    Endpoint.OnMenuNewPost,
    Endpoint.OnMenuRepostDaily,
    Endpoint.ValidateGrossTitle,
    Endpoint.ValidateInitialData,
    Endpoint.ValidateLivePost,
  ]
  if (MODS.includes(endpoint) && !(await me()).isMod)
    return writeJson(403, {error: 'mods only', status: 403}, out)

  const today = todayIST()
  const d = q.get('d') ?? ''
  const day = DATE_RE.test(d) ? d : today
  let rsp: Rsp
  switch (endpoint) {
    case Endpoint.Init:
      // catches a missed update when the post opens (at most once a minute)
      if (await claim('initSync', 60)) await step('sync', syncLive)
      rsp = {
        dates: await chips(today),
        me: await me(),
        next: nextSlot(),
        today,
        updated: await lastUpdated(),
      } satisfies InitRsp
      break
    case Endpoint.Dash:
      rsp = await dash(day, today)
      break
    case Endpoint.Today:
      rsp = await todayView(day, today)
      break
    case Endpoint.Movie:
      rsp = await movieRsp(cleanName(q.get('n')), today, await me())
      break
    case Endpoint.Alert: {
      const b = (await readJson(req)) as Partial<AlertReq>
      rsp = await setAlert(await me(), cleanName(b.name), b.on === true)
      break
    }
    case Endpoint.Admin:
      rsp = {names: await adminNames(today)}
      break
    case Endpoint.AdminAct: {
      const b = (await readJson(req)) as Partial<AdminReq>
      const act = b.act === 'pin' || b.act === 'hide' ? b.act : null
      const names = Array.isArray(b.names)
        ? [...new Set(b.names.map(cleanName).filter(Boolean))].slice(0, 50)
        : []
      if (!act || !names.length) {
        rsp = {error: 'bad request', status: 400}
        break
      }
      await toggle(act, names)
      rsp = {names: await adminNames(today)}
      break
    }
    case Endpoint.OnMenuNewPost:
      rsp = await menuNewPost()
      break
    case Endpoint.OnMenuRepostDaily: {
      const text = await repostDaily()
      rsp = {
        showToast: {
          appearance: text.endsWith('reposted') ? 'success' : 'neutral',
          text,
        },
      }
      break
    }
    case Endpoint.OnPostUpdate: {
      const post = ((await readJson(req)) as {post?: {id?: string}}).post
      const live = postId((await settings.get<string>('livePost')) ?? '')
      if (post?.id && post.id === live) await syncLive()
      rsp = {}
      break
    }
    case Endpoint.OnCommentCreate:
      await step('comment', async () => onComment(await readJson(req)))
      rsp = {}
      break
    case Endpoint.OnModMail:
      await onModMail(await readJson(req))
      rsp = {}
      break
    case Endpoint.OnSchedulerSync:
      await step('import', importSetting)
      await step('sync', syncLive)
      await step('digests', sendDigests)
      rsp = {}
      break
    case Endpoint.OnSchedulerDaily: {
      // once a day (1 AM IST): catch a missed edit (a daily post still needs
      // an update stamped by 12:15 AM), then drop alerts of movies gone 14 days
      await step('sync', syncLive)
      const table = await readLive()
      if (table) await step('daily', () => postDaily(table))
      await step('old alerts', async () =>
        dropOldAlerts(new Set((await adminNames(today)).map(n => n.name))),
      )
      rsp = {}
      break
    }
    case Endpoint.OnSchedulerAlerts:
      await step('alerts', () => sendAlerts(''))
      rsp = {}
      break
    case Endpoint.ValidateLivePost:
      rsp = await validateLivePost(await readJson(req))
      break
    case Endpoint.ValidateGrossTitle: {
      const v = settingValue(await readJson(req))
      rsp =
        !v || titleRegex(v)
          ? {success: true}
          : {error: 'Must include {date}', success: false}
      break
    }
    case Endpoint.ValidateInitialData:
      rsp = await validateInitialData(await readJson(req))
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
