import { count } from './kit/dataRules'
import { useEffect, useLayoutEffect, useRef, useState, type ImgHTMLAttributes, type ReactNode, type RefObject } from 'react'

import type { BoxRecord, Place, SearchCopy, SearchGroup, SectionDetail } from './types'
import { isDeparted, placeSentence, previewUrl, storeFaultSentence, type Failure, type PhotoWidth } from './server'
import { useKeptPhoto, usePhotoWidth } from './cardCrop'
import { PlaceNeighbors } from './PlaceNeighbors'
import { PullConfirm } from './PullConfirm'
import { PositionBar } from './PositionBar'
import { hasNoBar, placePartsOf, placeUnread, placeWithoutCardOf, sayPlace, sectionCountOf, type Persona } from './position'
import { collectorNumber } from './cardNumber'
import { Button, Icon, IconButton, Notice, NoticePress, Pill, type Busy, type LogoVariant } from './kit'
import type { CopyClaim } from './orderBuyers'
import { RANK_IS_CURRENT, ranksAsLive, ranksAsShown, type FrozenRank } from './frozenRank'
import './CardLocations.css'
import { forSale, IDENTIFIED, readingAgo, readingExact, RETIRED, SOLD, stateLabel, stateTone } from './cardState'

/* One card, every copy of it, and where each copy physically is.
 *
 * ONE CORE, TWO SKINS, and `persona` is the whole of the difference: same data, same order,
 * same actions, same tokens. The owner's rows are dense and speak the pipeline's vocabulary;
 * the Fulfiller's cards are big, plain, and carry no machine string at all — his words only
 * ever come out of the `fulfiller` branch, so there is no path by which a SKU reaches him.
 *
 * Copies are fungible (D7): `live` is a quantity held against the SKU, not a flag on four
 * particular cards, so every unsold copy is sellable and the count of what is for sale comes
 * off `group.listed`, never off the copies.
 */

/* ------------------------------------------------- how old a LIVE reading is (D-rulings) ---
 *
 * A LIVE COUNT IS A FACT ABOUT WHEN THIS STORE LAST LOOKED, NOT A FACT ABOUT THE MARKETPLACE.
 * `store/master.py:Listing` says so in as many words — "an optimistic local estimate between
 * runs" — so no screen in this group draws the figure without saying how old it is.
 *
 * The stamp is `Listing.at` off `GET /inventory`. Every `set`/`bump` re-stamps it, so after a
 * `join` or a `reconcile --live` it is the moment TCGplayer's own figures were read in.
 *
 * IT IS JOINED CLIENT-SIDE BECAUSE `/search` DOES NOT CARRY IT: `SearchGroup.listed` is three
 * counts and no time at all on this branch. Both come off the same store record, so the join
 * is exact rather than a guess — but the day `listed` grows an `at` of its own, read that and
 * delete the join.
 */

/** `read 3 days ago`, drawn beside a live count and never louder than it. */
export function ReadingAge({ at, className }: { readonly at?: string | null; readonly className?: string }) {
  const ago = readingAgo(at)
  return (
    <span
      className={['inv-readage', ago === null ? 'is-unread' : '', className ?? ''].filter(Boolean).join(' ')}
      title={
        ago === null
          ? 'Nothing has written a listing figure for this yet.'
          : `This store last wrote these listing figures ${readingExact(at)}.`
      }
    >
      {/* F5 verbiage cut (row 151, verdict ONE WORD "Updated") DECLINED for this element: it
          is not shorter than "read" (it is longer, by three characters plus a capital), so it
          buys no real cut, and `inventory.spec.ts`'s own width guard measures this exact
          string wrapping to two lines at the 181px track the owner works at, 1440x900
          (`the market row draws on one line at the width the owner works at`) — a
          regression the reviewer's own reasoning ("the number of days is the fact worth
          keeping") does not ask for. "read" stays. */}
      {ago === null ? 'not read yet' : `read ${ago}`}
    </span>
  )
}

/** The open orders could not be read: why, the press that reads them again, and whether it is out. */
export type OrdersUnread = { readonly failure: Failure; readonly busy: boolean; readonly onRetry: () => void }

/** Who waits for a card: the buyer of the claim's first order (`claimsBySku`), or its number in mono where it names none, and how many
 *  other buyers wait. The "+1" is its own part, so a cut name never hides it. */
export function WantedWho({ claim, className }: { readonly claim: CopyClaim; readonly className?: string }) {
  return (
    <>
      <span className={[className, claim.buyer === null ? 'bn-mono' : 'is-buyer'].filter(Boolean).join(' ')}>
        {claim.buyer ?? claim.order}
      </span>
      {claim.more > 0 ? <span className="wanted-more">+{claim.more}</span> : null}
    </>
  )
}

/** The one sentence and the one press for orders that could not be read, on a copy row and beside the set picker.
 *  `prices` is a price read that failed too. The room beside the picker holds one notice, so one sentence names both
 *  and one press reads both. */
export function OrdersUnreadNotice({
  unread,
  prices,
  compact,
}: {
  readonly unread: OrdersUnread
  readonly prices?: OrdersUnread | null
  readonly compact?: boolean
}) {
  const busy = unread.busy || (prices?.busy ?? false)
  return (
    <Notice
      tone="warn"
      compact={compact}
      tight
      title={prices ? 'Could not read your orders or prices.' : 'Could not read your orders.'}
      detail={prices?.failure.message}
      code={prices?.failure.code}
      action={
        <NoticePress
          busy={busy}
          title="Try Again"
          onPress={() => {
            unread.onRetry()
            prices?.onRetry()
          }}
        >
          Try Again
        </NoticePress>
      }
    >
      {storeFaultSentence(unread.failure) ?? (prices ? storeFaultSentence(prices.failure) : null)}
    </Notice>
  )
}

/** What the Fulfiller is told about a copy — two sentences, never the raw state word. */
function saidState(state: string): string {
  if (state === SOLD) return 'Sold.'
  if (state === RETIRED) return 'No longer in the boxes.'
  return 'In the boxes.'
}

/** ONE LINE, EVERY FACT ONCE (the owner's ruling, 2026-09-25, Direction B): the box's name, the
 *  section and the card within it, said once and never restated by the ruler beneath it. This
 *  replaces `PositionLabel`'s stacked CARD/BOX/SECTION block for the sectionDepth-ruler rows —
 *  the redesign the owner picked names the header as part of the same locator block as the
 *  rulers, so it changes with them. `PositionLabel` itself is untouched: every other caller
 *  (Review's pill, the retire dialog, the Fulfiller) keeps its stacked or run form exactly as
 *  it was.
 *
 *  THE FACTS ARE READ OFF THE LABEL, NEVER OFF `Place`'s OWN FIELDS, for the same reason
 *  `PositionLabel` does it that way: a departed copy's `place.card` is null on the wire (D58),
 *  but its LABEL still names the card it left (D259), so `placePartsOf` is what recovers a
 *  figure to show, struck through, either way.
 *
 *  THE SECTION'S SIZE RIDES THE CARD FACT (`Card 5 of 39`), NEVER THE RULER'S OWN CAPTION —
 *  `PositionBar`'s captions dropped that number in this same round precisely because this line
 *  now states it once. A departed card carries no denominator: `was card 12 of 11` reads as an
 *  error over a section that has since lost a card (D260's own note). */
