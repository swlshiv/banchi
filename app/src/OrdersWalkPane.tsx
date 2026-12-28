/* app/src/OrdersWalkPane.tsx — the walk: the cards to pick for the buyers walked, in the order
 * the boxes are walked (`docs/specs/order-walk-plan.md` §13).
 *
 * THE WIRE IS UNCHANGED: `POST /orders/walk-plan` (`server.ts:walkPlan`), `WalkPlan` and its
 * parts, and the pull/undo write `Orders.tsx` already makes (`onWalkPull`/`onWalkUndo`,
 * `pullCopy`/`undoPull`). Nothing here edits `pipeline/walkplan.py`; which drawers, which
 * cards, and the density order are exactly what the solver already decided.
 *
 * A ROW IS A PICK COUNT (D212, D279, UX-198): one card in one section,
 * "Pick 2, 1 here", never a list of chosen copies. The hook below still keeps one internal row per
 * copy of the solver's reach, because the press and its undo act on one physical copy; the list
 * folds them by take. `here` is the solver's own flag and this file does not recompute it.
 *
 * EVERY COPY HAS ONE PLACE, AND THE WALK HOLDS ITS STOPS (`docs/specs/order-walk-plan.md` §8). The held plan's
 * copies carry the newest place a sale, an undo or a re-read answered, and the list, the section title, the pane and
 * the buttons all read it there. While the same buyers are walked, a re-read keeps the stops and copies and takes
 * their places and owed figures (`holdWalk`); it takes a new plan only when the held copies cannot cover what is owed.
 *
 * THE CARD PANE MOVED OUT (D304, lane A3): what
 * used to be `WalkCardPane` here is now `Orders.tsx`'s own use of `CardHero.tsx:CardPane` and
 * `CardLocations.tsx:CardLocations`, reused whole rather than forked — the walk-only pane and
 * its `orders-card-*` classes are deleted, not adapted. `pickFigureOf` and `RowAction` are
 * exported from here because `Orders.tsx` still needs them: the "Pick N" figure, and the
 * one press (Mark sold / Undo) `CardLocations`'s own `renderAction` slot calls per copy.
 */
import { useEffect, useMemo, useRef, useState } from 'react'
import { Button, CardThumb, Icon, IconButton, Kbd, Loading, Notice, Pill, QueuedNote, useScreenKeys } from './kit'
import { dismissToast, toast, toastOnce } from './kit/toast'
import { withinRoundLimit } from './afterWrite'
import { placePartsOf, placeSaid, placeWithoutCardOf, sayPlace, sectionCountOf, sectionCountWords, sectionTitleText, type SectionTitleParts } from './position'
import { orderBuyerLabel, withOwed } from './orderView'
import { hasGoneOut, ownsAWalkableBody, pickRank, shippedShareOf, type CopyCounts } from './orderBuyers'
import { saleAbout } from './OrdersHubStore'
import { SectionTitle } from './SectionTitle'
import { cancel, lineDrained, queueWrite, sayQueued, writesAnswered, writesInLine, type LineJob } from './writeLine'
import { MarkSoldButton, UndoSaleButton, markFreshSale, clearFreshSale, noteUndoPressedBy, undoShownFor } from './CardLocations'
import { cardAim, ALREADY_SOLD, COPY_ALREADY_PULLED, describeFailure, failureGotNoAnswer, failureTone, getInventoryBox, getInventoryCopies, getOrders, isFinalUndoRefusal, photoUrl, unconfirmedSaid, unconfirmedSale, walkPlan } from './server'
import type { Failure } from './server'
import type {
  InventoryCard,
  OrderRow,
  Place,
  PullRefresh,
  PullTarget,
  SearchCopy,
  SearchGroup,
  WalkPlan,
  WalkPlanCopy,
  WalkPlanStop,
  WalkPlanTake,
} from './types'

/** `owed` is the order's owed count for the line after the write, off the reply (`PullResult.owed`): the figure the walk
 *  keeps on its plan's refs in place of counting its own sales. Absent from an older server, and the plan's own stands. */
export type WalkPullOutcome =
  | { readonly ok: true; readonly place: string; readonly refreshed: readonly Place[]; readonly owed?: number }
  | { readonly ok: false; readonly failure: Failure }

export type WalkUndoOutcome =
  | { readonly ok: true; readonly refreshed: readonly Place[]; readonly owed?: number; readonly moved?: false }
  | { readonly ok: false; readonly failure?: Failure }

/** `Orders.tsx`'s own pull for this screen — the write `onPull` already makes for the "By
 *  order" fold, over the walk's own shape. `Mark sold` is the button; this is what it calls. */
export type WalkPullFn = (args: {
  readonly order: OrderRow
  readonly sku: string
  readonly name: string
  readonly target: PullTarget
  readonly place: string | null
  readonly refresh: readonly PullRefresh[]
}) => Promise<WalkPullOutcome>

/** `place` is where the copy was sold; `rowPlace` is where its row draws it now (a later sale may have renumbered the
 *  section), the place a no-answer undo body points the reader to. */
export type WalkUndoFn = (
  target: PullTarget,
  place: string,
  name: string,
  refresh: readonly PullRefresh[],
  rowPlace: string,
) => Promise<WalkUndoOutcome>

/** A take's `for` names every order sharing it, and `ref.owed` is what it still wants: the plan's own figure,
 *  replaced by the answer of each sale and undo the walk makes (`applyOwed`), so the walk never counts its own sales.
 *  `unanswered` holds the sales still queued or out, which no answer has reached yet. The press goes to the ref
 *  whose remaining (`owed` minus those sales) is smallest
 *  and still positive — the fewest-remaining-first rule, because the order closest to done is
 *  the one a single short copy is most likely to finish. Ties go to the order placed longest
 *  ago. BUT `pickRank` COMES BEFORE BOTH: a shipped or completed order that still owes takes a press
 *  only when no order of the take whose cards have not gone out owes the card, whatever their figures
 *  and ages. AN ORDER WITH NOTHING LEFT OWED IS NEVER PICKED — no `for[0]` fallback
 *  (`docs/specs/order-walk-plan.md` §8): the caller who used to fall through to a
 *  full order now gets `null` and refuses the press before the server has to. */
function pickOrderFor(
  take: WalkPlanTake,
  ordersByKey: ReadonlyMap<string, OrderRow>,
  unanswered: ReadonlyMap<string, number>,
): OrderRow | null {
  let best: { order: OrderRow; rank: number; remaining: number; placedAt: string } | null = null
  for (const ref of take.for) {
    const order = ordersByKey.get(ref.key)
    if (order === undefined) continue
    const remaining = ref.owed - (unanswered.get(ref.key) ?? 0)
    if (remaining <= 0) continue
    /* `\uFFFF` SORTS AFTER EVERY REAL TIMESTAMP, never before — `?? ''` was the review
       round's finding 4's second half: an empty string sorts BEFORE any real date, so an
       order with no `placed_at` read as the oldest possible order and won every tie it was
       in, which is backwards from "placed longest ago" (an unknown age is not a claim of
       great age). An order with no `placed_at` now loses every tie to one with a real date. */
    const placedAt = order.placed_at ?? '\uFFFF'
    const rank = pickRank(order)
    if (
      best === null ||
      rank < best.rank ||
      (rank === best.rank && (remaining < best.remaining || (remaining === best.remaining && placedAt < best.placedAt)))
    ) {
      best = { order, rank, remaining, placedAt }
    }
  }
  return best === null ? null : best.order
}

/** One pick line: a card's take at one stop. */
type PickLine = { readonly takeKey: string; readonly take: WalkPlanTake }

const planLinesOf = (plan: WalkPlan | null): PickLine[] =>
  (plan?.stops ?? []).flatMap((stop) => stop.takes.map((take) => ({ takeKey: rowKeyOf(stop.key, take.sku), take })))

/** The copies another screen took that one line lists and could answer for: its stop's, and the spares no stop reaches
 *  (`homedKeys`, every copy some stop reaches). */
function goneAgainstOf(take: WalkPlanTake, gone: ReadonlySet<string>, homedKeys: ReadonlySet<string>): number {
  return take.copies.filter((copy) => gone.has(copy.key) && (copy.here || !homedKeys.has(copy.key))).length
}

/** WHAT A LINE STILL ASKS FOR: what it wants, less what this walk sold for it (`askedNow`) and what was waived. The list
 *  row, the pane, the strip's badge, the next place and the walk head all read it, and it is the walk's one test for done. */
function stillAsked(take: WalkPlanTake, picked: number | undefined, waived: number | undefined): number {
  return Math.max(0, take.wanted - (picked ?? 0) - (waived ?? 0))
}

/** What a row and the pane say of a take: "Pick N", "M here" and "K short".
 *
 *  `onHand` IS THE STORE-WIDE ON-HAND COUNT FOR THE SKU — `take.copies` already lists every
 *  on-hand copy, not only this stop's reach (D212/D93/D97), so its length is the true
 *  denominator. `owed` is the walked set's own demand (`owedBySku`, which excludes a
 *  stood-down line the same way the planner does). `Y` MUST NEVER COUNT A COPY THE STORE DOES
 *  NOT HAVE — the diagnosed defect (`docs/specs/order-walk-plan.md` §8): Rengar's "of
 *  8" implied 7 more copies waited elsewhere, and none did. Where `owed` outruns `onHand`,
 *  `of` is capped at what is really here and `short` carries the gap, so the row can say "7
 *  short" instead of a wrong count (the owner's wording ruling, 2026-09-25: "say what's short
 *  but it's not intuitive to use so much verbiage").
 *
 *  `short` IS THIS LINE'S SHARE OF THE CARD'S SHORTAGE (`shortSharesOf`), passed in and handed back: no line works out a
 *  shortage of its own.
 *
 *  `soldKeys` ARE THE COPIES NO LONGER THERE, `picked` HOW MANY SALES COUNT FOR THIS LINE (`askedNow`). `waived` says
 *  how many copies another screen took that this line no longer wants (`holdWalk`). */
export function pickFigureOf(
  take: WalkPlanTake,
  owedBySku: ReadonlyMap<string, number>,
  short = 0,
  soldKeys: ReadonlySet<string> = NO_SOLD,
  picked = 0,
  waived = 0,
): { readonly of: number; readonly short: number; readonly total: number; readonly here: number; readonly done: boolean } {
  /* A LINE THAT WANTS NOTHING IS NOT PICKED: nothing was taken for it here (`holdWalk`). The walk says "Not needed",
     or the card's shortage where this line is the one to say it (`shortSharesOf`). */
  if (take.wanted === 0) return { of: 0, short, total: 0, here: 0, done: false }
  /* A SOLD COPY IS NOT STILL TO PICK AND NOT ON HAND: `groupOf` keeps every take copy (the rows draw sold ones), so a
     caller that holds the walk's `soldKeys` passes them and this nets them out of every figure below. */
  const unsold = take.copies.filter((copy) => !soldKeys.has(copy.key))
  const onHand = unsold.length
  /* `picked` IS THIS PICK'S OWN SALES (`askedNow`): a sale counts where it was pressed, whichever stop's copy it was,
     because a take lists every on-hand copy (D212) and `wanted` is what this stop is to supply. */
  const wantedLeft = stillAsked(take, picked, waived)
  const owed = Math.max(wantedLeft, owedBySku.get(take.sku) ?? wantedLeft)
  const of = Math.min(owed, onHand)
  /* `total` IS THE COUNT STILL TO PICK THAT THE STORE CAN SUPPLY, THE PICK CHIP'S NUMBER ("Pick 4" for four
     owed, though this stop holds three): every owed copy the store really has (`of`). It never counts an owed copy the
     store lacks, which `short` carries alone (the "2 short" wording above). It was once `max(wantedLeft, of)`, which counted
     the missing copies when a take's `wanted` outran the copies on hand; the planner caps `wanted` at on-hand, so only a
     hand-built take reached that, but the figure must hold for any take.
     `here` is how many of it this stop holds, so the chip can say a copy waits at another stop. */
  const here = Math.min(wantedLeft, unsold.filter((copy) => copy.here).length, of)
  /* `done`: nothing is left to pick for this take, by the walk's own sales or because it is no longer wanted. */
  const done = wantedLeft === 0
  return { of, short, total: of, here, done }
}

const NO_SOLD: ReadonlySet<string> = new Set()
const NO_WAIVED: ReadonlyMap<string, number> = new Map()
const NO_SHORTS: ReadonlyMap<string, number> = new Map()

/** A CARD'S SHORTAGE BELONGS TO NO STOP (D212), so its lines never each say it: the card's last line that wants a copy
 *  and is drawn says all of it (`useWalkShorts`, by SKU), or its last drawn line where none wants one. `folded` are the
 *  lines Hide picked has taken off the list. By take key. */
export function shortSharesOf(lines: readonly PickLine[], bySku: ReadonlyMap<string, number>, folded: ReadonlySet<string> = NO_SOLD): ReadonlyMap<string, number> {
  const drawn = lines.filter((line) => !folded.has(line.takeKey))
  /* The lines that want a copy come last, so they win the card's entry. */
  const ranked = [...drawn.filter((line) => line.take.wanted === 0), ...drawn.filter((line) => line.take.wanted > 0)]
  const last = new Map(ranked.map((line) => [line.take.sku, line.takeKey] as const))
  return new Map([...last].map(([sku, takeKey]) => [takeKey, bySku.get(sku) ?? 0] as const))
}

/** EVERY FIGURE A TAKE'S PICK CHIP CAN SHOW AS THE WALK SELLS ITS COPIES (D313). A sale removes one copy from the take's
 *  unsold set, and whether this stop reaches it decides the "here" pill. It counts against this pick only when it was
 *  pressed here. So the states are the triples "h copies here sold, o copies elsewhere sold, p of them picked here", at
 *  most copies cubed figures, never a subset walk. The pick chip reserves the widest of them from the first paint, so a
 *  sale never grows it and slides the facts row. */
export function reachablePickFigures(
  take: WalkPlanTake,
  owedBySku: ReadonlyMap<string, number>,
  short = 0,
): ReturnType<typeof pickFigureOf>[] {
  const here = take.copies.filter((copy) => copy.here)
  const other = take.copies.filter((copy) => !copy.here)
  const out: ReturnType<typeof pickFigureOf>[] = []
  /* ONE SET, GROWN AND SHRUNK IN PLACE: `pickFigureOf` only reads it, and a fresh set per state made this the cost of a render. */
  const sold = new Set<string>()
  for (let h = 0; h <= here.length; h++) {
    if (h > 0) sold.add(here[h - 1]!.key)
    for (let o = 0; o <= other.length; o++) {
      if (o > 0) sold.add(other[o - 1]!.key)
      for (let p = 0; p <= Math.min(take.wanted, h + o); p++) out.push(pickFigureOf(take, owedBySku, short, sold, p))
    }
    for (const copy of other) sold.delete(copy.key)
  }
  return out
}

/** THE WIDEST FIGURE OF EACH SHAPE A PICK CHIP CAN TAKE (D313): the chip is "Pick N", with a "here" pill, a "short" pill, or both
 *  beside it. Each shape keeps its own widest number per pill, drawn from the states that really have that shape, so the chip
 *  reserves the widest SINGLE state it can reach and never one that mixes a big number from one take with a shape of another.
 *  `null` where no take reaches the shape. */
export type PickPeak = {
  readonly plain: { readonly n: number }
  readonly here: { readonly n: number; readonly here: number } | null
  readonly short: { readonly n: number; readonly short: number } | null
  readonly both: { readonly n: number; readonly here: number; readonly short: number } | null
  /** "Picked" with its card's shortage beside it. */
  readonly picked: { readonly short: number } | null
}

export const NO_PICK_PEAK: PickPeak = { plain: { n: 1 }, here: null, short: null, both: null, picked: null }

/** Folds the states of every line into a `PickPeak`, starting from `from` so a peak only rises. */
export function reachablePickPeak(
  lines: readonly PickLine[],
  owedBySku: ReadonlyMap<string, number>,
  from: PickPeak = NO_PICK_PEAK,
  shorts: ReadonlyMap<string, number> = NO_SHORTS,
): PickPeak {
  let { plain, here, short, both, picked } = from
  for (const line of lines) {
    for (const f of reachablePickFigures(line.take, owedBySku, shorts.get(line.takeKey))) {
      const elsewhere = !f.done && f.here < f.of
      const gap = f.short
      if (f.done) {
        if (gap > 0) picked = { short: Math.max(picked?.short ?? 1, gap) }
      } else if (elsewhere && gap > 0) both = { n: Math.max(both?.n ?? 1, f.total), here: Math.max(both?.here ?? 1, f.here), short: Math.max(both?.short ?? 1, gap) }
      else if (elsewhere) here = { n: Math.max(here?.n ?? 1, f.total), here: Math.max(here?.here ?? 1, f.here) }
      else if (gap > 0) short = { n: Math.max(short?.n ?? 1, f.total), short: Math.max(short?.short ?? 1, gap) }
      else plain = { n: Math.max(plain.n, f.total) }
    }
  }
  return { plain, here, short, both, picked }
}

/* ---------------------------------------------------------------------- the walk list's rows */

/** One physical pick — one row in the walk list, one card a hand can go stand at. */
export type WalkRow = {
  readonly rowKey: string
  readonly takeKey: string
  readonly stopKey: string
  readonly take: WalkPlanTake
  readonly copy: WalkPlanCopy
}

function rowKeyOf(stopKey: string, sku: string): string {
  return `${stopKey}/${sku}`
}

/** Flat, in the solver's own order: stops as given, takes as given, and — within a take — only
 *  the copies THIS stop reaches (`here: true`), in the wire's own order. Nothing here sorts. */
function rowsOf(plan: WalkPlan | null): WalkRow[] {
  if (plan === null) return []
  const out: WalkRow[] = []
  for (const stop of plan.stops) {
    for (const take of stop.takes) {
      for (const copy of take.copies) {
        if (!copy.here) continue
        out.push({ rowKey: `${stop.key}/${take.sku}/${copy.key}`, takeKey: rowKeyOf(stop.key, take.sku), stopKey: stop.key, take, copy })
      }
    }
  }
  return out
}

/** `BoxBrowse.tsx`'s own `sectionTitleOf`, restated for a stop rather than a `Row` — a pooled
 *  stop reads `Pooled: <game>`, same as `#/inventory`'s pooled shelf; a physical one leads
 *  with the box (the walk crosses boxes, which a single box's own section list never has to
 *  say) and then the section, exactly as `#/inventory` composes it. D218: the separators are
 *  punctuation in a real sentence, never a typed middle dot.
 *
 *  THE TITLE STATES THE SECTION'S OWN COUNT, NEVER THE STOP'S BOX-WIDE `span`. The rows under
 *  it read `#${place.card}`, the number WITHIN THE SECTION (`pipeline/join.py:Position.card`);
 *  `span` is `section_start`/`section_end`, counted across the whole box. `#54–#93` over a row
 *  reading `#37` is two rulers on one screen, the defect `sectionCountOf` already fixed on
 *  `#/inventory`. `place` is that of the section's first copy still there — a `here` copy, so it
 *  stands in this stop's box and section. Null where every copy of the section has left, and the
 *  title then says no count. */
function stopTitle(stop: WalkPlanStop, place: Place | null): SectionTitleParts {
  if (stop.pooled) return { head: `Pooled: ${stop.game_display ?? 'cards'}`, count: null }
  const box = stop.box_name ?? ''
  if (stop.section === null) return { head: box, count: null }
  const named = stop.section_name ? `Section ${stop.section}: ${stop.section_name}` : `Section ${stop.section}`
  return { head: box ? `${box}, ${named}` : named, count: place === null ? null : sectionCountWords(sectionCountOf(place)) }
}

