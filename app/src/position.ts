import type { Place, SectionDetail } from './types'
import { isDeparted } from './server'

/* The position ARITHMETIC, with no component in it — `PositionBar.tsx` is the drawing.
 *
 * SPLIT OUT SO THE COMPONENT CAN HOT-RELOAD. React Refresh only updates a module in place
 * when every export it has is a component; one exported function beside one meant the whole
 * page reloaded on every edit to this file, and Vite said so on each one:
 *
 *     hmr invalidate /src/PositionBar.tsx  Could not Fast Refresh ("sectionDepthOf" export
 *     is incompatible)
 *
 * Keeping the arithmetic together in one module is the other half of the reason. `spansOf`,
 * `sentenceOf` and `sectionDepthOf` are one concept — where a card sits, said three ways —
 * and un-exporting the two with no outside caller would have left them private beside a
 * `spansOf` that had moved away.
 *
 * NOTHING HERE DECIDES WHERE A DIVIDER IS. Every width and percentage comes off numbers the
 * server sent; D58 is why each bound is a card COUNT and not a stored index.
 */

/** Which of the two people is looking at this. Owner screens are dense; the Fulfiller's are
 *  the entire product for a retired, non-technical user. Declared here because this is the
 *  lowest of the components that need it. */
export type Persona = 'owner' | 'fulfiller'

/** One drawn segment of the track: an inclusive run of card numbers, and whether the card
 *  being drawn is inside it. */
export type Span = {
  start: number
  end: number
  current: boolean
  /** The section this run IS, when the run is one section: every run drawn off a box's own
   *  `sections_detail`, and the card's own run without it. Null for the runs a bare `Place`
   *  can only state as "the sections before" and "the sections after". */
  section?: number | null
}

export function clamp(value: number, low: number, high: number): number {
  if (!Number.isFinite(value)) return low
  return Math.min(high, Math.max(low, value))
}

/** F9 (the owner's report, 2026-09-27): "if a section has no cards in it ... I don't want it
 *  included in my inventory view ... it messes with my reverse count since it doesn't
 *  actually exist yet." Empty means `count === 0` — no card on hand, the same rule the box map
 *  already draws by (`BoxShelf.tsx`'s `data-empty`) — except the section the card being drawn
 *  stands in, or left from, which is never hidden even at zero on hand: a departed card's own
 *  ruler still needs a section to stand on, and selling the walk's own current card must not
 *  make its section vanish out from under the person looking at it (D313, D181).
 *
 *  A SECTION EMPTIED BY A SALE READS THE SAME AS ONE NEVER CAPTURED INTO, EXCEPT WHERE THIS
 *  FUNCTION'S OWN `current` NAMES IT. `count` only ever counts cards ON HAND (D58), so a
 *  section the caller is not currently standing on cannot be told "sold out" from "never
 *  filled" — both hide. Capture, the Shelf view (`?view=shelf`) and the section move targets
 *  read `sections_detail` directly and are untouched, so a sold-out or fresh section is still
 *  there to fill, rename or delete; only a ruler that draws THIS function's own filtered list
 *  stops drawing it.
 *
 *  `current` TAKES ONLY THE SECTION NUMBER, never a full `Place`, so a caller with no one
 *  card in mind — `BoxOps.tsx:BoxIdentity`'s own box-header track, which reads the WALK's
 *  selected row rather than a `Place` of its own — can call this too. */
export function nonEmptySections(
  current: { section: number | null },
  sections: readonly SectionDetail[],
): readonly SectionDetail[] {
  return sections.filter((detail) => detail.count > 0 || detail.section === current.section)
}

/**
 * The segments to draw, from the box's own spans where they are known and from this card's
 * section where they are not. With a `Place` alone the segments are the three runs the record
 * states — before this card's section, the section, after — so every tick is a boundary the
 * server sent. With `sections` (a box record's `sections_detail`) the real tiling is drawn.
 * Every number is clamped into the box before it is drawn.
 */
