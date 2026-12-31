import type {
  StockMixPayload,
  AnswerResult,
  LiveMove,
  PriceChange,
  ConfirmResult,
  CorrectResult,
  CodeExportResult,
  CodeLedger,
  LotReceipt,
  LotResult,
  CodeScanResult,
  StandDownReason,
  StandDownResult,
  BoxRecord,
  BoxSummary,
  CardSummary,
  Finish,
  GameRegistry,
  GroupAnswerResult,
  Inventory,
  CaptureStamp,
  InventoryCard,
  InventoryFacetFilter,
  PhotoReclaimResult,
  Place,
  PlaceNeighbor,
  QueueSnapshot,
  MasterTakeOffAnswer,
  HeldTakeOff,
  OwedTakeOff,
  RetireReason,
  RetireResult,
  CatalogLookup,
  ReviewAnswer,
  CardAim,
  DividerMove,
  ClarifyFact,
  LeftCard,
  SaleResult,
  SearchResult,
  ServerStatus,
  BoxClaimResult,
  RemoveResult,
  MoveResult,
  MoveUndoResult,
  CaptureSitting,
  MoveCardsResult,
  SectionMoveBatchResult,
  SectionMoveBatchInput,
  SectionUndoResult,
  BoxDeleteResult,
  GraveyardPayload,
  BoxListingPlan,
  BoxPhotoPlan,
  ListingReleaseResult,
  CropPreview,
  CsvUpload,
  ExportFetched,
  ExportScope,
  MarkdownAnswer,
  MarkdownPublish,
  LiveCheckAnswer,
  SendAnswer,
  SendsStatus,
  UnreadableClaim,
  SendSummary,
  LiveExportFetched,
  MarkdownTable,
  MarkdownAsk,
  MarkdownSummary,
  RunDetail,
  PriceHistoryPayload,
  ProductHistoryPayload,
  RealizedPayload,
  PricingPayload,
  PricingCorpus,
  PricingClearable,
  PricingClearResult,
  PricingRestoreResult,
  KeptTick,
  PricingWorklist,
  RunSelection,
  MatchState,
  MatchSweep,
  MatchSweepDetail,
  RunSend,
  RunPreflight,
  RunStarted,
  RescueResult,
  RunStepResult,
  TcgSets,
  RunSummary,
  RefreshAnswer,
  IngestResult,
  OrderIngestOrder,
  OrderName,
  NamesResult,
  OrdersFetched,
  OrdersPreview,
  OrdersPayload,
  OrderPicksPayload,
  WalkPlan,
  PullResult,
  PullRefresh,
  PullTarget,
  SaleAim,
  ShippingBatch,
  ShippingForgotten,
  SlabDetail,
  SlabList,
  SlabReceipt,
  SlabRemoved,
  TrendsPayload,
  OrderFillReason,
  OrderFillResult,
  OrderLineKind,
  OrderLineKindResult,
  OrderCloseReason,
  OrderCloseResult,
  ReconcileBacklogResult,
  ValueTable,
  ValueCopy,
  SetsReport,
  SubmissionClaims,
  ClaimRelease,
  HoldingsRange,
  HoldingsValuePayload,
  PriceFacts,
  PriceMoversPayload,
  PricesRefreshState,
  SavedTrendsPayload,
  RunMatchAnswer,
  SessionSaved,
  SessionStatus,
} from './types'
import { holdUnload } from './useLeaveWarning'

/* The only module in this app that talks to the capture server.
 *
 * ONE OWNER, deliberately (capture-app spec section 4): the failure behaviour in section
 * 5.5 — a failed capture stops the run and says so, loudly — is one decision, and a
 * decision spread across four components is four decisions that drift. Every function here
 * fails the same way, with the same class, carrying the server's own words.
 *
 * THE MESSAGES ARE THE SERVER'S, VERBATIM. `server/capture_server.py:_fail` already obeys
 * docs/DESIGN.md's copy rule — what happened, and what to do next — and it does it holding
 * facts this side of the wire does not have ("box 3 has no card 18; the newest is 17").
 * Paraphrasing one into something friendlier deletes exactly the part the operator acts on.
 * The only strings this module writes itself are for failures the server never got to
 * report; there are two, and they are marked where they are thrown.
 *
 * NO AUTH, NO TLS, NO LOGIN SCREEN. Recorded in docs/specs/capture-server.md and restated
 * in the capture-app spec so it is not "fixed" here. CORS is answered server-side for any
 * origin with no credentials.
 *
 * NO CLIENT-SIDE TIMEOUT, and this one is worth being explicit about because adding one
 * looks like an obvious improvement. `Store.write()` waits up to 30 seconds for the file
 * lock, so a capture posted while `./banchi identify` holds it can legitimately take that
 * long and then answer `store_busy` — a true statement naming the process to wait for. Any
 * AbortController shorter than the server's own lock timeout converts that into
 * `unreachable`, which is a lie about the server being down, and it does so at the moment
 * the operator most needs a straight answer. If a timeout is ever added it belongs above
 * 30s, not below it.
 */

/* Vite substitutes both of these at build time. VITE_CAPTURE_SERVER is the operator's
 * explicit override — it exists so the Fulfiller's device can be pointed at this Mac by
 * address later, which is the one thing the capture-app spec leaves open (section 11).
 *
 * VITE_CAPTURE_DEFAULT is THIS CHECKOUT'S server, derived in `app/devPort.ts` from the same
 * slot as the Vite port and injected by `vite.config.ts` (D77). It replaced a hardcoded
 * `http://localhost:8000`, which was wrong in every tree but one: `store/files.py:home()`
 * gives each checkout its own inventory, so a shared port meant this UI could be answered by
 * another tree's server over another tree's store — in one direction driving the owner's real
 * inventory from a branch, in the other writing real capture photographs into a directory
 * that is deleted with the worktree.
 *
 * A bundle built without that define — a bare `tsc`, a test harness, an editor's type server,
 * a bundler that never read `vite.config.ts` — cannot know its tree's port: the browser cannot
 * hash a path. It used to guess `http://localhost:8000`, the primary checkout's LIVE server,
 * which is the guess that must never be made (D261, a copied tree never gets
 * the live port). It now has NO address. `about:invalid` opens no socket, so a photo or file
 * link built on it loads nothing, and `request` refuses by name before any fetch.
 *
 * THE HOST IS RESOLVED AT RUNTIME AND ONLY THE PORT IS BAKED, WHICH IS WHAT LETS THIS PAGE BE
 * OPENED FROM ANOTHER DEVICE. `VITE_CAPTURE_DEFAULT` is a whole URL and its host is
 * `localhost`, which is correct at the desk and catastrophic anywhere else: on a phone,
 * `localhost` IS THE PHONE, so every request goes to a server that is not there. The capture
 * server has bound every interface since it was written and was reachable the whole time —
 * the client was the half that could not be told.
 *
 * So the derived default is composed here from `location` plus the checkout's port. It keeps
 * every property the injected URL had — the port still comes from the same slot as the Vite
 * port, so a worktree's UI still cannot be answered by another tree's server — and adds the
 * one it lacked: it follows the address bar. Opened at `localhost` it resolves to
 * `localhost`; opened at `banchi.lan` it resolves to `banchi.lan`. Any hostname works,
 * with no rebuild and nothing to configure.
 *
 * This HONOURS the note above about VITE_CAPTURE_SERVER rather than overriding it. That knob
 * exists because the default could not follow the address bar; it still wins, and it is still
 * the answer for pointing a device at a DIFFERENT machine. What it is no longer needed for is
 * the ordinary case of reaching this one by its own name. */
const FALLBACK_BASE = 'about:invalid'
const derivedUrl: unknown = import.meta.env.VITE_CAPTURE_DEFAULT
const derivedPort: unknown = import.meta.env.VITE_CAPTURE_PORT

/* `typeof window` rather than a bundler flag, because the non-browser callers are real and
 * varied — `tsc`, the Playwright specs' module imports, an editor's type server — and none of
 * them can be enumerated reliably. Where there is no `location` there is no address bar to
 * follow, and the injected URL is the honest answer. */
const sameHostBase = (): string | null => {
  if (typeof window === 'undefined' || !window.location) return null
  const port = typeof derivedPort === 'number' ? derivedPort : Number(derivedPort)
  if (!Number.isInteger(port) || port < 1 || port > 65535) return null
  return `${window.location.protocol}//${window.location.hostname}:${port}`
}

const DEFAULT_BASE =
  sameHostBase() ??
  (typeof derivedUrl === 'string' && derivedUrl.trim() !== ''
    ? derivedUrl.trim().replace(/\/+$/, '')
    : FALLBACK_BASE)
const configured: unknown = import.meta.env.VITE_CAPTURE_SERVER

/* Trailing slashes stripped so `${base}/status` cannot become `//status`, which some
 * servers route and this one answers with `no_such_route` — a confusing failure to debug
 * for a stray character in a `.env` file nobody is looking at. */
const base =
  typeof configured === 'string' && configured.trim() !== ''
    ? configured.trim().replace(/\/+$/, '')
    : DEFAULT_BASE

/**
 * Whether this bundle is the published demo rather than a client for a real capture server.
 *
 * Set only by `make demo-static`, which builds with `VITE_DEMO=1`. Everywhere else
 * `vite.config.ts` defines `__BN_DEMO__` as the literal `false`, so this branch reads
 * `if (false)` in the source Rollup sees and goes away with the dynamic
 * `import('./demoServer')` inside it — an ordinary build carries no reference to it and no
 * `demoServer` chunk, which is the one worth caring about at 1.3 MB of recorded fixtures.
 * `src/demoFlag.d.ts` records the three forms of this flag that did NOT fold, and the one
 * orphan chunk that is still emitted.
 *
 * A BUILD-TIME CONSTANT AND NOT A RUNTIME FLAG, deliberately. A runtime switch would mean the
 * real app carries a code path that answers from a recording, one misconfiguration away from
 * showing the owner a frozen store while their real one sat behind it — and D43 exists
 * because a UI answering from the wrong store is this repo's most expensive class of bug.
 */
const DEMO = __BN_DEMO__

/* NOT EXPORTED, AND THAT IS LOAD-BEARING. Two other modules need this same flag —
 * `useCamera.ts` and `OrdersShipStage.tsx`, both driven by hardware or by a file a viewer
 * does not have — and each declares its own from `import.meta.env.VITE_DEMO` rather than
 * importing this one. An imported constant stays a live binding across the module boundary
 * and does not fold, so the guarded branch survives and its chunk is emitted: exporting this
 * put `demoCamera-*.js` into an ordinary production build, measured. Keep every guard
 * local. */

/* Resolved once, on first use. `demoRequest` is reached only through this, so the chunk is
 * fetched when the demo makes its first call and never in a build where DEMO is false. */
let demoModule: Promise<typeof import('./demoServer')> | null = null

/**
 * Every failure out of this module, without exception — a refusal the server named, a
 * network that did not answer, a body that did not parse. Components catch one type and
 * show `message`; anything that wants to branch reads `code`.
 */
export class ServerError extends Error {
  /** The server's own code (`box_invalid`, `store_busy`, `card_not_found`, …), or one this
   *  client invents when there is no server code to quote: `unreachable`, `origin_blocked`,
   *  `bad_response` and `no_server_address`, and the live read's `refresh_skipped`, `live_read_failed`,
   *  `live_read_slow` and `live_read_restarted`. Codes are stable strings and are worth branching on; messages are worth showing.
   *
   *  `origin_blocked` is the newest and the only one that is a CLAIM ABOUT THE SERVER rather
   *  than about this client: it is raised when a request was refused by the browser before it
   *  was sent, AND a plain read still answers — so the server is up and this page's address
   *  is what it will not accept. It was `unreachable` until 2026-09-06, which sent the
   *  operator to restart a server that was running. */
  readonly code: string

  /** The HTTP status, or 0 when no response arrived at all. Zero rather than a plausible
   *  502: an invented status would be indistinguishable from one the server sent, and this
   *  is the case where nothing was sent. */
  readonly status: number

  /** What a screen can act on beside the sentence, when the refusal carries any (round 7):
   *  a send's refused rows, so it can offer to send again with the live price named. */
  readonly data: unknown

  constructor(code: string, message: string, status: number, data?: unknown) {
    super(message)
    this.name = 'ServerError'
    this.code = code
    this.status = status
    this.data = data
  }
}

/** A refusal in the shape an owner-side screen draws it: the sentence it shows, and the code
 *  it prints small beneath — docs/DESIGN.md's human-label-large, machine-string-small rule. */
export type Failure = {
  code: string
  message: string
  /** Set when a screen says the failure in its own words (a write that got no answer, a refusal whose sentence names a
   *  store key): `message` is then its body, and this is its title (`failureParts`). */
  title?: string
  /** The server's own words, where a screen's words stand in their place (`message`, with or without `title`). Drawn
   *  behind "What the server said". */
  detail?: string
  /** Which of the kit's two shapes draws it (UX-041). `retry` may pass on a second press: the
   *  server was not reached, it failed inside, or it was busy. `refusal` is a "no" that the
   *  same press will get again. Optional, so a failure a screen builds by hand still types. */
  kind?: 'refusal' | 'retry'
  /** The HTTP status when a response arrived, so a tone can tell a server fault (>= 500) from a refusal. */
  status?: number
  /** What the refusal carries beside its sentence, when it carries any (round 7). */
  data?: unknown
}

/** The refusal codes a screen branches on instead of showing the server's sentence. `ALREADY_SOLD` on a sale means
 *  another device sold that copy; `SALE_BUILT_ON` on an undo means the order has moved on and the sale can no
 *  longer be reversed. Codes, never messages. */
export const ALREADY_SOLD = 'already_sold'
export const SALE_BUILT_ON = 'sale_built_on'
/** A pull refused because another client already pulled that copy (`_ledger_pull`). */
export const COPY_ALREADY_PULLED = 'copy_already_pulled'
/** A capture whose photograph is byte for byte one already stored (`do_capture`). Nothing was
 *  written, and the same frame can never save. */
export const PHOTO_ALREADY_STORED = 'photo_already_stored'
/** The move a refusal names as standing in the way, where the server says that move's undo still
 *  goes through: the aim for `undoMove`. Reads a thrown error or a `describeFailure` answer. */
export function moveInTheWay(refusal: unknown): CardAim | null {
  const data = (refusal as { readonly data?: unknown } | null | undefined)?.data
  return (data as { readonly undo_move?: CardAim } | null | undefined)?.undo_move ?? null
}
/** The card that left, which a move was refused over, where the server names it. Reads a thrown error. */
export function cardThatLeft(refusal: unknown): LeftCard | null {
  const data = (refusal as { readonly data?: unknown } | null | undefined)?.data
  return (data as { readonly left?: LeftCard } | null | undefined)?.left ?? null
}
/** The two codes that mean the saved TCGplayer sign-in has expired. */
export function isSignInExpired(code: string): boolean {
  return code === 'order_session_expired' || code === 'tcg_session_expired'
}

const NO_SIGN_IN_CODES: ReadonlySet<string> = new Set(['order_cookie_missing', 'order_cookie_malformed', 'tcg_cookie_missing', 'tcg_cookie_malformed'])

/** A refusal that a fresh TCGplayer sign-in fixes: the saved one has expired, or none usable is saved. A screen that
 *  says one of these draws the press (`SignIn.tsx` `SignInNotice`). */
export function needsSignIn(code: string): boolean {
  return isSignInExpired(code) || NO_SIGN_IN_CODES.has(code)
}
/** Did the server answer an undo with a refusal (a 4xx) rather than fail or time out? The same press can clear a
 *  network failure, a 5xx, or a busy store (a `retry` failure), so those keep the pull for another try. Any other
 *  refusal drops the pull from the screen's undo list, whatever its code. */
export function isFinalUndoRefusal(failure: Failure): boolean {
  return failure.kind === 'refusal' && failure.status !== undefined && failure.status >= 400 && failure.status < 500
}

/** The codes a second press can clear: nothing answered, or the store was mid-write. */
const RETRY_CODES: ReadonlySet<string> = new Set(['unreachable', 'bad_response', 'store_busy'])

/** ONE RULE FOR "THE SERVER BROKE": a 5xx. */
export const isServerFault = (status: number | undefined): boolean => status !== undefined && status >= 500

/** DID THE WRITE GET NO ANSWER (a 5xx, a lost connection, a body that did not parse)? Such a write may still have
 *  committed, because the server can fail after it writes. A 4xx is the server's "no": it wrote nothing. */
export function gotNoAnswer(err: unknown): boolean {
  return !(err instanceof ServerError && isRefusalStatus(err.status))
}

/** `gotNoAnswer`, read off a failure a screen already holds (`describeFailure` keeps the status). */
export function failureGotNoAnswer(failure: { readonly status?: number }): boolean {
  return !isRefusalStatus(failure.status)
}

const isRefusalStatus = (status: number | undefined): boolean => status !== undefined && status >= 400 && status < 500

/** The statuses a proxy replies with when it cannot reach the server. */
const GATEWAY_STATUSES: ReadonlySet<number> = new Set([502, 503, 504])

/** DID A READ GET NO ANSWER AT ALL: no connection, or a gateway in front of the server replied that it could not reach
 *  it. Every other reply is an answer, with or without an error body. Not `gotNoAnswer`, which asks whether a WRITE may
 *  have happened. */
export function serverDidNotAnswer(failure: { readonly status?: number; readonly code?: string }): boolean {
  return failure.status === 0 || (failure.code === 'http_error' && GATEWAY_STATUSES.has(failure.status ?? 0))
}

/** WHAT ANY WRITE THAT GOT NO ANSWER OWES (`gotNoAnswer`), IN ONE FORM: a title that says the store did not confirm the write, and a
 *  body that says what to look at or press. The server's own sentence ("Try again") would send the person to press a second time on a
 *  write that may already be done, and its raw text stays off the screen, save for a full disk or a damaged store (`unconfirmedSaid`).
 *  Every pair below is built here, and a screen only places it. */
export type Unconfirmed = { readonly title: string; readonly body: string; readonly whose?: string; readonly look?: string }

/** "The store did not confirm the <thing>", and then what to do about it. */
export function unconfirmedWrite(thing: string, body: string): Unconfirmed {
  return { title: `The store did not confirm the ${thing}`, body }
}

/** The pair as one line, for a place that draws a single sentence (a failure line, a status). */
export function unconfirmedLine(said: Unconfirmed): string {
  return `${said.title}. ${said.body}`
}

/** A Move whose section closed or filled. Both Move dialogs read the boxes again, so the next step is another pick.
 *  `section` is the label the person saw, never a divider key. */
export function sectionGoneLine(section: string): string {
  return `${section} is gone. Choose another, then press Move.`
}

/** A whole-box press from a screen that another device has passed: the box is not as `content_digest` named it. */
export const BOX_CHANGED = 'box_changed'
/** An Undo of a sale when the card was sold again since: it named another `state_at`. */
export const SALE_CHANGED = 'sale_changed'

/** Which whole-box press was refused. */
export type BoxPress = 'delete' | 'move' | 'claims' | 'names' | 'sections'
const BOX_PRESS_UNDONE: Readonly<Record<BoxPress, string>> = {
  delete: 'Nothing was deleted.',
  move: 'Nothing was moved.',
  claims: 'Nothing was changed.',
  names: 'Nothing was saved.',
  sections: 'Nothing was saved.',
}

/** What a refused whole-box press says (`BOX_CHANGED`): what was not done, then what changed. `read` is the box as the
 *  press named it. `now` is the box as read after the refusal: null when it is gone, undefined when that read failed.
 *  `name` is for an answer that can stand away from the box's own sheet, where "This box" would name whatever is in view. */
export function boxChangedSaid(press: BoxPress, read: BoxRecord, now: BoxRecord | null | undefined, name = 'This box'): { title: string; body: string } {
  const title = BOX_PRESS_UNDONE[press]
  if (now === null) return { title, body: `${name} was deleted in another window.` }
  const opened = `${name} changed since you opened it.`
  if (now === undefined) return { title, body: opened }
  const [was, is, noun] =
    press === 'names' || press === 'sections'
      ? [read.sections_detail.length, now.sections_detail.length, 'section']
      : press === 'move'
        ? [read.on_hand ?? 0, now.on_hand ?? 0, 'card']
        : [read.cards, now.cards, 'card']
  const counted = was === is ? 'Its cards or sections are not the same.' : `It had ${was} ${noun}${was === 1 ? '' : 's'}. It has ${is} now.`
  return { title, body: `${opened} ${counted}` }
}

/** What a refused Undo says (`SALE_CHANGED`). `place` is already said (`sayPlace`). */
export function saleChangedSaid(name: string, place: string): { title: string; body: string } {
  return { title: 'The card was not put back', body: `${name}, ${place}. It was sold again in another window, and that sale stands.` }
}

/** THE WRITE ON A NAMED COPY, WHERE THE ROW HAS ONE BUTTON FOR IT (a sale, an undo, a retirement, a move). The body names the card and
 *  its place (after a committed sale the selection has moved to the next copy, so "this copy" would point at the wrong card), the
 *  control to press again if it is still on its row, and what a second press says if the write went through. `place` is already said
 *  (`sayPlace`), or null when the copy has none. `control` is what the row shows on that button (`ROW_CONTROL_SEEN`), never its label:
 *  the row draws an icon, so the label words are not on the screen to look for. */
export function unconfirmedCopyWrite(what: string, name: string, place: string | null, control: string): Unconfirmed {
  const whose = place === null ? name : `${name}, ${place}`
  return { ...unconfirmedWrite(what, `${whose}. If the ${control} button is still on its row, press it again. If the ${what} went through, the second press says so.`), whose }
}

/** WHAT EACH ICON-ONLY COPY CONTROL LOOKS LIKE ON ITS ROW, as a reader would say it: the seal's $ for Mark Sold, the hooked arrow for
 *  undo, and the lidded box for Retire. `unconfirmedCopyWrite` names the control by this, never by its label. Move has no row control
 *  to name: its no-answer leaves the Move dialog open (`unconfirmedCopyMove`). */
export const ROW_CONTROL_SEEN = { sale: '$', undo: 'hooked arrow', retire: 'lidded box' } as const

/** THE MOVE OF A NAMED COPY THAT GOT NO ANSWER. The Move dialog stays open, so the body points at its Move button, not at a row
 *  control. A second press after a committed move is refused by the server, and the body says the card stays where it moved. */
export function unconfirmedCopyMove(name: string, place: string | null): Unconfirmed {
  const whose = place === null ? name : `${name}, ${place}`
  return { ...unconfirmedWrite('move', `${whose}. If the Move dialog is still open, press Move again. If the move already went through, that press is refused and the card stays where it moved.`), whose }
}

/** A MOVE'S UNDO OF A NAMED CARD THAT GOT NO ANSWER. The receipt stays, and the toast that says this carries the Try Again
 *  press, so a touch screen has one. `place` is where the move put the card. `canPress` is false once the screen that
 *  holds the receipt is gone: the toast then has no press, so it says where to look (`look`), on a full disk or a
 *  damaged store too. */
export function unconfirmedMoveUndo(name: string, place: string, canPress = true): Unconfirmed {
  const whose = `${name}, ${place}`
  const look = canPress ? undefined : 'Search for the card to see where it is.'
  const next = look ?? 'Press Try Again. A card that already went back is not moved twice.'
  return { ...unconfirmedWrite('undo', `${whose}. ${next}`), whose, look }
}

/** THE SALE OF A NAMED CARD: the one pair that Orders (the walk's toast and the pick row's line) and Inventory all say. */
export function unconfirmedSale(name: string, place: string | null): Unconfirmed {
  return unconfirmedCopyWrite('sale', name, place, ROW_CONTROL_SEEN.sale)
}

/** THE UNDO OF THE SALE OF A NAMED CARD. */
export function unconfirmedSaleUndo(name: string, place: string | null): Unconfirmed {
  return unconfirmedCopyWrite('undo', name, place, ROW_CONTROL_SEEN.undo)
}

/** A PRESS ON A LIST (an order, a line, a backlog) THAT GOT NO ANSWER: "<act> for <subject>", and to press it again. The list is read
 *  again after every write (`afterWrite`), so it shows what the store holds. A notice draws the title and the body as two elements.
 *  This one is for a button whose label changes with the press (a count): it names the button as it says now. */
export function unconfirmedButtonSays(label: string, subject: string): Unconfirmed {
  return { title: `The store did not confirm ${label} for ${subject}`, body: `If the button still says ${label}, press it again.` }
}

/** The other form, for a control that is on the list or gone: `where` is the control to look for, and is the act's own label unless
 *  the act is a choice made inside it (a reason under "Stand down this order"). */
export function unconfirmedStillThere(act: string, subject: string, where: string = act): Unconfirmed {
  return { title: `The store did not confirm ${act} for ${subject}`, body: `If ${where} is still there, press it again.` }
}

/** THE STAND-DOWN OF A COUNT OF ORDERS (`orders` is "1 shipped order", "2 old orders"), by the one button that names that count. */
export function unconfirmedStandDown(orders: string, button: string): Unconfirmed {
  return { title: `The store did not confirm that ${orders} stood down`, body: `If the button still says ${button}, press it again.` }
}

/** THE UNDO OF A LIST WRITE, PRESSED ON ITS RECEIPT: the body names the receipt it undoes and the control to look for. `receipt` is the
 *  receipt's title as it was drawn. */
export function unconfirmedListUndo(receipt: string, label: string): Unconfirmed {
  return unconfirmedWrite('undo', `${receipt}. If ${label} is back, the undo went through.`)
}

/** THE UNDO OF A LIST PRESS WHOSE CONTROL IS ITSELF AN UNDO (the claim of a sealed product withdrawn): `label` is what the press
 *  put there, and is looked for. */
export function unconfirmedPressUndo(subject: string, label: string): Unconfirmed {
  return unconfirmedWrite(`undo for ${subject}`, `If ${label} is not back, press Undo again.`)
}

/** A PASTE OR A FETCH THAT GOT NO ANSWER: the list shows what the store holds now. `again` is a fetch's own button, safe
 *  to press again: the store keeps one order for each source and number. */
export function unconfirmedListRead(thing: string, again?: string): Unconfirmed {
  const repeat = again === undefined ? '' : ` Pressing ${again} again adds no order twice.`
  return unconfirmedWrite(thing, `The list shows what the store holds now.${repeat}`)
}

/** WHAT THE PRICING SCREEN SAYS OF A WRITE THAT GOT NO ANSWER. The fields are not read back (only the clear lists are), so for an undo,
 *  a restore or a clear the page is the place to see what the file holds. */
const RELOAD_FOR_PRICES = 'Reload the page to see the prices the store holds now.'

/** An autosave of a typed price. True whether or not the file holds the price, because the field shows what was typed either way. */
export function unconfirmedPriceSave(): Unconfirmed {
  return unconfirmedWrite('price save', 'The price field shows what you typed. Change it to try the save again.')
}

/** The code of the failure a Send holds when the save before it got no answer (`gotNoAnswer`), so its title is the line below. */
export const UNCONFIRMED_SAVE_CODE = 'answers_unconfirmed'

/** The order service's seller key is not set. The server's sentence names the settings file and its path, so a screen
 *  draws this one and keeps that one behind "What the server said". */
export const SELLER_KEY_LINE = 'The seller key is missing from the Mac’s settings file, so orders cannot be read. Add the seller key there.'

/** A read, a save, a clear or a send refused because the typed-prices file is gone or damaged, or holds a setting that
 *  cannot be used. The server's sentence names the file, the command or the setting's key, so a screen draws one of
 *  these and keeps that one behind "What the server said". A way out through default settings says what it drops. */
export const PRICES_LOST_CODE = 'prices_lost'
export const PRICES_LOST_LINE =
  'The file with your typed prices and the cards you keep off TCGplayer is missing, so nothing was saved and nothing was priced or sent. Put it back from a copy, then try again. Default settings also work, but they release every card you keep off TCGplayer and drop every typed price.'
/** The same refusal on a sheet with no default-settings press: it names only the retry. */
export const PRICES_LOST_RETRY_LINE = PRICES_LOST_LINE.replace(/ Default settings .*$/, '')
const PRICES_UNREADABLE_LINE =
  'The file with your typed prices and the cards you keep off TCGplayer is damaged, so nothing was saved and nothing was priced or sent. Put a good copy of it back, then try again. Default settings also work once the damaged file is moved aside, but they release every card you keep off TCGplayer and drop every typed price.'
const SCREEN_LINES: Readonly<Record<string, string>> = {
  [PRICES_LOST_CODE]: PRICES_LOST_LINE,
  corpus_moved: 'The file with your typed prices changed since this screen read it. Read the prices again, then try once more.',
  corpus_unreadable: PRICES_UNREADABLE_LINE,
  order_seller_key_missing: SELLER_KEY_LINE,
  setting_unusable:
    'One of your price settings cannot be used, so nothing was saved and nothing was priced or sent. Remove it from the price settings file to use the default, then try again.',
}
export function screenLine(failure: { readonly code?: string | null; readonly message: string }): string {
  return SCREEN_LINES[failure.code ?? ''] ?? failure.message
}

/** A Send pressed after such a save: nothing was sent, and the field is what to change. Drawn as one line (`unconfirmedLine`). */
export function unconfirmedPriceSaveAtSend(): Unconfirmed {
  return { title: 'The store did not confirm your last price save', body: 'Change the field to save it again before you send.' }
}

/** A Clear Typed Prices press. */
export function unconfirmedClear(): Unconfirmed {
  return unconfirmedWrite('clear', RELOAD_FOR_PRICES)
}

/** The Undo on a Clear's toast. */
export function unconfirmedPriceUndo(): Unconfirmed {
  return unconfirmedWrite('undo', RELOAD_FOR_PRICES)
}

/** The "Restore N cleared" press: `count` is the figure its button draws. */
export function unconfirmedRestore(count: number): Unconfirmed {
  return unconfirmedWrite('restore', `If Restore ${count} cleared is still on the page, press it again. If it is gone, reload the page to see the prices.`)
}

/** WHAT A WRITE THAT GOT NO ANSWER SAYS OF THIS FAILURE: the pair it already carries (`noAnswerFailure`), else the pair `said`
 *  builds. A full disk and a damaged store name their cause, and a second press cures neither: the server's sentence stands where
 *  the pair says what to press. The write may still have committed, so the body says that too, after the card the pair names, and
 *  ends with where to look when the pair has no press (`look`). */
export function unconfirmedSaid(failure: Failure, said: () => Unconfirmed): Unconfirmed {
  if (failure.title !== undefined) return { title: failure.title, body: failure.message }
  const pair = said()
  const fault = storeFaultSentence(failure)
  if (fault === null) return pair
  const whose = pair.whose === undefined ? '' : `${pair.whose}. `
  const look = pair.look === undefined ? '' : ` ${pair.look}`
  return { title: pair.title, body: `${whose}The change may or may not be saved. ${fault}${look}` }
}

/** A failure a screen holds, with the pair of a write that got no answer in place of the server's own. `said` is a function so a
 *  refusal builds nothing. The pair travels as `title` and `message` (`failureParts` reads it). */