export type WalkSection = { readonly key: string; readonly title: string; readonly parts: SectionTitleParts; readonly rows: readonly WalkRow[] }

/** Run-length over the flat rows, the same trick `BoxBrowse.tsx:sectionsOf` uses, keyed by the
 *  stop rather than by a title string so a re-plan cannot merge two stops that only happen to
 *  print the same words. */
function sectionsOf(plan: WalkPlan | null, rows: readonly WalkRow[], soldKeys: ReadonlySet<string>): WalkSection[] {
  if (plan === null) return []
  const stopByKey = new Map(plan.stops.map((stop) => [stop.key, stop] as const))
  const runs: { readonly key: string; readonly rows: WalkRow[] }[] = []
  for (const row of rows) {
    const open = runs[runs.length - 1]
    if (open !== undefined && open.key === row.stopKey) open.rows.push(row)
    else runs.push({ key: row.stopKey, rows: [row] })
  }
  return runs.map((run) => {
    const stop = stopByKey.get(run.key)
    const there = run.rows.find((row) => !soldKeys.has(row.copy.key))
    const parts: SectionTitleParts = stop === undefined ? { head: run.key, count: null } : stopTitle(stop, there?.copy.place ?? null)
    return { key: run.key, title: sectionTitleText(parts), parts, rows: run.rows }
  })
}

/** WHERE A SECTION ENDS WHEN EVERY HELD COPY OF IT HAS LEFT, so no read says (D58: each copy that leaves closes the
 *  section up by one). `departed` are those copies' places, each as last read before its copy left: the shortest of them
 *  is the newest, and every copy read at that length has left since. Nothing where the box cannot be counted. */
function closedUp(held: Place, departed: readonly Place[]): Partial<Place> {
  const lengths = departed.flatMap((place) => sectionCountOf(place)?.of ?? [])
  const own = sectionCountOf(held)?.of
  if (own === undefined || lengths.length === 0) return {}
  const newest = Math.min(...lengths)
  const lost = own - Math.max(0, newest - lengths.filter((length) => length === newest).length)
  return { section_end: held.section_end === null ? null : held.section_end - lost, box_total: held.box_total - lost }
}

/** `Inventory.tsx`'s own `loneGroup` and the old `TakeBlock`'s `group`, restated: a
 *  `SearchGroup` synthesised from one take's wire fields, over WHICHEVER copies the caller
 *  hands it — every on-hand copy for the pane's own `currentGroup`, or just this stop's `here`
 *  copies for one `WalkList` line (A4) — in the WIRE's own order, never re-sorted here, and
 *  drawn with `preserveOrder` below so `CardLocations` never re-sorts it either. `on_hand`
 *  stays the take's TRUE store-wide count regardless of which subset `copies` draws, because a
 *  line's own group still answers "how many are there", not "how many are here".
 *  A COPY IN `soldKeys` IS DRAWN AS A DEPARTED ONE (D259): no card number and no mark on its ruler, since
 *  the number it stood at is the next card's now. Its ruler ends where a copy still in that section of `plan` says the
 *  section ends now, and with no such copy where the copies that left it put the end (`closedUp`). */
function groupOf(
  take: WalkPlanTake,
  copies: readonly WalkPlanCopy[],
  soldKeys: ReadonlySet<string>,
  cards: ReadonlyMap<string, InventoryCard>,
  plan: WalkPlan | null,
): SearchGroup {
  /* Each copy once: every take of its card lists it. */
  const listed = [...new Map((plan === null ? [] : takesOf(plan)).flatMap((one) => one.copies).map((copy) => [copy.key, copy] as const)).values()]
  const departed = (held: Place): Place => {
    const inSection = listed.filter((copy) => copy.place.box === held.box && copy.place.section === held.section)
    const now = inSection.find((copy) => !soldKeys.has(copy.key))?.place
    const bounds =
      held.section === null
        ? {}
        : now !== undefined
          ? { section_start: now.section_start, section_end: now.section_end, box_total: now.box_total }
          : closedUp(held, inSection.map((copy) => copy.place))
    return { ...held, ...bounds, slot: null, card: null, fraction: null }
  }
  return {
    sku: take.sku,
    names: take.name === null ? [] : [take.name],
    number: null,
    printed_total: null,
    number_display: take.number_display,
    set_hint: null,
    set: take.set,
    rarity: take.rarity,
    condition: take.condition,
    listed: take.listed ?? { pushed: 0, staged: 0, live: 0 },
    sold_here: take.sold_here ?? 0,
    on_hand: take.copies.length,
    listable: 0,
    live_as_of: take.live_as_of ?? null,
    // NEVER READ HERE. A synthesised group, one take and never ranked against another.
    rank: 0,
    copies: copies.map((copy): SearchCopy => {
      const place = soldKeys.has(copy.key) ? departed(copy.place) : copy.place
      /* A PLACE MAY CARRY NO NEIGHBOURS. The row then borrows those of the card at this place off the inventory read
         `Orders.tsx` already holds, never asked for again. */
      const neighbors = place.neighbors ?? cards.get(`${place.box}/${place.index}`)?.place?.neighbors ?? null
      return {
        key: copy.key,
        state: copy.state,
        state_at: null,
        has_photo: copy.has_photo,
        capture_id: copy.capture_id,
        cid: copy.cid,
        place: place.neighbors === neighbors ? place : { ...place, neighbors },
      }
    }),
  }
}

/* ------------------------------------------------------------------ one receipt (a Mark sold) */

/** ONE SALE THIS WALK MADE — no clock (`docs/specs/undo.md` §2-3, D164): a receipt names the write a
 *  copy's `Undo` would reverse, and `at` orders receipts against each other, never against a
 *  deadline. What ends a copy's OWN reversal is not this record aging out; it is a newer pull
 *  taking the "newest" rank away from it (below), or the walk itself resetting.
 *
 *  `phase` is how far the write has got. A press makes the receipt at once (`queued`), so the row
 *  draws sold before the server has heard of it: `sending` while its write is the one in flight,
 *  `recorded` once the server has it, `undoing` while its reversal waits or is out. A refusal that leaves the copy sold
 *  ends in a phase of its own, and the row draws Sold with no button: `elsewhere` when another tab sold or pulled the
 *  copy first (`already_sold`, `copy_already_pulled`), `spent` when the store refused the reversal for good
 *  (`isFinalUndoRefusal`). */
type Receipt = {
  readonly at: number
  readonly target: PullTarget
  readonly place: string
  readonly orderKey: string
  readonly sku: string
  /** The pick the sale was pressed at (one take at one stop), which is where it counts (`askedNow`). */
  readonly takeKey: string
  /** Every order of that pick: the store may have recorded the card for any of them (D212, `closedInWalk`). */
  readonly orders: readonly string[]
  /** Kept here, so a reversal never needs the plan: a failed read may have dropped it. */
  readonly name: string
  readonly phase: 'queued' | 'sending' | 'recorded' | 'undoQueued' | 'undoing' | 'elsewhere' | 'spent'
  /** The server has recorded the sale. A reversal still `undoQueued` after that waits for another press. */
  readonly saved?: boolean
}

/** A press refused because someone else took the copy (`elsewhere`) is no sale of this walk's. Its row keeps the
 *  receipt, so it reads Sold, but the copy counts for no line: it is a copy gone, like one a re-read finds missing. */
const isSale = (receipt: Receipt): boolean => receipt.phase !== 'elsewhere'

/* ------------------------------------------------------------------------------ the sales line */

/** ONE SALE THE LINE IS HANDLING, queued, out, or waiting to be reversed. Mutable on purpose: the line moves it
 *  through its phases and every mounted walk reads it, so a walk mounted after the press (the router remounts
 *  the screen on every route change) still finds the sale the press made. It carries its own write functions,
 *  because the screen that pressed it may be gone by the time it goes out. */
type LineSale = {
  readonly copyKey: string
  readonly at: number
  readonly target: PullTarget
  place: string
  readonly orderKey: string
  readonly sku: string
  readonly takeKey: string
  readonly orders: readonly string[]
  readonly name: string
  phase: Receipt['phase']
  saved?: boolean
  /** Its reversal is queued behind its write (`U` pressed while the write was out). */
  undoAfter: boolean
  /** It did not stand (refused, cancelled while queued, or reversed): the line skips what is left of it. */
  gone: boolean
  /** Its write got no answer, so the store may hold the sale all the same. */
  unanswered?: boolean
  /** Its sale write in the page's line, held so a press that cancels it before it is sent can take it back out. */
  job?: LineJob
  readonly onUndo: WalkUndoFn
  readonly refresh: () => readonly PullRefresh[]
  /** The place label the copy's row draws now, off the walk's current state, or null when the copy is gone from it. */
  readonly rowPlace: () => string | null
}

/** One write the walk hands to its line: a press's sale, or the reversal of one. Presses, reversals and a toast's Undo share
 *  the one line, so the server never hears two of the walk's writes together. */
type LineWrite =
  | {
      readonly kind: 'sell'
      readonly sale: LineSale
      readonly order: OrderRow
      readonly placeLabel: string | null
      readonly onPull: WalkPullFn
    }
  | { readonly kind: 'undo'; readonly sale: LineSale }

/** What one write's reply says of an order's line: the owed count it carried (`PullResult.owed`), or, from an older
 *  server that sends none, the one copy it moved (`delta`: -1 for a sale, +1 for its undo). */
type OwedNote = { readonly sku: string; readonly orderKey: string; readonly owed: number | undefined; readonly delta: -1 | 1 }

const owedNoteOf = (sale: LineSale, owed: number | undefined, delta: -1 | 1): OwedNote => ({ sku: sale.sku, orderKey: sale.orderKey, owed, delta })

/** What a mounted walk hears from the line, to keep its own rows and owed figures in step. */
type LineEvent =
  | { readonly type: 'phase'; readonly copyKey: string; readonly phase: Receipt['phase']; readonly place?: string; readonly refreshed?: readonly Place[]; readonly owed?: OwedNote }
  /* `unansweredTake` is the pick of a press that got no answer (`keepingSales`). */
  | { readonly type: 'drop'; readonly copyKey: string; readonly refreshed?: readonly Place[]; readonly owed?: OwedNote; readonly unansweredTake?: string }
  | { readonly type: 'busy'; readonly copyKey: string | null }

/* THE WALK'S SALES, at module level so they outlive any mounted walk: leaving the screen does not stop the writes
   already pressed. The writes themselves go through the walk's line in `writeLine.ts`. */
const WALK_LINE = 'orders'
const lineSales = new Map<string, LineSale>()
const lineListeners = new Set<(event: LineEvent) => void>()
let lineBusyCopy: string | null = null
let lastSaleAt = 0

function emitLine(event: LineEvent): void {
  for (const listener of lineListeners) listener(event)
}

function setLineBusy(copyKey: string | null): void {
  lineBusyCopy = copyKey
  emitLine({ type: 'busy', copyKey })
}

/** What the row shows for a sale. A reversal is `undoQueued` from the press until its own write goes out, behind its
 *  sale or behind any other write in the line, and `undoing` while that write is out. */
const phaseOf = (sale: LineSale): Receipt['phase'] => (sale.undoAfter && sale.phase === 'sending' ? 'undoQueued' : sale.phase)

const receiptOf = (sale: LineSale): Receipt => ({
  at: sale.at,
  target: sale.target,
  place: sale.place,
  orderKey: sale.orderKey,
  sku: sale.sku,
  takeKey: sale.takeKey,
  orders: sale.orders,
  name: sale.name,
  phase: phaseOf(sale),
  saved: sale.saved,
})

/** A sale that does not stand leaves the line, and every walk is told so its row goes back. */
function dropLineSale(sale: LineSale, refreshed?: readonly Place[], undone?: { readonly owed: number | undefined }): void {
  sale.gone = true
  if (lineSales.get(sale.copyKey) === sale) lineSales.delete(sale.copyKey)
  const owed = undone === undefined ? undefined : owedNoteOf(sale, undone.owed, 1)
  emitLine({ type: 'drop', copyKey: sale.copyKey, refreshed, owed, unansweredTake: sale.unanswered === true ? sale.takeKey : undefined })
}

/** A sale the server refused because the copy is no longer this tab's to sell: the row keeps its sold look and loses
 *  its button, and the line moves on. */
function strandLineSale(sale: LineSale, phase: 'elsewhere' | 'spent'): void {
  if (lineSales.get(sale.copyKey) === sale) lineSales.delete(sale.copyKey)
  sale.undoAfter = false
  sale.phase = phase
  /* The press noted the button that would replace the one it pressed, and no such button comes: ending the note lets focus land on the row. */
  clearFreshSale(sale.copyKey)
  emitLine({ type: 'phase', copyKey: sale.copyKey, phase })
}

async function runSell(job: Extract<LineWrite, { kind: 'sell' }>): Promise<void> {
  const { sale } = job
  if (sale.gone) return
  sale.phase = 'sending'
  emitLine({ type: 'phase', copyKey: sale.copyKey, phase: phaseOf(sale) })
  setLineBusy(sale.copyKey)
  let outcome: WalkPullOutcome
  try {
    outcome = await job.onPull({
      order: job.order,
      sku: sale.sku,
      name: sale.name,
      target: sale.target,
      /* D218: `place` reaches a toast body as plain text (`onWalkPull`'s own receipt),
         never a component that splits it — sent through `sayPlace` at the press, the one place the
         pre-write label crosses into text. */
      place: job.placeLabel,
      refresh: sale.refresh(),
    })
  } catch (err) {
    outcome = { ok: false, failure: describeFailure(err) }
  }
  if (!outcome.ok) {
    clearFreshSale(sale.copyKey)
    /* THE SERVER'S REFUSAL IS SAID HERE, once per write, even after the screen was left (the toast stack is
       the app's, and a refusal that reaches nobody did not happen, D171). `onWalkPull` also sets the screen's
       one failure line, but the next write in the line clears that before it can be read. */
    toastOnce(saleNotMarkedToast(sale, job.placeLabel, outcome.failure))
    /* ANOTHER TAB SOLD OR PULLED THIS COPY (undo.md §3): the row reads Sold with no button, not Mark sold over a card
       that is gone. Any other refusal puts the row back to what it was. */
    if (outcome.failure.code === ALREADY_SOLD || outcome.failure.code === COPY_ALREADY_PULLED) {
      sale.gone = true
      strandLineSale(sale, 'elsewhere')
      /* The copy is gone, and only the plan says whether the store is now short of the card: without it a line with no
         other copy still asks for one and offers no press. */
      rereadWalk()
    } else {
      sale.unanswered = failureGotNoAnswer(outcome.failure)
      dropLineSale(sale)
    }
  } else {
    sale.place = outcome.place
    sale.saved = true
    if (sale.undoAfter) sale.phase = 'undoQueued'
    else {
      sale.phase = 'recorded'
      if (lineSales.get(sale.copyKey) === sale) lineSales.delete(sale.copyKey)
    }
    emitLine({ type: 'phase', copyKey: sale.copyKey, phase: sale.phase, place: outcome.place, refreshed: outcome.refreshed, owed: owedNoteOf(sale, outcome.owed, -1) })
  }
  setLineBusy(null)
}

/** THE TOAST FOR A SALE THAT DID NOT COME BACK MARKED. A refusal is the server's "no" and keeps its sentence. A 5xx or a lost connection
 *  may have committed the sale, so "Not marked sold" would be false: it says the store did not confirm it (`unconfirmedSale`, the one
 *  pair `Orders.tsx` also puts on its pick row's line). `place` is the pre-write label. */
function saleNotMarkedToast({ name, target }: LineSale, place: string | null, failure: Failure) {
  const tone = failureTone(failure)
  const about = saleAbout(target.cid)
  if (failureGotNoAnswer(failure)) {
    const said = unconfirmedSaid(failure, () => unconfirmedSale(name, place === null ? null : sayPlace(place)))
    return { kind: 'refusal' as const, tone, title: said.title, body: said.body, about }
  }
  return { kind: 'refusal' as const, tone, title: `Not marked sold: ${name}`, body: failure.message, about }
}

async function runUndo(job: Extract<LineWrite, { kind: 'undo' }>): Promise<void> {
  const { sale } = job
  /* A reversal made elsewhere while this one waited has already taken the sale: nothing left to reverse. */
  if (sale.gone) return
  sale.phase = 'undoing'
  emitLine({ type: 'phase', copyKey: sale.copyKey, phase: sale.phase })
  setLineBusy(sale.copyKey)
  let outcome: WalkUndoOutcome
  try {
    /* The card coming back is asked about too: its number may have moved since it was sold. */
    const refresh = [...sale.refresh(), { box: sale.target.box, index: sale.target.index }]
    outcome = await sale.onUndo(sale.target, sale.place, sale.name, refresh, sale.rowPlace() ?? sale.place)
  } catch {
    outcome = { ok: false }
  }
  if (lineSales.get(sale.copyKey) === sale) lineSales.delete(sale.copyKey)
  if (outcome.ok) {
    dropLineSale(sale, outcome.refreshed, outcome.moved === false ? undefined : { owed: outcome.owed })
  } else if (outcome.failure !== undefined && isFinalUndoRefusal(outcome.failure)) {
    /* THE STORE SAID NO FOR GOOD (the order has moved on, the card was sold again since): the hub has dropped the pull, and
       a second press could not name the sale. So the row keeps no Undo (undo.md §3). */
    strandLineSale(sale, 'spent')
  } else {
    sale.undoAfter = false
    sale.phase = 'recorded'
    emitLine({ type: 'phase', copyKey: sale.copyKey, phase: 'recorded' })
  }
  setLineBusy(null)
}

/** A write that threw past its own handling must not strand its row: the sale is put back to what the server
 *  last said, the failure is said, and the line goes on. */
function settleAfterThrow(job: { readonly kind: 'sell'; readonly sale: LineSale; readonly placeLabel: string | null } | { readonly kind: 'undo'; readonly sale: LineSale }, err: unknown): void {
  const { sale } = job
  const trouble = describeFailure(err)
  if (job.kind === 'sell') {
    clearFreshSale(sale.copyKey)
    toastOnce(saleNotMarkedToast(sale, job.placeLabel, trouble))
    dropLineSale(sale)
  } else {
    if (lineSales.get(sale.copyKey) === sale) lineSales.delete(sale.copyKey)
    sale.undoAfter = false
    sale.phase = 'recorded'
    emitLine({ type: 'phase', copyKey: sale.copyKey, phase: 'recorded' })
  }
  setLineBusy(null)
}

/** A sale's write goes to the walk's line; one that throws past its own handling is settled here, and the line goes on. */
function pushSell(job: Extract<LineWrite, { kind: 'sell' }>): void {
  job.sale.job = queueWrite(async () => {
    try {
      await runSell(job)
    } catch (err) {
      settleAfterThrow(job, err)
    }
  }, { screen: WALK_LINE })
}

function pushUndo(job: Extract<LineWrite, { kind: 'undo' }>): void {
  void queueWrite(async () => {
    try {
      await runUndo(job)
    } catch (err) {
      settleAfterThrow(job, err)
    }
  }, { screen: WALK_LINE })
}

/** Run one write through the walk's line, after every write already in it. A toast's own Undo goes this way,
 *  so it never runs beside a sale that is still queued. Resolves when `run` has. */
export function inWalkLine(run: () => Promise<void>): Promise<void> {
  return queueWrite(run, { screen: WALK_LINE }).done
}

/** The newest press the line still holds that has not been reversed: what `U` undoes first. A sale already
 *  recorded is in the hub's `pulls`, and `U` takes the newest of those only when this answers null. */
