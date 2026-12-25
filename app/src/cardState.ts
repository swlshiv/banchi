/* CARD-STATE VOCABULARY AND THE AGE OF A READING — no component in it.
 *
 * SPLIT OUT SO `CardLocations.tsx` CAN HOT-RELOAD. React Refresh only updates a module in
 * place when every export it has is a component, and that file exported four plain functions
 * beside two components, so every edit to it reloaded the whole page. Vite named it each
 * time:
 *
 *     hmr invalidate /src/CardLocations.tsx  Could not Fast Refresh ("readingAgo" export
 *     is incompatible)
 *
 * `SOLD` and `RETIRED` live here rather than beside the component because they are the
 * vocabulary `stateTone` and `stateLabel` are written in — D26's two doors out — and the
 * component imports them back.
 */

import type { RetireReason } from './types'
import { absoluteDate, ageDays, clockTime, relativeDate, toDate } from './dates'

/** The ago phrase for a reading's stamp, or null where it has none. `dates.relativeDate` is the home. */
export function readingAgo(at: string | null | undefined): string | null {
  return toDate(at) === null ? null : relativeDate(at)
}

/** `Recent`, or `Recent, 5 hours`: a reading's age said as a bound, never a date. From `STALE_READING_DAYS` on it is not
 *  recent, so the age stands alone (`115 days`). Null where unread. */
export function readingBound(at: string | null | undefined): string | null {
  const when = toDate(at)
  if (when === null) return null
  const elapsed = Math.max(0, Date.now() - when.getTime())
  const age = (n: number, one: string): string => `${n} ${one}${n === 1 ? '' : 's'}`
  if (elapsed < 2 * 60_000) return 'Recent'
  if (elapsed < 3_600_000) return `Recent, ${age(Math.floor(elapsed / 60_000), 'minute')}`
  const days = ageDays(when, new Date())
  if (days >= STALE_READING_DAYS) return age(days, 'day')
  return `Recent, ${days === 0 ? age(Math.floor(elapsed / 3_600_000), 'hour') : age(days, 'day')}`
}

/** The days of a reading's age, as its age phrase counts them, or null when it has no usable stamp. */
export function readingDays(at: string | null | undefined): number | null {
  const when = toDate(at)
  return when === null ? null : ageDays(when, new Date())
}

/** A reading this many days old is not recent: `readingBound` above says its age alone, and `CardHero.tsx` draws its dot
 *  amber. The amber state is PROVISIONAL (card-detail spec, item 4): the owner may drop it, and deleting `staleReading`
 *  below with its one call site is the whole removal. */
export const STALE_READING_DAYS = 3
export function staleReading(at: string | null | undefined): boolean {
  const days = readingDays(at)
  return days !== null && days >= STALE_READING_DAYS
}

/** When the store last wrote a SKU's live figure: the reading from TCGplayer, or a box release after
 *  it, which lowers the figure and is no reading (`store/master.py` `Listing`'s `live_observed_at`). */
export function figureWrittenAt(listing: { readonly live_as_of: string | null; readonly released_at?: string | null } | undefined): string | null {
  if (listing === undefined) return null
  const released = listing.released_at ?? null
  if (released === null) return listing.live_as_of
  return listing.live_as_of === null || Date.parse(released) > Date.parse(listing.live_as_of) ? released : listing.live_as_of
}

/** The moment itself, as a person's clock says it — the hover behind the coarse phrase. The
 *  kit's one date and one clock format (`dates.ts`). */
export function readingExact(at: string | null | undefined): string | undefined {
  if (typeof at !== 'string' || toDate(at) === null) return undefined
  return `${absoluteDate(at)}, ${clockTime(at)}`
}

/** A copy the pipeline considers gone. */
export const SOLD = 'sold'

/** The other door out (D26). On the Fulfiller's skin both read as the same fact. */
export const RETIRED = 'retired'

/** The ordinary state, and so the one a screen does not draw as a pill (UX-221): nearly every
 *  copy is identified, so the word tells the hand nothing. */
export const IDENTIFIED = 'identified'

/* The three states `store/master.py:TERMINAL_STATES` names: gone from the box, permanently. `moved` is one of them
   and is not a retire reason, because the card is fully sellable at a new key. A record may carry no state, and an
   unknown state is not a departure. A pooled card has no place, so its state is all that says it left. */
const GONE: ReadonlySet<string> = new Set([SOLD, RETIRED, 'moved'])
export function isGone(state: string | null): boolean {
  return state !== null && GONE.has(state)
}

/** The tone of a state pill. Shared with `BoxBrowse` so the two draw one register. */
export function stateTone(state: string): 'default' | 'ok' | 'warn' | 'accent' {
  if (state === SOLD) return 'ok'
  if (state === RETIRED || state === 'moved') return 'warn'
  if (state === 'captured') return 'accent'
  return 'default'
}

/** A card state as a word — the one map every state pill on the owner's screens draws
 *  through, so a raw wire value is never printed as a label. An unknown state is still
 *  shown, capitalised, rather than dropped. */
