# Box Map: every section in view or counted

Mockup: `box-map.html` in this folder. Designer kind: informed. It opens from disk with no server and no network.

Deep links take `#s=<state>&w=<1440|820>&t=<light|dark|abyssal-bloom|carnival-midway>&o=<both|today|new>`.
States: `rest`, `pressed`, `edit`, `foot`. A full-page capture draws a stuck bar in the wrong place: capture `foot` with `shoot --no-full-page --height 1150`.

The classes, tokens and fonts are the repo's: `app/src/tokens.css`, `app/src/base.css`, `app/src/kit.css` and
`app/src/BoxShelf.css`, inlined without their comments. The markup is typed by hand from `app/src/BoxShelf.tsx` `BoxRow`.
The new rules stand under "NEW" at the head of the page's own style. Sample: 11 boxes, one with 13 sections and 339 cards.
The frames are the page column: 1204px at 1440 and 756px at 820. The sidebar and the rail are left out.

One version per state. No question goes to the owner. The Show control hides Today or New.
No item needs an owner grant: the lane brief names each change and `docs/specs/box-map.md`, and the direction of a row
(D264, a section moves as one object) does not change.

## Rows and hidden sections

1. **A row shrinks its sections before it hides any.** A section starts at today's width (`app/src/BoxShelf.css`
   `.shelf-block`) and shrinks to a floor of 4.5rem. The floor holds the card count, the grip and the arrow, so the two
   modes hide the same sections. At 1440 all 13 are in view. Gain: the usual long row needs no press. Loss: a long name is
   cut with "…" ("Uncomm…"), and its full name shows on hover. In a shrunk row, width follows the count less closely.
   Pick: this. A name on two lines is not drawn: one word cannot wrap, and the row would grow.
   Owner grant: no.
2. **A row that cannot hold every section shows equal slots, and one slot holds the word.** The floor of a slot is 5.5rem.
   The word is "+8 Sections, 212 Cards", in a kit `Button` of variant `tint`, as high as the sections. "+1 Section, 1 Card"
   is the singular, and the numbers take the kit's `count` form, with its thousands comma. Gain: each section is in view or counted, and no section is cut in half. Loss: in such a row the widths
   no longer follow the counts. At 820 five sections show, at 720 four. Pick: this.
   Departs from: `app/src/BoxShelf.css` `.shelf-box-body` (`overflow-x: auto`), a row that scrolls sideways.
   Owner grant: no.
3. **The word stands where the hidden sections are, and a press brings the next ones.** At rest it is at the Front side.
   After a press it is at the Back side. A middle page has one on each side, and their counts plus the shown sections add
   up to the box. Gain: the place of the word says where to look. Loss: at 820 the far end takes two presses, and the word
   changes side under the hand. Pick: this. A second row for the box is not drawn (one row for each box).
   Paging: with `m` slots, an end page shows `m - 1` sections and a middle page `m - 2`. A box keeps its page until the
   map leaves, also over a re-read and into Layout. Measure before the first paint, so nothing moves when the word appears.
   Owner grant: no.
4. **The drag stays as it is, with three facts for the builder.** A drop on the front word lands before the first hidden
   section, and a drop on the back word before the first shown one. So the word must carry that `data-shelf-slot`.
   `app/src/BoxShelf.tsx` `targetAt` takes `slots.length` as the box's section count, so it must take
   `sections_detail.length`. The two-box view with its gaps follows the same rule, and a slot there is a gap and a section.
   It is not drawn. Loss: a section cannot be dragged onto a hidden page. He presses the word first, or uses "Move Section".
   Owner grant: no.

## Back, Front and the order

5. **Each row has its own "Back" and "Front" at its ends.** They replace the two labels above the first box. On a short
   box, "Front" stands right after the last section. Gain: both are in view at every box. Loss: about 85px of row width,
   and two words repeat on each box (the lane brief asks for this, against ux-label-once). Pick: this.
   Owner grant: no.
6. **"Most recent first" stands in the line that held Back and Front.** The order is `app/src/kit/dataRules.ts`
   `boxesMostRecentFirst` over `app/src/deviceMemory.ts` `storedBoxRecency`, taken once when the map mounts. So it holds
   still in the mode for changes. A new box of the draft stays last. The map does not call `touchBox`. Gain: the box he
   used last is at the top. The words are those of the box list's sort ("Most recent", `app/src/BoxBrowse.tsx`). Loss:
   a box changes place between visits. Pick: this. One word, "Recent", reads as a filter, so it is three words.
   Departs from: `app/src/BoxShelf.tsx` `BoxShelf`, which draws the server's order, the box number.
   Owner grant: no.

## The bar in the mode for changes

7. **The bar stays at the top of the window, 48px high.** It holds Cancel, Confirm and the line about the changes.
   Its margins give back the extra height, so the first box and the presses keep their place on the Layout press
   (measured under the frame). Gain: the change can be ended from any box. Loss: 48px of the window. Pick: this.
   Departs from: `app/src/BoxShelf.tsx` `BoxShelf`, which passes that line to `Page` as `verdict`, above the bar.
   Set `background-color` and `background-image` apart: the shorthand is dropped with the three gradients of two themes,
   and the bar turns clear. A refused Confirm still opens on its own row inside the bar, as today, so the bar is higher
   than 52px only while a refusal stands. The one-line notice of a failed re-read shares the first row. Neither is drawn.
   The edge scroll of a drag works over the bar, and a drop on the bar queues nothing.
   Owner grant: no.
8. **The view switch is not visible in this mode, and keeps its box.** `app/src/BoxShelf.tsx` `ShelfSwitch` stays in the
   head with `visibility: hidden`. Gain: the head keeps its height, so nothing below moves. A screen reader and a press
   cannot reach it. Loss: none seen. Pick: this. Below a 640px column (a 720 window) its row stays empty.
   Owner grant: no.
9. **A control reached by the keyboard scrolls to below the bar.** A `scroll-margin-block-start` on the presses in the
   boxes. Gain: focus is never under the bar. Loss: none. Pick: this. Owner grant: no.

## Not changed

- The two presses still make each section higher on the Layout press, as today. So a lower box still moves down then. To
  hold their height at rest would make every row higher at rest.
- The "Move sections" panel (`app/src/BoxShelf.tsx` `LiftBar`) still opens above the first box. From a lower box it opens
  out of view, while Cancel in the bar, which drops the whole draft, is in view. This needs its own fix.

## The red cases on the branch

The Box Map cases on this branch already hold the four points. By reading them, not by a run, this design meets them:
the word's accessible name starts with the visible word, a box with the word is no taller, a 60-section box pages
through, the order word holds "recent", and the bar is one 48px row. At 720, checked in a scratch copy of the mockup,
four sections and the word show and the bar is one row.

## Words the builder corrects

`docs/specs/box-map.md` 5.2: the labels "over the rows", "A long row scrolls inside its own frame" and the block's floor
of 7rem. Add the order of the boxes there.

## Critique

Run by one context (no sub-agent tool), so it is degraded. The detector named three things, all from the repo's own
styles: the Inter font, the kit's loading shimmer and the section stripes. None is changed. Fixed: the word had no edge
(now the tint variant), the bar was clear in two themes, the Layout press moved the map, and focus could go under the bar.
