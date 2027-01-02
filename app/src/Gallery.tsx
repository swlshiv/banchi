import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'

import type { Place, SearchGroup, SectionDetail } from './types'
import { PullConfirm } from './PullConfirm'
import { PositionBar } from './PositionBar'
import { PositionLabel } from './PositionLabel'
import { SearchField } from './SearchField'
import { CardLocations } from './CardLocations'
import { HistoryFloatSpecimen } from './HistoryFloat'
import { TrendCell } from './PriceTrend'
import {
  Button, CheckTable, Chip, ConfirmSheet, EmptyState, FactFilter, Icon, IconButton, Kbd, Loading, Lockup, Logo, Modal, Money, Notice, Page, PageUndo, Pill, Popover, Refusal, ReloadButton, Retry, Slot,
  KeyHint, Meter, Section, SectionPicker, Segmented, Select, Sheet, Stat, StatusSlot, Tile, Toolbar, Verdict, VARIANTS as LOGO_VARIANTS,
  DidYouMean, EmptyFrame, FailureNotice, PageHeader, QueuedMark, QueuedNote, ServerSaid, ShipTo, Skeleton, SkeletonText, UnreadLine,
  Checkbox, InlineField, Switch, WrapInput,
  type ButtonSize, type ButtonVariant, type IconName, type PillTone,
} from './kit'
import { MARKS } from './kit/markPalettes'
import { ICON_MEANINGS, ICON_NAMES } from './kit/Icon'
import { BoxLabel, CardLine, CardThumb, ClearAll, FilterCount, OrderLink, PickPanel, ProductLink, SortControl, type SortValue } from './kit/data'
import { DataSpecimens } from './kit/data.specimens'
import { Dialog } from './kit/overlay'
import { FilterBar, HideToggle, SortHeader } from './kit/filters'
import { FILTER_FACETS, FilterSpecimens } from './kit/filters.specimens'
import { CardPicker, SettingsEditor, SettingsOp } from './kit/settings'
import { SettingsSpecimens } from './kit/settings.specimens'
import { ToastLine, ToastPress } from './kit/toast'
import './Gallery.css'

/* THE KIT — every primitive Banchi is built from, on one page, so the tokens are looked at
 * rather than only written. `make screenshot` renders it and `make design-check` measures the
 * Fulfillment floors here. Nothing is wired to a server.
 *
 * THAT LAST SENTENCE WAS FALSE FOR THE ONE THING ON THIS PAGE MADE OF PIXELS, until 2026-09-06.
 * `CardLocations`'s Fulfiller skin draws an `<img>` per photo-bearing copy, and its source was
 * `photoUrl(box, index)` — so the sheet fetched whatever was in boxes 3, 4 and 7 of whichever
 * store answered the capture port, and showed different cards as those boxes changed. Two costs,
 * and the second is the serious one: the page whose entire purpose is being compared against a
 * reference (docs/DESIGN.md's mandatory loop) was the page nobody could reproduce, and a pooled
 * capture is a code card whose photograph is a bearer instrument (D24) that `make screenshot`
 * would have written into `captures/ui/`. `GET /photo/<box>/<index>` serves stored bytes and
 * does not know a code card from a Thievul; nothing filters it here.
 *
 * SO THE SHEET BRINGS ITS OWN IMAGE — `SPECIMEN_PHOTO` below, through `CardLocations`'s
 * `photoSrc` seam, which no screen in the product passes. What was NOT done is the one-line
 * version: setting `has_photo: false` on the four fixtures buys a closed sheet by deleting the
 * photo-bearing shell from the page whose job is to draw every shell, and
 * `app/tests/gallery.spec.ts` exists to refuse exactly that trade for the departed and pooled
 * rows. Both photo shells are still drawn here: four copies carry an image, two carry the
 * missing-photo sentence.
 *
 * The four pull-confirm specimens keep their `data-specimen` names and their order:
 * app/tests/fulfillment.spec.ts's pull-confirm describe block measures the vertical gaps
 * between exactly those (folded from app/tests/pull-confirm.spec.ts, test-audit M1). */

const noop = () => {}

// ---------------------------------------------------------------------------- fixtures

/* EVERY OVERRIDE THAT MOVES `index` MUST MOVE `slot` TOO, and three of them did not until
   2026-09-05. `slot` is the numerator of `#N of M` (D58) and `index` is the store key; the base
   below is internally consistent (card 40 is the 15th card of a section starting at 26), so an
   override setting `index: 12` and leaving `slot` alone drew `Box 7, Section 1, Card 12`
   over the caption `#40 of 62` — an impossible card, on the one sheet whose entire purpose is
   being looked at. Each fixture's `fraction` is what says which number is right. */
function place(over: Partial<Place>): Place {
  return {
    label: 'Box 3 · Section 2 · Card 15',
    box: 3,
    index: 40,
    slot: 40,
    section: 2,
    card: 15,
    box_name: 'ME01 commons',
    section_start: 26,
    section_end: 50,
    box_total: 250,
    fraction: 0.16,
    ...over,
  }
}

const CLOSED_BOX = place({})
const OPEN_BOX = place({ label: 'Box 7 · Section 1 · Card 12', box: 7, index: 12, slot: 12, section: 1, card: 12, box_name: null, section_start: 1, section_end: null, box_total: 62, fraction: 12 / 62 })
const SINGLE_SECTION = place({ label: 'Box 9 · Section 1 · Card 4', box: 9, index: 4, slot: 4, section: 1, card: 4, box_name: 'Bulk, unsorted', section_start: 1, section_end: null, box_total: 80, fraction: 0.05 })
const NO_FRACTION = place({ label: 'Box 4 · Section 1 · Card 1', box: 4, index: 1, slot: 1, section: 1, card: 1, box_name: null, section_start: 1, section_end: null, box_total: 0, fraction: null })
/* A COPY THAT HAS LEFT ITS BOX (D58, D68, D41), which is a ROW SHAPE and not a variation on a
   located one: `slot`, `section` and `card` are all null, because a card that has left is in no
   slot, and `join.departed_label` is what the server sends where a position label would be — the
   place it left (the fixture below keeps the older dotted form, which the label reader still
   reads). Two departed copies of one card at one place may read the same (the owner's ruling,
   2026-09-24).
   `server.ts:isDeparted` reads the NULL SLOT BESIDE A REAL LABEL, so handing this fixture a
   numeric slot turns the departed row back into an ordinary one and the shell it draws
   (`is-gone is-nobar`) stops being rendered anywhere on this sheet — which is exactly what
   `app/tests/gallery.spec.ts` is here to refuse. */
const DEPARTED = place({ label: 'Box 3 · departed · B3 #31', box: 3, index: 31, slot: null, section: null, card: null, fraction: null })
/* A POOLED COPY (D24): a count, not a location. `located: false` is the whole of it — the block
   carries no label at all, so the row draws the game's own name where a position would be and
   `pooled, <key>` under it. A different game from every other fixture here on purpose: the
   pooled shape only ever arrives on a game whose registry entry says it is unlocated. */
const POOLED = place({ located: false, label: null, game: 'pokemon_code', game_display: 'Pokémon code cards', box: 12, index: 5, slot: null, section: null, card: null, box_name: null, section_start: 1, section_end: null, box_total: 0, fraction: null })

/* BOX 3'S REAL TILING, so the two depth specimens below draw a strip of four chips rather than
   the three runs `spansOf` synthesises from a `Place` alone. `CLOSED_BOX` is card 40, the 15th
   of section 2 (26..50); `DEPARTED` left that same section. Named apart from this file's own
   `SECTIONS` nav table, which is a list of anchors and not of dividers. */
const BOX_SECTIONS: SectionDetail[] = [
  { section: 1, start: 1, end: 25, count: 25, name: null },
  { section: 2, start: 26, end: 50, count: 25, name: 'Rares' },
  { section: 3, start: 51, end: 120, count: 70, name: null },
  { section: 4, start: 121, end: 250, count: 130, name: null },
]

const GROUP: SearchGroup = {
  sku: '8421991',
  names: ['Thievul'],
  number: '108',
  printed_total: '198',
  number_display: '108/198',
  set_hint: 'me01',
  set: 'ME01: Mega Evolution',
  rarity: 'Rare',
  condition: 'Near Mint',
  listed: { pushed: 0, staged: 1, live: 2 },
  sold_here: 0,
  live_as_of: null,
  /* Four of the six copies below have not left by either door, and `listable` is the server's
     own `min(cap, on_hand)` — both move with the copies list rather than being typed beside it,
     so the header's figures and the rows it sits over cannot disagree on a sheet whose whole
     purpose is being looked at. */
  on_hand: 4,
  listable: 4,
  rank: 0,
  /* `capture_id` ON EVERY ROW BUT ONE, and the null is the specimen (D93): a record written
     before ids were kept cannot be aimed at, so the order walk draws a reason where the take
     would be. A gallery whose every copy carried one would never show that row. */
  copies: [
    { key: '3/40', state: 'identified', state_at: null, has_photo: true, capture_id: 'cap-3-40', place: CLOSED_BOX },
    { key: '7/12', state: 'identified', state_at: null, has_photo: true, capture_id: 'cap-7-12', place: OPEN_BOX },
    { key: '9/4', state: 'captured', state_at: null, has_photo: false, capture_id: null, place: SINGLE_SECTION },
    { key: '4/1', state: 'sold', state_at: null, has_photo: true, capture_id: 'cap-4-1', place: NO_FRACTION },
    { key: '3/31', state: 'sold', state_at: null, has_photo: true, capture_id: 'cap-3-31', place: DEPARTED },
    /* NO PHOTOGRAPH ON THE POOLED ROW, AND IT IS THE PRODUCT'S SHAPE RATHER THAN A MISSING
       FIXTURE. The opsec half of this reason moved on 2026-09-06 and is recorded rather than
       deleted: while the sheet drew `photoUrl`, a photographed pooled fixture would have put a
       live code card into `captures/ui/`, and that is now impossible for every row here at
       once — the image is `SPECIMEN_PHOTO` and the store is not asked. What is left is the
       reason that was always the stronger one: `app/tests/fulfillment.spec.ts` asserts a pooled
       card is never on the Fulfiller's screen at all, so a photographed pooled copy is a shape
       this product does not produce. The missing-photo sentence it draws instead is a real
       state. */
    { key: '12/5', state: 'identified', state_at: null, has_photo: false, capture_id: 'cap-12-5', place: POOLED },
  ],
}

/* A SKU-LESS GROUP, WHICH IS TWO REAL SHAPES AT ONCE (D119): the bag `do_search` returns for
   cards that matched a query and carry no SKU, and the one-copy group `Inventory.tsx:loneGroup`
   builds locally for a card the search cannot reach at all. Both draw a header with no live
   figure and no counts line, because `emit` has not written a listing record and every listing
   number would be a structural zero. `listable` is 1 and stays 1 — the server's own answer —
   which is why the SENTENCE is what the header drops rather than the figure.

   DELIBERATELY NO `currentKey`: `app/tests/gallery.spec.ts` counts `is-nobar` and `is-current`
   rows PAGE-WIDE, and its own comment argues that page-wide is the stronger claim. A located,
   non-departed, non-pooled, non-current copy adds to none of those counters. */
const LOOSE_GROUP: SearchGroup = {
  sku: null,
  names: [],
  number: null,
  printed_total: null,
  number_display: null,
  set_hint: null,
  set: null,
  rarity: null,
  condition: null,
  listed: { pushed: 0, staged: 0, live: 0 },
  sold_here: 0,
  live_as_of: null,
  on_hand: 1,
  listable: 1,
  rank: 0,
  copies: [
    { key: '5/9', state: 'captured', state_at: null, has_photo: true, capture_id: 'cap-5-9', place: OPEN_BOX },
  ],
}

/* THE SPECIMEN PHOTOGRAPH, and it is a drawing rather than a photograph on purpose.
 *
 * WHY IT IS BUNDLED: a data URI is a closed system — no origin, no port, no store, no server
 * that has to be up. `make screenshot` renders this page against `make dev` alone, and the
 * render is the same bytes in every checkout on every day, which is what makes comparing it
 * against the spec the loop docs/DESIGN.md calls mandatory rather than a coin toss.
 *
 * WHY 9:16 AND NOT CARD-SHAPED: 2160x3840 is the rig's stored aspect, the same reasoning
 * `app/tests/review.spec.ts` states over its own fixture. `.card-locations-fulfiller
 * .card-locations-photo` is `aspect-ratio: 63/88` with `object-fit: cover`, so a real capture
 * is cropped to its middle 78.5% vertically and a card-shaped source would quietly show a crop
 * the product never performs. Everything drawn below sits inside that band.
 *
 * WHY IT NAMES ITS OWN COLORS. `tokens.css` is the only file in `app/` that may name one, and
 * this is the same exception `app/src/kit/markPalettes.ts` argues at D102: these are an
 * ILLUSTRATION's colors, not the interface's, and they must not follow the theme — the photo
 * sits on `--bn-stage-*` ground that is dark in light and dark alike, because the subject is a
 * photograph. `make docs-audit`'s `raw color` row cannot see it either way; its scope is
 * `app/src/*.css` and this is a `.ts` expression.
 *
 * AND WHY IT SAYS SO IN WORDS: a render of this page ends up in `captures/ui/`, and the one
 * thing a reader of that file must never have to wonder is whether they are looking at a real
 * card out of a real box. */
const SPECIMEN_SVG =
  '<svg xmlns="http://www.w3.org/2000/svg" width="2160" height="3840" viewBox="0 0 1080 1920">' +
  // The stand. `--bn-stage-bg-2`'s value, so the ground under this card is the same family the
  // product's own viewfinders and photo heroes are drawn on.
  '<rect width="1080" height="1920" fill="#171b25"/>' +
  // The card, at 63:88, inside the middle band `object-fit: cover` keeps.
  '<rect x="90" y="331" width="900" height="1257" rx="44" fill="#d7dae1" stroke="#aab0bd" stroke-width="6"/>' +
  '<rect x="134" y="375" width="812" height="1169" rx="26" fill="none" stroke="#b8bec9" stroke-width="5"/>' +
  '<rect x="186" y="427" width="708" height="86" rx="18" fill="#c3c8d2"/>' +
  '<rect x="186" y="551" width="708" height="668" rx="18" fill="#6f7f99"/>' +
  '<rect x="186" y="1257" width="708" height="58" rx="14" fill="#c3c8d2"/>' +
  '<rect x="186" y="1349" width="470" height="58" rx="14" fill="#c3c8d2"/>' +
  '<text x="540" y="915" text-anchor="middle" font-family="monospace" font-size="88" ' +
  'letter-spacing="10" fill="#eef0f4">SPECIMEN</text>' +
  '</svg>'

