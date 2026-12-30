import { count } from './kit/dataRules'
import { useEffect, useMemo, useState } from 'react'

import { describeFailure, getInventorySets, getSoldPrices, type Failure, type SoldPricesLookup } from './server'
import type { SetGroup, SetGroupCard } from './types'
import { Button, EmptyState, FailureNotice, HideToggle, Loading, Money, Pill, Select } from './kit'
import { patchViewQuery, useViewParam } from './kit/viewState'
import { OrdersUnreadNotice, WantedWho, type OrdersUnread } from './CardLocations'
import type { CopyClaim } from './orderBuyers'
import './InventorySets.css'

/* THE OWNER'S "BY SET ORDER" VIEW (D293), a second way of walking `#/inventory`
 * (D264's own precedent: a view switch lives INSIDE Inventory rather than as a fourth
 * screen — D31, one owner-side view of stored cards). `Inventory.tsx` reads `view=sets` off
 * the URL (D285) and renders this in place of the box walk; it holds no state of its own
 * that Inventory.tsx needs back.
 *
 * ONE STORE-WIDE READ, SERVER-AGGREGATED — `GET /pipeline/sets`, one row per distinct card
 * with its quantity, never one row per physical copy (`do_pipeline_sets`'s own header has
 * the count: 2,455 on-hand cards behind 771 rows on the owner's store).
 *
 * A TAP BUILDS NO NEW WALK. It writes the same `box`/`card` pair `BoxBrowse.tsx`'s
 * `wantedCard` already reads off the hash (Review's place pill uses the identical link),
 * and clears `view` in the same write so the screen that lands is the ordinary box walk —
 * one `patchViewQuery` call, a same-path query change and so a REPLACE, never a push
 * (D201: a route change lands at the top, a same-path query change does not).
 *
 * THE OWNER'S REBUILD, 2026-09-26: photos are the main view (not a 40px afterthought), one
 * set on screen at a time with a picker to switch, and no location on the tile — the owner:
 * "i dont need location unless i click on the card itself then maybe it opens the regular
 * inventory view of the card", which the tap above already does and this rebuild does not
 * touch.
 */

function gameLabel(game: string | null): string | null {
  if (game === null || game.trim() === '') return null
  const spaced = game.replace(/_/g, ' ')
  return spaced.charAt(0).toUpperCase() + spaced.slice(1)
}

function qtyOf(cards: readonly SetGroupCard[]): number {
  return cards.reduce((sum, card) => sum + card.qty, 0)
}

/** Walk to this card, the way Review's place pill already does — no new mechanism.
 *
 *  `box: null` IS A REAL ROW, not a fault: `do_pipeline_sets` still ships it (never a
 *  silent drop) for a record whose position will not coerce, and `box=<n>&card=<cid>`
 *  cannot aim the walk at a row with no box to switch to. The fallback is the OTHER
 *  existing deep link, `?q=<text>` (D285's own key for a screen's search text) — the
 *  store-wide search `useSearch()` already runs, seeded once by `BoxBrowse.tsx`'s own
 *  `qParam` — which lands on whichever box the search finds a match in, exactly as
 *  typing the name would. The card's own name is what a person reads at the drawer, so
 *  it is the first choice; the SKU and the composed number are what is left when even
 *  that is blank. `onOpenCard` hears the card the walk is aimed at, so the screen can bring its
 *  row into view in the list that holds it. */
function openInWalk(card: SetGroupCard, onOpenCard: (cid: string) => void): void {
  /* The walk is another view, so it starts at its head, with the card's name and photo, however far down the grid the
     tile stood. */
  window.scrollTo(0, 0)
  if (card.box !== null) {
    if (card.cid !== null) onOpenCard(card.cid)
    patchViewQuery({ view: null, set: null, master: null, box: String(card.box), card: card.cid })
    return
  }
  const text = card.name ?? card.sku ?? card.number_display
  patchViewQuery({ view: null, set: null, master: null, box: null, card: null, q: text })
}

/** A row is in the master set when the store holds a retired `master_set` copy of its SKU. The
 *  demo's recorded bundle predates the field, so a missing value reads as not collected. */
function isCollected(card: SetGroupCard): boolean {
  return card.collected === true
}

