# Play signal beside the price: blind designer 1

Designer kind: blind. I did not see the current screen, its code, the repo's spec or its tokens.
So no item cites a file or a symbol. Each colour, size and word is my own choice, on the house
4 px step and 8 px radius. Every figure, card and date in the mockup is sample data.

Mockup: `docs/design/riftbound-signal-blind-1.html`. It opens from disk with no network.

Deep links (hash keys): `c` concept (`ledger`, `drift`), `s` state (`loaded`, `loading`,
`failed`, `stale`, `empty`, `filtered`), `t` theme (`light`, `dark`), `w` width (`1440`, `820`),
`words` (`verdict`, `group`), `marks` (`1`, `0`). Example:
`#c=drift&s=stale&t=dark&w=820`.

Sizes: 1440 and 820, light and dark, as the brief gives them. `layout.py devices` printed
`unknown` for this repo, so the sizes come from the brief only.

## 1. Two concepts

- **Ledger** (focus `#concept-ledger`). A side column holds views by play signal, with counts.
  The main part is one table. The signal column sits next to the market price. A press on a row
  opens the evidence under it.
- **Drift lanes** (focus `#concept-drift`), the bold concept. Each row has four lanes: Let go,
  Can't call, Look closer, Worth holding. The card's chip sits in the lane that its signal puts it
  in. In a scan of 40 rows, the eye reads the shape of the column, not 40 words. The lane heads
  are the navigation: a press shows only that lane. A chip leans to the right edge of its lane when
  deck share is rising, and to the left edge when it is falling.
- Gain of Ledger: a familiar table, dense, easy to sort. Loss: the verdict is a 14 px glyph and a
  row edge, so the scan is slower.
- Gain of Drift lanes: position is the verdict, so a scan of 40 rows names holds, let-goes and
  can't-calls at once. Loss: four lanes take about 680 px at 1440, and at 820 the chip shows only
  its glyph and arrow. The figures move into the row's evidence.
- Pick: **Drift lanes**. It answers the job directly. Each concept has a hide control (×).

## 2. Four verdicts from five groups

- Worth holding = staple. Look closer = meta-dependent. Let go = outclassed or banned.
  Can't call = unknown, or any card that rule 3 removes from its group.
- Gain: the brief's three answers (hold, let go, cannot call) plus his "look closer".
- Loss: the screen turns his groups into verdicts. That is a reading of his analysis, not new data.
- Pick: these four. **Owner grant: yes.** It puts banned cards in Let go. A banned card can come
  back, so this is a judgment. The copy says only that it is not legal in the main format.

## 3. Precedence: nothing unread looks safe

- Order: read failed, then stale (older than 3 weeks), then unknown group, then low confidence,
  then the group. The first match decides the lane.
- So a staple read 5 weeks ago (Iron Bastion) sits in Can't call, not in Worth holding.
- Gain: a missing, stale or low-confidence signal never shows as hold. Loss: a strong staple
  with one late read drops out of the hold list until the next read.
- Pick: this order. **Owner grant: yes.** It sets a rule that the signal spec must hold.

## 4. A stale read moves the card to Can't call

- The card leaves its lane. A dashed outline marks where it sat at the last read.
- When the whole read is stale, every count moves too: Worth holding, Look closer and Let go
  show 0, and Can't call shows 1,062.
- Gain: a stale staple never sits in the hold lane or the hold count. Loss: a stale read hides
  what the last read said, apart from the dashed outline and the evidence.
- No option: a card that keeps its lane would break the brief's hard limit.

## 5. Lane words: verdict words or group words

- Verdict words: Worth holding, Look closer, Let go, Can't call (pick). They answer his question.
- Group words: Staple, Meta-dependent, Outclassed or banned, Unknown or stale. They name what
  the weekly job found, and leave the decision to him.
- Pick: verdict words. A view's subline still names the groups in it.

## 6. Shape carries the signal, and each word shows once

- Glyph fill shows how sure the read is: filled (hold), half (look closer), hollow (let go),
  hollow with a slash (banned), dashed with a dot (can't call). Colour repeats it, so the glyph
  reads without colour.
- A row shows figures only: deck share 3 months → 7 days with an arrow, or "by <better card>".
  The verdict word shows once, in the view or the lane head. `label_once.py` passes on every state.
- Confidence is a 3-bar meter, named once in the legend.

## 7. Evidence on press

- A press on a row opens one plain sentence, two share bars (3 months of about 12,000 decks,
  7 days of about 500), the confidence and the read age.
- Outclassed copy: "<better card> does the same job better. <card> is unlikely to rise unless
  <better card> is banned or leaves the format." No screen word says a card "cannot" rise.
- A line on each concept says the signal is his read of tournament decks, not investment advice,
  and never a price.

## 8. Reprice slot

- Each row ends with a dashed reprice button. It is present and off. On hover and on focus it
  says: repricing one card is not built yet, nothing reprices on its own, and nothing is sent.
- Gain: the place is kept, so the row does not move when the control arrives. Loss: an off control
  on 1,062 rows. Pick: keep it.

## 9. Price stays beside the signal

- Market price, his ask and the price note sit in fixed columns at every width. At 820 the ask
  goes under the market price, and the note goes under the card name.
- A price with no suggested change shows a dash. Repeating "No change" on many rows would be a
  label repeated.

## 10. States

- Loading: skeleton rows at the loaded row size. Lane counts show "?".
- Read failed: a banner says that the weekly read did not load. "Read again" is the one control.
  The rows keep their prices and show a dash glyph, never Can't call and never zero.
- Stale read (25 days): a banner says that every signal is stale. No card shows in Worth holding.
- Empty list: one sentence and "Add cards". No filters show.
- Filter emptied: the search stays. One sentence and "Clear search".

## 11. Counts

- The brief's groups add up to 1,062 (60 staple, 110 outclassed, 380 meta-dependent,
  500 unknown, 12 banned). The mockup shows 1,062 and splits it as 52 hold, 380 look closer,
  122 let go, 508 can't call (8 staples are stale or low confidence). The 8 is a sample figure.

## 12. Today and New marks

- Dashed "Today:" marks: card, quantity, market price, ask, price note. Dashed "New:" marks: the
  signal views or lanes, the signal column and the reprice slot. These are my guesses from the
  brief, because I did not see the current screen. The Marks control hides them.

## Critique (impeccable critique, single context)

DEGRADED: single-context (no sub-agent tool exposed to a designer). The detector (Assessment B)
ran before I wrote Assessment A, so A may be anchored by it. The browser overlay did not run: a
`file:` page in the built-in browser is refused, and the review starts no server.

- A: Drift lanes is specific to the job. Ledger is a familiar table that any list app could use.
- A: the Ledger verdict was a 14 px glyph only. Fixed: each row now has a coloured edge in the
  glyph's style (solid, double, dashed).
- A: the confidence meter was too thin to read. Fixed: the bars are wider.
- A: the evidence text was faint. Fixed: I removed the fade.
- A: at 820 a Drift chip loses its figures, and the better card's name with them. Fixed in part:
  the name line now says "by <better card>". The deck shares stay in the row's evidence.
- A: in a stale read, the hold count still said 52. Fixed: the counts follow the state.
- B: one advisory finding, repeating-gradient stripes in the Can't call lane. Fixed: the lane is
  plain, and its chips have a dashed edge. A rerun finds nothing.

Questions from the critique:

- Should a card in Let go whose 7-day share is rising get its own mark?
- Should the hold lane need high confidence, not medium?