function RowIdentity({
  label,
  boxName,
  sectionName,
  departed,
  sectionTotal,
  there = false,
  noNumber = false,
}: {
  label: string
  boxName: string | null
  sectionName: string | null
  departed: boolean
  sectionTotal: number | null
  /** The address is another record's (`GoToNow`), not this row's own, so it takes its own class. */
  there?: boolean
  /** The figure is drawn as a dash: the number this copy stood at belongs to the next card now. */
  noNumber?: boolean
}): ReactNode {
  const own = there ? 'card-locations-identity-there' : 'card-locations-identity'
  const parts = placePartsOf(label)
  if (parts === null) {
    // UNPARSEABLE FALLS BACK TO THE WHOLE STRING (the same refusal `PositionLabel` makes) —
    // no caller of this component reaches it today, since a pooled or placeless copy takes
    // the `pooled` branch above this one, but a later server shape may still emit one.
    return <span className={`${own} is-unparsed`}>{label}</span>
  }

  const gone = departed || noNumber || parts.card === null
  const named = boxName !== null && boxName.trim() !== '' ? boxName.trim() : parts.box
  const sectioned = sectionName !== null && sectionName.trim() !== '' ? sectionName.trim() : null
  const said = noNumber ? placeWithoutCardOf(label) : sayPlace(label)
  const aria = gone ? `Was at ${said}` : said

  return (
    <span className={own} role="group" aria-label={aria} data-departed={gone ? 'true' : undefined}>
      <span className="card-locations-identity-fact card-locations-identity-box">{named}</span>
      {parts.section === null ? null : (
        <span className="card-locations-identity-fact">
          Section {parts.section}
          {sectioned === null ? null : <span className="card-locations-identity-note">: {sectioned}</span>}
        </span>
      )}
      {parts.card === null ? null : (
        <span className="card-locations-identity-fact card-locations-identity-card">
          Card <b className="card-locations-identity-num">{noNumber ? '—' : parts.card}</b>
          {departed || noNumber || sectionTotal === null ? null : ` of ${sectionTotal}`}
        </span>
      )}
    </span>
  )
}

const WAY_WORDS = { held: 'Now at', sold: 'Sold from', retired: 'Retired from' } as const

/** A moved record's walk-to: how the card stands there, the address, and the arrow. A card that has left keeps its
 *  number struck. */
export function GoToNow({ how, place, onPress }: { readonly how: keyof typeof WAY_WORDS; readonly place: Place; readonly onPress: () => void }): ReactNode {
  const { label } = place
  if (label === null) return null
  const parts = placePartsOf(label)
  const named = place.box_name?.trim() || parts?.box
  const said =
    parts === null
      ? sayPlace(label)
      : [named, parts.section === null ? null : `Section ${parts.section}`, parts.card === null ? null : `Card ${parts.card}`]
          .filter((part) => part !== null)
          .join(', ')
  return (
    <button className="card-locations-goto" type="button" aria-label={`${WAY_WORDS[how]} ${said}`} onClick={onPress}>
      <span className="card-locations-now">{WAY_WORDS[how]}</span>
      <RowIdentity
        there
        label={label}
        boxName={place.box_name}
        sectionName={place.section_name ?? null}
        departed={how !== 'held'}
        sectionTotal={sectionCountOf(place)?.of ?? null}
      />
      <Icon name="arrowUpRight" size={14} className="card-locations-goto-icon" />
    </button>
  )
}

/** Each box's divider layout, keyed by box number, out of the registry `BoxBrowse`'s own
 *  `getBoxes()` read already returned. Keyed by `box` so one box's dividers can never be
 *  handed to another box's card. Shared home, moved off `Inventory.tsx`: Orders' own walk
 *  reads the same registry and feeds the same `sections` prop below. */
export function layoutsOf(records: readonly BoxRecord[]): ReadonlyMap<number, readonly SectionDetail[]> {
  const out = new Map<number, readonly SectionDetail[]>()
  for (const record of records) {
    if (record === null || typeof record !== 'object') continue
    if (typeof record.box !== 'number' || !Number.isFinite(record.box)) continue
    const detail: unknown = record.sections_detail
    if (!Array.isArray(detail) || detail.length === 0) continue
    out.set(record.box, detail as readonly SectionDetail[])
  }
  return out
}

export type CardLocationsProps = {
  group: SearchGroup

  /** Required, not defaulted: a skin you get by forgetting is a skin nobody chose. */
  persona: Persona

  /** Record a sale of ONE copy — the position is the whole of the selection. The caller owns
   *  the request, its refusals and its undo window. */
  onSell: (copy: SearchCopy) => void

  /** The `SearchCopy.key` of a sale in flight, or null. One at a time. */
  busyKey: string | null

  /** Copies the caller has already sold and is holding a receipt for. An optimistic overlay. */
  soldKeys: ReadonlySet<string>

  /** A copy in `soldKeys` draws a dash for its card number, where the caller's other rows now count without it (the
   *  Orders walk). Owner skin only. Without it a sold copy keeps the number it was drawn with. */
  soldLosesNumber?: boolean

  /** Each box's own divider layout, keyed by `Place.box` — handed to every `PositionBar`.
   *  A map per box and never one array, because a search group is not a box. Optional; the
   *  bar is honest without it. */
  sections?: ReadonlyMap<number, readonly SectionDetail[]>

  /** Which copy the caller is currently pointing at, or undefined. Owner skin only.
   *
   *  A STATEMENT OF WHERE THE WALK STANDS, NEVER A RECOMMENDATION. The row it names is drawn
   *  in full like every other and keeps its own controls; all it gets extra is a quiet
   *  `Viewing` marker and a neutral rail, because the owner picks which physical copy to
   *  reach for and the UI does not get a vote. */
  currentKey?: string

  /** When this store last wrote this SKU's listing figures — `Listing.at` off `GET
   *  /inventory`. Optional; absent draws `not read yet` rather than a bare live count. */
  listedAt?: string | null

  /** What the open orders still owe, by SKU. Every copy still in its box of an owed SKU is DRAWN AND
   *  MARKED, never hidden and never un-pressable: this screen is also where a walk-in sale is
   *  recorded, and the owner ruled that `Mark sold` stays. Owner skin only. */
  claims?: ReadonlyMap<string, CopyClaim>

  /** The orders could not be read, so no copy here is known to be free. The row the walk stands on says so with
   *  the press, and every other copy still in its box wears the warn mark. Owner skin only. */
  ordersUnread?: OrdersUnread | null

  /** Walk to this copy. Owner skin only, optional; never drawn on the current copy or a pooled
   *  one. */
  onGoTo?: (copy: SearchCopy) => void

  /** Replaces the action slot for EVERY copy, sold ones included — this is how a screen draws
   *  its own undo. */
  renderAction?: (copy: SearchCopy) => ReactNode

  /** Fulfiller only: draw each copy's place in the list as a small round ordinal (B23). */
  numbered?: boolean

  /** Fulfiller only: how many copies of this card to pull, drawn in the heading as "2 of <name>".
   *  Omitted, the heading is the name alone. */
  wanted?: number

  /** FOLD THE DEPARTED COPIES AWAY (D132, the owner's default). Hidden, a sold or retired copy
   *  is not drawn — except the copy the walk stands on and a copy sold from THIS screen whose
   *  receipt is still standing, both of which are the row the person is looking at. Shown, the
   *  departed copies sort after every live one. Owner skin only; the Fulfiller's list is his
   *  order and this never reaches it. */
  hideSold?: boolean

  /** THE COPIES THAT LEFT SINCE THIS ORDER WAS TAKEN (`frozenRank.ts`). Each one goes on
   *  counting for its section and goes on being drawn where it is, `hideSold` included, so a
   *  sale moves no row. Omitted is `RANK_IS_CURRENT` — rank by what the store says now, which
   *  is what `#/gallery` and the lone-copy fallback want. Owner skin only. */
  frozen?: FrozenRank

  /** Where a copy's photograph comes from. Omitted by every screen in the product, which is
   *  how they all get D6's `GET /photo/<box>/<index>` and stay the single caller shape.
   *
   *  IT EXISTS FOR `#/gallery` AND FOR NOTHING ELSE, and the reason is not convenience. The
   *  kit sheet is what `make screenshot` renders and what a person compares against a
   *  reference, so its contents must not depend on which capture server is up or on what is
   *  in box 3 today — and a pooled capture's photograph is a live code card, which
   *  `scripts/views.txt` is not allowed to write into `captures/ui/` (D24). Setting
   *  `has_photo: false` on the fixtures would buy that by deleting the photo-bearing shell
   *  from the one page whose job is drawing every shell, which `app/tests/gallery.spec.ts`
   *  refuses. So the shell stays and the sheet brings its own image.
   *
   *  A SEAM, NOT A POLICY: it may not become the way a screen points at a second photo
   *  service. The default below is the product's answer. */
  photoSrc?: (copy: SearchCopy) => string

  /** DRAW `group.copies` IN EXACTLY THE ORDER GIVEN — no fullest-section rank, no sold-copy
   *  fold or sink. `hideSold`/`frozen` are irrelevant under it and nothing is
   *  hidden. For a caller whose own order is already load-bearing and answers a question this
   *  ranking would only re-ask — the walk's solver order, "this stop's copies first, then
   *  ascending (box, index)" (`docs/specs/order-walk-plan.md` §8's 2026-09-19 ruling,
   *  `OrdersWalk.tsx`). Omitted, every existing caller ranks exactly as it always has. */
  preserveOrder?: boolean

  /** The palette of the mark in each neighbour row (`kit/rarityMarks.ts:markFor`, the caller's
   *  game and rarity). Omitted, the mark's default. Owner skin only. */
  mark?: LogoVariant
  /** Play the mark's one-shot glint when the walk lands on a copy (`currentKey`): the caller's gate
   *  (the shown card is in the top tenth of the store by market price). Only the current copy's row
   *  glints, and its sheen starts when it becomes current. Omitted, no glint. Owner skin only. */
  glint?: boolean

  /** An extra class on the outer `<section>` — a CSS seam so a caller's own stylesheet can
   *  scope a rule to its usage (the walk's row `min-height`, D313) without it reaching
   *  `#/inventory` or `#/fulfillment`. Omitted, the section carries its usual two classes only. */
  className?: string
}

