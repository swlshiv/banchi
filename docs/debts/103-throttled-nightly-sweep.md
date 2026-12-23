## DEBT103 — A nightly sweep that stops still ends the job with exit 0

**What.** The daily price job runs `archive sweep --write` after its refresh (D224). A second throttle, a host that refused from the first sku or a host that answered a whole batch nothing stops the sweep. A batch with no lost call stops it only as the third such batch in a row (`pipeline/pricearchive.py` `REFUSED_BATCHES_TO_STOP`), and fails the pass at once. A call that got no answer also fails the pass (`pipeline/pricehistory.py` `LOST_CALL_MESSAGES`), a catalog lookup for a sold SKU included unless a saved catalog list answers instead or a card or other store row identifies the SKU. Each keeps every bucket it wrote (D222) and records a failed `archive` step. The job still ends 0, by the owner's default. `#/pricing` draws a step's sentence only when the whole refresh failed, so on the screen a stopped night looks like a finished one.

**Outcome at risk.** The archive stops growing on nights when the host throttles, and nobody sees it until they read the job log.

**Closes when.** `#/pricing` shows the archive step's sentence when it stopped early, or the owner rules that the log is enough.

**Two known limits.** A pass whose host answers a plain 500, even to most requests, ends ok unless a batch of three products or more is refused whole (`pipeline/net.py` `PAUSE_AFTER_FAILURES`). The day's sweep is then spent, and the saved delay can come down. A failed refresh repeats all four refresh steps at every start of the job and skips the sweep until the refresh succeeds.
