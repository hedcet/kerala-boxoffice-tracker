# KeralaBoxOffice Tracker

A private [Devvit](https://developers.reddit.com/docs) app for **r/kerala_boxoffice**. It turns the crawler's live tracking post into an interactive post with charts, a daily advance booking post and gross alerts.

It is built for this one community and is **not published** to the Reddit Apps directory. Install it only on r/kerala_boxoffice (and the dev subreddit).

## What it does

**Tracker post** (mod menu: _Add KeralaBoxOffice Tracker_), three tabs:

| Tab                   | Shows                                                                                                                                                                                                                               |
| :-------------------- | :---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Dashboard**         | One date (5 days back, today, tomorrow's advance): total gross, movies, shows, bookings, occupancy, ▲/▼ vs the day before at the same update time. A 14-day chart with the same day last week, release dots and the 14-day average. |
| **Today**             | The top 5 movies by bookings (pinned movies always included), each with occupancy and ▲/▼. The rest as names in two lines, then `+N`. Tap a movie for its page.                                                                     |
| **Admin** (mods only) | Names seen in the last 14 days. **Pin** keeps a movie in the Today top 5; **Hide / Unhide** keeps a wrong or duplicate name out of everything.                                                                                      |

**Movie page**: total, peak day and tomorrow's advance; gross per day split into **Advance** (booked by 12 AM) and **Live**, faded on low occupancy; a dashed line at every ₹10Cr step (only where its label fits); week totals (W1 = release day to the first Sunday); the 🔔 alert button with the number of people tracking.

**Daily post**, after the 12 AM update (switch on in settings):

```
KeralaBoxOffice · Dec11Fri · ₹37L Advance (19.6K Bookings) · ▲12%
| # | Movie | Date | Shows | Occupancy↓ | Gross |   ← the live post's rows for that date
rebrand.ly/kbo-live · last updated at 2026-12-11T00:01:06+05:30
```

**Alerts** (the 🔔 on a movie page): a modmail from the subreddit each time a movie's total (all days so far plus tomorrow's advance) passes another ₹10Cr:

```
**Mayan** · ₹30.5Cr Tracked (1.6L Bookings)
4 PM update
```

`Advance` instead of `Tracked` before release. Limits as CBFC Tracker: at most 2 messages an hour and 8 a day per user; more are grouped into one message.

## Where the numbers come from

1. **Live post** (setting _Live post ID_): the crawler edits it at 12 AM, 10 AM, 1 PM and 4 PM IST. Every update is stored, so comparisons use the same update time.
2. **Nightly gross post**: just after 00:00 IST the crawler posts the finished day's table as a stickied comment. Comments by the _Crawler username_ only are read and become that day's final numbers.
3. **History** (once): `scripts/backfill.mjs` builds the last 14 days from the commit messages of [hedcet/boxoffice](https://github.com/hedcet/boxoffice); paste the output into _Initial data (JSON)_.

Only movies the live post lists are tracked (15+ cinemas and 30+ shows), so totals are lower than the real collection. Numbers come from online booking.

## Settings (Mod Tools → Installed Apps → kerala-boxoffice)

| Setting                    | Value                                                                        |
| :------------------------- | :--------------------------------------------------------------------------- |
| Live post ID               | `1nccqjv` (or the post link)                                                 |
| Crawler username           | the account that posts the live and nightly tables                           |
| Daily advance booking post | on / off                                                                     |
| Daily post link            | `rebrand.ly/kbo-live`                                                        |
| Title                      | `🎬 KeralaBoxOffice Tracker` (used for new tracker posts and alert messages) |
| Initial data (JSON)        | one-time import; clear it after saving                                       |

## Setup

```sh
npm install
npx devvit login
npm run playtest            # on r/kerala_boxoffice_dev
node scripts/backfill.mjs 14 > initial.json   # history, once
npm run upload              # new private version (never `devvit publish`)
npx devvit install kerala_boxoffice
```

Then on r/kerala_boxoffice: set the settings above, paste `initial.json` into _Initial data_, save, clear it, and use the mod menu item _Add KeralaBoxOffice Tracker_.

## Development

```sh
npm test        # types, lint, unit tests, build
npm run dev     # rebuild on change (with `npm run playtest`)
```

| Path                                      |                                                 |
| :---------------------------------------- | :---------------------------------------------- |
| `src/server/table.ts`                     | reads the live post and the nightly gross table |
| `src/server/store.ts`                     | storage (Redis), views, pins and hidden names   |
| `src/server/daily.ts`                     | the daily advance booking post                  |
| `src/server/watch.ts`                     | alerts: bell, ₹10Cr steps, limits, grouping     |
| `src/server/server.ts`                    | routes, triggers, scheduler, settings checks    |
| `src/client/main.ts`, `public/index.html` | the post (light and dark)                       |
| `scripts/backfill.mjs`                    | one-time history JSON                           |

## License

GPL-3.0-only