export function CardLocations(props: CardLocationsProps) {
  const { persona } = props

  /* Photos that failed to load, by copy key. */
  const [missing, setMissing] = useState<string[]>([])

  return persona === 'fulfiller' ? (
    <FulfillerCard {...props} missing={missing} setMissing={setMissing} />
  ) : (
    <OwnerRows {...props} />
  )
}

/** HOW MANY DEPARTED COPIES THE LIST FOLDS AWAY (D132) — the band's `Hidden` figure. One home:
 *  `OwnerRows` asks it for what it draws, and a screen that draws the band above the list asks it
 *  with the same arguments, so the two cannot disagree. A copy stays drawn when the walk stands on
 *  it, when its sale's receipt is standing, or when it left after the order was taken
 *  (`frozenRank.ts`). `preserveOrder` folds nothing. */
export function hiddenCopies(
  group: SearchGroup,
  {
    soldKeys,
    hideSold = false,
    currentKey,
    frozen = RANK_IS_CURRENT,
    preserveOrder = false,
  }: {
    readonly soldKeys: ReadonlySet<string>
    readonly hideSold?: boolean
    readonly currentKey?: string
    readonly frozen?: FrozenRank
    readonly preserveOrder?: boolean
  },
): number {
  if (preserveOrder || !hideSold) return 0
  return group.copies.filter(
    (copy) =>
      isSold(copy, soldKeys) &&
      !(copy.key === currentKey || soldKeys.has(copy.key) || ranksAsShown(copy.key, true, frozen)),
  ).length
}

/* FOCUS FOLLOWS THE SWAP. Mark sold and Undo replace each other in one slot, so the button that held focus
   leaves the page and focus would drop to the body. A press, or an Undo that held focus when it left, notes
   the class of the button that replaces it, by copy key. That button takes focus once it can: a disabled
   button cannot, and the replacement is disabled while the press's write is out. A re-read that remounts the
   row finds the same note. There is one note: the next press replaces it, a failed sale clears it
   (`clearFreshSale`), and a button that finds focus anywhere else drops it.

   FOCUS COMES BACK AFTER A REFUSAL. A refused write leaves the row drawing the button that was pressed, and
   that button was disabled while the write was out, so focus fell to the body. A press that held focus keeps
   a second note, `FOCUS_RESTORE`, naming its own class. A button of that class that has just become enabled
   (a disabled button turning enabled, or a remount) takes focus, and only from the body. The swap's note
   taken or dropped ends the restore: a sale that stood needs no return.

   A REFUSAL THAT TAKES THE BUTTON AWAY (already sold elsewhere) leaves no button to come back. The ask is then
   stranded: no button of its class stands for its copy and no swap is in flight. `OwnerRows` lands that
   focus on the copy's own row (`landStrandedFocus`), the Mark sold of the phone's sticky bar included, since
   `askFocusBack` raises the same ask. Landing or not, the ask ends there, so it never fires on a later mount.

   THE PHONE'S STICKY BAR STANDS ON THE SAME COPY AS A ROW. A press that held focus in the bar is noted in
   `BAR_ASK`: the bar's own button takes that press's focus, and the row's button of the same class leaves it,
   since the row may be far off the screen. */
type FocusNote = { readonly key: string; readonly to: 'sell' | 'undo' }
let FOCUS_NOTE: FocusNote | null = null
let FOCUS_RESTORE: FocusNote | null = null
let BAR_ASK: string | null = null
function noteFocusFor(saleKey: string | undefined, to: FocusNote['to']): void {
  if (saleKey !== undefined) FOCUS_NOTE = { key: saleKey, to }
}
/** The swap's note is over (taken, or dropped for focus held elsewhere), so the press it came from stood. */
function endFocusNote(): void {
  if (FOCUS_NOTE !== null && FOCUS_RESTORE?.key === FOCUS_NOTE.key) FOCUS_RESTORE = null
  FOCUS_NOTE = null
  BAR_ASK = null
}
type FocusButton = { readonly current: HTMLButtonElement | HTMLAnchorElement | null }
/** The buttons standing now, `<class>:<copy key>` to how many, so a stranded ask can tell its button is gone. */
const LIVE_BUTTONS = new Map<string, number>()
/** A press that holds focus asks for it back, should the write be refused. Every press replaces the last ask. */
function askFocusBack(saleKey: string | undefined, as: FocusNote['to'], pressed: Element | null, bar: boolean): void {
  const held = pressed !== null && document.activeElement === pressed
  FOCUS_RESTORE = saleKey !== undefined && held ? { key: saleKey, to: as } : null
  BAR_ASK = saleKey !== undefined && held && bar ? saleKey : null
}
function noteRestoreFor(saleKey: string | undefined, as: FocusNote['to'], button: FocusButton, bar: boolean): void {
  askFocusBack(saleKey, as, button.current, bar)
}
/** `U` or a toast reverses a sale whose Undo holds focus, as if that Undo were pressed: the Undo is disabled while its
 *  write is out, so the note that hands focus to the Mark sold which replaces it is made now, while it still holds it. */