export function noAnswerFailure(err: unknown, said: () => Unconfirmed): Failure {
  const trouble = describeFailure(err)
  if (!gotNoAnswer(err)) return trouble
  const pair = unconfirmedSaid(trouble, said)
  return { ...trouble, title: pair.title, message: pair.body }
}

/** A toast for a write that failed: the pair when no answer came back, the refusal's (`refusalToast`) otherwise. */
export function noAnswerToast(err: unknown, said: () => Unconfirmed) {
  if (!gotNoAnswer(err)) return refusalToast(err)
  const trouble = describeFailure(err)
  const pair = unconfirmedSaid(trouble, said)
  return { kind: 'refusal' as const, tone: failureTone(trouble), title: pair.title, body: pair.body }
}

/** What a screen draws of a failure it holds: a failure that carries a `title` (a write that got no answer) has a title and a body;
 *  any other is its sentence as the title, with no body. */
export function failureParts(failure: { readonly title?: string; readonly message: string }): { title: string; body: string | null } {
  return failure.title === undefined ? { title: failure.message, body: null } : { title: failure.title, body: failure.message }
}

/** A rate limit from Card Ladder is a "no" until tomorrow, even though it arrives as a 429, so no second press is offered. */
const REFUSAL_CODES: ReadonlySet<string> = new Set(['cardladder_rate_limited'])

function failureKind(code: string, status: number): 'refusal' | 'retry' {
  if (REFUSAL_CODES.has(code)) return 'refusal'
  if (RETRY_CODES.has(code)) return 'retry'
  if (isServerFault(status) || status === 408 || status === 429 || status === 423) return 'retry'
  return 'refusal'
}

/**
 * Any thrown thing, as an owner-side screen shows it.
 *
 * THE SERVER'S OWN MESSAGE, VERBATIM, which is the rule this whole module is built on:
 * `server/capture_server.py:_fail` already says what happened and what to do next, holding
 * facts this side of the wire does not have. The second branch is for something that threw
 * inside the client before the server could answer — and it deliberately does NOT point at
 * `make server`, because `request()` above has already converted a dead server, a wrong
 * address and a CORS refusal alike into `ServerError('unreachable', …)`. Anything reaching
 * the fallback is a bug in the app, and sending the operator to the terminal for it sends him
 * to the one place the fault is not. It keeps a branch rather than being dropped, because a
 * screen that renders nothing while something is broken is worse than one that names it, and
 * `client_bug` greps to this line and to no server route.
 *
 * THREE SCREENS CARRIED A BYTE-IDENTICAL COPY OF THIS UNTIL 2026-08-13. PullPreview.tsx wrote
 * it; ReviewQueue.tsx and Inventory.tsx copied it, and both named this file as where it
 * belonged and another group's ownership as why it could not go there that session.
 * Inventory.tsx set the threshold as well — "worth doing when a third screen needs it, not
 * before". A third screen needed it, and both conditions were met at once, so it moved here
 * rather than gaining a fourth copy.
 *
 * FULFILLMENT.TSX DOES NOT USE IT, and that is a policy difference rather than an oversight.
 * That view may not show a server message at all: those strings name routes, states and
 * `make` commands, every one of them correct and none of them the Fulfiller's (D5). It writes
 * its own sentences and the register note at the top of that file argues why. Do not
 * "finish the job" by wiring this into it.
 */
export function describeFailure(err: unknown): Failure {
  if (err instanceof ServerError) return { code: err.code, message: err.message, kind: failureKind(err.code, err.status), status: err.status, data: err.data }
  /* A READ THE APP DROPPED ITSELF (`leaveReadScope`) HAS NO OUTCOME: nothing to say, nothing to log. */
  if (err instanceof DOMException && err.name === 'AbortError') return { code: 'aborted', message: '', kind: 'refusal' }
  console.error('The app failed before the server could answer.', err) // the detail belongs in the console, never on screen
  return {
    kind: 'refusal',
    code: 'client_bug',
    message:
      'The app hit a problem before it could ask the server. Reload the page, and if it repeats, restart the app on the Mac.',
  }
}

/** A full disk and a damaged store are the server's own answers, and each sentence says what to do, so a screen
 *  draws it as plain text and not only behind "What the server said". Null for every other failure. */
export function storeFaultSentence(failure: { readonly code: string; readonly message: string }): string | null {
  return failure.code === 'disk_full' || failure.code === 'store_damaged' ? failure.message : null
}

/** Which colour a failure earns. Red is for a real fault: the server did not answer, answered
 *  garbage, or broke inside. A refusal, a busy store or a guard is a "no" the person can act on,
 *  so it is a warning and never danger red. */
const FAULT_CODES: ReadonlySet<string> = new Set([
  'unreachable',
  'origin_blocked',
  'no_server_address',
  'bad_response',
  'http_error',
  'client_bug',
  'server_error',
  'store_unavailable',
  // Named 500s a run start reports inside a 200, where no status reaches the screen.
  'spawn_failed',
  'banchi_missing',
])

export function failureTone(failure: { readonly code?: string | null; readonly status?: number }): 'warn' | 'danger' {
  if (isServerFault(failure.status)) return 'danger'
  return failure.code !== undefined && failure.code !== null && FAULT_CODES.has(failure.code) ? 'danger' : 'warn'
}

/** A refusal toast for a caught failure: amber for a refusal, red for a real fault, by the same
 *  `failureTone` a Notice uses. With `title` given it is the headline and the refusal's sentence (`screenLine`) is the body. */
export function refusalToast(err: unknown, title?: string) {
  const f = describeFailure(err)
  const line = screenLine(f)
  return {
    kind: 'refusal' as const,
    tone: failureTone(f),
    title: title ?? line,
    ...(title === undefined ? {} : { body: line }),
  }
}

/**
 * Where a stored capture can be seen. D6's route, and the reason it exists.
 *
 * `CardSummary.photo` and `InventoryCard.photo` are paths on the Mac's disk — a browser
 * cannot load one, and building a `file://` URL from it fails silently in a way that looks
 * like a missing photo. This is the only way to display a capture.
 *
 * THE HAZARD THAT SHAPED THIS FUNCTION IS ANSWERED BY THE ADDRESS NOW (D172), AND THE
 * MEASUREMENT THAT PROVED IT STAYS. What D183 recorded is not rewritten: the owner reported a
 * delete that "doesn't kick in super quickly ... it makes you think you need to delete more",
 * and measured against a copy of their store, deleting box 2's card 180 shifted 363 cards in
 * 288 ms while the screen went on drawing the DELETED card's photograph at `transferSize: 0`
 * — served out of Chrome's in-document memory cache, which consults neither the ETag nor
 * `no-cache`. Three operations put a different card in one slot: D10 ruling 1's mid-box delete
 * slides every higher card down an index, D10's undo releases an index the next capture reuses,
 * and D26's re-shoot replaces the bytes outright.
 *
 * WHAT CHANGED IS NOT THE HEADER BUT THE NAME. This paragraph used to argue that a caller
 * "may say so in the URL" with `?card=<capture_id>`, because a header cannot make an `<img>`
 * React keeps in the document ask again and does not reach that memory cache. That was a
 * client-side patch over a server-side conflation, and the conflation is gone: the photograph
 * is FILED under the card's own name and `GET /photo/by-card/<cid>` serves it. The URL means
 * one thing forever — a mid-box delete does not change it, an undo does not change it, and two
 * cards cannot share it because `cards_cid` is UNIQUE — so a cache hit is always the right
 * bytes and the validator is a formality rather than the only defence. ONE CASE MOVES THE BYTES
 * UNDER THE NAME: a D26 re-shoot writes a new photograph at the same cid. So every by-card URL
 * carries `?v=<capture_id>`, the one field that moves with the bytes, and a by-card URL with no
 * version is never built: it falls back to the slot, which revalidates. `photoUrl` is the only
 * place a photo URL is built, and the only place that stamp is decided.
 *
 * THE SLOT ROUTE IS THE FALLBACK AND IT IS NOT DEPRECATION THEATRE. `runs/<n>/pricing.json`
 * holds 3,629 position records across 12 immutable files, 0 of which carry a cid, and
 * `#/pricing?run=<n>` is the screen that draws them — so a row whose cid the wire did not
 * carry (a run's frozen positions, a code-card ledger line, a deck built from box records
 * alone) addresses the slot, exactly as it always did. The call
 * sites that do that say so in a comment beside the call; none of them is an oversight.
 *
 * A `cid` THE ROUTE CANNOT SERVE FALLS BACK RATHER THAN 404ING, and the test is the route's
 * own pattern rather than a second copy of `store/photos.py:is_photo_cid`. A cid comes in four
 * shapes and only two name a photograph: `<64 hex>` and `<64 hex>-<n>` do, `moved:<…>` (a D83
 * tombstone) and `nophoto:<box>/<index>@<stamp>` do not. The wire sends a row's cid raw, because
 * a write aims with it (`CardAim`), so any of the four can arrive here, and
 * `_PHOTO_BY_CARD_RE` refuses the last two at the router. One place, so no caller has to know the
 * four shapes.
 */
const PHOTO_CID = /^[0-9a-f]{64}(?:-[1-9][0-9]*)?$/

export type PhotoRef = { cid?: string | null; capture_id?: string | null }

/** The widths the photo routes answer (`identify/images.py` `PHOTO_WIDTHS`), for a screen of double
 *  density: 480 for a picture drawn up to 240 px wide, 960 up to 480 px. A picture drawn wider, and one
 *  that can be enlarged or read closely, names none and gets the whole file. */
export type PhotoWidth = 480 | 960

/* `ref` is any row that carries the card's name and its photograph's version: pass the row.
 * `nonce` is a version newer than the row (a re-shoot's own response, a capture's revision). */
export function photoUrl(
  box: number,
  index: number,
  ref?: PhotoRef | null,
  nonce?: string | null,
  width?: PhotoWidth,
): string | null {
  /* THE DEMO BUILD HAS NO PHOTO SERVICE, so the same address resolves to a bundled file.
   * `BASE_URL` rather than a leading slash: a static host serves the demo from a
   * subdirectory (`/banchi/` on GitHub Pages), and an absolute path would 404 on every
   * photograph there while working perfectly at the root — the failure that only appears
   * once it is published. `.jpg` is appended here and nowhere else; the seed writes the
   * store index undecorated, so this stays D183's contract exactly.
   *
   * THE CID IS IGNORED HERE, DELIBERATELY AND FIRST. `scripts/demo-seed.py` writes
   * `demo/photos/<box>/<index>.jpg` and nothing else, so addressing a name in the demo would
   * 404 every photograph on the published page. Moving the demo onto the name is a
   * coordinated change to the seed and the recorded bundle, not a change to this line. */
  if (DEMO) return `${import.meta.env.BASE_URL}demo/photos/${box}/${index}.jpg`
  const version = nonce ?? ref?.capture_id ?? null
  const stamp = version === null ? '' : `?v=${encodeURIComponent(version)}`
  const cid = ref?.cid
  /* A cid that names no photograph (`nophoto:…`, `moved:…`) means there is NO file to ask for:
   * the slot route would 404. Null, and every caller draws its no-photo state. */
  if (typeof cid === 'string' && cid !== '' && !PHOTO_CID.test(cid)) return null
  const size = width === undefined ? '' : `${stamp === '' ? '?' : '&'}width=${width}`
  if (cid !== undefined && cid !== null && PHOTO_CID.test(cid) && version !== null) {
    return `${base}/photo/by-card/${cid}${stamp}${size}`
  }
  return `${base}/photo/${box}/${index}${stamp}${size}`
}

/* A PREVIEW'S ADDRESS: `photoUrl` plus `crop=card`, so the server answers the card's region
 * (`identify/images.py:preview_rect`) or the whole frame when the finder or its guard says so.
 * The demo's bundled files are already what they are, so it asks for nothing. */
export function previewUrl(
  box: number,
  index: number,
  ref?: PhotoRef | null,
  nonce?: string | null,
  width?: PhotoWidth,
): string | null {
  const url = photoUrl(box, index, ref, nonce, width)
  return url === null || DEMO ? url : `${url}${url.includes('?') ? '&' : '?'}crop=card`
}

/**
 * The position label the server rendered, or null when it sent none.
 *
 * `pipeline/join.py:Position.label` composes `Box 3 · Section 2 · Card 17` against the
 * box's own dividers (D10) and `do_inventory` decorates every row it can with the result.
 * The rule types.ts states on that field is that the app displays this string and never
 * composes a second one — a client-side renderer is a copy of a rule that nothing keeps in
 * step with the pipeline's, and the rule has now moved once: the 25-cards-per-divider
 * default an undeclared box used to render with was deleted on 2026-08-29, and every screen
 * drawing the server's string followed it without an edit.
 *
 * MISSING IS RETURNED AS NULL, NEVER FILLED IN, and what a caller shows instead is the
 * caller's decision: the pull preview and the inventory view both print the store key with
 * the words `no label` in front of it, because `3/30` bare reads like a position and is not
 * one. `do_inventory` leaves a row undecorated when its box or index will not coerce, on the
 * grounds that a placeholder would name a position that does not exist; this function is
 * where that refusal survives the trip.
 *
 * THE `typeof` CHECK IS NOT REDUNDANT WITH `label?: string` AND MUST NOT BE DELETED AS THOUGH
 * IT WERE. The type describes the contract; this describes the process actually answering on
 * :8000, and during an upgrade — an older capture server still running on the Mac — those are
 * different things. This module casts rather than validates, by the decision recorded below,
 * so a field the running server omits arrives under a type that says otherwise. It also does
 * work the type cannot: `''` is a `string` and not a label.
 *
 * Two screens carried identical copies of this until 2026-08-13. It is one rule about one
 * field, so it is one function.
 */
export function positionLabel(card: { label?: string }): string | null {
  const { label } = card
  return typeof label === 'string' && label.trim() !== '' ? label : null
}

/** A record that has left its box — sold or retired — as its place block says it (D68).
 *
 *  TWO TESTS, BECAUSE `Place.slot` HAS TWO CAUSES AND ONLY ONE OF THEM IS THIS ONE. `types.ts`
 *  states both on the field: it is null for a card that has left, and null for one the server
 *  could not count. The second answers `label: null` with it — there is no honest label when the
 *  cards could not be counted — so the label is exactly what tells a design fact from a fault,
 *  and every screen has a different thing to draw for each. `located` keeps a pooled block out:
 *  D24 gives one no slot at all, and it has never had one to lose.
 *
 *  ONE PREDICATE FOR THREE READERS, and the reason it is here rather than in any of them is
 *  `isPooled` two screens over — that one IS written twice, once in `BoxBrowse.tsx` and once in
 *  `CardLocations.tsx`, because neither could import the other's on the day it was written. This
 *  module is what both already import for `positionLabel` above, so the third copy is not
 *  written. */
export function isDeparted(place?: { located?: boolean; slot?: number | null; label?: string | null }): boolean {
  if (place === undefined) return false
  return place.located !== false && place.slot === null && positionLabel({
    label: place.label ?? undefined,
  }) !== null
}

/** D58's neighbours, as records rather than as substrings of an English sentence.
 *
 * `Card 19` is the nineteenth card in the box, and the neighbours are what let a hand count
 * to it without anyone learning that rule. `prev` is the card toward the BACK of the box (the
 * lower number: card 1 is at the far back, the owner's ruling of 2026-09-23) and `next` the
 * card toward the FRONT; either is null past the box's ends, and both null together when the
 * server sent no decoration (an older server) or nulled it — a record in the store whose
 * position will not read, the same event that nulls the denominator. A sentence naming a
 * possibly-wrong neighbour would send a hand to the wrong slot, which is the one thing a
 * position claim may never do, so that case renders nothing at all.
 *
 * `said` IS THE SAME FACT JOINED, AND IT IS COMPOSED IN THIS BODY SO THE TWO CANNOT DISAGREE.
 * The Fulfiller's card draws it verbatim at `.card-locations-say`, and the owner's ranked
 * block carries it on `aria-label` — so what a screen reader announces is one sentence even
 * where the eye is given two rows. That is `PositionLabel`'s split against `Position.label`,
 * one line down: the renderer takes GEOMETRY and never VOCABULARY.
 *
 * WHY PARTS AT ALL. The connectives are the separators and the names are the payload, and a
 * screen cannot rank what it can only read as a run of words. Splitting `said` in the
 * renderer was the alternative and is worse: `PositionLabel` may parse `Position.label`
 * because that string comes off the WIRE, and this one is composed here — parsing your own
 * output is a second author of the same words wearing a regex.
 *
 * THE GAP CLAUSE IS GONE (owner, 2026-08-30). It read "2 slots in this section are empty",
 * counted from `Place.section_gaps`, and D58 already claimed it was structurally empty:
 * "`section_gaps` is structurally zero for a consolidated box and `placeSentence` already
 * omits the phrase at zero". It is not zero — `_company` counts the terminal records between
 * the section's bounds — so box 1, which has sold two, drew the clause on EVERY card in it.
 * Under D58 the box closes up, so `Card 19` really is the nineteenth card a hand can count
 * to, and the clause's one stated job in D58 — saying why a hand-count came out short — is
 * void. Measured on the owner's store before it went: it cost 15px on every copy row in a box
 * that had ever had a sale, and it was the reason the line wrapped to three lines at all.
 *
 * A NEIGHBOUR NOTHING HAS IDENTIFIED was drawn as its slot (`#41`) until D260, and the owner
 * read that figure as a sold card leaking into the ladder. D260 then walked past it to a
 * named card, which dropped a real card from the sentence (UX-264).
 *
 * AN UNREAD CARD IS A NEIGHBOUR AGAIN (the owner's ruling, 2026-09-24, LOC-28, amending
 * D260). The server sends the ADJACENT card on each side, named or not, and `unread` is the
 * run of unread cards starting there. So a side reads "an unread card" or "3 unread cards",
 * never a bare figure (D260's complaint) and never a name further along (UX-264's).
 *
 * `said` CARRIES BOTH NEIGHBOURS, BACK THEN FRONT (UX-186). It read "between X and Y", which
 * never said which neighbour stands at the back, then "It sits in front of X and behind Y."
 * (X toward the back, Y toward the front). F5 verbiage cut, the owner's ruling on the held row
 * (2026-09-26): the two names are data and stay, the sentence around them is cut to
 * "Position: X / Y" — the same "label: A / B" shape Review's own mismatch line takes. */
export type PlaceParts = {
  prev: PlaceNeighbor | null
  next: PlaceNeighbor | null
  said: string
}

/** What one side of the card is, in words: the neighbour's name, or the unread run
 *  ("an unread card", "3 unread cards"). An older server's nameless side with no `unread`
 *  reads as one unread card, never as a bare figure. */
export function neighborWords(side: PlaceNeighbor): string {
  if (side.name !== null) return side.name
  const run = Math.max(1, side.unread ?? 1)
  return run === 1 ? 'an unread card' : `${run} unread cards`
}

export function placeParts(place: Place | undefined, _departed = false): PlaceParts | null {
  if (place === undefined || place.located === false) return null

  const neighbors = place.neighbors
  if (neighbors === undefined || neighbors === null) return null

  const { prev, next } = neighbors

  /* F5 verbiage cut (row 194, the owner's ruling on the held row): the two neighbour names
     stay, as data — the sentence around them ("It sits in front of ... and behind ...") is
     cut to "Position: <back> / <front>", the same "label: A / B" shape the Review mismatch
     line above already took. Dropping the verb also drops the `departed` past-tense question
     (LOC-09) outright: a bare position never claims a state to get wrong. */
  let said: string
  if (prev !== null && next !== null) said = `Position: ${neighborWords(prev)} / ${neighborWords(next)}`
  else if (prev !== null) said = `Previous: ${neighborWords(prev)} (last in the box)`
  /* The first card says so before it names its neighbor: trailing words read as the neighbor's. */
  else if (next !== null) said = `First in the box. Next: ${neighborWords(next)}`
  /* The one card whose box holds nothing else. No neighbours is no content, and null lets a
     screen render nothing rather than chrome. */
  else return null

  return { prev, next, said }
}

/** The joined sentence, for the caller that wants one.
 *
 * `#/fulfillment` renders this at `.card-locations-say` — 20px body, one size, no muted
 * variant — and `app/tests/fulfillment.spec.ts` floors it, so the string form is load-bearing
 * and may not be deleted in favour of the parts. It is also every ranked block's
 * `aria-label`. Kept as its own export rather than inlined at the call sites: it is the shape
 * three screens have imported since 2026-08-13.
 *
 * At the box's ends there is one neighbour and the sentence names only that one, with its side
 * (`First in the box. Next: Mantine`) rather than pretending a between. */
export function placeSentence(place: Place | undefined, departed = false): string | null {
  return placeParts(place, departed)?.said ?? null
}

// ------------------------------------------------------------------------------ the wire

/* A sentinel rather than `undefined` or `null` for "did not parse", because `null` is a
 * legitimate JSON document and the two must not collapse into one branch. */
const NOT_JSON = Symbol('not-json')

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text)
  } catch {
    return NOT_JSON
  }
}

/* `{"error": {"code", "message"}}` — the shape EVERY refusal from this server takes.
 *
 * Read defensively field by field rather than cast, because this runs on the error path:
 * a `body.error.code` on a body that is a bare string throws a TypeError, and a second
 * failure raised inside the handler for the first is how a `store_busy` gets reported to
 * the operator as "undefined is not an object". Returns null and lets the caller fall back
 * to the status line instead.
 */
function errorEnvelope(body: unknown): { code: string; message: string; data?: unknown } | null {
  if (typeof body !== 'object' || body === null) return null
  const wrapped: unknown = (body as { error?: unknown }).error
  if (typeof wrapped !== 'object' || wrapped === null) return null
  const { code, message, data } = wrapped as { code?: unknown; message?: unknown; data?: unknown }
  if (typeof code !== 'string' || typeof message !== 'string') return null
  return { code, message, data }
}

/* WHICH PROCESS IS ANSWERING, observed on traffic the app is already making (D73).
 *
 * D73 rules on the header. D138 is the supervisor, the watcher and the restart — the thing
 * this header lets you SEE — and never ruled on the header.
 *
 * `make up` restarts the capture server on every Python edit, and a restart is otherwise
 * invisible from here — same port, same store. The alternative was a component polling
 * `/status` on a timer, and it was built that way first: it worked, and it made every
 * owner-side screen issue a request nothing had asked for in every Playwright spec, against
 * whatever real server happened to be listening. `app/tests/inventory.spec.ts` documents that
 * hazard in its own comment. A header rides requests that were happening anyway, so it costs
 * nothing and contaminates no test.
 *
 * THIS MODULE IS THE RIGHT HOME because it is the only one that talks to the capture server —
 * the same reason the failure vocabulary lives here. One observation point, and no screen has
 * to remember to participate.
 *
 * Listeners rather than a returned value: every caller of `request` wants its body, and
 * threading a second concern through forty call sites to serve one notice is the coupling this
 * avoids. */
type BootListener = (bootId: string) => void
const bootListeners = new Set<BootListener>()
let lastBoot: string | null = null

export function onServerBoot(listener: BootListener): () => void {
  bootListeners.add(listener)
  return () => {
    bootListeners.delete(listener)
  }
}

/* WHICH BUILD IS SERVED, beside the boot header (D138). A built page carries the name it was made from
 * (`scripts/serve.py` `name_page`), and the server names the one it serves now. They differ once the app was
 * rebuilt under an open tab, with or without a restart. A dev page, the public demo and an older server
 * name nothing, and then nothing is said. Nothing here reloads. */
type BuildListener = (served: string) => void
const buildListeners = new Set<BuildListener>()
/** The newest served name that is not this page's own. */
let newerBuild: string | null = null

/** Hears each newer build once, and at once the one already seen. */
export function onNewerBuild(listener: BuildListener): () => void {
  buildListeners.add(listener)
  if (newerBuild !== null) listener(newerBuild)
  return () => {
    buildListeners.delete(listener)
  }
}

function noteBuild(response: Response): void {
  const served = response.headers.get('X-Banchi-Build')
  if (served === null || served === '' || served === newerBuild || typeof document === 'undefined') return
  const own = document.querySelector<HTMLMetaElement>('meta[name="banchi-build"]')?.content
  if (own === undefined || own === '' || own === served) return
  newerBuild = served
  for (const listener of buildListeners) listener(served)
}

function noteBoot(response: Response): void {
  const seen = response.headers.get('X-Banchi-Boot')
  /* A server that does not send it says nothing. Absent means either a server predating the header
   * or — far more likely in a test — a stubbed route, and inventing a reload from a missing
   * header would make every spec that stubs the wire report one. */
  if (seen === null || seen === '') return
  if (lastBoot === null) {
    lastBoot = seen
    return
  }
  if (lastBoot === seen) return
  lastBoot = seen
  for (const listener of bootListeners) listener(seen)
}

/* D207: THE SAME SHAPE AS `onServerBoot` ABOVE, ONE REGISTER DOWN. `useServerPresence`
 * used to learn the server was gone only from its OWN `GET /status` poll — 15s and on window
 * focus — so any OTHER request in the app could fail without the foot ever hearing about it.
 * `request()` is the one seam every call in this module passes through, exactly like `noteBoot`
 * argues, so reachability is observed here rather than re-derived per screen.
 *
 * FIRES ONLY ON A CHANGE, never on every request — a healthy app makes dozens of successful
 * requests a minute and a listener re-running on each would be noise with no reader. The first
 * answer is a change too, so `returned` is true only where the server had been gone. */
type ReachableListener = (ok: boolean, returned: boolean) => void
const reachableListeners = new Set<ReachableListener>()
let lastReachable: boolean | null = null

export function onServerReachable(listener: ReachableListener): () => void {
  reachableListeners.add(listener)
  return () => {
    reachableListeners.delete(listener)
  }
}

function noteReachable(ok: boolean): void {
  if (lastReachable === ok) return
  const returned = lastReachable === false
  lastReachable = ok
  for (const listener of reachableListeners) listener(ok, returned)
}

/* Is the server up at all? Deliberately RAW `fetch` rather than `request()` — this is called
 * from inside `request()`'s own failure path, and routing it back through would recurse. No
 * headers and no init: anything else (a `Content-Type`, a cache directive) would make it a
 * preflighted request and it would fail for the very reason it exists to rule out. */
async function serverAnswersReads(): Promise<boolean> {
  try {
    const response = await fetch(`${base}/status`)
    return response.ok
  } catch {
    return false
  }
}

/* READS ARE SHARED AND DROPPABLE, WRITES ARE NEITHER.
 *
 * A GET asked while the same URL is still open joins that read, so a screen and the shell
 * asking for `/status` in one tick cost one request. Each read remembers which screen asked
 * (`readScope`); when a screen unmounts (`enterReadScope`'s release) its reads are aborted
 * unless another screen still waits on them, so the browser stops waiting for an answer nobody
 * wants. THE SERVER IS NOT STOPPED BY IT: it runs the read to its end and holds one of its four
 * slots until then. `/status` is the shell's own and is never aborted. Only GETs: a
 * write is never given a signal (see NO CLIENT-SIDE TIMEOUT above).
 *
 * A WRITE ENDS EVERY SHARING WINDOW, at its start and at its end, so a read asked after a write
 * can never join one that began before it and answer with the old store. Such a read leaves
 * `openReads` (what a new ask may join) and stays in `allReads` (what a leaving screen aborts). */
interface OpenRead {
  readonly controller: AbortController
  readonly scopes: Set<string>
  promise: Promise<unknown>
}
const openReads = new Map<string, OpenRead>()
const allReads = new Set<OpenRead>()
const SHELL_SCOPE = 'shell'
let readScope = SHELL_SCOPE

/** A screen's mount names itself here, before its own effects start any read. */
export function enterReadScope(id: string): void {
  readScope = id
  /* A remount that follows its unmount at once (StrictMode's simulated one) is not a departure. */
  const leaving = departing.get(id)
  if (leaving !== undefined) {
    window.clearTimeout(leaving)
    departing.delete(id)
  }
}

/** A screen's unmount: its open reads are aborted, unless another screen still waits on them. The abort
 *  waits one task, so a mount that follows at once can take the screen back (`enterReadScope`). */
export function leaveReadScope(id: string): void {
  if (readScope === id) readScope = SHELL_SCOPE
  departing.set(
    id,
    window.setTimeout(() => {
      departing.delete(id)
      for (const open of [...allReads]) {
        open.scopes.delete(id)
        if (open.scopes.size === 0) open.controller.abort()
      }
    }, 0),
  )
}
const departing = new Map<string, number>()

/** The sheet host says a sheet is hosted. A read started meanwhile belongs to the shell, so leaving the screen the sheet
 *  was opened over never aborts it. A screen read that starts under an open sheet goes unaborted: a missed saving only. */
let sheetOpen = false
export function setSheetOpen(open: boolean): void {
  sheetOpen = open
}
const owner = (): string => (sheetOpen ? SHELL_SCOPE : readScope)

/* A COUNTER OF WRITES. A read that began before a write must not be kept after it: what it carries is the old store. */
let writeGen = 0
let writesOut = 0

/** This window's writes so far, or null while one is out. A read that finds the same number before and after itself
 *  was crossed by none of them (`changedElsewhere.tsx`). */
export function writeMark(): number | null {
  return writesOut > 0 ? null : writeGen
}

/* WHAT THE BROWSER'S LOG HEARS (`pressLog.ts`): each request asked, its end, and a request nothing answered. */
export type RequestWatch = {
  /** A request is asked, or joins a read on its way. Answers what to call when it ends. */
  readonly asked: (path: string, write: boolean) => (() => void) | null
  readonly unanswered: (method: string, path: string) => void
}
let watch: RequestWatch | null = null

export function watchRequests(next: RequestWatch): void {
  watch = next
}

/* A path of its own, spelled here alone, so the published demo's bundle never names it. */
const APP_LOG_PATH = __BN_DEMO__ ? '' : '/app-log'
/** A content type a page may send to another port with no preflight, which a beacon needs. */
const APP_LOG_TYPE = 'text/plain;charset=UTF-8'

/** The browser's log lines (`pressLog.ts`). Not through `request()`: it is no change of the store, it holds no
 *  unload and it is no press's own request. Answers the status. */
export async function postAppLog(body: string): Promise<number> {
  const response = await fetch(`${base}${APP_LOG_PATH}`, { method: 'POST', headers: { 'Content-Type': APP_LOG_TYPE }, body })
  return response.status
}

/** The same lines from a page that is going away. False where the browser would not take them. */
export function beaconAppLog(body: string): boolean {
  return navigator.sendBeacon(base + APP_LOG_PATH, new Blob([body], { type: APP_LOG_TYPE }))
}

/** `reads`: a POST that changes nothing in the store (it carries a body a GET cannot). It ends no kept read, holds
 *  no unload, and is never shared, since two of them to one path may carry two bodies. `asFile`: a GET whose answer is a file. */
