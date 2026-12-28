/* WHAT A PRICE CHANGE ON LIVE LISTINGS SAYS BACK (`docs/design/markdown-says-what-it-sent/`): what a press sent, refused and left out,
 * and what the check after the wait found. Pricing draws both, and the send card draws the check's result. */

import { useId, useLayoutEffect, useState } from 'react'
import type { ReactNode } from 'react'
import { Button, Icon, IconButton, Money, Notice } from './kit'
import { toast } from './kit/toast'
import { count } from './kit/dataRules'
import { atClockTime, clockTime, toDate } from './dates'
import { refresh as refreshLive, useSendState } from './liveCheck'
import { dismissMarkdownCheck } from './server'
import type { MarkdownOutcome } from './types'
import './SendCard.css'

/** Said wherever an upload may still wait at TCGplayer (`SendCard.tsx`'s receipts, and here). */
export const STAGED_WARNING = 'The upload may still wait in TCGplayer’s Staged list. Do not publish it there.'

/** One price the file refused or the send left out, and why (`pipeline/reprice.py`, `pipeline/sendguard.py`). */
export type PriceRow = {
  readonly sku: string
  readonly name: string
  readonly why: string
  readonly kept?: string | null
  /** The price that did not go, which the word stands on. */
  readonly price?: string | null
  readonly live?: string | null
  readonly shown?: string | null
}

/** What one press came to. `took` is TCGplayer's own count, null where nothing was sent. */
export type PressResult = {
  readonly stamp: string
  readonly press: 'sending' | 'writing'
  readonly wrote: boolean
  readonly took: number | null
  readonly of: number | null
  readonly restAfter: string | null
  readonly rows: readonly PriceRow[]
  /** A held send the check found live: something went, and no count of it is known. */
  readonly settled?: boolean
  /** The pricing file changed under the press, so nothing was written; the prices were read again. */
  readonly moved?: boolean
}

/** A figure the server sent. An unknown one is left out of its sentence, never worded as a price. */
const known = (value: string | null | undefined): value is string => value !== null && value !== undefined && value !== ''

const money = (value: string | null | undefined): ReactNode => (known(value) ? <Money value={Number(value)} /> : null)

/** Why one card's price did not go, or will not, in the owner's words. Never the server's sentence or code. `inRow` is the price
 *  column of a card's row, which holds two short lines. A reason too long for them is said shorter there, with no
 *  figure but the floor: the price field beside it shows one.
 *
 *  A row draws what a send left behind (the prices the file refused, `pipeline/reprice.py`, and the ones the send left
 *  out, `pipeline/sendguard.py`) and what the next press leaves out for its price (`app/src/Pricing.tsx` `staysOut`).
 *  A live listing's typed price that TCGplayer's price moved under says `live_moved` on its row too. `price_cleared`
 *  leaves no price on the row and no row judges `no_market` or `suggested`, so neither of those has row words. */
export function why(row: Pick<PriceRow, 'why' | 'kept' | 'live' | 'shown'>, floor: string | null, inRow = false): ReactNode {
  switch (row.why) {
    case 'not_live':
    case 'sold_out':
      return 'no copy is live now'
    case 'already':
    case 'unchanged':
      return inRow ? 'already at this price' : 'TCGplayer already shows this price'
    case 'below_floor':
      if (!known(floor)) return 'under the floor'
      return inRow ? <>under {money(floor)} floor</> : <>under the {money(floor)} floor</>
    case 'held':
      return inRow ? 'kept off after this read' : 'kept off TCGplayer after this read'
    case 'priced_after':
      if (inRow || !known(row.kept)) return 'priced after this read'
      return <>priced after this read, {money(row.kept)} kept</>
    case 'price_cleared':
      return 'its saved price was cleared after this read'
    case 'no_market':
      return 'saved as a card with no market price, which a price change does not carry'
    case 'suggested':
      return 'its saved price is a suggestion, not one you typed'
    case 'earlier_lower':
      return inRow ? 'an old, lower price' : 'a lower price from an earlier visit'
    case 'live_moved':
      if (inRow) return 'TCGplayer changed its price'
      if (!known(row.live)) return 'TCGplayer changed its price'
      return (
        <>
          TCGplayer shows {money(row.live)} now{known(row.shown) ? <>, not {money(row.shown)}</> : null}
        </>
      )
    case 'unreadable':
      return inRow ? 'not a price' : 'the saved price is not a price'
    case 'duplicate':
      return 'listed twice'
    default:
      return 'not in this read'
  }
}

