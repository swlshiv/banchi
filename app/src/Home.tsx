import { count } from './kit/dataRules'
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from 'react'
import {
  getBoxes,
  getOrders,
  getPricingCorpus,
  getPricingWorklist,
  getCaptureHistory,
  getRecentCards,
  getRuns,
  getRecentStatus,
  getStatus,
  isSignInExpired,
  needsSignIn,
  onServerBoot,
  photoUrl,
  storeFaultSentence,
  type Failure,
} from './server'
import { useRead, useReadAgainWhenServerBack } from './useRead'
import { usePoll } from './usePoll'
import type {
  BoxRecord,
  CaptureStamp,
  InventoryCard,
  OrdersPayload,
  PricingWorklist,
  RunSummary,
  ServerStatus,
} from './types'
import { useCardCrop, usePhotoWidth } from './cardCrop'
import { finishWords } from './CardHero'
import { Button, cropStyle, cropZoom, FailureNotice, Icon, Kbd, Loading, Page, Skeleton, SkeletonText, type IconName } from './kit'
import { boxTitle, LineLink } from './kit/data'
import { absoluteDate, clockTime, dayMonth, weekdayDate } from './dates'
import { missingCopies, openCopiesOwed } from './orderBuyers'
import { isUnreadNote, behindWay, pricingTileNote, runsOwingPrice, sendCounts, standing, type Standing } from './standing'
import { photographed, ribbon, sittings, type Ribbon } from './storeHistory'
import { cardsRead, StagePill, stageOf, whenLabel } from './RunsStage'
import { placeWordsOf } from './position'
import { runPlaceLabel } from './runScope'
import { hubState } from './OrdersHubStore'
import { useLiveCheck } from './liveCheck'
import { useSavedSince } from './SignIn'
import { useRereadOnWrite } from './afterWrite'
import { matchesOut, matchWaiting, onMatches, waitingForMatch } from './autoMatch'
import { storedBoxRecency } from './deviceMemory'
import './Home.css'

/* BANCHI HOME — the one page where the product is drawn as a picture: the five-stage spine
   with live counts under each stage, the boxes, the recent runs, and one primary action.
   FIVE, NOT SIX (2026-09-24): Runs folded into Review, so the spine no longer gives Runs its
   own tile — Review's own figure carries the identify backlog too, once the review queue
   itself is empty.

   Every figure here is the SAME figure the stage's own screen draws — a run's stage comes from
   `RunsStage.stageOf`, the pull backlog from the ledger's own `wanted − recorded`, the pricing
   count from the worklist's roster — so Home can never be a step ahead of the screen it links. */

type Loaded<T> = (
  | { readonly state: 'loading'; readonly failure: null }
  /* `failure` on a drawn value is a later ask that failed: the value is the one before it. */
  | { readonly state: 'ready'; readonly value: T; readonly failure: Failure | null }
  | { readonly state: 'failed'; readonly failure: Failure }
) & {
  /** Read again. What is drawn stays until the new answer lands. */
  readonly retry: () => void
  /** A `retry` is out. */
  readonly busy: boolean
  readonly put: (value: T) => void
}

/** One of Home's reads. A failure is kept, so the screen can say whether the server answered. A
 *  failed re-read keeps the last answer drawn. `ready` holds the read back until it turns true. */
function useLoad<T>(load: () => Promise<T>, ready = true): Loaded<T> {
  const { data, failure, busy, retry, put } = useRead(load, '', ready)
  return useMemo(
    (): Loaded<T> =>
      data !== null
        ? { state: 'ready', value: data, failure, busy, retry, put }
        : failure !== null
          ? { state: 'failed', failure, busy, retry, put }
          : { state: 'loading', failure, busy, retry, put },
    [data, failure, busy, retry, put],
  )
}

/** How often the run list is read again while a run is running. */
const LIVE_RUNS_MS = 4000

/** No connection at all: the banner is up, and the server's return reads every failed part by itself. Every
 *  other failure, one dropped read and a proxy's reply included, waits for a press. */
const readsAgainByItself = (failure: Failure) => failure.code === 'unreachable' && failure.status === 0

/** A panel that could not be read, at the size it has while it reads. It offers the read again, except where
 *  the banner's Retry is the press. */
function PanelUnread({ what, failure, busy, onRetry }: { readonly what: string; readonly failure: Failure; readonly busy: boolean; readonly onRetry: () => void }) {
  return (
    <div className="home-unread">
      <div className="home-unread-hold" aria-hidden="true">
        <Loading rows={4} shape="rows" className="home-skel-rows" />
      </div>
      <div className="home-unread-say">
        {readsAgainByItself(failure) ? (
          <p className="home-empty">The server did not answer.</p>
        ) : (
          <FailureNotice
            compact
            failure={failure}
            /* A full disk and a damaged store are the server's own answers, and each says what to do. */
            title={storeFaultSentence(failure) ?? (failure.status === 0 ? `${what} got no answer.` : `${what} could not be read.`)}
            onRetry={onRetry}
            busy={busy}
            retryLabel="Try Again"
          />
        )}
      </div>
    </div>
  )
}

/** The standing line's short reason for its reads, where the server named one (a full disk, a damaged store): each says
 *  what to do, and both fail every read alike. Null where the line's own words are true. */
function standingReason(reads: readonly { readonly state: Loaded<never>['state']; readonly failure: Failure | null }[]): string | null {
  const codes = reads.map((read) => (read.state === 'failed' ? (read.failure?.code ?? null) : null))
  if (codes.includes('disk_full')) return 'the Mac’s disk is full.'
  if (codes.includes('store_damaged')) return 'the store on the Mac is damaged.'
  return null
}

/* ---- the hero deck ----------------------------------------------------------------------
 *
 * IT DRAWS REAL CARDS, and it used to draw a fixture: a painted gradient under the name
 * "Headless Resurrection" at a location that card has never occupied. A picture of the product
 * on the product's own front page has to be the product, or the first thing this screen teaches
 * is that it is a mock-up.
 *
 * NO PHOTOGRAPH IS REQUESTED UNTIL THE CARD READ ANSWERS (D172). A first pass used to draw the
 * last three slots of the newest box off `GET /boxes` alone, by slot address. A slot's occupant
 * is unknown without the record, and a card with no photograph has no file there, so that pass
 * could ask for a 404. The frames stay empty until `GET /inventory/recent` lands, and the box
 * is named under them as soon as `GET /boxes` does.
 *
 * WHAT IT WILL NOT DO IS INVENT A NAME. Until the card map lands there is no name to draw. A
 * card whose name is no photograph's, or whose photograph was reclaimed (D89), is not in the
 * deck and the frame stays. */

const DECK_DEPTH = 3

