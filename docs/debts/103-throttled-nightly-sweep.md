## DEBT103 — A nightly sweep that stops still ends the job with exit 0

**What.** The daily price job runs `archive sweep --write` after its refresh (D224). A sweep that ends 1 (the text at the head of `cli/cmd_pricearchive.py` says when) keeps every bucket it wrote (D222) and records a failed `archive` step. The job still ends 0, by the owner's default. `#/pricing` draws a step's sentence only when the whole refresh failed, so on the screen a stopped night looks like a finished one.

**Outcome at risk.** The archive stops growing on nights when the host throttles, and nobody sees it until they read the job log.

**Closes when.** `#/pricing` shows the archive step's sentence when it stopped early, or the owner rules that the log is enough.

**Two known limits.** A pass whose host answers a plain 500, even to most requests, ends ok unless a batch of three products or more is refused whole (`pipeline/net.py` `PAUSE_AFTER_FAILURES`). The day's sweep is then spent, and the saved delay can come down. A failed refresh repeats all four refresh steps at every start of the job and skips the sweep until the refresh succeeds.
