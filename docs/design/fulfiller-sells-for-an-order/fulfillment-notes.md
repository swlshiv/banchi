# Cards to Pull: a sale counts for its order, and a refusal says what to do

Mockup: `fulfillment.html` in this folder. Designer kind: informed. It opens from disk.

## Deep links

- `#s=unread` the orders are not read yet.
- `#s=failed` the orders read failed: a card, a search result, the home screen and a later failed read.
- `#s=reread&v=screen` a later read failed, as one screen.
- `#s=arrived` the orders have arrived on a card that was opened before.
- `#s=retired` the card was retired.
- `#s=canceled` the order was canceled, in a search result.
- `&t=light`, `&t=dark`, `&t=abyssal-bloom`, `&t=carnival-midway` pick the theme.
- `&v=screen` draws the New screen alone, with the floating notice where the device puts it.
  `&v=end` is the same, scrolled to the end of the page. Use `v=end` at 820.

Today is above and New is below, each at the screen's real width. The two do not fit side by side.
The page measures itself: under each New frame it prints the largest move of any marked part between the states.

## Choices

Nothing here needs an owner grant. Each item is decided from the repo's rules.

1. **One cell holds every face of the action.** Pull, the pulled face, the waiting words and the refusal all stand
   in one grid cell. The cell is as tall as its tallest face from the first paint.
   - Gain: nothing moves when a state appears or clears. The sale still stands below where Pull was.
   - Loss: a copy card in a search result, or on the list, is about 110px taller than today, also at rest. The room
     is under the button. On a card opened from a box the room is at the end of the page.
   - Pick: the one cell. `Owner grant: no`.
   - Builder: this replaces the `152px` reserve (`app/src/Fulfillment.css`, `.ff .card-locations-action`). Correct
     the sentence about that reserve in `docs/DESIGN.md`.

2. **The words stand on the sale button's place, and Try Again stands below it.**
   - Gain: a second tap on Try Again never lands on Mark it sold when the orders arrive.
   - Loss: the cell is taller than it would be with the two side by side.
   - Pick: below. `Owner grant: no`.

3. **Not read yet is plain words. A failed read uses the screen's refusal box.**
   - Gain: a box on the button's place reads as a button that is off, and this screen has none
     (`docs/DESIGN.md`, the pull-confirm block). The red ring marks the one state that needs a press.
   - Loss: the two states look different although they share one place.
   - Pick: as drawn. Words: "Getting the orders. Then you can mark it sold." and
     "The orders did not load. Press Try Again." Try Again calls `tryAgain` in `app/src/Fulfillment.tsx`.

4. **The new button reads "Try Again".** It takes Title Case (`docs/DESIGN.md`, R5).
   - Gain: it follows the rule.
   - Loss: the floating notice still reads "Try again", so one screen shows two casings.
   - Pick: Title Case. The notice is outside this lane.

5. **A card opened before the orders were read shows its order line under Mark it sold.**
   Departs from: `OrderEyebrow` in `app/src/Fulfillment.tsx`, which stands above the name.
   - Gain: above the name, the line would push the title, the place and the button down when the orders arrive.
     The room under the button is already in the cell.
   - Loss: the line is in a second place until the card is opened again.
   - Pick: under the button, only for that visit. `Owner grant: no`.

6. **The floating notice is for cards that were read before.** After a first read that failed, it is not drawn:
   nothing was read, so nothing changed. After a later read that failed, it stays as today (`docs/DESIGN.md`, R19).
   - Gain: one message and one Try Again after a first failure. The notice is not on top of the new button.
   - Loss: after a later failure, two buttons do the same read. At 1440 by 900 the new one clears the notice by only
     a few pixels.
   - Pick: as drawn. `Owner grant: no`.

7. **A retired card stays on screen with its refusal.** "This card is no longer for sale. Put it back where you
   found it." It takes the place of Pulled and Mark it sold, on the box card, the list and a search result.
   Departs from: today's re-read, which drops the card and leaves the line over the next card.
   - Gain: the words stand on the card they are about. There is no press that can sell the next card by mistake.
   - Loss: the screen shows a card the store no longer offers, until the person leaves it.
   - Pick: hold it. `Owner grant: no`.

8. **A canceled order stays refused in search results.** The words are today's: "This card is no longer needed for
   this order. Put it back where you found it." No Pull on that copy. The other copies keep theirs.
   - Gain: a second round of presses cannot sell the card with no order.
   - Loss: to sell that copy the person reloads the screen, or opens another card first.
   - Pick: keep today's rule for `notNeededKey`, which clears when another card opens. `Owner grant: no`.

9. **After a first read that failed, the home screen says so in the list's own room.** The count reads "? Left".
   The words and Try Again stand in a box the size of the loading list, in the screen's failed-load panel
   (`.ff-empty`).
   - Gain: the boxes do not jump up, and the count is neither a loading shape for good nor a made-up number.
     The count slot is never blank (`docs/DESIGN.md`, R18). A known count still stays.
   - Loss: a large panel for one sentence.
   - Pick: as drawn. `Owner grant: no`.
   - Builder: correct the sentence in `docs/DESIGN.md` that gives an unanswered load the loading count.

## For the builder

- Hold the sale when `orders` is null, and also when the last read failed and no known order asks for the card.
  A card with a known order still sells through it. Hold until a read succeeds: `tryAgain` sets `ordersFailed`
  to false before the answer.
- A face that is off puts no words, no `.ff-trouble` class and no button in the page. Keep its size with a
  `visibility: hidden` element whose words come from CSS `content`. The cases in `app/tests/fulfillment.spec.ts`
  count `.ff-trouble` once, read hidden text, and count a hidden button as a target.
- Make the cell `aria-live="polite"`. Keep one Try Again element across the two read states. Never move focus to
  Mark it sold.
- Key each refusal to its copy, not to the one `trouble` line. Pull on another copy clears `trouble`. A copy on
  the list shows its refusal once, with no line over the list.
- A refusal that says to press again stays inside the pulled face, as today, and makes that face taller. This
  fix does not change that.
- A held copy needs a snapshot: the list drops it (`stillOwed`), and so does the card view after the re-read.
- A card restored after a reload, taken in hand before the orders are read, shows the waiting face. It needs no
  other state.