type DeckCard = {
  readonly key: string
  readonly box: number
  readonly index: number
  readonly photo: string
  /** Present once the card map has landed; never null once a card is drawn. */
  readonly card: InventoryCard | null
}

/* THE HERO IS CROPPED TO THE CARD, by the same reading the pipeline uses.
 *
 * A rig photograph is mostly stand: the card sits at [126, 741, 1770, 3038] inside a
 * 2160x3840 frame on this box, so nearly a fifth of the height above it is bracket and desk.
 * Drawn `cover`, the hero showed that. `POST /pipeline/crop-preview` is the SAME detector the
 * batch reading uses (`geometry/detect.py`), it is free, it calls no model, and it already
 * returns the rectangle — so the front card is framed on what the pipeline itself thinks the
 * card is, rather than on a second guess written here.
 *
 * The arithmetic is `cropStyle` in the kit, beside `.bn-crop`: the worklist's thumbnails want
 * exactly the same sum over a much smaller window, and it is the half that goes subtly wrong in
 * silence. What stays here is the POLICY — one card, one request.
 *
 * FRONT CARD ONLY: one request, and it is the only photograph not mostly occluded by the one
 * in front of it. A refusal (`crop_refused`, no rect, an unreadable frame, a server that is
 * not there) simply leaves `cover` in place — the deck was already correct before this. */

/* Where the hero's window sits on the card: it is roughly square and a card is not, so only
   about two-fifths of the height can show. Centred, that lands on the rules text and cuts the
   art off; this is where the art and the name are. */
const FOCUS = 0.34

/* The last named deck this tab drew: a revisit shows it by name until the fresh read lands. */
let lastNamedDeck: DeckCard[] = []
/** The deck's full entry plays on the first visit to Home of a sitting; later visits, and a reload, fade in at rest. */
const DECK_KEY = 'banchi.session.homeDeck'
function deckPlayed(): boolean {
  try {
    return sessionStorage.getItem(DECK_KEY) === '1'
  } catch {
    return false
  }
}
function markDeckPlayed(): void {
  try {
    sessionStorage.setItem(DECK_KEY, '1')
  } catch {
    /* storage unavailable: the deck just plays again */
  }
}

/** The box made last: by `bid`, which is never handed out again, and by number only where neither
 *  has one. A box NUMBER is the lowest free one, so a newer box can carry a lower number. */
function madeLast(boxes: readonly BoxRecord[]): BoxRecord | null {
  return boxes.reduce<BoxRecord | null>((newest, one) => {
    if (newest === null) return one
    const by = (one.bid ?? -1) - (newest.bid ?? -1)
    return by > 0 || (by === 0 && one.box > newest.box) ? one : newest
  }, null)
}

/** The newest box that holds cards, named under the hero. NO PHOTOGRAPH IS ASKED FOR FROM IT:
 *  a slot's occupant is unknown until the card read answers, and a card with no photograph
 *  has no file at its slot (D172), so the frames stay empty until the named cards arrive. */
function newestBox(boxes: BoxRecord[] | null): BoxRecord | null {
  return madeLast((boxes ?? []).filter((b) => b.next_index > 1 && b.cards > 0))
}

/* Second pass: the newest IDENTIFIED cards in the store, as the cards they are.
 *
 * IDENTIFIED, NOT MERELY CAPTURED, on the owner's ruling. Sorting by `captured_at` alone puts
 * whatever came off the rig last at the front — which, in the window between a feeder session
 * and its run, is a card with no name, no number and no finish, and the hero becomes a blank
 * frame on the product's own front page. (Measured on this store: 1,520 identified on hand and
 * 7 photographed but unnamed, so the case is real rather than theoretical.) A card the pipeline
 * has resolved always has something to say, so the deck waits for one. */
function deckFromCards(cards: Record<string, InventoryCard> | null): DeckCard[] {
  if (cards === null) return []
  const gone = new Set(['sold', 'retired', 'moved'])
  return Object.entries(cards)
    .filter(
      ([, card]) =>
        card.photo !== null &&
        card.captured_at !== null &&
        !gone.has(card.state) &&
        card.name !== null &&
        card.name !== '',
    )
    .sort((a, b) => String(b[1].captured_at).localeCompare(String(a[1].captured_at)))
    .flatMap(([key, card]): DeckCard[] => {
      /* BY NAME (D172): an inventory row carries the card's own `cid`, so the hero addresses
         the photograph rather than the slot it happens to sit in. A card whose name is no
         photograph's has none to draw, so it is not in a picture of photographs. */
      const photo = photoUrl(card.box, card.index, card, null, 480)
      return photo === null ? [] : [{ key, box: card.box, index: card.index, photo, card }]
    })
    .slice(0, DECK_DEPTH)
}

function greeting(): string {
  const hour = new Date().getHours()
  if (hour < 5) return 'Still Up'
  if (hour < 12) return 'Good Morning'
  if (hour < 18) return 'Good Afternoon'
  return 'Good Evening'
}

/** A BOX IS SHOWN BY ITS NAME, EVERYWHERE (the owner's ruling, 2026-09-23) — never a bare
 *  number standing for the drawer. `boxTitle` is `store/numbers.py:box_title` mirrored: the
 *  owner's own default for a box nobody has named yet ("it can default to count+1 Box as a
 *  default name"), so this is what the STORE will hand back once the backfill lands and never
 *  a second, different-looking guess drawn here in the meantime. */
function boxDisplayName(box: { readonly name: string | null; readonly box: number }): string {
  return boxTitle(box.name, box.box)
}

type Stage = {
  readonly path: string
  readonly icon: IconName
  readonly label: string
  readonly figure: string
  /** A figure that is a placeholder rather than a count draws quieter. */
  readonly quiet?: boolean
  readonly note: string
  readonly tone?: 'accent' | 'warn' | 'ok'
}

/** A clamped sentence keeps its whole text in its title. */
const titled = (el: HTMLElement | null) => {
  if (el) el.title = el.textContent ?? ''
}

