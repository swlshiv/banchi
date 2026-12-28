# Orders head, informed: today's screen, finished

**Idea.** Today's parts, and what the hand is looking for is the biggest thing: the card number in a box, the slot numbers in the walk, the card. The accent stands only on what can be pressed.
**Gives up.** The Hidden and Sent figures. The new-tab mark on Cards to Pull. A long walk shows three or four rows. Five or more copies run past the foot.
**At 820.** The photo stands beside the name, copies take the full width, and the sale presses drop their keys.
**States.** `#s=first|several|short|done|filter|narrow`, with `&t=dark|light`.

Each item: was, is, file in `app/src/` and component, loss. All are picked.

1. **Title row.** Was stacked figures, then a bar with a wide gap. Now title, figures and the three presses share a row. Search and Filter head the buyer column. Start Walk shows W. `Orders.tsx` `PullStage`, `HeadlineStats`. Loss: no single bar. `Owner grant: yes` (Title Case captions, against DESIGN.md R5).
2. **Counts and search.** The buyer count stands once. Show All turns off both hides. An empty search says so and offers Clear Search. `Orders.tsx`.
3. **Add Orders, Manage.** Were side sheets. Now a window under the press. `Orders.tsx` `wellOf`, `ReconcileBacklogPanel`, `ManagePanel`. Loss: the line editor is not drawn.
4. **Finished buyer.** Leaves the list, so list and count agree. The buyer card keeps Done, Sold and Go to Shipping. `Orders.tsx` list filter. Today's row behaviour was not checked. Loss: Undo is on the copy only.
5. **Buyer card.** Name and state on one line. No zero figure. "Not in Boxes" is the press and heads its own rows. A walk says "Walk" only. `Orders.tsx` `OrderPanel`, `OrdersMissing.tsx`.
6. **Walk rows.** Slot numbers at 28px take the full width. Name and card title take their own lines. Buyer names wrap between names. Lists say how many are above and below. `OrdersWalkPane.tsx` `WalkList`. `Owner grant: yes` ("(either)" loses its brackets and moves beside the count).
7. **Open card.** No box around it. The name is 36px, its title smaller. The photo and the card strip grow with the window. `CardHero.tsx`, `OrdersWalkPane.tsx` `WalkStrip`.
8. **Copy rows.** The card number is 48px, 36px past 99. Neighbors sit left and right, name over title. `CardLocations.tsx` `RowIdentity`, `PlaceNeighbors.tsx`.
9. **Position marks.** Were in the accent, drawn through the section number. Now in ink, the strip mark under the number. `PositionBar.tsx`, `PositionBar.css`. `Owner grant: yes` (D310's chip uses the accent).
10. **Back and Front.** Stand once beside both rulers. `PositionBar.tsx`. `Owner grant: yes` (D260 writes them under each).
11. **Mark Sold and Undo.** Same size and place, the key inside. Sale is solid, Undo an outline. The icon stays, with no word. `CardLocations.tsx` `MarkSoldButton`.
12. **Photo.** A press shows the same picture, whole. A copy that lost an edge borrows one that did not. `CardHero.tsx`. The page holds a hand list of cut photos; the card data should mark them.
13. **Filter window.** Rows of one height and one right edge, one larger gap before the hide rows. It covers the buyer card whole. `kit/filters.tsx`. Loss: other screens change with it.

**Least sure.**
- The walk's larger slot numbers cost rows. The other way is smaller numbers and more rows.
- A finished buyer leaving the list, rather than staying marked.
- Search and Filter in the buyer column, not on a bar.