export function newestWalkSale(): { readonly copyKey: string } | null {
  let newest: LineSale | null = null
  for (const sale of lineSales.values()) {
    if (sale.gone || sale.undoAfter || (sale.phase !== 'queued' && sale.phase !== 'sending')) continue
    if (newest === null || sale.at > newest.at) newest = sale
  }
  return newest
}

/** A reversal of this sale is queued or out. */
const reversing = (sale: LineSale): boolean => sale.undoAfter || sale.phase === 'undoQueued' || sale.phase === 'undoing'

/** Is a reversal of this pull already in the line, queued behind its write or out? `U` skips that pull in the hub's `pulls`
 *  while this says yes, so a second press never queues a second reversal of the same copy. */
export function walkReversalHeld(cid: string): boolean {
  for (const sale of lineSales.values()) {
    if (!sale.gone && sale.target.cid === cid && reversing(sale)) return true
  }
  return false
}

/** The mounted walks, each able to reverse a recorded sale it holds. */
const walkUndoers = new Set<(target: PullTarget) => boolean>()

/** Reverse a recorded pull through the walk that holds its sale, when one does: true once its reversal is in the line.
 *  A toast's Undo and `U` call this before writing on their own. */
export function undoWalkRecorded(target: PullTarget): boolean {
  for (const undoer of walkUndoers) if (undoer(target)) return true
  return false
}

/** The walk mounted now. A sale's write reads the rows and places this one draws: the walk that pressed it may be
 *  gone, and its list is of a plan no longer on screen. */
let mountedWalk: {
  readonly staleAfter: (box: number, pressedKey: string) => PullRefresh[]
  readonly rowPlaceOf: (copyKey: string) => string | null
} | null = null

/** The mounted walks' own silent plan read, for a reversal made outside them. */
const walkRereaders = new Set<() => void>()

/** A card went back into its box by a reversal no walk holds: the rows ahead of it take their old numbers back, so the
 *  mounted walk reads its plan again. */
export function rereadWalk(): void {
  for (const reread of walkRereaders) reread()
}

/** Reverse one press: still queued, it leaves the line and the server never hears of it; out, its reversal
 *  waits behind it; recorded, its reversal goes to the line. */
export function undoWalkSale(held: { readonly copyKey: string }): void {
  const sale = lineSales.get(held.copyKey)
  if (sale === undefined || sale.gone) return
  if (sale.phase === 'queued') {
    if (sale.job === undefined || !cancel(sale.job)) return
    clearFreshSale(sale.copyKey)
    dropLineSale(sale)
    return
  }
  if (reversing(sale)) return
  if (sale.phase === 'sending') {
    sale.undoAfter = true
    /* THE PRESS ANSWERS AT ONCE. With the row drawn, its Undo shows the queued state and the words beside it. With no row
       (the walk stepped to another card), nothing is there to carry the words, so a toast does. */
    /* It stands until the answer takes its place: a sale with its Undo queued posts no receipt, and may save slowly. */
    if (!undoShownFor(sale.copyKey)) toastOnce({ kind: 'status', icon: 'queued', title: 'Undo waits for the sale to save', body: sale.place, ttlMs: 0, about: saleAbout(sale.target.cid) })
  } else sale.phase = 'undoQueued'
  emitLine({ type: 'phase', copyKey: sale.copyKey, phase: phaseOf(sale) })
  pushUndo({ kind: 'undo', sale })
}

/** What the line holds for a walk that mounts now: its receipts, so the rows still draw sold. */
function lineReceipts(): ReadonlyMap<string, Receipt> {
  const out = new Map<string, Receipt>()
  for (const sale of [...lineSales.values()].sort((a, b) => a.at - b.at)) if (!sale.gone) out.set(sale.copyKey, receiptOf(sale))
  return out
}

/** The receipt that is newest by `at`: the one copy whose own row offers Undo. */
function newestOf(receipts: ReadonlyMap<string, Receipt>): string | null {
  let key: string | null = null
  let latest = -Infinity
  for (const [candidate, receipt] of receipts) {
    /* A sale no control here can reverse is not the newest one: its Undo is gone and the one before it takes the rank back. */
    if (receipt.phase === 'elsewhere' || receipt.phase === 'spent' || receipt.at <= latest) continue
    latest = receipt.at
    key = candidate
  }
  return key
}

/* ------------------------------------------------------------------------ owed, kept on the plan */

const owedKeyOf = (sku: string, orderKey: string): string => `${sku}\u0000${orderKey}`

/** The owed figure the plan holds for an order's line, or null when it names none. */
function owedOf(held: WalkPlan, sku: string, orderKey: string): number | null {
  for (const stop of held.stops) {
    for (const take of stop.takes) {
      if (take.sku !== sku) continue
      const ref = take.for.find((one) => one.key === orderKey)
      if (ref !== undefined) return ref.owed
    }
  }
  return null
}

/** A plan read that landed, with each order's owed figure the newer answers already set kept: `answered` maps a ref to the
 *  sequence number of the write reply that set it, and a read issued before that reply (`issued`) shows the figure as it
 *  stood earlier. The rest of the plan is the read's own. */
function keepNewerOwed(got: WalkPlan, held: WalkPlan | null, answered: ReadonlyMap<string, number>, issued: number): WalkPlan {
  if (held === null) return got
  let next = got
  for (const stop of held.stops) {
    for (const take of stop.takes) {
      for (const ref of take.for) {
        const at = answered.get(owedKeyOf(take.sku, ref.key))
        if (at !== undefined && at > issued) next = withOwed(next, take.sku, ref.key, ref.owed)
      }
    }
  }
  return next
}

/** The sales of one SKU still queued or out, per order: no answer has set the owed figure for them yet. */
function unansweredOf(receipts: ReadonlyMap<string, Receipt>, sku: string): Map<string, number> {
  const out = new Map<string, number>()
  for (const receipt of receipts.values()) {
    if (receipt.sku !== sku || (receipt.phase !== 'queued' && receipt.phase !== 'sending')) continue
    out.set(receipt.orderKey, (out.get(receipt.orderKey) ?? 0) + 1)
  }
  return out
}

/* -------------------------------------------------------------------------------- the held walk */

/** A plan as the walk holds it. Each take's `wanted` stays as first drawn, raised only when the orders come to owe more
 *  of the card. `totals` is what the lines of a card want in all, sold and waived copies included, by SKU. `gone` names
 *  the copies another screen took off the shelf: their rows stay, marked. `waived` counts, per pick line, how many of
 *  those the line no longer wants. `untold` names the copies of a press with no answer that the last read said nothing
 *  of, so whether they left is not known. */
type HeldPlan = {
  readonly plan: WalkPlan
  readonly totals: ReadonlyMap<string, number>
  readonly gone: ReadonlySet<string>
  readonly waived: ReadonlyMap<string, number>
  readonly untold?: ReadonlySet<string>
}

const sumOf = (counts: readonly number[]): number => counts.reduce((sum, one) => sum + one, 0)

/** What each card's lines want in all, by SKU. */
const totalsOf = (plan: WalkPlan): ReadonlyMap<string, number> =>
  new Map(cardLinesOf(planLinesOf(plan)).map((card) => [card[0]!.take.sku, sumOf(card.map((line) => line.take.wanted))] as const))

/** `open` copies of one card over its lines, in the walk's order. Each line first keeps what it `still` asks for that
 *  its stop holds (`cap`), then a line with copies to spare takes more, and a copy no stop holds stays with its line. */
function sharesOf(still: readonly number[], cap: readonly number[], open: number): number[] {
  const out = still.map(() => 0)
  let left = open
  for (const most of [(at: number) => Math.min(still[at]!, cap[at]!), (at: number) => cap[at]!, (at: number) => still[at]!]) {
    out.forEach((one, at) => {
      const more = Math.max(0, Math.min(most(at) - one, left))
      out[at] = one + more
      left -= more
    })
  }
  return out
}

/** THE HELD PLAN AS THE WALK ASKS IT NOW, and how many sales count against each pick, by `takeKey`: ONE RULE FOR THE
 *  STRIP, THE LIST'S LINE, THE PICK CHIP AND A RE-READ. Both are worked out each time from the plan as first drawn, the
 *  sales and the copies gone, so an undo gives back what its sale moved.
 *
 *  The sales count in the order they were pressed. A sale counts for the pick it was pressed at (`Receipt.takeKey`),
 *  whichever stop's copy it was. One past what that pick has room for (what it wants, less what was `waived`) counts for
 *  the card's next pick that is still short. Only a copy the card's takes still list is counted. A line whose stop no
 *  longer holds the copies it still asks for hands them to a line of the card that does. */
function askedNow(
  { plan, totals, gone, waived }: HeldPlan,
  receipts: ReadonlyMap<string, Receipt>,
): { readonly plan: WalkPlan; readonly picked: ReadonlyMap<string, number> } {
  const sales = [...receipts].sort(([, one], [, other]) => one.at - other.at)
  const picked = new Map<string, number>()
  const wanted = new Map<string, number>()
  for (const card of cardLinesOf(planLinesOf(plan))) {
    const excused = card.map((line) => waived.get(line.takeKey) ?? 0)
    const room = card.map((line, at) => Math.max(0, line.take.wanted - excused[at]!))
    const sold = card.map(() => 0)
    const taken = new Set(gone)
    const listed = new Set(card.flatMap((line) => line.take.copies.map((copy) => copy.key)))
    const still = () => room.map((n, at) => n - sold[at]!)
    const handOn = (open: number) => {
      const cap = card.map((line) => line.take.copies.filter((copy) => copy.here && !taken.has(copy.key)).length)
      sharesOf(still(), cap, open).forEach((share, at) => {
        room[at] = sold[at]! + share
      })
    }
    handOn(sumOf(still()))
    for (const [copyKey, receipt] of sales) {
      if (!listed.has(copyKey)) continue
      taken.add(copyKey)
      if (isSale(receipt)) {
        const pressed = card.findIndex((line) => line.takeKey === receipt.takeKey)
        const at = pressed >= 0 && sold[pressed]! < room[pressed]! ? pressed : room.findIndex((n, i) => sold[i]! < n)
        if (at >= 0) sold[at] = sold[at]! + 1
      }
      handOn(sumOf(still()))
    }
    /* The orders may owe less than the lines were drawn for. */
    const total = totals.get(card[0]!.take.sku)
    if (total !== undefined) handOn(Math.max(0, total - sumOf(sold) - sumOf(excused)))
    card.forEach((line, at) => {
      picked.set(line.takeKey, sold[at]!)
      wanted.set(line.takeKey, room[at]! + excused[at]!)
    })
  }
  const moved = planLinesOf(plan).some((line) => wanted.get(line.takeKey) !== line.take.wanted)
  return { plan: moved ? withWanted(plan, wanted) : plan, picked }
}

/** `plan` with each take's `wanted` as `wanted` names it, by take key. */
const withWanted = (plan: WalkPlan, wanted: ReadonlyMap<string, number>): WalkPlan => ({
  ...plan,
  stops: plan.stops.map((stop) => ({
    ...stop,
    takes: stop.takes.map((take) => ({ ...take, wanted: wanted.get(rowKeyOf(stop.key, take.sku)) ?? take.wanted })),
  })),
})

/** For the SKUs a re-read no longer names: each card the store still has on hand, by `copyIdOf`, with its place. */
type OnHand = { readonly skus: ReadonlySet<string>; readonly places: ReadonlyMap<string, Place | null> }

/** A copy's card id (D172), which follows the card when a removal slides its key. */
const copyIdOf = (copy: WalkPlanCopy): string => copy.cid ?? copy.key

const takesOf = (plan: WalkPlan): WalkPlanTake[] => plan.stops.flatMap((stop) => stop.takes)

/** What the orders named in `refs` still owe, each order once: every take of a card carries the same refs. */
const owedInAll = (refs: WalkPlanTake['for']): number =>
  [...new Map(refs.map((ref) => [ref.key, ref.owed] as const)).values()].reduce((sum, owed) => sum + owed, 0)

/** `plan` with `change` applied to every copy of every take: the same object when nothing changes. */
function withCopies(plan: WalkPlan, change: (copy: WalkPlanCopy) => WalkPlanCopy): WalkPlan {
  let changed = false
  const stops = plan.stops.map((stop) => ({
    ...stop,
    takes: stop.takes.map((take) => ({
      ...take,
      copies: take.copies.map((copy) => {
        const next = change(copy)
        if (next !== copy) changed = true
        return next
      }),
    })),
  }))
  return changed ? { ...plan, stops } : plan
}

/** Which card each key belongs to, off the held copies and the walk's receipts. */
function keyOwners(held: WalkPlan, receipts: ReadonlyMap<string, Receipt>): Map<string, string> {
  const out = new Map<string, string>()
  for (const [key, receipt] of receipts) out.set(key, receipt.target.cid)
  for (const take of takesOf(held)) for (const copy of take.copies) out.set(copy.key, copyIdOf(copy))
  return out
}

/** The copy's own key, unless another card holds it: a card that slid onto a sold card's position must not draw as sold. */
const freeKey = (copy: WalkPlanCopy, owners: ReadonlyMap<string, string>): string =>
  (owners.get(copy.key) ?? copyIdOf(copy)) === copyIdOf(copy) ? copy.key : `${copy.key}:${copyIdOf(copy)}`

/** A new plan for the same buyers, with each card the walk already held keeping the key it held it under. */
function keepingKeys(answer: WalkPlan, held: WalkPlan, receipts: ReadonlyMap<string, Receipt>): WalkPlan {
  const owners = keyOwners(held, receipts)
  const heldKey = new Map(takesOf(held).flatMap((take) => take.copies.map((copy) => [copyIdOf(copy), copy.key] as const)))
  return withCopies(answer, (copy) => {
    const key = heldKey.get(copyIdOf(copy)) ?? freeKey(copy, owners)
    return key === copy.key ? copy : { ...copy, key }
  })
}

/** The SKUs the walk holds that the answer says nothing about: nothing owes them, so it lists no copy of them. */
function unnamedSkus(held: WalkPlan, answer: WalkPlan): string[] {
  const named = new Set([...takesOf(answer).map((take) => take.sku), ...answer.shortfall.map((short) => short.sku)])
  return [...new Set(takesOf(held).map((take) => take.sku))].filter((sku) => !named.has(sku))
}

/** Does `answer` owe some buyer none of a held card that the orders read still says their order is owed? A plan read does
 *  not say why: the card was picked for them on another screen, or their line no longer asks for it. */
function owesNoneUnsaid(held: WalkPlan, answer: WalkPlan, orders: ReadonlyMap<string, OrderRow>): boolean {
  return takesOf(held).some((take) => {
    const owing = new Set(refsOf(answer, take.sku).map((ref) => ref.key))
    return take.for.some((ref) => {
      const row = owing.has(ref.key) ? undefined : orders.get(ref.key)?.progress.find((one) => one.sku === take.sku)
      return row !== undefined && row.closed_at == null && row.outstanding > 0
    })
  })
}

/** The receipts whose card the store has on hand again: the sale was taken back on another screen. */
function reversedSales(receipts: ReadonlyMap<string, Receipt>, answer: WalkPlan, onHand: OnHand | null): string[] {
  const there = new Set(takesOf(answer).flatMap((take) => take.copies.map(copyIdOf)))
  return [...receipts].filter(([, receipt]) => there.has(receipt.target.cid) || onHand?.places.has(receipt.target.cid) === true).map(([key]) => key)
}

/** `items` with `item` put back at the place `order` gives its key: before the first one that stood after it. */
function putBack<T>(items: readonly T[], item: T, order: readonly T[], keyOf: (one: T) => string): T[] {
  const at = new Map(order.map((one, index) => [keyOf(one), index] as const))
  const own = at.get(keyOf(item))!
  const next = items.findIndex((one) => (at.get(keyOf(one)) ?? -1) > own)
  return next < 0 ? [...items, item] : [...items.slice(0, next), item, ...items.slice(next)]
}

/** THE CARD'S OTHER COPIES, FOR A PICK THE NEW PLAN DOES NOT LIST: spares, so On Hand counts every copy still in the
 *  boxes. Every take of a card lists them all. Where the answer names the card nowhere, they are the held copies that
 *  the on-hand read still finds. Where that read failed, nothing says a copy left, so the held ones stay, but those
 *  already known `gone` (as `holdWalk` keeps them). */
function sparesKept(take: WalkPlanTake, answer: WalkPlan, onHand: OnHand | null, gone: ReadonlySet<string>): WalkPlanCopy[] {
  const unread = onHand === null && !answer.shortfall.some((short) => short.sku === take.sku)
  const copies =
    takesOf(answer).find((one) => one.sku === take.sku)?.copies ??
    (unread
      ? take.copies.filter((copy) => !gone.has(copy.key))
      : take.copies.flatMap((copy) => {
          const now = onHand?.places.get(copyIdOf(copy))
          if (now === undefined) return []
          return [now === null ? copy : { ...copy, place: withHeldNeighbors(now, copy.place) }]
        }))
  return copies.map((copy) => ({ ...copy, here: false }))
}

/** What the answer says each order owes of the card: off a take of it, else off its shortage. Every take of a card
 *  carries the same refs. */
const refsOf = (answer: WalkPlan, sku: string): WalkPlanTake['for'] =>
  takesOf(answer).find((take) => take.sku === sku)?.for ?? answer.shortfall.find((short) => short.sku === sku)?.for ?? []

type Named = {
  readonly box: number | null
  readonly box_name: string | null
  readonly section: number | null
  readonly section_name?: string | null
  readonly located?: boolean
}

/** A STOP OR A PLACE UNDER THE NAMES A READ GIVES ITS BOX AND SECTION, which may have been renamed. The first of
 *  `places` in that box and section says them. A name none of them says stays as held. The same object when no name
 *  changes, and for a pooled place, which stands in no box. */
function namedNow<T extends Named>(held: T, places: readonly (Place | null)[]): T {
  if (held.located === false) return held
  const inBox = places.flatMap((place) => (place !== null && place.located !== false && place.box === held.box ? [place] : []))
  const inSection = inBox.find((place) => place.section === held.section)
  const box = inSection ?? inBox[0]
  if (box === undefined) return held
  const section = inSection === undefined ? held.section_name : (inSection.section_name ?? null)
  if (box.box_name === held.box_name && (section ?? null) === (held.section_name ?? null)) return held
  return { ...held, box_name: box.box_name, section_name: section }
}

/** The server's place label under the box name that `read`, a label of the same box, carries. The section and card stay
 *  as `held` says them, and a label of no place shape stays whole. */
function labelNow(held: string | null, read: string | null | undefined): string | null {
  const was = placePartsOf(held)?.box
  const is = placePartsOf(read)?.box
  if (held === null || was === undefined || is === undefined || !held.startsWith(was)) return held
  return `${is}${held.slice(was.length)}`
}

/** A held copy whose place the read does not give, under the names it gives: its row, the card pane, its photograph and
 *  its spoken names say the box and section as the walk's title does. */
function copyNamedNow(copy: WalkPlanCopy, places: readonly (Place | null)[]): WalkPlanCopy {
  const place = namedNow(copy.place, places)
  if (place === copy.place) return copy
  const read = places.find((one) => one !== null && one.located !== false && one.box === place.box && one.box_name === place.box_name)
  return { ...copy, place: { ...place, label: labelNow(place.label, read?.label) } }
}

