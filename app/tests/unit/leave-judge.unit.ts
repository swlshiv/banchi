// Protects: a read that the screen being left never asked is not charged to it. The leave rule credits a read to the screen that sent it by its method, path and query names, so Review's keyed sweep read is not Capture's bare one, whichever of the two the next screen's cold mount happened to catch.
// Governs: request-budget.spec.ts "a screen that is left stops asking", D173
import { test, expect } from './unit'
import { askedAs, readsStillAsked } from '../leaveJudge'

const BARE = 'http://localhost:5173/pipeline/match/sweep'
const KEYED = 'http://localhost:5173/pipeline/match/sweep?keys=a%2Cb'

test('a keyed read and a bare read of one path are two reads', () => {
  expect(askedAs('GET', BARE)).toBe('GET /pipeline/match/sweep')
  expect(askedAs('GET', KEYED)).toBe('GET /pipeline/match/sweep?keys')
  expect(askedAs('GET', `${BARE}?keys=c&detail=d`)).toBe('GET /pipeline/match/sweep?detail&keys')
})

test('numbers in a path still fold, so one route is one name', () => {
  expect(askedAs('GET', 'http://x/review/2/13/catalog')).toBe('GET /review/:n/:n/catalog')
})

test('the next screen asking its own keyed sweep late is not the left screen asking again', () => {
  const left = new Set([askedAs('GET', BARE), 'GET /games'])
  const nextColdMountMissedIt = new Set(['GET /queues'])
  const afterLeave = [askedAs('GET', KEYED), askedAs('GET', KEYED), 'GET /queues']
  expect(readsStillAsked(afterLeave, left, nextColdMountMissedIt, new Set(['GET /status']))).toEqual([])
})

test('the left screen asking its own read again after the leave is charged to it', () => {
  const left = new Set([askedAs('GET', BARE), 'GET /games'])
  expect(readsStillAsked([askedAs('GET', BARE), 'GET /status'], left, new Set(), new Set(['GET /status']))).toEqual(['GET /pipeline/match/sweep'])
})