export function spansOf(place: Place, sections?: readonly SectionDetail[]): Span[] {
  const total = place.box_total
  if (!Number.isFinite(total) || total <= 0) return []

  /* Off `slot`, not `index` (D58): every bound here is a card COUNT. Null means the card has no
     place among them — departed, or a box the server could not count — and nothing is marked. */
  const at = place.slot
  const holds = (start: number, end: number) => at !== null && at >= start && at <= end

  /* A DEPARTED CARD STILL HAS A SECTION, AND THE DRAWING KEEPS IT (D313). `slot` is null the
     moment a copy leaves, so `holds` is false for every span and the old picture had no subject
     at all — which is why the whole lens was skipped, and why the panel collapsed 85px on the
     press that sold the card. `section` survives on the wire (measured on a sold copy: `slot`
     and `card` null, `section: 2`, `section_start`/`section_end` intact), so the section the
     copy LEFT FROM is still nameable and is what the bracket zooms into.
     `current` here therefore means "the section this drawing is about", not "the card is in
     it" — and the two cannot be confused on screen, because a departed bar draws NO marker and
     its caption reads `no longer in the box`. */
  const left = isDeparted(place) ? place.section : null
  const wasIn = (start: number, end: number) =>
    left !== null && place.section_start >= start && place.section_start <= end

  if (sections !== undefined && sections.length > 0) {
    const spans: Span[] = []
    for (const detail of sections) {
      const start = clamp(detail.start, 1, total)
      const end = clamp(typeof detail.end === 'number' ? detail.end : total, start, total)
      spans.push({
        start,
        end,
        /* THE CHIP IS THE HEADING'S SECTION, NOT WHERE `slot` FALLS IN THESE BOUNDS. The heading and
           the ruler read `place.section`; `sections_detail` is a second read of the same box, and
           a card that moved across a divider since that read (a sale closes the slots up behind
           it) stands in one section by the first and the next by the other. A bar that picked its
           chip by `holds` then showed Section 11 under a heading of Section 12. A place with no
           section (never located) falls back to the bounds. */
        current: place.section !== null && place.section !== undefined ? detail.section === place.section : holds(start, end),
        section: detail.section,
      })
    }
    if (spans.length > 0) return spans
  }

  const start = clamp(place.section_start, 1, total)
  const end = clamp(place.section_end === null ? total : place.section_end, start, total)

  const spans: Span[] = []
  if (start > 1) spans.push({ start: 1, end: start - 1, current: holds(1, start - 1), section: null })
  spans.push({ start, end, current: holds(start, end) || wasIn(start, end), section: place.section })
  if (end < total) spans.push({ start: end + 1, end: total, current: holds(end + 1, total), section: null })
  return spans
}

/**
 * The box caption in two facts rather than one joined string (D218) — `main` is the position
 * itself and `detail` is the qualifier beside it, when there is one. A caller that draws text
 * renders them as sibling elements with the separator drawn by CSS; `sentenceOf` below joins
 * them back with a typed `' · '` for the one caller allowed to keep it, the accessible name
 * (D41).
 *
 * A closed box gets a percentage and an open one never does. `fraction` is the server's and is
 * never recomputed. Null is not zero.
 *
 * The Fulfiller's form is `Card 53 of 65`, in words.
 *
 * NO "SO FAR" (owner's ruling, 2026-09-19: "this typed dot" — no, this string — "needs to be
 * removed everywhere it exists"; `#20 of 34` stays). The words used to trail an OPEN box's own
 * denominator, opted out only where a caller passed `soFar={false}`, which no caller ever did —
 * `PositionBar`'s own walk-pane exception was never wired, so every open box read `so far`
 * everywhere, unconditionally, the whole time. The flag is gone rather than fixed forward: a
 * parameter nothing ever set to `false` was not an opt-out, it was dead code with one branch
 * live.
 */
export type SentenceParts = { main: string; detail: string | null }

