import { sinceText, toDate } from './dates'
import { count } from './kit/dataRules'
import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import type { CSSProperties, KeyboardEvent as ReactKeyboardEvent, ReactNode } from 'react'

import { isEditableTarget } from './keys'
import { PLACE_UNKNOWN, placePartsOf, sayPlace, sectionCountOf, sectionCountWords, sectionTitleText, type SectionTitleParts } from './position'
import { SectionTitle } from './SectionTitle'
import type {
  BoxRecord,
  BoxSummary,
  CardAim,
  FacetCell,
  Inventory,
  InventoryCard,
  Listing,
  MovedCard,
  LeftCard,
  QueueEntryWire,
  QueueSnapshot,
  RemoveResult,
  SearchCopy,
  SearchGroup,
} from './types'
import type { SaleResult } from './types'
import type { Failure } from './server'
import {
  describeFailure,
  isDeparted,
  positionLabel,
  getBoxes,
  getQueues,
  getInventoryBox,
  forgetPricing,
  getPricing,
  getValueAggregates,
  photoUrl,
  previewUrl,
  removeCardInPlace,
  reshootPhoto,
  updateCard,
  newCaptureId,
  saleStillHere,
  stillHereOrderNote,
  undoRetire,
  undoSale,
  failureTone,
  storeFaultSentence,
  SALE_BUILT_ON,
  SALE_CHANGED,
  saleChangedSaid,
  cardAim,
  undoMove,
  moveInTheWay,
  gotNoAnswer,
  failureParts,
  noAnswerFailure,
  unconfirmedLine,
  unconfirmedMenuUndo,
  unconfirmedWrite,
} from './server'
import { BoxIdentity, BoxOps, CLAIM_LABELS, ClaimEditor, heldAs, joinAgainSaid, listingOffSaid, openRunPress, type ClaimPatch } from './BoxOps'
import { reasonLabel } from './reasons'
import { afterWrite, rereadNow, useRereadOnWrite } from './afterWrite'
import { RailFrame } from './RailFrame'
import { WantedWho } from './CardLocations'
import type { CopyClaim } from './orderBuyers'
import {
  CardDetailsSection,
  CardPane,
  type HeroFigures,
  gameLabel,
  gameWord,
  marketTable,
  nameOf,
  photoSrc,
  useStandDown,
  type MarketRead,
  type MovedWhere,
  type Row,
} from './CardHero'
import { buriedKeys, DeletedPane, DeletedWalk, useBuried } from './DeletedBoxes'
import { isGone, stateLabel } from './cardState'
import { storeKeyText } from './storeKey'
import { useSearch } from './useSearch'
import { useReadAgainWhenServerBack } from './useRead'
import { useChangedElsewhere, WriteOut } from './changedElsewhere'
import { writeOut } from './writeLine'
import { Button, Chip, EmptyState, FailureNotice, FilterBar, Icon, IconButton, Loading, Money, Notice, PickPanel, Pill, Popover, boxesMostRecentFirst, countFacets, filterRows, matchQuery, Retry, useHeld, useScreenKeys, type PickGroup, type SortValue } from './kit'
import { boxTitle, UNNAMED_BOX } from './kit/data'
import type { FilterFacet, FilterValue, PickOption } from './kit/data'
import { queryTokens } from './kit/match'
import { patchViewQuery, useFacetParams } from './kit/viewState'
import { storedBoxRecency, touchBox } from './deviceMemory'
import { afterFade, dismissToast, toast, ToastLine, ToastPress, toastStands, useSaidByToast } from './kit/toast'
import { Dialog as Overlay } from './kit/overlay'
import { RANK_IS_CURRENT, ranksAsLive, ranksAsShown, type FrozenRank } from './frozenRank'
import './BoxBrowse.css'

/* THE BROWSE — box, then section, then card. The spine of `#/inventory`.
 *
 * The rail on the left is the instrument: search, the box list, the box's own header and the
 * walk of its cards. The pane on the right is what the walk points at: the card's name and
 * claims, its photograph, and — handed down by the screen above as `detail` — its location and
 * every copy of it. This component owns the reads, the selection, the folds, the ticks and the
 * keys; `Inventory.tsx` owns the writes.
 */

/* The inventory arrives as a map keyed `"3/1"`. The key is kept for identity and shown only
 * where a row carries no label — never parsed into a position. `Row` itself now lives in
 * `CardHero.tsx` (re-exported here so `Inventory.tsx`'s own `import { BoxBrowse, type Row }
 * from './BoxBrowse'` keeps working) — `#/orders`' walk pane builds one too. */
export type { Row } from './CardHero'

/** A card something outside asks the walk for. With `from`, the walk goes only if it stands on one of those places. */
export type WalkTo = {
  readonly key: string
  readonly at: number
  readonly box: number | null
  readonly from?: readonly { readonly key: string; readonly box: number }[]
}

const OLD_LIST = 'This is the old box list.'

/* Whether the box list on screen is the old one, the failed read of it that another toast speaks for, and a count of
   the times that toast was lost. A toast is drawn outside this component, so all three live here. */
let listIsOld = false
let saidRead: Failure | null = null
let timesLost = 0
const listWatchers = new Set<() => void>()
function tellListWatchers(): void {
  for (const watcher of listWatchers) watcher()
}
function noteListOld(old: boolean): void {
  listIsOld = old
  tellListWatchers()
}
function watchList(watcher: () => void): () => void {
  listWatchers.add(watcher)
  return () => void listWatchers.delete(watcher)
}

/** The line that says the list is old, for as long as it is. It keeps its box while the list is current. */
function SaidOldList() {
  const old = useSyncExternalStore(watchList, () => listIsOld)
  return <ToastLine current={old ? 'old' : 'current'} states={{ old: { text: OLD_LIST }, current: { text: '' } }} />
}

/** What a toast that says the boxes could not be read carries. While it stands it is the one toast for that read. Gone
 *  with nothing in its place (`onLost`), it speaks for no read, so the screen says an old list itself, once that toast
 *  has faded. */
export const SAYS_BOXES_UNREAD = {
  about: 'boxes-unread',
  extra: <SaidOldList />,
  onLost: () =>
    afterFade(() => {
      saidRead = null
      timesLost += 1
      tellListWatchers()
    }),
}

/** The press on the old-box-list toast. It reads the boxes again, and a good read takes the toast down. */
function OldBoxList({ onRetry }: { readonly onRetry: () => Promise<boolean> }) {
  const [busy, setBusy] = useState(false)
  const [again, setAgain] = useState(false)
  const press = async () => {
    setBusy(true)
    if (!(await onRetry())) setAgain(true)
    setBusy(false)
  }
  const button = (
    <ToastPress busy={busy} onPress={() => void press()}>
      Try Again
    </ToastPress>
  )
  return (
    <ToastLine
      current={again ? 'again' : 'old'}
      states={{
        old: { text: OLD_LIST, press: button },
        again: { text: 'Still the old box list.', press: button },
      }}
    />
  )
}

/* Box-walk order — box, then the card's order in it (D294), the order the cards physically
 * sit in. The order is the index until a section is placed into the box. */
function rowsOf(cards: Record<string, InventoryCard>): Row[] {
  const at = (card: InventoryCard) => card.place?.order ?? card.index
  return Object.entries(cards)
    .map(([key, card]) => ({ key, card }))
    .sort((a, b) => a.card.box - b.card.box || at(a.card) - at(b.card))
}

const NO_ROWS: Row[] = []
const EMPTY_GROUPS: SearchGroup[] = []

/** Strips a trailing parenthetical off a card name — `"Calm Rune (R02a)"` -> `"Calm Rune"` —
 *  so a base printing and its promo/alt-art siblings fold to the same key. This is the ONE
 *  naming convention this store's own data was measured to use for "another printing of the
 *  same card": `banchi cards name`'s corpus and the real Riftbound export both carry the
 *  parenthetical suffix on exactly the rows that are a variant of the un-suffixed name, never
 *  on an unrelated card that happens to share a word. */
function baseCardName(name: string): string {
  return name.replace(/\s*\([^()]*\)\s*$/, '').trim()
}

/** MORE THAN ONE DIFFERENT CARD AT THE BEST RANK (owner's ruling): a bare number ties every
 *  game's card of that number, and no one of them is the one asked for. Printings of one card
 *  share a base name, so they never count as a tie by themselves. */
function topTierIsTied(groups: readonly SearchGroup[]): boolean {
  const top = tiersOf(groups)[0]
  /* ONLY AN EXACT-NUMBER TIE (server `_RANK_EXACT_NUMBER`, 0): a set hint or a name prefix
   * ties many cards on purpose and keeps landing on the walk. */
  if (top === undefined || top[0]?.rank !== 0) return false
  const cards = new Set(top.map((group, i) => (group.names[0] === undefined ? `#${i}` : baseCardName(group.names[0]))))
  return cards.size > 1
}

/** THE "SAME CARD" TEST (2026-09-17 regression fix). `results.groups` is several SKUs
 *  whenever a search's matched cards span more than one SKU — and that shape means two very
 *  different things depending on what those SKUs ARE:
 *
 *   - several PRINTINGS of one card (`Mind Rune`: 3 SKUs, `names: ['Mind Rune']` on every one
 *     of them; `Vanguard Armory`: 2 SKUs, same story, differing only by condition) — the
 *     missing level this branch built the chooser for.
 *   - several DIFFERENT cards that merely share a `set_hint` (`ME01`: ~110 SKUs, each with its
 *     own name — Abra, Bayleef, Bewear, ... — because a set hint is a fact about the BOX, not
 *     the card) — the case that regressed: the chooser drew over a plain multi-card search and
 *     swallowed the walk the two `inventory.spec.ts` tests below depend on.
 *
 *  MEASURED against the real store (`do_search`, read-only) before choosing: every "same
 *  card" case above has every group's `names` identical once a trailing parenthetical variant
 *  suffix is stripped (`baseCardName`); every "different cards" case has a distinct base name
 *  per group, with one group (`Corphish`) even disagreeing WITHIN itself on spelling — which
 *  is a fact about that one SKU's own copies, not a reason to compare across groups by
 *  anything looser than exact base-name equality. So: several groups are the same card only
 *  when EVERY group has at least one name, and stripping the parenthetical from every name in
 *  every group leaves exactly one base name across the whole result. A group with no name at
 *  all (an unidentified card) never satisfies this — D22's free-text note case is not a
 *  "printing" of anything, and a query cannot equal a null name in the first place, so this
 *  never actually excludes a real match. */
function groupsAreSamePrinting(groups: readonly SearchGroup[]): boolean {
  if (groups.length < 2) return false
  let shared: string | null = null
  for (const group of groups) {
    if (group.names.length === 0) return false
    for (const name of group.names) {
      const base = baseCardName(name)
      if (base === '') return false
      if (shared === null) shared = base
      else if (base !== shared) return false
    }
  }
  return shared !== null
}

/** THE CARD A SEARCH GROUP IS, FOR THE "WHICH CARD?" PICK: its base name (`baseCardName`) off
 *  the first of its names that the query matched BY NAME. Null when none did: a group the
 *  server found by set hint, number or SKU alone (`TW01` finds Twin Alpha and Twin Beta
 *  through the box's set hint) is a fact about the box, not a card the person named, so it is
 *  never an option. A query token matching a name is enough; the other tokens may be a
 *  number or a set. */
function cardOfGroup(group: SearchGroup, tokens: readonly string[]): string | null {
  for (const name of group.names) {
    if (!tokens.some((token) => matchQuery(token, { text: [name] }))) continue
    const base = baseCardName(name)
    if (base !== '') return base
  }
  return null
}

/** THE ONE "EXACT NAME FIRST" TEST, for the printing chooser and the card pick: some name is
 *  the query, ignoring case and padding. A query that spells a whole name names the card the
 *  person meant, so that card sorts first. */
function namesAsked(names: readonly string[], query: string): boolean {
  const asked = query.trim().toLowerCase()
  return names.some((name) => name.trim().toLowerCase() === asked)
}

/** One distinct card a search matched by name, and the copies of it on hand. */
type CardChoice = { readonly card: string; readonly copies: number }

/** THE DISTINCT CARDS A SEARCH MATCHED BY NAME, in the pick's order: a card whose base name is
 *  the query comes first (`VariantChooser`'s own rule, exact name first), then the card with
 *  the most copies on hand; the server's order settles a tie. Two SKUs of one card
 *  (`Rengar, Unseen` and `Rengar, Unseen (Alternate Art)`) are one choice. */
function cardChoicesOf(groups: readonly SearchGroup[] | null, query: string): CardChoice[] {
  if (groups === null) return []
  const tokens = queryTokens(query)
  const byCard = new Map<string, { copies: number; asked: boolean }>()
  for (const group of groups) {
    const card = cardOfGroup(group, tokens)
    if (card === null) continue
    const seen = byCard.get(card) ?? { copies: 0, asked: false }
    byCard.set(card, { copies: seen.copies + group.on_hand, asked: seen.asked || namesAsked([card, ...group.names], query) })
  }
  return [...byCard.entries()]
    .map(([card, seen]) => ({ card, copies: seen.copies, asked: seen.asked }))
    .sort((a, b) => Number(b.asked) - Number(a.asked) || b.copies - a.copies)
    .map(({ card, copies }) => ({ card, copies }))
}

/** The "Which Card?" option that shows every card again. It holds a control character, so no
 *  card's name can equal it. */
const SHOW_ALL_CHOICE = '\u0000show-all'
const COPY_NOUN = { one: 'copy', many: 'copies' } as const

/** No listing records read yet. Not the same as "this store has listed nothing". */
const NO_LISTINGS: Readonly<Record<string, Listing>> = {}

/* Where a walk lands: the first card still on hand, so a box never opens on a departed record
 * while it holds a card to look at; the first row only when nothing is. */
function landingOf(rows: readonly Row[]): Row | undefined {
  return rows.find((row) => !hasDeparted(row.card)) ?? rows[0]
}

/* Where a SEARCH lands (D132 amended, the owner's rule): the first live row of the section
 * holding the most live rows — the place a hand can pull the most from. Ties go to the section
 * met first in walk order; with nothing live, `landingOf`'s answer.
 *
 * IT TAKES NO FREEZE, AND THAT IS A DELETION RATHER THAN AN OMISSION (`frozenRank.ts`). The
 * first build threaded one through here for symmetry with the rail and the copies list. It is
 * unreachable: this runs only when the query is FRESH, and a fresh query is exactly what
 * releases the freeze — so the argument could only ever be empty, and a mutation deleting it
 * left the whole suite green. A parameter no call can populate is a claim nothing can check. */
function landingInFullest(rows: readonly Row[]): Row | undefined {
  const counts = new Map<string, number>()
  const keyOf = (row: Row) => `${row.card.box}/${row.card.section ?? '?'}`
  const live = (row: Row) => !hasDeparted(row.card)
  for (const row of rows) {
    if (!live(row)) continue
    counts.set(keyOf(row), (counts.get(keyOf(row)) ?? 0) + 1)
  }
  let best: Row | undefined
  let most = 0
  for (const row of rows) {
    if (!live(row)) continue
    const n = counts.get(keyOf(row)) ?? 0
    if (n > most) {
      most = n
      best = row
    }
  }
  return best ?? landingOf(rows)
}

// ------------------------------------------------------------------ the walk, in sections

/* Which shelf a row is on: a box number, `pooled` for a card whose game says `located: false`
 * (a count, not a location), `unplaced` for the record whose box will not coerce. `deleted` is
 * no row's shelf: it holds the records of boxes that no longer exist (`DeletedBoxes.tsx`), which
 * are read apart from `rows` and so never reach `shelfOf`. */
type RowShelf = number | 'pooled' | 'unplaced'
type Shelf = RowShelf | 'deleted'

function shelfOf(row: Row): RowShelf {
  if (isPooled(row.card)) return 'pooled'
  const box = row.card.box
  if (typeof box !== 'number' || Number.isNaN(box)) return 'unplaced'
  return box
}

/* The same two facts `shelfOf`/`hasDeparted` read off a Row, read off a SearchCopy instead —
 * for the cross-box search ranking, which no longer has every box's Rows loaded to ask
 * (D192, item 2): the box being browsed fetches only its own cards, so a search that spans
 * boxes has to rank off the search's OWN result rather than off a store-wide `rows` array. */
function copyShelf(copy: SearchCopy): RowShelf {
  if (copy.place.located === false) return 'pooled'
  const box = copy.place.box
  return typeof box === 'number' && !Number.isNaN(box) ? box : 'unplaced'
}

function copyDeparted(copy: SearchCopy): boolean {
  return isDeparted(copy.place)
}

/* What a count of matches takes in, one rule for a box's row and the open box's line. A move's record of the old place
 * is no copy, so it is never a match. With In stock only on, a card that left is not counted either. */
function countedMatch(state: string, departed: boolean, hideSold: boolean): boolean {
  return state !== 'moved' && !(hideSold && departed)
}

/* RANK BEFORE PILE SIZE (the owner, 2026-09-27, over "hand hammer" surfacing Jayce, Hammer in
 * Hand first while Hand Hammer sat in stock unseen): `activeGroups` already arrives sorted by
 * `SearchGroup.rank` (`do_search`'s own sort, F8) — several printings of one card share a
 * tier because they share a rank, and an unrelated card only lands beside them by matching
 * the query exactly as well. Consecutive equal ranks are one tier, so a single pass over the
 * already-sorted array finds every boundary. */
function tiersOf(groups: readonly SearchGroup[]): SearchGroup[][] {
  const tiers: SearchGroup[][] = []
  let i = 0
  while (i < groups.length) {
    const rank = groups[i]?.rank
    let j = i + 1
    while (j < groups.length && groups[j]?.rank === rank) j++
    tiers.push(groups.slice(i, j))
    i = j
  }
  return tiers
}

/* Does any copy in this tier still count as live? The same predicate every other reader of
 * `frozen` asks (`frozenRank.ts`, D181), so a sale mid-search cannot re-rank this tier's
 * pile any more than it can any other reader's. */
function tierHasLive(tier: readonly SearchGroup[], frozen: FrozenRank): boolean {
  return tier.some((group) => group.copies.some((copy) => ranksAsLive(copy.key, copyDeparted(copy), frozen)))
}

/* A SHELF BY ITS NAME (D259): the owner ruled the box number an index the
 * store keeps, never a label. Every box carries a stored name since the backfill, so `Box <n>`
 * is only the fallback for a registry the screen has not read yet, and it is the same string
 * the backfill stores for that box. */
function shelfLabel(shelf: Shelf, name?: string | null): string {
  if (shelf === 'pooled') return 'Pooled'
  if (shelf === 'unplaced') return 'No box'
  if (shelf === 'deleted') return 'Deleted boxes'
  return boxTitle(name, shelf)
}

/* What a 36px tile can say about a box (D132): the first word of its name, at most four
 * characters — `WB1` — and the number only where there is no name to shorten. */
function miniLabel(name: string | null, box: number): string {
  const word = name?.trim().split(/\s+/)[0] ?? ''
  return word === '' ? String(box) : word.slice(0, 4)
}

/* Every shelf the current walk touches, boxes first, plus every box the registry knows when
 * nothing is being searched for — an empty box is the only state from which it can be renamed,
 * sealed or deleted. */
function shelvesOf(
  rows: Row[],
  registry: readonly number[] = [],
  order: (a: number, b: number) => number = (a, b) => a - b,
): Shelf[] {
  const boxes: number[] = []
  let pooled = false
  let unplaced = false
  for (const row of rows) {
    const shelf = shelfOf(row)
    if (shelf === 'pooled') pooled = true
    else if (shelf === 'unplaced') unplaced = true
    else if (!boxes.includes(shelf)) boxes.push(shelf)
  }
  for (const box of registry) if (!boxes.includes(box)) boxes.push(box)
  boxes.sort(order)
  const out: Shelf[] = [...boxes]
  if (pooled) out.push('pooled')
  if (unplaced) out.push('unplaced')
  return out
}

// -------------------------------------------------------------------- D213's game/set/rarity filter

const NO_CELLS: readonly FacetCell[] = []

const FACET_KEYS = ['game', 'set', 'rarity'] as const
type FacetKey = (typeof FACET_KEYS)[number]

/* THE UNCLASSIFIED BUCKET, AS A PICK: the URL's blank value (`?set=`), the same spelling the
 * wire uses for "no claim". Blank and null both mean no claim, the fold `_card_facets` and
 * `_card_matches_filters` apply on the server, so a card and a cell compare the same way. */
const UNCLASSIFIED = ''

const FACET_WORDS: Readonly<Record<FacetKey, { readonly label: string; readonly none: string }>> = {
  game: { label: 'Game', none: 'No game recorded' },
  set: { label: 'Set', none: 'No set on file' },
  rarity: { label: 'Rarity', none: 'No rarity on file' },
}

function cellValue(cell: FacetCell, key: string): string {
  const raw = key === 'game' ? cell.game : key === 'set' ? cell.set : cell.rarity
  return raw ? raw : UNCLASSIFIED
}

function cardFacetValue(card: Pick<InventoryCard, 'game' | 'set_name' | 'rarity'>, key: FacetKey): string {
  const raw = key === 'game' ? card.game : key === 'set' ? card.set_name : card.rarity
  return raw ? raw : UNCLASSIFIED
}

/* The three facets, each offering every value the store holds: one flat list per facet, never
 * scoped to a game first. Real values alphabetically, the unclassified bucket last. */
function facetsOf(cells: readonly FacetCell[]): FilterFacet[] {
  return FACET_KEYS.map((key) => {
    const values = new Set<string>()
    for (const cell of cells) values.add(cellValue(cell, key))
    const sorted = [...values].sort((a, b) => (a === UNCLASSIFIED ? 1 : b === UNCLASSIFIED ? -1 : a.localeCompare(b)))
    return {
      key,
      label: FACET_WORDS[key].label,
      options: sorted.map((value) => ({
        value,
        label: value === UNCLASSIFIED ? FACET_WORDS[key].none : key === 'game' ? gameLabel(value) : value,
      })),
    }
  })
}

/* Does this card pass every facet with a pick? Several picks in one facet are OR, the facets
 * are AND (`kit/facets.ts`'s rule). */
function passesFacets(card: Pick<InventoryCard, 'game' | 'set_name' | 'rarity'>, value: FilterValue): boolean {
  for (const key of FACET_KEYS) {
    const picked = value[key]
    if (picked !== undefined && picked.length > 0 && !picked.includes(cardFacetValue(card, key))) return false
  }
  return true
}

/* The same test for a search group, which carries the game, set and rarity its copies agree on. */
function groupPasses(group: SearchGroup, value: FilterValue): boolean {
  return passesFacets({ game: group.game ?? null, set_name: group.set, rarity: group.rarity }, value)
}

/* Which stretch of one shelf's walk a row belongs to, worded as its header will say it.
 * Composed from the server's own decorations — no position arithmetic here beyond
 * `sectionCountOf`'s own (`position.ts`), which this shares with `sectionDepthOf`. */
function sectionTitleOf(row: Row): SectionTitleParts {
  if (isPooled(row.card)) {
    return { head: `Pooled: ${row.card.place?.game_display ?? row.card.game ?? 'cards'}`, count: null }
  }
  if (row.card.section === undefined) return { head: 'No position label', count: null }

  /* THE SECTION'S NAME RIDES ITS NUMBER (D132): `Section 6: Rares`. Off the place block, where
     the server joined it at read time, so a rename reaches every header at once. D218: the
     separator is punctuation in a real sentence, never a typed middle dot. */
  const named = row.card.place?.section_name
    ? `Section ${row.card.section}: ${row.card.place.section_name}`
    : `Section ${row.card.section}`

  /* THE HEADER STATES THE SECTION'S OWN COUNT, NEVER THE BOX-WIDE SPAN. `section_start`/
     `section_end` count across the whole BOX (D58's units, but the box's own numbering) —
     drawing them here as `#54–#93` put a box-wide range over a row reading `#37`, the number
     WITHIN THE SECTION (`row.card.card`, `pipeline/join.py:Position.card`). Two rulers on one
     screen, one scale up from the bug D092 already named for the position bar. `sectionCountOf`
     answers in the section's own scale, honestly on a growing section too — no "so far" (owner's
     ruling, 2026-09-19, see `sectionDepthOf`'s comment) — so the fold below has one number
     rather than a range with nothing to check it against. */
  return { head: named, count: sectionCountWords(row.card.place ? sectionCountOf(row.card.place) : null) }
}

