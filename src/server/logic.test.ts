import assert from 'node:assert/strict'
import {test} from 'node:test'
import type {MovieRsp} from '../shared/api.ts'
import {changeText, dailyText} from './daily.ts'
import {nextSlot} from './server.ts'
import {milestones, weeks} from './store.ts'
import {inDailyWindow, parseLive} from './table.ts'
import {linesText, movieLine, updateText} from './watch.ts'

const LIVE = `last updated at 2026-12-11T00:01:06+05:30

| Movie | Date | Shows | Occupancy↓ | Gross |
|:-|:-|-:|-:|-:|
| [Mayan](https://x/Mayan) | **D9** Dec11Fri | 827 | 10K(4.32%) | ₹20L |
| [Mayan](https://x/Mayan) | **D10** Dec12Sat | 300 | 4K(3%) | ₹8L |
| [Ramayana](https://x/Ramayana) | **D37** Dec11Fri | 215 | 2K(4.04%) | ₹4.7L |
| [TestMovie](https://x/TestMovie) | **D1** Dec11Fri | 31 | 244(4.5%) | ₹54K |`

test('daily post', () => {
  const out = dailyText(
    '2026-12-11',
    parseLive(LIVE),
    new Set(['TestMovie']),
    2_200_000,
  )
  assert.ok(out)
  assert.equal(
    out.title,
    'KeralaBoxOffice · Dec11Fri · ₹24.7L Advance (12K Bookings) · ▲12%',
  )
  const lines = out.text.split('\n')
  assert.equal(lines[0], 'last updated at 2026-12-11T00:01:06+05:30')
  assert.equal(lines[1], '')
  lines.splice(0, 2)
  assert.equal(lines[0], '| # | Movie | Date | Shows | Occupancy↓ | Gross |')
  assert.ok(
    lines[2]?.startsWith('| 1 | [Mayan](https://x/Mayan) | **D9** Dec11Fri'),
  )
  assert.ok(lines[3]?.startsWith('| 2 | [Ramayana]'))
  assert.ok(!out.text.includes('TestMovie')) // hidden
  assert.ok(!out.text.includes('Dec12Sat')) // tomorrow's rows left out
  assert.ok(!out.text.endsWith('+05:30')) // no footer
  // nothing to compare with: no " · ▲…" part at all
  const first = dailyText('2026-12-11', parseLive(LIVE), new Set(), null)
  assert.ok(first && !first.title.includes('▲') && !first.title.endsWith('·'))
  assert.equal(changeText(90, 100), '▼10%')
})

const day = (date: string, dn: number, gross: number, advance = false) => ({
  adv: 0,
  advance,
  booked: 0,
  date,
  dn,
  gross,
  occ: 10,
})

test('weeks: W1 runs from release to the first Sunday', () => {
  // Wed 2026-12-02 release
  const days: MovieRsp['days'] = [
    day('2026-12-02', 1, 10),
    day('2026-12-03', 2, 10),
    day('2026-12-06', 5, 10), // Sunday
    day('2026-12-07', 6, 5), // Monday: W2
    day('2026-12-13', 12, 5), // Sunday: still W2
    day('2026-12-14', 13, 1), // W3
    day('2026-12-15', 14, 99, true), // tomorrow: not counted
  ]
  assert.deepEqual(weeks(days), [30, 10, 1])
})

test('milestones: one per ₹10Cr step, the highest when several pass at once', () => {
  const cr = 1e7
  const days: MovieRsp['days'] = [
    day('2026-12-02', 1, 12 * cr), // passes 10
    day('2026-12-03', 2, 21 * cr), // 33: passes 20 and 30 → 30
    day('2026-12-04', 3, 2 * cr), // 35: nothing
    day('2026-12-05', 4, 6 * cr), // 41: 40
    day('2026-12-06', 5, 50 * cr, true), // tomorrow's advance: not on the chart
  ]
  assert.deepEqual(milestones(days), [
    {date: '2026-12-02', dn: 1, label: '10Cr'},
    {date: '2026-12-03', dn: 2, label: '30Cr'},
    {date: '2026-12-05', dn: 4, label: '40Cr'},
  ])
})

test('alert text', () => {
  assert.equal(
    movieLine('Mayan', {booked: 160000, gross: 305000000, released: true}),
    '**Mayan** · ₹30.5Cr Tracked (1.6L Bookings)',
  )
  assert.equal(
    movieLine('AvengersDoomsday', {
      booked: 290000,
      gross: 102000000,
      released: false,
    }),
    '**AvengersDoomsday** · ₹10.2Cr Advance (2.9L Bookings)',
  )
  const many = ['F', 'B', 'A', 'E', 'D', 'C', 'G'].map(n => ({
    name: n,
    text: n,
  }))
  assert.equal(linesText(many), 'A  \nB  \nC  \nD  \nE  \n+2 more')
  assert.equal(updateText('2026-12-10T16:01:06+05:30'), '4 PM update')
  assert.equal(updateText('2026-12-10T00:01:06+05:30'), '12 AM update')
})

test('next update slot', () => {
  assert.equal(nextSlot(new Date('2026-12-10T09:00:00+05:30')), '10 AM')
  assert.equal(nextSlot(new Date('2026-12-10T14:00:00+05:30')), '4 PM')
  assert.equal(nextSlot(new Date('2026-12-10T17:00:00+05:30')), '12 AM')
})

test('daily post window: 12:00 to 12:59 AM IST only', () => {
  assert.ok(inDailyWindow('2026-12-11T00:01:06+05:30'))
  assert.ok(inDailyWindow('2026-12-11T00:20:06+05:30')) // crawler restarted
  assert.ok(inDailyWindow('2026-12-11T00:59:59+05:30'))
  assert.ok(!inDailyWindow('2026-12-11T01:00:00+05:30'))
  assert.ok(!inDailyWindow('2026-12-11T10:00:00+05:30'))
  assert.ok(!inDailyWindow('2026-12-10T23:59:00+05:30'))
})
