/* app/src/CardHero.tsx — the card pane's shared pieces, lifted out of `BoxBrowse.tsx` so
 * `#/orders`' walk can reuse them (`docs/specs/order-walk-plan.md` §13: "Inventory's card
 * pane, unchanged... the photograph, Every copy of this card with its triad, the SKU line,
 * ... Details"). Moved rather than forked, on the owner's own instruction: "if reusing the
 * pane needs a component lifted out of Inventory.tsx into its own file so both screens
 * import it, do that — that is added to inventory and both screens get it, not a fork."
 *
 * WHAT MOVED, AND WHY IT IS SAFE TO: every function and type below is PURE over its own
 * arguments — `Row`/`InventoryCard`, a `MarketRead`, a listings map — with no closure over
 * `BoxBrowse.tsx`'s own component state (the printing chooser, the review queue, reshoot).
 * `BoxBrowse.tsx` imports them back with no change to its own JSX. Lane A2a's own move below
 * (`CardHeroHead`/`CardPane`) DOES change `BoxBrowse.tsx`'s JSX — the markup now calls a
 * component instead of writing the tags out — but not what it RENDERS: `app/tests/
 * inventory.spec.ts` is what proves the rendered screen is unchanged (D97's "the screens
 * answer to the owner's interview" — this repo's own suite is the interview here).
 *
 * `CardHeroHead` IS THE WHOLE HEAD NOW (lane A2a) — the one `BoxBrowse.tsx` used to draw
 * inline, moved rather than reimplemented, because the two had drifted (no `place` line, no
 * printing-chooser or queue chip, and the state pill was drawn unconditionally instead of
 * BoxBrowse's own "only when it is the exception" rule, UX-221). `place`, `preChips` and
 * `postChips` are the slots `BoxBrowse.tsx`'s own header needed — the printing-chooser chip
 * goes in `preChips`, the review-queue chip in `postChips` — both left `undefined` by any
 * caller that has none, `#/orders` included. `actions` is an open slot for whatever a caller
 * puts beside the title — `BoxOps`'s `CardOps` menu is Inventory-only editing (retire, move,
 * correct claims) and is never passed in from `#/orders`.
 *
 * `CardPane` WRAPS THE HEAD, THE QUEUED NOTICE AND THE PHOTO BAND — `BoxBrowse.tsx`'s own
 * `<section className="browse-card">`, moved whole. `CardDetailsSection` stays a SEPARATE
 * component below it, exactly as it already sits in `BoxBrowse.tsx`'s own JSX (a sibling of
 * the section, never nested in it) — so a caller that wants the head and the copies without
 * the Details fold (`#/orders`, later, "we don't need details on this screen") simply does not
 * render `CardDetailsSection`, and needs no prop to say so.
 *
 * `CardDetailsSection` IS MOVED WHOLE — `BoxBrowse.tsx`'s own `<details className="bn-panel
 * browse-details">` block, unchanged, now owning its own open/closed state instead of reading
 * it off `BoxBrowse.tsx`'s local `detailsOpen`. The fold starts shut, since it repeats the head
 * and holds a run id, and a toggle stands until the screen goes.
 */

import { createContext, useContext, useEffect, useId, useRef, useState, type ReactNode } from 'react'
import { usePhotoWidth } from './cardCrop'

import { ReadingAge } from './CardLocations'
import { collectorNumber } from './cardNumber'
import { figureWrittenAt, forSale, IDENTIFIED, readingAgo, readingExact, stateLabel, stateTone, staleReading } from './cardState'
import { Button, Icon, IconButton, Meter, Money, Pill, ProductLink, Skeleton, UnreadLine } from './kit'
import { useRead, useReadAgainWhenServerBack } from './useRead'
import { afterWrite } from './afterWrite'
import { toast } from './kit/toast'
import { money } from './money'
import { relativeDate, relativeDateShort, toDate } from './dates'
import { sayPlace } from './position'
// D77's own picker, reused rather than forked — this file's own header rule: "added to
// inventory and both screens get it, not a fork" (D252).
import { CatalogPanel } from './ReviewQueue'
import {
  confirmIdentity,
  correctAnswer,
  describeFailure,
  type Failure,
  getHeldPrice,
  getPricing,
  previewUrl,
  type PhotoWidth,
  reviewCatalog,
  undoConfirmIdentity,
  undoCorrectAnswer,
  undoStandDown,
  refusalToast,
  cardAim,
  gotNoAnswer,
  noAnswerToast,
  unconfirmedWrite,
  ServerError,
} from './server'
import type { CardAim } from './types'
import type { BoxRecord, CandidateRow, CatalogLookup, InventoryCard, Listing, PricingPayload, SearchGroup } from './types'
import './CardHero.css'

/** One inventory row: the store key plus the card it names. `BoxBrowse.tsx` re-exports this
 *  (`export type { Row } from './CardHero'`) so `Inventory.tsx`'s own import keeps working.
 *  `stand_in` marks a card built from a walk plan while no record of it is held, so nothing is known of its
 *  photograph: `unread` has a place to be read from, `unplaced` has none and is never read. */
export type Row = { key: string; card: InventoryCard & { readonly stand_in?: 'unread' | 'unplaced' } }

/** How the read that would replace a stand-in card stands: none has answered yet, one has, or it failed. */
export const CardRead = createContext<'reading' | 'answered' | 'failed'>('reading')

/* An answer that left the card out is not a read still running. */
const STAND_IN_SENTENCE = {
  reading: 'This card is being read.',
  answered: 'This card was not in the last read of your cards, so no photo is shown.',
  failed: 'This card could not be read.',
} as const

/* ------------------------------------------------------------------------------ pure facts */

/** The card's name, or null — an empty string is not a name (the pipeline writes `""` for a
 *  card it could not read). */
export function nameOf(card: InventoryCard): string | null {
  const name = card.name
  return typeof name === 'string' && name.trim() !== '' ? name.trim() : null
}

export function numberCell(card: InventoryCard): string {
  return collectorNumber(card) ?? 'none'
}

/** Chicago keeps these lowercase between the first and last word. */
export const SMALL_WORDS: ReadonlySet<string> = new Set([
  'a', 'an', 'the', 'and', 'but', 'or', 'nor', 'for', 'so', 'yet',
  'as', 'at', 'by', 'in', 'of', 'on', 'to', 'up', 'via', 'per', 'unless', 'with',
  'vs', 'about', 'under', 'over', 'into', 'onto', 'from', 'upon', 'near', 'past', 'off', 'out', 'down',
])

/** THE ONE HOME FOR TITLE CASE. An enum value drawn as a word: `reverse_holofoil` → `Reverse Holofoil`.
 *  With `chicago`, the small words stay lowercase unless first or last: `waiting for a paid look` → `Waiting for a Paid Look`. */
export function titleCase(raw: string, chicago = false): string {
  const words = raw.split(/[_\s]+/).filter((word) => word !== '')
  return words
    .map((word, i) => (chicago && i > 0 && i < words.length - 1 && SMALL_WORDS.has(word) ? word : word.charAt(0).toUpperCase() + word.slice(1)))
    .join(' ')
}

const GAME_WORDS: Record<string, string> = {
  pokemon: 'Pokémon',
  pokemon_code: 'Pokémon code cards',
  one_piece: 'One Piece',
}
export function gameLabel(game: string): string {
  return GAME_WORDS[game] ?? titleCase(game)
}
export function gameWord(card: InventoryCard): string | null {
  if (card.place?.game_display) return card.place.game_display
  if (card.game === null) return null
  return gameLabel(card.game)
}

function isCode(text: string): boolean {
  return /^[a-z0-9]+(?:_[a-z0-9]+)+$/.test(text)
}

/** A set-valued claim, rendered — a bare string reads as a one-member set. */
export function claimText(claim: string | string[] | null, word: (member: string) => string = (member) => member): string {
  const members = claimList(claim).map((member) => word(member))
  return members.length === 0 ? 'none recorded' : members.join(', ')
}

export function claimList(claim: string | string[] | null): string[] {
  return (typeof claim === 'string' ? [claim] : (claim ?? [])).filter(
    (member) => typeof member === 'string' && member.trim() !== '',
  )
}

/** The head's finish pill, and the finish on Home's deck. A card with a SKU is the finish its SKU
 *  names, and a plain SKU draws none. A card with no SKU draws the claim made at the shutter. Details'
 *  Claims row always says the claim. `finish` is for a screen whose card route sends no listing facts
 *  (the `#/orders` walk). */
export function finishWords(card: InventoryCard, finish: string | null | undefined = card.listing?.finish): string[] {
  if (card.sku) return finish ? [finish] : []
  return claimList(card.metadata_finish).map((member) => titleCase(member, true))
}

/* ------------------------------------------------------------------------------ the market */

export type MarketRead =
  | { kind: 'table'; at: number | null; rows: Record<string, string | null>; cutoff: string | null; readings: Record<string, string> }
  | { kind: 'absent'; why: string }

export function marketTable(payload: PricingPayload): MarketRead {
  const rows: Record<string, string | null> = {}
  for (const priced of payload.pricing?.skus ?? []) {
    for (const at of priced.positions ?? []) {
      rows[`${at.box}/${at.index}`] = priced.snap?.market ?? null
    }
  }
  return { kind: 'table', at: payload.written_at ?? null, rows, cutoff: payload.held_market_cutoff ?? null, readings: payload.held_market_readings ?? {} }
}