export function noteUndoPressedBy(saleKey: string): void {
  const held = document.activeElement
  if (!(held instanceof HTMLElement) || !held.matches('.card-locations-undo')) return
  if (held.closest(`[data-copy-key="${CSS.escape(saleKey)}"]`) === null) return
  askFocusBack(saleKey, 'undo', held, false)
  noteFocusFor(saleKey, 'sell')
}
/** The ask has no button left to return to: put focus on the copy's row, from the body only, and end the ask. */
function landStrandedFocus(list: HTMLElement | null): void {
  const ask = FOCUS_RESTORE
  if (ask === null || list === null || FOCUS_NOTE !== null || (LIVE_BUTTONS.get(`${ask.to}:${ask.key}`) ?? 0) > 0) return
  const row = list.querySelector<HTMLElement>(`[data-copy-key="${CSS.escape(ask.key)}"]`)
  if (row === null) return
  FOCUS_RESTORE = null
  BAR_ASK = null
  const held = document.activeElement
  if (held !== null && held !== document.body) return
  /* A row takes focus only by script, and only for this landing: it is not a stop in the tab order. */
  if (!row.hasAttribute('tabindex')) {
    row.tabIndex = -1
    row.addEventListener('blur', () => row.removeAttribute('tabindex'), { once: true })
  }
  row.focus({ preventScroll: true })
}
function isDisabledButton(el: HTMLButtonElement | HTMLAnchorElement): boolean {
  return (el instanceof HTMLButtonElement && el.disabled) || el.getAttribute('aria-disabled') === 'true'
}
function useTakesFocusNote(saleKey: string | undefined, as: FocusNote['to'], button: FocusButton, bar: boolean): void {
  useLayoutEffect(() => {
    const note = FOCUS_NOTE
    if (saleKey === undefined || note === null || note.key !== saleKey || note.to !== as || bar !== (BAR_ASK === saleKey)) return
    const held = document.activeElement
    const el = button.current
    if (held !== null && held !== document.body && held !== el) {
      endFocusNote()
      return
    }
    if (el === null || isDisabledButton(el)) return
    el.focus({ preventScroll: true })
    endFocusNote()
  })
  useLayoutEffect(() => {
    if (saleKey === undefined) return
    const id = `${as}:${saleKey}`
    LIVE_BUTTONS.set(id, (LIVE_BUTTONS.get(id) ?? 0) + 1)
    return () => {
      const left = (LIVE_BUTTONS.get(id) ?? 1) - 1
      if (left > 0) LIVE_BUTTONS.set(id, left)
      else LIVE_BUTTONS.delete(id)
    }
  }, [as, saleKey])
  const wasDisabled = useRef(true)
  useLayoutEffect(() => {
    const el = button.current
    if (el === null) return
    const disabled = isDisabledButton(el)
    const arrived = wasDisabled.current && !disabled
    wasDisabled.current = disabled
    const ask = FOCUS_RESTORE
    if (!arrived || saleKey === undefined || ask === null || ask.key !== saleKey || ask.to !== as || bar !== (BAR_ASK === saleKey)) return
    FOCUS_RESTORE = null
    BAR_ASK = null
    const held = document.activeElement
    if (held === el) return
    if (held !== null && held !== document.body) return
    if (FOCUS_NOTE?.key === saleKey) FOCUS_NOTE = null
    el.focus({ preventScroll: true })
  })
}

/** THE ONE MARK SOLD PRESS, on every copy row in the product (owner ruling, card-detail spec): the
 *  vocabulary's `sold` seal with no visible words, 40px tall in a fixed 128px box (D195) and the
 *  kit's solid accent, so it reads as the one primary beside Retire and Move, which are bare
 *  icons. Inventory's row, `#/orders`' walk and this list's own fallback all draw it, so one edit
 *  changes all three. `name` is the accessible name and must contain "Mark sold" (Label in Name);
 *  the tooltip says it too. `bar` is the form of the phone's sticky action bar, the one primary there, so it
 *  keeps its words. */
export function MarkSoldButton({
  busy,
  disabled,
  name,
  saleKey,
  kbd,
  onClick,
  bar = false,
}: {
  readonly bar?: boolean
  readonly busy: boolean
  readonly disabled: boolean
  readonly name?: string
  /** The copy's key. The sell path notes the sale (`markFreshSale`), so the Undo that stands where
   *  this button was plays the burst once (`UndoSaleButton`). A quick undo plays it back in here:
   *  the button mounts holding the reversed bills (`isFreshUndo`). A row loaded already sold
   *  never plays either. */
  readonly saleKey?: string
  /** The key that presses it, shown in the tooltip (`IconButton`'s own `kbd`), never on the face. */
  readonly kbd?: string
  readonly onClick: () => void
}) {
  const [back, setBack] = useState(false)
  const button = useRef<HTMLButtonElement | HTMLAnchorElement>(null)
  useTakesFocusNote(saleKey, 'sell', button, bar)
  /* READ IN AN EFFECT, NOT A RENDER: the Undo's own cleanup (which stamps the undo) runs in the same
     commit that mounts this, after this renders. A layout effect runs after it, before paint. */
  useLayoutEffect(() => {
    if (saleKey === undefined || bar) return
    SALE_AT.delete(saleKey)
    if (isFreshUndo(saleKey)) setBack(true)
  }, [saleKey, bar])
  const press = () => {
    /* A press on the button is a sale like any other. `markFreshSale` is idempotent, so the
       sell path that follows (`onSell`) may note it again. */
    if (saleKey !== undefined) markFreshSale(saleKey)
    noteRestoreFor(saleKey, 'sell', button, bar)
    noteFocusFor(saleKey, 'undo')
    onClick()
  }
  if (bar)
    return (
      <Button variant="primary" size="lg" icon="check" ref={button as RefObject<HTMLButtonElement>} busy={busy} disabled={disabled} onClick={press}>
        Mark Sold
      </Button>
    )
  return (
    <IconButton
      icon="sold"
      label="Mark Sold"
      name={name}
      size="xl"
      className="card-locations-sell"
      style={SALE_FACE}
      ref={button}
      busy={busy}
      disabled={disabled}
      kbd={kbd}
      burst={back ? <SaleBills reverse onDone={() => setBack(false)} /> : null}
      onClick={press}
    />
  )
}

/* THE SALE JUST PRESSED, by copy key. `MarkSoldButton` writes it, `UndoSaleButton` reads it once
   on mount and clears it, so the burst plays for the press and never for a row that was already
   sold when it was drawn. A press that never lands leaves a stale key, so it expires. */
const FRESH_SALES = new Map<string, number>()
/* WHEN EACH SALE WAS PRESSED, kept after the Undo mounts: an undo inside `FRESH_MS` of it plays the
   burst backwards. `UNDONE_AT` is the Undo's own unmount, read once by the Mark sold that takes its
   place in the same commit (`isFreshUndo`). */