function request(path: string, init?: RequestInit, reads = false, asFile = false): Promise<unknown> {
  const answer = shared(path, init, reads, asFile)
  const ended = watch?.asked(path, !reads && (init?.method ?? 'GET').toUpperCase() !== 'GET')
  return ended ? answer.finally(ended) : answer
}

/** `request` without the log's watch: the sharing of reads and the guard around writes. */
function shared(path: string, init: RequestInit | undefined, reads: boolean, asFile: boolean): Promise<unknown> {
  if (DEMO) return send(path, init)
  const method = init?.method?.toUpperCase() ?? 'GET'
  if (method !== 'GET' && reads) return send(path, init)
  if (method !== 'GET') {
    const ended = () => {
      writeGen += 1
      openReads.clear()
      pricingTables.clear()
      heldPrices.clear()
      floatHistories.clear()
      floatFacts.clear()
      lastStatus = null
    }
    ended()
    writesOut += 1
    /* The page asks before it unloads while a write is out: a reload would drop the request. */
    const release = holdUnload()
    return send(path, init).finally(() => {
      release()
      writesOut -= 1
      ended()
    })
  }
  const held = openReads.get(path)
  /* A READ EVERY ASKER OF WHICH IS LEAVING IS ABOUT TO BE ABORTED, so it is not joined. */
  if (held !== undefined && [...held.scopes].some((id) => !departing.has(id))) {
    held.scopes.add(owner())
    return held.promise
  }
  const open: OpenRead = { controller: new AbortController(), scopes: new Set([path === '/status' ? SHELL_SCOPE : owner()]), promise: Promise.resolve() }
  open.promise = send(path, { ...init, signal: open.controller.signal }, asFile).finally(() => {
    allReads.delete(open)
    if (openReads.get(path) === open) openReads.delete(path)
  })
  openReads.set(path, open)
  allReads.add(open)
  return open.promise
}

/** `asFile`: a good answer is a file, handed back as a `Blob`. A refusal is read as any other is. */
async function send(path: string, init?: RequestInit, asFile = false): Promise<unknown> {
  /* THE ONE SEAM. Every client function in this module funnels through here, so this branch
   * is the whole of what makes a published demo possible — no screen, no hook and no kit
   * component knows which of the two it is talking to. Folded away entirely when DEMO is
   * false; see its declaration above. */
  if (DEMO) {
    demoModule ??= import('./demoServer')
    return (await demoModule).demoRequest(path, init)
  }

  /* A bundle that does not know its server's address refuses, and never guesses the live
   * port. See `FALLBACK_BASE`. */
  if (base === FALLBACK_BASE) {
    throw new ServerError(
      'no_server_address',
      'This copy of the app does not know where its server is, so it sent nothing. ' +
        'Start the app again from the Mac.',
      0,
    )
  }

  const url = `${base}${path}`

  let response: Response
  try {
    response = await fetch(url, init)
    noteBoot(response)
    noteBuild(response)
    noteReachable(true)
  } catch {
    /* A READ THE APP ITSELF ABORTED (the screen was left) IS NOT A SERVER FAULT: no probe, no
     * reachability verdict, no ServerError for a screen to draw. */
    if (init?.signal?.aborted === true) throw new DOMException('The read was dropped.', 'AbortError')
    watch?.unanswered(init?.method ?? 'GET', path)
    /* INVENTED MESSAGE #1. `fetch` rejects without detail for a dead server, a wrong
     * address and a CORS refusal alike — the browser withholds which on purpose — so this
     * used to name the likeliest cause and the command that fixes it. The comment that stood
     * here predicted the defect below and shipped it anyway: "a preflight refusal reads
     * exactly like this, so a new method that the server's `Access-Control-Allow-Methods`
     * does not list will present as the server being down."
     *
     * IT IS NOT A GUESS ANY MORE, BECAUSE THE SERVER IS STILL ASKABLE. The browser withholds
     * the reason for THIS request; it does not stop us asking a different question. A write
     * from an origin the server does not know is refused by the BROWSER at the preflight —
     * measured on the rig, an unknown origin is answered `Access-Control-Allow-Methods:
     * GET, HEAD, OPTIONS` — so the request is never sent and the 403's own message, which names
     * the remedy, is never delivered to the page.
     *
     * `GET /status` settles it, and it is the one probe that can: no custom headers, so it
     * is a SIMPLE request and exempt from preflight, and it is the one read answered
     * `Access-Control-Allow-Origin: *` to every origin (D43). It therefore answers whenever the
     * server is up AT ALL — including from an origin that may not write. An answer here means the
     * server is alive and it is this ADDRESS that is being refused. A read can also land here
     * when its connection dropped, so a read's sentence does not say the address is refused.
     *
     * The distinction is worth a round trip on a path that has already failed, because the
     * two remedies point at different places. `unreachable` sends the operator to start a
     * server; on the phone that server is already running, and the shell's offline banner
     * is absent — off the very same ungated read — while the write claims it
     * is down. The app was contradicting itself at the moment it was least able to explain. */
    const answering = await serverAnswersReads()
    if (answering) {
      noteReachable(true)
      /* A dropped READ is no refusal of a change: nothing was being saved, and reads are answered from any address. */
      const read = (init?.method ?? 'GET').toUpperCase() === 'GET'
      throw new ServerError(
        'origin_blocked',
        read
          ? 'The server is running, but this page could not read from it. Try again. ' +
              'If it happens again, open the app at the address the Mac shows.'
          : 'The server is running, but it will not accept changes from this address. Nothing was saved. ' +
              'Open the app at the address the Mac shows.',
        0,
      )
    }
    noteReachable(false)
    throw new ServerError(
      'unreachable',
      'The server did not answer. It may not be running, so start it on the Mac, then try again.',
      0,
    )
  }

  let text: string
  try {
    if (asFile && response.ok) return await response.blob()
    text = await response.text()
  } catch {
    if (init?.signal?.aborted === true) throw new DOMException('The read was dropped.', 'AbortError')
    watch?.unanswered(init?.method ?? 'GET', path)
    /* The same code, because the remedy is the same one: the exchange did not complete and
     * the request should be repeated. For a capture, repeat it with the SAME capture_id —
     * this is precisely the lost-response case the retry guard exists for. */
    throw new ServerError(
      'unreachable',
      'The connection dropped before the server finished answering. Try again.',
      response.status,
    )
  }

  const body = parseJson(text)

  if (!response.ok) {
    const named = errorEnvelope(body)
    if (named !== null) throw new ServerError(named.code, named.message, response.status, named.data)
    /* Not from this server, then — a proxy, or a dev-server 404 from a misconfigured base
     * URL. The status line is all there is, so quote it with the URL that produced it
     * rather than inventing an explanation for a response nobody in this repo wrote. */
    throw new ServerError(
      'http_error',
      'Something between this page and the server refused the request. Try again, and if it repeats, restart the app on the Mac.',
      response.status,
    )
  }

  if (body === NOT_JSON) {
    /* INVENTED MESSAGE #2. A 2xx whose body is not JSON is a bug in the server or in
     * something sitting in front of it. Loud, per section 5.5, rather than returned as an
     * empty object that a screen renders as blanks. */
    throw new ServerError(
      'bad_response',
      'The server answered with something the app cannot read. Try again, and if it repeats, restart the app on the Mac.',
      response.status,
    )
  }
  return body
}

/* The reads are polled — the box list comes from /status — so they must not be answered
 * from the HTTP cache. The server sends no cache headers at all, which leaves the decision
 * to a heuristic; this takes it back. */
const NO_CACHE: RequestInit = { cache: 'no-store' }

/* Every function below casts rather than validating field by field.
 *
 * The alternative — a runtime schema check per route — was rejected because it is a second
 * copy of a contract that lives one directory away in this same repo, and a second copy is
 * a thing that drifts. What it would catch is the server changing shape, which is a bug in
 * `server/capture_server.py` that T7 is the right place to catch; what it would cost is a
 * validator to maintain in step with every field the pipeline adds to a card. This is a LAN
 * tool talking to a process on the same Mac, not a client parsing input from a stranger.
 */

/** Counts, store health, and the boxes already in use. */
export async function getStatus(): Promise<ServerStatus> {
  const gen = writeGen
  const status = (await request('/status', NO_CACHE)) as ServerStatus
  if (gen === writeGen) lastStatus = { at: Date.now(), status }
  return status
}

/* THE SHELL'S LAST `/status`. The shell polls it every 15s and every `getStatus` lands here, so a
 * screen that opens a moment after one asks for no read of its own. */
let lastStatus: { at: number; status: ServerStatus } | null = null

/** The last `/status` if it is younger than `maxAgeMs`, else a read. For a screen's mount; a
 *  screen re-reading after its own write calls `getStatus`. */
export async function getRecentStatus(maxAgeMs = 5000): Promise<ServerStatus> {
  if (lastStatus !== null && Date.now() - lastStatus.at < maxAgeMs) return lastStatus.status
  return getStatus()
}

/** The whole card map. Keyed `"<box>/<index>"`. */
export async function getInventory(): Promise<Inventory> {
  return (await request('/inventory', NO_CACHE)) as Inventory
}

/** One box's cards, in the same per-card shape as `getInventory()` — same `InventoryCard`
 *  fields, same decoration. `boxes` is never present (nothing under `app/src` reads
 *  `Inventory.boxes`; `getBoxes()` is the box registry's one reader) and `listings` is
 *  narrowed to this box's own SKUs, which is every listing a screen holding one box can
 *  address (D192). */
export async function getInventoryBox(box: number): Promise<Inventory> {
  return (await request(`/inventory/${box}`, NO_CACHE)) as Inventory
}

/** The newest-captured, identified, on-hand cards, in `getInventory()`'s own per-card shape
 *  — Home's hero deck (D192, item 2), a lean top-K route rather than the whole card map.
 *  `boxes` and `listings` never ride along here; nothing under `app/src` reads either off
 *  this response. */
export async function getRecentCards(limit: number): Promise<{ cards: Record<string, InventoryCard> }> {
  return (await request(`/inventory/recent?limit=${limit}`, NO_CACHE)) as {
    cards: Record<string, InventoryCard>
  }
}

/** Every captured card's `captured_at`, `box` and `state`, keyed like `getInventory()` and
 *  nothing more: Home's history ribbon clusters sittings from these (`storeHistory.sittings`),
 *  and the hero deck's top-K read cannot answer it. */
export async function getCaptureHistory(): Promise<{ cards: Record<string, CaptureStamp> }> {
  return (await request('/inventory/history', NO_CACHE)) as { cards: Record<string, CaptureStamp> }
}

/** Every on-hand copy of the given SKUs, store-wide, in `getInventory()`'s own per-card
 *  shape — DEBT27, site 1. `Orders.tsx:indexStore` is the one caller: it needs
 *  EVERY copy of a card, not only the ones the resolver's own picks name, because a line
 *  stops drawing picks the moment it is filled while the store may hold many more.
 *
 *  A BOX-SCOPED FETCH WAS THE IDEA REJECTED HERE, not merely one considered: the copies this
 *  screen needs are, by the feature's own design, expected to sit in boxes no resolver pick
 *  names at all, so there is no set of boxes this client could send that would be safe to
 *  narrow to. `server/capture_server.py:do_inventory_copies`'s own docstring is the
 *  argument for why the SERVER's derived box set is sound where a client-guessed one is not.
 *
 *  `skus` MAY NOT BE EMPTY — the route refuses `skus_required` on one, so callers gate on a
 *  non-empty set themselves rather than round-tripping to learn that.
 *
 *  `captures` NAMES SOLD CARDS TO ANSWER TOO, by capture id: the copies pulled for a canceled order,
 *  which `Orders.tsx` lists to put back. Every other sold card stays left out.
 *
 *  WRITE-SHAPED BUT WRITES NOTHING: a POST because the SKU list is too big for a query
 *  string, exactly `fetchOrders`'s own reason. `do_inventory_copies` opens `Store().read()`,
 *  never `Store().write()` — no `screen-freshness.mjs` re-read or invalidation is owed.
 *
 *  `listings` RIDES ALONG THE SAME WAY `getInventoryBox`'s DOES (the market-and-listings
 *  parity task): narrowed server-side to the SKUs the scan actually matched, never to
 *  every SKU this store has ever listed — `Orders.tsx` reads it into the same
 *  `Record<string, Listing>` shape `#/inventory` already threads into `CardDetailsSection`. */
export async function getInventoryCopies(
  skus: readonly string[],
  captures: readonly string[] = [],
): Promise<Pick<Inventory, 'cards' | 'listings'>> {
  return (await request(
    '/inventory/copies',
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(captures.length === 0 ? { skus } : { skus, captures }),
    },
    true,
  )) as Pick<Inventory, 'cards' | 'listings'>
}

/**
 * Take a photo into the next position in a box.
 *
 * The argument is camelCase and the wire is snake_case; the mapping happens here and only
 * here. That inconsistency is deliberate — the wire types in types.ts keep the server's own
 * field names so a screen can be held against `inventory.json`, while this is an ordinary
 * TypeScript call site with no record on the other side of it.
 *
 * `imageBase64` is RAW base64 with no `data:` prefix, which is what
 * `useCamera.grabFrameJpeg()` returns. This module does not helpfully strip a prefix if one
 * arrives: the server refuses it as `image_invalid`, loudly and at the first capture, and a
 * client that quietly accepted both shapes would let the wrong one spread to every caller.
 *
 * `captureId` is REQUIRED, not defaulted. Minting one inside this function would be worse
 * than not having the guard at all, because every call would carry a different id and the
 * replay path would never fire while looking like it was covered. The id must be held by
 * the caller across a retry of the SAME photo — that is what makes a lost response
 * recoverable: the server returns the original card with `created: false` and burns no
 * index. It is one request retried, never a queue (section 5.5), and the retry is the
 * operator pressing again rather than anything this module does on its own.
 */
export async function capture(input: {
  box: number
  imageBase64: string
  /* REQUIRED, unlike the two claims below it, and the asymmetry is D21's. A finish or a
   * set hint the operator did not set is a real state — no claim — with a ladder underneath
   * it that infers one. There is no ladder that infers a game, so a missing game is not "no
   * claim", it is "no export", and every consumer downstream would have nothing to join
   * against. The picker always has an answer, so this argument always has one too.
   *
   * `string` and not a union: the registry is served by `GET /games` and never mirrored on
   * this side, so the app has no compile-time list of games to narrow against. The server
   * refuses an unregistered key as `game_invalid`. */
  game: string
  setHint?: string
  /* D3 rung 1's finish claim, and A LIST since the amendment of 2026-08-23 — one member
   * determines, two or more filter the candidate rows and let the rungs below choose within
   * what survives. The server still accepts a bare string and reads it as one member (every
   * record written before the amendment carries one, and there is no migration), but nothing
   * on this side sends one any more: `FinishClaim` is the array, so the one shape the screen
   * can hold is the one shape the wire gets. An empty or absent claim is no claim at all. */
  variant?: readonly Finish[]
  /* D23's multi-select stack claim: the exact Rarity cells of the chosen game, as `GET
   * /games` spells them. A LIST on the wire — the server refuses a bare string as
   * `rarity_claim_invalid` rather than iterating it into six one-letter rarities, and an
   * empty or absent list is no claim at all: no key is sent, nothing lands on the record,
   * and the ladder walks exactly as it did before the field existed. */
  rarityClaim?: readonly string[]
  captureId: string
  /* C10's product claim: which sealed product this code card came out of. Optional and
   * NEVER defaulted — `undefined` sends no key at all, so the sidecar records no product and
   * the Codes screen counts the card as unclaimed rather than filing it as a booster. Only
   * the game named by `GameRegistry.product_game` uses it; sending it for another game is
   * refused by the server as `product_invalid` rather than ignored. */
  product?: string
  /** THE SECTION TO FILE INTO, by its divider key (`docs/specs/subbox-capture.md` 1.2) — the
   *  Capture screen's own picked section (UX-190, sub-box capture). Omitted, exactly like the
   *  three claims above, is a real and different request: the store fills at the back of the
   *  box, as every capture did before this field existed. Never an index — the store still
   *  picks the position; this only says which section it picks it in. */
  section?: string
  /** THE BOX'S LAYOUT TOKEN, required alongside `section` (subbox-capture.md 1.2, the Opus
   *  review's first finding) — read off `BoxRecord.layout_token` at the moment the pick was
   *  made. A re-space between then and now answers 409 `section_gone` rather than risk a
   *  stale key silently naming the wrong section. Omitted along with `section`. */
  layoutToken?: string
}): Promise<CardSummary> {
  const payload: Record<string, string | number | readonly string[]> = {
    box: input.box,
    image: input.imageBase64,
    capture_id: input.captureId,
    game: input.game,
  }
  if (input.section !== undefined) payload.section = input.section
  if (input.layoutToken !== undefined) payload.layout_token = input.layoutToken

  /* Omitted rather than sent empty, matching `sidecar_payload`'s rule on the other side:
   * the file stays a record of claims the operator actually made (D3 rung 1). The server
   * treats absent and null alike, so this costs nothing and keeps the two in step.
   *
   * `note` IS NOT SENT HERE AT ALL, and its absence is a decision rather than an omission.
   * It is free text a human types, the feeder emits a card every ~623 ms, and a control
   * that had to be filled in before the shutter would put a keyboard on the critical path
   * of the run. It goes through `updateCard` afterwards, against a position that exists. */
  const hint = input.setHint?.trim()
  if (hint) payload.set_hint = hint
  if (input.variant && input.variant.length > 0) payload.variant = input.variant
  if (input.rarityClaim && input.rarityClaim.length > 0) payload.rarity_claim = input.rarityClaim
  if (input.product) payload.product = input.product

  /* 201 on a new card, 200 on a replay. Neither is inspected: `created` in the body says
   * the same thing in the shape the screen already reads. */
  return (await request('/capture', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  })) as CardSummary
}

// ------------------------------------------------------------------------- the card aim

/** The aim a card write sends, off any row that carries the card. A row with no `cid` sends
 *  an empty one, and the server refuses it (`cid_required`) in its own words. */
export function cardAim(card: { box: number; index: number; cid?: string | null }): CardAim {
  return { box: card.box, index: card.index, cid: card.cid ?? '' }
}

/** A list of cards on the wire: the indices, and one `cid` per index in the same order. */
function aimedList(cards: readonly CardAim[]): { indices: number[]; cid: string[] } {
  return { indices: cards.map((c) => c.index), cid: cards.map((c) => c.cid) }
}

/** The card a Map gap names, as `before_card` carries it. */
function gapCard(card: CardAim | null): { index: number; cid: string } | null {
  return card === null ? null : { index: card.index, cid: card.cid }
}

/** A route under one card's position. Reads use it bare; a write goes through `cardWrite`. */
function cardPath(root: 'inventory' | 'review', box: number, index: number, tail: string): string {
  return `/${root}/${box}/${index}${tail}`
}

/** One write to one card's position. THE ONE PLACE the path and the aim are put together,
 *  so no write can leave the `cid` out. */
async function cardWrite(
  root: 'inventory' | 'review',
  at: CardAim,
  action: string,
  body: Record<string, unknown>,
  method: 'POST' | 'PUT' = 'POST',
): Promise<unknown> {
  const path = cardPath(root, at.box, at.index, action)
  const init = { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...body, cid: at.cid }) }
  /* The verb is a literal in each call: `scripts/screen-freshness.mjs` reads it to know a write. */
  return method === 'PUT' ? request(path, { method: 'PUT', ...init }) : request(path, { method: 'POST', ...init })
}

/**
 * Correct a capture claim on one card that already exists.
 *
 * THIS ROUTE CORRECTS AND NEVER CREATES. A position with no record answers `card_not_found`
 * rather than being invented, which is what makes it safe to call from a screen holding a
 * position it read a moment ago.
 *
 * A FIELD LEFT OUT IS LEFT ALONE; A FIELD SENT `null` IS CLEARED. Those are two different
 * requests and this function keeps them apart with `in` rather than a truthiness test — a
 * screen clearing a set hint back to no claim sends `null` and means it, and folding that
 * into "absent" would make the claim unclearable. `game` has no null form: D21 makes it
 * required, so there is nothing to clear it to.
 *
 * `note` IS THE ONE CLAIM THAT IS ONLY EVER SET HERE. The capture body does not carry it,
 * deliberately: the operator types it AFTER the shutter, against a card that is already
 * photographed and recorded, so a keyboard never sits on the critical path of a feeder run.
 * A card whose note arrives a minute later — or never — is a perfectly good record.
 *
 * IT REWRITES THE SIDECAR TOO, server-side, and that is why a correction made here reaches
 * the variant ladder: `cli/cmd_identify.py` builds its card from the sidecar and not from
 * `inventory.json`.
 */
export async function updateCard(
  at: CardAim,
  fields: {
    setHint?: string | null
    /** D3's finish claim, a list since 2026-08-23. `null` CLEARS it, which is why the union
     *  keeps a null the capture argument above does not need: `'variant' in fields` is what
     *  decides whether the key is sent at all, and a key present with null is the clear. */
    variant?: readonly Finish[] | null
    game?: string
    /** D23's stack claim. IT WAS MISSING HERE while the route had always accepted it —
     *  `PUT_FIELDS` is built from `master.CAPTURE_CLAIM_FIELDS`, which has carried
     *  `rarity_claim` since the claim shipped, so the one claim a correction is most likely
     *  to be ABOUT was the one no screen could correct. */
    rarityClaim?: string[] | null
    /** C10/D70's product claim: which sealed product this code card came out of. A key out of
     *  `GET /games`'s `products`, and `null` CLEARS it back to no claim.
     *
     *  IT WAS SETTABLE AT CAPTURE AND CORRECTABLE NOWHERE, which is `rarityClaim`'s note one
     *  claim later and with more riding on it: the route has accepted `product` since D70,
     *  `#/codes` draws a banner counting the codes that carry none, and neither lane will
     *  take one — so the claim the product most needs corrected was the one no screen could
     *  write.
     *
     *  A KEY OUTSIDE THE VOCABULARY IS THE SERVER'S REFUSAL TO MAKE (`product_invalid`, 400),
     *  not this function's. Checking it here would give the vocabulary a second home that has
     *  to agree with `codes/products.py`, and every screen that offers the picker is served
     *  the real one by `GET /games`. */
    product?: string | null
    note?: string | null
  },
): Promise<CardSummary> {
  const payload: Record<string, string | readonly string[] | null> = {}
  if ('setHint' in fields) payload.set_hint = fields.setHint ?? null
  if ('variant' in fields) payload.variant = fields.variant ?? null
  if ('game' in fields && fields.game !== undefined) payload.game = fields.game
  if ('rarityClaim' in fields) payload.rarity_claim = fields.rarityClaim ?? null
  if ('product' in fields) payload.product = fields.product ?? null
  if ('note' in fields) payload.note = fields.note ?? null

  return (await cardWrite('inventory', at, '', payload, 'PUT')) as CardSummary
}

/**
 * Undo: remove one card's record, sidecar and photo.
 *
 * Takes the position explicitly rather than meaning "the newest". The server refuses
 * anything but the newest card in that box, and names in the refusal which position IS
 * undoable — but the screen has to show what it is about to delete before it is pressed
 * (section 5.4: an undo you can aim, not one you fire hopefully), and a call that could
 * only say "newest" gives it nothing to show.
 *
 * Repeated calls walk backwards one card at a time. That falls out of the newest-only rule
 * rather than needing anything here.
 *
 * It deletes; it does not tombstone (D10). One tap and no dialog is the owner's ruling, on
 * the grounds that the card is still physically in your hand — the remedy for a wrong undo
 * is to photograph it again.
 */
export async function undoCapture(at: CardAim): Promise<{ deleted: string; on_hand: number; dividers_moved?: DividerMove[] }> {
  const aim = `?cid=${encodeURIComponent(at.cid)}`
  return (await request(cardPath('inventory', at.box, at.index, aim), { method: 'DELETE' })) as {
    deleted: string
    // D58's counted number for the box, after this undo — see `RemoveResult.on_hand`'s own
    // note (R1c/R1d).
    on_hand: number
    dividers_moved?: DividerMove[]
  }
}

/**
 * Replace the photo and sidecar at an existing position. The record is untouched.
 *
 * D26's re-shoot in place: a bad photograph discovered later than D10's undo can reach —
 * undo walks back only the newest capture — gets new bytes at the SAME position, position
 * label unchanged, allocator never involved. NOT A DELETE, NOT A CAPTURE, and irreversible
 * in one specific way: the old bytes are replaced, not archived (an archived copy under the
 * capture root would be scanned as a capture and billed as one), so the remedy for a wrong
 * re-shoot is another re-shoot.
 *
 * IT CANNOT CARRY A CORRECTION, by the server's own refusal (`field_not_settable`): the
 * sidecar is rebuilt from the RECORD, never from the request, so changing what the operator
 * said about the card stays `updateCard`'s job with its `corrected` history line. This call
 * changes the picture and nothing else.
 *
 * `imageBase64` is RAW base64 with no `data:` prefix, exactly as `capture` takes it and for
 * its reason: the server refuses a prefixed blob as `image_invalid`, loudly, rather than
 * letting two shapes spread. `captureId` is REQUIRED and is the NEW photograph's — one id
 * per photograph, minted fresh (`newCaptureId`) and held by the caller across any retry of
 * the SAME bytes, which is what makes a lost response a recognisable replay instead of a
 * second write.
 *
 * The refusals worth branching on are `card_sold` and `card_retired` — a photo of a card
 * that left is a photo of nothing, and for a sold card the stored photo is the dispute
 * record — but the screen that offers this control should not draw it for either state in
 * the first place, for the reason `restores_to` taught twice: a control whose only
 * behaviour is a refusal. `capture_id_in_use` means the id names another card's photograph;
 * mint a new one rather than retrying with it.
 */
export async function reshootPhoto(at: CardAim, imageBase64: string, captureId: string): Promise<CardSummary> {
  return (await cardWrite('inventory', at, '/photo', { image: imageBase64, capture_id: captureId })) as CardSummary
}

// --------------------------------------------------------- the standing queues, and D4's answer

/**
 * Both standing queues, in the order they are meant to be worked.
 *
 * THE ORDER IS THE PAYLOAD'S WHOLE POINT AND IS NEVER RECOMPUTED ON THIS SIDE.
 * `store/queues.py:Queue.open_entries` sorts priced first and descending, unpriced last, then
 * box-walk order — the same sort every run report has already printed. An app-side re-sort
 * would be a second copy of `QueueEntry.sort_key` one edit away from disagreeing with the
 * report the owner read before he opened the screen.
 *
 * Cleared entries are absent rather than flagged: the route serves `open_entries`, which is
 * "what is left to do", and an answered card is not that.
 *
 * Two lists and not one. The split is the point (`store/queues.py`): main is work, parked is
 * the low-value queue an unidentifiable card may never be worth a tap on. Concatenating them
 * here would put the merge in the one module that cannot see why they are separate — the
 * screen does it, deliberately and in one function it can argue for.
 */
export async function getQueues(): Promise<QueueSnapshot> {
  return (await request('/queues', NO_CACHE)) as QueueSnapshot
}

/**
 * D4's one-tap choice: one candidate row, chosen, written onto the card.
 *
 * `condition` TRAVELS WITH `sku` EVEN THOUGH THE SKU IMPLIES IT, and this client does not
 * derive it. The route checks the pair against the row it offered, so that a screen drawn
 * from a queue file a later join has rewritten is caught rather than obeyed; a condition
 * composed here would be self-consistent every time and would turn a stale click into a
 * wrong finish on a real card. Both values are copied off the row that was pressed.
 *
 * The refusals worth branching on are `already_answered` and `not_in_queue` — the two-device
 * case (D5, D13) and a client asking about the wrong card. They are two codes rather than one
 * because the remedies differ, and the screen reads `ServerError.code` to tell them apart.
 * `card_departed` refuses an answer, and its undo, for a card that has left.
 *
 * Answers one entry, never a batch. `Store.write()` takes the file lock per call, so a caller
 * that fires several at once stacks writes against a lock and gets their failures back out of
 * order — the review screen serialises for exactly that reason.
 *
 * READ `restores_to` ON THE ANSWER BEFORE DRAWING AN UNDO, which is the whole reason this now
 * returns a named type rather than the one field it used to. Null is the server saying in
 * advance that `undoAnswer` below will refuse. Present is the pair the reversal puts back, and
 * both of its members are null for the ordinary case of a card that carried no SKU before —
 * so it is read as present-or-null and never for its contents.
 */
export async function answerReview(answer: ReviewAnswer): Promise<AnswerResult> {
  const { sku, condition, fromCatalog } = answer
  // `from_catalog` is sent only when it is true. The route allowlists the field either way,
  // but an ordinary answer that carried `from_catalog: false` would put a flag about D77 on
  // every one of the thousands of answers that have nothing to do with it.
  return answerCall(answer, fromCatalog ? { sku, condition, from_catalog: true } : { sku, condition })
}

/**
 * What this card COULD be, out of the export it was actually joined against (D77).
 *
 * FREE, READ-ONLY, AND IT ANSWERS THE DEAD END. A queue entry with no candidate rows could
 * not be answered at all — the route refuses it as `no_candidates` — so the only moves were
 * skip, which writes nothing and asks again next session, and stand-down, which closes the
 * question rather than answering it. The row was in the export the whole time.
 *
 * AN EMPTY QUERY IS LEGAL AND IS THE ARRIVING-AT-THE-CARD CASE: the server suggests from the
 * card's own read, so the screen shows what it could have been before anyone types. A query
 * searches by name, collector number or SKU.
 *
 * IT OFFERS AND NEVER WRITES. Choosing one of these rows still goes through `answerReview`,
 * and the server still re-reads the row before it writes anything.
 */
export async function reviewCatalog(
  box: number,
  index: number,
  query: string,
): Promise<CatalogLookup> {
  const at = cardPath('review', box, index, `/catalog?q=${encodeURIComponent(query)}`)
  return (await request(at, NO_CACHE)) as CatalogLookup
}

/* One route in both directions — `POST /review/<box>/<index>/answer`, with `{"undo": true}` to
 * take the answer back. The same shape `sale()` below has, deliberately: two exported functions
 * over one private call, because a boolean at the call site reads as `answerCall(box, index,
 * true)` and the reader has to come here to learn which way that goes.
 *
 * A BODY IS ALWAYS SENT AND IS NEVER EMPTY. `_body()` refuses an empty request as
 * `body_required` uniformly for every write this server answers; the undo's is two characters
 * of flag.
 *
 * THE TWO DIRECTIONS TAKE DIFFERENT BODIES AND THE SERVER ENFORCES THAT. An undo carrying a SKU
 * refuses as `field_not_settable` rather than being obeyed with the SKU ignored, so a client
 * that has confused the two is told rather than being handed a write it did not mean. That is
 * why this takes a body rather than a flag: there is no one shape to compose here.
 *
 * THE RESULT IS TYPED FOR BOTH, and `restores_to` is the field that makes it worth typing at
 * all — see `AnswerResult` in types.ts. It was `{ answered: string }` until the undo existed,
 * which is `SaleResult`'s own history repeating: a route computing a field deliberately, and a
 * cast on this side quietly discarding it. */
