# Pricing: what one press sends, design notes

Designer kind: informed. Mockup: `pricing-press.html`. One version per state. No option is left
for the owner to pick, and no item needs an owner grant.

## Deep links

Add a hash to the file. `#s=<state>` shows one state. With no `s`, all states show.

| `s` | State |
|---|---|
| `closed` | Copies, price changes, take-offs and cards left out, all lists closed |
| `go` | The copies that go, open |
| `prices` | The price changes, open |
| `off` | The copies that come off, open |
| `left` | The cards left out, with reasons, open (also a take-off not confirmed and a card with no file) |
| `no-price` | One of the three empty: no price change |
| `take-only` | Only copies that come off |
| `moves` | Live copies move with new copies: the longest press words |
| `review` | Several batches loaded: cards wait in Review |
| `review-one` | One batch loaded: the same place |
| `tiles` | No live listing on the list: the bar has tiles |
| `reload` | After a rule press: more price changes show after a reload |
| `receipt` | After a part send: every left-out card |
| `loading` | The list is loading |

- `t=light`, `dark`, `abyssal-bloom`, `carnival-midway`. With no `t`, the page follows `prefers-color-scheme`.
- `l=0` hides the dashed Today and New labels.
- `check=1` prints the largest move between the closed state and each other state.
- A count in the line above the press opens and closes its list.

Sizes: 1440, 820 and 720, from the brief. The repo's device list answered "size not written".

## What the check read

- The move between states is 0px at 1440, 820 and 720, in the new bar. The first paint, with its
  pending tiles, holds the same places.
- The new bar is as tall as today's bar at all three widths, with the figures line and with the tiles.
- One state grows the bar: a held card that Banchi cannot take off. That notice is today's, under the press.

## Critique

`impeccable critique`, run in one context (no sub-agent tool). Detector: two hits, both left. The
font is Banchi's own token. The marquee rule reads kit styles that the page inlines.
Fixed from the review: "Take 2 Off" read as a discount; a count could wrap away from its noun;
Escape did not close a list; long press words pushed More to a second line.

## Design choices