/** The ranked sentence. Renders what `standing.ts` decided and judges nothing itself. */
function StandingLine({ standing: say, busy, onRetry }: { readonly standing: Standing | null; readonly busy: boolean; readonly onRetry: () => void }) {
  if (say === null) {
    /* The row's own element, so its box is the row's own rule. */
    return (
      <div className="home-standing home-standing-skel" role="status" aria-busy="true">
        <span className="bn-sr">Loading</span>
        <div className="home-standing-row" aria-hidden="true">
          <Skeleton className="home-standing-skel-bar" />
        </div>
      </div>
    )
  }
  const again = say.retry ? (
    <Button size="sm" icon="refresh" className="home-standing-retry" busy={busy} disabled={busy} aria-busy={busy ? 'true' : undefined} onClick={onRetry}>
      Try Again
    </Button>
  ) : null
  /* THE "BEHIND THAT" LINE NEVER REPEATS A SPINE FIGURE. `standing.ts` hands over plain sentences only,
     so this is a supplementary line, never a second copy of a number 24px below. */
  const behind =
    say.behind.length === 0 && say.problem === null ? null : (
      <p className="home-standing-behind" ref={(el) => titled(el)}>
        {say.behind.map((label, i) => {
          const way = behindWay(label)
          return way === null ? (
            <span key={i} className="home-standing-behind-lab" data-unread={isUnreadNote(label) ? 'true' : undefined}>
              {label}
            </span>
          ) : (
            <LineLink key={i} className="home-standing-behind-lab" href={way}>
              {label}
            </LineLink>
          )
        })}
      </p>
    )
  /* A row that cannot be pressed is PROSE, not a control: it drops the surface, the ring and
     the shadow, so the shape says whether there is work before the colour or the words do. */
  const body = (
    <>
      <span className="home-standing-rule" />
      {say.icon === null ? null : (
        <span className={`home-standing-ic${say.running ? ' home-standing-ic-live' : ''}`}>
          <Icon name={say.icon} size={17} />
        </span>
      )}
      <span className="home-standing-say" ref={(el) => titled(el)}>
        <span className="home-standing-lead">{say.lead}</span>
        {say.say.map((part, i) =>
          part.em ? (
            <strong key={i}>{part.text}</strong>
          ) : (
            <span key={i}>{part.text}</span>
          ),
        )}
      </span>
      {say.href === null ? null : (
        <span className="home-standing-go" aria-label="Go to it">
          {/* The shortcut chip is a hint, not the label. This span is decoration — a kbd
              chip and an arrow, nothing a sighted reader reads as words — so `aria-label`
              names the AFFORDANCE directly rather than parking a phrase in the reading order
              for content that has no textual reading order of its own. It replaces this
              span's own contribution to the row's accessible name (an ancestor's
              name-from-content computation reads a labelled descendant's `aria-label` in
              place of its subtree text), so a screen reader hears "go to it" once, appended
              to the row's sentence, instead of the raw shortcut string. `Kbd` still carries
              its own `aria-hidden`, matching every other kbd chip in the app; redundant
              under this label, kept for consistency. */}
          {say.kbd === null ? null : <Kbd>{say.kbd}</Kbd>}
          <Icon name="chevronRight" size={16} />
        </span>
      )}
    </>
  )
  return (
    <div className="home-standing" data-tone={say.tone}>
      {say.href === null ? (
        <div className="home-standing-row" data-press="no">
          {body}
          {again}
        </div>
      ) : (
        <a className="home-standing-row" href={say.href}>
          {body}
        </a>
      )}
      {/* A row that is a link holds no button, so its press sits beside the line that says what was not read. */}
      {say.href === null || again === null ? (
        behind
      ) : (
        <div className="home-standing-unread">
          {behind}
          {again}
        </div>
      )}
      {/* The server's own words, verbatim. Never paraphrased and never swallowed. */}
      {say.problem === null ? null : (
        <p className="home-standing-problem">
          <Icon name="alert" size={13} /> <span className="bn-mono">{say.problem}</span>
        </p>
      )}
    </div>
  )
}

/** The library, and how it was made. Achromatic but for the pace ramp — see `storeHistory.ts`
 *  for why width is minutes and height is cards an hour. */
/** The foot's loading frame, drawn in the foot's own elements so each takes its box from its own
 *  rule. A line is a skeleton bar over a TRANSPARENT sentence in the loaded sentence's own grammar,
 *  so it wraps where the loaded one wraps. The ribbon holds `.home-ribbon`'s height. No pixel is
 *  written here. With `sum` it is the whole foot. Without, it is the history a foot that has its
 *  sum is still waiting on. */
const HOLD_SUM = '0,000 photographed over 00 sittings since 00 Mmm - 00 boxes: 0,000 on hand, 0,000 sold'
const HOLD_LAST = '00 Mmm — 000 cards into Box 00 in 00 minutes. 000 an hour.'
function HistoryFootFrame({ sum = false, ribbon = false, last = false }: { readonly sum?: boolean; readonly ribbon?: boolean; readonly last?: boolean }) {
  const line = (className: string, text: string) => (
    <p className={className} aria-hidden="true">
      <SkeletonText>{text}</SkeletonText>
    </p>
  )
  const body = (
    <>
      {sum ? line('home-foot-sum', HOLD_SUM) : null}
      {ribbon ? <Skeleton className="home-ribbon" /> : null}
      {last ? line('home-foot-last', HOLD_LAST) : null}
    </>
  )
  return sum ? <div className="home-foot">{body}</div> : body
}

function HistoryFoot({
  status,
  boxes,
  boxNames,
  sold,
  shelf,
  live,
  loading,
}: {
  readonly status: ServerStatus | null
  readonly boxes: number | null
  readonly boxNames: ReadonlyMap<number, string | null>
  readonly sold: number | null
  readonly shelf: Record<string, CaptureStamp> | null
  /** Which reads are still out. A read that failed is not loading: it draws what it drew before the frame existed. */
  readonly loading: { readonly status: boolean; readonly boxes: boolean; readonly history: boolean }
  readonly live: boolean
}) {
  const plot: Ribbon | null = useMemo(() => ribbon(sittings(shelf)), [shelf])
  /* THE SENTENCE IS DRAWN ONCE, WHEN EVERY READ IT NEEDS HAS LANDED. Clause by clause it reflowed: a
     clause that wrapped a line moved the link after it. Until then the frame stands, in its final shape. */
  if (status === null || loading.boxes || loading.history) return loading.status || loading.boxes || loading.history ? <HistoryFootFrame sum ribbon last /> : <div className="home-foot" />
  const realTotal = photographed(status)
  if (realTotal === 0) {
    return (
      <div className="home-foot">
        <p className="home-foot-sum home-foot-quiet">No cards yet. The library starts with the first box.</p>
      </div>
    )
  }
  /* ON HAND, from `states` alone. Not `Σ boxes[].on_hand`, whose nullable member is null
     exactly when a box could not be counted — a sum with a null in it is not a sum, and the
     fallback this replaced (`cards - sold - retired - moved` per box) invented a figure in
     precisely the case where the server had refused to give one. And not `states.identified`
     either: a card photographed and not yet identified is still on the shelf. */
  const retired = status.states.retired ?? 0
  const onHand = realTotal - (status.states.sold ?? 0) - retired

  const since = plot?.from ? dayMonth(plot.from) : null
  const newest = plot?.blocks[plot.blocks.length - 1]?.sitting ?? null
  return (
    <div className="home-foot">
      <p className="home-foot-sum" ref={(el) => titled(el)}>
        <b>{realTotal.toLocaleString()}</b> photographed
        {plot === null ? null : (
          <>
            {' over '}
            <b>{plot.blocks.length + (plot.plinth?.sittings ?? 0)}</b>
            {plot.blocks.length + (plot.plinth?.sittings ?? 0) === 1 ? ' sitting' : ' sittings'}
            {since === null ? null : ` since ${since}`}
          </>
        )}
        <i aria-hidden="true" />
        {/* `on_hand` is nullable BECAUSE a box could not be counted. A sum with a null in it is
            not a sum, so the clause degrades and the sentence does not. */}
        {boxes === null ? null : <><b>{boxes}</b> {boxes === 1 ? 'box' : 'boxes'}: </>}
        <b>{onHand.toLocaleString()}</b> on hand
        {sold === null ? null : sold === 0 ? null : (
          <>
            {', '}
            {/* THIS STORE'S OWN COUNT, NOT SALES' (UX-019): Sales totals the order ledger,
                this totals the sold cards of the boxes that stand, and the two are
                different universes on purpose — the link is the way to the one that reasons
                about money. Also Home's one link into the loop's last stage (UX-032). It stands
                behind the boxes' count, because a deleted box's sales leave this figure. */}
            <a className="home-foot-sold" href="#/revenue">
              <b>{sold.toLocaleString()}</b> sold
            </a>
          </>
        )}
      </p>
      {plot === null ? (loading.history ? <HistoryFootFrame ribbon last /> : null) : <Ribbon plot={plot} live={live} />}
      {newest === null ? null : (
        <p className="home-foot-last" ref={(el) => titled(el)}>
          <b>{dayMonth(newest.from)}</b>
          {' — '}
          <b>{newest.cards.toLocaleString()}</b> {newest.cards === 1 ? 'card' : 'cards'}
          {newest.box === null ? null : <> into {boxDisplayName({ box: newest.box, name: boxNames.get(newest.box) ?? null })}</>}
          {newest.rate === null ? '.' : (
            <>
              {' in '}
              <b>{newest.minutes < 2 ? `${Math.round(newest.minutes * 60)} seconds` : `${Math.round(newest.minutes)} minutes`}</b>
              {'. '}
              <em>{Math.round(newest.rate).toLocaleString()} an hour.</em>
            </>
          )}
        </p>
      )}
    </div>
  )
}

