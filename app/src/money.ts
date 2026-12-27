/* A DOLLAR AMOUNT, SAID THE SAME WAY EVERYWHERE.
 *
 * EXTRACTED FROM `RunsComposer.tsx` ON 2026-09-11, UNCHANGED, when the run panel began
 * reporting what a finished run cost — the same move `reasons.ts` records for itself, and for
 * the same reason its header gives: a second copy defeats the point of having one.
 *
 * AND IT HAD TO LEAVE THAT FILE ANYWAY. `position.ts` states the mechanical half: React
 * Refresh only updates a module in place when EVERY export it has is a component, so one
 * exported function beside one component reloads the whole page on every edit.
 *
 * NOTHING HERE COMPUTES MONEY, WHICH IS THE RULE THIS REPO WRITES DOWN THREE TIMES.
 * `types.ts:RunPreflightTotal`, `pipeline_routes.py:_parse_preflight` and `_total` all say the
 * figure is the SERVER'S: `identify/cost.py` holds the only rate sheet in the repo. These are
 * formatters over a number that already arrived.
 *
 * NOT THE KIT. `kit/` is components, and `#/gallery` renders all of it; a formatter renders
 * nothing there. The kit owns the money VISUAL — `.bn-money` in `kit.css`, over the
 * `--bn-money` token — and the app owns the string. */

/** `$1.23`, or `—` where there is no figure. The one place a dollar amount becomes a string. */
export function money(value: number | null | undefined): string {
  return typeof value === 'number' && Number.isFinite(value) ? `$${value.toFixed(2)}` : '—'
}

/** `$66,334.71`, or `—` where there is no figure — `money()`'s own grouped sibling, never a
 *  replacement for it. A card's price is one glance at three or four digits and a thousands
 *  separator there would be noise; a STORE-WIDE TOTAL is a headline read at five or six
 *  figures, where the same comma is the difference between reading it and counting zeros.
 *  `toLocaleString` is locale-aware by design — this repo has one owner and one locale, and
 *  the day that stops being true is the day this earns an explicit `en-US`. */
export function moneyGrouped(value: number | null | undefined): string {
  if (typeof value !== 'number') return '—'
  const [whole, cents = '00'] = value.toFixed(2).split('.')
  return `$${Number(whole).toLocaleString()}.${cents}`
}

/** `+$1.20`, `−$0.35`, `$0.00`, or `—` — a CHANGE in money, grouped like `moneyGrouped`. The
 *  minus is U+2212, the sign a figure column lines up on, never a hyphen. */
export function moneySigned(value: number | null | undefined): string {
  if (typeof value !== 'number') return '—'
  const size = moneyGrouped(Math.abs(value))
  if (Math.abs(value) < 0.005) return size
  return value > 0 ? `+${size}` : `−${size}`
}

/** True where a figure is REAL MONEY and still rounds to `$0.00`.
 *
 *  IT IS A FACT ABOUT `toFixed(2)` AND THAT IS WHY IT LIVES HERE RATHER THAN IN PYTHON. A run
 *  that spent a third of a cent spent something, and a screen drawing `$0.00` over it has said
 *  the opposite of what happened — while a run that spent nothing at all, because the cache
 *  owned every card, is a different sentence again. Both are indistinguishable once a figure is
 *  rounded to money's own unit, which is why the server sends six places and not two. */
export function roundsToNothing(value: number | null | undefined): boolean {
  return typeof value === 'number' && value > 0 && value < 0.005
}

/** True where a press that pays for `cards` is quoted at a figure that would draw as `$0.00`. The server
 *  rounds its estimate to cents, so a quote of 0 over cards that go to be paid for is still money. */
export function paysUnderACent(value: number | null | undefined, cards: number): boolean {
  return cards > 0 && typeof value === 'number' && value < 0.005
}

/** A money string as a price FIELD holds it: two places, no `$`, no grouping — `349.9900` from a
 *  TCGplayer export becomes `349.99` (D221: every dollar figure is drawn to the cent). Null
 *  where the text is not money. The field draws its own `$`, and what the field shows is what a
 *  press sends, so this is the one place an export's four places are cut to two. */
export function moneyField(text: string | null | undefined): string | null {
  if (typeof text !== 'string') return null
  const trimmed = text.trim()
  if (!/^\d+(\.\d+)?$/.test(trimmed) && !/^\.\d+$/.test(trimmed)) return null
  return Number(trimmed).toFixed(2)
}
