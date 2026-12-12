/** Generic error detail for all responses. */
export type ErrorRsp = {error: string; status: number}

/** Who is looking at the post. */
export type MeRsp = {username: string | null; isMod: boolean}

/** App name as people see it. */
export const APP_NAME = 'KeralaBoxOffice'

/** A date chip on the Dashboard / Today tabs. */
export type DateChip = {date: string; label: string; adv: boolean}

/** Opening the post. */
export type InitRsp = {
  me: MeRsp
  today: string // IST, YYYY-MM-DD
  dates: DateChip[] // 5 days back, today, tomorrow (only dates with data)
  updated: string // ISO time of the last live post update ('' = none)
  next: string // "12 AM" … the next update slot
}

/** Dashboard tab for one date. */
export type DashRsp = {
  date: string
  movies: number
  gross: number
  shows: number
  booked: number
  occ: number // %
  change: number | null // % vs the day before, same update time
  chart: {
    date: string
    gross: number
    booked: number
    lastWeek: number | null
    release: boolean
    adv: boolean // tomorrow: advance only
  }[]
  avg: number // average gross of the completed days in the chart
}

/** One movie row on the Today tab. */
export type TodayRow = {
  name: string
  rank: number
  dn: number
  gross: number
  shows: number
  booked: number
  occ: number
  change: number | null
  pinned: boolean
}

export type TodayRsp = {date: string; top: TodayRow[]; rest: string[]}

/** Movie page. */
export type MovieRsp = {
  name: string
  total: number // completed + today (finals where known)
  peak: {dn: number; gross: number} | null
  advance: {dn: number; gross: number} | null // tomorrow
  days: {
    date: string
    dn: number
    gross: number
    booked: number
    adv: number // part booked by the 12 AM update (0 = unknown)
    occ: number
    advance: boolean // tomorrow
  }[]
  weeks: number[] // W1 = release day to the first Sunday, then Mon–Sun
  milestones: {date: string; dn: number; label: string}[] // every ₹10Cr step reached
  alerts: {on: boolean; count: number}
}

export type AlertReq = {name: string; on: boolean}
export type AlertRsp = {on: boolean; count: number} | ErrorRsp

/** Admin tab. */
export type AdminName = {name: string; pinned: boolean; hidden: boolean}
export type AdminRsp = {names: AdminName[]} | ErrorRsp
export type AdminReq = {act: 'pin' | 'hide'; names: string[]}

/** Day number of a movie with no release date (the live post shows no D). */
export const NO_DAY = -9999

/** "D8", "D0", "-D1" as the crawler writes it; '' when unknown. */
export const dayLabel = (dn: number): string =>
  dn === NO_DAY ? '' : dn < 0 ? `-D${-dn}` : `D${dn}`

/** Rows a page of the Admin list holds. */
export const ADMIN_PAGE = 8
/** Movies shown as rows on the Today tab. */
export const TOP = 5
/** Alerts are sent at every multiple of this (₹). */
export const STEP = 10 * 1e7

/** ₹ in Indian units, like the live post: ₹94K, ₹5.1L, ₹3.9Cr. */
export function inr(n: number): string {
  return `₹${count(n)}`
}

/** Counts in Indian units: 967, 46K, 1.4L, 2.1Cr. */
export function count(n: number): string {
  const f = (x: number): string =>
    x >= 100 ? x.toFixed(0) : String(Number(x.toFixed(1)))
  if (n >= 1e7) return `${f(n / 1e7)}Cr`
  if (n >= 1e5) return `${f(n / 1e5)}L`
  if (n >= 1e3) return `${f(n / 1e3)}K`
  return String(Math.round(n))
}

const MONTHS = 'JanFebMarAprMayJunJulAugSepOctNovDec'
const DAYS = 'SunMonTueWedThuFriSat'

/** "2026-12-11" → "Dec11Fri", the live post's date format. */
export function postDate(date: string): string {
  const d = new Date(`${date}T00:00:00Z`)
  const m = d.getUTCMonth() * 3
  const w = d.getUTCDay() * 3
  return `${MONTHS.slice(m, m + 3)}${d.getUTCDate()}${DAYS.slice(w, w + 3)}`
}

/** "2026-12-11" → ["Fri", "11"]. */
export function chipParts(date: string): [string, string] {
  const d = new Date(`${date}T00:00:00Z`)
  const w = d.getUTCDay() * 3
  return [DAYS.slice(w, w + 3), String(d.getUTCDate())]
}

export type Endpoint = (typeof Endpoint)[keyof typeof Endpoint]
export const Endpoint = {
  Admin: 'api/admin',
  AdminAct: 'api/admin/act',
  Alert: 'api/alert',
  Dash: 'api/dash',
  Init: 'api/init',
  Movie: 'api/movie',
  OnCommentCreate: 'internal/on/comment-create',
  OnMenuNewPost: 'internal/on/menu/new-post',
  OnModAction: 'internal/on/mod-action',
  OnModMail: 'internal/on/modmail',
  OnPostSubmit: 'internal/on/post-submit',
  OnPostUpdate: 'internal/on/post-update',
  OnSchedulerAlerts: 'internal/scheduler/alerts',
  OnSchedulerDaily: 'internal/scheduler/daily',
  OnSchedulerFinal: 'internal/scheduler/final',
  OnSchedulerSync: 'internal/scheduler/sync',
  Today: 'api/today',
  ValidateGrossTitle: 'internal/settings/gross-title',
  ValidateInitialData: 'internal/settings/initial-data',
  ValidateLivePost: 'internal/settings/live-post',
} as const

export const EndpointMethod = {
  [Endpoint.Admin]: 'GET',
  [Endpoint.AdminAct]: 'POST',
  [Endpoint.Alert]: 'POST',
  [Endpoint.Dash]: 'GET',
  [Endpoint.Init]: 'GET',
  [Endpoint.Movie]: 'GET',
  [Endpoint.OnCommentCreate]: 'POST',
  [Endpoint.OnMenuNewPost]: 'POST',
  [Endpoint.OnModAction]: 'POST',
  [Endpoint.OnModMail]: 'POST',
  [Endpoint.OnPostSubmit]: 'POST',
  [Endpoint.OnPostUpdate]: 'POST',
  [Endpoint.OnSchedulerAlerts]: 'POST',
  [Endpoint.OnSchedulerDaily]: 'POST',
  [Endpoint.OnSchedulerFinal]: 'POST',
  [Endpoint.OnSchedulerSync]: 'POST',
  [Endpoint.Today]: 'GET',
  [Endpoint.ValidateGrossTitle]: 'POST',
  [Endpoint.ValidateInitialData]: 'POST',
  [Endpoint.ValidateLivePost]: 'POST',
} as const satisfies {[endpoint: string]: 'GET' | 'POST'}