function marketText(card: InventoryCard, read: MarketRead | undefined): string {
  if (card.run === null) return 'not joined yet'
  if (read === undefined) return 'reading…'
  if (read.kind === 'absent') return read.why

  const price = read.rows[`${card.box}/${card.index}`]
  if (price === undefined) return 'no row in this run'
  if (price === null) return 'no_market_data'

  const ago = read.at === null ? null : readingAgo(new Date(read.at * 1000).toISOString())
  const said = money(Number(price))
  if (ago === null) return `${said} · no age`
  return `${said} · read ${ago}`
}

/* `mono` is a machine string; `money` is Inter with tabular figures. `node` draws instead of
 * `value` where the fact carries something quieter beside it. */
type Detail = { label: string; value: string; kind?: 'mono' | 'money'; node?: ReactNode }

function marketFact(card: InventoryCard, read: MarketRead | undefined): Detail {
  const value = marketText(card, read)
  if (!value.startsWith('$') || read === undefined || read.kind !== 'table') {
    return { label: 'At last match', value, kind: isCode(value) ? 'mono' : undefined }
  }
  const price = read.rows[`${card.box}/${card.index}`]
  return {
    label: 'At last match',
    value,
    kind: 'money',
    node: (
      <span className="browse-fact-live">
        <span className="bn-tnum">{money(Number(price))}</span>
        <ReadingAge at={read.at === null ? null : new Date(read.at * 1000).toISOString()} />
      </span>
    ),
  }
}

/** identity-follows-sku.md §5.4/§8.1, the owner's ruling on Details' two identity lines
 *  (2026-09-24, verbatim: "show listing name and/or hide when identical i dont think it's
 *  an or situation") — the second of the two, "Read as": what the camera actually returned,
 *  drawn only when `reading_differs` says it disputes what Card/Number already show. Gated
 *  on `reading_differs`, NOT `read_disputes` — that field answers a different question, once,
 *  at bind time; `reading_differs` is computed fresh off the card's current shown fields
 *  (`server/capture_server.py:_listing_decoration`), which is what keeps this line from
 *  repeating "Card:"/"Number:" word for word on a held card (the review-round defect).
 *  Composed from the raw `read_number`/`read_printed_total` pair rather than a folded
 *  `number_display` — this line is showing what the camera actually returned (D67 keeps the
 *  glued-set-code fold for the identity's own number, never for the read), the same choice
 *  `ReviewQueue.tsx`'s own read-facing rows make (`cardNumber.ts`'s header). */
function readAsFact(card: InventoryCard): Detail | null {
  if (card.reading_differs !== true) return null
  const name = typeof card.read_name === 'string' && card.read_name.trim() !== '' ? card.read_name.trim() : null
  const number = collectorNumber({ number: card.read_number, printed_total: card.read_printed_total })
  const value = [name, number].filter((part): part is string => part !== null).join(' ')
  return value === '' ? null : { label: 'Read as', value }
}

/** The first of Details' two identity lines, "Listed as" (§5.4/§8.1, the same 2026-09-24
 *  ruling): the SKU's own catalog name and number, drawn only when `listing_differs` says
 *  they disagree with what Card/Number already show — so the photo's reading and the
 *  listing can be read side by side, right above the confirm press below. `card.listing` is
 *  absent on a card with no SKU or a SKU the `skus` table does not (yet) hold; this function
 *  draws nothing then either, matching `listing_differs`'s own false in that case. */
function listedAsFact(card: InventoryCard): Detail | null {
  if (card.listing_differs !== true || card.listing == null) return null
  const name = card.listing.name.trim() !== '' ? card.listing.name.trim() : null
  const number = collectorNumber({ number: card.listing.number, printed_total: card.listing.printed_total })
  const value = [name, number].filter((part): part is string => part !== null).join(' ')
  return value === '' ? null : { label: 'Listed as', value }
}

function listingFact(card: InventoryCard, listings: Readonly<Record<string, Listing>>): Detail {
  const sku = card.sku === null ? '' : card.sku.trim()
  if (sku === '') return { label: 'Listed', value: 'no SKU yet' }
  const listing = listings[sku]
  if (listing === undefined) return { label: 'Listed', value: 'no import row yet' }
  return {
    label: 'Listed',
    value: `${listing.live} live`,
    node: (
      <span className="browse-fact-live">
        <span className="bn-tnum">{listing.live}</span> live
        <ReadingAge at={figureWrittenAt(listing)} />
      </span>
    ),
  }
}

/** Where a transplant came from, in plain words. A moved card is found from ITSELF on
 *  `#/inventory`, never from the tombstone a move leaves (D134's amendment). `card.moved_from`
 *  is `"box/index"` (`store/master.py:Card.moved_from`); only the box half is said, by name
 *  (D259), never the number. The old box can be gone by the time anyone looks, so a name that
 *  does not resolve falls back to "another box" rather than the digits. */
function movedFromFact(card: InventoryCard, boxes: readonly BoxRecord[]): Detail | null {
  // `== null` catches BOTH a stored `null` and a plain-JS fixture that never set the field
  // at all — `undefined`, the shape a route mock or an older server row actually carries,
  // where `.split` would throw and take the whole panel down with it (the crash this
  // guard exists to have already prevented, found by inventory.spec.ts's own real-server
  // fixture, `card()`, which never sets this new field on purpose).
  if (card.moved_from == null) return null
  const boxN = Number(card.moved_from.split('/')[0])
  const name = Number.isFinite(boxN) ? boxes.find((b) => b.box === boxN)?.name : undefined
  return { label: 'Moved from', value: typeof name === 'string' && name.trim() !== '' ? name : 'another box' }
}

/** When this card was photographed, as a person says it. THE TWO SANCTIONED FORMATS
 *  (`dates.ts`, "a screen picks one of the two, it never builds a third") — `relativeDate`
 *  is the fit here: a fact about WHEN something happened, which is exactly what it is for,
 *  and it already hands over to `absoluteDate` once the moment is more than a week old. */
function capturedText(stamp: string | null): string {
  if (stamp === null) return 'not recorded'
  if (toDate(stamp) === null) return stamp
  return relativeDate(stamp)
}

type FactGroup = { title: string; facts: Detail[] }

/** Identity, Claims, Provenance — the three groups `#/inventory`'s Details disclosure draws,
 *  and the exact grouping this file's own header describes moving whole. */
export function factGroupsOf(
  card: InventoryCard,
  market: MarketRead | undefined,
  listings: Readonly<Record<string, Listing>>,
  boxes: readonly BoxRecord[] = [],
): FactGroup[] {
  const listedAs = listedAsFact(card)
  const readAs = readAsFact(card)
  const movedFrom = movedFromFact(card, boxes)
  return [
    {
      title: 'Identity',
      facts: [
        { label: 'Card', value: nameOf(card) ?? 'not identified yet' },
        { label: 'Number', value: numberCell(card), kind: 'mono' },
        ...(listedAs !== null ? [listedAs] : []),
        ...(readAs !== null ? [readAs] : []),
        { label: 'Game', value: gameWord(card) ?? 'not recorded' },
        { label: 'Set Hint', value: card.set_hint ?? 'none', kind: 'mono' },
        /* THE COPIES HEADER'S SKU AND CONDITION LINE IS GONE: these two are its facts, said here. */
        ...(card.sku === null || card.sku.trim() === '' ? [] : [{ label: 'SKU', value: card.sku.trim(), kind: 'mono' as const }]),
        ...(card.sku === null || listings[card.sku.trim()]?.condition == null
          ? []
          : [{ label: 'Condition', value: listings[card.sku.trim()]!.condition! }]),
      ],
    },
    {
      title: 'Claims',
      facts: [
        { label: 'Finish', value: claimText(card.metadata_finish, (member) => titleCase(member, true)) },
        { label: 'Rarity', value: claimText(card.rarity_claim) },
        { label: 'Note', value: card.note ?? 'none' },
      ],
    },
    {
      title: 'Provenance',
      facts: [
        { label: 'State', value: stateLabel(card.state) },
        { label: 'Captured', value: capturedText(card.captured_at) },
        { label: 'Run', value: card.run ?? 'not identified yet', kind: 'mono' },
        { label: 'Confidence', value: card.confidence === null ? 'none recorded' : titleCase(card.confidence) },
        ...(movedFrom !== null ? [movedFrom] : []),
        marketFact(card, market),
        listingFact(card, listings),
      ],
    },
  ]
}

/* -------------------------------------------------------------------------- the hero head */

/** A side figure with a text box that opens on hover and on keyboard focus (Escape closes it). The box is
 *  `visibility`-toggled in CSS, so it holds its room and moves nothing (D313). It hangs under its own figure, inside
 *  the card panel. */
function FigureChip({ tip, children }: { readonly tip: string; readonly children: ReactNode }) {
  const id = useId()
  const box = useRef<HTMLSpanElement>(null)
  /* Measured as the box opens: the line of figures wraps, so only the drawn figure says where the box fits. */
  const place = (chip: HTMLElement) => {
    const panel = chip.closest<HTMLElement>('.browse-card')
    const line = chip.offsetParent
    if (panel === null || line === null || box.current === null) return
    const start = panel.getBoundingClientRect().left + panel.clientLeft
    const end = start + panel.clientWidth
    const at = chip.getBoundingClientRect()
    const wide = box.current.getBoundingClientRect().width
    /* Starting on the figure, else centered on it, else ending on it. */
    const fits = [at.left, at.left + (at.width - wide) / 2, at.right - wide].find((left) => left >= start && left + wide <= end)
    const left = fits ?? Math.max(start, Math.min(at.left, end - wide))
    const from = line.getBoundingClientRect()
    chip.style.setProperty('--tip-left', `${left - from.left}px`)
    chip.style.setProperty('--tip-top', `${at.bottom - from.top}px`)
  }
  return (
    <span
      className="browse-hero-chip"
      tabIndex={0}
      aria-describedby={id}
      onMouseEnter={(e) => place(e.currentTarget)}
      onFocus={(e) => place(e.currentTarget)}
      onKeyDown={(e) => e.key === 'Escape' && e.currentTarget.blur()}
    >
      {children}
      <span ref={box} id={id} role="tooltip" className="browse-hero-chip-tip">
        {tip}
      </span>
    </span>
  )
}