/** A name over this long may be cut in a result line. */
const LONG_NAME = 32
const longName = (row: { readonly name: string; readonly sku: string }): boolean => (row.name || row.sku).length > LONG_NAME

/** Whether the name a result line draws is cut on the screen: the result then folds, and its list holds the name whole. */
function useCutName(): readonly [(node: HTMLElement | null) => void, boolean] {
  const [node, setNode] = useState<HTMLElement | null>(null)
  const [cut, setCut] = useState(false)
  useLayoutEffect(() => {
    if (node === null) {
      setCut(false)
      return
    }
    const measure = () => setCut(node.scrollWidth > node.clientWidth)
    measure()
    const watch = new ResizeObserver(measure)
    watch.observe(node)
    return () => watch.disconnect()
  }, [node])
  return [setNode, cut]
}

/** A card's name in a result line. Only a long name can be cut, and a cut one folds its result. */
function CardName({ row, measure }: { readonly row: { readonly name: string; readonly sku: string }; readonly measure: (node: HTMLElement | null) => void }) {
  return (
    <span ref={measure} className={longName(row) ? 'send-card-name' : undefined} title={row.name || row.sku} data-typed>
      {row.name || row.sku}
    </span>
  )
}

/** A list of cards that opens over what is under it (`.send-moves`), with the press that opens it. */
function useCards(total: number) {
  const [open, setOpen] = useState(false)
  const id = useId()
  const cards = count(total, 'Card')
  const press = (
    <Button variant="quiet" size="sm" icon={open ? 'chevronUp' : 'chevronDown'} onClick={() => setOpen((on) => !on)} aria-expanded={open} aria-controls={id} words="word-only-control">
      <span className="send-toggle">
        <span aria-hidden={open ? undefined : 'true'} data-hidden={open ? undefined : 'true'}>{`Hide ${cards}`}</span>
        <span aria-hidden={open ? 'true' : undefined} data-hidden={open ? 'true' : undefined}>{`Show ${cards}`}</span>
      </span>
    </Button>
  )
  return { id, open, press }
}

/** The press's result, on the read view's reserved line. A price TCGplayer moved offers the new read, never a resend.
 *  `next` is what the next press carries, so no card it carries is said to stay behind. */
