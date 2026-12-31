import type { IconName } from './kit'
/* THE PURE MODULE, NOT `./kit/data` (the barrel): `harness/tests/t7/emit_pricing.py`
 * bundles this file alone with plain esbuild, no CSS loader, to read Home's status line
 * without a browser. `kit/data.tsx` pulls in the whole kit (icons, overlays, `SearchField`'s
 * own `./kit` re-import), which esbuild's bare bundle cannot resolve; `kit/dataRules.ts` is
 * the React-free half `boxTitle` lives in for exactly this reason ("No React, so a spec can
 * import it" — see its own header). */
import { boxTitle } from './kit/dataRules'
import { missingCopies, openCopiesOwed, UNFILLABLE_FACETS } from './orderBuyers'
import { serverGroup } from './pricingSource'
import type {
  EmptySend,
  OrdersPayload,
  OweCode,
  OwedReason,
  PricingCorpus,
  PricingSku,
  PricingWorklist,
  RunSummary,
  ServerStatus,
  WithheldRecord,
} from './types'

/* THE STANDING LINE — what the store is waiting on, ranked, as one sentence.
 *
 * This is a POLICY and it lives in its own module for that reason. The order below decides
 * what the front page of this product says every time it is opened, and a ranking buried in a
 * component is one nobody can find, argue with, or test. `Home.tsx` renders what this returns
 * and makes no judgement of its own.
 *
 * WHY IT REPLACED A COUNT. The lede used to say how many cards were on hand in how many boxes.
 * Every figure in it was drawn again by the six-stage spine 24px below, was already known to
 * the only person who writes to this store, and was unchanged between most two consecutive
 * openings. This line answers a different question — what will not fix itself — and the test
 * it has to pass is whether reading it changes what the operator does in the next ten minutes.
 *
 * ─── THE NULL INVARIANT, which is the part that is easy to get wrong ────────────────────────
 *
 * There are THREE distinct non-values here and they are not the same fact:
 *
 *   loading   — the request has not landed
 *   failed    — the read failed: the server gave no answer, or answered that it could not read
 *   refused   — the server answered and declined to count (`queues.review` is `number | null`
 *               on purpose; `types.ts` is explicit that a reader must render the gap and never
 *               coerce the null to zero, because a count that is wrong in the direction of
 *               "there is nothing to do" is worse than no count at all)
 *
 * Each is ranked AT THE ROW IT WOULD HAVE ANSWERED, so an unknown never sorts below a known
 * zero. And `ok` — "Clear, nothing is owed anywhere" — is reachable ONLY from a complete
 * reading. Green can never be painted over a gap. That is the whole invariant and every branch
 * below is written to keep it.
 */

export type StandingTone = 'danger' | 'warn' | 'live' | 'ok' | 'none'

/** A run of the sentence. `em` is a figure, and draws in ink with tabular numerals. */
export type Say = { readonly text: string; readonly em?: boolean }

export type Standing = {
  /** Stable across renders for the same condition, so React does not re-mount on a re-poll. */
  readonly key: string
  readonly tone: StandingTone
  /** Absent where the row is prose rather than a control — see `href`. */
  readonly icon: IconName | null
  /** The coloured opening words: "Waiting on you", "Working", "Clear". */
  readonly lead: string
  readonly say: readonly Say[]
  /** Null when this row cannot be pressed, which is what makes it prose and not a control. */
  readonly href: string | null
  readonly kbd: string | null
  /** The quieter sentence under the head. Never a figure the spine already draws (the owner's
   *  ruling, 2026-09-24: a "Behind that" line that only repeats the spine is cut). What is left
   *  is a plain sentence with nothing to count — "Nothing is waiting on you." and the like. */
  readonly behind: readonly string[]
  /** The server's own `problem` string, shown verbatim and never paraphrased. */
  readonly problem: string | null
  /** True where a part the server refused to give has no panel of its own to read it again. */
  readonly retry?: boolean
  /** True while a run is running, which is the only thing that may paint the ribbon live. */
  readonly running: boolean
}