/** How many cards this card's own SECTION holds — never the box's total (owner's ruling,
 *  2026-09-23, amending how D58's number is DRAWN: "a card's place number counts WITHIN ITS
 *  SECTION, not within the whole box... restarting at every divider"). THE SERVER ALREADY
 *  SENDS THE NUMERATOR SECTION-RELATIVE: `place.card` is `pipeline/join.py:Position.card`,
 *  `slot - section_start + 1`, so the same number `Box 3 · Section 2 · Card 1` already puts
 *  in the label. What is missing is the DENOMINATOR — the server sends the section's bounds
 *  (`section_start`/`section_end`), not its size — so this is the one client-side derivation
 *  the ruling asks for, never a server change. `section_end` is null only for an open box's
 *  final section, which runs to the box's own end (`box_total`), the same fallback
 *  `pipeline/join.py:Position.card`'s own docstring and `_of_uncached` already use server-side
 *  for that same section's `section_end`. */
function sectionCardTotal(place: Place): number | null {
  const { section_start, section_end, box_total } = place
  const end = section_end ?? (Number.isFinite(box_total) && box_total > 0 ? box_total : null)
  if (end === null) return null
  return Math.max(0, end - section_start + 1)
}

export function sentencePartsOf(place: Place, persona: Persona = 'owner'): SentenceParts {
  const { slot, card, box_total, fraction } = place
  if (isDeparted(place)) {
    /* PAST TENSE, AND THE PLACE IT LEFT (D259): the server's departed
       label carries the card number it would take going back, read here rather than invented. */
    const was = placePartsOf(place.label)?.card ?? null
    const words = was === null ? 'Was in this box' : `Was card ${was}`
    return { main: persona === 'fulfiller' ? words : words.toLowerCase(), detail: null }
  }
  if (slot === null) {
    return {
      main:
        persona === 'fulfiller'
          ? 'Where this sits in the box is not known yet'
          : 'where this sits in the box is not known yet',
      detail: null,
    }
  }
  if (fraction === null || !Number.isFinite(box_total) || box_total <= 0) {
    return persona === 'fulfiller'
      ? { main: `Card ${slot}`, detail: 'where it sits in the box is not known yet' }
      : { main: `#${slot}`, detail: 'where this sits in the box is not known yet' }
  }
  /* ONE COUNT PER INSTRUMENT, AND IT IS THE SECTION'S (D260).
     Both personas say `Card 5 of 12`, the card's number within its section and the section's
     own size, the number a hand counts to from the divider. The box-wide `#12 of 34` that the
     owner's caption drew was a second scale on one panel (LOC-03). `card` and the section total
     fall back to the box-wide reading only if the server ever omits either, which it does not
     on this path (slot is not null here). */
  const total = sectionCardTotal(place)
  /* F5 verbiage cut (row 195): the Fulfiller's own "Card N of M" -> "Position N of M", the
     same word row 148 gave PositionBar's own section caption — one word for "where this is",
     on both screens that ever say it in words rather than in a bare `#`. */
  if (card !== null && total !== null) {
    return { main: persona === 'fulfiller' ? `Position ${card} of ${total}` : `Card ${card} of ${total}`, detail: null }
  }
  return { main: persona === 'fulfiller' ? `Position ${slot} of ${box_total}` : `Card ${slot} of ${box_total}`, detail: null }
}

/** Where the card stands along its own section, 0..100: the card and the count the Fulfiller's caption says
 *  (`sentencePartsOf`), so his strip and his words measure the same thing. Null where either is unknown. */
export function sectionMarkOf(place: Place): number | null {
  const total = sectionCardTotal(place)
  if (place.card === null || total === null || total === 0) return null
  return clamp(((place.card - 0.5) / total) * 100, 0, 100)
}

/** The joined form, for the accessible name only (D41 kept the dot there on purpose). Never
 *  render this string directly — draw `sentencePartsOf`'s two fields as elements instead. */
export function sentenceOf(place: Place, persona: Persona = 'owner'): string {
  const { main, detail } = sentencePartsOf(place, persona)
  return detail === null ? main : `${main} · ${detail}`
}

/** A located copy whose place will not render (`server.ts:unreadPlace`): no label and no box to
 *  count in. A pooled card has neither by design and is not this. */
export function placeUnread(place: Place): boolean {
  return place.located !== false && place.label === null && place.box_total === 0
}

/** A copy that stands in no box, so no position bar is drawn for it: a pool is a count, and an unread place names none. */
export function hasNoBar(place: Place): boolean {
  return place.located === false || placeUnread(place)
}