/** A NEW PLAN FOR THE SAME WALK KEEPS THE ROWS THIS WALK PRESSED: its answer lists no sold copy. Each goes back to
 *  the stop and pick it was pressed at, in the held order, with the card's other copies (`sparesKept`). A sale keeps its
 *  Undo, and that pick and its card want the sale on top of what the answer asks for, which `askedNow` counts there. A
 *  refused press (`isSale`) adds nothing to what is wanted: its row stays, so the pane never steps to another card's
 *  Mark Sold under the pointer (D313). A press that got no answer (`unanswered`, copy to pick) is kept the same way, and
 *  where the read shows its copy is no longer on hand it reads as gone, so it offers no second sale. */
function keepingSales(
  next: HeldPlan,
  held: HeldPlan,
  receipts: ReadonlyMap<string, Receipt>,
  unanswered: ReadonlyMap<string, string>,
  onHand: OnHand | null,
): HeldPlan {
  const listed = new Set(takesOf(next.plan).flatMap((take) => take.copies.map((copy) => copy.key)))
  const totals = new Map(next.totals)
  const left = new Set(next.gone)
  let stops: readonly WalkPlanStop[] = next.plan.stops
  /* The places the new read gives, which name each box and section now. */
  const read = [...takesOf(next.plan).flatMap((one) => one.copies.map((copy) => copy.place)), ...(onHand?.places.values() ?? [])]
  for (const heldStop of held.plan.stops) {
    for (const heldTake of heldStop.takes) {
      const takeKey = rowKeyOf(heldStop.key, heldTake.sku)
      const pressed = heldTake.copies.filter(
        (copy) => (receipts.get(copy.key)?.takeKey ?? unanswered.get(copy.key)) === takeKey && !listed.has(copy.key),
      )
      if (pressed.length === 0) continue
      const sold = pressed.filter((copy) => receipts.has(copy.key) && isSale(receipts.get(copy.key)!)).length
      const stop = stops.find((one) => one.key === heldStop.key)
      const take = stop?.takes.find((one) => one.sku === heldTake.sku)
      const owed = refsOf(next.plan, heldTake.sku)
      /* A take of the card, at any stop, lists every copy on hand, so one it leaves out has left. With no take of it, the
         on-hand read says so. */
      const named = takesOf(next.plan).some((one) => one.sku === heldTake.sku)
      for (const copy of pressed) {
        if (receipts.has(copy.key)) continue
        if (named || (onHand?.skus.has(heldTake.sku) === true && !onHand.places.has(copyIdOf(copy)))) left.add(copy.key)
      }
      let copies = take?.copies ?? sparesKept(heldTake, next.plan, onHand, held.gone).filter((copy) => !pressed.some((one) => one.key === copy.key))
      for (const copy of pressed) copies = putBack(copies, copy, heldTake.copies, (one) => one.key)
      /* A pick with no copy at its stop draws no row, so a pressed spare's pick keeps it there. */
      if (!copies.some((copy) => copy.here)) copies = copies.map((copy) => (pressed.includes(copy) ? { ...copy, here: true } : copy))
      const kept: WalkPlanTake = {
        ...(take ?? { ...heldTake, for: heldTake.for.map((ref) => ({ ...ref, owed: owed.find((one) => one.key === ref.key)?.owed ?? 0 })) }),
        wanted: (take?.wanted ?? 0) + sold,
        copies: copies.map((copy) => copyNamedNow(copy, read)),
      }
      totals.set(heldTake.sku, (totals.get(heldTake.sku) ?? 0) + sold)
      if (stop === undefined) {
        stops = putBack(stops, { ...namedNow(heldStop, read), takes: [kept] }, held.plan.stops, (one) => one.key)
      } else {
        const takes = take === undefined ? putBack(stop.takes, kept, heldStop.takes, (one) => one.sku) : stop.takes.map((one) => (one === take ? kept : one))
        stops = stops.map((one) => (one === stop ? { ...stop, takes } : one))
      }
    }
  }
  return stops === next.plan.stops ? next : { ...next, plan: { ...next.plan, stops: [...stops] }, totals, gone: left }
}

/** The copies of the SKU the answer says the store cannot supply. */
const shortOf = (plan: WalkPlan, sku: string): number => plan.shortfall.filter((one) => one.sku === sku).reduce((sum, one) => sum + one.short, 0)

const idOfCard = (card: InventoryCard): string => card.cid ?? `${card.box}/${card.index}`

/** The copies of `skus` the store still has on hand, by card id, each with its place. `POST /inventory/copies` carries
 *  no neighbors, and a held line may name a card that has since left, so each box of theirs is read for the neighbors as
 *  they stand now. A box that cannot be read leaves the held line (`withHeldNeighbors`). */
async function readOnHand(skus: readonly string[]): Promise<OnHand> {
  const cards = Object.values((await getInventoryCopies(skus)).cards)
  const boxes = [...new Set(cards.filter((card) => card.place != null).map((card) => card.box))]
  const read = await Promise.all(
    boxes.map((box) => getInventoryBox(box).then((one) => Object.values(one.cards)).catch((): InventoryCard[] => [])),
  )
  const now = new Map(read.flat().map((card) => [idOfCard(card), card.place] as const))
  return { skus: new Set(skus), places: new Map(cards.map((card) => [idOfCard(card), now.get(idOfCard(card)) ?? card.place ?? null] as const)) }
}

/** A place read with no neighbors keeps the held ones while the card keeps its box and section: a read the person did
 *  not ask for takes no line, and no height, off the row. */
const withHeldNeighbors = (now: Place, held: Place): Place =>
  now.neighbors == null && now.box === held.box && now.section === held.section ? { ...now, neighbors: held.neighbors ?? null } : now

/** THE HELD WALK OVER A RE-READ FOR THE SAME WALK: the stops, takes, copies and their order stay, and each copy takes
 *  the place the answer (or `onHand`) gives its card. Owed and listing figures are the answer's. A copy that left
 *  elsewhere stays, in `gone`. A copy moved to another box or section no longer stands at its stop: it becomes a spare.
 *  A line counts a copy that left as picked (`waived`) only as far as the orders owe that much less: a copy sold to
 *  someone else lowers what the line wants instead. Another line of the card takes on what a stop cannot supply. Null
 *  when the held copies cannot cover what is owed, the store is short by more copies than before, or a card is owed
 *  that the walk does not hold: the walk then takes the new plan. `receipts` are the walk's sales that still stand. */
function holdWalk(held: HeldPlan, answer: WalkPlan, receipts: ReadonlyMap<string, Receipt>, onHand: OnHand | null): HeldPlan | null {
  const answered = takesOf(answer)
  const lines = planLinesOf(held.plan)
  const skus = new Set(lines.map((line) => line.take.sku))
  if (answered.some((take) => !skus.has(take.sku))) return null
  if ([...skus].some((sku) => shortOf(answer, sku) > shortOf(held.plan, sku))) return null

  const fresh = new Map<string, Place | null>([
    ...(onHand?.places ?? []),
    ...answered.flatMap((take) => take.copies.map((copy) => [copyIdOf(copy), copy.place] as const)),
  ])
  const listed = new Set(answered.map((take) => take.sku))
  const emptied = new Set(answer.shortfall.filter((short) => short.on_hand === 0).map((short) => short.sku))
  const picked = new Set([...receipts].filter(([, receipt]) => isSale(receipt)).map(([key]) => key))
  const homed = new Set(rowsOf(held.plan).map((row) => row.copy.key))

  const gone = new Set<string>()
  for (const { take } of lines) {
    for (const copy of take.copies) {
      if (picked.has(copy.key) || fresh.has(copyIdOf(copy))) continue
      const left = onHand?.skus.has(take.sku) === true || listed.has(take.sku) || emptied.has(take.sku) || held.gone.has(copy.key)
      if (left) gone.add(copy.key)
    }
  }

  const moved = new Set<string>()
  for (const stop of held.plan.stops) {
    for (const copy of stop.takes.flatMap((take) => take.copies)) {
      const now = fresh.get(copyIdOf(copy))
      if (!copy.here || picked.has(copy.key) || !now) continue
      /* Another box is a move, whatever section it says. In the same box, a pooled copy and a box the store cannot
         count have no section, and say nothing about a move. The section is compared with the stop's own: a sale's
         answer may already have given the copy its new place. */
      const section = stop.section ?? copy.place.section
      if (now.box !== copy.place.box || (now.section !== null && section !== null && now.section !== section)) moved.add(copy.key)
    }
  }

  /* A line has waived no more than the copies now gone, so a copy back on hand is owed again. */
  const befores = new Map(lines.map(({ takeKey, take }) => [takeKey, Math.min(held.waived.get(takeKey) ?? 0, goneAgainstOf(take, gone, homed))] as const))
  const now = askedNow({ ...held, waived: befores }, receipts)
  const asked = new Map(planLinesOf(now.plan).map((line) => [line.takeKey, line.take.wanted] as const))
  const waived = new Map<string, number>()
  const totals = new Map<string, number>()
  const raised = new Map<string, number>()
  for (const sku of skus) {
    const ofSku = lines.filter((line) => line.take.sku === sku)
    const read = answered.filter((take) => take.sku === sku)
    const refs = [...read.flatMap((take) => take.for), ...answer.shortfall.filter((short) => short.sku === sku).flatMap((short) => short.for)]
    /* How much less the orders owe than the walk held: the room for copies that left to count as picked. */
    let paid = Math.max(0, owedInAll(ofSku.flatMap((line) => line.take.for)) - owedInAll(refs))
    let owed = sumOf(read.map((take) => take.wanted))
    const shares = ofSku.map(({ takeKey, take }) => {
      const out = goneAgainstOf(take, gone, homed)
      const before = befores.get(takeKey) ?? 0
      return {
        takeKey,
        take,
        out,
        before,
        still: stillAsked({ ...take, wanted: asked.get(takeKey) ?? take.wanted }, now.picked.get(takeKey), before),
        cap: take.copies.filter((copy) => copy.here && !moved.has(copy.key) && !picked.has(copy.key) && fresh.has(copyIdOf(copy))).length,
        share: 0,
      }
    })
    if (owed > shares.reduce((sum, one) => sum + one.cap, 0)) return null
    /* Each line keeps what it still wants first; what its stop cannot supply goes to a line with copies to spare. */
    for (const one of shares) {
      one.share = Math.min(one.still, one.cap, owed)
      owed -= one.share
    }
    for (const one of shares) {
      const more = Math.min(one.cap - one.share, owed)
      one.share += more
      owed -= more
    }
    const asks = shares.map((one) => {
      const excused = Math.max(0, Math.min(one.out - one.before, one.still - one.share, paid))
      paid -= excused
      waived.set(one.takeKey, one.before + excused)
      return (now.picked.get(one.takeKey) ?? 0) + one.before + excused + one.share
    })
    const total = sumOf(asks)
    totals.set(sku, total)
    /* A card the orders now owe more of than it was drawn for: the lines that took the more keep room for it. */
    let more = total - sumOf(ofSku.map((line) => line.take.wanted))
    ofSku.forEach(({ takeKey, take }, at) => {
      const add = Math.max(0, Math.min(more, asks[at]! - take.wanted))
      more -= add
      raised.set(takeKey, take.wanted + add)
    })
  }

  /* A card the store holds now that the walk never listed joins its takes as a spare (D93: every copy is drawn). */
  const owners = keyOwners(held.plan, receipts)
  const known = new Set(lines.flatMap((line) => line.take.copies.map(copyIdOf)))
  const added = new Map<string, WalkPlanCopy[]>()
  for (const take of answered) {
    for (const copy of take.copies) {
      if (known.has(copyIdOf(copy))) continue
      known.add(copyIdOf(copy))
      added.set(take.sku, [...(added.get(take.sku) ?? []), { ...copy, key: freeKey(copy, owners), here: false }])
    }
  }

  const stops = held.plan.stops.map((stop) => {
    const takes = stop.takes.map((take) => {
      const read = answered.find((one) => one.sku === take.sku)
      const refs = refsOf(answer, take.sku)
      const owedBy = new Map(refs.map((ref) => [ref.key, ref.owed] as const))
      return {
        ...take,
        wanted: raised.get(rowKeyOf(stop.key, take.sku)) ?? take.wanted,
        for: [
          ...take.for.map((ref) => ({ ...ref, owed: owedBy.get(ref.key) ?? 0 })),
          ...refs.filter((ref) => !take.for.some((one) => one.key === ref.key)),
        ],
        listed: read === undefined ? take.listed : read.listed,
        live_as_of: read === undefined ? take.live_as_of : read.live_as_of,
        sold_here: read === undefined ? take.sold_here : read.sold_here,
        copies: [
          ...take.copies.map((copy) => {
            const now = fresh.get(copyIdOf(copy))
            return now ? { ...copy, place: withHeldNeighbors(now, copy.place), here: copy.here && !moved.has(copy.key) } : copy
          }),
          ...(added.get(take.sku) ?? []),
        ],
      }
    })
    const own = takes.flatMap((take) => take.copies).filter((copy) => copy.here && fresh.get(copyIdOf(copy)))
    const places = [...own.map((copy) => copy.place), ...fresh.values()]
    /* A sold or gone copy is in no read, so it keeps its held place under the names read now. */
    const named = takes.map((take) => ({ ...take, copies: take.copies.map((copy) => copyNamedNow(copy, places)) }))
    return namedNow({ ...stop, takes: named }, places)
  })
  return { plan: { ...held.plan, shortfall: answer.shortfall, stops }, totals, gone, waived }
}

/** Would the screen draw these two differently? */
const drawnAs = (held: HeldPlan): string =>
  JSON.stringify([held.plan, [...held.totals], [...held.gone], [...held.waived], [...(held.untold ?? [])]])

/* ------------------------------------------------------------------------ the walk, as a hook */

/** A completed order that still owes copies, which the walk says as shipped. A shipped order is open until it is
 *  stood down. `open` alone is false too for an order a sale has just filled. */
const shippedOwing = (order: OrderRow | undefined): boolean => order !== undefined && !order.open && ownsAWalkableBody(order)

/** IS `keys` STILL THE WALK THAT `held` IS FOR, and which of its orders then stand closed. An order that a press of this
 *  walk was for (`pressed`) may close and leave the walked set, and an Undo brings it back: neither starts another walk,
 *  so the pressed rows and their Undo stand (D313). That holds whatever the store answered the press: a sale, a refusal
 *  because another screen had the copy (which may have closed the order), or no answer. Any other order taken off or
 *  put on starts another walk. Null for another walk. */
function closedInWalk(
  held: { readonly keys: ReadonlySet<string>; readonly closed: ReadonlySet<string> },
  keys: ReadonlySet<string>,
  pressed: ReadonlySet<string>,
  orders: ReadonlyMap<string, OrderRow>,
): ReadonlySet<string> | null {
  if (keys.size === 0 || [...keys].some((key) => !held.keys.has(key) && !held.closed.has(key))) return null
  const left = [...held.keys].filter((key) => !keys.has(key))
  const stillWalkable = (key: string): boolean => {
    const order = orders.get(key)
    return order !== undefined && ownsAWalkableBody(order)
  }
  if (left.some((key) => !pressed.has(key) || stillWalkable(key))) return null
  return new Set([...held.closed, ...left].filter((key) => !keys.has(key)))
}

/** EACH CARD THE PLAN NAMES, AND HOW MANY COPIES OF IT THE STORE CANNOT GIVE, by SKU, 0 included. It is the plan's own
 *  (`plan.shortfall`), because a return reads the plan and not the orders, less what only shipped orders want (D63: the
 *  open orders take the copies first). A sale in the walk keeps the plan's list, and so the figure. The orders read can
 *  only lower it: where its own figure has dropped since this shortage was taken (a stand-down, a hand fill), or
 *  the open orders owe fewer copies than the plan lists short. `newer` names the cards whose orders figure has not moved
 *  since: the plan's is the newer one there, so the head, the strip, the buyer's panel and the missing cards take it even
 *  where it is lower (`withShorts`). `returns` counts the plan reads a return to the window made. */
export function useWalkShorts(
  plan: WalkPlan | null,
  counts: ReadonlyMap<string, CopyCounts>,
  ordersByKey: ReadonlyMap<string, OrderRow>,
  returns: number,
): { readonly shorts: ReadonlyMap<string, number>; readonly newer: ReadonlySet<string> } {
  const takes = plan === null ? [] : takesOf(plan)
  const listed = plan?.shortfall ?? []
  const named = [...new Set([...takes.map((take) => take.sku), ...listed.map((one) => one.sku)])].sort()
  const orderKeys = [...new Set([...takes, ...listed].flatMap((one) => one.for.map((ref) => ref.key)))].sort()
  /* Taken once for each shortage read, told by what it says, and again on each return read: that one reads the plan and
     not the orders, so it is the newest word even where it says the same as the last. A sale patches the plan and keeps
     it, and the plan read after a write is no newer than the orders read beside it. */
  const said = JSON.stringify([returns, orderKeys, named.map((sku) => [sku, plan === null ? 0 : shortOf(plan, sku)])])
  const read = useRef<{ readonly of: string; readonly cards: readonly { readonly sku: string; readonly short: number; readonly orders: number }[] }>({ of: '', cards: [] })
  if (read.current.of !== said) {
    read.current = {
      of: said,
      cards: named.map((sku) => {
        const shipped = listed.filter((one) => one.sku === sku).flatMap((one) => one.for.filter((ref) => shippedOwing(ordersByKey.get(ref.key))))
        return { sku, short: Math.max(0, (plan === null ? 0 : shortOf(plan, sku)) - owedInAll(shipped)), orders: counts.get(sku)?.notInBoxes ?? 0 }
      }),
    }
  }
  const { cards } = read.current
  return useMemo(() => {
    const shorts = new Map<string, number>()
    const newer = new Set<string>()
    for (const { sku, short, orders } of cards) {
      const now = counts.get(sku)
      const most = now === undefined ? 0 : now.notInBoxes < orders ? now.notInBoxes : now.toPick + now.notInBoxes
      shorts.set(sku, Math.min(short, most))
      if (now?.notInBoxes === orders) newer.add(sku)
    }
    return { shorts, newer }
  }, [cards, counts])
}

/** The plan's orders whose cards have gone out and that still owe copies, a shipped one still open too, so its rows
 *  say so to the person pulling. */
function shippedIn(plan: WalkPlan, ordersByKey: ReadonlyMap<string, OrderRow>): string[] {
  const keys = plan.stops.flatMap((stop) => stop.takes.flatMap((take) => take.for.map((ref) => ref.key)))
  return [...new Set(keys)].filter((key) => {
    const order = ordersByKey.get(key)
    return order !== undefined && hasGoneOut(order) && ownsAWalkableBody(order)
  })
}

/** The copies of each walk row that are for orders already shipped (D63), by take, for every take of a card a shipped
 *  order wants, 0 included. Orders whose cards have not gone out take the copies first, in walk order, so a card's last
 *  rows carry the share.
 *  Copies are interchangeable (D212): which row carries it is for display, and says nothing of where a sale is recorded.
 *  `receipts` are this walk's sales, taken off what is on hand and still owed; a copy gone elsewhere is off what is on
 *  hand too. A row already picked keeps its figure from `drawn`. */