/** What every reader hands in. `null` means loading; a failed read is its own flag. */
export type StandingInput = {
  readonly status: ServerStatus | null
  readonly statusFailed: boolean
  readonly orders: OrdersPayload | null
  readonly ordersFailed: boolean
  readonly pricing: PricingWorklist | null
  readonly pricingFailed: boolean
  readonly runs: readonly RunSummary[] | null
  readonly runsFailed: boolean
  /** Copies written to a file and not yet found at TCGplayer (`GET /pipeline/sends`), or null
   *  where that was not read — the demo, an older server. Null never reads as zero. */
  readonly unconfirmed?: number | null
  /** The store's pricing answers (`GET /pricing`), which the ready count reads per SKU. Null
   *  while loading, like every reading above. */
  readonly book?: PricingCorpus | null
  readonly bookFailed?: boolean
  /** Why the reads fail, where the server said (a full disk, a damaged store). Said in place of which read it was. */
  readonly failedWhy?: string | null
  /** Which failed reads something answered. A failed read not marked here got no answer. */
  readonly answered?: { readonly status?: boolean; readonly orders?: boolean; readonly pricing?: boolean; readonly runs?: boolean; readonly book?: boolean }
  /** Which failed reads wait for a press. One not marked here is read again when the server is back. */
  readonly press?: { readonly status?: boolean; readonly orders?: boolean; readonly pricing?: boolean; readonly runs?: boolean; readonly book?: boolean }
  /** A run's match is out, or is about to be asked, so the pricing counts are about to change. */
  readonly matching?: boolean
  /** A count is being read again, so what is in hand may be old. */
  readonly rereading?: boolean
  /** The card counts themselves are being read again, so the review rank does not speak. */
  readonly statusRereading?: boolean
  /** The Runs panel offers the run list's press, so the line that is about the run list offers no second one. */
  readonly runsPanelOffers?: boolean
  /** The live check stopped for want of a TCGplayer sign-in: the saved one expired, or no usable one is saved. */
  readonly signIn?: 'expired' | 'missing' | null
}

/** The sign-in line: its words as the line itself, and as a line behind a rank above it. The line itself is short
 *  enough to be drawn whole in the lines its frame holds (`Home.css` `.home-standing-say`). */
const SIGN_IN_WORDS = {
  expired: { say: ' — the TCGplayer sign-in expired. See Pricing.', behind: 'The TCGplayer sign-in has expired' },
  /* No room for "See Pricing.": the line itself is the way there. */
  missing: { say: ' — no usable TCGplayer sign-in is saved.', behind: 'No usable TCGplayer sign-in is saved' },
} as const

/** Said behind every line that counts while the run list is unread: no count holds a run that waits for its match. */
const RUNS_UNREAD = 'The run list could not be read, so a run may still wait for its match.'
/** Said behind every line that counts while the typed prices are unread. */
const PRICES_UNREAD = 'Your typed prices could not be read, so these counts may be off.'

/** A line behind that says a read failed. It is drawn in full, and the other lines behind may be cut. */
export const isUnreadNote = (line: string): boolean => line === RUNS_UNREAD || line === PRICES_UNREAD

/** Where a line behind leads when it is pressed, or null for one that is only read. The sign-in is fixed on Pricing. */
export const behindWay = (line: string): string | null =>
  line === SIGN_IN_WORDS.expired.behind || line === SIGN_IN_WORDS.missing.behind ? '#/pricing' : null

/** A held or unlisted answer: the row stays back on purpose. */
export function isWithheld(value: unknown): value is WithheldRecord | 'unlisted' {
  return value === 'unlisted' || (typeof value === 'object' && value !== null && 'withheld' in value)
}

/** The answer the corpus holds for a row, read the way `#/pricing` reads it: a row with no
 *  market price reads the `unknown` channel, every other row reads the rest. */
export function corpusAnswer(book: PricingCorpus, row: Pick<PricingSku, 'sku' | 'bucket'>): unknown {
  const answer = (book.skus ?? {})[row.sku]
  if (answer === null || answer === undefined) return undefined
  /* AN ANSWER ON THE `price` CHANNEL COUNTS ON EVERY ROW, a hold or a typed price. `join` reads
   * it before it asks whether the row has a market price, so a card whose market went blank
   * still lists at the price typed before (the owner's ruling, "Screen shows $5.16").
   * The `unknown` channel counts only on a row with no market price, as `join` reads it. */
  if (answer.channel !== 'unknown') return answer.value
  return row.bucket === 'no_market_data' ? answer.value : undefined
}

/** THE BAR'S RULE FOR ONE ROW, AND HOME READS THE SAME ONE (the delta review, R4 F1). The
 *  copies a send carries for this row, and whether the row owes a price. A row with no price and
 *  no answer is left out of the send and stays on the list (Q3), so it owes a
 *  price and sends nothing. No price is: no market price, or new copies the rule lists with nothing
 *  to start from (`rule_price` null, as under a rule on TCG Low with no Low). `kept` says a kept
 *  suggestion gives such a card its price. */
