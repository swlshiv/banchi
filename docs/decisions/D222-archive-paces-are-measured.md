# D222 — Archive sweep paces on measurement

**MEASURED AGAINST THE OWNER'S REAL STORE, 2026-09-19, WITH A WORKING USER-AGENT.** 914
SKUs, 4 ranges, 28,350 buckets written. Only 206 of 914 SKUs answered. The other 689 were
refused with HTTP 403. A retest by hand, minutes later, used the same working agent.
Product 652771 had answered HTTP 200 earlier in the same session. It now answered 403. So
did every other product tried. The host throttled the client partway through the burst.
Nothing about the request changed. Only the volume already sent did.

This is the NORMAL case for this press, not an exception. A throttle after roughly 800
requests is close to certain over a 3,656-request pass at the old pace. Resuming without
re-fetching (D224) is the difference between finishing and never
finishing.

### A 403 after success this pass is named for what it is

`pipeline/pricehistory.py:Blocked`'s message tells the operator to set
`BANCHI_TCG_USER_AGENT`. That is the right remedy for a 403 with no earlier success this
pass. It is the wrong remedy once this pass already read other SKUs with the same agent.
Every one of the 689 refused lines carried that message on 2026-09-19. Each one sent the
operator to fix something the run had already disproved.

`pipeline/pricearchive.py:classify_refusals` tells the two cases apart. By the time it sees
a refusal, `readings_for_rows` has folded `Blocked` to a plain string. So it matches the
whole text `pipeline/pricehistory.py:BLOCKED_MESSAGE`, the constant `fetch_json` raises with,
never its opening words, which a 500's text shares. Given evidence this pass
already read something successfully, it rewrites the message to `pipeline.pricearchive.THROTTLE_REWRITE`, a
throttle. It leaves the User-Agent alone. With no such evidence, the message stays exactly as
`Blocked` phrased it. There is no evidence yet that authorization is not the real problem.

A saved catalog list that lacks a set or a product, served because its refresh was refused,
carries that 403's text. It is not a throttle: it is not rewritten, counted or paced. A batch
that holds only such misses asked the price host nothing, so it is not a batch the host
answered nothing.

### The pace is measured, and never guessed

Guessing a request rate risks the same throttle again. It can also waste time going slower
than the host would tolerate. Neither serves the operator.
`pipeline/pricearchive.py:measured_pace` reads what THIS pass actually survived instead. It
counts how many requests, over how many seconds, before the first throttle signal arrived.
It doubles that observed interval (`THROTTLE_BACKOFF_FACTOR`). The rate just measured is
the rate that got this session blocked. It is not a rate proven safe.

That factor is argued, not proven optimal. This module has no way to learn the host's real
limit except by testing it. A constant typed with no real number behind it is exactly the
guessing this entry exists to replace.

### One backoff, then a clean stop

On the first throttle signal this pass, `cli/cmd_pricearchive.py:_sweep` rebuilds its
`Market` at the newly measured pace. It keeps going. If a later chunk is throttled
too, the press stops there. It does not hammer a host that has already refused it
twice at two paces. Every chunk already committed stays committed
(D224). The measured pace is saved to `throttle-pace.json`, beside the
market cache. The next press starts from real evidence, not the naive constant.

### What was measured, and what to expect from a re-run

This entry can state the shape of the fix. It cannot state a specific safe rate. That
number belongs to the host. Only a live run against it produces one.
`scripts/pricearchive-selftest.py` proves the arithmetic. `measured_pace`'s doubling and
`load_pace`/`save_pace`'s round trip are both covered. It also proves the message rewrite
fires only with real evidence of success, never before it. The owner's next
`archive sweep --write` will report the actual measured pace in its own output. That is the
number this entry deliberately does not invent.

### THREE LIVE RUNS NOW HOLD THAT NUMBER (amended 2026-09-20)

This is the measurement the section above declined to make up.

- **Run 1, 2026-09-19.** Throttled. 206 of 914 SKUs read at the naive 0.15s pace.
- **Run 2, 2026-09-20 05:37.** Throttled after 876 requests over 360.7s. This press backed
  off from 0.15s to 0.82s mid-pass, exactly as this entry designed. It was refused again
  on the very next chunk, at the new pace. It stopped cleanly, per "One backoff, then a
  clean stop" above. It saved `0.8234922189146416` to `throttle-pace.json`.
- **Run 3, 2026-09-20, after D231 widened the subjects.** 1,110 of 1,195 SKUs read.
  102,702 buckets written, over 4,000+ requests. **NOT THROTTLED ONCE.** It started at the
  0.82s pace run 2 had measured and saved.

**THE WRONG CONCLUSION TO WARN A FUTURE SESSION OFF, REACHED HERE FIRST AND WRONG.** Run 2
alone reads as a time-based lockout. It reads as: wait out some recovery interval, then
try again. That reading is false. There is no recovery interval. Run 3 ran within hours of
run 2, against the same host. It completed 4,000+ requests with zero throttles. Not
because time had passed. Because it never repeated run 2's mistake of starting at a pace
already proven too fast.

**THE FINDING TO WRITE DOWN: THE THROTTLE YIELDS TO PACE, NOT TO TIME.** A mid-pass
backoff does not rescue the pass that triggered it. Once the burst that gets a session
blocked has been counted, slowing down inside that same pass is too late. That is exactly
what run 2 observed. The backoff computed the right next pace. The very next chunk was
still refused. The requests already sent at the old pace were already counted against this
session. But the next pass, started fresh at the measured pace from its first request,
runs to completion. `save_pace`/`load_pace` carrying that measurement across presses is
not a nicety on top of the mechanism. It is the mechanism. The in-pass backoff's own job
is only to stop a pass that cannot be saved. The pace itself is what a resumed press
actually runs on.

**What a future session must not do.** Do not re-derive "wait N minutes before
re-running" from run 2 alone. Run 3 is the disproof, in this same entry. Do not read the
backoff's mid-pass failure as proof the mechanism does not work. It worked as designed. It
stopped a pass it could not rescue. The rescue is the next press.

### The delay has a ceiling, and comes down after a clean pass

`measured_pace` doubles an interval that already holds the last delay, so throttled nights
compound, and the sweep holds the refresh lock all the time it reads. Two bounds stop that.

- The saved delay is never more than `PACE_CEILING_SECONDS` (2.0s), over twice the 0.82s that
  run 3 proved. `measured_pace` and `load_pace` both hold it.
- A pass with no throttle that does not end 1, and that sent `PACE_EASE_AFTER_REQUESTS` (300)
  requests or more, saves the delay it started at times `PACE_EASE_FACTOR` (0.9), never below
  the default (`pipeline/pricearchive.py` `eased_pace`). The step is small because 0.15s is
  already known to be too fast. A pass with little or nothing to read changes nothing.

### What this does not touch

`pipeline/pricehistory.py:Blocked` and its message are unchanged. This entry only
classifies a string it already produces. It never edits the file that raises it.

No retry loop sleeps and re-tries the same request inside one attempt. This repo's own
shell guard already refuses that shape elsewhere, under `BANCHI_WAIT`. A wait that cannot
see its own outcome is not a mechanism. Stopping the pass is the mechanism instead. Letting
the operator re-run `archive sweep --write` is the other half.
D224 is what makes that re-run cheap.
