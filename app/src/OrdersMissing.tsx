/* app/src/OrdersMissing.tsx — the walked orders' cards that no box holds, each with its picture
 * (`docs/specs/order-walk-plan.md` §13). `Orders.tsx` picks where it stands. */
import { Component, useEffect, useState, type RefObject } from 'react'
import { lineReason, walkableOf, type BuyerGroup } from './orderBuyers'
import { missingReason } from './orderReasons'
import { WalkGroupHead } from './OrdersWalkPane'
import { buyerLabel } from './orderView'
import { CardThumb, CardLine } from './kit'
import { getSkuPhotosSettled, photoUrl } from './server'
import type { ResolvedOrder } from './types'

/** One missing order line. `count` is the line's `outstanding`, so the rows add up to "not in boxes". */
export type MissingCard = {
  readonly key: string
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
  /** "For Ada Lovelace", only where the walk holds more than one buyer. */
  readonly buyer: string | null
}

/** A TCGplayer line title, "<Product Line> - <Set>: <Product> [- #<number>] [- <Condition>]". The order feed
 *  sends a title and no set, number or condition, so those are read from this whole shape only; any other
 *  name is drawn as it is. Groups: set, product, number, condition. */
const TITLE = /^[^:]+? - (.+): (.+?)(?: - #(.*?))?(?: - ((?:Near Mint|Lightly Played|Moderately Played|Heavily Played|Damaged|Unopened)\b.*))?$/

export function missingCards(
  keys: ReadonlySet<string>,
  groups: readonly BuyerGroup[],
  answers: ReadonlyMap<string, ResolvedOrder>,
  manyBuyers: boolean,
): MissingCard[] {
  const out: MissingCard[] = []
  for (const group of groups) {
    for (const order of group.orders) {
      if (!keys.has(order.key)) continue
      for (const line of answers.get(order.key)?.lines ?? []) {
        if (line.outstanding <= 0) continue
        const row = order.lines.find((one) => one.sku === line.sku)
        const name = row?.name ?? line.line.name
        const title = name === null ? null : TITLE.exec(name)
        const condition = row?.condition ?? line.line.condition ?? title?.[4] ?? null
        const reason = lineReason(order, line)
        const many = walkableOf(group).length > 1
        out.push({
          key: `${order.key}/${line.sku}`,
          sku: line.sku,
          name: title?.[2] ?? name,
          set: row?.set_name ?? title?.[1] ?? null,
          number: row?.number ?? line.line.number ?? (title?.[3] || null),
          condition,
          imageUrl: row?.image_url ?? null,
          pending: row?.image_pending === true,
          count: line.outstanding,
          reason: missingReason(reason, {
            sealed: condition === 'Unopened',
            onHand: line.on_hand,
            sold: line.sold,
            retired: line.retired,
            recorded: order.progress.find((one) => one.sku === line.sku)?.recorded ?? 0,
          }),
          buyer: manyBuyers ? `For ${buyerLabel(group)}${many ? `, order ${order.number}` : ''}` : null,
        })
      }
    }
  }
  return out
}

/** The pictures the orders read had no answer for yet, asked again until the catalogue does. */
function useLatePictures(cards: readonly MissingCard[]): ReadonlyMap<string, string | null> {
  const [found, setFound] = useState<ReadonlyMap<string, string | null>>(new Map())
  const asked = [...new Set(cards.filter((card) => card.pending && card.imageUrl === null).map((card) => card.sku))].sort().join(' ')
  useEffect(() => {
    if (asked === '') return
    return getSkuPhotosSettled(asked.split(' '), (answer, covered) => {
      setFound((held) => {
        const next = new Map(held)
        for (const sku of covered) {
          if (answer.pending.includes(sku)) continue
          const own = answer.photos[sku]
          next.set(sku, answer.stockPhotos[sku] ?? (own === undefined ? null : photoUrl(own.box, own.index, own)))
        }
        return next
      })
    })
  }, [asked])
  return found
}

/** `pane`: large pictures where the card to pick would be. `walk`: the walk list's last group. */
export function MissingCards({
  cards,
  place,
  className,
}: {
  readonly cards: readonly MissingCard[]
  readonly place: 'pane' | 'walk'
  readonly className?: string
}) {
  const late = useLatePictures(cards)
  const [open, setOpen] = useState(true)
  return (
    <section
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
          <li className="orders-missing-card" key={card.key}>
            <CardThumb
              src={card.imageUrl ?? late.get(card.sku) ?? null}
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
  /** The missing cards' keys. */
  readonly cards: readonly MissingCard[]
  /** A copy has been sold in this walk, so a card that arrives now arrived by a write. */
  readonly sold: boolean
  /** What the person chose to see. A change to it lets the column take its own height again. */
  readonly scope: string
}

/** A SALE MOVES NOTHING (D313). A card a sale makes missing joins the end of the walk list, and the buyer list
 *  stands under the walk, so the walk column keeps the height it had and scrolls to the new row. A class for
 *  `getSnapshotBeforeUpdate`, which reads that height before the row is drawn. */
export class HoldWalkHeight extends Component<HoldProps> {
  /** The cards that arrived by a sale. The column stays held while one of them is still listed. */
  private arrived = new Set<string>()

  getSnapshotBeforeUpdate(): number {
    return this.props.column.current?.getBoundingClientRect().height ?? 0
  }

  componentDidUpdate(before: HoldProps, _state: unknown, height: number) {
    const column = this.props.column.current
    if (column === null) return
    if (before.scope !== this.props.scope) this.arrived.clear()
    else {
      /* A sale starts a hold. Only its card leaving ends it: an undo forgets the sale before the card goes. */
      const known = new Set(before.cards.map((card) => card.key))
      if (this.props.sold || this.arrived.size > 0) {
        for (const card of this.props.cards) if (!known.has(card.key)) this.arrived.add(card.key)
      }
    }
    if (!this.props.cards.some((card) => this.arrived.has(card.key))) {
      this.arrived.clear()
      delete column.dataset.held
    } else if (column.dataset.held === undefined) {
      column.style.setProperty('--orders-walk-held', `${height}px`)
      column.dataset.held = ''
    }
  }

  render() {
    return null
  }
}