/** THE BAND'S FIGURES, HANDED IN BY WHICHEVER SCREEN HOLDS THE CARD'S SEARCH GROUP (the card-detail
 *  spec, "The band"). They are facts about the card and its copies, so they sit with the card and
 *  not over the copies list. `Inventory.tsx` and `Orders.tsx` both build one and pass it through
 *  `CardPane`, so the band is drawn in one place.
 *  - `listedAt`: when this store last wrote the SKU's listing figures. Null draws a quiet dash.
 *  - `hidden`: the departed copies the list folds away (`CardLocations.tsx:hiddenCopies`).
 *  - `cap`: `group.listable` where the screen has it. Null draws no ceiling meter, because a screen
 *    that cannot say the ceiling must not draw one (`#/orders`' take carries no cap). */
export type HeroFigures = {
  readonly group: SearchGroup
  readonly listedAt: string | null
  readonly hidden: number
  readonly cap: number | null
  /** True when `group.copies` holds on-hand copies only (the `#/orders` walk). The lead figure
   *  already reads "On Hand", so the "Captured" chip, which counts sold copies too, is not drawn.
   *  Omitted, `group.copies` holds every copy and the chip reads "Captured" (Inventory). */
  readonly onHandOnly?: boolean
  /** Re-sort button under On Hand. `say` is null while the order is current, which draws nothing.
   *  Omitted on `#/orders`. */
  readonly rerank?: { readonly say: string | null; readonly onRerank: () => void }
}

/** A figure whose read failed: the press that reads it again, and whether that press is still out. */
export type UnreadFigure = { readonly retry: () => void; readonly busy: boolean }

/** THE MARKET PRICE OF ONE CARD, the band's Market figure: the store's latest reading for
 *  `card.sku` out of the pricing payload's `held_market_readings`, else the snapshot the card's own
 *  run was priced with (`marketTable`). The latest reading comes first because copies of one SKU
 *  from different runs hold different snapshots, and the band must draw one figure per SKU. Details'
 *  At last match row is the run's snapshot and its age, not this. One home, called by `CardPane`, so
 *  `#/inventory` and the `#/orders` walk draw the same figure from the same read. `price` is null while
 *  it loads and where neither a reading nor a run row exists for this card: the band draws a quiet dash
 *  and never a made-up figure. A failed read is not "no price": it comes back as `unread`. A pane that
 *  draws no band figures passes `drawn` false, and nothing is read. */
export function useMarketPrice(card: InventoryCard, boxRows: readonly Row[], drawn: boolean): { price: number | null; unread: UnreadFigure | null; out: boolean } {
  const { table, unread, out } = useMarketTable(card, boxRows, drawn)
  if (table === null) return { price: null, unread, out }
  const latest = card.sku ? table.readings[card.sku] : undefined
  // A reading that is not a positive number (a fixture's 0, a blank) is no reading: the snapshot is drawn instead.
  const raw = latest !== undefined && latest !== '' && Number(latest) > 0 ? latest : table.rows[`${card.box}/${card.index}`]
  const price = raw === null || raw === undefined ? NaN : Number(raw)
  return { price: Number.isNaN(price) ? null : price, unread, out }
}

/** THE GLINT'S TWO FIGURES, BOTH OUT OF THE READINGS TABLE: the card's price by `card.sku` and the
 *  store's top-tenth cutoff (`held_market_cutoff`, `pipeline/holdings.py`). Like with like: the
 *  cutoff ranks this table, so the glint compares this table's figure and never a run's snapshot.
 *  `useMarketPrice` draws the same reading, and falls back to the snapshot where this has none; this
 *  has no fallback, so a card with no SKU or no reading has a null price. A card with no run has no
 *  cutoff to rank against, so this reads nothing for it. Null while loading and on a failed read. */
export function useMarketRead(card: InventoryCard): { price: number | null; cutoff: number | null } {
  const { table } = useMarketTable(card, null)
  if (table === null) return { price: null, cutoff: null }
  const raw = card.sku ? table.readings[card.sku] : undefined
  const price = raw === undefined ? NaN : Number(raw)
  const cut = table.cutoff === null ? NaN : Number(table.cutoff)
  return { price: Number.isNaN(price) ? null : price, cutoff: Number.isNaN(cut) ? null : cut }
}

/** The run's pricing read for one card, once per run; `table` is null until it lands and on a failed read,
 *  which `unread` then names. A card with a SKU and no run has no run table, so the store's held reading for that SKU is read
 *  alone: no snapshot and no cutoff. That read asks at once for every such card of the same box in `boxRows`,
 *  so a walk through the box sends one. `boxRows` is null for a caller that draws nothing without a run. */
function useMarketTable(card: InventoryCard, boxRows: readonly Row[] | null, drawn = true): { table: Extract<MarketRead, { kind: 'table' }> | null; unread: UnreadFigure | null; out: boolean } {
  const run = card.run ?? null
  const sku = boxRows !== null && run === null && card.sku ? card.sku : null
  const key = run ?? (sku === null ? null : `sku:${sku}`)
  const read = useRead<MarketRead>(
    () =>
      run !== null
        ? getPricing(run).then(marketTable)
        : getHeldPrice(
            sku!,
            (boxRows ?? []).flatMap(({ card: one }) => (one.box === card.box && !one.run && one.sku ? [one.sku] : [])),
          ).then((price): MarketRead => ({
            kind: 'table',
            at: null,
            rows: {},
            cutoff: null,
            readings: price ? { [sku!]: price } : {},
          })),
    key ?? '',
    drawn && key !== null,
  )
  /* A run with no prices file, and a run the public demo did not record, are answers. A read the app dropped has none to give. */
  const code = read.failure?.code
  const failed = code !== undefined && code !== 'pricing_not_written' && code !== 'demo_not_recorded' && code !== 'aborted'
  return {
    table: read.data?.kind === 'table' ? read.data : null,
    unread: failed ? { retry: read.retry, busy: read.busy } : null,
    out: drawn && key !== null && (read.loading || read.busy),
  }
}

/** Whether the card is in the top tenth of the store by market price: at or above the cutoff, ties in.
 *  False with no price or no cutoff. */
export function inTopTenth({ price, cutoff }: { price: number | null; cutoff: number | null }): boolean {
  return price !== null && cutoff !== null && price >= cutoff
}

/** On Hand and Live, the two lead figures. A group with no SKU has no listing, so it draws no Live
 *  figure and no ceiling: the store has nothing to report and the band must not invent it (D119). */
function HeroLead({ figures, market, marketUnread }: { readonly figures: HeroFigures; readonly market: number | null; readonly marketUnread: UnreadFigure | null }) {
  const { group, listedAt, cap } = figures
  const listing = group.sku !== null
  const live = forSale(group.listed.live, group.sold_here)
  const read = Boolean(listedAt) || group.listed.live > 0
  /* THE DOT SITS IN THE LABEL LINE, NOT ON THE FIGURE. Recent: the live dot at rest. Three days or
     more: amber (provisional, `cardState.ts:STALE_READING_DAYS`). Unread: no dot, a quiet dash. */
  const dot = !read
    ? null
    : staleReading(listedAt)
      ? 'bn-dot bn-dot-warn'
      : 'bn-dot bn-dot-live bn-dot-still'
  const ago = relativeDateShort(listedAt)
  const over = cap === null ? 0 : live - cap
  const metered = listing && cap !== null && cap > 0
  return (
    <div className="browse-hero-lead" data-metered={metered ? '' : undefined}>
      <div className="browse-hero-fig browse-hero-fig-onhand">
        <span className="browse-hero-fig-label">
          <span className="bn-label">On Hand</span>
        </span>
        <span className="browse-hero-fig-value">{group.on_hand}</span>
        {/* RE-SORT stands under On Hand, out of the flow: it takes no width from the card's name, and its arrival
            moves nothing (D313). It says its word, since a bare ring reads as a reload. Shown only while the order
            is stale; the staleness sentence is its tooltip and accessible name. */}
        {figures.rerank?.say == null ? null : (
          <Button
            variant="ghost"
            size="sm"
            icon="refresh"
            className="browse-hero-rerank"
            title={figures.rerank.say}
            aria-label={`${figures.rerank.say}. Re-Sort`}
            onClick={figures.rerank.onRerank}
          >
            Re-Sort
          </Button>
        )}
      </div>
      {listing ? (
        <div
          className="browse-hero-fig browse-hero-fig-live"
          data-read={read ? 'true' : 'false'}
          title={
            group.sold_here > 0
              ? `${group.listed.live} when read, ${group.sold_here} sold here since.`
              : read
                ? `This store last wrote these listing figures ${readingExact(listedAt) ?? 'at an unknown time'}.`
                : 'Nothing has written a listing figure for this yet.'
          }
        >
          <span className="browse-hero-fig-label">
            {dot === null ? null : <span className={dot} aria-hidden="true" />}
            <span className="bn-label">Live</span>
            <span className="browse-hero-age">{read ? ago : 'not read'}</span>
          </span>
          <span className="browse-hero-fig-value">{read ? live : '—'}</span>
          {!metered ? null : (
            <Meter
              cells={cap}
              filled={live}
              tone={over > 0 ? 'warn' : undefined}
              end={over > 0 ? `Cap ${cap}, ${over} over` : <>Cap {cap}</>}
              label={over > 0 ? `${live} live, cap ${cap}, ${over} over` : `${live} live, cap ${cap}`}
            />
          )}
        </div>
      ) : null}
      {/* MARKET, beside Live: the price this card last read at, opening the product by SKU. A dash
          where nothing has read one. A failed read says so in the figure's place and offers it again. */}
      {listing && group.sku !== null ? (
        <div className="browse-hero-fig">
          <span className="browse-hero-fig-label">
            <span className="bn-label">Market</span>
          </span>
          <span className="browse-hero-fig-value">
            {marketUnread !== null ? (
              <UnreadLine words="Could not be read" onRetry={marketUnread.retry} busy={marketUnread.busy} />
            ) : (
              <ProductLink sku={group.sku} name={group.names[0]}>
                <Money value={market} />
              </ProductLink>
            )}
          </span>
        </div>
      ) : null}
    </div>
  )
}

