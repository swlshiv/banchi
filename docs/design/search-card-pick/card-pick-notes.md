# Search card pick: Which card?

Mockup: `card-pick.html` in this folder. Designer kind: informed. It opens from disk with no server.
Deep links take `#s=<state>&a=<anchor>&c=<caption>&t=<light|dark>`, plus `f=<width>-<theme>` (one frame only),
`k=<n>` (the active row) and `h=<ids>` (hidden options).
States: `open` (the pick open), `chosen` (a card chosen, the printing chooser showing), `walk` (the narrowed walk),
`all` (Show all, or Esc: the screen as it is now).
Anchors: `field`, `pane`. Captions: `first`, `filtered`, `chip`.
Each state is drawn at 1440 and 820, in light and dark. Under each frame, a line gives the pick's width and whether
each card name is whole, and whether the count line is whole.
In the first frame, the arrow keys, Enter and Esc work on the pick, as the contract says.

Sizes. `layout.py devices` gives no device list for this repo, so the sizes are the brief's: 1440 and 820.
The rail and pane widths come from BoxBrowse.css `.browse-body`: 300px and 820px at 1440, and 268px and 408px at 820
(its 1279px query). The 820px width is from the CSS, not measured. The shell's sidebar and page head are not drawn.
All frames render in one desk viewport, so the 820 frames show desk control heights. On an iPad (a coarse pointer),
tokens.css raises `--bn-control-h-sm` to 40px, so each pick row is 40px tall.

The repo's CSS is copied in as written: the token block from the pick chip mockup, then kit.css, kit/data.css,
kit/filters.css, SearchField.css, BoxBrowse.css and BoxOps.css. Two rules are new, and the CSS marks them as proposed.
The sample store has 6 boxes. "rengar" matches 3 cards: Rengar, Unseen (26 copies: 23 of the base printing and 3 of
the Alternate Art), Rengar, Pouncing (13) and Rengar, Trophy Hunter (2).

1. **Where the pick opens.**
   - Option "Under the field": the kit's pick panel (`kit/data.tsx` `PickPanel`), anchored to the filter bar's
     count line just under the field. `placePanel` puts it 4px under its anchor, as wide as the anchor (224px floor),
     and at most 360px tall. So it is as wide as the rail: 300px at 1440, 268px at 820. Every card name is whole.
     The anchor is the count line, not the field box. The field box leaves out the Filters trigger, so it is 42px
     narrower. Anchored to it, the panel covered the count line and left the end of its live Clear press showing,
     and a press there would clear the search. Focus still goes back to the field on Esc, because the caller sets
     where focus returns, not the anchor.
   - Option "In the card pane": the printing chooser's tiles (`BoxBrowse.tsx` `VariantChooser`), one per card, in
     the pane.
   Gain of "Under the field": the answer opens where Enter was pressed (house rule `ux-answer-at-press`). Esc gives
   focus back to the control it came from (DESIGN.md "Only the top layer listens"). The mixed walk stays in view
   behind it, so Show all changes nothing on screen. The contract (a listbox, an active row, Esc back to the field)
   is the kit panel's own behaviour.
   Loss: while the pick is open, it covers the first boxes. The count line, "5 of 6 boxes, filtered by “rengar”",
   stays in view.
   Gain of "In the card pane": it uses the same place as the printing chooser. Loss: at 1440 it is 820px away from
   the field. And while it shows, the walk parks: `chooserActive` empties `activeGroups`, and its effect calls
   `setShelf(null)`. So the box detail leaves the screen, and Show all must bring it back.
   Pick: under the field.
2. **Kit reuse, and three facts a builder must change.** This is product code, so it is reported, not built.
   - `PickPanel` is not exported. Export it, or give `Select` a mode that takes an outside anchor and opens on a
     key.
   - `NARROW_FROM` is 8. Seven cards plus Show all make 8 options, and the panel then adds its own "Part of a
     name…" field and moves focus into it. The search field already narrows the list, so the card pick should turn
     that field off.
   - `PickPanel` starts on the first selected option. The contract says Enter opens the pick with the first option
     active. When a chosen card is ticked, the pick must still start on the first row (item 10).