const STATE_WORDS: Readonly<Record<string, string>> = {
  captured: 'Captured',
  identified: 'Identified',
  sold: 'Sold',
  retired: 'Retired',
  moved: 'Moved',
}
export function stateLabel(state: string): string {
  const known = STATE_WORDS[state]
  if (known !== undefined) return known
  const raw = String(state).replace(/_/g, ' ')
  return raw.charAt(0).toUpperCase() + raw.slice(1)
}

/** A wire number this screen is about to do arithmetic on, as a number it can.
 *
 *  THE ONE PLACE `NaN` IS STOPPED, AND IT IS STOPPED BY COERCION RATHER THAN BY A CHECK AT
 *  EACH READER (D115, amended). `Math.max(0, undefined)` is `NaN`, and `NaN` survives every
 *  `Math.max`, every subtraction and every template literal after it — so an absent counter
 *  does not fail loudly, it renders `NaN live` on the screen where money is decided. That is
 *  what shipped: `cli/cmd_join.py` froze `listing` into `pricing.json` before D115 existed,
 *  and all 171 stored listings on the owner's store carry no `sold_here` at all.
 *
 *  A TYPE CANNOT CATCH THIS ONE. `PricingSku.listing` is a record read back off disk, not a
 *  value the server composes, so its declaration describes what `join` writes TODAY and every
 *  table written before a field existed contradicts it. `PricingPayload.written_at` is the
 *  same class and says so; what this adds is that the arithmetic is guarded even where the
 *  declaration has not caught up. */
function figure(n: number | null | undefined): number {
  return typeof n === 'number' && Number.isFinite(n) ? Math.max(0, n) : 0
}

/** What this store believes TCGplayer is holding NOW: the reading, less what has sold here
 *  since it (D115).
 *
 *  ONE HELPER RATHER THAN SIX SUBTRACTIONS. `store/master.py:Listing.live_estimate` is the
 *  same expression server-side, and a derived value never rides a payload — so the two
 *  numbers travel and the client subtracts. Six inline `Math.max(0, …)` is the rule living in
 *  six places, which is what `SearchGroup.listable` exists to avoid for the shelf count.
 *
 *  AND BECAUSE THE CLIENT IS THE SUBTRACTOR, THE CLIENT OWNS THE GUARD ON ITS INPUTS (D115,
 *  amended). Both are taken as `number | null | undefined` and read through `figure` above,
 *  so a `listing` object written before `sold_here` existed draws the reading itself — which
 *  is what this screen drew before D115, and correct as of the join. The route is deliberately
 *  NOT where that zero is supplied: `do_pipeline_pricing` serves `pricing.json` through and
 *  the honest fill is the same constant, because the store's counter counts sales since THE
 *  STORE'S OWN reading and pairing it with the run's frozen one double-counts every
 *  `reconcile --live` run since the join — the arbitration `pricingSource.ts:asRow` already
 *  spends a paragraph refusing for the very same reason.
 *
 *  FLOORED, AND THE FLOOR IS NOT AN ERROR CASE. A counter above the reading is the ordinary
 *  state of a store whose reading predates its sales, and the honest answer there is "we
 *  believe none is for sale" — which is what zero says. */
export function forSale(live: number | null | undefined, soldHere: number | null | undefined): number {
  return Math.max(0, figure(live) - figure(soldHere))
}

/** How many copies have sold here since the reading, as a figure a sentence may be built on.
 *
 *  EXPORTED SO A READER NEVER TESTS THE RAW FIELD. `soldHere > 0` on an absent counter is
 *  `false`, which is the right answer by accident; `${soldHere} sold since` on the same value
 *  is `undefined sold since`, which is the same defect one branch over. One reading, one
 *  coercion, and the clause and the figure can never disagree. */
export function soldSince(soldHere: number | null | undefined): number {
  return figure(soldHere)
}

/* THE FIVE WAYS A CARD LEAVES WITHOUT A SALE (D26), ONE LABEL AND ONE SENTENCE EACH (UX-241).
 *
 * Inventory's Retire dialog and Review's Close dialog named the same stored codes two ways:
 * "Pulled out" beside "Pulled", "Not in a condition to sell" beside "Not sellable at the
 * condition listed". This is the one table both read. The stored code never reaches the screen
 * (D196): a screen draws `label` and `said`. */
export const RETIRE_REASONS: readonly { readonly reason: RetireReason; readonly label: string; readonly said: string }[] = [
  { reason: 'pulled', label: 'Removed', said: 'Taken out of the box by hand.' },
  { reason: 'damaged', label: 'Damaged', said: 'Not in a condition to sell.' },
  { reason: 'lost', label: 'Lost', said: 'Gone, and not sold.' },
  { reason: 'given_away', label: 'Given away', said: 'Left as a gift or a trade.' },
  { reason: 'master_set', label: 'Master set', said: 'Kept for your own collection.' },
]

/** The retire reason as a person reads it: `given_away` is `Given away`. Takes `string` because
 *  `DepartedCard.retire_reason` is stored untyped. An unknown value falls back to itself. */
export function reasonWord(reason: string): string {
  if (reason === 'empty_slot') return 'Empty slot' // retired by the identify press, never picked by a person
  return RETIRE_REASONS.find((candidate) => candidate.reason === reason)?.label ?? reason
}