/** D218: a typed middle dot is a defect wherever it is typed, and `Position.label`'s own
 *  ` · ' is exactly that — server-composed and real, but never fit to retype as a screen's
 *  visible or spoken text. Every screen that DRAWS a position splits it and lets CSS join the
 *  parts (`PositionLabel.tsx`); a toast body, a sentence built around the label (`Walk to
 *  ${label}`, `The card at ${label}`), and any other plain-text or accessible-name use carry
 *  the label as a SENTENCE FRAGMENT, where there is no CSS to draw a separator with — this
 *  reads it as a sentence instead, the same `', '` `Home.tsx`'s box line takes for its own
 *  `title` attribute. THE SERVER STRING ITSELF IS NEVER EDITED (other screens split on it);
 *  this is a read, not a rewrite. `PositionLabel.tsx`'s own internal `aria-label` is the one
 *  caller D41 lets keep the raw dot, because it carries `Position.label` whole as its OWN
 *  accessible name rather than splicing it into a bigger sentence — that caller does not
 *  reach this function. */
export function sayPlace(label: string): string {
  return label.replace(/ · /g, ', ')
}

export const PLACE_UNKNOWN = 'place unknown'
const POOLED = 'pooled, '

/** A COPY'S PLACE AS A SENTENCE SAYS IT. A pooled copy (`located: false`, D24) is pooled, which is known, and its key
 *  tells it from the card's other pooled copies. Any other copy with no label has a place that cannot be read, and its
 *  key is no place, so it is not said. */
export function placeSaid(place: Place | null | undefined, key: string): string {
  if (place?.label != null) return sayPlace(place.label)
  return place?.located === false ? `${POOLED}${key}` : PLACE_UNKNOWN
}

/** `placeSaid` named no box and section, so it cannot be the subject of a sentence. */
export const saysNoSpot = (said: string): boolean => said === PLACE_UNKNOWN || said.startsWith(POOLED)

/** A server place label read back into its three facts, or null for a label of no place shape
 *  (a pooled card's line, an empty string).
 *
 *  THE ONE READER OF `pipeline/join.py:place_label` (D259). The label is
 *  `<box name>, Section <n>, Card <m>`, and a box name is free text that may hold a comma of its
 *  own, so the parts are taken from the RIGHT end: the last `, Section <n>, Card <m>` is the
 *  place and everything in front of it is the name. A label from before the ruling
 *  (`Box 3 · Section 1 · Card 7`, and D68's `Box 3 · departed · B3 #96`) is read too, so a
 *  fixture or an older server still draws. */
export type PlaceText = { readonly box: string; readonly section: number | null; readonly card: number | null }

const PLACE_NOW = /^(.+), Section (\d+), Card (\d+)$/
const PLACE_NO_SECTION = /^(.+), Card (\d+)$/
const PLACE_BEFORE = /^Box (\d+) · Section (\d+) · Card (\d+)$/
const DEPARTED_BEFORE = /^Box (\d+) · departed · B\d+ #\d+$/

export function placePartsOf(label: string | null | undefined): PlaceText | null {
  if (typeof label !== 'string') return null
  const text = label.trim()
  let match = PLACE_NOW.exec(text)
  if (match !== null) return { box: match[1] as string, section: Number(match[2]), card: Number(match[3]) }
  match = PLACE_BEFORE.exec(text)
  if (match !== null) return { box: `Box ${match[1]}`, section: Number(match[2]), card: Number(match[3]) }
  match = DEPARTED_BEFORE.exec(text)
  if (match !== null) return { box: `Box ${match[1]}`, section: null, card: null }
  match = PLACE_NO_SECTION.exec(text)
  if (match !== null) return { box: match[1] as string, section: null, card: Number(match[2]) }
  return null
}

/** A place label with its card number left out, `RB Origins, Section 2`: for a copy that has left the shelf, whose
 *  number now belongs to the next card. A label of no place shape is answered as a sentence, whole. */
export function placeWithoutCardOf(label: string): string {
  const place = placePartsOf(label)
  if (place === null) return sayPlace(label)
  return place.section === null ? place.box : `${place.box}, Section ${place.section}`
}

