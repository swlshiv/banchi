# Card photo under the row: notes

Mockup: `docs/design/details-under-row/pricing-photo.html`. Designer kind: informed.
It replaces the photo sheet on Pricing (`app/src/Pricing.tsx` `PhotoSheet`, opened by `PricingThumb` and the P key) with a panel under the pressed row.
Every figure, name and date in the mockup is a sample. The Pricing rows are a stand-in for the real rows; only the photo panel is new.

## How to open one state

- States: `#s=closed`, `#s=open`, `#s=loading`, `#s=two`, `#s=history`.
- Width: add `&w=820`. With no `w`, the page draws 1440.
- Theme: add `&t=dark` or `&t=light`. With no `t`, the page follows `prefers-color-scheme`.
- `&bare` hides the mockup chrome and leaves the screen.
- `&h=one-open,copy-strip` hides those options. Each option also has a "Hide this option" button.
- Focus ids: an option is `opt-<id>`. The open photo is `px-photo-<row key>`, for example `px-photo-h` for Hwei. The history card stand-in is `px-history`.
- Sizes 1440 and 820 and both themes come from the repo's `CLAUDE.md` ("Banchi's sizes").

## Choices

1. **The thumbnail press and the P key open the photo under the row.**
   Both open the sheet today (`app/src/Pricing.tsx` `PricingThumb`, the `p` key in the keys list, `SHORTCUTS`). P keeps its words: it shows or hides the photograph.
   Gain: no new control. Loss: none found.

2. **Each photo stays open until its own press closes it (option `many-open`).**
   As on Sales (`app/src/Revenue.tsx` `expanded`). Gain: nothing above the pressed row moves. Loss: a long pass can leave several photos open.
   Pick: `many-open`. `close-below` is shown too. `one-open` breaks the ruling and is shown only to cull.
   Departs from: `PhotoSheet` shows one photo at a time.

3. **The photo box has its full size from the first paint.**
   It is the 9 by 16 box the sheet holds today (`app/src/Pricing.css` `.pricing-photo-frame img`), 216px wide at 1440 and 168px at 820, with a skeleton while the photo loads. Measured from the renders: open, loading and history are all 1316px tall at 1440 and 1475px at 820.
   Gain: D313 (nothing moves unless the person moved it). Loss: the photo is smaller than in the 380px sheet.

4. **A press on the photo enlarges it in the kit lightbox (option `enlarge`).**
   Inventory and Orders already use it (`app/src/kit/overlay.tsx`, kind `lightbox`). Gain: the full size is one press away. Loss: one more press than the sheet.
   Pick: `enlarge`.

5. **The panel shows one copy with "Next copy", as the sheet does.**
   The place line (box, section, card) and "Copy 1 of N" sit beside the photo. Option `copy-strip` shows every copy side by side.
   Pick: one copy, today's behaviour (`app/src/Pricing.tsx` `PhotoSheet`).

6. **The panel starts at the thumbnail's left edge.**
   Gain: the photo lines up under the small image the person pressed. Loss: the space to the right of the text is empty at 1440.

7. **The ruled history card and the open photo do not overlap when the card has room above.**
   State `#s=history`. The history card (`app/src/HistoryFloat.tsx`) floats above the focused row and the photo stays below it.
   With no room above, the card goes below the row today, and it would lie over the open photo. That moves nothing, but it hides the photo.
   Pick: the card anchors to the row plus its open panel. That is a builder change in `HistoryFloat`. Owner grant: yes, because it changes a ruled float.

8. **Product has only its own page.**
   The Product link on a Pricing row (`ProductLink`, `app/src/kit/data.tsx`) and the T key now go to `#/product` and leave Pricing. Unsaved typed prices are guarded by today's leave confirm (`app/src/useLeaveWarning.ts` `confirmLeave`).
   Gain: one home for a product. Loss: a step away from the pricing pass, where the sheet kept the person on the list.
   Owner grant: yes.

9. **No scroll on open, and Escape closes the photo that holds focus.** Focus returns to the thumbnail.

## For a builder or a record (outside the design folder)

- Unregister the product sheet (`app/src/ProductHistory.tsx`, `registerSheet('product', ProductSheet)`). `app/src/kit/sheets.ts` then has no registered kind.
- Change `HistoryFloat`'s placement below the row (item 7).
- The ruling needs a home in a decision or a spec before the build.