export function PressResultLine({
  result,
  floor,
  next,
  busy,
  offBy,
  onReadAgain,
}: {
  readonly result: PressResult
  readonly floor: string
  readonly next: readonly { readonly sku: string; readonly price: string }[]
  readonly busy: boolean
  /** Read Again is off, and this element says why. */
  readonly offBy?: string
  readonly onReadAgain: () => void
}) {
  const { rows, took, of, wrote, press } = result
  const cards = useCards(rows.length)
  const one = rows.length === 1 ? rows[0] : undefined
  const [nameRef, cut] = useCutName()
  const folded = rows.length > 1 || cut
  const sent = took !== null
  const head = result.settled === true
    ? 'The prices in that send are live.'
    : result.moved === true
      ? `The saved prices changed, so nothing was ${press === 'sending' ? 'sent' : 'written'}. Check them and press again.`
      : sent
    ? of !== null && took < of
      ? `TCGplayer took ${took} of ${count(of, 'price')}. Banchi names the rest after ${result.restAfter === null ? 'the wait' : clockTime(result.restAfter)}.`
      : `TCGplayer took ${count(took, 'price')}.`
    : press === 'sending'
      ? 'Nothing was sent.'
      : wrote
        ? 'The file is written.'
        : 'Nothing was written.'
  const moved = rows.some((row) => row.why === 'live_moved')
  /* WHERE THE WHOLE PRESS STOPPED nothing went without these cards, so none is called left out. */
  const stopped = !sent && result.settled !== true && (result.moved === true || moved)
  /* THE PRICE THE NEXT PRESS SENDS FOR A CARD ANOTHER WRITER PRICED UNDER THIS ONE: the saved price it keeps, and only
     where that press carries it at that figure. */
  const goesAt = (row: PriceRow): string | undefined => {
    if (sent || result.settled === true || row.why !== 'priced_after' || !known(row.kept)) return undefined
    const price = next.find((edit) => edit.sku === row.sku)?.price
    return Number(price) === Number(row.kept) ? price : undefined
  }
  const words = (row: PriceRow): ReactNode => {
    const at = goesAt(row)
    return at === undefined ? why(row, floor) : <>priced after this read, now goes at {money(at)}</>
  }
  let rest: ReactNode = null
  if (one !== undefined) {
    const lead = !stopped ? ' was left out: ' : one.why === 'live_moved' || goesAt(one) !== undefined ? ': ' : ' will not go: '
    rest = (
      <>
        {' '}
        <CardName row={one} measure={nameRef} />
        {lead}
        {words(one)}.
      </>
    )
  } else if (rows.length > 0 && !stopped) {
    rest = ` ${rows.length} cards were left out.`
  } else if (rows.length > 0) {
    const shifted = rows.filter((row) => row.why === 'live_moved').length
    const carried = rows.filter((row) => goesAt(row) !== undefined).length
    const behind = rows.length - shifted - carried
    rest = [
      '',
      shifted > 0 ? `${count(shifted, 'price')} moved at TCGplayer.` : null,
      carried > 0 ? `${count(carried, 'card')} ${carried === 1 ? 'goes at a new price' : 'go at new prices'}.` : null,
      /* A MOVED PRICE'S NEXT STEP IS A NEW READ, so nothing is promised of the other cards there. */
      behind === 0
        ? null
        : shifted > 0
          ? `${count(behind, 'other card')} ${behind === 1 ? 'was' : 'were'} not sent.`
          : `${count(behind, carried > 0 ? 'other card' : 'card')} will not go.`,
    ]
      .filter((part) => part !== null)
      .join(' ')
  }
  return (
    <Notice
      tone={rows.length === 0 && sent && (of === null || took >= of) ? 'ok' : 'warn'}
      compact
      className={folded ? 'pricing-send-trouble send-moves' : 'pricing-send-trouble'}
      title={
        <>
          {head}
          {rest}
        </>
      }
      action={
        folded || moved ? (
          <>
            {folded ? cards.press : null}
            {moved ? (
              <Button size="sm" icon="refresh" busy={busy} disabled={busy || offBy !== undefined} aria-describedby={offBy} onClick={onReadAgain}>
                Read Again
              </Button>
            ) : null}
          </>
        ) : undefined
      }
    >
      {folded ? (
        <ul className="send-names send-outcome" id={cards.id} hidden={!cards.open}>
          {rows.map((row) => (
            <li key={`${row.sku}-${row.why}`}>
              <span className="send-name" data-typed>
                {row.name || row.sku}
              </span>
              <span className="send-figure">{words(row)}</span>
            </li>
          ))}
        </ul>
      ) : undefined}
    </Notice>
  )
}

type LeftRow = NonNullable<MarkdownOutcome['left_rows']>[number]

/** A card whose price did not change. `later` is a newer press's row for leaving that card out, and where there is one the
 *  card is said with that reason alone: the earlier check's figure is from another moment. */
type CheckRow = MarkdownOutcome['unchanged'][number] & { readonly later?: LeftRow | undefined }

/** When each of several price changes was sent. */
type SentTimes = readonly (string | null | undefined)[]

/** Several results drawn as one. `unreadSent` is when each unread one was sent, and `unchangedSent` each one that
 *  holds an unchanged price. `liveSent` is when each one was sent, for the sentence that calls them live, and null
 *  where one of them did not go live. */
type JoinedOutcome = Omit<MarkdownOutcome, 'unchanged'> & {
  readonly unchanged: CheckRow[]
  readonly unchangedSent: SentTimes
  readonly unreadSent: SentTimes
  readonly liveSent: SentTimes | null
}