export function rowShare(
  row: Pick<PricingSku, 'bucket' | 'at_cap' | 'add_to_quantity' | 'rule_price'>,
  answer: unknown,
  kept = false,
): { ready: number; needsPrice: boolean } {
  if (row.at_cap || isWithheld(answer)) return { ready: 0, needsPrice: false }
  /* A rule prices new copies only, so a row with none to add lacks nothing the rule would give. */
  const ruleless = row.bucket === 'listable' && row.add_to_quantity > 0 && row.rule_price === null && !kept
  const unpriced = row.bucket === 'no_market_data' || ruleless
  if (unpriced && typeof answer !== 'string') return { ready: 0, needsPrice: true }
  return { ready: row.add_to_quantity, needsPrice: false }
}

/** The worklist's ready copies, its copies that wait for a tick, and the rows that owe a price,
 *  by `rowShare`. ONE COUNT FOR HOME'S LINE AND HOME'S TILE, so the two cannot differ (R4). A new
 *  copy under Needs You with no typed price is not sent until the owner ticks it on Pricing, so it
 *  is not counted as ready. A tick the server keeps on its listing's suggestion is that tick. */
export function sendCounts(pricing: PricingWorklist, book: PricingCorpus): { ready: number; needsPrice: number; waiting: number } {
  let ready = 0
  let needsPrice = 0
  let waiting = 0
  const ticked = new Set((pricing.live ?? []).filter((one) => one.ticked === true).map((one) => one.sku))
  for (const row of pricing.skus ?? []) {
    const answer = corpusAnswer(book, row)
    const share = rowShare(row, answer, ticked.has(row.sku))
    if (serverGroup(row) === 'needs_you' && typeof answer !== 'string' && !ticked.has(row.sku)) waiting += share.ready
    else ready += share.ready
    if (share.needsPrice) needsPrice += 1
  }
  return { ready, needsPrice, waiting }
}

/** What a run owes, read off its CODES and never its sentences (R4, the coordinator's ruling):
 *  cards left out for want of a price, with their count; the floor price unset, which stops
 *  the whole run; files that cannot be read; or only the first send. */
export function owesOf(owed: readonly OwedReason[]): {
  priceCards: number
  blocked: boolean
  unreadable: boolean
  neverSent: boolean
} {
  let priceCards = 0
  for (const reason of owed) if (reason.code === 'needs_price') priceCards += reason.count ?? 1
  const has = (code: OweCode) => owed.some((reason) => reason.code === code)
  return {
    priceCards,
    blocked: has('sub_threshold_unset'),
    unreadable: has('unreadable'),
    neverSent: has('never_emitted'),
  }
}

/** No typed answer at all: what a failed read of `GET /pricing` degrades to (R6-4). */
const NO_ANSWERS: PricingCorpus = { policy: {}, skus: {} }

/** THE SEND CARD'S TITLE FOR AN EMPTY SEND, one sentence per reason it had (R6-2, R6-9). In
 *  the title, never only behind the fold, so a card the guard trimmed is never hidden behind a
 *  card that needs a price. Here so the harness's send matrix reads the same words. */
export function emptySendTitle(empty: EmptySend): string {
  const { needs_price: price, under_cut_off: cut, live } = empty
  const capped = empty.capped ?? 0
  const bought = empty.bought ?? 0
  const shown = (names: string[]) => {
    /* A card's name may hold a comma, so semicolons set the names apart, as the server's `_named_cards` does. */
    const list = names.slice(0, 5).join('; ') + (names.length > 5 ? `; and ${names.length - 5} more` : '')
    return list ? ` (${list})` : ''
  }
  if (price > 0 && cut === 0 && live === 0 && capped === 0 && bought === 0) return 'Every card on this list needs a price first, so nothing was sent.'
  if (cut > 0 && price === 0 && live === 0 && capped === 0 && bought === 0) {
    return 'Every priced card on this list is under the floor, and this send lists only the cards above it, so nothing was sent.'
  }
  const said = ['Nothing was sent.']
  if (price > 0) said.push(`${price} ${price === 1 ? 'card needs' : 'cards need'} a price first.`)
  if (cut > 0) {
    said.push(`${cut} priced ${cut === 1 ? 'card is' : 'cards are'} under the floor, and this send lists only the cards above it.`)
  }
  if (live > 0) {
    said.push(`TCGplayer already had every copy of ${live} ${live === 1 ? 'card' : 'cards'}${shown(empty.live_names)}.`)
  }
  if (capped > 0) {
    // THE CAPPED-CARD CLAUSE (D7): a card `--cap` closed had no clause here at all, silently
    // dropped from a title that named every other reason. Never folded into `live` above —
    // a capped card was never confirmed live, which is what `live` says.
    said.push(`${capped} ${capped === 1 ? 'card is' : 'cards are'} held at this send's cap.`)
  }
  if (bought > 0) {
    said.push(`Orders have bought the copies that could be sent of ${bought} ${bought === 1 ? 'card' : 'cards'}${shown(empty.bought_names ?? [])}.`)
  }
  return said.join(' ')
}

