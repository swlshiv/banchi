/**
 * Which live items moved more than a tenth in the market since they were first seen (DEBT69).
 *
 * A READ, NEVER A DECISION. It names the item, the direction and the amount, and opens the
 * product. Nothing here changes a price: the person decides, and the price field on the row
 * below is still theirs.
 *
 * IT HOLDS ITS SIZE FROM THE FIRST PAINT. Two lines are always drawn, whatever has loaded: the
 * summary, and how the last scheduled market read ended. The list opens only when the person
 * presses, so nothing under it moves on its own.
 */

import { count } from './kit/dataRules'
import { useEffect, useState } from 'react'
import { Button, Icon, Money, ProductLink, ServerSaid } from './kit'
import { getPriceMovers } from './server'
import { relativeDate } from './dates'
import type { PriceMover, PriceMoversPayload, TrendsPreloadNote } from './types'
import './PriceMovers.css'

/** A signed fraction the server computed, as a whole percentage. Ink, never arithmetic on money. */
function percent(fraction: string): string {
  const value = Math.abs(Number(fraction)) * 100
  return `${value >= 10 ? Math.round(value) : value.toFixed(1)}%`
}

function summary(read: PriceMoversPayload | null | 'failed'): string {
  if (read === null) return 'Reading price moves…'
  if (read === 'failed') return 'Price moves are not available right now.'
  const gone = read.movers.length
  const cut = Math.round(Number(read.threshold) * 100)
  if (gone === 0) {
    if (read.listed > 0) return `No live price has moved more than ${cut}% since it was first seen.`
    return read.live_unread ? 'Your live listings could not be read.' : 'No live listings have been read yet.'
  }
  return `${count(gone, 'live item')} moved more than ${cut}% since ${gone === 1 ? 'it was' : 'they were'} first seen.`
}

/** How the last price read ended, with the full text on the title. A failed read's own message is the server's
 *  text, so it waits behind "What the server said", unless `saidByRefresh` shows that same text above. A press and
 *  the daily job write the same note, so the words are true of both. */
function readLine(
  read: PriceMoversPayload | null | 'failed',
  saidByRefresh: string | undefined,
): { text: string; failed: boolean; said?: string } {
  if (read === null || read === 'failed') return { text: '\u00a0', failed: false }
  const unchecked =
    read.unmeasured === 0 ? '' : ` ${read.unmeasured} could not be checked for want of an earlier price.`
  const older = read.unmeasured === 0 ? '' : ` ${count(read.unmeasured, 'has', 'have')} no earlier price.`
  const unpriced = read.unpriced ? ` ${count(read.unpriced, 'has', 'have')} no current price.` : ''
  const note = read.refresh
  if (note === null) return { text: `No daily price read has run yet.${unchecked}${unpriced}`, failed: false }
  const when = relativeDate(note.at * 1000)
  if (!note.ok) {
    const said = note.message === saidByRefresh ? undefined : note.message
    return { text: `The last price read failed ${when}, so prices are older.${older}${unpriced}`, failed: true, said }
  }
  return { text: `Prices were read ${when}.${unchecked}${unpriced}`, failed: false }
}

/** How the overnight Trends read ended, clamped to one line. A partial read says how many of how many,
 *  and a failed step's own message waits behind "What the server said". The date is relative. Empty
 *  while loading, on the live lens and after a read that asked about no card, so the line holds its
 *  height in every state. `saidAbove` is that the line over this one already says that the live
 *  listings could not be read. */
function trendsLine(
  note: TrendsPreloadNote | null,
  loading: boolean,
  failed: boolean,
  narrow: boolean,
  saidAbove: boolean,
): { text: string; failed: boolean; said?: string } {
  if (failed) return { text: 'Could not read the saved trend strips. Reload the page to try again.', failed: true }
  if (loading) return { text: '\u00a0', failed: false }
  /* A PAGE TOO NARROW FOR THE TREND COLUMN SAYS WHERE THE STRIP IS NOW, unless the read itself failed. */
  if (narrow && (note === null || (note.ok && note.unreadable === 0))) {
    /* T IS A KEY, AND A TOUCH SCREEN HAS NONE: there the card's name opens its sales history. */
    const touch = window.matchMedia('(pointer: coarse)').matches
    return { text: touch ? 'Tap a card’s name to see its sales history.' : 'Press T on a card to see its trend strip.', failed: false }
  }
  if (note === null) return { text: 'No overnight trends read has run yet. Press Refresh Now to read them.', failed: false }
  /* THE LIVE LISTINGS THAT COULD NOT BE READ ARE SAID ALONE, in one short sentence. It is one of `failed`, and the
     note's message is another step's only where one failed too. It says "some": a listed card that a run reads has
     its trends read all the same. */
  if (note.live_unread) {
    const text = saidAbove
      ? 'Trends of some live listings were not read. Press Refresh Now.'
      : 'Your live listings could not be read, so some trends were not read. Press Refresh Now.'
    return { text, failed: true, said: note.failed > 1 ? note.message : undefined }
  }
  const when = relativeDate((note.read_at ?? note.at) * 1000)
  const partial = !note.ok || note.unreadable > 0
  /* A FAILED STEP'S LINE SHARES ITS ROOM WITH "What the server said", so it leaves out the cards with no history. */
  const counts = [
    note.unreadable > 0 ? `${note.unreadable} could not be read.` : '',
    note.no_history > 0 && note.failed === 0 ? `${count(note.no_history, 'has', 'have')} no history.` : '',
  ].filter(Boolean).join(' ')
  if (!partial) {
    /* "Read for 0 cards" says nothing a person can use. */
    if (note.asked === 0) return { text: '\u00a0', failed: false }
    return { text: `Trends were read ${when} for ${count(note.read, 'card')}. ${counts}`.trim(), failed: false }
  }
  const failure = note.failed > 0 ? ` ${count(note.failed, 'step')} failed.` : ''
  const text = `Trends were read ${when} for ${note.read} of ${note.asked} cards. ${counts}${failure}`
  return { text, failed: true, said: note.failed > 0 ? note.message : undefined }
}