type Section = { key: string; title: string; parts: SectionTitleParts; first: Row; rows: Row[] }

function sectionKeyOf(row: Row, title: string): string {
  const box = row.card.box
  const section = row.card.section
  return typeof box === 'number' && typeof section === 'number'
    ? `section @ ${box}/${section}`
    : `section @ ${title}`
}

/* Run-length over the walk, so whatever order the rows arrive in survives exactly. Keyed by
 * the BOX AND SECTION NUMBER rather than by the title or by the first row, so a fold survives
 * the re-read after a sale — which changes the title's card range but not which section this
 * is — and survives the sold rows being folded away or shown again (D132), which changes which
 * row comes first in a section whose first card has left. A section with no number (pooled,
 * unlabelled) keys on its title, which is all it has. */
function sectionsOf(rows: Row[]): Section[] {
  const out: Section[] = []
  for (const row of rows) {
    const open = out[out.length - 1]
    const parts = sectionTitleOf(row)
    const title = sectionTitleText(parts)
    if (open !== undefined && open.title === title) open.rows.push(row)
    else out.push({ key: sectionKeyOf(row, title), title, parts, first: row, rows: [row] })
  }
  /* A DEPARTED ROW STAYS WHERE IT SAT (UX-189, the owner's "nothing jumps"). D132 sank departed
     rows under the live ones in their section while Hide sold was off, so the list drew a sold
     card at the section's foot while the arrow keys still stepped onto it in box order: the
     highlight jumped to the foot and back. One order now, the box's own, for the list and the
     keys alike. The row's own mark says it left. */
  return out
}

/* What a row's left cell says: the slot alone under a section header, read off the server's
 * `card` decoration; the fallbacks for a departed, pooled or unlabelled record. */
function rowSlot(row: Row): string {
  if (row.card.card !== undefined) return `#${row.card.card}`
  if (hasDeparted(row.card)) return departedSlot(row.card)
  const label = positionLabel(row.card)
  if (label !== null) return label
  return isPooled(row.card) ? pooledText(row.card, row.key) : PLACE_UNKNOWN
}

/** WHAT A DEPARTED ROW'S SLOT SAYS (the owner's ruling, 2026-09-23,
 *  D259): the server's departed label carries the number of the place
 *  it left, and the row's own mark (`.is-departed`, struck through by the stylesheet) says it
 *  left, never a word or the store key. A label from before the ruling names no card, so the
 *  store key is the fallback.
 *
 *  A FUNCTION OF ITS OWN (S5), SO THE GHOST BELOW CAN ASK IT TOO. It used to reserve the store
 *  key unconditionally, on the premise that a sale rewrites `#1` into that wider spelling —
 *  true before this ruling, false since: a departed row keeps its own number's width
 *  unchanged. Reserving the store key regardless left the ghost wider than the slot ever
 *  draws once a box's card numbers reach two digits, and every name after it sat those pixels
 *  too far right. */
function departedSlot(card: InventoryCard): string {
  const was = placePartsOf(positionLabel(card))?.card ?? null
  return was === null ? departedKey(card) : `#${was}`
}

/** `join.departed_label`'s store key, in the server's spelling (`B3 #96`, D68).
 *
 *  THE SPELLING ITSELF MOVED TO `storeKey.ts` IN D92's SWEEP, beside the regex that reads it back
 *  off a label. It was composed here and, independently, on the capture screen — two ideas of
 *  what a key looks like on screen, one respelling away from disagreeing. The argument for a key
 *  wearing the bare sigil at all is in that module. */
function departedKey(card: InventoryCard): string {
  return storeKeyText(card.box, card.index)
}

function hasDeparted(card: InventoryCard): boolean {
  return isDeparted(card.place)
}

/** The store has no earlier state to put a sold or retired card back to, so the reversal is refused for good. */
function isOriginUnknown(code: string): boolean {
  return code === 'sold_origin_unknown' || code === 'retired_origin_unknown'
}

/* `nameOf` moved to `CardHero.tsx` (imported above), for the reason its own header gives. */

// -------------------------------------------------------------- stepping through the list

/* Left and Right move the selection one card. A held key repeats and the ends stop. */
const STEPS = [
  { key: 'ArrowLeft', label: '←', delta: -1 },
  { key: 'ArrowRight', label: '→', delta: 1 },
] as const

/* The deep keys, list-scoped: PageUp/PageDown move by section boundary, Home/End to the ends
 * of the current filter. */
const SECTION_KEYS = [
  { key: 'PageUp', label: 'PgUp', delta: -1 },
  { key: 'PageDown', label: 'PgDn', delta: 1 },
] as const

const EDGE_KEYS = [
  { key: 'Home', label: 'Home', last: false },
  { key: 'End', label: 'End', last: true },
] as const

/* Is the person typing? A checkbox takes no text, so a focused one must not kill the arrows. */
function isTyping(target: EventTarget | null): boolean {
  if (target instanceof HTMLInputElement && target.type === 'checkbox') return false
  return isEditableTarget(target)
}

/** What the screen above hands down, and what it gets back. */
type BoxBrowseProps = {
  /** Rendered beside the photograph, for the selected card: its location, its copies and its
   *  writes. Given as a node because the caller already knows which card is selected. */
  detail?: ReactNode

  /** The one primary action for the selected copy, drawn in the phone's sticky action bar. */
  actionBar?: ReactNode

  /** The band's figures for the selected card (`CardHero.tsx:HeroFigures`), built by the screen
   *  that holds the card's search group. Null draws the identity alone. */
  figures?: HeroFigures | null
  figuresPending?: boolean
  /** The search answered with no group: the figures slot holds its place and says so. */
  figuresEmpty?: boolean
  figuresNote?: ReactNode

  /** Where the selected moved record's card is now, read by the screen above. The photo pane says it and leads there. */
  movedWhere?: MovedWhere | null

  /** Which card the walk is pointing at, reported on every change and `null` when the filter
   *  leaves nothing to point at. */
  onSelect?: (row: Row | null) => void

  /** The box registry, as this component's own `GET /boxes` answered it. */
  onBoxes?: (records: readonly BoxRecord[]) => void

  /** The cards a Move from the box sheet took. */
  onCardsMoved?: (taken: readonly MovedCard[]) => void

  /** A Move from the box sheet refused because a ticked card was sold, retired or moved. `from` is the place the card
   *  was drawn at, or null where none is on screen. `box` names the box the Move was pressed on. */
  onCardLeft?: (left: LeftCard, picked: number, from: string | null, box: string) => void

  /** A press on a row of the walk list, so the screen can bring that card's own copy row into view. */
  onRowPress?: (key: string) => void

  /** Every SKU's listing record, as this component's own `GET /inventory` answered it. Handed
   *  up so the screen above can put a reading age beside the live count it draws — the same
   *  map this component reads for the card facts and hands to the box sheet. */
  onListings?: (listings: Readonly<Record<string, Listing>>) => void

  /** Bumped by the caller after it writes a card, to force the same re-read the Reload does. */
  reloadToken?: number

  /** Walk to one card, by store key. `at` is the request; a request already answered is
   *  ignored. `box` (D192, item 2) is the target's box, when known — `rows` is
   *  box-scoped now, so a jump to another box can no longer discover it by scanning `rows`
   *  for the key the way it used to when `rows` held the whole store. Null for a pooled
   *  card, which has no box to switch to. */
  goTo?: WalkTo | null

  /** A name the screen above asks this walk to search for. `at` tells one ask from the next. */
  searchAsked?: { readonly text: string; readonly at: number } | null

  /** FOLD DEPARTED ROWS AWAY (D132). The state is the route's, because the same answer reaches
   *  the copies list beside this walk; this component draws the control and applies it. Hidden,
   *  a sold or retired row is not in the walk — except the row the walk is standing on, which
   *  keeps its receipt (D119). Shown, departed rows sink under the live ones in each section. */
  hideSold?: boolean
  onHideSold?: () => void

  /** THE COPIES THAT LEFT SINCE THIS ORDER WAS TAKEN (`frozenRank.ts`). The rail's rank, the
   *  landing and the fold all read it, so a sale moves no box tile and drops no walk row. The
   *  state is the route's, exactly as `hideSold` is, because one press makes this walk AND the
   *  copies list beside it stale. */
  frozen?: FrozenRank

  /** A NEW ANSWER IS A NEW ORDER. Called when the searchbox's text changes, so the route can
   *  let the old order go: nothing has been worked down under a query that was just typed, and
   *  a `2 copies stale` chip over a fresh answer would be counting the previous search's cards. */
  onQuery?: (query: string) => void

  /** What the open orders still owe, by SKU: a walk row for an owed card names who waits. */
  wanted?: ReadonlyMap<string, CopyClaim>
}

/* Bring a row into view without moving the page: each scrollable ancestor from the row up to
 * `boundary` inclusive is adjusted, and nothing above it — so the document scroller is out of
 * reach by construction. */
const FOCUS = { preventScroll: true } as const

type Bring = 'start' | 'nearest'

export function scrollWithin(target: HTMLElement, boundary: HTMLElement | null, mode: Bring): void {
  let node: HTMLElement | null = target.parentElement
  let next: Bring = mode
  while (node !== null) {
    if (node === document.body || node === document.documentElement) return
    if (node.scrollHeight > node.clientHeight) {
      bringInto(target, node, next)
      next = 'nearest'
    }
    if (node === boundary) return
    node = node.parentElement
  }
}

function bringInto(target: HTMLElement, scroller: HTMLElement, mode: Bring): void {
  const style = window.getComputedStyle(target)
  const rect = target.getBoundingClientRect()
  const box = scroller.getBoundingClientRect()
  const top = rect.top - (parseFloat(style.scrollMarginTop) || 0)
  const bottom = rect.bottom + (parseFloat(style.scrollMarginBottom) || 0)
  /* THE PART OF THE SCROLLER A PERSON CAN SEE, not the whole of it (UX-227). The rail is sticky
     and taller than the window below the page head until the page scrolls, so its list runs
     past the bottom of the window. A row brought to the list's own foot was still out of view. */
  const edge = Math.max(box.top + scroller.clientTop, 0)
  const foot = Math.min(box.top + scroller.clientTop + scroller.clientHeight, window.innerHeight)

  if (mode === 'start' || top < edge) {
    scroller.scrollTop += top - edge
    return
  }
  if (bottom > foot) scroller.scrollTop += bottom - foot
}

/* A pooled card — a count, not a location (D24). */
function isPooled(card: InventoryCard): boolean {
  return card.place?.located === false
}

function pooledText(card: InventoryCard, key: string): string {
  return `${card.place?.game_display ?? card.game ?? 'pooled'}, pooled, ${key}`
}

/* `nameOf`, `numberCell`, `titleCase`, `claimList`, `gameLabel`, `gameWord`, `MarketRead`,
 * `marketTable` and `factGroupsOf`/`CardDetailsSection` moved to `CardHero.tsx` so `#/orders`'
 * walk pane can share them (`docs/specs/order-walk-plan.md` §13).
 *
 * LANE A2a MOVES THE HERO HEAD AND THE CARD PANE FRAME TOO: the `<div className="browse-hero-
 * head">`/`<section className="browse-card">` this file used to draw inline are now
 * `CardHero.tsx`'s own `CardHeroHead`/`CardPane`, called below with the same values this file
 * always held (`game`, `selectedLabel`, `searchGroups`, `open`, `panelDetail`, ...). The
 * RENDERED OUTPUT IS UNCHANGED — `app/tests/inventory.spec.ts` is what proves that — only the
 * JSX that builds it moved house, so `#/orders` can build the same pane later without forking
 * it (the orders-a plan's "component reuse map"). */

/** The open question about one position, or null — the entry and which queue it is in. */
function openQuestion(
  snapshot: QueueSnapshot | null,
  row: Row,
): { entry: QueueEntryWire; queue: 'review' | 'parked' } | null {
  if (snapshot === null) return null
  const mine = (entry: QueueEntryWire) =>
    entry.box === row.card.box && entry.index === row.card.index
  const inReview = snapshot.review.find(mine)
  if (inReview !== undefined) return { entry: inReview, queue: 'review' }
  const inParked = snapshot.parked.find(mine)
  return inParked === undefined ? null : { entry: inParked, queue: 'parked' }
}

/** The day the card has waited since, the one Review says. */
function waitingFor(firstSeen: string): string {
  return toDate(firstSeen) === null ? 'unknown age' : `Since ${sinceText(firstSeen)}`
}

/** The box named on the hash — `#/inventory?box=3`, the way the home screen links here. */
function boxParam(): number | null {
  const hash = window.location.hash
  const at = hash.indexOf('?')
  if (at === -1) return null
  const value = new URLSearchParams(hash.slice(at + 1)).get('box')
  if (value === null) return null
  const n = Number.parseInt(value, 10)
  return Number.isInteger(n) && n > 0 ? n : null
}

/** The card named on the hash, by its stable name (D172): `#/inventory?box=3&card=<cid>`, the
 *  way Review's place pill links here (LOC-12: a place link opens that card, not the box's
 *  first). Null when the hash names none. */
function cardParam(): string | null {
  const hash = window.location.hash
  const at = hash.indexOf('?')
  if (at === -1) return null
  const value = new URLSearchParams(hash.slice(at + 1)).get('card')
  return value === null || value.trim() === '' ? null : value.trim()
}

/** `#/inventory?q=<text>` — a store-wide search text, seeded once (D293: the set
 *  view's own tap, for a card whose `box` will not coerce, and so cannot be aimed at a
 *  row the way `card=<cid>` aims one — see `cardParam` above). `q` is D285's own key for
 *  a screen's search text (`kit/viewState.ts`'s comment), so a link built this way reads
 *  the same as if the operator had typed it. */
function qParam(): string | null {
  const hash = window.location.hash
  const at = hash.indexOf('?')
  if (at === -1) return null
  const value = new URLSearchParams(hash.slice(at + 1)).get('q')
  return value === null || value.trim() === '' ? null : value.trim()
}

/** `#/inventory?q=<text>&pick=<card>` — the card chosen from "Which Card?" for that text,
 *  seeded once beside `q` (`qParam`). It names a card by its base name. */
function pickParam(): string | null {
  const hash = window.location.hash
  const at = hash.indexOf('?')
  if (at === -1) return null
  const value = new URLSearchParams(hash.slice(at + 1)).get('pick')
  return value === null || value.trim() === '' ? null : value.trim()
}

function useMediaQuery(query: string): boolean {
  const [matches, setMatches] = useState(() => window.matchMedia(query).matches)
  useEffect(() => {
    const mql = window.matchMedia(query)
    const onChange = () => setMatches(mql.matches)
    mql.addEventListener('change', onChange)
    setMatches(mql.matches)
    return () => mql.removeEventListener('change', onChange)
  }, [query])
  return matches
}

/** THE MISSING NAME -> VARIANT LEVEL: one row per SKU a name search answers with, when there
 *  is more than one. Before this, a name matching five printings dumped every copy of all
 *  five into one undifferentiated walk, and the only way to a sibling was clicking rows until
 *  one happened to belong to a different SKU (`app/src/Inventory.tsx`'s `CopiesPanel` then
 *  asks for that ROW's own SKU, so the walk anchors there and the other four stop being
 *  fetched at all). This is what stands between the search and that walk instead.
 *
 *  A LIST, NOT A GRID — legible whatever the count, and the count runs high: measured on the
 *  owner's own store, one name reaches 15 rows (three sets by five conditions). A grid needs
 *  a second axis to wrap a name into and a phone at 390px has none to spare; a list only ever
 *  grows taller, and the panel around it already scrolls.
 *
 *  `sku` KEYS THE ROW WHEN THERE IS ONE; THE UNIDENTIFIED BAG (`sku: null`) TAKES ITS OWN
 *  INDEX-KEYED ROW AND IS NEVER LEFT OUT — a card the pipeline could not name is exactly the
 *  card an operator searches for, and the hard rule against dropping one silently reaches
 *  this list too. */
function VariantChooser({
  groups,
  query,
  focusOnMount,
  current,
  onClose,
  onPick,
}: {
  groups: readonly SearchGroup[]
  query: string
  focusOnMount: boolean
  /** The printing that stood when the chooser was opened over a card, marked in the list. */
  current: number | null
  /** Back to that card, the search kept. Null where the chooser replaced no card. */
  onClose: (() => void) | null
  onPick: (index: number) => void
}) {
  useScreenKeys((event) => {
    if (event.key !== 'Escape' || onClose === null) return
    event.preventDefault()
    onClose()
  })

  /* EXACT NAME FIRST (owner's ruling), the server's own order after that. `index` stays the
     position in `groups`, which is what `onPick` and `chosenVariant` mean. */
  const listed = groups
    .map((group, index) => ({ group, index }))
    .sort((a, b) => Number(namesAsked(b.group.names, query)) - Number(namesAsked(a.group.names, query)))
  const boxRef = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (focusOnMount) boxRef.current?.focus()
  }, [focusOnMount])

  /* RARITY DRAWN ONLY WHERE THE PRINTINGS ON SCREEN ACTUALLY DIFFER IN IT. The Runes all
     read `Showcase`, and a word every tile repeats is not what tells two tiles apart — it
     is `number_display`/set/condition doing that work, exactly as they already do below.
     Two real SKUs can still be separated by rarity alone (a promo stamp on an otherwise
     identical row), and this is what puts the word back the moment that happens. */
  const rarities = new Set(groups.map((group) => group.rarity).filter((r): r is string => !!r))
  const showRarity = rarities.size > 1

  return (
    <div className="browse-variants" ref={boxRef} tabIndex={-1}>
      <div className="browse-variants-head">
        <p className="browse-variants-lede">{groups.length} {groupsAreSamePrinting(groups) ? 'printings match.' : 'matches.'}</p>
        {onClose === null ? null : <IconButton size="sm" icon="x" label="Close" onClick={onClose} />}
      </div>
      <ul className="browse-variants-list" role="list">
        {listed.map(({ group, index }) => {
          const photoCopy = group.copies.find((copy) => copy.has_photo)
          const name = group.names[0] ?? 'Not Identified Yet'
          // THE CATALOGUE'S OWN SET FIRST, `set_hint` ONLY WHEN THERE IS NO OTHER ANSWER
          // (D213) — the fallback D65
          // already established for the case no export has ever priced this game.
          const subParts = [
            group.number_display,
            group.game ? gameLabel(group.game) : null,
            group.set ?? group.set_hint,
            group.condition,
            showRarity ? group.rarity : null,
          ].filter((part): part is string => typeof part === 'string' && part !== '')
          return (
            <li key={group.sku ?? `unidentified-${index}`}>
              <button
                type="button"
                className={index === current ? 'browse-variant-tile bn-here' : 'browse-variant-tile'}
                aria-current={index === current ? 'true' : undefined}
                onClick={() => onPick(index)}
              >
                <span className="browse-variant-photo" aria-hidden="true">
                  {photoCopy === undefined || photoUrl(photoCopy.place.box, photoCopy.place.index, photoCopy) === null ? (
                    <Icon name="image" size={18} />
                  ) : (
                    <img loading="lazy" src={previewUrl(photoCopy.place.box, photoCopy.place.index, photoCopy, null, 480) ?? undefined} alt="" />
                  )}
                </span>
                <span className="browse-variant-text">
                  <span className={name === 'Not Identified Yet' ? 'browse-variant-name is-unnamed' : 'browse-variant-name'}>
                    {name}
                  </span>
                  {subParts.length === 0 ? null : (
                    <span className="browse-variant-sub bn-dotline">
                      {subParts.map((part, partIndex) => (
                        <span key={partIndex}>
                          {part}
                          {partIndex < subParts.length - 1 ? ' ' : ''}
                        </span>
                      ))}
                    </span>
                  )}
                </span>
                <span className="browse-variant-count">
                  {count(group.on_hand, 'copy', 'copies')}
                </span>
              </button>
            </li>
          )
        })}
      </ul>
    </div>
  )
}

const rosterOf = (summary: BoxSummary) => (Array.isArray(summary.boxes) ? summary.boxes : [])
const cellsOf = (summary: BoxSummary) => (Array.isArray(summary.facet_cells) ? summary.facet_cells : NO_CELLS)

