import { boxTitle } from './kit/data'
import { count, listWords } from './kit/dataRules'
import type { RunSummary } from './types'

/* WHICH DRAWER A RUN WAS OVER, AND WHAT THE OWNER CALLS IT — one answer, three screens.
 *
 * THE COMPLAINT THAT PRODUCED THIS (D56): *"I need the pricing tab to include the name of
 * the box that i gave it, not just the date and the raw box number."* `#/pricing`'s run
 * picker drew `2026-08-30-box3-01` over `15 SKUs` — a directory name and a count — while the
 * store had been holding `RB Epics` the whole time. Every screen that mentions a run had the
 * same hole, and each was one lookup away from filling it.
 *
 * THE BOX IS THE SERVER'S ANSWER NOW. `server/pipeline_routes.py:_summary` sends `box` and
 * `box_name` on every run: the first by `_run_box`, which reads the manifest's scope block
 * and falls back to the capture directory's own name; the second by joining that number
 * against the box registry AT READ TIME, so a rename lands on the next poll rather than on
 * the next run. Neither is stored on the run, and `box_name` must never be — D20 makes a
 * rename a live edit that relabels every card in the box on every screen that draws one, so a
 * name copied into a manifest would go stale the first time the drawer is relabelled.
 *
 * WHAT THIS REPLACES IS A SECOND IMPLEMENTATION OF `_run_box` IN TYPESCRIPT. `boxOf` used to
 * derive the box itself, with `/box(\d+)/` over the whole capture path where the server
 * anchors `^box(\d+)` on its BASENAME — so a parent directory with a number after `box` in it
 * would have answered differently on the two sides. It agreed on every run on this machine and
 * was one oddly-named folder from not agreeing, which is the kind of disagreement that shows
 * up as a run filed under the wrong box and nothing else. The derivation survives only as the
 * fallback below.
 */

/** Which box a run was over.
 *
 *  THE SERVER'S ANSWER FIRST, THE OLD DERIVATION SECOND, and the second half is kept for one
 *  reason: this payload is cast rather than validated, so a server predating `box` answers
 *  without it and the screens must not lose their grouping over a field that is merely
 *  absent. Same shape `PricingPayload.written_at` takes for the same reason. */
export function boxOf(row: RunSummary): number | null {
  if (typeof row.box === 'number') return row.box
  if (row.scope != null) return row.scope.box
  /* THE PATH ARM IS GONE FROM BOTH SIDES OF THE WIRE (D180).
     `/box(\d+)/` over the capture directory was this file's copy of
     `server/pipeline_routes.py:_run_box`'s fallback, and deleting the server's while leaving
     this one would have put the same wrong answer back one layer out. It is wrong on two of
     the operator's own runs: `2026-09-02-box6-01`'s 65 cards are all in box 3 today and
     `2026-08-29-box1-01`'s 99 are too, while the regex answers 6 and 1 — and box 6 has never
     existed on that store. A directory name is a CONVENTION; the sidecar is the claim.

     NULL IS THE HONEST ANSWER AND EVERY READER HERE ALREADY HANDLES IT. `runPlace` names the boxes
     the run's cards stand in, or none (`NO_BOX`), which is better than a number that resolves: a run
     filed under the wrong drawer is the one fault nothing downstream can detect. */
  return null
}

/** A run the free reader made for itself. It is named as any run is, and says `FREE_READ`. */
export function isFreeReaderRun(row: RunSummary): boolean {
  return /-match-sweep-\d+$/.test(row.run)
}

/** What a run's name says of a free read. */
export const FREE_READ = 'Free Read'

/** The drawer's own NAME, or `Box <n>` where it has none — `boxTitle`'s own fallback.
 *
 *  D259 OVERRIDES THIS FUNCTION'S OWN EARLIER ARGUMENT. It used to draw `Box 3 · RB Epics`,
 *  both halves always, because D56 has the number travel beside the name. The owner's later
 *  ruling is explicit that the number is never shown, "those box numbers are arbitrary index
 *  values". The box-sweep that found this also found the typed `·` itself was a defect on its
 *  own: a literal middle dot baked into the template, which D218 forbids independently of
 *  D259. Both are fixed the same way, by falling to `boxTitle`'s single name-or-number
 *  answer. A box that has since been deleted still gets the honest fallback: the run
 *  remembers a number the registry no longer has, and the number alone is what is left to
 *  say. */