/** HOME'S PRICING TILE NOTE, beside `runsOwingPrice`'s figure. Here rather than in `Home.tsx`
 *  so the harness's send matrix reads the same words the tile draws (R6). */
export function pricingTileNote(runsToPrice: number, readyCopies: number | null, waiting = 0): string {
  const runs = runsToPrice === 1 ? 'run' : 'runs'
  if (runsToPrice === 0) {
    if (readyCopies !== null && readyCopies > 0) {
      return `${readyCopies.toLocaleString()} ready`
    }
    if (waiting > 0) return `${waiting.toLocaleString()} ${waiting === 1 ? 'waits' : 'wait'} for a tick`
    return 'nothing to price'
  }
  return readyCopies !== null && readyCopies > 0 ? `${runs} to price, ${readyCopies} ready` : `${runs} to price`
}

/** THE RUN PICKER CHIP'S WORDS, off the run's codes (R4). Here so the matrix reads them. */
export function runChip(run: Pick<PricingWorklist['roster'][number], 'owed' | 'unsent' | 'box_former' | 'followed'>): string {
  const owe = owesOf(run.owed)
  /* A SENT RUN AND A NEVER-SENT ONE BOTH OWING A PRICE ARE TOLD APART (R6-8). */
  if (owe.priceCards > 0) {
    return `${owe.neverSent ? 'Never sent' : 'Sent'}, ${owe.priceCards} ${owe.priceCards === 1 ? 'needs' : 'need'} a price`
  }
  if (owe.blocked) return 'Needs a price'
  if (owe.unreadable) return 'Cannot be read'
  if (owe.neverSent) return 'Never sent'
  if ((run.unsent ?? 0) > 0) return `${run.unsent} unsent`
  return run.box_former === true && run.followed !== true ? 'Box deleted' : 'All sent'
}

/** Runs that owe a PRICE, not only the send. ONE COUNT FOR HOME'S LINE AND HOME'S TILE, so the
 *  two cannot say different things about the same runs (UX-006; D121's one-figure rule). A run
 *  that is only `never_emitted` waits on the SEND: counting it "to price" is what had Home say
 *  "2 runs to price" while Pricing said "Ready". */
export function runsOwingPrice(roster: PricingWorklist['roster']): number {
  return roster.filter((r) => r.open && r.owed.some((reason) => reason.code !== 'never_emitted')).length
}

const n = (v: number): Say => ({ text: v.toLocaleString(), em: true })
const t = (text: string): Say => ({ text })

/** A reading that could not be taken, ranked where the answer would have been. */
function unknown(key: string, message: string, problem: string | null): Standing {
  return {
    key,
    tone: 'warn',
    icon: 'alert',
    lead: 'Cannot tell',
    say: [t(` — ${message}`)],
    href: null,
    kbd: null,
    behind: [],
    problem,
    running: false,
  }
}

export function standing(input: StandingInput): Standing | null {
  const say = rankOf(input)
  /* The note's press, whatever leads the line. */
  return say !== null && input.press?.runs === true && say.behind.includes(RUNS_UNREAD) ? { ...say, retry: true } : say
}