export function BoxBrowse({
  detail,
  figures,
  figuresPending,
  figuresEmpty,
  figuresNote,
  movedWhere = null,
  actionBar,
  onSelect,
  onBoxes,
  onListings,
  onCardsMoved,
  onCardLeft,
  onRowPress,
  goTo,
  searchAsked,
  reloadToken = 0,
  hideSold = false,
  onHideSold,
  frozen = RANK_IS_CURRENT,
  onQuery,
  wanted: owed,
}: BoxBrowseProps) {
  const [rows, setRows] = useState<Row[] | null>(null)
  /** Which shelf `rows` currently answers for (D192, item 2).
   *
   *  STATE RATHER THAN A REF SINCE 2026-09-19, and the reason is the whole of this file's
   *  half of the copies-panel blanking defect. It was a ref because only the cross-box jump
   *  effect read it, and an effect reads a ref at the right moment by construction. The
   *  RENDER needs the same fact now — `selectedRow` below must tell "the walk has no row"
   *  from "the box the walk just moved to has not answered yet", and only this says which.
   *  It is written in the same batch as `setRows`, so the two can never disagree in a
   *  committed render. */
  const [rowsShelf, setRowsShelf] = useState<number | null>(null)
  /** The rows on hand when this box was opened (FLT-22, "nothing jumps"). Taken once per box
   *  load: a write re-reads the same box and keeps it, and a new box, a reload or a new visit
   *  takes it again. A row that leaves while the box is open stays drawn until then. */
  const [enteredLive, setEnteredLive] = useState<{ readonly shelf: number; readonly keys: ReadonlySet<string> } | null>(null)
  const [failure, setFailure] = useState<Failure | null>(null)
  const [selected, setSelected] = useState<string | null>(null)

  /* Which shelf the walk is of, or null before the first read has said which shelves exist. */
  const [shelf, setShelf] = useState<Shelf | null>(null)

  /* The mass-select, by store key. Not persisted; cleared when the box changes. */

  /* Which sections are open, by section key. Per-box for free: a section key names a box. */
  const [opened, setOpened] = useState<readonly string[]>([])

  const [boxRecords, setBoxRecords] = useState<readonly BoxRecord[]>([])
  /** THE STORE'S TOTAL CARD COUNT (D192, item 2) — off `GET /boxes`'s own per-box
   *  `cards` figure, summed, rather than off `rows.length`. `rows` is box-scoped now: before
   *  this item it held every card in the store and `rows.length` WAS the store's total by
   *  construction, which is what both the header's "N cards" census and the "no cards
   *  captured yet" empty state below were built against. Landing on an empty box (a
   *  never-captured one, or one a search or the recency rule picked with nothing in it) made
   *  `rows.length === 0` true for a store that plainly has cards elsewhere — the whole-store
   *  empty state and a "0 cards" census on a four-box store, both real regressions caught
   *  by this item's own browser suite rather than by any server-side guard. `GET /boxes`
   *  (`do_boxes`) is unaffected by this item — it stays on the `unscoped walk` allowlist as
   *  cheap, one indexed column — so this is free. */
  const storeCards = useMemo(
    () => boxRecords.reduce((sum, record) => sum + record.cards, 0),
    [boxRecords],
  )
  /* Whether the registry has been read. `boxRecords` cannot answer this itself — `[]` is both "not yet" and "no
     boxes" — and the shelf effect needs to tell those apart to know whether a box the hash asked for is genuinely
     absent or merely not here yet. A failed read is no answer: it leaves this false and sets `boxesFailure`. */
  const [boxesAnswered, setBoxesAnswered] = useState(false)
  const [boxesFailure, setBoxesFailure] = useState<Failure | null>(null)
  const [boxesBusy, setBoxesBusy] = useState(false)
  /* THE BOXES WERE NEVER READ: a failed read is not an empty store. */
  const unread = boxesAnswered ? null : boxesFailure
  /* The screen has been drawn with no box to walk, so a later box read leaves it drawn. */
  const [drawnNoBox, setDrawnNoBox] = useState(false)
  /* WHEN THIS BROWSER LAST OPENED EACH BOX (D132) — the rail's first sort key. READ ONCE, ON
     ARRIVAL, AND NEVER RE-READ HERE (UX-215, the owner's "nothing jumps"). A press writes the
     device's map (`touchBox`), and the rail takes the new order on the next visit. Re-sorting on
     the press moved the pressed box to the top, and the row under the pointer became another
     box. */
  const [recency] = useState<ReadonlyMap<number, string>>(() => storedBoxRecency())
  /* THE RAIL'S OWN SORT (the ruling of 2026-09-24: the value list is D277's own screen no
   * longer — it is an Inventory sort, through the same `SortControl` every other sorted list
   * in the kit uses). `recent` is the resting order above and needs no fetch; `value` reads
   * `GET /pipeline/value`'s aggregates, fetched lazily the first time it is picked and kept —
   * a box's own dollar total does not move under a sale the way `on_hand` does, so nothing
   * here re-fetches on a write the way `boxRecords` does. */
  const [sort, setSort] = useState<SortValue<'recent' | 'value'>>({ key: 'recent', dir: 'desc' })
  const [valueByBox, setValueByBox] = useState<ReadonlyMap<number, number> | null>(null)
  /* A read that failed is said above the boxes, which fall back to box order. A read still out, or failed, is
     never "no reading": that says the box has no price. */
  const [valueFailure, setValueFailure] = useState<Failure | null>(null)
  const [valueAsked, setValueAsked] = useState(0)
  const [valueBusy, setValueBusy] = useState(false)
  useEffect(() => {
    if (sort.key !== 'value' || valueByBox !== null) return
    let live = true
    getValueAggregates()
      .then((aggregates) => {
        if (!live) return
        setValueByBox(new Map(aggregates.boxes.map((box) => [box.box, Number(box.total)])))
        setValueFailure(null)
        setValueBusy(false)
      })
      .catch((err: unknown) => {
        if (!live) return
        setValueFailure(describeFailure(err))
        setValueBusy(false)
      })
    return () => {
      live = false
    }
  }, [sort.key, valueByBox, valueAsked])
  /* Every SKU's listing record, off the same read as the cards. Read for `at` — how old the
     live figures are — and never for a second copy of the counts. */
  const [listings, setListings] = useState<Readonly<Record<string, Listing>>>(NO_LISTINGS)
  /* The key whose photo 404'd, not a boolean. */
  const [photoAbsent, setPhotoAbsent] = useState<string | null>(null)
  /* The open questions, read once for the whole screen. Fails silent. */
  const [queued, setQueued] = useState<QueueSnapshot | null>(null)
  /* The market prices, one run's table at a time and cached by run name. */
  const [priced, setPriced] = useState<Record<string, MarketRead>>({})
  /* The band's Try Again presses, so Details reads the run again with the band. */
  const [marketRetries, setMarketRetries] = useState(0)
  const [reloads, setReloads] = useState(0)
  /* Each re-shot card's NEW capture id, by row key — the cache nonce the photo appends. */
  const [reshot, setReshot] = useState<Record<string, string>>({})
  const [reshootBusy, setReshootBusy] = useState<string | null>(null)
  const [reshootFailure, setReshootFailure] = useState<{ key: string; failure: Failure } | null>(
    null,
  )
  const listRef = useRef<HTMLUListElement | null>(null)
  /* `RailFrame` owns the rest-top measure (lane A2b); this is the mounted node it hands back,
     used here only to scroll the selected row into view within it. */
  const mapRef = useRef<HTMLDivElement | null>(null)
  const boxesRef = useRef<HTMLDivElement | null>(null)
  /** N3: set by `selectShelf` alone, right before `setShelf`, so the rail's own scroll-into-view
   *  effect below skips exactly one run — the one a direct press on a row already caused to be
   *  on screen. Every other `setShelf` caller (a walk-to, a deep link) leaves it unset, because
   *  those targets may genuinely be off screen and still need bringing into view. */
  const skipRailScroll = useRef(false)
  const jumpRef = useRef<string | null>(null)
  const [jump, setJump] = useState<string | null>(null)
  const askedAt = useRef<number | null>(null)
  /* The box the hash asked for, honoured once on the first read. */
  const wanted = useRef<number | null>(boxParam())

  /* Layout state: the phone's rail sheet, the desktop rail's collapse, the box sheet, the
     photo lightbox, the details disclosure. */
  const phone = useMediaQuery('(max-width: 639px)')
  const [railOpen, setRailOpen] = useState(false)
  const [railCollapsed, setRailCollapsed] = useState(false)
  /* The box the Manage sheet was opened on (`heldAs`), null while it is shut. The sheet is that box's alone. */
  const [managing, setManaging] = useState<string | null>(null)
  /* The Manage sheet as a refused press read it (`box_changed`): it stays drawn so until Show It Again, though the
     screen reads the boxes again, and even where the box is gone. */
  const [heldManage, setHeldManage] = useState<{ readonly record: BoxRecord; readonly cards: PickGroup[] } | null>(null)
  const [zoomed, setZoomed] = useState(false)

  /* The search is the server's matcher filtering this screen's own list: the answer is read
   * for its copy KEYS and nothing else. No autoFocus: this screen is opened to WALK. */
  const { query, setQuery, results, loading, failure: searchFailure, reload: reloadSearch, reread: rereadSearch, rebase: rebaseSearch } = useSearch()
  useChangedElsewhere(rereadSearch)
  /* EVERY WRITE'S RE-READ (`afterWrite`, D73): a card write made here, in the box sheet or on the screen above re-reads
     this walk, its pricing and its box counts, whatever the write came to. A SALE re-reads less, to keep the request
     budget: the screen above bumps `reloadToken` for it, which re-reads this box, the box counts, the review queues
     and the orders, and this counter stays put, so the buried boxes and the price tables stay as read. Any other write
     bumps it and re-asks this screen's own search too, so the box rail's counts follow a move or a retire. A sale does
     not redraw the search: it reads the answer only as the return read's baseline (`useSearch`'s `rebase`). */
  useRereadOnWrite(async (kind) => {
    if (kind === 'sale') return rebaseSearch()
    setReloads((n) => n + 1)
    reloadSearch()
  })
  const searching = query.trim() !== ''

  /* D213's game/set/rarity filter, independent of the search above and ANDed with it.
   * THE FACETS WORK IN ANY ORDER (FLT-09, the owner: "I hate how on the inventory screen I
   * have to filter by game first, then set, then rarity and only IN THAT ORDER"). Each facet
   * takes several picks at once, none waits on another, and none clears another. The
   * vocabulary and every count come off `GET /boxes`'s `facet_cells`, folded here with the
   * kit's `countFacets`, so a pick asks the server nothing. The picks live in the URL
   * (D285): a reload, a link and Back restore them. */
  const [facetCells, setCells] = useState<readonly FacetCell[]>(NO_CELLS)
  const facetDefs = useMemo(() => facetsOf(facetCells), [facetCells])
  const [facetValue, setFacetValue] = useFacetParams(facetDefs)
  const facetActive = Object.keys(facetValue).length > 0

  /* A NEW ANSWER IS A NEW ORDER (`frozenRank.ts`). Told on the TEXT and not on the answer: the
     answer for `Thiev` and the answer for `Thievul` are two orders too, and waiting for the
     response would leave the previous search's staleness chip on screen through the debounce.
     A ref, so this fires on a CHANGE and never on a re-render that merely re-ran the effect. */
  const askedFor = useRef(query)
  useEffect(() => {
    if (askedFor.current === query) return
    askedFor.current = query
    onQuery?.(query)
  }, [query, onQuery])

  /* WHICH PRINTING THE OPERATOR PICKED, when a search answers with more than one SKU group
   * sharing a name (the missing name -> variant level: five printings of one name are five
   * SKUs, and nothing before this told them apart). Tied to the QUERY TEXT it was picked for,
   * rather than cleared by an effect: a changed query is a new question and invalidates the
   * old pick just by no longer matching it, which is the same idiom `frozenRank.ts`'s callers
   * already use for "this answer is for a different question now". */
  const [chosenVariant, setChosenVariant] = useState<{ query: string; index: number } | null>(null)

  /* "WHICH CARD?" (D213's chooser, one level up). A name that matches several DIFFERENT cards
   * mixes them all in one walk; Enter in the field, or the count line's press, asks which one
   * the person means. The choice narrows `searchGroups` to that card's printings, so the box
   * list and the box detail follow it, and `chosenVariant`'s printing pick works as before on
   * what is left. Tied to the query text like `chosenVariant`, and carried in the URL
   * (`pick`, D285) beside `q`. A set-hint-only or number-only match is no card by name
   * (`cardOfGroup`), so it opens nothing. */
  const allGroups = results?.groups ?? null
  const cardChoices = useMemo(() => cardChoicesOf(allGroups, query), [allGroups, query])
  const [chosenCard, setChosenCard] = useState<{ query: string; card: string } | null>(null)
  const resolvedCard =
    chosenCard !== null && chosenCard.query === query && cardChoices.some((choice) => choice.card === chosenCard.card)
      ? chosenCard.card
      : null
  const searchGroups = useMemo(() => {
    if (allGroups === null || resolvedCard === null) return allGroups
    const tokens = queryTokens(query)
    return allGroups.filter((group) => cardOfGroup(group, tokens) === resolvedCard)
  }, [allGroups, resolvedCard, query])
  /* A CHANGE OF TEXT DROPS THE CHOICE, EVEN ONE THAT TYPES BACK TO THE SAME TEXT (`rengarx`,
     then Backspace, is a new question). The seed on mount sets the text and the choice in one
     batch, so it survives this. */
  useEffect(() => {
    if (chosenCard !== null && chosenCard.query !== query) setChosenCard(null)
  }, [chosenCard, query])
  /* The query the pick was asked for, by Enter or by the count line's press. It opens once
     that query's answer is in, and only for two cards or more. */
  const [cardPickAsked, setCardPickAsked] = useState<string | null>(null)
  const cardPickOpen = cardPickAsked === query && !loading && cardChoices.length >= 2
  useEffect(() => {
    if (cardPickAsked === null) return
    if (cardPickAsked !== query || (!loading && cardChoices.length < 2)) setCardPickAsked(null)
  }, [cardPickAsked, query, loading, cardChoices])
  const cardPickId = useId().replace(/:/g, '')
  const countLine = useRef<HTMLParagraphElement | null>(null)
  const searchInput = useRef<HTMLInputElement | null>(null)
  /* The phone's Search press opens the box sheet at the field. The box chip opens it on the list, as the sheet
     marks it. This runs before the sheet's own first focus, which leaves a layer that already holds focus. */
  const searchOnOpen = useRef(false)
  useEffect(() => {
    if (!railOpen || !searchOnOpen.current) return
    searchOnOpen.current = false
    searchInput.current?.focus()
  }, [railOpen])
  /* MORE THAN ONE SKU FOR ONE ANSWER — the shape a name search returns when it is not really
     naming one card. `null`-SKU cards (not yet identified) count as a group like any other:
     CLAUDE.md's own hard rule is never to drop a card silently, and a card the pipeline
     could not name is exactly the card an operator searches for. */
  const multiGroup = searchGroups !== null && groupsAreSamePrinting(searchGroups)
  const resolvedVariant =
    chosenVariant !== null &&
    chosenVariant.query === query &&
    searchGroups !== null &&
    chosenVariant.index < searchGroups.length
      ? chosenVariant.index
      : null
  /* THE CHOOSER IS SHOWING, AND NOTHING BELOW MAY ACT AS IF A PRINTING WERE PICKED. */
  /* THE CHIP ASKS FOR THE PICKER ON A MIXED MATCH, where the search alone would not show it.
     Tied to the query like `chosenVariant`, so a new question drops it. */
  const [pickerAsked, setPickerAsked] = useState<string | null>(null)
  /* What the card pane held when its chip opened the chooser, so Close puts that card back. */
  const [reopened, setReopened] = useState<{
    readonly query: string
    readonly variant: typeof chosenVariant
    readonly picker: string | null
    readonly printing: number
    readonly key: string
    readonly box: number | null
  } | null>(null)
  const chooserActive =
    resolvedVariant === null &&
    searchGroups !== null &&
    searchGroups.length > 1 &&
    /* A CARD CHOSEN BY NAME IS ONE CARD: its printings show in the walk, and the pane chip
       ("2 printings, change") opens the printing chooser. */
    ((multiGroup && resolvedCard === null) || pickerAsked === query || topTierIsTied(searchGroups))

  /* THE GROUPS EVERY BOX-WALK COMPUTATION BELOW READS, IN PLACE OF `results.groups` DIRECTLY.
   * Empty while the chooser is showing — which is what makes clicking a box a no-op then: the
   * box list's own `cells` marks every shelf unreachable when `shelves` is empty, so this one
   * substitution is what keeps the walk from being enterable until a printing is picked, with
   * no second flag to keep in step. One group — the picked one, or the sole one a query
   * already resolves to — once it is. */
  const activeGroups = useMemo(() => {
    if (searchGroups === null || chooserActive) return EMPTY_GROUPS
    if (resolvedVariant === null) return searchGroups
    const picked = searchGroups[resolvedVariant]
    return picked === undefined ? searchGroups : [picked]
  }, [searchGroups, chooserActive, resolvedVariant])

  /* `activeGroups` BUCKETED INTO RANK TIERS, ONCE, HERE — THE ONE SHARED PLACE (the owner,
   * 2026-09-27, F8). The rail's `order`, the walk's shelf-picking effect and the section
   * landing below all read `rankedGroups`/`topTierSoldOut` from here rather than each
   * re-deriving their own idea of "the best tier". */
  const searchTiers = useMemo(() => tiersOf(activeGroups), [activeGroups])

  /* RANK BEFORE PILE SIZE: the first tier (best rank) that still holds a live copy anywhere
   * in the store is what pile size may rank boxes and sections WITHIN. A tier with nothing
   * live is skipped entirely rather than counted — that skip is the fall-through the owner
   * asked for. With nothing live in any tier, every group pools together exactly as it did
   * before this fix: a sold-out answer still shows where its copies were. */
  const rankedGroups = useMemo(() => {
    const live = searchTiers.find((tier) => tierHasLive(tier, frozen))
    return live ?? activeGroups
  }, [searchTiers, activeGroups, frozen])

  /* `rankedGroups`' OWN COPY KEYS, for the landing below: which row of `visible` counts
   * toward "the fullest section" is the same rank-before-pile-size question, just asked of
   * one box's rows instead of every box. */
  const rankedKeys = useMemo(() => {
    const keys = new Set<string>()
    for (const group of rankedGroups) for (const copy of group.copies) keys.add(copy.key)
    return keys
  }, [rankedGroups])

  /* THE WALK LEAVES THE BOX IT WAS ON WHILE THE CHOOSER IS SHOWING. The shelf-picking effect
   * below returns early the moment `shelves` is empty (its own guard, written for the
   * registry's late arrival — see its own comment) — which under a plain empty search is
   * exactly right, and under an UNRESOLVED chooser would otherwise leave the walk parked on
   * whatever box it was on before the operator typed, with every one of its cells now
   * disabled under it. One box press cannot reach it either: `cells` marks every shelf
   * unreachable while `shelves` is empty, so nothing downstream can act as if a printing were
   * picked — this is the one line that also has to say so out loud. */
  useEffect(() => {
    if (chooserActive) {
      /* NOT A RE-RANK: `shelf` is going to `null`, never to another box, so `awaitingRows`
       * can never read true off this move — but every `setShelf` call marks `shelfSource`
       * on the same convention, so a later reader never has to know which sites happen to
       * be safe today for a reason of their own. */
      shelfSource.current = 'manual'
      setShelf(null)
    }
  }, [chooserActive])

  /* The answer's copies by store key. */
  const matched = useMemo(() => {
    if (results === null) return null
    const copies = new Map<string, SearchCopy>()
    for (const group of activeGroups) for (const copy of group.copies) copies.set(copy.key, copy)
    return copies
  }, [results, activeGroups])

  /* Filtered only when there is an answer to filter by. D213's facet filter is a SEPARATE
   * and-ed narrowing, applied after the search's own — clearing one leaves the other
   * standing, and neither reads the other's state. */
  const inQuery = useMemo(() => {
    if (rows === null) return NO_ROWS
    let base = rows
    if (searching && matched !== null) base = base.filter((row) => matched.has(row.key))
    if (facetActive) base = base.filter((row) => passesFacets(row.card, facetValue))
    return base
  }, [rows, searching, matched, facetActive, facetValue])

  const filtered = searching && matched !== null

  /* SAY WHEN THE BEST MATCH IS SOLD (the owner, 2026-09-27, F8): this asks about the TOP
   * tier specifically, never mind which tier `rankedGroups` fell through to for ranking. */
  const topTier = searchTiers[0] ?? EMPTY_GROUPS
  /* A move's record of its old place is no copy, so a group of records alone is no sold-out card. */
  const topTierCards = topTier.filter((group) => group.copies.some((copy) => copy.state !== 'moved'))
  const topTierSoldOut = filtered && topTierCards.length > 0 && !tierHasLive(topTier, frozen)
  const topTierLabel = topTierCards.map((group) => group.names[0] ?? 'This card').join(', ')
  const topTierCopies = topTierCards.flatMap((group) => group.copies.filter((copy) => copy.state !== 'moved'))
  /* A retired copy left without a sale, so the warning says sold only where every copy was. */
  const topTierGone = topTierCopies.every((copy) => copy.state === 'sold') ? 'all sold' : 'none in stock'

  /* THE RAIL'S ORDER IS THE HAND'S (D132): the box opened most recently on this browser first,
     then its own true index (`bid`, newest box first), then the number — `kit/dataRules.ts:
     boxesMostRecentFirst`, the one primitive for a box order every list of boxes now shares.
     B3: `on_hand` USED TO BREAK THE RECENCY TIE, AND A SALE MOVES `on_hand`. Two boxes neither
     side of this browser has ever opened tie on recency (both unstored) and used to fall to
     whichever held more copies — so a sale that took RB Epics from 26 to 25 dropped it under
     MEG Bulk IN THE SAME SESSION, with no press on the rail at all. `bid` and the box number
     are both facts about the DRAWER, not the count inside it, so nothing a sale touches can
     move this tie-break again. */
  const order = useMemo(() => {
    /* VALUE IS ITS OWN, SIMPLER ORDER — the operator asked to see the money, not the money
       folded into the recency rule's own tie-breaks. A box the aggregates never mention (none
       of its cards have a market reading) sorts last regardless of direction, never as if it
       were worth $0. */
    if (sort.key === 'value') {
      const dirMul = sort.dir === 'asc' ? 1 : -1
      return (a: number, b: number): number => {
        const va = valueByBox?.get(a)
        const vb = valueByBox?.get(b)
        if (va === undefined && vb === undefined) return a - b
        if (va === undefined) return 1
        if (vb === undefined) return -1
        if (va !== vb) return (va - vb) * dirMul
        return a - b
      }
    }
    const rankOf = new Map(boxesMostRecentFirst(boxRecords, recency).map((record, i) => [record.box, i]))
    /* UNDER A SEARCH THE BOX WHOSE FULLEST SECTION HOLDS THE MOST LIVE COPIES OF THE ANSWER
       LEADS (D132, amended on the owner's rule of 2026-09-11): "the largest quantity of
       whatever I searched, BY SECTION, is the order". A box is ranked by its best section and
       not by its total, so the rail agrees with the copies list and with where the walk lands:
       three in one section outranks one-plus-two across two. Sold copies count for nothing —
       a box full of departed matches is not where the hand goes. With no query this term is
       zero everywhere and the rail is the hand's again.

       RANK BEFORE PILE SIZE (F8, 2026-09-27): pile size counts only `rankedGroups`, the best
       rank tier that still has a live copy — never every matched group pooled together. A
       weaker match with a bigger pile no longer outranks a stronger match that is in stock
       ("hand hammer" no longer lets Jayce, Hammer in Hand's pile bury Hand Hammer's own). */
    /* D192, item 2: this box's own `rows` no longer stands for every box's cards, so the
       cross-box tally reads the search's OWN result (`results`) instead — `SearchCopy`
       carries `place.box`/`place.section`, everything this needed off a `Row`. */
    const liveMatches = new Map<number, number>()
    if (filtered && results !== null) {
      const perSection = new Map<string, number>()
      for (const group of rankedGroups) {
        for (const copy of group.copies) {
          const shelf = copyShelf(copy)
          /* A COPY THAT LEFT SINCE THIS ORDER WAS TAKEN STILL COUNTS (`frozenRank.ts`), so a
             sale does not re-rank the rail under the hand that made it. */
          if (typeof shelf !== 'number' || !ranksAsLive(copy.key, copyDeparted(copy), frozen)) continue
          const key = `${shelf}/${copy.place.section ?? '?'}`
          const n = (perSection.get(key) ?? 0) + 1
          perSection.set(key, n)
          liveMatches.set(shelf, Math.max(liveMatches.get(shelf) ?? 0, n))
        }
      }
    }
    /* UNDER A SEARCH A DENSITY TIE FALLS TO THE BOX'S NATURAL NAME, AS THE ORDERS WALK'S DOES
       (D132 amended 2026-09-29, `pipeline/walkplan.py:_drawn_key`): "Box 2" before "Box 10".
       Recency is for browsing only. `numeric` collation is the platform's own natural sort. */
    const byName = filtered && results !== null
    const titleOf = new Map(boxRecords.map((record) => [record.box, boxTitle(record.name, record.box)]))
    const natural = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' })
    return (a: number, b: number): number => {
      const ma = liveMatches.get(a) ?? 0
      const mb = liveMatches.get(b) ?? 0
      if (ma !== mb) return mb - ma
      if (byName) {
        const named = natural.compare(titleOf.get(a) ?? '', titleOf.get(b) ?? '')
        if (named !== 0) return named
      }
      const rra = rankOf.get(a) ?? Number.MAX_SAFE_INTEGER
      const rrb = rankOf.get(b) ?? Number.MAX_SAFE_INTEGER
      if (rra !== rrb) return rra - rrb
      return a - b
    }
  }, [sort, valueByBox, boxRecords, recency, filtered, results, rankedGroups, frozen])

  /* D192, item 2: under a search, which OTHER boxes hold a match comes off the search's own
     result now — `inQuery` is only this box's matched rows since the fetch became box-scoped,
     so it can no longer answer "which boxes does this search touch" on its own. */
  /* S3: the same Hide-sold rule `matchesByShelf` now keeps — a box a search touches only
     through a departed copy is not a box the fold offers to reach for, so it is not one of
     the "N of M boxes" the count line below states. */
  const searchBoxes = useMemo(() => {
    if (results === null) return []
    const boxes = new Set<number>()
    for (const group of activeGroups) {
      for (const copy of group.copies) {
        if (!countedMatch(copy.state, copyDeparted(copy), hideSold)) continue
        const shelf = copyShelf(copy)
        if (typeof shelf === 'number') boxes.add(shelf)
      }
    }
    return [...boxes]
  }, [results, activeGroups, hideSold])

  /* WHAT HIDE SOLD KEEPS, for every count the filter draws: with it on, a count is of the cards
   * the walk would draw (UX-210's rule: the counts follow the other filters, Hide sold too). */
  const keepCell = useCallback((cell: FacetCell) => !hideSold || !cell.gone, [hideSold])

  /* Every option's count under the OTHER picks and Hide sold (the kit's one rule). */
  const countedFacets = useMemo(
    () => countFacets(facetCells, facetDefs, facetValue, cellValue, keepCell, (cell) => cell.count),
    [facetCells, facetDefs, facetValue, keepCell],
  )

  /* D213: how many cards of each box the facet picks let through, off the same cells. A box
   * with none is not reachable, exactly as a box a search does not touch is not. */
  const facetMatchesByBox = useMemo(() => {
    const out = new Map<number, number>()
    if (!facetActive) return out
    for (const cell of filterRows(facetCells, facetDefs, facetValue, cellValue, keepCell)) {
      if (cell.box !== null) out.set(cell.box, (out.get(cell.box) ?? 0) + cell.count)
    }
    return out
  }, [facetActive, facetCells, facetDefs, facetValue, keepCell])

  /* The boxes the rail may open: under a search the boxes it touches, under a facet pick the
   * boxes holding a match, and under both the boxes that satisfy both. */
  const reachableBoxes = useMemo(() => {
    const all = boxRecords.map((record) => record.box)
    const bySearch = filtered ? new Set(searchBoxes) : null
    return all
      .concat(filtered ? searchBoxes.filter((box) => !all.includes(box)) : [])
      .filter((box) => (bySearch === null || bySearch.has(box)) && (!facetActive || (facetMatchesByBox.get(box) ?? 0) > 0))
  }, [boxRecords, filtered, searchBoxes, facetActive, facetMatchesByBox])

  /* THE DELETED BOXES SHELF CLOSES THE LIST, AND ONLY WHEN NOTHING NARROWS IT. A search and a
   * facet pick name live cards, which a buried record is not, so under either the shelf is not
   * offered and a walk standing on it moves on like any shelf the answer leaves out. */
  const { buried, failure: buriedFailure, retry: retryBuried } = useBuried(reloads)
  const [deletedKey, setDeletedKey] = useState<string | null>(null)
  /* THE WALK AND THE PANE READ ONE ANSWER: the record picked, else the first. The arrow keys step it
   * as they step a box's walk, and the row in view is kept in view within the rail. */
  const deletedKeys = useMemo(() => (buried === null ? [] : buriedKeys(buried)), [buried])
  const shownDeletedKey =
    deletedKey !== null && deletedKeys.includes(deletedKey) ? deletedKey : (deletedKeys[0] ?? null)
  useScreenKeys(
    (event) => {
      if (shelf !== 'deleted' || deletedKeys.length === 0) return
      const step = STEPS.find((candidate) => candidate.key === event.key)
      if (step === undefined || isTyping(event.target)) return
      event.preventDefault()
      const at = Math.max(0, deletedKeys.indexOf(shownDeletedKey ?? ''))
      const next = deletedKeys[Math.min(deletedKeys.length - 1, Math.max(0, at + step.delta))]
      if (next !== undefined) setDeletedKey(next)
    },
    /* `isTyping` judges the field here: a focused checkbox still lets the walk step. */
    { repeats: true, inFields: true },
  )
  useEffect(() => {
    if (shelf !== 'deleted') return
    const current = mapRef.current?.querySelector('.browse-list [aria-current="true"]')
    if (current instanceof HTMLElement) scrollWithin(current, mapRef.current, 'nearest')
  }, [shelf, shownDeletedKey])
  const shelves = useMemo((): Shelf[] => {
    const hasBuried = buried !== null && buried.length > 0
    /* While the boxes are unread no box can be walked: a search must not open one this screen has no record of. */
    if (unread !== null) return hasBuried ? ['deleted'] : []
    const base = shelvesOf(inQuery, reachableBoxes, order)
    return hasBuried && !filtered && !facetActive ? [...base, 'deleted'] : base
  }, [unread, inQuery, reachableBoxes, order, buried, filtered, facetActive])

  /* The filter bar's count line counts BOXES, the list it sits over: `3 of 13 boxes, filtered by
   * Pokémon`. */
  const reachableCount = reachableBoxes.length
  /* NO BOX HOLDS THE FILTER, whether it was picked by hand or came in the address. Cards that pass the picks and have
   * all left are not "no card": Hide sold folds them away, and the pane offers to show them. */
  const filterHoldsNone = facetActive && reachableCount === 0
  const filterHidesGone =
    filterHoldsNone && hideSold && filterRows(facetCells, facetDefs, facetValue, cellValue).some((cell) => cell.gone)
  /* THE SEARCH'S FORM OF THE SAME RULE: no match is in stock and some have left. A group carries the game, set and
   * rarity that the filter picks by, so a match the filter leaves out is not counted. */
  const searchMatches =
    filtered && hideSold
      ? activeGroups.filter((group) => groupPasses(group, facetValue)).flatMap((group) => group.copies)
      : []
  const searchHidesGone = searchMatches.length > 0 && searchMatches.every(copyDeparted)
  const hidesGone = filtered ? searchHidesGone : filterHidesGone
  /* The text the answer on screen is for. While a newer text is being read, a sentence about this answer names this
   * one. An answer that echoes no text is named by the field. */
  const answeredText = results?.query || query.trim()
  /* A printing or a card picked out of the answer narrows "every match" to that pick. */
  const pickedWord =
    !filtered || results === null || activeGroups.length === results.groups.length
      ? null
      : resolvedVariant !== null && (searchGroups?.length ?? 0) > 1
        ? 'printing'
        : 'card'

  const onShelf = useMemo(() => {
    if (shelf === null) return NO_ROWS
    return inQuery.filter((row) => shelfOf(row) === shelf)
  }, [inQuery, shelf])

  /* THE WALK, WITH SOLD FOLDED AWAY (D132), AT A MOMENT WHEN NO ROW IS UNDER THE HAND.
     NOTHING JUMPS (FLT-22, the owner's ruling of 2026-09-23,
     D263): a row that was on hand when this box was opened stays drawn, in its place and
     marked sold, until the next box load. D132 folded it "the moment the walk steps off it", and
     that moment is a press: the owner sold #1, pressed #2, and every row under #2 came up 32px
     at that click, so #2 slid from under the pointer. D313 wins over D132's timing. The fold
     still happens, on the next box load or reload, when no row is under the pointer.
     Three rows are kept besides:
     - the row the walk stands on, whatever its state (D119's receipt, D45's walk-to onto a sold
       copy),
     - under a search, a row that left since this order was taken (`frozenRank.ts`, D181), which
       the same rule now covers for this box but a search may have walked from another box,
     - a row that left while this box was open (`enteredLive`). */
  const foldable = useMemo(
    () =>
      new Set(
        onShelf.filter(
          (row) =>
            hasDeparted(row.card) &&
            row.key !== selected &&
            enteredLive?.keys.has(row.key) !== true &&
            !(filtered && ranksAsShown(row.key, true, frozen)),
        ),
      ),
    [onShelf, selected, filtered, frozen, enteredLive],
  )
  const visible = useMemo(() => (hideSold ? onShelf.filter((row) => !foldable.has(row)) : onShelf), [onShelf, hideSold, foldable])

  /* THE TOGGLE COUNTS WHAT THE FOLD TAKES, NEVER EVERY DEPARTED ROW ON THE SHELF. A departed row that is kept drawn (the
     one the walk stands on, D119, or one the frozen rank shows under a search, D313/D181) is not counted. Off, the figure
     is what a press would hide. */
  const hiddenBySold = foldable.size
  /* The toggle folds departed cards in every box (the search, the box list, the copies list), not only in the open one.
     It has nothing to hide only when no box counts one and no row of the open box is one. */
  const nothingToHide =
    !boxRecords.some((record) => record.sold + record.retired + record.moved > 0) &&
    !onShelf.some((row) => hasDeparted(row.card))
  /* The open box's figure counts each card by the search answer's copy, as the box list does, so its line and its row
     agree. The box's own cards can be newer than the answer: a sale reads them again and not the answer. */
  const counted = (row: Row) => {
    const copy = matched?.get(row.key)
    return copy !== undefined && countedMatch(copy.state, copyDeparted(copy), hideSold)
  }
  const matchCount = inQuery.filter(counted).length

  const sections = useMemo(() => sectionsOf(visible), [visible])

  /* How many matches each shelf holds under a query, for the box list. Off `results` rather
     than `inQuery` for the same reason `order`/`shelves` are, above (D192, item 2).
     S3: WITH Hide sold ON, A DEPARTED COPY DOES NOT COUNT — `keepCell`'s own rule, below,
     asked of a search match rather than a facet cell. `visible` already folds a departed copy
     off the shelf it sold from; a rail cell counting it too, and a "2 of 4 boxes" line built on
     the same count, disagreed with the very pane saying "Nothing matches". Off when the toggle
     is off, matching the fold's own two states. */
  const matchesByShelf = useMemo(() => {
    const out = new Map<Shelf, number>()
    if (!filtered || results === null) return out
    for (const group of activeGroups) {
      for (const copy of group.copies) {
        if (!countedMatch(copy.state, copyDeparted(copy), hideSold)) continue
        const s = copyShelf(copy)
        out.set(s, (out.get(s) ?? 0) + 1)
      }
    }
    return out
  }, [filtered, results, activeGroups, hideSold])

  /* WHILE THE CHOOSER IS PENDING, A BOX HOLDING ONE OF ITS PRINTINGS IS NOT "NO MATCH"
   *  (owner report, 2026-09-28). `activeGroups` is deliberately EMPTY_GROUPS until a
   *  printing is picked (see its own comment above), and `matchesByShelf`/`searchBoxes`
   *  read off `activeGroups` on purpose — that emptiness is the one substitution that keeps
   *  a box a no-op to enter before a pick, with no second flag. But the SAME emptiness also
   *  fed the box list's own label, so a search for a name held in two or more conditions
   *  (`Punch First`, `Body Rune` — ordinary at the store's real size: measured 10 and 80
   *  SKUs respectively for those two names alone) drew every one of its boxes as holding
   *  "No match", although the chooser beside it was correctly listing where they are. This
   *  is a second, READ-ONLY tally off `searchGroups` (the UNRESOLVED groups) — it never
   *  touches `reachable`/`disabled`, only what a still-disabled cell SAYS while the operator
   *  is looking at the chooser. */
  const chooserMatchesByShelf = useMemo(() => {
    const out = new Map<Shelf, number>()
    if (!chooserActive || searchGroups === null) return out
    for (const group of searchGroups) {
      for (const copy of group.copies) {
        if (!countedMatch(copy.state, copyDeparted(copy), hideSold)) continue
        const s = copyShelf(copy)
        out.set(s, (out.get(s) ?? 0) + 1)
      }
    }
    return out
  }, [chooserActive, searchGroups, hideSold])

  /* THE BOXES WHOSE MATCHES HIDE SOLD FOLDED AWAY, so their row in the box list does not read "No match". A search
   * asks its own groups, and the chooser's while it waits for a pick. A filter alone asks the cells. */
  const goneShelves = useMemo(() => {
    const out = new Set<Shelf>()
    if (!hideSold) return out
    if (filtered) {
      for (const group of (chooserActive ? searchGroups : activeGroups) ?? []) {
        if (!groupPasses(group, facetValue)) continue
        for (const copy of group.copies) if (copy.state !== 'moved' && copyDeparted(copy)) out.add(copyShelf(copy))
      }
    } else if (facetActive) {
      for (const cell of filterRows(facetCells, facetDefs, facetValue, cellValue)) {
        if (cell.gone && cell.box !== null) out.add(cell.box)
      }
    }
    return out
  }, [hideSold, filtered, chooserActive, searchGroups, activeGroups, facetActive, facetCells, facetDefs, facetValue])

  /* Every position with an open question, for the row badges. */
  const queuedKeys = useMemo(() => {
    const out = new Set<string>()
    if (queued === null) return out
    for (const entry of [...queued.review, ...queued.parked]) out.add(`${entry.box}/${entry.index}`)
    return out
  }, [queued])

  const shelfBox = useMemo(() => {
    if (typeof shelf !== 'number') return null
    return boxRecords.find((record) => record.box === shelf) ?? null
  }, [boxRecords, shelf])

  /* A refused re-shoot is said once: beside the button that was pressed while that button is on screen, else in a
     toast that names the card. */
  const sayReshootFailure = (row: Row, failure: Failure) => {
    setReshootFailure({ key: row.key, failure })
    if (document.querySelector(`[data-reshoot="${row.key}"]`) !== null) return
    toast({ kind: 'refusal', tone: failureTone(failure), title: failure.message, body: cardSaid(row.card) })
  }

  /* The re-shoot, from a picked file to the server. A fresh capture id per pick. */
  const beginReshoot = (row: Row, file: File) => {
    setReshootBusy(row.key)
    const reader = new FileReader()
    reader.onload = () => {
      const url = String(reader.result)
      const imageBase64 = url.slice(url.indexOf(',') + 1)
      const captureId = newCaptureId()
      afterWrite(() => reshootPhoto(cardAim(row.card), imageBase64, captureId))
        .then(() => {
          setReshot((held) => ({ ...held, [row.key]: captureId }))
          setReshootBusy(null)
          setReshootFailure(null)
          toast({ kind: 'ok', title: 'Photo replaced', body: cardSaid(row.card), icon: 'camera' })
        })
        .catch((err: unknown) => {
          setReshootBusy(null)
          sayReshootFailure(row, describeFailure(err))
        })
    }
    reader.onerror = () => {
      setReshootBusy(null)
      console.error('The picked photo could not be read.', reader.error)
      sayReshootFailure(row, { code: 'photo_unread', kind: 'refusal', message: 'The picked photo could not be read. Nothing was written. Pick it again.' })
    }
    reader.readAsDataURL(file)
  }

  /* D192, item 2: this box's cards, box-scoped from the server rather than filtered
   * client-side out of a whole-store fetch. Re-runs on a shelf switch (a data fetch now,
   * not a filter) and on every reload trigger — `reloads`/`reloadToken` bumped by a sale,
   * a retire, a re-shoot or a box op re-fetch exactly this box, which is the right box
   * every one of those writes just changed. Waits for the first shelf to resolve (below)
   * so it never fetches box 0 / NaN on first paint. */
  /* One home for drawing a box read: this effect and the return read below both call it. */
  const takeBox = useCallback(
    (box: number, inventory: Inventory) => {
      const next = rowsOf(inventory.cards)
      setRows(next)
      setEnteredLive((held) =>
        held !== null && held.shelf === box
          ? held
          : { shelf: box, keys: new Set(next.filter((row) => !hasDeparted(row.card)).map((row) => row.key)) },
      )
      /* WHICH SHELF `rows` NOW ANSWERS FOR, so the cross-box jump effect below can tell
       * "this box's own rows just landed and truly lack the target" from "the fetch for a
       * NEW shelf has not landed yet, so `rows` is still the OLD box's stale data" —
       * without this, a jump that just switched shelves reads the stale `rows` on the very
       * next render (`shelf` alone changing re-runs that effect too) and gives up before
       * the new box's cards ever arrive. */
      setRowsShelf(box)
      const held = inventory.listings ?? NO_LISTINGS
      setListings(held)
      onListings?.(held)
      setFailure(null)
      setPhotoAbsent(null)
      /* Keep the selection across a reload when the card is still there. */
      setSelected((prev) =>
        prev !== null && next.some((row) => row.key === prev) ? prev : (landingOf(next)?.key ?? null),
      )
    },
    [onListings],
  )

  /* The box and roster reads this screen still waits on: until they land, the rows are behind this window's own
     write, and the return read says nothing. */
  const loadsOut = useRef(0)
  /* The newest read of the box's cards is still out: a walk-to waits for it, and for no other load. */
  const rowsReading = useRef(false)
  /* The same, for a render to see, and the ask that reads the box's cards alone. */
  const [cardsBusy, setCardsBusy] = useState(false)
  const [cardsAsked, setCardsAsked] = useState(0)

  useEffect(() => {
    if (typeof shelf !== 'number') return
    let live = true
    loadsOut.current += 1
    rowsReading.current = true
    setCardsBusy(true)
    getInventoryBox(shelf)
      .then((inventory) => {
        if (live) takeBox(shelf, inventory)
      })
      .catch((err: unknown) => {
        if (!live) return
        setRows(null)
        setListings(NO_LISTINGS)
        setFailure(describeFailure(err))
      })
      .finally(() => {
        loadsOut.current -= 1
        if (!live) return
        rowsReading.current = false
        setCardsBusy(false)
      })
    return () => {
      live = false
      rowsReading.current = false
      setCardsBusy(false)
    }
  }, [shelf, reloads, reloadToken, cardsAsked, takeBox])

  /* B2: A ROW THE WALK STANDS ON IS "DRAWN DURING THIS BOX LOAD" EVEN WHEN IT ARRIVED SOLD.
   *
   * `enteredLive`'s own snapshot above only catches what was LIVE at the fetch — a row that
   * was already sold when this box was opened never entered it, so `visible`'s fallback for it
   * was `row.key === selected` alone. That holds only while the walk stands on it: land on a
   * sold card by its `&card=<cid>` link with Hide sold on, step onto a live row next, and the
   * sold row has nothing left to stand on — it folds, and every row below it moves.
   *
   * Selecting a row THIS SHELF's own snapshot already covers adds it to the standing set
   * instead of replacing it, so it goes on being drawn for the rest of the load. `held.shelf
   * !== shelf` is the same "until the next load" guard the snapshot above uses: a shelf
   * switch's own fetch overwrites `enteredLive` wholesale, and this effect is not the one that
   * decides what a NEW box starts with. */
  useEffect(() => {
    if (selected === null) return
    setEnteredLive((held) => {
      if (held === null || held.shelf !== shelf || held.keys.has(selected)) return held
      return { shelf: held.shelf, keys: new Set(held.keys).add(selected) }
    })
  }, [selected, shelf])

  /* The box registry, on the same counter. The facet cells ride on the same answer, so a filter pick needs no
   * second read (FLT-09). */
  const takeBoxes = useCallback(
    (summary: BoxSummary) => {
      const records = rosterOf(summary)
      setBoxRecords(records)
      onBoxes?.(records)
      setCells(cellsOf(summary))
      setBoxesAnswered(true)
      setBoxesFailure(null)
    },
    [onBoxes],
  )

  /* The newest read wins. Answers whether it landed, for the press that asked. */
  const boxReads = useRef(0)
  const readBoxes = useCallback(async () => {
    const mine = ++boxReads.current
    loadsOut.current += 1
    setBoxesBusy(true)
    try {
      /* With each box's `content_digest`, which the Manage sheet's whole-box writes name. */
      const summary = await getBoxes(undefined, { withDigest: true })
      if (mine === boxReads.current) takeBoxes(summary)
      return true
    } catch (err) {
      if (mine === boxReads.current) setBoxesFailure(describeFailure(err))
      return false
    } finally {
      loadsOut.current -= 1
      if (mine === boxReads.current) setBoxesBusy(false)
    }
  }, [takeBoxes])

  useEffect(() => {
    void readBoxes()
    return () => {
      boxReads.current += 1
    }
  }, [reloads, reloadToken, readBoxes])

  /* THE SERVER IS BACK: the walk's failed reads run again by themselves, each alone, so a read that landed is not
     asked twice. */
  useReadAgainWhenServerBack([
    { failure: boxesFailure, out: boxesBusy, retry: () => void readBoxes() },
    { failure, out: cardsBusy, retry: () => setCardsAsked((n) => n + 1) },
    { failure: buriedFailure, out: buried === null && buriedFailure === null, retry: retryBuried },
  ])

  /* A LATER READ THAT FAILED keeps the old list, and one toast says so. A good read takes it down. So does a failed
     read of the box's own cards: `rows` is cleared then, so no old list is drawn. Another toast that says the boxes
     could not be read is that one toast (`SAYS_BOXES_UNREAD`). A press on it writes, and the write reads the boxes
     again, so the read it spoke for gets no toast here. A press that sends nothing reads nothing: its sender calls
     `onLost`, and the old list is said here. */
  const oldList = boxesAnswered && failure === null ? boxesFailure : null
  const oldListToast = useRef<number | null>(null)
  const saidElsewhere = useSaidByToast(SAYS_BOXES_UNREAD.about)
  const lost = useSyncExternalStore(watchList, () => timesLost)
  useEffect(() => {
    noteListOld(oldList !== null)
    if (saidElsewhere) saidRead = oldList
    const standing = oldListToast.current
    if (oldList === null || oldList === saidRead) {
      if (standing !== null) dismissToast(standing)
      oldListToast.current = null
    } else if (standing === null || !toastStands(standing)) {
      oldListToast.current = toast({
        kind: 'refusal',
        tone: failureTone(oldList),
        title: 'Could not read your boxes.',
        body: storeFaultSentence(oldList) ?? undefined,
        keep: true,
        extra: <OldBoxList onRetry={readBoxes} />,
      })
    }
  }, [oldList, readBoxes, saidElsewhere, lost])
  useEffect(
    () => () => {
      noteListOld(false)
      if (oldListToast.current !== null) dismissToast(oldListToast.current)
    },
    [],
  )

  /* THE RETURN READ of the walk and the box roster (`changedElsewhere.tsx`): the box on screen and `GET /boxes`
   * are read again, and drawn only on the person's press. A read the screen has moved past is dropped. */
  const drawn = useRef({ shelf, rows, rowsShelf, listings, boxRecords, facetCells, boxesAnswered, reshootBusy })
  drawn.current = { shelf, rows, rowsShelf, listings, boxRecords, facetCells, boxesAnswered, reshootBusy }
  useChangedElsewhere(async () => {
    const held = drawn.current
    /* A write of this window's own waits on the line or re-shoots a photo (`changedElsewhere.tsx` reads the rest).
       The line also covers the demo build, where `request` counts no write and the demo server holds each one. */
    if (writeOut('inventory') !== null || held.reshootBusy !== null || loadsOut.current > 0) throw new WriteOut()
    const box = typeof held.shelf === 'number' && held.rows !== null && held.rowsShelf === held.shelf ? held.shelf : null
    const inventory = box === null ? null : await getInventoryBox(box)
    const newest = boxReads.current
    const summary = held.boxesAnswered ? await getBoxes(undefined, { withDigest: true }) : null
    const unmoved = () =>
      drawn.current.shelf === held.shelf && drawn.current.rows === held.rows && drawn.current.boxRecords === held.boxRecords
    if (!unmoved()) return null
    const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)
    const boxChanged =
      inventory !== null && !(same(rowsOf(inventory.cards), held.rows) && same(inventory.listings ?? NO_LISTINGS, held.listings))
    const rosterChanged =
      summary !== null && !(same(rosterOf(summary), held.boxRecords) && same(cellsOf(summary), held.facetCells))
    /* This read worked and the box list it found is the one on screen, so that list is not old. A newer read's own
       failure stays said. */
    if (summary !== null && !rosterChanged && boxReads.current === newest) setBoxesFailure(null)
    if (!boxChanged && !rosterChanged) return null
    return () => {
      if (!unmoved()) return
      if (box !== null && inventory !== null) {
        /* A press is a new load of this box, so the rows that left elsewhere stop being held (FLT-22). */
        setEnteredLive(null)
        takeBox(box, inventory)
      }
      if (summary !== null) takeBoxes(summary)
    }
  })

  useEffect(() => {
    let live = true
    getQueues()
      .then((snapshot) => {
        if (live) setQueued(snapshot)
      })
      .catch(() => {
        // Deliberately nothing — the panel is whole without it.
      })
    return () => {
      live = false
    }
  }, [reloads, reloadToken])

  /* A reread that bumps `reloads` (the card menu's Reread, and every write but a sale: a re-shoot, a box op, a retire)
     drops the price tables: it is pressed after something changed downstream. A sale, from the parent's token, changes
     no reading and keeps them. */
  const pricingSeen = useRef(reloads)
  useEffect(() => {
    if (pricingSeen.current === reloads) return
    pricingSeen.current = reloads
    forgetPricing()
    setPriced({})
  }, [reloads])

  /* The shelf follows the filter; the hash's box is honoured once, on the first pick. The ref
     is read and cleared in the effect body and never inside the updater: React runs an updater
     twice under StrictMode, and a ref consumed on the first pass left the second landing on
     box 1 with the hash still reading `?box=3`.

     HELD UNTIL THE REGISTRY HAS ANSWERED, AND THAT IS THE WHOLE FIX (2026-09-05). `shelves` is
     built from the ROWS first and the registry second, and the two arrive on separate reads. A
     box with no LOCATED rows — every box of code cards, because D24 pools them — is therefore
     absent from the first `shelves` this effect sees. The ref was consumed and cleared there,
     `shelves.includes(askedFor)` was false, and the walk landed on box 1; when the registry
     landed a tick later and the box joined the list, there was nothing left to honour.

     The effect of that was to break the one link that uses this deep form on a box of codes:
     `#/codes`'s "Fix on Inventory" aims at the box holding the unclaimed codes, which by
     construction has no located rows, so it always arrived at box 1 — whose claim editor draws
     no Product row at all, because box 1 is Pokemon. Measured against `?box=3`, a box with real
     rows, which worked and hid it.

     So the ref is cleared only when it has been HONOURED or when the registry has ANSWERED and
     cannot honour it. That bounds the window: while it is open a live request outranks `prev`,
     which is what lets the late-arriving box win the shelf it was asked for; once closed the
     rule is the old one and a stale hash can never yank a walk somebody has moved. */
  const shelfAnswered = useRef<string | null>(null)
  /* WHY THE SHELF LAST CHANGED, so the row-hold below (D313) can tell a
   * fresh SEARCH ANSWER re-ranking the walk apart from a PRESS choosing a different
   * drawer on purpose (2026-09-19, the review that caught PR #404's regression).
   *
   * Both produce the exact same shape — `shelf` changes, `rows` still answers for the
   * box before it — but only one of them may hold the old row on screen. A press to
   * another drawer, or a walk-to a specific copy elsewhere, is the operator asking for a
   * DIFFERENT card; holding `selectedRow` there drew box 2's Thievul under a `Box 7`
   * header with `CardOps` live against it, while the walk list said "Nothing in box 7
   * yet" — an operator could act on the wrong box's card. Defaults to `'manual'`, so an
   * unmarked transition (a filter change, a reload) never holds either. */
  const shelfSource = useRef<'search' | 'manual'>('manual')
  /* THE BOX THE PERSON PRESSED KEEPS THE WALK, a live copy there or not, until a new answer: its row counts a match,
     so a press must open it. A card or a printing picked out of the answer is a new answer too. */
  const pressed = useRef<Shelf | null>(null)
  useEffect(() => {
    pressed.current = null
  }, [resolvedCard, resolvedVariant])
  useEffect(() => {
    if (shelves.length === 0) return
    const askedFor = wanted.current
    const honorable = askedFor !== null && shelves.includes(askedFor)
    if (honorable || boxesAnswered) wanted.current = null
    /* A SEARCH LANDS ON A LIVE COPY, NEVER ON A SOLD ONE (D132, the owner's report of
       2026-09-11: "it pulled up a sold listing as the front runner"). Under a query a shelf
       counts as holding the answer only if one of its matches is still on hand — a box whose
       only match has departed is a box the hand does not go to. The box the walk was on keeps
       the walk only by that test, and the first box in rail order with a live match takes it
       otherwise. With nothing live anywhere the old rule stands, so a sold-out card still
       shows where its copies were.

       D192: off `results` rather than `inQuery`, for the
       same reason `order`'s own tally above is — `inQuery` is this box's own matched rows
       now, and a candidate shelf other than the one on screen would never appear in it, which
       silently made every OTHER box read as holding no live match at all.

       RANK BEFORE PILE SIZE (F8): `rankedGroups`, not every matched group, so a shelf only
       counts as "live" here through the same tier `order`'s pile size just ranked it by. */
    const holdsLive = (candidate: Shelf) =>
      !filtered ||
      results === null ||
      rankedGroups.some((group) =>
        group.copies.some(
          (copy) => copyShelf(copy) === candidate && ranksAsLive(copy.key, copyDeparted(copy), frozen),
        ),
      )
    const live = shelves.filter(holdsLive)
    const pool = live.length > 0 ? live : shelves
    /* A FRESH ANSWER GOES TO THE FULLEST BOX (D132 amended, the owner's rule): `shelves` is in
       rail order, and under a query the rail leads with the box holding the most live copies
       of the answer — so on the first render of each new answer the walk takes `pool[0]`
       rather than staying where it was. A rail press afterwards still moves it anywhere. */
    const query = filtered ? (results?.query ?? null) : null
    const fresh = query !== null && query !== shelfAnswered.current
    shelfAnswered.current = query
    if (fresh) pressed.current = null
    setShelf((prev) => {
      /* THE HASH'S BOX IS A DIRECTED NAVIGATION, NOT A RE-RANK — same reasoning as a press:
       * the operator (or a deep link) named a specific drawer, so a stale row from the one
       * before it must not linger under the new header. Set before the early returns so
       * every branch this effect can take leaves a correct answer, never a stale one from
       * whichever branch ran last time. */
      shelfSource.current = 'manual'
      if (honorable) return askedFor
      if (!fresh && prev !== null && pool.includes(prev)) return prev
      /* The pressed box, while it still holds a match. */
      if (!fresh && typeof prev === 'number' && prev === pressed.current && reachableBoxes.includes(prev)) return prev
      /* THE ONE BRANCH THAT IS A SEARCH RE-RANK: a fresh answer moves the walk to the
       * fullest box on its own, with no press behind it (D132). This is the case D313's
       * row-hold below exists for. */
      shelfSource.current = 'search'
      /* NEVER THE DELETED SHELF BY DEFAULT: it can reach `shelves` before the box registry does,
         and a walk that opened on it would never fetch a box. Only a press lands there. */
      return pool.find((candidate) => candidate !== 'deleted') ?? (boxesAnswered ? (pool[0] ?? null) : null)
    })
  }, [shelves, reachableBoxes, boxesAnswered, filtered, results, rankedGroups, frozen])

  /* The selection follows the filter. When nothing matches it is left alone.
     A NEW ANSWER LANDS IN THE FULLEST SECTION (D132 amended): the query's answer is drawn by
     where the most live copies are, so the walk goes to the first live row of the section
     holding the most of them — the same row the copies list puts at its top — and it does so
     on every fresh answer, not only when the old selection fell out of the filter. */
  const answered = useRef<string | null>(null)
  useEffect(() => {
    /* THE EMPTY TICK IS RETURNED ON, AND THE QUERY IS NOT RECORDED WHILE IT IS. `visible` is
       empty while the box a fresh answer moved the walk to has not answered yet, and D132's
       rule is that a fresh answer lands in the fullest section — which cannot happen until the
       rows it would land in exist. Recording the query on that empty tick would spend `fresh`
       on a render that landed nothing, and the answer would never land at all. (A 2026-09-19
       fix moved these three lines above this guard; it was reverted the same day. It could not
       reach the blanking it was aimed at — the copies column was being torn down by a `key`
       further down this file, not re-pointed — and it put D132's landing at risk.) */
    if (visible.length === 0) return
    const query = filtered ? (results?.query ?? null) : null
    const fresh = query !== null && query !== answered.current
    answered.current = query
    setSelected((prev) => {
      if (!fresh && prev !== null && visible.some((row) => row.key === prev)) return prev
      /* RANK BEFORE PILE SIZE (F8): land among `rankedKeys`' own rows first — the same tier
       * the rail just ranked boxes by — falling back to every visible row only when this box
       * holds none of that tier (it was opened by hand, not by the walk). */
      const ranked = visible.filter((row) => rankedKeys.has(row.key))
      const pool = ranked.length > 0 ? ranked : visible
      return (filtered ? landingInFullest(pool) : landingOf(visible))?.key ?? null
    })
  }, [visible, filtered, results, rankedKeys])

  /* THE PERSON POINTS THE WALK SOMEWHERE: a walk still on its way to a card, from a link or a follow, gives way. */
  const direct = useCallback(() => {
    moved.current = true
    setJump(null)
    setWantedCard(null)
  }, [])

  /* One step, in the walk's own order. Both ends stop. */
  const stepSelection = useCallback(
    (delta: 1 | -1) => {
      direct()
      setSelected((prev) => {
        const at = visible.findIndex((row) => row.key === prev)
        if (at === -1) {
          const landing = delta === 1 ? visible[0] : visible[visible.length - 1]
          return landing?.key ?? prev
        }
        return visible[at + delta]?.key ?? prev
      })
    },
    [visible, direct],
  )

  /* The arrow keys, armed on the window so the walk needs no click to arm it. Auto-repeat is
   * the feature: holding Right walks the box. A screen key, so it never steps under a layer. */
  useScreenKeys(
    (event) => {
      if (visible.length === 0) return
      const step = STEPS.find((candidate) => candidate.key === event.key)
      if (step === undefined) return
      if (isTyping(event.target)) return
      event.preventDefault()
      stepSelection(step.delta)
    },
    { repeats: true, inFields: true },
  )

  /* Keep the selected row where it can be seen — within the rail, never by scrolling the page. */
  useEffect(() => {
    const current = listRef.current?.querySelector('[aria-current="true"]')
    if (current instanceof HTMLElement) {
      scrollWithin(current, mapRef.current, jumpRef.current === selected ? 'start' : 'nearest')
    }
    jumpRef.current = null
  }, [selected, visible])

  /* And the selected box, in a box list long enough to scroll — UNLESS a direct press put it
     there (N3, D313): the operator can already see a row they just pressed, so scrolling the
     rail in answer to their own click moves it under the hand that pressed it. */
  useEffect(() => {
    if (skipRailScroll.current) {
      skipRailScroll.current = false
      return
    }
    const current = boxesRef.current?.querySelector('[aria-current="true"]')
    if (current instanceof HTMLElement) scrollWithin(current, boxesRef.current, 'nearest')
  }, [shelf])

  /* The boxes can land after a shelf was chosen (the Deleted boxes shelf reads without them), and they fill the list
     above it: the chosen cell is brought back into view. */
  const boxesListed = shelves.length > 1
  useEffect(() => {
    const current = boxesRef.current?.querySelector('[aria-current="true"]')
    if (current instanceof HTMLElement) scrollWithin(current, boxesRef.current, 'nearest')
  }, [boxesListed])

  /* The deep keys: a React handler on the list, so focus within the list IS the scope. */
  const onListKeys = (event: ReactKeyboardEvent<HTMLUListElement>) => {
    if (event.metaKey || event.ctrlKey || event.altKey) return
    if (isTyping(event.target)) return

    const edge = EDGE_KEYS.find((candidate) => candidate.key === event.key)
    const jumpTo = SECTION_KEYS.find((candidate) => candidate.key === event.key)
    if (edge === undefined && jumpTo === undefined) return

    event.preventDefault()
    direct()

    if (edge !== undefined) {
      const landing = edge.last ? visible[visible.length - 1] : visible[0]
      if (landing !== undefined) setSelected(landing.key)
      return
    }
    if (jumpTo === undefined) return

    setSelected((prev) => {
      const at = sections.findIndex((section) => section.rows.some((row) => row.key === prev))
      if (at === -1) return sections[0]?.first.key ?? prev
      if (jumpTo.delta === 1) return sections[at + 1]?.first.key ?? prev
      const own = sections[at]
      if (own !== undefined && own.first.key !== prev) return own.first.key
      return sections[at - 1]?.first.key ?? prev
    })
  }

  /* A box press changes what the walk is of, scrolls the landing to the top and hands focus
   * to the list, arming the deep keys.
   *
   * D192 (item 2): under a search, the landing is computed off `results` — the
   * search's own cross-box answer — rather than off `inQuery`, which is this box's own
   * matched rows now and can never describe a box being switched TO. `inQuery` still answers
   * for the UNFILTERED case (no query: `next` is always the box already on screen at that
   * point, so `inQuery` — this box's own rows, unfiltered — is exactly right for it). Once
   * the target box's OWN rows land (the box-scoped fetch effect), the "selection follows the
   * filter" effect below re-derives the same answer from `visible` and confirms it — this is
   * what lets the row highlight and the copies list update the instant the press lands,
   * without waiting for that fetch first. */
  const selectShelf = (next: Shelf) => {
    /* A PRESS NAMES THE DRAWER; IT IS NEVER A RE-RANK (D313).
     * Marked before `setShelf` so the row-hold below never stands on
     * the box the operator just left. */
    shelfSource.current = 'manual'
    /* N3: the row named here is a row the operator is already looking at (they just pressed
       it), so the rail's own scroll-into-view effect skips this one run. */
    skipRailScroll.current = true
    direct()
    pressed.current = next
    setShelf(next)
    if (typeof next === 'number') touchBox(next)
    let landingKey: string | undefined
    if (filtered && results !== null) {
      const counts = new Map<string, number>()
      const keyOf = (copy: SearchCopy) => `${copy.place.box}/${copy.place.section ?? '?'}`
      const candidates: SearchCopy[] = []
      for (const group of searchGroups ?? results.groups) {
        for (const copy of group.copies) {
          if (copyShelf(copy) !== next || copy.state === 'moved') continue
          candidates.push(copy)
          if (!copyDeparted(copy)) counts.set(keyOf(copy), (counts.get(keyOf(copy)) ?? 0) + 1)
        }
      }
      let best: SearchCopy | undefined
      let most = 0
      for (const copy of candidates) {
        if (copyDeparted(copy)) continue
        const n = counts.get(keyOf(copy)) ?? 0
        if (n > most) {
          most = n
          best = copy
        }
      }
      landingKey = (best ?? candidates.find((copy) => !copyDeparted(copy)) ?? candidates[0])?.key
    } else {
      const rowsThere = inQuery.filter((row) => shelfOf(row) === next)
      landingKey = landingOf(rowsThere)?.key
    }
    if (landingKey !== undefined) {
      jumpRef.current = landingKey
      setSelected(landingKey)
    }
    listRef.current?.focus(FOCUS)
  }

  /* THE ROW THE WALK STANDS ON — AND IT DOES NOT BLINK OUT WHILE A SEARCH RE-RANK IS
   * FETCHING THE BOX IT MOVED TO (2026-09-19, the owner's "fix the product" ruling;
   * D313).
   *
   * `visible` is `rows` — ONE BOX'S cards since D192 — narrowed to `shelf`. A fresh
   * search answer can move `shelf` to another box on its own (D132), with no press
   * behind it, and `rows` still holds the box before it until that box's own
   * `GET /inventory/<box>` lands. In that window `visible` is EMPTY, this found nothing,
   * `onSelect(null)` reached `Inventory.tsx`, and its `detail` — the whole copies column
   * — was UNMOUNTED and then mounted again when the rows arrived. Measured on the rig
   * with that box read delayed 400ms at 6x CPU throttle: the column was gone for 679ms
   * and came back as the skeleton (D313).
   *
   * THE FIRST FIX HELD THE ROW ACROSS EVERY SHELF CHANGE, AND THAT WAS THE REGRESSION. A
   * PRESS to another drawer, or a walk-to a specific copy elsewhere, produces the exact
   * same shape — `shelf` changes, `rows` lags — but the operator is asking for a
   * DIFFERENT card on purpose. Holding then drew box 2's card under a `Box 7` header
   * with `CardOps` live against it, while the list said "Nothing in box 7 yet" — false,
   * and an operator could act on the wrong box's card. `shelfSource` (declared above,
   * beside `shelfAnswered`) says WHY `shelf` last moved, and only a search re-rank may
   * hold. A press or a walk-to falls straight to `null`, which is the pre-fix behaviour:
   * the detail column blanks rather than lying about whose card it shows. */
  const found = useMemo(
    () => visible.find((row) => row.key === selected) ?? null,
    [visible, selected],
  )
  const held = useRef<Row | null>(null)
  useEffect(() => {
    if (found !== null) held.current = found
  }, [found])
  const awaitingRows = typeof shelf === 'number' && rowsShelf !== shelf
  /* LEAVING THE DELETED SHELF FOR A BOX HOLDS THE SHELF, DIMMED, UNTIL THAT BOX ANSWERS: the press
   * is one change and the box landing is one, never the pane of a card the walk was not on. */
  const wasDeleted = useRef(false)
  useEffect(() => {
    if (shelf === 'deleted') wasDeleted.current = true
    else if (!awaitingRows) wasDeleted.current = false
  }, [shelf, awaitingRows])
  const holdDeleted = shelf !== 'deleted' && awaitingRows && wasDeleted.current
  const onDeleted = buried !== null && (shelf === 'deleted' || holdDeleted)
  const searchReRank = shelfSource.current === 'search'
  /* THE OWNER'S RULING, 2026-09-19: THE PREVIOUS DRAWER STAYS ON SCREEN, DIMMED, WHILE THE NEW
   * ONE IS IN FLIGHT — NEVER BLANK. Before this, `awaitingRows` on a PRESS or a walk-to (never
   * a search re-rank, which already holds via `searchReRank` above) drew nothing at all: no
   * sentence, no spinner, in both the walk list and the copies column. Blank was itself a
   * regression risk — an empty pane invites a second press — and it cost a layout jump when
   * the real rows finally landed and the pane reappeared at its full height.
   *
   * `heldSections` and `heldDetail` are this file's OWN memory of the last box that actually
   * answered, kept beside `held` (the row) above — all three write only when the render is
   * NOT awaiting (this box's rows are its own), so none of them can ever be primed with a
   * partial or in-flight answer. They read as the DISPLAYED content during the wait, never as
   * a claim about the box the header now names — a4f3594b's regression was exactly that claim
   * (box 2's card drawn live under a `Box 7` header), so the dimmed render below is marked
   * `aria-busy` and stripped of every pointer and keyboard path to it (`.browse-list[aria-busy]`
   * / `.browse-card[aria-busy]` in BoxBrowse.css), on top of being visually dimmed to
   * `--bn-disabled`. It is a transition, not a claim. */
  const heldSections = useRef<readonly Section[]>([])
  useEffect(() => {
    /* THE DELETED SHELF HOLDS NO ROW OF `rows`, so standing on it must not blank the memory a
       press to the next box dims. */
    if (!awaitingRows && shelf !== 'deleted') heldSections.current = sections
  }, [sections, awaitingRows, shelf])
  const heldDetail = useRef<ReactNode>(null)
  useEffect(() => {
    if (found !== null && detail != null) heldDetail.current = detail
  }, [found, detail])
  /* THE LIST'S OWN HEIGHT, HELD THROUGH THE SAME WINDOW (this collision's fix, found merging
   * against a27c811f/b8bd679b, 2026-09-19). `heldSections` above keeps the CONTENT identical
   * through a press — the same three rows, dimmed — but the list's rendered HEIGHT still
   * depends on `.browse-box-head` and `.browse-status` above it in the SAME viewport-capped
   * flex column (`.browse-map`'s `max-height`), and those differ BY BOX for reasons that have
   * nothing to do with the list: a census with more figures, a name that wraps, more sections,
   * a ticked selection, a taller status line. When the outgoing box's own head+status needed
   * more of that shared budget than the incoming box's does, `.browse-list`'s `flex: 0 1 auto`
   * gives up the difference and its min-height floor absorbs the rest — so the SAME held rows
   * render shorter under the old box and spring back to their natural height the instant the
   * header switches to the new one, before a single new row has landed. Held content at a
   * height that moves for a reason unrelated to the content is the same regression a27c811f
   * fixed one layer up, so it gets the same medicine: `heldListHeight` is the list's own last
   * MEASURED height while it was still answering for ITS OWN box, PINNED as an explicit
   * `height` (not `minHeight` — the new box's own budget can be LARGER too, and the point is
   * that the held rows render at the SAME height either way) for exactly the `awaitingRows`
   * window, and released the instant the new box's rows land, so the new box's own steady
   * state is never constrained by the old one's. */
  const heldListHeight = useRef<number | null>(null)
  useLayoutEffect(() => {
    if (!awaitingRows) heldListHeight.current = listRef.current?.getBoundingClientRect().height ?? null
  })
  const listHoldStyle: CSSProperties | undefined =
    awaitingRows && heldListHeight.current !== null ? { height: heldListHeight.current } : undefined
  /* THE WALK LIST'S OWN DISPLAYED CONTENT — the last box that answered, while this one has
   * not. `sections` itself goes empty the instant `shelf` moves (D192: `rows` is one box's
   * cards, and `onShelf` narrows by the NEW `shelf` before the new box's own read lands), so
   * reading `sections` straight through the wait is what drew nothing at all. */
  const displaySections = awaitingRows ? heldSections.current : sections
  /* THE WALK HAS NOTHING TO STAND ON ONLY WHEN THERE IS NOTHING THERE AND THE BOX HAS SAID SO.
   * Two different gaps close here and both of them used to unmount the copies column, and
   * both are scoped to `searchReRank` for the reason above. The box the walk moved to has
   * not answered yet (`awaitingRows`, `visible` empty). Or its rows HAVE landed and
   * `selected` is still the key from the box before — `visible` is full, this finds
   * nothing, and the landing effect above re-points `selected` in the very next effect
   * pass. A single render of `null` is enough to destroy `CopiesPanel` and its answer, so
   * neither gap may produce one WHILE THE MOVE WAS A RE-RANK. Null is reserved for the
   * honest case: the shelf has answered and holds no row to walk, or the shelf changed by
   * a press or a walk-to and the panel is honestly between cards. */
  const selectedRow = found ?? (visible.length === 0 && !awaitingRows ? null : searchReRank ? held.current : null)
  /* THE CARD PANEL'S OWN DISPLAYED ROW AND DETAIL (owner's ruling, 2026-09-19), scoped to the
   * one case `searchReRank` does not already cover — a search re-rank still holds via
   * `selectedRow` itself, above. A press or a walk-to falls straight to `null` there on
   * purpose (the a4f3594b fix), so this is the one place that stands the previous row back
   * up — DIMMED, never as a claim about the box now named — while that box's own rows are in
   * flight. */
  /* AND THE RENDER AFTER THE ROWS LAND (D313, class B). The rows landed and `selected` is re-pointed, but the screen
   * above learns the new row from `onSelect`, an effect, so for one render `detail` is still null
   * and the copies column unmounted. The old pane stands, dimmed, until the screen catches up. */
  const detailLag = found !== null && detail == null && heldDetail.current !== null
  const dimPanel = held.current !== null && ((awaitingRows && selectedRow === null) || detailLag)
  const panelRow = dimPanel ? held.current : selectedRow
  const panelDetail = dimPanel ? heldDetail.current : detail
  const standDown = useStandDown(panelRow?.card ?? null)
  /* THE HERO'S FIGURES STAND WITH THE ROW. They come from the screen above, which knows only the
   * selected card's search group, so they go null the instant the press lands and the hero would
   * lose its figures column (28px) while the dimmed row above them stands. `useHeld` keeps the
   * last figures for exactly the `dimPanel` window (D313, class B). */
  const panelFigures = useHeld(figures, dimPanel)
  const panelFiguresPending = useHeld(figuresPending, dimPanel)
  const panelFiguresEmpty = useHeld(figuresEmpty, dimPanel)
  const panelFiguresNote = useHeld(figuresNote, dimPanel)
  const panelMoved = useHeld(movedWhere, dimPanel)
  /* A moved record whose trail the screen above has not handed down yet is still being read. */
  const panelWhere: MovedWhere | undefined =
    panelRow === null || panelRow.card.state !== 'moved'
      ? undefined
      : panelMoved?.of === panelRow.key
        ? panelMoved
        : { of: panelRow.key, at: 'reading' }

  /* What Manage box may narrow a Move or a Claims write to: this box's cards, by section
   * and in box order, off every row of the shelf and not the filtered list. */
  const manageCards = useMemo<PickGroup[]>(() => {
    if (rows === null || typeof shelf !== 'number') return []
    const mine = rows.filter(
      (row) =>
        row.card.box === shelf &&
        typeof row.card.index === 'number' &&
        Number.isFinite(row.card.index),
    )
    return sectionsOf(mine).map((section) => ({
      key: section.key,
      title: section.title,
      cards: section.rows.map((row) => {
        const name = nameOf(row.card)
        return {
          index: row.card.index as number,
          cid: row.card.cid,
          label: name === null ? rowSlot(row) : `${rowSlot(row)} ${name}`,
          name,
          departed: hasDeparted(row.card),
          game: row.card.game,
        }
      }),
    }))
  }, [rows, shelf])
  const managedBox = heldManage?.record ?? shelfBox
  const manage = managing !== null && managedBox !== null && heldAs(managedBox) === managing
  const shutManage = useCallback(() => {
    setManaging(null)
    setHeldManage(null)
  }, [])
  /* Where another box is drawn, or the sheet's box is gone, the sheet is shut for good: a walk back does not raise it. */
  useEffect(() => {
    if (managing !== null && !manage) shutManage()
  }, [managing, manage, shutManage])

  const isOpen = (section: Section) => opened.includes(section.key)
  const anyExpanded = sections.some((section) => opened.includes(section.key))

  const toggleAllSections = () =>
    setOpened(anyExpanded ? [] : sections.map((section) => section.key))

  const toggleSection = (section: Section) =>
    setOpened((held) =>
      held.includes(section.key)
        ? held.filter((key) => key !== section.key)
        : [...held, section.key],
    )

  /* The section the mark lands in is opened as a consequence of the move — including the
   * first one, so the walk never arrives with its selection hidden. A fold the operator asked
   * for is not undone on a re-read, because a re-read does not move the selection. */
  const openedFor = useRef<string | null>(null)
  /* ONLY A MOVE THE OPERATOR MADE OPENS A SECTION. The landing's own pick (the first card, a
   * reload re-point) shows in the pane but leaves its row folded, so the list lands shut. A
   * named card (`jump`) opens its own section where it lands. */
  const moved = useRef(false)
  useEffect(() => {
    const deliberate = moved.current
    moved.current = false
    if (!deliberate || selected === null || selected === openedFor.current) return
    const holding = sections.find((section) => section.rows.some((row) => row.key === selected))
    if (holding === undefined) return
    openedFor.current = selected
    setOpened((held) => (held.includes(holding.key) ? held : [...held, holding.key]))
  }, [selected, sections])

  /* A search opens every section it matches into. */
  useEffect(() => {
    if (!filtered) return
    setOpened((held) => {
      const shut = sections.filter((section) => !held.includes(section.key))
      return shut.length === 0 ? held : [...held, ...shut.map((section) => section.key)]
    })
  }, [filtered, sections])

  /* And gives it back when the query goes — folding everything but the section holding the
   * selection, so a cleared search leaves the walk showing the card the pane shows. */
  const latest = useRef({ sections, selected })
  latest.current = { sections, selected }
  const wasFiltered = useRef(false)
  useEffect(() => {
    if (filtered) {
      wasFiltered.current = true
      return
    }
    if (!wasFiltered.current) return
    wasFiltered.current = false
    const { sections: now, selected: mark } = latest.current
    const holding = now.find((section) => section.rows.some((row) => row.key === mark))
    setOpened(holding === undefined ? [] : [holding.key])
  }, [filtered])

  /* A jump is accepted here and landed below. `jumpBox` rides beside `jump` in a ref rather
   * than in state: it is read once, synchronously, the moment the jump effect below needs to
   * switch shelves, and giving it its own state would be a second trigger for the same
   * effect to chase. */
  const jumpBox = useRef<number | null>(null)

  /* THE CARD THE HASH NAMED, walked to once its box's rows have landed. The same `jump` a
     copies-list press takes, so the box, the fold, the mark and the scroll arrive together.

     READ ON EVERY HASH CHANGE INSIDE `#/inventory`, NOT ONLY ON MOUNT. Review's pill is a link,
     and a second pill pressed while this screen is already open changes the hash without a new
     mount; reading the hash once left the walk on the first card. A card in another box moves
     the walk to that box first (its `box=`), and this runs again when that box's rows land. */
  const [wantedCard, setWantedCard] = useState<{ cid: string; box: number | null } | null>(() => {
    const cid = cardParam()
    return cid === null ? null : { cid, box: boxParam() }
  })
  useEffect(() => {
    const onHash = () => {
      if (!window.location.hash.startsWith('#/inventory')) return
      const cid = cardParam()
      if (cid !== null) setWantedCard({ cid, box: boxParam() })
    }
    window.addEventListener('hashchange', onHash)
    return () => window.removeEventListener('hashchange', onHash)
  }, [])
  useEffect(() => {
    if (wantedCard === null || rows === null) return
    const row = rows.find((candidate) => candidate.card.cid === wantedCard.cid)
    if (row === undefined) {
      const box = wantedCard.box
      if (box !== null && box !== shelf && shelves.includes(box)) {
        /* A NAMED CARD, NEVER A RE-RANK — `selectShelf`'s own reason (D313). */
        shelfSource.current = 'manual'
        setShelf(box)
      }
      return
    }
    setWantedCard(null)
    jumpBox.current = typeof row.card.box === 'number' ? row.card.box : null
    setJump(row.key)
  }, [rows, wantedCard, shelf, shelves])
  /* `#/inventory?q=<text>`, SEEDED ONCE (D293): the set view's own tap, for a card
   *  whose `box` will not coerce — `qParam` above says why `card=<cid>` cannot aim a row
   *  for it. Read once, on mount, never again: a second link pressed while this screen is
   *  already open would otherwise overwrite whatever the operator has since typed. */
  const seededQuery = useRef(false)
  useEffect(() => {
    if (seededQuery.current) return
    seededQuery.current = true
    const text = qParam()
    if (text !== null) {
      setQuery(text)
      const card = pickParam()
      if (card !== null) setChosenCard({ query: text, card })
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  /* The typed text rides in the address (`q`, D285), so a reload restores it. The first run is
     skipped: the seed above has not yet read the `q` a link carried. */
  const wroteQuery = useRef(false)
  useEffect(() => {
    if (!wroteQuery.current) {
      wroteQuery.current = true
      return
    }
    patchViewQuery({
      q: query.trim() === '' ? null : query,
      /* THE CARD CHOSEN FOR THIS TEXT, read off the state and not off `resolvedCard`: a reload
         has no answer yet, and a card that is not in the answer yet must not be erased from
         the address while it waits. */
      pick: chosenCard !== null && chosenCard.query === query ? chosenCard.card : null,
    })
  }, [query, chosenCard])
  /* A search asked for from above. After the seed, so the asked name outranks the address's old text. Where the search
     already holds that name no answer changes, so the press shows the search: its field takes the cursor, the name
     selected. `pointed` waits for a collapsed rail to draw the field. */
  const searchedAt = useRef(0)
  const [pointed, setPointed] = useState(0)
  useEffect(() => {
    if (searchAsked === undefined || searchAsked === null || searchedAt.current === searchAsked.at) return
    searchedAt.current = searchAsked.at
    direct()
    shutManage()
    if (searchAsked.text !== query) {
      setQuery(searchAsked.text)
    } else if (phone) {
      searchOnOpen.current = true
      setRailOpen(true)
    } else {
      setRailCollapsed(false)
      setPointed(searchAsked.at)
    }
  }, [searchAsked, direct, setQuery, query, phone, shutManage])
  useEffect(() => {
    if (pointed === 0) return
    searchInput.current?.focus()
    searchInput.current?.select()
  }, [pointed])
  useEffect(() => {
    if (goTo === undefined || goTo === null) return
    if (askedAt.current === goTo.at) return
    askedAt.current = goTo.at
    /* `selected` and `shelf` outlive a failed read of the cards, which draws no row. */
    if (goTo.from !== undefined && !goTo.from.some((place) => place.key === selected && place.box === shelf)) return
    /* A press that asks for a card shuts the sheet, which would cover it. A follow after an Undo asks for nothing, so
       it leaves an open sheet and the walk under it as they are. */
    if (goTo.from === undefined) shutManage()
    else if (manage) return
    setWantedCard(null)
    jumpBox.current = goTo.box
    setJump(goTo.key)
  }, [goTo, selected, shelf, manage, shutManage])

  /* Walk to the card something outside asked for: the box, the fold, the mark and the scroll
   * in one batch. A query that hides the target is dropped rather than the jump.
   *
   * D192: `rows` now holds only the CURRENT box's cards, so
   * a jump to a copy in a DIFFERENT box can no longer find it there by scanning `rows` the way
   * it used to when `rows` held the whole store. `goTo.box` (carried by the caller, which
   * already knows it — `Inventory.tsx`'s `walkTo` reads it off the `SearchCopy` the press
   * came from) is switched to FIRST when the target is not on the current shelf; `jump` is
   * left set, so the next run of this effect, once that box's `rows` has landed and really
   * contains the target, finishes the section-opening/selection/scroll work below. */
  useEffect(() => {
    if (jump === null) return
    if (rows === null) return
    const row = rows.find((candidate) => candidate.key === jump)
    if (row === undefined) {
      const landing = jumpBox.current
      if (typeof landing === 'number' && landing !== shelf) {
        /* A WALK-TO NAMES ONE CARD, NEVER A RE-RANK — same reasoning as `selectShelf`
         * (D313). */
        shelfSource.current = 'manual'
        setShelf(landing)
        return
      }
      /* `rows` MUST ACTUALLY BE THIS SHELF'S OWN BEFORE GIVING UP. `shelf` alone catching up
       * to `landing` re-runs this effect on the very next render, while `rows` is still the
       * PREVIOUS shelf's stale data — the fetch for the new shelf has not landed yet. Without
       * this check the jump was abandoned right there, before the box it just switched to had
       * any chance to answer. */
      /* AND NO READ IS OUT: a card a write has just put here is in the re-read, not in the rows on screen. */
      if (rowsShelf !== shelf || rowsReading.current) return
      setJump(null)
      return
    }
    if (!inQuery.some((candidate) => candidate.key === jump)) {
      if (!searching) setJump(null)
      /* A search still being read may name the card: only an answer that leaves it out drops the query. */
      else if (!loading) setQuery('')
      return
    }
    const landing = shelfOf(row)
    const holding = sectionsOf(inQuery.filter((candidate) => shelfOf(candidate) === landing)).find(
      (section) => section.rows.some((candidate) => candidate.key === jump),
    )
    if (holding !== undefined) {
      setOpened((held) => (held.includes(holding.key) ? held : [...held, holding.key]))
    }
    /* This `landing` is already the current shelf in the ordinary case — `row` came from
     * `rows`, which is box-scoped (D192) — so this rarely moves `shelf` at all. Marked
     * `'manual'` anyway for the one path where it can (a target found through `inQuery`
     * on a shelf the box-scoped fetch has not caught up to): a walk-to is always a named
     * card, never a re-rank, and the row-hold below must not stand on a superseded box. */
    shelfSource.current = 'manual'
    setShelf(landing)
    if (typeof landing === 'number') touchBox(landing)
    jumpRef.current = jump
    setSelected(jump)
    listRef.current?.focus(FOCUS)
    setJump(null)
  }, [jump, rows, rowsShelf, inQuery, searching, loading, setQuery, shelf])

  useEffect(() => {
    onSelect?.(selectedRow)
  }, [selectedRow, onSelect])

  /* The selected card's run, read on each visit and on the band's Try Again, as the band reads it, so Details and the
   * band say one thing. `getPricing` keeps the table for every screen that draws off it and shares an open read, so the
   * two send one request; a sale or a re-shoot changes no reading; a join drops it there. */
  const pricedRun = selectedRow?.card.run ?? null
  useEffect(() => {
    if (pricedRun === null) return
    let live = true
    getPricing(pricedRun)
      .then((payload) => {
        if (live) setPriced((held) => ({ ...held, [pricedRun]: marketTable(payload) }))
      })
      .catch((error: unknown) => {
        const why =
          describeFailure(error).code === 'pricing_not_written'
            ? 'join this run'
            : 'could not be read'
        if (live) setPriced((held) => ({ ...held, [pricedRun]: { kind: 'absent', why } }))
      })
    return () => {
      live = false
    }
  }, [pricedRun, reloads, marketRetries])

  /* The phone's sheet closes once a card is chosen; the box picker keeps it open. */
  const pickRow = (key: string) => {
    direct()
    onRowPress?.(key)
    setSelected(key)
    if (phone) setRailOpen(false)
  }

  const selectedLabel = panelRow === null ? null : positionLabel(panelRow.card)
  const at = visible.findIndex((row) => row.key === selected)
  const boxMap = useMemo(() => new Map(boxRecords.map((record) => [record.box, record])), [boxRecords])
  /* The box list: every reachable shelf, and under a query the boxes with no match, dimmed. */
  const cells = useMemo(() => {
    const out: { shelf: Shelf; reachable: boolean }[] = shelves.map((s) => ({ shelf: s, reachable: true }))
    if (filtered || facetActive) {
      for (const record of boxRecords) {
        if (!shelves.includes(record.box)) out.push({ shelf: record.box, reachable: false })
      }
      out.sort((a, b) => {
        if (typeof a.shelf === 'number' && typeof b.shelf === 'number') return order(a.shelf, b.shelf)
        if (typeof a.shelf === 'number') return -1
        if (typeof b.shelf === 'number') return 1
        return String(a.shelf).localeCompare(String(b.shelf))
      })
    }
    return out
  }, [shelves, filtered, facetActive, boxRecords, order])

  const shelfName = shelfBox?.name ?? null
  const shelfChip =
    shelf === null ? 'Boxes' : shelfLabel(shelf, shelfName)

  // ---------------------------------------------------------------------------- which card

  /* EVERY WAY OF CLOSING THE PICK WITHOUT A CHOICE MEANS SHOW ALL (Esc, Tab, a press outside,
     the Show All option, the count line's press while it is open): none of them ever narrows
     the list. Focus goes back to the field when the pick was closed from the keyboard. */
  const showAllCards = useCallback(
    (returnFocus: boolean) => {
      setCardPickAsked(null)
      if (resolvedCard !== null) {
        setChosenCard(null)
        setChosenVariant(null)
      }
      if (returnFocus) searchInput.current?.focus()
    },
    [resolvedCard],
  )
  const chooseCard = (value: string) => {
    if (value === SHOW_ALL_CHOICE) {
      showAllCards(true)
      return
    }
    setCardPickAsked(null)
    /* A printing picked among another card's groups means nothing for this one. */
    if (value !== resolvedCard) setChosenVariant(null)
    setChosenCard({ query, card: value })
    searchInput.current?.focus()
  }
  const cardPickOptions = useMemo<readonly PickOption[]>(
    () => [
      ...cardChoices.map((choice) => ({ value: choice.card, label: choice.card, text: choice.card, count: choice.copies, noun: COPY_NOUN })),
      { value: SHOW_ALL_CHOICE, label: 'Show All', wayOut: true },
    ],
    [cardChoices],
  )
  const cardPickSelected = useMemo(() => new Set(resolvedCard === null ? [] : [resolvedCard]), [resolvedCard])
  /* The press is offered only on an answer that names two cards or more, and not while a card
     is already chosen (the count line then says which, and Show All undoes it). */
  const canAskCard = !loading && cardChoices.length >= 2 && resolvedCard === null

  // ---------------------------------------------------------------------------- the rail

  /* The card pane says that nothing that matches is in stock, with its own press to show sold cards, so the warning in
   * the rail keeps its sentence and drops the second press. On a phone the two are never both on screen. */
  const paneOffersSold = !phone && hidesGone && !onDeleted && !chooserActive && panelRow === null

  const rail = (
    <RailFrame ref={mapRef} className="browse-map bn-narrow-column">
      {/* THE KIT'S FILTER BAR (FLT-09): the search, the three facets in any order and the one
          count line. In stock only sits in the Filters menu, its resting state on. The rail is narrow, so the facets sit behind one Filters
          press: a popover beside it on a desk, a sheet on a phone. */}
      {/* While the boxes are unread there is no box to search or count, so the rail draws the deleted boxes alone. */}
      {unread !== null ? null : (
      <FilterBar
        className="browse-filterbar"
        facets={countedFacets}
        value={facetValue}
        onChange={setFacetValue}
        compact={phone ? 'sheet' : 'popover'}
        search={{
          query,
          onChange: setQuery,
          loading,
          failure: searchFailure,
          onRetry: reloadSearch,
          /* ENTER ASKS WHICH CARD when the answer names two or more by name (`cardPickOpen`
             opens it once the answer is in); on one card it does nothing new. */
          onEnter: () => setCardPickAsked(query),
          inputRef: searchInput,
          /* N5: `SearchField`'s own default, "Card name, number or SKU", cut to "Card na" in
             the rail's own narrow column at 720 and 820 — a raw clip, no ellipsis, off the
             native `placeholder` attribute. Shorter here, where the column is narrowest. It carries the
             box count, so the count line stays quiet until a search or pick narrows the list. */
          placeholder: `Search ${count(boxRecords.length, 'box', 'boxes')}`,
        }}
        count={{
          /* While the chooser is pending, `reachableCount` reads `activeGroups` — which is
           * empty on purpose (see `chooserMatchesByShelf` above) — so this line said "0 of
           * N boxes" over a search that had, in fact, found every box it named. */
          shown: chooserActive ? chooserMatchesByShelf.size : reachableCount,
          total: boxRecords.length,
          noun: { one: 'box', many: 'boxes' },
          quietAtRest: true,
          card: resolvedCard === null ? undefined : { name: resolvedCard, onShowAll: () => showAllCards(false) },
          onAsk: canAskCard ? () => (cardPickOpen ? showAllCards(false) : setCardPickAsked(query)) : undefined,
          lineRef: countLine,
        }}
        sort={{
          options: [
            { key: 'recent', label: 'Most recent' },
            { key: 'value', label: 'Value', asc: 'Lowest first', desc: 'Highest first', first: 'desc' },
          ],
          value: sort,
          onChange: setSort,
          defaultValue: { key: 'recent', dir: 'desc' },
        }}
        /* UX-254 (owner's ruling): the words, never the meaning. "In stock only" lives in the
           filter menu now; checked still folds a departed copy away, on by default
           (`storedHideSold`), and the count is still what it hides. It is the resting state
           (`defaultChecked`), so the badge and the count line mark only showing sold cards. */
        hide={
          onShelf.length === 0 || onHideSold === undefined
            ? undefined
            : {
                checked: hideSold,
                onChange: (next) => {
                  if (next !== hideSold) onHideSold()
                },
                label: 'In stock only',
                /* A zero here leaves out the rows in other boxes, so the live press draws no figure. */
                count: hiddenBySold > 0 ? hiddenBySold : undefined,
                empty: nothingToHide,
                defaultChecked: true,
              }
        }
        beside={
          phone ? undefined : (
            <IconButton
              icon="panelLeft"
              label="Collapse the Box Rail"
              className="browse-rail-toggle"
              onClick={() => setRailCollapsed(true)}
            />
          )
        }
      />
      )}
      {/* THE PICK OPENS UNDER THE COUNT LINE, as wide as the rail (the field box is 42px narrower
          than the line and would leave the end of its press showing). Focus goes back to the
          field, not the anchor, so the caller sets where it lands. The kit's own narrowing entry is
          off: the search field above already narrows the list. */}
      {cardPickOpen && unread === null ? (
        <PickPanel
          id={cardPickId}
          label="Which Card?"
          narrowable={false}
          startAtFirst
          options={cardPickOptions}
          selected={cardPickSelected}
          multiple={false}
          anchor={countLine}
          onPick={chooseCard}
          onClose={showAllCards}
        />
      ) : null}

      {/* SAY WHEN THE BEST MATCH IS SOLD (the owner, 2026-09-27, F8): the top-ranked answer
          can be out of stock while a weaker match still has copies, and a hand searching for
          it should be told rather than left to notice the pile silently reordered under a
          card it never asked for. `Hide sold` is the ONE control that reveals it — no second
          toggle. */}
      {!topTierSoldOut || unread !== null ? null : (
        <Notice
          tone="warn"
          compact
          className="browse-topsold"
          title={`${topTierLabel}: ${count(topTierCopies.length, 'copy', 'copies')}, ${topTierGone}`}
          action={
            !hideSold || onHideSold === undefined || paneOffersSold ? undefined : (
              <Button size="sm" onClick={onHideSold}>
                Show sold cards
              </Button>
            )
          }
        />
      )}

      {sort.key !== 'value' || valueFailure === null || unread !== null ? null : (
        <FailureNotice
          failure={valueFailure}
          title="Could not read the box values."
          onRetry={() => {
            setValueBusy(true)
            setValueAsked((n) => n + 1)
          }}
          busy={valueBusy}
          retryLabel="Try Again"
          compact
        />
      )}

      {cells.length === 0 ? null : (
        <div className="browse-boxes bn-panel" role="group" aria-label="Choose a box to walk" ref={boxesRef}>
          {cells.map(({ shelf: cell, reachable }) => {
            const record = typeof cell === 'number' ? boxMap.get(cell) : undefined
            const onHand = record ? (record.on_hand ?? record.cards - record.sold - record.retired - record.moved) : null
            const pct = record && record.cards > 0 && onHand !== null ? Math.round((onHand / record.cards) * 100) : 0
            /* Under a search the facet cells count cards the search left out, so only its own tally answers. */
            const matches = filtered ? matchesByShelf.get(cell) : typeof cell === 'number' ? facetMatchesByBox.get(cell) : undefined
            const noMatch = goneShelves.has(cell) ? 'None in stock' : 'No match'
            /* The chooser's own unresolved count for this shelf — see `chooserMatchesByShelf`'s
             * own header. `undefined` off the chooser too, so the ordinary "No match" still
             * runs when this genuinely holds none. */
            const pending = chooserActive ? chooserMatchesByShelf.get(cell) : undefined
            return (
              <button
                key={String(cell)}
                /* A box that waits on a pick is off and still readable; one with nothing to open is faded. */
                className={pending === undefined ? 'browse-boxcell bn-unreached' : 'browse-boxcell'}
                type="button"
                aria-label={
                  cell === 'pooled'
                    ? 'Pooled cards, which have no box'
                    : cell === 'unplaced'
                      ? 'Records with no readable box'
                      : cell === 'deleted'
                        ? 'Records from deleted boxes'
                      : /* The bare figure in `.browse-boxcell-count` (`record.cards`) has no
                         unit of its own — a screen reader would otherwise read the button's
                         name and then a naked number. Naming it here, in the one aria-label
                         the button already carries, rather than a second aria-label on the
                         count span, which a button's own explicit aria-label would swallow
                         (S16). */
                        `${shelfLabel(cell, record?.name)}${record ? `, ${record.cards.toLocaleString()} captured` : ''}`
                }
                aria-current={cell === shelf ? 'true' : undefined}
                disabled={!reachable}
                onClick={() => selectShelf(cell)}
              >
                {/* NO NUMBER TILE (D132). The name is how the owner knows a drawer, the index
                    is how the store keys it; an unnamed box still reads `Box N` in the name
                    column and every cell's accessible name still says `Box N`. The two pseudo
                    shelves keep their glyph, which was never a number. */}
                {typeof cell === 'number' ? null : (
                  <span className="browse-boxcell-glyph">
                    <Icon name={cell === 'pooled' ? 'layers' : cell === 'deleted' ? 'headstone' : 'alert'} size={14} />
                  </span>
                )}
                <span className="browse-boxcell-text">
                  <span
                    className="browse-boxcell-name"
                    data-typed={typeof cell === 'number' ? '' : undefined}
                    title={typeof cell === 'number' ? boxTitle(record?.name, cell) : shelfLabel(cell)}
                  >
                    {typeof cell === 'number' ? boxTitle(record?.name, cell) : shelfLabel(cell)}
                  </span>
                  {/* The lock beside the row already says sealed; the meta keeps to the count. */}
                  <span className="browse-boxcell-meta">
                    {/* ONE LABEL FOR "NO MATCH HERE" (UX-261), whether a search or a filter
                        left the box out. A box whose matches Hide sold folded away says so instead
                        (`goneShelves`), the open box too: it stays drawn with nothing in it counted.
                        Sorted by value and not searching, the meta is the
                        one figure that sort is actually about (D221: `Money`, never a plain
                        string, or this dollar sign sits in the wrong face). */}
                    {!reachable
                      ? pending !== undefined
                        ? `${count(pending, 'copy', 'copies')}, ${multiGroup ? 'pick a printing' : 'pick one'}`
                        : noMatch
                      : matches !== undefined
                      ? `${count(matches, 'match', 'matches')}`
                      : (filtered || facetActive) && typeof cell === 'number'
                      ? noMatch
                      : record && sort.key === 'value' && typeof cell === 'number'
                        ? valueByBox === null
                          ? valueFailure === null ? 'Reading value' : 'Value not read'
                          : valueByBox.has(cell) ? <Money value={valueByBox.get(cell)} /> : 'no reading'
                        : record
                          ? <span data-value>{(onHand ?? 0).toLocaleString()} on hand</span>
                          : cell === 'pooled'
                            ? 'a count, not a location'
                            : cell === 'unplaced'
                              ? 'no position at all'
                              : cell === 'deleted'
                                ? `${(buried?.length ?? 0).toLocaleString()} records`
                                : ''}
                  </span>
                </span>
                {record ? (
                  <span className="browse-boxcell-bar" aria-hidden="true">
                    <span style={{ width: `${pct}%` }} />
                  </span>
                ) : null}
                {record ? <span className="browse-boxcell-count">{record.cards.toLocaleString()}</span> : null}
              </button>
            )
          })}
        </div>
      )}

      {onDeleted ? (
        <DeletedWalk buried={buried} selected={shownDeletedKey} onPick={setDeletedKey} dimmed={holdDeleted} />
      ) : shelf === null || shelf === 'deleted' ? null : (
        <div className="browse-walk bn-panel">
          <div className="browse-box-head">
            {shelfBox !== null ? (
              <BoxIdentity
                record={shelfBox}
                at={
                  selectedRow !== null && selectedRow.card.box === shelfBox.box
                    ? (selectedRow.card.place?.fraction ?? null)
                    : null
                }
                currentSection={
                  selectedRow !== null && selectedRow.card.box === shelfBox.box
                    ? (selectedRow.card.place?.section ?? null)
                    : null
                }
                actions={
                  <IconButton
                    size="sm"
                    icon="settings"
                    label="Manage"
                    className="browse-manage"
                    aria-haspopup="dialog"
                    onClick={() => setManaging(heldAs(shelfBox))}
                  />
                }
              />
            ) : shelf === 'pooled' ? (
              <div className="browse-shelfnote">
                <span className="boxops-identity-num">Pooled</span>
                <p>A count, not a location. These cards have no box, section or card position.</p>
              </div>
            ) : (
              <div className="browse-shelfnote">
                <span className="boxops-identity-num">No box</span>
                <p>These cards have no box or place the store can read.</p>
              </div>
            )}
          </div>

          <div className="browse-status">
            {sections.length < 2 ? (
              /* Under a search the match sentence carries the local count; a second one is noise. */
              searching ? null : (
                <span className="browse-status-text">
                  {count(visible.length, 'card')}
                </span>
              )
            ) : (
              <button className="browse-quiet" type="button" onClick={toggleAllSections}>
                <Icon name={anyExpanded ? 'fold' : 'unfold'} size={12} />
                {/* THE HEADERS BELOW ALREADY COUNT THE SECTIONS (cut list #11, UX-269). */}
                {anyExpanded ? 'Collapse' : 'Expand'}
              </button>
            )}
            {/* A space, so the press and the count beside it are two words in the text. The row is flex and draws none. */}
            {' '}
            {searching && loading ? <span className="browse-status-text">Looking…</span> : null}
            {/* No "nothing matches" line here when this box's own matches are zero — that
                condition always coincides with `visible.length === 0 && filtered` below,
                which draws the `EmptyState` with the same message and a way to clear the
                search besides. Two "no matches" strings stacked for one empty result was
                the actual defect; the count line stays for the case this box DOES have
                matches, which the EmptyState never covers. */}
            {searching && !loading && results !== null && matchCount > 0 ? (
              <span className="browse-status-text">
                {matchCount} of {rows?.length ?? 0} match
              </span>
            ) : null}


          </div>

          {/* EVERY EMPTY STATE BELOW IS GATED ON `!awaitingRows` TOO (the review that caught
              PR #404's regression). `visible.length === 0` is also true for the length of a
              shelf switch — a press, a walk-to, OR a search re-rank — because `rows` still
              answers for the box before it (D192). Without the gate a press from box 2 to
              box 7 drew "Nothing in box 7 yet" while box 7 held three cards, which is a
              false sentence an operator could act on. Nothing is drawn while `awaitingRows`
              is true; the honest empty state waits for the shelf to actually answer. */}
          {visible.length === 0 && !awaitingRows && !filtered && !facetActive && shelfBox !== null ? (
            <div className="browse-empty">
              <EmptyState
                icon="box"
                title={`Nothing in ${shelfLabel(shelfBox.box, shelfBox.name)} yet`}
                body="Capture a card, or manage the box above."
                actions={
                  <Button size="sm" icon="camera" onClick={() => (window.location.hash = '#/capture')}>
                    Capture into this box
                  </Button>
                }
              />
            </div>
          ) : null}

          {/* NO SECOND "NOTHING MATCHES" HERE (UX-260): the card pane says it once, with the
              one Clear. */}

          {/* D213: the filter narrowed this box to nothing, told apart from a search's own
              empty state above — clearing the filter is a different action from clearing
              the search box, so the two never share one button. Where no box holds the filter,
              the card pane says so once. */}
          {visible.length === 0 && !awaitingRows && !filtered && facetActive && !filterHoldsNone ? (
            <div className="browse-empty">
              {/* Matches on this box that Hide sold folded away (`onShelf` holds them) are not "no card". */}
              <EmptyState
                icon="filter"
                title={onShelf.length > 0 ? 'Nothing that matches is in stock' : 'Nothing here matches the filter'}
                body={
                  onShelf.length > 0
                    ? `Every card in ${shelfLabel(shelf, shelfName)} that matches the filter is sold, retired or moved.`
                    : `No card in ${shelfLabel(shelf, shelfName)} matches the game, set or rarity chosen.`
                }
                actions={
                  <>
                    {onShelf.length > 0 && onHideSold !== undefined ? (
                      <Button size="sm" onClick={onHideSold}>Show sold cards</Button>
                    ) : null}
                    <Button size="sm" icon="x" words="only-primary" onClick={() => setFacetValue({})}>
                      Clear the filter
                    </Button>
                  </>
                }
              />
            </div>
          ) : null}

          {displaySections.length === 0 ? null : (
            <ul
              className="browse-list"
              /* THE PHONE'S BOX SHEET OPENS ON THE LIST (UX-253): its overlay focuses this first,
                 not the search, whose keyboard would cover the list the sheet was opened for. */
              data-autofocus=""
              ref={listRef}
              style={listHoldStyle}
              tabIndex={awaitingRows ? -1 : 0}
              aria-label="Captured cards, in box-walk order"
              aria-keyshortcuts="ArrowLeft ArrowRight PageUp PageDown Home End X"
              onKeyDown={awaitingRows ? undefined : onListKeys}
              aria-busy={awaitingRows ? 'true' : undefined}
              data-dimmed={awaitingRows ? 'true' : undefined}
            >
              {/* OWNER'S RULING, 2026-09-19: while `awaitingRows`, `displaySections` is
                  `heldSections` — the last box that answered — never the live (empty)
                  `sections`. Every row below still comes off the SAME `Row` objects the
                  live walk would use once they exist; nothing here is invented. The
                  `aria-busy`/`data-dimmed` pair above and `tabIndex={-1}` /
                  `onKeyDown={undefined}` close the one path a stale row could still act
                  on: BoxBrowse.css's `[aria-busy='true']` rule dims it and drops
                  `pointer-events`, so a click cannot land, and the list drops out of the
                  tab order so a key cannot either — a transition is drawn, never acted on. */}
              {displaySections.map((section) => {
                const open = isOpen(section)
                return (
                  <li className="browse-group" key={section.key}>
                    <div className="browse-secthead">
                      <button
                        className="browse-sectfold"
                        type="button"
                        aria-expanded={open}
                        onClick={() => toggleSection(section)}
                      >
                        <Icon name="chevronRight" size={14} className="browse-sectmark" />
                        <SectionTitle parts={section.parts} />
                        {section.parts.count === null ? null : (
                          <span className="browse-secttotal" aria-hidden="true" data-value>
                            {section.parts.count}
                          </span>
                        )}
                      </button>
                    </div>
                    {!open ? null : (
                      <ul className="browse-group-rows">
                        {section.rows.map((row) => {
                          const departed = hasDeparted(row.card)
                          /* Only a copy still in the box is wanted. The state is asked too: a pooled card has no
                             place to have departed from. */
                          const claim = departed || isGone(row.card.state) || row.card.sku === null ? null : (owed?.get(row.card.sku) ?? null)
                          return (
                            <li
                              className={departed ? 'browse-rowline is-departed' : 'browse-rowline'}
                              key={row.key}
                            >
                              <button
                                className="browse-row"
                                type="button"
                                aria-current={row.key === selected ? 'true' : undefined}
                                title={departed ? 'Departed — no longer in this box' : undefined}
                                onClick={() => pickRow(row.key)}
                              >
                                {/* THE WIDTH A DEPARTURE WILL NEED, RESERVED BEFORE IT IS
                                    SPENT (D313). `departedSlot` (S5) is what the slot cell
                                    ITSELF draws once this row departs — its own struck `#N`
                                    in the ordinary case, the store key only for the rare
                                    pre-ruling record with no label to read a number off. The
                                    ghost holds that exact string, in the face it will be set
                                    in, so the track is already that wide and a departure
                                    changes only which of the two is painted.
                                    IT IS `content:` AND NOT A TEXT NODE, AND IT IS
                                    `aria-hidden`. A hidden twin in the DOM would put the
                                    reserved string into every row's text content, where the
                                    census, the walk's locators and this button's own
                                    accessible name all read; pseudo content is in none of
                                    those, and the attribute keeps the pseudo out of the
                                    accessibility tree as well. And it is the STRING rather
                                    than a `ch` count of it: the count was the first build and
                                    it is an estimate — a face whose weight is synthesized does
                                    not set five characters at five times the advance of `0`,
                                    which is the register the whole 1px is in. */}
                                <span className="browse-row-position">
                                  <span className="browse-row-slot">{rowSlot(row)}</span>
                                  <span
                                    className="browse-row-slotghost"
                                    aria-hidden="true"
                                    style={{ '--bn-slot-key': JSON.stringify(departedSlot(row.card)) } as CSSProperties}
                                  />
                                </span>
                                {/* NEVER the state word here: the row would read `#1
                                    Identified` while the hero for the same card reads `Not
                                    identified yet`. One phrase, dimmed, on every surface that
                                    has no name to draw (hero, claims sheet, this row). */}
                                <span
                                  className={
                                    nameOf(row.card) === null
                                      ? 'browse-row-name is-unnamed'
                                      : 'browse-row-name'
                                  }
                                >
                                  {nameOf(row.card) ?? 'Not Identified Yet'}
                                </span>
                                {/* WHO WAITS FOR THIS CARD. The row is a button, so this is a mark and not a link:
                                    the pane beside it carries the link and the word. */}
                                {claim === null ? null : (
                                  <Pill tone="warn" size="sm" icon="cart" className="browse-row-wanted" title={claim.said}>
                                    <span className="bn-sr">Wanted by </span>
                                    <WantedWho claim={claim} />
                                  </Pill>
                                )}
                                {/* A ROW THAT LEFT THE BOX (UX-222): the headstone, the product's one mark
                                    for a card that left (`ICON_MEANINGS`), named by its state. It
                                    was the arrow that means "opens a new tab". */}
                                {departed ? (
                                  <span className="browse-row-badge is-out" title={stateLabel(row.card.state)}>
                                    <Icon name="headstone" size={12} />
                                    <span className="bn-sr">{stateLabel(row.card.state)}</span>
                                  </span>
                                ) : null}
                                {queuedKeys.has(row.key) ? (
                                  <span className="browse-row-badge" title="Waiting in a queue">
                                    <Icon name="clock" size={12} />
                                  </span>
                                ) : null}
                              </button>
                            </li>
                          )
                        })}
                      </ul>
                    )}
                  </li>
                )
              })}
            </ul>
          )}

          {/* NO KEY LEGEND UNDER THE LIST (UX-272, cut list #10): the ? sheet lists every key this
              list takes (App.tsx INVENTORY_KEYS), and the legend cost the list a row. */}
        </div>
      )}
    </RailFrame>
  )

  const miniRail = (
    <div className="browse-rail-mini">
      <IconButton
        icon="panelLeft"
        label="Expand the box rail"
        onClick={() => setRailCollapsed(false)}
      />
      {cells
        .flatMap(({ shelf: cell }) => (typeof cell === 'number' ? [cell] : []))
        .map((cell) => (
          <button
            key={String(cell)}
            type="button"
            className="browse-boxcell-mini"
            aria-label={shelfLabel(cell, boxMap.get(cell)?.name)}
            title={shelfLabel(cell, boxMap.get(cell)?.name)}
            aria-current={cell === shelf ? 'true' : undefined}
            onClick={() => {
              selectShelf(cell)
              setRailCollapsed(false)
            }}
          >
            {miniLabel(boxMap.get(cell)?.name ?? null, cell)}
          </button>
        ))}
    </div>
  )

  // ---------------------------------------------------------------------------- the pane

  const hadCard = reopened !== null && reopened.query === query && chooserActive ? reopened : null
  /* The same walk-to a copies-list press takes, so the box, the section, the mark and the scroll come back together. */
  const closeChooser = () => {
    if (hadCard === null) return
    setReopened(null)
    setChosenVariant(hadCard.variant)
    setPickerAsked(hadCard.picker)
    jumpBox.current = hadCard.box
    setJump(hadCard.key)
  }

  const open = panelRow === null ? null : openQuestion(queued, panelRow)
  const game = panelRow === null ? null : gameWord(panelRow.card)

  /* THE ZERO-BOX STORE (D192, this item). `shelf` never leaves `null` here: the shelf
   * effect above returns the instant `shelves.length === 0`, so the box-scoped rows fetch
   * that effect gates on a numeric shelf never fires, `rows` never leaves `null`, and
   * `failure` is never set either — a fresh store had no error to report. The registry read
   * (`boxesAnswered`) is the one signal that DOES land regardless, so it is what tells "no
   * boxes exist" apart from "the registry has not answered yet." Read off `boxRecords`
   * rather than `shelves` so a search with zero matching boxes never falls into this branch. */
  const noBoxesYet = boxesAnswered && boxRecords.length === 0
  /* "STILL LOADING" IS ASKED OF THE READS, NEVER OF WHETHER A BOX WAS PICKED. A search or a filter that no box holds
   * leaves no box to walk, so no box is read and `rows` stays null. The reads have answered all the same: the screen
   * draws, with the search field and the way out. */
  if (!drawnNoBox && boxesAnswered && !noBoxesYet && shelf === null && shelves.length === 0) setDrawnNoBox(true)
  const drawable = rows !== null || (drawnNoBox && failure === null)
  /* A STORE WITH NO CARD ON HAND STILL HAS ITS DELETED BOXES: the rail draws for them, so their records are reachable. */
  /* AND THE SCREEN WAITS FOR THEM, so the shelf never arrives after first paint and pushes the walk
   * under it down (D313): until the read has answered or failed, the loading shape stands. */
  const buriedPending = buried === null && buriedFailure === null
  /* The Deleted boxes shelf opened while the boxes were unread reads no box, so there are no box rows to wait for once
   * they answer: the rail draws, and it is the way to a box. It stays while the pressed box is read. */
  const buriedFirst = onDeleted && rows === null && failure === null
  /* The rail draws for the deleted boxes alone: that shelf, no card on hand, or boxes that could not be read while
   * their records could. */
  const buriedOnly =
    buriedFirst || (((boxesAnswered && storeCards === 0) || unread !== null) && buried !== null && buried.length > 0)
  /* THE KIT'S LOADING SHAPE (D275): the rail's rows, then the card. */
  const loadingShape = (
    <div className="browse-body browse-body-loading" aria-hidden={unread === null ? undefined : true}>
      <Loading rows={6} label="Reading the inventory" />
      <Loading shape="cards" rows={1} label="Reading the card" />
    </div>
  )

  return (
    <section className="browse">
      {failure === null ? null : (
        <Notice tone={failureTone(failure)} title={failure.message} code={failure.code}>
          <Button size="sm" icon="refresh" onClick={() => setReloads((n) => n + 1)}>
            Try Again
          </Button>
        </Notice>
      )}

      {/* The unread notice below reads both again, so it is the one drawn. */}
      {buriedFailure === null || unread !== null ? null : (
        <Notice tone={failureTone(buriedFailure)} title={`The records from deleted boxes could not be read. ${buriedFailure.message}`} code={buriedFailure.code}>
          <Button size="sm" icon="refresh" onClick={retryBuried}>
            Try Again
          </Button>
        </Notice>
      )}

      {unread !== null ? (
        /* The notice takes the loading shape's place, and the shape stays under it, unseen, so nothing moves (D313).
           The deleted boxes' rail stands in that place when their records were read. */
        <div className="browse-unread">
          {buriedOnly ? null : loadingShape}
          <Retry
            title="Could not read your boxes"
            code={unread.code}
            detail={unread.message}
            retryLabel="Try Again"
            busy={boxesBusy}
            onRetry={() => setReloads((n) => n + 1)}
          >
            {storeFaultSentence(unread)}
          </Retry>
        </div>
      ) : (!drawable && failure === null && !noBoxesYet && !buriedFirst) || (boxesAnswered && buriedPending && failure === null) ? (
        loadingShape
      ) : null}

      {rows === null && failure === null && noBoxesYet && !buriedOnly && !buriedPending ? (
        <div className="bn-panel">
          <EmptyState
            icon="box"
            title="No boxes yet"
            body="Capture a card to make one."
            actions={
              <Button variant="primary" icon="camera" onClick={() => (window.location.hash = '#/capture')}>
                Capture a card
              </Button>
            }
          />
        </div>
      ) : null}

      {drawable && boxesAnswered && storeCards === 0 && !buriedOnly && !buriedPending ? (
        <div className="bn-panel">
          <EmptyState
            icon="camera"
            title="No cards captured yet"
            body="Captured cards show up here."
            actions={
              <Button variant="primary" icon="camera" onClick={() => (window.location.hash = '#/capture')}>
                Capture your first card
              </Button>
            }
          />
        </div>
      ) : null}

      {/* D192 (item 2): `storeCards`, not `rows.length` — this gates the RAIL as
       * well as the current box's own rows, and the rail has to go on showing every box
       * (so the operator can switch away) even when the box landed on happens to hold none.
       * `rows.length === 0` here used to mean "the whole store is empty" back when `rows`
       * held the whole store; now it just as often means "this one box is empty," which is
       * `.browse-empty`'s own case inside the panel below, not a reason to hide the rail. */}
      {((drawable && storeCards > 0) || buriedOnly) && !buriedPending ? (
        <>
          {phone ? (
            <div className="browse-mobilebar">
              <button
                type="button"
                className="browse-boxchip"
                aria-haspopup="dialog"
                onClick={() => setRailOpen(true)}
              >
                <Icon name="box" size={16} />
                <span className="browse-boxchip-text">{shelfChip}</span>
                {at >= 0 ? <span className="browse-boxchip-count">{at + 1}/{visible.length}</span> : null}
                <Icon name="chevronDown" size={14} className="browse-boxchip-chev" />
              </button>
              {unread !== null ? null : (
                <IconButton
                  icon="search"
                  label="Search"
                  onClick={() => {
                    searchOnOpen.current = true
                    setRailOpen(true)
                  }}
                />
              )}
            </div>
          ) : null}

          <div className="browse-body" data-rail={railCollapsed && !phone ? 'collapsed' : undefined}>
            {phone ? null : railCollapsed ? miniRail : rail}

            <div className="browse-side">
              {onDeleted ? (
                <DeletedPane buried={buried} selected={shownDeletedKey} dimmed={holdDeleted} />
              ) : panelRow === null ? (
                /* With the boxes unread there is no box to pick, and the notice above says why. */
                unread !== null ? null : (
                <div className="bn-panel">
                  {chooserActive && searchGroups !== null ? (
                    <VariantChooser
                      groups={searchGroups}
                      query={query}
                      focusOnMount={pickerAsked === query}
                      current={hadCard?.printing ?? null}
                      onClose={hadCard === null ? null : closeChooser}
                      onPick={(index) => setChosenVariant({ query, index })}
                    />
                  ) : awaitingRows ? (
                    /* NOTHING IS SAID OF A BOX THAT HAS NOT ANSWERED: it can hold cards this panel has not seen. A
                       previous row stands dimmed instead (`dimPanel`), so this is left for the case with none: a first
                       box, or one opened from an answer with no match. A failed read is said above. */
                    failure === null ? <Loading shape="cards" rows={1} label="Reading the card" /> : null
                  ) : hidesGone ? (
                    /* ONE RULE FOR A SEARCH AND A FILTER: Hide sold folded every match away, which is not "no match". */
                    <EmptyState
                      icon={filtered ? 'search' : 'filter'}
                      title={pickedWord === null ? 'Nothing that matches is in stock' : `The ${pickedWord} chosen is not in stock`}
                      body={
                        !filtered
                          ? 'Every card that matches the filter is sold, retired or moved.'
                          : pickedWord !== null
                            ? 'Every copy of it is sold, retired or moved.'
                            : facetActive
                              ? 'Every match is sold, retired or moved.'
                              : `Every card that matches “${answeredText}” is sold, retired or moved.`
                      }
                      actions={
                        <>
                          {onHideSold !== undefined ? <Button onClick={onHideSold}>Show sold cards</Button> : null}
                          <Button icon="x" words="only-primary" onClick={() => (filtered ? setQuery('') : setFacetValue({}))}>
                            {filtered ? 'Clear the search' : 'Clear the filter'}
                          </Button>
                        </>
                      }
                    />
                  ) : filtered ? (
                    <EmptyState
                      icon="search"
                      title={`Nothing matches “${answeredText}”`}
                      body="Searches name, number, SKU, set, note."
                      didYouMean={{ name: results?.did_you_mean, onPick: setQuery }}
                      actions={
                        <Button icon="x" words="only-primary" onClick={() => setQuery('')}>
                          Clear the search
                        </Button>
                      }
                    />
                  ) : filterHoldsNone ? (
                    <EmptyState
                      icon="filter"
                      title="Nothing matches the filter"
                      body="No card matches the game, set or rarity chosen."
                      actions={
                        <Button icon="x" words="only-primary" onClick={() => setFacetValue({})}>
                          Clear the filter
                        </Button>
                      }
                    />
                  ) : (
                    <EmptyState
                      icon="box"
                      /* Under a filter an open box with nothing drawn is not an empty box, and it is picked already, so
                         the pane asks for another one. Under "Pick a box" no box is named, so the sentence has no
                         "this one". */
                      title={shelf === null ? 'Pick a box' : facetActive ? 'Choose another box' : `Nothing in ${shelfLabel(shelf, shelfName)} yet`}
                      body={
                        shelf === null
                          ? 'Choose a box on the left.'
                          : facetActive
                            ? 'Choose another box on the left.'
                            : 'Choose a box on the left, or capture a card into this one.'
                      }
                      actions={
                        <Button icon="camera" onClick={() => (window.location.hash = '#/capture')}>
                          Capture a card
                        </Button>
                      }
                    />
                  )}
                </div>
                )
              ) : (
                <>
                  {/* NO `key` ON THIS PANE (2026-09-19, the owner's "fix the product"
                      ruling). It carried `key={selectedRow.key}` from the rebuild (D94-D99)
                      so `.browse-card`'s `bn-page-in` entrance replayed on every card. The
                      copies column — `{detail}`, which is `Inventory.tsx`'s `CopiesPanel` —
                      is INSIDE this pane, so that key tore it down and built it again on
                      every change of selection. A rebuilt `CopiesPanel` has no search answer
                      and no memory of one, so it drew its skeleton for a debounce plus a
                      fetch: the copies list went from six rows to none and back, under the
                      hand, with no press (D313). Measured on the rig at 6x CPU throttle with
                      the box read delayed: 400ms of skeleton per selection change.
                      `CopiesPanel`'s own D313 guard — keep the group found in the still-old
                      `results` while the re-read runs — assumes it survives a row change, and
                      this key is why it had never once run. The entrance now plays when the panel appears,
                      which is what an entrance is for. `CardOps` below keeps its own key:
                      that one resets a MENU, not a fetch. */}
                  <CardPane
                    wraps
                    row={panelRow}
                    boxRows={rows ?? undefined}
                    rereads={reloads + reloadToken}
                    game={game}
                    /* REVIEW, PR #407: `pointer-events: none` (BoxBrowse.css) blocks the
                     * mouse alone. Tab still reached `CardOps`' "Card actions" button and
                     * Enter opened its menu on `held.current` — the previous box's card,
                     * under the new box's header, live — which is the a4f3594b regression
                     * again, by keyboard. `inert` (`CardPane`'s own `dimmed`) removes the whole
                     * subtree from the tab order AND refuses activation, so neither path
                     * reaches a stale control while `dimPanel` is true. */
                    dimmed={dimPanel}
                    preChips={
                      /* No `chooserActive` check needed here: while the chooser shows,
                          `panelRow` is null and this whole branch does not render, so
                          nothing here can bypass it. This chip is reachable only once a
                          printing is picked (or the search always had one), and it is
                          what gets an operator back to the chooser after the walk has
                          carried them away from it. */
                      searchGroups !== null && searchGroups.length > 1 ? (
                        <Chip
                          icon="layers"
                          onClick={() => {
                            setReopened({
                              query,
                              variant: chosenVariant,
                              picker: pickerAsked,
                              printing: resolvedVariant ?? searchGroups.findIndex((group) => group.copies.some((copy) => copy.key === panelRow.key)),
                              key: panelRow.key,
                              box: typeof panelRow.card.box === 'number' ? panelRow.card.box : null,
                            })
                            setChosenVariant(null)
                            setPickerAsked(query)
                          }}
                        >
                          <span className="bn-facts">
                            <span>
                              {searchGroups.length} {multiGroup ? 'printings' : 'matches'}
                            </span> <span>change</span>
                          </span>
                        </Chip>
                      ) : undefined
                    }
                    postChips={
                      open === null ? undefined : (
                        <a className="bn-pill bn-pill-warn browse-queuechip" href="#/review">
                          <Icon name="clock" size={12} />
                          In the {open.queue} queue
                        </a>
                      )
                    }
                    queued={
                      open === null ? null : (
                        <div className="browse-queued">
                          <Notice tone="warn" title={`Waiting in the ${open.queue} queue — ${reasonLabel(open.entry.reason)}.`} code={`${open.entry.reason}, ${open.queue}, ${open.entry.candidates.length} candidates`}>
                            {waitingFor(open.entry.first_seen)}.{' '}
                            {open.entry.candidates.length > 0
                              ? `${count(open.entry.candidates.length, 'candidate row')} on Review.`
                              : /* These two offer no row by design: Review's search names the listing. */
                                open.entry.reason === 'claim_changed' || open.entry.reason === 'game_changed'
                                ? 'Pick its listing on Review.'
                                : 'No candidate rows — cannot be answered as it stands. Re-shoot it, or stand it down on Review.'}{' '}
                            <a href="#/review">Open the review queue</a>
                          </Notice>
                        </div>
                      )
                    }
                    actions={
                      <CardOps
                        key={panelRow.key}
                        row={panelRow}
                        oneSection={(boxRecords.find((record) => record.box === panelRow.card.box)?.sections_detail.length ?? 2) <= 1}
                        reshoot={
                          <ReshootControl
                            row={panelRow}
                            busy={reshootBusy === panelRow.key}
                            failure={
                              reshootFailure !== null && reshootFailure.key === panelRow.key
                                ? reshootFailure.failure
                                : null
                            }
                            onPick={(file) => beginReshoot(panelRow, file)}
                          />
                        }
                      />
                    }
                    photo={{
                      label: selectedLabel,
                      boxes: boxRecords,
                      moved: panelWhere,
                      absent: photoAbsent === panelRow.key,
                      onAbsent: () => setPhotoAbsent(panelRow.key),
                      nonce: reshot[panelRow.key] ?? null,
                      stockImage: panelFigures?.group.copies.some((c) => c.key === panelRow.key) ? (panelFigures.group.image_url ?? null) : null,
                      onZoom: () => setZoomed(true),
                      reshoot: (
                        <ReshootControl
                          row={panelRow}
                          busy={reshootBusy === panelRow.key}
                          failure={
                            reshootFailure !== null && reshootFailure.key === panelRow.key
                              ? reshootFailure.failure
                              : null
                          }
                          onPick={(file) => beginReshoot(panelRow, file)}
                        />
                      ),
                    }}
                    detail={panelDetail}
                    standDown={standDown}
                    onMarketRetry={() => setMarketRetries((n) => n + 1)}
                    figures={panelFigures}
                    figuresPending={panelFiguresPending}
                    figuresEmpty={panelFiguresEmpty}
                    figuresNote={panelFiguresNote}
                  />

                  <CardDetailsSection
                    card={panelRow.card}
                    market={panelRow.card.run === null ? undefined : priced[panelRow.card.run]}
                    listings={listings}
                    phone={phone}
                    boxes={boxRecords}
                    // "Inventory only" (owner's ruling, D252): `correctable`
                    // defaults false — an allow-list of one screen — so this is the one call
                    // site that opts in. The smallest edit that ruling reaches into this file for.
                    correctable
                    standDown={standDown}
                  />
                </>
              )}
            </div>
          </div>

          {phone ? (
            <div className="browse-actionbar">
              <div className="browse-stepper" role="group" aria-label="Step through the box">
                <IconButton
                  className="browse-stepper-btn"
                  icon="chevronLeft"
                  label="Previous"
                  size="lg"
                  disabled={visible.length === 0 || at <= 0}
                  onClick={() => stepSelection(-1)}
                />
                <span className="browse-stepper-count">
                  {at >= 0 ? `${at + 1} / ${visible.length}` : '—'}
                </span>
                <IconButton
                  className="browse-stepper-btn"
                  icon="chevronRight"
                  label="Next"
                  size="lg"
                  disabled={visible.length === 0 || at >= visible.length - 1}
                  onClick={() => stepSelection(1)}
                />
              </div>
              <div className="browse-actionbar-slot">{actionBar}</div>
            </div>
          ) : null}
        </>
      ) : null}

      {phone && railOpen ? (
        <Overlay kind="bottom" label="Boxes and cards" onClose={() => setRailOpen(false)} passKeys className="browse-railsheet">
          {rail}
        </Overlay>
      ) : null}

      {managedBox === null ? null : (
        <BoxOps
          record={managedBox}
          cards={heldManage?.cards ?? manageCards}
          boxes={boxRecords}
          /* The box before's listings say nothing of this one while its read is on its way. */
          listings={rowsShelf === managedBox.box ? listings : NO_LISTINGS}
          open={manage}
          onClose={shutManage}
          onMoved={onCardsMoved}
          onStale={(record) => setHeldManage((held) => held ?? { record, cards: manageCards })}
          onShowAgain={() => {
            setHeldManage(null)
            void readBoxes()
          }}
          boxesFailure={boxesFailure}
          onCardLeft={
            onCardLeft === undefined
              ? undefined
              : (left, picked, box) => {
                  const drawn = rows?.find((row) =>
                    left.cid !== '' ? row.card.cid === left.cid : row.card.box === left.box && row.card.index === left.index,
                  )
                  onCardLeft(left, picked, drawn === undefined || hasDeparted(drawn.card) ? null : positionLabel(drawn.card), box)
                }
          }
        />
      )}

      {zoomed && selectedRow !== null && selectedRow.card.photo !== null ? (
        <Overlay kind="lightbox" label="The photograph, full size" onClose={() => setZoomed(false)}>
          <img
            src={photoSrc(selectedRow, reshot[selectedRow.key] ?? null) ?? undefined}
            alt={`The card photographed at ${selectedLabel ?? 'place unknown'}`}
          />
        </Overlay>
      ) : null}
    </section>
  )
}

/* The place over a sheet or a dialog of one card. A pooled card's key tells it from the card's other pooled copies; any other key is no place. */
function placeHead(row: Row): string {
  return positionLabel(row.card) ?? (isPooled(row.card) ? pooledText(row.card, row.key) : 'Place unknown')
}

/* How a toast names a card: by its name and its place, never by its store key. */
function cardSaid(card: InventoryCard): string {
  const label = positionLabel(card)
  return [nameOf(card) ?? 'The card', ...(label === null ? [] : [sayPlace(label)])].join(', ')
}

/* The re-shoot control — a file, not a camera. Never drawn for a card that has left its place:
 * sold, retired, or moved. */
type ReshootControlProps = {
  row: Row
  busy: boolean
  failure: Failure | null
  onPick: (file: File) => void
}

function ReshootControl({ row, busy, failure, onPick }: ReshootControlProps) {
  const inputRef = useRef<HTMLInputElement | null>(null)

  if (row.card.state === 'sold' || row.card.state === 'retired' || row.card.state === 'moved') return null

  /* The label stays put while busy; the button's own spinner says the replacement is in flight. */
  const label = row.card.photo === null ? 'Add a photo' : 'Re-Shoot This Photo'

  return (
    <div className="browse-reshoot" data-reshoot={row.key}>
      <input
        ref={inputRef}
        type="file"
        accept="image/jpeg"
        hidden
        onChange={(event) => {
          const file = event.target.files?.[0]
          event.target.value = ''
          if (file !== undefined) onPick(file)
        }}
      />
      <Button size="sm" icon="camera" busy={busy} onClick={() => inputRef.current?.click()}>
        {label}
      </Button>
      {failure === null ? null : <Notice tone={failureTone(failure)} title={failure.message} code={failure.code} />}
    </div>
  )
}

/* THE CARD-LEVEL OPERATIONS behind one menu: correct what this card claims (with the re-shoot
 * inside), delete a junk capture out of the middle of a box, and — for a sold or retired
 * card — bring it back (`docs/specs/undo.md` §4's slow path, the departed row's own menu).
 * The correction is reversible and takes no confirm; the mid-box delete renumbers and asks a
 * second time. Correct-claims and delete are drawn only for a card still on hand; the
 * resurrect item is drawn only for the terminal states, and moved is excluded — a move is a
 * transplant reached through `Inventory.move_card` alone, and reversing one wears the same
 * word for a different write. A moved card's old place offers Reread alone: it keeps only the
 * record of the move, and the server refuses every write on it. */
function CardOps({
  row,
  oneSection,
  reshoot,
}: {
  row: Row
  /** The card's box holds one section, so a delete's count of moved cards is a count of new numbers. */
  oneSection: boolean
  reshoot?: ReactNode
}) {
  const [menu, setMenu] = useState(false)
  const [open, setOpen] = useState<'claims' | 'delete' | null>(null)
  const [busy, setBusy] = useState(false)
  const [trouble, setTrouble] = useState<Failure | null>(null)
  // Set once a resurrect attempt refuses as `sold_origin_unknown` or `retired_origin_unknown`
  // — the store's own answer that history cannot say what to put this card back to. There is
  // no route to ask that in advance (`_sale_origin`/`_retirement_origin` run inside the
  // write's own lock), so the FIRST press is what learns it; every one after degrades to the
  // note, the same way the sale receipt withholds Undo once `restores_to` reads null.
  const [originUnknown, setOriginUnknown] = useState(false)
  // Set once `undoSale` refuses `sale_built_on` (UN-7, `docs/specs/undo.md` §11.1): the photo
  // is gone or the order shipped or closed, and the ordinary reversal is refused ON PURPOSE.
  // The fix after that is "This card is still here" — a different write, `saleStillHere`,
  // which puts the card back without touching a shipped order's own count.
  const [builtOn, setBuiltOn] = useState(false)
  const anchor = useRef<HTMLButtonElement | null>(null)

  const terminal = row.card.state === 'sold' || row.card.state === 'retired'
  const moved = row.card.state === 'moved'
  const addressable =
    typeof row.card.box === 'number' &&
    Number.isFinite(row.card.box) &&
    typeof row.card.index === 'number' &&
    Number.isFinite(row.card.index)

  const correct = async (patch: ClaimPatch) => {
    if (busy) return
    setBusy(true)
    setTrouble(null)
    try {
      const written = await afterWrite(() => updateCard(cardAim(row.card), patch))
      const runs = written.join_again_runs ?? []
      const waits = joinAgainSaid(written.join_again ?? 0, runs)
      const press = openRunPress(runs)
      const changed = (Object.keys(patch) as (keyof ClaimPatch)[]).map((field) => CLAIM_LABELS[field]).join(', ')
      /* What the write did to the card's listing, after what it changed. */
      const listing = [listingOffSaid(written.listing_off ?? 0), waits].filter(Boolean).join(' ')
      const body = `${cardSaid(row.card)}. Changed: ${changed}.`
      toast({
        kind: 'ok',
        icon: 'wand',
        title: 'Claims written',
        body: listing === '' ? body : `${body} ${listing}`,
        ...(listing === '' ? {} : { ttlMs: 12000 }),
        ...(press === null ? {} : { action: { label: press.label, onPress: () => window.location.assign(press.href) } }),
      })
      setOpen(null)
    } catch (err) {
      setTrouble(describeFailure(err))
    } finally {
      setBusy(false)
    }
  }

  const remove = async () => {
    if (busy) return
    setBusy(true)
    setTrouble(null)
    try {
      const result: RemoveResult = await afterWrite(() => removeCardInPlace(cardAim(row.card)))
      toast({
        kind: 'ok',
        icon: 'trash',
        title: `${nameOf(row.card) ?? 'The card'} is deleted`,
        /* `shifted` counts the whole box, and a card number counts inside its own section. */
        body:
          result.shifted === 0
            ? 'It was the last card in its box, so no number changed.'
            : oneSection
              ? `${result.shifted} ${result.shifted === 1 ? 'card behind it moves' : 'cards behind it move'} down one place.`
              : 'Any card behind it in its section moves down one place. Other sections keep their card numbers.',
        ttlMs: 12000,
      })
      setOpen(null)
    } catch (err) {
      setTrouble(describeFailure(err))
    } finally {
      setBusy(false)
    }
  }

  /* The move a refused delete names as in the way, taken back from the same dialog: a move made on
     another device left no Undo on this one. */
  const undoTheMove = async (aim: CardAim) => {
    if (busy) return
    setBusy(true)
    try {
      await afterWrite(() => undoMove(aim))
      setTrouble(null)
      toast({ kind: 'ok', icon: 'undo', title: 'Move undone' })
    } catch (err) {
      const failure = describeFailure(err)
      setTrouble(
        gotNoAnswer(err)
          ? { ...failure, message: unconfirmedLine(unconfirmedWrite('undo', 'Reload the page to see what the store holds now.')) }
          : failure,
      )
    } finally {
      setBusy(false)
    }
  }
  const blockingMove = moveInTheWay(trouble)
  /* The words for an Undo refused because the card was sold again since (`sale_changed`). */
  const soldSince =
    trouble?.code === SALE_CHANGED
      ? saleChangedSaid(nameOf(row.card) ?? 'This card', `${row.card.place?.box_name ?? UNNAMED_BOX} #${row.card.index}`) // sigil-ok: a sold card is in no slot, so the store key is drawn (D92)
      : null

  /* THE SLOW PATH: bring a departed card back, exactly where it was. No confirm — this route
   * IS the reversal, and `docs/DESIGN.md` bans a confirm on an action that already is one.
   * One press: the state goes back (D10, D58 — the stored index never moved, so nothing here
   * renumbers), and where the sale pulled this copy for an order, that line is released in
   * the same write (`docs/specs/undo.md` §4) — the receipt below says so without a second
   * request. */
  const resurrect = async () => {
    if (busy) return
    setBusy(true)
    setTrouble(null)
    /* THE CARD AND ITS BOX, NOT ITS PLACE: a departed card's label would say the card just brought back is still
     * departed (D68), and its store index is not its number in the box. */
    const who = nameOf(row.card) ?? 'The card'
    const where = row.card.place?.box_name ?? UNNAMED_BOX
    try {
      /* ONE VOCABULARY (UN-5, finding #15, the Opus review round, `docs/specs/undo.md`
       * §11.9): a true reversal is always "<what it undid> undone", the same words
       * `Inventory.tsx` uses for the identical write reached from its own screen. */
      if (row.card.state === 'sold') {
        const result: SaleResult = await afterWrite(() => undoSale({ ...cardAim(row.card), state_at: row.card.state_at }))
        toast({
          kind: 'ok',
          icon: 'undo',
          title: 'Sale undone',
          body: result.order_released
            ? `${who} is back in ${where}. The order it was pulled for no longer counts it.`
            : `${who} is back in ${where}.`,
          ttlMs: 12000,
        })
      } else {
        await afterWrite(() => undoRetire(cardAim(row.card)))
        toast({
          kind: 'ok',
          icon: 'undo',
          title: 'Retirement undone',
          body: `${who} is back in ${where}.`,
          ttlMs: 12000,
        })
      }
      setMenu(false)
    } catch (err) {
      const failure = describeFailure(err)
      if (isOriginUnknown(failure.code)) {
        setOriginUnknown(true)
      }
      if (failure.code === SALE_BUILT_ON) setBuiltOn(true)
      /* With no answer the undo may be saved, so the words never say to try again. */
      setTrouble(noAnswerFailure(err, () => unconfirmedMenuUndo(who, where)))
    } finally {
      setBusy(false)
    }
  }
  /* THE FIX AFTER "BUILT ON" (UN-7): the ordinary reversal refused ON PURPOSE, because the
   * photo is gone or the order it was pulled for has shipped or closed. This is a DIFFERENT
   * write — never a retry of the same one.
   *
   * THE OWNER'S RULING, 2026-09-25: "Card back, order re-points." The card goes back on the
   * shelf, and a SHIPPED order's line is marked filled by hand instead (`sold_separately`,
   * lane S's own doc, §11.8) — a shipped order's own count stands, so the screen may say
   * this plainly rather than staying silent about the order.
   *
   * THE OPUS REVIEW ROUND, FINDING #4: the sentence used to claim an order changed every
   * time, even when this card never had one, or when the order it had was OPEN (released,
   * not filled). `order_effect` names which of the three actually happened, so the toast is
   * built from the server's own answer rather than assumed. */
  const stillHere = async () => {
    if (busy) return
    setBusy(true)
    setTrouble(null)
    const who = nameOf(row.card) ?? 'The card'
    const where = row.card.place?.box_name ?? UNNAMED_BOX
    try {
      const result = await afterWrite(() => saleStillHere({ ...cardAim(row.card), state_at: row.card.state_at }))
      toast({
        kind: 'ok',
        icon: 'undo',
        title: 'Card undone',
        body: `${who} is back in stock in ${where}.${stillHereOrderNote(result.order_effect)}`,
        ttlMs: 12000,
      })
      setMenu(false)
      setBuiltOn(false)
    } catch (err) {
      setTrouble(noAnswerFailure(err, () => unconfirmedMenuUndo(who, where, 'This card is still here')))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="browse-cardops">
      <IconButton
        ref={anchor}
        icon="more"
        label="Actions"
        aria-haspopup="menu"
        aria-expanded={menu}
        onClick={() => setMenu((held) => !held)}
      />
      <Popover open={menu} onClose={() => setMenu(false)} anchor={anchor} label="Card actions" role="menu" className="browse-menu">
          {moved ? null : (
            <button
              role="menuitem"
              type="button"
              className="bn-menu-item"
              data-autofocus=""
              onClick={() => {
                setMenu(false)
                setTrouble(null)
                setOpen('claims')
              }}
            >
              <Icon name="pencil" size={16} /> Correct
            </button>
          )}
          {/* The screen re-reads after every write of its own; this is for a write made on
              another device. */}
          <button
            role="menuitem"
            type="button"
            className="bn-menu-item"
            data-autofocus={moved ? '' : undefined}
            onClick={() => {
              setMenu(false)
              rereadNow()
            }}
          >
            <Icon name="refresh" size={16} /> Reread
          </button>
          {moved ? (
            <p className="browse-menu-note">This card moved. This place keeps only the record of the move.</p>
          ) : terminal || !addressable ? (
            <>
              {!terminal || !addressable ? null : (
                <>
                  <div className="bn-menu-sep" />
                  {originUnknown ? (
                    <p className="browse-menu-note">
                      {row.card.state === 'sold'
                        ? 'The store has no earlier state for this card, so the sale cannot be reversed.'
                        : 'The store has no earlier state for this card, so the retirement cannot be reversed.'}
                    </p>
                  ) : builtOn ? (
                    /* UN-7: the ordinary reversal is refused ON PURPOSE — its photo is gone or
                       its order has shipped or closed — so this is a different write, never a
                       retry of the same one. */
                    <button
                      role="menuitem"
                      type="button"
                      className="bn-menu-item"
                      disabled={busy || soldSince !== null}
                      onClick={() => void stillHere()}
                    >
                      <Icon name="undo" size={16} /> This card is still here
                    </button>
                  ) : (
                    <button
                      role="menuitem"
                      type="button"
                      className="bn-menu-item"
                      disabled={busy || soldSince !== null}
                      onClick={() => void resurrect()}
                    >
                      <Icon name="undo" size={16} /> Bring this card back
                    </button>
                  )}
                </>
              )}
              <p className="browse-menu-note">
                {terminal
                  ? 'This card has left inventory, so it cannot be removed from its box.'
                  : 'This card has no usable place in its box, so it cannot be removed from here.'}
              </p>
              {/* The note above says why an unknown origin is refused, so the server's sentence sits behind its fold. */}
              {soldSince !== null ? (
                /* The press named the sale this menu showed. Another one stands now, so the same press is refused again. */
                <Notice
                  tone="warn"
                  title={`${soldSince.title}.`}
                  action={
                    <Button
                      size="sm"
                      onClick={() => {
                        setTrouble(null)
                        setMenu(false)
                        rereadNow()
                      }}
                    >
                      Show It Again
                    </Button>
                  }
                >
                  {soldSince.body}
                </Notice>
              ) : trouble === null ? null : (
                <Notice
                  tone={failureTone(trouble)}
                  title={isOriginUnknown(trouble.code) ? 'Nothing was changed.' : failureParts(trouble).title}
                  detail={isOriginUnknown(trouble.code) ? trouble.message : undefined}
                  code={trouble.code}
                >
                  {failureParts(trouble).body}
                </Notice>
              )}
            </>
          ) : (
            <>
              <div className="bn-menu-sep" />
              <button
                role="menuitem"
                type="button"
                className="bn-menu-item bn-menu-item-danger"
                onClick={() => {
                  setMenu(false)
                  setTrouble(null)
                  setOpen('delete')
                }}
              >
                <Icon name="trash" size={16} /> Remove
              </button>
            </>
          )}
      </Popover>

      {open !== 'claims' ? null : (
        <Overlay kind="sheet" label="Correct Claims" onClose={() => setOpen(null)} className="browse-claims-sheet">
          <header className="inv-sheet-head">
            <div className="inv-sheet-head-text">
              {/* The ADDRESS, not the store key: `1/1` in an eyebrow reads as a page counter. */}
              <span className="bn-eyebrow">{placeHead(row)}</span>
              <h2 className="inv-sheet-title">Correct Claims</h2>
              <p className="browse-claims-who">{nameOf(row.card) ?? 'Not Identified Yet'}</p>
            </div>
            <IconButton icon="x" label="Close" onClick={() => setOpen(null)} />
          </header>
          <div className="inv-sheet-body">
            {reshoot === undefined ? null : (
              <section className="browse-claims-photo">
                <span className="bn-label">Photograph</span>
                {reshoot}
              </section>
            )}
            <ClaimEditor
              scopeLabel="This Card"
              game={row.card.game}
              busy={busy}
              onApply={(patch) => void correct(patch)}
              onCancel={() => setOpen(null)}
            />
            {trouble === null ? null : <Notice tone={failureTone(trouble)} title={trouble.message} code={trouble.code} />}
          </div>
        </Overlay>
      )}

      {open !== 'delete' ? null : (
        <Overlay kind="dialog" label="Remove this card" onClose={() => setOpen(null)}>
          <div className="inv-dialog-head">
            <span className="bn-eyebrow bn-facts">
              <span>{placeHead(row)}</span>
            </span>
            <h2 className="inv-dialog-title">Delete {nameOf(row.card) ?? 'this card'}?</h2>
          </div>
          <div className="inv-dialog-body">
            <p>
              Every card behind it in its section moves down one place. Other sections keep their card numbers.{' '}
              <strong>No undo.</strong>
            </p>
            <p className="bn-muted">Refused if a card behind it was sold, retired or moved.</p>
            {trouble === null ? null : <Notice tone={failureTone(trouble)} title={trouble.message} code={trouble.code} />}
            {blockingMove === null ? null : (
              /* words="word-only-control" (rule 5): the refusal above names this press by its words. */
              <Button variant="ghost" size="sm" icon="undo" busy={busy} disabled={busy} onClick={() => void undoTheMove(blockingMove)} words="word-only-control">
                Undo Move
              </Button>
            )}
          </div>
          <div className="inv-dialog-foot">
            <Button variant="ghost" onClick={() => setOpen(null)} data-autofocus="">
              Cancel
            </Button>
            <Button variant="danger-solid" icon="trash" busy={busy} onClick={() => void remove()}>
              Delete this card
            </Button>
          </div>
        </Overlay>
      )}
    </div>
  )
}