/** The results not dismissed as one: every card that did not go live across them, so a later good result never hides
 *  an older warning. With none failed, the good ones. `stamps` is what one Dismiss dismisses: every result listed, so
 *  a good one under a warning does not come up once the warning is gone. */
function joined(list: readonly MarkdownOutcome[]): { outcome: JoinedOutcome; stamps: readonly string[] } | null {
  /* A RESULT WITH NO LIST OF CARDS says nothing of any price, so it is drawn only for its Staged warning. What comes out
     of here always carries the list. */
  const listable = list.filter((one) => one.unchanged !== undefined || one.staged)
  const failed = listable.filter((one) => (one.unchanged?.length ?? 0) > 0 || (one.left ?? 0) > 0 || one.staged || one.unread)
  const group = failed.length > 0 ? failed : listable
  const first = group[0]
  if (first === undefined) return null
  const unchanged = new Map<string, CheckRow>()
  const left = new Map<string, LeftRow>()
  /* THE LIST IS NEWEST FIRST, so a card two results name is said as the newer one says it. A card a newer press left out
     still did not take its earlier price, so it stays in the unchanged list, said with that press's reason. */
  for (const one of group) {
    for (const row of one.unchanged ?? []) if (!unchanged.has(row.sku)) unchanged.set(row.sku, { ...row, later: left.get(row.sku) })
    for (const row of one.left_rows ?? []) if (!unchanged.has(row.sku) && !left.has(row.sku)) left.set(row.sku, row)
  }
  /* A CARD IS COUNTED ONCE: one named unchanged is not counted again as not sent. */
  const notSent = [...left.values()].filter((row) => !unchanged.has(row.sku))
  return {
    outcome: {
      ...first,
      unchanged: [...unchanged.values()],
      unchangedSent: group.filter((one) => (one.unchanged?.length ?? 0) > 0).map((one) => one.sent_at),
      staged: group.some((one) => one.staged),
      unread: group.some((one) => one.unread),
      unreadSent: group.filter((one) => one.unread).map((one) => one.sent_at),
      liveSent: group.every((one) => one.state === 'live') ? group.map((one) => one.sent_at) : null,
      left: notSent.length,
      left_rows: notSent,
    },
    stamps: listable.map((one) => one.stamp),
  }
}

/** What the check after the wait found and is not dismissed, and its Dismiss. `only` is one read's stamp. */
export function useMarkdownCheck(only: string | null = null) {
  const listed = useSendState().status?.markdown_outcomes ?? []
  const found = joined(only === null ? listed : listed.filter((one) => one.stamp === only))
  const outcome = found?.outcome ?? null
  const [dismissing, setDismissing] = useState(false)
  const dismiss = async () => {
    if (found === null) return
    setDismissing(true)
    try {
      for (const stamp of found.stamps) await dismissMarkdownCheck(stamp)
    } catch {
      toast({ kind: 'refusal', title: 'Banchi could not dismiss this result. It stays here.' })
    } finally {
      /* A DISMISS THAT GOT NO ANSWER MAY HAVE LANDED, so the status is read either way. */
      await refreshLive()
      setDismissing(false)
    }
  }
  return { outcome, dismissing, dismiss: () => void dismiss() }
}

/** Nothing to act on: every price took, no card was left out, and no upload waits. */
const allTook = (outcome: MarkdownOutcome): boolean =>
  outcome.unchanged.length === 0 && !outcome.staged && !outcome.unread && (outcome.left ?? 0) === 0

/** TCGplayer shows neither the price before the send nor the one sent: something else set it since. */
const shownOther = (row: CheckRow): boolean => known(row.live) && known(row.was) && Number(row.live) !== Number(row.was)

/** How many cards the result's list holds: each card that did not take its price, and each card that never went. */
const listedIn = (outcome: MarkdownOutcome): number => outcome.unchanged.length + (outcome.left_rows?.length ?? 0)

/** Whether the line has more to say than its row holds: unchanged prices beside an unread change or a Staged upload. It
 *  then counts them, and the list holds the rest. */
const crowded = (outcome: JoinedOutcome): boolean => outcome.unchanged.length > 0 && (outcome.unread === true || outcome.staged)

/** Whether the list folds under its press. One changed price is named in the sentence, so it folds only where its name
 *  is cut; why a card was left out is in the list alone, so even one folds. */