function shippedSharesOf(
  walk: HeldPlan,
  shipped: ReadonlySet<string>,
  receipts: ReadonlyMap<string, Receipt>,
  drawn: ReadonlyMap<string, number>,
): ReadonlyMap<string, number> {
  const { gone, waived } = walk
  const sold = new Set(receipts.keys())
  const { plan, picked: pickedBy } = askedNow(walk, receipts)
  const bySku = new Map<string, { takes: PickLine[]; owed: Map<string, number> }>()
  for (const line of planLinesOf(plan)) {
    const held = bySku.get(line.take.sku) ?? { takes: [], owed: new Map<string, number>() }
    held.takes.push(line)
    for (const ref of line.take.for) held.owed.set(ref.key, ref.owed)
    bySku.set(line.take.sku, held)
  }
  const out = new Map<string, number>()
  for (const [sku, { takes, owed }] of bySku) {
    const waiting = unansweredOf(receipts, sku)
    let openOwed = 0
    let shippedOwed = 0
    for (const [key, count] of owed) {
      const still = Math.max(0, count - (waiting.get(key) ?? 0))
      if (shipped.has(key)) shippedOwed += still
      else openOwed += still
    }
    if (shippedOwed === 0 && !takes.some(({ takeKey }) => drawn.has(takeKey))) continue
    const onHand = takes[0]!.take.copies.filter((copy) => !sold.has(copy.key) && !gone.has(copy.key)).length
    let left = shippedShareOf(shippedOwed, onHand, openOwed)
    for (const { takeKey, take } of takes.reverse()) {
      const room = stillAsked(take, pickedBy.get(takeKey), waived.get(takeKey))
      const share = Math.min(left, room)
      out.set(takeKey, room === 0 && take.wanted > 0 ? (drawn.get(takeKey) ?? 0) : share)
      left -= share
    }
  }
  return out
}

const NO_SHARES: ReadonlyMap<string, number> = new Map()

/** What each line of a plan wants, as one string: it changes when a share moves from one line to another. */
const wantedSigOf = (plan: WalkPlan): string => planLinesOf(plan).map((line) => line.take.wanted).join(' ')

/** A plan and the key set it is held for, held as one value so neither can move without the other. `keys` are that set
 *  (`sig` as a set), `closed` the orders the walk's own sales have closed out of it (`closedInWalk`), and `walk` the set
 *  this walk began with, which names it. `shares` is `shippedSharesOf` the plan with the orders in `shipped`: it is
 *  worked when a plan is read, when an order in it ships and when a sale or an undo moves a share between lines
 *  (`wantedSig`). A sale's answer patches the plan and leaves the rows' words as drawn. */
type ReadPlan = HeldPlan & {
  readonly sig: string
  readonly keys: ReadonlySet<string>
  readonly closed: ReadonlySet<string>
  readonly walk: string
  readonly shipped: ReadonlySet<string>
  readonly shares: ReadonlyMap<string, number>
  readonly wantedSig: string
}

/** THE WALK, OVER THE UNION `#/orders`' rail hands it — the selected order plus every ticked
 *  one, re-solved every time that set changes (§13: "each tick re-plans"). There is no frozen
 *  pass any more (§13 supersedes §8/§12's "Start"): selecting an order starts its walk at once,
 *  the same as clicking a box opens it, so the plan is simply a live read of the current
 *  selection — `POST /orders/walk-plan` fetched again whenever the KEY SET changes, and once
 *  more on a return. A press that leaves the key set as it is reads it only after a failed read:
 *  Try Again, or a buyer already walked pressed again (`Orders.tsx`'s `select`). */