async function answerCall(at: CardAim, body: Record<string, unknown>): Promise<AnswerResult> {
  return (await cardWrite('review', at, '/answer', body)) as AnswerResult
}

/* One route in both directions — `POST /review/<box>/<index>/stand-down`, with
 * `{"undo": true}` to put the question back. `answerCall`'s shape on the control
 * docs/DESIGN.md asked for by name and D37 settles: close a queued question WITHOUT
 * answering it, leaving the card untouched in its slot.
 *
 * THE TWO DIRECTIONS TAKE DIFFERENT BODIES AND THE SERVER ENFORCES THAT, as everywhere else
 * in this module: an undo carrying a reason refuses as `field_not_settable` rather than being
 * obeyed with the reason ignored.
 *
 * THE REFUSAL WORTH BRANCHING ON IS `not_stood_down` ON A REVERSAL, and it carries two
 * different facts under one code. Either the entry is already waiting — success in the same
 * sense `not_sold` is — or the question was closed by an ANSWER rather than a stand-down, and
 * this control may not reach it: taking back a real identification through the un-dismiss
 * button is the one thing this route refuses on principle. The message says which. */
async function standDownCall(at: CardAim, body: Record<string, unknown>): Promise<StandDownResult> {
  return (await cardWrite('review', at, '/stand-down', body)) as StandDownResult
}

/**
 * Close a queued question without answering it: the card is untouched, only the flag drops.
 *
 * D37. NOT AN ANSWER AND NOT A RETIREMENT — the card keeps its slot, its photograph and its
 * place in the box walk. Until `undoStandDown`, or a correction or confirm, brings it back, no
 * join asks about it and no send carries it: `Queue.upsert` refuses to re-queue a position a
 * human has cleared.
 *
 * THE REASON IS REQUIRED, which is docs/DESIGN.md's wording and not a preference — "a real
 * defer that RECORDS A REASON". It is also the instrument that file says has never been read:
 * without it, nothing can ever say which questions get waved off or why.
 */
export async function standDown(at: CardAim, reason: StandDownReason): Promise<StandDownResult> {
  return standDownCall(at, { reason })
}

/**
 * Put a stood-down question back on the screen. The twenty-second window's other half.
 *
 * It puts back only the queue entry (the flag and the reason), because that is all the
 * stand-down wrote — no SKU, no state, no count. Refuses `not_stood_down` when the question
 * was closed by an answer.
 */
export async function undoStandDown(at: CardAim): Promise<StandDownResult> {
  return standDownCall(at, { undo: true })
}

/**
 * Take one review answer back. D28's twenty-second undo, server side.
 *
 * READ `restores_to` ON THE ANSWER BEFORE DRAWING THE CONTROL THAT CALLS THIS. It is null when
 * the server has already decided the reversal will refuse — the answered SKU is out of this Mac
 * (`undo_too_late`), or `history.jsonl` cannot say what the answer replaced
 * (`answer_origin_unknown`) — and offering an undo whose only behaviour is that refusal is the
 * defect `SaleResult` records as having shipped twice.
 *
 * THERE IS NO EXPIRY ON THE ROUTE AND NONE HERE. The twenty seconds are how long the control
 * stays on screen, which is `ReviewQueue.tsx`'s decision and is made there — the same split
 * `undoSale` describes below, and the owner's ruling for this screen: screen-held now,
 * server-enforced only if it bites.
 *
 * WHAT COMES BACK IS THE CARD WAITING AGAIN. Every queue entry the answer cleared is reopened,
 * so the position is in `GET /queues` once more; the SKU and condition on the card go back to
 * whatever they were before the answer, which for most queued cards is nothing at all. The two
 * refusals worth branching on are `not_answered` — the reversal already happened, here or on
 * the other device — and `not_in_queue`, where a later run released the entry entirely.
 */
export function undoAnswer(at: CardAim): Promise<AnswerResult> {
  return answerCall(at, { undo: true })
}

/**
 * Correct a card that was answered onto the WRONG catalog row — `POST
 * /inventory/<box>/<index>/correct` (D252).
 *
 * THE GAP `undoAnswer` LEAVES: its own `undo_too_late` refuses the moment the wrong SKU has
 * gone out — pushed, staged or live — which for a real mistake is usually already true. This
 * route rewrites an identified card's SKU to a different catalog row regardless of the queue,
 * and the server never takes `sku` on the wire's word: it is re-read from the card's own
 * export, exactly as a D77 `fromCatalog` answer's row is.
 *
 * THE OLD SKU IS RELEASED BY ONE COPY, `released` says by which stage, and nothing here
 * touches TCGplayer — the next live reconcile is what tells the operator what to go and
 * lower.
 */
export function correctAnswer(at: CardAim, sku: string): Promise<CorrectResult> {
  return correctCall(at, { sku })
}

/**
 * Take one correction back. Refuses `undo_too_late` the same way `undoAnswer` does — read on
 * the SKU the card carries NOW — and `not_corrected` once the card has moved on: a second
 * correction, or a fresh answer, since this one.
 */
export function undoCorrectAnswer(at: CardAim): Promise<CorrectResult> {
  return correctCall(at, { undo: true })
}

async function correctCall(at: CardAim, body: Record<string, unknown>): Promise<CorrectResult> {
  return (await cardWrite('inventory', at, '/correct', body)) as CorrectResult
}

/**
 * Confirm a held card's own listing as the right card — `POST /inventory/<box>/<index>/confirm`
 * (`docs/specs/identity-follows-sku.md` §8.1).
 *
 * THE SIBLING CASE `correctAnswer` DOES NOT REACH: a card whose SKU is already right but whose
 * drawn name is the camera's, not the listing's (`identity_source: 'read'`) — the owner's own
 * examples are a misread "Rell" and "Jax". This route takes NO `sku`: the listing already on
 * the card is what gets confirmed, never a new one, which is the one thing that tells this
 * press apart from `correctAnswer` at the call site as much as on screen.
 *
 * REFUSES `card_not_found`, `card_departed`, `not_identified`, `already_confirmed` or
 * `sku_unknown` — `CardHero.tsx`'s own control is offered only where none of the four
 * conflicts would fire, the same discipline `ListingCorrection`'s `eligible` already keeps for
 * `correctAnswer`.
 */
export function confirmIdentity(at: CardAim): Promise<ConfirmResult> {
  return confirmCall(at, {})
}

/**
 * Take one confirm back — `{"undo": true}` on the same route, D28's shape once more. Refuses
 * `not_confirmed` once the card has moved on: a second confirm, a correction, or a fresh
 * answer, since this one.
 */
export function undoConfirmIdentity(at: CardAim): Promise<ConfirmResult> {
  return confirmCall(at, { undo: true })
}

async function confirmCall(at: CardAim, body: Record<string, unknown>): Promise<ConfirmResult> {
  return (await cardWrite('inventory', at, '/confirm', body)) as ConfirmResult
}

/**
 * Answer a homogeneous group of queued cards in one write — `POST /review/group-answer`,
 * docs/decisions/'s "A homogeneous queue may be answered as a group" (the entry that
 * reopens D4's one-card-at-a-time, narrowly).
 *
 * EACH CARD IS ANSWERED WITH ITS OWN SINGLE CANDIDATE, and every element's pair is copied
 * off that card's own lone row exactly as `answerReview` copies a single one — the route
 * re-validates each against its own queue entry with the single answer's own refusals, so
 * a group drawn from a queue file a later join has rewritten is caught rather than obeyed.
 *
 * ALL OR NOTHING, WHICH IS THE PART A CALLER MUST NOT PAPER OVER. A group with one refused
 * member refuses whole with nothing written: `group_entry_refused` when the store has moved
 * past the screen (reload and re-filter — every failing position is named with its own code
 * in the message), `group_not_uniform` when the group never qualified (mixed reasons, an
 * entry with more than one row, mixed conditions — those cards are answered one at a time).
 * So a resolved promise means every position landed, and a rejected one means none did;
 * there is no partial state for a screen to reconcile.
 *
 * `facts` are the clarifications in force, and each card sent with them offers several rows that the facts rule down to
 * the one sent. A clarified group may span more than one reason code.
 *
 * THE REVERSAL IS NOT ON THIS ROUTE. Every member gets its own `answered` history line, so
 * `undoAnswer` above reverses any of them exactly as if it had been answered alone — the
 * screen holding the group receipt loops it per position, which is what lets a partial
 * REVERSAL report per position instead of pretending a group has one outcome. Read each
 * member's `restores_to` before drawing that receipt: the contract is `answerReview`'s,
 * per member.
 */
export async function answerReviewGroup(
  answers: readonly ReviewAnswer[],
  facts: readonly ClarifyFact[] = [],
): Promise<GroupAnswerResult> {
  return (await request('/review/group-answer', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      /* Rebuilt field by field rather than passed through, so a caller's wider object —
       * a row with its label, say — cannot leak extra keys onto the wire, where the route
       * refuses them as `answer_invalid` and the whole group with them. */
      answers: answers.map(({ box, index, cid, sku, condition }) => ({ box, index, cid, sku, condition })),
      /* The clarifications the rows were chosen under. The route checks that they leave each card the one row sent. */
      ...(facts.length === 0 ? {} : { facts: facts.map(({ field, value }) => ({ field, value })) }),
    }),
  })) as GroupAnswerResult
}

// ------------------------------------------------------------------------------ mark sold

/* One route in both directions — `POST /inventory/<box>/<index>/sold`, with `{"undo": true}`
 * to reverse. Two exported functions over one private call, because a boolean at the call
 * site reads as `sale(box, index, true)` and the reader has to come here to learn which way
 * that goes.
 *
 * A body is sent even for the sale, which carries nothing: `_body()` refuses an empty request
 * as `body_required`, uniformly for every write this server answers. Two characters on the
 * wire buys one set of rules about request size and encoding rather than two.
 *
 * NO REFUSAL IS SOFTENED HERE, and `already_sold` is the one that proves the rule rather than
 * the one that bends it. It reads like `not_sold`'s twin — both are the server saying the card
 * is already in some state — but they are not twins, and the Fulfillment view's ruling covers
 * only one of them. `not_sold` on a reversal means the card is not sold, which is what the
 * caller wanted. `already_sold` on a SALE means somebody else sold that copy, and answering it
 * as success hands the caller an undo that would reverse the other device's real sale (D13:
 * two devices, one store). That distinction belongs to the screen that draws the undo, so this
 * module does what it does for every other route — throws `ServerError` carrying the server's
 * own code and message — and each caller applies its own reading where the reason for it is
 * written down.
 *
 * `restores_to` COMES BACK WITH THE ANSWER AND IS THE CALLER'S TO ACT ON. See `SaleResult` in
 * types.ts for what it means and for the two casts that used to discard it.
 */
/** The sale an undo takes back, as its wire field. A card with no `state_at` names none. */
const saleNamed = (at: SaleAim) => (typeof at.state_at === 'string' ? { state_at: at.state_at } : {})

async function sale(at: SaleAim, undo: boolean, stillHere = false): Promise<SaleResult> {
  const body = stillHere ? { still_here: true, ...saleNamed(at) } : undo ? { undo: true, ...saleNamed(at) } : {}
  return (await cardWrite('inventory', at, '/sold', body)) as SaleResult
}

/**
 * Mark one copy sold. D10: sold is a state, never a removal — the record stays, the position
 * stays, and the position is never reused, so a printed label is still true a year later.
 *
 * ONE COPY, NOT ONE SKU. D7 keeps every copy as its own position with its own photo precisely
 * so an order pull can mark one of them sold and leave the rest listed. The position in the
 * path is the whole of the selection.
 *
 * READ `restores_to` ON THE ANSWER BEFORE DRAWING AN UNDO. It is null when the store's history
 * cannot say what state this card was in before the sale, and a null there is the server
 * telling the caller in advance that the reversal below will refuse.
 */
export function markSold(at: CardAim): Promise<SaleResult> {
  return sale(at, false)
}

/**
 * Put a sold copy back to the state it was in. The server half of docs/DESIGN.md's undo.
 *
 * There is no expiry on the route and none here: a server-side deadline would fail the
 * reversal exactly when the network was slow. What the design's ">= 10s" governs is how long
 * the control stays on screen, which is the calling screen's decision and is made there.
 *
 * The state that comes back is read out of `history.jsonl` rather than guessed — a card sold
 * out of `pushed` returns to `pushed`. When the log cannot say, the route refuses as
 * `sold_origin_unknown` rather than defaulting to `live`. That refusal is predictable at the
 * moment of the sale: `markSold` answers `restores_to: null` for exactly the cards this will
 * refuse, so a screen that reads it never draws a control whose only outcome is that message.
 *
 * `restores_to` on THIS answer is always null, and means nothing beyond "there is nothing left
 * to reverse". Do not read it as a second undo being available.
 */
export function undoSale(at: SaleAim): Promise<SaleResult> {
  return sale(at, true)
}

/**
 * "This card is still here" (`docs/specs/undo.md` UN-7). The fix after a sale is built on:
 * `undoSale` refuses `sale_built_on` once the card's photo is cleared or its order has
 * shipped or closed, and this puts the card back anyway. A shipped order keeps its count:
 * the card's id comes off the line as a hand-fill, so `order_released` stays null.
 */
export function saleStillHere(at: SaleAim): Promise<SaleResult> {
  return sale(at, true, true)
}

/** What `saleStillHere` did to the order, as the sentence that follows "is back in stock": the server's own
 *  answer (`order_effect`), never a guess. Empty for a card no order held. */
export function stillHereOrderNote(effect: SaleResult['order_effect']): string {
  if (effect === 'filled_by_hand') return ' The order it was pulled for is now marked filled by hand.'
  return effect === 'released' ? ' The order it was pulled for no longer counts it.' : ''
}

// ---------------------------------------------------------------------------- retire, both ways

/* One route in both directions — `POST /inventory/<box>/<index>/retire`, with
 * `{"undo": true}` to reverse. `sale()`'s shape on `sold`'s sibling (D26: a copy that left
 * inventory WITHOUT a sale — pulled, damaged, lost or given away — record kept, gap
 * permanent), and a private call under two exported functions for `sale()`'s own reason: a
 * boolean at the call site reads as `retirement(box, index, true)` and the reader has to
 * come here to learn which way that goes.
 *
 * THE TWO DIRECTIONS TAKE DIFFERENT BODIES AND THE SERVER ENFORCES THAT. The recording
 * direction carries the reason and nothing else; the reversal carries the flag and nothing
 * else. An undo that also names a reason refuses as `field_not_settable` rather than being
 * obeyed with the reason ignored — the same rule the review answer's undo applies, and the
 * reason this takes a body rather than composing one shape for both.
 *
 * NO REFUSAL IS SOFTENED HERE, matching every other route in this module. The codes worth
 * branching on: `already_retired` on a retirement is the other device's retirement (D13) —
 * the sibling of `already_sold`'s ruling, and no undo may be offered because it would
 * reverse a departure this device never recorded; `not_retired` on a reversal is success in
 * the same sense `not_sold` is — the card is not retired, which is what the tap asked for;
 * `already_sold` on a retirement means the copy left by the other door, and the remedy the
 * message names is the sale route's own undo. Each caller applies its reading where the
 * reason for it is written down. */
async function retirement(at: CardAim, body: Record<string, unknown>): Promise<RetireResult> {
  return (await cardWrite('inventory', at, '/retire', body)) as RetireResult
}

/**
 * Mark one copy retired: it left inventory without a sale, and why. D26, and D10's shape —
 * retired is a state, never a removal, so the record stays, the position stays, and the gap
 * it leaves is permanent. One copy, not one SKU, exactly as `markSold`.
 *
 * THE REASON IS REQUIRED AND IS ONE OF FIVE — the `RetireReason` union, refused server-side
 * as `retire_reason_invalid` outside it. It is the one fact about the departure the record
 * cannot re-derive later, which is why there is no reasonless overload of this call.
 *
 * READ `restores_to` ON THE ANSWER BEFORE DRAWING AN UNDO. Null means the store's history
 * cannot say what state this copy was in before the retirement, and the reversal below will
 * refuse as `retired_origin_unknown` — the same contract `markSold` states, learned the
 * same expensive way.
 *
 * A retirement touches no listing count, deliberately: it is invisible to TCGplayer, so the
 * SKU's `live` estimate is honestly unchanged. Pulling a live listing down is a TCGplayer
 * action the next join then observes — the route's own docstring carries the argument.
 */
export function retireCard(at: CardAim, reason: RetireReason): Promise<RetireResult> {
  return retirement(at, { reason })
}

/**
 * Put a retired copy back to the state it was in. The reversal half of the same control.
 *
 * There is no expiry on the route and none here — the same split every undo in this product
 * keeps: what the screen's window governs is how long the control stays visible, and it is
 * the calling screen's decision. The state that comes back is read out of `history.jsonl`
 * rather than guessed, and the card's `retire_reason` is cleared with it — the history line
 * is where the reason of a reversed retirement survives.
 *
 * `restores_to` on THIS answer is always null and means only "nothing left to reverse".
 */
export function undoRetire(at: CardAim): Promise<RetireResult> {
  return retirement(at, { undo: true })
}

/** Take a `master_set` pull's excess live copies off TCGplayer (`POST /inventory/<box>/<index>/take-off`).
 *  The press is the owner's yes. It reads what is live first and sends nothing when the listing
 *  already matches (`take_off.state` is then `matches`). A failed push leaves the retirement standing. */
export async function masterTakeOff(at: CardAim): Promise<MasterTakeOffAnswer> {
  return (await cardWrite('inventory', at, '/take-off', { confirm: true })) as MasterTakeOffAnswer
}

/** Every take-off still owed, for the Pricing send card (`GET /pipeline/sends/owed`). Opens no
 *  socket on the server. `owed` is the master_set pulls, each with its own press; an entry leaves
 *  once it is sent and settled, the listing matches, or the retirement is undone.
 *  `held_take_offs` is the held cards still for sale, which the next send takes off, and
 *  `held_unfiled` the ones no send can, their game having no list; the demo answers neither. */
export async function getOwedTakeOffs(): Promise<{ owed: OwedTakeOff[]; held_take_offs?: HeldTakeOff[]; held_unfiled?: HeldTakeOff[] }> {
  return (await request('/pipeline/sends/owed')) as { owed: OwedTakeOff[]; held_take_offs?: HeldTakeOff[]; held_unfiled?: HeldTakeOff[] }
}

// ------------------------------------------------------------------ search, and the boxes

/**
 * Every copy of every card whose name matches, grouped by SKU, each copy carrying where it is.
 *
 * ONE ROUTE FOR A QUESTION THAT USED TO COST THE WHOLE INVENTORY. `Inventory.tsx` answers the
 * same question by pulling `GET /inventory` and grouping it in the browser, which is right for
 * a screen whose job is to show everything; it is the wrong shape for a screen the owner opens
 * because one card just sold, where the whole store is downloaded to look at four rows of it.
 * The grouping is the server's here, and `SearchGroup` carries two numbers the app is
 * forbidden from computing — the live cap (D7) and the position of each copy in its box (D10).
 *
 * `q` IS SENT AS TYPED, TRIMMED BY NOBODY HERE. `useSearch.ts` decides when a query is worth
 * asking about and refuses to ask about an empty one; this function's job is to ask. A client
 * that also trimmed would put the rule in two places and neither would own it.
 *
 * `encodeURIComponent` RATHER THAN `URLSearchParams`, because the base URL is a string and
 * building a `URL` around it would resolve a relative `VITE_CAPTURE_SERVER` against the page
 * — a silent redirection to the Vite dev server, answered with index.html, reported as
 * `bad_response`. Card names carry `&` (`Billy & O'Nare`) and apostrophes, so the encoding
 * itself is not optional: T3 keeps those in the fixture set precisely because they break
 * naive string handling.
 *
 * Refuses an empty query as `query_required` rather than answering with everything. That is the
 * server's ruling and it is the right one — a bare `GET /search` returning the whole store is a
 * denial of service you write by accident — and it is why the hook below never sends one.
 */
export async function search(q: string): Promise<SearchResult> {
  const answer = (await request(`/search?q=${encodeURIComponent(q)}`, NO_CACHE)) as SearchResult
  for (const group of answer.groups ?? []) for (const copy of group.copies) copy.place ??= unreadPlace(copy.key)
  return answer
}

/* `_copy_row` keeps a copy whose place will not render and sends `place: null` for it. This stands in and claims no
   place: no label, no section, no fraction. `box` and `index` are the store key's two halves, which a write aims by. */
function unreadPlace(key: string): Place {
  const [box, index] = key.split('/')
  return {
    label: null, box: Number(box), index: Number(index), slot: null, section: null, card: null,
    box_name: null, section_start: 0, section_end: null, box_total: 0, fraction: null,
  }
}

/**
 * Every box, with its divider layout and how full it is.
 *
 * THE REASON A SCREEN WANTS THIS AND NOT JUST `Place`: a `Place` describes one card's own
 * section, and nothing else about the box it is in. Drawing the whole box divided into all of
 * its sections needs `sections_detail`, and reconstructing those spans from one section's
 * width is the section arithmetic types.ts forbids — see `PositionBar.tsx:spansOf`, which
 * takes them as an optional argument for exactly this reason.
 *
 * `/status` ALREADY LISTS THE BOXES IN USE AND THIS DOES NOT REPLACE IT. That field is
 * `next_index` per box, which is what the capture screen's box picker is built from and is a
 * different question — where does the next card go, versus how is this box laid out. Two
 * routes because the capture screen polls one of them and must not start pulling divider
 * layouts at capture pace.
 */
/**
 * The per-game registry, exactly as `pipeline/games.py` authors it.
 *
 * THE ONLY COPY ON THIS SIDE OF THE WIRE, AND THAT IS THE POINT. An `app/src/games.ts`
 * holding the same four keys, their rarity ladders and their finish matrices was considered
 * and rejected: it is a second hand-authored copy of a hand-authored file, nothing keeps the
 * two in step, and it buys the app nothing this route does not already hand it. The screens
 * learn what a game is at runtime, from the one place the pipeline learns it.
 *
 * READ ONCE PER SCREEN, NOT POLLED. The registry changes when somebody edits a Python file
 * and restarts the server, which is not something a capture session needs to watch for. It
 * carries `NO_CACHE` all the same, for the reason every read here does: the server sends no
 * cache headers, which leaves the decision to a heuristic.
 *
 * `default` COMES BACK WITH IT rather than being assumed. A screen that hardcoded `pokemon`
 * would be a second decision that has to agree with `games.DEFAULT_GAME`, and would stop
 * agreeing silently.
 */
export async function getGames(): Promise<GameRegistry> {
  return (await request('/games', NO_CACHE)) as GameRegistry
}

/** D213's filter, sent as query params so `GET /boxes` stays one route (see
 *  `server/capture_server.py:do_boxes`'s own docstring for why a second route was refused).
 *
 *  A KEY ABSENT FROM `filter` MUST STAY ABSENT FROM THE QUERY STRING, not become `?game=`.
 *  `Object.entries` and a manual loop rather than `URLSearchParams(filter)`: the latter
 *  reads every key including ones whose value is `undefined`, and the server's own
 *  `keep_blank_values=True` parse would then see a real but empty `game` param and filter
 *  for "no game claim" when the caller never meant to filter on game at all — the exact
 *  three-state distinction `InventoryFacetFilter`'s own comment exists to protect. */
export async function getBoxes(
  filter?: InventoryFacetFilter,
  opts?: { readonly withDigest?: boolean },
): Promise<BoxSummary> {
  const params = new URLSearchParams()
  if (filter) {
    for (const [key, value] of Object.entries(filter)) {
      if (value === undefined) continue
      params.set(key, value ?? '')
    }
  }
  /* THE MAP ONLY (D264): a per-box `content_digest` over its cards, not only its dividers. The
   *  batch Confirm's freshness check sees by it a card that arrived or left between the draft
   *  and the write, and the Map's read after an Undo with no answer sees by it that the boxes
   *  stand as before. Every other caller of this route omits it and pays nothing for it. */
  if (opts?.withDigest) params.set('with_digest', '1')
  const query = params.toString()
  return (await request(`/boxes${query ? `?${query}` : ''}`, NO_CACHE)) as BoxSummary
}

/**
 * Declare a box: its number, optionally what it is called and where its dividers are.
 *
 * A BOX IS CREATED BY CAPTURING INTO IT AND THIS ROUTE DOES NOT CHANGE THAT.
 * `Inventory.allocate_capture` makes a box the first time a card lands in one — that is what
 * `CardSummary.new_box` reports — so this is for declaring a box *before* or *beside* that,
 * with a name and a layout. It is not on the capture path and nothing about capture waits for
 * it.
 *
 * `sections` IS A LIST OF DIVIDER INDICES (D10), never a count. `[1, 31, 56]` means section 2
 * starts at card 31. Omitted is not the same as `[]`: omitted leaves the box's layout alone,
 * and `[]` declares it undeclared, which D10 says the 25-rule then renders. Both are real
 * requests and this module sends what it is given rather than normalising one into the other.
 *
 * Refuses `box_exists` on a number already declared — take that as a fact rather than an
 * error to retry through, and reach for `updateBox` if the intent was to rename or re-divide.
 *
 * `box` IS OPTIONAL, AND A NAME ALONE IS A COMPLETE REQUEST. The owner addresses a box by
 * what it is called and does not care what number it carries, so the server takes the lowest
 * free one — see `store/master.py:next_box_number` for why that is the lowest rather than a
 * high-water mark. Sending neither refuses `box_or_name_required`: a body with no number and
 * no name does not describe a box, and inventing both halves of an object nobody named is
 * how a registry fills with rows no one meant to make.
 *
 * A DUPLICATE NAME REFUSES `name_taken`, which is new with the same change. Two boxes
 * answering to one name is an ambiguous physical address the moment a name is how a box is
 * reached, and the refusal names the box that already holds it.
 */
export async function createBox(input: {
  box?: number
  name?: string
  sections?: number[]
}): Promise<BoxRecord> {
  const payload: Record<string, string | number | number[]> = {}
  if (input.box !== undefined) payload.box = input.box

  /* Omitted rather than sent empty, the same rule `capture()` applies to `set_hint`: the
   * record stays a record of what was actually declared. A name trimmed to nothing is no name,
   * and sending `""` would set one — which then renders as an empty caption beside a position
   * label and looks like a bug in the label. */
  const name = input.name?.trim()
  if (name) payload.name = name
  if (input.sections !== undefined) payload.sections = input.sections

  return (await request('/boxes', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  })) as BoxRecord
}

/**
 * Rename a box, re-divide it, or open and close it. Any subset of the three.
 *
 * A PATCH AND NOT A WHOLE RECORD, and the distinction matters more here than anywhere else in
 * this module. D13 has two devices sharing one store; a PUT that carried the whole box would
 * make every edit a last-writer-wins overwrite of fields the caller never looked at, so the
 * Fulfiller's device could silently undo a divider the owner moved thirty seconds earlier by
 * renaming the box. Send the fields being changed.
 *
 * RE-DIVIDING RELABELS EVERY CARD BEHIND THE DIVIDER, and no card moves. D10 is explicit that
 * the index is the identity and Section/Card are a *view* of it against the current layout, so
 * this call rewrites labels and touches no position. The same entry records what that costs
 * and declines to design it away: "a mis-tap relabels a filled box and nothing flags it", and
 * the mitigation the owner chose is a `resectioned` history event rather than a restriction.
 * A screen calling this on a box with cards in it is doing something the owner ruled is
 * allowed — it is not this module's place to add the confirm D10 says to reach for *first if
 * that failure ever actually happens*, and it is worth knowing that it has not yet.
 *
 * A box has no lid (`D299`), so no edit here is refused for a seal.
 */