/** `encodeURIComponent` rather than base64, so the drawing above stays readable and editable in
 *  this file — a base64 blob is a color nobody can see and a rectangle nobody can move. */
const SPECIMEN_PHOTO = `data:image/svg+xml;utf8,${encodeURIComponent(SPECIMEN_SVG)}`

const SECTIONS: readonly { id: string; label: string; group: string }[] = [
  { id: 'mark', label: 'The mark', group: 'Foundations' },
  { id: 'lockup', label: 'Lockup', group: 'Foundations' },
  { id: 'page', label: 'Page', group: 'Foundations' },
  { id: 'color', label: 'Color', group: 'Foundations' },
  { id: 'type', label: 'Type', group: 'Foundations' },
  { id: 'space', label: 'Space & radius', group: 'Foundations' },
  { id: 'elevation', label: 'Elevation', group: 'Foundations' },
  { id: 'motion', label: 'Motion', group: 'Foundations' },
  { id: 'icons', label: 'Icons', group: 'Foundations' },
  { id: 'buttons', label: 'Buttons', group: 'Primitives' },
  { id: 'icon-button', label: 'Icon button', group: 'Primitives' },
  { id: 'icon-glyphs', label: 'Icon button glyphs', group: 'Primitives' },
  { id: 'kbd', label: 'Keycaps', group: 'Primitives' },
  { id: 'pills', label: 'Pills & dots', group: 'Primitives' },
  { id: 'fields', label: 'Fields', group: 'Primitives' },
  { id: 'segmented', label: 'Segmented & tabs', group: 'Primitives' },
  { id: 'section-pick', label: 'Section pick', group: 'Primitives' },
  { id: 'notice', label: 'Notice', group: 'Primitives' },
  { id: 'failure', label: 'Refusal & retry', group: 'Primitives' },
  { id: 'overlays', label: 'Sheets & popovers', group: 'Primitives' },
  { id: 'receipt', label: 'Receipt & toast', group: 'Primitives' },
  { id: 'empty', label: 'Empty state', group: 'Primitives' },
  { id: 'skeleton', label: 'Skeleton & progress', group: 'Primitives' },
  { id: 'data', label: 'Data', group: 'Primitives' },
  { id: 'surfaces', label: 'Surfaces & menu', group: 'Primitives' },
  { id: 'data-kit', label: 'Money, filters & links', group: 'Primitives' },
  { id: 'filtering', label: 'Filter bar', group: 'Primitives' },
  { id: 'settings', label: 'Settings sheet', group: 'Primitives' },
  { id: 'held', label: 'Hover and focus', group: 'Primitives' },
  { id: 'pull-confirm', label: 'Pull-confirm', group: 'Screen pieces' },
  { id: 'position', label: 'Position bar', group: 'Screen pieces' },
  { id: 'position-label', label: 'Position label', group: 'Screen pieces' },
  { id: 'search', label: 'Search field', group: 'Screen pieces' },
  { id: 'locations', label: 'Card locations', group: 'Screen pieces' },
  { id: 'history-float', label: 'Price history card', group: 'Screen pieces' },
]

const COLORS: readonly { name: string; token: string; ink?: boolean }[] = [
  { name: 'Page', token: '--bn-bg' },
  { name: 'Surface', token: '--bn-surface' },
  { name: 'Surface 2, sunken', token: '--bn-surface-2' },
  { name: 'Surface 3, hover', token: '--bn-surface-3' },
  { name: 'Ink', token: '--bn-ink', ink: true },
  { name: 'Ink 2', token: '--bn-ink-2', ink: true },
  { name: 'Ink 3', token: '--bn-ink-3', ink: true },
  /* no "Aa" sample: ink-4 is for icons, separators and edges, never for a word */
  { name: 'Ink 4, not for text', token: '--bn-ink-4' },
  { name: 'Line', token: '--bn-line' },
  { name: 'Line strong', token: '--bn-line-strong' },
  { name: 'Accent', token: '--bn-accent', ink: true },
  { name: 'Accent hover', token: '--bn-accent-hover', ink: true },
  { name: 'Accent press', token: '--bn-accent-press', ink: true },
  { name: 'Accent tint', token: '--bn-accent-tint' },
  { name: 'Live', token: '--bn-live', ink: true },
  { name: 'Live tint', token: '--bn-live-tint' },
  { name: 'OK', token: '--bn-ok', ink: true },
  { name: 'OK tint', token: '--bn-ok-tint' },
  { name: 'Warn', token: '--bn-warn', ink: true },
  { name: 'Warn tint', token: '--bn-warn-tint' },
  { name: 'Danger', token: '--bn-danger', ink: true },
  { name: 'Danger tint', token: '--bn-danger-tint' },
]

/* The text roles: one specimen each, named and labelled with the class that gives it. */
const TEXT_ROLES: readonly { cls: string; name: string; sample: string }[] = [
  { cls: 'bn-eyebrow', name: 'Eyebrow, mono caps', sample: 'Design system' },
  { cls: 'bn-label', name: 'Label, Inter caps', sample: 'This session' },
  { cls: 'bn-label bn-label-tight', name: 'Label, set closer', sample: 'Most recent first' },
  { cls: 'bn-medium', name: 'Medium, a step lighter', sample: '12 Cards' },
  { cls: 'bn-money', name: 'Money, tabular', sample: '$1,234.50' },
  { cls: 'bn-mono', name: 'Mono, machine strings', sample: '2026-09-02-box3-01' },
  { cls: 'bn-tnum', name: 'Tabular figures, Inter', sample: '1,625 cards, 443 SKUs' },
  { cls: 'bn-muted', name: 'Muted, ink-3', sample: 'Metadata and captions' },
  { cls: 'bn-clamp-2', name: 'Two lines at most', sample: 'Orianna, Mechanical Marvel of the Clockwork Court, Signature Showcase Printing' },
  { cls: 'bn-faint', name: 'Faint, the faintest a word goes: ink-3', sample: 'The lightest word' },
  { cls: 'bn-ink-2', name: 'Second ink, ink-2', sample: 'A quieter fact' },
  { cls: 'bn-fs-sm', name: 'Metadata size, 12px', sample: 'Box One and Box Two' },
  { cls: 'bn-fs-xs', name: 'Smallest fact size, 11px', sample: '40 Cards, Dec 27' },
  { cls: 'bn-plain', name: 'Plain, a fact inside a colored note: ink', sample: 'Section 3 has 41 cards.' },
  { cls: 'bn-ok-ink', name: 'Success ink, the tick of a finished job', sample: 'All 3 Sold' },
]

const TYPE_SCALE: readonly { token: string; px: number; role: string }[] = [
  { token: '--bn-fs-5xl', px: 48, role: 'Home greeting' },
  { token: '--bn-fs-4xl', px: 36, role: 'Hero figure' },
  { token: '--bn-fs-3xl', px: 28, role: 'Page title' },
  { token: '--bn-fs-2xl', px: 22, role: 'Stat value, question' },
  { token: '--bn-fs-xl', px: 18, role: 'Section heading' },
  { token: '--bn-fs-lg', px: 16, role: 'Row primary' },
  { token: '--bn-fs-base', px: 14, role: 'Body' },
  { token: '--bn-fs-md', px: 13, role: 'Controls, table' },
  { token: '--bn-fs-sm', px: 12, role: 'Metadata' },
  { token: '--bn-fs-xs', px: 11, role: 'Label, pill' },
  { token: '--bn-fs-2xs', px: 10, role: 'Keycap, badge' },
]

const SPACES = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '10'] as const
const RADII = ['xs', 'sm', '', 'lg', 'xl', '2xl', 'full'] as const
const VARIANTS: readonly ButtonVariant[] = ['default', 'primary', 'ghost', 'quiet', 'danger', 'danger-solid', 'ok', 'tint']
const SIZES: readonly ButtonSize[] = ['sm', 'md', 'lg', 'xl']
const TONES: readonly PillTone[] = ['default', 'accent', 'ok', 'warn', 'danger', 'live']

/** The slot and the live count, pressed: the dashed box is the room the slot holds, and the line
 *  under it does not move when the pill arrives or the count gains a digit. */
function SlotSpecimen() {
  const [on, setOn] = useState(false)
  return (
    <div className="kit-row kit-row-wrap">
      <div className="kit-slot-demo">
        <Slot>
          {on ? <Pill tone="accent">3 ticked</Pill> : null}
        </Slot>
        <span>The line below the slot holds still.</span>
      </div>
      <Button size="sm" variant="ghost" onClick={() => setOn((v) => !v)}>
        {on ? 'Empty the slot' : 'Fill the slot'}
      </Button>
      <span>
        Live count <span className="bn-live-count">{on ? 128 : 7}</span> cards
      </span>
    </div>
  )
}

// ----------------------------------------------------------------------- held states

/* A HELD SPECIMEN TAKES THE KIT'S OWN HOVER AND FOCUS RULES, so no rule is copied by hand and none can drift.
 * Each loaded rule that names a pointer or focus state gets a twin right after it, with the same weight and
 * declarations, that matches inside a `data-force-state` wrapper. The kit's own rule stays as written, so a check
 * that reads the loaded rules still reaches every part drawn here. Focus lands on one control only, the wrapper's
 * first. */
const HELD_FOCUS = '[data-force-state="focus"] :where(button, input, textarea, a[href], summary):where(:first-of-type)'
const HELD: Readonly<Record<string, string>> = {
  hover: '[data-force-state="hover"] *',
  focus: HELD_FOCUS,
  'focus-visible': HELD_FOCUS,
  'focus-within': '[data-force-state="focus"] *',
}

