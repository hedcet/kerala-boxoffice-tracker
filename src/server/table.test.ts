import assert from 'node:assert/strict'
import {test} from 'node:test'
import {count, dayLabel, inr, NO_DAY, postDate} from '../shared/api.ts'
import {
  addDays,
  istHour,
  parseAmount,
  parseDay,
  parseFinal,
  parseLive,
  postId,
  titleRegex,
} from './table.ts'

const POST = `last updated at 2026-12-10T16:01:06+05:30

| Movie | Date | Shows | Occupancy↓ | Gross |
|:-|:-|-:|-:|-:|
| [AvengersDoomsday](https://github.com/x/tree/main/AvengersDoomsday) | **D1** Dec17Thu | 1K | 1.4L(46.64%) | ₹3.9Cr |
| [Mayan](https://github.com/x/tree/main/Mayan) | **D8** Dec10Thu | 1.2K | 46K(13.9%) | ₹80L |
| Sankarabharanam | **D17115** Dec11Fri | 47 | 489(5.07%) | ₹94K |
| Broken | ?? | 1 | 1 | 1 |
`

test('amounts and formats', () => {
  assert.equal(parseAmount('1.4L'), 140000)
  assert.equal(parseAmount('₹3.9Cr'), 39000000)
  assert.equal(parseAmount('967'), 967)
  assert.equal(parseAmount('46K(13.9%)'), 46000)
  assert.ok(Number.isNaN(parseAmount('')))
  assert.equal(inr(39000000), '₹3.9Cr')
  assert.equal(inr(510000), '₹5.1L')
  assert.equal(count(46000), '46K')
  assert.equal(postDate('2026-12-11'), 'Dec11Fri')
  assert.equal(addDays('2026-12-31', 1), '2027-01-01')
  assert.equal(istHour('2026-12-10T16:01:06+05:30'), 16)
  assert.equal(istHour('2026-12-10T00:01:00+05:30'), 0)
})

test('day and year', () => {
  const at = new Date('2026-12-30T10:00:00+05:30')
  assert.deepEqual(parseDay('**D3** Jan2Sat', at), {date: '2027-01-02', dn: 3})
  // before release, as the crawler writes it: D0 the day before, -D1 two days before
  assert.deepEqual(parseDay('**D0** Dec30Wed', at), {date: '2026-12-30', dn: 0})
  assert.deepEqual(parseDay('**-D1** Dec31Thu', at), {
    date: '2026-12-31',
    dn: -1,
  })
  // no release date: no D at all
  assert.deepEqual(parseDay('Dec31Thu', at), {date: '2026-12-31', dn: NO_DAY})
  assert.equal(dayLabel(-1), '-D1')
  assert.equal(dayLabel(0), 'D0')
  assert.equal(dayLabel(NO_DAY), '')
  assert.deepEqual(parseDay('**D1** Dec17Thu', at), {date: '2026-12-17', dn: 1})
})

test('live post', () => {
  const t = parseLive(POST)
  assert.equal(t.updated, '2026-12-10T16:01:06+05:30')
  assert.equal(t.rows.length, 3)
  const r = t.rows[0]
  assert.equal(r?.raw, 'AvengersDoomsday')
  assert.equal(r?.date, '2026-12-17')
  assert.equal(r?.dn, 1)
  assert.equal(r?.booked, 140000)
  assert.equal(r?.occ, 46.64)
  assert.equal(r?.gross, 39000000)
  assert.ok(r?.line.startsWith('| [AvengersDoomsday]'))
  assert.equal(t.rows[2]?.date, '2026-12-11')
})

test('daily gross post', () => {
  const body = `last updated at 2026-12-11T00:05:00+05:30

| Movie | Shows | Occupancy↓ | Gross |
| :- | -: | -: | -: |
| [Mayan](https://github.com/x/tree/main/Mayan) D8 | 1.3K | 52K(14.2%) | ₹91L |
| [Pinnale](https://github.com/x/tree/main/Pinnale) D1 | 240 | 2.8K(5.9%) | ₹4.6L |
| [Preview](https://github.com/x/tree/main/Preview) **-D1** | 40 | 900(30%) | ₹1.8L |
| [Bold](https://github.com/x/tree/main/Bold) **D8** | 50 | 1K(10%) | ₹2L |`
  const f = parseFinal('#Kerala #BoxOffice Dec10Thu #Mayan #Pinnale', body)
  assert.equal(f?.date, '2026-12-10')
  assert.deepEqual(f?.rows[0], {
    booked: 52000,
    gross: 9100000,
    occ: 14.2,
    raw: 'Mayan',
    shows: 1300,
  })
  assert.equal(f?.rows[1]?.raw, 'Pinnale')
  assert.equal(f?.rows[2]?.raw, 'Preview') // -D1 name cell
  assert.equal(f?.rows[3]?.raw, 'Bold') // bold day number
  // the live table (has a Date column) and other posts are not final numbers
  assert.equal(parseFinal('#Kerala #BoxOffice Dec10Thu', POST), null)
  assert.equal(parseFinal('Some other post', body), null)
})

test('post id', () => {
  assert.equal(postId('1nccqjv'), 't3_1nccqjv')
  assert.equal(
    postId('https://www.reddit.com/r/kerala_boxoffice/comments/1nccqjv/x/'),
    't3_1nccqjv',
  )
  assert.equal(postId('not a/link'), '')
})

test('daily gross post title pattern', () => {
  const body = `| Movie | Shows | Occupancy↓ | Gross |
| :- | -: | -: | -: |
| [Mayan](https://x/Mayan) **D8** | 1.3K | 52K(14.2%) | ₹91L |`
  // default pattern
  assert.equal(
    parseFinal('#Kerala #BoxOffice Dec10Thu #Mayan', body)?.date,
    '2026-12-10',
  )
  // a custom pattern
  const custom = 'Kerala Box Office | {date} gross'
  assert.equal(
    parseFinal(
      'Kerala Box Office | Dec10Thu gross · 11 movies',
      body,
      undefined,
      custom,
    )?.date,
    '2026-12-10',
  )
  assert.equal(
    parseFinal('#Kerala #BoxOffice Dec10Thu', body, undefined, custom),
    null,
  )
  // must start with the pattern; {date} is required
  assert.equal(parseFinal('Re: #Kerala #BoxOffice Dec10Thu', body), null)
  assert.equal(titleRegex('#Kerala #BoxOffice'), null)
})
