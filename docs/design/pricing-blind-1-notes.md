# Pricing, blind designer 1: notes

Designer kind: blind. I saw no current screen, spec, tokens or other mockup. Every figure in the mockup is invented.

Mockup: `docs/design/pricing-blind-1.html`. It opens from disk with no network.

Sizes: 1440 and 820 wide, light and dark. The brief gave these sizes. The repo's device list has no written size.

Deep links: add these to the file's address.

| Concept | State | Hash |
|---|---|---|
| Short list | loaded, 6 of 43 settled | `#c=shortlist&s=loaded` |
| Short list | nothing needs him | `#c=shortlist&s=allwell` |
| Short list | reading prices | `#c=shortlist&s=loading` |
| Short list | price read failed | `#c=shortlist&s=failed` |
| Short list | many prices moved | `#c=shortlist&s=moved` |
| Short list | price history open | `#c=shortlist&s=history` |
| Short list | changing the rule | `#c=shortlist&s=rule` |
| Receipt | every reason line closed | `#c=receipt&s=folded` |
| Short list | live copies the send moves | `#c=shortlist&s=moves` |
| Short list | kept-off list | `#c=shortlist&s=keptoff` |
| Short list | find with hits | `#c=shortlist&s=find` |
| Short list | find emptied by filters | `#c=shortlist&s=nofind` |
| Short list | sending | `#c=shortlist&s=sending` |
| Short list | sent | `#c=shortlist&s=sent` |
| Receipt | the same 13 states | `#c=receipt&s=<state>` |

The `folded` state changes only the Receipt. In the Short list it looks the same as `loaded`.

Add `&t=dark` or `&t=light` for a theme. With no `t`, the system theme sets it. Add `&w=820` to frame the page at 820 inside a wide window. Add `&tags=off` to hide the dashed "New" labels. Add `&hide=shortlist` or `&hide=receipt` to remove one concept. The mockup bar's Hide buttons do the same.

For the waiting page, a state slug may also name its concept: `#s=receipt-folded` opens the Receipt in its folded state. The shown concept root carries `data-state="<concept>-<state>"`, such as `data-state="shortlist-loaded"`. Focus ids: `concept-shortlist` and `concept-receipt`.

## Concepts

### 1. Short list

What it is: a list of only the items that need him, grouped by reason. A send column on the right holds the day's figures. Each figure is also a button that shows its list in the main area. At 820 the column becomes a band above the list.

Gain: the familiar shape of a work list. It is fast with keys, and the send figures never leave view at 1440. A tick or a typed price answers at the row.

Loss: 43 rows are about 2,700 px tall at 1440. That is still a scroll, but only of items that need him. It looks like many list tools.

Pick: keep it as the safe option.

### 2. Receipt (the bold concept)

What it is: the page is the receipt of today's send. The items that need him are blank lines, folded by reason into one receipt line each: "No market price .... 8 blank of 9". A press opens that line in place. Under the blanks sit the lines that go on their own, the lines that stay back, a total and the send. A dotted leader joins each name to its figure, as on a till receipt.

Why it is bold: listing tools show a table of items with a send bar. Here the send's own receipt is the workspace. He reads (1) the blanks, (2) what goes on its own, (3) the total and the send in his order, top to bottom. With every reason line closed (`#c=receipt&s=folded`), the whole receipt is about 1,140 px tall at 1440 (measured from the render). That is about one and a half laptop windows, with the send at the end.

Gain: least scroll. The order of the page is the order of the job. The total and the send are the natural end of the reading.

Loss: one more press per reason group. The send sits at the foot. At 1440 the index beside the receipt reaches it, and at 820 the index row at the top does.

Pick: my first pick.

## Choices

1. **Reasons as groups, not a sort.** What: the items that need him are grouped under five reasons: no market price, unsold a long time, market moved fast, over $100, rivals far below. Each row has a short phrase with its own figures. Gain: the group name shows once, so each row phrase stays short. Loss: an item with two reasons shows under one only. Pick: groups. Owner grant: yes (blind: the reason list may differ from the spec).

2. **A typed price ticks the row.** What: typing a price settles the row with no second press. Gain: one act per item. Loss: a slip goes out unless choice 3 catches it. Pick: yes. Owner grant: yes (blind: may change how the send reads a typed price).

3. **A price far from market waits for a tick.** What: a typed price under half of market, or over three times market, does not tick itself. The row turns red: "Check: typed 99% under market; tick to keep it". Gain: a $16.10 slip on a $1,400 card cannot go out by itself. Loss: a deliberate deep cut needs one more press. Pick: yes. Owner grant: yes (blind: new rule on what a send accepts).