function MoverRow({ row }: { row: PriceMover }) {
  const label = row.name ?? row.sku
  const detail = [row.set, row.number, row.condition].filter(Boolean).join(', ')
  return (
    <li className="pricemovers-row" data-direction={row.direction}>
      <span className="pricemovers-what">
        <ProductLink sku={row.sku} name={label}>
          {label}
        </ProductLink>
        {detail === '' ? null : <span className="pricemovers-detail">{detail}</span>}
      </span>
      <span className="pricemovers-prices">
        <Money value={Number(row.then)} />
        <Icon name="arrowRight" size={14} />
        <Money value={Number(row.now)} />
      </span>
      <span className="pricemovers-change" aria-label={`${row.direction === 'up' ? 'Up' : 'Down'} ${percent(row.change)}`}>
        <Icon name={row.direction === 'up' ? 'trendUp' : 'trendDown'} size={14} />
        {row.direction === 'up' ? 'Up' : 'Down'} {percent(row.change)}
      </span>
    </li>
  )
}

export function PriceMovers({
  trendsNote,
  trendsLoading,
  trendsFailed,
  narrow,
  refreshed,
  saidByRefresh,
  bare = false,
}: {
  readonly bare?: boolean
  readonly trendsNote: TrendsPreloadNote | null
  readonly trendsLoading: boolean
  readonly trendsFailed: boolean
  readonly narrow: boolean
  /** How many refreshes have ended on this visit. Each one is read again, so these lines do not say what it mended. */
  readonly refreshed: number
  /** The server's text the refresh line above already folds, so this block does not fold it again. */
  readonly saidByRefresh?: string
}) {
  const [read, setRead] = useState<PriceMoversPayload | null | 'failed'>(null)
  const [open, setOpen] = useState(false)

  /* A READ AGAIN THAT FAILS KEEPS THE ONE ON HAND, so a drawn list does not turn into an error. */
  useEffect(() => {
    let alive = true
    getPriceMovers()
      .then((payload) => {
        if (alive) setRead(payload)
      })
      .catch(() => {
        if (alive) setRead((held) => held ?? 'failed')
      })
    return () => {
      alive = false
    }
  }, [refreshed])

  const moved = read !== null && read !== 'failed' ? read.movers : []
  const line = readLine(read, saidByRefresh)
  const saidAbove = read !== null && read !== 'failed' && read.listed === 0 && read.live_unread === true
  const trends = trendsLine(trendsNote, trendsLoading, trendsFailed, narrow, saidAbove)
  return (
    <section className={bare ? 'pricemovers pricemovers-bare' : 'pricemovers'} aria-label="Price moves since first seen">
      <div className="pricemovers-head">
        <p className="pricemovers-says">{summary(read)}</p>
        {moved.length === 0 ? null : (
          <Button size="sm" variant="quiet" className="pricemovers-show" onClick={() => setOpen((on) => !on)} aria-expanded={open} words="word-only-control">
            {open ? 'Hide' : 'Show'}
          </Button>
        )}
      </div>
      <div className="pricemovers-read" data-failed={line.failed ? 'true' : undefined} title={line.text.trim() === '' ? undefined : line.text}>
        {line.failed ? <Icon name="alert" size={14} /> : null}
        <span className="pricemovers-read-text bn-truncate bn-truncate-narrow-two">{line.text}</span>
        <ServerSaid className="bn-said-alone" detail={line.said} />
      </div>
      <div className="pricemovers-read" data-failed={trends.failed ? 'true' : undefined} title={trends.text.trim() === '' ? undefined : trends.text}>
        {trends.failed ? <Icon name="alert" size={14} /> : null}
        <span className="pricemovers-read-text">{trends.text}</span>
        <ServerSaid className="bn-said-alone" detail={trends.said} />
      </div>
      {open && moved.length > 0 ? (
        <ul className="pricemovers-list">
          {moved.map((row) => (
            <MoverRow key={row.sku} row={row} />
          ))}
        </ul>
      ) : null}
    </section>
  )
}