const SALE_AT = new Map<string, number>()
const UNDONE_AT = new Map<string, number>()
/** EVERY SELL PATH CALLS THIS: the button, the walk's digit keys, Inventory's own press. */
export function markFreshSale(key: string): void {
  const now = Date.now()
  FRESH_SALES.set(key, now)
  SALE_AT.set(key, now)
}
/** A sale that failed never plays its burst: its key is dropped. */
export function clearFreshSale(key: string): void {
  FRESH_SALES.delete(key)
  SALE_AT.delete(key)
  if (FOCUS_NOTE?.key === key) FOCUS_NOTE = null
}
/** The sale's burst window, and the window in which an undo plays it backwards. */
const FRESH_MS = 15000
/** The Undo leaves and Mark sold arrives in one commit, so this only has to cover that. */
const UNDONE_MS = 1000
const BILL_COUNT = 8
function reducedMotion(): boolean {
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches
}
/** True for a quick undo: the sale was pressed inside `FRESH_MS` and its Undo has just left. It
 *  expires on its own (`UNDONE_MS`), so a double-run effect reads it twice and nothing spends it. */
function isFreshUndo(key: string): boolean {
  const at = UNDONE_AT.get(key)
  return at !== undefined && Date.now() - at < UNDONE_MS && !reducedMotion()
}

/** THE DRAWN BILLS, one set for both directions. Forward they fly out of the Undo; `reverse` runs
 *  the same keyframes backwards, into the Mark sold the undo gives back. The LAST bill's own end
 *  ends the burst; a child's end bubbling up cannot. */
function SaleBills({ reverse = false, onDone }: { readonly reverse?: boolean; readonly onDone: () => void }) {
  return (
    <>
      {Array.from({ length: BILL_COUNT }, (_, i) => (
        <span
          key={i}
          className={reverse ? 'card-locations-bill is-reverse' : 'card-locations-bill'}
          aria-hidden="true"
          onAnimationEnd={(e) => {
            if (e.target === e.currentTarget && i === BILL_COUNT - 1) onDone()
          }}
          style={{
            ['--dx' as string]: `${(i - (BILL_COUNT - 1) / 2) * 16}px`,
            ['--dy' as string]: `${-(46 + (i % 3) * 18)}px`,
            ['--rot' as string]: `${(i % 2 ? 1 : -1) * (20 + i * 8)}deg`,
            ['--i' as string]: i,
          }}
        >
          <Icon name="bill" size={22} />
        </span>
      ))}
    </>
  )
}

/** THE ONE PLACE Mark sold's and Undo's width is set (D195): inline, because `IconButton` sets its face
 *  width inline and a stylesheet rule could only beat that with `!important`. `--sale-w` is the CSS's. */
const SALE_FACE = { width: 'var(--sale-w)' } as const

/* THE UNDO BUTTONS ON SCREEN NOW, by copy key. A press that has to wait for a write says so on this button when it is
   drawn, and somewhere else (a toast) when it is not: a stepped-away card has no row to carry the answer. */
const SHOWN_UNDOS = new Map<string, number>()

/** Is an Undo for this copy drawn right now? */
export const undoShownFor = (saleKey: string): boolean => (SHOWN_UNDOS.get(saleKey) ?? 0) > 0

/** THE UNDO THAT STANDS WHERE MARK SOLD WAS: the same frame (`--sale-w` by 40px, D195, D313), as a
 *  neutral outline with the undo glyph, so it never reads as "sell again". Right after a press,
 *  drawn bills fly up and out of it, once. They are `pointer-events: none` and absolutely placed,
 *  so they never take a click and never move the row; reduced motion drops them and the frame is
 *  simply there. Focus moves here after a press. `bar` is the form of the phone's sticky action bar: no frame,
 *  no bills, its label `Undo`. */
export function UndoSaleButton({
  saleKey,
  name,
  busy,
  disabled,
  kbd,
  describedBy,
  onClick,
  bar = false,
}: {
  readonly bar?: boolean
  readonly saleKey: string
  readonly name: string
  /** `'queued'` is a press taken and waiting behind a write (`Busy`): the label stays and nothing here is disabled. */
  readonly busy: Busy
  readonly disabled: boolean
  readonly kbd?: string
  /** The id of the words that say what a queued press waits for (`QueuedNote`). */
  readonly describedBy?: string
  readonly onClick: () => void
}) {
  const [wasFresh] = useState(() => {
    const at = FRESH_SALES.get(saleKey)
    return at !== undefined && Date.now() - at < FRESH_MS
  })
  /* Reduced motion draws no bills at all; the frame is simply there. */
  const [fresh, setFresh] = useState(wasFresh && !reducedMotion())
  const button = useRef<HTMLButtonElement | HTMLAnchorElement>(null)
  useEffect(() => {
    FRESH_SALES.delete(saleKey)
    UNDONE_AT.delete(saleKey)
  }, [saleKey])
  useEffect(() => {
    SHOWN_UNDOS.set(saleKey, (SHOWN_UNDOS.get(saleKey) ?? 0) + 1)
    return () => {
      const left = (SHOWN_UNDOS.get(saleKey) ?? 1) - 1
      if (left > 0) SHOWN_UNDOS.set(saleKey, left)
      else SHOWN_UNDOS.delete(saleKey)
    }
  }, [saleKey])
  /* A sale by any path (a press, a digit key) hands focus to the Undo, and a keyboard user can take it
     back at once. Noted before `useTakesFocusNote` reads it, and it waits out a disabled Undo. */
  useLayoutEffect(() => {
    if (wasFresh) noteFocusFor(saleKey, 'undo')
  }, [saleKey, wasFresh])
  useTakesFocusNote(saleKey, 'undo', button, bar)
  /* THE UNDO LEAVING, BY ANY PATH (a click, `U`, a toast), inside the sale's window: the Mark sold that
     stands here next plays the burst backwards. A LAYOUT cleanup, so it runs before that Mark sold's
     own layout effect reads it in the same commit. An Undo that held focus as it left hands it to that
     Mark sold, so `U` and a toast keep focus where a press does. */
  useLayoutEffect(() => {
    const node = button.current
    return () => {
      const at = SALE_AT.get(saleKey)
      if (at !== undefined && Date.now() - at < FRESH_MS) UNDONE_AT.set(saleKey, Date.now())
      if (node !== null && document.activeElement === node) {
        if (bar) BAR_ASK = saleKey
        noteFocusFor(saleKey, 'sell')
      }
    }
  }, [saleKey, bar])
  const undo = (
    <IconButton
      icon="undo"
      label={bar ? 'Undo' : 'Undo sale'}
      name={name}
      size="xl"
      className={bar ? 'card-locations-bar-undo' : 'card-locations-undo'}
      style={bar ? undefined : SALE_FACE}
      ref={button}
      busy={busy}
      disabled={disabled}
      kbd={kbd}
      aria-describedby={describedBy}
      onClick={() => {
        noteRestoreFor(saleKey, 'undo', button, bar)
        noteFocusFor(saleKey, 'sell')
        onClick()
      }}
    />
  )
  if (bar) return undo
  return (
    <span className="card-locations-undo-wrap">
      {undo}
      {fresh ? <SaleBills onDone={() => setFresh(false)} /> : null}
    </span>
  )
}

/* Sold is the only thing that stops a sale — D7's "every unsold copy is sellable" as code. */
function isSold(copy: SearchCopy, soldKeys: ReadonlySet<string>): boolean {
  return copy.state === SOLD || copy.state === RETIRED || soldKeys.has(copy.key)
}