export async function updateBox(
  box: number,
  patch: {
    name?: string
    sections?: number[]
    /** Section names by ORDINAL, as the screen numbers them (D132). A blank clears one. */
    section_names?: Record<number, string>
    /** The box as the screen read it, sent with a layout or names (`BOX_CHANGED`). A rename needs none. */
    content_digest?: string
  },
): Promise<BoxRecord> {
  /* Built key by key rather than spread, so an `undefined` cannot reach `JSON.stringify` and
   * be dropped there instead. Both routes end at the same place today; the difference is that
   * this one is readable — a reader can see that omitted means untouched without knowing what
   * `JSON.stringify` does with an undefined value. */
  const payload: Record<string, string | number[] | Record<number, string>> = {}
  if (patch.name !== undefined) payload.name = patch.name
  if (patch.sections !== undefined) payload.sections = patch.sections
  if (patch.section_names !== undefined) payload.section_names = patch.section_names
  if (patch.content_digest !== undefined && (patch.sections !== undefined || patch.section_names !== undefined)) {
    payload.content_digest = patch.content_digest
  }

  return (await request(`/boxes/${box}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  })) as BoxRecord
}

/**
 * Put ONE divider in front of the next card in a box. The capture screen's `S`.
 *
 * SENDS NO INDEX, AND THAT IS THE CONTRACT RATHER THAN A CONVENIENCE. The divider goes where
 * `store/master.py:next_index` says the next card will land, read inside the store lock. A
 * caller that computed it from `BoxRecord.next_index` and sent it back would be re-deriving
 * a high-water mark across a round trip, which at a feeder's 623 ms cadence is a real race:
 * one capture between the read and the write and the divider lands behind the card it was
 * meant to be in front of. There is no parameter to get that wrong with.
 *
 * `updateBox({ sections })` IS THE OTHER OPERATION AND IS NOT A SUBSTITUTE. That one declares
 * a whole layout, from a screen, after the fact — the caller has to hold every divider the
 * box already has and append to it, so two devices editing one box last-writer-wins the way
 * that function's own note describes. This one appends, in the store, from the physical act.
 *
 * THE REFUSAL WORTH BRANCHING ON is a fact about the box rather than about the request.
 * `section_empty`: the last section was opened and nothing has been captured into it yet,
 * so the divider asked for is already there — the two-presses-in-a-row case. A divider
 * typed past the last card is the same case now, because the next card goes behind it.
 * Show the server's sentence — it names the divider that is in the way, and this module
 * has nothing to add to it.
 *
 * Answers with the whole `BoxRecord`, so `sections_detail` comes back with it. Read the
 * section that was opened off the LAST entry of that array rather than off `sections.length`
 * — same reason `BoxOps.tsx` gives at `renderedSections`: the server renders spans and the
 * app does not do section arithmetic.
 *
 * `after` IS THE PICKED SECTION'S OWN DIVIDER KEY, and omitted is a real and different
 * request (`docs/specs/subbox-capture.md` 1.3): the new divider goes at the back, as every S
 * did before a middle pick existed. With `after` naming a section that is not the last, the
 * new divider goes directly behind that section's last card — the owner's Q1 ruling — and is
 * the section directly after `after` in the answer's own `sections_detail`, never the last
 * entry any more.
 *
 * `layoutToken` IS REQUIRED ALONGSIDE `after` (subbox-capture.md 1.3, the same re-space
 * guard `capture()`'s own carries) — omitted along with it.
 */
export async function openSection(box: number, after?: string, layoutToken?: string): Promise<BoxRecord> {
  const payload: Record<string, string> = {}
  if (after !== undefined) payload.after = after
  if (layoutToken !== undefined) payload.layout_token = layoutToken
  return (await request(`/boxes/${box}/sections`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    /* `{}` and not an empty body: every write in the capture server reads its body the same
     * way and refuses an absent one as `body_required`, which `markSold` documents as the
     * convention rather than an oversight. Two characters. */
    body: JSON.stringify(payload),
  })) as BoxRecord
}

/** `DELETE /boxes/<box>/sections?div=<key>`: take out the divider `openSection` added, the
 * capture screen's `U` after `S` (UN-15, subbox-capture.md 1.4, `ux/divider-fix` at
 * `20392e87`). `div` is REQUIRED now — the route refuses 400 `div_required` without one — and
 * is the divider key `S`'s own answer named, `sections_detail[].div` or the response's own
 * `div` at the moment it was opened, never composed here. The store removes that one divider
 * and moves no other. It refuses 409 `divider_built_on` when the divider is not S's own to
 * undo any more (a dividers-editor save came between, or a card on hand stands behind it).
 *
 * A STRING, NOT A NUMBER — §1's own rule: "Compare keys as strings. Never parse one and
 * never compose one." A fractional key reads as Python's `repr` (`"5.0009765625"`), and
 * `String(numberValue)` on that value is JavaScript's OWN formatting, not Python's — the one
 * way this call could silently name a divider the store does not have.
 *
 * `leaving` is Capture leaving the box (D10): the store then also refuses, with the same 409,
 * unless nothing else happened in the box since the divider was added, and it refuses a named
 * section. */
export async function closeSection(box: number, div: string, leaving = false): Promise<BoxRecord> {
  return (await request(`/boxes/${box}/sections?div=${encodeURIComponent(div)}${leaving ? '&leaving=1' : ''}`, {
    method: 'DELETE',
  })) as BoxRecord
}

// --------------------------------------------------------------------------- capture ids

/**
 * A fresh capture id. One per photograph, held by the caller across any retry of it.
 *
 * `crypto.randomUUID` is unavailable outside a secure context, and this app has a planned
 * insecure one: served over plain http from the Mac's LAN address to the Fulfiller's device
 * (D13, and the capture-app spec's reason for making the base URL configurable). It would
 * be `undefined` there and throw at the first capture, on the device hardest to debug on.
 * So it is used where it exists and reconstructed where it does not.
 *
 * `crypto.getRandomValues` carries no such restriction and is the fallback. `Math.random`
 * is NOT an acceptable substitute here even though a capture id only has to be unique: a
 * collision does not degrade gracefully, it lands as a `DuplicateCaptureId` conflict that
 * reads exactly like a replay, which is to say a capture silently answered with a different
 * card's position.
 */
export function newCaptureId(): string {
  if (typeof crypto.randomUUID === 'function') return crypto.randomUUID()

  const bytes = crypto.getRandomValues(new Uint8Array(16))
  const digits: string[] = []
  bytes.forEach((byte, i) => {
    let value = byte
    if (i === 6) value = (value & 0x0f) | 0x40 // version 4
    if (i === 8) value = (value & 0x3f) | 0x80 // variant 10xx
    digits.push(value.toString(16).padStart(2, '0'))
  })

  /* Formatted as a UUID rather than left as 32 hex characters, so an id read out of
   * `inventory.json` is recognisably the same kind of thing whichever path produced it. */
  const hex = digits.join('')
  return [
    hex.slice(0, 8),
    hex.slice(8, 12),
    hex.slice(12, 16),
    hex.slice(16, 20),
    hex.slice(20),
  ].join('-')
}

/**
 * Apply capture claims to many cards in one box, in ONE write.
 *
 * THE ROUTE EXISTED WITH NO CLIENT FUNCTION AND NO CONTROL, which is the failure
 * `CLAUDE.md` now has a hard rule about: a route is not a feature. It was built and covered
 * by T7 on 2026-08-23 and could not be reached from any screen.
 *
 * `indices` is the mass-select. OMIT IT for the whole box; pass the selection to narrow it.
 * An EMPTY array is refused server-side rather than treated as the whole box — the two read
 * alike and mean opposite things, and widening an emptied selection to every card in the
 * box is the accident that refusal exists to stop. Never send `[]`; send nothing.
 *
 * All-or-nothing, like D29's group answer: every card is validated before any is written,
 * and a claim outside one card's game (D21/D23 make the vocabulary per-game) refuses the
 * whole call with the offenders named. Sold and retired cards are skipped and reported, not
 * silently passed over — their records are history (D10, D26).
 */
export async function applyBoxClaims(
  box: number,
  fields: {
    setHint?: string | null
    /* A list, and `null` clears — `updateCard`'s rule at box scale (D3 rung 1's set). */
    variant?: readonly Finish[] | null
    game?: string
    rarityClaim?: string[] | null
    /** C10/D70's product claim at box scope — `updateCard`'s rule over many positions. A
     *  code-card stack came out of ONE sealed product (that premise is the whole of why this
     *  track has no OCR), so the box, or a selection inside it, is the natural unit to
     *  correct: the claim is per card and the mistake is per stack. */
    product?: string | null
    note?: string | null
  },
  cards?: readonly CardAim[],
  /** The box as the screen read it, for a write over the whole box (no `cards`). */
  contentDigest?: string,
): Promise<BoxClaimResult> {
  const payload: Record<string, string | readonly string[] | readonly number[] | null> = {}
  if ('setHint' in fields) payload.set_hint = fields.setHint ?? null
  if ('variant' in fields) payload.variant = fields.variant ?? null
  if ('game' in fields && fields.game !== undefined) payload.game = fields.game
  if ('rarityClaim' in fields) payload.rarity_claim = fields.rarityClaim ?? null
  if ('product' in fields) payload.product = fields.product ?? null
  if ('note' in fields) payload.note = fields.note ?? null
  if (cards !== undefined) Object.assign(payload, aimedList(cards))
  else if (contentDigest !== undefined) payload.content_digest = contentDigest

  return (await request(`/inventory/${box}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  })) as BoxClaimResult
}

/**
 * Delete one capture mid-box and slide every higher card down one index (D10 ruling 1).
 *
 * NOT `undoCapture`, and the difference is the whole reason this is a separate call. Undo
 * reaches only the newest card in a box and only while it is still `captured`; this reaches
 * a junk capture anywhere in the stack, and it RENUMBERS — which D10 otherwise forbids
 * outright. It is permitted here because it is the physical truth: pull a card out of a
 * contiguous stack and the ones behind it really do slide forward.
 *
 * THE AIM MATTERS HERE: after the shift a different physical card sits at that index, so a
 * replayed or stale request refuses (`card_changed`) instead of deleting the neighbour that
 * slid in.
 *
 * It refuses `renumber_blocked` when any higher card in the box is sold, retired or moved:
 * shifting across a permanent gap would close a gap that means something. A listed copy above
 * does not block, because no file holds its position (D10 ruling 1).
 *
 * `removing` is for a screen that calls this act removing, not deleting: the refusals then say so.
 */
export async function removeCardInPlace(at: CardAim, { removing }: { removing?: boolean } = {}): Promise<RemoveResult> {
  return (await cardWrite('inventory', at, '/remove', { removing })) as RemoveResult
}

/**
 * Move one card to a fresh index in another box (D83) — the third door out of a box, and
 * not a shift: unlike `removeCardInPlace`, nothing else in either box renumbers. The
 * source position becomes a permanent tombstone, the same shape a sale or a retirement
 * leaves, and the card is recorded fresh at the answer's `new_box`/`new_index`.
 *
 * No listing-hold guard: a card carrying an active listing stage is free to move (D7 —
 * which physical copy backs a stage is deliberately unrecorded, so a box change cannot
 * disagree with it). The undo is `undoMove` (UN-14), until either box changes. After
 * that, the fix is this same call again, aimed at the transplant, in the other direction.
 * It lands at a fresh index in the original box rather than reclaiming the tombstoned one.
 */
/** A destination section for a Move-to-box (`docs/specs/subbox-capture.md` 1.5): the
 *  divider key AND `toBox`'s own layout token from `GET /boxes`, always sent together — a
 *  key alone can name the wrong section after a re-space, and the token is what tells an
 *  old key from a new section reusing it. */
export type MoveSection = { readonly div: string; readonly layoutToken: string }

/**
 * `section` is a destination-box divider key (`sections_detail[].div`,
 * D300): the card lands at that section's tail. The owner ruled "no
 * auto default" — a screen never omits this field on a Move-to-box press. It stays
 * optional here only so an older caller (and a Map drag, which names an exact gap through
 * a different route entirely) keeps compiling.
 */
export async function moveCard(at: CardAim, toBox: number, section?: MoveSection): Promise<MoveResult> {
  return (await cardWrite('inventory', at, '/move', {
    to_box: toBox,
    ...(section === undefined ? {} : { section: section.div, layout_token: section.layoutToken }),
  })) as MoveResult
}

/**
 * The newest sitting, off the store (UN-2). The capture strip reads this on load, so a reload
 * keeps the sitting and its undo. See `CaptureSitting` for what `open` means.
 */
export async function getCaptureSitting(): Promise<CaptureSitting> {
  return (await request('/capture/sitting', NO_CACHE)) as CaptureSitting
}

/**
 * Undo a move (UN-14): the card goes back to its own index, and nothing else in either box
 * moves. Aim it at the TOMBSTONE, the `moved` key of the `MoveResult`. It holds until either
 * box changes. After that it refuses `move_built_on`, and the fix is an ordinary `moveCard`
 * back. `not_moved` means it was already undone.
 */
export async function undoMove(at: CardAim): Promise<MoveUndoResult> {
  return (await cardWrite('inventory', at, '/move', { undo: true })) as MoveUndoResult
}

/**
 * Move several cards from one box to another in one write (D83). `indices: null` moves
 * every on-hand card — a whole-box move, which is what a merge is from this call's side;
 * there is no separate merge endpoint. Pass an explicit list for a ticked selection or a
 * section (computed from the box's own `sections_detail`, the same source the dividers
 * editor reads).
 *
 * One write for the whole list: a refusal partway through — a card already sold, retired
 * or moved by another session — discards every earlier card's move in the same request
 * rather than leaving it half migrated. Order is preserved at the destination: cards
 * arrive in the order their indices were sent, landing contiguously.
 */
/** `section` — same rule as `moveCard`'s: a destination divider key, the owner's own pick,
 *  no auto default. */
export async function moveCards(
  box: number,
  cards: readonly CardAim[] | null,
  toBox: number,
  section?: MoveSection,
  /** The box as the screen read it, for a move of the whole box (`cards` null). */
  contentDigest?: string,
): Promise<MoveCardsResult> {
  return (await request(`/inventory/${box}/move`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      ...(cards === null ? { indices: null, ...(contentDigest === undefined ? {} : { content_digest: contentDigest }) } : aimedList(cards)),
      to_box: toBox,
      ...(section === undefined ? {} : { section: section.div, layout_token: section.layoutToken }),
    }),
  })) as MoveCardsResult
}

/**
 * The Map's Confirm (D264, the owner's edit-mode ruling, 2026-09-26): the whole edit-mode
 * draft, applied as one store transaction or not at all (D88). `input.tokens` is every box
 * the draft touched, by its `layout_token` when the owner pressed Edit layout — a change to
 * any of them refuses the WHOLE draft (409 `draft_stale`), and nothing in it is applied.
 * The same one write, receipt and undo as a single move (`undoSectionMove`), spanning every
 * box the draft touched.
 */
export async function moveSectionsBatch(input: SectionMoveBatchInput): Promise<SectionMoveBatchResult> {
  return (await request('/boxes/sections/move-batch', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      digests: input.digests,
      moves: input.moves.map((m) =>
        m.kind === 'section'
          ? {
              kind: 'section',
              box: m.box,
              first: m.first,
              last: m.last,
              ...(m.toBox === 'new' ? { new_box: true } : { to_box: m.toBox }),
              before: m.before,
            }
          : {
              kind: 'range',
              box: m.box,
              ...aimedList(m.cards),
              to_box: m.toBox,
              before_card: gapCard(m.beforeCard),
              section_end: m.sectionEnd,
            },
      ),
    }),
  })) as SectionMoveBatchResult
}

/** Put a section move back exactly, while neither box has changed since (D264). A box that
 *  changed refuses `box_changed_since`; then the way back is a new move. */
export async function undoSectionMove(move: string): Promise<SectionUndoResult> {
  return (await request('/boxes/sections/undo', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ move }),
  })) as SectionUndoResult
}

/**
 * Delete a whole box — records, photos, sidecars, queue entries, cache, registry entry
 * (D10 ruling 3, amended D134).
 *
 * THE MOST DESTRUCTIVE ACTION IN THE PRODUCT, and the one place `docs/DESIGN.md`'s
 * "genuinely destructive actions may still gate" clause is meant to bite. There is no undo:
 * unlike capture-undo, the cards are not in your hand.
 *
 * It refuses `box_not_empty_of_commitments` only while removing the box would leave a SKU with
 * fewer copies on hand than are out (D147), naming up to eight. A sold, retired or moved record no longer blocks
 * this (D134) — it is buried instead, readable afterward from `graveyard()`, so a screen
 * should show the refusal as naming only what still stands in the way.
 *
 * The result is a per-kind receipt and should be drawn as one. `buried` is the subset of
 * `cards` that left through a departure door rather than as ordinary on-hand junk.
 * `directory_removed: false` is not a failure; see `BoxDeleteResult`.
 */
export async function deleteBox(box: number, contentDigest?: string): Promise<BoxDeleteResult> {
  /* The box as the screen read it, in the query: a DELETE carries no body. */
  const named = contentDigest === undefined ? '' : `?content_digest=${encodeURIComponent(contentDigest)}`
  return (await request(`/boxes/${box}${named}`, { method: 'DELETE' })) as BoxDeleteResult
}

/**
 * The sold and retired records the store keeps, newest departure first (D134). `buriedOnly`
 * asks for the records of deleted boxes alone, which is all the Deleted boxes shelf reads.
 *
 * TWO SOURCES, ONE SHAPE. A sold, retired or moved record can be standing in a box nobody
 * has deleted — the same records `#/inventory` already draws as departed — or it can be the
 * retained half of a record whose box WAS deleted, read back from the `buried` history line.
 * `DepartedCard.buried` is which one a row came from; nothing else about the shape differs,
 * and a record is never counted from both sources at once.
 *
 * Free and read-only.
 */
export async function getGraveyard(options: { buriedOnly?: boolean } = {}): Promise<GraveyardPayload> {
  return (await request(options.buriedOnly === true ? '/graveyard?buried=1' : '/graveyard')) as GraveyardPayload
}

/**
 * What this box's SKUs are believed to be holding, and what a release would give up.
 * FREE and read-only (D34).
 *
 * THE STEP THAT COMES FIRST, and the release control must not be drawn until it has answered.
 * D33's preflight-then-confirm shape one register down: there the free step shows what a run
 * would cost before the button that spends appears; here it shows which SKUs, how many copies,
 * and WHICH OTHER BOXES the release reaches before the button that asserts appears.
 *
 * It exists because the first build put the blast radius in the receipt — reported honestly,
 * and reported after the write. An operator releasing from box 1's header learned box 3 was
 * involved once it was already done.
 *
 * `frees_box` IS THE FIELD TO DRAW MOST LOUDLY. A release never lowers a live count, so a SKU
 * with more live than the other boxes hold keeps the box refused afterwards. That is
 * the intended behaviour and it is the one thing a person would otherwise assume had gone wrong.
 *
 * Zero rows is ordinary — most boxes have never been listed — and is not an error.
 */
export async function getBoxListings(box: number): Promise<BoxListingPlan> {
  return (await request(`/boxes/${box}/listings`)) as BoxListingPlan
}

/**
 * What a photo reclaim over this box would delete: the sold cards whose photograph is still
 * on disk, and the bytes. FREE and read-only (D89).
 *
 * THE STEP THAT COMES FIRST, exactly as `getBoxListings` is for the release: the control that
 * deletes is not drawn until this has answered, so the count and the megabytes are on screen
 * before anything can be pressed. Zero reclaimable is ordinary — a box that has sold nothing,
 * or one reclaimed already — and is not an error.
 */
export async function getBoxPhotos(box: number): Promise<BoxPhotoPlan> {
  return (await request(`/boxes/${box}/photos`)) as BoxPhotoPlan
}

/**
 * Delete the photographs of the sold cards in this box that the count on screen named (`cids`,
 * from `getBoxPhotos`). The records stay, sold, each keeping the digest of the photograph it had
 * (D89). A card sold since that count keeps its photograph.
 *
 * THERE IS NO UNDO — the bytes are gone and the card is not in your hand — so this sits with
 * `deleteBox` under docs/DESIGN.md's "genuinely destructive actions may still gate" clause.
 * The server refuses without `confirm: true`, and refuses `nothing_to_reclaim` when no sold
 * card in the box still has a photograph, which is what a second press meets.
 *
 * THE WAY BACK IS THE BOX ROW AND THE WALK, both of which the caller re-reads: `has_photo`
 * flips on every copy row and the card band draws "reclaimed" off `photo_reclaimed_at`.
 */
export async function reclaimBoxPhotos(box: number, cids: string[]): Promise<PhotoReclaimResult> {
  return (await request(`/boxes/${box}/photos/reclaim`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ confirm: true, cids }),
  })) as PhotoReclaimResult
}

/**
 * Give up what this box's copies could account for, on the operator's word (D34).
 *
 * THE OTHER HALF OF `box_not_empty_of_commitments`, and the reason `deleteBox` above could
 * refuse forever. That refusal has two grounds. A sold or retired card can be freed: both
 * reverse on their own routes and the refusal says so. A LISTING could not be, at all —
 * `staged` is drawn down in one place, by the rise in live quantity a fresh export reports, so
 * an import staged and then cleared by hand on TCGplayer leaves counts nothing in the pipeline
 * can ever take back down. Box 1's 53 cards sat behind 45 such records.
 *
 * IT RECORDS A CLAIM RATHER THAN MEASURING ANYTHING, which is why it is the only function in
 * this module whose argument is the operator's own knowledge. No export this pipeline reads can
 * say "nothing is staged" — a Filtered Export reports live quantity, and an Export From Staged
 * lists the rows that ARE there, so absence proves nothing. The server requires `confirm: true`
 * and writes a history line either way.
 *
 * EACH SKU GIVES UP AT MOST THE UNSOLD COPIES THIS BOX HOLDS. A release reached from box 1
 * therefore cannot give up a commitment only box 3's copies could account for — structurally,
 * not by care. Call `getBoxListings` first and draw its plan; both come from one function
 * server-side, so the preview and the write are the same arithmetic.
 *
 * It refuses `nothing_to_release` when no SKU in the box gives a copy up — reachable only from a
 * stale screen or a replayed request, and a refusal rather than a cheerful no-op precisely so
 * those two stay distinguishable from a release that worked.
 */
export async function releaseBoxListings(box: number): Promise<ListingReleaseResult> {
  return (await request(`/boxes/${box}/listings/release`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ confirm: true }),
  })) as ListingReleaseResult
}

/* ---------------------------------------------------------------------- the pipeline
 *
 * The four commands, reachable from a screen for the first time. `server/pipeline_routes.py`
 * carries the argument for why one of them is spawned and the rest answer in the request;
 * what matters on this side is that ONE of these functions can cost money and it is named
 * for it.
 *
 * NO CLIENT-SIDE TIMEOUT HERE EITHER, and the reason is stronger than it is above. A
 * preflight decodes and crops every photograph in a box — measured at about a minute for
 * 544 cards — and a join parses a 30,000-row export. An AbortController shorter than either
 * would convert a working command into `unreachable`, which is the same lie this module
 * already refuses to tell about the store lock.
 */

/**
 * What a run would cost. FREE, and creates no run directory at all.
 *
 * THIS IS WHAT THE SCREEN MUST SHOW BEFORE IT MAY ASK TO SPEND, and it is the whole of the
 * first step of the two-step confirm. `to_send` and `estimate_usd` are lifted out of the
 * command's own preflight stdout rather than recomputed anywhere, so the figure on the
 * screen and the figure in the run's log are the same string produced by the same code.
 */
export async function preflightRun(send: RunSend): Promise<RunPreflight> {
  return (await request(
    '/pipeline/preflight',
    { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(onTheWire(send)) },
    true,
  )) as RunPreflight
}

/** The cards a spend over this selection would buy (`keys`): photographed, and held by no live claim.
 *  `held` names the ones a claim holds, and is there only when one does. FREE: it decodes nothing and
 *  writes nothing. Review's band asks about both lists and its press sends none of the held ones (D291). */
export async function waitingCards(selection: RunSelection): Promise<{ keys: string[]; claimed: number; held?: string[] }> {
  return (await request(
    '/pipeline/waiting',
    { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(onTheWire({ selection })) },
    true,
  )) as { keys: string[]; claimed: number; held?: string[] }
}

/** ONE PRESS IN THE SHAPE THE ROUTE READS, and the selection is the payload rather than a field
 *  inside one. Named rather than inlined because BOTH functions below send it and the money one
 *  must not be able to send a different shape from the one that was quoted — a preflight and a
 *  confirm describing different sends is the exact failure the two-step gate exists to prevent.
 *
 *  EVERY TERM IS OMITTED WHERE IT IS UNSET, never sent as null or empty. The route reads absence
 *  as "this term does not narrow" and refuses an empty array outright rather than reading it as
 *  everything — so a tick list that failed to load must not arrive as `keys: []`, which would be
 *  a refusal, or as `keys` omitted, which would be a press over the whole drawer. */
function onTheWire(send: RunSend): Record<string, unknown> {
  const { selection } = send
  const some = <T,>(list: readonly T[] | undefined): T[] | undefined =>
    list !== undefined && list.length > 0 ? [...list] : undefined
  return {
    paths: some(selection.paths),
    state: selection.state,
    box: some(selection.box),
    bid: some(selection.bid),
    section: selection.section,
    game: selection.game,
    since: selection.since,
    keys: some(selection.keys),
    run: selection.run,
    crop: send.crop,
    max_edge: send.maxEdge,
    engine: send.engine,
    reread_matcher: send.rereadMatcher === true ? true : undefined,
  }
}

/** Is the free reader prepared, and is a Prepare running. FREE: a size, a hash, an index's counts
 *  and a progress file; the server loads no model to answer it. */
export async function getMatchState(): Promise<MatchState> {
  return (await request('/pipeline/match', NO_CACHE)) as MatchState
}

/** The background reader's switch and its count. FREE: a store row, a pid check and one count. */
export async function getMatchSweep(keys?: string[], detail?: MatchSweepDetail): Promise<MatchSweep> {
  /* `detail` adds the rows of one band count to the keys-scoped answer: the sheet asks once, when it opens. */
  const query = keys === undefined ? '' : `?keys=${encodeURIComponent(keys.join(','))}${detail === undefined ? '' : `&detail=${detail}`}`
  return (await request(`/pipeline/match/sweep${query}`, NO_CACHE)) as MatchSweep
}

/** The Capture screen's switch for the background reader. It writes one store row and, when on,
 *  starts the watcher; it never downloads and never reads a card inside the request. */
export async function setMatchSweep(on: boolean): Promise<MatchSweep> {
  return (await request('/pipeline/match/sweep', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ on }),
  })) as MatchSweep
}

/** THE OWNER'S PREPARE PRESS. It downloads the model file (once) and reads each stock photo once.
 *  It spends no money and needs `confirm: true` because it downloads; nothing else in the app
 *  fetches either. Answers at once. `getMatchState` carries the progress.
 *
 *  Refusals worth branching on: `prepare_already_running` (a second press while one runs). */
export async function prepareMatch(): Promise<{ started: boolean; pid: number }> {
  return (await request('/pipeline/match/prepare', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ confirm: true }),
  })) as { started: boolean; pid: number }
}

/**
 * What this reading actually sends: where the crop cuts, and the collector-number strip at
 * the resolution it delivers. FREE, writes nothing, shells out to nothing.
 *
 * IT IS PRESSED BEFORE `preflightRun`, NOT AFTER IT, and that ordering is the point. D32
 * gave the crop three named pairs and a sentence each because the controls alone could not
 * be read; this is the same answer as a picture, and it has to be on screen while the pair
 * is being CHOSEN. The estimate comes after, over a reading the operator has now seen.
 *
 * `offset` steps the sample. Three cards, evenly spaced and deterministic, so that changing
 * the reading redraws the same three — see the route for why one card cannot stand for a box.
 */
export async function cropPreview(
  send: RunSend,
  offset?: number,
): Promise<CropPreview> {
  return (await request(
    '/pipeline/crop-preview',
    { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...onTheWire(send), offset }) },
    true,
  )) as CropPreview
}

/**
 * START A RUN. THE ONE FUNCTION IN THIS MODULE THAT SPENDS MONEY.
 *
 * `confirm: true` is not decoration and is not something to default. The server refuses
 * without it, deliberately as a field rather than a typed string — the owner ruled against
 * typing on this control, and `docs/DESIGN.md`'s destructive-action clause is satisfied by
 * the two-step the screen draws, with this field as its second step.
 *
 * It answers as soon as the child is running, with the run's name and nothing about the
 * result. Everything after that is `getRun` polling the run directory, which is what lets a
 * run outlive a restart of the server that started it — or of this browser tab.
 *
 * Refusals worth branching on: `cards_already_claimed` (a live submission is already paying to
 * read cards in this press — two live batches over one card is two invoices for one answer,
 * D174), and every selection refusal the preflight would have shown first. `run_already_live`
 * is gone with the box guard that raised it: that check compared BOX numbers and this route no
 * longer takes one.
 */
/**
 * What cards a live run has already claimed and is paying to read. FREE, reads the store and
 * holds nothing.
 *
 * THE STEP THAT COMES FIRST, exactly as `getBoxPhotos` is for the reclaim: the control that
 * releases a claim is not drawn until this has answered, so the receipt, the run, the number
 * of cards and whether the holder is still alive are all on screen before anything can be
 * pressed. An empty list is the ordinary state of a healthy store and is not an error.
 *
 * `counts` IS THE WORK, NOT THE OUTCOME. Rows live, CARDS locked, and how many are held by a
 * process that is gone — the three figures that say whether this guard is doing anything.
 * They are the server's, summed there, for `preflightRun`'s reason: the screen does not
 * recompute a figure the pipeline owns.
 */
export async function getSubmissions(): Promise<SubmissionClaims> {
  return (await request('/pipeline/submissions', NO_CACHE)) as SubmissionClaims
}

/**
 * Give up a claim's hold on its cards, on the operator's word.
 *
 * THE NAMED WAY OUT, and the reason a claim is allowed not to self-heal. `_busy_run` recovered
 * from a wedge by itself because the server's table of children empties on a restart; a row in
 * the store does not, and that is deliberate — a run killed after it submitted has a batch in
 * flight at Anthropic that nobody collected, so a guard that dropped the row on finding the
 * pid gone would offer a green button over an invoice already rung up.
 *
 * IT SPENDS NOTHING AND IT CAN COST SOMETHING, which is why the server requires `confirm:
 * true` here exactly as `startRun` does. Releasing a claim whose holder is still submitting
 * re-opens those cards to a second press, and that press is the double invoice the claim
 * existed to prevent — so call `getSubmissions` first and draw `holder_alive`.
 *
 * Refusals worth branching on: `no_such_claim` (404 — a claim released earlier is gone from
 * the list by design, so this is a stale screen). An already-released claim is NOT a refusal:
 * it answers `released: false`, which is what a replayed request lands on.
 */
export async function releaseSubmission(receipt: string): Promise<ClaimRelease> {
  return (await request(`/pipeline/submissions/${encodeURIComponent(receipt)}/release`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ confirm: true }),
  })) as ClaimRelease
}

/** Free a live claim the server cannot read, by key. `restoreUnreadableSubmission` undoes it. */
export async function releaseUnreadableSubmission(key: string): Promise<SubmissionClaims> {
  return (await request(`/pipeline/submissions/unreadable/${encodeURIComponent(key)}/release`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ confirm: true }),
  })) as SubmissionClaims
}

export async function restoreUnreadableSubmission(key: string): Promise<SubmissionClaims> {
  return (await request(`/pipeline/submissions/unreadable/${encodeURIComponent(key)}/restore`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({}),
  })) as SubmissionClaims
}

/** `POST /pipeline/runs/<name>/collect`: save the answers of a run whose batch was sent and not collected.
 *  It sends nothing new and costs nothing. */
export async function collectRun(name: string): Promise<RunStarted> {
  return (await request(`/pipeline/runs/${encodeURIComponent(name)}/collect`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ confirm: true }),
  })) as RunStarted
}

export async function startRun(send: RunSend): Promise<RunStarted> {
  return (await request('/pipeline/identify', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ confirm: true, ...onTheWire(send) }),
  })) as RunStarted
}

/**
 * The per-SKU pricing table for one run, with the corpus's answers scoped to it. FREE and
 * read-only: it creates nothing and prices nothing.
 *
 * THE TABLE AND THE ANSWERS IN ONE CALL, WHICH IS THE WHOLE REASON THIS IS A ROUTE.
 * `pricing.json` is downloadable through `GET .../file` and the corpus has `getPricingCorpus`,
 * so a screen could fetch them separately and need no server change at all — but two fetches
 * can straddle a re-join, and a table describing one join beside answers written against
 * another is a screen quietly pricing the wrong set of cards.
 *
 * Refusals worth branching on: `pricing_not_written` (the run predates the file, or has not
 * been joined — the remedy is a re-join and the message says so) and `no_such_run`.
 */
export async function getPricing(name: string): Promise<PricingPayload> {
  const held = pricingTables.get(name)
  if (held !== undefined && Date.now() - held.at < PRICING_TABLE_TTL_MS) return held.table
  /* ONLY AN ANSWER IS KEPT (never an open read, which a screen leaving would abort under a
   * second screen). Reads open at once still share through `request`. */
  const gen = writeGen
  const table = (await request(`/pipeline/runs/${encodeURIComponent(name)}/pricing`, NO_CACHE)) as PricingPayload
  if (gen === writeGen) pricingTables.set(name, { at: Date.now(), table })
  return table
}

/* ONE CLIENT COPY OF EACH RUN'S PRICING TABLE, for every screen that draws a figure off it (the
 * card hero, the box walk). A sale changes no reading, so a write does not drop it; a join does
 * (`runStep`), and the age bound is the backstop for a reading refreshed behind this page. */
/** Drops every kept table: a person pressed Reread, so the next ask goes to the server. */
export function forgetPricing(): void {
  pricingTables.clear()
  heldPrices.clear()
  floatHistories.clear()
  floatFacts.clear()
}

const PRICING_TABLE_TTL_MS = 5 * 60_000
const pricingTables = new Map<string, { at: number; table: PricingPayload }>()