function rankOf(input: StandingInput): Standing | null {
  const { status, orders, pricing, runs } = input

  /* Nothing is decided until the status has landed: it carries the card count that separates
     a fresh store from a store whose readers are merely slow, and every branch below reads
     one of the two. */
  if (status === null) {
    if (!input.statusFailed) return null
    const retry = input.press?.status === true
    if (input.failedWhy != null) return { ...unknown('status-failed', input.failedWhy, null), retry }
    if (input.answered?.status) return { ...unknown('status-failed', 'the card counts could not be read.', null), retry }
    /* A dropped read is not a silent server: only a read the server's return repeats says it of the server. */
    return { ...unknown('status-failed', retry ? 'the card counts got no answer.' : 'the server did not answer.', null), retry }
  }

  const problem = status.problem ?? null

  /* 0 — a store with no cards in it has no queue to rank, and says so rather than reporting
         that nothing is owed. Those are different sentences and only one of them is true. */
  if (status.cards === 0) {
    return {
      key: 'fresh',
      tone: 'none',
      icon: 'camera',
      lead: 'Nothing yet',
      say: [t(' — the queue starts at the camera.')],
      href: null,
      kbd: null,
      behind: ['Boxes are made as you fill them.'],
      problem,
      running: false,
    }
  }

  /* Everything below needs the queue depths and the ledger. Read them once, and keep the
     three non-values apart. */
  const review = status.queues.review
  const open = orders === null ? null : orders.orders.filter((o) => o.open)
  const toPull = open === null ? null : openCopiesOwed(open)
  /* `resolution.orders` is a SUBSET of `orders` keyed on the ledger's own `open_keys`
     (`server/capture_server.py:do_orders`, D63 amended) — a Canceled or completed
     order is excluded from it before this ever runs. This still joins by KEY against `open`
     rather than trusting that shape blind: `open` is the one field this module is allowed to
     read (D91 — no status vocabulary in `app/`), so a resolution row is counted only where
     its own order reads `open: true` on the wire, never derived from `status` text and never
     assumed pre-filtered. See `# D121`. */
  /* THE SAME COUNT THE ORDERS HEADLINE DRAWS (`missingCopies`): the copies the open orders owe that no box holds,
     and the open orders that want one. Only rows that read `open: true` count (D121). */
  const missing = orders === null ? null : missingCopies(orders.orders, orders.resolution.orders)
  const unfindable = missing === null ? null : missing.copies
  /* WHAT IS READY, AND WHAT OWES A PRICE: `#/pricing`'s bar rule, per SKU (R4 F1). A run with
     one unpriced card still sends its priced ones, so the count is never per run. */
  /* A FAILED READ OF TYPED PRICES DEGRADES, IT DOES NOT STOP THE LINE (R6-4). The worklist's
     own count stands, with no answer known, so a held card may count as ready: that is named
     behind the line, and every rank below this one still draws. Loading is still loading. */
  const bookFailed = input.bookFailed === true && (input.book ?? null) === null
  const book = input.book ?? (bookFailed ? NO_ANSWERS : null)
  const counts = pricing === null || book === null ? null : sendCounts(pricing, book)
  const readyCopies = counts === null ? null : counts.ready
  /* WITH THE ANSWERS UNKNOWN, THE WORKLIST'S OWN NO-PRICE COUNT STANDS (R8-1), and the note
     behind the line says the counts may be off. Counting none instead let a store with only
     unpriced cards fall through to Clear on a read that failed. */
  const needsPrice = counts === null ? null : counts.needsPrice
  /* A run whose own reason stops the whole send (the floor price unset), apart from a card
     left out for want of a price and from a run that only waits on the send. */
  const blocked =
    pricing === null
      ? null
      : pricing.roster.filter((r) => r.open && owesOf(r.owed).blocked).length
  const unconfirmed = input.unconfirmed ?? null
  const live = runs === null ? null : runs.filter((r) => r.live)

  /* BEHIND THE LINE: only what the spine does not already draw. A failed read of typed prices or of the
     run list, and the send rank's cards owing a price or runs owing a floor. The spine's own figures (to
     pull, to review, runs to price, parked) never repeat here. THE FAILED-READ NOTE RIDES EVERY RANK THAT
     DRAWS BEHIND THE LINE, ranks 5 and 6 too, which draw their own list. */
  const runsUnread: string[] = input.runsFailed && runs === null ? [RUNS_UNREAD] : []
  const unread: string[] = bookFailed ? [PRICES_UNREAD, ...runsUnread] : runsUnread
  /* A rank above the sign-in's own names it behind the line. Every rank below that one speaks only without it. */
  const signIn = input.signIn == null ? null : SIGN_IN_WORDS[input.signIn]
  const behind: string[] = signIn === null ? [...unread] : [...unread, signIn.behind]
  const add = (figure: number | null, label: string, when: boolean) => {
    if (when) behind.push(figure === null ? label : `${figure.toLocaleString()} ${label}`)
  }

  /* 1 — copies a buyer has already paid for that this store cannot find anywhere. The only
         condition on this screen that is genuinely bad news, and until now it was tail text
         inside a stage note. */
  if (unfindable !== null && unfindable > 0) {
    /* The press opens Orders on exactly the buyers counted here (UX-077): the three unfillable `show` values. */
    const missingOrders = missing?.orders ?? 0
    return {
      key: 'unfindable',
      tone: 'danger',
      icon: 'alert',
      lead: 'Unfillable',
      say: [
        t(' — '),
        n(unfindable),
        t(' unfilled across '),
        n(missingOrders),
        t(missingOrders === 1 ? ' order.' : ' orders.'),
      ],
      href: `#/orders?${UNFILLABLE_FACETS.map((value) => `show=${value}`).join('&')}`,
      kbd: ',O',
      behind,
      problem,
      running: live !== null && live.length > 0,
    }
  }
  if (orders === null) {
    const retry = input.press?.orders === true
    if (input.ordersFailed && input.failedWhy != null) return { ...unknown('orders-unknown', input.failedWhy, problem), retry }
    if (input.ordersFailed && input.answered?.orders) return { ...unknown('orders-unknown', 'the order ledger could not be read.', problem), retry }
    return {
      ...unknown(
        'orders-unknown',
        input.ordersFailed ? 'the order ledger did not answer.' : 'the order ledger is still loading.',
        problem,
      ),
      retry,
    }
  }

  /* 2 — copies an open order wants that are still in a box. */
  if (toPull !== null && toPull > 0) {
    return {
      key: 'pull',
      tone: 'warn',
      icon: 'cart',
      lead: 'Waiting on you',
      say: [
        t(' — pull '),
        n(toPull),
        t(toPull === 1 ? ' copy for ' : ' copies for '),
        n(open!.length),
        t(open!.length === 1 ? ' open order.' : ' open orders.'),
      ],
      href: '#/orders',
      kbd: ',O',
      behind,
      problem,
      running: live !== null && live.length > 0,
    }
  }

  /* 3 — the review queue. A refusal to count ranks HERE rather than falling through to a
         cheerful "nothing is owed", which is the whole reason the wire types it nullable. */
  if (review === null) {
    return unknown('review-unknown', 'the review queue could not be counted.', problem)
  }
  if (review > 0 && input.statusRereading !== true) {
    return {
      key: 'review',
      tone: 'warn',
      icon: 'inbox',
      lead: 'Waiting on you',
      say: [t(' — '), n(review), t(review === 1 ? ' card is waiting in Review.' : ' cards are waiting in Review.')],
      href: '#/review',
      kbd: ',Q',
      behind,
      problem,
      running: live !== null && live.length > 0,
    }
  }

  /* 3a — the sign-in the automatic live check found dead. Nothing is sent or fetched until it is saved again, and
          the press is on Pricing. */
  if (signIn !== null) {
    /* WHAT WAITS ON PRICING IS STILL COUNTED BEHIND IT, since this line stands where those ranks would. A match or a
       second read changes the copies to send and the cards to price, so no count of them is said while one is out. */
    if (input.pricingFailed || (input.matching !== true && input.rereading !== true)) {
      add(readyCopies, readyCopies === 1 ? 'copy to send' : 'copies to send', (readyCopies ?? 0) > 0)
      add(needsPrice, needsPrice === 1 ? 'card needs a price' : 'cards need a price', (needsPrice ?? 0) > 0)
    }
    add(unconfirmed, unconfirmed === 1 ? 'copy not confirmed' : 'copies not confirmed', (unconfirmed ?? 0) > 0)
    return {
      key: 'signin',
      tone: 'warn',
      icon: 'alert',
      lead: 'Waiting on you',
      say: [t(signIn.say)],
      href: '#/pricing',
      kbd: ',P',
      behind: behind.filter((line) => line !== signIn.behind),
      problem,
      running: live !== null && live.length > 0,
    }
  }

  /* EVERY RANK BELOW READS COUNTS A MATCH OR A SECOND READ CHANGES, so none of them speaks, Clear least of all,
     while one is out. A failed worklist still says so below, with its press. */
  if (!input.pricingFailed && (input.matching === true || input.rereading === true)) {
    return {
      key: 'checking',
      tone: 'live',
      icon: 'play',
      lead: 'Working',
      say: [t(input.matching === true ? ' — matching cards to TCGplayer.' : ' — reading the counts.')],
      href: null,
      kbd: null,
      behind: unread,
      problem,
      running: false,
    }
  }

  /* 4 — the pricing worklist: what is ready to send, and what owes a price. */
  if (pricing === null || readyCopies === null || needsPrice === null || blocked === null) {
    const retry = input.press?.pricing === true
    if (input.pricingFailed && input.failedWhy != null) return { ...unknown('pricing-unknown', input.failedWhy, problem), retry }
    if (input.pricingFailed && input.answered?.pricing) return { ...unknown('pricing-unknown', 'the pricing worklist could not be read.', problem), retry }
    return {
      ...unknown(
        'pricing-unknown',
        input.pricingFailed
          ? 'the pricing worklist did not answer.'
          : 'the pricing worklist is still loading.',
        problem,
      ),
      retry,
    }
  }

  const waiting = counts === null ? 0 : counts.waiting
  const waitingLabel = waiting === 1 ? 'copy waits for a tick' : 'copies wait for a tick'

  /* 4a — ready copies wait on the send, which is one press on Pricing (`D273`). A card that
         owes a price does not stop it (Q3), so it is named behind the line, never in front. */
  if (readyCopies > 0) {
    add(waiting, waitingLabel, waiting > 0)
    add(needsPrice, needsPrice === 1 ? 'card needs a price' : 'cards need a price', needsPrice > 0)
    add(blocked, blocked === 1 ? 'run needs its floor price' : 'runs need their floor price', blocked > 0)
    return {
      key: 'send',
      tone: 'warn',
      icon: 'send',
      lead: 'Waiting on you',
      say: [t(' — send '), n(readyCopies), t(readyCopies === 1 ? ' copy to TCGplayer.' : ' copies to TCGplayer.')],
      href: '#/pricing',
      kbd: ',P',
      behind,
      problem,
      running: live !== null && live.length > 0,
    }
  }

  /* 4b — nothing is ready, and a price is owed. */
  if (needsPrice > 0 || blocked > 0) {
    add(waiting, waitingLabel, waiting > 0)
    return {
      key: 'price',
      tone: 'warn',
      icon: 'tag',
      lead: 'Waiting on you',
      say:
        needsPrice > 0
          ? [t(' — price '), n(needsPrice), t(needsPrice === 1 ? ' card.' : ' cards.')]
          : [t(' — set the floor price for '), n(blocked), t(blocked === 1 ? ' run.' : ' runs.')],
      href: '#/pricing',
      kbd: ',P',
      behind,
      problem,
      running: live !== null && live.length > 0,
    }
  }

  /* 4c — nothing is ready and nothing owes a price, and new copies wait for a tick. */
  if (waiting > 0) {
    return {
      key: 'tick',
      tone: 'warn',
      icon: 'send',
      lead: 'Waiting on you',
      say: [t(' — '), n(waiting), t(` ${waitingLabel}.`)],
      href: '#/pricing',
      kbd: ',P',
      behind,
      problem,
      running: live !== null && live.length > 0,
    }
  }

  /* 4d — a file written by hand and never found at TCGplayer (the owner's Q8 ruling). */
  if (unconfirmed !== null && unconfirmed > 0) {
    return {
      key: 'unconfirmed',
      tone: 'warn',
      icon: 'alert',
      lead: 'Waiting on you',
      say: [
        t(' — '),
        n(unconfirmed),
        t(unconfirmed === 1 ? ' copy written, not confirmed at TCGplayer.' : ' copies written, not confirmed at TCGplayer.'),
      ],
      href: '#/pricing',
      kbd: ',P',
      behind,
      problem,
      running: live !== null && live.length > 0,
    }
  }

  /* 4d — a run that was read and has no match. The worklist lists matched runs only, so no rank above counts
         it. A stopped match waits for its own press on the run, and may never be matched: while every unmatched
         run is stopped, the ranks that can move go first and name it behind the line. */
  const unmatched = runs === null ? [] : runs.filter((r) => !r.live && r.phase === 'join')
  const stopped = unmatched.length > 0 && unmatched.every((r) => r.match_problem != null)
  const unmatchedRuns = `${unmatched.length.toLocaleString()} ${unmatched.length === 1 ? 'run' : 'runs'}`
  const stuck = stopped ? [`${unmatchedRuns} could not be matched to TCGplayer.`] : []
  const unmatchedRow = (under: readonly string[]): Standing => {
    const one = unmatched.length === 1 ? unmatched[0]! : null
    const words = stopped
      ? ' could not be matched to TCGplayer.'
      : unmatched.length === 1
        ? ' is not matched to TCGplayer yet.'
        : ' are not matched to TCGplayer yet.'
    return {
      key: 'unmatched',
      tone: 'warn',
      icon: 'alert',
      lead: 'Waiting on you',
      say: [t(' — '), n(unmatched.length), t(unmatched.length === 1 ? ' run' : ' runs'), t(words)],
      href: one === null ? '#/runs' : `#/runs?run=${encodeURIComponent(one.run)}`,
      kbd: null,
      behind: under,
      problem,
      running: live !== null && live.length > 0,
    }
  }
  if (unmatched.length > 0 && !stopped) return unmatchedRow(unread)

  /* 5 — the machine has the ball. Not "waiting on you": there is nothing to do but wait, and
         a line that says otherwise is asking for a press that would do nothing. */
  if (live !== null && live.length > 0) {
    const one = live.length === 1 ? live[0]! : null
    const where = one?.box ? boxTitle(one.box_name, one.box) : `${live.length} ${live.length === 1 ? 'run' : 'runs'}`
    return {
      key: 'working',
      tone: 'live',
      icon: 'play',
      lead: 'Working',
      say: [t(` — ${where} ${live.length === 1 ? 'is' : 'are'} identifying.`)],
      href: '#/runs',
      kbd: null,
      behind: [...unread, ...(stopped ? stuck : ['Nothing is waiting on you.'])],
      problem,
      running: true,
    }
  }

  /* 6 — photographed and never sent to a run. `states` is store-wide, so this deliberately
         does NOT name a box: `BoxRecord` carries no per-state counts, and attributing a
         store-wide figure to one drawer would be a sentence the data cannot support.

         AND THE DOOR IT OPENS NOW ANSWERS THE SENTENCE. `#/runs?state=captured` puts the
         identify composer up already open, on its default `needed` start — "every card
         waiting to be identified", which is exactly this figure — where a bare `#/runs` leaves
         the operator to open the dialog themselves. Read once on arrival (`Runs.tsx:
         stateInHash`), the way `?run=` already opens a run's own detail; there is no write-back
         of a narrowing into the address, because nothing here links to one yet. */
  const captured = status.states.captured ?? 0
  if (captured > 0) {
    return {
      key: 'captured',
      tone: 'warn',
      icon: 'play',
      lead: 'Waiting on you',
      say: [
        t(' — '),
        n(captured),
        t(captured === 1 ? ' card is photographed and not identified.' : ' cards are photographed and not identified.'),
      ],
      href: '#/runs?state=captured',
      kbd: null,
      behind: [...unread, ...stuck],
      problem,
      running: false,
    }
  }

  /* A STOPPED MATCH WITH NOTHING ELSE OWED keeps the line, which is never Clear over it. */
  if (stopped) return unmatchedRow([...unread, unmatched.length === 1 ? 'Open the run to see why.' : 'Open Runs to see why they stopped.'])

  /* 7 — clear, and only from a complete reading. Every branch that could not read something
         has already returned above, so arriving here means every queue answered.

         A FAILED READ OF TYPED PRICES IS NOT A COMPLETE READING (R8-1). Ranks above drew from
         the worklist's own counts, but nothing owed is a claim about every card, and it cannot
         be made while the answers are unknown. */
  if (bookFailed) {
    return { ...unknown('pricing-answers-failed', input.failedWhy ?? 'your typed prices could not be read.', problem), behind: runsUnread, retry: input.press?.book === true }
  }
  if (runs === null) {
    const retry = input.press?.runs === true && input.runsPanelOffers !== true
    if (input.runsFailed && input.failedWhy != null) return { ...unknown('runs-unknown', input.failedWhy, problem), retry }
    if (input.runsFailed && input.answered?.runs) return { ...unknown('runs-unknown', 'the run list could not be read.', problem), retry }
    return {
      ...unknown(
        'runs-unknown',
        input.runsFailed ? 'the run list did not answer.' : 'the run list is still loading.',
        problem,
      ),
      retry,
    }
  }
  /* PARKED CARDS LEAVE THE LINE CLEAR, since parking is the operator's choice. They are not all identified, priced
     and sent, so the line behind counts them instead, and says neither where their count was not read. */
  const parked = status.queues.parked
  return {
    key: 'clear',
    tone: 'ok',
    icon: null,
    lead: 'Clear',
    say: [t(' — nothing is owed anywhere.')],
    href: null,
    kbd: null,
    behind:
      parked === 0
        ? ['Every card photographed has been identified, priced and sent.']
        : parked === null
          ? []
          : [`${parked.toLocaleString()} ${parked === 1 ? 'card is' : 'cards are'} parked in Review.`],
    problem,
    running: false,
  }
}
