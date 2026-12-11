#!/usr/bin/env node
// One-time history for the app's "Initial data (JSON)" setting.
//
// The crawler commits one CSV per movie per day to github.com/hedcet/boxoffice,
// and each commit message is a summary of that movie's day, like:
//   #Mayan Dec9Wed D7 #Kerala #BoxOffice ₹1,52,88,986.84(1.5Cr) gross,
//   87,803/3,32,681(26.39%) occupancy, 1,192 shows, 240 cinemas, 14 cities
//   https://flatgithub.com/hedcet/boxoffice?filename=Mayan/5205c5.2026-12-09.csv
//
// This reads those messages for the last N days and prints
//   {"2026-12-09": {"Mayan": [dn, shows, booked, occ %, gross ₹], …}, …}
// Only movies the live post would list are kept (15+ cinemas and 30+ shows).
//
// Usage: node scripts/backfill.mjs [days=28, max 60] [owner/repo=hedcet/boxoffice] > initial.json
// GITHUB_TOKEN (optional) raises the API rate limit.

// 28 days by default, 60 at most (movie pages show every day of a run)
const days = Math.min(60, Math.max(1, Number(process.argv[2] ?? 28) || 28))
const repo = process.argv[3] ?? 'hedcet/boxoffice'
const MIN_CINEMAS = 15
const MIN_SHOWS = 30

const RE =
  /^#(\S+) \w{3}\d{1,2}\w{3} (-?D-?\d+) #Kerala #BoxOffice ₹([\d,.]+)\([^)]*\) gross, ([\d,]+)\/([\d,]+)\(([\d.]+)%\) occupancy, ([\d,]+) shows, ([\d,]+) cinemas.*filename=[^/]+\/\w+\.(\d{4}-\d{2}-\d{2})\.csv/

const num = s => Number(String(s).replace(/,/g, ''))

const ist = new Date(Date.now() + 5.5 * 3600_000)
const today = ist.toISOString().slice(0, 10)
const from = new Date(Date.parse(`${today}T00:00:00Z`) - days * 86_400_000)
  .toISOString()
  .slice(0, 10)
// commits land around 00:15 IST the next day
const since = `${from}T00:00:00Z`

const headers = {
  Accept: 'application/vnd.github+json',
  'User-Agent': 'kbo-backfill',
}
if (process.env.GITHUB_TOKEN)
  headers.Authorization = `Bearer ${process.env.GITHUB_TOKEN}`

const out = {}
let page = 1
let seen = 0
for (;;) {
  const url = `https://api.github.com/repos/${repo}/commits?since=${since}&per_page=100&page=${page}`
  const rsp = await fetch(url, {headers})
  if (!rsp.ok) {
    console.error(`GitHub ${rsp.status}: ${await rsp.text()}`)
    process.exit(1)
  }
  const list = await rsp.json()
  if (!list.length) break
  for (const c of list) {
    seen++
    const m = RE.exec(c.commit.message.split('\n')[0])
    if (!m) continue
    const [, name, dn, gross, booked, cap, occ, shows, cinemas, date] = m
    if (date < from || date >= today) continue
    if (num(cinemas) < MIN_CINEMAS || num(shows) < MIN_SHOWS) continue
    out[date] ??= {}
    // the same movie twice in a day (re-run): keep the bigger one
    const prev = out[date][name]
    const row = [
      // "D7", "D0", "-D1" (the crawler puts the minus before the D)
      (dn.startsWith('-') ? -1 : 1) * Math.abs(num(dn.replace(/-?D/, ''))),
      num(shows),
      num(booked),
      Number(occ) || (num(cap) ? (num(booked) / num(cap)) * 100 : 0),
      Math.round(num(gross)),
    ]
    if (!prev || row[4] > prev[4]) out[date][name] = row
  }
  page++
}

const sorted = Object.fromEntries(
  Object.entries(out).sort(([a], [b]) => a.localeCompare(b)),
)
console.error(
  `${seen} commits read; ${Object.keys(sorted).length} days, ${Object.values(sorted).reduce((s, d) => s + Object.keys(d).length, 0)} movie-days (${from} … yesterday)`,
)
console.log(JSON.stringify(sorted))