/** A place label as the words a screen draws one per element, the separator drawn by CSS (D218):
 *  `['RB Origins', 'Section 2', 'Card 5']`, or the label whole when it is no place. */
export function placeWordsOf(label: string): string[] {
  const place = placePartsOf(label)
  if (place === null) return [label]
  return [
    place.box,
    ...(place.section === null ? [] : [`Section ${place.section}`]),
    ...(place.card === null ? [] : [`Card ${place.card}`]),
  ]
}

/** The second scale: how far into its own SECTION a card sits. Null when there is no honest
 *  answer — a pooled card, a degraded block, a box the server cannot size. */
export type SectionDepth = {
  /** `Place.card`, the server's own slot number inside the section. Never derived here.
   *  NULL FOR A DEPARTED COPY, which has left every slot in the section it was in. */
  slot: number | null
  /** The denominator, and `growing` is what says which of the two things it is. */
  of: number
  /** True when the far bound is not final, so the number can be larger tomorrow. */
  growing: boolean
  /** 0..100 along the section track: the CENTRE of this card's own cell, so the mark sits on
   *  the card and not on the boundary in front of it (LOC-05). NULL where there is no card to
   *  mark, a departed copy. The bar keeps the mark mounted and animates it away rather than
   *  deleting it; see `PositionBar.tsx`. */
  marker: number | null
  /** This card's own cell on the track, as a left edge and a width in percent, or null. */
  cell: { readonly left: number; readonly width: number } | null
  sentence: string
  /** THE CAPTION'S TWO HALVES, HANDED OVER AS FIELDS AND NEVER RECOVERED BY SPLITTING
   *  `sentence`. The ruler's caption ellipsizes its head and pins its tail, which needs two
   *  elements. Each half is now a LIST OF FACTS (D218) rather than a joined string — `head` is
   *  `['Section 6']` or `['Section 6', 'Rares']` when the owner has named the section (D132),
   *  and `tail` is one or two facts depending on `growing` and whether the copy departed. A
   *  caller draws each list as sibling elements with the separator drawn by CSS; joining every
   *  entry of `head` then `tail` with `' · '` is byte-identical to `sentence`, which stays
   *  whole because it is also the accessible name (D41). */
  head: readonly string[]
  tail: readonly string[]
  /** The ruler's two ends IN SECTION NUMBERS: `1` at the far back and the section's own size at
   *  the front (D260). The box-wide bounds this carried before
   *  were a second scale on one instrument (LOC-04). */
  firstCard: number
  lastCard: number
}

/** The card ruler's ticks (D310): a tick at every 5th card, and every 10th one
 *  darker and numbered. `at` is the card's own cell centre, the same place the pin stands, so a
 *  tick labelled 10 sits exactly where the pin sits on card 10. The section's last card is never
 *  ticked: the ruler's end label already says it, and a number within 1 card of the end is
 *  dropped for the same reason (`label` false), its tick stays.
 *  ponytail: past 100 cards the pitch is 10 and the majors every 50, so a section stays legible
 *  on a narrow ruler. Add a coarser rule only if the owner holds sections past a few hundred. */
export type RulerTick = { card: number; at: number; major: boolean; label: boolean }
export function rulerTicksOf(of: number): RulerTick[] {
  const [pitch, majorEvery] = of <= 100 ? [5, 10] : [10, 50]
  const out: RulerTick[] = []
  for (let card = pitch; card < of; card += pitch) {
    const major = card % majorEvery === 0
    out.push({ card, at: ((card - 0.5) / of) * 100, major, label: major && card < of - 1 })
  }
  return out
}

/**
 * The section caption for the two states `sectionDepthOf` cannot answer — a card whose record
 * carries no section, and a box the server could not size. The ruler is drawn in both of them
 * (the box is still there; what is unknown is which part of it), so it needs a sentence.
 *
 * "WHICH PART OF THE BOX", NOT "WHICH SECTION", on purpose: the sentence must not presuppose
 * the very thing it is saying is unknown. This stays on the right side of D68 — that entry
 * deleted an object that drew a FAILED MEASUREMENT as if it were a position; this one claims
 * nothing at all.
 */