export function useOrderWalk({
  walkedKeys,
  ordersByKey,
  rawCards: readCards,
  onPull,
  onUndo,
}: {
  readonly walkedKeys: ReadonlySet<string>
  readonly ordersByKey: ReadonlyMap<string, OrderRow>
  /** Every `InventoryCard` `Orders.tsx` has read, by `box/index` — the walk pane's own
   *  `CardHeroHead`/`CardDetailsSection` (§13: inventory's card pane, unchanged) read the
   *  CURRENT row's card off this map. */
  readonly rawCards: ReadonlyMap<string, InventoryCard>
  readonly onPull: WalkPullFn
  readonly onUndo: WalkUndoFn
}) {
  const keysSig = useMemo(() => [...walkedKeys].sort().join(' '), [walkedKeys])
  /* THE KEY SET WALKED NOW. An answer for any other set is dropped, whenever it lands: a stale
     answer drew another buyer's card with an active Mark sold (the re-review, round 3). */
  const currentSig = useRef(keysSig)
  currentSig.current = keysSig
  const [read, setRead] = useState<ReadPlan | null>(null)
  /* THE RETURN READS TAKEN, also one that changed nothing on screen (`useWalkShorts`). */
  const [returns, setReturns] = useState(0)
  /* THE NEWEST `rereadWalk` CALL WHOSE READ HAS NOT ENDED, by its number, or 0 (`rereadDue`). */
  const rereadCalls = useRef(0)
  const [dueReread, setDueReread] = useState(0)
  /* A WALK MOUNTED AFTER A PRESS (the router remounts the screen on every route change) STARTS FROM WHAT THE
     PAGE'S LINE STILL HOLDS: its rows draw those sales as sold and their Undo works. */
  const [receipts, setReceipts] = useState<ReadonlyMap<string, Receipt>>(lineReceipts)
  /** The copy whose write (a sale or an undo) is out to the server right now, or null. At most one. */
  const [busyCopy, setBusyCopy] = useState<string | null>(lineBusyCopy)
  /* THE SALES LINE (module level, above). A press is on screen at once and its write waits there for its turn.
     Everything a press reads is a ref, kept current in the same turn it changes, so two presses a frame apart
     still see each other: the receipts, and the plan the writes name their neighbours from. */
  const receiptsRef = useRef<ReadonlyMap<string, Receipt>>(receipts)
  const commitReceipts = (next: ReadonlyMap<string, Receipt>) => {
    receiptsRef.current = next
    setReceipts(next)
  }
  /* THE ORDERS THIS WALK'S PRESSES WERE FOR (`closedInWalk`). Kept apart from the receipts: a press the store refused,
     or did not answer, loses its receipt and may still be why its order closed. A walk that starts over keeps only
     those of the sales still in the line. */
  const pressedFor = useRef(new Set<string>())
  /* The presses that got no answer, each copy with its pick: they have no receipt, and keep their rows all the same. */
  const unanswered = useRef(new Map<string, string>())
  const startReceipts = () => {
    const inLine = lineReceipts()
    unanswered.current = new Map()
    pressedFor.current = new Set([...inLine.values()].flatMap((receipt) => receipt.orders))
    commitReceipts(inLine)
  }
  /* A READ OF THIS WALK FAILED AFTER AN ORDER LEFT IT: the toast that says so, until a read lands. */
  const unreadToast = useRef<number | null>(null)
  const dropUnread = () => {
    if (unreadToast.current !== null) dismissToast(unreadToast.current)
    unreadToast.current = null
  }
  /* THE PLAN EVERY READER DRAWS is the held one as it asks now (`askedNow`). Writes and re-reads work on the held one. */
  const now = useMemo(() => (read === null ? null : askedNow(read, receipts)), [read, receipts])
  const plan = now?.plan ?? null
  /* THE PLAN NOW HELD, kept current in the turn a write's answer patches it (`applyOwed`), so a read landing a frame later
     still sees the figure. `writes` counts the answers of the line's writes, and `answeredAt` records which answer
     last set each order's owed figure, so a plan read issued before that answer never overwrites it. */
  const planNow = useRef<ReadPlan | null>(read)
  planNow.current = read
  const ordersNow = useRef(ordersByKey)
  ordersNow.current = ordersByKey
  /* THE ORDERS A RETURN READ FOR THE "PICKED" WORD (`readWalk`), over the orders read it was taken after. The screen's
     next orders read is newer and drops them. */
  const [proof, setProof] = useState<{ readonly under: ReadonlyMap<string, OrderRow>; readonly rows: ReadonlyMap<string, OrderRow> } | null>(null)
  const writes = useRef(0)
  const answeredAt = useRef(new Map<string, number>())
  const [loading, setLoading] = useState(false)
  /* THE KEY SET THE LAST READ ANSWERED, whether it landed or failed. `pending` is true from the
     render that sees a new key set until the render that holds its answer, which is one render
     BEFORE `loading` turns on (that is set in the effect below), so a caller that holds its old
     frame through `pending` never draws the new buyer over the old plan (D313, class B). */
  const [settledSig, setSettledSig] = useState('')
  const [failure, setFailure] = useState<Failure | null>(null)
  const live = useRef(true)
  useEffect(() => {
    live.current = true
    return () => {
      live.current = false
      dropUnread()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `dropUnread` reads a ref.
  }, [])

  /* "STILL BEING READ" LEAVES WHEN THE READ SETTLES. It is false from then on, and a refusal stands over the press it
     names until it is dismissed. A read that failed says so in the card panel. */
  const notReady = useRef<number[]>([])
  useEffect(() => {
    if (settledSig !== keysSig) return
    for (const id of notReady.current.splice(0)) dismissToast(id)
  }, [settledSig, keysSig])

  /* A WALK-PLAN READ, noted with what the line had done when it was sent. */
  const keysNow = useRef(walkedKeys)
  keysNow.current = walkedKeys
  /* The held walk's closed orders over the key set walked now, or null where that set is another walk's. */
  const closedNow = (held: ReadPlan) => closedInWalk(held, keysNow.current, pressedFor.current, ordersNow.current)
  const readWalk = async (sig: string, returned = false) => {
    const issued = { owed: writes.current, answered: writesAnswered(WALK_LINE) }
    const answer = await walkPlan([...keysNow.current])
    /* A card no order owes any more is in no take, so the store is asked whether its copies are still there. */
    const held = planNow.current
    const unnamed = held === null || closedNow(held) === null ? [] : unnamedSkus(held.plan, answer)
    const onHand = unnamed.length === 0 ? null : await readOnHand(unnamed).catch(() => null)
    /* A return reads the plan, not the orders. Where only the orders can say whether a buyer's card was picked, they are
       read for that word alone: the buyer list, the figures and the walked set stay as they are (D313). */
    const under = ordersNow.current
    const unsaid = returned && held !== null && closedNow(held) !== null && owesNoneUnsaid(held.plan, answer, under)
    const orders = unsaid ? await getOrders().catch(() => null) : null
    if (live.current && currentSig.current === sig) {
      if (orders !== null) setProof({ under, rows: new Map(orders.orders.map((order) => [order.key, order] as const)) })
      land(sig, answer, issued, onHand, returned)
    }
  }

  /* A READ A WRITE OVERTOOK is asked once more when the line is empty: it may show the store from before that write. */
  const askingAgain = useRef(false)
  const askAgainOnceDrained = () => {
    if (askingAgain.current) return
    askingAgain.current = true
    void lineDrained(WALK_LINE).then(() => {
      askingAgain.current = false
      if (!live.current || keysNow.current.size === 0) return
      readWalk(currentSig.current).catch(() => {
        /* As a failed return read: the plan stays held. */
      })
    })
  }

  /** A read that answered. The plan is for `sig`, and `sig` is the key set walked now. */
  const land = (sig: string, answer: WalkPlan, issued: { readonly owed: number; readonly answered: number }, onHand: OnHand | null, returned: boolean) => {
    const held = planNow.current
    const closedOrders = held === null ? null : closedNow(held)
    const same = held !== null && closedOrders !== null
    const overtaken = writesAnswered(WALK_LINE) !== issued.answered || writesInLine(WALK_LINE) > 0
    if (overtaken) askAgainOnceDrained()
    const walked = { sig, keys: keysNow.current, closed: closedOrders ?? new Set<string>(), walk: same ? held.walk : sig }
    /* An overtaken read of the walk already held changes none of its rows: the walk holds what the write answered. */
    if (!same || !overtaken) {
      if (returned) setReturns((n) => n + 1)
      const back = same ? reversedSales(receiptsRef.current, answer, onHand) : []
      const standing = new Map([...receiptsRef.current].filter(([key]) => !back.includes(key)))
      const drawnAnew = (): HeldPlan => {
        const fresh: HeldPlan = {
          plan: same ? keepingKeys(answer, held.plan, receiptsRef.current) : keepNewerOwed(answer, held?.plan ?? null, answeredAt.current, issued.owed),
          totals: totalsOf(answer),
          gone: NO_SOLD,
          waived: NO_WAIVED,
        }
        return same ? keepingSales(fresh, held, standing, unanswered.current, onHand) : fresh
      }
      const over: HeldPlan = (same ? holdWalk(held, answer, standing, onHand) : null) ?? drawnAnew()
      /* Where the on-hand read failed, this read says nothing of a card the answer does not name. */
      const silent = new Set(same && onHand === null ? unnamedSkus(held.plan, answer) : [])
      const untold = takesOf(over.plan).flatMap((take) =>
        silent.has(take.sku) ? take.copies.filter((copy) => unanswered.current.has(copy.key) && !over.gone.has(copy.key)).map((copy) => copy.key) : [],
      )
      const next: HeldPlan = { ...over, untold: new Set(untold) }
      if (back.length > 0) commitReceipts(standing)
      /* An identical answer keeps the held object, so a re-read never moves the list (D313). */
      if (!same || held.sig !== sig || drawnAs(next) !== drawnAs(held)) {
        const shipped = new Set(shippedIn(next.plan, ordersNow.current))
        /* The same walk keeps its rows, so a picked one keeps its words. */
        const drawn = same ? held.shares : NO_SHARES
        const wantedSig = wantedSigOf(askedNow(next, receiptsRef.current).plan)
        planNow.current = { ...walked, ...next, shipped, wantedSig, shares: shippedSharesOf(next, shipped, receiptsRef.current, drawn) }
        setRead(planNow.current)
      }
    } else if (held !== null && held.sig !== sig) {
      /* A closed or reopened order moved the key set: the held rows are that set's, and a press may sell from them. */
      planNow.current = { ...held, ...walked }
      setRead(planNow.current)
    }
    dropUnread()
    setFailure(null)
    setSettledSig(sig)
    setLoading(false)
  }

  /* TRY AGAIN reads the same key set once more. A read that starts keeps the failure drawn until it answers. */
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    if (walkedKeys.size === 0) {
      planNow.current = null
      setRead(null)
      setLoading(false)
      setFailure(null)
      setSettledSig('')
      dropUnread()
      return
    }
    setLoading(true)
    const asked = keysSig
    readWalk(asked)
      .catch((err) => {
        if (!live.current || currentSig.current !== asked) return
        startAt.current = null
        /* A FAILED READ OF ANOTHER WALK LEAVES NO PLAN: the old one may be another buyer's, and nothing may be sold from
           it. A failed re-read of the SAME walk keeps the plan read for it, its sales and their Undo, also where an order
           has left the key set or come back (`closedInWalk`). That read is then said by a toast, which moves no row
           (D313), with its own Try Again. */
        const held = planNow.current
        const closedOrders = held === null ? null : closedNow(held)
        if (held !== null && closedOrders !== null) {
          if (held.sig !== asked || unreadToast.current !== null) {
            unreadToast.current = toastOnce({
              kind: 'refusal',
              tone: failureTone(describeFailure(err)),
              about: 'walk-unread',
              title: WALK_UNREAD,
              body: 'The rows on screen stay as they were. Press Try Again to read the cards to pick again.',
              action: { label: 'Try Again', onPress: () => setAttempt((n) => n + 1) },
            })
          }
          if (held.sig !== asked) {
            planNow.current = { ...held, sig: asked, keys: keysNow.current, closed: closedOrders }
            setRead(planNow.current)
          }
          setFailure(null)
        } else {
          dropUnread()
          planNow.current = null
          setRead(null)
          /* With no plan there is no walk to keep sales for. */
          startReceipts()
          setFailure(describeFailure(err))
        }
        setSettledSig(asked)
        setLoading(false)
      })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [keysSig, attempt])

  /* THE RETURN READ: once when the window regains focus or the tab becomes visible, never a poll. A real return
     fires both events, so a 300ms debounce makes them one read. It is silent (no `loading`, no dim) and keeps
     the held plan when the answer is identical, so a re-read never moves the list (D313). */
  useEffect(() => {
    if (walkedKeys.size === 0) return
    let timer: ReturnType<typeof setTimeout> | undefined
    let returned = false
    const reread = () => {
      if (document.visibilityState === 'hidden') return
      clearTimeout(timer)
      timer = setTimeout(() => {
        const onReturn = returned
        returned = false
        const covers = rereadCalls.current
        const read = readWalk(keysSig, onReturn).catch(() => {
          /* A failed return read leaves the plan held: the walk is stale, not dark. */
        })
        /* An answer, a refusal or no answer ends it. A call made since this read went out has its own read to come. */
        void withinRoundLimit(read).then(() => setDueReread((due) => (due > covers ? due : 0)))
      }, 300)
    }
    const comeBack = () => {
      if (document.visibilityState !== 'hidden') returned = true
      reread()
    }
    const called = () => {
      setDueReread(++rereadCalls.current)
      reread()
    }
    window.addEventListener('focus', comeBack)
    document.addEventListener('visibilitychange', comeBack)
    walkRereaders.add(called)
    return () => {
      clearTimeout(timer)
      /* The read still to come is dropped with its timer: a new key set is `pending` until its own read lands. */
      setDueReread(0)
      window.removeEventListener('focus', comeBack)
      document.removeEventListener('visibilitychange', comeBack)
      walkRereaders.delete(called)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `walkedKeys` is `keysSig`'s set.
  }, [keysSig])

  const rows = useMemo(() => rowsOf(plan), [plan])

  const [current, setCurrent] = useState<string | null>(null)
  /* WHICH PICKS SHOW THEIR SPARES: the copies of a take the solver did not pick (`here: false`),
     folded under its line. At walk level and not in `WalkList` so the digit keys read the same fact
     the eye does: a key cap is drawn on exactly the copies it acts on. */
  const [openSpares, setOpenSpares] = useState<ReadonlySet<string>>(new Set())
  const toggleSpares = (takeKey: string) =>
    setOpenSpares((held) => {
      const next = new Set(held)
      if (next.has(takeKey)) next.delete(takeKey)
      else next.add(takeKey)
      return next
    })
  /* LANDING, THE SAME MOMENT INVENTORY'S OWN BOX WALK PICKS ITS FIRST CARD: the first row of a
     freshly landed plan. Keyed off the plan's own identity (a new object from a new fetch),
     never off `rows`'s content, so re-deriving `rows` from an unchanged plan cannot reset where
     the operator is standing. */
  const planRef = useRef<WalkPlan | null>(null)
  const planWalk = useRef<string | null>(null)
  /* THE KEY SET A START WALK PRESS WAITS FOR: its plan is the one to stand on the first row of. */
  const startAt = useRef<string | null>(null)
  useEffect(() => {
    if (plan === planRef.current) return
    const before = rowsOf(planRef.current)
    const sameWalk = planWalk.current === planNow.current?.walk
    planRef.current = plan
    planWalk.current = planNow.current?.walk ?? null
    /* A NEW PLAN STARTS ON ITS FIRST ROW, unless the walk already stands on a row this plan holds: a key
       pressed in the frame the plan landed has moved `current` already, and this effect must not put
       it back. A plan read again for the same walk stays on the same copy, else the same card, wherever it
       stands now. A plan a Start Walk press asked for starts on its first row whatever it holds. */
    const first = rowsOf(plan)
    const started = startAt.current !== null && planNow.current?.sig === startAt.current
    if (started) startAt.current = null
    setCurrent((held) => {
      if (!started && held !== null) {
        if (first.some((row) => row.rowKey === held)) return held
        const was = sameWalk ? before.find((row) => row.rowKey === held) : undefined
        const again = was && (first.find((row) => row.copy.key === was.copy.key) ?? first.find((row) => row.take.sku === was.take.sku))
        if (again) return again.rowKey
      }
      return first[0]?.rowKey ?? null
    })
  }, [plan])

  /* THE LINE TELLS THIS WALK how its sales fared, whichever mount pressed them. A walk with no receipt for the
     copy (it reset since, or never held it) has nothing to change. */
  const onLine = useRef<(event: LineEvent) => void>(() => {})
  onLine.current = (event) => {
    if (event.type === 'busy') {
      setBusyCopy(event.copyKey)
      return
    }
    if (event.owed !== undefined) applyOwed(event.owed)
    if (!receiptsRef.current.has(event.copyKey)) return
    if (event.type === 'drop' && event.unansweredTake !== undefined) unanswered.current.set(event.copyKey, event.unansweredTake)
    if (event.type === 'drop') dropped.current.add(event.copyKey)
    /* The receipt changes first, so an undone copy is there again when its refreshed place lands. */
    if (event.type === 'drop') dropSale(event.copyKey)
    /* A phase that carries a place is the sale's own answer: the server has it. */
    else patchReceipt(event.copyKey, event.place === undefined ? { phase: event.phase } : { phase: event.phase, place: event.place, saved: true })
    if (event.refreshed !== undefined) absorb(event.refreshed)
  }
  useEffect(() => {
    const listener = (event: LineEvent) => onLine.current(event)
    lineListeners.add(listener)
    return () => void lineListeners.delete(listener)
  }, [])

  useEffect(() => {
    if (startAt.current !== keysSig) startAt.current = null
    /* The same walk keeps the sales it holds, so their rows and Undo stand. Another starts from what the line holds. */
    const held = planNow.current
    if (held === null || closedNow(held) === null) startReceipts()
    setBusyCopy(lineBusyCopy)
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the key set is the event; the walk is read at it.
  }, [keysSig])

  /* START WALK STANDS ON THE FIRST STOP: at once when the walked set does not change, else when its plan lands. The
     press bumps a count, so this runs after the press's own ticks have changed the key set. */
  const [startPress, setStartPress] = useState(0)
  useEffect(() => {
    if (startPress === 0) return
    const held = planNow.current
    if (held !== null && held.sig === keysSig) setCurrent(rowsOf(held.plan)[0]?.rowKey ?? null)
    else startAt.current = keysSig
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the press is the event; the key set is read at it.
  }, [startPress])

  /* TWO FACTS APART: the copies no longer there to pick (the walk's sales and those taken elsewhere), and the walk's
     own sales, which with `waived` are what counts toward the copies a line wants. */
  const pickedKeys = useMemo(() => new Set(receipts.keys()), [receipts])
  const gone = read?.gone ?? NO_SOLD
  const waived = read?.waived ?? NO_WAIVED
  const soldKeys = useMemo(() => new Set([...pickedKeys, ...gone]), [pickedKeys, gone])
  const sections = useMemo(() => sectionsOf(plan, rows, soldKeys), [plan, rows, soldKeys])
  const pickedBy = now?.picked ?? NO_SHARES

  /* A LINE NO PRESS CAN RECORD ON draws no Mark Sold and takes no key: it wants nothing, or it is filled and none of its
     orders owes a copy. A filled line whose orders still owe the card keeps the press. */
  const closed = ({ take, takeKey }: PickLine): boolean => {
    if (take.wanted === 0) return true
    if (take.for.length === 0 || take.for.some((ref) => ref.owed > 0)) return false
    return stillAsked(take, pickedBy.get(takeKey), waived.get(takeKey)) === 0
  }

  /* AN ORDER THAT SHIPS WHILE ITS WALK IS UP changes no key and no plan, so the rows' shares are worked again here:
     no card goes into its parcel unsaid (D63). Only a newly shipped order does it. */
  const newlyShipped = read === null ? [] : shippedIn(read.plan, ordersByKey).filter((key) => !read.shipped.has(key))
  const wantedSig = plan === null ? '' : wantedSigOf(plan)
  if (read !== null && (newlyShipped.length > 0 || (read.shipped.size > 0 && wantedSig !== read.wantedSig))) {
    const shipped = new Set([...read.shipped, ...newlyShipped])
    setRead({ ...read, shipped, wantedSig, shares: shippedSharesOf(read, shipped, receipts, read.shares) })
  }

  /* A COPY SOLD THIS WALK KEEPS ITS REAL CARD. `Orders.tsx` refills `readCards` after every
     write from a route that leaves sold cards out (so they stay unpickable), which would drop
     the card the head still stands on to `syntheticCard` (no photo, no finish, no market).
     `seen` remembers each card the map held; a copy in `soldKeys` or `dropped` whose place the new
     map no longer holds reads its remembered card. `dropped` is each copy whose sale left the line:
     with no answer the store may have sold it, and after an Undo the map may not hold it yet.
     No other copy is carried over, so which copies the walk picks is unchanged. */
  const seen = useRef<Map<string, InventoryCard>>(new Map())
  const dropped = useRef(new Set<string>())
  const rawCards: ReadonlyMap<string, InventoryCard> = useMemo(() => {
    for (const [mapKey, card] of readCards) seen.current.set(mapKey, card)
    if (soldKeys.size === 0 && dropped.current.size === 0) return readCards
    let merged: Map<string, InventoryCard> | null = null
    for (const row of rows) {
      if (!soldKeys.has(row.copy.key) && !dropped.current.has(row.copy.key)) continue
      const place = row.copy.place
      const mapKey = `${place.box}/${place.index}`
      const kept = seen.current.get(mapKey)
      if (readCards.has(mapKey) || kept === undefined) continue
      merged ??= new Map(readCards)
      merged.set(mapKey, kept)
    }
    return merged ?? readCards
  }, [readCards, soldKeys, rows])

  /** NO CLOCK (`docs/specs/undo.md` §3, D164): only the NEWEST pull this walk made stays
   *  undoable from its own row — the owner declined per-copy granularity here, so an older
   *  sold copy is drawn `Sold` and its way back is the card, on `#/inventory`'s departed row
   *  (§4), never a second Undo left standing beside it. A pull loses "newest" the instant a
   *  later one is recorded, not after any span of time. */
  const newestUndoKey = useMemo(() => newestOf(receipts), [receipts])

  /* WITH NO ROW SELECTED (one render after a plan lands), THE WALK STANDS ON THE FIRST PICK THAT STILL HAS A COPY TO SELL, not on a first pick already sold out. */
  const currentRow = rows.find((row) => row.rowKey === current) ?? firstUnsoldRowOf(rows, soldKeys) ?? null

  /** `Inventory.tsx`'s own `loneGroup` and the old `TakeBlock`'s `group`, restated: a
   *  `SearchGroup` synthesised from one take's wire fields, `copies` in the WIRE's own order —
   *  never re-sorted here, and drawn with `preserveOrder` below so `CardLocations` never
   *  re-sorts it either. */
  const currentGroup: SearchGroup | null = useMemo(() => {
    if (currentRow === null) return null
    return groupOf(currentRow.take, currentRow.take.copies, soldKeys, rawCards, plan)
  }, [currentRow, soldKeys, rawCards, plan])

  /** WHERE THE CURRENT PICK'S COPIES ARE, in the order the digit keys reach them: the copies at its stop,
   *  then, only while its fold is open, its spares (`keyedCopiesOf`). The pane draws this one group and
   *  the keys read the same list, so a key cap sits on exactly the copy it sells. */
  const currentLine = currentRow === null ? null : (allTakeLinesOf(sections).find((line) => line.rows.some((row) => row.rowKey === currentRow.rowKey)) ?? null)
  const currentWhere: SearchGroup | null = useMemo(() => {
    if (currentRow === null || currentLine === null) return null
    return groupOf(currentRow.take, keyedCopiesOf(currentLine, openSpares), soldKeys, rawCards, plan)
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `currentLine` is rebuilt per render; its inputs are these.
  }, [currentRow, sections, openSpares, soldKeys, rawCards, plan])
  const currentSpares = currentLine === null ? 0 : sparesOf(currentLine.take).length

  /** THE CURRENT CARD, WHOLE (§13: inventory's card pane, unchanged) — the real `InventoryCard`
   *  for the row the walk stands on, looked up by the copy's own (possibly refreshed) place,
   *  never by the take's synthesised `SearchGroup`, which carries only what the wire needs for
   *  the copies list and nothing an identity/claims/provenance panel would read. Null exactly
   *  when `Orders.tsx` has not read this card yet (`rawCards` covers every SKU any open order
   *  names, so this is only ever transiently null on a fresh plan). */
  const currentCard: InventoryCard | null = useMemo(() => {
    if (currentRow === null) return null
    const place = currentRow.copy.place
    return rawCards.get(`${place.box}/${place.index}`) ?? null
  }, [currentRow, rawCards])

  /** Every copy in the plan sitting in `box`, minus the one being pressed and minus a copy
   *  no longer there, sold here or elsewhere — `OrdersWalk.tsx`'s own `staleAfter`, restated over the flat
   *  `rows` this file keeps instead of a `RowState` map per take. */
  const staleAfter = (box: number, pressedKey: string): PullRefresh[] => {
    const held = planNow.current?.plan
    if (held === undefined) return []
    const out: PullRefresh[] = []
    const seen = new Set<string>()
    for (const stop of held.stops) {
      for (const take of stop.takes) {
        for (const copy of take.copies) {
          if (copy.place.box !== box) continue
          if (copy.key === pressedKey || receiptsRef.current.has(copy.key) || planNow.current?.gone.has(copy.key)) continue
          if (seen.has(copy.key)) continue
          seen.add(copy.key)
          out.push({ box: copy.place.box, index: copy.place.index })
        }
      }
    }
    return out
  }

  /** THE PLACE LABEL THE HELD PLAN GIVES A COPY NOW. */
  const rowPlaceOf = (copyKey: string): string | null => {
    for (const stop of planNow.current?.plan.stops ?? []) {
      for (const take of stop.takes) {
        const copy = take.copies.find((candidate) => candidate.key === copyKey)
        if (copy !== undefined) return copy.place.label
      }
    }
    return null
  }

  /** A sale's two reads of the walk, answered by whichever walk is mounted when its write goes out, and by the one
   *  that pressed it when none is. */
  const rowReaders = (box: number, copyKey: string) => ({
    refresh: () => (mountedWalk?.staleAfter ?? staleAfter)(box, copyKey),
    rowPlace: () => mountedWalk?.rowPlaceOf(copyKey) ?? rowPlaceOf(copyKey),
  })
  const readers = useRef({ staleAfter, rowPlaceOf })
  readers.current = { staleAfter, rowPlaceOf }
  useEffect(() => {
    const mine = {
      staleAfter: (box: number, pressedKey: string) => readers.current.staleAfter(box, pressedKey),
      rowPlaceOf: (copyKey: string) => readers.current.rowPlaceOf(copyKey),
    }
    mountedWalk = mine
    return () => {
      if (mountedWalk === mine) mountedWalk = null
    }
  }, [])

  /** A write's `refreshed` places go onto the held plan's own copies (D58's renumbering), found by where each stands
   *  now. A copy no longer there is skipped: a removal may have slid another card onto its position. */
  const absorb = (blocks: readonly Place[]) => {
    const held = planNow.current
    if (held === null || blocks.length === 0) return
    const at = new Map(blocks.map((block) => [`${block.box}/${block.index}`, block] as const))
    const next = withCopies(held.plan, (copy) => {
      if (receiptsRef.current.has(copy.key) || held.gone.has(copy.key)) return copy
      const place = at.get(`${copy.place.box}/${copy.place.index}`)
      return place === undefined ? copy : { ...copy, place }
    })
    if (next === held.plan) return
    planNow.current = { ...held, plan: next }
    setRead(planNow.current)
  }

  const select = (rowKey: string) => setCurrent(rowKey)

  const step = (direction: 1 | -1) => {
    if (rows.length === 0) return
    const at = rows.findIndex((row) => row.rowKey === current)
    const next = rows[Math.min(rows.length - 1, Math.max(0, (at === -1 ? 0 : at) + direction))]
    if (next !== undefined) setCurrent(next.rowKey)
  }

  /** The previous or next PICK (one take at one stop), not the previous or next copy: the pane
   *  switches to it at once. Lands on its first copy not yet sold, or its first. Answers the pick's
   *  `takeKey` so the caller can bring its line into view, or null at either end of the walk. */
  const stepPick = (direction: 1 | -1, drawn: (takeKey: string) => boolean = () => true): string | null => {
    const lines = allTakeLinesOf(sections)
    if (lines.length === 0) return null
    const at = lines.findIndex((line) => line.rows.some((row) => row.rowKey === current))
    /* `current` IS NULL FOR ONE RENDER AFTER A PLAN LANDS (its effect sets it), so the start is the
       first pick and the step is added to THAT, the way `step` does it: a press in that frame must
       still move by one. */
    let to = (at === -1 ? 0 : at) + direction
    /* A pick the Hide picked fold has taken off the list is not stepped onto: the panel would show a
       card the walk column does not. */
    while (lines[to] !== undefined && !drawn(lines[to]!.takeKey)) to += direction
    const next = lines[to]
    if (next === undefined) return null
    const row = next.rows.find((one) => !soldKeys.has(one.copy.key)) ?? next.rows[0]
    if (row === undefined) return null
    setCurrent(row.rowKey)
    return next.takeKey
  }

  /** A WRITE'S ANSWER SETS THE ORDER'S OWED FIGURE on the plan the walk holds: the server counted, and the walk takes its
   *  number (`PullResult.owed`). The row order is untouched, so the list does not move (D313). */
  const applyOwed = (note: OwedNote) => {
    writes.current += 1
    answeredAt.current.set(owedKeyOf(note.sku, note.orderKey), writes.current)
    const held = planNow.current
    if (held === null) return
    const was = owedOf(held.plan, note.sku, note.orderKey)
    if (was === null) return
    const next = withOwed(held.plan, note.sku, note.orderKey, note.owed ?? Math.max(0, was + note.delta))
    if (next === held.plan) return
    planNow.current = { ...held, plan: next }
    setRead(planNow.current)
  }

  const patchReceipt = (copyKey: string, patch: Partial<Receipt>) => {
    const held = receiptsRef.current.get(copyKey)
    if (held === undefined) return
    commitReceipts(new Map(receiptsRef.current).set(copyKey, { ...held, ...patch }))
  }

  /** A sale that does not stand: its receipt goes. A copy with no receipt is a no-op, which is what makes a second path
   *  to the same end harmless. */
  const dropSale = (copyKey: string) => {
    if (!receiptsRef.current.has(copyKey)) return
    const next = new Map(receiptsRef.current)
    next.delete(copyKey)
    commitReceipts(next)
  }

  /** A PRESS TAKES EFFECT AT ONCE and its write waits its turn (three digits in a burst
   *  mark three copies sold, and nothing says "one at a time"). The row draws sold, the next press counts it until
   *  its write is answered (`pickOrderFor`, the "nobody owes" refusal), and a failed write puts back only its own row. */
  const onSell = (copy: SearchCopy, forPick?: Pick<WalkRow, 'take' | 'takeKey'>) => {
    /* A copy that already has a receipt (sold, queued or out) is not sold twice, however quickly it is pressed. */
    if (receiptsRef.current.has(copy.key) || lineSales.has(copy.key) || planNow.current?.gone.has(copy.key)) return
    /* EVERY CALLER NAMES ITS PICK, OR FALLS BACK TO THE PICK THE WALK STANDS ON: the sale carries it, and counts
       there (`askedNow`). The pane's copy rows and the digit keys pass it; a press that names none is anchored
       on `currentRow`. */
    const pick = forPick ?? currentRow
    if (pick === null) return
    const { take } = pick
    /* D171: a refusal that reaches nobody did not happen. The plan may be behind a snapshot the store has already moved
       past, and the operator pressed something, so nothing may silently happen in response. */
    const sayRefused = (title: string, body: string) => toastOnce({ kind: 'refusal', about: `walk-refused/${take.sku}/${title}`, title, body })
    const sayNobodyOwes = () =>
      sayRefused('Nobody here still owes a copy', `${take.name ?? take.sku}: no order in this walk needs another one. Reload the page to check.`)
    /* A CLOSED LINE SELLS NOTHING (`RowAction` draws no press, so its key is what lands here), and says why: nobody owes
       the card, or its orders still do and this line is not the one asked for it. */
    if (closed(pick)) {
      if (pickOrderFor(take, ordersByKey, unansweredOf(receiptsRef.current, take.sku)) === null) sayNobodyOwes()
      else sayRefused(`Not marked sold: ${take.name ?? take.sku}`, 'The walk asks for no copy of it here.')
      return
    }
    /* THE PLAN'S OWN KEY SET MUST BE THE ONE WALKED NOW. A press that reaches a held frame (the phone's card sheet is
       not inert) would sell for a buyer who is no longer chosen. A sale already in the line still goes out. */
    if (planNow.current?.sig !== currentSig.current) {
      notReady.current.push(toast({
        kind: 'refusal',
        title: `Not marked sold: ${take.name ?? take.sku}`,
        body: 'The cards to pick are still being read. Press Mark Sold again once they show.',
      }))
      return
    }
    const order = pickOrderFor(take, ordersByKey, unansweredOf(receiptsRef.current, take.sku))
    if (order === null) {
      sayNobodyOwes()
      return
    }
    const target: PullTarget | null = copy.capture_id === null ? null : cardAim({ box: copy.place.box, index: copy.place.index, cid: copy.cid })
    if (target === null) return
    const place = copy.place.label === null ? null : sayPlace(copy.place.label)
    /* STRICTLY LATER THAN EVERY RECEIPT BEFORE IT, on any mount, so two presses in one millisecond still rank. */
    const at = Math.max(Date.now(), lastSaleAt + 1)
    lastSaleAt = at
    const orders = take.for.map((ref) => ref.key)
    for (const key of orders) pressedFor.current.add(key)
    const sale: LineSale = {
      copyKey: copy.key,
      at,
      target,
      place: placeSaid(copy.place, copy.key),
      orderKey: order.key,
      sku: take.sku,
      takeKey: pick.takeKey,
      orders,
      name: take.name ?? take.sku,
      phase: 'queued',
      undoAfter: false,
      gone: false,
      onUndo,
      ...rowReaders(target.box, copy.key),
    }
    commitReceipts(new Map(receiptsRef.current).set(copy.key, receiptOf(sale)))
    /* THE SALE IS NOTED HERE, not in the button: a digit key reaches this too, and its Undo plays the burst. */
    markFreshSale(copy.key)
    lineSales.set(copy.key, sale)
    pushSell({ kind: 'sell', sale, order, placeLabel: place, onPull })
  }

  const undoCopy = (copyKey: string) => {
    const receipt = receiptsRef.current.get(copyKey)
    /* Only the newest sale is undoable from its own row (no clock, see `newestUndoKey` above).
       `RowAction` only ever wires this to the newest copy's own button, and this guard is the
       same rule enforced a second time, defensively, rather than trusted to the caller. */
    if (receipt === undefined || copyKey !== newestOf(receiptsRef.current)) return
    /* ITS OWN WRITE IS OUT (or its reversal is waiting or out): nothing to press yet. */
    if (receipt.phase !== 'queued' && receipt.phase !== 'recorded') return
    const held = lineSales.get(copyKey)
    if (receipt.phase === 'queued') {
      /* NOT SENT YET, SO NOTHING TO REVERSE: it leaves the line and the server never hears of it. */
      if (held === undefined) dropSale(copyKey)
      else undoWalkSale(held)
      return
    }
    queueReversal(copyKey, receipt)
  }

  /** A recorded sale joins the line for its reversal. */
  const queueReversal = (copyKey: string, receipt: Receipt) => {
    /* A RECORDED SALE JOINS THE LINE FOR ITS REVERSAL, so the reversal waits behind every write already in it. */
    lineSales.set(copyKey, {
      copyKey,
      ...receipt,
      undoAfter: false,
      gone: false,
      onUndo,
      ...rowReaders(receipt.target.box, copyKey),
    })
    undoWalkSale({ copyKey })
  }

  /** THE OTHER UNDO PATH — a toast's own Undo (`docs/specs/undo.md` §3) or the `U` key. Neither goes through
   *  `undoCopy`, and `Orders.tsx:undoFromToast` asks `undoWalkRecorded` first: a walk holding the recorded sale reverses it
   *  through the line as its own Undo does, with the same refresh list, so the next copy takes its place back and the row
   *  drops its receipt from the line's answer. Keyed off the `PullTarget` the toast carries, never off `rows`, which may
   *  already be behind a re-plan. False for a copy this walk holds no recorded sale of. */
  const undoRecordedTarget = (target: PullTarget): boolean => {
    /* BY CARD ID: the walk's key for a copy is not its position once a removal has slid it. */
    const found = [...receiptsRef.current].find(([, one]) => one.target.cid === target.cid)
    if (found === undefined || found[1].phase !== 'recorded') return false
    const [copyKey, receipt] = found
    noteUndoPressedBy(copyKey)
    queueReversal(copyKey, receipt)
    return lineSales.has(copyKey)
  }
  const onExternalUndo = useRef(undoRecordedTarget)
  onExternalUndo.current = undoRecordedTarget
  useEffect(() => {
    const undoer = (target: PullTarget) => onExternalUndo.current(target)
    walkUndoers.add(undoer)
    return () => void walkUndoers.delete(undoer)
  }, [])

  return {
    loading,
    /** Names the walk the plan is held for: a sale that closes an order keeps it (`closedInWalk`). */
    walkOf: read?.walk ?? null,
    /** How many of the walk's orders stand closed, by the plan held. */
    closedOrders: read?.closed.size ?? 0,
    pending: keysSig !== settledSig,
    /** A read that `rereadWalk` asked for has not ended, so the rows on screen may be from before it. */
    rereadDue: dueReread !== 0,
    /** The old frame stands, dimmed, while the new plan is out: no key may act on it (D313). A failed read's frame too. */
    held: keysSig !== settledSig && (plan !== null || failure !== null),
    /** The read of the key set walked now failed, and there is no plan for it. */
    failure,
    /** Try Again, and whether that read is out. */
    retry: () => setAttempt((n) => n + 1),
    retrying: loading && failure !== null && keysSig === settledSig,
    plan,
    returns,
    shippedShares: read?.shares ?? NO_SHARES,
    rows,
    sections,
    current,
    currentRow,
    currentGroup,
    currentWhere,
    currentSpares,
    currentCard,
    select,
    step,
    onSell,
    undoCopy,
    busyCopy,
    receipts,
    soldKeys,
    /** The copies whose press got no answer, each with its pick (`goneFromStop`). */
    unanswered: unanswered.current as ReadonlyMap<string, string>,
    /** Those of them the last read said nothing of (`saleUntold`). */
    untold: read?.untold ?? NO_SOLD,
    /** How many sales count against each pick, by `takeKey` (`askedNow`): the strip, the list and the chip read it. */
    pickedBy,
    closed,
    waived,
    /** Every order as the newest orders read says it, by key: the screen's, or the one a return took (`readWalk`). */
    ordersByKey: proof?.under === ordersByKey ? proof.rows : ordersByKey,
    startOnFirstStop: () => setStartPress((n) => n + 1),
    newestUndoKey,
    rawCards,
    stepPick,
    openSpares,
    toggleSpares,
  }
}

export type OrderWalk = ReturnType<typeof useOrderWalk>

/** Bring one pick's line in the walk column into view: smooth, unless the person asked for less
 *  motion. Waits a frame so the line the selection just changed is the one measured. */
function revealPick(takeKey: string): void {
  window.requestAnimationFrame(() => {
    const line = document.querySelector(`[data-take-key="${CSS.escape(takeKey)}"]`)
    if (line === null) return
    const calm = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    line.scrollIntoView({ block: 'nearest', behavior: calm ? 'auto' : 'smooth' })
  })
}

/** Page to the previous or next pick and bring it into view. The keys and the panel's two arrow
 *  buttons both call it, so they cannot disagree. */
export function stepPickAndReveal(walk: OrderWalk, direction: 1 | -1): void {
  /* Lines are found in the DOM; where the list is not drawn at all, every pick counts as drawn. */
  const listDrawn = document.querySelector('[data-take-key]') !== null
  const takeKey = walk.stepPick(direction, (key) => !listDrawn || document.querySelector(`[data-take-key="${CSS.escape(key)}"]`) !== null)
  if (takeKey !== null) revealPick(takeKey)
}

/** The walk's own card sheet on a phone. It is the walk, so the walk's keys and `U` are heard under it. */
export const WALK_SHEET = '.orders-card-sheet'

/** THE WALK'S KEYS (the owner's redesign): `1`..`9` mark the 1st..9th copy of the CURRENT pick sold, in
 *  the order its rows are drawn, through the same press the button makes (`onSell`, so the same receipt,
 *  toast and Undo); `←` and `→` page to the previous and next pick. Never with a modifier (⌘←/⌘→ step the
 *  shell's workflow ring), never out of a text field or under a layer, and a held digit sells once. */
export function useWalkKeys(walk: OrderWalk): void {
  useScreenKeys(
    (event) => {
      if (walk.rows.length === 0 || walk.held || event.shiftKey) return
      if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
        event.preventDefault()
        stepPickAndReveal(walk, event.key === 'ArrowRight' ? 1 : -1)
        return
      }
      if (!/^[1-9]$/.test(event.key) || event.repeat) return
      /* THE PANE IS HIDDEN BELOW ITS BREAKPOINT until the sheet opens, and a key must not sell a copy nobody can see.
         The CSS decides when it is drawn, so ask the CSS: no second copy of the breakpoint here to drift. */
      const pane = document.querySelector('.orders-cardcol')
      if ((pane === null || getComputedStyle(pane).display === 'none') && document.querySelector(WALK_SHEET) === null) return
      const line = currentLineOf(walk)
      if (line === null) return
      const copy = groupOf(line.take, keyedCopiesOf(line, walk.openSpares), walk.soldKeys, walk.rawCards, walk.plan).copies[Number(event.key) - 1]
      if (copy === undefined || walk.soldKeys.has(copy.key) || copy.state === 'sold' || copy.state === 'retired') return
      event.preventDefault()
      walk.onSell(copy, line)
    },
    { repeats: true, ownLayer: WALK_SHEET },
  )
}

