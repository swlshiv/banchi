/* THE SEND CARD: ONE PRESS FROM PRICED TO LIVE (`D273`).
 *
 * Drawn inside Pricing's send bar. Everything the owner reads between "these are priced" and
 * "these are live" is here, in owner words:
 *
 *  - the press, "Send 17 copies to TCGplayer". The server reads what is live first, writes the
 *    file behind the double-send guard, sends it and makes it live, in one request;
 *  - what the guard held back ("2 held back: TCGplayer already had them"), by card;
 *  - a refusal with "Try Again" when the live read cannot run (signed out, slow);
 *  - "Download the file instead", the second door, with the split option behind it (the Send
 *    menu ruling: nothing sits beside Send);
 *  - copies written to a file and not yet found at TCGplayer, with "Take them back" (Q8);
 *  - copies sold and shipped with no pull here, counted as sold, in one line with the way to their
 *    orders and one press that stands them all down; and a missing copy that waits on the orders,
 *    with "Fetch Orders" (R-S2);
 *  - the live check after the lag, and a manual "Check what is live" (Q3, Q7);
 *  - a press still running, which a dropped connection reads instead of offering a second press;
 *  - a send TCGplayer did not confirm, whose cards are held and which is never offered again;
 *  - "Take them back" ONLY after a live check has run past the wait (the owner's ruling,
 *    2026-09-24). Before that the card says when it will be safe;
 *  - after Take back, what must not happen next: an upload that may wait in Staged is not
 *    published, and a downloaded file is not uploaded. Drawn until the owner dismisses it, and
 *    on a phone folded to one line that opens (round 5);
 *  - a MIXED press (the owner's ruling, 2026-09-24: "Allow mixed"): new copies and price
 *    changes on cards already live, named apart, "Send 3 copies and 2 price changes";
 *  - the master-set take-offs still owed (`docs/specs/master-set.md`, section 5): a copy pulled
 *    for the master set that TCGplayer still lists. One line under the press, a press per card,
 *    and one for all;
 *  - the held cards still for sale (D100): the next send takes their copies off, the bar lists
 *    them before the press (`HeldOffList`), and with nothing else to send the press reads
 *    "Take 5 Copies Off". A held card of a game Banchi files no list for is named apart, to be
 *    taken off at TCGplayer by hand;
 *  - a send that holds no copy (price changes alone, or take-offs alone) is worded by what it
 *    holds: it never speaks of copies to send, and offers no time to take any back.
 *
 * NO PIPELINE WORD REACHES THE SCREEN (D196): not emit, not staged, not reconcile. */