/** STAND-IN TEXT: the text sets the box (the browser's own font, so the size is right on any
 *  platform) and is hidden, and the kit's `Skeleton` is laid over it for the bar and its shimmer. */
function Ghost({ children, className, quiet = false }: { readonly children: ReactNode; readonly className?: string; readonly quiet?: boolean }) {
  return (
    <span className={['bn-ghost', className].filter(Boolean).join(' ')}>
      {children}
      {quiet ? null : <Skeleton className="bn-ghost-bar" />}
    </span>
  )
}

/** THE LEAD COLUMN WHILE THE COPIES SEARCH IS STILL ASKING (D313, a press changes what is on
 *  screen). The real column adds itself when the answer lands, and Actions, which rides the
 *  identity column's end, used to jump ~380px left under a press. This holds the column at its
 *  final size by drawing THE SAME ELEMENTS as `HeroLead`, with stand-in text the browser sets in
 *  the same face and hides (`.bn-ghost`): the figures' heights and widths come from the browser's
 *  own font, so the two states agree on any platform rather than by a tuned number. On Hand, Live
 *  and Market for a card with a SKU, On Hand alone for one without (D119, no SKU, no listing
 *  figures). */
function HeroLeadPending({ listing, empty = false, note = null }: { readonly listing: boolean; readonly empty?: boolean; readonly note?: ReactNode }) {
  const label = (text: string) => (
    <span className="browse-hero-fig-label">
      <span className="bn-label">{text}</span>
    </span>
  )
  return (
    <div className="browse-hero-lead" aria-hidden={empty ? undefined : true} data-pending={empty ? undefined : 'true'} data-empty={empty ? 'true' : undefined}>
      {empty && note !== null ? <div className="browse-hero-empty">{note}</div> : null}
      <div className="browse-hero-fig" aria-hidden="true">
        {label('On Hand')}
        <span className="browse-hero-fig-value">
          <Ghost quiet={empty}>00</Ghost>
        </span>
      </div>
      {listing ? (
        <>
          <div className="browse-hero-fig browse-hero-fig-live" aria-hidden="true">
            {label('Live')}
            <span className="browse-hero-fig-value">
              <Ghost quiet={empty}>00</Ghost>
            </span>
            <span className="bn-meter">
              <span className="bn-meter-cells">
                <span />
              </span>
              <Ghost quiet={empty} className="bn-meter-end">Cap 0</Ghost>
            </span>
          </div>
          <div className="browse-hero-fig" aria-hidden="true">
            {label('Market')}
            <span className="browse-hero-fig-value">
              <span className="bn-datalink">
                <Ghost quiet={empty}>$0.00</Ghost>
              </span>
            </span>
          </div>
        </>
      ) : null}
    </div>
  )
}

/** The header both screens share, drawn as the band (card-detail spec): the identity on the left
 *  (name, the meta line with the finish and rarity pills on the same line, the side facts) and the
 *  two lead figures on the right. One column under 520px of pane width. `actions` is where a
 *  caller's own edit menu goes (Inventory's `CardOps`); `#/orders` leaves it empty. `figures` is
 *  omitted by a caller with no search group, which then draws the identity alone. */
export function CardHeroHead({
  card,
  game,
  preChips,
  postChips,
  actions,
  figures,
  figuresPending = false,
  figuresEmpty = false,
  figuresNote = null,
  market = null,
  marketUnread = null,
  standDown,
  finish,
  wraps = false,
}: {
  /** The pane lets the meta line take a second line (`#/inventory`'s). `#/orders` keeps its two fixed lines. */
  readonly wraps?: boolean
  /** The SKU's finish, where the card's own route sends none (`finishWords`). */
  readonly finish?: string | null
  /** What a Bring Back press learned (`useStandDown`). It takes the "Closed on Review" pill down before the next read. */
  readonly standDown?: StandDown
  readonly card: InventoryCard
  readonly game: string | null
  /** Before the finish/rarity pills — `BoxBrowse.tsx`'s own printing-chooser chip. */
  readonly preChips?: ReactNode
  /** After the state pill — `BoxBrowse.tsx`'s own review-queue chip. */
  readonly postChips?: ReactNode
  readonly actions?: ReactNode
  readonly figures?: HeroFigures | null
  /** The copies search has not answered: hold the figures column at its final width. */
  readonly figuresPending?: boolean
  /** The copies search answered with no group for this card: the figures column keeps its place and says so. */
  readonly figuresEmpty?: boolean
  /** What the empty figures slot says: the search's own warning, drawn in the slot the figures would fill. */
  readonly figuresNote?: ReactNode
  /** The Market figure's price (`useMarketPrice`). */
  readonly market?: number | null
  /** Set when that price's read failed (`useMarketPrice`). */
  readonly marketUnread?: UnreadFigure | null
}) {
  const name = nameOf(card)
  const number = numberCell(card)
  /* Whether the card had already left when this pane first drew it. A sale under the person's press is not that. */
  const place = `${card.box}/${card.index}`
  const [arrived, setArrived] = useState({ place, gone: card.state !== IDENTIFIED })
  if (arrived.place !== place) setArrived({ place, gone: card.state !== IDENTIFIED })
  /* In a pane that wraps, the line wraps in place of cutting its set and game where nothing lands on it later (D313):
     beside the printings chip, and on a card that had left when the pane drew it. A moved card says so from its first paint. */
  const whole = wraps && (preChips != null || arrived.gone || card.state === 'moved')
  /* The catalog's set first: a correction moves it and never the set hint typed at the shutter. */
  const heroParts = [number === 'none' ? null : number, card.set_name || card.set_hint, game].filter(
    (part): part is string => typeof part === 'string' && part !== '',
  )
  return (
    <div className="browse-hero-head">
      <div className="browse-hero-text">
        <div className="browse-hero-titlerow">
          <h2 className={name === null ? 'browse-hero-name is-unnamed' : 'browse-hero-name'}>{name ?? 'Not Identified Yet'}</h2>
          {actions}
        </div>
        {/* THE META LINE: number, set, game, then rarity and finish as outline pills on the SAME
            line. No row holds rarity alone. The seam between the three facts is CSS (D218). */}
        <p className={whole ? 'browse-hero-sub is-whole' : 'browse-hero-sub'}>
          <span className={whole ? 'browse-hero-parts bn-dotline' : 'browse-hero-parts'} title={heroParts.join(', ')}>
            {heroParts.map((part, i) => (
                <span key={`${part}-${i}`} className={i === 0 && number !== 'none' ? 'browse-hero-number' : undefined}>
                  {part}
                </span>
              ))}
          </span>
          {preChips}
          {finishWords(card, finish).map((word) => (
            <Pill key={`f-${word}`} icon="sparkles" outline title={word}>
              {word}
            </Pill>
          ))}
          {/* THE CATALOG'S RARITY, NEVER THE SHUTTER CLAIM (D023).
              `rarity_claim` is the operator's evidence about the stack and may list several; the
              header states the fact about this card. The claim is shown in the Claims facts and edited in the Manage box. */}
          {typeof card.rarity === 'string' && card.rarity.trim() !== '' ? (
            <Pill key="rarity" outline title={card.rarity}>
              {card.rarity}
            </Pill>
          ) : null}
          {/* THE CARD'S STATE ONLY WHEN IT IS THE EXCEPTION (UX-221) — `BoxBrowse.tsx`'s own
              rule, moved with the rest of the head. The dead copy of this component always
              drew the pill; that was the divergence this move fixes. */}
          {card.state === IDENTIFIED ? null : <Pill tone={stateTone(card.state)}>{stateLabel(card.state)}</Pill>}
          {card.stood_down === true && standDownNow(card, standDown) === 'closed' ? <Pill tone="warn">Closed on Review</Pill> : null}
          {postChips}
        </p>
        {/* THE SIDE FACTS: history, quieter than the lead figures and equal to each other. Hidden
            is drawn at 0 too, so a sale that folds a copy away adds no line (D313). */}
        {figures == null ? (
          figuresPending || figuresEmpty ? (
            <div className="browse-hero-side" aria-hidden="true" data-pending={figuresPending ? 'true' : undefined} data-empty={figuresPending ? undefined : 'true'}>
              <Ghost quiet={figuresEmpty}>
                Captured<b>0</b>
              </Ghost>
              <Ghost quiet={figuresEmpty}>
                Hidden<b>0</b>
              </Ghost>
              {card.sku === null ? null : (
                <Ghost quiet={figuresEmpty}>
                  Sent<b>0</b>
                </Ghost>
              )}
            </div>
          ) : null
        ) : (
          <p className="browse-hero-side">
            {figures.onHandOnly === true ? null : (
              <FigureChip tip="You have captured this many copies of this card, sold ones included.">
                Captured<b>{figures.group.copies.length}</b>
              </FigureChip>
            )}
            <FigureChip tip="You have this many sold copies tucked out of the list below.">
              Hidden<b>{figures.hidden}</b>
            </FigureChip>
            {figures.group.sku === null ? null : (
              <FigureChip tip="You have sent this many copies to TCGplayer in an import file.">
                Sent<b>{figures.group.listed.pushed}</b>
              </FigureChip>
            )}
          </p>
        )}
      </div>
      {figures != null ? (
        <HeroLead figures={figures} market={market} marketUnread={marketUnread} />
      ) : figuresPending || figuresEmpty ? (
        <HeroLeadPending listing={card.sku !== null} empty={figuresEmpty && !figuresPending} note={figuresNote} />
      ) : null}
    </div>
  )
}