/** The drawing itself. Every number in it comes from `storeHistory.ribbon`. */
function Ribbon({ plot, live }: { readonly plot: Ribbon; readonly live: boolean }) {
  return (
    <svg
      className="home-ribbon"
      viewBox="0 0 620 56"
      preserveAspectRatio="none"
      role="img"
      aria-label={`${plot.blocks.length} sittings. Each block is as wide as the minutes it took and as tall as the cards an hour it ran at, the fastest sitting full height and the rest scaled to it. Below the rule, a tick a sitting on the real calendar.`}
    >
      <line className="home-ribbon-ceil" x1="0" y1="0.5" x2="620" y2="0.5" />
      <g className="home-ribbon-blocks">
        {plot.blocks.map((b, i) =>
          b.durationless || b.w <= 0 ? null : (
            <rect
              key={b.key}
              className={b.newest && live ? 'home-ribbon-blk home-ribbon-blk-live' : 'home-ribbon-blk'}
              style={{ '--n': i, '--pace': Math.round(b.pace * 100) } as CSSProperties}
              x={b.x}
              y={b.y}
              width={b.w}
              height={b.h}
              rx={1}
            >
              <title>{`${b.sitting.cards} cards, ${Math.round(b.sitting.minutes)} min`}</title>
            </rect>
          ),
        )}
      </g>
      <line className="home-ribbon-axis" x1="0" y1="40.5" x2="620" y2="40.5" />
      <g>
        {plot.ticks.map((t) => (
          <rect
            key={t.key}
            className={t.newest ? 'home-ribbon-tick home-ribbon-tick-now' : 'home-ribbon-tick'}
            x={t.x}
            y={44}
            width={t.newest ? 2.5 : 2}
            height={8}
            rx={1}
          />
        ))}
      </g>
    </svg>
  )
}

/** The cards a run holds, as the wire says: of a joined run the figure its own page says (`cardsRead`), else the
 *  selection that ran (`scope.cards`, null for a whole box). Null where the run has neither (a whole box not yet
 *  joined), so the row says nothing rather than a guess. */
function runCards(run: RunSummary): number | null {
  const n = (run.counts.cards_in === undefined ? undefined : cardsRead(run)) ?? run.scope?.cards ?? run.photographed
  return typeof n === 'number' ? n : null
}

/** What the standing line may rank on. A read whose last ask failed is no reading, though the panels keep what it drew.
 *  While a match holds the next ask back (`held`), that failure is not the last word: the read is still to be made. */
function ranked<T>(read: Loaded<T>, held = false): Loaded<T> {
  if (read.state === 'loading' || read.failure === null) return read
  const { failure, busy, retry, put } = read
  return held ? { state: 'loading', failure: null, busy, retry, put } : { state: 'failed', failure, busy, retry, put }
}

/** The read failed and something answered it, so it is said as unread and never as silence. */
function answeredNo<T>(read: Loaded<T>): boolean {
  return read.state === 'failed' && read.failure.status !== 0
}

/** The read failed and nothing will ask again by itself. */
function needsPress<T>(read: Loaded<T>): boolean {
  return read.state === 'failed' && !readsAgainByItself(read.failure)
}