/* THE STORE'S HELD MARKET FOR CARDS WITH NO RUN, which have no run table. One read answers every SKU asked with it,
 * kept until a write and for as long as a run table is. */
const heldPrices = new Map<string, { at: number; price: string | null }>()

/** The reading the store holds for a SKU, never an archive figure: the band draws the same figure for a card with a run.
 *  A `live` answer with no `reading` of its own is that reading. */
const readingOf = (entry: SoldPriceEntry | undefined): string | null =>
  entry === undefined ? null : (entry.reading ?? (entry.source === 'live' ? entry.market : null))

/** `sku`'s held market. When it is not kept yet, the one read asks for it and every SKU in `alongside` not kept either. */
export async function getHeldPrice(sku: string, alongside: readonly string[]): Promise<string | null> {
  const fresh = (one: string): boolean => {
    const held = heldPrices.get(one)
    return held !== undefined && Date.now() - held.at < PRICING_TABLE_TTL_MS
  }
  if (fresh(sku)) return heldPrices.get(sku)!.price
  const ask = [...new Set([sku, ...alongside])].filter((one) => !fresh(one)).sort()
  const gen = writeGen
  const found = await getSoldPrices(ask)
  if (gen === writeGen) for (const one of ask) heldPrices.set(one, { at: Date.now(), price: readingOf(found[one]) })
  return readingOf(found[sku])
}

/** What the live check counted. A preview counts what it would correct and record, and `caught_up`, the
 *  sales taken off here that the export already shows. A write also counts the listings it left as they
 *  were: `held`, published too recently, and `kept`, newer in the store. */
type LiveCounts = { copies: number; recorded: number; caught_up?: number; held?: number; kept?: number }

/**
 * The whole store against one live TCGplayer export — the fourth command, unscoped (D87).
 *
 * FREE, AND IT WRITES ONLY WHEN `write` IS TRUE. The preview is the default: it moves the
 * quantities the cap arithmetic reads, over every SKU at once.
 *
 * NOT `runStep(name, 'reconcile')`, WHICH STAYS. That answers one import against one Export
 * From Staged; this answers the store against a full live export, which is the only document
 * that can report the other direction — what TCGplayer holds that this pipeline never sent.
 */
export async function reconcileLive(
  /** The bytes an operator dropped, or `null` when `options.fetched` names a file this server
   *  already holds (D104). Never both — the route refuses rather than guessing. */
  file: CsvUpload | null,
  options: { write?: boolean; fetched?: string } = {},
): Promise<{ ok: boolean; exit_code: number; wrote: boolean; console: string; counts?: LiveCounts | null; live_read_at?: string | null }> {
  return (await request('/pipeline/reconcile-live', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      ...(file === null ? {} : { export: file }),
      ...(options.fetched === undefined ? {} : { fetched: options.fetched }),
      write: Boolean(options.write),
    }),
  })) as { ok: boolean; exit_code: number; wrote: boolean; console: string; counts?: LiveCounts | null; live_read_at?: string | null }
}

/* --------------------------------------------- the standing queues, refreshed store-wide */

/**
 * Re-resolve every OPEN queue entry against a current export, across every box.
 *
 * FREE, RE-RUNNABLE, AND THE PREVIEW IS THE DEFAULT — `reconcileLive`'s shape, because it
 * rewrites every open entry at once. Pass `{ write: true }` only after a preview has been
 * read.
 *
 * NO FILE IS UPLOADED, which is where this differs from `reconcileLive`: the exports are the
 * ones the joined runs already recorded. What a frozen entry needs is the LADDER as it stands
 * now, and that repairs it against the very file it was joined against.
 *
 * AN ANSWERED ENTRY IS NEVER RE-QUEUED. `store/queues.py:upsert` refuses a cleared position
 * and `release` refuses to drop one, so D28's undo stays the only door back out of an answer.
 *
 * A write also answers `left`, how many cards left Review, and `runs`, the runs that hold them,
 * each with its own `left`. `RefreshAnswer` says what a pass could not do.
 */
export async function refreshQueues(options: { write?: boolean } = {}): Promise<RefreshAnswer> {
  return (await request('/queues/refresh', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ write: Boolean(options.write) }),
  })) as RefreshAnswer
}

/* ------------------------------------------------- the stale-listing markdown (D100) */

/**
 * Which live listings are not selling, and what each would be re-priced to.
 *
 * FREE, AND `write` PRODUCES A WORKLIST RATHER THAN AN UPLOAD. Nothing on this path talks to
 * TCGplayer: the operator downloads the worklist, edits it or does not, and hands it back to
 * `applyMarkdown`, which is what writes the file they upload.
 *
 * NOTHING HERE CAN CHANGE A QUANTITY. Every row of every file this pair writes carries
 * `Add to Quantity` 0 — the price column edits the live listing in place and the quantity
 * column is a delta, so a price-only push adds nothing and deletes nothing. Uploading one of
 * these files twice is a no-op the second time, which is not true of an import from `emit`.
 *
 * `stamp` NAMES THE DIRECTORY A WRITE MADE, and is null on a preview. It is what
 * `applyMarkdown` and `markdownFileUrl` address.
 *
 * Refusals worth branching on: `export_required`, `export_empty`, `export_not_csv`,
 * `rule_invalid`, `basis_invalid`, `number_invalid`.
 */
export async function markdownListings(
  /** The bytes an operator dropped, or `null` when `options.fetched` names a file this server
   *  already holds (D104). Never both — the route refuses a request carrying two documents
   *  rather than guessing which one it meant. */
  file: CsvUpload | null,
  options: MarkdownAsk = {},
): Promise<MarkdownAnswer> {
  return (await request('/pipeline/markdowns', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(file === null ? { ...options } : { export: file, ...options }),
  })) as MarkdownAnswer
}

/**
 * The edited worklist back, and — with `write` — the price-only import CSV.
 *
 * SENDING NO `worklist` MEANS "the one you wrote", which is the flow for an operator who did
 * not want to edit anything: the worklist already carries a proposed price on every row.
 *
 * Refusals worth branching on: `stamp_invalid`, `no_such_markdown`, `no_worklist`. A
 * worklist the command itself refuses — a raised price, a duplicated SKU — comes back as a
 * 200 with `ok: false` and the reason in `console`, the way every other command seam does.
 */
export async function applyMarkdown(
  stamp: string,
  options: {
    worklist?: CsvUpload
    /** The pairs `#/pricing` holds, materialised into the two-column instruction sheet BY THE
     *  SERVER (D103). This client writes no CSV: `app/package.json` carries two runtime
     *  dependencies and PapaParse — the library CLAUDE.md requires for the job — is not one,
     *  and hand-rolling `join(',')` is the rule that lint exists to state. Mutually exclusive
     *  with `worklist`; both together is a refusal rather than a guess. */
    edits?: { sku: string; price: string }[]
    /** The corpus digest this screen last read. Refuses the WHOLE file if the pricing file has
     *  moved since — `apply --write` writes the corpus from a subprocess, which `emit` never
     *  did, so without this the operator's next keystroke is refused for a write they just
     *  made. Omit to say "did not read one", which the command allows. */
    revision?: string
    write?: boolean
    /** The Live tab's Singles / Sealed filter. The server refuses the whole request if an edit
     *  is of the other kind (`kind_mismatch`), so the filter's word is kept. Omit for both. */
    kind?: 'singles' | 'sealed'
    /** SKUs the Live tab saw typed THIS VISIT (`Pricing.tsx`'s `typedHere`). A SKU named here
     *  is never refused `earlier_lower` — the server has no other way to tell "typed again,
     *  same value" from "typed days ago", because `stamp_answers` keeps the old `at` when the
     *  value does not change. */
    typed?: string[]
  } = {},
): Promise<MarkdownAnswer> {
  return (await request(`/pipeline/markdowns/${encodeURIComponent(stamp)}/apply`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      worklist: options.worklist,
      edits: options.edits,
      revision: options.revision,
      kind: options.kind,
      typed: options.typed,
      write: Boolean(options.write),
    }),
  })) as MarkdownAnswer
}

/**
 * ONE PRESS for a mark-down: read what is live, then push and publish this markdown's file
 * (`D273`). **This changes what buyers pay.** A failed publish
 * rolls the push back server-side, so no half-sent state is left for a screen to explain.
 */
export async function sendMarkdown(stamp: string): Promise<MarkdownPublish> {
  return (await request(`/pipeline/markdowns/${encodeURIComponent(stamp)}/send`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ confirm: true }),
  })) as MarkdownPublish
}

/**
 * THE ONE PRESS for listings (`D273`): the server reads what is
 * live first and refuses whole if it cannot, writes the file behind the double-send guard,
 * sends it and makes it live. **This changes what buyers see.**
 *
 * `download: true` is "Download the file instead": the same live read and the same guard, then
 * it stops at the file. `confirm` is sent only on the real press, never defaulted.
 */
export async function sendCopies(
  runs: readonly string[],
  options: {
    download?: boolean
    splitThreshold?: boolean
    quantities?: Record<string, number>
    /** The price changes the button named. Only these may ride the send (round 6). */
    prices?: readonly PriceChange[]
    /** The live copies the button said listing rows move (round 7). */
    moves?: readonly LiveMove[]
    /** The digest of the typed prices the screen read. The send refuses `corpus_moved` when they were saved since. */
    revision?: string
    /** The screen's own id for this press. Its receipt gives it back, so a lost answer is settled from the receipt. */
    pressId?: string
  } = {},
): Promise<SendAnswer> {
  return (await request('/pipeline/send', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      runs,
      ...(options.pressId === undefined ? {} : { press_id: options.pressId }),
      ...(options.revision === undefined ? {} : { revision: options.revision }),
      ...(options.download ? { download: true } : { confirm: true }),
      ...(options.download && options.splitThreshold ? { split_threshold: true } : {}),
      ...quantitiesClaim(options.quantities),
      ...(options.prices !== undefined && options.prices.length > 0 ? { prices: options.prices } : {}),
      ...(options.moves !== undefined && options.moves.length > 0
        ? { moves: options.moves.map((move) => ({ sku: move.sku, price: move.price, copies: move.copies, was: move.was })) }
        : {}),
    }),
  })) as SendAnswer
}

/**
 * One press of kept suggestions alone: each is a price-only row on a listing that is already
 * live, so no run is named. Every price is marked `source: 'suggested'`, which is what lets the
 * server accept an empty `runs`, post it as "suggested", and measure it against the owner's
 * limit on the live price it reads itself (refused `suggestion_past_cap`).
 * **This changes what buyers pay.**
 */
export async function sendSuggestions(prices: readonly PriceChange[], revision?: string, pressId?: string): Promise<SendAnswer> {
  return sendCopies([], { prices: prices.map((price) => ({ ...price, source: 'suggested' as const })), revision, pressId })
}

/** The owner has read what the check after the wait found of one mark-down. */
export async function dismissMarkdownCheck(stamp: string): Promise<void> {
  await request(`/pipeline/markdowns/${encodeURIComponent(stamp)}/dismiss`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: '{}',
  })
}

/** Every send's receipt, what is written and not confirmed, and whether the live check is due. */
export async function sendsStatus(): Promise<SendsStatus> {
  return (await request('/pipeline/sends')) as SendsStatus
}

/** A written file's copies back on the list (the owner's ruling on unconfirmed copies). */
export async function takeBackSend(stamp: string): Promise<{ send: SendSummary; moved: number }> {
  return (await request(`/pipeline/sends/${encodeURIComponent(stamp)}/take-back`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ confirm: true }),
  })) as { send: SendSummary; moved: number }
}

/** Copies the owner removed from TCGplayer by hand go back on the list (`POST /pipeline/held/<sku>/unhold`).
 *  The answer carries what `reholdCopies` needs to take it back. */
export async function unholdCopies(sku: string): Promise<{ sku: string; moved: number; unheld: number; pushed: number }> {
  return (await request(`/pipeline/held/${encodeURIComponent(sku)}/unhold`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ confirm: true }),
  })) as { sku: string; moved: number; unheld: number; pushed: number }
}

/** The way back from `unholdCopies`: hold those copies again. Refused once a send has gone since. */
export async function reholdCopies(sku: string, copies: number, pushed: number): Promise<{ sku: string; held: number }> {
  return (await request(`/pipeline/held/${encodeURIComponent(sku)}/hold`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ confirm: true, copies, pushed }),
  })) as { sku: string; held: number }
}

/** Free a live send record the server cannot read, by key (DEBT59). `restoreUnreadableClaim` undoes it. */
export async function releaseUnreadableClaim(key: string): Promise<{ released: UnreadableClaim; status: SendsStatus }> {
  return (await request(`/pipeline/sends/unreadable/${encodeURIComponent(key)}/release`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ confirm: true }),
  })) as { released: UnreadableClaim; status: SendsStatus }
}

export async function restoreUnreadableClaim(key: string): Promise<{ restored: string; status: SendsStatus }> {
  return (await request(`/pipeline/sends/unreadable/${encodeURIComponent(key)}/restore`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({}),
  })) as { restored: string; status: SendsStatus }
}

/** The owner has read a taken-back receipt's warning, so the card stops drawing it. */
export async function dismissSendWarning(stamp: string): Promise<{ send: SendSummary }> {
  return (await request(`/pipeline/sends/${encodeURIComponent(stamp)}/dismiss`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({}),
  })) as { send: SendSummary }
}

/**
 * Read what is live and confirm every send that is due. The server runs it only when asked:
 * `force` is the manual "Check what is live" press, which runs with nothing due.
 */
export async function liveCheck(force = false): Promise<LiveCheckAnswer> {
  return (await request('/pipeline/live-check', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(force ? { force: true } : {}),
  })) as LiveCheckAnswer
}

/** The bytes of one file a send wrote, for "Download the file instead". */
export function sendFileUrl(stamp: string, file: string): string {
  return `${base}/pipeline/sends/${encodeURIComponent(stamp)}/file?name=${encodeURIComponent(file)}`
}

/**
 * Fetch the operator's own live listings from TCGplayer, and keep the file (D104).
 *
 * FREE. It starts no child and can put no number on an invoice — but it reads a secret and
 * opens a socket, which is the property `POST /pipeline/runs/<name>/export` already had and
 * almost nothing else does.
 *
 * THE SECOND DOCUMENT, NOT A SECOND SCOPE. `fetchExport` on a run brings the CATALOGUE, at
 * `MyInventory: False`, narrowed to that run's sets — the cards NOT listed. This brings the
 * opposite: everything live, every product line, which is what the markdown and the store-wide
 * reconcile both read. Hand the returned `fetched` name to either instead of an upload.
 *
 * Refusals worth branching on are the fetch family — `tcg_cookie_missing`,
 * `tcg_session_expired`, `tcg_request_rejected`, `tcg_unreachable` — each of which carries a
 * sentence saying whether the credential, the request or the host is the problem.
 */
export async function fetchLiveExport(): Promise<LiveExportFetched> {
  /* Read before the press, so what this press's run writes is told from an earlier run's. When this read fails,
     only a run that ends `done`, or one the press joined, is taken. */
  const before = await getPricesRefresh().catch(() => null)
  const started = (await request('/pipeline/live-export', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: '{}',
  })) as Partial<LiveExportFetched> & { started?: boolean }
  if (typeof started.fetched === 'string') return started as LiveExportFetched
  /* THE READ RUNS IN THE BACKGROUND, through the same worker as Refresh now: the press answers at
     once, and this waits for the run to end, then takes the listings' file name from its note. */
  for (let waited = 0; waited < LIVE_READ_WAIT_MS; waited += LIVE_READ_POLL_MS) {
    await new Promise((resolve) => setTimeout(resolve, LIVE_READ_POLL_MS))
    const now = await getPricesRefresh()
    if (now.state === 'running') continue
    /* AN `idle` SERVER RESTARTED and holds no run of this press: its whole note is an earlier run's. */
    if (now.state === 'idle') throw liveReadFailure('live_read_restarted', 'The server restarted during the read.')
    /* Whether this press's run wrote the note: its stamp changed since the read above (two server stamps,
       never this device's clock), or the press joined a run already under way (`started: false`). */
    const ours = (at: number | undefined, was: number | undefined): boolean =>
      at !== undefined && (started.started === false || (before !== null && at !== was))
    const listings = now.note?.steps?.['listings']
    const listingsWas = before?.note?.steps?.['listings']?.at
    const noted = now.note?.skipped
    const skipped =
      now.skipped !== undefined ||
      (now.state !== 'done' && noted !== undefined && ours(noted.at, before?.note?.skipped?.at))
    /* A death is this run's where its stamp moved during the wait, a joined run's too: it was still running
       at the read above. */
    const died = now.note?.steps?.['refresh']
    const death =
      now.state !== 'done' && before !== null && died !== undefined && died.at !== before.note?.steps?.['refresh']?.at
        ? died.message
        : undefined
    /* A JOINED RUN MAY END WITH NO READ OF ITS OWN: turned away, or dead before the listings step. The note
       then still holds an earlier run's file, told by a listings time that did not move during the wait. */
    const unread =
      started.started === false && (skipped || death !== undefined) && (before === null || listings?.at === listingsWas)
    /* The listings step answers first, and for itself: neither a later step that failed nor a skip note another
       job left while this run worked drops the file it saved. A run that failed never hands back an earlier run's file. */
    if (!unread && listings !== undefined && (now.state === 'done' || ours(listings.at, listingsWas))) {
      if (listings.ok && listings.fetched !== undefined) return { ok: true, fetched: listings.fetched } as LiveExportFetched
      throw liveReadFailure(listings.code, listings.message)
    }
    /* The run ended before it read the listings. */
    if (death !== undefined) throw liveReadFailure(undefined, `The live listings were not read. ${death}`)
    if (skipped) {
      throw liveReadFailure(
        'refresh_skipped',
        'The live listings were not read because another refresh is running. Try again when it ends.',
      )
    }
    throw liveReadFailure(undefined, undefined)
  }
  throw liveReadFailure('live_read_slow', 'The live listings are still being read. Try again in a minute.')
}

/** The codes the live read makes up. No server sent them, so a screen draws such a failure with no
 *  "What the server said". */
export const LIVE_READ_CODES: ReadonlySet<string> = new Set([
  'refresh_skipped',
  'live_read_failed',
  'live_read_slow',
  'live_read_restarted',
])

/* A refused read keeps the server's own code, so a screen can answer an expired sign-in with its press.
 * The status is 200: the refusal came inside an answer. Always a `ServerError`: `describeFailure` reads a
 * plain Error as a bug in the app, and the sentence would be lost. The message is empty where nothing says
 * why, and each screen words that case itself. */
function liveReadFailure(code: string | undefined, message: string | undefined): ServerError {
  return new ServerError(code ?? 'live_read_failed', message ?? '', 200)
}

const LIVE_READ_POLL_MS = 1000
const LIVE_READ_WAIT_MS = 600_000

/**
 * Every live listing one markdown's survey saw, refused rows included (D103).
 *
 * FREE, AND IT READS ONE FILE. This is the lens's whole input: `#/pricing?markdown=<stamp>`
 * draws the operator's entire live inventory out of it and lets staleness be a filter they
 * loosen rather than a decision taken before the data arrived.
 */
export async function getMarkdownTable(stamp: string): Promise<MarkdownTable> {
  return (await request(
    `/pipeline/markdowns/${encodeURIComponent(stamp)}/table`,
    NO_CACHE,
  )) as MarkdownTable
}

/**
 * The same reading `getPriceHistory` serves, addressed at a markdown instead of a run.
 *
 * ONE BODY, TWO ADDRESSES. The catalogue walk reads five identity cells off a verbatim export
 * row and a My Pricing export carries all five, so what a markdown needed was an address. It
 * LEAVES THE MACHINE exactly as the run route does — public hosts, nothing spent, one press.
 */
export async function markdownHistory(stamp: string, sku: string): Promise<PriceHistoryPayload> {
  return (await request(
    `/pipeline/markdowns/${encodeURIComponent(stamp)}/history?sku=${encodeURIComponent(sku)}`,
    NO_CACHE,
  )) as PriceHistoryPayload
}

/**
 * The strip, over the SKUs named — and the list is REQUIRED here where it is optional on a run.
 *
 * A survey is the whole live inventory. The run route measured 46 SKUs at ~34s of courtesy
 * delay, so an unfiltered walk over 441 rows is about five and a half minutes at a free public
 * mirror — which would make D278's press meaningless rather than merely slow. Send the rows the
 * operator is actually looking at, in chunks.
 */
export async function markdownTrends(stamp: string, skus: string[]): Promise<TrendsPayload> {
  const query = skus.map((sku) => `sku=${encodeURIComponent(sku)}`).join('&')
  return (await request(
    `/pipeline/markdowns/${encodeURIComponent(stamp)}/trends${query === '' ? '' : `?${query}`}`,
    NO_CACHE,
  )) as TrendsPayload
}

/** Every markdown this store has written, newest first. A read. */
export async function getMarkdowns(): Promise<{ markdowns: MarkdownSummary[] }> {
  return (await request('/pipeline/markdowns', NO_CACHE)) as { markdowns: MarkdownSummary[] }
}

/**
 * Where a markdown's files can be downloaded — the worklist to edit, the import to upload.
 *
 * A URL rather than a fetch, for `runFileUrl`'s reason: the browser's own download is what
 * the operator wants, and this is the file that goes into TCGplayer's My Pricing upload.
 */
export function markdownFileUrl(stamp: string, file: string): string {
  return `${base}/pipeline/markdowns/${encodeURIComponent(stamp)}/file?name=${encodeURIComponent(file)}`
}

/**
 * The pricing corpus — every listing answer this operator has given, and the policy (D86).
 *
 * ONE READ AND ONE WRITE FOR THE WHOLE SCREEN, whatever is on it. `#/pricing` used to fetch a
 * `decisions.json` per run it was showing and fan every answer back out to each of them; there
 * is one document now, so there is one of each.
 *
 * SEPARATE FROM `getPricingWorklist` BELOW ON PURPOSE. That answers which cards are in front
 * of the operator, out of which runs, with which export rows — it changes as the selection
 * does. This answers what has been decided, and it is the same document either way.
 */
export async function getPricingCorpus(): Promise<{
  corpus: PricingCorpus
  path: string
  revision: string
  /* WHICH ANSWERS A MASS-CLEAR MAY REMOVE, AND HOW OLD EACH ONE IS — IN THE ENVELOPE, beside
     `revision` and never inside `corpus`. `putPricingCorpus` sends the document back wholesale
     and the server round-trips every key it does not recognise, so a derived block written into
     the document would be carried into `inventory/prices.json` and read by the next screen as
     a stored fact. It is a reading of the file, not part of it.

     THE SERVER SAYS WHICH, THE SCREEN ONLY COUNTS. `#/pricing` has to put the figure in the
     label before the press — per scope and per age window — which means counting; it does that
     by intersecting this list with the rows it drew. Deciding *which answers are clearable*
     here instead would be `pipeline/corpus.py:clearable` written a second time in TypeScript,
     against the one file in this product that holds money. */
  clearable?: PricingClearable
  /* THE NEWEST CLEAR THAT CAN STILL BE UNDONE (UN-11), or null. The server keeps it beside
     the corpus, so the undo outlives the toast and a reload. Null once a send has carried a
     cleared SKU: the server decides that, and `restoreLastClear` is the press. */
  last_clear?: { count: number; at: number; id?: string } | null
  /* EVERY KEPT CLEAR THAT CAN STILL BE UNDONE, newest first (the owner's standing undo ruling,
     "Anytime, from a history"). Each has its own Restore, `restoreClear`. Absent from an older
     server, which offers `last_clear` alone. */
  clears?: KeptClear[]
}> {
  return (await request('/pricing', NO_CACHE)) as {
    corpus: PricingCorpus
    path: string
    revision: string
    clearable?: PricingClearable
    last_clear?: { count: number; at: number; id?: string } | null
    clears?: KeptClear[]
  }
}

/** One kept clear a restore can still undo: its id, how many prices it took, and the unix
 *  second it took them. */
export type KeptClear = { id?: string; count: number; at: number }

/** Put back ONE kept clear, by its id, off the server's own copy. It refuses
 *  `clear_built_on` once a send has carried one of its SKUs, and `no_clear_to_restore` once it
 *  is gone. A price typed since is kept and named in `skipped`. */
export async function restoreClear(
  clear: string,
  revision?: string,
): Promise<PricingRestoreResult> {
  return (await request('/pricing/restore', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ clear, ...(revision === undefined ? {} : { revision }) }),
  })) as PricingRestoreResult
}

/**
 * Clear typed prices in bulk — the operator's own ask (D168):
 * *"after several emits a lot of pricing is pre typed but stale and there's no way to mass
 * clear"*.
 *
 * IT IS DESTRUCTIVE AND IT IS THE ONLY CALL IN THIS FILE THAT REMOVES A PRICING ANSWER. What
 * comes back is `cleared` — the answers themselves, with the dates they were typed on — which
 * is what `restorePricingAnswers` below puts back. A press that hands back a list of SKUs would
 * make the undo a re-type.
 *
 * `skus` IS A SCOPE AND NEVER A PREDICATE. Omit it for the whole store; pass the worklist's own
 * SKUs to hold the blast radius to what is on screen. Either way the server re-derives what may
 * go from the file as it stands, so this list can narrow the act and can never widen it: name a
 * hold here and it is reported as a hold, not cleared.
 *
 * `olderThanDays` IS A FILTER THE OPERATOR POINTS AND NOT A POLICY THE STORE CARRIES. Offered an
 * expiry rule — a typed price ageing out by itself — the owner said *"Just give me a mass-clear
 * button."* Omitted means every age.
 */
export async function clearPricingAnswers(options: {
  revision?: string
  skus?: readonly string[]
  olderThanDays?: number
}): Promise<PricingClearResult> {
  return (await request('/pricing/clear', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      ...(options.revision === undefined ? {} : { revision: options.revision }),
      ...(options.skus === undefined ? {} : { skus: [...options.skus] }),
      ...(options.olderThanDays === undefined
        ? {}
        : { older_than_days: options.olderThanDays }),
    }),
  })) as PricingClearResult
}

/**
 * Put back exactly what a clear removed — the way back, and the inverse of the call above.
 *
 * IT WRITES ONLY A SKU THE CORPUS NO LONGER ANSWERS, so an undo can never overwrite a price
 * typed since the clear; those come back named in `skipped`. And it writes each answer's `at`
 * verbatim rather than stamping it, because a restore is the assertion that an answer given
 * five days ago was never withdrawn — stamping would make the undo of a clear read as a
 * store-wide re-pricing on the next markdown survey (D103's ratchet).
 *
 * HAND IT A CLEAR'S OWN `cleared` MAP AND NOTHING ELSE. It is not a general write path — that
 * is `putPricingCorpus`, unchanged.
 */
export async function restorePricingAnswers(
  answers: PricingClearResult['cleared'],
  revision?: string,
  clear?: string,
): Promise<PricingRestoreResult> {
  return (await request('/pricing/restore', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ answers, ...(revision === undefined ? {} : { revision }), ...(clear === undefined ? {} : { clear }) }),
  })) as PricingRestoreResult
}

/**
 * Put back the newest clear, read off the server rather than the toast (UN-11). It holds
 * until a send carries a cleared SKU. After that it refuses `clear_built_on`, and the fix is
 * to type the prices again. `no_clear_to_restore` means there is nothing kept. The answer has
 * `restorePricingAnswers`'s shape, and a price typed since is kept and named in `skipped`.
 */
export async function restoreLastClear(
  revision?: string,
): Promise<PricingRestoreResult> {
  return (await request('/pricing/restore', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(revision === undefined ? { last_clear: true } : { last_clear: true, revision }),
  })) as PricingRestoreResult
}

/**
 * Keep the ticks the owner pressed on suggestions, and forget the ticks of `drop`. The server holds
 * them beside the price file, so they survive a reload; the worklist's `live` rows answer which still
 * hold (`LiveListing.ticked`), and no tolerance is worked out here. No revision: this is not the corpus.
 */
export async function keepTicks(
  ticks: Readonly<Record<string, KeptTick>>,
  drop: readonly string[] = [],
): Promise<void> {
  await request('/pricing/ticks', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ ticks, drop }),
  })
}

/**
 * Replace the corpus. Wholesale, for D86's reason: the screen round-trips every key it does
 * not understand, so a hand-written `_note` survives a client that never heard of it. This is
 * the ONE pricing write in the app — the per-run `PUT .../decisions` it replaced is deleted
 * (D86, amended 2026-09-02).
 */
export async function putPricingCorpus(
  corpus: PricingCorpus,
  revision?: string,
): Promise<{ ok: boolean; written: string; answers: number; revision: string }> {
  /* `revision` IS THE STALE-WRITE GUARD AND IT TRAVELS BESIDE THE DOCUMENT, NEVER IN IT. This
     route replaces `inventory/prices.json` wholesale, so a screen holding a snapshot from mount
     silently reverts anything written underneath it on the next keystroke — no error anywhere,
     on the one file in this product that holds money. Two tabs on `#/pricing` reach that today,
     and so does `banchi prices adopt --write` while one is open.

     Sending it INSIDE the corpus would put it in the object `Pricing.tsx` dirty-checks by
     identity, and every landed write would then rebuild that object and re-dirty the screen —
     an endless unsaved -> saving -> unsaved oscillation. Omitted means "did not read one",
     which the route allows for the terminal user editing the file by hand. */
  return (await request('/pricing', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(revision === undefined ? { corpus } : { corpus, revision }),
  })) as { ok: boolean; written: string; answers: number; revision: string }
}

/**
 * The cross-run pricing worklist — one list of cards over several runs (D86).
 *
 * WITH NO ARGUMENT IT ASKS FOR THE WORK, NOT FOR EVERYTHING. The server picks every run that
 * still has pricing in it: joined and never emitted, or emitted and still blocking `emit`.
 * That is the state `#/pricing` opens in, and it is why the screen needs no scope on arrival.
 *
 * `run` REPEATS rather than carrying a comma list, matching `getPriceTrends` above and
 * `/scope` beside it, for their reason: a comma inside a value is indistinguishable from the
 * separator. A named run is drawn whether or not the server would have chosen it — asking for
 * one has already answered the question the filter exists to ask.
 *
 * IT IS A READ AND IT SPENDS NOTHING. The write path is `putPricingCorpus` above — one
 * document for the store, however many runs are on screen.
 */
export async function getPricingWorklist(runs: readonly string[] = []): Promise<PricingWorklist> {
  const query = runs.map((run) => `run=${encodeURIComponent(run)}`).join('&')
  return (await request(
    `/pipeline/pricing${query === '' ? '' : `?${query}`}`,
    NO_CACHE,
  )) as PricingWorklist
}

/**
 * Every card on hand, ranked by what TCGplayer says it is worth, with the drawer each one
 * sits in — so the operator can take a band out of the boxes.
 *
 * PAGINATED, AS OF STORE-SCALING ITEM 7. `GET /pipeline/value` with no query string still
 * answers the whole unpaginated shape (`ValueTable`, above) for T7 and any other direct
 * caller, but this client never asks for that shape any more: the row list pages by a VALUE
 * CURSOR (never an offset, so a concurrent sale or capture cannot skip or repeat a row) and
 * the aggregates — `boxes`, `unrankable`, `totals`, `sources` — are computed server-side over
 * EVERY on-hand row regardless of which page is open, so D277's "nothing on hand is omitted"
 * never shrinks to "what this page could see". At 2,535 cards the old shape measured ~739KB
 * in one response; a page is bounded by `limit` instead.
 */
