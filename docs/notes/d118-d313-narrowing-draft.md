# Draft for the owner to rule on: narrow D118 and D313 so a press may open content in place

Status: a draft. Neither decision is rewritten here. The owner rules after reading it. Cost claims are **unmeasured** unless a figure is given. I read both decisions and the names of the guarding specs. I did not read the bodies of the specs, so each "would change" line below is a proposal to check, not a finding.

Why now: the owner ruled that a preview lives with its items or in a review step, and that side sheets are out. A preview that lives with its items grows the page. As written, D118 (a press never moves other content) and D313 (nothing moves unless the person moved it) forbid that. Both ban the growth, so the only places left to put it were a fixed box that scrolls inside itself, or a layer over the page.

## 1. The clauses that conflict

D118, current text:
- Nothing on screen moves when a button is pressed, anywhere in the product.
- "One height for the whole walk": the box is fixed (`.browse-band` in `app/src/BoxBrowse.css`) and the copies list "scrolls inside it", so a card with many copies shows about one and a half rows.
- Its stated cost, in its own words: a card with more copies than the band holds shows about one and a half rows before it scrolls, and the owner chose that over the panel changing size.

D313, current text:
- "No element changes place or size unless the person moved it."
- "A late read, a press, a re-read and a changed string are not the person." So a press that opens a disclosure counts as motion that D313 forbids.
- "Every area that fills from a read reserves its final box from the first paint."

The conflict is the phrase "a press is not the person". An expand control is the person asking for more, and the page has to grow to answer.

## 2. Proposed text

D118, proposed:
- A press never moves what the person is already looking at. Nothing at or above the pressed control, and nothing beside it, changes place or size. This covers every pointer and keyboard press.
- A press that opens more content in place, such as a disclosure, an expanded list or a preview with its items, may push down what lies below the control, and the page may grow. The person asked for it, and they can see what moved.
- A press that writes (sells, moves, retires) moves nothing outside its own panel. This is the half D118 measured and keeps unchanged.
- The fixed band height with inner scrolling is retired as the default. A list shows its rows and the page scrolls. Where a list is too long to read (hundreds of rows), it shows a capped number of rows with a count and a "Show all" control, and "Show all" grows the page.

D313, proposed:
- Keep, unchanged: a late read, a re-read or a changed string moves nothing the person is looking at. Every area that fills from a read reserves its final box from the first paint.
- Change: a press the person makes on a control that opens content in place is the person moving it, for what lies below that control. It is not a late read. Content above and beside the control stays put.
- Keep: the review band sheet's title-count exception, and the allow-list that only shrinks.

## 3. What each still protects, and what guards it

| Protected outcome | Still protected after the narrowing | Guard today (names read, bodies not) |
|---|---|---|
| A sale does not shake the card panel (D118's trigger) | Yes. A write moves nothing outside its panel | `app/tests/inventory.spec.ts` "the press that sells a copy moves nothing outside the panel it lands in"; the slot-width case ("the slot column is already as wide as the key the sale will write into it") |
| A hover, focus or press never re-lays out the page | Yes, untouched | `app/tests/cursor.spec.ts` "every rendered control tells the pointer what it is ... no pointer state re-lays out the page" and "a press lands on one frame" |
| A re-rank under a search never reorders rows the person is marking (D181, the order is taken once) | Yes, untouched | `app/tests/inventory.spec.ts` order-identity case (names rows by `aria-label`) |
| No blank panel while a drawer loads; the old drawer stays, dimmed | Yes, untouched | `app/tests/inventory.spec.ts` "a press to another drawer dims its predecessor's rows" and the held-frame cases in `app/tests/stability.spec.ts` |
| Loading areas hold their final size | Yes, unchanged | `app/tests/stability.spec.ts` case `loading`, run at 1440 and 820 over every nav screen read from `ROUTES` |
| The Capture rail's far tiles do not jump | Yes, unchanged | `app/tests/capture-freeze.spec.ts` |
| A panel keeps one height for the whole walk, so stepping a card does not change the page | **No longer a rule** for the copies band. It is the one protection given up | `app/tests/inventory.spec.ts` "the card panel holds one height for the whole walk" |

What the owner gives up: the same-height-for-every-card guarantee in the box walk. Stepping from a card with two copies to one with twenty would grow the panel. D118 measured that exact movement at 39, 66 or 98px as its trigger, and the owner chose a fixed band over it. The narrowing reverses that choice for the copies list only. To keep the protection and still allow growth, the band could keep its height while a card is being stepped (a held frame) and grow only on an expand press. That option needs a design, so I list it as a question, not a proposal.

## 4. Tests that would change

Proposals to check; I read the case names only.
- `app/tests/stability.spec.ts`: add one case row for "a press that opens content in place". It asserts nothing at or above the control moves and nothing beside it moves, with the content below allowed to. The existing `loading` case and the sale-press case stay. The spec's measure is the browser's layout-shift entry, which reports any shift, so the new case needs an element-position check above and beside the control instead (the same page-coordinate comparison D118 already uses for the sale sweep).
- `app/tests/cursor.spec.ts`: no change. Its cases read pointer-state rules and the press floor, which this narrowing does not touch.
- `app/tests/inventory.spec.ts`: "the card panel holds one height for the whole walk" is retired or rewritten, and the band's fixed `height` in `app/src/BoxBrowse.css` goes with it. "the press that sells a copy moves nothing outside the panel it lands in" stays. A new case should open a long copies list in place and assert the rows above do not move.
- New: the registry sweep in `docs/notes/nested-states-unreviewed.md` (plan item 1) is what would catch a long in-place list that overlaps or clips. This narrowing is its step zero.

## 5. Cost

Unmeasured. Known pieces:
- Code to change: the `.browse-band` height and its fade in `app/src/BoxBrowse.css`, and any screen whose list was capped to keep a height. A search for fixed list heights and inner scroll boxes has not been run, so the number of screens is unknown.
- Test churn: one retired case, one rewritten, one to two new.
- Risk the owner accepts: a long copies list makes the box walk page taller than the window, so the page scrolls where it used to hold still.

## 6. Questions for the owner

1. Is the copies band's fixed height retired for all cards, or held while stepping and grown only on an expand press?
2. Does a "Show all" past a capped list count as the person's press under the new D313 wording, so it may grow the page?
3. Should the D313 title-count exception for the review band sheet stay, given that sheet is itself under review?

Not done: no decision file is edited, and no measure was taken of how many screens hold a fixed list height.