/** Is this copy still in its box: not sold, retired or moved, on the wire or by a press of this screen's? */
export function isInBox(copy: SearchCopy, soldKeys: ReadonlySet<string>): boolean {
  return !isSold(copy, soldKeys) && !isDeparted(copy.place) && copy.state !== 'moved'
}

/* A pooled copy — a count, not a location (D24). `!== false` so an older server's blocks keep
   reading as located. */
function isPooled(copy: SearchCopy): boolean {
  return copy.place.located === false
}

// ------------------------------------------------------------------------- the owner's skin

/* EVERY COPY OF THIS CARD, AND WHERE EACH ONE PHYSICALLY IS — the panel the owner picks a copy
 * out of, so three rules bind it:
 *
 *   1. Every LIVE copy is drawn, in full. No copy is folded away for being the one the walk
 *      happens to be standing on, and none is dropped for being far away or spoken for. SOLD
 *      is the one exception, and it is the owner's (D132, 2026-09-10): with `hideSold` the
 *      departed copies are folded away and a line says how many, and without it they sink
 *      under the live ones. Either way the copy the walk stands on is drawn.
 *   2. Nothing is preselected and nothing is recommended. The row the walk stands on carries a
 *      quiet `Viewing` marker and a neutral rail — a statement of where you are, not a nudge —
 *      and it keeps its own controls like every other row.
 *   3. Every copy still in its box of a SKU that an open order owes is MARKED, never hidden and
 *      never disabled: this is also where a walk-in sale is recorded, and `Mark sold` stays on
 *      every live row.
 *
 * The position lens is on every row: "how far into the box" is the thing the owner opened the
 * screen to learn, and every bar on screen at once is the feature.
 */