/* -------------------------------------------------------------------------- the card pane */

/** The head, the queued notice and the photo band — `BoxBrowse.tsx`'s own `<section
 *  className="browse-card">`, moved whole. `CardDetailsSection` is deliberately NOT part of
 *  this component (see this file's own header) — a caller renders it separately, or not. */
export type CardPaneProps = {
  readonly row: Row
  /** The rows the screen holds beside this one, so the cards of the box with no run are priced in one read. */
  readonly boxRows?: readonly Row[]
  readonly game: string | null
  /** `dimPanel` in `BoxBrowse.tsx`: a stale row held on screen while the next one loads. */
  readonly dimmed?: boolean
  readonly preChips?: ReactNode
  readonly postChips?: ReactNode
  /** A line under the head: Inventory's "waiting in the review queue" notice, or the `#/orders` walk's take line. */
  readonly queued?: ReactNode
  /** `CardOps`, Inventory-only. Empty on `#/orders`. */
  readonly actions?: ReactNode
  /** The band's figures. Omitted, the band draws the identity alone. */
  readonly figures?: HeroFigures | null
  readonly figuresPending?: boolean
  readonly figuresEmpty?: boolean
  readonly figuresNote?: ReactNode
  readonly photo: Omit<PhotoPanelProps, 'row'>
  /** The copies list beside the photo — `Inventory.tsx`'s `CopiesPanel`, handed down because
   *  the caller already knows which card is selected. */
  readonly detail?: ReactNode
  /** Inventory only: the same value `CardDetailsSection` takes. */
  readonly standDown?: StandDown
  /** The band's price read is asked again, for a caller that draws the same run's price read beside the pane. */
  readonly onMarketRetry?: () => void
  /** A count the caller raises when it reads its own things again (Reload Card, a write). A failed price read is asked
   *  again with them. */
  readonly rereads?: number
  /** The `#/orders` walk's own: the SKU's finish, off the walk plan's take. */
  readonly finish?: string | null
  /** Inventory's panes: the head's meta line may wrap (`CardHeroHead`). */
  readonly wraps?: boolean
}

export function CardPane({ row, boxRows = [], game, dimmed = false, preChips, postChips, queued, actions, figures, figuresPending, figuresEmpty, figuresNote, photo, detail, standDown, onMarketRetry, rereads, finish, wraps }: CardPaneProps) {
  /* A PANE THAT DRAWS NO BAND FIGURES READS NO PRICE: its caller passes neither `figures` nor `figuresPending`
     (the deleted boxes). Inventory passes `figures` from the first paint, null until its search lands, so the
     read starts with the card. */
  const { price: market, unread, out } = useMarketPrice(row.card, boxRows, figures !== undefined || figuresPending === true)
  const marketUnread: UnreadFigure | null =
    unread === null
      ? null
      : {
          busy: unread.busy,
          retry: () => {
            unread.retry()
            onMarketRetry?.()
          },
        }
  /* A FAILED PRICE READ IS ASKED AGAIN BY WHAT ASKS THE OTHER FAILED READS AGAIN: the server's return, and a
     caller's `rereads`. Both make the Try Again press. */
  const askAgain = useReadAgainWhenServerBack([{ failure: marketUnread, out, retry: () => marketUnread?.retry() }])
  const seen = useRef(rereads)
  useEffect(() => {
    if (seen.current === rereads) return
    seen.current = rereads
    askAgain()
  }, [rereads, askAgain])
  return (
    <section
      className="bn-panel browse-card"
      aria-busy={dimmed ? 'true' : undefined}
      data-dimmed={dimmed ? 'true' : undefined}
      inert={dimmed}
    >
      <CardHeroHead card={row.card} game={game} preChips={preChips} postChips={postChips} actions={actions} figures={figures} figuresPending={figuresPending} figuresEmpty={figuresEmpty} figuresNote={figuresNote} market={market} marketUnread={marketUnread} standDown={standDown} finish={finish} wraps={wraps} />
      {queued}
      {/* `detail` IS THE COPIES COLUMN. `#/inventory` and the `#/orders` walk both pass it (the walk
          hands in its copy rows). A caller that omits it gets the head, the band and the photograph
          alone (same components, switched off by omission, never a fork). */}
      <div className="browse-band" data-photo-only={detail === undefined ? 'true' : undefined}>
        <div className="browse-shot">
          <PhotoPanel row={row} {...photo} />
        </div>
        {detail === undefined ? null : <div className="browse-under">{detail}</div>}
      </div>
    </section>
  )
}

/* ------------------------------------------------------------------------------- the photo */

/* THE ADDRESS NAMES THE PHOTOGRAPH (D172), AND THE `nonce`/`capture_id` STAMP STAYS FOR THE ONE
 * THING THE ADDRESS CANNOT SAY: a re-shoot writes new bytes at the SAME name, so the URL, the
 * freshness lifetime and the ETag all stay put and a browser that revalidates is answered 304
 * into the stale photograph. `capture_id` is the one field that moves when the bytes do
 * (`do_reshoot` writes a fresh one in the same transaction as the file), so it is the cache
 * key; `nonce` is the same id one step earlier, covering the window between the re-shoot's own
 * response and the inventory re-read that carries the new `capture_id` onto the row. Moved
 * from `BoxBrowse.tsx` whole — see that file's history for the measurement this rests on. */
export function photoSrc(row: Row, nonce: string | null, width?: PhotoWidth): string | null {
  return previewUrl(row.card.box, row.card.index, row.card, nonce, width)
}

/** A `moved:` name is the tombstone a move left (D83). */
export function isMovedCid(cid: string | null | undefined): boolean {
  return typeof cid === 'string' && cid.startsWith('moved:')
}

/** The name of the card a tombstone was left for: `moved:<name>`, with `@<its own key>` on a later one. */
export function movedName(cid: string): string {
  return cid.replace(/^moved:/, '').replace(/@\d+\/\d+$/, '')
}

/** Where a moved record's card is now, as `Inventory.tsx` reads it off the move links. `of` is the record's store key.
 *  `held`, `sold` and `retired` say how the card stands, at `key`. `deleted`: the store says it was deleted. `lost`: the
 *  links do not lead to it, so the way on is a `search` for its name, absent where it has none. */
export type MovedWhere = { readonly of: string } & (
  | { readonly at: 'reading' }
  | { readonly at: 'unread'; readonly retry: () => void }
  | { readonly at: 'held' | 'sold' | 'retired'; readonly key: string; readonly card: InventoryCard; readonly show: () => void }
  | { readonly at: 'deleted' }
  | { readonly at: 'lost'; readonly search?: () => void }
)

/** What a screen says of a move whose links lead to no card: nothing is claimed about where the card is. */
export const CANNOT_FOLLOW = "Banchi cannot follow this card's moves from here."

/** THE ONE SENTENCE FOR A CARD WHOSE NAME IS NO PHOTOGRAPH'S (`photoUrl` gives it no address).
 *  A moved card lives on elsewhere with its photograph, so it says where it went, by box name
 *  (D259) and never the digits, and never "never photographed". Every view that draws a photo
 *  calls this, so no view words the case itself. `movedTo` is the `"box/index"` the card stands at
 *  now, null where the server cleared the move link because the moved card was deleted, and
 *  undefined where the caller does not know the place. `where` is a moved record's own trail, from
 *  a screen that read it: it outranks `movedTo`. */
