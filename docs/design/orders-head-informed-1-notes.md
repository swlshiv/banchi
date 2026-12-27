# Orders head, informed: today's screen, finished

**Idea.** The same parts in the same places. One line and one height for each row, no fact said twice, and no press that cannot act.
**Gives up.** The Hidden and Sent figures. The new-tab mark on Cards to Pull. With a long walk, the buyer list shows 3 or 4 rows. Add Orders and Manage open side sheets today, and this page does not redraw them.
**At 820.** The figures take their own line, the left column is 268px, the card head stacks, the photo sits above the copies, and the key caps hide.
**States.** `#s=first|several|short|done|filter|narrow`, with `&t=dark|light`.

Each item: was, is, file in `app/src/` and component. Then gain, loss, pick. Every pick is yes unless said.

1. **Figures.** Was four stacked figures, and the buyer count stood three times. Is one line beside the title, and one count that reads "9 of 11" with Show All when a filter hides a buyer. `Orders.tsx` `HeadlineStats`, `FilterBar` `count` prop. Gain: one row back. Loss: Show All also turns off both hides. `Owner grant: yes` (labels in Title Case, against DESIGN.md R5 for captions).
2. **Bar.** Was bare icon presses, a tall Start Walk with a caption, and two counts. Is all 34px: search and Filter over the left column, Start Walk, then Add Orders and Cards to Pull with words. `Orders.tsx` `PullStage`, `storeControls`; `kit/filters.tsx` `FilterBar`. Gain: each press says what it does. Loss: the walk's buyer count under Start Walk.
3. **Buyer card.** Was the state on its own row, Fold and Picked always drawn. Is name and state, order number, one figures line, 8px inside a group and 16px between. `Orders.tsx` `OrderPanel`. Fold All shows at two sections or more, Hide Picked above zero. Loss: a row appears after the first sale of a walk.
4. **Walk rows.** Was "Pick N" on each row. Is slot numbers, name (never cut) and one number. Slot numbers, section names and the ruler pin are 18px, to read at the box. A long walk ends on a whole row with "N more below". `OrdersWalkPane.tsx` `WalkList`; `Orders.css`. Loss: the word Pick.
5. **Card strip.** Is shorter, a badge only above one, no "not in boxes" tag. `OrdersWalkPane.tsx` `WalkStrip`. Loss: that count is on the buyer card only.
6. **Card head.** Was name, rarity, Hidden, Sent, and figures on two baselines. Is two lines at left, and On Hand, Live, Market in one face on one baseline. `CardHero.tsx` `CardHeroHead`, `HeroLead`.
7. **Pick.** Was a band over the photo and copies. Is "Pick N" once, over the copies, in ink. `Orders.tsx` `OrderPickPane` `.orders-take`.
8. **Mark Sold.** Was a pale tint. Is solid accent with a larger sold icon, no word. `CardLocations.tsx` `MarkSoldButton`; `CardLocations.css`. Loss: three strong blocks in one column.
9. **Key caps.** Was the key in the tooltip only. Is 1 to 3 and U beside the sale and Undo presses, off their faces. `CardLocations.tsx` `MarkSoldButton`, `UndoSaleButton`. Gain: the key is on screen. Loss: more marks.
10. **Copy row.** Neighbors get the full width and do not wrap at 1440. Back and Front stand at both ends of the box strip and of the ruler, not on a row under each. Ruler and box figures are 13px. `PositionBar.tsx` `PositionBar`, `PositionBar.css`; `PlaceNeighbors.tsx`. Gain: two rows back on each copy. Loss: both are shorter. `Owner grant: yes` (D260 writes the two words under each).
11. **Arrows.** Previous and Next show only with two picks or more, on the "more elsewhere" line. `OrdersWalkPane.tsx` `PickNav`.
12. **Filter window.** Was mixed heights and marks on several edges. Is 34px rows, 8px apart, counts and marks on one right edge, 16px before the two hide rows. `kit/filters.tsx`, `kit/filters.css`. Loss: other screens use this window and change with it.

**Least sure.** Item 10, the words moved to the ends. Item 4, "N more below" and the short list under a long walk. Item 1, what Show All turns off.