/** The tile's one mark, in words (`docs/specs/master-set.md`, section 4). A collected row wins over
 *  a single copy; a row of two or more copies that is not collected has none. */
function markOf(card: SetGroupCard): { readonly tone: 'ok' | 'warn'; readonly word: string } | null {
  if (isCollected(card)) return { tone: 'ok', word: 'In master set' }
  if (card.qty === 1) return { tone: 'warn', word: 'Last copy' }
  return null
}

/** THE MAIN VIEW ON THIS SCREEN, per the owner's own ask (`D301`): "if it'd be easy
 *  to live pull all the photos without much lag I'd be happy to have the stock photos show as
 *  the main view on say set view or pricing." A join miss, or a load failure, draws no image
 *  at all — this screen never carried one before, so "nothing" is the honest fallback here
 *  (unlike Pricing's thumb, there is no owner photograph handy to fall back to: this row has
 *  no `idx` to build one from). */
function SetCardImage({ url }: { readonly url: string | null }) {
  const [failed, setFailed] = useState(false)
  if (url === null || failed) return null
  return (
    <img className="sets-card-img" src={url} alt="" loading="lazy" onError={() => setFailed(true)} />
  )
}

/** One tile — the image, then the composed number, the name, the copy count and the market
 *  price. NO LOCATION: the owner's own ruling, 2026-09-26 — a box or a shelf is what opening
 *  the card answers, never what the tile itself says. */
function SetCardTile({ card, market, claim, onOpenCard }: { readonly card: SetGroupCard; readonly market: string | null; readonly claim: CopyClaim | null; readonly onOpenCard: (cid: string) => void }) {
  const mark = markOf(card)
  return (
    <button type="button" className="sets-tile" onClick={() => openInWalk(card, onOpenCard)}>
      <SetCardImage url={card.image_url} />
      {/* TWO MARK LINES, EACH THE HEIGHT OF A PILL, ON EVERY TILE: a tile with fewer marks keeps the empty room, so a
          tile's height never depends on its marks (D313). Last Copy or In Master Set takes the first line, and Wanted
          the next free one, so a wanted tile says both. The orders are read apart from the sets, so Wanted can arrive
          after the tiles, into room that is already there. */}
      <span className="sets-tile-mark">
        {mark === null ? null : <Pill tone={mark.tone}>{mark.word}</Pill>}
        {claim === null ? null : (
          <Pill tone="warn" icon="cart" title={`Wanted. ${claim.said}`}>
            Wanted <WantedWho claim={claim} className="sets-wanted-buyer" />
          </Pill>
        )}
      </span>
      <span className="sets-tile-number bn-mono">{card.number_display ?? '—'}</span>
      <span className="sets-tile-name">{card.name ?? 'Not Identified Yet'}</span>
      <span className="sets-tile-meta">
        {/* A FOIL AND A NORMAL PRINTING CAN SHARE THE IMAGE ABOVE (the owner's own addition,
            mid-build) — this is what still tells the two rows apart. `null` for a plain Near
            Mint print with no finish suffix to name, and for a `sku_unknown` row. */}
        {card.printing === null ? null : <Pill tone="default">{card.printing}</Pill>}
        <Pill tone="default">{count(card.qty, 'copy', 'copies')}</Pill>
      </span>
      <Money value={market === null ? null : Number(market)} className="sets-tile-price" />
    </button>
  )
}

/** One set the store holds a card of, plus the group's own cards — the picker's own list and
 *  the grid's own source, built once from `GET /pipeline/sets`' groups and its `no_set` list
 *  (a card with no set is a choice here too, never a silent drop, D196: the sentence is the
 *  client's own since the route composes no prose). `label` is the SERVER's own name
 *  VERBATIM — `do_pipeline_sets` already resolves a community code prefix ("ME01: Mega
 *  Evolution") against the vendored catalogue the same way the image join does, trying the
 *  unstripped name first, so this file has no regex of its own to keep in step with it (the
 *  review round, 2026-09-27: a client-side blind strip once turned a REAL colon-bearing set
 *  name, "Celebrations: Classic Collection", into "Classic Collection"). */
type SetOption = { readonly key: string; readonly game: string | null; readonly label: string; readonly count: number; readonly cards: readonly SetGroupCard[] }