export type ValueAggregates = Pick<
  ValueTable,
  'at' | 'basis' | 'threshold' | 'sources' | 'boxes' | 'unrankable'
> & { totals: ValueTable['totals'] }

export type ValuePage = ValueAggregates & {
  rows: ValueCopy[]
  next: string | null
  total: number
}

/**
 * One page of a band — `top`, `bottom` or `gaps` — plus the same store-wide aggregates every
 * page carries. `after` is a cursor from a previous page's `next`, echoed back verbatim; the
 * client never inspects it. See `getValueAggregates` below for the aggregates-only form.
 */
export async function getValuePage(options: {
  band: 'top' | 'bottom' | 'gaps'
  box?: number | null
  after?: string | null
  limit?: number
}): Promise<ValuePage> {
  const query = new URLSearchParams()
  query.set('band', options.band)
  if (options.box !== undefined && options.box !== null) query.set('box', String(options.box))
  if (options.after) query.set('after', options.after)
  if (options.limit !== undefined) query.set('limit', String(options.limit))
  return (await request(`/pipeline/value?${query.toString()}`, NO_CACHE)) as ValuePage
}

/**
 * The aggregates alone, with no rows to draw and none to discard. Every band's own chip count
 * — a percentile share, the cut-off split — is arithmetic over these figures (`totals.valued`,
 * a box's own `valued`), never a row list (see `ValueBands.tsx`'s file header), so this is what
 * a screen fetches BEFORE it knows which band the operator wants to look at.
 *
 * `limit: 0` ASKS FOR ZERO ROWS RATHER THAN FETCHING A REAL PAGE AND THROWING IT AWAY. The
 * aggregate pass runs over the whole store either way — that cost is not avoidable — but the
 * ROWS this puts on the wire are genuinely empty, never a real page discarded client-side.
 */
export async function getValueAggregates(box?: number | null): Promise<ValueAggregates> {
  const page = await getValuePage({ band: 'top', box, limit: 0 })
  const { rows: _rows, next: _next, total: _total, ...aggregates } = page
  return aggregates
}

/**
 * What one SKU has actually been selling for — a volume-weighted mean, a momentum reading
 * and the buckets behind them, over a daily range and a weekly one.
 *
 * THE ONE CALL IN THIS FILE THAT LEAVES THE MACHINE, and it is worth knowing at the call
 * site rather than only in the server. The capture server fetches from `tcgcsv.com` and
 * `infinite-api.tcgplayer.com` to answer it: both public, no key, no account, nothing spent.
 * What it costs is TIME — about 1.3s cold and 5ms warm, measured — because the walk is
 * sku -> product -> history across two hosts, cached on disk with the module's own TTLs.
 *
 * SO IT MAY NEVER BE FIRED BY A WALK. This is not a preference and it is the reason the
 * control on `#/pricing` is a press rather than an effect on the focused row: arrowing down
 * fifty SKUs with a follow-focus panel open would be fifty requests at a free public mirror,
 * which is the one way this feature could become rude. One press, one card.
 *
 * IT PRICES NOTHING. D8 makes the TCGplayer export the pricing source and this reopens none
 * of it — the payload carries the export's own `market` beside the reading so the two can be
 * put side by side, and nothing here is written back or fed to a rule.
 *
 * Refusals worth branching on: `not_catalogued` (a `misc` card has no product line to look a
 * category up by, which D22 makes permanent rather than a missing export),
 * `history_unresolved` (no single product matched — it refuses rather than guessing),
 * `history_unreachable` (a mirror did not answer; nothing is wrong with the run),
 * `sku_not_in_run` and `pricing_not_written`.
 */
export async function getPriceHistory(
  run: string,
  sku: string,
): Promise<PriceHistoryPayload> {
  return (await request(
    `/pipeline/runs/${encodeURIComponent(run)}/history?sku=${encodeURIComponent(sku)}`,
    NO_CACHE,
  )) as PriceHistoryPayload
}

/**
 * One product's market history, addressed by SKU — the per-product view's own read
 * (`#/product`, D227).
 *
 * ARCHIVE FIRST, LIVE ONLY WHEN THE ARCHIVE HAS NEVER SWEPT THIS SKU. Unlike
 * `getPriceHistory` above, this call does NOT always leave the machine — read the answer's
 * own `source` field. A SKU `banchi archive sweep` has already visited answers straight off
 * `store/pricearchive.py`, no socket opened. Only a SKU the archive has zero rows for at all
 * reaches the same live reader `getPriceHistory` always does.
 *
 * PRESSED ON PAGE LOAD, NOT ON A WALK. This is a per-product PAGE, not a row in a list — one
 * SKU per navigation, never fifty in a loop, so the "never fired by a walk" rule
 * `getPriceHistory`'s own docstring states does not need a second press here to hold.
 *
 * Refusals worth branching on: `sku_unknown` (no card in this store has ever carried this
 * SKU), `not_catalogued` (D22's `misc`), and the live-fallback path's own
 * `history_unresolved` / `history_unreachable` / `history_blocked`.
 */
export async function getProductHistory(sku: string): Promise<ProductHistoryPayload> {
  return (await request(
    `/pipeline/products/${encodeURIComponent(sku)}/history`,
    NO_CACHE,
  )) as ProductHistoryPayload
}

/** What this seller got for the product, against the archived market on each sale date
 *  (DEBT70). Read-only. `configured: false` when the server was given no sales export. */
export async function getProductRealized(sku: string): Promise<RealizedPayload> {
  return (await request(
    `/pipeline/products/${encodeURIComponent(sku)}/realized`,
    NO_CACHE,
  )) as RealizedPayload
}

/**
 * The same reading for MANY SKUs at once — a shape and a sign each, for the strip on the row.
 *
 * D278 NAMED THIS CALL AND THE CONDITION FOR MAKING IT. That entry made the history a press
 * per card precisely so a walk down fifty rows could not fire fifty requests, and it named
 * what would reopen the question: the panel being wanted on every card, answered by a
 * BATCHED route and a column on the row. The owner asked for exactly that on 2026-08-31, and
 * D277 is the answer.
 *
 * SO IT IS STILL A PRESS AND MAY NEVER BECOME AN EFFECT. Nothing about this being one call
 * instead of forty-six makes it cheap: it is ~92 requests at two free public mirrors, 37.7s
 * cold and 0.15s warm, measured on `2026-08-31-box3-01`. A `useEffect` that fired it on mount
 * would spend that on every visit to `#/pricing` for readings nobody asked for, which is the
 * one way D278 said this feature could become rude — and the reason it is rude has nothing to
 * do with how many HTTP calls the browser makes.
 *
 * `skus` IS THE CHUNK AND IT IS WHY THE STRIP FILLS IN WAVES. With none, the route walks the
 * run's own table and skips the rows it can add nothing for; with a list, it fetches exactly
 * those. The caller splits the open rows into small groups so 37 seconds arrives as six
 * partial answers rather than one blank half-minute.
 *
 * IT PRICES NOTHING. Every field it carries is dimensionless or a date — see `TrendRange`,
 * which says why the dollars stayed on the panel.
 */
export async function getPriceTrends(run: string, skus: string[] = []): Promise<TrendsPayload> {
  /* `sku` REPEATS rather than carrying a comma list, matching `/scope`'s `set_ids` one route
     down and for its reason: a comma inside a value is indistinguishable from the separator. */
  const query = skus.map((sku) => `sku=${encodeURIComponent(sku)}`).join('&')
  return (await request(
    `/pipeline/runs/${encodeURIComponent(run)}/trends${query === '' ? '' : `?${query}`}`,
    NO_CACHE,
  )) as TrendsPayload
}

/** One SKU's answer from `getSoldPrices` — a market figure as text, when it dates from as a
 *  Unix second, and which table answered. `source: 'archive'` is a `price_history`
 *  bucket (D219), its own calendar day as `at`; `source: 'live'` is a
 *  `readings` (D189) row, its own fetch/join moment as `at`. The two ages mean different
 *  things and neither is converted into the other. */
export type SoldPriceEntry = { market: string; at: number; source: 'archive' | 'live'; reading?: string }

/** `sku -> SoldPriceEntry`, for exactly the SKUs asked. A SKU neither table has ever priced
 *  is simply ABSENT, never a `null` — `do_pipeline_price_now`'s own contract, D277's
 *  `no_reading` shape carried over. */
export type SoldPricesLookup = Record<string, SoldPriceEntry>

/**
 * Named SKUs, the newer of the price-history archive and the `readings` table for each —
 * `#/revenue`'s "then against now" over a SKU that may well have LEFT inventory the day it
 * sold, which `getValuePage`'s on-hand filter would never carry, and which `readings` alone
 * answered for under 1% of the owner's real gross and NONE of the sealed product that is
 * most of it (measured; see `do_pipeline_price_now`'s own header for the numbers).
 *
 * A PLAIN READ, UNLIKE `getPriceHistory`/`getPriceTrends` ABOVE: neither table leaves the
 * machine, so D278's cost argument for gating those behind a press does not apply here on its
 * own terms — the reason THIS call is still a press and not an effect is `#/revenue`'s own
 * ruling: both tables are caches, however cheap the read is, and a screen that fetched on
 * mount would draw a number that looks live and is not (D225).
 */
export async function getSoldPrices(skus: string[]): Promise<SoldPricesLookup> {
  if (skus.length === 0) return {}
  const query = skus.map((sku) => `sku=${encodeURIComponent(sku)}`).join('&')
  const body = (await request(`/pipeline/price-now?${query}`, NO_CACHE)) as { prices: SoldPricesLookup }
  return body.prices
}

/**
 * UNSOLD stock, valued by SKU off the price-history archive, one range at a time
 * (`GET /pipeline/holdings-value?range=<range>`, D236). NEVER `#/revenue`'s `getSoldPrices`
 * figure — that is what already sold; this is what is still on the shelf, and D236 is the
 * owner's own ruling that the two may never merge into one number.
 *
 * A PLAIN READ, LIKE `getPriceHistory`/`getSoldPrices` ABOVE — a press, never a mount, on
 * this screen's own convention: `#/revenue` fetches this behind an explicit control, not on
 * load, so opening Sales never gets slower for a report this section does not need yet.
 */
export async function getHoldingsValue(range: HoldingsRange = 'month'): Promise<HoldingsValuePayload> {
  return (await request(
    `/pipeline/holdings-value?range=${encodeURIComponent(range)}`,
    NO_CACHE,
  )) as HoldingsValuePayload
}

/**
 * Listed SKUs whose market moved more than the threshold since listing, and how the last
 * scheduled market read ended (`GET /pipeline/movers`, DEBT69). A plain read: it shows what
 * moved and changes no price.
 */
export async function getPriceMovers(): Promise<PriceMoversPayload> {
  return (await request('/pipeline/movers', NO_CACHE)) as PriceMoversPayload
}

/**
 * The Trends strips the daily job saved overnight, and how that read ended
 * (`GET /pipeline/trends-saved`, D278). A local read with no market request, so `#/pricing` may
 * draw it at first paint. The Trends press (`getPriceTrends`) stays, to refresh.
 */
export async function getSavedTrends(): Promise<SavedTrendsPayload> {
  return (await request('/pipeline/trends-saved', NO_CACHE)) as SavedTrendsPayload
}

/** Everything the product sheet says about one card's prices and sales (`GET /pipeline/price-facts`).
 *  A local read: it opens no request at a market host, so a press of T costs nothing. */
export async function getPriceFacts(sku: string): Promise<PriceFacts> {
  return (await request(`/pipeline/price-facts?sku=${encodeURIComponent(sku)}`, NO_CACHE)) as PriceFacts
}

/* THE HISTORY CARD'S KEPT READS (`HistoryFloat.tsx`): one history and one price read per SKU, so a revisit sends
 * nothing (D278). Kept like `pricingTables`: only an answer, never an open read (reads open at once still share
 * through `request`), and only when no write came while it ran. A write clears both, so the open after a send reads
 * the store as it is now. A failed read is not kept, so the next open tries again. */
const floatHistories = new Map<string, ProductHistoryPayload>()
const floatFacts = new Map<string, PriceFacts>()
async function kept<T>(held: Map<string, T>, sku: string, read: (sku: string) => Promise<T>): Promise<T> {
  const answer = held.get(sku)
  if (answer !== undefined) return answer
  const gen = writeGen
  const fresh = await read(sku)
  if (gen === writeGen) held.set(sku, fresh)
  return fresh
}
/** `getProductHistory` for the history card, kept per SKU until a write. */
export const getFloatHistory = (sku: string): Promise<ProductHistoryPayload> => kept(floatHistories, sku, getProductHistory)
/** `getPriceFacts` for the history card, kept per SKU until a write. */
export const getFloatPriceFacts = (sku: string): Promise<PriceFacts> => kept(floatFacts, sku, getPriceFacts)
/** Both of the card's reads for this SKU are kept, so it may draw at once. */
export const floatReadsKept = (sku: string): boolean => floatHistories.has(sku) && floatFacts.has(sku)

/** Where "Refresh now" is (`GET /pipeline/prices/refresh`). A local read. */
export async function getPricesRefresh(): Promise<PricesRefreshState> {
  return (await request('/pipeline/prices/refresh', NO_CACHE)) as PricesRefreshState
}

/** "Refresh now" (`POST /pipeline/prices/refresh`): starts the work and answers at once. Free, and
 *  only a press calls it. `force` presses again inside the double-press guard, from "Try again" alone. */
export async function startPricesRefresh(force = false): Promise<void> {
  await request('/pipeline/prices/refresh', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(force ? { force: true } : {}),
  })
}

/** One SKU's answer from `getSkuPhotos` — the first on-hand copy of that SKU that still
 *  carries a photograph, exactly `photoUrl`'s own `(box, index, cid)` triple. */
export type SkuPhotoEntry = { box: number; index: number; cid: string | null; capture_id?: string | null }

/** `getSkuPhotos`'s own answer, two fields so the caller knows which kind of photo it has
 *  (F2, the owner: "why does the sales page not pull the icons like you're able to do on
 *  sets and pricing?"). `photos` is unchanged (D298): this store's own photograph, keyed by
 *  SKU. `stockPhotos` is F2's own addition — a hotlinked catalogue image (D301's same
 *  posture, Sets and Pricing's own resolver) for a SKU with no on-hand photographed copy, a
 *  single by number or a SEALED product by name, Pokemon included. A SKU never appears in
 *  both. */
export type SkuPhotos = {
  readonly photos: Readonly<Record<string, SkuPhotoEntry>>
  readonly stockPhotos: Readonly<Record<string, string>>
  /** SKUs with no URL yet because their catalogue group is still loading. A SKU in
   *  neither field and not here has a final answer: no photo. */
  readonly pending: readonly string[]
}

/** One ask names at most this many SKUs: the server's own `SKUS_PHOTOS_LIMIT`
 *  (`server/capture_server.py`) refuses a call over it, and no constant crosses the language gap,
 *  so the two are kept equal by hand. */
const SKU_PHOTO_BATCH = 40

/** `sku -> its photo`, for exactly the SKUs asked. A SKU with no photograph of either kind
 *  is simply ABSENT from both fields — never a guess (`GET /skus/photos?sku=<s>&sku=<s>`,
 *  D298, amended F2). `#/revenue`'s own reason: a sold card's own photograph is usually
 *  reclaimed on purpose (D89), so a sales row's thumbnail is ANOTHER copy of the same SKU,
 *  never the one that actually sold — and past that, a stock photo off the same catalogue
 *  Sets and Pricing already read. A plain read, costs nothing, so this screen calls it on
 *  arrival rather than gating it behind a press. */
export async function getSkuPhotos(skus: string[], exact = false): Promise<SkuPhotos> {
  const out: SkuPhotos = { photos: {}, stockPhotos: {}, pending: [] }
  const pending: string[] = []
  // In turns of SKU_PHOTO_BATCH, one after another: a long list stays under the request-line
  // limit and never lands on the server as a burst.
  for (let at = 0; at < skus.length; at += SKU_PHOTO_BATCH) {
    const query = skus.slice(at, at + SKU_PHOTO_BATCH).map((sku) => `sku=${encodeURIComponent(sku)}`).join('&')
    const body = (await request(`/skus/photos?${query}${exact ? '&exact=1' : ''}`, NO_CACHE)) as {
      photos: Record<string, SkuPhotoEntry>
      stock_photos: Record<string, string>
      pending?: string[]
    }
    Object.assign(out.photos, body.photos)
    Object.assign(out.stockPhotos, body.stock_photos)
    pending.push(...(body.pending ?? []))
  }
  return { ...out, pending }
}

/** Waits between re-asks, in order; the last one repeats for as long as the caller stays. */
export const SKU_PHOTO_BACKOFF_MS = [1000, 2000, 4000, 8000] as const

/** The tail of every photo ask this page has queued. Each ask waits for the one before it, from
 *  whichever caller asked, so the server never holds two photo calls from this page. */
let skuPhotoLine: Promise<unknown> = Promise.resolve()

/** `getSkuPhotos`, settled: asks in batches of `SKU_PHOTO_BATCH` and calls
 *  `onAnswer(answer, covered)` as each batch answers, so its rows draw without waiting for the
 *  others. `covered` is the SKUs that answer speaks for: the ones in `answer.pending` are still
 *  out, the rest are final. A batch with SKUs still pending, and a batch that failed, are
 *  re-asked alone (only their own SKUs): one timer per poll, on `SKU_PHOTO_BACKOFF_MS`, then each
 *  such batch one after another, until the returned stop function runs. A failure is never taken
 *  as "no photo", except a 4xx that `failureKind` calls a refusal: no retry changes it, so its
 *  SKUs settle as final with no photo. The catalogue loads in the background and the capture
 *  server may be busy, and the owner's open screen is the reason to keep asking. Every ask, the
 *  first pass and each retry, waits its turn on one line that every caller shares, so at most
 *  one photo call is in flight however many rows are shown. The one client path for a SKU's
 *  photo, so no screen keeps its own retry. `exact` asks for an order line's own product:
 *  number AND name. */
export function getSkuPhotosSettled(
  skus: string[],
  onAnswer: (answer: SkuPhotos, covered: string[]) => void,
  exact = false,
): () => void {
  let stopped = false
  let timer: number | undefined
  const none: SkuPhotos = { photos: {}, stockPhotos: {}, pending: [] }
  // One call, in line. A turn that comes up after the stop asks nothing.
  const inLine = (wanted: string[]): Promise<SkuPhotos | null> => {
    const turn = skuPhotoLine.then(() => (stopped ? null : getSkuPhotos(wanted, exact)))
    skuPhotoLine = turn.catch(() => undefined)
    return turn
  }
  const poll = async (batches: string[][], round: number): Promise<void> => {
    const left: string[][] = []
    for (const wanted of batches) {
      try {
        const found = await inLine(wanted)
        if (stopped || found === null) return
        onAnswer(found, wanted)
        if (found.pending.length > 0) left.push([...found.pending])
      } catch (error: unknown) {
        if (stopped) return
        const refused =
          error instanceof ServerError && error.status >= 400 && error.status < 500 && failureKind(error.code, error.status) === 'refusal'
        if (refused) onAnswer(none, wanted)
        else left.push(wanted)
      }
    }
    if (left.length === 0 || stopped) return
    timer = window.setTimeout(() => void poll(left, round + 1), SKU_PHOTO_BACKOFF_MS[Math.min(round, SKU_PHOTO_BACKOFF_MS.length - 1)])
  }
  const batches: string[][] = []
  for (let at = 0; at < skus.length; at += SKU_PHOTO_BATCH) batches.push(skus.slice(at, at + SKU_PHOTO_BATCH))
  void poll(batches, 0)
  return () => {
    stopped = true
    window.clearTimeout(timer)
  }
}

/** Every on-hand card, grouped by set, one row per distinct card with its quantity — the
 *  owner's "by set order" view (`#/inventory?view=sets`). A read; costs nothing, holds
 *  nothing, aggregates server-side. */
export async function getInventorySets(): Promise<SetsReport> {
  return (await request('/pipeline/sets', NO_CACHE)) as SetsReport
}

/** Every run, newest first. A read; costs nothing and holds nothing, so a run started from
 *  a terminal appears here exactly as one started from this app does. */
export async function getRuns(): Promise<RunSummary[]> {
  const body = (await request('/pipeline/runs', NO_CACHE)) as { runs: RunSummary[] }
  return body.runs
}

/** One run, with its console tail and its artefacts. This is the poll. */
export async function getRun(name: string): Promise<RunDetail> {
  return (await request(`/pipeline/runs/${encodeURIComponent(name)}`, NO_CACHE)) as RunDetail
}

/**
 * A free step: `join`, `emit` or `reconcile`. Runs inside the request and returns its own
 * stdout.
 *
 * A NON-ZERO EXIT IS NOT A THROW. The promise resolves with `ok: false` and the console
 * attached, because `emit` refusing while a price is unanswered is the most useful thing
 * that command does and the screen needs the sentence naming the SKU, not an error class.
 * Only a refusal the ROUTE made — a bad rule, a file that is not a CSV, a run that does not
 * exist — arrives as a `ServerError`.
 *
 * `exports` absent means re-use whatever this run was last joined against, which is what
 * keeps `join` free and re-runnable from a screen: change the rule, clear a review, press
 * it again. An empty array is refused rather than read as that, because a selection that
 * failed to send must not silently become "use the old file".
 *
 * `fetched` names files this run already holds, put there by `fetchExport` (D65). A name
 * rather than a re-upload: the server has the bytes. The two compose, which is what a
 * mixed-game run needs — one game fetched beside another uploaded.
 */
/**
 * Fetch this run's Filtered Export from TCGplayer instead of downloading and uploading it
 * (D65). Free: it spends nothing, and `POST /pipeline/identify` is still the only route that
 * can. Reported separately from the join so a failure is attributable to one or the other.
 *
 * EVERY REFUSAL IS A SENTENCE WITH NOTHING TO PRESS. `tcg_cookie_missing`,
 * `tcg_session_expired`, `tcg_blocked`, `export_wrong_game` and `export_scope_incomplete`
 * each arrive as a `ServerError` carrying a sentence to read, and each is fixed somewhere
 * other than this screen. The two acknowledgements this once took — `acceptUnverified` and
 * `acceptNarrower` — went with the delta guard they answered (D65 names the scope, so the file is checked for what was asked, and the receipt's `previous`
 * says what the last join used beside what arrived.
 */
/**
 * The real set names for a game (D65), for the capture screen's hint field.
 *
 * NEVER THROWS FOR A MISSING LIST. The server answers 200 with an empty `sets` and a `reason`
 * whenever it could not fetch — no cookie, no network, the portal down — because the capture
 * screen is the rig and D19 measures its cadence in milliseconds. A hint field that refused to
 * open because an autocomplete failed would be a worse product than one with no autocomplete.
 */
export async function getTcgSets(game: string): Promise<TcgSets> {
  return (await request(`/tcg/sets?game=${encodeURIComponent(game)}`, NO_CACHE)) as TcgSets
}

/**
 * What a fetch WOULD ask TCGplayer for, before one is pressed (D76).
 *
 * FREE, AND IT PRESSES NOTHING. The same three fields `fetchExport` takes go out here, so the
 * panel describes the scope the button is about to send rather than a second guess at it.
 *
 * NEVER THROWS FOR A MIXED-GAME RUN. `POST .../export` refuses one with `game_required`
 * because a category is scalar; this answers 200 with the list, because the screen that has
 * to ask which game cannot draw the picker from a route that refuses without one.
 */
export async function getExportScope(
  name: string,
  options: { game?: string; scope?: 'category' | 'sets'; setIds?: number[] } = {},
): Promise<ExportScope> {
  const query = new URLSearchParams()
  if (options.game !== undefined) query.set('game', options.game)
  if (options.scope !== undefined) query.set('scope', options.scope)
  /* REPEATED rather than comma-joined, which is the shape the dispatcher reads with
     `parse_qs`. A comma list is one value away from a set name that contains a comma. */
  for (const id of options.setIds ?? []) query.append('set_ids', String(id))
  const tail = query.toString()
  return (await request(
    `/pipeline/runs/${encodeURIComponent(name)}/scope${tail === '' ? '' : `?${tail}`}`,
    NO_CACHE,
  )) as ExportScope
}

/** Fetch one game's whole TCGplayer price list, with no run: the press on the matched-but-not-filed
 *  sheet. FREE. A list already taken today is reused. */
export async function fetchGameExport(game: string): Promise<{ ok: boolean; game: string; rows: number; reused: boolean }> {
  return (await request(`/pipeline/games/${encodeURIComponent(game)}/export`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({}),
  })) as { ok: boolean; game: string; rows: number; reused: boolean }
}

export async function fetchExport(
  name: string,
  options: {
    /** Which category to ask for. Required only where the run holds more than one game —
     *  one fetch answers for one category, because `CategoryId` is scalar in the portal. */
    game?: string
    /** D76's axis. Absent uses the game's own rule from the registry. */
    scope?: 'category' | 'sets'
    /** TCGplayer set ids, ticked by hand. Outranks both the rule and the cards' own hints:
     *  the unanimity rule guesses at what the box is, and this is somebody saying. */
    setIds?: number[]
  } = {},
): Promise<ExportFetched> {
  return (await request(`/pipeline/runs/${encodeURIComponent(name)}/export`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      game: options.game,
      scope: options.scope,
      set_ids: options.setIds,
    }),
  })) as ExportFetched
}

/**
 * THE AUTOMATIC MATCH (flow interview, Q4): fetch the catalogue and match the run to it, the
 * moment its reading is done. The screen calls it for every run it sees waiting for a match;
 * a problem is recorded server-side as the run's next step and is not asked again unless
 * `retry` is the door's own press.
 */
export async function matchRun(name: string, retry = false): Promise<RunMatchAnswer> {
  return (await request(`/pipeline/runs/${encodeURIComponent(name)}/match`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(retry ? { retry: true } : {}),
  })) as RunMatchAnswer
}

