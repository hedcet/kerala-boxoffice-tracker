# KeralaBoxOffice Tracker

A Reddit app that turns the Kerala box office live tracking into charts, a daily advance booking post and gross alerts. Members see the day's totals and top movies, open any movie for its full run, and get a message when a movie they follow passes another ₹10Cr.

A private app made only for [r/kerala_boxoffice](https://www.reddit.com/r/kerala_boxoffice/). It is not published in the Reddit Apps directory.

| Dashboard                                                                                               | Today                                                                                           | Movie                                                                                           | Admin                                                                                           |
| ------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------- |
| ![Dashboard](https://raw.githubusercontent.com/hedcet/kerala-boxoffice-tracker/main/docs/dashboard.png) | ![Today](https://raw.githubusercontent.com/hedcet/kerala-boxoffice-tracker/main/docs/today.png) | ![Movie](https://raw.githubusercontent.com/hedcet/kerala-boxoffice-tracker/main/docs/movie.png) | ![Admin](https://raw.githubusercontent.com/hedcet/kerala-boxoffice-tracker/main/docs/admin.png) |

## What it does

**Dashboard.** Pick a date (5 days back, today, or tomorrow's advance) to see the total gross, number of movies, shows, bookings and occupancy, with ▲/▼ against the day before at the same update time. Below, the last 14 days as bars, with the same day last week, release days and the 14-day average.

**Today.** The top 5 movies by bookings, each with gross, occupancy, shows, bookings and ▲/▼. The rest are listed by name in two lines, then `+N`. Tap any movie to open it.

**Movie page.** Total, best day and tomorrow's advance. Gross for every day of the run, each bar split into **Advance** (booked by 12 AM) and **Live** (booked during the day), and faded when shows were emptier. A dashed line marks each ₹10Cr reached, and week totals run below (W1 = release day to the first Sunday).

**Alerts.** Tap 🔔 on a movie page. Messages arrive in one modmail conversation from the subreddit:

- 🔔 when you turn alerts on, 🔕 when you turn them off
- one message each time the movie's total (all days so far plus tomorrow's advance) passes another ₹10Cr, for example `Mayan · ₹30.5Cr Tracked (1.6L Bookings)`, or `Advance` before release
- On busy days you won't be flooded: after 2 alerts in an hour (or 8 in a day), alerts are bundled into one 📦 message per hour (or per day). Instant alerts come back once it calms down.
- A movie gone from the live post for 14 days stops sending alerts on its own.
- If you reply, you get a short automatic note (🤖).

**Daily advance booking post (optional).** After the 12 AM update the app posts that day's advance booking, in the live post's own table format:

```
KeralaBoxOffice · Dec11Fri · ₹37L Advance (19.6K Bookings) · ▲12%
```

**Admin (moderators).** Movie names seen in the last 14 days. **Pin** keeps a movie in the Today top 5; **Hide** keeps a wrong or duplicate name out of everything (and **Unhide** brings it back).

## Where the numbers come from

- **The live tracking post**, which the crawler updates at 12 AM, 10 AM, 1 PM and 4 PM IST. Every update is kept.
- **The nightly gross post**, posted by the crawler just after midnight: its table gives each finished day's final numbers.
- **History**, once: up to 21 days from the crawler's daily commits in [hedcet/boxoffice](https://github.com/hedcet/boxoffice).

Only movies in 15+ cinemas with 30+ shows are tracked, and only online bookings are counted, so totals are lower than the real collection.

## Setting it up (moderators)

1. Install the app on r/kerala_boxoffice (`npx devvit install kerala_boxoffice` after an upload).
2. Fill in the app settings (see below).
3. Open the subreddit's mod menu and choose **Add KeralaBoxOffice Tracker**. This creates the tracker post.

### Settings

| Setting                    | What it is for                                                                           |
| -------------------------- | ---------------------------------------------------------------------------------------- |
| Live post ID               | The live tracking post the crawler edits, e.g. `1nccqjv` or its link                     |
| Crawler username           | The account that posts the nightly gross table; only its comments are read               |
| Daily advance booking post | Turns the 12 AM post on or off                                                           |
| Daily post link            | Link at the bottom of the daily post (`rebrand.ly/kbo-live`)                             |
| Title                      | Title of the tracker post and of the alert messages (`🎬 KeralaBoxOffice Tracker`)       |
| Initial data (JSON)        | One-time history import: paste the output of `scripts/backfill.mjs`, save, then clear it |

## For developers

You need Node 24 or newer and access to the Reddit Developer Platform.

```bash
npm install && npx devvit login
npm test                                     # type check, lint, unit tests, build
npm run playtest                             # run it live on r/kerala_boxoffice_dev
node scripts/backfill.mjs 14 > initial.json  # history for the import (21 days at most)
npm run upload                               # upload a new private version (never publish)
```

Where things live:

- `public/index.html`: the page shell (light and dark, follows the device theme)
- `src/client`: the page code
- `src/server`: the app server
  - `table.ts` reads the live post and the nightly gross table
  - `store.ts` stores updates and builds the views
  - `daily.ts` builds the daily advance booking post
  - `watch.ts` handles the bell and alerts
  - `server.ts` routes, triggers and the scheduler
- `src/shared/api.ts`: types shared by client and server
- `scripts/backfill.mjs`: one-time history JSON
