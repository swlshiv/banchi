// Protects: A Pricing row draws one short clause of the server's sentence: the last clause for a Needs You row, the first for a Suggested row, and the words the server wrote where it has no rule for them.
// Governs: DEBT-short-reason-code (the cut reads the server's word order)
import { expect, test } from './unit'
import { shortReason } from '../../src/pricingReason'

/* THE ROW'S ONE LINE. `shortReason` is exported, so the unit tier calls it directly. Each case states the words a
 * person reads on the row, so a change to the cut or to the wording shows here before it shows on the screen. */

test('a Needs You row draws the capped clause in words a row can say on its own', () => {
  expect(shortReason('Live price is $30.00; capped at your 25%', 'needs_you')).toBe('price move capped at your 25%')
})

test('a Needs You row draws a whole-dollar ceiling as "worth $N or more, your call"', () => {
  expect(shortReason('Asking $9.00; at or above $25.00', 'needs_you')).toBe('worth $25 or more, your call')
})

test('a Needs You ceiling keeps its cents when the server sent them', () => {
  expect(shortReason('Asking $9.00; at or above $25.50', 'needs_you')).toBe('worth $25.50 or more, your call')
})

test('a Needs You ceiling with more than two decimals is not cut, and draws the server words', () => {
  expect(shortReason('Asking $9.00; at or above $25.005', 'needs_you')).toBe('at or above $25.005')
})

test('a Needs You row with one clause draws that clause', () => {
  expect(shortReason('capped at your 25%', 'needs_you')).toBe('price move capped at your 25%')
})

test('a Needs You tail the cut does not know is drawn exactly as the server wrote it', () => {
  expect(shortReason('Listed; no market price', 'needs_you')).toBe('no market price')
  expect(shortReason('Listed; some clause the server adds later', 'needs_you')).toBe('some clause the server adds later')
})

test('a Suggested row draws its first clause, the main trigger', () => {
  expect(shortReason('Market fell 10%; capped at your 25%', 'suggested')).toBe('Market fell 10%')
})

test('an empty or blank reason draws nothing in either group', () => {
  expect(shortReason('', 'needs_you')).toBe('')
  expect(shortReason('   ', 'suggested')).toBe('')
})