3. **A visible question, "Which card?".** It sits at the top of the panel and names the listbox
   (`aria-labelledby`), so the name on screen and the name read aloud are the same. The kit's `bn-menu-label` is
   upper case, so the mockup uses sentence case at `--bn-fs-sm` (new rule `.bn-pick-title`).
   Gain: the panel says why it appeared after Enter. Without the question, it reads as an autocomplete. Loss: one
   line of height (about 22px).
   DESIGN.md R5 gives a question heading Title Case ("Which Card?"). The contract fixes the name "Which card?". The
   mockup follows the contract. Pick: show it, in the contract's case.
   Owner grant: yes (a departure from DESIGN.md R5's casing).
4. **One row per card: the name, then the copy count.** The mark column, the name and the count are the kit's
   `.bn-pick-opt`. The count is the kit's bare figure (`.bn-pick-count`), so the accessible name is
   "Rengar, Unseen 26". It starts with the card name, as the contract asks. The brief's "·" is not typed (D218). The
   grid draws the gap.
   Gain: it is short, and it is the same row as every other kit pick. Loss: it shows no photo. The printing chooser
   has a photo, so the next step looks different from this one.
   Pick: name and count, with no photo. The count is the matched copies on hand, under the In stock only filter.
5. **Order.** A card whose base name equals the query comes first. This follows the printing chooser's own rule in
   `VariantChooser` (exact name first). After that, the card with the most copies comes first. The brief's example
   uses this order. Pick: as drawn.
6. **Show all is the last option.** It sits after a hairline, because it is a way out and not a card. It has no
   count, so its accessible name is exactly "Show all". New rule: `.bn-pick-opt[data-way-out]`. It extends the kit's
   option and does not copy it (house rule `ux-variant-extends-home`). Pick: as drawn.
   R5 also gives this label Title Case ("Show All"). As in item 3, the contract's case wins.
7. **Keys and pointer.** Enter in the field opens the pick, with the first card active. Up and Down move. Enter
   chooses. Esc means Show all, and focus goes back to the field. The other two ways to close the pick also mean Show
   all: a press outside it, and Tab, which closes a `PickPanel` and returns focus to its anchor. No way of closing it
   ever narrows the list without a choice.
8. **What the count line says after a choice.** `FilterCount` takes one `onClear`, which also empties the search,
   so a press back to all is a change to the kit. Each option names that act "Show all", the same as the option
   (house rule `ux-one-plain-name`). While a card is chosen, Show all takes the place of Clear. The field's own clear
   button still empties the search.
   - "Card first": "Rengar, Unseen in 4 of 6 boxes", then Show all. Whole at 268px and at 300px.
   - "Filtered by the card": the kit's sentence, with the card name in place of the typed text: "4 of 6 boxes,
     filtered by Rengar, Unseen", then Show all. It cuts at both widths: 199 of 248px shows at 820, and 231 of 248px
     at 1440. The card name is the part that is cut.
   - "Card as a chip": a kit `Chip` carries the card, and its cross is Show all. Whole. But the press is an icon, so
     the words "Show all" are read aloud and not shown.
   Pick: "Card first". It is the one option that shows both the name and the word "Show all" at 820. A longer name
   ellipsizes, and the full sentence is in the line's `title`, as `FilterCount` does now.
   Departs from: `kit/data.tsx` `FilterCount`'s one sentence ("N of M boxes, filtered by …") while a card is chosen.
   Owner grant: yes (a new form of the kit's count line).
9. **After a card is chosen, its printings work as they do today.** The fold is `BoxBrowse.tsx` `baseCardName`, the
   same one home that `groupsAreSamePrinting` and `topTierIsTied` use. Rengar, Unseen folds two SKUs, so the
   remaining groups are several printings of one card. Today that makes `multiGroup` true, and the printing chooser
   takes the pane. The mockup draws this as the state "Card chosen". The box list counts this card only, and each box
   reads "N matches, pick a printing". The walk parks, as it does for that chooser today.
   After a printing is chosen, the state "Narrowed walk" shows the box list and WB1 R2's walk with only that card.
   The pane's chip reads "2 printings, change", counted over the chosen card's groups and not over the whole answer.
   That is an assumption. Today the chip counts `searchGroups`, which would read "4 matches".
   Gain: no new behaviour. A printing has its own price. Loss: two picks in a row for a card with alternate art.
   Pick: keep today's behaviour.
10. **Choosing again.** With a card chosen, Enter in the field opens the pick again. The chosen card is ticked, and
    the first row is active, as the contract says. Changing the text drops the choice. The choice is tied to the query,
    as `chosenVariant` is today.
11. **Boxes without the card stay in their place.** They are disabled and read "No match" (UX-261). The list never
    reorders or shrinks on a choice (D313). Pick: as drawn.
12. **One distinct card shows no pick.** Enter does nothing new, and the walk is as it is today. A search that
    matches no card is today's empty state.
13. **No pointer way in.** Only Enter opens the pick, so a mouse user who does not know the key cannot reach it.
    Today's pane chip ("4 matches, change", BoxBrowse.tsx `preChips`) opens the printing chooser over every SKU
    of the answer. When the answer holds more than one card, that chip could open this pick instead, anchored to the
    chip. This is not drawn.
    Departs from: BoxBrowse.tsx `preChips`, whose chip sets `pickerAsked`.
    Owner grant: yes (a change to what an existing chip does).

Critique (impeccable, single-context: no sub-agent tool in this session). The detector found one item: Inter as an
"overused font". This is a false alarm. Inter is the repo's UI face (`--bn-font-ui`, `.claude/rules/app.md`), and a
designer does not change it. My review found one defect, and it is fixed: the panel was anchored to the field box,
so it was narrower than the count line and left the end of the Clear press showing (item 1). It also raised items
3, 8, 9 and 13. One finding is outside the mockup: on today's screen, the pane chip ("4 matches, change") pushes the
hero's set and game text to an ellipsis at both widths. That is product code, so it is reported, not drawn.