const folds = (outcome: JoinedOutcome, cut: boolean): boolean =>
  (outcome.left_rows?.length ?? 0) > 0 ||
  outcome.unchanged.length > 1 ||
  outcome.unchanged.some((row) => row.later !== undefined) ||
  cut ||
  crowded(outcome)

/** When the first of these price changes was sent, as `at 2:25 PM`, or null where no record says. */
function firstSentAt(sentAt: SentTimes): string | null {
  const first = sentAt
    .map(toDate)
    .filter((when): when is Date => when !== null)
    .sort((a, b) => a.getTime() - b.getTime())[0]
  return first === undefined ? null : atClockTime(first)
}

/** The price changes that are live, named by when they were sent, so the sentence is not read of another send. */
function liveWords(sentAt: SentTimes): string {
  const at = firstSentAt(sentAt)
  if (sentAt.length > 1) return `${sentAt.length} price changes${at === null ? '' : `, the first sent ${at},`} are live.`
  return at === null ? 'The price change is live.' : `The price change sent ${at} is live.`
}

/** The price changes whose sent file could not be read, by when they were sent: that file names the cards. `brief` is a
 *  crowded line's: it has no room for the time or the next step, and its list holds both. */
function unreadWords(sentAt: SentTimes, brief = false): string {
  const at = brief ? null : firstSentAt(sentAt)
  if (sentAt.length > 1) {
    return `Banchi could not read ${sentAt.length} price changes${at === null ? '' : `, the first sent ${at}`}.${brief ? '' : ' Check their prices on TCGplayer.'}`
  }
  return `Banchi could not read ${at === null ? 'a price change' : `the price change sent ${at}`}.${brief ? '' : ' Check its prices on TCGplayer.'}`
}

/** What opens a sentence about prices that did not take, so it is not read of another send. */
function inSends(sentAt: SentTimes): string {
  const at = firstSentAt(sentAt)
  if (at === null) return ''
  return sentAt.length > 1 ? `In ${sentAt.length} price changes, the first sent ${at}, ` : `In the price change sent ${at}, `
}

/** The unchanged prices as a count and their send, for a crowded line. */
function unchangedCount(rows: readonly CheckRow[], sentAt: SentTimes): string {
  const at = firstSentAt(sentAt)
  const many = sentAt.length > 1
  if (rows.some(shownOther)) {
    const does = rows.length === 1 ? 'does' : 'do'
    return `${count(rows.length, 'card')} ${does} not show the price sent${at === null ? '' : many ? `, the first sent ${at}` : ` ${at}`}.`
  }
  const prices = count(rows.length, 'price')
  if (at === null) return `${prices} did not change.`
  return many ? `${prices} did not change, the first sent ${at}.` : `${prices} sent ${at} did not change.`
}

function checkWords(outcome: JoinedOutcome, floor: string, measure: (node: HTMLElement | null) => void): ReactNode {
  const rows = outcome.unchanged
  const one = rows.length === 1 ? rows[0] : undefined
  const left = outcome.left ?? 0
  const short = crowded(outcome)
  const sends = inSends(outcome.unchangedSent)
  return (
    <>
      {rows.length === 0 ? (
        outcome.staged || outcome.unread || outcome.liveSent === null ? null : (
          liveWords(outcome.liveSent)
        )
      ) : short ? (
        unchangedCount(rows, outcome.unchangedSent)
      ) : one !== undefined ? (
        <>
          {one.later === undefined ? sends : null}
          <CardName row={one} measure={measure} />
          {one.later !== undefined ? (
            <> was left out: {why(one.later, floor)}.</>
          ) : one.live === null ? (
            ' has no price live.'
          ) : shownOther(one) ? (
            <>
              {' '}
              shows {money(one.live)} at TCGplayer{known(one.sent) ? <>, not {money(one.sent)}</> : null}.
            </>
          ) : known(one.live) ? (
            <> did not change, still {money(one.live)}.</>
          ) : (
            ' did not change.'
          )}
        </>
      ) : rows.some(shownOther) ? (
        `${sends}${rows.length} cards do not show the price sent.`
      ) : (
        `${sends}${rows.length} prices did not change.`
      )}
      {outcome.unread ? `${rows.length > 0 ? ' ' : ''}${unreadWords(outcome.unreadSent, short)}` : null}
      {outcome.staged ? ' Do not publish the upload in TCGplayer’s Staged list.' : null}
      {left > 0 ? ` ${count(left, short || one?.later === undefined ? 'card' : 'other card')} ${left === 1 ? 'was' : 'were'} not sent.` : null}
    </>
  )
}

