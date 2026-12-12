# KeralaBoxOffice Tracker

Kerala Box Office: Live Tracking & Alerts for Reddit communities. Members see each day's totals and top movies, open any movie for its full run, and get a message when a movie they follow passes another ₹10Cr.

Made for [r/kerala_boxoffice](https://www.reddit.com/r/kerala_boxoffice/), but any subreddit can install it.

| Dashboard                                                                                               | Movies                                                                                           | Movie                                                                                           | Admin                                                                                           |
| ------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------- |
| ![Dashboard](https://raw.githubusercontent.com/hedcet/kerala-boxoffice-tracker/main/docs/dashboard.png) | ![Movies](https://raw.githubusercontent.com/hedcet/kerala-boxoffice-tracker/main/docs/today.png) | ![Movie](https://raw.githubusercontent.com/hedcet/kerala-boxoffice-tracker/main/docs/movie.png) | ![Admin](https://raw.githubusercontent.com/hedcet/kerala-boxoffice-tracker/main/docs/admin.png) |

## What it does

**Dashboard.** Pick a date (5 days back, today, or tomorrow's advance) to see the total gross, number of movies, shows, bookings and occupancy, with ▲/▼ against the day before at the same update time. Below, the last 14 days as bars, with the same day last week, release days and the 14-day average. Tap a bar (or hover with a mouse) to see that day, like `Dec10Thu · ₹1.9Cr Tracked (1.1L Bookings)` (`Advance` for tomorrow).

**Movies.** The top 5 movies by bookings, each with gross, occupancy, shows, bookings and ▲/▼. The rest are listed by name in two lines, then `+N`. Tap any movie to open it.

**Movie page.** Total, best day, and tomorrow's advance (or today's, or the latest day tracked). Gross for every day of the run, each bar split into **Advance** (booked by 12 AM) and **Live** (booked during the day), and faded when shows were emptier. Tap a bar for the same day text as the dashboard. A dashed line marks each ₹10Cr reached, and week totals run below (W1 = release day to the first Sunday).

**Alerts.** Tap 🔔 on a movie page. Messages arrive in a single modmail conversation from the subreddit:

- 🔔 when you turn alerts on, 🔕 when you turn them off
- one message each time the movie's total (all days so far plus tomorrow's advance) passes another ₹10Cr, for example `Mayan · ₹30.5Cr Tracked (1.6L Bookings)` (`Advance` before release)
- On busy days you won't be flooded: after 2 alerts in an hour (or 8 in a day), alerts are bundled into one 📦 message per hour (or per day), headed like `📦 3 Updates · Max 2 messages/hour`. Instant alerts come back once it calms down.
- A movie gone from the live post for 14 days stops sending alerts on its own.
- If you reply, you get a short automatic note (🤖) and the conversation is archived, so modmail stays clean.

**Daily advance booking post.** From the live post's update between 12:00 and 12:59 AM IST (the crawler updates hourly, so there is one), the app posts that day's advance booking, in the live post's own table format, titled like `KeralaBoxOffice · Dec11Fri · ₹37L Advance (19.6K Bookings) · ▲12%`.

**Admin (moderators).** Movie names seen in the last 14 days. **Pin** keeps a movie in the Movies top 5; **Hide** keeps a wrong or duplicate name out of everything, and **Unhide** brings it back.

## Setting it up (moderators)

1. Install the app from [developers.reddit.com/apps/kerala-boxoffice](https://developers.reddit.com/apps/kerala-boxoffice).
2. Fill in the app settings (see below).
3. Open the subreddit's mod menu and choose **Add KeralaBoxOffice Tracker**. This creates the tracker post.

### Settings

| Setting                        | What it is for                                                                                         |
| ------------------------------ | ------------------------------------------------------------------------------------------------------ |
| Title                          | The title of the tracker post (also used for alert messages).                                          |
| Live post ID                   | The Reddit post the app reads box office numbers from. See below.                                      |
| Daily gross post title pattern | Title pattern of the daily gross post; `{date}` is like Dec10Thu. Default `#Kerala #BoxOffice {date}`. |
| Initial data (JSON)            | A one-time import of older days. It is imported when you save; clear the box afterwards.               |

### The live post

The app learns about box office numbers by reading one Reddit post that a crawler keeps updated. Put that post's ID in **Live post ID**.

The ID is the part of the post's link that comes right after `/comments/`. For example, in

```
https://www.reddit.com/r/kerala_boxoffice/comments/1nccqjv/kerala_boxoffice_live_tracking/
```

the ID is `1nccqjv`.

The post must start with `last updated at <time>` and contain a table with these columns:

```
| Movie | Date | Shows | Occupancy↓ | Gross |
```

The app checks the post:

- right away whenever the post is edited
- when someone opens the tracker (at most once a minute, in case an edit was missed)
- every hour, as a last safety net

Every update is kept, so ▲/▼ compares the same update time on different days.

### The daily gross post

Just after midnight the crawler posts the finished day's numbers, with this table in the post or in its sticky comment:

```
| Movie | Shows | Occupancy↓ | Gross |
```

on a post whose title matches **Daily gross post title pattern** (default `#Kerala #BoxOffice {date}`, e.g. `#Kerala #BoxOffice Dec10Thu …`). The post must be by the account that writes the live post. When the crawler pins its comment (or, as a backup, 2 minutes after the post or a comment arrives), the app reads the table from the post body, or else from that account's **sticky** comment (other comments are ignored), and it becomes that day's final numbers. If the table isn't there yet, it looks twice more, 5 minutes apart.

### Importing older days

Paste a JSON object into **Initial data**, for example:

```json
{
  "2026-12-09": {
    "Mayan": [7, 1192, 87803, 26.39, 15288987],
    "HailMary": [14, 688, 12286, 8.47, 2130776]
  }
}
```

Each movie is `[day number, shows, bookings, occupancy %, gross ₹]`. `scripts/backfill.mjs` builds this for the last 28 days (90 at most) from the crawler's daily commits in [hedcet/boxoffice](https://github.com/hedcet/boxoffice).

Good to know:

- Imported days count as final numbers. Importing the same day again replaces it.
- Import before members turn on alerts: older totals then count as already announced.
- Only movies in 15+ cinemas with 30+ shows are tracked, and only online bookings are counted, so totals are lower than the real collection.

## For developers

You need Node 24 or newer and access to the Reddit Developer Platform.

```bash
npm install && npx devvit login
npm test                                     # type check, lint, unit tests, build
npm run playtest                             # run it live on r/kerala_boxoffice_dev
npm run upload                               # upload a new version
node scripts/backfill.mjs 28 > initial.json  # older days for Initial data
```

Where things live:

- `public/index.html`: the page shell
- `src/client`: the page code
- `src/server`: the app server
  - `table.ts` reads the live post and the daily gross table
  - `store.ts` stores the numbers and builds the views
  - `watch.ts` handles the bell and alerts
  - `daily.ts` builds the daily advance booking post
- `src/shared/api.ts`: types shared by client and server
- `scripts/backfill.mjs`: older days for the import