function useHeldStates(): void {
  useLayoutEffect(() => {
    const added: (readonly [CSSStyleSheet | CSSGroupingRule, CSSRule])[] = []
    const walk = (parent: CSSStyleSheet | CSSGroupingRule) => {
      for (const rule of Array.from(parent.cssRules)) {
        if ('cssRules' in rule) walk(rule as CSSGroupingRule)
        if (!(rule instanceof CSSStyleRule)) continue
        const was = rule.selectorText
        /* A rule for what is NOT under the pointer or in focus gets no twin: the twin would match the part even while
           the pointer is on it. */
        if (/:not\([^()]*:(hover|focus)/.test(was)) continue
        const held = was.replace(/:(hover|focus-visible|focus-within|focus)(?![\w-])/g, (_real: string, state: string) => `:is(${HELD[state]})`)
        if (held === was) continue
        /* A selector the browser refuses, such as a state after a pseudo-element, gets no twin. */
        try {
          const at = parent.insertRule(held + rule.cssText.slice(was.length), Array.from(parent.cssRules).indexOf(rule) + 1)
          added.push([parent, parent.cssRules[at]!])
        } catch {
          continue
        }
      }
    }
    for (const sheet of Array.from(document.styleSheets)) {
      /* A font sheet from another origin refuses the read, and holds no rule of the kit. */
      try {
        walk(sheet)
      } catch {
        continue
      }
    }
    return () => {
      for (const [parent, twin] of added) {
        const at = Array.from(parent.cssRules).indexOf(twin)
        if (at !== -1) parent.deleteRule(at)
      }
    }
  }, [])
}

// ------------------------------------------------------------------------- scaffolding

/** One specimen: its name, the drawing, and one line under it that says what is drawn. */
function Spec({ name, label, says, wide, forcePressed, children }: { name?: string; label: string; says: string; wide?: boolean; forcePressed?: boolean; children: ReactNode }) {
  return (
    <div className={`kit-spec${wide ? ' kit-spec-wide' : ''}`} data-specimen={name} data-force-state={forcePressed ? 'pressed' : undefined}>
      <div className="kit-spec-label bn-label">{label}</div>
      <div className="kit-spec-body">{children}</div>
      <p className="kit-spec-note" data-specimen-says>{says}</p>
    </div>
  )
}

/** One part held under the pointer, then in keyboard focus. `only` is for a part that has one of the two. */
function HeldSpec({ name, label, says, only, children }: { name: string; label: string; says: string; only?: 'hover' | 'focus'; children: ReactNode }) {
  return (
    <Spec name={name} label={label} says={says}>
      {only === 'focus' ? null : <div data-force-state="hover">{children}</div>}
      {only === 'hover' ? null : <div data-force-state="focus">{children}</div>}
    </Spec>
  )
}

/** A filter bar in a column of `width` px: the page's own container name, so the bar's narrow rules answer to it. */
function BarColumn({ width, children }: { width: number; children: ReactNode }) {
  return <div style={{ width, maxWidth: '100%', containerType: 'inline-size', containerName: 'bn-page' }}>{children}</div>
}

/** A bar whose resting view leaves rows out: the press shows them and leaves them out again. `long` passes the two
 *  options of a count line that a narrow column has no room for. */
function AsideBar({ width, long, shownAtStart = false }: { width: number; long?: boolean; shownAtStart?: boolean }) {
  const [shown, setShown] = useState(shownAtStart)
  return (
    <BarColumn width={width}>
      <FilterBar
        facets={FILTER_FACETS}
        value={{}}
        onChange={noop}
        search={{ query: '', onChange: noop }}
        count={{
          shown: shown ? 24 : 20,
          total: 24,
          wideOnly: long,
          ownRow: long,
          aside: { count: 4, words: 'sold out', press: 'Show Sold Out', undo: 'Hide Sold Out', shown, onChange: setShown },
        }}
      />
    </BarColumn>
  )
}

function Code({ children }: { children: ReactNode }) {
  return <code className="kit-code">{children}</code>
}

function FieldSpecimen({ persona }: { persona: 'owner' | 'fulfiller' }) {
  const [text, setText] = useState(persona === 'owner' ? 'thievul' : '')
  return <SearchField value={text} onChange={setText} persona={persona} />
}

function MotionDemo({ duration, ease }: { duration: string; ease: string }) {
  const [tick, setTick] = useState(0)
  return (
    <button type="button" className="kit-motion" onClick={() => setTick((n) => n + 1)} title="Play">
      <span key={tick} className="kit-motion-dot" style={{ animationDuration: `var(${duration})`, animationTimingFunction: `var(${ease})` }} />
      <span className="kit-motion-label">
        <span className="bn-mono">{duration.replace('--bn-', '')}</span>
        <span className="bn-mono kit-motion-ease">{ease.replace('--bn-', '')}</span>
      </span>
      <Icon name="play" size={12} className="kit-motion-play" />
    </button>
  )
}

/* THE PAGE SCAFFOLD'S PARTS, drawn one by one. The page itself is `Page`: this sheet is one. */
const LONG_ANSWER =
  'The box you pressed is closed, so no divider can go into it now. Open it again from the ' +
  'capture screen first, then press here once more. Every card already in it stays exactly ' +
  'where it is, and nothing about its sections changes until you open it.'

/* THE SECTION PICKER (D300): a Move-to-box's own destination, one Tab
 * stop and arrow keys between rows, "back"/"front" tags on either end of more than one. */
function SectionPickSpecimen() {
  const [value, setValue] = useState<string | null>(null)
  return (
    <SectionPicker
      value={value}
      onChange={setValue}
      sections={[
        { div: '1', section: 1, name: null, count: 22 },
        { div: '20', section: 2, name: 'Rares', count: 9 },
        { div: '31', section: 3, name: null, count: 3 },
      ]}
    />
  )
}

/* THE KIT'S SELECT, never the operating system's menu: the owner's own gripe. */
function SelectSpecimen() {
  const [from, setFrom] = useState<'market' | 'low'>('market')
  return (
    <Select
      label="Price from"
      value={from}
      onChange={setFrom}
      options={[
        { value: 'market', label: 'Market price' },
        { value: 'low', label: 'Lowest listing' },
      ]}
    />
  )
}

function ScaffoldSpecimens() {
  const [said, setSaid] = useState<'none' | 'short' | 'long'>('none')
  const [sort, setSort] = useState<'new' | 'old'>('new')
  const [find, setFind] = useState('')
  return (
    <div className="kit-grid">
      <Spec name="verdict" label="verdict: where things stand" says="One sentence that says where things stand." wide>
        <Verdict>12 cards are waiting to be priced.</Verdict>
      </Spec>
      <Spec name="toolbar" label="toolbar: folds as one unit" says="A search field, two chips and a sort in one row." wide>
        <Toolbar label="Specimen filters">
          <SearchField persona="owner" value={find} onChange={setFind} placeholder="Card name, number or SKU…" label="Find a card" controlHeight="bar" />
          <Chip pressed>Unsold</Chip>
          <Chip>Sold</Chip>
          <Segmented
            value={sort}
            onChange={setSort}
            label="Sort"
            options={[
              { value: 'new', label: 'Newest' },
              { value: 'old', label: 'Oldest' },
            ]}
          />
        </Toolbar>
      </Spec>
      <Spec name="pinbar" label="pinned bar: stays under the top bar, with its sentence" says="Presses that stay in view while the page scrolls, with one sentence beside them." wide>
        <div className="kit-row kit-row-wrap bn-pinbar">
          <Button variant="quiet">Cancel</Button>
          <Button variant="primary">Confirm</Button>
          <p className="bn-pinbar-line">Editing the layout.</p>
        </div>
        <div className="kit-row bn-pinbar bn-pinbar-foot">
          <Button variant="ghost">Show Fewer</Button>
        </div>
      </Spec>
      <Spec name="changed" label="changed: queued and not saved yet" says="A ring on what a queued change touched." wide>
        <div className="kit-row">
          <div className="bn-panel bn-panel-pad bn-changed">Section 2, 40 Cards</div>
        </div>
      </Spec>
      <Spec name="page-undo" label="undo: the newest reversible write's own door" says="The undo press, at rest and while it is busy." wide>
        <div className="bn-page-undo">
          <PageUndo onPress={() => {}} />
        </div>
        <div className="bn-page-undo">
          <PageUndo onPress={noop} busy />
        </div>
      </Spec>
      <Spec name="status-slot" label="status slot: holds its space" says="A slot that holds its room before an answer arrives." wide>
        <div className="kit-row kit-row-wrap">
          <Button size="sm" onClick={() => setSaid('short')} data-kit-answer="short">
            Press for an answer
          </Button>
          <Button size="sm" onClick={() => setSaid('long')} data-kit-answer="long">
            Press for a long answer
          </Button>
          <Button size="sm" variant="ghost" onClick={() => setSaid('none')}>
            Clear
          </Button>
        </div>
        <StatusSlot>
          {said === 'short' ? (
            <Refusal title="That section is empty." code="section_empty" detail="POST /boxes/3/sections">
              Fill it first.
            </Refusal>
          ) : said === 'long' ? (
            <Refusal title="This section holds nothing yet." code="section_empty" detail="POST /boxes/3/sections refused: the section is empty">
              {LONG_ANSWER}
            </Refusal>
          ) : null}
        </StatusSlot>
        <div className="bn-list-row kit-under-slot" data-kit-under-slot="">
          <Icon name="box" size={16} /> <span className="bn-grow">The row under the slot does not move</span>
        </div>
      </Spec>
      <Spec name="section" label="section: an h2 with its count" says="A titled part with its count and one action." wide>
        <Section title="Recent boxes" count={3} actions={<Button size="sm" variant="ghost">All boxes</Button>}>
          <p className="bn-read">A part of a page. Its title is a heading a screen reader can jump to.</p>
        </Section>
      </Spec>
      <Spec name="loading" label="loading: rows, for a list" says="Three placeholder rows for a list." wide>
        <Loading rows={3} />
      </Spec>
      <Spec name="loading-cards" label="loading: cards, for a grid" says="Four placeholder cards for a grid." wide>
        <Loading shape="cards" rows={4} />
      </Spec>
      <Spec name="loading-summary" label="loading: a summary band, for a screen that opens on figures" says="A headline and four figures, still loading." wide>
        <Loading shape="summary" />
      </Spec>
    </div>
  )
}

/* TWO SHAPES FOR "THAT DID NOT WORK", AND THE ONE RELOAD. */
function FailureSpecimens() {
  const [trying, setTrying] = useState(false)
  const [reloading, setReloading] = useState(false)
  const pulse = (set: (v: boolean) => void) => {
    set(true)
    window.setTimeout(() => set(false), 1600)
  }
  return (
    <div className="kit-grid">
      <Spec name="refusal" label="refusal: no retry" says="A refusal with no retry press.">
        <Refusal title="This cannot be done in the demo." code="demo_read_only">
          Selling and pricing a card do work here.
        </Refusal>
      </Spec>
      <Spec name="retry" label="retry: shows that it is trying" says="A failure whose retry press spins when pressed.">
        <Retry title="The server did not answer." code="unreachable" busy={trying} onRetry={() => pulse(setTrying)} />
      </Spec>
      <Spec name="reload" label="reload: one place, one key" says="The reload press at rest, busy and queued.">
        <div className="kit-row">
          <ReloadButton busy={reloading} onReload={() => pulse(setReloading)} hotkey={false} />
          <ReloadButton busy onReload={noop} hotkey={false} />
          <ReloadButton busy="queued" onReload={noop} hotkey={false} />
        </div>
      </Spec>
      <Spec name="failure-notice" label="failure notice: a retry and a refusal" says="A failure that may pass, and one that will not.">
        <FailureNotice failure={{ code: 'unreachable', message: 'The server did not answer.', kind: 'retry' }} title="The boxes could not be read." onRetry={noop} />
        <FailureNotice failure={{ code: 'box_closed', message: 'The box is closed.', kind: 'refusal' }} title="That box is closed." />
      </Spec>
      <Spec name="failure-notice-busy" label="failure notice: trying, and held off" says="The retry press while it tries, and when off.">
        <FailureNotice failure={{ code: 'unreachable', message: 'The server did not answer.', kind: 'retry' }} title="The orders could not be read." onRetry={noop} busy />
        <FailureNotice failure={{ code: 'unreachable', message: 'The server did not answer.', kind: 'retry' }} title="The runs could not be read." onRetry={noop} disabled />
      </Spec>
      <Spec name="unread-line" label="unread line: a part in one line" says="One line that could not be read, at rest and busy.">
        <UnreadLine words="Your sales could not be read" onRetry={noop} />
        <UnreadLine words="Other printings could not be read" onRetry={noop} busy />
      </Spec>
    </div>
  )
}

const NOTHING_PICKED: ReadonlySet<string> = new Set()

/* A LIST WITH NO CHOICES, opened by its own press: a second pick list on the page is opened by no sweep. */
function EmptyPickSpecimen() {
  const [open, setOpen] = useState(false)
  const anchor = useRef<HTMLButtonElement>(null)
  return (
    <div className="kit-row">
      <Button ref={anchor} size="sm" onClick={() => setOpen((v) => !v)} aria-expanded={open} data-kit-open="empty-pick">
        Open an Empty List
      </Button>
      {open ? (
        <PickPanel
          id="kit-empty-pick"
          label="Sets"
          options={[]}
          selected={NOTHING_PICKED}
          multiple={false}
          anchor={anchor}
          onPick={noop}
          onClose={(back) => {
            setOpen(false)
            if (back) anchor.current?.focus()
          }}
        />
      ) : null}
    </div>
  )
}

/* A figure that opens something tells a screen reader so, and its press opens a real layer. */
function OpeningStat() {
  const [open, setOpen] = useState(false)
  return (
    <>
      <Stat value="4" label="held back" press={{ onPress: () => setOpen(true), expanded: open }} />
      <Modal open={open} onClose={() => setOpen(false)} title="Held back">
        <p className="bn-read">Four copies are held back.</p>
      </Modal>
    </>
  )
}

/* Keyed by every variant, so a new one does not type-check until it is held here. */
const HELD_BUTTONS: Readonly<Record<ButtonVariant, string>> = {
  default: 'Reload',
  primary: 'Save',
  ghost: 'Dismiss',
  quiet: 'Cancel',
  danger: 'Remove',
  'danger-solid': 'Delete',
  ok: 'Approve',
  tint: 'Price Them',
}

/* THE PARTS THAT ANSWER THE POINTER OR THE KEYBOARD, held still in each. */
function HeldSpecimens() {
  const [sort, setSort] = useState<SortValue<'name' | 'price'>>({ key: 'name', dir: 'asc' })
  return (
    <div className="kit-grid">
      <HeldSpec name="held-button" label="page undo" says="The page Undo button held in hover, then in focus.">
        <PageUndo onPress={noop} />
      </HeldSpec>
      {VARIANTS.map((v) => (
        <HeldSpec key={v} name={`held-button-${v}`} label={`button, ${v}`} says={`The ${v} button held in hover, then in focus.`}>
          <Button variant={v}>{HELD_BUTTONS[v]}</Button>
        </HeldSpec>
      ))}
      <HeldSpec name="held-icon-button" label="icon button" says="An icon button held in hover, then in focus.">
        <IconButton icon="sold" label="Mark Sold" />
      </HeldSpec>
      <HeldSpec name="held-icon-button-danger" label="icon button, danger" says="A danger icon button held in hover, then in focus.">
        <IconButton icon="trash" label="Delete" tone="danger" />
      </HeldSpec>
      <HeldSpec name="held-chip" label="chip" says="A chip held in hover, then in focus.">
        <Chip>Sold</Chip>
      </HeldSpec>
      <HeldSpec name="held-segmented" label="segmented" says="An unpicked segment held in hover, then in focus.">
        <Segmented
          value="old"
          onChange={noop}
          label="Held sort"
          options={[
            { value: 'new', label: 'Newest' },
            { value: 'old', label: 'Oldest' },
          ]}
        />
      </HeldSpec>
      <HeldSpec name="held-field" label="field" says="A text field held in hover, then in focus.">
        <input name="section-note" className="bn-input" defaultValue="RB Epics" aria-label="Held box name" />
      </HeldSpec>
      <HeldSpec name="held-select" label="pick list" says="A pick list held in hover, then in focus.">
        <SelectSpecimen />
      </HeldSpec>
      <HeldSpec name="held-hide-toggle" label="hide toggle" says="A hide toggle held in hover, then in focus.">
        <HideToggle checked={false} onChange={noop}>
          Hide sold
        </HideToggle>
      </HeldSpec>
      <HeldSpec name="held-section-pick" label="section pick" says="A section list held in hover, then in focus.">
        <SectionPickSpecimen />
      </HeldSpec>
      <HeldSpec name="held-sort" label="sort" says="A sort control held in hover, then in focus.">
        <SortControl
          options={[
            { key: 'name', label: 'Name' },
            { key: 'price', label: 'Price' },
          ]}
          value={sort}
          onChange={setSort}
        />
      </HeldSpec>
      <HeldSpec name="held-sort-header" label="sort header" says="A column head held in hover, then in focus.">
        <table className="bn-table">
          <thead>
            <tr>
              <SortHeader sortKey="name" value={sort} onChange={setSort}>
                Name
              </SortHeader>
            </tr>
          </thead>
        </table>
      </HeldSpec>
      <HeldSpec name="held-sort-header-grid" label="sort header, grid" says="A grid column head held in hover, then in focus.">
        <div role="table" aria-label="Held columns">
          <div role="row">
            <SortHeader grid sortKey="name" value={sort} onChange={setSort}>
              Name
            </SortHeader>
          </div>
        </div>
      </HeldSpec>
      <HeldSpec name="held-product-link" label="product link" says="A product link held in hover, then in focus.">
        <ProductLink sku="8607411">Charizard ex</ProductLink>
      </HeldSpec>
      <HeldSpec name="held-order-link" label="order link" says="An order link held in hover, then in focus.">
        <OrderLink orderKey="tcgplayer:09-03-26_00012">09-03-26_00012</OrderLink>
      </HeldSpec>
      <HeldSpec name="held-filter-count" label="filtered count" says="The clear press held in hover, then in focus.">
        <FilterCount shown={37} total={122} filters={['Riftbound']} onClear={noop} />
      </HeldSpec>
      <HeldSpec name="held-stat" label="figure that opens" says="A pressable figure held in hover, then in focus.">
        <OpeningStat />
      </HeldSpec>
      <HeldSpec name="held-setting-row" label="setting row" says="A setting row held in hover, then in focus.">
        <SettingsOp icon="pencil" label="Rename" detail="Shelf A" busy={false} onClick={noop} />
      </HeldSpec>
      <HeldSpec name="held-setting-back" label="setting editor" says="The way back held in hover, then in focus.">
        <SettingsEditor title="Rename" onBack={noop}>
          <p className="bn-lede">The editor goes here.</p>
        </SettingsEditor>
      </HeldSpec>
      <HeldSpec name="held-server-said" label="server said" says="The closed words held in hover, then in focus.">
        <ServerSaid code="box_closed" />
      </HeldSpec>
      <HeldSpec name="held-toast-press" label="toast press" says="A press in a toast held in hover, then in focus.">
        <div className="bn-toast">
          <ToastPress onPress={noop}>Open Listing</ToastPress>
        </div>
      </HeldSpec>
      <HeldSpec name="held-toast-close" label="toast close" says="The close press of a toast held in hover, then in focus.">
        <div className="bn-toast">
          <IconButton icon="x" label="Dismiss" size="sm" className="bn-toast-close" />
        </div>
      </HeldSpec>
      <HeldSpec name="held-receipt" label="receipt press" says="The press in a receipt held in hover, then in focus.">
        <div className="bn-receipt">
          <span className="bn-grow">Marked sold</span>
          <Button size="sm" icon="undo">
            Undo
          </Button>
        </div>
      </HeldSpec>
      <HeldSpec name="held-textarea" label="text area" says="A text area held in hover, then in focus.">
        <textarea name="section-note" className="bn-textarea" defaultValue="Held back for now." aria-label="Held note" />
      </HeldSpec>
      <HeldSpec name="held-checkbox" label="checkbox" says="A checkbox held in focus." only="focus">
        <label className="bn-check">
          <input type="checkbox" /> Listed only
        </label>
      </HeldSpec>
      <HeldSpec name="held-card-picker" label="card picker" says="A picker of some cards, its presses and row held in hover." only="hover">
        <CardPicker whole="Whole shelf" sections={[{ key: 'a', title: 'Section 1', cards: [{ index: 1, label: 'Card 1' }] }]} picked={[1]} onChange={noop} />
      </HeldSpec>
      <HeldSpec name="held-tab" label="tab" says="An unpicked tab held in hover, then in focus.">
        <div className="bn-tabs" role="tablist" aria-label="Held queue">
          <button type="button" role="tab" className="bn-tab" aria-selected="false">
            Parked
          </button>
          <button type="button" role="tab" className="bn-tab" aria-selected="true">
            Review
          </button>
        </div>
      </HeldSpec>
      <HeldSpec name="held-menu-item" label="menu row" says="A menu row held in hover, then in focus.">
        <div className="bn-menu kit-menu-inline">
          <button type="button" className="bn-menu-item">
            <Icon name="tag" size={16} /> Set hint
          </button>
        </div>
      </HeldSpec>
      <HeldSpec name="held-menu-item-danger" label="menu row, danger" says="A danger menu row held in hover, then in focus.">
        <div className="bn-menu kit-menu-inline">
          <button type="button" className="bn-menu-item bn-menu-item-danger">
            <Icon name="trash" size={16} /> Delete this box
          </button>
        </div>
      </HeldSpec>
      <HeldSpec name="held-list-row" label="list row" says="A list row held in hover, then in focus.">
        <div className="bn-panel bn-list">
          <button type="button" className="bn-list-row">
            <Icon name="box" size={16} /> <span className="bn-grow">Box 3, RB Epics</span>
          </button>
        </div>
      </HeldSpec>
      <HeldSpec name="held-table-row" label="table row" says="A table row held in hover." only="hover">
        <table className="bn-table">
          <tbody>
            <tr>
              <td>Snorlax</td>
              <td>Near Mint Holofoil</td>
            </tr>
          </tbody>
        </table>
      </HeldSpec>
      <HeldSpec name="held-tile-act" label="tile press" says="The press in a tile held in hover, then in focus.">
        <Tile icon="alert" title="12 need a price" tone="warn" room="Price Them">
          <Button size="sm" variant="ghost" className="bn-tile-act">
            Price Them
          </Button>
        </Tile>
      </HeldSpec>
      <HeldSpec name="held-setting-row-danger" label="setting row, danger" says="A danger setting row held in hover, then in focus.">
        <SettingsOp icon="trash" label="Delete" detail="Shelf A" danger busy={false} onClick={noop} />
      </HeldSpec>
      <HeldSpec name="held-clear-all" label="clear all" says="The Clear all press held in hover, then in focus.">
        <ClearAll on onClick={noop} />
      </HeldSpec>
      <HeldSpec name="held-unread-line" label="unread line" says="The press of an unread line held in hover, then in focus.">
        <UnreadLine words="Your sales could not be read" onRetry={noop} />
      </HeldSpec>
      {/* Keep this one last: a cell added higher up moves each later one, and on a Mac the page walk's press on the
          figure that opens then opens nothing. */}
      <HeldSpec name="held-hide-toggle-row" label="hide toggle, list row" says="A hide toggle drawn as a list row, held in hover, then in focus.">
        <HideToggle checked={false} onChange={noop} note="4 ready" block>
          Not Promo
        </HideToggle>
      </HeldSpec>
    </div>
  )
}

/* THE KIT'S OVERLAYS. One header, one Close, focus kept inside and given back. */
function OverlaySpecimens() {
  const [sheet, setSheet] = useState(false)
  const [modal, setModal] = useState(false)
  const [confirm, setConfirm] = useState(false)
  const [pop, setPop] = useState(false)
  const [layered, setLayered] = useState(false)
  const [busyOpen, setBusyOpen] = useState(false)
  const [writing, setWriting] = useState(false)
  const write = () => {
    setWriting(true)
    window.setTimeout(() => {
      setWriting(false)
      setBusyOpen(false)
    }, 1500)
  }
  const [second, setSecond] = useState(false)
  const anchor = useRef<HTMLButtonElement>(null)
  const [sheetPop, setSheetPop] = useState(false)
  const sheetAnchor = useRef<HTMLButtonElement>(null)
  const [bare, setBare] = useState(false)
  return (
    <div className="kit-grid">
      <Spec name="overlays" label="sheet, modal, confirm, popover, two layers, bare dialog" says="One press to open each layer of the kit." wide>
        <div className="kit-row kit-row-wrap">
          <Button onClick={() => setSheet(true)} data-kit-open="sheet">
            Open a sheet
          </Button>
          <Button onClick={() => setModal(true)} data-kit-open="modal">
            Open a modal
          </Button>
          <Button variant="danger" onClick={() => setConfirm(true)} data-kit-open="confirm">
            Delete 3 cards
          </Button>
          <Button ref={anchor} iconRight="chevronDown" onClick={() => setPop((v) => !v)} aria-expanded={pop} data-kit-open="popover">
            Open a popover
          </Button>
          <Button variant="danger" onClick={() => setBusyOpen(true)} data-kit-open="busy-confirm">
            Delete 3 cards, slowly
          </Button>
          <Button onClick={() => setLayered(true)} data-kit-open="layered">
            Open two layers
          </Button>
          <Button onClick={() => setBare(true)} data-kit-open="dialog">
            Open a bare dialog
          </Button>
        </div>
        {/* The page header is drawn here: the page itself already holds the one h1. Its `header` sits in a
            `section`, so a screen reader does not hear a second page banner. */}
        {bare ? (
          <Dialog kind="dialog" label="A page header" onClose={() => setBare(false)}>
            <section className="inv-dialog-head">
              <PageHeader
                title="A page header"
                icon="grid"
                lede="One title, one line under it and its own actions."
                actions={
                  <Button size="sm" variant="ghost">
                    An Action
                  </Button>
                }
              />
            </section>
            <div className="inv-dialog-body">
              <p className="bn-read">A bare dialog draws its own head and foot.</p>
            </div>
            <div className="inv-dialog-foot">
              <Button onClick={() => setBare(false)}>Done</Button>
            </div>
          </Dialog>
        ) : null}
        <Sheet
          open={sheet}
          onClose={() => setSheet(false)}
          title="Set a hint"
          icon="tag"
          footer={
            <>
              <Button variant="primary" onClick={() => setSheet(false)}>
                Save
              </Button>
              <Button variant="ghost" onClick={() => setSheet(false)}>
                Cancel
              </Button>
            </>
          }
        >
          <Section title="The hint">
            <label className="bn-field">
              <span className="bn-field-label">Set</span>
              <input name="bn-input" className="bn-input" defaultValue="ME01" data-autofocus="" />
            </label>
          </Section>
          {/* A CONFIRM OPENED FROM INSIDE AN OPEN SHEET — the second scrimmed layer a static
              per-class z-index cannot order against the first (a review finding, 2026-09-23):
              its own scrim has to sit above THIS sheet's panel, not merely above THIS sheet's
              own scrim. `gallery.spec.ts` asserts it. */}
          <div className="kit-row">
            <Button variant="danger" onClick={() => setConfirm(true)} data-kit-open="confirm-in-sheet">
              Delete while editing
            </Button>
          </div>
          {/* A POPOVER OPENED INSIDE THIS SHEET closes on a press elsewhere in the sheet: only
              layers ABOVE a popover count as inside it. `gallery.spec.ts` asserts it. */}
          <div className="kit-row">
            <Button ref={sheetAnchor} onClick={() => setSheetPop((v) => !v)} aria-haspopup="menu" aria-expanded={sheetPop} data-kit-open="popover-in-sheet">
              Card actions
            </Button>
          </div>
          <Popover open={sheetPop} onClose={() => setSheetPop(false)} anchor={sheetAnchor} label="Card actions" role="menu">
            <button type="button" className="bn-menu-item" onClick={() => setSheetPop(false)}>
              <Icon name="tag" size={16} /> Set a hint
            </button>
          </Popover>
        </Sheet>
        <Modal open={modal} onClose={() => setModal(false)} title="One decision" footer={<Button onClick={() => setModal(false)}>Done</Button>}>
          <p className="bn-read">A modal stops the page for one decision.</p>
        </Modal>
        <Modal open={layered} onClose={() => setLayered(false)} title="The first layer">
          <div className="bn-stack">
            <p className="bn-read">A second layer opens over this one. Escape closes the top one first.</p>
            {/* A second paragraph, deliberately: both modals share the same fixed width (kit.css),
                so nothing but content height tells them apart, and one line of body text each
                left them the same height — no margin `gallery.spec.ts`'s own scrim-order test
                could probe. This one is genuinely taller than the layer opened over it. Never
                the words "second layer" here — `hasText` matches either modal on that phrase. */}
            <p className="bn-read">It stays taller than what opens over it, on purpose, so there is a real strip of it that stays uncovered.</p>
            <div className="kit-row">
              <Button onClick={() => setSecond(true)} data-kit-open="second">
                Open a second layer
              </Button>
            </div>
          </div>
        </Modal>
        <Modal open={second} onClose={() => setSecond(false)} title="The second layer">
          <div className="bn-stack">
            <p className="bn-read">Focus stays here until this layer closes.</p>
            <div className="kit-row">
              <Button onClick={() => setSecond(false)}>Done</Button>
            </div>
          </div>
        </Modal>
        <ConfirmSheet open={busyOpen} busy={writing} onClose={() => setBusyOpen(false)} onConfirm={write} title="Delete 3 cards?" confirmLabel="Delete 3 cards">
          <p className="bn-read">While it deletes, nothing closes this.</p>
        </ConfirmSheet>
        <ConfirmSheet open={confirm} onClose={() => setConfirm(false)} onConfirm={() => setConfirm(false)} title="Delete 3 cards?" confirmLabel="Delete 3 cards">
          <p className="bn-read">This cannot be undone. The photographs go too.</p>
        </ConfirmSheet>
        <Popover open={pop} onClose={() => setPop(false)} anchor={anchor} label="Specimen menu" role="menu">
          <button type="button" className="bn-menu-item" onClick={() => setPop(false)}>
            <Icon name="divider" size={16} /> Put in a divider
          </button>
          <button type="button" className="bn-menu-item" onClick={() => setPop(false)}>
            <Icon name="tag" size={16} /> Set a hint
          </button>
        </Popover>
      </Spec>
    </div>
  )
}

function useActiveSection(): string | null {
  const [active, setActive] = useState<string | null>(null)
  useEffect(() => {
    const nodes = Array.from(document.querySelectorAll<HTMLElement>('[data-kit-section]'))
    if (nodes.length === 0) return
    const observer = new IntersectionObserver(
      (entries) => {
        const visible = entries.filter((e) => e.isIntersecting).sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top)
        const first = visible[0]
        if (first !== undefined) setActive((first.target as HTMLElement).dataset.kitSection ?? null)
      },
      { rootMargin: '-10% 0px -70% 0px', threshold: 0 },
    )
    for (const node of nodes) observer.observe(node)
    return () => observer.disconnect()
  }, [])
  return active
}

