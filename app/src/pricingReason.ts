/* THE SHORT REASON ON A PRICING ROW. The server sends one sentence per live listing, clauses joined by "; ". A row
   draws one line, so it draws one clause of it and keeps the whole sentence for its title and its details.
   Needs You: the LAST clause, the one that put the row there. Suggested: the FIRST clause, the main trigger.
   BANDAID (DEBT-short-reason-code): the cut reads the server's word order. A short reason code from the server
   would replace it. */

const MONEY_TAIL = /^at or above \$([\d,]+)(?:\.(\d{2}))?$/
const CAP_TAIL = /^capped at your (\d+(?:\.\d+)?)%$/

/** The clause the server put last, in words a row can say on its own. An unknown clause comes back as the server wrote it. */
function tailWords(tail: string): string {
  const money = MONEY_TAIL.exec(tail)
  if (money !== null) return `worth $${money[1]}${money[2] === undefined || money[2] === '00' ? '' : `.${money[2]}`} or more, your call`
  const cap = CAP_TAIL.exec(tail)
  if (cap !== null) return `price move capped at your ${cap[1]}%`
  return tail
}

/** A Needs You live row: the text after the last "; ". */
export function needsYouReason(full: string): string {
  const parts = full.split('; ')
  return tailWords((parts[parts.length - 1] ?? '').trim())
}

/** A Suggested live row: the first clause. */
export function suggestedReason(full: string): string {
  return (full.split('; ')[0] ?? '').trim()
}

/** The one line a live row draws, by the group the server put it in. */
export function shortReason(full: string, group: 'needs_you' | 'suggested' | 'at_rule'): string {
  if (full.trim() === '') return ''
  return group === 'needs_you' ? needsYouReason(full) : suggestedReason(full)
}

/** The same line in a narrow column: cut at its first comma, so the decisive words ("Unsold 95 days", "Worth $25 or more") stay
 *  and the rest is one press away in the row's title and details. A line with no comma is already short. */
export function narrowReason(short: string): string {
  const at = short.indexOf(', ')
  return at === -1 ? short : short.slice(0, at)
}