export async function runStep(
  name: string,
  step: 'join' | 'emit' | 'reconcile',
  options: {
    exports?: CsvUpload[]
    fetched?: string[]
    stagedExport?: CsvUpload
    rule?: string
    basis?: 'market' | 'low'
    reviewBelowConfidence?: 'none' | 'low' | 'medium'
    dryRun?: boolean
    /* The emit options. One press writes ONE `import.csv`, and either split is asked for rather than
       arrived at by default. `bypass` sat here until D3's amendment retired the finish
       cross-check — there is no claim left for a flag to override. */
    listedOnly?: boolean
    splitGames?: boolean
    splitThreshold?: boolean
    /* THIS SEND'S CAP, ORDINARILY ABSENT (D7, rewritten 2026-09-07) — and here for the same
       reason the three flags above are: a send of one and a send of three are the same
       command, so an option offered on one and not the other would be answering a question
       about how many runs happen to be open. */
    cap?: number | null
    /* THE PER-CARD FIGURES, for the same reason — one card or three runs, one control. */
    quantities?: Record<string, number>
    /* The cards a join is asked about: its answer says what the next send does with each. */
    cards?: readonly string[]
  } = {},
): Promise<RunStepResult> {
  if (step === 'join') pricingTables.delete(name)
  const done = (await request(`/pipeline/runs/${encodeURIComponent(name)}/${step}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      exports: options.exports,
      fetched: options.fetched,
      staged_export: options.stagedExport,
      rule: options.rule,
      basis: options.basis,
      review_below_confidence: options.reviewBelowConfidence,
      dry_run: options.dryRun,
      listed_only: options.listedOnly,
      split_games: options.splitGames,
      split_threshold: options.splitThreshold,
      /* Spread rather than sent as `undefined`, so "no cap" is the ABSENCE of a claim. The
         route refuses `cap: 0` by name, and a screen spelling "none" as a number would turn
         the ordinary press into a refusal. */
      ...(typeof options.cap === 'number' ? { cap: options.cap } : {}),
      ...quantitiesClaim(options.quantities),
      cards: options.cards,
    }),
  })) as RunStepResult
  /* AGAIN AFTER THE ANSWER: a table read while the join ran is the old join's. */
  if (step === 'join') pricingTables.delete(name)
  return done
}

/**
 * The repair for a run D36 refuses (D145): re-address a stranded run's cards to the drawer
 * they are actually in now, and write that as a NEW run — the source is never edited.
 *
 * FREE, PREVIEW BY DEFAULT — `refreshQueues`'s shape. `{ write: true }` only after a preview
 * has answered `ok: true` with something to rebind.
 *
 * NO `console` FIELD, UNLIKE EVERY OTHER FREE STEP HERE. The owner ruled, 2026-09-13, that raw
 * machine text is never visible on the front end, not even behind a disclosure — the response
 * is `RescueResult`, parsed server-side from `cmd_rescue`'s own report, and the sheet composes
 * its own sentences from it. The command's real stdout lands in a log file under the run's own
 * directory (`log`, relative to `runs/`) and no screen ever renders it.
 */
export async function rescueRun(
  name: string,
  options: { write?: boolean } = {},
): Promise<RescueResult> {
  return (await request(`/pipeline/runs/${encodeURIComponent(name)}/rescue`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ write: Boolean(options.write) }),
  })) as RescueResult
}

/** The `quantities` key for an emit body, or nothing at all when no card was given a figure.
 *  The route refuses a malformed map by name; an empty one would be a claim about nothing,
 *  so — as with `cap` — the ordinary press carries no key rather than an empty object. */
function quantitiesClaim(asked: Record<string, number> | undefined): { quantities?: Record<string, number> } {
  if (asked === undefined || Object.keys(asked).length === 0) return {}
  return { quantities: asked }
}

/**
 * Where a run artefact can be downloaded. The import CSVs, the report, `pricing.json`.
 *
 * A URL rather than a fetch, because the browser's own download is what the operator wants
 * — this is the file that goes into TCGplayer's Import to Staged, and a string in a text
 * area is not that. `docs/GATES.md` names the gap this closes: emit's import files existed
 * only as filenames in terminal output the owner never saw.
 */
export function runFileUrl(name: string, file: string): string {
  return `${base}/pipeline/runs/${encodeURIComponent(name)}/file?name=${encodeURIComponent(file)}`
}

/* ------------------------------------------------------------------ the code-card track */

/** The whole code ledger. A read — reserves nothing, commits nothing. */
export async function getCodes(): Promise<CodeLedger> {
  return (await request('/codes', NO_CACHE)) as CodeLedger
}

/**
 * Decode one box's photographs into the ledger.
 *
 * FREE, AND UNLIKE `startIdentify` THERE IS NO MONEY GATE HERE. The code-card primary path
 * makes no model call and no network call of any kind — the redemption code IS the QR's
 * payload — so there is nothing to confirm and nothing to spend. `preview` exists anyway,
 * for the reason a dry run always exists: seeing what a write would do before it happens is
 * worth having even when the write is cheap.
 */
export async function scanCodes(input: {
  box: number
  preview?: boolean
}): Promise<CodeScanResult> {
  return (await request('/codes/scan', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ box: input.box, preview: Boolean(input.preview) }),
  })) as CodeScanResult
}

/**
 * Preview a channel export, or COMMIT one to an order.
 *
 * THE TWO-STEP IS D33's SHAPE FOR A DIFFERENT IRREVERSIBLE THING. D33 gates the route that
 * spends money; this gates the one that hands over a bearer instrument. Without `confirm`
 * nothing is reserved and the call is a pure read. With `confirm` and an `orderId` every
 * code returned is reserved permanently and can never be offered to anybody else — which is
 * C3's atomic dequeue and the structural defence against double-selling a code.
 *
 * ALL OR NOTHING: asking for more than the lane holds reserves NOTHING and refuses as
 * `not_enough_codes`, rather than filling what it can.
 */
export async function exportCodes(input: {
  lane: 'bulk' | 'premium'
  product?: string | null
  count?: number | null
  confirm?: boolean
  orderId?: string
  buyer?: string | null
}): Promise<CodeExportResult> {
  const payload: Record<string, unknown> = { lane: input.lane }
  if (input.product) payload.product = input.product
  if (typeof input.count === 'number') payload.count = input.count
  if (input.confirm) {
    payload.confirm = true
    payload.order_id = input.orderId
    if (input.buyer) payload.buyer = input.buyer
  }
  return (await request('/codes/export', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  })) as CodeExportResult
}


/** Every lot built so far, newest first. Receipts only — no codes cross this wire. */
export async function getLots(): Promise<{ lots: LotReceipt[] }> {
  return (await request('/codes/lots', NO_CACHE)) as { lots: LotReceipt[] }
}

/**
 * Plan a lot, or BUILD one.
 *
 * THE SAME TWO-STEP AS `exportCodes`, and for the same reason: building reserves every code
 * in the lot permanently. Without `confirm` nothing is reserved and nothing is written.
 *
 * A PHYSICAL LOT MUST BE BOX-SCOPED, and the server refuses otherwise rather than trusting
 * this call site. Chosen by count, the codes reserved and the cards pulled off the shelf are
 * two different piles — and a physical lot is additionally refused unless it takes the
 * WHOLE box, because "pull all of them except these three" is not an instruction anyone
 * executes reliably against a thousand identical cards.
 */
export async function buildLot(input: {
  scope: 'box' | 'count'
  delivery: 'physical' | 'digital'
  venue: string
  box?: number | null
  count?: number | null
  premium?: boolean
  confirm?: boolean
  lotId?: string
  buyer?: string | null
}): Promise<LotResult> {
  const payload: Record<string, unknown> = {
    scope: input.scope,
    delivery: input.delivery,
    venue: input.venue,
    premium: Boolean(input.premium),
  }
  if (typeof input.box === 'number') payload.box = input.box
  if (typeof input.count === 'number') payload.count = input.count
  if (input.confirm) {
    payload.confirm = true
    if (input.lotId) payload.lot_id = input.lotId
    if (input.buyer) payload.buyer = input.buyer
  }
  return (await request('/codes/lots', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  })) as LotResult
}

// ---------------------------------------------------------------------------- the orders

/**
 * Every order, and where the copies for the open ones are (D63, D69).
 *
 * ONE SNAPSHOT ON THE SERVER, WHICH IS WHY THIS IS ONE CALL AND NOT TWO. The list and the
 * resolution are computed from the same read, so they cannot disagree; two fetches could
 * straddle a sale and show a card both on hand and gone. A screen that wants either half
 * calls this.
 *
 * A READ. It writes nothing, holds nothing and spends nothing, and it may be polled.
 */
export async function getOrders(): Promise<OrdersPayload> {
  return (await request('/orders', NO_CACHE)) as OrdersPayload
}

/** `GET /stock/mix`: one small row per card still in stock, for Sales' Mix view to pivot in the
 *  browser. A read: no order, no revenue, no photograph. */
export async function getStockMix(): Promise<StockMixPayload> {
  return (await request('/stock/mix', NO_CACHE)) as StockMixPayload
}

/**
 * Real picks and places, for exactly the order keys named — `getOrders()`'s own second tier
 * (`OrderPicksPayload`'s comment has the argument). `Orders.tsx` calls this for the buyer or
 * order actually open, and once — every key in the pass at once — for the walk; never for
 * every order the store holds, which is the whole-store decoration this route exists to
 * avoid re-paying.
 *
 * `keys` MAY NOT BE EMPTY — the route refuses `keys_required` on one, so callers gate on a
 * non-empty set themselves. A key the server no longer holds (closed or un-fetched since the
 * caller's last `getOrders()`) is simply absent from the answer, not an error.
 *
 * WRITE-SHAPED BUT WRITES NOTHING — a POST because an order key is `source:number` and a
 * number may legally carry a colon, `fetchOrders`'s own reason for its shape.
 */
export async function fetchOrderPicks(keys: readonly string[]): Promise<OrderPicksPayload> {
  return (await request(
    '/orders/picks',
    { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ keys }) },
    true,
  )) as OrderPicksPayload
}

/**
 * The ticked-order walk as the fewest drawers to open (`docs/specs/order-walk-plan.md` §7).
 * `pipeline/walkplan.py:plan` over one snapshot, server-side (§5's own ruling) — this call
 * carries no arithmetic, only the SKUs a screen wants covered.
 *
 * `keys` MAY NOT BE EMPTY — the route refuses `keys_required` on one, exactly as
 * `fetchOrderPicks` does. `cost` names the objective (`plan.cost` on the wire); omit it for
 * the server's own default. An unknown name is refused by the server, by name.
 *
 * WRITE-SHAPED BUT WRITES NOTHING, no lock, one snapshot — `fetchOrderPicks`'s own reason.
 */
export async function walkPlan(keys: readonly string[], cost?: string): Promise<WalkPlan> {
  const plan = (await request(
    '/orders/walk-plan',
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(cost === undefined ? { keys } : { keys, cost }),
    },
    true,
  )) as WalkPlan
  /* A take lists every copy on hand, so one may stand in a box whose place will not render (`unreadPlace`). */
  for (const stop of plan.stops ?? []) for (const take of stop.takes) for (const copy of take.copies) copy.place ??= unreadPlace(copy.key)
  return plan
}

/**
 * Take the feed's word for what was bought. D63's one map: it touches `orders.json` and
 * cannot touch `inventory.json`, because `Ledger.ingest` holds no `Inventory`.
 *
 * THIS FUNCTION DOES NOT PROJECT, AND THAT IS THE WHOLE DESIGN. Its argument is ALREADY the
 * projection, minted by `app/src/orderPaste.ts` — so exactly one place in this app decides
 * what leaves the browser about a purchase, and a reviewer asking "where does the buyer's
 * name get dropped" has one file to read. THE PROJECTION NOW CARRIES THE NAME AND NOTHING
 * ELSE ABOUT THE PERSON (`D193`, amending D69): `OrderIngestOrder.buyer`
 * is the one person-shaped field the whitelist admits, verbatim, and `store/orders.py:
 * Ledger.ingest` keeps whatever name a record already had where this paste sent none. A
 * second module composing an ingest body would be a second door onto the same wire, and the
 * whitelist guarantee would be gone. The server's three allowlist tuples are the backstop,
 * not the boundary: an unprojected paste refuses by name (`field_not_settable`) rather than
 * being stored with the extra fields trimmed.
 *
 * A SECOND IDENTICAL PASTE IS A NO-OP DOWN TO THE BYTE and answers `wrote_nothing: true`.
 * Each order is stored on its own: one that cannot be read or held (a SKU on two lines, a date
 * that is not one, a number on two entries) is named in `unread` and the rest are stored.
 * Refusals worth branching on: `orders_required` (an empty list, which is not the
 * same answer as "learned nothing"), `too_many_orders`, and
 * `order_key_invalid`, whose only real cause is a colon in the SOURCE.
 */
export async function ingestOrders(orders: readonly OrderIngestOrder[]): Promise<IngestResult> {
  return (await request('/orders/ingest', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    /* `{ orders }` AND NOTHING ELSE. The array is passed through rather than rebuilt field
     * by field — the opposite of `answerGroup` above — because rebuilding it here would be
     * this module owning a second copy of the projection `orderPaste.ts` owns. What makes
     * that safe is that the argument's type is the projection: a wider object cannot reach
     * this line without being typed as one first. */
    body: JSON.stringify({ orders }),
  })) as IngestResult
}

/** The most orders one `fetchOrders` call details: a copy of `server/order_transport.py` `MAX_ORDERS`, which no
 *  reply carries. The screen names it where more are left than one call takes. */
export const ORDER_FETCH_CAP = 100

/**
 * Ask TCGplayer for this account's own orders, instead of pasting them (D69).
 *
 * FREE, AND IT IS NOT THE MONEY GATE. `POST /pipeline/identify` is still the one route in
 * this product that can cause a charge. This is a read against
 * `order-management-api.tcgplayer.com` with the session cookie already in `.env` — the same
 * account session `fetchExport` uses one host over — and it stores no order. It writes nothing but
 * the time of a complete check that brought no order (`_note_order_sync`).
 *
 * IT ANSWERS EXACTLY WHAT `ingestOrders` TAKES, so the result's `orders` array is sent on
 * unaltered. That is the shape's whole purpose: no adapter between the two, and the fetch
 * enters the app through the same one door the paste does.
 *
 * TWO PRESSES SINCE D91, BECAUSE ONE NEVER WORKED ON THIS ACCOUNT: the three-month window
 * holds 370 orders against a detail cap of 100, and the single-body fetch was refused on every
 * press. `previewOrders` below walks the cheap search pages and counts the window by status;
 * this call details new orders only at the `statuses` the operator ticked — the strings the
 * preview returned, verbatim, no vocabulary on either side — and every held order whose status
 * moved, at any status. With `skip_known` it skips the held ones that did not move. Past the
 * transport's cap the rest comes back as `remaining`, and the next press picks it up.
 *
 * `range` is one of the transport's `KNOWN_RANGES`; omit it for its default. Refusals worth
 * branching on are the transport's own codes — `order_cookie_missing`,
 * `order_seller_key_rejected` (a 403, which reads exactly like an expired session and is
 * not one: `BANCHI_TCG_SELLER_KEY` is missing), `order_session_expired` — each carrying a
 * sentence naming what to fix.
 */
export async function fetchOrders(
  options: ({ statuses: readonly string[] } | { all_statuses: true }) & {
    skip_known?: boolean
    range?: string
  },
): Promise<OrdersFetched> {
  /* Exactly two shapes on the wire, never both keys at once — `do_order_fetch` refuses
   * `fields_conflict` if it sees both, and `statuses_required` if it sees neither (D91's
   * refusal to guess survives `all_statuses`; the caller still has to say "every one" in
   * words). `'statuses' in options` is the discriminant because the union above has no other
   * field both arms carry. */
  const scope = 'statuses' in options ? { statuses: [...options.statuses] } : { all_statuses: true as const }
  return (await request('/orders/fetch', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      ...scope,
      ...(options.skip_known === undefined ? {} : { skip_known: options.skip_known }),
      ...(options.range === undefined ? {} : { range: options.range }),
    }),
  })) as OrdersFetched
}

/**
 * Write a buyer's name onto orders the ledger already holds, with no fetch and no detail
 * call behind it — the cheap half of `D193`'s backfill.
 * `fetchOrders`'s own `names[]` is the usual source: every order a fetch matched but skipped
 * as already known, whose search-page summary carried a name the ledger lacks or spells
 * differently. `store/orders.py:Ledger.name_buyer` refuses to CREATE a record, so naming an
 * order this ledger has never ingested counts against `unknown` rather than writing anything.
 *
 * CHUNKED AT 500, BECAUSE THE SERVER REFUSES PAST 2000 PER POST (`ORDER_NAMES_LIMIT`) and a
 * two-year backfill's `names[]` can run past either bound in one page. The counts are summed
 * across chunks and the summary composed from the total, so a caller sees one answer for
 * what was, on the wire, several requests.
 */
export async function nameOrders(names: readonly OrderName[]): Promise<NamesResult> {
  const CHUNK = 500
  let named = 0
  let unchanged = 0
  let unknown = 0
  for (let start = 0; start < names.length; start += CHUNK) {
    const chunk = names.slice(start, start + CHUNK)
    const result = (await request('/orders/names', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ names: chunk }),
    })) as NamesResult
    named += result.named
    unchanged += result.unchanged
    unknown += result.unknown
  }
  const total = named + unchanged + unknown
  return {
    named,
    unchanged,
    unknown,
    total,
    summary:
      total === 0
        ? 'No names to write.'
        : `${named} named, ${unchanged} unchanged, ${unknown} unknown of ${total}.`,
  }
}

/**
 * Count this account's orders by status before fetching any (D91). Writes nothing and details
 * nothing: one search page per 25 orders in the window, and the status strings TCGplayer used,
 * verbatim, each with how many of its orders the ledger already holds. The tick list
 * `fetchOrders` takes is drawn from this and from nothing in this file.
 */
export async function previewOrders(range?: string): Promise<OrdersPreview> {
  return (await request(
    '/orders/fetch',
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(range === undefined ? { preview: true } : { preview: true, range }),
    },
    true,
  )) as OrdersPreview
}

/* One route in both directions — `POST /orders/pull`, with `{"undo": true}` to reverse — and
 * two exported wrappers over it, for `sale()`'s own reason above: a boolean at the call site
 * reads as `pull(target, true)` and the reader has to come here to learn which way that goes.
 *
 * BODY-ADDRESSED AND NOT PATH-ADDRESSED, which is forced rather than chosen. An order key is
 * `source:number` and a NUMBER may legally contain a colon — `store/orders.py` splits on the
 * FIRST one for exactly that reason — so a key in a path segment would need an escaping rule
 * that the one place it is composed does not have.
 */
async function pull(body: Record<string, unknown>): Promise<PullResult> {
  return (await request('/orders/pull', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })) as PullResult
}

/**
 * Close copies of an order line with NO card behind them (D113).
 *
 * THE WRITE `pullCopy` CANNOT MAKE, and the reason it exists. That one records `capture_id`s
 * and sells the cards they name; a sealed Holiday Calendar has no card record and never will,
 * and neither has a single that shipped from a pile this rig never photographed. Three real
 * orders on the owner's store were permanently open for exactly that, with no control on any
 * screen able to move them.
 *
 * NOT IDEMPOTENT, UNLIKE `pullCopy`. A capture id is an identity, so a repeated pull is a
 * no-op by construction; a hand-fill has no identity to compare and two presses are two
 * claims. It ADDS, `over_fulfilled` is the ceiling, and `undoFill` is how a mis-press is
 * reversed. Draw what is already recorded rather than trusting the press to be safe twice.
 *
 * It sells nothing and touches no card — `Ledger` holds no `Inventory`, so the capability is
 * absent rather than guarded. Refusals: `reason_required`, `fill_reason_invalid`,
 * `count_invalid`, `count_too_large`, `order_not_ingested`, `sku_not_on_order`,
 * `over_fulfilled`.
 */
export async function fillLine(
  line: { source: string; number: string; sku: string },
  count: number,
  reason: OrderFillReason,
): Promise<OrderFillResult> {
  return (await request('/orders/fill', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ source: line.source, number: line.number, sku: line.sku, count, reason }),
  })) as OrderFillResult
}

/** `fillLine`'s reversal. It can only reach the hand-filled copies: a line carrying two
 *  pulled copies and one hand-filled one reverses to two pulled copies. Reversing a PULL is
 *  `undoPull`, which needs the capture ids this route never had. */
export async function undoFill(
  line: { source: string; number: string; sku: string },
  count: number,
): Promise<OrderFillResult> {
  return (await request('/orders/fill', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ source: line.source, number: line.number, sku: line.sku, count, undo: true }),
  })) as OrderFillResult
}

/**
 * Record what the OPERATOR says a line is (D113). `null` withdraws the claim.
 *
 * SEPARATE FROM `fillLine` ON PURPOSE, AND THE SHIPPING LANE IS WHY. A sealed product needs
 * classifying BEFORE it goes out — that is what routes it to the parcel lane rather than an
 * envelope it does not fit — and it is filled only once it has. One call doing both would
 * make the routing answer unavailable until the moment it stopped mattering.
 *
 * The claim lives in the fulfilment map, so it survives the next sync: `ingest` replaces the
 * order record wholesale, and a kind written onto the feed's copy would die the moment the
 * marketplace moved the status string. Refuses `line_kind_invalid` for a kind the resolver
 * does not know — the raise it prevents happens at RESOLVE time and takes the whole screen
 * down for one bad write.
 */
export async function declareLineKind(
  line: { source: string; number: string; sku: string },
  kind: OrderLineKind | null,
): Promise<OrderLineKindResult> {
  return (await request('/orders/line-kind', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ source: line.source, number: line.number, sku: line.sku, kind }),
  })) as OrderLineKindResult
}

/**
 * Stand whole orders down: they need nothing further from this store (D113).
 *
 * THE THIRD WAY A LINE STOPS OWING, AND IT COUNTS NOTHING. `pullCopy` records copies and
 * sells them, `fillLine` records a count for copies that went without a card record, this
 * records NEITHER. Measured 2026-09-06 on the owner's store: 69 of 83 open orders were ones
 * TCGplayer had already shipped, and the ledger had no way to say so — they sorted oldest
 * first and took 31 physical copies away from the orders that still needed picking.
 *
 * WHY NOT `fillLine` FOR THOSE, WHICH IS THE TEMPTING ONE-CALL ANSWER: many shipped using
 * copies STILL in the boxes as `identified`, because the sale never went through this store.
 * A fill would make the count read right while the card stayed on the shelf and got offered
 * to the next buyer.
 *
 * A BULK CALL, UNLIKE EVERY OTHER WRITE ON THIS SCREEN. The backlog it exists for was 69
 * orders on its first use, and 69 presses is not a control. Validate-all-then-write-all, so
 * a refusal leaves nothing written and names which orders were wrong.
 */
export async function closeOrders(
  orders: readonly { source: string; number: string }[],
  reason: OrderCloseReason,
): Promise<OrderCloseResult> {
  return (await request('/orders/close', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ orders: orders.map((o) => ({ source: o.source, number: o.number })), reason }),
  })) as OrderCloseResult
}

/**
 * Stand individual LINES down, leaving their siblings alone (D113).
 *
 * `closeOrders`' other scope, and the one a multi-line order needs. One refunded line on a
 * three-line order must not take the other two with it — the order-shaped call stands every line
 * down, which is right for a backlog of whole orders that already shipped and wrong for a single
 * line nobody is sending.
 *
 * ONE ROUTE, TWO SCOPES, because only the scope differs — both call `Ledger.close_line` and a
 * second route would be two spellings of one write. Sending `orders` AND `lines` in one body
 * refuses as `close_scope_ambiguous` rather than picking one, and a SKU the buyer did not order
 * refuses the whole press before any line moves.
 */
export async function closeLines(
  lines: readonly { source: string; number: string; sku: string }[],
  reason: OrderCloseReason,
): Promise<OrderCloseResult> {
  return (await request('/orders/close', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      lines: lines.map((l) => ({ source: l.source, number: l.number, sku: l.sku })),
      reason,
    }),
  })) as OrderCloseResult
}

/** `closeLines`' reversal, and the reversal of every bulk close: the lines in its `closed`. It
 *  reopens only the lines it names, however many, so a line closed earlier stays as it was, and it
 *  touches no count, so a line that was also hand-filled keeps its fill. */
export async function reopenLines(
  lines: readonly { source: string; number: string; sku: string }[],
): Promise<OrderCloseResult> {
  return (await request('/orders/close', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      lines: lines.map((l) => ({ source: l.source, number: l.number, sku: l.sku })),
      undo: true,
    }),
  })) as OrderCloseResult
}

/**
 * The one-time backlog reconcile (D203): close every open order with nothing recorded against it,
 * placed before `cutoff` (today on the server when omitted), with `shipped_elsewhere`, claiming no
 * copy. `closed` is exactly `reopenLines`' argument shape, so the receipt's undo is that existing
 * call and needs no new mechanism.
 *
 * NOT A RULE THAT RUNS ON EVERY FETCH — one explicit press. A second press over the same cutoff
 * finds nothing left to close (the first press's orders are no longer open) and reports it rather
 * than re-stamping anything.
 */
export async function reconcileBacklog(cutoff?: string): Promise<ReconcileBacklogResult> {
  return (await request('/orders/reconcile-backlog', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(cutoff === undefined ? {} : { cutoff }),
  })) as ReconcileBacklogResult
}

/**
 * Record copies against one order line and mark them sold (D63).
 *
 * ONE CARD, ONE PRESS. The route takes a LIST because `record_pull` takes a sequence and
 * validate-all-then-write-all is the same code either way — not because a screen should
 * offer a batch control. Nothing in this product picks two cards at once.
 *
 * READ `places[0]?.label` FOR THE RECEIPT, NEVER `sales[0]?.card.place.label`. The places
 * come back AS THEY WERE BEFORE THE WRITE, one per target in request order; a sale moves the
 * box's occupancy (D58), so by the time the answer is composed the card is departed and its
 * own label reads `Box 3 · departed`.
 *
 * Refusals worth branching on: `card_changed` and `card_not_found` answer first, when a row on
 * screen is aimed at a card that is no longer at that slot, so re-read before retrying;
 * `pull_entry_refused` aggregates the per-target ones (`duplicate_target`, `sku_mismatch`);
 * and `order_not_ingested`, `sku_not_on_order`, `copy_already_pulled` and `over_fulfilled`
 * are the ledger's. A refusal anywhere leaves `orders.json` AND `inventory.json` unmoved.
 */
export async function pullCopy(
  line: { source: string; number: string; sku: string },
  targets: readonly PullTarget[],
  refresh: readonly PullRefresh[] = [],
): Promise<PullResult> {
  return pull({
    /* camelCase in the argument, snake_case on the wire, HERE AND ONLY HERE — this module's
     * standing rule. The line is named field by field so a caller's wider row cannot put an
     * extra key on the wire, where `_reject_unknown` refuses the whole request. */
    source: line.source,
    number: line.number,
    sku: line.sku,
    targets: targets.map(({ box, index, cid }) => ({ box, index, cid })),
    /* THE CARDS THE CALLER IS STILL DRAWING AND IS NOT PULLING. Omitted entirely when empty,
     * so every caller but the walk sends the body it always sent. `refreshed` on the answer
     * is what comes back, POST-write — never `places`, which is the pre-write receipt. */
    ...(refresh.length === 0 ? {} : { refresh: refresh.map(({ box, index }) => ({ box, index })) }),
  })
}

/**
 * Put pulled copies back: un-record them against the line and reverse the sale.
 *
 * IT SENDS `{ undo: true, targets }` AND NOTHING ELSE. The caller does not name the line and
 * CANNOT — the server scans the ledger for whoever holds each `capture_id`, which is the one
 * identity a renumber cannot move. An undo that also named an order is refused rather than
 * obeyed with the order ignored, which is why this wrapper cannot take one.
 *
 * Two refusals worth telling apart: `pull_not_recorded` means the ledger has no record of
 * this copy at all, and the remedy is `#/inventory`'s own sale undo rather than this route;
 * `pull_spans_lines` means the targets belong to two different lines, and the remedy is to
 * undo them separately.
 */
export async function undoPull(
  targets: readonly PullTarget[],
  refresh: readonly PullRefresh[] = [],
): Promise<PullResult> {
  return pull({
    undo: true,
    targets: targets.map((at) => ({ box: at.box, index: at.index, cid: at.cid, ...saleNamed(at) })),
    /* AN UNDO PUTS THE DESCRIPTION BACK TOO. The copy returns to the drawer, so every card
     * behind it takes its old number again (D58) — the same list, the same answer, the
     * other way round. */
    ...(refresh.length === 0 ? {} : { refresh: refresh.map(({ box, index }) => ({ box, index })) }),
  })
}

// -------------------------------------------------------------------------- the shipping

/**
 * Read TCGplayer's `Orders → Export Shipping` file into D61's three lanes.
 *
 * THE BATCH LIVES IN THE CAPTURE SERVER'S MEMORY AND TOUCHES NO DISK. D61 rules that buyer
 * PII passes through and is not persisted, so what comes back is a handle with a half-hour
 * TTL — not a run artefact, not a cache entry, not a log line. A server restart drops it,
 * and `make up` reloads on any Python edit under `server/`, so an edit during a session IS a
 * restart. Two devices do not share a batch either, and only the Mac downloads an import file
 * (`file.downloads_here`).
 *
 * WHAT COMES BACK CARRIES NO BUYER. No name, no address, no city, no postcode — see
 * `ShippingRow` in types.ts, where the absence is the design. Those details cross this wire
 * exactly once, as the CSV `shippingFileUrl` downloads.
 *
 * The body is the `CsvUpload` object itself and nothing more.
 */
export async function readShippingExport(upload: CsvUpload): Promise<ShippingBatch> {
  // NAME AND CONTENT ONLY — `modified` is `CsvUpload`'s newest field (D59/D87 amended), added
  // for a fetched or uploaded PRICING export so `live` can be arbitrated by which reading is
  // newer. This batch touches no disk and settles nothing against `live`; carrying the file's
  // timestamp here would be a field this route reads for no reason, which is exactly the
  // opsec argument above the read side of this wire ("what comes back carries no buyer" —
  // the same discipline applies to what goes out).
  return (await request('/shipping/batches', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: upload.name, content: upload.content }),
  })) as ShippingBatch
}

/**
 * Where a batch's import CSV can be downloaded — the file that goes into Pirate Ship.
 *
 * The link's address, the same idiom as `runFileUrl` above. The press on it goes through
 * `fetchShippingFile`.
 *
 * The server answers it to the Mac only, so a screen offers this link only where
 * `file.downloads_here` is not false.
 */
export function shippingFileUrl(batch: string, file: string): string {
  return `${base}${shippingFilePath(batch, file)}`
}

function shippingFilePath(batch: string, file: string): string {
  return `/shipping/batches/${encodeURIComponent(batch)}/file?name=${encodeURIComponent(file)}`
}

/**
 * The same file as bytes, for the Download press. A browser shows nothing for a download the
 * server refused, so the press fetches it and a refusal is thrown with its code.
 */
export async function fetchShippingFile(batch: string, file: string): Promise<Blob> {
  return (await request(shippingFilePath(batch, file), NO_CACHE, false, true)) as Blob
}

/**
 * Fill the three Rubber Stamp corners on a batch's rows, out of the order ledger (T2b).
 *
 * FREE, RE-RUNNABLE AND IDEMPOTENT, so it needs no gate and no confirmation: it spends
 * nothing, opens no socket and writes no file. The server re-asks the store on every press
 * and SETS the stamps rather than adding to them, which is what makes a second press a
 * no-op rather than a four-stamp refusal — the property `do_shipping_stamps`'s own check
 * had to be corrected once before it was true.
 *
 * IT ANSWERS THE SAME OBJECT `readShippingExport` DOES, so the caller replaces its batch
 * wholesale rather than merging counts into one it already holds. `stamp` on every row and
 * `stamps` on the batch have been on the wire as nulls since the seam was cut, so filling
 * them changes no type and no component — `OrdersShipStage.tsx` already draws both.
 *
 * WHAT IT DOES NOT DO IS RE-UPLOAD ANYTHING. The batch is held in the server's memory for
 * its TTL and the operator downloads the file again; nothing about this reaches Pirate Ship
 * or TCGplayer, and an order the ledger does not hold simply keeps its corners empty.
 */
export async function fillShippingStamps(batch: string): Promise<ShippingBatch> {
  return (await request(`/shipping/batches/${encodeURIComponent(batch)}/stamps`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({}),
  })) as ShippingBatch
}

/**
 * Drop a batch now rather than in half an hour.
 *
 * THE WAY BACK CLAUDE.md's HARD RULE ASKS OF ANYTHING THAT HOLDS A BUYER'S ADDRESS, and the
 * reason the TTL is a backstop rather than the only release. The answer names what was
 * removed, matching every other delete this server answers; a later `shippingFileUrl` for
 * that batch is a 404 with a sentence saying it was forgotten.
 */
export async function forgetShippingExport(batch: string): Promise<ShippingForgotten> {
  return (await request(`/shipping/batches/${encodeURIComponent(batch)}`, {
    method: 'DELETE',
  })) as ShippingForgotten
}

/* ------------------------------------------------------------------ My Slabs */

/**
 * Read one slab from Card Ladder by its cert and file it. A refusal writes nothing. The read
 * is paced, so the press takes about 16 seconds or more. There is no sweep: a slab is read
 * only when the owner adds it.
 */
export async function addSlab(input: { cert: string; grader: string }): Promise<SlabReceipt> {
  return (await request('/slabs', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ cert: input.cert, grader: input.grader }),
  })) as SlabReceipt
}

/** Every slab with its newest snapshot. A read from the store; it calls no one. */
export async function getSlabs(): Promise<SlabList> {
  return (await request('/slabs', NO_CACHE)) as SlabList
}

/** One slab: its snapshots, its sales and its grade ladder. The cert is text and keeps its zeros. */
export async function getSlabDetail(grader: string, cert: string): Promise<SlabDetail> {
  return (await request(`/slabs/${encodeURIComponent(grader)}/${encodeURIComponent(cert)}`, NO_CACHE)) as SlabDetail
}

/** Take a slab off the list. Calls no one; the snapshots and sales stay, and adding the slab again brings them back. */
export async function removeSlab(grader: string, cert: string): Promise<SlabRemoved> {
  return (await request(`/slabs/${encodeURIComponent(grader)}/${encodeURIComponent(cert)}`, {
    method: 'DELETE',
  })) as SlabRemoved
}

/** When the TCGplayer sign-in was saved, and whether this device may save it. */
export async function getSession(): Promise<SessionStatus> {
  return (await request('/session')) as SessionStatus
}

/**
 * Take the TCGplayer sign-in from Chrome on the Mac, or from a header copied on the Mac, and save it.
 * `POST /session/save`. A refusal wrote nothing and names its state in `data.state`; a choice of
 * profile lists them in `data.profiles` (`SessionProfile`), and `profile` sends one's folder back.
 * No client timeout: the Mac's Keychain may be waiting for a person.
 */
export async function saveSession(source: 'chrome' | 'clipboard', profile?: string): Promise<SessionSaved> {
  return (await request('/session/save', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ source, ...(profile === undefined ? {} : { profile }) }),
  })) as SessionSaved
}

/** Put back what the last save replaced. Once, and only while the settings file is as that save left it. */
export async function undoSession(): Promise<{ state: 'undone'; saved_at: string | null; saved_days_ago: number | null }> {
  return (await request('/session/undo', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({}),
  })) as { state: 'undone'; saved_at: string | null; saved_days_ago: number | null }
}