function setOptionsOf(groups: readonly SetGroup[], noSet: readonly SetGroupCard[]): SetOption[] {
  const options: SetOption[] = groups.map((group) => ({
    key: `${group.game ?? ''}:${group.set_name}`,
    game: group.game,
    label: group.set_name,
    count: qtyOf(group.cards),
    cards: group.cards,
  }))
  if (noSet.length > 0) {
    options.push({ key: '__no_set__', game: null, label: 'No set on file', count: qtyOf(noSet), cards: noSet })
  }
  return options
}

export function InventorySets({
  reloadToken = 0,
  wanted,
  ordersUnread,
  onOpenCard,
}: {
  readonly reloadToken?: number
  /** What the open orders still owe, by SKU. */
  readonly wanted: ReadonlyMap<string, CopyClaim>
  /** The orders could not be read, so no tile is known to be free. */
  readonly ordersUnread: OrdersUnread | null
  /** A tile was pressed: the card the walk is about to open on. */
  readonly onOpenCard: (cid: string) => void
}) {
  const [report, setReport] = useState<Awaited<ReturnType<typeof getInventorySets>> | null>(null)
  const [failure, setFailure] = useState<Failure | null>(null)
  const [asked, setAsked] = useState(0)
  const [busy, setBusy] = useState(false)
  /* A price read that failed, keyed to the set it was for: a tile with no figure otherwise reads as no price. */
  const [priceFailure, setPriceFailure] = useState<{ readonly of: string; readonly failure: Failure } | null>(null)
  const [pricesAsked, setPricesAsked] = useState(0)
  const [pricesBusy, setPricesBusy] = useState(false)
  const [setParam, setSetParam] = useViewParam('set', '')
  /* "HIDE MY MASTER SET" LIVES IN THE URL (D285): `?master=open`, off by default. */
  const [masterParam, setMasterParam] = useViewParam('master', '')
  const hideMaster = masterParam === 'open'
  const [prices, setPrices] = useState<SoldPricesLookup>({})

  useEffect(() => {
    let live = true
    getInventorySets()
      .then((next) => {
        if (!live) return
        setReport(next)
        setFailure(null)
        setBusy(false)
      })
      .catch((err: unknown) => {
        if (!live) return
        setFailure(describeFailure(err))
        setBusy(false)
      })
    return () => {
      live = false
    }
  }, [reloadToken, asked])

  const options = useMemo(
    () => (report === null ? [] : setOptionsOf(report.groups, report.no_set)),
    [report],
  )
  const current = options.find((option) => option.key === setParam) ?? options[0] ?? null

  /* THE MARKET FIGURE ON EACH TILE (D221: money stays mono, via `Money`) — the same
   *  `readings`/price-history reading `do_pipeline_value`'s own `market` field already draws
   *  for an on-hand card, reached through the NAMED-SKU route (`GET /pipeline/price-now`,
   *  `getSoldPrices`) rather than the whole-store `ValueTable` shape, which was measured
   *  at ~739KB and deliberately never fetches unpaginated any more. Scoped to
   *  the SET ON SCREEN, not the whole store, so a switch never asks for more than this grid
   *  is about to draw. */
  useEffect(() => {
    if (current === null) return
    const skus = Array.from(new Set(current.cards.map((card) => card.sku).filter((sku): sku is string => sku !== null)))
    if (skus.length === 0) {
      setPrices({})
      return
    }
    let live = true
    getSoldPrices(skus)
      .then((next) => {
        if (!live) return
        setPrices(next)
        setPriceFailure(null)
        setPricesBusy(false)
      })
      .catch((err: unknown) => {
        if (!live) return
        setPrices({})
        setPriceFailure({ of: current.key, failure: describeFailure(err) })
        setPricesBusy(false)
      })
    return () => {
      live = false
    }
    // `current` IS A STABLE REFERENCE ACROSS RENDERS, never a fresh object every render:
    // `options` is memoized on `[report]` above, and `.find` returns one of ITS elements, so
    // `current`'s identity only changes when `report` or `setParam` actually changes which
    // set is picked — never merely on a re-render. Depending on the whole object (rather
    // than `current?.key` alone) is therefore exactly as safe and is what lets this effect
    // also react to `current.cards` changing under the same key (a same-set re-fetch that
    // landed a different card list), which `?.key` alone would have missed.
  }, [current, pricesAsked])

  /* The price failure of the set on screen. A read the app dropped itself has nothing to say. */
  const pricesUnread =
    priceFailure === null || priceFailure.of !== current?.key || priceFailure.failure.code === 'aborted'
      ? null
      : {
          failure: priceFailure.failure,
          busy: pricesBusy,
          onRetry: () => {
            setPricesBusy(true)
            setPricesAsked((n) => n + 1)
          },
        }

  const collected = current === null ? 0 : current.cards.filter(isCollected).length
  /* The filter narrows the grid and never re-sorts it: printed order holds (spec section 4). */
  const shown = current === null ? [] : hideMaster ? current.cards.filter((card) => !isCollected(card)) : current.cards

  if (failure !== null) {
    return (
      <FailureNotice
        failure={failure}
        title="Could not read your sets."
        onRetry={() => {
          setBusy(true)
          setAsked((n) => n + 1)
        }}
        busy={busy}
        retryLabel="Try Again"
      />
    )
  }
  if (report === null) return <Loading shape="cards" rows={12} />

  /* ROWS, NOT COPIES: a set whose only rows are master-set copies with none on hand has no copy to count and is still a set. */
  const rows = report.groups.reduce((sum, group) => sum + group.cards.length, 0) + report.no_set.length
  if (rows === 0) {
    return (
      <EmptyState
        icon="layers"
        title="No cards on hand yet"
        body="Identify a run and its cards will group here, by set, in printed order."
      />
    )
  }

  return (
    <div className="inventory-sets">
      <div className="sets-bar">
        <div className="sets-controls">
          <div className="sets-picker">
            <Select
              label="Set"
              value={current?.key ?? null}
              placeholder="Choose a set…"
              options={options.map((option) => ({
                value: option.key,
                label: option.label,
                text: option.label,
                count: option.count,
              }))}
              onChange={(next) => setSetParam(next === (options[0]?.key ?? '') ? '' : next)}
            />
          </div>
          {/* The count stays when the filter is on: it is what the filter hides, so it holds still (D313). */}
          <div>
            <HideToggle checked={hideMaster} onChange={(next) => setMasterParam(next ? 'open' : '')} count={collected}>
              Hide your master set
            </HideToggle>
          </div>
        </div>
        {/* The room beside the picker, so a failed read moves no tile (D313). */}
        <div className="sets-said">
          {ordersUnread !== null ? (
            <OrdersUnreadNotice unread={ordersUnread} prices={pricesUnread} compact />
          ) : pricesUnread !== null ? (
            <FailureNotice
              failure={pricesUnread.failure}
              title="Could not read the prices."
              onRetry={pricesUnread.onRetry}
              busy={pricesUnread.busy}
              retryLabel="Try Again"
              compact
              tight
            />
          ) : null}
        </div>
      </div>
      {current === null ? null : (
        <>
          {/* The picker names the set, so the facts under it do not. */}
          <div className="sets-header bn-facts">
            {gameLabel(current.game) ? <span>{gameLabel(current.game)}</span> : null}{' '}
            <span>{count(current.count, 'copy', 'copies')}</span>{' '}
            {/* ROWS, NEVER THE SET'S PRINTED SIZE: the denominator is the rows this view holds. */}
            <span>{`${collected} of ${current.cards.length} in your master set`}</span>
          </div>
          <div className="sets-grid">
            {shown.length === 0 ? (
              <EmptyState
                className="sets-empty"
                icon="layers"
                title="Every card of this set is in your master set."
                actions={<Button onClick={() => setMasterParam('')}>Show Every Card</Button>}
              />
            ) : (
              shown.map((card) => (
                <SetCardTile
                  key={card.sku ?? `${card.name ?? ''}|${card.number_display ?? ''}`}
                  card={card}
                  market={card.sku === null ? null : prices[card.sku]?.market ?? null}
                  claim={card.sku === null || card.qty === 0 ? null : (wanted.get(card.sku) ?? null)}
                  onOpenCard={onOpenCard}
                />
              ))
            )}
          </div>
        </>
      )}
    </div>
  )
}