/** The longest note the tile demo carries, so every demo tile, pending too, holds one room. */
const TILE_ROOM = 'Copies on 3 SKUs. Joins 541 listings that are live in your store.'

// -------------------------------------------------------------------------------- page

export function Gallery() {
  const active = useActiveSection()
  useHeldStates()
  const scrolled = useRef(false)
  const jump = (id: string) => {
    scrolled.current = true
    document.getElementById(`kit-${id}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' })
  }
  const groups = [...new Set(SECTIONS.map((s) => s.group))]

  return (
    <Page className="gallery" title="Kit" icon="grid" lede="Every primitive the screens are built from, drawn from the tokens.">
      <div className="kit-layout">
        <nav className="kit-index" aria-label="Sections">
          {groups.map((group) => (
            <div key={group} className="kit-index-group">
              <div className="kit-index-label">{group}</div>
              {SECTIONS.filter((s) => s.group === group).map((s) => (
                <button key={s.id} type="button" className="kit-index-link" aria-current={active === s.id ? 'true' : undefined} onClick={() => jump(s.id)}>
                  {s.label}
                </button>
              ))}
            </div>
          ))}
        </nav>

        <div className="kit-sections">
          {/* ------------------------------------------------------------ foundations */}
          <Section
            id="kit-mark" data-kit-section="mark" className="kit-section"
            title="The mark"
            lede="Seven marks. Bluesteel is the default."
          >
            <Spec
              label="The small cut, below 64px"
              wide
              says="What the app draws, at every size it draws."
            >
              <div className="kit-marks">
                {LOGO_VARIANTS.map((v) => (
                  <span key={v} className="kit-mark">
                    <Logo variant={v} size={56} />
                    <span className="kit-mark-name">{MARKS[v].label}</span>
                  </span>
                ))}
              </div>
            </Spec>
            <Spec
              label="The display cut, 64px and up"
              wide
              says="The foil cut. Nothing in the app draws it this large."
            >
              <div className="kit-marks">
                {LOGO_VARIANTS.map((v) => (
                  <span key={v} className="kit-mark">
                    <Logo variant={v} size={96} />
                    <span className="kit-mark-name">{MARKS[v].label}</span>
                  </span>
                ))}
              </div>
            </Spec>
            <Spec
              label="Across its size range"
              wide
              says="The default mark from 16px to 64px."
            >
              <div className="kit-marks kit-marks-tight">
                {[16, 26, 30, 32, 40, 44, 64].map((px) => (
                  <span key={px} className="kit-mark">
                    <Logo size={px} />
                    <span className="kit-mark-name">{px}px</span>
                  </span>
                ))}
              </div>
            </Spec>
          </Section>

          {/* ITS OWN SECTION, NOT A FOURTH SPEC INSIDE `mark`. Two tests in brand.spec.ts query
              `[data-kit-section="mark"] svg[width="56"|"96"]` and count feTurbulence and the set
              of stop-colors; a lockup inside that subtree at either width breaks both. */}
          <Section
            id="kit-lockup" data-kit-section="lockup" className="kit-section"
            title="The lockup"
            lede="番地 over BANCHI, inside the mark's brackets."
          >
            <Spec
              label="At the sizes it is drawn"
              wide
              says="The sidebar draws it at 40. Never below 32."
            >
              <div className="kit-marks">
                {[32, 40, 56].map((px) => (
                  <span key={px} className="kit-mark">
                    <Lockup size={px} />
                    <span className="kit-mark-name">kanji {px}</span>
                  </span>
                ))}
              </div>
            </Spec>
            <Spec
              label="On the dark ground"
              wide
              says="On dark, the bracket takes the mark's metal."
            >
              {/* a real dark island rather than a dark rectangle: `data-theme` flips the tokens
                  AND the bracket's fill, so this shows the treatment rather than a light lockup
                  sitting on a dark ground */}
              <div className="kit-marks kit-lockup-dark" data-theme="dark">
                <span className="kit-mark"><Lockup size={40} /></span>
              </div>
            </Spec>
          </Section>

          <Section id="kit-page" data-kit-section="page" className="kit-section" title="Page" lede="Every screen is a Page: one width, one top gap, one h1, and these parts.">
            <ScaffoldSpecimens />
          </Section>

          <Section id="kit-color" data-kit-section="color" className="kit-section" title="Color" lede="Three registers: ink is what you read, line is what separates, brand is where to look. Indigo for action, vermilion for what is live.">
            <div className="kit-swatches">
              {COLORS.map((c) => (
                <div key={c.token} className="kit-swatch">
                  <span className="kit-swatch-chip" style={{ background: `var(${c.token})` }}>
                    {c.ink ? <span className="kit-swatch-sample" style={{ color: 'var(--bn-surface)' }}>Aa</span> : null}
                  </span>
                  <span className="kit-swatch-name">{c.name}</span>
                  <span className="kit-swatch-token bn-mono">{c.token}</span>
                </div>
              ))}
            </div>
          </Section>

          <Section id="kit-type" data-kit-section="type" className="kit-section" title="Type" lede={<>Manrope for headings and big figures, Inter for everything, JetBrains Mono only for machine strings. Numbers in tables are Inter with <Code>tabular-nums</Code>.</>}>
            <div className="kit-faces">
              <div className="kit-face" style={{ fontFamily: 'var(--bn-font-display)', fontWeight: 800 }}>
                <span>Manrope</span>
                <span className="kit-face-role">display, headings, figures</span>
              </div>
              <div className="kit-face" style={{ fontFamily: 'var(--bn-font-ui)', fontWeight: 600 }}>
                <span>Inter</span>
                <span className="kit-face-role">ui, everything</span>
              </div>
              <div className="kit-face" style={{ fontFamily: 'var(--bn-font-mono)', fontWeight: 500 }}>
                <span>JetBrains Mono</span>
                <span className="kit-face-role">mono, SKUs, run names, codes, kbd</span>
              </div>
            </div>
            <div className="kit-type">
              {TYPE_SCALE.map((t) => (
                <div key={t.token} className="kit-type-row">
                  <span className="kit-type-meta">
                    <span className="bn-mono">{t.token.replace('--bn-fs-', '')}</span>
                    <span className="bn-mono kit-type-px">{t.px}px</span>
                    <span className="kit-type-role">{t.role}</span>
                  </span>
                  <span className="kit-type-sample" style={{ fontSize: `var(${t.token})`, fontFamily: t.px >= 22 ? 'var(--bn-font-display)' : 'var(--bn-font-ui)', fontWeight: t.px >= 22 ? 800 : t.px >= 16 ? 600 : 500 }}>
                    Every card has an address
                  </span>
                </div>
              ))}
            </div>
            <div className="kit-roles">
              {TEXT_ROLES.map((role) => (
                <div key={role.cls} className="kit-role">
                  <span className={`kit-role-sample ${role.cls}`}>{role.sample}</span>
                  <span className="kit-role-name">{role.name}</span>
                  <span className="kit-role-token bn-mono">.{role.cls}</span>
                </div>
              ))}
            </div>
            {/* Each drawing that is not a `Spec` still says in one line what it is. */}
            <div className="kit-headings" data-specimen="heading-scale">
              <div className="kit-heading-row">
                <span className="bn-title kit-heading-h1">Page title</span>
                <span className="bn-mono kit-type-px">h1, --bn-fs-h1</span>
              </div>
              <div className="kit-heading-row">
                <span className="bn-h2">A section</span>
                <span className="bn-mono kit-type-px">h2, --bn-fs-h2</span>
              </div>
              <div className="kit-heading-row">
                <span className="bn-h3">A part of a section</span>
                <span className="bn-mono kit-type-px">h3, --bn-fs-h3</span>
              </div>
              <div className="kit-heading-row">
                <span className="bn-read">A sentence a person must read is 13px or more.</span>
                <span className="bn-mono kit-type-px">--bn-fs-read</span>
              </div>
              <div className="kit-heading-row">
                <span className="bn-label">A label</span>
                <span className="bn-mono kit-type-px">--bn-fs-label</span>
              </div>
              <p className="kit-spec-note" data-specimen-says>The title, heading, reading and label sizes.</p>
            </div>
          </Section>

          <Section id="kit-space" data-kit-section="space" className="kit-section" title="Space & radius" lede="A 4px scale, and radii from 4px to a pill.">
            <div className="kit-spaces">
              {SPACES.map((s) => (
                <div key={s} className="kit-space">
                  <span className="kit-space-bar" style={{ width: `var(--bn-${s})` }} />
                  <span className="bn-mono kit-space-name">--bn-{s}</span>
                </div>
              ))}
            </div>
            <div className="kit-radii">
              {RADII.map((r) => (
                <div key={r || 'r'} className="kit-radius">
                  <span className="kit-radius-box" style={{ borderRadius: `var(--bn-r${r ? `-${r}` : ''})` }} />
                  <span className="bn-mono">--bn-r{r ? `-${r}` : ''}</span>
                </div>
              ))}
            </div>
          </Section>

          <Section id="kit-elevation" data-kit-section="elevation" className="kit-section" title="Elevation" lede="Three shadows and an accent glow. Panels sit at 1, hover and dialogs rise.">
            <div className="kit-shadows">
              {['--bn-shadow-1', '--bn-shadow-2', '--bn-shadow-3', '--bn-shadow-accent'].map((s) => (
                <div key={s} className="kit-shadow" style={{ boxShadow: `var(${s})` }}>
                  <span className="bn-mono">{s.replace('--bn-', '')}</span>
                </div>
              ))}
            </div>
          </Section>

          <Section id="kit-motion" data-kit-section="motion" className="kit-section" title="Motion" lede="Three durations, three curves. Press a tile to play it.">
            <div className="kit-motions">
              {['--bn-t-fast', '--bn-t', '--bn-t-slow'].map((d) =>
                ['--bn-ease', '--bn-ease-out', '--bn-ease-spring'].map((e) => <MotionDemo key={d + e} duration={d} ease={e} />),
              )}
            </div>
          </Section>

          <Section id="kit-icons" data-kit-section="icons" className="kit-section" title="Icons" lede={<>{ICON_NAMES.length} icons on a 24 grid. One icon, one meaning.</>}>
            <div className="kit-icons">
              {ICON_NAMES.map((name: IconName) => (
                <div key={name} className="kit-icon">
                  <Icon name={name} size={20} />
                  <span className="bn-mono">{name}</span>
                </div>
              ))}
            </div>
            <div data-specimen="icon-meanings">
              <dl className="bn-kv kit-meanings">
                {Object.entries(ICON_MEANINGS).map(([name, meaning]) => (
                  <div key={name} className="kit-meaning">
                    <dt>
                      <Icon name={name as IconName} size={16} /> <span className="bn-mono">{name}</span>
                    </dt>
                    <dd>{meaning}</dd>
                  </div>
                ))}
              </dl>
              <p className="kit-spec-note" data-specimen-says>{Object.keys(ICON_MEANINGS).length} of these icons have a written meaning, listed here.</p>
            </div>
          </Section>

          {/* -------------------------------------------------------------- primitives */}
          <Section id="kit-buttons" data-kit-section="buttons" className="kit-section" title="Buttons" lede="Eight variants, four sizes. Tint is the one worded act in a repeated row. Primary is the one thing to do; danger is red; money moments carry the figure in the label.">
            <div className="kit-grid">
              {VARIANTS.map((v) => (
                <Spec key={v} name={`button-${v}`} label={v} says={`The ${v} button in four sizes, with extras, off, busy, waiting and queued.`}>
                  <div className="kit-row kit-row-wrap">
                    {SIZES.map((s) => (
                      <Button key={s} variant={v} size={s}>
                        {s}
                      </Button>
                    ))}
                  </div>
                  <div className="kit-row kit-row-wrap">
                    <Button variant={v} icon="check">
                      Icon
                    </Button>
                    <Button variant={v} kbd="S">
                      Key
                    </Button>
                    <Button variant={v} iconRight="arrowRight">
                      Right
                    </Button>
                    <Button variant={v} disabled>
                      Disabled
                    </Button>
                    <Button variant={v} busy>
                      Busy
                    </Button>
                    <Button variant={v} icon="refresh" busy="labeled">
                      Running
                    </Button>
                    <Button variant={v} icon="play" busy="waiting">
                      Waiting
                    </Button>
                    <Button variant={v} busy="queued">
                      Queued
                    </Button>
                  </div>
                </Spec>
              ))}
              <Spec name="chips" label="chips" says="A chip at rest, pressed, off, and with a count.">
                <div className="kit-row kit-row-wrap">
                  <Chip>Sold</Chip>
                  <Chip pressed>Unsold</Chip>
                  <Chip disabled>Off</Chip>
                  <Chip count={12} dot="warn">
                    Parked
                  </Chip>
                </div>
              </Spec>
              <Spec name="queued-press" label="queued, with its words" says="A queued press, with the words for what it waits on.">
                <div className="kit-row kit-row-wrap">
                  <Button busy="queued" aria-describedby="kit-queued-note">
                    Mark Sold
                  </Button>
                  <QueuedNote id="kit-queued-note">Waits for the earlier sale to save.</QueuedNote>
                </div>
              </Spec>
              <Spec name="queued-mark" label="queued mark, alone" says="The mark for a press that is not a kit button.">
                <div className="kit-row">
                  <span className="kit-queued-host">
                    <QueuedMark />
                    Pull this card
                  </span>
                </div>
              </Spec>
              <Spec label="small type, with the focus ring inside" says="A small-type press whose focus ring sits inside its edge.">
                <div className="kit-row kit-row-wrap">
                  <Button variant="tint" className="bn-btn-small-type bn-tnum bn-focus-inset">
                    +12 Sections
                  </Button>
                </div>
              </Spec>
              <Spec label="shapes" says="Pill, icon-only and full-width buttons.">
                <div className="kit-row kit-row-wrap">
                  <Button pill icon="camera">
                    Pill
                  </Button>
                  <Button variant="primary" pill>
                    Primary pill
                  </Button>
                  <Button iconOnly icon="refresh">
                    Reload
                  </Button>
                  <Button iconOnly variant="ghost" icon="x">
                    Close
                  </Button>
                  <Button iconOnly variant="primary" size="lg" icon="plus">
                    Add
                  </Button>
                </div>
                <Button variant="primary" block icon="dollar">
                  Push 12 listings, <Money value={184.2} />
                </Button>
              </Spec>
            </div>
          </Section>

          <Section
            id="kit-icon-button"
            data-kit-section="icon-button"
            className="kit-section"
            title="Icon button"
            lede="A common, repeated action is an icon with a required label, which is both its accessible name and its tooltip. A press that spends money or cannot be undone keeps its words."
          >
            <div className="kit-grid">
              <Spec label="the vocabulary" says="Icon-only presses, each named by its label.">
                <div className="kit-row kit-row-wrap">
                  <IconButton icon="sold" label="Mark Sold" />
                  <IconButton icon="undo" label="Undo" />
                  <IconButton icon="archive" label="Retire" />
                  <IconButton icon="pencil" label="Edit" />
                  <IconButton icon="trash" label="Delete" tone="danger" />
                  <IconButton icon="eraser" label="Clear" />
                  <IconButton icon="copy" label="Copy" />
                  <IconButton icon="download" label="Download" />
                  <IconButton icon="external" label="Open" />
                  <IconButton icon="x" label="Close" />
                  <IconButton icon="filter" label="Filter" />
                  <IconButton icon="sortAsc" label="Low to high" />
                  <IconButton icon="sortDesc" label="High to low" />
                  <IconButton icon="moveTo" label="Move to a box" />
                  <IconButton icon="grip" label="Drag to reorder" />
                </div>
              </Spec>
              <Spec label="sizes" says="Four face sizes, each with a 40px hit area.">
                <div className="kit-row kit-row-wrap">
                  {SIZES.map((s) => (
                    <IconButton key={s} icon="undo" label={`Undo (${s})`} size={s} />
                  ))}
                </div>
              </Spec>
              <Spec name="icon-button-states" label="pressed, busy, badge and a longer name" says="Pressed, badged, busy, off, long-named and queued icon buttons.">
                <div className="kit-row kit-row-wrap">
                  <IconButton icon="lock" label="Hold" pressed />
                  <IconButton icon="filter" label="Filters" badge={3} />
                  <IconButton icon="refresh" label="Reload" busy />
                  <IconButton icon="trash" label="Delete" tone="danger" disabled />
                  <IconButton icon="undo" label="Undo" kbd="U" name="Undo the sale at Section 2, Card 5" />
                  <IconButton icon="sold" label="Mark Sold" busy="queued" />
                </div>
              </Spec>
              <Spec label="the anchor form" says="An icon button that is a real link to another screen.">
                <div className="kit-row kit-row-wrap">
                  <IconButton icon="external" label="Cards to Pull" href="#/fulfillment" target="_blank" rel="noreferrer" />
                </div>
              </Spec>
            </div>
          </Section>

          <Section id="kit-icon-glyphs" data-kit-section="icon-glyphs" className="kit-section" title="Icon button, every glyph" lede="Each icon in the set at one face, so a glyph that sits off its button centre shows here.">
            <div className="kit-grid">
              <Spec label="the whole set" says="Every icon in the set at the largest face.">
                <div className="kit-row kit-row-wrap" data-icon-glyphs>
                  {ICON_NAMES.map((name: IconName) => (
                    <IconButton key={name} icon={name} label={name} size="xl" />
                  ))}
                </div>
              </Spec>
            </div>
          </Section>

          <Section id="kit-kbd" data-kit-section="kbd" className="kit-section" title="Keycaps" lede="A keycap sits after its label. On a touch screen a key hint leaves as a whole phrase.">
            <div className="kit-grid">
              <Spec label="kbd" says="Single keycaps and two groups of keys.">
                <div className="kit-row kit-row-wrap">
                  <Kbd>1</Kbd>
                  <Kbd>S</Kbd>
                  <Kbd>Esc</Kbd>
                  <Kbd>↵</Kbd>
                  <span className="bn-kbd-group">
                    <Kbd>⌘</Kbd>
                    <Kbd>K</Kbd>
                  </span>
                  <span className="bn-kbd-group">
                    <Kbd>,</Kbd>
                    <Kbd>Q</Kbd>
                  </span>
                </div>
              </Spec>
              <Spec name="keyhint" label="key hint: the phrase leaves with its keys" says="A phrase that names keys, hidden whole on touch.">
                <p className="bn-read">
                  <KeyHint>
                    Press <Kbd>,</Kbd> then a letter to jump anywhere.
                  </KeyHint>
                </p>
              </Spec>
              <Spec label="in a button, on accent" says="Keycaps after a button's own label.">
                <div className="kit-row kit-row-wrap">
                  <Button kbd="R" icon="refresh">
                    Reload
                  </Button>
                  <Button variant="primary" kbd="↵">
                    Answer all 16
                  </Button>
                  <Button variant="quiet" kbd="X" icon="x">
                    Close
                  </Button>
                </div>
              </Spec>
              <Spec label="row keycap, 28px" says="A target a finger lands on. It stays on touch.">
                <div className="kit-row">
                  <kbd className="kit-keycap">1</kbd>
                  <kbd className="kit-keycap">2</kbd>
                  <kbd className="kit-keycap">3</kbd>
                  <kbd className="kit-keycap kit-keycap-blank">–</kbd>
                </div>
              </Spec>
            </div>
          </Section>

          <Section id="kit-pills" data-kit-section="pills" className="kit-section" title="Pills & dots" lede="Status in six tones. Live is vermilion and pulses.">
            <div className="kit-grid">
              <Spec label="tones" says="One pill in each of six tones.">
                <div className="kit-row kit-row-wrap">
                  {TONES.map((t) => (
                    <Pill key={t} tone={t}>
                      {t}
                    </Pill>
                  ))}
                </div>
              </Spec>
              <Spec label="with icon, mono, outline" says="Pills with an icon, a code or an outline.">
                <div className="kit-row kit-row-wrap">
                  <Pill tone="ok" icon="check">
                    reconciled
                  </Pill>
                  <Pill tone="live" icon="dot">
                    live
                  </Pill>
                  <Pill tone="accent" mono>
                    SKU 8608000
                  </Pill>
                  <Pill outline>outline</Pill>
                  <Pill tone="warn" outline>
                    parked
                  </Pill>
                </div>
              </Spec>
              <Spec label="removable, fact filter" says="A pill with a cross, a fact filter and one that is off.">
                <div className="kit-row kit-row-wrap">
                  <Pill onRemove={() => undefined} removeLabel="Remove Not Promo">
                    Not Promo
                  </Pill>
                  <FactFilter
                    label="Clarify"
                    ask="What do you know about these cards?"
                    hint="Each choice rules out listings."
                    none="No choice would settle another card."
                    groups={[{ label: 'Rarity', choices: [{ key: 'promo', label: 'Not Promo', note: '4 ready', onPick: () => undefined }] }]}
                    facts={[{ key: 'epic', lead: 'Rarity', text: 'Not Epic', onRemove: () => undefined }]}
                  />
                  <FactFilter
                    label="Clarify"
                    ask="What do you know about these cards?"
                    hint="Each choice rules out listings."
                    none="No choice would settle another card."
                    groups={[]}
                    facts={[]}
                    disabled
                  />
                </div>
              </Spec>
              <Spec label="check table, flagged cells, a ruled-out row" says="A check table, flagged cells on the dark panel and a ruled-out row." wide>
                <CheckTable
                  label="What each card is answered as"
                  summary={['3 cards answered', '4 listings ruled out']}
                  heads={['Card', 'Copies', 'Answered as', 'Dearest ruled out']}
                  lines={[
                    { key: 'warn', flag: 'warn', cells: ['Ahri', '1 card', <Money value={0.68} />, <Money value={10000} />] },
                    { key: 'plain', cells: ['Blue Sentinel', '2 cards', <Money value={1.89} />, <Money value={314.3} />] },
                    { key: 'out', flag: 'out', cells: ['Lillia', 'Left out', <Money value={1.27} />, <Money value={90.36} />], instead: ['Stays in the queue', null] },
                  ]}
                />
                <div className="bn-well bn-well-dark">
                  <div className="kit-row kit-row-wrap">
                    <span className="bn-flagged" data-flag="warn">
                      <CardThumb src={SPECIMEN_PHOTO} alt="A card to be looked at" />
                      <Pill tone="warn" size="sm" icon="alert">
                        Ruled out <Money value={10000} />
                      </Pill>
                    </span>
                    <span className="bn-flagged" data-flag="out">
                      <CardThumb src={SPECIMEN_PHOTO} alt="A card left out" />
                    </span>
                  </div>
                </div>
                <div className="kit-row kit-row-wrap">
                  <button type="button" className="bn-btn" data-bn-ruled-out="" disabled>
                    <span>Ruled-out listing</span>
                    <Money value={10000} />
                  </button>
                </div>
              </Spec>
              <Spec label="slot and live count: room kept for what arrives" says="A slot that keeps its room for a pill.">
                <SlotSpecimen />
              </Spec>
              <Spec label="dots" says="A dot in each tone, and a still one.">
                <div className="kit-row kit-row-wrap">
                  <span className="bn-dot" /> default
                  <span className="bn-dot bn-dot-ok" /> ok
                  <span className="bn-dot bn-dot-warn" /> warn
                  <span className="bn-dot bn-dot-danger" /> danger
                  <span className="bn-dot bn-dot-accent" /> accent
                  <span className="bn-dot bn-dot-live" /> live
                  <span className="bn-dot bn-dot-live bn-dot-still" /> still
                </div>
              </Spec>
              <Spec label="meter: a count against a ceiling" says="Counts against a ceiling, under, full and over.">
                <div className="kit-row kit-row-wrap">
                  <Meter cells={5} filled={3} end="Cap 5" label="3 of 5" />
                  <Meter cells={5} filled={5} end="Cap 5" label="5 of 5" />
                  <Meter cells={5} filled={6} end="Cap 5, 1 over" tone="warn" label="6 of 5, 1 over" />
                  <Meter cells={13} filled={14} end="Cap 13, 1 over" tone="warn" label="14 of 13, 1 over" className="kit-meter-wide" />
                </div>
              </Spec>
            </div>
          </Section>

          <Section id="kit-fields" data-kit-section="fields" className="kit-section" title="Fields" lede="34px controls, 40px large. Focus is the accent ring, product-wide.">
            <div className="kit-grid">
              <Spec label="input, with hint" says="A named field with a hint under it.">
                <label className="bn-field">
                  <span className="bn-field-label">Box name</span>
                  <input name="section-note" className="bn-input" defaultValue="RB Epics" />
                  <span className="bn-field-hint">Names are unique; case is folded.</span>
                </label>
              </Spec>
              <Spec label="input-wrap, icon and key" says="A field with an icon and a key.">
                {/* A search box is `SearchField` (the toolbar specimen above). The wrap is for a
                    field that is not one: Capture's section note is the real case. */}
                <span className="bn-input-wrap">
                  <Icon name="list" size={16} />
                  <input name="section-note" className="bn-input" placeholder="Section note, like Bulk commons…" aria-label="Section note" />
                  <Kbd>N</Kbd>
                </span>
              </Spec>
              <Spec label="select, textarea" says="A pick list and a text area.">
                <SelectSpecimen />
                <label className="bn-field">
                  <span className="bn-field-label">Note</span>
                  <textarea className="bn-textarea" defaultValue="Held back: the market is still moving." />
                </label>
              </Spec>
              <Spec label="large, mono, disabled" says="A large field, a code field and an off field.">
                <label className="bn-field">
                  <span className="bn-field-label">Card name</span>
                  <input name="bn-input" className="bn-input bn-input-lg" placeholder="Card name, like Pikachu…" />
                </label>
                <label className="bn-field">
                  <span className="bn-field-label">Run</span>
                  <input name="bn-input" className="bn-input bn-input-mono" defaultValue="2026-09-02-box6-01" />
                </label>
                <label className="bn-field">
                  <span className="bn-field-label">Disabled</span>
                  <input name="bn-input" className="bn-input" defaultValue="Not editable" disabled />
                </label>
              </Spec>
              <Spec label="checks" says="Three checkboxes: one ticked, one clear, one off.">
                <div className="kit-row kit-row-wrap">
                  <Checkbox checked onChange={noop}>Listed only</Checkbox>
                  <Checkbox checked={false} onChange={noop}>Split by game</Checkbox>
                  <Checkbox checked={false} onChange={noop} disabled>Take copies down</Checkbox>
                </div>
              </Spec>
              <Spec label="inline fields" says="A short field in a line of words, on and off.">
                <div className="kit-row kit-row-wrap">
                  <InlineField before="At Most" after="Of Each" aria-label="Cap" value="4" onChange={noop} />
                  <InlineField before="At Most" after="Of Each" aria-label="Cap, off" value="" placeholder="no cap" onChange={noop} disabled />
                </div>
              </Spec>
              <Spec label="switches" says="Two switches, one on and one off.">
                <div className="kit-row kit-row-wrap">
                  <Switch checked onChange={noop} aria-label="Claim the set" />
                  <Switch checked={false} onChange={noop} aria-label="Claim the note" />
                </div>
              </Spec>
              <Spec label="wrapping field" says="A one-value field that grows to show a long list whole.">
                <label className="bn-field">
                  <span className="bn-field-label">Section starts</span>
                  <WrapInput className="bn-input-mono" value="1, 58, 115, 172, 229, 286, 343, 400, 457, 514, 571, 628, 685, 742, 799" onChange={noop} />
                </label>
              </Spec>
            </div>
          </Section>

          <Section id="kit-segmented" data-kit-section="segmented" className="kit-section" title="Segmented & tabs" lede="Segmented for a mode; tabs for a view.">
            <div className="kit-grid">
              <Spec label="segmented" says="Three modes, one picked and one with a key.">
                <Segmented
                  value="boxes"
                  onChange={noop}
                  options={[
                    { value: 'boxes', label: 'Boxes', icon: 'box' },
                    { value: 'cards', label: 'Cards', icon: 'layers' },
                    { value: 'pull', label: 'Pull', icon: 'hand', kbd: 'P' },
                  ]}
                  label="Mode"
                />
              </Spec>
              {/* S10: `.bn-seg`'s 3px padding put it at 34px beside 28px search/select
                  controls in the same row. `size="sm"` totals 28px (2px padding + a 24px
                  item), shown here beside a 28px `Button` so the two bottoms line up. */}
              <Spec name="seg-sm" label="segmented, sm, beside a 28px control" says="A small segmented control level with a small button.">
                <div className="kit-row" style={{ alignItems: 'center' }}>
                  <Segmented
                    value="new"
                    onChange={noop}
                    options={[
                      { value: 'new', label: 'Newest' },
                      { value: 'old', label: 'Oldest' },
                    ]}
                    label="Sort"
                    size="sm"
                  />
                  <Button size="sm" icon="search">Search</Button>
                </div>
              </Spec>
              <Spec label="tabs" says="Three tabs with the first one selected.">
                <div className="bn-tabs" role="tablist" aria-label="Queue">
                  <button type="button" role="tab" className="bn-tab" aria-selected="true">
                    <Icon name="inbox" size={14} /> Review <Pill tone="warn">12</Pill>
                  </button>
                  <button type="button" role="tab" className="bn-tab" aria-selected="false" tabIndex={-1}>
                    <Icon name="flag" size={14} /> Parked <Pill>6</Pill>
                  </button>
                  <button type="button" role="tab" className="bn-tab" aria-selected="false" tabIndex={-1}>
                    <Icon name="check" size={14} /> Answered
                  </button>
                </div>
              </Spec>
            </div>
          </Section>

          <Section
            id="kit-section-pick"
            data-kit-section="section-pick"
            className="kit-section"
            title="Section pick"
            lede="Nothing is picked until a person picks it. One Tab stop, arrow keys move and pick, and a box of one section carries no back or front tag."
          >
            <div className="kit-grid">
              <Spec label="switch track" says="Off, on, and not able to change.">
                <span aria-hidden="true" className="bn-switch" />
                <span aria-hidden="true" className="bn-switch is-on" />
                <span aria-hidden="true" className="bn-switch is-disabled" />
              </Spec>
              <Spec label="section pick" says="Three sections, with none picked at rest.">
                <SectionPickSpecimen />
              </Spec>
              <Spec name="section-pick-off" label="section pick, off" says="A section list whose rows cannot be picked.">
                <SectionPicker
                  value="20"
                  onChange={noop}
                  disabled
                  label="Section, off"
                  sections={[
                    { div: '1', section: 1, name: null, count: 22 },
                    { div: '20', section: 2, name: 'Rares', count: 9 },
                  ]}
                />
              </Spec>
              <Spec name="section-pick-empty" label="section pick, empty" says="A list with no sections draws no rows.">
                <SectionPicker value={null} onChange={noop} sections={[]} label="Section, empty" />
              </Spec>
              <Spec label="choice edge" says="A choice tile with a thin edge, for a theme whose shadow draws none.">
                <button type="button" className="bn-section-pick-item bn-choice-edge">
                  Damaged
                </button>
              </Spec>
            </div>
          </Section>

          <Section id="kit-notice" data-kit-section="notice" className="kit-section" title="Notice" lede="Four tones. The machine's own words sit behind What the server said.">
            <div className="kit-grid">
              <Spec label="info" says="An information notice with one sentence.">
                <Notice title="The export is fetched to a scope this process names">Every card of this game carries a set hint, so the scope is one set.</Notice>
              </Spec>
              <Spec label="warn" says="A warning notice with one sentence.">
                <Notice tone="warn" title="Two runs are joined but neither is emitted">
                  Emit them together, so the live cap is spent once.
                </Notice>
              </Spec>
              <Spec name="notice-said" label="danger, with what the server said" says="A danger notice with the server's words closed.">
                <Notice tone="danger" title="The answer was refused" code="sku_not_a_candidate" detail="POST /review/2/14/answer">
                  The queue changed after this screen read it. Reload to see it as it is now.
                </Notice>
              </Spec>
              <Spec name="notice-actions" label="warn, with two actions" says="A warning notice with two presses.">
                <Notice
                  tone="warn"
                  title="Your last send is not all there yet"
                  action={<><Button>Take 6 Copies Back</Button><Button variant="quiet">Send Anyway</Button></>}
                >
                  Six copies are still on the way.
                </Notice>
              </Spec>
              <Spec label="ok" says="A notice that says something went well.">
                <Notice tone="ok" title="Reconciled">
                  405 SKUs read a live count for the first time.
                </Notice>
              </Spec>
              <Spec label="a press's answer" says="What a press answered, on the ground of its pill's tone: ok, warn and danger.">
                <div className="kit-stack">
                  <div className="bn-result bn-result-ok kit-result">
                    <Pill tone="ok" icon="check">Match finished</Pill>
                  </div>
                  <div className="bn-result bn-result-warn kit-result">
                    <Pill tone="warn" icon="alert">Match not recorded</Pill>
                  </div>
                  <div className="bn-result bn-result-danger kit-result">
                    <Pill tone="danger" icon="alert">Match refused</Pill>
                  </div>
                </div>
              </Spec>
            </div>
          </Section>

          <Section id="kit-failure" data-kit-section="failure" className="kit-section" title="Refusal & retry" lede="A refusal offers no retry. A retry shows that it is trying.">
            <FailureSpecimens />
          </Section>

          <Section id="kit-overlays" data-kit-section="overlays" className="kit-section" title="Sheets & popovers" lede="One header, one Close. Focus stays inside and goes back where it was.">
            <OverlaySpecimens />
          </Section>

          <Section id="kit-receipt" data-kit-section="receipt" className="kit-section" title="Receipt & toast" lede="A receipt is an undo anchored beside the thing it undoes, draining over its window. A toast is the same shape, floating.">
            <div className="kit-grid">
              <Spec label="receipt, draining" says="A receipt with its undo and a drain bar." wide>
                <div className="bn-receipt" style={{ ['--receipt-ms' as string]: '20000ms' }}>
                  <Icon name="check" size={16} style={{ color: 'var(--bn-ok)' }} />
                  <span className="bn-grow">
                    <strong>Answered as Near Mint Holofoil</strong>
                    <span className="bn-mono" style={{ display: 'block', fontSize: 11, opacity: 0.65 }}>
                      Box 2, Section 1, Card 14
                    </span>
                  </span>
                  <span className="bn-receipt-bar" />
                  <Button size="sm" icon="undo" kbd="U">
                    Undo
                  </Button>
                </div>
              </Spec>
              <Spec name="toast-line" label="toast line and press" says="A line that changes in place, and a busy press." wide>
                <div className="kit-toasts">
                  <div className="bn-toast">
                    <Icon name="undo" size={16} className="bn-toast-icon" />
                    <div className="bn-toast-text">
                      <div className="bn-toast-title">Marked sold</div>
                      <ToastLine
                        current="waiting"
                        states={{
                          waiting: { tone: 'info', icon: 'clock', text: 'Taking it off TCGplayer.' },
                          done: { tone: 'ok', icon: 'check', text: 'Taken off TCGplayer.' },
                        }}
                        press={<ToastPress onPress={noop}>Open Listing</ToastPress>}
                      />
                    </div>
                  </div>
                  <div className="bn-toast bn-toast-refusal">
                    <Icon name="alert" size={16} className="bn-toast-icon" />
                    <div className="bn-toast-text">
                      <div className="bn-toast-title">The store is busy</div>
                      <ToastPress busy onPress={noop}>
                        Try Again
                      </ToastPress>
                    </div>
                  </div>
                </div>
              </Spec>
              <Spec label="toast, receipt / ok / refusal" says="Three toasts: a receipt, a success and a refusal." wide>
                <div className="kit-toasts">
                  <div className="bn-toast bn-toast-receipt">
                    <Icon name="undo" size={16} className="bn-toast-icon" />
                    <div className="bn-toast-text">
                      <div className="bn-toast-title">Marked sold</div>
                      <div className="bn-toast-body">Box 3, Section 2, Card 15</div>
                    </div>
                    <button type="button" className="bn-toast-action">
                      Undo <kbd className="bn-kbd">U</kbd>
                    </button>
                    {/* THE REAL MARKUP, NOT A REDRAWN COPY (round 2's own finding): a hand-rolled
                        <button> here could not catch the contrast regression `Toaster` itself
                        had — the dismiss glyph inherited the wrong colour and axe never saw a
                        real `.bn-icon-btn` to measure. `IconButton` is what `kit/toast.tsx`
                        actually renders. */}
                    <IconButton icon="x" label="Dismiss" size="sm" className="bn-toast-close" />
                  </div>
                  <div className="bn-toast bn-toast-ok">
                    <Icon name="check" size={16} className="bn-toast-icon" />
                    <div className="bn-toast-text">
                      <div className="bn-toast-title">Import file written</div>
                      <div className="bn-toast-body">437 copies, one file</div>
                    </div>
                  </div>
                  <div className="bn-toast bn-toast-refusal">
                    <Icon name="alert" size={16} className="bn-toast-icon" />
                    <div className="bn-toast-text">
                      <div className="bn-toast-title">The store is busy</div>
                      <div className="bn-toast-body">Try again in a moment.</div>
                    </div>
                  </div>
                </div>
              </Spec>
            </div>
          </Section>

          <Section id="kit-empty" data-kit-section="empty" className="kit-section" title="Empty state" lede="A real sentence and one way onward. At zero it should feel like a reward.">
            <div className="kit-grid">
              <Spec name="empty-frame" label="empty frame, long words" says="An empty state in its frame, with a long title." wide>
                <EmptyFrame className="bn-panel">
                  <EmptyState
                    icon="inbox"
                    title="Nothing is waiting in any box that you opened this week or last week."
                    body="Run another box to fill this."
                  />
                </EmptyFrame>
              </Spec>
              <Spec name="did-you-mean" label="did you mean" says="The hint with a near name, and without one." wide>
                <DidYouMean name="Charizard ex" onPick={noop} />
                <DidYouMean name={null} onPick={noop} />
              </Spec>
              <Spec label="empty" says="An empty state with two ways onward." wide>
                <div className="bn-panel">
                  <EmptyState
                    icon="check"
                    title="All caught up."
                    body="You answered 16 cards in 4 min 12 s, 2 closed."
                    actions={
                      <>
                        <Button variant="primary" icon="tag" iconRight="arrowRight">
                          Price the answers
                        </Button>
                        <Button icon="play">Run another box</Button>
                      </>
                    }
                  />
                </div>
              </Spec>
            </div>
          </Section>

          <Section id="kit-skeleton" data-kit-section="skeleton" className="kit-section" title="Skeleton & progress" lede="Reserve the shape while the server answers; move the bar when the operator does.">
            <div className="kit-grid">
              <Spec label="skeleton" says="Placeholder bars, one the shape of a sentence.">
                <Skeleton height={22} width="60%" />
                <Skeleton height={14} width="40%" />
                <Skeleton height={56} />
                <Skeleton height={56} />
                <p className="bn-read">
                  <SkeletonText>Counting the cards in this box.</SkeletonText>
                </p>
              </Spec>
              <Spec label="progress, default and ok" says="A bar part way, a full one and three figures.">
                <div className="bn-progress">
                  <span style={{ width: '34%' }} />
                </div>
                <div className="bn-progress bn-progress-ok">
                  <span style={{ width: '100%' }} />
                </div>
                <div className="kit-row">
                  <Stat value="16" label="answered" />
                  <Stat value="$184" label="to list" money />
                  <Stat value="2" label="closed" />
                </div>
              </Spec>
              {/* S9: Inventory's own bar (`.browse-boxcell-bar`, 44x5, accent only) never
                  composes `-ok`, so it can never turn green at 100%. `bn-progress-sm` is the
                  same 5px height at the kit level, and it composes with `-ok` exactly like
                  the base size — proving the capability Inventory's hand-rolled bar lacks. */}
              <Spec name="progress-sm-done" label="progress, sm, at done" says="Two small bars, one part way and one done.">
                <div className="bn-progress bn-progress-sm" style={{ width: 44 }}>
                  <span style={{ width: '60%' }} />
                </div>
                <div className="bn-progress bn-progress-sm bn-progress-ok" style={{ width: 44 }}>
                  <span style={{ width: '100%' }} />
                </div>
              </Spec>
              {/* S9: the tile shipped one ratio, 22:12. `-sm` reads Orders' own 14:11
                  (`.orders-index-figure`); `-xs` reads Inventory's own 11:11, un-bolded
                  (`.browse-boxcell-count` beside `.browse-boxcell-meta`). */}
              {/* The status tile: one tone per state, and a pending tile that holds the same room (`room`, the longest note here). */}
              <Spec name="tile-tones" label="tile, each tone and pending" says="Each tile tone, a long note and a pending tile." wide>
                <div className="kit-row kit-row-wrap">
                  <Tile icon="check" title="Every card is priced" room={TILE_ROOM}>None typed.</Tile>
                  <Tile icon="alert" title="12 need a price" tone="warn" room={TILE_ROOM}>
                    <Button size="sm" variant="ghost" className="bn-tile-act">Price Them</Button>
                  </Tile>
                  <Tile icon="lock" title="19 held back" tone="info" room={TILE_ROOM}>Not in this send.</Tile>
                  <Tile icon="send" title="3 ready to go" tone="accent" room={TILE_ROOM}>{TILE_ROOM}</Tile>
                  <Tile icon="send" title="Nothing ready yet" tone="idle" room={TILE_ROOM}>541 listings in your store.</Tile>
                  <Tile icon="send" title="" pending room={TILE_ROOM} />
                </div>
              </Spec>
              <Spec name="stat-sizes" label="stat, sm and xs" says="A figure at its three sizes.">
                <div className="kit-row kit-row-wrap">
                  <Stat value="16" label="answered" />
                  <Stat value="4" label="left" size="sm" />
                  <Stat value="662" label="on hand" size="xs" />
                </div>
              </Spec>
              <Spec name="stat-states" label="stat, no value, pending and pressable" says="A figure with no value, one pending, one that opens.">
                <div className="kit-row kit-row-wrap">
                  <Stat value={null} label="no figure" />
                  <Stat value="12" label="still coming" pending />
                  <OpeningStat />
                </div>
              </Spec>
            </div>
          </Section>

          <Section id="kit-data" data-kit-section="data" className="kit-section" title="Data" lede="Key/value pairs, a table, list rows. Numbers right-aligned and tabular.">
            <div className="kit-grid">
              <Spec label="kv" says="Names and values in two columns.">
                <dl className="bn-kv">
                  <dt>Card</dt>
                  <dd>Snorlax</dd>
                  <dt>Number</dt>
                  <dd className="bn-mono">014/132</dd>
                  <dt>Market</dt>
                  <dd className="bn-money">$84.50</dd>
                  <dt>Confidence</dt>
                  <dd>High</dd>
                </dl>
              </Spec>
              {/* S13: `.bn-truncate` was never used anywhere — 10 hand copies of the same
                  three properties exist instead, 4 of which also write their own
                  `min-width: 0`. Unchanged here: that turned out to be redundant rather than
                  a gap (see kit.css's own note), and this flex row proves `.bn-truncate`
                  clips exactly as written, with nothing added. */}
              <Spec name="truncate" label="truncate, in a flex row" says="A long name cut with an ellipsis.">
                <div className="kit-row" style={{ width: 160 }}>
                  <Icon name="box" size={16} />
                  <span className="bn-truncate" style={{ flex: '1 1 auto' }}>
                    A name much longer than the row beside it
                  </span>
                </div>
              </Spec>
              <Spec name="truncate-narrow-two" label="truncate, two lines below the wide desk" says="A long sentence, cut after two lines on a narrow page and after one on a wide one.">
                <div className="kit-row" style={{ width: 160 }}>
                  <span className="bn-truncate bn-truncate-narrow-two">Cut after two lines on a narrow page, after one on a wide</span>
                </div>
              </Spec>
              <Spec name="table" label="table" says="A table with its numbers aligned to the right." wide>
                <div className="bn-panel kit-table-scroll" role="region" aria-label="Table specimen" tabIndex={0}>
                  <table className="bn-table">
                    <thead>
                      <tr>
                        <th>Card</th>
                        <th>Condition</th>
                        <th>SKU</th>
                        <th className="num">Market</th>
                        <th className="num">Copies</th>
                      </tr>
                    </thead>
                    <tbody>
                      {[
                        ['Snorlax', 'Near Mint Holofoil', '8608002', 143.65, 1],
                        ['Charizard ex', 'Near Mint', '8607411', 12, 3],
                        ['Bidoof', 'Near Mint', '8601230', 0.12, 14],
                      ].map(([name, cond, sku, market, n]) => (
                        <tr key={String(sku)}>
                          <td>{name}</td>
                          <td>{cond}</td>
                          <td className="bn-mono">{sku}</td>
                          <td className="num">
                            <Money value={Number(market)} />
                          </td>
                          <td className="num">{n}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </Spec>
              <Spec label="chosen row, in a screen's own list" says="Two rows of a screen's own list, the second one chosen.">
                <div className="bn-panel">
                  <div className="bn-list-row">Box 3, RB Epics</div>
                  <div className="bn-list-row bn-here">Box 4, WB1 R2</div>
                </div>
              </Spec>
              <Spec label="price trend, read now and read long ago" says="A price trend read now, then one read long ago.">
                {[false, true].map((stale) => (
                  <TrendCell
                    key={String(stale)}
                    read={{
                      kind: 'read',
                      stale,
                      ranges: [
                        { range: 'month', from: null, to: null, fraction: '0.12', points: ['1.00', '1.05', '1.12'] },
                        { range: 'annual', from: null, to: null, fraction: '0', points: ['1.00', '1.02', '1.00'] },
                      ],
                    }}
                  />
                ))}
              </Spec>
              <Spec label="list rows" says="Three rows, the middle one current.">
                <div className="bn-panel bn-list">
                  <button type="button" className="bn-list-row">
                    <Icon name="box" size={16} /> <span className="bn-grow">Box 3, RB Epics</span> <Pill>723</Pill>
                  </button>
                  <button type="button" className="bn-list-row" aria-current="true">
                    <Icon name="box" size={16} /> <span className="bn-grow">Box 4, WB1 R2</span> <Pill tone="accent">56</Pill>
                  </button>
                  <button type="button" className="bn-list-row">
                    <Icon name="box" size={16} /> <span className="bn-grow">Box 5, UNL BBOX C/UC 1</span> <Pill>105</Pill>
                  </button>
                </div>
              </Spec>
            </div>
          </Section>

          <Section id="kit-surfaces" data-kit-section="surfaces" className="kit-section" title="Surfaces & menu" lede="A panel is raised, a well is sunken, a menu pops.">
            <div className="kit-grid">
              <Spec label="panel, head and body" says="A raised panel with a head and a body.">
                <div className="bn-panel">
                  <div className="bn-panel-head">
                    <span className="bn-section-title">
                      <Icon name="history" size={16} /> Recent runs
                    </span>
                    <Button size="sm" variant="ghost" iconRight="arrowRight">
                      All runs
                    </Button>
                  </div>
                  <div className="bn-panel-body">Body text sits at 14px on the surface.</div>
                </div>
              </Spec>
              <Spec label="well, rule" says="Two sunken wells with a rule between them.">
                <div className="bn-well">A sunken well for code or an inactive track.</div>
                <div className="bn-rule">or</div>
                <div className="bn-well bn-mono">banchi emit runs/2026-09-02-box6-01</div>
              </Spec>
              <Spec label="menu" says="A menu with a label, a divider and a danger row.">
                <div className="bn-menu kit-menu-inline">
                  <div className="bn-menu-label">Box</div>
                  <button type="button" className="bn-menu-item">
                    <Icon name="divider" size={16} /> Put in a divider <Kbd>S</Kbd>
                  </button>
                  <button type="button" className="bn-menu-item">
                    <Icon name="tag" size={16} /> Set hint <Kbd>H</Kbd>
                  </button>
                  <div className="bn-menu-sep" />
                  <button type="button" className="bn-menu-item bn-menu-item-danger">
                    <Icon name="trash" size={16} /> Delete this box
                  </button>
                </div>
              </Spec>
            </div>
          </Section>

          <Section id="kit-data-kit" data-kit-section="data-kit" className="kit-section" title="Money, filters & links" lede="Money, counts, dates, filters, sort, and the links that open a product or an order.">
            <DataSpecimens />
            <div className="kit-grid">
              <Spec name="long-words" label="long words" says="A box, a card and a product with long names.">
                <BoxLabel box={9} name="Duplicate commons and uncommons from the spring opening, second shelf" />
                <CardLine name="Charizard ex, the full art printing with the long promotional subtitle on it" set="Obsidian Flames" number="223/197" />
                <ProductLink sku="8607411">Charizard ex, the full art printing with the long promotional subtitle on it</ProductLink>
              </Spec>
              <Spec name="photo-pending" label="photo, pending" says="Card photo frames still waiting for an answer.">
                <div className="kit-row">
                  <CardThumb src={null} alt="Abra" size="sm" pending />
                  <CardThumb src={null} alt="Abra" size="md" pending busy />
                  <CardThumb src={null} alt="Abra" size="lg" pending />
                </div>
              </Spec>
              <Spec name="photo-pending-still" label="photo, pending and not marked busy" says="A blank card frame that no read is sure to fill.">
                <CardThumb src={null} alt="Abra" size="md" pending busy={false} />
              </Spec>
              <Spec name="pick-states" label="pick list, empty and long words" says="A list with no choices, and a long choice.">
                <Select label="Set" value={null} options={[]} onChange={noop} />
                <Select
                  label="Set"
                  value="long"
                  onChange={noop}
                  options={[{ value: 'long', label: 'Scarlet and Violet promotional cards from the first and second printings' }]}
                />
                <EmptyPickSpecimen />
              </Spec>
              <Spec name="ship-to" label="ship to" says="A parcel name, with and without a second buyer.">
                <ShipTo name="Mina Park" by="Sam Ortiz" />
                <ShipTo name="Mina Park" bare />
              </Spec>
            </div>
          </Section>

          <Section id="kit-filtering" data-kit-section="filtering" className="kit-section" title="Filter bar" lede="One filter bar, one hide toggle, one sortable table header, and the match highlight — composed from the pieces above.">
            <FilterSpecimens />
            <Spec name="hide-toggle-row" label="hide toggle, as a row" says="A hide toggle as one full row with a note.">
              <div style={{ width: '320px', maxWidth: '100%' }}>
                <HideToggle checked={false} onChange={noop} note="4 ready" block>
                  Not Promo
                </HideToggle>
              </div>
            </Spec>
            <Spec name="filterbar-off" label="filter bar, off" says="A filter bar whose filter press is off.">
              <FilterBar
                disabled
                facets={FILTER_FACETS}
                value={{}}
                onChange={noop}
                search={{ query: '', onChange: noop }}
                count={{ shown: 24, total: 24 }}
              />
            </Spec>
            <Spec name="filterbar-aside" label="filter bar, rows left out" says="The count line says how many rows are left out, beside the press that shows them." wide>
              <AsideBar width={900} />
            </Spec>
            <Spec name="filterbar-aside-shown" label="filter bar, left-out rows shown" says="The rows are shown, and the press in the same place leaves them out again." wide>
              <AsideBar width={900} shownAtStart />
            </Spec>
            <Spec name="filterbar-countrow" label="filter bar, count on its own row" says="A long count line takes a row of its own under the controls." wide>
              <AsideBar width={700} long />
            </Spec>
            <Spec name="filterbar-narrow-aside" label="narrow bar, rows left out" says="A narrow column keeps the count line while it leaves rows out." wide>
              <AsideBar width={420} long />
            </Spec>
            <Spec name="filterbar-narrow" label="narrow bar, nothing left out" says="A narrow column leaves this count line out." wide>
              <BarColumn width={420}>
                <FilterBar facets={FILTER_FACETS} value={{}} onChange={noop} search={{ query: '', onChange: noop }} count={{ shown: 24, total: 24, wideOnly: true }} />
              </BarColumn>
            </Spec>
            <Spec name="filtered-count-offer" label="filtered count, with a press" says="A second figure after the count, with the press for those rows.">
              <FilterCount shown={20} total={24} also="4 sold out" offer={{ label: 'Show Sold Out', onPress: noop }} />
            </Spec>
          </Section>

          <Section id="kit-settings" data-kit-section="settings" className="kit-section" title="Settings sheet" lede="The rows, figures, editor frame and card picker a settings sheet is built from. Manage box draws them.">
            <SettingsSpecimens />
            <Spec name="card-picker-empty" label="card picker, empty" says="A picker over a shelf that holds no cards.">
              <CardPicker whole="Whole shelf" sections={[]} picked={null} onChange={noop} />
            </Spec>
          </Section>

          <Section id="kit-held" data-kit-section="held" className="kit-section" title="Hover and focus" lede="Parts that answer the pointer or the keyboard, held still: hover first, then focus.">
            <HeldSpecimens />
          </Section>

          {/* ------------------------------------------------------------ screen pieces */}
          <Section id="kit-pull-confirm" data-kit-section="pull-confirm" className="kit-section" title="Pull-confirm" lede="The one solid fill the Fulfiller ever sees. Three states, and the owner-side key hint.">
            <div className="kit-stack kit-stack-narrow">
              <Spec name="default" label="default, the Fulfillment case" says="The pull press the Fulfiller sees.">
                <PullConfirm label="Pull this card" onConfirm={noop} />
              </Spec>
              <Spec name="pressed" label="pressed" says="The same press held down." forcePressed>
                <PullConfirm label="Pull this card" onConfirm={noop} />
              </Spec>
              <Spec name="disabled" label="disabled" says="The press off. Never drawn for the Fulfiller.">
                <PullConfirm label="Pull this card" onConfirm={noop} disabled />
              </Spec>
              <Spec name="with-key" label="default + key hint, owner-side only" says="The press with a key hint, owner side only.">
                <PullConfirm label="Pull this card" onConfirm={noop} keyHint="↵" />
              </Spec>
            </div>
          </Section>

          <Section id="kit-position" data-kit-section="position" className="kit-section" title="Position bar" lede="How far into its box a card sits, drawn as a mark along a bar.">
            <div className="kit-stack">
              <Spec name="bar-closed" label="closed box, 250 cards" says="A card's place in a closed box of 250.">
                <PositionBar place={CLOSED_BOX} />
              </Spec>
              <Spec name="bar-open" label="open box, the denominator still moves" says="An open box, whose count still grows.">
                <PositionBar place={OPEN_BOX} />
              </Spec>
              <Spec name="bar-single" label="one section, no dividers declared" says="A box with one section and no dividers.">
                <PositionBar place={SINGLE_SECTION} />
              </Spec>
              <Spec name="bar-unknown" label="no fraction, the server declined to say" says="A place with no fraction to mark.">
                <PositionBar place={NO_FRACTION} />
              </Spec>
              <Spec name="bar-fulfiller" label="the Fulfiller's density" says="The same bar as the Fulfiller sees it.">
                <PositionBar place={CLOSED_BOX} persona="fulfiller" />
              </Spec>
              {/* THE COMPONENT'S PRIMARY DRAWING, WHICH THIS SHEET HAS NEVER SHOWN. Every
                  specimen above passes no `sectionDepth`, so the shape `#/inventory` actually
                  renders on every copy row — the section ruler over the demoted box strip —
                  existed on the kit sheet only inside the `locations` specimen, three sections
                  down and four rows deep. The five above are left exactly as they are: the
                  no-depth shape is real too, and it is what the Fulfiller draws. */}
              <Spec name="bar-depth" label="the section as the ruler, a divided box" says="The section as the ruler in a divided box.">
                <PositionBar place={CLOSED_BOX} sections={BOX_SECTIONS} sectionDepth />
              </Spec>
              <Spec name="bar-depth-gone" label="departed, the ruler stays and both marks leave it" says="A card that has left: the ruler with no marks.">
                <PositionBar place={DEPARTED} sections={BOX_SECTIONS} sectionDepth />
              </Spec>
            </div>
          </Section>

          <Section id="kit-position-label" data-kit-section="position-label" className="kit-section" title="Position label" lede="One ranking, three flows: stacked, slot-led for a column, and run for a sentence.">
            <div className="kit-grid">
              <Spec label="stack, path-led" says="A stacked label led by its path.">
                <div className="kit-poslabel" style={{ ['--pos-slot' as string]: '32px' }}>
                  <PositionLabel label="Box 3 · Section 2 · Card 15" />
                </div>
              </Spec>
              <Spec label="stack, slot-led" says="A stacked label led by its slot.">
                <div className="kit-poslabel" style={{ ['--pos-slot' as string]: '32px' }}>
                  <PositionLabel label="Box 3 · Section 2 · Card 15" lead="slot" />
                </div>
              </Spec>
              <Spec label="run, in a sentence" says="A label running inside a sentence.">
                <p style={{ ['--pos-slot' as string]: '16px' }}>
                  The card is still at <PositionLabel label="Box 3 · Section 2 · Card 15" flow="run" />.
                </p>
              </Spec>
              <Spec label="departed" says="A label for a card that has left.">
                <div className="kit-poslabel" style={{ ['--pos-slot' as string]: '32px' }}>
                  <PositionLabel label="Box 3 · departed · B3 #31" />
                </div>
              </Spec>
            </div>
          </Section>

          <Section id="kit-search" data-kit-section="search" className="kit-section" title="Search field" lede="The owner's carries a / hotkey and its chip; the Fulfiller's carries neither and keeps a visible label.">
            <div className="kit-stack">
              <Spec name="search-owner" label="owner, dense, with the key chip" says="The owner's search field with its key chip.">
                <FieldSpecimen persona="owner" />
              </Spec>
              <Spec name="search-fulfiller" label="fulfiller, large, no keys" says="The Fulfiller's large search field with its label.">
                <FieldSpecimen persona="fulfiller" />
              </Spec>
            </div>
          </Section>

          <HistoryFloatSpecimen />

          <Section id="kit-locations" data-kit-section="locations" className="kit-section" title="Card locations" lede="One card and every row shape it draws, for the owner and for the Fulfiller.">
            <div className="kit-stack">
              <Spec
                name="locations-owner"
                label="owner, a bar on every row that has one"
                says="Every copy of one card, as the owner sees it."
              >
                {/* `.kit-copies` is a `copies` query container. Without it every
                    `@container copies` rule in CardLocations.css is dead here and this
                    specimen draws a layout no screen produces — see Gallery.css. */}
                <div className="kit-copies">
                  <CardLocations group={GROUP} persona="owner" onSell={noop} busyKey={null} soldKeys={new Set()} currentKey="7/12" />
                </div>
              </Spec>
              <Spec
                name="locations-owner-lone"
                label="owner, one copy, no SKU"
                says="A card not yet identified draws no listing figures."
              >
                <div className="kit-copies">
                  <CardLocations group={LOOSE_GROUP} persona="owner" onSell={noop} busyKey={null} soldKeys={new Set()} />
                </div>
              </Spec>
              <Spec name="locations-fulfiller" label="fulfiller, every copy is its own card" says="A drawn specimen, not a stored photograph.">
                <CardLocations
                  group={GROUP}
                  persona="fulfiller"
                  onSell={noop}
                  busyKey={null}
                  soldKeys={new Set()}
                  /* THE ONE CALL SITE OF `photoSrc` IN THIS PRODUCT. See the header. */
                  photoSrc={() => SPECIMEN_PHOTO}
                />
              </Spec>
            </div>
          </Section>
        </div>
      </div>
    </Page>
  )
}