1. **One line above the press, with four presses: what goes, what changes, what comes off, what is
   left out** (`.send-carry`, first child of `.send-card` in `app/src/SendCard.tsx`). Each press is
   its count in words and opens its list.
   Departs from: `app/src/SendCard.tsx` `PricesList` (its place under the press, its title "Live
   prices this press changes." and its "Show Every Price" button).
   Gain: all of the press reads in one place, before the press, at the height of the line it
   replaces. Loss: "Show Every Price" goes, so the cases that press it move to the price changes
   press. Pick: the one line. Three stacked lines would add about 90px to a bar that sticks over
   the list.
2. **The four columns are fixed shares.** An empty kind keeps its box and has words and no press:
   "No copy goes", "No price change", "No copy comes off", "Nothing left out".
   Gain: no count moves another. Loss: a column can show empty room. Pick: fixed.
3. **The open list hangs under the whole bar**, as a check result's list does
   (`app/src/SendCard.css`, `.pricing-bar .send-act > .send-unread.send-moves`). One list is open
   at a time. Escape and an outside press close it (`useFloatingList`).
   Gain: it covers no press. Loss: the list sits below its count, not against it. Pick: under the bar.
4. **A list line is the card's name, then set, number and condition on a second line.** The
   condition column of TCGplayer also holds the printing. The name wraps and is never cut.
   Gain: two conditions or printings of one card never read alike. Loss: each line is taller, so a
   long list scrolls more. Pick: two lines.
5. **The press names copies and price changes, and the copies that come off.** "Send 12 Copies and
   3 Price Changes, Take 2 Copies Off". The short "Take 2 Off" reads as a discount. With no take-off it ends "to TCGplayer", as today. With only
   take-offs it keeps today's "Take 2 Copies Off". Live copies that move keep their own words,
   which D273 asks for.
   Departs from: `app/src/SendCard.tsx` `pressCarries` ("All 5 SKUs").
   Gain: the press counts what the line counts. Loss: the words are longer. They take up to three
   lines inside the press box, which keeps its height. Pick: name all three.
6. **A card whose live copies move is counted apart from the price changes**, in the line as on the
   press: "2 price changes, 2 live copies move". The headline and the rises and falls count price
   changes, as today.
   Gain: the line and the press say one thing. Loss: the headline does not count the moves. Pick: as today.
7. **The headline changes in one case.** With only take-offs it reads "2 copies ready to come off."
   Today it reads "0 copies ready to send." Pick: change it. No loss.
8. **The kept-off part of the figures line says one thing.** "This send takes off 2 copies." When
   copies are still for sale that this send cannot settle, it says "2 copies may still be for sale"
   in its place, so it never reads as settled off.
   Gain: the line's held room stays short. Loss: in that rare mix, the take-off count shows in the
   line above the press and on the press, not in the figures line. Pick: one clause.
9. **The Review count joins the "need a price" part of the figures line**: "3 cards need a price and
   5 wait in Review, not in this send". One batch adds "of this batch" after the count.
   Departs from: `app/src/Pricing.tsx` status slot (the "cards of this batch wait in Review"
   notice goes where the bar is drawn; the read view keeps its own).
   Gain: the figures line holds room for it, so it appears and clears with nothing moving, and one
   place says it. Loss: it is a part of a line, not a notice. Pick: the figures line.
10. **With tiles, the Review count takes the place of "Copies on 6 SKUs."** in the ready tile.
    Departs from: `app/src/Pricing.tsx`, the ready tile's note.
    Gain: no SKU count, and no new row. Loss: none found. Pick: replace.
11. **Left out is grouped by reason**, one heading each: "No price yet", "Change the price at
    TCGplayer", "Take these off at TCGplayer yourself", "Take-off not confirmed, so it may still be
    for sale", "Waiting in Review". A card the owner holds is not in it: that is "kept off
    TCGplayer" in the figures line. Its count is orange when copies may still be for sale.
    Gain: each reason is read once. Loss: the count joins cards of several kinds. Pick: one press.
12. **Today's notice for a held copy Banchi cannot take off stays** (`UnfiledHeld`), although the
    left-out list names the card too.
    Gain: an act the owner must do stays in view. Loss: the card is named twice. Pick: keep it.
13. **After a rule press, the price changes press says "26 after a reload"**: "3 price changes,
    26 after a reload". The rows stay still.
    Gain: no new line and no held room. Loss: with live moves too, the words can take three lines
    at 720. Pick: in the press.
14. **The part-send receipt lists every card** (`PricesLeft`), with the new price, in the scroll box
    `.send-names-all`. The "and 2 more" line goes. Its line is the same card line as item 4.
15. **Below 768px the Send press takes what More leaves** (`flex: 1 1 0`). Today long words push
    More to a second line. Where the doors sit behind More, the press words use the tight line
    height, so three lines fit the box.

## What the builder needs that the screen does not have

- `app/src/Pricing.tsx` `cards`: add the number and the condition to each card.
- `server/send_routes.py` `_held_take_offs`: give set, number and condition for each held card, also
  one with no loaded row. Also give the held cards whose take-off is not confirmed, which it skips
  today.
- `app/src/types.ts` `SendSummary`, `prices_left`: a `no_file` note needs its new price, set, number
  and condition.
- One value in `app/src/Pricing.tsx` holds the four groups. The headline, the figures line, the
  tiles, the line above the press, the press words and the posted body read it.
- Review: add `in_review` over every loaded batch. When one batch's count is unread, keep today's
  "Banchi could not read which cards wait in Review." notice and draw no count.
- After a refusal with `no_file` cards, those cards leave the headline and the line, and show under
  "Change the price at TCGplayer".
- A price typed on a listing outside the open batch is counted and sent, as with All open. If a rule
  forbids that, do not count it, and add a left-out heading "Goes with all batches open".
- `docs/specs/pricing-suggest.md` words the press and the bar: correct it in the same branch.

## Not drawn

- Send off beside "Sending stopped": today's off press.
- "Send to TCGplayer" on a sent read: words only.
- Phone widths: the brief's widths stop at 720.
