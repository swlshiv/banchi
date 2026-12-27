# The Shell, on Every Screen: what the new design settles

Read on main 4bf1b311d. 3 points stand, 13 lines are done, 1 are ruled, 0 rest on a finger alone, 0 are unknown.

## Still stands

| Weight | Part | What he sees today | What the new design does | Where | Proof |
|---|---|---|---|---|---|
| irritates | page frame | Page titles now share one size, but the headings under them still come in several sizes from very small to large, and Home's greeting is far bigger than any other title. | Every heading takes one of three sizes, and Home's greeting is the one named exception because you asked to keep Home as it is. | app/src/kit.css `.bn-h2` and `.bn-h3`; app/src/ReviewQueue.css `.review-question-title`; app/src/RunPanel.css `.runs-detail-h`; app/src/Pricing.css `.pricing-group-head`; app/src/Home.css `.home .bn-title` | both |
| irritates | page frame | Corners are still rounded in many sizes outside the set list, on the key caps, Cards to Pull, Codes and Review among others. | Every corner uses one of the set sizes, and a check refuses any other. | app/src/kit.css `.bn-kbd` (5px); app/src/Fulfillment.css (10, 14, 20px); app/src/Codes.css `.codes-lanebar-seg` (7 and 3px); app/src/ReviewQueue.css (5 and 26px) | read in code |
| irritates | words | The long history notes are gone, but the kit page still prints a record number and a file name in two notes, and one note promises a percentage that it no longer draws. | Each kit note is one true line about what is drawn, with no file name, record number or history. | app/src/Gallery.tsx, the section notes of `kit-icon-button` (line 986), `section pick` (line 1254) and `kit-position` (line 1581), read at 4bf1b311d | read in code |

## Ruled

- You ruled on September 23 that each tab title is the two kanji and the screen name in small letters, and main does that (app/src/tabTitle.ts `tabTitle`). (D275 screens-inherit-page-scaffold; his own words: yes)

## Must survive


## A test or a look can check


## A finger alone


## Unknown


## Done since the reviews

- UX-166: app/devPort.ts `isPrimaryCheckout` and server/ports.py `is_primary_checkout` give the live port only to a tree with a .git folder; scripts/port-agreement.py `TREE_KINDS` includes 'no-git' (D261).
- UX-014: app/src/App.tsx `Drawer` is the kit `Sheet`; app/tests/nav.spec.ts case 'focus never escapes the open palette, keys sheet or phone drawer (UX-014)'.
- UX-022: app/src/App.tsx `CommandPalette`, titled 'Go To', asks the card search through `useSearch`; app/tests/nav.spec.ts line 879 (D276).
- UX-037: D266; app/tests/phone.spec.ts case 'the drawer has no fixed foot, and every screen in it shows without a scroll'.
- UX-072: app/src/App.tsx `PhoneBar` has no Menu button, so More is the one door, and `Drawer` lists Home by name; app/tests/nav.spec.ts line 1049.
- UX-098: app/src/kit/Page.tsx `Loading` (rows, cards, summary), now drawn by Sales (app/src/Revenue.tsx, `orders === null`), Codes, Runs, Orders, Inventory and Product; Home, Review and Slabs draw shaped gray bars of their own.
- UX-119: app/src/App.tsx `KeysSheet` opens on the title, a search field and the keys; only a one-line 'Only while ... is open' note remains per group.
- UX-133: app/src/kit/Page.tsx `Page` with one `--bn-page-top` (D272), checked by app/tests/scaffold.spec.ts. In the December 25 pictures the titles line up; Home's sits lower only because the date stands above the greeting.
- UX-134: app/src/App.css `.bn-side-foot .bn-btn` (36px row, 18px icon, same inset as the menu rows); seen in line in look-home-1-1440-light.png.
- UX-143: app/src/App.css `.bn-tabbar` has a solid `var(--bn-surface)` ground.
- UX-156: app/src/App.tsx `CommandPalette` is the kit `Modal`, which has a Close button.
- UX-164: app/tests/gallery.spec.ts case 'axe finds nothing on the kit at 390 and 1440 in both themes, but what is listed with its owner'; kit tabs carry role=tab; app/src/Gallery.css line 330 scrolls the table inside its panel.
- UX-265: app/src/position.ts `sentencePartsOf` now says 'Card N of M' with no percentage, and the section ruler shows how far in from back to front (D260, D310). The kit's section note still says 'earns a percentage', which is counted under UX-065.