/*  A REAL BOX NUMBER GETS A STRING BACK. Every caller passes a number the
 *  types already guarantee — `CartBox.box` and `RunScope.box` are both plain `number` — so a
 *  nullable return had three call sites each answering a state none of them can be in, and
 *  answering it three different ways.
 *
 *  IT IS NOT A COMPILE-TIME PROOF, AND CLAIMING SO WAS THE FIRST DRAFT'S MISTAKE. Removing
 *  this signature produces no type error anywhere: JSX renders a `null` child as nothing and a
 *  template literal stringifies it, so both shapes these values arrive in swallow it silently.
 *  TypeScript never had a stake in this.
 *
 *  WHAT THE DELETED FALLBACKS WERE WORTH IS ZERO, MEASURED. Two of the three carried
 *  `?? Box ${box}`, which on a null box renders the string `Box null` — the same garbage one
 *  step later. The third carried nothing and rendered empty. They read as defensiveness and
 *  were noise: there is nothing honest to draw from a box number the server failed to send,
 *  and the guard against that belongs at the source — T7's subset-scope case — not here.
 *
 *  The nullable arm stays for a caller holding a `boxOf` answer, which can genuinely be null: a
 *  payload with no `box` field and no scope block. */
export function boxLabel(box: number, name: string | null | undefined): string
export function boxLabel(
  box: number | null | undefined,
  name: string | null | undefined,
): string | null
export function boxLabel(
  box: number | null | undefined,
  name: string | null | undefined,
): string | null {
  if (typeof box !== 'number') return null
  return boxTitle(name, box)
}

/** What stands in the box's place for a run with no box on record. */
export const NO_BOX = 'No Box'

/** Where a run was, in two pieces a screen may wrap between: the box that leads, and the words that
 *  stay together after it. `all` names every box of the run, in name order. */
export type RunPlace = { readonly lead: string; readonly tail: string | null; readonly all: readonly string[] }

/** Box names in the order a person counts them: Row 2 before Row 10. */
export const BY_NAME = new Intl.Collator('en-US', { numeric: true, sensitivity: 'base' })

/** THE one place of a run: its box, or the first of its boxes and how many more. Null where no box is known.
 *
 *  A RUN OVER A DRAWER THAT HAS SINCE BEEN DELETED SAYS SO, IN THAT WORD (D145).
 *  The owner's report: *"i deleted an old box 1, started writing into a new box (now new box 1)
 *  and if i go on say my runs tab it shows that i'd run a 'Box 1' run a long time ago etc. it's
 *  confusing."* Every run over both drawers drew `Box 1`, because the number is all a run had
 *  and D20 hands the number back out the moment a drawer is deleted.
 *
 *  `(Deleted)` AND NOT `(Former)`. Both are short and neither is
 *  jargon, and that is exactly why the more specific one wins: "former" says this is not the
 *  current box 1 and leaves the reader to wonder what became of it — renamed? renumbered? moved
 *  to another shelf? — while "deleted" names the event the operator performed and remembers
 *  performing. `docs/DESIGN.md`'s register rule is sentences a person reads, and the sentence
 *  here is *the box 1 I deleted*.
 *
 *  The title is `boxTitle`'s single answer, name or number (D259), and `(Deleted)` follows it. The
 *  name behind that title is the departed drawer's own, joined by the server off the
 *  `box_deleted` history line rather than off the registry — there is no registry entry left. */
export function runPlace(row: RunSummary): RunPlace | null {
  const box = boxOf(row)
  if (box !== null) {
    const title = boxTitle(row.box_name, box)
    return { lead: title, tail: row.box_former === true ? '(Deleted)' : null, all: [title] }
  }
  const all = [...(row.box_names ?? [])].sort(BY_NAME.compare)
  const [lead] = all
  if (lead !== undefined) return { lead, tail: all.length > 1 ? `and ${count(all.length - 1, 'More Box', 'More Boxes')}` : null, all }
  /* A reply that counts the boxes and does not name them: the count is what is known. */
  return (row.boxes ?? 0) > 1 ? { lead: `${row.boxes} Boxes`, tail: null, all: [] } : null
}

/** A run's place as one string, `NO_BOX` where none is known. */
export function runPlaceLabel(row: RunSummary): string {
  const place = runPlace(row)
  if (place === null) return NO_BOX
  return place.tail === null ? place.lead : `${place.lead} ${place.tail}`
}

/** Every box of a run over several, as one phrase. Null for every other run. */
export function runBoxList(row: RunSummary): string | null {
  const all = runPlace(row)?.all ?? []
  return all.length > 1 ? listWords(all) : null
}

/** The cards a run read: those with an answer in it, whatever the last match did with them, so a card whose
 *  answer a changed game sets aside still counts. The match's own count where the run keeps no answers. */
export function cardsRead(row: RunSummary): number | undefined {
  return row.answered == null ? row.counts.cards_in : row.answered - (row.no_answer?.length ?? 0)
}

/** How many cards a run holds: of a joined run the cards it read (`cardsRead`), as its own page says, else
 *  the selection that ran (`scope.cards`, null for a whole box), else the cards it was sent over together with
 *  those answered from the store, which `photographed` leaves out, else the cards of a press that sent
 *  nothing, else the cards its record names, as a free read not matched yet holds. Null where the run
 *  records none of them. */
