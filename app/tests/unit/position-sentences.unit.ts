// Protects: a sold copy whose section has no card left says the section is empty now, not that its part of the box is not recorded.
// Governs: D155, app/src/position.ts's sectionBlankSentence
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { test, expect } from './unit'
import { lifted } from './lifted'
import type { Place } from '../../src/types'

/* `position.ts` imports the client module, which the unit tier cannot load, so the product's own functions are lifted. */
const SRC = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'src')
const source = (file: string): string => readFileSync(join(SRC, file), 'utf8')
const server = source('server.ts')
const position = source('position.ts')
const sectionBlankSentence = new Function(
  [
    lifted(server, 'positionLabel', 'function'),
    lifted(server, 'isDeparted', 'function'),
    lifted(position, 'sectionSpan', 'function'),
    lifted(position, 'sectionBlankSentence', 'function'),
    'return sectionBlankSentence',
  ].join('\n'),
)() as (place: Place, persona?: 'owner' | 'fulfiller') => string

/* A sold copy's place: no slot and no card, and the section it left. A section with no card left ends before it starts. */
const sold = (over: Partial<Place> = {}): Place => ({
  label: 'Box 3 · departed',
  located: true,
  box: 3,
  index: 21,
  slot: null,
  card: null,
  section: 2,
  box_name: 'RB Epics',
  section_start: 12,
  section_end: 11,
  box_total: 133,
  fraction: null,
  neighbors: null,
  section_gaps: 0,
  ...over,
})

test('a sold copy whose section emptied says the section is empty now, in each persona\'s words', () => {
  expect(sectionBlankSentence(sold())).toBe('the section it was in is empty now')
  expect(sectionBlankSentence(sold(), 'fulfiller')).toBe('The section it was in is empty now')
  expect(sectionBlankSentence(sold({ section: null })), 'control: no section is recorded').toBe('which part of the box it was in is not recorded')
})
