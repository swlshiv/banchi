# Review answers that share a name lead with what differs

Mockup: `review-answers.html`. Designer kind: informed. No figure on it is real.

Links are `review-answers.html#s=<state>&t=<theme>&v=<view>`.

- States: `two-sets`, `one-number`, `finishes`, `numbers`, `names`, `price-only`, `nothing`, `set-finish`, `loading`.
- Themes: `light`, `dark`, `abyssal-bloom`, `carnival-midway`.
- Views: `both` (today beside new), `screen` (new, in the screen), `screen-today`.

The screen views draw the answer column at its real place. The sidebar, page head, band, photograph and card facts are
dashed boxes, because this fix does not change them. To focus one element, use `#answers`.

## What holds on the branch

Read from `app/src/ReviewQueue.tsx` `sharedHead` and `CandidateButton`, and from `app/src/ReviewQueue.css`. Nothing was run.

- Two sets: `sharedHead` returns null, so both answers lead with the same bold name. The set is small gray text in
  `.review-candidate-meta`.
- That line is one line with an ellipsis, so a long set name is cut at a narrow width.
- The two prices have no word.
- One name and two finishes: today already names the card once and leads with the finish. Only the price word is new.

## Choices

1. **A name is compared without its own collector number.** Two cards of one name in one set are listed as
   `Articuno - 032/159` and `Articuno - 161/159`, or as `Luxio (41)` and `Luxio (42)`. An exact compare never calls them
   one name, so the two-numbers case would not change at all. Drop a tail of ` - ` plus the row's `number`. Drop a tail
   of ` (n)` only where `n` is the row's own number before the slash, as an integer. `(Secret)` and other words stay.
   - Gain: the two-numbers case works on real listings. Loss: one more rule in `sharedHead`.
   - Pick: yes. A test fixture for two numbers must use names with the tail.
2. **The shared name and each shared fact are said once, above the answers.** The facts are set, number and condition.
   - Gain: an answer holds only what differs. Loss: the eye reads one line above before the answers.
   - Pick: yes.
3. **An answer leads with the set, then the number, then the finish.** Set and number share the first line, and the
   finish takes the second. When only the finish differs, it is the first line. `rarity` is compared too: when it
   differs, it follows the finish. A row never says a fact that is shared.
   - Gain: the first words are what he compares with the card. Loss: rows are shorter in words and have more empty room.
   - Pick: yes. The card name stays in each button for a screen reader, after the visible words.
4. **The room above the answers is drawn above every card's listed answers, for the name and two lines of facts.** It is
   empty on the left when the names differ. `Market` sits on its right, over the prices. The mockup draws one line of
   facts; the screen keeps two, because a long set name or the note wraps them.
   - Gain: the first answer no longer moves when the shared name appears, goes or wraps its facts, and `Market` is said
     once.
   - Loss: a card with two names has about 66px of new room above its answers.
   - Pick: yes. Its height comes from the line heights, not from a typed pixel.
5. **Every price takes the last grid column** (`grid-column: -2 / -1`). Today a row without a tag puts its price one gap
   further left than a row with a tag.
   - Gain: the prices and `Market` stand in one line. Loss: an untagged price moves 16px to the right.
   - Pick: yes.
6. **When only the price differs, the line says "Only the price differs."** When the prices are equal too, or both are
   unknown, it says "Nothing on file tells these apart." The answers then hold a key and a price.
   - Gain: he knows not to look for a difference on the card. Loss: two rows with an empty middle.
   - Pick: yes.
7. **A set name wraps.** `.review-candidate-meta` loses its one-line ellipsis.
   - Gain: no name is cut. Loss: a long name makes one row taller.
   - Pick: yes.
8. **No set code is drawn.** A candidate row carries `name`, `set`, `number`, `condition`, `market` and `rarity`
   (`app/src/types.ts` `CandidateRow`). The export has no set code column. `pipeline/games.py` `GAMES` holds printed
   codes for Riftbound, in the table `set_aliases` of that game, and `GET /games` serves it. A queue entry names no
   game, so the screen cannot pick the table: `Unleashed` is a Pokémon set name too. A set that the table does not name can print the same code (D333), so a
   code on one answer alone can point at the wrong one.
   - Gain: nothing on screen is guessed. Loss: where two sets share a number, the set's name is the only thing he has.
   - Pick: ship without a code. A code needs a new field from `cli/resolve.py` `_candidate_rows`, outside this lane.
9. **The number is the stored `Number` cell, as it is.**
    - Gain: nothing is rewritten. Loss: it can differ from the print by a leading zero.
    - Pick: yes.
10. **Where only some answers share a name, each of those leads with what differs among them.** Its name follows, on the
    second line, with the facts they share. No name stands above the list, which cannot name two cards. The order and the
    keys stay. The mockup does not draw this state.
    - Gain: the pair no longer leads with the same bold name. Loss: the pair's name is written on each of the two.
    - Pick: yes.
11. **Search results keep today's rows.** The catalog panel passes no shared name and has no `Market` line.
12. **The list points at the line above it** (`aria-describedby`), so a screen reader hears the shared facts.
    - Gain: a button that holds only a set still has its card. Loss: none seen. `Market` stays a visual word.
    - Pick: yes.

## For the builder

- The cases in `app/tests/review.spec.ts` use names without the number tail. An exact compare passes them and still
  fails on real listings (choice 1). One more two-numbers case needs names with the tail.
- `app/src/ReviewQueue.tsx` `LoadingCard` needs one box for the line above the answers, or the answers move on load.
  State `loading` draws it.
- The head's condition uses the UI face. Its set and number keep today's mono.
- The first answer's height also depends on the question's second line and on the sentence's line count. A card with
  two names has no second line today. A "same height" case must compare cards of one question and one line count.
- The new CSS is the block marked "THE RULES THE BUILDER ADDS" in the mockup.
- The review spec in `docs/DESIGN.md`, "The review queue", needs one sentence for this.
