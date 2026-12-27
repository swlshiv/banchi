/* app/src/OrdersMissing.tsx — the walked orders' cards that no box holds, each with its picture
 * (`docs/specs/order-walk-plan.md` §13). `Orders.tsx` picks where it stands. */
import { Component, useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react'
import { onRereadDone, rereading } from './afterWrite'
import { lineReason, liveLinesOf, type BuyerGroup, type CopyCounts } from './orderBuyers'
import { missingReason } from './orderReasons'
import { WalkGroupHead } from './OrdersWalkPane'
import { buyerLabel } from './orderView'
import { CardThumb, CardLine } from './kit'
import { getSkuPhotosSettled, photoUrl, type SkuPhotoEntry } from './server'
import type { OrderRow, ResolvedLine, ResolvedOrder } from './types'

/** One card (SKU) the boxes cannot fill. A shortage several orders share belongs to none of their lines, so there is
 *  one row per SKU, and `count` is `copiesBySku`'s `notInBoxes`: the rows add up to "not in boxes". */
export type MissingCard = {
  readonly sku: string
  readonly name: string | null
  readonly set: string | null
  readonly number: string | null
  readonly condition: string | null
  readonly imageUrl: string | null
  /** The catalogue has not answered for this picture yet. */
  readonly pending: boolean
  readonly count: number
  readonly reason: string
  /** "Wanted by Ada Lovelace", only where the walk holds more than one buyer. */
  readonly buyer: string | null
}

/** A TCGplayer line title, "<Product Line> - <Set>: <Product> [- #<number>] [- <Condition>]". The order feed
 *  sends a title and no set, number or condition, so those are read from this whole shape only; any other
 *  name is drawn as it is. The set and the product may each hold ": ", so the cut is after the set the
 *  server knows (`set_name`, or `matched_set` for a title-only line), and at the first ": " where it
 *  knows none. */
const TITLE_BODY = /^[^:]+? - (.+)$/
/** The words a condition at the end of a title starts with. */
export const TITLE_CONDITION = /^(?:Near Mint|Lightly Played|Moderately Played|Heavily Played|Damaged|Unopened)\b/
/* Groups: product, number, condition. */
const TITLE_TAIL = new RegExp(`^(.+?)(?: - #(.*?))?(?: - (${TITLE_CONDITION.source.slice(1)}.*))?$`)

function readTitle(name: string, set: string | null) {
  const body = TITLE_BODY.exec(name)?.[1]
  if (body === undefined) return null
  const cut = set !== null && body.startsWith(`${set}: `) ? set.length : body.indexOf(': ')
  const tail = cut < 0 ? null : TITLE_TAIL.exec(body.slice(cut + 2))
  if (tail === null) return null
  return { set: body.slice(0, cut), product: tail[1]!, number: tail[2] || null, condition: tail[3] ?? null }
}

/** `counts` is `copiesBySku` over the walked orders, with the walk plan's shortage (`withShorts`). A card's picture, facts
 *  and reason are read off the first open line that the resolver could not fill, or the first open line where the
 *  shortage is only the shared one. `onHandNow` names the cards the plan knows are shorter than the orders read says, with
 *  the copies still on hand: that line's own counts are older, so its reason is said from these alone. */
export function missingCards(
  counts: ReadonlyMap<string, CopyCounts>,
  keys: ReadonlySet<string>,
  groups: readonly BuyerGroup[],
  answers: ReadonlyMap<string, ResolvedOrder>,
  manyBuyers: boolean,
  onHandNow: ReadonlyMap<string, number>,
): MissingCard[] {
  const wanting = new Map<string, { group: BuyerGroup; order: OrderRow; line: ResolvedLine }[]>()
  for (const group of groups) {
    for (const order of group.orders) {
      /* Open orders alone are ever called missing (D63). */
      if (!order.open || !keys.has(order.key)) continue
      for (const line of liveLinesOf(order, answers)) {
        if (line.owed <= 0) continue
        const held = wanting.get(line.sku)
        if (held === undefined) wanting.set(line.sku, [{ group, order, line }])
        else held.push({ group, order, line })
      }
    }
  }
  const out: MissingCard[] = []
  for (const [sku, wants] of wanting) {
    const count = counts.get(sku)?.notInBoxes ?? 0
    if (count <= 0) continue
    const { order, line } = wants.find((one) => one.line.outstanding > 0) ?? wants[0]!
    const row = order.lines.find((one) => one.sku === sku)
    const name = row?.name ?? line.line.name
    const set = row?.set_name ?? row?.matched_set ?? null
    const title = name === null ? null : readTitle(name, set)
    const condition = row?.condition ?? line.line.condition ?? title?.condition ?? null
    const buyers = [...new Set(wants.map((one) => buyerLabel(one.group)))]
    const newer = onHandNow.get(sku)
    out.push({
      sku,
      name: title?.product ?? name,
      set: set ?? title?.set ?? null,
      number: row?.number ?? line.line.number ?? title?.number ?? null,
      condition,
      imageUrl: row?.image_url ?? null,
      pending: row?.image_pending === true,
      count,
      reason:
        newer !== undefined
          ? missingReason('short', { sealed: false, onHand: newer, sold: 0, retired: 0, recorded: 0 })
          : missingReason(lineReason(order, line), {
              sealed: condition === 'Unopened',
              onHand: line.on_hand,
              sold: line.sold,
              retired: line.retired,
              /* "Already sold to this buyer" is one buyer's fact, so it is said only where one buyer wants the card. */
              recorded: buyers.length > 1 ? 0 : wants.reduce((sum, one) => sum + (one.order.progress.find((p) => p.sku === sku)?.recorded ?? 0), 0),
            }),
      buyer: manyBuyers ? `Wanted by ${buyers.join(', ')}` : null,
    })
  }
  return out
}

/** A late answer: a stock picture's address, the owner's own photograph (each place asks for the
 *  size it draws), or none. */
type LatePicture = string | SkuPhotoEntry | null

/** The pictures the orders read had no answer for yet, asked again until the catalogue does. The
 *  screen calls it once and hands the answers to each place it draws the cards. */
export function useLatePictures(cards: readonly MissingCard[]): ReadonlyMap<string, LatePicture> {
  const [found, setFound] = useState<ReadonlyMap<string, LatePicture>>(new Map())
  const asked = [...new Set(cards.filter((card) => card.pending && card.imageUrl === null).map((card) => card.sku))].sort().join(' ')
  useEffect(() => {
    if (asked === '') return
    return getSkuPhotosSettled(asked.split(' '), (answer, covered) => {
      setFound((held) => {
        const next = new Map(held)
        for (const sku of covered) {
          if (answer.pending.includes(sku)) continue
          next.set(sku, answer.stockPhotos[sku] ?? answer.photos[sku] ?? null)
        }
        return next
      })
    }, true)
  }, [asked])
  return found
}

/** `pane`: large pictures where the card to pick would be. `walk`: the walk list's last group. */
export function MissingCards({
  cards,
  late,
  place,
  className,
}: {
  readonly cards: readonly MissingCard[]
  /** `useLatePictures`' answers. */
  readonly late: ReadonlyMap<string, LatePicture>
  readonly place: 'pane' | 'walk'
  readonly className?: string
}) {
  const [open, setOpen] = useState(true)
  const lateSrc = (picture: LatePicture): string | null =>
    picture === null || typeof picture === 'string'
      ? picture
      : photoUrl(picture.box, picture.index, picture, null, place === 'pane' ? 960 : 480)
  const section = useRef<HTMLElement>(null)
  /* A group folded when a read failed had no card to measure then. It is measured as it opens, before the paint, so its
     first card is never cut (`HoldWalkHeight`). */
  useLayoutEffect(() => {
    const column = section.current?.closest<HTMLElement>('.orders-walk')
    if (open && column?.dataset.held === 'failed') floorFirstCard(column)
  }, [open])
  return (
    <section
      ref={section}
      className={['orders-missing', place === 'pane' ? 'bn-panel' : '', className ?? ''].filter(Boolean).join(' ')}
      aria-label="Missing cards"
      data-place={place}
    >
      {place === 'pane' ? (
        <h3 className="orders-missing-head">Missing Cards</h3>
      ) : (
        <h3 className="orders-missing-grouphead">
          <WalkGroupHead
            parts={{ head: 'Not in Boxes', count: null }}
            count={cards.reduce((sum, card) => sum + card.count, 0)}
            open={open}
            onToggle={() => setOpen(!open)}
          />
        </h3>
      )}
      <ul className="orders-missing-list" hidden={place === 'walk' && !open}>
        {cards.map((card) => (
          <li className="orders-missing-card" key={card.sku}>
            <CardThumb
              src={card.imageUrl ?? lateSrc(late.get(card.sku) ?? null)}
              pending={card.pending && !late.has(card.sku)}
              alt={card.name ?? 'Not Identified Yet'}
              size={place === 'pane' ? 'lg' : 'md'}
            />
            <span className="orders-missing-facts">
              <CardLine name={card.name} set={card.set} number={card.number} condition={card.condition} />
              <span className="orders-missing-count">{card.count} missing</span>
              <span className="orders-missing-why">{card.reason}</span>
              {card.buyer === null ? null : <span className="orders-missing-why">{card.buyer}</span>}
            </span>
          </li>
        ))}
      </ul>
    </section>
  )
}

type HoldProps = {
  readonly column: RefObject<HTMLElement | null>
  /** The missing cards, told apart by SKU. */
  readonly cards: readonly MissingCard[]
  /** A copy has been sold in this walk, so a card that arrives now arrived by a write. */
  readonly sold: boolean
  /** The presses of this walk that still stand. One more holds the column, and none lets it go. */
  readonly sales: number
  /** The cards of those presses, by card id. */
  readonly pressedCards: readonly string[]
  /** The cards sold on this screen whose sales still stand, by card id. */
  readonly standing: ReadonlySet<string>
  /** The plan on screen is the one for the walked orders, no read of it that a write asked for is still to end, and no
   *  order of the walk stands closed. */
  readonly settled: boolean
  /** Every walked order is finished, so the walk column says so in place of the cards. */
  readonly done: boolean
  /** The card column beside the walk. */
  readonly beside: RefObject<HTMLElement | null>
  /** The walk's plan could not be read. */
  readonly failed: boolean
  /** A plan is on screen. */
  readonly drawn: boolean
  /** What the person chose to see. A change to it lets the column take its own height again. A sale
   *  that closes an order is not a choice, so the walked orders are not part of it. */
  readonly scope: string
}

type Heights = { readonly column: number; readonly beside: number }

/** Keeps `node` at `height`, or lets it take its own again (`null`). `data-held` and the property are what `Orders.css`
 *  reads; `min-height` holds where its rule sets the held height to `auto`. `as` is the value of `data-held`. */
function hold(node: HTMLElement | null, height: number | null, as: '' | 'failed' = ''): void {
  if (node === null) return
  if (height === null) {
    node.style.removeProperty('min-height')
    delete node.dataset.held
    return
  }
  node.style.setProperty('--orders-walk-held', `${height}px`)
  node.style.minHeight = `${height}px`
  node.dataset.held = as
}

/** After a failed read the walk's missing group scrolls in the room left, and `Orders.css` never makes that room less
 *  than its heading and first card. Measured, since a card's height follows its words. A folded group keeps the last. */
function floorFirstCard(column: HTMLElement): void {
  const group = column.querySelector<HTMLElement>(':scope > .orders-missing')
  const card = group?.querySelector<HTMLElement>('.orders-missing-card')
  if (!group || !card || card.getClientRects().length === 0) return
  const end = card.getBoundingClientRect().bottom - group.getBoundingClientRect().top + group.scrollTop
  group.style.setProperty('--orders-missing-first', `${Math.ceil(end)}px`)
}

/** A SALE MOVES NOTHING (D313). The buyer list stands under the walk, and a sale may change what the column says: a
 *  card it makes missing joins the end of the walk list, a figure or a reason takes a line more or less. So from the
 *  press the walk column keeps the height it had and scrolls in place, through the Done state of a finished walk, until
 *  the person changes what he sees, or undoes every sale. A finished walk forgets its sales, so the hold remembers
 *  their cards and reads which still stand. For as long, the card column keeps at least the height it
 *  had at each press: a finished walk empties it, and a page that got shorter would scroll the list down the window.
 *  A FAILED READ MOVES NOTHING EITHER: the walk column and the card column keep at least the height of the plan they
 *  drew, until a read lands (the walk column grows only to show the failure notice and the first missing card whole).
 *  A first read that fails has no such frame. A class for `getSnapshotBeforeUpdate`, which reads the height before the
 *  change is drawn. */
export class HoldWalkHeight extends Component<HoldProps> {
  /** The cards that arrived by a sale. The column stays held while one of them is still listed. */
  private arrived = new Set<string>()
  /** A press of this walk holds the column. */
  private pressed = false
  /** The last standing sale was taken back, and its hold has not yet gone. */
  private undone = false
  /** The cards this walk's presses named, while they hold the column. */
  private sold = new Set<string>()
  /** The walk has finished and so has forgotten its sales: `sold` says which may still stand. */
  private finished = false
  /** A sale of the walk stood at the last update. */
  private stood = false
  private stopHearing: (() => void) | null = null

  /* The hold waits for the re-reads after a write, and their end may change no prop. */
  componentDidMount() {
    this.stopHearing = onRereadDone(() => this.forceUpdate())
  }

  componentWillUnmount() {
    this.stopHearing?.()
  }

  getSnapshotBeforeUpdate(): Heights {
    const tall = (ref: RefObject<HTMLElement | null>) => ref.current?.getBoundingClientRect().height ?? 0
    return { column: tall(this.props.column), beside: tall(this.props.beside) }
  }

  componentDidUpdate(before: HoldProps, _state: unknown, heights: Heights) {
    const column = this.props.column.current
    if (column === null) return
    if (this.props.failed) {
      if (!before.failed && before.drawn) {
        hold(column, heights.column, 'failed')
        hold(this.props.beside.current, heights.beside)
      }
      /* On every update while held: a second failed buyer brings other cards. */
      if (column.dataset.held === 'failed') floorFirstCard(column)
      return
    }
    if (before.failed) {
      hold(column, null)
      hold(this.props.beside.current, null)
      this.arrived.clear()
      this.pressed = false
      this.forgetSales()
    }
    if (before.scope !== this.props.scope) {
      this.arrived.clear()
      this.pressed = false
      this.undone = false
      this.forgetSales()
    } else {
      if (this.props.sales > before.sales) {
        this.pressed = true
        hold(this.props.beside.current, heights.beside)
      }
      /* A card that arrives by a sale holds too. Only its card leaving ends that hold: an undo forgets the sale before
         the card goes. `before.sold` too: a sale that closes an order changes the walked set, and the walk may forget
         the sale in the same update that brings the card. */
      const known = new Set(before.cards.map((card) => card.sku))
      if (this.props.sold || before.sold || this.arrived.size > 0) {
        for (const card of this.props.cards) if (!known.has(card.sku)) this.arrived.add(card.sku)
      }
    }
    for (const cid of this.props.pressedCards) this.sold.add(cid)
    if (this.props.done && this.sold.size > 0) this.finished = true
    const stands = this.props.sales > 0 || (this.finished && [...this.sold].some((cid) => this.props.standing.has(cid)))
    /* Every sale undone lets the hold go, once the orders the sales closed are back: the press's, and that of a card a
       sale made missing, which another screen's sale may keep listed. A finished walk forgets its sales too and is no
       Undo, so it keeps the height (`done`). Until the re-reads after the Undo end (`rereading`), the walk on screen
       may lack an order the Undo reopens: a finished walk keeps no list of the orders its sales closed. The walk's own
       plan read may bring a row after that round, so the walk is not `settled` until it ends. */
    if (stands || this.props.done) this.undone = false
    else if (this.stood) this.undone = true
    this.stood = stands
    if (!stands && this.props.settled && !rereading() && !this.props.done) {
      this.pressed = false
      if (this.undone) this.arrived.clear()
      this.undone = false
      this.forgetSales()
    }
    const listed = this.props.cards.some((card) => this.arrived.has(card.sku))
    if (!listed) this.arrived.clear()
    if (!listed && !this.pressed) {
      delete column.dataset.held
      hold(this.props.beside.current, null)
    } else if (column.dataset.held === undefined) {
      column.style.setProperty('--orders-walk-held', `${heights.column}px`)
      column.dataset.held = ''
    }
  }

  private forgetSales(): void {
    this.sold.clear()
    this.finished = false
  }

  render() {
    return null
  }
}
