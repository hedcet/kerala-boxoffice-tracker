import type {IncomingMessage, ServerResponse} from 'node:http'
import {context, reddit, redis, scheduler, settings} from '@devvit/web/server'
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
import {postDaily} from './daily.ts'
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
/** A real calendar date ("2026-13-99" is not; it falls back to today). */
const realDate = (d: string): boolean =>
  DATE_RE.test(d) &&
  !Number.isNaN(Date.parse(d)) &&
  new Date(`${d}T00:00:00Z`).toISOString().slice(0, 10) === d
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

/* ---------------- final numbers: the daily gross post ---------------- */
// Read only from a daily gross post by the crawler (title pattern in
// settings): its body, else its sticky comment by the crawler. The crawler
// pins its comment after posting it: the pin (a mod action) makes the app
// read it right away; as a backup it also looks 2 minutes after the post or a
// comment arrives, then every 5 minutes, 3 times in all.
// Post and comments are read from Reddit (a trigger's body is not trusted).

const FINAL_TRIES = 3

type RedditPost = Awaited<ReturnType<typeof reddit.getPostById>>

/** The live post's author: the crawler account (lowercase), or ''. */
async function crawlerName(): Promise<string> {
  const live = postId((await settings.get<string>('livePost')) ?? '')
  if (!live) return ''
  return (
    await reddit.getPostById(live as `t3_${string}`)
  ).authorName.toLowerCase()
}

/** The post, when it is a daily gross post by the crawler; else null. */
async function grossPost(
  id: string,
): Promise<{post: RedditPost; crawler: string; pattern: string} | null> {
  const crawler = await crawlerName()
  if (!crawler || !id.startsWith('t3_')) return null
  const post = await reddit.getPostById(id as `t3_${string}`)
  if (post.authorName.toLowerCase() !== crawler) return null
  const pattern =
    (await settings.get<string>('grossTitlePattern'))?.trim() || GROSS_TITLE
  if (!titleRegex(pattern)?.test(post.title.trim())) return null
  return {crawler, pattern, post}
}

/** Looks at that post again a little later (once per post and try). */
async function checkFinalLater(id: string, attempt: number): Promise<void> {
  if (!(await claim(`finalJob:${id}:${attempt}`, 3600))) return
  await scheduler.runJob({
    data: {attempt, postId: id},
    name: 'final',
    runAt: new Date(Date.now() + (attempt === 1 ? 2 : 5) * 60_000),
  })
}

/** Trigger: a new post, or a new comment, on a daily gross post by the crawler. */
async function onGrossActivity(raw: string | undefined): Promise<void> {
  if (!raw) return
  const id = raw.startsWith('t3_') ? raw : `t3_${raw}`
  if (await grossPost(id)) await checkFinalLater(id, 1)
}

async function onComment(body: unknown): Promise<void> {
  const id = (body as {comment?: {id?: string}}).comment?.id
  if (!id) return
  const c = await reddit.getCommentById(
    (id.startsWith('t1_') ? id : `t1_${id}`) as `t1_${string}`,
  )
  await onGrossActivity(c.postId)
}

/** The post body's table, else the crawler's sticky comment's; true once read. */
async function tryFinal(id: string): Promise<boolean> {
  const gross = await grossPost(id)
  if (!gross) return true // not a daily gross post: nothing to wait for
  const {crawler, pattern, post} = gross
  let text = post.body ?? ''
  let final = parseFinal(post.title, text, new Date(), pattern)
  if (!final) {
    const comments = await reddit
      .getComments({limit: 100, pageSize: 100, postId: post.id})
      .all()
    const sticky = comments.find(
      c => c.stickied && c.authorName.toLowerCase() === crawler,
    )
    text = sticky?.body ?? ''
    if (sticky) final = parseFinal(post.title, text, new Date(), pattern)
  }
  if (!final) return false
  // the same table seen again (sticky event, then the backup check): skip
  const seen = `finalSeen:${id}`
  const sum = String(text.length) + text.slice(-64)
  if ((await redis.get(seen)) === sum) return true
  // the table's own "last updated at …" time, else now
  const stamp = /last updated at\s*([0-9T:+\-.Z]+)/i.exec(text)?.[1] ?? ''
  const at =
    stamp && !Number.isNaN(Date.parse(stamp)) ? stamp : new Date().toISOString()
  await saveFinal(final.date, final.rows, at)
  await redis.set(seen, sum, {
    expiration: new Date(Date.now() + 7 * 86_400_000),
  })
  console.log(`final numbers ${final.date}: ${final.rows.length} movies`)
  await step('alerts', () => sendAlerts(''))
  return true
}

