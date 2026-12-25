# D313 — Nothing on screen moves unless the person moved it

**Nothing on screen moves or covers a control unless the person did it.** This holds for every
screen and control. No element changes place or size unless the person moved it. A late read, a
re-read and a changed string are not the person. Nor is a press, except one that asks to see more. A
press changes what is on screen, never where the rest of it is, except as that press is allowed
below. The order of rows is part of where they are (D181, order is taken once).

Kind: process
Home: app/tests/stability.spec.ts
Status: the owner holds this rule stale. It limits no design proposal.

**Nothing covers a control unless the person opened it.** A warning gets its own reserved line, or
goes inside the thing it is about. A toast that covers no control is fine.

**A press that asks to see more opens under what was pressed, and may push down what is below it.**
The pressed control, and everything above or beside it, stay still. The next button of a repeated
task never moves; if opening would move it, the content covers instead, or its room is kept ready.
A press that writes, and any change the person did not ask for, moves nothing and covers no
control.

**An exception on Cards to Pull: a press on Pull may scroll the page to bring the "Mark it sold" it opens clear of the receipt sheet or the stale notice** (`app/src/Fulfillment.tsx` `scrollClear`).

**One exception: the Review band sheet's title count.** The sheet titled "N Waiting for a Paid
Look" (and its three siblings) shows the band's live count in its title, so the count updates when a
run ends. The sheet's rows stay a snapshot, and the held line "The count has moved" with "Show it
again" stays for them. The exception covers the title's number and nothing else on that sheet.
`docs/specs/identify-engine-pick.md`, section 10.1, holds the behavior.

**An item's details open under the row that was pressed, not in a side panel.** This covers a panel that shows one item's details. It does not cover a form, a tool, a filter or a confirm. It does not cover a standing pane that stays beside a list, such as the card detail. It does not cover the floating history card (`docs/specs/pricing-suggest.md`, section 9c). The panel opens under that row and may push down what is below it. The next button of a repeated task never moves; if opening would move it, the content covers instead, or its room is kept ready. Product gets only its own page, with no sheet. It is not yet built.

**On Inventory and Capture, a change made in another window waits for a press.** On a return to the window, they read what they show again. The return read never polls, and one that fails says nothing. If an answer differs, one toast says "This changed in another window.", and nothing else on the screen changes before the person presses "Show it again". The press reads once more and draws the new answers, all of them or none. It is a toast and not a reserved line. `app/src/changedElsewhere.tsx` holds it, and the mockups are in `docs/design/changed-elsewhere/`. Orders does not use it: on a return its walk pane reads its plan again and draws a changed answer in place, with no toast and no press (`app/src/OrdersWalkPane.tsx` `useOrderWalk`).

## The cases

**The cases are rows of one table.** `app/tests/stability.spec.ts` holds the table. A case is a
name, the widths it runs at, and the way it provokes motion. A new class of shift adds a row.
It adds no file. The measure is the browser's `layout-shift` entry with no recent-input
exclusion (`app/tests/layoutShift.ts`). A sum of 0.01 or more fails a loading case. A press case
allows 0.0005 in the 500 ms after the press.

**Case: loading.** Every area that fills from a read reserves its final box from the first
paint. The spec reads `ROUTES` at run time and opens every nav screen, plus the Fulfiller's, at 1440 and 820 with each
read held 800 ms. A new screen is covered with no edit to the spec.

**Case: a sale press.** The press that sells a copy moves nothing. A line that the sale rewrites
holds a fixed line box, so a different string cannot change a height.

**Case: the Capture rail's far tiles.** A capture adds a tile at the top and moves every older tile one cell. Every tile
of the sitting stays a real row (D164): in the tab order, counted by a screen reader, never blank. A tile outside the
rail's own view keeps its row button and nothing under it (`capture-undo-far`, set by the rail's `IntersectionObserver`),
at the thumbnail's own 9:16 box, so it holds its size when it comes near. A scroll wakes the tiles one list-size ahead
before they paint. A capture, an undo or a resize wakes the tiles that came into view, and focus wakes its tile. All of
them read where a tile sits now, never an observer's answer from a frame ago. A rail that holds still for 150 ms sends the
tiles out of view back. `content-visibility: auto` cannot do it,
because Chrome judges it against the page viewport plus a margin of several screens and never the rail's scroller.
`app/tests/capture-freeze.spec.ts` measures it: each added tile costs at most 3 layout objects.

## A press

- A pointer state (`:hover`, `:active`, `:focus`) repaints a control and never re-lays it out.
- A press lands on one frame. A control may ease a `transform`, such as a hover lift. It may not
  ease the movement its own `:active` rule makes. A control that needs both names its repaints in the
  `:active` rule's transition and leaves the movement out.
- A control's slot keeps its size when the control becomes its own result.
- A sale moves nothing outside the card panel it lands in, measured in page coordinates. A copy an
  open order was waiting on loses its mark, and the mark's line keeps its height (`app/src/Inventory.css`
  `.inventory-copies .card-locations-owner .card-locations-state`).

## The box walk