export function noPhotoSentence(
  cid: string | null | undefined,
  movedTo: string | null | undefined,
  boxes: readonly BoxRecord[] = [],
  where?: MovedWhere,
): string {
  if (where === undefined && !isMovedCid(cid)) return 'This card was never photographed.'
  if (where?.at === 'deleted' || (where === undefined && movedTo === null)) return 'This card moved, and was deleted afterwards.'
  if (where?.at === 'lost') return CANNOT_FOLLOW
  const boxN = Number((where !== undefined && 'key' in where ? where.key : movedTo)?.split('/')[0])
  const name = Number.isFinite(boxN) ? boxes.find((b) => b.box === boxN)?.name : undefined
  const named = typeof name === 'string' && name.trim() !== ''
  const to = named ? name : 'another box'
  /* `movedTo` already names the box while the card there is being read, or could not be. */
  if (where?.at === 'reading' || where?.at === 'unread') {
    const went = named ? `This card moved to ${name}.` : 'This card moved.'
    return where.at === 'reading' ? went : `${went} The card there could not be read.`
  }
  if (where?.at === 'sold' || where?.at === 'retired') return `This card moved to ${to}. It was ${where.at} there.`
  /* The photo is named only where the card at the destination is known to have one. */
  return `This card${where !== undefined && where.card.photo !== null ? ' and its photo' : ''} moved to ${to}.`
}

/** The press under a moved record's sentence: the way to the card, the read again, or the search for its name. None
 *  where the card was deleted. */
function MovedPress({ where }: { readonly where: MovedWhere }) {
  if (where.at === 'deleted') return null
  if (where.at === 'lost') {
    return where.search === undefined ? null : (
      <Button size="sm" icon="search" onClick={where.search}>
        Search by Name
      </Button>
    )
  }
  if (where.at === 'unread') {
    return (
      <Button size="sm" icon="refresh" onClick={where.retry}>
        Try Again
      </Button>
    )
  }
  return (
    <Button size="sm" icon="arrowUpRight" busy={where.at === 'reading'} disabled={where.at === 'reading'} onClick={where.at === 'reading' ? undefined : where.show}>
      Show Card
    </Button>
  )
}

/** What every screen says when the file did not load. An image error gives no reason, so it never says the file is gone. */
export const ABSENT_SENTENCE = "This card's photo did not load."

/** THE ONE PANEL FOR A PHOTOGRAPH THAT IS NOT THERE — a plain sentence and, where the card can
 *  be re-shot, one action. `#/inventory` and `#/orders` draw it through `PhotoPanel`, `#/review`
 *  and `#/pricing` call it directly, so no screen words the absence itself and none prints an
 *  address. `reshoot` is the caller's own control (Inventory re-shoots in place); without one, a
 *  card with a place gets a link to it on Inventory, which is where a re-shoot happens. `at` is
 *  that place, or null for a card with none. The host draws the frame, this draws what is in it. */
export function AbsentPhotoNote({
  sentence,
  icon = 'image',
  reshoot,
  at = null,
  className,
}: {
  sentence: string
  icon?: 'image' | 'alert' | 'check' | 'arrowRight'
  reshoot?: ReactNode
  at?: { box: number; cid?: string | null } | null
  className?: string
}) {
  const cid = at?.cid
  const card = typeof cid === 'string' && cid !== '' && !isMovedCid(cid) ? `&card=${encodeURIComponent(cid)}` : ''
  const href = at === null || at.box < 1 ? null : `#/inventory?box=${at.box}${card}`
  return (
    <div className={className === undefined ? 'absent-photo' : `absent-photo ${className}`}>
      <Icon name={icon} size={28} />
      <p>{sentence}</p>
      {reshoot ??
        (href === null ? null : (
          <a className="bn-btn bn-btn-sm" href={href}>
            <Icon name="camera" size={14} />
            Re-shoot
          </a>
        ))}
    </div>
  )
}

export type PhotoPanelProps = {
  row: Row
  label: string | null
  absent: boolean
  onAbsent: () => void
  nonce: string | null
  /** The catalogue's stock photo (D301), drawn only where the card's own photograph was reclaimed. */
  stockImage?: string | null
  onZoom: () => void
  reshoot: ReactNode
  /** The box registry, so a moved card can say which box it went to by name. */
  boxes?: readonly BoxRecord[]
  /** A record whose box was deleted: the sentence for a photograph that went with it, drawn with
   *  no re-shoot link, since there is no box to shoot into. */
  gone?: string
  /** A moved record's trail to its card. Without one, the pane says where `moved_to` points and offers no press. */
  moved?: MovedWhere
}

/** A sold card's photograph, reclaimed on purpose (D89). With a stock image (D301) it draws that
 *  in the same `.bn-photo` box, labeled so it is never taken for the owner's copy; with none, or
 *  when the image fails to load, today's reclaimed box. */
function ReclaimedPhoto({ row, stockImage }: { row: Row; stockImage: string | null }) {
  const [failed, setFailed] = useState(false)
  if (stockImage !== null && !failed) {
    return (
      <div className="bn-photo browse-stock">
        <img src={stockImage} alt="" loading="lazy" onError={() => setFailed(true)} />
        <span className="browse-stock-label">Stock photo, not your copy</span>
      </div>
    )
  }
  return (
    <div className="bn-photo browse-absent">
      <Icon name="check" size={28} />
      <p>Photograph deleted after the sale — on purpose, record kept.</p>
      <span className="browse-machine bn-facts">
        <span>deleted {row.card.photo_reclaimed_at}</span>
        {row.card.photo_sha256 ? (
          <>
            {' '}
            <span>sha256 {row.card.photo_sha256.slice(0, 16)}…</span>
          </>
        ) : null}
      </span>
    </div>
  )
}

/** Three ways a photo can be missing — never stored, reclaimed on purpose after the sale
 *  (D89), or claimed and not on disk — each a card-shaped placeholder. `reshoot` is optional
 *  by the caller's own choice: `#/orders` passes `null`, since re-shooting a card mid-walk is
 *  an Inventory-only correction. */
export function PhotoPanel({ row, label, absent, onAbsent, nonce, stockImage = null, onZoom, reshoot, boxes = [], gone, moved }: PhotoPanelProps) {
  /* D218: `label` is the server's `Position.label`, and this panel only ever speaks it —
     the paragraph below and the photo's own `alt` are plain text and an accessible name,
     where there is no CSS to draw the ` · ' with, so `sayPlace` reads it as a sentence
     instead. Shared by `#/inventory` (`BoxBrowse.tsx`) and `#/orders`
     (`OrdersWalkPane.tsx`), so fixing it here fixes both callers at once. */
  const where = label === null ? 'place unknown' : sayPlace(label)
  /* The card column is 180 px in one layout and past 240 in another, so the frame is read. */
  const [frame, setFrame] = useState<HTMLButtonElement | null>(null)
  const width = usePhotoWidth(frame)
  const cardRead = useContext(CardRead)

  if (gone !== undefined) {
    return (
      <div className="bn-photo browse-absent">
        <AbsentPhotoNote sentence={gone} />
      </div>
    )
  }

  /* A moved card's old place: its photograph left with the card and the server takes no new one
     here, so the panel says where the card went and offers no re-shoot. Ahead of the empty-`photo`
     test, which such a record also meets. */
  if (row.card.state === 'moved' || isMovedCid(row.card.cid)) {
    /* The end of the move links where the server sends it, never the first hop. Links that lead
       to no card name no box. */
    const { moved_to: next, stands_at: end } = row.card
    const trail = moved ?? (next !== null && end === null ? { of: row.key, at: 'lost' as const } : undefined)
    return (
      <div className="bn-photo browse-absent">
        <AbsentPhotoNote
          className="is-moved"
          sentence={noPhotoSentence(row.card.cid, next === null ? null : (end ?? next), boxes, trail)}
          icon={trail?.at === 'unread' || trail?.at === 'lost' ? 'alert' : 'arrowRight'}
          reshoot={trail === undefined ? null : <MovedPress where={trail} />}
        />
      </div>
    )
  }

  /* A stand-in's empty `photo` says nothing of the card's own, so it offers no re-shoot either. */
  if (row.card.stand_in !== undefined) {
    const sentence = row.card.stand_in === 'unplaced' ? 'This card has no place in a box, so no photo is shown.' : STAND_IN_SENTENCE[cardRead]
    return (
      <div className="bn-photo browse-absent">
        <AbsentPhotoNote sentence={sentence} />
      </div>
    )
  }

  if (row.card.photo === null) {
    return (
      <div className="bn-photo browse-absent">
        <AbsentPhotoNote sentence="No photo was stored for this card." reshoot={reshoot} at={{ box: row.card.box, cid: row.card.cid }} />
      </div>
    )
  }

  if (row.card.photo_reclaimed_at !== null) {
    return <ReclaimedPhoto key={stockImage ?? ''} row={row} stockImage={stockImage} />
  }

  const src = photoSrc(row, nonce)

  /* The card's own name says it never had a photograph, so there is no file to ask for and
     nothing to call missing. */
  if (src === null) {
    return (
      <div className="bn-photo browse-absent">
        <AbsentPhotoNote sentence={noPhotoSentence(row.card.cid, row.card.moved_to, boxes)} reshoot={reshoot} at={{ box: row.card.box, cid: row.card.cid }} />
      </div>
    )
  }

  if (absent) {
    return (
      <div className="bn-photo browse-absent">
        <AbsentPhotoNote sentence={ABSENT_SENTENCE} icon="alert" reshoot={reshoot} at={{ box: row.card.box, cid: row.card.cid }} />
      </div>
    )
  }

  /* The panel asks for the size it draws. The full view (`onZoom`) asks for the whole file. */
  const drawn = width === null ? undefined : (photoSrc(row, nonce, width) ?? undefined)

  return (
    <button ref={setFrame} type="button" className="bn-photo browse-photo-frame" onClick={onZoom} aria-label="Open the photograph full size">
      <img
        key={`${row.key}:${row.card.capture_id ?? 'no-id'}:${drawn}`}
        className="browse-photo"
        src={drawn}
        alt={`The card photographed at ${where}`}
        onError={onAbsent}
      />
      <span className="browse-photo-zoom" aria-hidden="true">
        <Icon name="eye" size={14} /> tap to zoom
      </span>
    </button>
  )
}