export function sectionBlankSentence(place: Place, persona: Persona = 'owner'): string {
  if (isDeparted(place)) {
    /* A section the card left with no card on hand has no span to draw: it is known, and empty. */
    if (place.section !== null && sectionSpan(place) === null) {
      return persona === 'fulfiller' ? 'The section it was in is empty now' : 'the section it was in is empty now'
    }
    return persona === 'fulfiller'
      ? 'Which part of the box it was in is not recorded'
      : 'which part of the box it was in is not recorded'
  }
  return persona === 'fulfiller'
    ? 'Which part of the box this sits in is not known yet'
    : 'which part of the box this sits in is not known yet'
}

/** The section's bounds, with no one card in mind — the arithmetic `sectionDepthOf` and
 *  `sectionCountOf` both stand on. `start`/`of`/`growing` are D58's units throughout: a card
 *  COUNT, never a stored index. Null where neither caller can go on: no section, or a box the
 *  server could not size. */
function sectionSpan(place: Place): { start: number; of: number; growing: boolean } | null {
  const { section, section_start: start, section_end: end, box_total: total } = place
  if (section === null) return null
  if (!Number.isFinite(total) || total <= 0) return null
  if (!Number.isFinite(start) || start < 1) return null

  // A box has no lid (`D299`), so its last section always grows.
  const growing = end === null || end >= total
  const of = (growing ? total : (end ?? total)) - start + 1
  if (!Number.isFinite(of) || of <= 0) return null
  return { start, of, growing }
}

/** The section's own card count (D58's units), with no one card's position in mind — what a
 *  section HEADER states, on `#/inventory`'s walk and everywhere else a section is named
 *  without naming a card inside it. Null where `sectionDepthOf` would also refuse: a pooled
 *  block (D24) or a box the server could not size.
 *
 *  THE ONE NUMBER STATED IS THIS SECTION'S OWN COUNT, NEVER THE BOX-WIDE SPAN `section_start`/
 *  `section_end` carry. A header built from those two box-wide numbers reads in a different
 *  scale than a row's own `card` (the count WITHIN the section, D58) — `#54–#93` over a row
 *  reading `#37` is not out of range, it is two rulers on one screen, the bug D092 already
 *  named for the position bar and this repeats one scale up. */
export type SectionCount = { of: number; growing: boolean }
export function sectionCountOf(place: Place): SectionCount | null {
  if (place.located === false) return null
  const span = sectionSpan(place)
  return span === null ? null : { of: span.of, growing: span.growing }
}

/** A section title in its two parts: `head` names the section (and, on `#/orders`, the box), and
 *  `count` is `sectionCountOf`'s answer in words, or null where it has none. Two parts because
 *  a narrow column may cut the name but never the count (`SectionTitle.tsx` draws them). */
export type SectionTitleParts = { readonly head: string; readonly count: string | null }

/** `19 cards`, `1 card`. The words every section title states its count in. */
export function sectionCountWords(count: SectionCount | null): string | null {
  return count === null ? null : `${count.of} card${count.of === 1 ? '' : 's'}`
}

/** The whole title as one sentence: what a screen reader hears, what a fold groups by, and
 *  exactly the text `SectionTitle` draws. */
export function sectionTitleText(parts: SectionTitleParts): string {
  return parts.count === null ? parts.head : `${parts.head}, ${parts.count}`
}

/**
 * A section is `growing` when the box is open AND its declared end reaches or passes what the
 * box currently holds — the last section, the one the next capture lands in. A growing section
 * is measured against its fill and says only the count (the owner's ruling, 2026-09-19: no
 * `so far` anywhere); a settled one against its declared width and says `slots`.
 */