function OwnerRows({
  group,
  onSell,
  busyKey,
  soldKeys,
  sections,
  currentKey,
  claims,
  ordersUnread = null,
  onGoTo,
  renderAction,
  hideSold = false,
  frozen = RANK_IS_CURRENT,
  preserveOrder = false,
  soldLosesNumber = false,
  mark,
  glint = false,
  className,
}: Omit<CardLocationsProps, 'persona'>) {
  const list = useRef<HTMLElement>(null)
  /* EVERY COMMIT: a refusal that removed the pressed button is only seen once the row has been redrawn without it. */
  useLayoutEffect(() => landStrandedFocus(list.current))
  /* WHICH COPIES ARE DRAWN, AND IN WHAT ORDER (D132). Rule 1 below used to say no copy is
     dropped for being sold; the owner amended that on 2026-09-10 — a sold copy is not a place
     a hand can go, and scrolling past them to find the live ones was the whole complaint. What
     survives of the rule: the copy the walk stands on and a copy just sold here stay, so the
     press that sold it is still on screen with its receipt (D119); and nothing is preselected.
     A stable partition, so within each half the server's `(box, index)` order is untouched. */
  const gone = group.copies.filter((copy) => isSold(copy, soldKeys))
  /* Stays where it is: the copy the walk stands on, a copy sold from this screen while its
     receipt stands, and — since the order is frozen — every copy that left after this order was
     taken, whose receipt is long gone. The press may not move the rows beneath it (D313), and
     neither may the twenty seconds afterwards. */
  /* `ranksAsShown` is asked with `departed: true` because both callers below have already
     established that — `gone.filter(stays)` and `sinks`, which tests `isSold` first. Spelled
     through the shared predicate rather than as a bare `frozen.has`, so this list and the walk
     cannot answer the fold question two different ways. */
  const stays = (copy: SearchCopy) =>
    copy.key === currentKey || soldKeys.has(copy.key) || ranksAsShown(copy.key, true, frozen)
  const kept = hideSold ? gone.filter(stays) : gone
  /* A FROZEN DEPARTURE NEVER SINKS EITHER, which is the half that is easy to miss: D132 offers
     a fold OR a sink, and a sink is a movement too — every row under the sinking one comes up
     by its height. Frozen, the row keeps its place and is struck. */
  const sinks = (copy: SearchCopy) => isSold(copy, soldKeys) && !stays(copy)
  /* THE FULLEST SECTION LEADS (D132, amended on the owner's rule of 2026-09-11): the copies
     are grouped by box and section and the section holding the most of them is drawn first,
     because that is the place a hand can pull the most from. Within a section the server's
     card order holds. A copy sold from THIS screen still counts for its section while its
     receipt stands, so the press that sold it moves no row (D313); the store's own sold copies
     count for nothing and, when shown, sink under everything.

     AND A COPY THAT LEFT SINCE THIS ORDER WAS TAKEN GOES ON COUNTING FOR ITS SECTION, which is
     what makes the order survive the press outliving its receipt (`frozenRank.ts`). The
     arithmetic is unchanged; what changed is the state it is computed against. */
  const counts = new Map<string, number>()
  const sectionOf = (copy: SearchCopy) => `${copy.place.box}/${copy.place.section ?? '?'}`
  for (const copy of group.copies) {
    if (!ranksAsLive(copy.key, copy.state === SOLD || copy.state === RETIRED, frozen)) continue
    counts.set(sectionOf(copy), (counts.get(sectionOf(copy)) ?? 0) + 1)
  }
  const byFullest = (a: SearchCopy, b: SearchCopy) =>
    (counts.get(sectionOf(b)) ?? 0) - (counts.get(sectionOf(a)) ?? 0)
  const standing = group.copies.filter((copy) => !sinks(copy) && (!hideSold || !isSold(copy, soldKeys) || kept.includes(copy)))
  /* `preserveOrder` BYPASSES ALL OF THE ABOVE, RATHER THAN FEEDING IT `frozen`. The panel's own
     re-rank is a question about which section to reach into first, and a caller whose copies
     already arrive in a load-bearing order (the walk's solver order) is not asking that
     question at all — freezing the SORT'S INPUTS still runs the sort, and the sort still leads
     with the fullest section rather than with the caller's own first entry. Bypassing it is
     the smaller and the more honest fix. Nothing is hidden or sunk under it either: `hideSold`
     is a fold this caller never asked for. */
  const drawn = preserveOrder
    ? group.copies
    : [...[...standing].sort(byFullest), ...(hideSold ? [] : group.copies.filter(sinks))]
  /* THE SLOT-COLUMN RESERVATION IS RETIRED (the owner's ruling, 2026-09-25, Direction B): the
     card figure no longer sits in a column of its own beside a separate path — `RowIdentity`
     runs box, section and card as one line, so there is no second column for a wider key to
     widen and no name beside it that reservation was ever protecting. `--pos-slot-key` in
     `CardLocations.css` is retired with it, for the same reason and in the same commit. */
  /* THE SKU, SET, NUMBER AND CONDITION LINE IS GONE (the owner's call): the card's header and
     `CardHero.tsx`'s Details draw every one of those facts. */

  /* AN ORDER CAN ONLY WANT A COPY STILL IN ITS BOX, AND ONLY BY SKU. */
  const inBox = (copy: SearchCopy) => isInBox(copy, soldKeys)
  const owed = group.sku === null ? null : (claims?.get(group.sku) ?? null)
  const unread = group.sku === null ? null : ordersUnread
  /* One sentence per card: on the row the walk stands on, else on the first copy still in its box. */
  const sayer = unread === null ? undefined : (drawn.find((copy) => copy.key === currentKey && inBox(copy)) ?? drawn.find(inBox))

  return (
    <section ref={list} className={['card-locations', 'card-locations-owner', className ?? ''].filter(Boolean).join(' ')}>
      <ul className="card-locations-rows bn-stagger">
        {drawn.map((copy, i) => {
          const sold = isSold(copy, soldKeys)
          const pooled = isPooled(copy)
          const departed = isDeparted(copy.place)
          const current = copy.key === currentKey
          const label = copy.place.label
          const claim = inBox(copy) ? owed : null

          /* The walk-to for THIS copy, or null when there is nowhere to send anyone. */
          const goesTo = onGoTo === undefined || pooled || current ? null : () => onGoTo(copy)
          /* No bar for a pooled copy, and for nothing else — BOTH of the other terms that
             stood here were removed on 2026-09-07, by two branches, for two unrelated reasons,
             and this is the merge of them.

             THE COPY THE WALK IS STANDING ON (D119). Its lens used to be drawn full size in the
             location card ~150px above this list with the same `#N of M` caption, and two
             identical bars a screen apart read as a rendering fault rather than as hero-and-list.
             That card is deleted, so the duplication is gone and the exception with it.

             A DEPARTED COPY (D313). It was excluded on the reasoning that a bar cannot draw a
             card that is in no place — true of the MARK and not of the lens, which draws the BOX.
             Dropping the row cost this list a line's height at the moment a sale landed, so every
             row beneath the sold one moved under a pointer that had just pressed. The bar stays
             and the mark falls out of it instead.

             What is left is a copy that has no coordinate at all (`hasNoBar`). */
          const noBar = hasNoBar(copy.place)

          return (
            <li
              className={[
                'card-locations-row',
                noBar ? 'is-nobar' : '',
                sold || departed ? 'is-gone' : '',
                current ? 'is-current' : '',
              ]
                .filter(Boolean)
                .join(' ')}
              key={copy.key}
              data-copy-key={copy.key}
              style={{ ['--i' as string]: i }}
              aria-current={current ? 'true' : undefined}
            >
              <span className="card-locations-place">
                {pooled ? (
                  <>
                    <span className="card-locations-label">
                      {copy.place.game_display ?? 'Pooled'}
                    </span>
                    <span className="card-locations-boxname">
                      <span>pooled</span>
                      <span>{copy.key}</span>
                    </span>
                  </>
                ) : (
                  <>
                    {/* The server's own label, displayed and never composed. Slot-first here
                        because this is a list: the figures land in a hard column. Where the
                        caller offers a walk-to, the same rendering sits inside a button. */}
                    <span className="card-locations-label">
                      {label === null ? 'Place unknown' : goesTo === null ? (
                        <RowIdentity
                          label={label}
                          boxName={copy.place.box_name}
                          sectionName={copy.place.section_name ?? null}
                          departed={departed}
                          sectionTotal={sectionCountOf(copy.place)?.of ?? null}
                          noNumber={soldLosesNumber && soldKeys.has(copy.key)}
                        />
                      ) : (
                        <button
                          className="card-locations-goto"
                          type="button"
                          aria-label={`Walk to ${sayPlace(label)}`}
                          onClick={goesTo}
                        >
                          <RowIdentity
                            label={label}
                            boxName={copy.place.box_name}
                            sectionName={copy.place.section_name ?? null}
                            departed={departed}
                            sectionTotal={sectionCountOf(copy.place)?.of ?? null}
                            noNumber={soldLosesNumber && soldKeys.has(copy.key)}
                          />
                          <Icon name="arrowUpRight" size={14} className="card-locations-goto-icon" />
                        </button>
                      )}
                    </span>
                  </>
                )}
              </span>

              {pooled ? null : <PlaceNeighbors place={copy.place} departed={departed} mark={mark} glint={glint && copy.key === currentKey} />}

              {noBar ? null : (
                <PositionBar
                  place={copy.place}
                  persona="owner"
                  sections={sections?.get(copy.place.box)}
                  sectionDepth
                />
              )}

              <span className="card-locations-state">
                {/* THE COPY THE WALK STANDS ON, MARKED ONLY WHERE THERE IS A CHOICE (UX-221): the
                    row's own rail and ground say it on screen, and with one copy there is no
                    other row to tell it from. Never an eye, which read as "identified = seen".
                    The word is spoken, not drawn. */}
                {current && group.copies.length > 1 ? (
                  <span className="card-locations-viewing bn-sr">Viewing</span>
                ) : null}
                {claim === null ? null : (
                  <a
                    className="bn-pill bn-pill-warn card-locations-claim"
                    href={`#/orders?order=${encodeURIComponent(claim.key)}`}
                    title={`${claim.said} You can still sell it here.`}
                  >
                    <Icon name="cart" size={12} />
                    Wanted
                    {/* A buyer's name is drawn at every width. An order number is 21 characters, so it is drawn
                        only where the panel is wide enough to hold it. */}
                    <WantedWho claim={claim} className="card-locations-claim-id" />
                  </a>
                )}
                {unread === null || !inBox(copy) ? null : copy === sayer ? (
                  <OrdersUnreadNotice unread={unread} compact />
                ) : (
                  <Pill tone="warn" icon="alert" title="Could not read your orders.">
                    <span className="bn-sr">Could not read your orders.</span>
                  </Pill>
                )}
                {/* A STATE ONLY WHEN IT IS THE EXCEPTION (UX-221): nearly every copy is identified,
                    so the word told the hand nothing, twice per card. NEVER for a departed one
                    (S2): the struck number `PositionLabel` already draws is that row's own mark,
                    and the hero chips above already say "Sold" or "Retired" once for the copy
                    the walk stands on — a second pill here repeated it, a third time in the
                    action bar at 390. */}
                {copy.state === IDENTIFIED || copy.state === SOLD || copy.state === RETIRED ? null : (
                  <Pill tone={stateTone(copy.state)}>{stateLabel(copy.state)}</Pill>
                )}
              </span>

              {/* The action, or what stands where one would. A departed copy's struck number
                  already says so (S2); an optimistic sale whose re-read is still in flight needs a
                  word, and a sale whose undo window is still running draws its draining clock
                  and an `Undo` here since D119 — inside this cell, at the size the cell already
                  reserves (D313), because a press may not resize the slot it lands in. */}
              <span className="card-locations-action">
                {renderAction !== undefined ? (
                  renderAction(copy)
                ) : sold ? (
                  copy.state === SOLD || copy.state === RETIRED ? null : <Pill tone="ok">Sold</Pill>
                ) : (
                  <MarkSoldButton
                    busy={busyKey === copy.key}
                    disabled={busyKey !== null && busyKey !== copy.key}
                    saleKey={copy.key}
                    onClick={() => onSell(copy)}
                  />
                )}
              </span>
            </li>
          )
        })}
      </ul>
    </section>
  )
}

// --------------------------------------------------------------------- the Fulfiller's skin

/* THE LABEL AS WORDS, each part unbreakable. The text is the server's label exactly (its commas
 * included), so a reader, a copy and a spec see the same string; only the wrap points change.
 * A label of any other shape is drawn whole. */
function PlaceWords({ label }: { label: string }) {
  const parts = placePartsOf(label)
  if (parts === null || parts.section === null || parts.card === null) return <>{label}</>
  return (
    <>
      <span className="card-locations-place-part">{parts.box}</span>
      {', '}
      <span className="card-locations-place-part">Section {parts.section}</span>
      {', '}
      <span className="card-locations-place-part">Card {parts.card}</span>
    </>
  )
}

