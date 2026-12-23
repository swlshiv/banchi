/* WHAT A PRICE CHANGE ON LIVE LISTINGS SAYS BACK (`docs/design/markdown-says-what-it-sent/`): what a press sent, refused and left out,
 * and what the check after the wait found. Pricing draws both, and the send card draws the check's result. */

import { useId, useState } from 'react'
import type { ReactNode } from 'react'
import { Button, Icon, IconButton, Money, Notice } from './kit'
import { toast } from './kit/toast'
import { count } from './kit/dataRules'
import { clockTime } from './dates'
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
}

const money = (value: string | null | undefined): ReactNode =>
  value === null || value === undefined || value === '' ? 'no price' : <Money value={Number(value)} />

/** Why one card's price did not go, in the owner's words. Never the server's sentence or code. */
function why(row: PriceRow, floor: string): ReactNode {
  switch (row.why) {
    case 'not_live':
    case 'sold_out':
      return 'no copy is live now'
    case 'already':
    case 'unchanged':
      return 'TCGplayer already shows this price'
    case 'below_floor':
      return <>under the {money(floor)} floor</>
    case 'held':
      return 'kept off TCGplayer after this read'
    case 'priced_after':
      return <>priced after this read, {money(row.kept)} kept</>
    case 'earlier_lower':
      return 'a lower price from an earlier visit'
    case 'live_moved':
      return (
        <>
          TCGplayer shows {money(row.live)} now, not {money(row.shown)}
        </>
      )
    case 'unreadable':
      return 'the saved price is not a price'
    case 'duplicate':
      return 'listed twice'
    default:
      return 'not in this read'
  }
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

/** The press's result, on the read view's reserved line. A price TCGplayer moved offers the new read, never a resend. */
export function PressResultLine({
  result,
  floor,
  busy,
  onReadAgain,
}: {
  readonly result: PressResult
  readonly floor: string
  readonly busy: boolean
  readonly onReadAgain: () => void
}) {
  const { rows, took, of, wrote, press } = result
  const cards = useCards(rows.length)
  const one = rows.length === 1 ? rows[0] : undefined
  const sent = took !== null
  const head = sent
    ? of !== null && took < of
      ? `TCGplayer took ${took} of ${count(of, 'price')}. Banchi names the rest after ${result.restAfter === null ? 'the wait' : clockTime(result.restAfter)}.`
      : `TCGplayer took ${count(took, 'price')}.`
    : press === 'sending'
      ? 'Nothing was sent.'
      : wrote
        ? 'The file is written.'
        : 'Nothing was written.'
  const rest =
    rows.length === 0 ? null : one !== undefined ? (
      <>
        {' '}
        <span data-typed>{one.name || one.sku}</span> was left out: {why(one, floor)}.
      </>
    ) : (
      ` ${rows.length} cards were left out.`
    )
  const moved = rows.some((row) => row.why === 'live_moved')
  return (
    <Notice
      tone={rows.length === 0 && sent && (of === null || took >= of) ? 'ok' : 'warn'}
      compact
      className={rows.length > 1 ? 'pricing-send-trouble send-moves' : 'pricing-send-trouble'}
      title={
        <>
          {head}
          {rest}
        </>
      }
      action={
        rows.length > 1 || moved ? (
          <>
            {rows.length > 1 ? cards.press : null}
            {moved ? (
              <Button size="sm" icon="refresh" busy={busy} disabled={busy} onClick={onReadAgain}>
                Read Again
              </Button>
            ) : null}
          </>
        ) : undefined
      }
    >
      {rows.length > 1 ? (
        <ul className="send-names" id={cards.id} hidden={!cards.open}>
          {rows.map((row) => (
            <li key={`${row.sku}-${row.why}`}>
              <span className="send-name" data-typed>
                {row.name || row.sku}
              </span>
              <span className="send-figure">{why(row, floor)}</span>
            </li>
          ))}
        </ul>
      ) : undefined}
    </Notice>
  )
}

/** The newest result of the check after the wait that is not dismissed, and its Dismiss. */
export function useMarkdownCheck() {
  const outcome: MarkdownOutcome | null = useSendState().status?.markdown_outcomes?.[0] ?? null
  const [dismissing, setDismissing] = useState(false)
  const dismiss = async () => {
    if (outcome === null) return
    setDismissing(true)
    try {
      await dismissMarkdownCheck(outcome.stamp)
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

function checkWords(outcome: MarkdownOutcome): ReactNode {
  const rows = outcome.unchanged
  const one = rows.length === 1 ? rows[0] : undefined
  return (
    <>
      {rows.length === 0 ? (
        'Every price is live.'
      ) : one !== undefined ? (
        <>
          <span data-typed>{one.name}</span> did not change, {one.live === null ? 'no price live' : <>still {money(one.live)}</>}.
        </>
      ) : (
        `${rows.length} prices did not change.`
      )}
      {outcome.staged ? ' Do not publish the Staged upload.' : null}
    </>
  )
}

function CheckList({ outcome, id, open }: { readonly outcome: MarkdownOutcome; readonly id: string; readonly open: boolean }) {
  return (
    <ul className="send-names" id={id} hidden={!open}>
      {outcome.staged ? <li className="send-more">{STAGED_WARNING}</li> : null}
      {outcome.unchanged.map((row) => (
        <li key={row.sku}>
          <span className="send-name" data-typed>
            {row.name}
          </span>
          <span className="send-figure">{row.live === null ? 'no price live' : <>still {money(row.live)}</>}</span>
        </li>
      ))}
    </ul>
  )
}

/** The result in the free end of a press row (`.send-unread`), where a timer may draw it without moving a press. */
export function MarkdownCheckEnd({ check }: { readonly check: ReturnType<typeof useMarkdownCheck> }) {
  const outcome = check.outcome
  const cards = useCards(outcome?.unchanged.length ?? 0)
  if (outcome === null) return null
  const many = outcome.unchanged.length > 1
  return (
    <>
      <Icon name={outcome.unchanged.length === 0 ? 'check' : 'alert'} size={16} />
      <span className="send-why">{checkWords(outcome)}</span>
      {many ? cards.press : null}
      <IconButton icon="x" label="Dismiss" busy={check.dismissing} disabled={check.dismissing} onClick={check.dismiss} />
      {many ? <CheckList outcome={outcome} id={cards.id} open={cards.open} /> : null}
    </>
  )
}

/** The classes a press row's free end takes while it holds the check's result. */
export function markdownCheckClass(outcome: MarkdownOutcome | null): string {
  if (outcome === null) return 'send-unread'
  if (outcome.unchanged.length === 0) return 'send-unread send-check-ok'
  return outcome.unchanged.length > 1 ? 'send-unread send-moves' : 'send-unread'
}

/** The result on the read view's reserved line, where there is no free end. */
export function MarkdownCheckLine({ check }: { readonly check: ReturnType<typeof useMarkdownCheck> }) {
  const outcome = check.outcome
  const cards = useCards(outcome?.unchanged.length ?? 0)
  if (outcome === null) return null
  const many = outcome.unchanged.length > 1
  return (
    <Notice
      tone={outcome.unchanged.length === 0 ? 'ok' : 'warn'}
      compact
      className={many ? 'pricing-send-trouble send-moves' : 'pricing-send-trouble'}
      title={checkWords(outcome)}
      action={
        <>
          {many ? cards.press : null}
          <IconButton icon="x" label="Dismiss" busy={check.dismissing} disabled={check.dismissing} onClick={check.dismiss} />
        </>
      }
    >
      {many ? <CheckList outcome={outcome} id={cards.id} open={cards.open} /> : undefined}
    </Notice>
  )
}
