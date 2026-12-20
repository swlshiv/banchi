- capture-and-sale-slips: plan for catching or undoing forgotten steps and mis-presses in capture and mark sold. Nothing here is built. Read from code at `0463ec7de`. Nothing was run.

## Already planned, and what it needs

- Auto-remove an empty last section on leaving the box. Plan, revised after a refuter:
  - Fire from `chooseBox` only, after `refuseWhileSaving`, when the box changes. `clearSetup` promises the store is untouched.
  - Call `closeSection`. The server's 409 stays the judge. A named section stays.
  - One line in `sectionNote` names the box left and says `S` there puts it back. Extend the D313 case in `app/tests/capture-section.spec.ts`.
  - The box is read from the store, so a closed tab only delays the removal until the box is next left.
  - Open: which empty sections go. Proposed: only one with no record behind it, departed ones included, which needs a server check. D294 (the divider order key) keeps an empty section until the operator drops it, so this departs from D294 and D10 (inventory positions). A divider typed ahead of the fill would also go. Whether a range move leaves a record is not traced.
  - Tests in the same spec: leave a box with an empty last section after a reload, expect the delete and the line; a section a sale emptied, a named one and a 409, expect it kept.
- Ask for a new section after more than 10 cards and a pause. It calls `doSection`, so idea 4 comes first. The line has its own reserved place (D313, nothing moves unless moved).

## Ideas, by harm over effort

Each test fails on the code above.

1. **An expired section pick records no photo.** `app/src/CaptureScreen.tsx` `doCapture` clears the pick, shows a note and returns. Harm: every later card in the box is one position off if the card was fed. Fix, Capture: raise the existing section halt, with "Keep section N" and "Use the last section". Departs from: a note only. Test, `app/tests/capture-section.spec.ts`: an expired pick, press `C`, expect the halt.
2. **Leaving loses work with no warning.** Capture never calls `useLeaveWarning`, so a held or saving photo dies with the tab. On `#/fulfillment`, "Pull" writes nothing, so a card taken and not marked sold stays on hand and listed. Fix: call `app/src/useLeaveWarning.ts` in both. Departs from: nothing. Whether it covers in-app navigation is unverified. Test: each screen, leave with a held photo or a pulled card, expect the confirm.
3. **Inventory's "Wanted" mark never draws.** `app/src/Inventory.tsx` `wantedOf` reads picks from `getOrders`, and `server/capture_server.py` `do_orders` answers `picks` empty. `sellNow` then sells a claimed copy as an outside sale, and the order still owes. `app/tests/inventory.spec.ts` injects picks, so it passes. Fix, Inventory: take claims from `walkPlan`, as `app/src/Fulfillment.tsx` does, and record a claimed copy with `pullCopy`. Departs from: Mark Sold on Inventory records no order. D57 (mark sold is one press) stays. Test: stub `/orders` with empty picks and a plan with one claim, expect the mark and the pull.
4. **`S` and `C` do not wait for each other.** `doSection` does not await `applyTail`, and `doCapture` does not await `sectionInFlightRef`. While dealing, frames queued behind a slow save can be filed after a later divider. Timing is unproven. Fix, Capture: each awaits the other's promise. Departs from: nothing. Test: hold the capture answer, press `S`, expect no section request until it answers.
5. **A refused or dropped capture is quiet.** Manual presses during a save do nothing. Motion drops show only in the Tuning disclosure, and `switchTrigger` zeroes them. Fix, Capture: a warn line for `swallowedTotal` that stays until dismissed, and `shutterNote` for a manual refusal. Departs from: the count is hidden. Test: drop one motion fire, pause and resume, expect the count.
6. **A closed order reads "every copy pulled".** `app/src/OrdersShipStage.tsx` shows it for any order that is not open, shipped with nothing pulled included. Fix, Shipping: use `copiesOwedOf` from `app/src/orderBuyers.ts`. Departs from: nothing. Test: a shipped order with no pull shows the owed count.
7. **Withdrawn: a sale or retirement outside an order stays listed.** D100 (never delete to lower a price) already rules it: a sale in the app never lowers TCGplayer, a session clears the excess on request, and no screen is built for it. The `master_set` pull is the one exception.
8. **The divider's undo lives in memory.** After a reload `U` deletes a card instead. After `S`, `C`, `U`, a second `U` deletes an earlier card and leaves the divider. Fix, Capture: a "Remove empty section" control drawn from the store whenever the last section is empty, over `store/master.py` `close_section`. Departs from: `U` is the only way (D10). Test: press `S`, reload, expect the control, and the card count unchanged after it.
9. **A skipped or doubled card shows nowhere.** The `S` receipt names the new section only. Fix, Capture: it also says how many cards the closed section holds, so the person can count the plastic section. Departs from: nothing. Test: three captures, `S`, expect the count of three.
10. **Enter on a box number takes a partial match.** With no box 4, typing `4` can take box 14 (`takeBoxEntry`, `boxTop`). Fix, Capture: a number takes `boxExact`, else `createOfferedBox`. Departs from: Enter takes the top row. Test: boxes 1 and 14, type `4`, Enter, expect no switch to 14.
11. **A stale screen can sell the neighbour.** The `/sold` and `/retire` routes take box and index only. After a mid-box delete elsewhere that names another card. Fix, server: check `capture_id`, as `POST /orders/pull` does. Departs from: nothing. Test, harness T7: a shifted box, expect a refusal.
12. **The Fulfiller's undo dies on reload.** `app/src/Fulfillment.tsx` `sales` is screen state, and `docs/specs/undo.md` says the newest sale keeps Undo. Fix: keep it in `sessionStorage`, with its roster row. A `sale_built_on` answer also stops saying to press again. Test: sell, reload, expect Undo.
13. **An order canceled after the pull has no put-back list.** The card stays marked sold and in the person's hand or box. Fix, Orders: a "Put back" row on a canceled order with pulls, over `undoPull`. Test: cancel a pulled order, expect the row.
14. **One Recent tile press deletes many cards.** The count on the tile is the designed guard (D10, `docs/DESIGN.md`). Fix without a dialog: the receipt from `undoNote` says which cards to shoot again. Departs from: "Undone" only. Test: undo three, expect the three named.
15. **The box and claims carry into the next sitting.** Fix, Capture: reuse `restoreNote` and open the box field once at a new sitting. Departs from D142 (the setup outlives the browser), which restores silently. Test: an old sitting's setup, expect the note.

## Smaller, not ranked

- Typing fields swallow `C`, `U` and `S`, and a `C` typed in the set hint changes the saved hint.
- Camera loss during hand-fed motion raises no halt. Read from code, not run.
- Orders walk keys sell at once, and only the newest sale keeps Undo in its row.
- On Inventory, Undo replaces Mark Sold in place, so a double tap reverses the sale (D57 names this).
- Two devices into one box interleave positions with no warning. Not run.
- `docs/specs/undo.md` says no server enforces a time limit. `_open_sitting` does.

## Open picks

- Auto-remove: only a section no card was ever in.
- Idea 1: a halt, not a note.
- Idea 3: record the pull, not only a warning.

The pause before the new-section line is 10 seconds, the owner's ruling. It applies after more than 10 cards in one section.