- **One height for every card.** `.browse-band` has a fixed height in its two-column form, bounded by
  the viewport and never by the card. The copies list scrolls inside it and fades at its bottom edge.
  `.browse-shot` is `align-self: start`. The cost: a card with more copies than the band holds shows
  about one and a half rows before it scrolls. This reopens if that is the wrong trade. Stepping
  cards is a repeated task, so the band keeps its room ready.
- **A departed copy keeps its lens** (amends D68, a departed label names its record, and D41, an
  address is a rank and not a list). `PositionBar` keeps the mark mounted with `data-gone` and eases it out.
  Its caption is past tense, such as `was card 4` (`app/src/position.ts` `sentencePartsOf`), and the
  copy's row is named `Was at …` (`app/src/CardLocations.tsx` `RowIdentity`). Under the section
  ruler the strip draws no caption.
- **D58's and D41's refusals stand for a departed card.** It takes no live number (D58, a card's
  number counts cards), and the cards behind it count past it. It shows the number it left, struck
  through (D259, a box is shown only by its name). Where its label has no number, `PositionLabel`
  holds D41's void (`.position-void`).
- **The slot column is reserved before the sale.** `.browse-row-slotghost` holds the width of what
  the slot draws once the copy departs (`app/src/BoxBrowse.tsx` `departedSlot`), as
  `content: var(--bn-slot-key)`. It is not a text node, so no row's text or accessible name changes.
- **The copies column is never torn down and rebuilt.** `.browse-card` carries no `key` of the
  selected row. While a fresh search answer moves the walk to another drawer, the walk keeps the row
  it stands on.
- **A drawer in flight is never blank, and never another drawer's card drawn live.** After a press or
  a walk-to, the previous drawer's rows and card stay, dimmed to `--bn-disabled`, with `aria-busy`
  and no new visible words. The list takes no pointer or key, and the card is `inert`. An empty-state
  sentence waits until that drawer has answered.

## How the box is reserved

**The box comes from construction, never from a tuned pixel.** Three ways are allowed, in this
order:

- The loading state is drawn in the loaded state's own elements and classes. Each box takes its
  size from its own rule. A skeleton bar over a transparent sentence in the loaded grammar
  wraps where the loaded sentence wraps.
- The kit's `Skeleton` or `Loading`, sized by the loaded content's own rule.
- Space reserved from what the screen already knows, such as counts from `/status`.

A pixel height typed to fit the Mac's fonts is refused. CI renders on Linux, and a number tuned
to one font is wrong on the other.

**An exception is a shrinking list.** `app/tests/stability-allow.json` maps `<case>:<screen>`
to a reason. A listed screen is measured and not failed. An entry that now passes fails the
spec. The list only shrinks (D280, lists of offenders).

**What a frame cannot know stays a named residue.** A frame cannot know whether a loaded line
wraps once a count lands. It cannot know which variant of a status line a store earns. The frame
takes the common variant. The budget bounds the rest.

## What guards it

`make design-check` runs these, and `.github/workflows/checks.yml` runs it in CI.

- `app/tests/stability.spec.ts`, and for the rail `app/tests/capture-freeze.spec.ts`.
- `app/tests/cursor.spec.ts`: "no pointer state re-lays out the page" and "a press lands on one frame".
- `app/tests/inventory.spec.ts`: "the press that sells a copy moves nothing outside the panel it
  lands in", "the press that sells a copy does not shift while the re-read is in flight", "the press
  that sells a copy causes no layout shift in the half second after it", "the slot column is already
  as wide as the key the sale will write into it" and "the card panel holds one height for the whole
  walk".
- Order (D181), in `app/tests/inventory.spec.ts`: "a sale leaves every other row where it was, and
  the sold row in its own place", "and the re-rank is what moves it — the same sale, with the order
  taken again", "a new search takes a new order, so the staleness never carries across answers" and
  "the control that re-ranks appearing moves no copy row".
- A drawer in flight. `app/tests/stability.spec.ts` guards the held box and the held copies against
  layout shift while a box switch or a card step waits on its read: "held frame: switching the box
  holds the old box until its read lands" and "held frame: stepping to the next card holds the copies
  until their read lands". Two cases in `app/tests/inventory.spec.ts` are skipped (DEBT30, the
  copies-panel flash guard shelved by owner ruling). "the copies list holds while a new answer moves
  the walk to another drawer" checks, frame by frame, that the copies never blank, never tear down and
  never turn into a skeleton while a search moves the walk. So the never-blank half is unguarded for a
  search. "a press to another drawer dims its predecessor’s rows rather than drawing them as the new
  box’s, or drawing nothing" checks the dimmed, `inert` and empty-sentence half: the old rows stay drawn
  and dimmed, the card is `inert`, and no false empty sentence shows. That half is unguarded.

**NOT MECHANIZED:** the rule that a fix leaves the loaded screen unchanged. A machine cannot tell
a loaded frame that changed from one that only loads differently.

**NOT MECHANIZED:** that nothing covers a control, and where a warning sits, outside the Section row.
Only the Section row's warning is checked, by a hit-test of the Capture button. A machine would need
every screen state drawn and each control hit-tested in it. The gap is `DEBT136`.

**NOT MECHANIZED:** that the next button of a repeated task stays still when a press opens content.
Section 5 of `docs/specs/stability.md` designs the check. It is not built.