function CheckList({ outcome, floor, id, open }: { readonly outcome: JoinedOutcome; readonly floor: string; readonly id: string; readonly open: boolean }) {
  return (
    <ul className="send-names send-outcome" id={id} hidden={!open}>
      {outcome.staged ? <li className="send-more">{STAGED_WARNING}</li> : null}
      {crowded(outcome) && outcome.unread ? <li className="send-more">{unreadWords(outcome.unreadSent)}</li> : null}
      {outcome.unchanged.map((row) => (
        <li key={row.sku}>
          <span className="send-name" data-typed>
            {row.name || row.sku}
          </span>
          <span className="send-figure">
            {row.later !== undefined ? why(row.later, floor) : row.live === null ? 'no price live' : shownOther(row) ? <>shows {money(row.live)}</> : known(row.live) ? <>still {money(row.live)}</> : 'did not change'}
          </span>
        </li>
      ))}
      {(outcome.left_rows ?? []).map((row, at) => (
        <li key={`${row.sku}-${at}`}>
          <span className="send-name" data-typed>
            {row.name || row.sku}
          </span>
          <span className="send-figure">{why(row, floor)}</span>
        </li>
      ))}
    </ul>
  )
}

/** The result on a press row's own line (`.send-unread`), where a timer may draw it without moving a press. */
export function MarkdownCheckEnd({ check, floor }: { readonly check: ReturnType<typeof useMarkdownCheck>; readonly floor: string }) {
  const outcome = check.outcome
  const cards = useCards(outcome === null ? 0 : listedIn(outcome))
  const [nameRef, cut] = useCutName()
  if (outcome === null) return null
  const many = folds(outcome, cut)
  return (
    <>
      <Icon name={allTook(outcome) ? 'check' : 'alert'} size={16} />
      <span className="send-why">{checkWords(outcome, floor, nameRef)}</span>
      {many ? cards.press : null}
      <IconButton icon="x" label="Dismiss" busy={check.dismissing} disabled={check.dismissing} onClick={check.dismiss} />
      {many ? <CheckList outcome={outcome} floor={floor} id={cards.id} open={cards.open} /> : null}
    </>
  )
}

/** The classes a press row's own line takes while it holds the check's result. */
export function markdownCheckClass(outcome: JoinedOutcome | null): string {
  if (outcome === null) return 'send-unread'
  /* The class only places a list where one is drawn, so a name that may be cut takes it. */
  const moves = folds(outcome, outcome.unchanged.some(longName)) ? ' send-moves' : ''
  return `send-unread${allTook(outcome) ? ' send-check-ok' : ''}${moves}`
}

/** The result on the read view's reserved line, where no press row holds it. */
export function MarkdownCheckLine({ check, floor }: { readonly check: ReturnType<typeof useMarkdownCheck>; readonly floor: string }) {
  const outcome = check.outcome
  const cards = useCards(outcome === null ? 0 : listedIn(outcome))
  const [nameRef, cut] = useCutName()
  if (outcome === null) return null
  const many = folds(outcome, cut)
  return (
    <Notice
      tone={allTook(outcome) ? 'ok' : 'warn'}
      compact
      className={many ? 'pricing-send-trouble send-moves' : 'pricing-send-trouble'}
      title={checkWords(outcome, floor, nameRef)}
      action={
        <>
          {many ? cards.press : null}
          <IconButton icon="x" label="Dismiss" busy={check.dismissing} disabled={check.dismissing} onClick={check.dismiss} />
        </>
      }
    >
      {many ? <CheckList outcome={outcome} floor={floor} id={cards.id} open={cards.open} /> : undefined}
    </Notice>
  )
}
