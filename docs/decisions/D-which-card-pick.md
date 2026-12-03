# D-which-card-pick — Enter in the Inventory search asks which card

**A search on `#/inventory` that matched two or more different cards by name asks "Which Card?" on Enter, and a choice narrows the box list and the box detail to that card.** Show All, Esc, Tab and a press outside keep every card.

Kind: build
Plan: D-which-card-pick#the-rule (web)

Departs from: main mixes every matched card in one walk, and only a printing chooser (D213) separates SKUs. This adds a Which Card? pick above that level, with Show All as its way out.

**Why.** A name such as "rengar" matches Rengar, Unseen, Rengar, Pouncing and Rengar, Trophy Hunter. The walk pooled all of them, so a person looking for one card read the box counts and the card detail of the three together, with no way to ask for one. The printing chooser cannot help: it separates SKUs of one card, and it opens only when the answer is one card.

## The rule

- **A card is a base name.** `baseCardName` in `app/src/BoxBrowse.tsx` folds a trailing "(…)" qualifier, so two SKUs of one card are one choice.
- **Enter in the field opens the pick when the answer names two or more cards by name.** One card, or none, opens nothing new. The pick is the kit's `PickPanel`, anchored under the count line, one option per card (name and copies on hand) and Show All last, after a hairline. Up and Down move, Enter chooses. It starts on the first row.
- **The count line has the same way in for a pointer.** While two or more cards match and none is chosen, a "Which Card?" press opens the same pick. With one card chosen, the line reads "Rengar, Unseen in 4 of 6 boxes" with a Show All press in Clear's place.
- **Every close without a choice is Show All.** Esc, Tab, a press outside and the Show All option all keep every card. Esc, Tab and the option hand focus back to the field. A press outside leaves focus where the press put it, as every kit pick list does. A press on the count line's plain text counts as outside. Nothing narrows the list without a choice.
- **A choice narrows to that card's printings, and they stay.** The box list and the box detail count that card only. The printing chooser is reached by the pane chip ("2 printings, change"), as before, and works on the chosen card's printings.
- **The choice is tied to the query text** and rides in the address as `pick` beside `q` (D285). Any change of the text drops it, including typing a letter and deleting it again.
- **A match found by set hint, number or SKU alone opens nothing.** A set hint is a fact about the box, not a card the person named, so "TW01" matching two cards through their shared hint keeps its mixed walk (`app/tests/card-variants.spec.ts`). The test is the kit matcher run on a group's names (`matchQuery`), never the server's `rank`, whose value `types.ts` says not to compare.
- **Labels follow `docs/DESIGN.md` R5**, in Title Case: "Which Card?" and "Show All".

## Home and users

- Home: `app/src/BoxBrowse.tsx` (`cardChoicesOf`, `cardOfGroup`, the `chosenCard` state). The kit holds the parts: `PickPanel` (`title`, `narrowable`, `startAtFirst`, `PickOption.wayOut`), `FilterCount` (`card`, `onShowAll`, `onAsk`, `lineRef`), `FilterBar` (`search.onEnter`, `search.inputRef`, `count.card`, `count.onAsk`) and `SearchField` (`onEnter`).
- `onEnter` is not `onSubmit`: `onSubmit` reserves a hint line under the field and warns on an empty press, which would move the rail.