/** Scheduled backup check: tries again later until FINAL_TRIES. */
async function readFinal(body: unknown): Promise<void> {
  const data = (body as {data?: {postId?: unknown; attempt?: unknown}}).data
  const id = String(data?.postId ?? '')
  const attempt = Number(data?.attempt) || 1
  if (await tryFinal(id)) return
  if (attempt < FINAL_TRIES) await checkFinalLater(id, attempt + 1)
  else console.log(`final numbers: no table in ${id} or its sticky comment`)
}

/**
 * 1 AM job: the newest daily gross posts by the crawler (last day and a half)
 * are read again, in case their trigger, pin event and backup checks were all
 * missed. A table already read is skipped.
 */
async function catchMissedFinal(): Promise<void> {
  const sub = context.subredditName
  const crawler = await crawlerName()
  if (!sub || !crawler) return
  const since = Date.now() - 36 * 3600_000
  const re = titleRegex(
    (await settings.get<string>('grossTitlePattern'))?.trim() || GROSS_TITLE,
  )
  const posts = await reddit
    .getNewPosts({limit: 25, pageSize: 25, subredditName: sub})
    .all()
  // the listing already has author, title and time: only matching posts are
  // read again (1 or 2 a day, not all 25)
  for (const p of posts)
    if (
      p.createdAt.getTime() >= since &&
      p.authorName.toLowerCase() === crawler &&
      re?.test(p.title.trim())
    )
      await tryFinal(p.id)
}

/** Trigger: a mod action (the crawler pinning its comment): read right away. */
async function onModAction(body: unknown): Promise<void> {
  const b = body as {
    targetComment?: {postId?: string}
    targetPost?: {id?: string}
  }
  const raw = b.targetComment?.postId ?? b.targetPost?.id
  if (!raw) return
  await tryFinal(raw.startsWith('t3_') ? raw : `t3_${raw}`)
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
  Endpoint.OnModAction,
  Endpoint.OnPostSubmit,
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
    Endpoint.ValidateGrossTitle,
    Endpoint.ValidateInitialData,
    Endpoint.ValidateLivePost,
  ]
  if (MODS.includes(endpoint) && !(await me()).isMod)
    return writeJson(403, {error: 'mods only', status: 403}, out)

  const today = todayIST()
  const d = q.get('d') ?? ''
  const day = realDate(d) ? d : today
  let rsp: Rsp
  switch (endpoint) {
    case Endpoint.Init:
      // catches a missed update when the post opens (at most once in 2 minutes)
      if (await claim('initSync', 120)) await step('sync', syncLive)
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
    case Endpoint.OnPostSubmit: {
      const post = ((await readJson(req)) as {post?: {id?: string}}).post
      await step('gross post', () => onGrossActivity(post?.id))
      rsp = {}
      break
    }
    case Endpoint.OnSchedulerFinal:
      await step('final', async () => readFinal(await readJson(req)))
      rsp = {}
      break
    case Endpoint.OnModAction:
      await step('mod action', async () => onModAction(await readJson(req)))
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
      // an update stamped by 12:59 AM), read a missed daily gross table, then
      // drop alerts of movies gone 14 days
      await step('sync', syncLive)
      const table = await readLive()
      if (table) await step('daily', () => postDaily(table))
      await step('final', catchMissedFinal)
      await step('old alerts', async () =>
        dropOldAlerts(new Set((await adminNames(today)).map(n => n.name))),
      )
      rsp = {}
      break
    }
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
