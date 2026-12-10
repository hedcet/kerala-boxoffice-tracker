/** Generic error detail for all responses. */
export type ErrorRsp = {error: string; status: number}

/** Who is looking at the post. */
export type MeRsp = {username: string | null; isMod: boolean}

/** One movie on one date, as the live post last showed it. */
export type DayRow = {
  name: string // display name (after grouping)
  dn: number // day number since release: D1, D2…
  shows: number
  booked: number
  occ: number // occupancy %, 0–100
  gross: number // ₹
}

/** Opening the post: viewer, dates with data (newest first), last update. */
export type InitRsp = {
  me: MeRsp
  dates: string[] // YYYY-MM-DD
  today: string // IST
  updated: string // ISO time of the last live post update ('' = none yet)
}

/** All visible movies on one date, biggest gross first, with the total. */
export type DayRsp = {
  date: string
  rows: DayRow[]
  total: {shows: number; booked: number; gross: number; occ: number}
}

/** A movie across all stored dates. */
export type MovieSum = {
  name: string
  first: string // first date seen
  last: string // last date seen
  days: number
  gross: number // sum of stored dates up to today (estimate)
  following: boolean
}
export type MoviesRsp = {movies: MovieSum[]}

export type MovieRsp = {
  name: string
  following: boolean
  days: (DayRow & {date: string; total: number})[] // oldest first; total = running gross
}

export type FollowReq = {name: string; on: boolean}
export type FollowRsp = {following: string[]} | ErrorRsp

/** Admin: every name the live post ever showed, and what the app does with it. */
export type RawName = {
  raw: string
  group: string // display name ('' = the raw name)
  hidden: boolean
  first: string
  last: string
}
export type AdminRsp = {names: RawName[]} | ErrorRsp
export type AdminReq = {raw: string; group: string; hidden: boolean}

/** Follow limit per user (mods: no limit). */
export const MAX_FOLLOW = 5

/** Gross milestones that send an alert, in ₹. */
export const MILESTONES = [1, 5, 10, 25, 50, 100, 150, 200].map(cr => cr * 1e7)

/** ₹ in Indian units, like the live post: ₹94K, ₹5.1L, ₹3.9Cr. */
export function inr(n: number): string {
  const f = (x: number): string =>
    x >= 100 ? x.toFixed(0) : String(Number(x.toFixed(1)))
  if (n >= 1e7) return `₹${f(n / 1e7)}Cr`
  if (n >= 1e5) return `₹${f(n / 1e5)}L`
  if (n >= 1e3) return `₹${f(n / 1e3)}K`
  return `₹${Math.round(n)}`
}

/** Counts in Indian units: 967, 46K, 1.4L. */
export function count(n: number): string {
  return inr(n).slice(1)
}

export type Endpoint = (typeof Endpoint)[keyof typeof Endpoint]
export const Endpoint = {
  Admin: 'api/admin',
  AdminSet: 'api/admin/set',
  Day: 'api/day',
  Follow: 'api/follow',
  Init: 'api/init',
  Movie: 'api/movie',
  Movies: 'api/movies',
  OnMenuNewPost: 'internal/on/menu/new-post',
  OnPostUpdate: 'internal/on/post-update',
  OnSchedulerAlerts: 'internal/scheduler/alerts',
  OnSchedulerDaily: 'internal/scheduler/daily',
  OnSchedulerSync: 'internal/scheduler/sync',
  ValidateLivePost: 'internal/settings/live-post',
} as const

export const EndpointMethod = {
  [Endpoint.Admin]: 'GET',
  [Endpoint.AdminSet]: 'POST',
  [Endpoint.Day]: 'GET',
  [Endpoint.Follow]: 'POST',
  [Endpoint.Init]: 'GET',
  [Endpoint.Movie]: 'GET',
  [Endpoint.Movies]: 'GET',
  [Endpoint.OnMenuNewPost]: 'POST',
  [Endpoint.OnPostUpdate]: 'POST',
  [Endpoint.OnSchedulerAlerts]: 'POST',
  [Endpoint.OnSchedulerDaily]: 'POST',
  [Endpoint.OnSchedulerSync]: 'POST',
  [Endpoint.ValidateLivePost]: 'POST',
} as const satisfies {[endpoint: string]: 'GET' | 'POST'}