/* A copy's picture is as wide as the list's column, so each one reads its own width. */
function CopyPhoto({
  srcAt,
  onLost,
  ...img
}: ImgHTMLAttributes<HTMLImageElement> & { srcAt: (width: PhotoWidth | undefined) => string | null; onLost: () => void }) {
  const [node, setNode] = useState<HTMLImageElement | null>(null)
  const width = usePhotoWidth(node)
  const photo = useKeptPhoto(srcAt(undefined), width === null ? null : srcAt(width), onLost)
  return <img {...img} {...photo} ref={setNode} />
}

/* Every copy is its own card: a photo to confirm against, a position label he can read at
 * arm's length, a bar saying how far in, and its own control. Unchanged by the owner-side
 * rebuild; every floor in docs/DESIGN.md's constraints table binds here. */
function FulfillerCard({
  group,
  onSell,
  busyKey,
  soldKeys,
  sections,
  listedAt,
  renderAction,
  numbered,
  wanted,
  photoSrc,
  missing,
  setMissing,
}: Omit<CardLocationsProps, 'persona'> & {
  missing: string[]
  setMissing: (next: (held: string[]) => string[]) => void
}) {
  const number = collectorNumber(group)

  /* His header carries no SKU, no set code and no state words. */
  const about = [
    ...(group.condition === null ? [] : [group.condition]),
    ...(number === null ? [] : [number]),
  ]

  return (
    <section className="card-locations card-locations-fulfiller">
      <header className="card-locations-head">
        <h2 className="card-locations-name">
          {wanted === undefined ? (
            group.names.length === 0 ? (
              'This card has no name yet'
            ) : (
              group.names.join(' / ')
            )
          ) : (
            <>
              <span className="card-locations-wanted">{wanted.toLocaleString()}</span>{' '}
              <span className="card-locations-of">of</span>{' '}
              {group.names.length === 0 ? 'a card with no name yet' : group.names.join(' / ')}
            </>
          )}
        </h2>
        {about.length === 0 ? null : (
          <p className="card-locations-say">
            {about.map((part, at) => (
              <span key={at}>{part}</span>
            ))}
          </p>
        )}
        {/* HIS LIVE COUNT CARRIES ITS AGE TOO, in his words rather than in the pipeline's —
            "for sale" reads as a fact about the shop when it is a fact about the last time
            this store looked. Drawn only when the caller hands over the stamp, because
            "not read yet" is a sentence about plumbing and he is owed none of those.
            `Fulfillment.tsx` has to pass `listedAt` for this half to appear. */}
        <p className="card-locations-say">
          <span>{count(group.on_hand, 'copy here', 'copies here')}</span>
          <span>
            {forSale(group.listed.live, group.sold_here)} for sale
            {readingAgo(listedAt) === null ? '' : `, counted ${readingAgo(listedAt)}`}
          </span>
        </p>
        {/* AND WHY IT MOVED, IN HIS WORDS (D115, and the owner's ruling that BOTH figures are
            drawn everywhere — I argued for the estimate alone here and was overruled). The
            count above is the estimate, so it drops the moment he pulls a card; without this
            line the number simply changes under him with no reason given, which is the one
            thing `docs/DESIGN.md`'s constraints table will not have on this view.
            "sold", "counted" and "since" are all clear of the banned-word list
            (`app/tests/fulfillment.spec.ts`), and it is ONE sentence, so D5's "nothing is
            explained twice" holds. Drawn only when there is something to explain. */}
        {group.sold_here > 0 ? (
          <p className="card-locations-say">
            {count(group.sold_here, 'copy', 'copies')} sold here since we last counted.
          </p>
        ) : null}
      </header>

      <ul className="card-locations-copies">
        {group.copies.map((copy, at) => {
          const sold = isSold(copy, soldKeys)
          /* BY NAME (D172): `_copy_row` puts the card's own `cid` on every `SearchCopy`, so
             this thumbnail is THIS copy, not whatever occupies its slot by the time the
             picture loads. A name that is no photograph's gives no address, and no request. */
          const src = photoSrc === undefined ? previewUrl(copy.place.box, copy.place.index, copy) : photoSrc(copy)
          const noPhoto = !copy.has_photo || src === null || missing.includes(copy.key)
          const where = copy.place.label
          /* D218: the alt text is a sentence built AROUND the label ("The card in X"), where
             `where` below is drawn whole as its own line — `PositionLabel.tsx`'s own header
             names this exact firewall and it stays untouched (the Fulfiller's screen has hard
             floors, docs/DESIGN.md). Only the composed sentence gets the safe form. */
          const whereSpoken = where === null ? null : sayPlace(where)
          const between = placeSentence(copy.place)
          /* He cannot go to a copy with no place, so it names none and offers no sale. */
          const unplaced = placeUnread(copy.place)

          return (
            <li key={copy.key}>
              <article className="card-locations-copy">
                {numbered ? <span className="card-locations-badge">{at + 1}</span> : null}
                {noPhoto ? (
                  unplaced ? null : (
                    <p className="card-locations-say">
                      {missing.includes(copy.key) ? 'The photo did not load.' : 'The photo is missing.'} The card is still in the place below.
                    </p>
                  )
                ) : (
                  <CopyPhoto
                    key={copy.key}
                    className="card-locations-photo"
                    /* A real photo is a request through the photo lane, and a tile list must not fire them all at once. A caller photoSrc (the gallery specimen) is no request. */
                    loading={photoSrc === undefined ? 'lazy' : undefined}
                    srcAt={(width) => (photoSrc === undefined ? previewUrl(copy.place.box, copy.place.index, copy, null, width) : src)}
                    alt={whereSpoken === null ? 'The card' : `The card in ${whereSpoken}`}
                    onLost={() =>
                      setMissing((held) => (held.includes(copy.key) ? held : [...held, copy.key]))
                    }
                  />
                )}

                {/* THE SERVER'S LABEL, WHOLE, which already names the box (D259),
                    so the box's name is no longer a second line under it. Each part is kept on one
                    line (LOC-27): at 390 the address wraps between parts, never inside one. */}
                {where === null ? null : (
                  <p className="card-locations-place-large">
                    <PlaceWords label={where} />
                  </p>
                )}
                {/* It stands where the place line would, so the layout gives it that line's row. */}
                {unplaced ? (
                  <p className="card-locations-say card-locations-unplaced">
                    The place of this card cannot be shown. Ask for help finding it.
                  </p>
                ) : null}
                {between === null ? null : <p className="card-locations-say">{between}</p>}

                {hasNoBar(copy.place) ? null : (
                  <PositionBar
                    place={copy.place}
                    persona="fulfiller"
                    sections={sections?.get(copy.place.box)}
                  />
                )}

                <p className="card-locations-say">{saidState(copy.state)}</p>

                <div className="card-locations-action">
                  {unplaced ? null : renderAction !== undefined ? (
                    renderAction(copy)
                  ) : sold ? null : (
                    <PullConfirm
                      label="Mark Sold"
                      onConfirm={() => {
                        if (busyKey !== null) return
                        onSell(copy)
                      }}
                    />
                  )}
                </div>
              </article>
            </li>
          )
        })}
      </ul>
    </section>
  )
}