4. **Open items stay back; the send does not wait.** What: send is never blocked by open items. The send says "The 37 open items stay back until you settle them". Gain: he can send the ready copies and finish the rest tomorrow. Loss: an item he forgot stays off another day. Pick: yes. Owner grant: yes (blind: may change what the send holds).

5. **Bulk tick per reason group.** What: "Tick the 11 at the proposal" on each group that has proposals. The "No market price" group has none, because several items there have no proposal. The bulk tick skips a row that holds a price he typed, so it never writes over his number. Gain: a group he trusts takes one press. Loss: he could tick a group without reading it. Pick: yes.

6. **Rows settle in place.** What: a settled row stays where it is and turns green. It does not sink. Gain: nothing else on the screen moves. Loss: the open rows do not close up. Pick: in place.

7. **Per-row acts as two icons with a header word.** What: Keep off (a slashed circle) and History (a line chart) are icons. "Keep off" and "History" show once, in the column header, and on hover. Gain: 43 rows carry no repeated words. Loss: the icons rely on the header and the hover. Pick: icons.

8. **Price history opens inline.** What: the row grows downward with a 90-day chart of market (dashed blue) and his listed price (solid green), named at the line ends. Facts and a table view sit beside it. Gain: no layer covers any row. Loss: the rows below move down while it is open. Pick: inline.

9. **Rule edit in place with its effect.** What: "Change" turns the rule sentence into two fields and shows what the new rule does: "With 12% over market, the 861 new copies list for $1,250.80 in all, not $1,284.30." Gain: he sees the cost of a change before he saves it. Loss: none found. Pick: yes.

10. **Freshness beside the title.** What: "Prices as of 5:15 AM." and Refresh sit at the top. When many prices moved, one line joins them: "212 moved more than 10% since then." Gain: one place for freshness. Loss: the moved note is small. Pick: yes.

11. **Failed read shows "?", never $0 or a dash.** What: market and rival cells show "?". A line says why, and the send is off with its reason in words. The server's words sit behind "What the server said". Gain: an unknown never looks like "no market". Loss: none. Pick: yes.

12. **Reading shows unknown figures.** What: while prices are read, the figures show "…" with "Not known until the read ends". A Stop control is beside the progress. Gain: no false count. Loss: none. Pick: yes.

13. **Sending shows progress and Stop; sent answers at the button.** What: the send control becomes a bar with "Sending 412 of N copies" and Stop. After the send, the button reads "Sent" and a line under it says how many copies went, at what time, and how many the marketplace refused, with a link to those. Gain: the answer is where he pressed. Loss: none. Pick: yes.

14. **No confirm step before send.** What: one press sends. The figures sit beside or above the button, and Stop is there while it runs. Gain: no second dialog and no layer. Loss: a mistaken press starts at once. Pick: no confirm. This is open question 1 below.

15. **Find keeps its filters when empty.** What: "No card matches "lumen" with these filters." with Clear filters, and the filter chips stay. A hit names where it sits: in Needs you, in New listings or in Kept off. Gain: no dead end. Loss: none. Pick: yes.

16. **Condition as NM, LP, MP, HP; rarity only in history.** What: row meta is the set, number, condition and copies. Gain: one line of meta per row. Loss: rarity is one press away. Pick: yes. A card with no name shows "No name yet, card 114/198".

17. **No photo is a dashed frame, not a gap.** Gain: rows keep one shape. Pick: yes. The Receipt has no photos in its lines, because a receipt is text. The find hits and the history show them.

18. **210 never-identified cards are a line, not a list.** What: "210 cards were never identified, so the send leaves them out. Identify them". The link leads to another screen, outside this brief. Pick: yes.

19. **Colour.** What: ink on cool grey. Green means ready or settled, and it is the send. Amber is the reason text and the count that needs him. Red means a check or a failure. Both chart colours pass the palette check in both themes. Pick: yes.

20. **Width.** What: the two concepts change shape at 64rem (1024 px) from their own box. At 820 the send column becomes a band, and the Receipt index becomes a row. In the Short list at 820 the reason moves under the name. In the Receipt at 820, "live at $x" moves into the line text. Pick: yes.

## Input needed

1. Must a send have a confirm step, or are the figures beside the button and a Stop control enough? My pick: no confirm.
2. Should settled rows sink out of the Short list, so the open rows close up? The guidance allows it. My pick: they stay in place, because then nothing else moves.
3. Is "Over $100" the right line for "always your call"? I invented $100. Owner grant: yes.
4. Do 43 rows a day (Short list) feel like the scroll he named, or is it only the 1,300 rows that hurt? The answer chooses between the two concepts.
5. Should the Receipt open the first reason line with blanks by itself, as drawn, or open with every line closed (`folded`)?