/** The copies of a take that are not at its stop: spares the solver did not pick. */
function sparesOf(take: WalkPlanTake): WalkPlanCopy[] {
  return take.copies.filter((copy) => !copy.here)
}

/** THE COPIES A PICK'S DIGITS REACH, in the order the walk column draws them: the copies at the stop,
 *  then, only while its fold is open, its spares. The key caps and the keys read this one list. */
function keyedCopiesOf(line: WalkTakeLine, openSpares: ReadonlySet<string>): WalkPlanCopy[] {
  const here = line.rows.map((row) => row.copy)
  return openSpares.has(line.takeKey) ? [...here, ...sparesOf(line.take)] : here
}

/** The pick the walk stands on: its take at its stop, with every copy row it draws. */
function currentLineOf(walk: OrderWalk): WalkTakeLine | null {
  const lines = allTakeLinesOf(walk.sections)
  const found = lines.find((line) => line.rows.some((row) => row.rowKey === walk.current))
  /* `current` IS NULL FOR ONE RENDER AFTER A PLAN LANDS (its effect sets it), so a digit pressed then acts on
     the first pick that still has an unsold copy, the one `currentRow` falls back to: it is never dropped. */
  const fallback = firstUnsoldRowOf(walk.rows, walk.soldKeys)
  return found ?? lines.find((line) => line.rows.some((row) => row.rowKey === fallback?.rowKey)) ?? null
}

/** The first row whose copy has no receipt, else the first row. */
function firstUnsoldRowOf(rows: readonly WalkRow[], soldKeys: ReadonlySet<string>): WalkRow | undefined {
  return rows.find((row) => !soldKeys.has(row.copy.key)) ?? rows[0]
}

/* ------------------------------------------------------------------------------ the walk list */

/** One card at one stop, as the walk draws it: every row of the solver's reach for that SKU at
 *  that stop, folded into one line. */
type WalkTakeLine = { readonly takeKey: string; readonly take: WalkPlanTake; readonly rows: readonly WalkRow[] }

function takeLinesOf(rows: readonly WalkRow[]): WalkTakeLine[] {
  const out: WalkTakeLine[] = []
  for (const row of rows) {
    const last = out[out.length - 1]
    if (last !== undefined && last.takeKey === row.takeKey) (last.rows as WalkRow[]).push(row)
    else out.push({ takeKey: row.takeKey, take: row.take, rows: [row] })
  }
  return out
}

type Tally = Pick<OrderWalk, 'pickedBy' | 'waived'>

/** `stillAsked` of the walk's own lines, summed: one line, or every line of one card. */
function askedOf(lines: readonly PickLine[], walk: Tally): number {
  return lines.reduce((sum, line) => sum + stillAsked(line.take, walk.pickedBy.get(line.takeKey), walk.waived.get(line.takeKey)), 0)
}

/** Every copy the line wants is counted against it. A line that wants nothing is not picked. */
function pickedAllOf(line: WalkTakeLine, walk: Tally): boolean {
  return line.take.wanted > 0 && askedOf([line], walk) === 0
}

/** WHAT THE ORDERS OWE OF EACH CARD, AS THE WALK KNOWS IT. `owedBySku` is off the orders read, which a return does not
 *  refresh and a sale outruns. The held plan's refs carry each answer, and the sales still out come off them. For a card
 *  with a copy sold or gone, the lower of the two is what is owed. */
export function walkOwedOf(
  owedBySku: ReadonlyMap<string, number>,
  walk: Pick<OrderWalk, 'plan' | 'receipts' | 'soldKeys'>,
): ReadonlyMap<string, number> {
  const takes = walk.plan === null ? [] : takesOf(walk.plan)
  const moved = new Set(takes.filter((take) => take.copies.some((copy) => walk.soldKeys.has(copy.key))).map((take) => take.sku))
  const out = new Map(owedBySku)
  for (const sku of moved) {
    const orders = owedBySku.get(sku)
    if (orders === undefined) continue
    const waiting = unansweredOf(walk.receipts, sku)
    const owed = new Map(takes.filter((take) => take.sku === sku).flatMap((take) => take.for.map((ref) => [ref.key, ref.owed] as const)))
    const held = [...owed].reduce((sum, [key, count]) => sum + Math.max(0, count - (waiting.get(key) ?? 0)), 0)
    out.set(sku, Math.min(orders, held))
  }
  return out
}

/** `stillAsked` of each card a copy of which is sold or gone, over every line of it: the walk head counts no more of that
 *  card than this, whatever the orders read still says. */
function askedSinceRead(walk: Tally & Pick<OrderWalk, 'sections' | 'soldKeys'>): ReadonlyMap<string, number> {
  return new Map(
    cardLinesOf(allTakeLinesOf(walk.sections))
      .filter((lines) => lines[0]!.take.copies.some((copy) => walk.soldKeys.has(copy.key)))
      .map((lines) => [lines[0]!.take.sku, askedOf(lines, walk)] as const),
  )
}

/** This walk's sales that no progress row of `orders` lists yet, so the orders read does not count them. `copies` are the
 *  walk's, which name each sale's capture. */
function unreadSales(receipts: ReadonlyMap<string, Receipt>, copies: readonly WalkPlanCopy[], orders: ReadonlyMap<string, OrderRow>): Receipt[] {
  const listed = new Set([...orders.values()].flatMap((order) => order.progress.flatMap((row) => row.copies)))
  const captureOf = new Map(copies.map((copy) => [copy.key, copy.capture_id] as const))
  return [...receipts].filter(([key, receipt]) => isSale(receipt) && !listed.has(captureOf.get(key) ?? '')).map(([, receipt]) => receipt)
}

/** THE COPIES THE ORDERS READ STILL COUNTS TO PICK AND THE WALK NO LONGER ASKS FOR (`behind`), by the read's `counts`, and
 *  how many of those this walk sold itself (`sold`): its sales of a copy that no progress row of `orders` lists yet. A
 *  copy that left on another screen is no sale here, whether or not the read counts it. */
export function aheadOfRead(
  walk: Tally & Pick<OrderWalk, 'sections' | 'soldKeys' | 'receipts'>,
  counts: ReadonlyMap<string, CopyCounts>,
  orders: ReadonlyMap<string, OrderRow>,
): { readonly behind: number; readonly sold: number } {
  const unread = unreadSales(walk.receipts, allTakeLinesOf(walk.sections).flatMap((line) => line.take.copies), orders)
  let behind = 0
  let sold = 0
  for (const [sku, asked] of askedSinceRead(walk)) {
    const copies = Math.max(0, (counts.get(sku)?.toPick ?? 0) - asked)
    behind += copies
    sold += Math.min(unread.filter((receipt) => receipt.sku === sku).length, copies)
  }
  return { behind, sold }
}

/** A LINE THAT ASKS FOR NOTHING BECAUSE ITS COPY IS GONE: a press found it sold on another screen, or got no answer and
 *  a read then showed it gone (the store may have sold it for this order), and the stop holds no other. It reads "Gone",
 *  never "Not needed", which would say to put the card back. */
export function goneFromStop(take: WalkPlanTake, walk: Pick<OrderWalk, 'receipts' | 'soldKeys' | 'unanswered'>): boolean {
  const here = take.copies.filter((copy) => copy.here)
  return (
    here.every((copy) => walk.soldKeys.has(copy.key)) &&
    here.some((copy) => walk.receipts.get(copy.key)?.phase === 'elsewhere' || walk.unanswered.has(copy.key))
  )
}

/** A press that got no answer, and the last read said nothing of its card: it reads "May be sold", never "Not needed". */
export function saleUntold(take: WalkPlanTake, walk: Pick<OrderWalk, 'untold'>): boolean {
  return take.copies.some((copy) => copy.here && walk.untold.has(copy.key))
}

/** The next copy to go to: the first one still there, in walk order, on a line that is not done. */
export function nextRowOf(walk: Tally & Pick<OrderWalk, 'rows' | 'soldKeys'>): WalkRow | null {
  return walk.rows.find((row) => !walk.soldKeys.has(row.copy.key) && askedOf([row], walk) > 0) ?? null
}

/** Every take key across every section, flat — what a press of Hide picked snapshots. */
function allTakeLinesOf(sections: readonly WalkSection[]): WalkTakeLine[] {
  return sections.flatMap((section) => takeLinesOf(section.rows))
}

/** One card (one SKU) across every section: its takes, in the order the walk first meets them. */
function cardLinesOf<T extends PickLine>(lines: readonly T[]): T[][] {
  const bySku = new Map<string, T[]>()
  for (const line of lines) bySku.set(line.take.sku, [...(bySku.get(line.take.sku) ?? []), line])
  return [...bySku.values()]
}

/** Each buyer a take is for, once by name, with what that buyer is still owed of the card over every place it is in (each
 *  take of a card names the same orders). The sales no answer has reached yet come off, as `walkOwedOf` takes them off.
 *  `picked` NEEDS PROOF, never only a debt of 0: an order also owes a walk nothing where its line was closed or dropped.
 *  It is true where the copies the orders read records, with this walk's sales it does not count yet, fill the line of
 *  every order that buyer has here. */
export function takeBuyersOwed(
  take: WalkPlanTake,
  walk: Pick<OrderWalk, 'receipts' | 'ordersByKey'>,
): readonly { readonly name: string; readonly owed: number; readonly picked: boolean }[] {
  const waiting = unansweredOf(walk.receipts, take.sku)
  const unread = unreadSales(walk.receipts, take.copies, walk.ordersByKey)
  const buyers = new Map<string, { owed: number; picked: boolean }>()
  for (const ref of take.for) {
    const name = orderBuyerLabel(ref)
    const before = buyers.get(name) ?? { owed: 0, picked: true }
    const row = walk.ordersByKey.get(ref.key)?.progress.find((one) => one.sku === take.sku)
    const sold = unread.filter((receipt) => receipt.orderKey === ref.key && receipt.sku === take.sku).length
    buyers.set(name, {
      owed: before.owed + Math.max(0, ref.owed - (waiting.get(ref.key) ?? 0)),
      picked: before.picked && row !== undefined && row.outstanding <= sold,
    })
  }
  return [...buyers].map(([name, buyer]) => ({ name, ...buyer }))
}

/** Who a take is for, in words: the buyers' names, once each. */
function takeBuyers(take: WalkPlanTake): string {
  return [...new Set(take.for.map((ref) => orderBuyerLabel(ref)))].join(', ')
}

/** The printed card a take is one condition of, or null for a card with no name to match it by. */
function cardOf(take: WalkPlanTake): string | null {
  return take.name === null ? null : JSON.stringify([take.name, take.set, take.number_display])
}

/** The head of one group in the walk list: it folds the group and says how many it holds. */
export function WalkGroupHead({
  parts,
  count,
  open,
  onToggle,
}: {
  readonly parts: SectionTitleParts
  readonly count: number
  readonly open: boolean
  readonly onToggle: () => void
}) {
  return (
    <button type="button" className="orders-walk-sect" aria-expanded={open} onClick={onToggle}>
      <Icon name="chevronDown" size={14} className="orders-walk-chev" />
      <SectionTitle parts={parts} />
      <span className="orders-walk-sectcount">{count}</span>
    </button>
  )
}

const WALK_UNREAD = 'Could not read where the copies are'

/** THE TWO ARROWS PAGE THROUGH THE PICKS (the keys ← and → do the same). `off` keeps the row's place and draws nothing. */
export function PickNav({ walk, off }: { readonly walk: OrderWalk; readonly off?: boolean }) {
  return (
    <div className="orders-pick-nav" aria-hidden={off || undefined} inert={off} style={off ? { visibility: 'hidden' } : undefined}>
      <IconButton icon="chevronLeft" label="Previous Pick" onClick={() => stepPickAndReveal(walk, -1)} />
      <span className="orders-pick-keys" aria-hidden="true">
        <Kbd>←</Kbd>
        <Kbd>→</Kbd>
      </span>
      <IconButton icon="chevronRight" label="Next Pick" onClick={() => stepPickAndReveal(walk, 1)} />
    </div>
  )
}

/** THE CARD PANEL WHEN THE PLAN COULD NOT BE READ: nothing to sell, what happened, and Try Again. `arrows` says the
 *  frame before drew the arrows' row, which then keeps its place and is not drawn. */
export function WalkReadFailed({ walk, arrows }: { readonly walk: OrderWalk; readonly arrows: boolean }) {
  /* A BUSY BUTTON IS DISABLED AND LOSES FOCUS. A press that had it hands it to the walk column, the skip link's
     landing, when this panel goes. Never from the phone's sheet, and never off another control. */
  const pressed = useRef(false)
  useEffect(
    () => () => {
      if (!pressed.current) return
      if (document.activeElement !== null && document.activeElement !== document.body) return
      document.querySelector<HTMLElement>('.orders-walk')?.focus({ preventScroll: true })
    },
    [],
  )
  if (walk.failure === null) return null
  return (
    <>
      <section className="bn-panel bn-panel-pad orders-pickfail">
        <Notice
          tone="warn"
          title={WALK_UNREAD}
          detail={walk.failure.message}
          code={walk.failure.code}
          action={
            <Button
              size="sm"
              icon="refresh"
              busy={walk.retrying}
              disabled={walk.retrying}
              aria-busy={walk.retrying ? 'true' : undefined}
              onClick={(event) => {
                pressed.current = event.currentTarget === document.activeElement && event.currentTarget.closest('.orders-cardcol') !== null
                walk.retry()
              }}
            >
              Try Again
            </Button>
          }
        />
      </section>
      {arrows ? <PickNav walk={walk} off /> : null}
    </>
  )
}

