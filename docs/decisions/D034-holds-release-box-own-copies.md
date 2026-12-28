# D34 — A release frees what is not live

**A box's listing holds release on the operator's word. A release never lowers `live`, and it frees every other listing in one press.** `staged` is drawn down only by a rise in live quantity, so a staged row deleted on TCGplayer never clears and the box is undeletable forever. `store/master.py:staged_stale` names that case, and a diagnostic needs a remedy.

Kind: build
Plan: docs/decisions/D147-committed-copies-oldest.md#the-rule (web)

- **A release never lowers `live`.** Only a sale, a take-off or a newer reading does. A live count that is too low can offer copies that are already listed.
- **A listing whose live count is above what the other boxes can back gives up nothing.** Copies of one SKU are one pool (D147). The plan and the receipt name it, with the time of that figure (`live_observed_at`), and say what works: take it off at TCGplayer, Check What Is Live (on Runs, Refresh, then Fetch your live listings, then Match the store), then release again. Or move the cards to another box. On a copy of the real store, that is 1,405 of the 1,413 listings that hold a box, so giving up their sent counts would free no box.
- **Every other listing is freed in one press.** `pushed` and `staged` come down to what the other boxes can back, whatever that takes. A stood-down copy backs nothing (D37).
- **Another box's copies keep their counts.** A release from one box never gives up what only another box's copies could account for, because every copy that the other boxes can back stays counted.
- **The plan bounds what one press asserts.** It names every count the press gives up, and `live`, the count that is for sale, is never one of them.
- **`pushed` goes before `staged`.** Which stage a copy backs is unrecorded (D7), so the order is a rule. A sold or retired copy does not count. `staged_at` clears only where `staged` reaches zero. The record survives at zeros (`_stages_held` reads all zeros as not held).
- **It asserts and does not measure.** No export can say that nothing is staged, because absence from an Export From Staged is unbounded. Only the operator looking at TCGplayer can. So the route owes three things: `confirm: true`, a `listings_released` history line (box, SKU count, copies given up and `still_held`), and a free plan ahead of the press.
- **The plan is `GET /boxes/<box>/listings`.** It names each SKU's copies, what it gives up and keeps, the other boxes involved and `frees_box`. `server/capture_server.py:_release_plan` serves both routes by calling `Listing.release` on a copy, so the preview cannot drift from the write. The screen fetches it on open, and the release control is absent until it answers. It stays absent where no listing gives anything, and the route refuses that press (`nothing_to_release`).
- **One press, because the plan is the gate.** Typing or a second press would not make anyone check TCGplayer. A wrong release is undone by staging again. A second press right after the first changes no count.
- **The delete refusal names a way that works.** Release where only sent counts hold the box. TCGplayer and a live check where a live count holds it. A move to another box in both. The Manage sheet reads the same plan.
- **It reaches no other ground of the refusal.** A sold or retired card still holds the box open (T7 asserts it). `GET /boxes` reports `retired` and `listed` beside `sold`, because the three have three remedies.

Reopen if the pipeline can read a staged quantity: a fresh Export From Staged setting `staged` absolutely would beat the claim.