export function runCards(row: RunSummary): number | null {
  const joined = row.counts?.cards_in === undefined ? undefined : cardsRead(row)
  const over = row.photographed == null ? undefined : row.photographed + (row.already_answered ?? 0)
  const n = joined ?? row.scope?.cards ?? over ?? row.nothing_sent ?? row.recorded_cards
  return typeof n === 'number' ? n : null
}

/** `1 Card`, `41 Cards`: the count as a run's name says it. */
export function runCardsSaid(row: RunSummary): string {
  const n = runCards(row)
  return n === null ? 'Card Count Unknown' : count(n, 'Card')
}

/** What the capture screen calls the drawer in front of the operator: its NAME, and its number
 *  only where the owner has not given it one (D142).
 *
 *  THE OWNER'S INSTRUCTION, 2026-09-11: *"i dont need to see box number in capture screen"*.
 *  D20 is why that is answerable at all — a box is addressed by its name and names are unique,
 *  so `RB Epics` identifies a drawer as completely as `Box 3` does and identifies it in the word
 *  the operator actually thinks in. At the lens they are not walking a shelf or reading a path;
 *  they are putting cards into the box that is open on the desk, and they named it.
 *
 *  AN UNNAMED BOX STILL DRAWS ITS NUMBER, AND THAT IS NOT AN EXCEPTION TO THE INSTRUCTION. D20
 *  makes a name unique and deliberately NOT required, so a box with none is an ordinary box; its
 *  number is then the only thing it HAS to be called, and `boxLabel`'s own rule applies — a
 *  placeholder in the name's place would draw a fault where there is none (D56). The number is
 *  removed as the thing the operator has to read PAST, never as the thing a box IS.
 *
 *  `boxLabel` IS UNCHANGED AND IS STILL WHAT EVERY OTHER SCREEN USES. `Box 3 · RB Epics` is
 *  correct on `#/runs`, `#/pricing` and the run receipts for the reason written there: the
 *  number is the shelf, the photograph directory and what every refusal in
 *  `server/pipeline_routes.py` names, and those screens are read next to all three. The capture
 *  screen is the one place the operator is holding the physical box, which is why it is the one
 *  place that can drop the number — and why this is a second function rather than an argument to
 *  the first. The position LABEL (`pipeline/join.py:Position`) is untouched everywhere, this
 *  screen's own filmstrip and receipts included: the Fulfiller reads those, and he is walking a
 *  shelf he did not pack. */
export function captureBoxLabel(box: number, name: string | null | undefined): string {
  return boxTitle(name, box)
}

/** SEVERAL DRAWERS, AS ONE PHRASE — `boxLabel`'s plural, and the name is deliberately dropped
 *  from it.
 *
 *  WHY THIS EXISTS. A run is one box (D180) and `boxLabel` answers for one, which was the whole
 *  vocabulary while a scope was a drawer. A scope can now be a STATE narrowed by a game or a
 *  sitting, and 1,091 of the owner's 2,535 stamped cards — 43% — were photographed in a sitting
 *  that spanned more than one drawer, so "several drawers" is the ordinary case rather than the
 *  exotic one and it needs a phrase of its own.
 *
 *  ONE DRAWER KEEPS EVERY WORD `boxLabel` GIVES IT: `Box 3 · RB Epics`, and `Box 3` alone where
 *  the owner has not named it, because a name is optional and a placeholder would draw a fault
 *  where there is none (D56).
 *
 *  SEVERAL DRAWERS DROP THE NAMES, AND THAT IS NOT A WEAKENING OF D56. That entry's rule is
 *  that the name travels BESIDE the number rather than replacing it, and both halves are drawn
 *  — on the drawer's own card, which is where the operator is choosing it. What this phrase has
 *  to do is COUNT, in a line read beside a dollar figure, and `Box 1 · RB Epics, Box 4 and Box
 *  5 · SV bulk` puts the list separator and the name separator on the same character: the
 *  reader cannot tell three drawers from five. The number is what stays because it is the
 *  shelf, the photograph directory and what every refusal in `server/pipeline_routes.py` names.
 *
 *  AND IT TRUNCATES, BECAUSE A CART CAN BE THE WHOLE STORE. Four numbers then a count: the
 *  drawer total is stated first and is never the part that gets cut, so the phrase is still
 *  complete about how much is in scope even where it stops naming which. */
export function boxesLabel(
  drawers: readonly { readonly box: number; readonly name?: string | null }[],
  shown = 4,
): string | null {
  if (drawers.length === 0) return null
  const only = drawers[0]
  if (drawers.length === 1 && only !== undefined) return boxLabel(only.box, only.name)
  const numbers = drawers.map((row) => row.box).sort((a, b) => a - b)
  const head = numbers.slice(0, shown).map(String)
  const rest = numbers.length - head.length
  const list = rest > 0 ? [...head, `${rest} more`] : head
  const joined =
    list.length === 1
      ? (list[0] as string)
      : `${list.slice(0, -1).join(', ')} and ${list[list.length - 1] as string}`
  return `${drawers.length} drawers · boxes ${joined}`
}
