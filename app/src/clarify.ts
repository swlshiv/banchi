/* CLARIFY: what one stated fact does to the waiting cards' own listing rows (D29).
 *
 * A fact means "not this value" of one field. It writes nothing: it rules rows out on screen, and the group answer
 * sends it with the rows it left, for the server to check. No choice is written by hand, so every one comes from the
 * rows the waiting cards carry. */
import type { CandidateRow, ClarifyFact, QueueEntryWire, QueueName } from './types'

export const FACT_FIELDS: readonly { readonly field: ClarifyFact['field']; readonly label: string }[] = [
  { field: 'rarity', label: 'Rarity' },
  { field: 'set', label: 'Set' },
  { field: 'condition', label: 'Condition' },
]

/* A card with one of these reasons is answered on its own: its listing is in question, or two readings of it disagree. */
const ALONE: ReadonlySet<string> = new Set(['listing_disputed', 'name_disputed', 'free_reader_disagrees', 'readers_disagree'])

/** A card no fact touches. A card with no listing is offered guesses, and a guessed row never makes a group (D29):
 *  `server/capture_server.py` `do_review_group_answer` refuses it. The reason does not always say that two readings
 *  disagree: a card keeps its earlier reason through a name-against-number dispute, and then its rows say which reading
 *  found each. An older entry holds two readers under `low_confidence`. `server/capture_server.py` `_readings_disagree`
 *  holds the same cards. */
function answeredAlone({ reason, confidence, read, candidates }: QueueEntryWire): boolean {
  return (
    ALONE.has(reason) ||
    reason === 'no_catalog_row' ||
    candidates.some((row) => row.found_by !== undefined) ||
    (reason === 'low_confidence' && confidence === 'high' && Boolean(read.matcher_pick))
  )
}

type Waiting = { readonly queue: QueueName; readonly entry: QueueEntryWire }

/** A card a fact may touch: waiting for review, not set aside, with listing rows of its own. */
export function factable(card: Waiting): boolean {
  return card.queue === 'review' && !answeredAlone(card.entry) && card.entry.candidates.length > 0
}

export function factText(fact: ClarifyFact): string {
  return `Not ${fact.value}`
}

export function isRuledOut(row: CandidateRow, facts: readonly ClarifyFact[]): boolean {
  return facts.some((fact) => row[fact.field] === fact.value)
}

/** The rows the facts leave a card, in the card's own order. */
export function liveRows(card: Waiting, facts: readonly ClarifyFact[]): CandidateRow[] {
  return card.entry.candidates.filter((row) => !isRuledOut(row, facts))
}

/** A choice, with what pressing it adds: cards it leaves one listing, and cards it leaves fewer but more than one. */
export type FactOffer = ClarifyFact & { readonly ready: number; readonly narrowed: number }

/** Every fact the waiting rows offer beyond those in force, the largest reach first within its field. A choice that
 *  settles and narrows nothing is not offered, and neither is one that would leave a card with no row. `inForce` gives
 *  the facts that apply to a card now. */
export function factOffers<Card extends Waiting>(
  cards: readonly Card[],
  inForce: (card: Card) => readonly ClarifyFact[],
): FactOffer[] {
  const waiting = cards.filter(factable).map((card) => liveRows(card, inForce(card)))
  return FACT_FIELDS.flatMap(({ field }) => {
    const values = new Set(waiting.flatMap((live) => (live.length < 2 ? [] : live.map((row) => row[field] ?? ''))))
    values.delete('')
    const offers = [...values].flatMap((value): FactOffer[] => {
      let ready = 0
      let narrowed = 0
      for (const live of waiting) {
        const left = live.filter((row) => row[field] !== value).length
        if (left === live.length) continue
        if (left === 0) return []
        if (left === 1) ready += 1
        else narrowed += 1
      }
      return ready + narrowed === 0 ? [] : [{ field, value, ready, narrowed }]
    })
    return offers.sort((a, b) => b.ready - a.ready || b.narrowed - a.narrowed || a.value.localeCompare(b.value))
  })
}