export function sectionDepthOf(place: Place): SectionDepth | null {
  if (place.located === false) return null

  const { card: slot, section } = place
  const gone = isDeparted(place)
  if (section === null) return null
  /* THE BARE NUMBER IS DROPPED, THE NAME STAYS (the owner's report, 2026-09-25: "Section 1"
     said twice on one panel — here and again on `PositionLabel`'s big header beside this bar,
     which draws the section number on every row this ruler is ever shown next to. Only the
     NAME is new information at this spot (D132 named the section; nothing else on the row
     says it), so `head` carries the name alone when the owner gave one, and nothing at all
     when he did not — never the bare `Section N` this was pinned to before. */
  const head: readonly string[] = place.section_name ? [place.section_name] : []
  /* A DEPARTED COPY KEEPS THE SECOND SCALE AND LOSES ONLY ITS MARK (D313). `card` is null the
     moment it leaves, and returning null here used to take the whole zoom block with it — 40 of
     the 85px the lens was worth, and the reason the panel changed size on the press that sold
     the card. The section it was in is still a real run of slots and is still worth drawing;
     what is not true any more is that this copy is at a number inside it. */
  if (!gone && (slot === null || !Number.isFinite(slot) || slot < 1)) return null

  const span = sectionSpan(place)
  if (span === null) return null
  const { of, growing } = span

  /* THE MARK SITS ON THE CARD (LOC-05): the centre of card `slot`'s own cell, one cell of `of`.
     Card 1 is the far back, so the back is the track's left end and card `of` its right. */
  const marker = gone || slot === null ? null : clamp(((slot - 0.5) / of) * 100, 0, 100)
  const cell = gone || slot === null ? null : { left: clamp(((slot - 1) / of) * 100, 0, 100), width: 100 / of }

  /* SECTION NUMBERS AT BOTH ENDS, the same count the caption and the big numeral use (LOC-04). */
  const firstCard = 1
  const lastCard = of

  if (gone || slot === null) {
    /* A SHORT TAIL THAT DOES NOT FIGHT THE RULER UNDER IT. The old two facts (`40 slots`,
       `this copy is not in one`) forced the head — the section's own name — to be the part
       that ellipsized (`PositionBar.css` had it backwards: the head shrank, the tail never
       did), so a named section read as `Secti… · 40 slots · this copy is not in one`, cut
       mid-word beside a ruler still drawing the section whole. `sectionDepthOf` gets only a
       `Place`, which carries no sold/retired distinction — a caller that reads the copy's own
       `state` could say `sold from here` or `retired from here`, but every caller of this
       function today is fed through `PositionBar`, which does not thread that word in either.
       One neutral phrase, shorter than what it replaces, says exactly what is known and no
       more (D284 — the count only ever goes down). */
    /* THE TAIL IS EMPTY HERE TOO NOW (the owner's Direction-B build, 2026-09-25). It used to say
       `was card 4` — a fact `CardLocations.tsx`'s `RowIdentity` now carries on the header, struck
       through, with `Was at ...` as its own accessible name. Left populated, this caption
       appeared on a sale that it had been ABSENT for the instant before (no section name, live)
       — the exact D313 violation this file's own `PositionBar.tsx` exists to forbid: a press
       resizing the row it lands in, caught by `inventory.spec.ts`'s "the press that sells a copy
       moves nothing outside the panel it lands in". The caption's presence now depends only on
       `head` (a section name), which a sale does not change. */
    const tail: readonly string[] = []
    return {
      slot: null,
      of,
      growing,
      marker: null,
      cell: null,
      sentence: [...head, ...tail].join(' · '),
      head,
      tail,
      firstCard,
      lastCard,
    }
  }

  /* THE TAIL IS EMPTY HERE NOW (the owner's Direction-B build, 2026-09-25: "'Card 5 of 39' and
     '39 cards' repeat the 39. Say it once."). `CardLocations.tsx`'s `RowIdentity` states
     `Card 5 of 39` once, on the header, which is BOTH the slot this caption's own comment once
     justified dropping AND the section's size the tail was left to say alone — so once the
     header carries the size too, the tail has nothing left that is not said elsewhere. The
     ruler still marks the exact card; it does so as a picture; the words move to the header. */
  const tail: readonly string[] = []
  return {
    slot,
    of,
    growing,
    marker,
    cell,
    sentence: [...head, ...tail].join(' · '),
    head,
    tail,
    firstCard,
    lastCard,
  }
}

