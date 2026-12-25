## DEBT59 — the refusal for an unreadable claim does not say where to release it

**What.** A live claim that will not parse blocks every press until a person releases it. Each kind has a release by key that keeps a tombstone, and an undo. A send claim is released on Pricing's send card (`server/send_routes.py` `do_release_unreadable`). A submission claim, the paid identify press, is released on Runs (`server/pipeline_routes.py` `do_release_unreadable_submission`). Both use `store/submissions.py` `UnreadableRows`.

The press that the record stops says "Sending stopped because one saved record cannot be read" (`server/pipeline_routes.py` `UNREADABLE_CLAIM_SENTENCE`). It names neither screen, and it says "Sending" for an identify press too. It has never occurred on the real store (unmeasured beyond that).

**Outcome at risk.** The person is refused and does not know that the release is on Runs.

**Closes when.** The sentence says what was refused and names the screen that releases the record.

**Ruling, send claims.** Release is allowed for a mark-down claim too (key `md-<stamp>`), with a warning. Its confirm says that the price change is not confirmed yet and that a send could run over it. A readable claim is never released from here.