import { count } from './kit/dataRules'
import { Fragment, useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { ReactNode, Ref } from 'react'
import { Button, CardLine, Count, Icon, IconButton, Money, MONEY_CLASS, Notice, Pill, Refusal, Retry, ServerSaid, useOverlayLayer } from './kit'
import { fetchStoppedSays, LIVE_STOPPED, pageSavedSince, SignInNotice, SignInPress, useSavedSince, useSaysSignIn, useSignIn, type SignIn } from './SignIn'
import { absoluteDate, atClockTime, clockTime, dayMonth } from './dates'
import { afterWrite, sendKind, useRereadOnWrite } from './afterWrite'
import { PRICES_LOST_CODE, PRICES_LOST_LINE, UNCONFIRMED_SAVE_CODE, cardAim, closeOrders, describeFailure, dismissSendWarning, getOwedTakeOffs, gotNoAnswer, ingestOrders, isSignInExpired, needsSignIn, nameOrders, newCaptureId, noAnswerToast, releaseUnreadableClaim, restoreUnreadableClaim, runStep, sendCopies, sendFileUrl, sendSuggestions, takeBackSend, unconfirmedLine, unconfirmedListUndo, unconfirmedPriceSaveAtSend, unconfirmedStandDown } from './server'
import { fetchOrderBatch } from './orderBatch'
import { agreeTyped } from './PricingTypedStore'
import { onlyIfBoxed, ordersLeftSaid, refuseStandDown, reopenAndSay, sayNothingToStandDown, UNDO_WINDOW_MS, UnreadOrders } from './Orders'
import { toast } from './kit/toast'
import type { Failure } from './server'
import type { AskedByHand, ClosedLine, EmptySend, HeldTakeOff, JoinOwed, LiveMove, OwedTakeOff, PriceChange, RefusedPrice, RunStepResult, SendAnswer, SendSummary, SendTrim, UnreadOrder } from './types'
import { pressTakeOff, viewOf, type TakeOffOutcome, type TakeOffView } from './takeOff'
import { emptySendTitle } from './standing'
import { goneSentence } from './goneCards'
import { current as liveState, pressOutcome, readIfUnanswered, refresh as refreshLive, sendGotNoAnswer, useLiveCheck } from './liveCheck'
import { MarkdownCheckEnd, markdownCheckClass, STAGED_WARNING, useMarkdownCheck } from './markdownResult'
import './SendCard.css'

/** Whether the figures the screen draws are at the saved rule and floor. */
export type PricesRead = 'read' | 'reading' | 'unread'

/* The public demo refuses the send status by design, so it draws no box for a failed read of it. */
const IS_DEMO = __BN_DEMO__


/** A server sentence with each dollar figure in the money face (D221). */
function moneyRuns(sentence: string): ReactNode {
  const runs: ReactNode[] = []
  let drawn = 0
  for (const figure of sentence.matchAll(/\$\d[\d,]*(?:\.\d\d)?/g)) {
    const at = figure.index ?? 0
    runs.push(
      sentence.slice(drawn, at),
      <span key={at} className={MONEY_CLASS}>
        {figure[0]}
      </span>,
    )
    drawn = at + figure[0].length
  }
  runs.push(sentence.slice(drawn))
  return runs
}

/** The sentence a refusal carries as data, drawn as `moneyRuns` draws it, or null where it carries none. */
function refusedSays(data: unknown): ReactNode {
  const sentence = (data as { sentence?: string } | undefined)?.sentence
  return sentence === undefined ? null : moneyRuns(sentence)
}

/** What a press carries, in owner words: "3 copies", "2 price changes", or both joined. A price
 *  change is a card already live whose typed price moves; it adds no copy. */
function carried(copies: number, prices: number): string {
  const parts = [
    copies > 0 || prices === 0 ? count(copies, 'copy', 'copies') : null,
    prices > 0 ? count(prices, 'price change', 'price changes') : null,
  ].filter((part): part is string => part !== null)
  return parts.join(' and ')
}
/** A count and its noun on the press, which never break apart over a line. The words keep their plain spaces. */
const whole = (words: string) => <span className="send-whole">{words}</span>

/** What the PRESS says it carries: the copies that go and the prices that change, in the figures the bar says above it,
 *  whatever a filter draws (the filter note, moved onto the act). */
function pressCarries(copies: number, prices: number, capped = false): ReactNode {
  const goes = copies > 0 || prices === 0
  return (
    <>
      {/* UNDER A CAP THE SCREEN CANNOT KNOW HOW MANY GO (the server spends it on its own counts), so no number. */}
      {goes ? (capped && copies > 0 ? 'Copies' : whole(count(copies, 'Copy', 'Copies'))) : null}
      {goes && prices > 0 ? ' and ' : null}
      {prices > 0 ? whole(count(prices, 'Price Change', 'Price Changes')) : null}
    </>
  )
}

/** WHAT ONE PRESS DOES AT TCGPLAYER, made once by the screen off the rows the send posts. The headline, the figures, the
 *  tiles, the press and the lists draw it, and the press posts its `prices` and `moves`. */
export type PressCarries = {
  /** New copies that go. */
  readonly copies: number
  /** Price changes on cards this press adds no copy of. */
  readonly prices: readonly PriceChange[]
  /** Live copies a new copy moves to its price. The button names them, and the server refuses a move it was not told of. */
  readonly moves: readonly LiveMove[]
  /** Held cards whose live copies this press takes off (D100). */
  readonly takes: readonly HeldTakeOff[]
  /** Price changes with no file to go in at these batches: the press does not post them. */
  readonly leftOut: readonly (PriceChange & { readonly why: NoFileWhy })[]
}

/** Why a new price has no file to go in: TCGplayer's row does not fit Banchi's file, or Banchi files no game for it. */
export type NoFileWhy = 'no_file' | 'no_game'

/** A card whose new price has no file, with its cause, so every list that names it says why. */
export type NoFileCard = { readonly sku: string; readonly why: NoFileWhy }

export const copiesTaken = (takes: readonly HeldTakeOff[]): number => takes.reduce((sum, card) => sum + card.copies, 0)
/** A checked send stays on the card this long; its day is named when the check was not today (`atClockTime`). */
const STANDS_MS = 24 * 60 * 60 * 1000

/** The failures a second press can fix. Everything else is a refusal: pressing again gets the
 *  same answer, so the card offers no retry for it. */
const RETRYABLE = new Set(['live_check_failed', 'prices_stale', 'tcg_write_refused', 'tcg_write_unreadable', 'tcg_session_expired', 'tcg_unreachable', 'step_timed_out', 'store_busy', 'server_busy', 'unreachable'])

/** The refusals a new read of the list answers: each asks for that read, speaks of an unsaved price that the read drops,
 *  or speaks of a press that was running or unconfirmed then, which the read no longer shows as such. */
const ANSWERED_BY_A_READ = new Set(['corpus_moved', 'suggestion_changed', 'suggestion_unticked', 'run_name_invalid', 'no_such_run', 'answers_not_saved', 'send_in_progress', 'price_change_held', UNCONFIRMED_SAVE_CODE])

/** The refusals whose line sends him to Refresh: once it has read the send status again, the card's receipts say what
 *  stands, and the line goes. */
const ANSWERED_BY_A_REFRESH = new Set(['send_in_progress', 'send_held', 'price_change_held'])

/** The refusals whose own cause still stands after them: the same press is refused again, or must not be made. */
const CAUSE_STANDS = new Set(['send_unknown', 'suggestion_past_cap', 'not_sendable', 'send_held', 'price_change_held', 'send_rolled_back'])

/** The send status line's place on the act row. ALWAYS MOUNTED, empty until a read fails, so it is decided before any
 *  failure (D313): a bar still loading draws it too. It also carries a mark-down check's result, under that result's
 *  classes. The demo has no send status, and no place for one. */
export function UnreadSlot({ children, className = 'send-unread' }: { readonly children?: ReactNode; readonly className?: string }) {
  return IS_DEMO ? null : (
    <div className={className} role="status">
      {children}
    </div>
  )
}

/** THIS SEND'S CAP (D7), and the choice to take listed copies down to it (D100). Empty is no cap. The choice starts
 *  unticked, and its line counts what would come off by the last read of what is live. */
export function SendCap({
  cap = '',
  onCap,
  takeDown = false,
  onTakeDown,
  over,
  disabled = false,
}: {
  readonly cap?: string
  readonly onCap?: (next: string) => void
  readonly takeDown?: boolean
  readonly onTakeDown?: (next: boolean) => void
  /** `cards` come down to the cap, `held` come off whole, `later` wait for a later send. */
  readonly over?: { readonly copies: number; readonly cards: number; readonly held: number; readonly later: number }
  readonly disabled?: boolean
}) {
  return (
    <div className="send-cap">
      <label className="send-cap-field">
        At most
        <input
          name="bn-input"
          className="bn-input send-cap-input"
          type="text"
          inputMode="numeric"
          aria-label="At most this many of each card live"
          placeholder="no cap"
          value={cap}
          disabled={disabled}
          onChange={(event) => {
            const text = event.currentTarget.value
            if (/^([1-9]\d{0,2})?$/.test(text)) onCap?.(text)
          }}
        />
        of each
      </label>
      {cap === '' || over === undefined ? null : (
        <>
          <label className="bn-check">
            <input type="checkbox" checked={takeDown} disabled={disabled} onChange={(event) => onTakeDown?.(event.currentTarget.checked)} />
            <span>Also take listed copies down to {cap}</span>
          </label>
          <span className="send-why">
            {[
              over.cards > 0 ? `${count(over.copies, 'copy', 'copies')} of ${count(over.cards, 'card', 'cards')} ${takeDown ? 'come' : 'would come'} off TCGplayer.` : null,
              over.held > 0 ? `${count(over.held, 'held card', 'held cards')} above ${cap} ${over.held === 1 ? 'comes' : 'come'} off whole.` : null,
              over.later > 0 ? `${count(over.later, 'card', 'cards')} with more than ${cap} listed ${over.later === 1 ? 'waits' : 'wait'} for a later send.` : null,
              over.cards + over.held + over.later === 0 ? `No card has more than ${cap} listed.` : null,
            ]
              .filter((line) => line !== null)
              .join(' ')}
          </span>
        </>
      )}
    </div>
  )
}

/** THE SHARED CELL OF THE PRESS'S TWO RESTING LABELS, so a take-off that becomes owed or is sent
 *  moves no door beside the press (D313). The longest take-off words are held out of sight. */
export function RestingLabel({ takeOff = 0 }: { readonly takeOff?: number }) {
  const off = takeOff > 0
  return (
    <span className="send-toggle">
      <span aria-hidden={off ? 'true' : undefined} data-hidden={off ? 'true' : undefined}>
        Send to TCGplayer
      </span>
      <span aria-hidden="true" data-hidden="true">
        Take 88 Copies Off
      </span>
      {off ? (
        <span>
          {'Take '}
          {whole(count(takeOff, 'Copy', 'Copies'))}
          {' Off'}
        </span>
      ) : null}
    </span>
  )
}

/** What one press carried, taken at the press, for the words of its refusal. */
export type Carried = { readonly copies: number; readonly prices: number; readonly takeOff: number; readonly download: boolean }

/** A press's refusal or failure, as the card says it. */
type PressFailure = Failure & { readonly noAnswer?: boolean; readonly press?: Carried }

/** One press that is out: what it named, taken at the press, for its own answer or for the receipt that stands in for
 *  a lost one. `alone` is a press of the left-out prices alone. */
type PressOut = {
  readonly id: string
  readonly asked: AskedByHand
  readonly download: boolean
  /** The file press asked for two files, split at the floor. */
  readonly split: boolean
  readonly alone: boolean
  readonly prices: readonly PriceChange[]
  readonly moves: readonly LiveMove[]
  /** The screen's note of price changes with no file, as bound at the press: to the batches picked then. */
  readonly onNoFile: (cards: readonly NoFileCard[]) => void
}
/** The one press that is out and not settled. `lost` is null while its answer is still awaited, and set once that
 *  answer is lost: `after` is the read mark `pressOutcome` waits past. `refused` is an answered refusal that no card has
 *  said yet. */
type Unsettled = PressOut & {
  readonly lost: { readonly after: number; readonly failure: PressFailure } | null
  readonly refused?: PressFailure
}

/** THE SCREEN HOLDS IT, beside the numbers the press carried: the card is not drawn on every view of that screen, and a
 *  press must stay unsettled for as long as those numbers last. */
export function useUnsettledPress() {
  return useState<Unsettled | null>(null)
}

const copiesOf = (n: number): string => count(n, 'copy', 'copies')

/** The title of a refused press that held no copy to send, or null where today's words stand. `ours` is a
 *  `send_unknown` that Banchi's own record caused, so TCGplayer is not named for it. */
function noCopyTitle(code: string, press: Carried, ours: boolean): string | null {
  if (press.copies > 0 || (press.prices === 0 && press.takeOff === 0)) return null
  const again = press.download ? 'nothing was written' : 'nothing was sent again'
  const one = press.prices === 1
  /* NEVER REACHED IS NOT TURNED AWAY: these say Banchi could not reach it, then what still stands. */
  const unreached = code === 'tcg_unreachable'
  const turnedAway = code.startsWith('tcg_') && code !== 'tcg_session_expired' && !unreached
  if (press.prices === 0) {
    const forSale = `${copiesOf(press.takeOff)} ${press.takeOff === 1 ? 'is' : 'are'} still for sale.`
    if (unreached) return `Banchi could not reach TCGplayer, so ${forSale}`
    if (turnedAway) return `TCGplayer did not take anything off, so ${forSale}`
    if (code === 'send_unknown') return 'TCGplayer did not confirm this take-off. Do not send it again.'
    if (code === 'already_sent') return 'This take-off was already sent, so nothing was sent again.'
    /* NO COPY WAS PRESSED, so no word about copies being at TCGplayer. */
    if (code === 'nothing_to_send') return `Nothing was ${press.download ? 'written' : 'sent'}. There is nothing to take off.`
    /* NOR ABOUT A PRICE: this press names none. */
    if (code === 'prices_stale') return `Old catalog prices could not be refreshed, so nothing was ${press.download ? 'written' : 'sent'}. ${forSale}`
    /* NOR ABOUT SOME OF SEVERAL CARDS: he picked none. */
    if (code === 'send_held') return `The take-off waits on a send TCGplayer has not confirmed, so nothing was ${press.download ? 'written' : 'sent'}.`
    if (code === 'price_change_held') return `The take-off waits on a price change TCGplayer has not confirmed, so nothing was ${press.download ? 'written' : 'sent'}.`
    return null
  }
  if (press.takeOff > 0) {
    if (unreached) return 'Banchi could not reach TCGplayer. The held cards are still for sale, and the old prices stand.'
    if (turnedAway) return 'TCGplayer did not take the send. The held cards are still for sale, and the old prices stand.'
    if (code === 'send_unknown') return `${ours ? 'Banchi could not record' : 'TCGplayer did not confirm'} this send. Do not send it again.`
    if (code === 'already_sent') return `These changes were already sent, so ${again}.`
    return null
  }
  if (unreached) return `Banchi could not reach TCGplayer, so it still shows the old ${one ? 'price' : 'prices'}.`
  if (turnedAway) return `TCGplayer did not take the ${one ? 'price change. It still shows the old price' : 'price changes. It still shows the old prices'}.`
  if (code === 'send_unknown') {
    const what = one ? 'this price change. Do not send it again' : 'these price changes. Do not send them again'
    return `${ours ? 'Banchi could not record' : 'TCGplayer did not confirm'} ${what}.`
  }
  if (code === 'already_sent') return `${one ? 'This price change was' : 'These price changes were'} already sent, so ${again}.`
  return null
}

/** Why a press was refused and, where the screen draws no press for it, what to do next, in owner words. A file
 *  write says "written" wherever a send says "sent". The server's own text sits behind "What the server said"
 *  (D196, D269). */
export function refusalTitle(code: string, data?: unknown, noAnswer = false, press?: Carried): string {
  /* A FILE WRITE IS NOT A SEND: its unknown answer says nothing went to TCGplayer. */
  if (press?.download && code !== UNCONFIRMED_SAVE_CODE && (noAnswer || code === 'send_unknown')) {
    return 'The store did not confirm the file. Nothing was sent to TCGplayer.'
  }
  /* AN EMPTY SEND'S TITLE STATES EVERY REASON IT HAD (R6-2), worded here from the figures the
     route sends, never from its sentence (D269): a card the guard trimmed is in the title. */
  const empty = (data as { empty?: EmptySend } | undefined)?.empty
  if ((code === 'needs_price' || code === 'under_cut_off' || code === 'nothing_to_send') && empty) return emptySendTitle(empty)
  if (press?.download && code === 'tcg_unreachable') return 'Banchi could not reach TCGplayer, so nothing was written.'
  /* `not_sent`: it failed before TCGplayer was asked. `silent`: Banchi's own record, not TCGplayer, could not say. */
  const said = data as { not_sent?: boolean; silent?: string } | undefined
  const ours = said?.silent === 'banchi'
  const noCopy = press === undefined ? null : noCopyTitle(code, press, ours)
  if (noCopy !== null) return noCopy
  const done = press?.download ? 'written' : 'sent'
  const nothing = `Nothing was ${done}.`
  const waitThen = 'Press Refresh after the wait to check what is live.'
  const left = (data as { left?: readonly { sku: string; name: string }[] } | undefined)?.left ?? []
  const named = left.length === 1 ? left[0]?.name || null : null
  /* The server's word that the refusal speaks of a take-off that already waits, not of copies to add. */
  const take = (data as { take?: boolean } | undefined)?.take === true
  switch (code) {
    case 'copies_in_file': {
      const at = (data as { file_at?: string | null } | undefined)?.file_at
      return `${nothing} ${take ? 'The take-off is' : 'Copies on this list are'} in ${at ? `the file written ${atClockTime(at)}` : 'a file written earlier'}.`
    }
    case 'not_live':
      return left.length > 1
        ? `${nothing} None of these ${left.length} cards is live at TCGplayer, so there is no price to change.`
        : `${nothing} ${named ?? 'The card'} is not live at TCGplayer, so its price cannot change.`
    case 'nothing_to_take_off':
      /* A HELD CARD BANCHI CANNOT TAKE OFF may still be for sale, and the notice beside names it. */
      if ((data as { down?: boolean } | undefined)?.down) {
        return `${nothing} TCGplayer shows nothing to take off: no held card for sale, and no card with more listed than your number.`
      }
      return (data as { unfiled?: boolean } | undefined)?.unfiled
        ? `${nothing} TCGplayer shows no held card for sale that Banchi can take off.`
        : `${nothing} TCGplayer shows no held card for sale, so there is nothing to take off.`
    case 'live_check_failed':
      return `Banchi could not read what is live at TCGplayer, so nothing was ${done}.`
    case 'needs_price':
      return `Every card on this list needs a price first, so nothing was ${done}.`
    case 'under_cut_off':
      return `Every priced card on this list is under the floor, and this send lists only the cards above it, so nothing was ${done}.`
    case 'nothing_to_send':
      /* A PRESS OF PRICES ALONE HOLDS NO COPY: its refusal lists the prices left out. */
      if (left.length > 0) return named === null ? `${nothing} TCGplayer already shows these prices.` : `${nothing} TCGplayer already shows that price for ${named}.`
      if (press !== undefined && press.copies === 0 && press.prices > 0) return `${nothing} There is no price change to send.`
      return 'Nothing to send. Every copy on this list is already at TCGplayer or held back.'
    case 'already_sent':
      return `${take ? 'This take-off was' : 'These copies were'} already sent, so nothing was ${press?.download ? 'written' : 'sent again'}.`
    case 'send_in_progress':
      return `A send to TCGplayer is already running, so nothing was ${press?.download ? 'written' : 'sent again'}. Press Refresh to see when it ends.`
    case 'send_held':
      return take
        ? `The take-off waits on a send TCGplayer has not confirmed, so nothing was ${done}.`
        : `Some of these cards wait on a send TCGplayer has not confirmed, so nothing was ${done}. ${waitThen}`
    case 'price_change_held':
      return `Some of these cards wait on a price change TCGplayer has not confirmed, so nothing was ${done}. ${waitThen}`
    case 'send_file_ahead':
      return `A card in this send sold while it was made, so nothing was ${done}. Try again.`
    case 'send_unknown':
      return `${ours ? 'Banchi could not record' : 'TCGplayer did not confirm'} this send. Do not send these copies again.`
    case 'send_rolled_back':
      return 'TCGplayer turned the send away, and Banchi rolled the upload back. Check the Staged list before you send again.'
    case 'price_refused':
      return `A price change on this list is not the one to send, so nothing was ${done}.`
    case 'prices_stale':
      return `These prices are from an earlier day and could not be refreshed, so nothing was ${done}.`
    case 'readings_stale':
      /* TRUE FOR A TYPED PRICE AS FOR A KEPT SUGGESTION: the refusal stops either. */
      return `The market prices behind some cards on this list are from an earlier day, so nothing was ${done}.`
    case 'corpus_moved':
      return `The file with your typed prices changed since this screen read it, so nothing was ${done}.`
    case 'suggestion_changed':
      return `A suggested price changed since you loaded this list, so nothing was ${done}. Read the prices again.`
    case 'suggestion_unticked': {
      const told = data as { changed?: readonly string[]; no_tick?: readonly string[] } | undefined
      /* "Taken off" only where that is so for every row refused: a row under `no_tick` may never have been touched. */
      if ((told?.no_tick?.length ?? 0) === 0) return `A tick on this list was taken off since you loaded it, so nothing was ${done}. Read the prices again.`
      return told?.changed?.length === 1
        ? `Banchi holds no tick for a card on this list at the prices its row shows now, so nothing was ${done}. Read the prices again and tick it.`
        : `Banchi holds no tick for some cards on this list at the prices their rows show now, so nothing was ${done}. Read the prices again and tick them.`
    }
    case 'suggestion_past_cap':
      /* TRUE FOR A TYPED PRICE AS FOR A KEPT SUGGESTION: a press of price changes alone checks both. */
      return `A price on this list moves further from TCGplayer than your limit allows, so nothing was ${done}.`
    case 'cap_invalid':
      return `The number of each card to keep live could not be read, so nothing was ${done}. Type a whole number, then try again.`
    case 'quantities_invalid':
      return `A quantity on this list could not be read, so nothing was ${done}. Check the copies you typed, then try again.`
    case 'take_back_not_yet':
      return 'Not yet. Banchi checks TCGplayer first.'
    case 'take_back_held':
      return 'These copies are held. Press Refresh to check what is live, or sync orders.'
    case 'already_taken_back':
      return 'These copies are already back.'
    case 'partly_taken_back':
      return 'Some of these copies are already back.'
    case 'write_refused':
      return press?.download ? 'The file was not written. Try again.' : 'The file could not be written, so nothing was sent. Try again.'
    case 'join_first':
      return `${nothing} A batch has to be joined again first.`
    case PRICES_LOST_CODE:
      return PRICES_LOST_LINE
    case 'runs_required':
      /* WITH NO COPY AND NO PRICE, ONLY A TAKE-OFF NEEDS NO RUN: it is already off, so no card was left to pick. */
      if (press !== undefined && press.copies === 0 && press.prices === 0) return `${nothing} There is nothing to ${press.takeOff > 0 ? 'take off' : 'send'}.`
      return `No cards are picked, so nothing was ${done}.`
    case 'too_many_runs':
      return `Too many batches for one send, so nothing was ${done}. Pick fewer batches, then try again.`
    case 'confirm_required':
      return `Banchi needs your confirmation first, so nothing was ${done}.`
    case 'prices_invalid':
    case 'moves_invalid':
      return `A price on this list could not be read, so nothing was ${done}. Reload the list, then try again.`
    case 'run_name_invalid':
    case 'no_such_run':
      return `A batch on this list is missing or its name is not valid, so nothing was ${done}. Reload the list.`
    case 'step_timed_out':
      return said?.not_sent
        ? `Banchi took too long, so nothing was ${done}. Try again.`
        : 'Banchi took too long on this send, so it may not have finished. Check what is live before you send again.'
    case 'banchi_missing':
      return `Banchi's own tools are missing on this Mac, so nothing was ${done}. Set Banchi up again on the Mac, then try again.`
    case 'claim_unreadable':
      return `A saved send cannot be read, so nothing was ${done}. Press Release This Record below, then try again.`
    case 'send_busy':
    case 'not_sendable':
    case 'write_split':
      return `Banchi could not ${press?.download ? 'write this file' : 'make this send'}, so nothing was ${done}. Try again.`
    case UNCONFIRMED_SAVE_CODE:
      return unconfirmedLine(unconfirmedPriceSaveAtSend())
    case 'answers_not_saved':
      return `Your prices could not be saved, so nothing was ${done}.`
    case 'pricing_not_written':
    case 'pricing_unreadable':
      return `A batch on this list has no prices file that can be read, so nothing was ${done}. Match that batch again, then ${press?.download ? 'write the file' : 'send'}.`
    default:
      /* The tcg_* codes come from the far side; any other unknown code does not blame it. */
      if (!code.startsWith('tcg_') && (said?.not_sent || code === 'server_busy')) {
        return code === 'store_busy' || code === 'server_busy'
          ? `Banchi was busy, so nothing was ${done}. Try again in a moment.`
          : `Banchi could not finish this, so nothing was ${done}. Try again.`
      }
      if (press?.download && !code.startsWith('tcg_')) return 'The file was not written. Try again.'
      return code.startsWith('tcg_')
        ? 'TCGplayer did not take the send. Nothing is live, and the copies are back on the list.'
        : noAnswer
          ? /* A 5xx or a lost connection may still have sent: the title does not say it did not. */
            'The store did not confirm this send. Press Refresh to see what is live before you send again.'
          : 'This send did not go through. Check what is live before you send again.'
  }
}

/** A send stopped because cards changed after their batch was joined. It names them and the batch, and offers the
 *  join, which is free and safe to press twice. The join puts each card named in Review, so a send then leaves it
 *  out, save a card that lost its listing to a claim, which the join matches again (`rematch`). A card
 *  whose listing a claim took off waits in Review before the join, and can be answered there. A join
 *  that works changes what is ready to send, so the plan is read again (`onJoined`), and the notice says what the
 *  next send does with each named card (`server/pipeline_routes.py` `_next_send_of`). A join the server turns
 *  down is finished on the batch itself.
 *
 *  A send of several batches goes on without such a card (`sentWithout`), so its receipt offers the same press for
 *  each batch and says only that the cards were not sent. A batch is named by its date, and by its time too
 *  (`timed`) where another listed batch has the same date.
 *
 *  Open Review opens on the first named card that waits there (`app/src/ReviewQueue.tsx` `placeInHash`). */
function JoinFirst({
  join,
  code,
  detail,
  busy,
  onJoined,
  sentWithout = false,
  timed = false,
  download = false,
}: {
  readonly join: JoinOwed
  readonly code?: string
  readonly detail?: string
  readonly busy: boolean
  readonly onJoined: () => void
  readonly sentWithout?: boolean
  readonly timed?: boolean
  /** The refused press was a file write: nothing was "written", and the next step is the file, never Send. */
  readonly download?: boolean
}) {
  const [state, setState] = useState<'offer' | 'joining' | 'joined' | 'refused' | 'unanswered'>('offer')
  /* What the last join said. It takes the send refusal's place behind the disclosure. */
  const [said, setSaid] = useState<{ readonly code?: string; readonly detail?: string; readonly sentence?: string | null }>({})
  /* What the next send does with each named card, off the last join's answer. Null where it did not say. */
  const [next, setNext] = useState<Pick<RunStepResult, 'matched' | 'kept_off' | 'unpriced' | 'unticked' | 'listed' | 'held'> | null>(null)
  const press = async () => {
    setState('joining')
    try {
      const result = await afterWrite(() => runStep(join.run, 'join', { cards: join.keys }))
      /* The whole of what the join printed: a refusal's cause stands above its closing line. */
      setSaid({ detail: result.console?.trim(), sentence: result.sentence })
      setNext(result.matched === undefined ? null : result)
      /* A `sentence` beside `ok` is a join that recorded nothing, so the batch is not said to be joined. */
      setState(result.ok && !result.sentence ? 'joined' : 'refused')
      if (result.ok) onJoined()
    } catch (err) {
      const failure = describeFailure(err)
      setSaid({ code: failure.code, detail: failure.message })
      setState(gotNoAnswer(err) ? 'unanswered' : 'refused')
    }
  }
  const cards = `${join.places.join('; ')}${join.more > 0 ? `; and ${join.more} more` : ''}`
  /* The date, not "2 hours ago": the sentences put "again" after it. */
  const batch =
    join.created_at === null
      ? 'the batch'
      : `the batch from ${absoluteDate(join.created_at)}${timed ? ` at ${clockTime(join.created_at)}` : ''}`
  const several = join.places.length + join.more > 1
  const them = several ? 'them' : 'it'
  const waits = `${cards} ${several ? 'wait' : 'waits'} in Review. Answer ${them} there, or join ${batch} again`
  /* A join matches a card that lost its listing to a claim (`rematch`), so it does not say Review holds it. */
  const rematch = join.rematch === true
  const out = download ? 'file' : 'send'
  const keys = next === null ? [] : (join.keys ?? [])
  const among = (some: readonly string[] | undefined) => keys.filter((key) => some?.includes(key))
  /* A card in none of the answer's lists waits in Review. */
  const left = keys.filter(
    (key) => ![next?.matched, next?.kept_off, next?.unpriced, next?.unticked, next?.listed, next?.held].some((some) => some?.includes(key)),
  )
  const groups: readonly (readonly [readonly string[], string, string])[] = (
    [
      [among(next?.matched), `has a listing now and goes in the next ${out}`, `have a listing now and go in the next ${out}`],
      [among(next?.kept_off), 'has a listing, and you keep it off TCGplayer', 'have a listing, and you keep them off TCGplayer'],
      [among(next?.unpriced), 'has a listing now and waits for a price', 'have a listing now and wait for a price'],
      /* Pricing's own words for such a row. */
      [
        among(next?.unticked),
        'has a listing now, and nothing goes out for it until you tick it or type a price',
        'have a listing now, and nothing goes out for them until you tick them or type a price',
      ],
      [among(next?.listed), 'has a listing now', 'have a listing now'],
      /* A listed card held for its read has no question in Review until a send leaves it out. */
      [
        among(next?.held),
        `has a listing, but the name read from its photo does not match it, so a ${out} leaves it out and puts it in Review`,
        `have listings, but the names read from their photos do not match them, so a ${out} leaves them out and puts them in Review`,
      ],
      [left, `waits in Review, and a ${out} leaves it out`, `wait in Review, and a ${out} leaves them out`],
    ] as const
  ).filter(([some]) => some.length > 0)
  /* `places` names the first few cards, in the order of `keys`: the rest are a count, "other" only after a named one. */
  const placesOf = (some: readonly string[]) => some.flatMap((key) => join.places[keys.indexOf(key)] ?? [])
  const told = groups.map(([some, one, many], at) => {
    const placed = placesOf(some)
    const rest = some.length - placed.length
    const other = groups.slice(0, at).some(([before]) => placesOf(before).length > 0) ? 'other ' : ''
    const who =
      placed.length === 0
        ? `${rest} ${other}${rest === 1 ? 'card' : 'cards'}`
        : `${placed.join('; ')}${rest > 0 ? `; and ${rest} more` : ''}`
    return ` ${who} ${some.length > 1 ? many : one}.`
  })
  const joined =
    keys.length > 0
      ? `Joined ${batch} again.${told.join('')} ${download ? 'Write the File.' : 'Press Send.'}`
      : rematch
        ? `Joined ${batch} again for ${cards}. ${download ? 'Write the File.' : 'Press Send.'} A card that has no listing yet waits in Review.`
        : `Joined ${batch} again. ${cards} now ${several ? 'wait' : 'waits'} in Review, and a ${out} leaves ${them} out. Answer ${them} there, or ${download ? 'write the file' : 'press Send'}.`
  const done = download ? 'written' : 'sent'
  const offer = sentWithout
    ? /* No send is promised: a join can put a card in Review, where a person has to answer first. */
      `Not sent: ${cards}${join.created_at === null ? '' : ` of ${batch}`}. Join the batch again; what then waits in Review needs your answer first.`
    : join.waiting === true
      ? `Nothing was ${done}. ${waits}${rematch ? '' : ` so a ${out} leaves ${them} out`}.`
      : `Nothing was ${done}. Join ${batch} again for ${cards}.${rematch ? '' : ` The join puts ${them} in Review.`}`
  const title =
    state === 'joined'
      ? joined
      : state === 'refused'
        ? sentWithout
          ? `Banchi could not join ${batch} for ${cards}, so ${several ? 'they are' : 'it is'} still not sent.`
          : `Nothing was ${done}, and Banchi could not join ${batch} for ${cards}.`
        : state === 'unanswered'
          ? `Banchi got no answer to the join of ${batch}. Press Join Again for ${cards}.`
          : offer
  const shown = state === 'offer' || state === 'joining' ? { code, detail } : state === 'joined' ? {} : said
  /* The card the notice says waits in Review. Where the answer named none, the first card asked about. */
  const asked = keys.length > 0 ? left[0] : join.keys?.[0]
  return (
    <Notice
      tone={state === 'joined' ? 'ok' : 'warn'}
      compact
      className={sentWithout ? 'send-not-sent' : 'send-failure'}
      code={shown.code}
      detail={
        shown.detail === undefined ? undefined : (
          <div className="send-said-lines">
            {shown.detail.split('\n').map((line, at) => (
              <div key={at}>{line}</div>
            ))}
          </div>
        )
      }
      title={title}
      action={
        state === 'joined' ? (
          /* No press where every named card got a listing: none of them is in Review. */
          keys.length > 0 && left.length === 0 ? undefined : (
            <a className="bn-btn bn-btn-sm" href={asked === undefined ? '#/review' : `#/review?position=${encodeURIComponent(asked)}`}>
              Open Review
            </a>
          )
        ) : state === 'refused' ? (
          <a className="bn-btn bn-btn-sm" href={`#/runs?run=${encodeURIComponent(join.run)}`}>
            Open the Batch
          </a>
        ) : (
          <Button size="sm" icon="refresh" busy={state === 'joining'} disabled={busy || state === 'joining'} onClick={() => void press()}>
            Join Again
          </Button>
        )
      }
    >
      {/* The join's own sentence says why it was refused or not recorded, in plain view. */}
      {state === 'refused' ? said.sentence : null}
    </Notice>
  )
}

/* ---------------------------------------------------------------- the take-offs still owed
 *
 * A master-set pull that left TCGplayer listing the copy, and was not taken off at the pull or
 * failed, waits here (`docs/specs/master-set.md`, section 5). One entry per SKU. It leaves the
 * list once it is sent and settled, the listing matches, or the retirement is undone. */

/** The owed list, read once with the bar's first read (the bar grows under the person's eyes if
 *  it lands later), and again when a send or a live check ends. A read that failed is not "nothing
 *  owed": it is `failure`, and the card says it could not read. */
export type OwedTakeOffs = {
  readonly owed: readonly OwedTakeOff[]
  /** The held cards still for sale, which the next send takes off (D100). The same read. */
  readonly held: readonly HeldTakeOff[]
  /** The held cards still for sale that no send can take off: Banchi files no list for their game. The same read. */
  readonly unfiled: readonly HeldTakeOff[]
  /** The SKUs with a take-off still waiting: one waits per SKU, so no send takes more off them yet. */
  readonly outstanding: readonly string[]
  readonly loading: boolean
  readonly failure: Failure | null
  readonly reload: () => void
  /** The last read that landed. A new object for each one, so a read that changed nothing is still seen; `own` is the read a take-off press started. */
  readonly lastRead: OwedRead
  /** A press calls this as its write ends, so the owed read its `afterWrite` starts next is marked `own`. */
  readonly markPressRead: () => void
}

type OwedRead = { readonly own: boolean }
const NO_READ: OwedRead = { own: false }

export function useOwedTakeOffs(): OwedTakeOffs {
  const [owed, setOwed] = useState<readonly OwedTakeOff[]>([])
  const [held, setHeld] = useState<readonly HeldTakeOff[]>([])
  const [unfiled, setUnfiled] = useState<readonly HeldTakeOff[]>([])
  const [outstanding, setOutstanding] = useState<readonly string[]>([])
  const [loading, setLoading] = useState(true)
  const [failure, setFailure] = useState<Failure | null>(null)
  const [reads, setReads] = useState(0)
  const [lastRead, setLastRead] = useState<OwedRead>(NO_READ)
  const pressMarked = useRef(false)
  const markPressRead = useCallback(() => {
    pressMarked.current = true
  }, [])
  useEffect(() => {
    let live = true
    getOwedTakeOffs()
      .then((answer) => {
        if (!live) return
        setOwed(answer.owed)
        setHeld(answer.held_take_offs ?? [])
        setUnfiled(answer.held_unfiled ?? [])
        setOutstanding(answer.outstanding ?? [])
        setFailure(null)
        setLastRead({ own: false })
      })
      .catch((err: unknown) => {
        if (live) setFailure(describeFailure(err))
      })
      .finally(() => {
        if (live) setLoading(false)
      })
    return () => {
      live = false
    }
  }, [reads])
  const reload = useCallback(() => setReads((n) => n + 1), [])
  /* A WRITE'S RE-READ (`afterWrite`, D73): a send, whatever it came to, may have settled a take-off, so the list is read again.
     So does Refresh Now: a sign-in renewed outside this page is no save it knows of, and this read brings a stopped press back. */
  useRereadOnWrite(async (kind) => {
    if (kind !== 'send' && kind !== 'refresh' && kind !== 'other') return
    /* THE PRESS'S OWN RE-READ KEEPS ITS ANSWER (D313): the first read after a press's write is the one that press started; any other clears the answers of the entries it lists. */
    const own = pressMarked.current
    pressMarked.current = false
    try {
      const answer = await getOwedTakeOffs()
      /* THE HELD LIST STANDS WHEN NOTHING DIFFERS: a new array would draw the line again for nothing. */
      setOwed((held) => (JSON.stringify(held) === JSON.stringify(answer.owed) ? held : answer.owed))
      const next = answer.held_take_offs ?? []
      setHeld((shown) => (JSON.stringify(shown) === JSON.stringify(next) ? shown : next))
      const apart = answer.held_unfiled ?? []
      setUnfiled((shown) => (JSON.stringify(shown) === JSON.stringify(apart) ? shown : apart))
      const waiting = answer.outstanding ?? []
      setOutstanding((shown) => (JSON.stringify(shown) === JSON.stringify(waiting) ? shown : waiting))
      setFailure(null)
      setLastRead({ own })
    } catch (err) {
      setFailure(describeFailure(err))
    }
  })
  return { owed, held, unfiled, outstanding, loading, failure, reload, lastRead, markPressRead }
}

const ownedCopies = (entry: OwedTakeOff): number => Math.max(1, entry.excess)
const entryKey = (entry: OwedTakeOff): string => entry.sku ?? `${entry.box}/${entry.index}`
const NOTICE_TONE: Record<TakeOffView, 'warn' | 'ok' | 'danger' | 'info'> = {
  offer: 'warn',
  sent: 'ok',
  failed: 'danger',
  matches: 'ok',
  onway: 'info',
  nosession: 'warn',
  unconfirmed: 'warn',
}

/** Every state of one sentence or press in one grid cell, only the current one visible, so the
 *  line keeps the box of its tallest state from the first paint (D313). */
function OwedCell({ current, states }: { readonly current: string; readonly states: Readonly<Record<string, ReactNode>> }) {
  return (
    <div className="send-owed-cell">
      {Object.entries(states).map(([key, node]) => (
        <span key={key} className="send-owed-state" data-off={key === current ? undefined : 'true'} aria-hidden={key === current ? undefined : true}>
          {node}
        </span>
      ))}
    </div>
  )
}

/** AN ANSWER THAT SURVIVES THE ENTRY'S LEAVING THE OWED LIST. `sent` (accepted) and `matches` (the server read the listing and sent nothing) are
 *  true whatever the re-read says. So is `unconfirmed` (no answer, or a 5xx that may have committed): a take-off the server holds leaves the list, and
 *  a line that went with it would answer the press with nothing. `failed` (a refusal), `nosession` (a refusal) and `onway` (a refusal that the take-off is
 *  already outstanding; the re-read dropping it is the check the line promised) are claims about an owed entry, so they go with it. */
const keptAnswer = (answer: TakeOffOutcome | undefined): boolean => answer?.view === 'sent' || answer?.view === 'matches' || answer?.view === 'unconfirmed'

/** THE LIST THE LINE DRAWS AFTER A RE-READ: the read's entries, with the entries it no longer lists that hold a kept answer, each in the place it had. */
function keepAnswered(
  held: readonly OwedTakeOff[],
  read: readonly OwedTakeOff[],
  answers: Readonly<Record<string, TakeOffOutcome>>,
): readonly OwedTakeOff[] {
  const listed = new Map(read.map((entry) => [entryKey(entry), entry]))
  const kept = held.flatMap((entry) => {
    const now = listed.get(entryKey(entry))
    if (now !== undefined) return [now]
    return keptAnswer(answers[entryKey(entry)]) ? [entry] : []
  })
  const placed = new Set(kept.map(entryKey))
  return [...kept, ...read.filter((entry) => !placed.has(entryKey(entry)))]
}

function OwedTakeOffsLine({
  owed,
  lastRead,
  markPressRead,
  taking,
  locked,
  setTaking,
  signIn,
  answersHere,
  onSignInStop,
}: {
  readonly owed: readonly OwedTakeOff[]
  readonly lastRead: OwedRead
  readonly markPressRead: () => void
  /** The entry key being pressed, or null. One press runs at a time. */
  readonly taking: string | null
  /** A send or a download is running, so no take-off press is offered. */
  readonly locked: boolean
  readonly setTaking: (key: string | null) => void
  /** The card's sign-in press, drawn on a line that waits for the sign-in. */
  readonly signIn: SignIn
  /** The card draws no other sign-in notice, so this line draws what its own press answers. */
  readonly answersHere: boolean
  /** A take-off press was stopped by the sign-in. */
  readonly onSignInStop: () => void
}) {
  const [answers, setAnswers] = useState<Readonly<Record<string, TakeOffOutcome>>>({})
  const [open, setOpen] = useState(false)
  /* AN ANSWER STANDS UNTIL THE NEXT VISIT (D313): a re-read of the owed list never takes an answered entry from under the person. An entry
     the re-read no longer lists stays here, in its place, while it holds a kept answer (`keptAnswer`); any other leaves with the list. */
  const [shown, setShown] = useState(owed)
  const floating = useFloatingList<HTMLUListElement>(open && shown.length > 1, setOpen)
  const [seen, setSeen] = useState(owed)
  if (seen !== owed) {
    setSeen(owed)
    setShown(keepAnswered(shown, owed, answers))
  }
  /* A READ THAT IS NOT THE PRESS'S OWN CLEARS THE ANSWERS OF THE ENTRIES IT LISTS: it is the store as it is now. An entry it drops keeps its kept
     answer. So does a sign-in refusal that a save on this page answered: the read says nothing of the sign-in, and Undo says the refusal again. */
  const [handled, setHandled] = useState(lastRead)
  if (handled !== lastRead) {
    setHandled(lastRead)
    if (!lastRead.own) {
      const listed = new Set(owed.map(entryKey))
      setAnswers((held) =>
        Object.fromEntries(
          Object.entries(held).filter(
            ([key, answer]) => !listed.has(key) || (answer.view === 'nosession' && answer.failure !== null && pageSavedSince(answer.failure)),
          ),
        ),
      )
    }
  }

  const savedSince = useSavedSince()
  /* A PRESS THE SIGN-IN STOPPED IS DRAWN ONLY WHILE NO SAVE STANDS AFTER IT. */
  const viewOfEntry = (entry: OwedTakeOff): TakeOffView => {
    const answer = answers[entryKey(entry)]
    if (answer === undefined || (answer.view === 'nosession' && answer.failure !== null && savedSince(answer.failure))) return viewOf(entry.state)
    return answer.view
  }
  const off = taking !== null || locked
  /* A LINE THAT WAITED ON THE SIGN-IN KEEPS WHAT ITS PRESS ANSWERED. The press reads the list again, so an entry
     may draw its take-off press while a refusal still offers the profiles, or a save still warns. */
  const [waited, setWaited] = useState(false)
  const waits = shown.some((entry) => viewOfEntry(entry) === 'nosession')
  if (!waited && waits) setWaited(true)
  useSaysSignIn(waits)
  /* AN ENTRY THE LIST NO LONGER HOLDS TAKES NO SECOND PRESS. */
  const stillOwed = new Set(owed.map(entryKey))

  const pressOne = async (entry: OwedTakeOff) => {
    /* A receipt of an earlier save is not an answer to what this press meets. */
    if (answersHere) signIn.reset()
    setTaking(entryKey(entry))
    /* THE OWED LIST IS READ AGAIN WHATEVER THE PRESS CAME TO (`afterWrite`, D73): `pressTakeOff` turns a refusal or a 5xx into an outcome, and a take-off that got no answer may still have gone. */
    const outcome = await afterWrite(async () => {
      try {
        return await pressTakeOff(cardAim(entry))
      } finally {
        markPressRead()
      }
    }, 'send')
    setAnswers((held) => ({ ...held, [entryKey(entry)]: outcome }))
    if (outcome.view === 'nosession') onSignInStop()
    setTaking(null)
    /* A TAKE-OFF IS A SEND: the status now holds its receipt, and its check gets its timer. */
    void refreshLive()
  }
  const press = (entry: OwedTakeOff, label: string, again = false) => (
    <Button size="sm" icon={again ? 'refresh' : undefined} busy={taking === entryKey(entry)} disabled={off} onClick={() => void pressOne(entry)}>
      {label}
    </Button>
  )
  const said = (
    <span className="bn-sr" role="status">
      {taking === null ? '' : 'Taking it off TCGplayer…'}
    </span>
  )

  /* A line that waits for the sign-in carries the press, and what the press answers is drawn under it. */
  const signInPress = (
    <span className="send-owed-press">
      <SignInPress signIn={signIn} />
    </span>
  )
  const signInAnswer = waited && answersHere && signIn.phase.kind !== 'idle' ? <SignInNotice signIn={signIn} className="send-failure" /> : null

  if (shown.length === 0) return null
  if (shown.length === 1) {
    const entry = shown[0] as OwedTakeOff
    const view = viewOfEntry(entry)
    const answer = answers[entryKey(entry)]
    const name = <span data-typed>{entry.name || 'this card'}</span>
    const copies = ownedCopies(entry)
    const n = answer !== undefined && answer.taken > 0 ? answer.taken : copies
    const failure = view === 'failed' ? (answer?.failure ?? null) : null
    const detail = view === 'failed' ? failure?.message || entry.failure || undefined : undefined
    return (
      <>
      <Notice
        tone={NOTICE_TONE[view]}
        compact
        className={`send-standing send-owed${view === 'failed' ? ' bn-retry' : ''}`}
        code={failure?.code}
        detail={detail}
        title={
          <OwedCell
            current={view}
            states={{
              offer: <>TCGplayer still lists {count(copies, 'copy', 'copies')} of {name} from your master set.</>,
              sent: (
                <>
                  TCGplayer accepted: {count(n, 'copy', 'copies')} of {name} {n === 1 ? 'is' : 'are'} off.
                  {answer?.checkAfter ? ` Banchi checks again after ${clockTime(answer.checkAfter)}.` : ''}
                </>
              ),
              failed: <>TCGplayer did not take {name} off, so nothing went live. It stays on this list.</>,
              matches: <>TCGplayer already lists only the copies of {name} you hold. Nothing was sent.</>,
              onway: <>The take-off of {name} is on its way. This list drops it after the check.</>,
              nosession: (
                <>TCGplayer is not signed in, so {name} stays listed. Sign in to take it off.</>
              ),
              unconfirmed: <>TCGplayer did not confirm the take-off of {name}, so it may have gone.</>,
            }}
          />
        }
        action={
          <>
            <OwedCell
              current={view}
              states={{
                offer: <span className="send-owed-press">{press(entry, 'Take It Off TCGplayer')}</span>,
                failed: <span className="send-owed-press">{press(entry, 'Try Again', true)}</span>,
                ...(view === 'nosession' ? { nosession: signInPress } : {}),
                unconfirmed: stillOwed.has(entryKey(entry)) ? <span className="send-owed-press">{press(entry, 'Try Again', true)}</span> : null,
              }}
            />
            {said}
          </>
        }
      />
      {signInAnswer}
      </>
    )
  }

  /* SEVERAL: one line and a fold; each entry has its own press, and there is no press for all. Open, the list floats over the worklist
     (`.send-moves`), so the bar keeps its height. */
  /* THE TOTAL IS WHAT TCGPLAYER STILL LISTS: an entry that was taken off, or already matched, leaves it. */
  const dropped = (entry: OwedTakeOff): boolean => viewOfEntry(entry) === 'unconfirmed' && !stillOwed.has(entryKey(entry))
  const left = shown.reduce((sum, entry) => (['matches', 'sent'].includes(viewOfEntry(entry)) || dropped(entry) ? sum : sum + ownedCopies(entry)), 0)
  const unsure = shown.reduce((sum, entry) => (dropped(entry) ? sum + ownedCopies(entry) : sum), 0)
  const accepted = shown.reduce((sum, entry) => {
    const answer = answers[entryKey(entry)]
    return answer?.view === 'sent' ? sum + (answer.taken > 0 ? answer.taken : ownedCopies(entry)) : sum
  }, 0)
  const saidAccepted = accepted > 0 ? `TCGplayer accepted: ${count(accepted, 'copy', 'copies')} ${accepted === 1 ? 'is' : 'are'} off.` : ''
  const saidUnsure =
    unsure > 0 ? `TCGplayer did not confirm the take-off of ${count(unsure, 'copy', 'copies')}, so ${unsure === 1 ? 'it' : 'they'} may have gone.` : ''
  /* ONE ENTRY STOPPED BY THE SIGN-IN STOPS THEM ALL, so the head says so and draws the press. */
  const mode = left === 0 ? 'done' : shown.some((entry) => viewOfEntry(entry) === 'nosession') ? 'nosession' : 'several'
  /* While the line waits for the sign-in, no row offers its press, as that press stops the same way. */
  const waitsSignIn = mode === 'nosession'
  const needsPill = (
    <Pill size="sm" tone="warn">
      Needs sign-in
    </Pill>
  )
  const cards = count(shown.length, 'Card')
  return (
    <>
    <Notice
      tone={left === 0 && unsure === 0 ? 'ok' : 'warn'}
      compact
      className="send-standing send-owed send-moves"
      title={
        <OwedCell
          current={mode}
          states={{
            several: [`TCGplayer still lists ${count(left, 'copy', 'copies')} from your master set.`, saidAccepted, saidUnsure].filter(Boolean).join(' '),
            /* What a press answered joins this sentence only while it is shown: a hidden state that grew on a press would grow the bar. */
            nosession: [
              `TCGplayer is not signed in, so ${left === 1 ? '1 copy stays' : `these ${count(left, 'copy', 'copies')} stay`} listed. Sign in to take ${left === 1 ? 'it' : 'them'} off.`,
              ...(mode === 'nosession' ? [saidAccepted, saidUnsure] : []),
            ]
              .filter(Boolean)
              .join(' '),
            done: [saidAccepted, saidUnsure].filter(Boolean).join(' ') || 'TCGplayer already lists only what you hold. Nothing was sent.',
          }}
        />
      }
      action={
        <>
          <Button ref={floating.press} variant="quiet" size="sm" icon={open ? 'chevronUp' : 'chevronDown'} onClick={() => setOpen((on) => !on)} aria-expanded={open} words="word-only-control">
            {/* THE LABEL HOLDS THE WIDER OF ITS TWO STATES, as the price list's does. */}
            <span className="send-toggle">
              <span aria-hidden={open ? undefined : 'true'} data-hidden={open ? undefined : 'true'}>{`Hide ${cards}`}</span>
              <span aria-hidden={open ? 'true' : undefined} data-hidden={open ? 'true' : undefined}>{`Show ${cards}`}</span>
            </span>
          </Button>
          {waitsSignIn ? signInPress : null}
          {said}
        </>
      }
    >
      <ul ref={floating.list} className="send-names" hidden={!open}>
        {shown.map((entry) => {
          const view = viewOfEntry(entry)
          const answer = answers[entryKey(entry)]
          return (
            <li key={entryKey(entry)}>
              <span className="send-name">
                <span data-typed>{entry.name || entry.sku}</span>
                {entry.set_name === '' ? null : <span className="send-owed-set">{entry.set_name}</span>}
              </span>
              <span className="send-figure">{count(answer !== undefined && answer.taken > 0 ? answer.taken : ownedCopies(entry), 'copy', 'copies')}</span>
              {waitsSignIn && (view === 'offer' || view === 'failed' || view === 'nosession') ? needsPill : null}
              {!waitsSignIn && view === 'offer' ? press(entry, 'Take It Off') : null}
              {!waitsSignIn && view === 'failed' ? press(entry, 'Try Again', true) : null}
              {view === 'sent' ? <Pill tone="ok">Taken off</Pill> : null}
              {view === 'matches' ? <Pill tone="ok">Already matches</Pill> : null}
              {view === 'onway' ? <Pill>On its way</Pill> : null}
              {view === 'unconfirmed' ? (
                <>
                  <Pill tone="warn">Not confirmed</Pill>
                  {!waitsSignIn && stillOwed.has(entryKey(entry)) ? press(entry, 'Try Again', true) : null}
                </>
              ) : null}
              {view === 'failed' ? <ServerSaid detail={answer?.failure?.message || entry.failure} /> : null}
            </li>
          )
        })}
      </ul>
    </Notice>
    {signInAnswer}
    </>
  )
}

/** SEND THE REST: the cards this send left out, each named: those the store no longer has, by last-known name,
 *  and those whose batch has to be joined again, by place, with the press for each batch. A receipt that names no
 *  batch says the same with no press. */
function NotSent({
  gone = [],
  unjoined = [],
  batches = [],
  busy,
  onJoined,
}: {
  readonly gone?: readonly string[]
  readonly unjoined?: readonly string[]
  readonly batches?: readonly JoinOwed[]
  readonly busy: boolean
  readonly onJoined: () => void
}) {
  const days = batches.map((join) => absoluteDate(join.created_at))
  return (
    <>
      {gone.length === 0 ? null : <Notice tone="info" compact className="send-not-sent" title={goneSentence(gone)} />}
      {batches.map((join, at) => (
        <JoinFirst
          key={join.run}
          join={join}
          busy={busy}
          onJoined={onJoined}
          sentWithout
          timed={days.indexOf(days[at] ?? '') !== days.lastIndexOf(days[at] ?? '')}
        />
      ))}
      {unjoined.length === 0 || batches.length > 0 ? null : (
        <Notice
          tone="warn"
          compact
          className="send-not-sent"
          title={`Not sent: ${unjoined.join('; ')}. Join the batch again; what then waits in Review needs your answer first.`}
        />
      )}
    </>
  )
}

/** The fold's press under a notice that counts cards (`.send-moves`). */
function CardsToggle({ open, onToggle, total, listId, ref }: { readonly open: boolean; readonly onToggle: () => void; readonly total: number; readonly listId: string; readonly ref?: Ref<HTMLButtonElement> }) {
  const cards = count(total, 'Card')
  return (
    <Button ref={ref} variant="quiet" icon={open ? 'chevronUp' : 'chevronDown'} onClick={onToggle} aria-expanded={open} aria-controls={listId} words="word-only-control">
      {/* THE LABEL HOLDS THE WIDER OF ITS TWO STATES, as the price list's does. */}
      <span className="send-toggle">
        <span aria-hidden={open ? undefined : 'true'} data-hidden={open ? undefined : 'true'}>{`Hide ${cards}`}</span>
        <span aria-hidden={open ? 'true' : undefined} data-hidden={open ? 'true' : undefined}>{`Show ${cards}`}</span>
      </span>
    </Button>
  )
}

/** The cards the send held back because the photo's read disputes the listing, by listed name, and where to answer. One
 *  card is named in the sentence. More are counted there and named in the fold, one to a line, since a name may hold a
 *  comma and the send card must stay short. `copies` is what those names stand for, said where it is more than the
 *  names. */
function HeldForRead({ held, copies }: { readonly held?: readonly string[]; readonly copies?: number }) {
  const [open, setOpen] = useState(false)
  const listId = useId()
  const floating = useFloatingList<HTMLUListElement>(open && (held?.length ?? 0) > 1, setOpen)
  if (held === undefined || held.length === 0) return null
  const total = Math.max(copies ?? 0, held.length)
  const why =
    total === 1
      ? 'The name read from its photo does not match the listing. Answer it in Review.'
      : 'The name read from their photos does not match the listing. Answer them in Review.'
  if (held.length === 1) {
    return <Notice tone="warn" compact className="send-not-sent" title={`Not sent: ${held[0]}. ${why}`} />
  }
  const cards = count(held.length, 'card')
  return (
    <Notice
      tone="warn"
      compact
      className="send-not-sent send-moves"
      title={`Not sent: ${total > held.length ? `${count(total, 'copy', 'copies')} of ${cards}` : cards}. ${why}`}
      action={<CardsToggle ref={floating.press} open={open} onToggle={() => setOpen((on) => !on)} total={held.length} listId={listId} />}
    >
      <ul ref={floating.list} className="send-names" id={listId} hidden={!open}>
        {held.map((name) => (
          <li key={name}>
            <span className="send-name" data-typed>{name}</span>
          </li>
        ))}
      </ul>
    </Notice>
  )
}

/** KEPT SUGGESTIONS THE PRESS CHANGED, on one compact line: a price that moved a few cents since the person loaded the list
 *  (sent at the fresh one), and a suggestion left out because it changed further or is gone, its tick was taken off
 *  (`why: 'unticked'`), or the store holds no tick for it at this price (`why: 'no_tick'`). The sentence counts and the fold
 *  names (`PricesList`'s fold: `.send-moves`, `.send-toggle`, `ul.send-names`), left out first because it asks the person to
 *  look. One card is named in the sentence, with no fold. "Check it in your list" holds for both a changed price and a
 *  tick taken off: a Needs-you row is unticked, a Suggested row is ticked again by default at its new price unless a saved
 *  price stands in its field. A row with no tick held is a Needs-you row, so it is ticked again there.
 *  A card with no box (`why: 'saved_price'`) is told neither to tick nor to check and send again: the sentence names
 *  TCGplayer's price and the saved one, what a second send does with the saved one, and how to keep TCGplayer's. With
 *  a typed quantity of 0 (`adds` false) a second send does nothing with it, so only a typed price is offered.
 *  A refused press draws the rows it left out here too, under the refusal. `stands` is a refusal whose own cause
 *  still stands (`CAUSE_STANDS`): the note says who stayed out and why, and nothing about sending again. */
/** One price a send took: the card, what it now asks and what it asked before. */
type Went = Pick<PriceChange, 'sku' | 'price' | 'was'>

/** The prices this press took to TCGplayer: what it named, less what it left out, each at the figure it went at. */
function wentPrices(named: readonly Went[], answer: SendAnswer): Went[] {
  const left = new Set([
    ...answer.send.prices_left.filter((one) => one.why !== 'already').map((one) => one.sku),
    ...(answer.held ?? []),
    ...(answer.left_out ?? []).map((one) => one.sku),
  ])
  const moved = new Map((answer.moved ?? []).map((one) => [one.sku, one.price]))
  return named.filter((one) => !left.has(one.sku)).map((one) => ({ sku: one.sku, price: moved.get(one.sku) ?? one.price, was: one.was }))
}

function SuggestionNotes({ answer, stands }: { readonly answer: Pick<SendAnswer, 'moved' | 'left_out'>; readonly stands?: boolean }) {
  const [open, setOpen] = useState(false)
  const listId = useId()
  const moved = answer.moved ?? []
  const left = answer.left_out ?? []
  const total = moved.length + left.length
  const floating = useFloatingList<HTMLUListElement>(open && total > 1, setOpen)
  if (total === 0) return null
  const tone = left.length > 0 ? 'warn' : 'info'
  const since = 'since you loaded this list'
  const unticked = left.filter((row) => row.why === 'unticked').length
  const noTick = left.filter((row) => row.why === 'no_tick').length
  const saved = left.filter((row) => row.why === 'saved_price' && row.adds !== false).length
  const still = left.filter((row) => row.why === 'saved_price' && row.adds === false).length
  /* A row with no tick held may have had neither its price nor its tick changed, so no sentence here says one did. */
  const noBox = 'Their rows have no tick box.'
  const noTickHeld = 'Banchi holds no tick for them at the prices their rows show now.'
  const sinceLoad = `${unticked === 0 ? 'Their prices changed' : unticked === total ? 'Their ticks were taken off' : 'Their prices or ticks changed'} ${since}.`
  const next =
    saved === total
      ? `Sending again adds their new copies and moves their live copies to your saved prices. To keep TCGplayer's prices, type them first.`
      : saved > 0
        ? `Sending again moves the live copies of ${count(saved, 'card')} to your saved ${saved === 1 ? 'price' : 'prices'}. Check your list first.`
        : still === total
          ? `${noBox} To send new prices, type them.`
          : noTick === total
            ? `${noTickHeld} Tick them in your list and send again.`
            : noTick > 0 || still > 0
              ? 'Check your list and send again.'
              : sinceLoad
  /* Under a cause that stands, only the reason all share is said. Where the reasons differ, the fold names each card's. */
  const why = saved + still === total ? noBox : noTick === total ? noTickHeld : saved + still + noTick > 0 ? null : sinceLoad
  const changed = stands ? why : next
  if (total === 1) {
    const one = moved[0]
    const out = left[0]
    return (
      <Notice
        tone={tone}
        compact
        className="send-suggestions"
        title={
          one !== undefined ? (
            <>
              <span data-typed>{one.name || one.sku}</span> went at <Money value={Number(one.price)} />, not <Money value={Number(one.was)} />. Its price moved {since}.
            </>
          ) : out?.why === 'saved_price' && (out.adds === false || stands) ? (
            <>
              <span data-typed>{out.name || out.sku}</span> was left out. TCGplayer shows <Money value={Number(out.live)} /> now. Your saved price is <Money value={Number(out.saved)} />, so its row has no tick box.{stands ? null : ' To send a new price, type it.'}
            </>
          ) : out?.why === 'saved_price' ? (
            <>
              <span data-typed>{out.name || out.sku}</span> was left out. TCGplayer shows <Money value={Number(out.live)} /> now. Sending again adds its new copies and moves its live copies to your saved price, <Money value={Number(out.saved)} />. To keep <Money value={Number(out.live)} />, type it first.
            </>
          ) : out?.why === 'unticked' ? (
            <>
              <span data-typed>{out.name || out.sku}</span> was left out. Its tick was taken off {since}.{stands ? null : ' Check it in your list and send again.'}
            </>
          ) : out?.why === 'no_tick' ? (
            <>
              <span data-typed>{out.name || out.sku}</span> was left out. Banchi holds no tick for it at the prices its row shows now.{stands ? null : ' Tick it in your list and send again.'}
            </>
          ) : out !== undefined && out.now !== null ? (
            <>
              <span data-typed>{out.name || out.sku}</span> was left out. Its price went from <Money value={Number(out.price)} /> to <Money value={Number(out.now)} /> {since}.{stands ? null : ' Check it in your list and send again.'}
            </>
          ) : (
            <>
              <span data-typed>{out?.name || out?.sku}</span> was left out. It has no suggested price now.
            </>
          )
        }
      />
    )
  }
  const said = [
    moved.length === 0 ? null : `${count(moved.length, 'card')} went at a new price`,
    left.length === 0 ? null : moved.length === 0 ? `${count(left.length, 'card was', 'cards were')} left out` : `${left.length} ${left.length === 1 ? 'was' : 'were'} left out`,
  ].filter((part) => part !== null)
  return (
    <Notice
      tone={tone}
      compact
      className="send-suggestions send-moves"
      title={[`${said.join(' and ')}.`, changed].filter(Boolean).join(' ')}
      action={<CardsToggle ref={floating.press} open={open} onToggle={() => setOpen((on) => !on)} total={total} listId={listId} />}
    >
      <ul ref={floating.list} className="send-names" id={listId} hidden={!open}>
        {left.length === 0 ? null : (
          <li className="send-more">
            Left out, check them in your list <Count value={left.length} />
          </li>
        )}
        {left.map((row) => (
          <li key={`out-${row.sku}`}>
            <span className="send-name" data-typed>{row.name || row.sku}</span>
            <span className="send-figure">
              {row.why === 'saved_price' && row.adds !== false && !stands ? (
                <>
                  <Money value={Number(row.live)} />
                  {' to '}
                </>
              ) : null}
              <Money value={Number(row.why === 'saved_price' ? row.saved : row.price)} />
              {row.why === 'saved_price' ? (
                ', your saved price'
              ) : row.why === 'unticked' ? (
                ', tick taken off'
              ) : row.why === 'no_tick' ? (
                ', no tick held'
              ) : row.now === null ? (
                ', no suggested price now'
              ) : (
                <>
                  {' to '}
                  <Money value={Number(row.now)} />
                </>
              )}
            </span>
          </li>
        ))}
        {moved.length === 0 ? null : (
          <li className="send-more">
            Went at the new price <Count value={moved.length} />
          </li>
        )}
        {moved.map((row) => (
          <li key={`moved-${row.sku}`}>
            <span className="send-name" data-typed>{row.name || row.sku}</span>
            <span className="send-figure">
              <Money value={Number(row.was)} />
              {' to '}
              <Money value={Number(row.price)} />
            </span>
          </li>
        ))}
      </ul>
    </Notice>
  )
}

/** What becomes of a take-off that did not land: a held copy goes again by itself, a card taken down only on the choice. */
function lapsedLine(send: SendSummary, goes: string): string {
  const down = send.taken_down ?? 0
  const held = send.taken_off > down ? `Any held copies still for sale go with your ${goes}.` : ''
  const kept = down > 0 ? 'Copies still above your number stay listed until you choose to take them down again.' : ''
  return [held, kept].filter(Boolean).join(' ')
}

/** What stays of what came off: a held card in its box, and the other copies of a card taken down (`down`) listed. */
const stayHeld = (taken: number, down = 0): string =>
  taken <= down ? 'The other copies stay listed.' : taken - down === 1 ? 'The card stays in its box, held.' : 'The cards stay in their box, held.'

/** A HOLD TAKES ITS LIVE COPIES OFF: how many came off TCGplayer, said once and only when some did. */
function TookOff({ taken, down }: { readonly taken?: number; readonly down?: number }) {
  if (taken === undefined || taken <= 0) return null
  return (
    <Notice tone="info" compact className="send-took-off" title={`${count(taken, 'copy', 'copies')} came off TCGplayer.`}>
      {stayHeld(taken, down)}
    </Notice>
  )
}

/** A HELD CARD OF A GAME BANCHI FILES NO LIST FOR: no send takes it off, so he does, at TCGplayer. */
function UnfiledHeld({ cards }: { readonly cards: readonly HeldTakeOff[] }) {
  if (cards.length === 0) return null
  const copies = cards.reduce((total, card) => total + card.copies, 0)
  const one = copies === 1
  return (
    <Notice
      tone="warn"
      compact
      className="send-unfiled"
      title={`${count(copies, 'held copy is', 'held copies are')} still for sale, and Banchi cannot take ${one ? 'it' : 'them'} off. Take ${one ? 'it' : 'them'} off at TCGplayer yourself.`}
    >
      <ul className="send-names">
        {cards.slice(0, 6).map((card) => (
          <li key={card.sku}>
            <span className="send-name" data-typed>{card.name}</span>
            <span className="send-figure">{copiesOf(card.copies)}</span>
          </li>
        ))}
        {cards.length > 6 ? <li className="send-more">and {cards.length - 6} more</li> : null}
      </ul>
    </Notice>
  )
}

function TrimList({ trimmed }: { readonly trimmed: readonly SendTrim[] }) {
  if (trimmed.length === 0) return null
  const held = trimmed.reduce((total, trim) => total + (trim.would - trim.goes), 0)
  const why = trimmed.some((trim) => trim.bought) ? 'TCGplayer already had them, or an order bought them' : 'TCGplayer already had them'
  return (
    <Notice tone="info" compact className="send-trimmed" title={`${count(held, 'copy', 'copies')} held back: ${why}.`}>
      <ul className="send-names">
        {trimmed.slice(0, 6).map((trim) => (
          <li key={trim.sku}>
            <span className="send-name">{trim.name || trim.sku}</span>
            <span className="send-figure">
              {trim.live} of {trim.on_hand} already live{trim.bought ? `, ${trim.bought} bought` : ''}
            </span>
          </li>
        ))}
        {trimmed.length > 6 ? <li className="send-more">and {trimmed.length - 6} more</li> : null}
      </ul>
    </Notice>
  )
}

/** The live copies a press moves, as words and figures: "2 live copies move to $19.99", or "to
 *  new prices" where they move to more than one (the owner's ruling, round 7). */
function MovesPhrase({ moves }: { readonly moves: readonly { copies: number; price: string }[] }) {
  const copies = moves.reduce((total, move) => total + move.copies, 0)
  const prices = new Set(moves.map((move) => Number(move.price)))
  return (
    <>
      {whole(count(copies, 'Live Copy', 'Live Copies'))}
      {copies === 1 ? ' Moves to ' : ' Move to '}
      {prices.size === 1 ? <Money value={Number(moves[0]?.price)} /> : 'New Prices'}
    </>
  )
}

/** The cards an answer or a refusal names as having no tick to send on: each left out for its tick or its saved price,
 *  and each one a refusal for ticks names. */
function lapsedCards(data: unknown, code?: string): readonly string[] {
  const told = data as { left_out?: SendAnswer['left_out']; changed?: readonly string[] } | undefined
  const left = (told?.left_out ?? []).filter((row) => row.why !== undefined).map((row) => row.sku)
  return code === 'suggestion_unticked' ? [...left, ...(told?.changed ?? [])] : left
}

/** The refused rows a press can send again, named (round 7, R6-1): a price whose live figure
 *  moved since the screen read it, and live copies the button did not say would move. Any other
 *  refused row is not offered: the press is refused whole. */
function confirmable(failure: Failure | null): RefusedPrice[] {
  if (failure === null || failure.code !== 'price_refused') return []
  const refused = ((failure.data as { refused?: RefusedPrice[] } | undefined)?.refused ?? []).filter(Boolean)
  /* A MOVE UNDER THE FLOOR, A PRICE NOT SAVED, A CARD NOT IN THE SEND: never offered (R7-1). */
  const offered = new Set<RefusedPrice['why']>(['live_moved', 'move_unnamed', 'move_count'])
  if (refused.length === 0 || refused.some((row) => !offered.has(row.why))) return []
  return refused
}

/** "TCGplayer shows $22.03 now. Send $30.00?" per refused row, and one press that sends again
 *  with the live price named. The server refuses again if TCGplayer moved again. */
function ResendPrices({
  rows,
  busy,
  onSend,
  leftOut,
  held,
  stands,
  file,
}: {
  readonly rows: readonly RefusedPrice[]
  /** The refused press was a file write: the press writes the file again, and nothing here says "send". */
  readonly file?: boolean
  readonly busy: boolean
  /** The send status is unknown, the figures are not read, or the list is being read again, so the press is off. */
  readonly held?: boolean
  /** Left out, the press sends these rows again. A listing row cannot go again alone (it needs its run), so it passes none: the card names it and draws no button. */
  readonly onSend?: () => void
  /** The rows were left out of a press that sent the rest: the title says so and names the card. A refused press keeps its own title. */
  readonly leftOut?: boolean
  /** A refusal whose own cause still stands (`CAUSE_STANDS`): a card named with no button is not told to send again. */
  readonly stands?: boolean
}) {
  const one = rows.length === 1 ? rows[0] : undefined
  return (
    <Notice
      tone="warn"
      compact
      className={leftOut ? 'send-failure send-resend send-left-out' : 'send-failure send-resend'}
      title={
        !leftOut ? (
          /* SAID BY WHY IT REFUSED: a move the button did not name is no price that changed, and one it named at
             another count was said. The count's words hold for an unnamed row beside it, which it counted as none. */
          rows.some((row) => row.why === 'live_moved') ? (
            `TCGplayer's price is not the one this list showed.${file ? ' No file was written.' : ''}`
          ) : rows.some((row) => row.why === 'move_count') ? (
            `TCGplayer holds a different number of live copies than the button counted, so nothing was ${file ? 'written' : 'sent'}.`
          ) : (
            `The button did not say these live copies would move, so nothing was ${file ? 'written' : 'sent'}.`
          )
        ) : one !== undefined ? (
          <>
            {one.name || one.sku} was left out. TCGplayer shows {one.live === null ? 'no price' : <Money value={Number(one.live)} />} now.
            {/* A CARD THAT CANNOT GO AGAIN ALONE has no button, so the sentence carries the next step. */}
            {onSend === undefined && !stands ? ' Check it in your list and send again.' : null}
          </>
        ) : (
          `${rows.length} cards were left out. TCGplayer's prices moved.${onSend === undefined && !stands ? ' Check them in your list and send again.' : ''}`
        )
      }
      action={
        onSend === undefined ? undefined : (
          <Button size="sm" busy={busy} disabled={busy || held} onClick={onSend}>
            {one !== undefined && one.price !== null ? (
              <>
                {file ? 'Write the File at ' : 'Send '}
                <Money value={Number(one.price)} />
              </>
            ) : file ? (
              'Write the File'
            ) : (
              'Send these prices'
            )}
          </Button>
        )
      }
    >
      {leftOut ? (
        /* ONE CARD: the title names it and its live price, so no row repeats them. Several: "<name>  $old to $new" per card. */
        one !== undefined ? null : (
          <ul className="send-names">
            {rows.map((row) => (
              <li key={`${row.sku}-${row.why}`}>
                <span className="send-name">{row.name || row.sku}</span>
                <span className="send-figure">
                  {row.shown === null ? 'no price' : <Money value={Number(row.shown)} />}
                  {' to '}
                  {row.live === null ? 'no price' : <Money value={Number(row.live)} />}
                </span>
              </li>
            ))}
          </ul>
        )
      ) : (
      <ul className="send-names">
        {rows.map((row) => (
          <li key={`${row.sku}-${row.why}`}>
            <span className="send-name">{row.name || row.sku}</span>
            <span className="send-figure">
              {row.why === 'live_moved' ? 'TCGplayer shows ' : `${count(row.copies, 'live copy', 'live copies')} at `}
              {row.live === null ? 'no price' : <Money value={Number(row.live)} />}
              {onSend === undefined ? (
                /* NO RESEND TO OFFER: say what changed, not a question nothing answers. */
                <>
                  {' now, not the '}
                  {row.shown === null ? 'no price' : <Money value={Number(row.shown)} />}
                  {' this list showed.'}
                </>
              ) : (
                <>
                  {row.why === 'live_moved' ? (file ? ' now. Write ' : ' now. Send ') : ' move to '}
                  {row.price === null ? 'this price' : <Money value={Number(row.price)} />}
                  {row.why === 'live_moved' ? '?' : '.'}
                </>
              )}
            </span>
          </li>
        ))}
      </ul>
      )}
    </Notice>
  )
}

/** What a card's line is told apart by: two printings or conditions of one card share a name, and often a set. */
type CardFacts = { readonly set?: string; readonly number?: string; readonly condition?: string }
export type PriceCards = ReadonlyMap<string, CardFacts & { readonly name: string }>

/** A card in a list: its name whole, then its set, number and condition on a line of their own. */
function ListedCard({ name, facts }: { readonly name: string; readonly facts?: CardFacts }) {
  return <CardLine name={name} set={facts?.set} number={facts?.number} condition={facts?.condition} layout="list" nameClassName="send-name" />
}

/** THE HELD CARDS THIS SEND TAKES OFF, NAMED BEFORE THE PRESS (D100): a press beside their count, and a list that hangs
 *  under the send bar, at its own press. A card with no row here takes its facts off the server's own entry. */
export function HeldOffList({ takes, cards }: { readonly takes: readonly HeldTakeOff[]; readonly cards: PriceCards }) {
  const [open, setOpen] = useState(false)
  const listId = useId()
  const shown = open && takes.length > 0
  const floating = useFloatingList<HTMLSpanElement>(shown, setOpen)
  /* THE LIST STARTS AT ITS PRESS, held inside the bar it hangs under. Both are placed against that one box. */
  useLayoutEffect(() => {
    const list = floating.list.current
    const press = floating.press.current
    const under = list?.offsetParent
    if (list === null || press === null || !(under instanceof HTMLElement)) return
    list.style.left = `${Math.max(0, Math.min(press.offsetLeft, under.clientWidth - list.offsetWidth))}px`
  })
  if (takes.length === 0) return null
  return (
    <span className="send-moves send-held-off">
      <Button
        ref={floating.press}
        size="sm"
        variant="ghost"
        className="bn-tile-act"
        onClick={() => setOpen((on) => !on)}
        aria-expanded={shown}
        aria-controls={shown ? listId : undefined}
        aria-label={`${shown ? 'Hide' : 'Show'} Copies That Come Off`}
      >
        <span className="send-toggle">
          <span data-hidden={shown ? undefined : 'true'}>Hide</span>
          <span data-hidden={shown ? 'true' : undefined}>Show</span>
        </span>
      </Button>
      {!shown ? null : (
        /* SPANS WITH LIST ROLES: the press sits inside a sentence, where a `ul` may not. */
        <span ref={floating.list} className="send-names bn-drop-list" id={listId} role="list" aria-label="Copies That Come Off">
          {takes.map((card) => (
            <span key={card.sku} role="listitem">
              <ListedCard name={cards.get(card.sku)?.name || card.name} facts={cards.get(card.sku) ?? card} />
              <span className="send-figure">{copiesOf(card.copies)}</span>
            </span>
          ))}
        </span>
      )}
    </span>
  )
}

/** EVERY LIVE PRICE A PRESS CHANGES, BEFORE THE PRESS (D273): each listed card's suggested or typed price,
 *  and each card whose new copies move its live ones. One line that is always there, so no tick adds or
 *  removes one. `pending` holds its room, empty, while the worklist loads. The lines are drawn only while the
 *  list is open: a closed list of hundreds would redraw on every tick. */
export function PricesList({
  prices,
  moves,
  cards,
  pending = false,
  afterReload = 0,
}: {
  readonly prices: readonly PriceChange[]
  readonly moves: readonly LiveMove[]
  readonly cards: PriceCards
  readonly pending?: boolean
  /** Price changes a reload would add to this press. */
  readonly afterReload?: number
}) {
  const [open, setOpen] = useState(false)
  const listId = useId()
  const none = prices.length === 0 && moves.length === 0
  const off = none || pending
  const shown = open && !off
  const floating = useFloatingList<HTMLUListElement>(shown, setOpen)
  const card = (sku: string, name?: string) => <ListedCard name={cards.get(sku)?.name || name || sku} facts={cards.get(sku)} />
  const price = (value: string | null) => (value === null ? 'no price' : <Money value={Number(value)} />)
  return (
    <Notice
      tone="info"
      compact
      className={`send-moves send-live-moves send-prices${pending ? ' send-prices-pending' : ''}`}
      /* WHAT A RELOAD ADDS TAKES THIS LINE'S OWN WORDS, so the bar gains no line (D313). */
      title={
        afterReload > 0
          ? `${prices.length === 0 ? 'No price change' : count(prices.length, 'price change', 'price changes')} here, ${afterReload} more after a reload.`
          : off && !pending
            ? 'This press changes no live price.'
            : 'Live prices this press changes.'
      }
      action={
        <Button
          ref={floating.press}
          variant="quiet"
          icon={shown ? 'chevronUp' : 'chevronDown'}
          onClick={() => setOpen((on) => !on)}
          aria-expanded={shown}
          aria-controls={shown ? listId : undefined}
          disabled={off}
          data-off={off ? 'true' : undefined}
          words="word-only-control"
        >
          {/* THE LABEL HOLDS THE WIDER OF ITS TWO STATES: "Show" and "Hide" differ in width, so the sentence beside it could
              wrap in one state and not the other, and the bar would change height as the list opened. */}
          <span className="send-toggle">
            <span aria-hidden={shown ? undefined : 'true'} data-hidden={shown ? undefined : 'true'}>Hide Every Price</span>
            <span aria-hidden={shown ? 'true' : undefined} data-hidden={shown ? 'true' : undefined}>Show Every Price</span>
          </span>
        </Button>
      }
    >
      {!shown ? null : (
        <ul ref={floating.list} className="send-names" id={listId}>
          {prices.length === 0 ? null : (
            <li className="send-more">
              Price changes <Count value={prices.length} />
            </li>
          )}
          {prices.map((change) => (
            <li key={`price-${change.sku}`}>
              {card(change.sku)}
              <span className="send-figure">
                {price(change.was)}
                {' to '}
                <Money value={Number(change.price)} />
              </span>
            </li>
          ))}
          {moves.length === 0 ? null : (
            <li className="send-more">
              Live copies that move <Count value={moves.reduce((sum, move) => sum + move.copies, 0)} />
            </li>
          )}
          {moves.map((move) => (
            <li key={`move-${move.sku}`}>
              {card(move.sku, move.name)}
              <span className="send-figure">
                {`${count(move.copies, 'live copy', 'live copies')}, `}
                {price(move.was)}
                {' to '}
                <Money value={Number(move.price)} />
              </span>
            </li>
          ))}
        </ul>
      )}
    </Notice>
  )
}

/** Why a named price change stayed out of the file, in owner words (round 6). */
const LEFT_WHY: Record<string, string> = {
  already: 'TCGplayer already shows this price',
  not_live: 'no copy is live now',
  adds_copies: 'its new copies carry the price',
  held: 'the card is held, so its copies come off',
}

/** WHAT A RECEIPT HOLDS, for its words (`server/send_routes.py` `_carries`): copies to send, price
 *  changes alone (with or without a take-off), take-offs alone, or nothing it names: a press that
 *  is still deciding, or one that stopped before its receipt was written out. */
function holds(send: SendSummary): 'copies' | 'prices' | 'takes' | 'none' {
  if (send.copies > 0) return 'copies'
  if (send.prices > 0) return 'prices'
  return send.taken_off > 0 ? 'takes' : 'none'
}

/** THE PRICES WERE READ AGAIN FIRST, because the runs' export was from an earlier day. They may
 *  differ from what the screen showed when the owner pressed. */
function PricesRefreshed({ send }: { readonly send: SendSummary }) {
  const refresh = send.refresh
  if (!refresh?.ran) return null
  const day = refresh.was ? dayMonth(`${refresh.was}T12:00:00`) : 'an unknown day'
  return (
    <Notice tone="info" compact className="send-prices-refreshed" title="Prices were refreshed before sending.">
      They came from {day}, so Banchi read them again first. They may differ from what you saw.
    </Notice>
  )
}

/** A list of left-out prices longer than this is closed behind its press. A refusal's words name as many. */
const LEFT_OPEN_MAX = 5

/** Price changes left out of a send: the ones a press's receipt names, and `ahead`, the ones the next press will not
 *  carry. A price TCGplayer moved is named by `ResendPrices` instead, which offers it again at the figure TCGplayer shows now. */
function PricesLeft({ notes, ahead = false, cards }: { readonly notes: SendSummary['prices_left']; readonly ahead?: boolean; readonly cards: PriceCards }) {
  const [open, setOpen] = useState(false)
  const listId = useId()
  const left = notes.filter((note) => note.why !== 'live_moved')
  const long = left.length > LEFT_OPEN_MAX
  const floating = useFloatingList<HTMLUListElement>(open && long, setOpen)
  if (left.length === 0) return null
  const unfiled = left.filter((note) => note.why === 'no_file').length
  const gameless = left.filter((note) => note.why === 'no_game').length
  const label = 'Price Changes Left Out'
  const rows = left.map((note) => {
    /* A CARD WITH NO FILE TO GO IN SAYS ITS NEW PRICE ALONE: the notice says once where to change it. */
    const why = note.why === 'no_file' || note.why === 'no_game' ? null : (LEFT_WHY[note.why] ?? 'left out')
    /* THE PRICE THAT DID NOT GO, so he can set it at TCGplayer. */
    const price = note.price || null
    return {
      sku: note.sku,
      name: note.name,
      facts: cards.get(note.sku),
      figure: price === null ? (why ?? undefined) : (
        <>
          <Money value={Number(price)} />
          {why === null ? null : `, ${why}`}
        </>
      ),
    }
  })
  return (
    <Notice
      tone="info"
      compact
      className={`send-prices-left${long ? ' send-moves' : ''}`}
      title={`${count(left.length, 'price change', 'price changes')} left out.`}
      action={long ? <CardsToggle ref={floating.press} open={open} onToggle={() => setOpen((on) => !on)} total={left.length} listId={listId} /> : undefined}
    >
      {/* ONE HEADER SERVES EVERY SUCH CARD, so there may be hundreds: the count here, and every card in the list. */}
      {unfiled === 0
        ? null
        : `TCGplayer's file does not match the file Banchi writes for ${count(unfiled, 'card')}, so ${unfiled === 1 ? 'its new price' : 'their new prices'} ${ahead ? 'will not' : 'did not'} go.`}
      {gameless === 0
        ? null
        : ` Banchi files no game for ${count(gameless, 'card')}, so ${gameless === 1 ? 'its new price' : 'their new prices'} ${ahead ? 'will not' : 'did not'} go.`}
      {unfiled + gameless === 0 ? null : ' Change the price at TCGplayer.'}
      {long ? (
        <ul ref={floating.list} className="send-names" id={listId} aria-label={label} hidden={!open}>
          <NameRows rows={rows} />
        </ul>
      ) : (
        <NameList label={label} rows={rows} />
      )}
    </Notice>
  )
}

/** The prices a press left out because TCGplayer's price moved after the screen read it, as the
 *  rows `ResendPrices` draws: "TCGplayer shows $X now. Send $Y?". */
function movedLeft(send: SendSummary, listing = false): RefusedPrice[] {
  return send.prices_left.flatMap((note) =>
    /* A LISTING ROW (it adds copies, so `copies` is above 0) CANNOT GO AGAIN ALONE: its copies ride the run. */
    note.why === 'live_moved' && ((note.copies ?? 0) > 0) === listing
      ? [
          {
            sku: note.sku,
            name: note.name,
            why: note.why,
            price: note.price,
            live: note.live,
            shown: note.shown,
            copies: note.copies ?? 0,
            ...(note.source === undefined ? {} : { source: note.source }),
            ...(note.ticked === undefined ? {} : { ticked: note.ticked }),
          },
        ]
      : [],
  )
}

type MissingRows = NonNullable<SendSummary['check']>['missing']

/** The missing cards. `kept` is the rows a Fetch Orders press on this receipt started from: they
 *  stay drawn, and one found since then reads so. A card named `elsewhere` on the screen is left out. */
function MissingList({ send, kept = [], elsewhere = [] }: { readonly send: SendSummary; readonly kept?: MissingRows; readonly elsewhere?: MissingRows }) {
  const now = send.check?.missing ?? []
  const rows = [
    ...kept.map((row) => now.find((one) => one.sku === row.sku) ?? { ...row, found: row.sent }),
    ...now.filter((one) => !kept.some((row) => row.sku === one.sku)),
  ].filter((row) => !elsewhere.some((named) => named.sku === row.sku))
  if (rows.length === 0) return null
  return (
    <ul className="send-names">
      {rows.slice(0, 6).map((row) => (
        <li key={row.sku}>
          <span className="send-name">{row.name || row.sku}</span>
          <span className="send-figure">
            {row.found} of {row.sent} found
          </span>
        </li>
      ))}
      {rows.length > 6 ? <li className="send-more">and {rows.length - 6} more</li> : null}
    </ul>
  )
}

/* ------------------------------------------------- the orders: copies sold, and copies that wait */

/** The cards a Take Back press left short that no send offers now. One another send takes first
 *  stays, since its sentence says so. */
function stillShort(send: SendSummary, sends: readonly SendSummary[]): MissingRows {
  if (send.taken_back_at !== null) return []
  const offered = new Set([send, ...sends].flatMap((one) => (one.offered ?? []).map((card) => card.sku)))
  return (send.check?.missing ?? []).filter((row) => row.offered_elsewhere === true || !offered.has(row.sku))
}

/** Those cards by why: not judged yet, or offered on another receipt first. EACH SENTENCE COUNTS
 *  ITS OWN CARDS: with no count it reads as if the copies just moved had not moved. */
function NotTakenBack({ left }: { readonly left: MissingRows }) {
  const unjudged = left.filter((row) => row.offered_elsewhere !== true)
  const elsewhere = left.filter((row) => row.offered_elsewhere === true)
  const are = (rows: MissingRows) => (rows.length === 1 ? 'is' : 'are')
  const them = (rows: MissingRows) => (rows.length === 1 ? 'it' : 'them')
  return (
    <>
      {unjudged.length === 0 ? null : (
        <>
          {count(unjudged.length, 'card', 'cards')} {are(unjudged)} not taken back yet. Banchi offers Take Back for {them(unjudged)} again once it can tell.
          <NameList label="Cards Not Taken Back" rows={unjudged} />
        </>
      )}
      {elsewhere.length === 0 ? null : (
        <>
          {unjudged.length === 0 ? count(elsewhere.length, 'card', 'cards') : ` ${count(elsewhere.length, 'more card', 'more cards')}`} {are(elsewhere)} not taken back yet. Another send
          offers Take Back for {them(elsewhere)} first.
          <NameList label="Cards Another Send Offers" rows={elsewhere} />
        </>
      )}
    </>
  )
}

type NameRow = { readonly sku: string; readonly name: string; readonly facts?: CardFacts; readonly figure?: ReactNode }

/** One row a card, for a list that names each. */
function NameRows({ rows }: { readonly rows: readonly NameRow[] }) {
  return rows.map((row) => (
    <li key={row.sku}>
      {row.facts === undefined ? <span className="send-name">{row.name || row.sku}</span> : <ListedCard name={row.name || row.sku} facts={row.facts} />}
      {row.figure === undefined ? null : <span className="send-figure">{row.figure}</span>}
    </li>
  ))
}

/** EVERY CARD, ONE ROW EACH, in a box that scrolls: a card named nowhere cannot be found, and a
 *  name holds commas, so a joined list reads as more cards. ONLY A BOX THAT SCROLLS draws its edge and
 *  takes a keyboard stop: one that holds its names whole is no field to type in. */
function NameList({ label, rows }: { readonly label: string; readonly rows: readonly NameRow[] }) {
  const box = useRef<HTMLDivElement>(null)
  const [scrolls, setScrolls] = useState(false)
  useLayoutEffect(() => {
    const el = box.current
    if (el === null) return
    /* The observer answers once on its first look, and again when the box or its list changes size. */
    const observer = new ResizeObserver(() => setScrolls(el.scrollHeight > el.clientHeight))
    observer.observe(el)
    if (el.firstElementChild !== null) observer.observe(el.firstElementChild)
    return () => observer.disconnect()
  }, [])
  return (
    <div ref={box} className="send-names-all" role="region" aria-label={label} data-scrolls={scrolls ? 'true' : undefined} tabIndex={scrolls ? 0 : undefined}>
      <ul className="send-names">
        <NameRows rows={rows} />
      </ul>
    </div>
  )
}

/** The copies Take Back would move that this receipt's own short rows do not account for. They are
 *  short on another send of the same card, and this receipt is the one that offers them. */
function otherSendCopies(send: SendSummary): { sku: string; name: string; copies: number }[] {
  if (send.takeable === 0) return []
  return (send.offered ?? []).flatMap((card) => {
    const own = send.check?.missing.find((row) => row.sku === card.sku)
    const copies = card.copies - (own === undefined ? 0 : own.sent - own.found)
    return copies > 0 ? [{ sku: card.sku, name: card.name, copies }] : []
  })
}

const copiesIn = (rows: readonly { copies: number }[]): number => rows.reduce((sum, row) => sum + row.copies, 0)

function OtherSendShort({ send }: { readonly send: SendSummary }) {
  const rows = otherSendCopies(send)
  if (rows.length === 0) return null
  const n = copiesIn(rows)
  return (
    <>
      {' '}
      {count(n, 'copy', 'copies')} from another send {n === 1 ? 'is' : 'are'} not at TCGplayer.
      <NameList label="Cards Short From Another Send" rows={rows.map((row) => ({ ...row, figure: count(row.copies, 'copy', 'copies') }))} />
    </>
  )
}

/** What one Fetch Orders press on a receipt came to, kept until the screen is left. `rows` is the
 *  missing cards as they stood at the press, and `locked` says Send was held beside it then. */
type OrderFetch = { readonly rows: MissingRows; readonly locked: boolean } & (
  | { readonly phase: 'busy' }
  | { readonly phase: 'done'; readonly at: string; readonly unread: readonly UnreadOrder[]; readonly more: boolean }
  | { readonly phase: 'failed'; readonly failure: Failure }
)

/** A Fetch Orders press that failed, where the card says so itself: a refusal that a sign-in fixes has its
 *  own notice, with its own press. */
const fetchFailure = (fetched: OrderFetch | undefined): Failure | undefined =>
  fetched?.phase === 'failed' && !needsSignIn(fetched.failure.code) ? fetched.failure : undefined

const NO_ORDERS: readonly UnreadOrder[] = []

const ORDERS_WAIT = 'Your orders have not all been fetched since TCGplayer was last read, so a missing copy may have sold.'

const shippedSays = (n: number): string =>
  n === 1
    ? '1 copy was sold and shipped, and is not marked pulled here.'
    : `${n} copies were sold and shipped, and are not marked pulled here.`

/** Does this receipt name copies sold and shipped with no pull here (`ShippedLine`)? */
const namesUnpulled = (send: SendSummary): boolean => (send.sold_unpulled ?? 0) > 0

/** The receipt's line about its orders: why a missing copy waits, or what the fetch answered. */
function waitSays(send: SendSummary, fetched: OrderFetch | undefined): string | null {
  const waits = send.awaiting_order_read === true
  if (fetched?.phase === 'done') {
    if (!waits) {
      /* Another send's short copies have their own sentence and rows (`OtherSendShort`). */
      const own = send.takeable - copiesIn(otherSendCopies(send))
      const found =
        own > 0
          ? ` ${count(own, 'copy', 'copies')} ${own === 1 ? 'is' : 'are'} not at TCGplayer.`
          : send.takeable === 0 && send.state === 'checked'
            ? ' No copy is missing.'
            : ''
      return `Orders fetched ${atClockTime(fetched.at)}.${found}`
    }
    if (fetched.unread.length > 0) return `${count(fetched.unread.length, 'order', 'orders')} could not be read, so a missing copy may have sold.`
    if (fetched.more) return 'More orders remain. Press Fetch Orders again.'
  }
  const failed = fetchFailure(fetched)
  if (failed !== undefined) return fetchStoppedSays(failed.code) ?? 'Banchi could not finish fetching your orders. Press Fetch Orders again.'
  return waits ? ORDERS_WAIT : null
}

/** Words drawn to hold a box and never read: CSS draws them, so no sentence that is not shown is in the page's text. */
function Held({ words, className }: { readonly words: string; readonly className?: string }) {
  return <span className={['send-words', className].filter(Boolean).join(' ')} data-words={words} data-off="" aria-hidden="true" />
}

/** The press that opens a list floating over the worklist. */
function ShowToggle({ open, onToggle, what, ref }: { readonly open: boolean; readonly onToggle: () => void; readonly what: string; readonly ref?: Ref<HTMLButtonElement> }) {
  return (
    <Button ref={ref} variant="quiet" size="sm" icon={open ? 'chevronUp' : 'chevronDown'} onClick={onToggle} aria-expanded={open} words="word-only-control">
      {/* THE LABEL HOLDS THE WIDER OF ITS TWO STATES, as the moves list's does. */}
      <span className="send-toggle">
        <span aria-hidden={open ? undefined : 'true'} data-hidden={open ? undefined : 'true'}>{`Hide ${what}`}</span>
        <span aria-hidden={open ? 'true' : undefined} data-hidden={open ? 'true' : undefined}>{`Show ${what}`}</span>
      </span>
    </Button>
  )
}

/** EVERY LIST THAT FLOATS OVER THE WORKLIST closes as a kit popover does: on Escape, with the focus back on its press,
 *  and on a press outside the list and its press. `open` is true only while the list is drawn. */
function useFloatingList<T extends HTMLElement>(open: boolean, setOpen: (open: boolean) => void) {
  const list = useRef<T>(null)
  const press = useRef<HTMLButtonElement>(null)
  useOverlayLayer(list, {
    active: open,
    onEscape: () => {
      press.current?.focus({ preventScroll: true })
      setOpen(false)
    },
    trap: false,
  })
  useEffect(() => {
    if (!open) return
    const away = (event: PointerEvent) => {
      const at = event.target
      if (at instanceof Node && !list.current?.contains(at) && !press.current?.contains(at)) setOpen(false)
    }
    document.addEventListener('pointerdown', away)
    return () => document.removeEventListener('pointerdown', away)
  }, [open, setOpen])
  return { list, press }
}

/** THE SENDS BEHIND THE DRAWN ONES, in a list that floats over the worklist. */
function OlderSends({ open, setOpen, what, children }: { readonly open: boolean; readonly setOpen: (open: boolean) => void; readonly what: string; readonly children: ReactNode }) {
  const floating = useFloatingList<HTMLDivElement>(open, setOpen)
  return (
    <div className="send-older">
      <ShowToggle ref={floating.press} open={open} onToggle={() => setOpen(!open)} what={what} />
      <div ref={floating.list} className="send-older-list" hidden={!open}>
        {children}
      </div>
    </div>
  )
}

/** The receipt's orders line. The orders the last fetch could not read are a list that floats over
 *  the worklist, each with why, and the way to let one go: paste it, then fetch again. A failed
 *  fetch keeps the server's words in this line, so the actions beside the receipt keep their width.
 *  The line holds its press's box from the first paint, so the answer to a fetch moves nothing (D313). */
function WaitLine({
  says,
  unread,
  failed,
}: {
  readonly says: string | null
  readonly unread: readonly UnreadOrder[]
  readonly failed: Failure | undefined
}) {
  const [open, setOpen] = useState(false)
  const floating = useFloatingList<HTMLDivElement>(open && says !== null && unread.length > 0, setOpen)
  return (
    <div className="send-line">
      <div className="send-orders" data-off="" aria-hidden="true">
        <Held words={ORDERS_WAIT} />
        <Held words="Show 2 Unread Orders" className="bn-btn bn-btn-quiet bn-btn-sm" />
      </div>
      {says === null ? null : (
        <div className="send-orders send-moves">
          <span>{says}</span>
          <ServerSaid code={failed?.code} detail={failed?.message} />
          {unread.length === 0 ? null : (
            <>
              <ShowToggle ref={floating.press} open={open} onToggle={() => setOpen((on) => !on)} what={count(unread.length, 'Unread Order')} />
              <div ref={floating.list} className="send-names send-refused-orders" hidden={!open}>
                <UnreadOrders orders={unread} />
                <p>If an order stays unread, paste it on Orders under Add Orders, with the status TCGplayer shows. Then press Fetch Orders.</p>
                <a className="bn-btn bn-btn-sm" href="#/orders">
                  Open Orders
                </a>
              </div>
            </>
          )}
        </div>
      )}
    </div>
  )
}

const orderHref = (key: string): string => `#/orders?order=${encodeURIComponent(key)}`

type UnpulledOrder = NonNullable<SendSummary['sold_unpulled_orders']>[number]

/** The orders these receipts name, one row each: an order with cards on two sends is one row. */
function unpulledOrders(sends: readonly SendSummary[]): UnpulledOrder[] {
  const rows = new Map<string, UnpulledOrder>()
  for (const order of sends.flatMap((send) => send.sold_unpulled_orders ?? [])) {
    const row = rows.get(order.key)
    rows.set(order.key, row === undefined ? order : { ...row, names: [...row.names, ...order.names], copies: row.copies + order.copies })
  }
  return [...rows.values()]
}

/** COPIES SOLD AND SHIPPED WITH NO PULL HERE, and the way to their orders. The check counts them as
 *  sold. ONE LINE FOR THE WHOLE CARD, under its receipts: the server names each card's copies on one
 *  receipt, so the total counts no copy twice. The line keeps its box when there is nothing to say (D313).
 *  One press stands every order it names down as already shipped: that marks nothing sold, the check
 *  still counts the copies as sold, and the line stops naming them. It frees no sent copy. It can free
 *  another copy those orders owe, so the line says when the press is safe (`onlyIfBoxed`). */
function ShippedLine({ sends }: { readonly sends: readonly SendSummary[] }) {
  const [open, setOpen] = useState(false)
  const [closing, setClosing] = useState(false)
  const copies = sends.reduce((sum, send) => sum + (send.sold_unpulled ?? 0), 0)
  const orders = unpulledOrders(sends)
  const floating = useFloatingList<HTMLUListElement>(open && copies > 0 && orders.length > 1, setOpen)
  const one = orders.length === 1 ? orders[0] : undefined
  const many = count(orders.length, 'Order')
  const standLabel = `Stand Down ${many}`

  const reopen = async (lines: readonly ClosedLine[], receipt: string) => {
    try {
      await reopenAndSay(lines, new Map())
    } catch (err) {
      toast({ ...noAnswerToast(err, () => unconfirmedListUndo(receipt, standLabel)), icon: 'alert' })
    } finally {
      await refreshLive()
    }
  }
  const standDown = async () => {
    setClosing(true)
    try {
      /* The key is `source:number`, and the number may hold the separator. */
      const aim = orders.map((order) => {
        const [source, ...number] = order.key.split(':')
        return { source: source ?? '', number: number.join(':') }
      })
      const done = await afterWrite(() => closeOrders(aim, 'shipped_elsewhere'))
      /* A LINE LEFT ALONE IS NOT ALWAYS CLOSED: another screen may have pulled it or marked it as sent. A pulled
         one is still noted as already shipped (`said`), so the Undo takes that note back too. */
      const skipped = [...(done.pulled ?? []), ...(done.filled ?? [])]
      const words = ordersLeftSaid(aim.length - done.moved, skipped.some((line) => line.by_hand > 0), aim.length)
      const said = done.said ?? []
      if (done.moved === 0) {
        if (skipped.length === 0) sayNothingToStandDown(words.closed)
        else refuseStandDown(words.alone, said)
      } else {
        const receipt = `Stood down ${count(done.moved, 'order')}`
        toast({
          kind: 'receipt',
          icon: 'check',
          title: receipt,
          body: `Nothing was marked sold.${words.beside}`,
          ttlMs: UNDO_WINDOW_MS,
          action: { label: 'Undo', onPress: () => void reopen([...(done.closed ?? []), ...said], receipt) },
        })
      }
    } catch (err) {
      toast({ ...noAnswerToast(err, () => unconfirmedStandDown(count(orders.length, 'shipped order'), standLabel)), icon: 'alert' })
    } finally {
      await refreshLive()
      setClosing(false)
    }
  }
  return (
    <div className="send-line send-shipped">
      <div className="send-orders" data-off="" aria-hidden="true">
        <Held words={`${shippedSays(3)} ${onlyIfBoxed(3, 'Stand Down')}`} />
        <Held words="Show 2 Orders" className="bn-btn bn-btn-quiet bn-btn-sm" />
        <Held words="Stand Down 2 Orders" className="bn-btn bn-btn-quiet bn-btn-sm" />
      </div>
      {copies === 0 ? null : (
        <div className="send-orders send-moves">
          <span>{orders.length === 0 ? shippedSays(copies) : `${shippedSays(copies)} ${onlyIfBoxed(copies, 'Stand Down')}`}</span>
          {one !== undefined ? (
            <a className="bn-btn bn-btn-quiet bn-btn-sm" href={orderHref(one.key)}>
              Open the Order
            </a>
          ) : orders.length === 0 ? (
            <a className="bn-btn bn-btn-quiet bn-btn-sm" href="#/orders?show=done">
              Open Orders
            </a>
          ) : (
            <>
              <ShowToggle ref={floating.press} open={open} onToggle={() => setOpen((on) => !on)} what={many} />
              <ul ref={floating.list} className="send-names" hidden={!open}>
                {orders.map((order) => (
                  <li key={order.key}>
                    <span className="send-name">
                      <span data-typed>{order.buyer || `Order ${order.key.slice(order.key.indexOf(':') + 1)}`}</span>
                      <span className="send-owed-set" data-typed>
                        {/* A name holds commas, and two printings share one, so each name shows once. */}
                        {[...new Set(order.names)].join('; ')}
                      </span>
                    </span>
                    <span className="send-figure">{count(order.copies, 'copy', 'copies')}</span>
                    <a className="bn-btn bn-btn-sm" href={orderHref(order.key)}>
                      Open Order
                    </a>
                  </li>
                ))}
              </ul>
            </>
          )}
          {orders.length === 0 ? null : (
            <Button variant="quiet" size="sm" busy={closing} disabled={closing} onClick={() => void standDown()}>
              {standLabel}
            </Button>
          )}
        </div>
      )}
    </div>
  )
}

const takeSays = (n: number): string => `Take ${count(n, 'Copy', 'Copies')} Back`

/** "Fetch Orders" and "Take N Copies Back", each in its own box, held while it is not offered, so
 *  the answer to a fetch never moves or widens the actions. The take box is as wide as all of the
 *  receipt's copies, whatever count the answer offers. A receipt can offer both: one card waits
 *  on the orders and another can come back. Fetch Orders is offered while a copy waits, while a fetch
 *  runs, and after one failed, so the card never names a press it does not draw. */
function OrdersPress({
  send,
  fetched,
  fetching,
  fetchOrders,
  take,
}: {
  readonly send: SendSummary
  readonly fetched: OrderFetch | undefined
  /** A fetch is running, on this receipt or another. */
  readonly fetching: boolean
  readonly fetchOrders: () => void
  /** The Take Back press, when this receipt offers copies. */
  readonly take: ReactNode
}) {
  const busy = fetched?.phase === 'busy'
  const offered = busy || send.awaiting_order_read === true || fetchFailure(fetched) !== undefined
  return (
    <>
      {offered ? (
        <Button size="sm" busy={busy} disabled={fetching} onClick={fetchOrders}>
          Fetch Orders
        </Button>
      ) : (
        <Held words="Fetch Orders" className="bn-btn bn-btn-sm" />
      )}
      <span className="send-take">
        <Held words={takeSays(send.copies)} className="bn-btn bn-btn-sm" />
        {take}
      </span>
    </>
  )
}

/** Price changes the check found TCGplayer not showing. Named, and never offered back: the way
 *  a live price changes again is another price change. */
function PriceMisses({ send }: { readonly send: SendSummary }) {
  const missing = send.price_check?.missing ?? []
  if (missing.length === 0) return null
  return (
    <ul className="send-names send-price-misses">
      {missing.slice(0, 6).map((row) => (
        <li key={row.sku}>
          <span className="send-name">{row.name || row.sku}</span>
          <span className="send-figure">{row.live === null ? 'no price live' : <>still <Money value={Number(row.live)} /></>}</span>
        </li>
      ))}
      {missing.length > 6 ? <li className="send-more">and {missing.length - 6} more</li> : null}
    </ul>
  )
}

/** What the check found, in one sentence: copies found, price changes live, or both. */
function foundLine(send: SendSummary): string {
  if (send.check !== null && send.prices === 0) return `${send.check.found.toLocaleString('en-US')} of ${send.check.expected.toLocaleString('en-US')} found`
  const parts: string[] = []
  if (send.check !== null && send.check.expected > 0) {
    parts.push(`${send.check.found.toLocaleString('en-US')} of ${count(send.check.expected, 'copy', 'copies')} found`)
  }
  if (send.prices > 0 && send.price_check !== null) {
    parts.push(`${send.price_check.matched.toLocaleString('en-US')} of ${count(send.price_check.expected, 'price change', 'price changes')} live`)
  }
  return parts.join(', ')
}

/** The upload TCGplayer never confirmed may still wait in its Staged list (`STAGED_WARNING`). SAID FOR AS
 *  LONG AS THE RECEIPT IS DRAWN, before the check and after it, beside Take back too (the round-2
 *  review, F3): nothing here can see that upload leave Staged, and publishing it by hand after
 *  a take-back would list the same copies twice. */
function StagedWarning({ send }: { readonly send: SendSummary }) {
  /* A TAKEN-BACK WARNING SAYS IT TOO (`TakenBackWarning`), so while that one stands the receipt leaves it to it. */
  if (!send.staged || send.warning === 'staged' || send.warning === 'rolled_back') return null
  return <p className="send-staged">{STAGED_WARNING}</p>
}

/** A TAKEN-BACK RECEIPT'S WARNING, until the owner dismisses it (the round-3 review, H2). The
 *  moment after Take back is the one it matters most: the copies are on the list again, so the
 *  old upload published by hand, or the old file uploaded, would list them twice. */
function TakenBackWarning({
  send,
  answered,
  dismiss,
  dismissing,
}: {
  readonly send: SendSummary
  /** The Take Back answer for this send stands above, and it says the copies are back. */
  readonly answered: boolean
  readonly dismiss: (stamp: string) => void
  readonly dismissing: boolean
}) {
  /* ON A PHONE IT FOLDS TO ONE LINE (round 5): two open warnings stood half the screen high in
     the sticky bar. The line is the warning itself, and it opens to the rest. It never folds
     away: only Dismiss takes it off the card, as round 4 ruled. */
  const [open, setOpen] = useState(false)
  if (send.warning === null) return null
  /* A DOWNLOADED FILE DRAWN FROM `staged` CARRIES BOTH DANGERS: the file is still on the Mac, and
     what was uploaded from it may still wait in Staged. */
  const stagedFile = send.warning === 'staged' && send.kind === 'download'
  const line = stagedFile
    ? 'Do not upload or publish the file.'
    : send.warning === 'staged'
      ? 'Do not publish the upload.'
      : send.warning === 'rolled_back'
        ? 'Check the Staged list.'
        : 'Do not upload the old file.'
  /* NO TIME WHILE THE RECEIPT STILL HOLDS SOME COPIES: only those taken back are on the list. */
  const partly = send.taken_back_at === null
  /* FEWER BACK THAN THE SEND CARRIED reads "some": copies found, or on an open order, stay out. A receipt with no
     count per card has only what its check found to go by. */
  const returned = send.taken_back_copies ?? null
  const some = partly || (returned === null ? (send.check?.found ?? 0) > 0 : returned < send.copies)
  const back = answered ? '' : ` ${some ? 'Some of its' : 'Its'} copies are back on the list.`
  const head =
    send.warning === 'rolled_back'
      ? `Upload rolled back at ${clockTime(send.taken_back_at)}.`
      : partly
        ? 'Some copies taken back.'
        : `Copies taken back at ${clockTime(send.taken_back_at)}.`
  return (
    <Notice
      tone="warn"
      compact
      className={open ? 'send-standing send-taken-back send-fold-open' : 'send-standing send-taken-back'}
      title={
        <>
          <span className="send-fold-wide">{head}</span>
          <button type="button" className="send-fold" aria-expanded={open} onClick={() => setOpen((was) => !was)}>
            <span className="send-fold-line">{line}</span>
            <Icon name={open ? 'chevronUp' : 'chevronDown'} size={16} />
          </button>
        </>
      }
      action={
        <IconButton icon="x" label="Dismiss" busy={dismissing} disabled={dismissing} onClick={() => dismiss(send.stamp)} />
      }
    >
      {stagedFile
        ? `Do not upload the file written at ${clockTime(send.at)}. ${STAGED_WARNING}${back}`
        : send.warning === 'staged'
          ? STAGED_WARNING
          : send.warning === 'rolled_back'
            ? /* A ROLLBACK'S ANSWER IS NOT PROOF: TCGplayer said the upload is gone, and nothing
                 here has seen that proved, so the upload MAY still wait there. */
              STAGED_WARNING
            : `Do not upload the file written at ${clockTime(send.at)}.${back}`}
    </Notice>
  )
}

/** One receipt, in one sentence and at most one list. `takeBack` is drawn only when the server
 *  says the copies are takeable, which it says only after a check past the wait. */
function SendStanding({
  send,
  takeBack,
  takingBack,
  sendAnyway,
  unlocked,
  answerNames,
  older,
  fetched,
  fetching,
  fetchOrders,
}: {
  readonly send: SendSummary
  readonly takeBack: (stamp: string) => void
  readonly takingBack: boolean
  /** The warning's own way past the lock (R15): held by the page for this send, never stored. */
  readonly sendAnyway?: (stamp: string) => void
  /** That way was pressed, so it is not offered again. */
  readonly unlocked: boolean
  /** The cards the Take Back answer above names for this send, which the receipt does not name twice. */
  readonly answerNames: MissingRows
  /** A send pressed before the last one: it does not call itself the last, and it locks nothing. */
  readonly older: boolean
  /** This visit's Fetch Orders press on this receipt, and whether any is running. */
  readonly fetched: OrderFetch | undefined
  readonly fetching: boolean
  readonly fetchOrders: (send: SendSummary) => void
}) {
  const kind = holds(send)
  const says = waitSays(send, fetched)
  const failed = fetchFailure(fetched)
  const unread = send.awaiting_order_read === true && fetched?.phase === 'done' ? fetched.unread : NO_ORDERS
  /* A RECEIPT THAT WAITS ON ITS ORDERS, or was fetched for this visit, keeps both presses' boxes. */
  const orderStep = send.awaiting_order_read === true || fetched !== undefined
  const copies = carried(send.copies, send.prices)
  /* A RECEIPT MAY NAME NO TAKE-OFF AT ALL, and only the take-off sentences read this. */
  const took = copiesOf(send.taken_off ?? 0)
  /* ONE CARD IS NAMED, so two take-offs waiting on the check do not read alike. Two cards are named by neither: one
     name over two cards' copies would be false. */
  const only = send.taken_off_names?.length === 1 ? send.taken_off_names[0] : undefined
  const tookOf =
    only === undefined ? (
      took
    ) : (
      <>
        {took} of <span data-typed>{only}</span>
      </>
    )
  /* NO COPY, NO TIME TO TAKE ONE BACK. */
  const safeAfter = send.copies > 0 && send.take_back_after ? `You can take them back after ${clockTime(send.take_back_after)}, once Banchi has checked.` : null
  /* THE TITLE OF A MIXED FILE COUNTS ONLY WHAT GOES LIVE, so its receipt says here, on every visit, that it takes copies off too. */
  const alsoTakes = kind !== 'takes' && send.taken_off > 0 ? `This file also takes ${took} off TCGplayer. ${stayHeld(send.taken_off, send.taken_down)}` : null
  /* A FILE NEVER SAVED IS FETCHED AGAIN FROM ITS RECEIPT, the one home of its links, so a reload or a lost reply keeps them. */
  const files =
    send.kind === 'download' && send.files.length > 0 ? (
      <span className="send-files">
        {send.files.map((file) => (
          <a key={file} className="bn-btn bn-btn-sm" href={sendFileUrl(send.stamp, file)} download={file}>
            <Icon name="download" size={14} />
            {file}
          </a>
        ))}
      </span>
    ) : null
  const action =
    send.takeable > 0 ? (
      <Button
        size="sm"
        busy={takingBack}
        disabled={takingBack}
        onClick={() => takeBack(send.stamp)}
      >
        {takeSays(send.takeable)}
      </Button>
    ) : undefined
  switch (send.state) {
    case 'sending': {
      /* A FILE THAT IS STILL BEING WRITTEN sends nothing to TCGplayer. */
      const file = send.kind === 'download'
      return (
        <Notice tone="info" compact className="send-standing send-sending" title={file ? 'Writing the file.' : kind === 'takes' ? `Taking ${took} off TCGplayer.` : send.copies > 0 ? `Sending ${copies} to TCGplayer.` : 'Sending to TCGplayer.'}>
          Started at {clockTime(send.at)}. {file ? 'The file shows here once it is written.' : 'The result shows here when TCGplayer answers.'}
        </Notice>
      )
    }
    case 'unknown': {
      /* A PRESS THAT STOPPED BEFORE IT SENT (the round-2 review, F1) is still held until the
         check, and says so plainly rather than "they may be live". */
      const before = send.staged ? STAGED_WARNING : send.unknown?.stage === 'deciding' ? 'Banchi stopped partway through this send.' : null
      const oneCard = kind === 'prices' && send.prices === 1
      const maybe = kind === 'none' ? 'It may have gone through.' : oneCard ? 'It may be live.' : 'They may be live.'
      const oneOff = send.taken_off === 1
      const lead = kind === 'takes' ? [before, `${oneOff ? 'It' : 'They'} may still be for sale.`].filter(Boolean).join(' ') : (before ?? maybe)
      const out = kind === 'takes' ? `no send takes ${oneOff ? 'it' : 'them'} off again.` : kind === 'none' ? 'its cards stay out of every send.' : oneCard ? 'this card stays out of every send.' : 'they stay out of every send.'
      /* Where Banchi's own record is what failed, TCGplayer is not named for it. */
      const ours = send.unknown?.silent === 'banchi'
      const who = ours ? 'Banchi could not record' : 'TCGplayer has not confirmed'
      const title =
        kind === 'takes' ? <>{who} that {tookOf} came off.</> : kind === 'none' ? `${who} this send.` : `${who} ${ours ? 'the send of ' : ''}${copies}.`
      return (
        <Notice tone="warn" compact className="send-standing send-unknown" title={title}>
          {lead}{' '}
          {send.held
            ? `Until Banchi checks, after ${clockTime(send.check_after)}, ${out}`
            : `Banchi checks after ${clockTime(send.check_after)}.`}
          {send.copies > 0 ? ' Any not found can come back then.' : null}
        </Notice>
      )
    }
    case 'written':
      return (
        <Notice
          tone="warn"
          compact
          className={`send-standing send-unconfirmed${send.files.length === 1 && action === undefined ? ' send-one-file' : ''}`}
          title={kind === 'takes' ? <>Take-off of {tookOf} written, not confirmed at TCGplayer</> : `${copies} written, not confirmed at TCGplayer`}
          action={
            files === null && action === undefined ? undefined : (
              <>
                {files}
                {action}
              </>
            )
          }
        >
          {[safeAfter, alsoTakes].filter(Boolean).join(' ') || null}
        </Notice>
      )
    case 'waiting':
      if (send.turned_away > 0 && send.accepted !== null) {
        return (
          <Notice tone="warn" compact className="send-standing send-turned-away" title={`TCGplayer took ${send.accepted} of ${count(send.rows, 'card', 'cards')}.`}>
            {/* NO CHECK NAMES A TAKE-OFF ROW, and TCGplayer says only how many rows it turned away, so a press that took held
                cards off promises no names. A take-off stays outstanding until the check, so no send before it writes a second row. */}
            {(send.taken_down ?? 0) > 0
              ? `Banchi checks TCGplayer again after ${clockTime(send.check_after)}. ${lapsedLine(send, 'first send after that check')}`
              : kind === 'takes'
              ? `Banchi checks TCGplayer again after ${clockTime(send.check_after)}. Any still for sale go with your first send after that check.`
              : send.taken_off > 0
                ? `Banchi checks TCGplayer again after ${clockTime(send.check_after)}. Any held copies still for sale go with your first send after that check.`
                : kind === 'prices'
                  ? `Banchi names the rest after ${clockTime(send.check_after)}.`
                  : `Banchi names the rest after ${clockTime(send.check_after)}, and they can come back to the list then.`}
          </Notice>
        )
      }
      return (
        <Notice tone="ok" compact className="send-standing" title={kind === 'takes' ? <>{tookOf} came off TCGplayer at {clockTime(send.published_at)}.</> : `${copies} went live at ${clockTime(send.published_at)}.`}>
          {/* A MASTER-SET PULL'S CARD WAS RETIRED, so it is not held in a box. */}
          {kind === 'takes' && !send.master_set_pull ? `${stayHeld(send.taken_off, send.taken_down)} ` : null}
          Banchi checks TCGplayer again after {clockTime(send.check_after)}.
        </Notice>
      )
    case 'checked':
      /* A RECEIPT THAT NAMES NOTHING HAS NOTHING FOUND TO REPORT. */
      if (send.check === null || kind === 'none') return null
      if (kind === 'takes') {
        /* "THEY ARE OFF" ONLY WHEN EVERY ONE LANDED. One still for sale is owed again, and the press lights for it. */
        return send.take_lapsed ? null : (
          <Notice tone="ok" compact className="send-standing" title={<>{tookOf} {send.taken_off === 1 ? 'is' : 'are'} off TCGplayer.</>}>
            Checked {atClockTime(send.checked_at)}.
          </Notice>
        )
      }
      /* A TAKE-OFF THAT DID NOT LAND is owed again, so the send is not called live. */
      return (
        <Notice
          /* A CHECKED RECEIPT CAN STILL OFFER COPIES: it takes a shortfall of the same card that
             its own copies cover. */
          tone={send.take_lapsed || send.takeable > 0 ? 'warn' : 'ok'}
          compact
          className="send-standing"
          title={send.take_lapsed ? ((send.taken_down ?? 0) > 0 ? 'Not every copy came off TCGplayer.' : 'Not every held card came off TCGplayer.') : older ? 'An earlier send is live.' : 'Your last send is live.'}
          action={
            fetched === undefined ? (
              action
            ) : (
              <>
                <OrdersPress send={send} fetched={fetched} fetching={fetching} fetchOrders={() => fetchOrders(send)} take={action} />
                {older ? null : <Held words="Send Anyway" className="bn-btn bn-btn-quiet bn-btn-sm" />}
              </>
            )
          }
        >
          {foundLine(send)} at TCGplayer, checked {atClockTime(send.checked_at)}.
          {send.take_lapsed ? ` ${lapsedLine(send, 'next send')}` : null}
          <OtherSendShort send={send} />
          <StagedWarning send={send} />
          {fetched === undefined ? null : (
            <>
              <MissingList send={send} kept={fetched.rows} />
              <WaitLine says={says} unread={unread} failed={failed} />
            </>
          )}
        </Notice>
      )
    case 'short':
      /* A TAKE-OFF THAT DID NOT LAND has no receipt: the press lights again with the count. */
      if (kind === 'takes') return null
      return (
        <Notice
          tone="warn"
          compact
          className="send-standing send-short-check"
          title={older ? 'An earlier send is not all there yet.' : 'Your last send is not all there yet.'}
          action={
            <>
              {files}
              {orderStep ? <OrdersPress send={send} fetched={fetched} fetching={fetching} fetchOrders={() => fetchOrders(send)} take={action} /> : action}
              {sendAnyway === undefined ? null : unlocked ? (
                /* Its box stays, so no press beside it moves (D313). */
                <Held words="Send Anyway" className="bn-btn bn-btn-quiet bn-btn-sm" />
              ) : (
                <Button variant="quiet" size="sm" onClick={() => sendAnyway(send.stamp)}>
                  Send Anyway
                </Button>
              )}
            </>
          }
        >
          {send.check === null ? (
            'Banchi has not finished checking what TCGplayer holds.'
          ) : (
            <>
              {foundLine(send)} at TCGplayer, checked {atClockTime(send.checked_at)}.
            </>
          )}
          <StagedWarning send={send} />
          <MissingList send={send} kept={fetched?.rows} elsewhere={answerNames} />
          <OtherSendShort send={send} />
          <PriceMisses send={send} />
          {orderStep ? <WaitLine says={says} unread={unread} failed={failed} /> : null}
        </Notice>
      )
    case 'failed':
      /* ONLY A PRESS THE CHECK CLOSED IS SILENT ELSEWHERE: every other failure answered its own press. */
      return send.failure?.code !== STOPPED ? null : (
        <Notice tone="warn" compact className="send-standing send-stopped" title="Nothing was sent.">
          Banchi stopped before your last send counted a copy.
        </Notice>
      )
    default:
      return null
  }
}

/** The failure a check writes on a press that stopped before it counted a copy (`server/send_routes.py` `_close_uncounted`). */
const STOPPED = 'send_stopped'

/** Is this such a press, closed within the day a settled send stands for? */
const stoppedLately = (send: SendSummary | undefined): boolean =>
  send !== undefined && send.state === 'failed' && send.failure?.code === STOPPED && Date.now() - Date.parse(send.taken_back_at ?? '') < STANDS_MS

/** A receipt that is running, not confirmed, or offers copies back. */
const toSettle = (send: SendSummary): boolean =>
  send.takeable > 0 || send.state === 'sending' || send.state === 'unknown' || send.state === 'written'

const waitsOnOrders = (send: SendSummary): boolean => send.state === 'short' && send.awaiting_order_read === true

/** A short receipt whose cards are not judged yet: a missing card that no other send offers. */
const unjudged = (send: SendSummary): boolean =>
  send.state === 'short' && (send.check?.missing ?? []).some((row) => row.offered_elsewhere !== true)

/** Receipts the owner still has to know about: one to settle, or a shortfall that waits on the
 *  orders. One this visit fetched orders for (`fetched`) stays until the screen is left. So does an
 *  older one whose cards are not judged yet, which names them nowhere else; the newest short one the
 *  card stands on by itself. Every one is kept, so none is out of reach (`drawnReceipts`). */
function openReceipts(sends: readonly SendSummary[], fetched: Readonly<Record<string, OrderFetch>>): SendSummary[] {
  return sends.filter((send, index) => toSettle(send) || waitsOnOrders(send) || fetched[send.stamp] !== undefined || (index > 0 && unjudged(send)))
}

/** The three receipts the bar draws, in the list's own order: those to settle first, then those
 *  fetched this visit, then those that wait on the orders, so none of the later takes an earlier's
 *  place. ONE WHOSE CARDS ARE ONLY NOT JUDGED YET NEVER TAKES A PLACE, however many are free: it has
 *  no press that ends it and no known end, so it stays behind "More Sends", its cards named there. */
function drawnReceipts(open: readonly SendSummary[], fetched: Readonly<Record<string, OrderFetch>>): SendSummary[] {
  const rank = (send: SendSummary) => (toSettle(send) ? 0 : fetched[send.stamp] !== undefined ? 1 : waitsOnOrders(send) ? 2 : 3)
  const three = new Set([...open].filter((send) => rank(send) < 3).sort((a, b) => rank(a) - rank(b)).slice(0, 3))
  return open.filter((send) => three.has(send))
}

/** A receipt with copies taken back, all of them or some, or a failed one whose upload was rolled back, keeps its warning until it
 *  is dismissed. The server says which (`warning`). */
const isWarned = (send: SendSummary): boolean => send.warning !== null

/** A last send that is not all there. Take-offs alone draw no receipt for it. */
const isShort = (send: SendSummary | undefined): boolean => send !== undefined && send.state === 'short' && holds(send) !== 'takes'

const NO_FETCHES: Readonly<Record<string, OrderFetch>> = {}

/** Does a receipt the card draws still ask something of him? The screen keeps the send bar for it
 *  when nothing else waits to send. A fetch or a check of this visit is a press, and `onPress` keeps the bar for it. */
export function receiptWaiting(sends: readonly SendSummary[]): boolean {
  const newest = sends[0]
  return (
    openReceipts(sends, NO_FETCHES).length > 0 ||
    sends.some(isWarned) ||
    isShort(newest) ||
    stoppedLately(newest) ||
    isShort(sends.find((send) => send.kind === 'send')) ||
    (newest !== undefined && newest.state === 'waiting' && newest.turned_away > 0 && newest.accepted !== null)
  )
}

export function SendCard({
  runs,
  carries,
  oneList,
  onNoFile,
  afterReload = 0,
  cards,
  carried = [],
  heldToQueue = false,
  settled,
  pricesRead,
  floor,
  onReadPrices,
  saveFailed,
  saveUnconfirmed,
  quantities,
  unsettled,
  owed,
  revision,
  held,
  read,
  onWent,
  onSent,
  onLapsed,
  onReread,
  onReadAfresh,
  onPress,
  readSaysIt = false,
  listed = [],
}: {
  /** Every live listing and the copies it shows, for what this send's cap would take off. */
  readonly listed?: ReadonlyArray<{ readonly sku: string; readonly copies?: number }>
  /** The screen already says that the sign-in stopped a live read, so this card's stopped live check is not said again. */
  readonly readSaysIt?: boolean
  /** The runs whose copies this send carries: the worklist's own list. */
  readonly runs: readonly string[]
  /** What this press does. The server decides against a fresh read; this is the screen's own account of it. */
  readonly carries: PressCarries
  /** On the one list a press with price changes ends "to TCGplayer". */
  readonly oneList: boolean
  /** A press or its receipt named these price changes as having no file to ride in: the screen leaves them out of the next
   *  press of the batches picked at this one. */
  readonly onNoFile: (cards: readonly NoFileCard[]) => void
  /** Price changes a reload would add to this press: the price list's line says them. */
  readonly afterReload?: number
  /** The names and facts the lists of cards draw. */
  readonly cards: PriceCards
  /** Kept suggestions on cards whose new copies go in this press. They travel with it and are counted nowhere. */
  readonly carried?: readonly PriceChange[]
  /** A card held for a disputed read is not in Review yet, and a send puts it there. */
  readonly heldToQueue?: boolean
  /** True when every price typed on the screen is saved. A press waits for it. */
  readonly settled: boolean
  /** Send and the file are off until the figures are `read`: they would carry a price the screen has not shown. */
  readonly pricesRead: PricesRead
  /** The store's floor, for the check result's words. */
  readonly floor: string
  /** Reads the figures again, after a read that failed. */
  readonly onReadPrices: () => void
  /** True when the last save failed. A press refuses rather than sending old prices. */
  readonly saveFailed: () => boolean
  /** True when that save got no answer (`gotNoAnswer`), so it may have committed: the press says so rather than that the prices could not be saved. */
  readonly saveUnconfirmed: () => boolean
  /** The numbers typed on the rows, read once, at the press. */
  readonly quantities: () => AskedByHand
  /** The press that is out and not settled, held by the screen (`useUnsettledPress`). */
  readonly unsettled: ReturnType<typeof useUnsettledPress>
  /** The master-set take-offs still owed, read by the screen with the worklist: it draws the bar
   *  while one is owed, even when nothing else waits to send. */
  readonly owed: OwedTakeOffs
  /** The digest of the typed prices the screen holds. Every press carries it, so none sends a price the screen never showed. */
  readonly revision: () => string
  /** The worklist is being read again, so its rows are not yet the ones a press would name: Send, the file press,
   *  Try Again and a send of refused or left-out prices are off. The owed take-offs, Take Back, Fetch Orders and
   *  Release name no row of the list and stay on. */
  readonly held: boolean
  /** Which read of the list is on screen. It moves when a new one lands, whichever press asked for it. */
  readonly read: number
  /** A send or a download of what was typed landed: what was typed is spent, and the worklist should read again.
   *  `asked` is what `quantities` answered at the press. `leftOut` is each card the answer says stayed out, whose typed
   *  quantity is not spent. `priced` is each card whose price the press sent. */
  readonly onSent: (asked: AskedByHand, leftOut: readonly string[], priced: readonly string[]) => void
  /** A send named cards with no tick to go on: the screen drops its own press on each. */
  readonly onLapsed: (skus: readonly string[]) => void
  /** A press that spent nothing typed (Take Back, the left-out prices again, a list that is behind): read the list again and keep what was typed. */
  readonly onReread: () => void
  /** The prices a confirmed send took to TCGplayer, with its receipt, before the list is read again. */
  readonly onWent: (prices: readonly Went[], stamp: string) => void
  /** Reads the prices again and drops what is not saved, on the press that says so. */
  readonly onReadAfresh: () => void
  /** A press that goes to TCGplayer, writes a file or releases a record began: the screen keeps this bar for its answer. */
  readonly onPress: () => void
}) {
  const live = useLiveCheck()
  const check = useMarkdownCheck()
  const reloadOwed = owed.reload
  /* A LIVE CHECK THAT ENDS MAY HAVE SETTLED A TAKE-OFF: read the owed list again. */
  const wasChecking = useRef(false)
  useEffect(() => {
    if (wasChecking.current && !live.checking) reloadOwed()
    wasChecking.current = live.checking
  }, [live.checking, reloadOwed])
  const whyId = useId()
  const unreadId = useId()
  /* A PRESS THAT IS OUT, until its answer, or for a lost answer a receipt or the lack of one (`pressOutcome`),
     settles it. Send, the file press and every resend are off till then, and what was typed stays. */
  const [pressOut, setPressOut] = unsettled
  const lost = pressOut?.lost ?? null
  const lostSays = pressOut === null || lost === null ? null : pressOutcome(live, pressOut.id, lost.after)
  const sendWaits = held || pressOut !== null
  /* A SEND STATUS THAT COULD NOT BE READ HOLDS SEND AND EVERY RESEND: what stands at TCGplayer is unknown. The owed
     take-off presses stay on. */
  const unread = live.unread !== null
  /* NOR DOES A LIST OF WHAT COMES OFF THAT COULD NOT BE READ: a send takes held copies off all the same, and the press could
     not name how many. */
  const sendUnread = unread || owed.failure !== null
  const stale = pricesRead !== 'read'
  /* One line says why Send is off, in the one place kept for it: the send status first. */
  const offLine = unread
    ? lost === null
      ? 'Could not read your last sends, so Send is off.'
      : `Banchi does not know yet whether that ${pressOut?.download ? 'file was written' : 'send went'}, so Send is off.`
    : pricesRead === 'unread'
      ? 'Could not read your new prices, so Send is off.'
      : sendUnread
        ? 'Could not read what comes off, so Send is off.'
        : null
  const [rereading, setRereading] = useState(false)
  const reread = async () => {
    setRereading(true)
    await refreshLive()
    setRereading(false)
  }
  const [passed, setPassed] = useState<readonly string[]>([])
  /* THIS VISIT'S FETCH ORDERS PRESSES, by receipt. */
  const [fetches, setFetches] = useState<Readonly<Record<string, OrderFetch>>>({})
  const [phase, setPhase] = useState<'idle' | 'waiting' | 'sending' | 'downloading'>('idle')
  const [intent, setIntent] = useState<'send' | 'download'>('send')
  const [failure, setFailure] = useState<PressFailure | null>(null)
  const [seenRead, setSeenRead] = useState(read)
  if (seenRead !== read) {
    setSeenRead(read)
    if (failure !== null && ANSWERED_BY_A_READ.has(failure.code)) setFailure(null)
  }
  const [capText, setCapText] = useState('')
  const [takeDown, setTakeDown] = useState(false)
  const { copies, prices: priceChanges, moves: liveMoves } = carries
  /* The copies held cards still have for sale, which this press takes off. */
  const heldCopies = copiesTaken(carries.takes)
  /* WHAT THIS SEND'S CAP WOULD TAKE OFF. A held card comes off whole, one waiting take-off is enough, and a card whose
     price or live copies this press names is left for a later one (`cli/cmd_emit.py` `_takeoffs`). */
  const cap = capText === '' ? undefined : Number(capText)
  const over = useMemo(() => {
    if (cap === undefined) return { copies: 0, cards: 0, held: 0, later: 0 }
    const held = new Set(owed.held.map((card) => card.sku))
    const left = new Set([
      ...[...owed.held, ...owed.unfiled].map((card) => card.sku),
      ...owed.outstanding,
      ...[...priceChanges, ...carried, ...liveMoves].map((change) => change.sku),
    ])
    const over = listed.filter((one) => (one.copies ?? 0) > cap)
    const above = over.filter((one) => !left.has(one.sku))
    const whole = over.filter((one) => held.has(one.sku)).length
    return {
      copies: above.reduce((sum, one) => sum + (one.copies ?? 0) - cap, 0),
      cards: above.length,
      held: whole,
      later: over.length - above.length - whole,
    }
  }, [cap, listed, owed.held, owed.unfiled, owed.outstanding, priceChanges, carried, liveMoves])
  const trimCopies = takeDown ? over.copies : 0
  const offCopies = heldCopies + trimCopies
  /* A RECORD THAT CANNOT BE READ REFUSES EVERY SEND, FILE AND RESEND (`server/send_routes.py` `_refuse_unreadable_claim`). */
  const unreadable = (live.status?.unreadable ?? []).length > 0
  /* A missing TCGplayer sign-in stops a send, a Refresh or a take-off, and one press answers it (`SignIn.tsx`).
     One hook for all, so a save answers all. A refusal that a save answered, here or on another press, is not
     drawn as stopped again: this card's own save keeps its receipt and Try Again while it stands. */
  const sendStopped = failure !== null && needsSignIn(failure.code) ? failure : null
  const liveExpired = live.failure !== null && needsSignIn(live.failure.code) ? live.failure : null
  /* A FETCH ORDERS PRESS THE SIGN-IN STOPPED, answered by the same press beside its own. */
  const fetchStops = Object.entries(fetches).flatMap(([stamp, one]) =>
    one.phase === 'failed' && needsSignIn(one.failure.code) ? [{ stamp, failure: one.failure }] : [],
  )
  const stopped = sendStopped ?? fetchStops[0]?.failure ?? liveExpired
  const owedStopped = owed.owed.some((entry) => entry.state === 'no_session') ? 'owed' : null
  /* A take-off press that the sign-in stopped: the owed list may still draw its entry as offered. */
  const [takeOffStopped, setTakeOffStopped] = useState(false)
  const signIn = useSignIn(stopped ?? owedStopped, stopped !== null || takeOffStopped || owedStopped !== null)
  const expired = sendStopped !== null && !signIn.answeredElsewhere(sendStopped) ? sendStopped : null
  const fetchExpired = fetchStops.filter((one) => !signIn.answeredElsewhere(one.failure))[0]
  const liveAnswered = liveExpired !== null && (readSaysIt || expired !== null || fetchExpired !== undefined || signIn.answeredElsewhere(liveExpired))
  const [sent, setSent] = useState<SendSummary | null>(null)
  /* WHAT THE PRESS DID TO THE KEPT SUGGESTIONS (a price that moved, one left out), answered with this visit's own press. */
  const [answered, setAnswered] = useState<SendAnswer | null>(null)
  /* CARDS WITH NO TICK TO SEND ON, since the last press that answered: a left-out price of one is not offered again,
     because that press would only be refused. */
  const [lapsed, setLapsed] = useState<readonly string[]>([])
  /* A card drawn again while a file press is out draws that press where it was made. */
  const [downloadOpen, setDownloadOpen] = useState(pressOut?.download ?? false)
  /* ON A PHONE THE BAR IS ONE LINE (D277, Q4): the press, and a More press that opens the two
     quiet doors beneath it. Above a phone the doors are always drawn and More is not. */
  const [moreOpen, setMoreOpen] = useState(false)
  const [split, setSplit] = useState(pressOut?.split ?? false)
  const [takingBack, setTakingBack] = useState(false)
  /* WHAT THE LAST TAKE BACK MOVED, by the server's own count, and the receipt it answered with.
     `before` is the status read the card held then, which does not know of the press yet, and `known` the sends it
     listed: a send above them is a later press. */
  const [tookBack, setTookBack] = useState<{ readonly moved: number; readonly answer: SendSummary; readonly before: unknown; readonly known: ReadonlySet<string> } | null>(null)
  /* THE RECEIPTS PAST THE NEWEST THREE, behind one press. */
  const [olderOpen, setOlderOpen] = useState(false)
  const [dismissing, setDismissing] = useState(false)
  /* A RECORD THE SERVER CANNOT READ (DEBT59): the first press arms it, the second releases it,
     and the release stays undoable until the card is left. */
  const [armed, setArmed] = useState<string | null>(null)
  const [freed, setFreed] = useState<string | null>(null)
  const [releasing, setReleasing] = useState(false)
  /* A TAKE-OFF PRESS RUNS (`all`, or one entry's key): the sends share one guard, so Send and Download wait for it. */
  const [taking, setTaking] = useState<string | null>(null)
  /* A TAKE BACK OR A DISMISS THAT FAILED IS ITS OWN LINE, never the press's failure: that one
     offers "Try Again", which SENDS, and says the copies are back on the list. */
  const [undoFailure, setUndoFailure] = useState<{ title: string; failure: Failure } | null>(null)
  /* WHAT THE OWNER CONFIRMED AFTER A REFUSAL (round 7, R6-1): the live price each named price
     is now measured against, and each move of live copies they agreed to. Spent by a send. */
  const [confirmed, setConfirmed] = useState<{ was: Record<string, string | null>; moves: Record<string, LiveMove> }>({
    was: {},
    moves: {},
  })
  /* A PRESS OF THE LEFT-OUT PRICES ALONE (D273: a price TCGplayer moved is left out,
     the rest goes, and the owner may send it again at the live price). Null is the whole press. */
  const [only, setOnly] = useState<readonly PriceChange[] | null>(null)

  /* WHAT A PRESS THAT WENT DOES TO THE SCREEN, off its own answer or off the receipt that stands in for a lost one. */
  const went = useCallback(
    (out: PressOut, answer: SendAnswer) => {
      if (!out.download && answer.send.published_at) onWent(wentPrices([...out.prices, ...out.moves], answer), answer.send.stamp)
      setSent(answer.send)
      setAnswered(answer)
      setLapsed(lapsedCards(answer))
      onLapsed(lapsedCards(answer))
      out.onNoFile(answer.send.prices_left.flatMap((note) => (note.why === 'no_file' || note.why === 'no_game' ? [{ sku: note.sku, why: note.why }] : [])))
      setFailure(null)
      if (out.alone) {
        setOnly(null)
        onReread()
        return
      }
      setConfirmed({ was: {}, moves: {} })
      /* THE CAP WAS THIS SEND'S ALONE (D7). */
      setCapText('')
      setTakeDown(false)
      /* A LISTING WHOSE PRICE MOVED AT TCGPLAYER KEPT ITS NEW COPIES BACK TOO, and only the receipt names it. */
      const leftOut = [
        ...(answer.left_out ?? []).map((row) => row.sku),
        ...answer.send.prices_left.filter((note) => note.why === 'live_moved').map((note) => note.sku),
      ]
      const unpriced = new Set([...leftOut, ...(answer.held ?? []), ...answer.send.prices_left.map((note) => note.sku)])
      onSent(out.asked, leftOut, out.prices.map((change) => change.sku).filter((sku) => !unpriced.has(sku)))
    },
    [onWent, onSent, onLapsed, onReread],
  )
  /* A PRESS THAT WAS REFUSED, OR WENT NOWHERE: said, and each tick it can no longer use is dropped. */
  const refuse = useCallback(
    (said: PressFailure) => {
      setFailure(said)
      const none = lapsedCards(said.data, said.code)
      setLapsed((was) => [...was, ...none])
      onLapsed(none)
      /* COPIES IN AN EARLIER FILE ARE NOT READY: a tab read before that file still offers them. A take-off alone
         offered none, and the owed list was read again with the press. No other refusal reads the whole list: that would
         take the Undo of his typed prices away, and this answer with a bar that has nothing left to send. The press's
         own round (`afterWrite`) lays the counts of cards that wait in Review. */
      if (said.code === 'copies_in_file' && (said.press?.copies ?? 0) > 0) onReread()
    },
    [onLapsed, onReread],
  )

  /* A CARD DRAWN AGAIN HAS FORGOTTEN WHICH PRESS IT WAS, and Try Again repeats it: a file press must not send. */
  const sayRefused = useCallback(
    (out: PressOut, said: PressFailure) => {
      setIntent(out.download ? 'download' : 'send')
      setOnly(out.alone ? out.prices : null)
      refuse(said)
      /* A REFUSAL THAT SAYS A NEW PRICE HAS NO FILE CARRIES THOSE CARDS' SKUS (`server/send_routes.py`
         `_with_beside`): all of them in `no_file`, and in `no_game` the ones with no game. Its words name cards, and a
         name is not one card, so the words are never read. */
      const unfiled = said.data as { no_file?: readonly string[]; no_game?: readonly string[] } | undefined
      if (unfiled?.no_file !== undefined) {
        const gameless = new Set(unfiled.no_game)
        out.onNoFile(unfiled.no_file.map((sku) => ({ sku, why: gameless.has(sku) ? 'no_game' : 'no_file' })))
      }
    },
    [refuse],
  )
  /* A REFUSAL STAYS WITH ITS PRESS UNTIL A CARD SAYS IT: the card that pressed may be gone when the answer comes. */
  useEffect(() => {
    if (pressOut === null || pressOut.refused === undefined) return
    setPressOut(null)
    sayRefused(pressOut, pressOut.refused)
  }, [pressOut, setPressOut, sayRefused])

  /* A LOST PRESS IS SETTLED BY WHAT THE RECEIPTS SAY OF ITS OWN ID. A send that ended unconfirmed counts as gone: its
     copies are held, so the numbers typed for it must not ride a second press. */
  useEffect(() => {
    if (pressOut === null || pressOut.lost === null || lostSays === null || lostSays === 'running' || lostSays === 'unread') return
    setPressOut(null)
    /* The press's own re-read ran when the answer was lost, which may be before the send ended. */
    reloadOwed()
    if (lostSays !== 'nothing' && lostSays.state !== 'failed') {
      went(pressOut, { ...lostSays.kept_suggestions, send: lostSays, console: '' })
      return
    }
    const why = lostSays === 'nothing' ? null : lostSays.failure
    const { failure: said } = pressOut.lost
    sayRefused(pressOut, why === null ? said : { code: why.code, message: why.message, kind: 'refusal', press: said.press })
  }, [pressOut, setPressOut, lostSays, went, sayRefused, reloadOwed])

  /* THE PRESS WAITS FOR THE SAVE RATHER THAN RACING IT: the server writes the file from the
     prices on disk, so a press with a save in flight would send the price before the last one
     typed. `waiting` until the screen is settled, then one request. */
  useEffect(() => {
    if (phase !== 'waiting') return
    if (saveFailed()) {
      setPhase('idle')
      setFailure(
        saveUnconfirmed()
          ? /* NO MESSAGE: it would be drawn as the server's words, and the server said nothing. */
            { code: UNCONFIRMED_SAVE_CODE, message: '', kind: 'refusal' }
          : { code: 'answers_not_saved', message: 'Your prices could not be saved. Fix the error above and press again.', kind: 'refusal' },
      )
      return
    }
    if (pricesRead === 'unread') {
      setPhase('idle')
      return
    }
    if (!settled || pricesRead !== 'read') return
    const download = intent === 'download'
    setPhase(download ? 'downloading' : 'sending')
    /* TAKEN AT THE PRESS: the lists read again after a refusal, and its words must not move with them. */
    const press: Carried = {
      copies: only !== null ? 0 : copies,
      prices: only !== null ? only.length : priceChanges.length,
      takeOff: heldCopies,
      download,
    }
    /* So are the typed numbers: he can show other batches, tick a card or type a new number while the send is out. */
    const asked = quantities()
    /* THIS PRESS'S OWN ID, which its receipt gives back: another tab's send is never taken for it. */
    const id = newCaptureId()
    let sending: PressOut = { id, asked, download, split: download && split, alone: false, prices: [], moves: [], onNoFile }
    setPressOut({ ...sending, lost: null })
    void (async () => {
      try {
        /* THE LEFT-OUT PRICES ALONE: no run, no live-copy move, each against the live price the owner was shown. */
        if (only !== null && !download) {
          sending = { ...sending, alone: true, prices: only }
          const answer = await afterWrite(() => sendCopies([], { prices: only, revision: revision(), pressId: id }), sendKind)
          went(sending, answer)
          setPressOut(null)
          return
        }
        const prices = [...priceChanges, ...carried].map((change) =>
          change.sku in confirmed.was ? { ...change, was: confirmed.was[change.sku] ?? null } : change,
        )
        const moves = [
          ...liveMoves.filter((move) => !(move.sku in confirmed.moves)),
          ...Object.values(confirmed.moves),
        ]
        /* KEPT SUGGESTIONS ALONE NEED NO RUN: each is a price-only row on a listing that is already live. */
        /* THE OWED TAKE-OFFS AND THE PRICES ARE READ AGAIN WHATEVER THE SEND CAME TO (`afterWrite`, D73): a send the server failed may still have gone. */
        sending = { ...sending, prices, moves }
        const answer = await afterWrite(() =>
          !download && cap === undefined && runs.length === 0 && moves.length === 0 && prices.length > 0 && prices.every((one) => one.source === 'suggested')
            ? sendSuggestions(prices, revision(), id)
            : sendCopies(runs, { download, splitThreshold: download && split, quantities: asked.sent, cap, takeDown, prices, moves, revision: revision(), pressId: id }),
          sendKind,
        )
        went(sending, answer)
        setPressOut(null)
      } catch (err) {
        const failed = describeFailure(err)
        const said = { ...failed, noAnswer: sendGotNoAnswer(failed), press }
        /* THE ANSWER NEVER ARRIVED, so nothing is said of the press until its receipt is read. */
        const after = await readIfUnanswered(failed)
        setPressOut(after === null ? { ...sending, lost: null, refused: said } : { ...sending, lost: { after, failure: said } })
      } finally {
        setPhase('idle')
        void refreshLive()
      }
    })()
  }, [phase, settled, pricesRead, saveFailed, saveUnconfirmed, intent, only, runs, split, quantities, priceChanges, carried, liveMoves, confirmed, revision, went, copies, heldCopies, setPressOut, onNoFile, cap, takeDown])

  const press = (next: 'send' | 'download', rows: readonly PriceChange[] | null = null) => {
    setOnly(rows)
    setIntent(next)
    setFailure(null)
    setTookBack(null)
    setPhase('waiting')
    onPress()
  }

  /* ONE PRESS SENDS AGAIN WITH WHAT THE OWNER NOW SEES NAMED: each refused price against the
     live price shown, and each refused move of live copies as a move the button said. */
  const resend = (rows: readonly RefusedPrice[]) => {
    /* HIS PRESS ANSWERS FOR THE LIVE PRICE SHOWN, so a typed price stays in the send over it. */
    for (const row of rows) if (row.why === 'live_moved') agreeTyped(row.sku, row.live)
    /* A PRESS OF THE LEFT-OUT PRICES ALONE STAYS THAT PRESS: only its own rows go again, at the live price now shown. */
    if (only !== null) {
      press(
        intent,
        only.map((change) => {
          const moved = rows.find((row) => row.why === 'live_moved' && row.sku === change.sku)
          return moved === undefined ? change : { ...change, was: moved.live }
        }),
      )
      return
    }
    setConfirmed((held) => {
      const next = { was: { ...held.was }, moves: { ...held.moves } }
      for (const row of rows) {
        /* A LISTING ROW THAT MOVED AT TCGPLAYER (the button named a move of its live copies) is named again at the live price now shown.
           A typed price on a live card is told apart by the button's own moves, never by `copies`: a refusal carries the live count either way. */
        if (row.why === 'live_moved' && row.price !== null && liveMoves.some((move) => move.sku === row.sku)) next.moves[row.sku] = { sku: row.sku, name: row.name, copies: row.copies, price: row.price, was: row.live }
        else if (row.why === 'live_moved') next.was[row.sku] = row.live
        /* A MOVE THE BUTTON DID NOT NAME, OR NAMED AT ANOTHER COUNT: named now at TCGplayer's own
           count of live copies (round 8, R7-3). */
        else if (row.price !== null) next.moves[row.sku] = { sku: row.sku, name: row.name, copies: row.copies, price: row.price, was: row.live }
      }
      return next
    })
    press(intent)
  }
  const offered = confirmable(failure)
  const joinOwed = failure?.code === 'join_first' ? (failure.data as { join?: JoinOwed } | undefined)?.join : undefined
  /* The failure's own Try Again repeats the press that failed: an unread send status holds a send alone. */
  const retryHeld = (sendUnread && intent === 'send') || stale || unreadable
  /* ONLY THE PRICES THE PRESS LEFT OUT, each at the live price the owner is shown, and no more: the
     rest of the press already went. A price keeps the source and kept tick the left-out note carries. */
  const resendLeft = (rows: readonly RefusedPrice[]) =>
    press(
      'send',
      rows.flatMap((row) => {
        if (row.price === null) return []
        return [
          {
            sku: row.sku,
            price: row.price,
            was: row.live,
            ...(row.source === undefined ? {} : { source: row.source }),
            ...(row.ticked === undefined ? {} : { ticked: row.ticked }),
          },
        ]
      }),
    )

  /* THE NEWEST RECEIPT IS WHAT THE CARD STANDS ON, unless this visit's own press is one the
     status read has not caught up with yet. The server lists receipts newest PRESS first; a stamp
     is never compared here, because two presses in one second order by a random tail (round 5).
     A settled send older than a day says nothing here: a clock time with no date on it would
     read as today's. */
  const newest = live.status?.sends[0] ?? null
  const caughtUp = sent === null || (live.status?.sends ?? []).some((send) => send.stamp === sent.stamp)
  const latest = newest !== null && caughtUp ? newest : sent
  const settledAt = Date.parse(latest?.checked_at ?? latest?.published_at ?? '')
  /* THIS VISIT'S OWN FILE IS ITS RECEIPT until the status read lists it, so a failed read keeps the link. */
  const unlisted = sent !== null && sent.kind === 'download' && !caughtUp ? [sent] : []
  const open = openReceipts([...unlisted, ...(live.status?.sends ?? [])], fetches)
  const warned = (live.status?.sends ?? []).filter(isWarned)
  const standing =
    latest === null || open.some((send) => send.stamp === latest.stamp)
      ? null
      : latest.state === 'waiting' || latest.state === 'short' || stoppedLately(latest)
        ? latest
        : latest.state === 'checked' && (namesUnpulled(latest) || (Number.isFinite(settledAt) && Date.now() - settledAt < STANDS_MS))
          ? latest
          : null
  /* A LOST PRESS THE SERVER STILL RUNS has no receipt until it has read TCGplayer. A card drawn again while a press's
     answer is still awaited says so too. */
  const awaited = phase === 'idle' && pressOut !== null && pressOut.lost === null && pressOut.refused === undefined
  const ownRuns = lostSays === 'running' || awaited
  /* A FILE PRESS IS NEVER DRAWN AS A SEND: its own press spins, and the words say that the file is being written. */
  const fileRuns = open.some((send) => send.state === 'sending' && send.kind === 'download') || (ownRuns && pressOut?.download === true)
  const sendRuns = open.some((send) => send.state === 'sending' && send.kind !== 'download') || (ownRuns && pressOut?.download === false)
  const running = sendRuns || fileRuns
  /* THE PRICES THE STANDING SEND LEFT OUT. A row that adds copies, and a card with no tick to send on, gets no press. */
  const movedPrices = standing === null ? [] : movedLeft(standing)
  const again = movedPrices.filter((row) => !lapsed.includes(row.sku))
  const noPress = standing === null ? [] : [...movedLeft(standing, true), ...movedPrices.filter((row) => lapsed.includes(row.sku))]
  /* A PRICE CHANGE WITH NO FILE STAYS OUT OF THE NEXT PRESS, so it is listed wherever this visit's receipt does not list
     it. A refusal's words name five cards and count the rest, so they list none. */
  const saidLeft = new Set(sent !== null && standing !== null && sent.stamp === standing.stamp ? standing.prices_left.map((note) => note.sku) : [])
  const staysOut = carries.leftOut.flatMap((change) =>
    saidLeft.has(change.sku) ? [] : [{ sku: change.sku, name: cards.get(change.sku)?.name ?? '', why: change.why, price: change.price }],
  )
  /* AN INCOMPLETE LAST SEND HOLDS THE PRESS (R14): Send stays off until the owner has seen what is
     missing, and the line beside it says why. */
  /* THE LOCK IS THE INCOMPLETE SEND ITSELF, NOT THE NEWEST RECEIPT (R15): a download writes a newer
     receipt and must not lift it. It lifts when the status finds every copy or the copies are taken back
     (the send's state changes), or when the owner presses Send Anyway on it (held in this page only). */
  const lastSend = (live.status?.sends ?? []).find((send) => send.kind === 'send') ?? null
  const blocking = lastSend !== null && lastSend.state === 'short' && !passed.includes(lastSend.stamp) ? lastSend : null
  const incomplete = blocking !== null
  /* THE BAR STAYS SHORT ENOUGH TO SEE PAST: it draws three receipts (`drawnReceipts`), and the one
     that holds Send, or held it until a Send Anyway of this visit, so that press moves no receipt.
     The rest open over the screen behind one press. */
  const three = drawnReceipts(open, fetches)
  const drawn = open.filter((send) => three.includes(send) || send.stamp === blocking?.stamp || passed.includes(send.stamp))
  const behind = open.filter((send) => !drawn.includes(send))
  /* EVERY RECEIPT'S COPIES SOLD AND SHIPPED WITH NO PULL, whatever its age or state, said in one line.
     It stays until those orders are marked. The line's box is held while a Fetch Orders press can
     still answer with such copies, and for the visit once it has said any, so neither the answer nor
     a stand-down that clears the line moves anything (D313). */
  const named = [...(live.status?.sends ?? []), ...(sent !== null && !caughtUp ? [sent] : [])]
  const saysShipped = named.some(namesUnpulled)
  const [saidShipped, setSaidShipped] = useState(false)
  if (saysShipped && !saidShipped) setSaidShipped(true)
  const shipped = saysShipped || saidShipped || named.some((send) => send.awaiting_order_read === true) || Object.keys(fetches).length > 0
  const busy = phase !== 'idle' || running || taking !== null
  /* A REFUSAL ON SCREEN WHOSE CAUSE STANDS silences "send again" on the last send's notes too. */
  const causeStands = failure !== null && CAUSE_STANDS.has(failure.code)
  /* A PRESS IS OFF while one runs, while the list is being read again (`held`), and while a lost one is not settled. */
  const off = busy || sendWaits
  const sendAgain = (
    <Button size="sm" icon="refresh" busy={busy} disabled={off || retryHeld} onClick={() => press(intent, only)}>
      Try Again
    </Button>
  )
  /* NOTHING READY, NOTHING TO PRESS (R4 F5): with no copy, no price change and no held card for
     sale the press could only be refused, so it is disabled until one of them is there. A card held
     for a disputed read and not yet in Review is the exception: the refused send is what puts it there. */
  const empty = copies === 0 && priceChanges.length === 0 && offCopies === 0 && !heldToQueue
  /* Only take-offs are owed: the press says how many copies come off. */
  const takeOnly = offCopies > 0 && copies === 0 && priceChanges.length === 0 && liveMoves.length === 0
  /* A SEND THAT ALSO SENDS SOMETHING NAMES WHAT COMES OFF, where its words would end "to TCGplayer". */
  const takeWords =
    offCopies > 0 ? (
      /* A narrow page above a phone draws none of it (`SendCard.css`): the line beside the press says how many come off. */
      <span className="send-press-takes">
        {', Take '}
        {whole(count(offCopies, 'Copy', 'Copies'))}
        {' Off'}
      </span>
    ) : null
  /* THE PRESS KEEPS ITS WORDS WHILE IT RUNS (D313: a press changes what is on the
     screen, never where the rest of it is). Its label named the live copies on two lines at a
     phone width and became one short line under the finger, so the sticky bar shrank and the
     press moved. `busy` draws the spinner on it; what the press is doing is said to a screen
     reader beside it, in a status that takes no room. */
  const doing =
    phase === 'waiting'
      ? 'Saving your prices…'
      : phase === 'sending' || sendRuns
        ? takeOnly
          ? `Checking TCGplayer, then taking ${offCopies === 1 ? 'it' : 'them'} off…`
          : 'Checking TCGplayer, then sending…'
        : phase === 'downloading' || fileRuns
          ? 'Writing the file…'
          : ''
  const label = takeOnly ? (
    <RestingLabel takeOff={offCopies} />
  ) : liveMoves.length > 0 ? (
    /* THE LIVE COPIES THE PRESS MOVES ARE NAMED ON IT: "Send 1 Copy, 2 Live Copies Move to $19.99". One element, so the
       price wraps with its words: the press is a flex box, where a figure on its own would sit apart. */
    <span>
      {'Send '}
      {pressCarries(copies, priceChanges.length, cap !== undefined)}
      {', '}
      <MovesPhrase moves={liveMoves} />
      {takeWords}
    </span>
  ) : priceChanges.length > 0 ? (
    /* A PRICE CHANGE IS NO COPY, so the two are counted apart. */
    <span>
      {'Send '}
      {pressCarries(copies, priceChanges.length, cap !== undefined)}
      {takeWords ?? (oneList ? ' to TCGplayer' : '')}
    </span>
  ) : copies > 0 ? (
    <span>
      {'Send '}
      {pressCarries(copies, 0, cap !== undefined)}
      {takeWords ?? ' to TCGplayer'}
    </span>
  ) : (
    <RestingLabel />
  )

  /* A CHECK CAN SETTLE THE RECEIPT THE BAR STANDS ON, so it is a press: its answer stays on screen. */
  const checkNow = () => {
    onPress()
    /* Only the line that stood at this press goes, and only where the status could be read. */
    const standing = failure !== null && ANSWERED_BY_A_REFRESH.has(failure.code) ? failure : null
    void live.checkNow().then(() => {
      if (standing !== null && liveState().unread === null) setFailure((was) => (was === standing ? null : was))
    })
  }
  /* ON A SEND REFUSED FOR AN OLD MARKET READING the live check writes today's readings, and the list is read again: a
     read of the list alone leaves the old reading in place. A check that fails keeps the refusal and says why below. */
  const refreshPrices = async () => {
    onPress()
    if ((await live.checkNow()) === null) return
    setFailure((now) => (now?.code === 'readings_stale' ? null : now))
    onReread()
  }

  const takeBack = async (stamp: string) => {
    setTakingBack(true)
    setUndoFailure(null)
    try {
      const { send, moved } = await takeBackSend(stamp)
      const before = liveState().status
      setTookBack({ moved, answer: send, before, known: new Set([stamp, ...(before?.sends ?? []).map((one) => one.stamp)]) })
      /* A CARD TAKEN BACK LEAVES THE ROWS A FETCH KEPT DRAWN: kept, it would read as found. */
      setFetches((was) => {
        const one = was[stamp]
        if (one === undefined) return was
        const still = one.rows.filter((row) => (send.check?.missing ?? []).some((now) => now.sku === row.sku))
        return { ...was, [stamp]: { ...one, rows: still } }
      })
      onReread()
    } catch (err) {
      const failed = describeFailure(err)
      const named = ['take_back_not_yet', 'take_back_held', 'already_taken_back', 'partly_taken_back'].includes(failed.code)
      setUndoFailure({ title: named ? refusalTitle(failed.code) : 'Banchi could not take these copies back.', failure: failed })
      /* "2 copies back on the list" of the press before would read as this one's answer. */
      setTookBack(null)
    } finally {
      setTakingBack(false)
      /* THE ANSWER IS SAID ABOVE THE RECEIPTS, so the older ones close off it. */
      setOlderOpen(false)
      void refreshLive()
    }
  }

  /* ONE PRESS FETCHES ONE BATCH OF ORDERS, every status, so a complete one is a sync and a
     shortfall that waited on it is judged (`D273`). The receipts are read again before it answers. */
  const fetchOrdersFor = async (send: SendSummary) => {
    const stamp = send.stamp
    const rows = fetches[stamp]?.rows ?? send.check?.missing ?? []
    const locked = (fetches[stamp]?.locked ?? false) || incomplete
    const set = (next: OrderFetch) => setFetches((was) => ({ ...was, [stamp]: next }))
    /* The bar may stand on this receipt alone, and the answer is drawn here. */
    onPress()
    set({ phase: 'busy', rows, locked })
    try {
      const batch = await afterWrite(() => fetchOrderBatch({ storeOrders: (orders) => ingestOrders(orders), nameBuyers: (names) => nameOrders(names) }))
      await refreshLive()
      if (batch === null) return
      /* ONE ROW PER ORDER, the fetch's and the store's refusals together, as Orders lists them. */
      const refused = [...(batch.found.unread ?? []), ...(batch.written?.unread ?? [])]
      const unread = [...new Map(refused.map((one) => [one.number || one.reason, one])).values()]
      set({ phase: 'done', rows, locked, at: new Date().toISOString(), unread, more: batch.found.remaining > 0 })
    } catch (err) {
      await refreshLive()
      const failure = describeFailure(err)
      set({ phase: 'failed', rows, locked, failure })
      /* The sign-in notice is drawn above the receipts: the older ones close off it. */
      if (needsSignIn(failure.code)) setOlderOpen(false)
    }
  }
  const fetching = Object.values(fetches).some((one) => one.phase === 'busy')
  /* A SEND PRESSED BEFORE THE LAST ONE. The list is newest press first. */
  const position = (stamp: string) => (live.status?.sends ?? []).findIndex((send) => send.stamp === stamp)
  /* WHAT THE TAKE BACK LEFT IS READ FROM THE NEWEST STATUS, never kept from the press's answer: a
     later read may offer those cards on a receipt, or find them. The answer stands until then. */
  const readSince = tookBack === null || live.status === tookBack.before ? [] : (live.status?.sends ?? [])
  const short = tookBack === null ? [] : stillShort(readSince.find((send) => send.stamp === tookBack.answer.stamp) ?? tookBack.answer, readSince)
  /* A SEND PRESSED SINCE, on another device, may hold the copies again. The answer then promises nothing of the next send,
     and keeps its box, so nothing moves. The list is newest press first. */
  const sentSince = tookBack !== null && readSince[0] !== undefined && !tookBack.known.has(readSince[0].stamp)
  const receipt = (send: SendSummary) => {
    const older = lastSend !== null && position(send.stamp) > position(lastSend.stamp)
    return (
      <SendStanding
        send={send}
        takeBack={(stamp) => void takeBack(stamp)}
        takingBack={takingBack}
        sendAnyway={older ? undefined : (stamp) => setPassed((was) => [...was, stamp])}
        unlocked={passed.includes(send.stamp)}
        answerNames={tookBack?.answer.stamp === send.stamp ? short : []}
        older={older}
        fetched={fetches[send.stamp]}
        fetching={fetching}
        fetchOrders={(one) => void fetchOrdersFor(one)}
      />
    )
  }
  const fetchPress =
    fetchExpired === undefined ? null : (
      <Button
        size="sm"
        icon="refresh"
        disabled={fetching}
        onClick={() => {
          const send = live.status?.sends.find((one) => one.stamp === fetchExpired.stamp)
          if (send !== undefined) void fetchOrdersFor(send)
        }}
      >
        Fetch Orders
      </Button>
    )

  const release = async (key: string) => {
    if (armed !== key) {
      setArmed(key)
      return
    }
    setReleasing(true)
    setUndoFailure(null)
    /* The bar may stand on this record alone, and its Undo is drawn here. */
    onPress()
    try {
      await releaseUnreadableClaim(key)
      setFreed(key)
      setArmed(null)
    } catch (err) {
      setUndoFailure({ title: 'Banchi could not release this record.', failure: describeFailure(err) })
    } finally {
      setReleasing(false)
      void refreshLive()
    }
  }

  const restore = async (key: string) => {
    setReleasing(true)
    setUndoFailure(null)
    try {
      await restoreUnreadableClaim(key)
      setFreed(null)
    } catch (err) {
      setUndoFailure({ title: 'Banchi could not put this record back.', failure: describeFailure(err) })
    } finally {
      setReleasing(false)
      void refreshLive()
    }
  }

  const dismiss = async (stamp: string) => {
    setDismissing(true)
    setUndoFailure(null)
    try {
      /* THE ANSWER IS THE RECEIPT AS IT NOW STANDS: folded in where this card holds it, and the
         receipts list is read again below. */
      const answer = await dismissSendWarning(stamp)
      setSent((prev) => (prev !== null && prev.stamp === answer.send.stamp ? answer.send : prev))
    } catch (err) {
      setUndoFailure({ title: 'Banchi could not dismiss this warning.', failure: describeFailure(err) })
    } finally {
      setDismissing(false)
      void refreshLive()
    }
  }

  return (
    <div className="send-card">
      <div className="send-act" data-more={moreOpen ? 'open' : undefined}>
        <Button
          variant="primary"
          size="lg"
          icon="send"
          className="pricing-emit send-press send-press-wide"
          busy={phase === 'sending' || (phase === 'waiting' && intent === 'send') || sendRuns}
          disabled={off || empty || incomplete || sendUnread || stale || unreadable}
          aria-describedby={[incomplete ? whyId : null, offLine !== null ? unreadId : null].filter(Boolean).join(' ') || undefined}
          onClick={() => press('send')}
        >
          {label}
        </Button>
        <span className="bn-sr" role="status">
          {doing}
        </span>
        <IconButton
          icon="more"
          label="More Send Options"
          className="send-more-press"
          aria-expanded={moreOpen}
          onClick={() => setMoreOpen((open) => !open)}
        />
        <Button
          variant="quiet"
          icon="download"
          className="send-door"
          aria-expanded={downloadOpen}
          disabled={busy}
          onClick={() => setDownloadOpen((open) => !open)}
        >
          {/* F5 verbiage cut: one word fits both the phone and the desk, so the
              UX-007 long/short split (once "Download the file instead" / "Download file")
              is gone with it. */}
          Download
        </Button>
        <Button variant="quiet" icon="refresh" className="send-door" busy={live.checking} disabled={live.checking} onClick={checkNow}>
          Refresh
        </Button>
        <SendCap cap={capText} onCap={setCapText} takeDown={takeDown} onTakeDown={setTakeDown} over={over} disabled={busy} />
        {/* SEND'S OWN REASON FOLLOWS EVERY PRESS OF THE ROW, so its arrival on a later read moves none of them (D313). */}
        {incomplete ? (
          <span id={whyId} className="send-why">
            Deal with your last send first.
          </span>
        ) : Object.values(fetches).some((one) => one.locked) ? (
          /* A fetch that lifted the lock keeps the line's box, so what is under the row does not move. One pressed
             with no lock holds no box, since adding it would move that. */
          <Held words="Deal with your last send first." className="send-why" />
        ) : null}
        <UnreadSlot className={offLine !== null ? 'send-unread' : markdownCheckClass(check.outcome)}>
          {offLine !== null ? (
            <>
              <Icon name="alert" size={16} />
              <span id={unreadId} className="send-why">
                {offLine}
              </span>
              {/* The notice of a failed read of what comes off carries its own press. */}
              {unread || pricesRead === 'unread' ? (
                <Button size="sm" icon="refresh" busy={unread && rereading} disabled={unread && rereading} onClick={unread ? () => void reread() : onReadPrices}>
                  {/* BESIDE A PRESS THAT MAY HAVE GONE, "again" must not read as sending again: it reads the receipts. */}
                  {unread && lost !== null ? 'Read Again' : 'Try Again'}
                </Button>
              ) : null}
            </>
          ) : (
            <MarkdownCheckEnd check={check} floor={floor} />
          )}
        </UnreadSlot>
      </div>

      {/* FIRST OF THE CARD'S NOTICES, so a receipt or a refusal that comes and goes draws under it and the line never moves. */}
      <OwedTakeOffsLine
        owed={owed.owed}
        lastRead={owed.lastRead}
        markPressRead={owed.markPressRead}
        taking={taking}
        locked={phase !== 'idle' || running}
        setTaking={(key) => {
          if (key !== null) onPress()
          setTaking(key)
        }}
        signIn={signIn}
        answersHere={expired === null && fetchExpired === undefined && (liveExpired === null || liveAnswered)}
        onSignInStop={() => setTakeOffStopped(true)}
      />
      <UnfiledHeld cards={owed.unfiled} />
      {owed.failure === null ? null : (
        <Retry
          compact
          className="send-failure"
          title="Banchi could not read the take-offs owed."
          code={owed.failure.code}
          detail={owed.failure.message}
          busy={owed.loading}
          onRetry={owed.reload}
        />
      )}

      {!downloadOpen ? null : (
        <div className="send-download">
          <label className="bn-check">
            <input type="checkbox" checked={split} onChange={(event) => setSplit(event.currentTarget.checked)} />
            <span>Split in two files at the floor</span>
          </label>
          <Button icon="download" busy={phase === 'downloading' || (phase === 'waiting' && intent === 'download') || fileRuns} disabled={off || stale || unreadable} onClick={() => press('download')}>
            {/* THE PRESS KEEPS ITS WORDS WHILE IT RUNS (D313): `busy` draws the
                spinner, and the status line above says what it is doing. */}
            {split ? 'Write the Two Files' : 'Write the File'}
          </Button>
        </div>
      )}

      <PricesList prices={priceChanges} moves={liveMoves} cards={cards} afterReload={afterReload} />

      <PricesLeft notes={staysOut} ahead cards={cards} />

      {offered.length > 0 ? (
        <ResendPrices rows={offered} busy={busy} held={sendUnread || sendWaits || stale || unreadable} onSend={() => resend(offered)} file={failure?.press?.download} />
      ) : failure === null ? null : failure.code === 'corpus_moved' || failure.code === 'suggestion_unticked' || failure.code === 'suggestion_changed' ? (
        <Refusal
          compact
          className="send-failure"
          title={refusalTitle(failure.code, failure.data, failure.noAnswer, failure.press)}
          code={failure.code}
          detail={failure.message}
          action={
            <Button
              size="sm"
              icon="refresh"
              /* THE NOTICE STANDS, ITS PRESS BUSY, UNTIL THE READ LANDS (`ANSWERED_BY_A_READ`). */
              busy={held ? 'labeled' : undefined}
              onClick={() => {
                /* Only a moved price file drops what is not saved, as the sentence under it says. */
                if (failure.code === 'corpus_moved') onReadAfresh()
                else onReread()
              }}
            >
              Read Prices Again
            </Button>
          }
        >
          {/* SAID BEFORE HE TYPES: every save after this refusal is refused too, and the read drops what it did not save. */}
          {failure.code === 'corpus_moved' ? 'Reading the prices again drops each price that could not be saved.' : null}
        </Refusal>
      ) : failure.code === 'readings_stale' ? (
        <Refusal
          compact
          className="send-failure"
          title={refusalTitle(failure.code, failure.data, failure.noAnswer, failure.press)}
          code={failure.code}
          detail={failure.message}
          action={
            <Button size="sm" icon="refresh" busy={live.checking} disabled={busy || live.checking} onClick={() => void refreshPrices()}>
              Refresh Prices
            </Button>
          }
        >
          {/* THE CARDS ARE NAMED IN THE OPEN: the server's sentence says which need a price from today. */}
          {refusedSays(failure.data)}
        </Refusal>
      ) : sendStopped !== null && expired === null ? (
        /* A SAVE MADE IN ANOTHER PLACE SENDS NOTHING: the stopped press stays said, with its own rows to send again. */
        <Notice tone="warn" compact className="send-failure" title={`Nothing was ${intent === 'download' ? 'written' : 'sent'}.`} action={sendAgain}>
          A new TCGplayer sign-in is saved, so press Try Again.
        </Notice>
      ) : expired !== null ? (
        <SignInNotice
          signIn={signIn}
          className="send-failure"
          stopped={`nothing was ${intent === 'download' ? 'written' : 'sent'}`}
          code={expired.code}
          detail={expired.message}
          /* With no saved sign-in a second press stops the same way, so it is offered once one is saved. */
          beside={isSignInExpired(expired.code) ? sendAgain : undefined}
          again={sendAgain}
        />
      ) : joinOwed !== undefined ? (
        <JoinFirst join={joinOwed} code={failure.code} detail={failure.message} busy={busy} onJoined={onReread} download={failure.press?.download} />
      ) : RETRYABLE.has(failure.code) ? (
        <Retry
          compact
          className="send-failure"
          title={refusalTitle(failure.code, failure.data, failure.noAnswer, failure.press)}
          code={failure.code}
          detail={failure.message}
          busy={busy}
          disabled={retryHeld || sendWaits}
          onRetry={() => press(intent, only)}
        />
      ) : failure.code === 'not_sendable' ? (
        /* THE PRICING STEP'S OWN SENTENCE names the cause and the next step, so it stands in the open. A fold is
           drawn only for words beside it: the bare code is none. */
        <Refusal
          compact
          className="send-failure"
          title={failure.press?.download ? 'Banchi could not write this file.' : 'Banchi could not make this send.'}
          code={(failure.data as { detail?: string } | undefined)?.detail ? failure.code : undefined}
          detail={(failure.data as { detail?: string } | undefined)?.detail}
        >
          {moneyRuns(failure.message)}
        </Refusal>
      ) : (
        <Refusal compact className="send-failure" title={refusalTitle(failure.code, failure.data, failure.noAnswer, failure.press)} code={failure.code} detail={failure.message}>
          {/* A REFUSED PRICE NO PRESS CAN SEND AGAIN: the pricing step names each card and its next step, in the open. */}
          {refusedSays(failure.data)}
        </Refusal>
      )}
      {/* WHAT THE REFUSED PRESS HAD ALREADY LEFT OUT: the next read unticks those boxes, so they are named here. */}
      {failure === null ? null : (
        <SuggestionNotes answer={{ left_out: (failure.data as Pick<SendAnswer, 'left_out'> | undefined)?.left_out }} stands={CAUSE_STANDS.has(failure.code)} />
      )}

      {undoFailure === null ? null : (
        <Refusal compact className="send-failure send-undo-failure" title={undoFailure.title} code={undoFailure.failure.code} detail={undoFailure.failure.message} />
      )}

      {tookBack === null ? null : (
        <Notice
          tone={short.length === 0 ? 'ok' : 'warn'}
          compact
          className="send-standing send-took-back"
          title={`${count(tookBack.moved, 'copy', 'copies')} ${sentSince ? 'went back' : 'back'} on the list.`}
          action={<IconButton icon="x" label="Close" onClick={() => setTookBack(null)} />}
        >
          {short.length > 0 ? (
            <NotTakenBack left={short} />
          ) : sentSince ? (
            `A later send may have taken ${tookBack.moved === 1 ? 'it' : 'them'}.`
          ) : (
            `The next send offers ${tookBack.moved === 1 ? 'it, unless the card is held' : 'them, except a held card'}.`
          )}
        </Notice>
      )}

      {fetchExpired === undefined ? null : (
        <SignInNotice
          signIn={signIn}
          className="send-failure"
          stopped="no orders were fetched"
          code={fetchExpired.failure.code}
          detail={fetchExpired.failure.message}
          beside={isSignInExpired(fetchExpired.failure.code) ? fetchPress : undefined}
          again={fetchPress}
        />
      )}

      {drawn.map((send) => (
        <Fragment key={send.stamp}>
          {receipt(send)}
          <PricesRefreshed send={send} />
        </Fragment>
      ))}
      {behind.length === 0 ? null : (
        <OlderSends open={olderOpen} setOpen={setOlderOpen} what={count(behind.length, 'More Send')}>
          {behind.map((send) => (
            <Fragment key={send.stamp}>
              {receipt(send)}
              <PricesRefreshed send={send} />
            </Fragment>
          ))}
        </OlderSends>
      )}
      {blocking === null || open.some((send) => send.stamp === blocking.stamp) || standing?.stamp === blocking.stamp ? null : (
        <>
          {receipt(blocking)}
          <PricesRefreshed send={blocking} />
        </>
      )}
      {(live.status?.unreadable ?? []).map((row) => {
        const what = `A send saved ${atClockTime(row.started_at)} cannot be read, so Banchi cannot tell which copies it holds. `
        const warning =
          row.kind === 'markdown'
            ? "These cards' price change is not confirmed yet, and a send could run over it once this record is released."
            : 'If that send is still going, or its file waits in TCGplayer, releasing could list copies twice.'
        return (
          <Notice
            key={row.key}
            tone="warn"
            compact
            className="send-standing send-unreadable"
            title="Sending stopped"
            action={
              <Button
                size="sm"
                busy={releasing}
                disabled={releasing}
                onClick={(event) => {
                  /* The second press of a double click is not an answer to the warning the first one drew. */
                  if (event.detail > 1) return
                  void release(row.key)
                }}
              >
                {/* Both labels stand in the room of the longer one, so arming moves no edge. */}
                <span className="bn-room" data-room="Release This Record">
                  <span>{armed === row.key ? 'Release It Anyway' : 'Release This Record'}</span>
                </span>
              </Button>
            }
          >
            {/* Arming swaps the last sentence for the longer warning. The room of the warning is held from the start,
                so the notice keeps its height and the pressed button stays where it was. */}
            <span className="bn-room" data-room={what + warning}>
              <span>{what + (armed === row.key ? warning : 'Release it once you know that send is over.')}</span>
            </span>
          </Notice>
        )
      })}
      {freed === null ? null : (
        <Notice
          tone="ok"
          compact
          className="send-standing send-released"
          title="Record released"
          action={
            <IconButton icon="undo" label="Undo" name="Put the record back" busy={releasing} disabled={releasing} onClick={() => void restore(freed)} />
          }
        >
          Sending is open again. Undo puts the record back and stops sending.
        </Notice>
      )}

      {warned.map((send) => (
        <TakenBackWarning key={send.stamp} send={send} answered={tookBack?.answer.stamp === send.stamp} dismiss={(stamp) => void dismiss(stamp)} dismissing={dismissing} />
      ))}

      {standing === null ? null : (
        <>
          {receipt(standing)}
          {/* WHAT THE GUARD HELD BACK, ANSWERED TO THE PRESS THAT MADE IT. It is read once,
              right after this visit's own send; a later visit does not carry it in the bar. */}
          {sent !== null && sent.stamp === standing.stamp && standing.kind === 'send' ? <TrimList trimmed={standing.trimmed} /> : null}
          {sent !== null && sent.stamp === standing.stamp ? (
            <NotSent key={standing.stamp} gone={standing.gone} unjoined={standing.unjoined} batches={standing.unjoined_batches} busy={busy} onJoined={onReread} />
          ) : null}
          {sent !== null && sent.stamp === standing.stamp ? <HeldForRead held={standing.disputed} copies={standing.disputed_copies} /> : null}
          {answered !== null && sent !== null && sent.stamp === standing.stamp ? <SuggestionNotes answer={answered} stands={causeStands} /> : null}
          {/* "CAME OFF" IS SAID ONLY OF A TAKE-OFF NOTHING DOUBTS: with a row turned away, or one a check found still live, the receipt above says what becomes of it. */}
          {sent !== null && sent.stamp === standing.stamp && standing.kind === 'send' && holds(standing) !== 'takes' && !standing.take_lapsed && !(standing.state === 'waiting' && standing.turned_away > 0) ? <TookOff taken={standing.taken_off} down={standing.taken_down} /> : null}
          {sent !== null && sent.stamp === standing.stamp ? <PricesLeft notes={standing.prices_left} cards={cards} /> : null}
          {sent !== null && sent.stamp === standing.stamp && offered.length === 0 && again.length > 0 ? (
            <ResendPrices leftOut rows={again} busy={busy} held={sendUnread || sendWaits || stale || unreadable} onSend={() => resendLeft(again)} />
          ) : null}
          {sent !== null && sent.stamp === standing.stamp && noPress.length > 0 ? <ResendPrices leftOut rows={noPress} busy={busy} stands={causeStands} /> : null}
          {/* THE RECEIPT KEEPS IT, so a reload still says the prices were read again. */}
          <PricesRefreshed send={standing} />
        </>
      )}

      {shipped ? <ShippedLine sends={named} /> : null}

      {live.failure === null || liveAnswered ? null : liveExpired !== null ? (
        <SignInNotice
          signIn={signIn}
          className="send-failure"
          stopped={LIVE_STOPPED}
          code={liveExpired.code}
          detail={liveExpired.message}
          beside={
            <Button size="sm" icon="refresh" busy={live.checking} disabled={live.checking} onClick={checkNow}>
              Try Again
            </Button>
          }
          /* The receipt no longer says what stopped, so its press names the act. */
          again={
            <Button size="sm" icon="refresh" busy={live.checking} disabled={live.checking} onClick={checkNow}>
              Check Again
            </Button>
          }
        />
      ) : (
        <Retry
          compact
          className="send-failure"
          title="Banchi could not check what is live at TCGplayer."
          code={live.failure.code}
          detail={live.failure.message}
          busy={live.checking}
          onRetry={checkNow}
        />
      )}
    </div>
  )
}