/** THE LINES HIDE PICKED HAS FOLDED, and the number of rows it hides, which the toggle draws. With the toggle off that
 *  number is what a press would hide.
 *
 *  THE PRESS FOLDS, NOT THE SALE. Turning Hide picked on folds every row picked so far (D313: the fold is the press's own
 *  result). A sale made while it is on stays drawn, marked sold, until the next press or a new walk (D263). The set is a
 *  snapshot taken at that one moment, never worked again on a render. */
export function usePickedFold(walk: OrderWalk, hideSold: boolean): { readonly picks: ReadonlySet<string>; readonly count: number } {
  const [foldedKeys, setFoldedKeys] = useState<ReadonlySet<string>>(new Set())
  const wasHiding = useRef(hideSold)
  const foldedWalk = useRef(walk.walkOf)
  useEffect(() => {
    if (walk.walkOf !== foldedWalk.current) {
      foldedWalk.current = walk.walkOf
      setFoldedKeys(new Set())
    } else if (hideSold && !wasHiding.current) {
      const picked = new Set<string>()
      for (const line of allTakeLinesOf(walk.sections)) {
        if (pickedAllOf(line, walk)) picked.add(line.takeKey)
      }
      setFoldedKeys(picked)
    }
    wasHiding.current = hideSold
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `walk` is a new object each render; these are what it reads here.
  }, [hideSold, walk.walkOf, walk.sections, walk.pickedBy, walk.waived])
  const count = allTakeLinesOf(walk.sections).filter((line) => (hideSold ? foldedKeys.has(line.takeKey) : pickedAllOf(line, walk))).length
  return { picks: foldedKeys, count }
}

/** THE WALK IS A PICK COUNT, NOT A LIST OF CHOSEN COPIES (D212, D279,
 *  UX-198). A row is one card in one section: where it is, what it is, how many to pick of the
 *  card and how many of them are here, and, when the walk holds more than one buyer, for whom. The
 *  copies themselves, every one of them, are in the card pane beside it. No tick on a row: the
 *  ticks are on buyers (§13). */
export function WalkList({
  walk,
  hideSold,
  foldedPicks,
  owedBySku,
  shortBySku,
  showBuyers,
  onPick,
  folded,
  onToggleSection,
  emptySays,
  chosen,
}: {
  readonly walk: OrderWalk
  /** Who the person chose to walk. A row keeps the lines it has drawn until this changes: a sale is not a choice. */
  readonly chosen: string
  /** The one sentence for a walk with no section, where the caller has a truer one. */
  readonly emptySays?: string | undefined
  /** Section keys folded to their header (the owner's fold press, held by `Orders.tsx`). */
  readonly folded: ReadonlySet<string>
  readonly onToggleSection: (key: string) => void
  readonly hideSold: boolean
  /** `usePickedFold`'s lines. */
  readonly foldedPicks: ReadonlySet<string>
  /** What the walked orders still want of each SKU, across every stop. The card's "Pick N". */
  readonly owedBySku: ReadonlyMap<string, number>
  /** Each card's shortage (`useWalkShorts`), for each row's share of it (`shortSharesOf`). */
  readonly shortBySku: ReadonlyMap<string, number>
  readonly showBuyers: boolean
  /** LANE A5, Q4: on a phone, a tap opens the card in a sheet. `Orders.tsx` passes this only
   *  while its own column reads narrow — `WalkList` never reads a width itself. Undefined at a
   *  desk width, where the pane sits beside the walk already and needs no sheet to open. */
  readonly onPick?: () => void
}) {
  /* THE NUMBERS EACH LINE WAS FIRST DRAWN WITH, which its slot keeps room for (D313): by line and copies. */
  const slotRoom = useRef(new Map<string, string>())

  /* THE ROOM IS HELD BY CARD (D313). A card a shipped order wants keeps the share line on every row, unseen where the
     share is 0, and a card in two conditions keeps saying which, though a new plan has sold one of them out. */
  const heldLines = useRef({ chosen, shipped: new Set<string>(), twoConditions: new Set<string>() })
  if (heldLines.current.chosen !== chosen) heldLines.current = { chosen, shipped: new Set(), twoConditions: new Set() }
  const conditions = new Map<string, Set<string>>()
  for (const line of allTakeLinesOf(walk.sections)) {
    if (walk.shippedShares.has(line.takeKey)) heldLines.current.shipped.add(line.take.sku)
    const card = cardOf(line.take)
    if (card === null || line.take.condition === null) continue
    const seen = conditions.get(card) ?? new Set<string>()
    conditions.set(card, seen.add(line.take.condition))
  }
  for (const [card, seen] of conditions) if (seen.size > 1) heldLines.current.twoConditions.add(card)
  const walkOwed = walkOwedOf(owedBySku, walk)
  const shorts = shortSharesOf(allTakeLinesOf(walk.sections), shortBySku, hideSold ? foldedPicks : undefined)
  /* A CARD SAYS ITS TOTAL ONCE: its first line still to pick says "Pick N" for every place it is in. By SKU. */
  const leads = new Map<string, string>()
  for (const line of allTakeLinesOf(walk.sections)) {
    if (line.take.wanted === 0 || pickedAllOf(line, walk) || leads.has(line.take.sku)) continue
    if (hideSold && foldedPicks.has(line.takeKey)) continue
    leads.set(line.take.sku, line.takeKey)
  }

  if (walk.loading && walk.plan === null && walk.failure === null) {
    return (
      <Loading rows={4} label="Reading the walk" />
    )
  }
  if (walk.failure !== null) {
    return (
      <Notice tone="warn" title={WALK_UNREAD} className="orders-walk-unread">
        Pick a buyer again, or reload the page.
      </Notice>
    )
  }
  if (walk.sections.length === 0) {
    return <p className="orders-walk-empty bn-muted">{emptySays ?? 'No copy of these cards is on hand.'}</p>
  }
  return (
    <ul className="orders-walk-list" aria-label="The cards to pick, in the order the boxes are walked">
      {walk.sections.map((section) => {
        const lines = takeLinesOf(section.rows)
        const shown = hideSold ? lines.filter((line) => !foldedPicks.has(line.takeKey)) : lines
        if (shown.length === 0) return null
        const isFolded = folded.has(section.key)
        return (
          <li className="orders-walk-group" key={section.key}>
            <WalkGroupHead parts={section.parts} count={shown.length} open={!isFolded} onToggle={() => onToggleSection(section.key)} />
            {isFolded ? null : <ul className="orders-walk-rows">
              {shown.map((line) => {
                const done = pickedAllOf(line, walk)
                /* The pane's own call, so the two say one total and one "here". */
                const figure = pickFigureOf(line.take, walkOwed, shorts.get(line.takeKey), walk.soldKeys, walk.pickedBy.get(line.takeKey), walk.waived.get(line.takeKey) ?? 0)
                /* A filled line says all it wanted. */
                const stillWanted = askedOf([line], walk)
                const leading = leads.get(line.take.sku) === line.takeKey
                const current = line.rows.some((row) => row.rowKey === walk.current)
                /* A LINE PRINTS THE NUMBERS OF THE COPIES STILL THERE: a sold copy's number is the next card's now. */
                const slots = line.rows
                  .filter((row) => !walk.soldKeys.has(row.copy.key))
                  .map((row) => row.copy.place.card)
                  .filter((card): card is number => card !== null)
                /* A line that wants nothing, or is filled, names no card to go to: a number there would be a card not taken. */
                const listed = line.take.wanted === 0 || slots.length === 0 ? '—' : slots.map((slot) => `#${slot}`).join(', ')
                const numbers = done ? '—' : listed
                /* "(either)" is judged against the copies still wanted here. */
                const either = stillWanted > 0 && slots.length > stillWanted
                const roomKey = `${line.takeKey} ${line.rows.map((row) => row.copy.key).join(' ')}`
                let room = slotRoom.current.get(roomKey)
                if (room === undefined) {
                  /* A spare's sale can add "(either)" where the line holds two copies or more, so its room is held too. */
                  const mayAdd = either || (line.rows.length > 1 && sparesOf(line.take).length > 0)
                  room = mayAdd ? `${listed} (either)` : listed
                  slotRoom.current.set(roomKey, room)
                }
                const next = line.rows.find((row) => !walk.soldKeys.has(row.copy.key)) ?? line.rows[0]
                const card = cardOf(line.take)
                const sayCondition = card !== null && heldLines.current.twoConditions.has(card)
                const shipped = walk.shippedShares.get(line.takeKey) ?? 0
                return (
                  <li className={done ? 'orders-walk-line is-done' : 'orders-walk-line'} key={line.takeKey} data-take-key={line.takeKey}>
                    <button
                      className={current ? 'orders-walk-press bn-here' : 'orders-walk-press'}
                      type="button"
                      aria-current={current ? 'true' : undefined}
                      onClick={() => {
                        if (next === undefined) return
                        walk.select(next.rowKey)
                        onPick?.()
                      }}
                    >
                      <span className="orders-walk-slot" data-room={room}>
                        <span>
                          {numbers}
                          {/* MORE CANDIDATES HERE THAN THE TAKE WANTS: every copy is fungible
                           * (D212), so listing two card numbers for a "Pick 1" read as "take
                           * both" (review, finding 2 — Allen's #61/#62 row named neither copy
                           * as the one to pull). Saying so, tersely, is the fix the wording
                           * ruling asks for over a full explanation. */}
                          {either ? <span className="orders-walk-slot-either"> (either)</span> : null}
                        </span>
                      </span>
                      <span className={line.take.name === null ? 'orders-walk-name is-unnamed' : 'orders-walk-name'}>
                        {line.take.name ?? 'Not Identified Yet'}
                      </span>
                      <span className="orders-walk-pick">
                        {line.take.wanted === 0 ? (
                          figure.short > 0 ? <Pill tone="warn">{figure.short} short</Pill> : goneFromStop(line.take, walk) ? 'Gone' : saleUntold(line.take, walk) ? 'May be sold' : 'Not needed'
                        ) : (
                          <>
                            {done ? <Icon name="check" size={14} /> : null}
                            {/* THE PANE'S OWN WORDS: "Pick N" is the card's total, "M here" is what this place holds of it. */}
                            {done || leading ? (
                              <>
                                {done ? 'Picked' : 'Pick'}{' '}
                                <span className="orders-walk-pick-count bn-live-count bn-live-count-start">{done ? line.take.wanted : figure.of}</span>
                              </>
                            ) : null}
                            {!done && (!leading || figure.here < figure.of) ? (
                              <>
                                {' '}
                                <Pill>{figure.here} here</Pill>
                              </>
                            ) : null}
                            {figure.short > 0 ? (
                              <>
                                {' '}
                                <Pill tone="warn">{figure.short} short</Pill>
                              </>
                            ) : null}
                          </>
                        )}
                      </span>
                      {showBuyers ? <span className="orders-walk-for">{takeBuyers(line.take)}</span> : null}
                      {sayCondition ? <span className="orders-walk-condition">{line.take.condition}</span> : null}
                      {heldLines.current.shipped.has(line.take.sku) ? (
                        <span className={shipped > 0 ? 'orders-walk-shipped' : 'orders-walk-shipped is-held'}>{shipped || 1} on shipped orders</span>
                      ) : null}
                    </button>
                  </li>
                )
              })}
            </ul>}
          </li>
        )
      })}
    </ul>
  )
}

/** The press on a copy row: an icon in every row (the iconography rule, a press repeated per
 *  row), its name carrying the place so thirty rows never announce the same word. `Undo` stands
 *  only on the newest sale (`newestUndoKey`). `pick` names which pick this copy is being sold
 *  for (A4), which is where the sale counts; `onSell` falls back to the row the walk stands on
 *  when it is omitted. */
export function RowAction({ walk, copy, pick, hint }: { readonly walk: OrderWalk; readonly copy: SearchCopy; readonly pick?: Pick<WalkRow, 'take' | 'takeKey'>; readonly hint?: string }) {
  const receipt = walk.receipts.get(copy.key)
  /* BUSY ONLY WHILE THIS ROW'S OWN WRITE IS OUT (the sale, or its reversal). A sale still in the line shows
     no busy: its Undo cancels it. A reversal pressed while the sale is out shows the queued state instead of the ring, with
     its words beside it, until the sale has saved. Nothing here waits on another row's write. */
  const queued = receipt?.phase === 'undoQueued'
  const busy = receipt?.phase === 'sending' || receipt?.phase === 'undoing'
  const noteId = `queued-note-${copy.key}`
  /* A copy no longer there is named without the card number it stood at, which is the next card's now. */
  const sold = walk.soldKeys.has(copy.key)
  const where = sold && copy.place.label !== null ? placeWithoutCardOf(copy.place.label) : placeSaid(copy.place, copy.key)
  /* A copy that left on another screen may have been sold, retired or removed, and the answer does not say which. */
  if (sold && receipt === undefined) return <Pill icon="box">Gone</Pill>
  /* Sold with no button: an older sale of this walk. */
  if (sold && copy.key !== walk.newestUndoKey) return <Pill tone="ok" icon="check">Sold</Pill>
  const undo = receipt !== undefined
  /* MARK SOLD IS INVENTORY'S OWN PRESS (`CardLocations.tsx:MarkSoldButton`), so a change to it
     reaches the walk with no second edit. Undo is the icon it always was. */
  if (!undo) {
    /* A CLOSED LINE OFFERS NO SALE (`closed`). The action cell holds its own size, so the row keeps it. */
    if (pick !== undefined && walk.closed(pick)) return null
    /* THE KEY IS IN THE TOOLTIP, never on the face: the button is one width on every row (D195). */
    return (
      <MarkSoldButton
        name={`Mark Sold: ${where}`}
        saleKey={copy.key}
        kbd={hint}
        busy={false}
        disabled={false}
        onClick={() => walk.onSell(copy, pick)}
      />
    )
  }
  return (
    <>
      <UndoSaleButton
        saleKey={copy.key}
        name={`Undo sale: ${where}`}
        busy={queued ? 'queued' : busy}
        disabled={busy}
        describedBy={queued ? noteId : undefined}
        onClick={() => walk.undoCopy(copy.key)}
      />
      {queued ? <QueuedNote id={noteId}>{sayQueued(receipt?.saved === true ? 'earlier press' : 'sale')}</QueuedNote> : null}
    </>
  )
}

/* ------------------------------------------------------------- design pass C: the strip */

/** The open buyer's whole order as one strip of
 *  photographs above Inventory's hero, one per card (SKU), in the walk's order. A press shows the card's first
 *  section that still has a copy to pick. Its badge is what the card still asks for (`askedOf`), and a tick once it asks
 *  for nothing more. What no box holds closes the strip as one count. The cards themselves are
 *  `OrdersMissing.tsx`'s.
 *
 *  `holds` draws the strip and the count's space before there is anything to count (D313): in a walk of
 *  several orders, a sale to one can leave another's line short. */
export function WalkStrip({ walk, notInBoxes, holds }: { readonly walk: OrderWalk; readonly notInBoxes: number; readonly holds: boolean }) {
  const cards = cardLinesOf(allTakeLinesOf(walk.sections))
  const none = cards.length < 2 && notInBoxes === 0 && !(holds && cards.length > 0)
  /* A FAILED READ KEEPS THE STRIP'S SIZE AND DRAWS NOTHING TO PRESS (D313). `shape` is what the last plan drew: no
     strip, the count alone, or the thumbnails. With no plan before it, a failed read draws a strip only for a count. */
  const shape = useRef<'none' | 'count' | 'thumbs' | null>(null)
  if (walk.failure === null) shape.current = walk.plan === null ? null : none ? 'none' : cards.length > 0 ? 'thumbs' : 'count'
  if (walk.failure !== null) {
    const was = (shape.current ??= notInBoxes > 0 ? 'count' : 'none')
    if (was === 'none') return null
    const blank = notInBoxes === 0
    return (
      <div className="orders-strip" aria-hidden={blank || undefined} style={blank ? { visibility: 'hidden' } : undefined}>
        <ol className="orders-strip-row" aria-hidden="true" style={{ visibility: 'hidden' }}>
          {was === 'thumbs' ? (
            <li>
              <CardThumb src={null} alt="" size="md" pending className="orders-strip-blank" />
            </li>
          ) : null}
        </ol>
        <span className={blank ? 'orders-strip-missing is-held' : 'orders-strip-missing'}>
          <Pill tone="warn" icon="box">{notInBoxes} not in boxes</Pill>
        </span>
      </div>
    )
  }
  if (none) return null
  return (
    <div className="orders-strip" aria-label="Every card in this order">
      <ol className="orders-strip-row">
        {cards.map((lines) => {
          const line = lines[0]!
          const first = line.rows[0]
          const name = line.take.name ?? 'Not Identified Yet'
          const wanted = lines.reduce((sum, one) => sum + one.take.wanted, 0)
          /* The sum of the card's lines, so the badge and the rows say one figure. */
          const asks = askedOf(lines, walk)
          const done = wanted > 0 && asks === 0
          /* A card no line wants is muted and counts nothing: a bare 0 would read as a figure to act on. */
          const unneeded = wanted === 0
          const current = lines.some((one) => one.rows.some((row) => row.rowKey === walk.current))
          const unpicked = lines.find((one) => askedOf([one], walk) > 0)
          const target = unpicked === undefined ? first : firstUnsoldRowOf(unpicked.rows, walk.soldKeys)
          /* THE PANE'S OWN LOOKUP: a card the inventory read has not answered draws no photograph, a pooled
             copy never does (D24, opsec). Neither has a record to say it has no photograph, so its slot is blank
             and keeps only the name. The slot is not busy: a read may never answer it, and a frame marked busy
             reads as still held. */
          const place = first === undefined ? null : first.copy.place
          const card = place === null ? null : (walk.rawCards.get(`${place.box}/${place.index}`) ?? null)
          return (
            <li key={line.take.sku}>
              <button
                type="button"
                className={['orders-strip-card', current ? 'is-current' : '', done ? 'is-done' : '', unneeded ? 'is-unneeded' : ''].filter(Boolean).join(' ')}
                aria-current={current ? 'true' : undefined}
                title={name}
                onClick={() => target !== undefined && walk.select(target.rowKey)}
              >
                {/* THE STOCK IMAGE (D301), falling back to the owner's photograph on a join miss or a load failure. */}
                <CardThumb
                  src={card === null ? null : (card.image_url ?? photoUrl(card.box, card.index, card, null, 480))}
                  fallbackSrc={card === null ? null : photoUrl(card.box, card.index, card, null, 480)}
                  alt={name}
                  size="md"
                  pending={card === null}
                  busy={false}
                />
                {card === null ? <span className="bn-sr">{name}</span> : null}
                {unneeded ? null : <span className="orders-strip-count">{done ? <Icon name="check" size={12} /> : asks}</span>}
              </button>
            </li>
          )
        })}
      </ol>
      {notInBoxes === 0 ? (
        holds ? (
          <span className="orders-strip-missing is-held" aria-hidden="true">
            <Pill tone="warn" icon="box">0 not in boxes</Pill>
          </span>
        ) : null
      ) : (
        <span className="orders-strip-missing">
          <Pill tone="warn" icon="box">{notInBoxes} not in boxes</Pill>
        </span>
      )}
    </div>
  )
}