/* ----------------------------------------------------------------------------- the details */

/** `identity · claims · provenance` — `BoxBrowse.tsx`'s own disclosure, moved whole. Owns its
 *  open/closed state (shut at first) rather than reading it off the caller, so both screens get
 *  the identical control with no prop to keep in step.
 *
 *  `correctable` IS THE SCREEN'S OWN WORD, on the owner's ruling (D252):
 *  "Inventory only" — the listing-correction control shows on `#/inventory` and not on
 *  `#/orders`, and the screen says so rather than this file guessing from the route. DEFAULTS
 *  FALSE — an ALLOW-LIST of one screen, on the owner's OWN wording, so a THIRD screen that
 *  mounts this pane later inherits nothing silently. `BoxBrowse.tsx` passes `correctable` at
 *  its one call site (the smallest edit that ruling reaches into a fenced file for);
 *  `OrdersWalkPane.tsx` needs no flag at all now — omitting one IS "no control", the same
 *  answer `false` gave before. `false`/omitted renders NOTHING for the control, not an empty
 *  reserved slot — D313 protects a control's OWN state change, and a screen that never draws
 *  the control has no such change to protect against. */
export function CardDetailsSection({
  card,
  market,
  listings,
  boxes = [],
  correctable = false,
  standDown,
}: {
  readonly standDown: StandDown
  readonly card: InventoryCard
  readonly market: MarketRead | undefined
  readonly listings: Readonly<Record<string, Listing>>
  readonly boxes?: readonly BoxRecord[]
  readonly correctable?: boolean
}) {
  const [open, setOpen] = useState(false)
  return (
    <details className="bn-panel browse-details" open={open} onToggle={(event) => setOpen(event.currentTarget.open)}>
      <summary className="browse-details-summary">
        <Icon name="chevronRight" size={14} className="browse-details-chev" />
        <span className="bn-section-title">Details</span>
      </summary>
      <div className="browse-about">
        {factGroupsOf(card, market, listings, boxes).map((group) => (
          <div className="browse-factgroup" key={group.title}>
            <span className="bn-label">{group.title}</span>
            <dl className="browse-facts">
              {group.facts.map((fact) => (
                <div className="browse-fact" key={fact.label}>
                  <dt>{fact.label}</dt>
                  <dd className={fact.kind === 'mono' ? 'is-util' : fact.kind === 'money' ? 'is-money' : undefined}>
                    {fact.node ?? fact.value}
                  </dd>
                </div>
              ))}
            </dl>
          </div>
        ))}
      </div>
      {correctable && card.stood_down === true ? <StoodDown key={standDownId(card)} card={card} standDown={standDown} /> : null}
      {/* One per card: the pane stands while the walk moves, and the rows found for one card must not rewrite the next. */}
      {correctable ? <ListingCorrection key={`correction ${standDownId(card)}`} card={card} /> : null}
    </details>
  )
}

/* ------------------------------------------------------------- a card stood down on Review */

/** What a Bring Back press learned of one card: it is back on Review, or another act had already brought it back or
 *  answered it. The head's pill and the Details block read this one value, so they cannot disagree. */
export type StandDown = {
  readonly news: { readonly card: string; readonly now: 'waiting' | 'open' } | null
  readonly learn: (card: string, now: 'waiting' | 'open') => void
}

const standDownId = (card: InventoryCard) => card.cid ?? `${card.box}/${card.index}`

const standDownNow = (card: InventoryCard, standDown: StandDown | undefined) =>
  standDown?.news?.card === standDownId(card) ? standDown.news.now : 'closed'

/** Held by the screen that draws both. The news lasts while its card is the one drawn and a read still says stood
 *  down, so a later stand-down shows again and an answer that lands after another card is picked is dropped. */
export function useStandDown(card: InventoryCard | null): StandDown {
  const [news, setNews] = useState<StandDown['news']>(null)
  useEffect(() => {
    if (card === null) return
    setNews((was) => (was !== null && (was.card !== standDownId(card) || card.stood_down !== true) ? null : was))
  }, [card, news])
  return { news, learn: (id, now) => setNews({ card: id, now }) }
}

/** D37: a card stood down on Review is not sent until the owner brings it back. The receipt's Undo
 *  there is gone after a reload, so the card's own pane says so and holds the way back. */
function StoodDown({ card, standDown }: { readonly card: InventoryCard; readonly standDown: StandDown }) {
  const [busy, setBusy] = useState(false)
  const now = standDownNow(card, standDown)

  const bringBack = () => {
    setBusy(true)
    // The answer says the card is back, and that is what this block draws (idiom 4 of
    // `screen-freshness`): the card the caller handed over is re-read by the caller.
    afterWrite(() => undoStandDown(cardAim(card)))
      .then((result) => {
        if (result.undone) standDown.learn(standDownId(card), 'waiting')
        toast({ kind: 'ok', icon: 'undo', title: 'Back in Review', body: 'The card is waiting for an answer again.' })
      })
      .catch((err: unknown) => {
        if (err instanceof ServerError && err.code === 'not_stood_down') {
          standDown.learn(standDownId(card), 'open')
          toast({ ...refusalToast(err, 'Nothing to bring back') })
          return
        }
        toast(
          gotNoAnswer(err)
            ? noAnswerToast(err, () =>
                unconfirmedWrite('return to Review', 'If this card still says Closed on Review, press Bring Back to Review again.'),
              )
            : refusalToast(err, 'The card was not brought back'),
        )
      })
      .finally(() => setBusy(false))
  }

  const note = {
    closed: 'Not sent until you bring it back.',
    waiting: 'This card is waiting on Review again.',
    open: 'This card is no longer closed on Review.',
  }[now]

  return (
    <div className="card-stood-down">
      <p className="card-correction-note">{note}</p>
      <div className="bn-actions-stack">
        <Button variant="quiet" size="sm" icon="undo" busy={busy} disabled={now !== 'closed'} onClick={bringBack}>
          Bring Back to Review
        </Button>
      </div>
    </div>
  )
}

/* -------------------------------------------------------- correcting a listed answer */

/** D252: a card answered onto the wrong catalog row, whose wrong SKU is
 *  already pushed or live, has no way back through `do_review_answer`'s own undo —
 *  `undo_too_late` refuses it by name, and the message says "correct the card by hand". This
 *  is that hand: `POST /inventory/<box>/<index>/correct` rewrites the card to a DIFFERENT
 *  row from its own catalog export, whether or not it is still in any queue, and the wrong
 *  SKU is released (D34) rather than left silently over-listed.
 *
 *  SHOWN ONLY FOR AN IDENTIFIED, ON-HAND CARD — the two conditions the route itself refuses
 *  on (`not_identified`, `card_departed`) — so the control never offers a press the server
 *  would only reject.
 *
 *  ONE OF `#/inventory`'S OWN CARD PANE, on this file's own precedent: "added to inventory
 *  and both screens get it, not a fork." `#/orders` draws the same pane and gets the same
 *  control; retire, move and reshoot are Inventory-only for the same structural reason
 *  (`BoxBrowse.tsx`'s own `CardOps` menu is not reachable from here), while this one needs
 *  nothing `#/orders` cannot already do — the box and index alone.
 *
 *  identity-follows-sku.md §8.1 ADDS A SECOND PRESS TO THIS SAME COMPONENT, "The listing is
 *  right" — the sibling case a correction cannot answer: a HELD card
 *  (`identity_source: 'read'`) whose SKU is already the right one and whose drawn name is
 *  only the camera's. `#/inventory`-only exactly as the correction is, on the owner's own
 *  ruling (D252, "Inventory only"): both controls live behind `CardDetailsSection`'s
 *  `correctable` prop, so `#/orders` never renders this component's confirm press either. It
 *  shares this component's SLOT rather than getting a second one (D313) and its own eligible
 *  check is a NARROWING of `eligible` below — a card that cannot be corrected cannot be
 *  confirmed either, and the reverse is not true.
 *
 *  A SEPARATE PANEL EVERY WRITE ON THIS SCREEN TAKES: neither the header nor the details
 *  disclosure re-reads after a correction or a confirm, because both are drawn from the
 *  `card` this component was HANDED, owned by `BoxBrowse.tsx`/`OrdersWalkPane.tsx` and not by
 *  this file. The receipt below still stands and its Undo still works — the write and the
 *  reversal are both real — the rest of the pane simply catches up the way every other write
 *  on this screen does, on the caller's own next read. */
/** The identity this control believes the card carries RIGHT NOW — `card` if this control has
 *  written nothing, or the last write's own answer once it has. `screen-freshness.mjs`'s
 *  idiom 4 ("the response carries the new state"), and the real reason it exists: `card` is
 *  owned by `BoxBrowse.tsx`/`OrdersWalkPane.tsx` and does not move until their own next read,
 *  so without this a second press — or the small note below it — would work off what the
 *  card USED to be. `identity_source` is the field a confirm changes without changing `sku`
 *  at all, which is why it is carried here too: it is the only way this component can tell,
 *  before the caller's own next read, that a card it just confirmed is no longer eligible for
 *  a second confirm.
 *
 *  `via` IS WHY THE NOTE BELOW ONLY EVER DRAWS FOR A CORRECTION (D313). A correction's own
 *  note is D252's shipped behaviour, unchanged. A confirm's own receipt is the toast alone —
 *  `runConfirm` below already puts the same sentence there — because the note's own height
 *  is exactly the "control becomes its own result" case D313 names, and unlike a correction
 *  (which also opens a whole new catalog-search panel on `Wrong card?`, already the taller of
 *  this component's states) a confirm has no other draw that would ever need more room than
 *  the button it replaces. Drawing the note for it too would grow `.card-correction` on
 *  every confirm with nothing else on the card panel ever needing that height, which is
 *  measured screen shake and not a state this control has to draw twice — the toast already
 *  carries it once. */
