# Riftbound signal row: blind designer 1

Designer kind: blind. Mockup: `riftbound-signal-row-blind-1.html`, which opens from disk.
The brief gives the sizes: 1440 and 820 wide, light and dark, pointer and keyboard. The device
list for this repo has no size, so the sizes come from the brief only.
A blind designer reads no code, so no choice cites a file or symbol.

## Deep links

Append each hash to the file's address.

- `#c=ledger`: Ledger with status line, loaded, Stupefy focused.
- `#c=lens`: Lens list, loaded, Stupefy focused.
- `#c=lens&r=kings-edict`: an outclassed card in the lens.
- `#c=lens&r=hunker-down`: unknown, but rising.
- `#c=lens&r=lee-sin`: unknown, no deck count, low confidence.
- `#c=lens&r=stale-staple`: a staple read 5 weeks ago.
- `#c=ledger&s=loading`, `&s=failed`, `&s=filtered`, `&s=empty`: the other states. Each works with `c=lens`.
- Add `&t=dark` or `&t=light` for a theme, `&w=1` for group words on rows, `&m=0` to hide the Today/New marks.
- `&hide=ledger` or `&hide=lens` removes one concept.

## Choices

1. **Two concepts.** Ledger with status line is a dense grid of rows, with one fixed line at the
   bottom that says the focused card's signal in words. Lens list is the bold one: the focused
   card opens to a wide band, the two cards on each side stay medium, and the rest of the list
   shrinks to one short line each, so 40 rows fit on one screen.
   Gain: the owner compares a familiar shape with a new one. Loss: two builds to judge.
   Pick: Ledger to build first. The Lens is there to test whether one screen of 40 rows is worth a new structure.
   Hide either one with its button in the mockup bar. Focus ids: `choice-ledger`, `choice-lens`.

2. **The group is a shape, not a colour.** Staple is a flat bar (steady). Meta-dependent is a
   diamond (it pivots). Outclassed is a square with a second square over it. Banned is a struck
   circle. Unknown is a dotted ring with a question mark.
   Gain: colour never says "safe", and the five groups read in greyscale and in forced colours.
   Loss: he must learn five shapes. The key at the top teaches them.
   Pick: shapes.

3. **Group word on rows.** It is off by default. The key shows each word once, and rows show the shape only.
   The "Group word on rows" button shows the words.
   Gain: it follows the house rule ux-label-once, and the row stays narrow beside the ask.
   Loss: for his first few sessions, a shape is slower to read than a word.
   Pick: off.

4. **Certainty is the fill, and one colour means "unproven".** A sound read is solid. Low confidence
   is hatched. A stale read is a dashed outline with an age stamp. Unknown is dotted. A failed read is
   a dashed ring with "!". All of these, and only these, take the one warm "unproven" colour. Staple,
   outclassed and banned stay in plain ink.
   Gain: a missing, low or stale signal can never look like a solid, calm one. Loss: colour now means "not proven", and the owner may not want that.
   Pick: as drawn.

5. **Unknown is half the list.** 500 of the cards are unknown. Their glyph takes the unproven colour,
   but their figures stay grey.
   Gain: the unknown cards stay marked, and the screen does not turn orange.
   Loss: an unknown row's figures look as calm as a staple's. The glyph alone carries the warning.
   Pick: as drawn.

6. **The signal sits next to the ask** in the Ledger, before the reason column.
   Gain: he reads the signal at the moment he types the price. Loss: the reason moves further right.
   Pick: next to the ask.

7. **Figures on a row.** A card with both shares shows "3-month share → 7-day share", with an arrow for the direction.
   A card with only a 3-month count shows the deck count. An outclassed card shows "by <better card>". A banned card shows "not legal".
   An unknown card with no count shows only its glyph. No row shows a price in the signal.
   Shares under 10% keep one decimal, so 3.4% → 20% does not round to 3% → 20%.
   Gain: the direction and its size read without opening the card. Loss: the arrow on an unknown card (Hunker Down) could
   look like confidence, so its arrow is dashed and takes the unproven colour.
   Pick: as drawn.

8. **The words for one card.** In the Ledger, the bottom status line holds the sentence. In the Lens,
   the band holds it. An outclassed card says, "Unlikely to rise unless <better card> is banned or
   leaves the format." No screen says that a card "cannot" rise. An unknown card says, "Too little
   data to judge. Do not read this as safe to hold." A stale read adds "stale read" to the heading and
   tells him to read it again.
   Gain: the hard limits of the brief hold in words, not only in shapes. Loss: the status line takes about 4 rem at the bottom of the Ledger.
   Pick: as drawn.

9. **Reprice slot.** Every row keeps a fixed column at its end. Only the focused row draws the
   button. The button is off, and its hover and focus say "Reprices this one card. Not built yet."
   Gain: when the button comes, no row changes its width, and 40 rows do not carry 40 dead buttons.
   Loss: he finds the place only on the focused row. Pick: as drawn.

10. **The key is also the filter.** Each group chip filters the list, and a press on it again clears the filter.
    An extra chip, "Unproven: unknown, low or stale", shows every card whose signal he should not lean on.
    Gain: one control, and the warning group can be found in one press. Loss: a new product term.
    Owner grant: yes (the term "Unproven" is new).

11. **Keyboard.** ↑ and ↓ move the focus (in the Lens, the lens moves). Enter sets the ask and goes to the next card. / goes to Find.
    The list order never changes when he moves or sets a price.
    Gain: he prices without the pointer. Loss: none found.
    Pick: as drawn.

12. **States.** While the read runs, the signal cells show a dotted placeholder of the same size. The prices
    can be edited, and the status line has a Stop button. A failed read shows the "!" ring on every row
    and "Read again" in the status line. The counts on the key hide, because nothing was read. An empty list
    shows one sentence and one button, and no key. A filter that empties the list keeps the key and
    offers "Clear the filter".
    Gain: unknown and failed never look like empty or zero (house rule ux-unknown-is-not-empty).
    Pick: as drawn.

13. **Lens motion.** Row heights change as the lens moves. That is the point of the concept. It
    departs from the house guidance that nothing else moves, which is not adopted. Under
    reduced motion the change is instant.
    Gain: one screen of 40 rows, with one card fully open. Loss: rows move under the pointer, and he
    edits a far row only after the lens reaches it. Owner grant: yes (a structure that moves rows).

14. **820 wide.** The Ledger drops the quantity column and puts the reason under the name. The signal
    goes to two lines: the shape and arrow on top, the figures below. In the Lens, the key goes above the list, and
    the price block goes under the signal.
    Pick: as drawn.

15. **The "not advice" line.** It shows once under the list: "The play signal is your own card-play
    analysis. It is not a price and not advice. Nothing here reprices a card."
    Owner grant: yes (copy that states the product's limits).

## Sample data

- The ten cards and figures come from the brief. Rows 11 to 40 are unnamed filler ("Sample card N")
  that show a 40-row scan, and their mix follows the brief's group counts.
- The brief's group counts (60, 110, 380, 500, 12) add to 1,062, not about 1,000. The key shows
  them as given.
- The brief names no champion for Spinning Axe, so the mockup says "one champion".
- Set numbers, quantities, asks and reasons are invented.
