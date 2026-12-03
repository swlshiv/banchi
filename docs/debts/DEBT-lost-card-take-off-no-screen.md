## DEBT-lost-card-take-off-no-screen — a card retired as lost has no screen that takes it off TCGplayer

**What.** A card retired as `lost` cannot be taken off TCGplayer from the app. Its phantom listing is lowered only by a session that writes its own send.

**Harm.** The take-off press refuses every card not retired for the master set, so a lost duplicate keeps its live copies until a session finds it. One session lowered eight lost duplicates this way. The app offers no undo for a take-off, so a wrong take-off has no route back in the app.

**Where.** `server/send_routes.py`'s `_master_card` refuses any card whose retire reason is not `master_set`, with `not_master_set`. `do_master_take_off` (`POST /inventory/<box>/<index>/take-off`) answers through it. The session's send mirrors `server/tcg_import.py`'s `push_to_staged` with `listing=True` and a `take_off` mapping of the exact excess, then `move_to_live`. No file in the tree holds that script.

**Decision.** D100's phantom amendment, owner ruling "a phantom is cleared by a session, not by a screen", says no screen control is built for phantoms. CLAUDE.md's hard rule "A route is not a feature" says nothing is built until a screen reaches it. Both put a lost-card screen outside the build. Whether the owner still wants that for lost cards is open.

**Fix, when taken.** The owner picks one. Either a screen takes lost cards off with a receipt, or D100 stands and the session send becomes a tracked tool with the same receipt. Either way, a take-off gets a way back.

**Measured.** Eight lost duplicates were lowered by the session send in one run. How many phantoms the store holds is unmeasured.