type Written = { sku: string; condition: string; name: string | null; identity_source: string | null; via: 'correct' | 'confirm' }

function ListingCorrection({ card }: { readonly card: InventoryCard }) {
  const [open, setOpen] = useState(false)
  const [typed, setTyped] = useState('')
  const [lookup, setLookup] = useState<CatalogLookup | null>(null)
  const [failed, setFailed] = useState<Failure | null>(null)
  const [busy, setBusy] = useState(false)
  const [confirmBusy, setConfirmBusy] = useState(false)
  const [written, setWritten] = useState<Written | null>(null)
  const inflight = useRef(0)

  const sku = written?.sku ?? card.sku
  const name = written?.name ?? nameOf(card)
  const identitySource = written?.identity_source ?? card.identity_source ?? null

  // The two refusals `POST /inventory/<box>/<index>/correct` would give this card anyway —
  // checked here so the control is never offered a press the server would only reject.
  const eligible = sku !== null && card.state === 'identified'

  // WHETHER THE CONFIRM PRESS EXISTS AT ALL FOR THIS CARD, read off `card` — the prop this
  // component was HANDED — and NEVER off `written` (D313). A card that arrived held
  // (`identity_source: 'read'`) keeps this press in the `.bn-actions-stack` for this
  // component's whole lifetime, so a successful confirm cannot shrink the stack by removing
  // its own button: the slot's height is set once, by the card `BoxBrowse.tsx` handed this
  // component, and a write inside this component never changes it again.
  const confirmable = eligible && card.identity_source === 'read'

  // §8.1's own third refusal, `already_confirmed`: once THIS component's own write (or the
  // caller's next full read, which arrives as a new `card` prop and a fresh `confirmable`
  // above) has bound the SKU, the button stays in place but goes inert rather than offering
  // a press the server would only refuse.
  const confirmDone = confirmable && identitySource !== 'read'

  const { box, index } = card

  const search = (query: string) => {
    const mine = ++inflight.current
    setLookup(null)
    setFailed(null)
    void reviewCatalog(box, index, query)
      .then((found) => {
        if (inflight.current === mine) setLookup(found)
      })
      .catch((err: unknown) => {
        if (inflight.current === mine) setFailed(describeFailure(err))
      })
  }

  const openPanel = () => {
    setOpen(true)
    setTyped('')
    search('')
  }

  /* The toast names the place the way the screen draws it: the card row's own label, read as a
     sentence. A row with no place (a pooled card) gets no place in the toast at all. */
  const withPlace = (row: InventoryCard, rest: string): string => {
    const label = row.label ?? card.label
    return label ? `${sayPlace(label)} — ${rest}` : rest.charAt(0).toUpperCase() + rest.slice(1)
  }

  const runUndo = (at: CardAim) => {
    void afterWrite(() => undoCorrectAnswer(at))
      .then((result) => {
        setWritten({
          sku: result.sku,
          condition: result.condition,
          name: nameOf(result.card),
          identity_source: result.card.identity_source ?? null,
          via: 'correct',
        })
        toast({
          kind: 'ok',
          icon: 'undo',
          title: 'Correction undone',
          body: withPlace(result.card, `back to ${result.sku}`),
        })
      })
      .catch((err: unknown) => {
        toast({ ...refusalToast(err, 'The correction was not undone') })
      })
  }

  const choose = (row: CandidateRow) => {
    if (busy) return
    setBusy(true)
    afterWrite(() => correctAnswer(cardAim(card), row.sku))
      .then((result) => {
        setOpen(false)
        setWritten({
          sku: result.sku,
          condition: result.condition,
          name: nameOf(result.card),
          identity_source: result.card.identity_source ?? null,
          via: 'correct',
        })
        toast({
          kind: result.restores_to ? 'receipt' : 'status',
          icon: 'wand',
          title: 'Card corrected',
          body: withPlace(result.card, `${result.card.name ?? row.name}, SKU ${result.previous_sku ?? '?'} → ${result.sku}`),
          action: result.restores_to ? { label: 'Undo', onPress: () => runUndo(cardAim(card)) } : undefined,
        })
      })
      .catch((err: unknown) => {
        toast({ ...refusalToast(err, 'The card was not corrected') })
      })
      .finally(() => setBusy(false))
  }

  // §8.1: "`{"undo": true}` returns the card to `identity_source = read`" — D28's shape,
  // `runUndo` above's own twin. `do_confirm_identity` always captures a full snapshot before
  // it writes, so a fresh confirm's own Undo is offered unconditionally below, unlike
  // `choose`'s `result.restores_to` check — this route has no such field to be null.
  const runUndoConfirm = (at: CardAim) => {
    void afterWrite(() => undoConfirmIdentity(at))
      .then((result) => {
        setWritten({
          sku: result.sku,
          condition: result.condition,
          name: nameOf(result.card),
          identity_source: result.card.identity_source ?? null,
          via: 'confirm',
        })
        toast({
          kind: 'ok',
          icon: 'undo',
          title: 'Confirmation undone',
          body: withPlace(result.card, "back to the camera's read."),
        })
      })
      .catch((err: unknown) => {
        toast({ ...refusalToast(err, 'The confirmation was not undone') })
      })
  }

  const runConfirm = () => {
    if (confirmBusy) return
    setConfirmBusy(true)
    afterWrite(() => confirmIdentity(cardAim(card)))
      .then((result) => {
        setWritten({
          sku: result.sku,
          condition: result.condition,
          name: nameOf(result.card),
          identity_source: result.card.identity_source ?? null,
          via: 'confirm',
        })
        toast({
          kind: 'receipt',
          icon: 'check',
          title: 'Listing confirmed',
          body: `${result.card.name ?? name ?? 'Card'} stays SKU ${result.sku}.`,
          action: { label: 'Undo', onPress: () => runUndoConfirm(cardAim(card)) },
        })
      })
      .catch((err: unknown) => {
        toast({ ...refusalToast(err, 'The listing was not confirmed') })
      })
      .finally(() => setConfirmBusy(false))
  }

  // THE SLOT KEEPS ITS HEIGHT WHEN THE CONTROL BECOMES ITS OWN RESULT (D313),
  // `.card-locations-action`'s own rule (app/src/CardLocations.css), reused rather than
  // invented: `.card-correction`'s CSS reserves `Wrong card?`'s own height always, so a press
  // ELSEWHERE ON THIS CARD (Mark sold — `card.state` turns `sold`/`retired`, `eligible` turns
  // false) empties this slot without resizing it. The wrapper always renders; what changes is
  // only what stands inside it.
  return (
    <div className="card-correction">
      {!eligible ? null : (
        <>
          {written !== null && written.via === 'correct' ? (
            // WRITTEN, NOT `card` — the header and the Details panel above still show what
            // this component was handed until the caller's own next read; this line is the
            // one place on the pane that already knows what actually happened.
            //
            // CORRECTION ONLY (D313). A confirm's own receipt is the toast alone — see
            // `Written.via`'s own comment above for why drawing this note for a confirm too
            // would grow this reserved slot for no card panel ever needs.
            <p className="card-correction-note">
              Now {name ?? 'unnamed'}, SKU {sku}.
            </p>
          ) : null}
          {!open ? (
            // `.bn-actions-stack` (D195, kit.css): the two presses share this component's
            // one role — same variant, same size — so a sector holding both takes the
            // stack's own equal-width column rather than each button its own intrinsic
            // width, which is what `button-stack.spec.ts` finds and checks regardless of
            // which wrapper class drew it.
            <div className="bn-actions-stack">
              {!confirmable ? null : (
                <Button
                  variant="quiet"
                  size="sm"
                  icon="check"
                  busy={confirmBusy}
                  disabled={confirmDone}
                  onClick={runConfirm}
                >
                  The listing is right
                </Button>
              )}
              <Button variant="quiet" size="sm" icon="search" onClick={openPanel}>
                Wrong card?
              </Button>
            </div>
          ) : (
            <div
              className="bn-panel card-correction-panel"
              // `Esc` closes the search, whose field holds the keys from its first frame. Bound on
              // the panel rather than the document, so it never reaches past this control.
              onKeyDown={(event) => {
                if (event.key === 'Escape') setOpen(false)
              }}
            >
              <div className="bn-panel-head">
                <span className="bn-section-title">Correct the listing</span>
                <IconButton size="sm" icon="x" label="Close" onClick={() => setOpen(false)} />
              </div>
              <div className="bn-panel-body">
                <CatalogPanel
                  lookup={lookup}
                  failed={failed}
                  typed={typed}
                  onTyped={setTyped}
                  onSearch={() => search(typed)}
                  onChoose={choose}
                  overruling
                  takesFocus
                  busy={busy}
                />
              </div>
            </div>
          )}
        </>
      )}
    </div>
  )
}
