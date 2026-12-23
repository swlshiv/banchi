## DEBT69 — the daily price read skips some runs, and no live price is pushed automatically

**What.** `scripts/price-refresh-daily.py` runs `pipeline_routes.do_prices_refresh` once a day (D104). It downloads the owner's own live listings, fetches the catalog export once per game, re-joins every open run and reads the sales history. That prices every copy held but not listed. `#/pricing` shows which listed items moved more than 10% since listing.
**What the morning read still misses.** Each case leaves the last good prices in place, and the note names the failed step.

- A run whose last join failed waits for its own retry. The refresh does not try it again (one fetch a day, D104).
- A run that holds several games is dropped when one game's catalog fetch fails. It joins against all its games' files or not at all.
- If the open runs cannot be read, nothing is joined that day.
- An unhinted Pokemon run is refused (D170), so it is not priced.
- The note shows only the first problem of a step, not every run that failed.

**Not this debt.** An automatic push of new live prices needs its own decision entry. It takes the shape of a free preflight that shows each change, then a confirm that is not a default. An unattended loop that moves live prices is the one thing here that can lose money unseen.

**Outcome at risk.** A run the morning read skips is priced from its last good join.
