import assert from 'node:assert/strict'
import {test} from 'node:test'
import {count, inr} from '../shared/api.ts'
import {parseAmount, parseDay, parseLive, postId} from './table.ts'

const POST = `last updated at 2026-12-10T16:01:06+05:30

| Movie | Date | Shows | Occupancy↓ | Gross |
|:-|:-|-:|-:|-:|
| [AvengersDoomsday](https://github.com/x/tree/main/AvengersDoomsday) | **D1** Dec17Thu | 1K | 1.4L(46.64%) | ₹3.9Cr |
| [Mayan](https://github.com/x/tree/main/Mayan) | **D8** Dec10Thu | 1.2K | 46K(13.9%) | ₹80L |
| Sankarabharanam | **D17115** Dec11Fri | 47 | 489(5.07%) | ₹94K |
| Broken | ?? | 1 | 1 | 1 |
`

test('amounts', () => {
  assert.equal(parseAmount('1.4L'), 140000)
  assert.equal(parseAmount('₹3.9Cr'), 39000000)
  assert.equal(parseAmount('967'), 967)
  assert.equal(parseAmount('46K(13.9%)'), 46000)
  assert.ok(Number.isNaN(parseAmount('')))
  assert.equal(inr(39000000), '₹3.9Cr')
  assert.equal(inr(510000), '₹5.1L')
  assert.equal(count(46000), '46K')
})

test('day and year', () => {
  const at = new Date('2026-12-30T10:00:00+05:30')
  assert.deepEqual(parseDay('**D3** Jan2Sat', at), {date: '2027-01-02', dn: 3})
  assert.deepEqual(parseDay('**D1** Dec17Thu', at), {date: '2026-12-17', dn: 1})
})

test('live post', () => {
  const t = parseLive(POST)
  assert.equal(t.updated, '2026-12-10T16:01:06+05:30')
  assert.equal(t.rows.length, 3)
  assert.deepEqual(t.rows[0], {
    booked: 140000,
    date: '2026-12-17',
    dn: 1,
    gross: 39000000,
    occ: 46.64,
    raw: 'AvengersDoomsday',
    shows: 1000,
  })
  assert.equal(t.rows[2]?.date, '2026-12-11')
})

test('post id', () => {
  assert.equal(postId('1nccqjv'), 't3_1nccqjv')
  assert.equal(
    postId('https://www.reddit.com/r/kerala_boxoffice/comments/1nccqjv/x/'),
    't3_1nccqjv',
  )
  assert.equal(postId('not a/link'), '')
})