export function Home() {
  const [restDeck] = useState(deckPlayed)
  useEffect(markDeckPlayed, [])
  /* THE MOUNT MAY TAKE THE SHELL'S LAST `/status`; a later read asks again, or a finished run keeps its old counts. */
  const statusRead = useRef(false)
  const status = useLoad<ServerStatus>(() => {
    const again = statusRead.current
    statusRead.current = true
    return again ? getStatus() : getRecentStatus()
  })
  const boxes = useLoad<BoxRecord[]>(async () => (await getBoxes()).boxes)
  /* BOXES LIST MOST RECENT FIRST (the owner's ruling, 2026-09-23), off the SAME store
     `BoxBrowse`'s own rail sorts by (D142): the box this browser last reached for, then the
     box holding the most cards, then the number — read once on mount, the way that screen
     reads it, since this panel is a summary and never the place a pick gets recorded. */
  const [recency] = useState<ReadonlyMap<number, string>>(() => storedBoxRecency())
  /* A NAME FOR A BOX NUMBER THIS SCREEN DID NOT ALREADY HAVE ONE FOR — the hero's card-based
     pass (`deckFromCards`) can front a card from a DIFFERENT box than `deckFromBoxes`'s own
     "newest box", so its fallback needs a lookup rather than `deckBox`'s own record. */
  const boxNameByNumber = useMemo(
    () => new Map(boxes.state === 'ready' ? boxes.value.map((b) => [b.box, b.name] as const) : []),
    [boxes],
  )
  const orderedBoxes = useMemo(() => {
    if (boxes.state !== 'ready') return []
    return [...boxes.value].sort((a, b) => {
      const ra = recency.get(a.box) ?? ''
      const rb = recency.get(b.box) ?? ''
      if (ra !== rb) return ra > rb ? -1 : 1
      const ha = a.on_hand ?? a.cards - a.sold - a.retired - a.moved
      const hb = b.on_hand ?? b.cards - b.sold - b.retired - b.moved
      if (ha !== hb) return hb - ha
      return a.box - b.box
    })
  }, [boxes, recency])
  const runs = useLoad<RunSummary[]>(getRuns)
  const orders = useLoad<OrdersPayload>(getOrders)
  /* THE TWO WHOLE-STORE READS START AFTER FIRST PAINT: once the cheap reads that draw the tiles have
     answered. They feed one figure and the standing line, and the standing line is held until they
     answer anyway (`settled`), so waiting changes nothing on screen and keeps four slots for the rest. */
  const tilesRead = [status, boxes, orders, runs].every((r) => r.state !== 'loading')
  const runRows = runs.state === 'ready' ? runs.value : null
  /* THE COUNTS WAIT FOR A MATCH, the one this list still owes included, because a match changes them. So each is
     read once, and the list is known to owe one before either read can start. A list whose last read failed owes
     none: nothing asks from it until a read lands, so it must not hold the counts. */
  const [askedOut, setAskedOut] = useState(matchesOut)
  const matching = askedOut > 0 || (runRows !== null && runs.failure === null && waitingForMatch(runRows).length > 0)
  const pricing = useLoad<PricingWorklist>(() => getPricingWorklist(), tilesRead && !matching)
  const book = useLoad(async () => (await getPricingCorpus()).corpus, tilesRead && !matching)
  /* A VISIT TO HOME RUNS A DUE LIVE CHECK (the owner's Q3 ruling): a send whose wait ended
     while the app was closed is checked here, by itself. */
  const liveCheck = useLiveCheck()
  const savedSince = useSavedSince()
  /* AND A VISIT TO HOME MATCHES A FINISHED READING (the owner's Q4 ruling, on Q3's two halves):
     a run whose reading ended while the app was closed is matched here, by itself. */
  const readRunsAgain = runs.retry
  const { retry: readStatusAgain } = status
  const { retry: readWorklistAgain } = pricing
  const { retry: readBookAgain } = book
  /* ANY SCREEN'S MATCH ENDING READS HOME AGAIN, one asked before this mount included. The count and the reads
     change in one commit, so a held read starts once. Subscribed before the ask below, so it hears it. */
  useLayoutEffect(
    () =>
      onMatches((out) => {
        setAskedOut(out)
        if (out > 0) return
        readRunsAgain()
        readStatusAgain()
        readWorklistAgain()
        readBookAgain()
      }),
    [readRunsAgain, readStatusAgain, readWorklistAgain, readBookAgain],
  )
  useLayoutEffect(() => {
    if (runRows !== null) void matchWaiting(runRows)
  }, [runRows])
  /* A WRITE PRESSED ON A TOAST WHILE HOME IS OPEN reads the runs again. A saved sign-in is one: a run that the sign-in
     stopped then waits for its match, and the new list is what asks for it, as a visit does. */
  useRereadOnWrite(async () => readRunsAgain())
  /* A RUNNING RUN IS WATCHED, so one that finishes while Home is open stops saying it is running, and so is a
     match that is out, which may be long: a run matched meanwhile stops saying it is matching. A read that fails
     keeps the last list, and the poll asks again. */
  const liveRuns = runRows === null ? 0 : runRows.filter((run) => run.live).length
  usePoll({ enabled: liveRuns > 0 || askedOut > 0, fn: getRuns, onData: runs.put, liveMs: LIVE_RUNS_MS, idleMs: LIVE_RUNS_MS })
  /* The hero's own newest-captured cards, off a lean top-K route rather than the whole card
     map (D192, item 2) — on its own load so no panel above waits on it, and `deckFromCards`
     below applies exactly the same filter/sort/slice it always has over the smaller result. */
  const shelf = useLoad<Record<string, InventoryCard>>(async () => (await getRecentCards(DECK_DEPTH)).cards)
  /* THE HISTORY RIBBON NEEDS EVERY CARD'S `captured_at`, which the deck's three cards cannot
     give: three cards are one sitting, one block. Its own lean read, its own load. */
  const history = useLoad<Record<string, CaptureStamp>>(async () => (await getCaptureHistory()).cards)
  const reads = [status, boxes, runs, orders, pricing, book, shelf, history]
  const latestReads = useRef(reads)
  latestReads.current = reads
  /* Every failed read runs again by itself when the server is back. */
  const retryFailed = useReadAgainWhenServerBack(
    reads.map((read) => ({ failure: read.failure, out: read.state === 'loading' || read.busy, retry: read.retry })),
  )
  /* A RESTART CAN CUT OFF ANY READ, and a run's match (`autoMatch.ts`), so an open Home reads everything again. */
  useEffect(
    () =>
      onServerBoot(() => {
        for (const read of latestReads.current) read.retry()
      }),
    [],
  )
  /* A RUN THAT ENDED MOVED THE COUNTS, so they are read again. */
  const wasLive = useRef(0)
  useLayoutEffect(() => {
    if (liveRuns < wasLive.current) {
      readStatusAgain()
      readWorklistAgain()
      readBookAgain()
    }
    wasLive.current = liveRuns
  }, [liveRuns, readStatusAgain, readWorklistAgain, readBookAgain])
  const fromCards = deckFromCards(shelf.state === 'ready' ? shelf.value : null)
  const deck = fromCards.length > 0 ? (lastNamedDeck = fromCards) : lastNamedDeck
  const deckBox = newestBox(boxes.state === 'ready' ? boxes.value : null)
  const front = deck[0]
  const frontCard = front?.card ?? null
  /* THE HERO'S READING COMES OFF THE SHARED MACHINE NOW (D125, `cardCrop.ts`). It was written
     here first, as one fetch for one card, and the policy around it — serial, cached, a refusal
     remembered, a failure not — was written a second time on `#/pricing` and then wanted by three
     more screens. The behaviour here is unchanged except that the cache is the app's: a hero
     answered on this screen is already answered when the box walk reaches that card. */
  const crop = useCardCrop(front === undefined ? null : { box: front.box, index: front.index })
  /* The crop draws the front photograph wider than its frame, so its file is sized by both. */
  const [heroFrame, setHeroFrame] = useState<Element | null>(null)
  const heroWidth = usePhotoWidth(heroFrame, cropZoom(crop))
  const heroPhoto =
    front === undefined || heroWidth === null
      ? undefined
      : (photoUrl(front.box, front.index, front.card, null, heroWidth) ?? undefined)

  const boxCount = boxes.state === 'ready' ? boxes.value.length : null
  const sold = boxes.state === 'ready' ? boxes.value.reduce((n, b) => n + b.sold, 0) : null
  /* The card counts the Review tile draws. None while they are read, a second time too, and none after a read that
     failed, so an old figure never stands without a word. */
  const statusNow = ranked(status)
  const statusReading = status.state === 'loading' || status.busy
  const cardCounts = !statusReading && statusNow.state === 'ready' ? statusNow.value : null
  const review = cardCounts === null ? null : cardCounts.queues.review
  const parked = cardCounts === null ? null : cardCounts.queues.parked
  /* The tile's headline is #/review's own headline: `review + parked`, the same total
     `ReviewQueue.tsx`'s `total = everyone.length + done` reaches in steady state, where
     `apply_run` (`store/queues.py`) keeps a position out of both files at once. The transient
     overlap `oneCardPerPosition` guards against is not observable from `/status` alone and is
     not worth a second `/queues` fetch here just to dedupe a state that is already rare —
     a named, accepted imprecision rather than a silent mismatch. */
  const reviewTotal = review === null || parked === null ? null : review + parked
  /* With no box holding a card, the newest empty one still names the tile. */
  const lastBox = boxes.state === 'ready' ? (newestBox(boxes.value) ?? madeLast(boxes.value) ?? undefined) : undefined
  /* CARDS PHOTOGRAPHED AND NEVER SENT TO A RUN — `standing.ts`'s own branch 6 reads the same
     `states.captured`. Runs folded into Review (the owner's ruling, 2026-09-24): the spine no
     longer gives Runs its own tile, so the Review tile surfaces this the moment its own queue
     is empty, which is the one case a missing Runs tile would otherwise hide. */
  const captured = cardCounts === null ? null : (cardCounts.states.captured ?? 0)

  /* Orders: the figure is open orders; the note is the PULL BACKLOG the Orders screen itself
     draws as "N of M pulled" — `openCopiesOwed` (per line not stood down) over the ledger's open rows. What no box
     holds is a different fact and is named as such: `standing.ts`'s own count (`missingCopies`, D121). */
  const openRows = orders.state === 'ready' ? orders.value.orders.filter((o) => o.open) : null
  const openOrders = openRows === null ? null : openRows.length
  const toPull = openRows === null ? null : openCopiesOwed(openRows)
  const unfindable =
    orders.state === 'ready' ? missingCopies(orders.value.orders, orders.value.resolution.orders).copies : 0
  /* Pricing: the runs the worklist says still owe an answer — `owes` is emit's own reason. A match that is out
     changes that count and holds the read, and a second read still draws the old answer while it is out, so there is
     none to draw until they end. */
  const recounting = matching || pricing.busy || book.busy
  const runsToPrice = !recounting && pricing.state === 'ready' ? runsOwingPrice(pricing.value.roster) : null
  /* And the copies ready to send, by the bar's own rule (R4): never an unpriced or held copy. */
  const counts = pricing.state === 'ready' && book.state === 'ready' ? sendCounts(pricing.value, book.value) : null
  const readyCopies = counts === null ? null : counts.ready
  const waitingCopies = counts === null ? 0 : counts.waiting

  /* THE STANDING LINE. The policy is `standing.ts`; this only hands it the readings and
     keeps the three non-values apart, which is the whole of what that module needs to obey
     its null invariant. */
  /* DRAWN ONCE, WHEN EVERY READ IT RANKS ON HAS ANSWERED (D313). Ranked read by read, the sentence was
     re-drawn each time one landed, and its words moved. Until then the frame stands. */
  /* A MATCH HOLDS THE TWO COUNT READS, so the line does not wait for them then, and once drawn it stays drawn
     while they are read: it says what is out instead. */
  const counting = pricing.state === 'loading' || book.state === 'loading'
  const drawn = useRef(false)
  const settled = [status, orders, runs].every((r) => r.state !== 'loading') && (!counting || matching || drawn.current)
  /* A failed read being tried again keeps its own sentence and its press, so it is not one of these. */
  const rereading = counting || [status, runs, pricing, book].some((r) => r.busy && r.failure === null)
  const pricingNow = ranked(pricing, matching)
  const runsNow = ranked(runs)
  const bookNow = ranked(book, matching)
  const say = !settled ? null : standing({
    matching,
    rereading,
    statusRereading: status.busy && status.failure === null,
    status: statusNow.state === 'ready' ? statusNow.value : null,
    statusFailed: statusNow.state === 'failed',
    orders: orders.state === 'ready' ? orders.value : null,
    ordersFailed: orders.state === 'failed',
    pricing: pricingNow.state === 'ready' ? pricingNow.value : null,
    pricingFailed: pricingNow.state === 'failed',
    runs: runsNow.state === 'ready' ? runsNow.value : null,
    runsFailed: runsNow.state === 'failed',
    unconfirmed: liveCheck.status?.unconfirmed.copies ?? null,
    signIn:
      liveCheck.failure === null || savedSince(liveCheck.failure) || !needsSignIn(liveCheck.failure.code)
        ? null
        : isSignInExpired(liveCheck.failure.code)
          ? 'expired'
          : 'missing',
    book: bookNow.state === 'ready' ? bookNow.value : null,
    bookFailed: bookNow.state === 'failed',
    answered: {
      status: answeredNo(statusNow),
      orders: answeredNo(orders),
      pricing: answeredNo(pricingNow),
      runs: answeredNo(runsNow),
      book: answeredNo(bookNow),
    },
    press: {
      status: needsPress(statusNow),
      orders: needsPress(orders),
      pricing: needsPress(pricingNow),
      runs: needsPress(runsNow),
      book: needsPress(bookNow),
    },
    /* A failed re-read keeps the list drawn, so no panel offers it. A failed first read has the panel's press. */
    runsPanelOffers: runs.state === 'failed',
    failedWhy: standingReason([statusNow, orders, pricingNow, runsNow, bookNow]),
  })
  if (say !== null) drawn.current = true
  const retrying = reads.some((read) => read.failure !== null && read.busy)

  /* Shipping: the export the hub last read, if one is in hand. */
  const batch = hubState().batch

  const stages: Stage[] = [
    {
      path: '/capture',
      icon: 'camera',
      label: 'Capture',
      /* THE NEWEST BOX, RELABELLED TO SAY SO (the owner's D142 ruling): this tile never claimed
         to be the box the operator is capturing INTO right now, only the newest one holding
         cards — the figure is that box's own card count, matching every other tile's numeral,
         and the note names it BY NAME (never a number — the owner's box-numbers ruling,
         2026-09-23). */
      figure: boxes.state === 'ready' ? (lastBox ? String(lastBox.cards) : '0') : '—',
      note: lastBox
        ? `newest: ${boxDisplayName(lastBox)}`
        : boxes.state === 'loading'
          ? 'reading…'
          : boxes.state === 'failed'
            ? 'boxes not read'
            : 'no boxes yet',
    },
    {
      /* REVIEW CARRIES THE IDENTIFY BACKLOG TOO (Runs folded into Review, the owner's ruling,
         2026-09-24): once the review queue itself is answered, this tile falls back to the
         count of cards photographed and never sent to a run — exactly what the removed Runs
         tile used to show, so that backlog is never invisible for want of its own tile. */
      path: '/review',
      icon: 'inbox',
      label: 'Review',
      figure:
        reviewTotal !== null && reviewTotal > 0
          ? String(reviewTotal)
          : captured !== null && captured > 0
            ? String(captured)
            : reviewTotal === null
              ? '—'
              : '0',
      note:
        reviewTotal !== null && reviewTotal > 0
          ? parked !== null && parked > 0
            ? `${review} waiting, ${parked} parked`
            : 'waiting'
          : captured !== null && captured > 0
            ? `${count(captured, 'card')} to identify`
            : reviewTotal === 0
              ? 'nothing waiting'
              : statusReading
                ? 'reading the count…'
                : statusNow.state === 'failed'
                  ? 'status not read'
                  : '',
      tone:
        (reviewTotal !== null && reviewTotal > 0) || (captured !== null && captured > 0)
          ? 'warn'
          : reviewTotal === 0
            ? 'ok'
            : undefined,
    },
    {
      path: '/pricing',
      icon: 'tag',
      label: 'Pricing',
      /* THE HEADLINE IS THE COUNT THE NOTE LEADS WITH (B10): with no run owing a price the note
         names the ready copies, so the figure is that count. */
      figure:
        runsToPrice === null
          ? '—'
          : runsToPrice === 0 && readyCopies !== null && readyCopies > 0
            ? readyCopies.toLocaleString()
            : runsToPrice === 0 && waitingCopies > 0
              ? waitingCopies.toLocaleString()
              : String(runsToPrice),
      note: matching
        ? 'matching cards…'
        : runsToPrice === null
          ? pricing.state === 'failed'
            ? 'worklist not read'
            : 'reading the worklist…'
          : pricingTileNote(runsToPrice, readyCopies, waitingCopies),
      tone: runsToPrice ? 'warn' : runsToPrice === 0 ? 'ok' : undefined,
    },
    {
      path: '/orders',
      icon: 'cart',
      label: 'Orders',
      figure: openOrders === null ? '—' : String(openOrders),
      note:
        openOrders === null
          ? orders.state === 'failed'
            ? 'ledger not read'
            : 'reading the ledger…'
          : openOrders === 0
            ? 'no open orders'
            : toPull
              ? `${toPull} owed${unfindable ? `, ${unfindable} unfilled` : ''}`
              : `every copy pulled${unfindable ? `, ${unfindable} unfilled` : ''}`,
      tone: toPull ? 'warn' : openOrders === 0 ? 'ok' : undefined,
    },
    {
      path: '/shipping',
      icon: 'truck',
      label: 'Shipping',
      figure: batch ? String(batch.shipments) : '—',
      quiet: !batch,
      note: batch ? `${batch.name}: ${batch.shipments} ${batch.shipments === 1 ? 'shipment' : 'shipments'} in lanes` : 'None',
    },
  ]

  const deckArt = (
    <div className="home-hero-art" data-rest={restDeck ? 'true' : undefined}>
      {front === undefined || deckBox === null ? (
            /* Nothing photographed yet: the frames alone, and no name. A deck that invents a
               card is the defect this replaced. */
            <div className="home-deck" aria-hidden="true" data-empty="true">
              {Array.from({ length: DECK_DEPTH }, (_, at) => (
                <div key={at} className={`home-deck-card home-deck-card-${DECK_DEPTH - at}`} />
              ))}
            </div>
          ) : (
            <a
              className="home-deck"
              href={`#/inventory?box=${frontCard?.box ?? deckBox.box}${frontCard?.cid ? `&card=${encodeURIComponent(frontCard.cid)}` : ''}`}
              aria-label={
                frontCard === null
                  ? `The last cards photographed into ${boxDisplayName(deckBox)}. Open the box on Inventory.`
                  : `${frontCard.name ?? 'The last card you photographed'}, ${
                      frontCard.place?.label ??
                      boxDisplayName({ box: frontCard.box, name: boxNameByNumber.get(frontCard.box) ?? null })
                    }. Open it on Inventory.`
              }
            >
              {deck
                .slice()
                .reverse()
                .map((one, at) => {
                  const depth = deck.length - at
                  return (
                    <div key={one.key} className={`home-deck-card home-deck-card-${depth}`}>
                      <span className="home-deck-frame" ref={depth === 1 ? setHeroFrame : undefined}>
                        <img
                          className="home-deck-photo bn-crop"
                          src={depth === 1 ? heroPhoto : one.photo}
                          alt=""
                          loading="lazy"
                          decoding="async"
                          data-cropped={depth === 1 && crop !== null ? 'true' : undefined}
                          style={depth === 1 ? cropStyle(crop, FOCUS) : undefined}
                          /* Undone, re-shot or reclaimed (D89): leave the frame, never a broken
                             image glyph. */
                          onError={(event) => {
                            event.currentTarget.style.visibility = 'hidden'
                          }}
                        />
                      </span>
                      {depth === 1 && one.card !== null ? (
                        <>
                          <div className="home-deck-name">{one.card.name ?? 'Not Identified Yet'}</div>
                          <div className="home-deck-meta">
                            {/* The card page's own finish rule, so the deck and the page never disagree. */}
                            {[one.card.number_display ?? one.card.number, ...finishWords(one.card)]
                              .filter((part): part is string => typeof part === 'string' && part !== '')
                              .map((part, at) => (
                                <span key={at}>{part}</span>
                              ))}
                          </div>
                        </>
                      ) : null}
                    </div>
                  )
                })}
              <div className="home-deck-address" aria-hidden="true">
                <Icon name="pin" size={14} />
                {frontCard?.place?.label != null ? (
                  // D218: found beyond the reader's own list — this badge draws
                  // `Position.label` raw, off a variable rather than a literal, so the count
                  // above never saw it. Same server string, same aria-hidden badge; the seam
                  // between its parts is CSS now (`.home-deck-card-no > span::before`).
                  <span className="home-deck-card-no">
                    {placeWordsOf(frontCard.place.label).map((part, at) => (
                      <span key={at} data-typed={at === 0 ? true : undefined}>
                        {part}
                      </span>
                    ))}
                  </span>
                ) : (
                  <span className="home-deck-card-no">{boxDisplayName(deckBox)}</span>
                )}
              </div>
            </a>
          )}
        </div>
  )

  return (
    <Page
      className="home"
      title={<>{greeting()}.</>}
      lede={<span className="bn-eyebrow">{weekdayDate(new Date())}</span>}
      actions={deckArt}
    >
      <div className="home-hero-body">
        <StandingLine standing={say} busy={retrying} onRetry={retryFailed} />
        <div className="home-actions">
          <Button
            variant="primary"
            size="lg"
            icon="camera"
            kbd=",C"
            onClick={() => (window.location.hash = '#/capture')}
          >
            {status.state === 'ready' && status.value.cards === 0 ? 'Photograph the first box' : 'Capture'}
          </Button>
        </div>
        <HistoryFoot status={status.state === 'ready' ? status.value : null} boxes={boxCount} boxNames={boxNameByNumber} sold={sold} shelf={history.state === 'ready' ? history.value : null} live={say?.running ?? false} loading={{ status: status.state === 'loading', boxes: boxes.state === 'loading', history: history.state === 'loading' }} />
      </div>

      <section className="home-spine bn-stagger" aria-label="The workflow">
        {stages.map((stage, i) => (
          <a
            key={stage.path}
            className={`home-stage ${stage.tone ? `home-stage-${stage.tone}` : ''}`}
            href={`#${stage.path}`}
            style={{ '--i': i + 2 } as CSSProperties}
          >
            <span className="home-stage-icon">
              <Icon name={stage.icon} size={18} />
            </span>
            <span className="home-stage-label">{stage.label}</span>
            <span className={`home-stage-figure${stage.quiet ? ' home-stage-figure-quiet' : ''}`}>{stage.figure}</span>
            <span className="home-stage-note" title={stage.note}>
              {stage.note}
            </span>
            {i < stages.length - 1 ? <Icon name="chevronRight" size={14} className="home-stage-arrow" /> : null}
          </a>
        ))}
      </section>

      <section className="home-grid2">
        <div className="bn-panel home-panel">
          <div className="bn-panel-head">
            <span className="bn-section-title">
              <Icon name="box" size={16} /> Boxes
            </span>
            <a className="home-more" href="#/inventory">
              Browse <Icon name="arrowRight" size={14} />
            </a>
          </div>
          <div className="home-boxes">
            {boxes.state === 'loading' ? (
              <Loading rows={4} shape="rows" className="home-skel-rows" />
            ) : boxes.state === 'failed' ? (
              <PanelUnread what="Boxes" failure={boxes.failure} busy={boxes.busy} onRetry={boxes.retry} />
            ) : boxes.value.length === 0 ? (
              <p className="home-empty">No boxes yet. Capture a card to make the first one.</p>
            ) : (
              orderedBoxes.map((box) => {
                const held = box.on_hand ?? box.cards - box.sold - box.retired - box.moved
                const pct = box.cards > 0 ? Math.round((held / box.cards) * 100) : 0
                const name = boxDisplayName(box)
                return (
                  <a key={box.box} className="home-box" href={`#/inventory?box=${box.box}`}>
                    {/* AN ICON, NEVER THE BOX'S NUMBER (the owner's ruling, 2026-09-23): the
                        number is an arbitrary internal index, not a fact worth a badge. */}
                    <span className="home-box-num" aria-hidden="true">
                      <Icon name="box" size={16} />
                    </span>
                    <span className="home-box-text">
                      <span className="home-box-name" title={name} data-typed>
                        {name}
                      </span>
                      <span className="home-box-meta">
                        <span>{held.toLocaleString()} on hand</span>
                        <span>{box.sold} sold</span>
                      </span>
                    </span>
                    <span className="home-box-bar" title={`${pct}% on hand`}>
                      <span style={{ width: `${pct}%` }} />
                    </span>
                  </a>
                )
              })
            )}
          </div>
        </div>

        <div className="bn-panel home-panel">
          <div className="bn-panel-head">
            <span className="bn-section-title">
              <Icon name="history" size={16} /> Runs
            </span>
            <a className="home-more" href="#/runs">
              All <Icon name="arrowRight" size={14} />
            </a>
          </div>
          <div className="home-runs">
            {runs.state === 'loading' ? (
              <Loading rows={4} shape="rows" className="home-skel-rows" />
            ) : runs.state === 'failed' ? (
              <PanelUnread what="Runs" failure={runs.failure} busy={runs.busy} onRetry={runs.retry} />
            ) : runs.value.length === 0 ? (
              <p className="home-empty">No runs yet. Identify cards from Review.</p>
            ) : (
              runs.value.slice(0, 6).map((run) => {
                // `runPlaceLabel` AND NOT A SECOND SPELLING OF IT (D145). This line
                // composed the label itself, so `Box 1 (deleted)` reached `#/runs` and `#/pricing`
                // and this panel went on drawing `Box 1` for a drawer that is not on the shelf —
                // which is `runScope.ts`'s own founding defect (D56), repeated one screen over.
                const boxLabel = runPlaceLabel(run) ?? 'Run'
                const cards = runCards(run)
                return (
                  /* The run's directory name rides a tooltip only (D196), as the Runs sheet's does:
                     the box label and the age already tell two runs apart. */
                  <a key={run.run} className="home-run" href={`#/runs?run=${encodeURIComponent(run.run)}`} title={run.run}>
                    <span className="home-run-text">
                      {/* D218: found beyond the reader's own list — `runScope.ts:boxLabel`
                          composes `Box N · Name` off a template literal, so the reader's
                          plain-string scan never saw it. That composer is shared and stays
                          untouched (same rule as `Position.label`); only the render splits it.
                          `title` cannot hold elements, so it gets the comma-joined form. */}
                      <span className="home-run-box" title={boxLabel.replace(/ · /g, ', ')}>
                        {boxLabel.split(' · ').map((part, at) => (
                          <span key={at}>{part}</span>
                        ))}
                      </span>
                      {/* DATE, CLOCK TIME AND THE CARDS READ, AND NOTHING ELSE (R3, D196). The number is
                          `runCards`: the run page's own count for a joined run. */}
                      <span className="home-run-meta">
                        {/* The spaces keep the three facts apart for a reader that skips the CSS seam. */}
                        <span>{absoluteDate(run.created_at ?? run.updated_at)}</span>{' '}
                        <span>{clockTime(run.created_at ?? run.updated_at)}</span>
                        {cards === null ? null : (
                          <>
                            {' '}
                            <span>{count(cards, 'card')}</span>
                          </>
                        )}
                      </span>
                    </span>
                    <span className="home-run-when">{whenLabel(run.created_at ?? run.updated_at)}</span>
                    <StagePill stage={stageOf(run)} />
                  </a>
                )
              })
            )}
          </div>
        </div>
      </section>
    </Page>
  )
}
