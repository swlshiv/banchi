"""`banchi archive` — the price-history archive: sweep the live endpoint into it, or look
at what it holds (D219, D224, D231,
D222).

WHY THIS COMMAND EXISTS. `pipeline/pricehistory.py`'s history endpoint has a hard ceiling of
357 days; everything older is already gone, and everything not captured from here ages out on
the same schedule. `sweep` is the one press that reads it and keeps a copy this store owns
past that ceiling. Modelled on `banchi readings adopt` (`cli/cmd_readings.py`).

THIS PRESS TALKS AS IT WORKS, NEVER ONLY AT THE END. Measured 2026-09-19 against the owner's
real store: 914 SKUs over 4 ranges printed nothing for over ten minutes and then the whole
report at once — silence and a hang look identical from outside. `_sweep` says the subject
count and the range list before it does anything, then reports one line per commit as the
pass goes.

`sweep` PREVIEWS BY DEFAULT. `_preview` below reads only the archive and the subject list:
how many SKUs, how many already carry a bucket, how many are fresh enough that a `--write`
pass would not re-read them. That is the shape every other free, re-runnable press in this
repo shares (`reprice list`, `prices adopt`, `reconcile --live`), and it is honest about
what it can say for nothing: what the archive already holds, never a live figure it did not
pay to fetch. Building the SUBJECT LIST no longer costs literally nothing: resolving a
sealed order-ledger SKU's own Set Name needs `Market.category_id`/`.groups`
(`pipeline.pricearchive.rows_from_store`'s widened subject set, the gap D231 named and this closes). Both are cached, whole-CATEGORY reads — at most one
request per distinct Product Line this ledger has ever sold, never per SKU, and zero once
the mirror's category/group lists are warm on disk. A store with no sealed sales, or one
whose mirror lists are already cached, still previews for nothing; the first preview after
a genuinely new sealed sale is the one exception, and it is cheap.

`--write` COMMITS AS IT GOES, IN CHUNKS OF `pipeline.pricearchive.CHUNK_SKUS`, RATHER THAN
ONCE AT THE END. Measured the same day: `archive show` read 0 buckets while a sweep was an
hour into running, because the store was never written to until the whole walk finished. One
Ctrl-C or one dropped connection lost every read that hour — and the source this archive
exists to outlast ages out for good, so a lost read can be unrecoverable at any later date.
Each chunk's buckets and running accounting land in their own `Store.write()` transaction
(D88: many small transactions, not one enormous one), so an interrupt loses at most one
chunk's reads.

A RESUMED SWEEP DOES NOT RE-READ WHAT IT ALREADY HOLDS FROM A RECENT PASS.
`pipeline.pricearchive.freshness_index` and `split_by_freshness` check the archive itself —
not a second, ephemeral cache — before asking the market for anything, using
`pipeline.pricearchive.RESUME_TTL_SECONDS` (six days, D224) as
"recently read enough to trust", NEVER `pipeline.pricehistory.HISTORY_TTL_SECONDS` (one
hour) — that number is right for the live `#/pricing` screen's single-SKU read and wrong
for this walk. `rank_by_revenue` makes this pass read the same few hundred names first,
every time; a one-hour window sent every later pass back to re-read exactly those names
and never advance, measured against the owner's real store.

THE SUBJECT ORDER IS SOLD VALUE FIRST, NOT WHATEVER `cards.select` RETURNED
(`pipeline.pricearchive.rows_from_store`/`rank_by_revenue`, D231).
Measured 2026-09-19: an unranked pass answered for 206 of 914 SKUs before the host throttled
it, and only 37 of those 206 were SKUs the owner had ever actually sold. A pass that gets cut
off should have spent its requests on what earns.

THE HOST THROTTLES THIS SESSION, AND THAT IS THE NORMAL CASE, NOT AN EXCEPTION
(D222). Measured 2026-09-19 with a working `BANCHI_TCG_USER_AGENT`: the
same product answered HTTP 200 minutes into a run and HTTP 403 later in the same session,
with nothing about the request different but the volume already sent. `_sweep` paces itself
on a measured interval (`pipeline.pricearchive.measured_pace`, persisted by `load_pace` /
`save_pace` under `market_cache_dir()`) rather than a guessed number, backs off once if the
host cuts it off after this pass has already read something successfully, and stops the pass
cleanly — never hammering a host that will just refuse the rest — if backing off does not
clear it. `pipeline.pricearchive.classify_refusals` rewrites a throttle's own refusal message
so it stops pointing the operator at `BANCHI_TCG_USER_AGENT`, which this pass has already
proven is not the problem.

`show` IS READ-ONLY: how many buckets the archive holds, which ranges were last swept and
when, and (with `--sku`) one SKU's own buckets across every range it has been read in.

THE DAILY PRICE JOB CALLS `run` TOO, on the owner's word ("nightly, on the Mac").
`scripts/price-refresh-daily.py` runs `sweep --write` in its own process after a good refresh,
with its log as `say`, once per US Central day. It notes this command's exit 1 as a failed
`archive` step, and itself ends 0. No launch agent of this command's own exists (D224).

WHEN A `--write` PASS ENDS 1. The rule is written here only: the job and the records point here.
Every bucket already written stays. The pass ends 1 in three cases.
- The store could not be read or written.
- The pass stopped early. It stops at an HTTP 403 in a batch when no batch so far, that one
  included, read a SKU whole or read a bucket. It stops at an HTTP 403 after its one back-off, at a
  failed batch that holds a lost call, and at the third failed batch in a row
  (`pipeline.pricearchive.REFUSED_BATCHES_TO_STOP`).
- The pass reached its end, but a call was lost or a batch failed on the way. A lost catalog lookup
  for a sold SKU counts, also when no SKU is left to read. So does a saved set list that lacks the
  set of a sold SKU, when the call for a new list was lost. D231 names the lookups that do not count.

A 403 on the catalog lookup that names a sold SKU, before the first batch, does not stop the pass
and does not make it end 1. In a batch, a 403 counts the same from the price-history service and
from the catalog lookup for a card's product.

A LOST CALL is one the network layer gives up on: it got no answer, or an HTTP status that a second
ask can change (`pipeline.pricehistory.LOST_CALL_MESSAGES`).
A FAILED BATCH gave no bucket and met no HTTP 403, and every SKU in it was refused, none of them for
the card's own identification. It also holds a lost call, or at least
`pipeline.net.PAUSE_AFTER_FAILURES` products (a SKU with no known product counts as one).

Every other pass ends 0. One throttle only slows it. A smaller batch refused whole, with no lost
call, is not the host's fault. A pass that found no sale, had nothing left to read, or had no SKU is
a good pass.
"""

from __future__ import annotations

import functools
import sqlite3
import time
from collections import Counter
from typing import Dict, List

from pipeline import net
from pipeline import pricearchive as archive_walk
from pipeline import pricehistory
from store import files
from store.pricearchive import Source
from store.session import Store

from cli import archive_review
from cli import resolve as run_resolve


_ENDS_FAILED = (
    "the price service failed some calls, so this pass ends as failed. The next run asks again."
)


def market_cache_dir():
    """Where a sweep's fetches are cached, per checkout (D43) — the same directory
    `server/pipeline_routes.py:market_cache_dir` names, so a sweep run from the CLI is warm
    against a fetch the server already made this hour, and vice versa."""
    return files.inventory_dir() / ".market-cache"


def _pace_file():
    """Where a throttle's own measurement lives (`pipeline.pricearchive.save_pace`/
    `load_pace`) — beside the market cache rather than inside it, so `Market`'s own
    `_cache_path` glob over that directory never has to know this file is not one of its
    payloads."""
    return market_cache_dir() / "throttle-pace.json"


def _user_agent() -> str:
    """The same escape hatch `server/pipeline_routes.py:_history_user_agent` reads
    (`pipeline/pricehistory.py:AGENT_ENV`), spelled here rather than imported from `server/`
    — `server/` sits above `cli/` in this repo's layering and this command has to run with no
    server in sight, exactly `cli/cmd_readings.py`'s own reason for living beside
    `pipeline/readings.py` rather than importing `server/pipeline_routes.py`.
    """
    import envfile
    from server import tcg_export

    return (envfile.get_live(tcg_export.AGENT_ENV) or "").strip() or pricehistory.USER_AGENT


def _format_window(seconds: int) -> str:
    """`seconds` as the largest whole unit that divides it evenly, days first — so the
    resume window (D224, days) and
    `pipeline/pricehistory.py:HISTORY_TTL_SECONDS` (minutes) each print in the unit a
    person actually reads them in, rather than one shared `// 60` that turns six days into
    a four-figure minute count nobody would recognize as "six days"."""
    if seconds <= 0:
        return "0 minute(s)"
    if seconds % 86400 == 0:
        return f"{seconds // 86400} day(s)"
    if seconds % 3600 == 0:
        return f"{seconds // 3600} hour(s)"
    return f"{seconds // 60} minute(s)"


# What a store that cannot be read or written raises: the store's own refusals, and sqlite's. A
# file that is no database raises at the open, a damaged page at whichever later read meets it.
_STORE_FAULTS = (files.StoreError, sqlite3.Error, OSError)


def _say_store_fault(exc: Exception, say) -> int:
    say(f"the store could not be read or written: {exc}")
    return 1


def _ends_on_store_fault(press):
    """A press that meets a store fault says so in one line and ends 1."""

    @functools.wraps(press)
    def guarded(args, say) -> int:
        try:
            return press(args, say)
        except _STORE_FAULTS as exc:
            return _say_store_fault(exc, say)

    return guarded


def _read_store(say):
    """One snapshot of the store, or None once it has said why there is none."""
    try:
        return Store().read()
    except (*_STORE_FAULTS, ValueError, TypeError) as exc:
        _say_store_fault(exc, say)
        return None


def _preview(rows: Dict[str, dict], ranges, current, say) -> int:
    """No network call. Names the subjects, the ranges, and what the archive (`current`)
    already holds for them — the shape every other free press in this repo previews with."""
    index = archive_walk.freshness_index(current.entries.values())
    now = int(time.time())
    ttl = archive_walk.RESUME_TTL_SECONDS
    needed, fresh_skus = archive_walk.split_by_freshness(rows, index, ranges, now, ttl)
    covered = sum(1 for sku in rows if sku in index)

    say("")
    say(f"{len(current.entries)} bucket(s) already archived, over "
        f"{len(current.sources_payload())} range(s) last swept")
    say(f"{covered} of {len(rows)} sku(s) already carry at least one bucket, of any age")
    say(f"{len(fresh_skus)} sku(s) read within the last {_format_window(ttl)} — a --write "
        f"pass would not re-read them")
    say(f"{len(needed)} sku(s) would be read fresh, up to {len(needed) * len(ranges)} "
        f"request(s), highest-sold-value first")
    say("")
    say("DRY RUN — no network call was made. This preview reads only the archive and the "
        "store. Re-run with --write to sweep.")
    return 0


@_ends_on_store_fault
def _sweep(args, say) -> int:
    # One read of the store serves the whole pass up to the review queue: every write below opens
    # its own transaction.
    snapshot = _read_store(say)
    if snapshot is None:
        return 1
    # Built before the subject list, not only before a `--write` pass — resolving a sealed
    # SKU's own SET NAME (D231) needs
    # `Market.category_id`/`.groups`,
    # which `rows_from_store` cannot do for itself without one. Both are cached, whole-
    # category reads (one request per PRODUCT LINE this ledger has ever sold, not per SKU),
    # so a store with no sealed sales pays nothing here and a preview costs at most a
    # handful of cheap, cached requests rather than the 357-day history walk this whole
    # command exists to pace.
    pace_file = _pace_file()
    starting_delay = archive_walk.load_pace(pace_file)
    market = pricehistory.Market(
        cache_dir=market_cache_dir(), user_agent=_user_agent(), courtesy_delay=starting_delay,
    )

    ledger_refusals: Dict[str, str] = {}
    fallback_rows: Dict[str, dict] = {}
    fallback_refusals: Dict[str, str] = {}
    # Read once: the catalog tail, `resolve_by_sku` and every chunk's `sweep` share it.
    export_index = archive_walk.merged_export_rows_by_sku(snapshot)
    rows = archive_walk.rows_from_store(
        snapshot, market=market, refusals=ledger_refusals, fallback_rows=fallback_rows,
        fallback_refusals=fallback_refusals, include_catalog=True, export_rows=export_index,
    )
    current = snapshot.archive
    ranges = pricehistory.RANGES
    if ledger_refusals:
        say(f"{len(ledger_refusals)} order-ledger sku(s) could not be resolved to a "
            "subject and are skipped this pass:")
        for line in archive_walk.format_refusals(ledger_refusals):
            say(f"  {line}")
        say("")

    # A catalog lookup that got no answer skipped a sold SKU: an outage, whatever else is read.
    outage = any(map(pricehistory.lost_call, ledger_refusals.values()))  # the pass ends failed

    if not rows:
        say("no card, order-ledger line or Riftbound catalog SKU in this store resolved to "
            "a subject — nothing to sweep")
        if outage and args.write:
            say(_ENDS_FAILED)
            return 1
        return 0

    say(f"{len(rows)} sku(s) subject to this pass, over {len(ranges)} range(s) "
        f"({', '.join(ranges)}) — sold value first, then the stalest catalog SKUs")
    say(f"up to {len(rows) * len(ranges)} request(s) if none of it is already archived "
        "(the catalog share is capped per pass)")

    if not args.write:
        return _preview(rows, ranges, current, say)

    attempts_path = archive_walk.attempts_file()
    attempts = archive_walk.load_attempts(attempts_path)

    # RESOLVED BY THE SKU, NEVER BY THE CARD'S OWN READ FIELDS FIRST
    # (D254). Read once, at the top, so every chunk's own `sweep()` call sees the same archive
    # and the same export cache rather than each chunk re-deriving `export_rows` off disk.
    _resolved, verified, tiers = archive_walk.resolve_by_sku(rows, current, export_index)
    tier_counts: Dict[str, int] = {}
    for tier in tiers.values():
        tier_counts[tier] = tier_counts.get(tier, 0) + 1
    say(
        f"resolved by: {tier_counts.get(archive_walk.TIER_ARCHIVE, 0)} already-verified "
        f"(archive), {tier_counts.get(archive_walk.TIER_EXPORT, 0)} from the store's own "
        f"cached export, {tier_counts.get(archive_walk.TIER_CARD, 0)} falling back to the "
        "card's own stored fields"
    )

    index = archive_walk.freshness_index(current.entries.values())
    now = int(time.time())
    ttl = archive_walk.RESUME_TTL_SECONDS
    needed, fresh_skus = archive_walk.split_by_freshness(rows, index, ranges, now, ttl)

    say("")
    if fresh_skus:
        say(f"{len(fresh_skus)} sku(s) already read within the last {_format_window(ttl)} "
            "— not re-read this pass")
    if not needed:
        say("nothing left to read — every subject is already fresh")
        if outage:
            say(_ENDS_FAILED)
        return 1 if outage else 0

    chunks = archive_walk.chunk_rows(needed, archive_walk.CHUNK_SKUS)
    say(f"{len(needed)} sku(s) left to read, in {len(chunks)} batch(es) of up to "
        f"{archive_walk.CHUNK_SKUS}")
    say("")

    totals = {r: {"answered": len(fresh_skus), "refused": 0} for r in ranges}
    all_refusals: Dict[str, str] = {}
    all_resolved_via_ledger: List[str] = []
    total_buckets = 0
    done = 0
    answered_so_far = 0
    requests_baseline = 0
    backed_off_already = False
    pass_start = time.monotonic()  # asleep is not elapsed: a Mac that slept mid-pass must not inflate the pace
    stopped_early = False
    throttled = False  # the host answered 403
    refused_in_a_row = 0  # whole batches the host answered nothing

    for i, chunk in enumerate(chunks, start=1):
        buckets, sources, refusals, resolved_via_ledger = archive_walk.sweep(
            chunk, market, ranges=ranges, fallback_rows=fallback_rows,
            archive=current, export_rows=export_index, fallback_refusals=fallback_refusals,
        )
        all_resolved_via_ledger.extend(resolved_via_ledger)
        # ONE SIGNAL, USED TWICE — whether to rewrite a 403's message and whether to treat
        # it as a throttle worth backing off for. Computed from THIS chunk's own answered
        # count too, not only earlier chunks', so a chunk that itself answers some SKUs
        # before getting others blocked is not told two different stories about the same
        # pass.
        this_chunk_answered = len(chunk) - len(refusals)
        # A SKU read in part is refused too, so a bucket, of this batch or an earlier one, is its
        # own proof the host answered.
        had_signal = answered_so_far > 0 or this_chunk_answered > 0 or total_buckets + len(buckets) > 0
        refusals, blocked_count = archive_walk.classify_refusals(
            refusals, had_earlier_success=had_signal
        )
        # AN OUTAGE IS NOT A NIGHT WITH NO SALE. One lost call fails the pass. A batch is the
        # host's own failure when the network refused all of it and either a call was lost or it
        # held as many products as make a degraded host (`net.PAUSE_AFTER_FAILURES`). One product
        # that keeps answering 500 is neither, however few SKUs its batch holds.
        lost = {sku for sku, why in refusals.items() if pricehistory.lost_call(why)}
        host_down = (
            not blocked_count and not buckets and len(refusals) == len(chunk)
            and not any(map(archive_review.is_identification_refusal, refusals.values()))
            # A batch of saved-list misses only never asked the price host for anything.
            and not all(pricehistory.STALE_LIST_PHRASE in why for why in refusals.values())
            and (lost or len({verified.get(sku, sku) for sku in chunk}) >= net.PAUSE_AFTER_FAILURES)
        )
        outage = outage or bool(lost) or host_down
        refused_in_a_row = refused_in_a_row + 1 if host_down else 0
        # Every SKU sent to the market is stamped, for the catalog tail's order (`rows_from_store`).
        # One whose call was lost, or whose batch the host answered nothing, is stamped as owed
        # instead, so the next start asks for it. A chunk a throttle stop never reaches is left
        # alone.
        owed = chunk if host_down else lost
        asked_at = int(time.time())
        attempts.update({sku: archive_walk.OWED if sku in owed else asked_at for sku in chunk})
        archive_walk.save_attempts(attempts_path, attempts)
        throttled = throttled or blocked_count > 0
        for source in sources:
            totals[source.range]["answered"] += source.answered
            totals[source.range]["refused"] += source.refused
        all_refusals.update(refusals)
        total_buckets += len(buckets)
        done += len(chunk)
        answered_so_far += this_chunk_answered

        commit_sources = [
            Source(range=r, at=int(time.time()), requested=len(rows),
                   answered=t["answered"], refused=t["refused"])
            for r, t in totals.items()
        ]
        with Store().write() as writable:
            writable.archive.upsert(buckets)
            writable.archive.record_pass(commit_sources)

        say(f"  [{i}/{len(chunks)}] {len(chunk)} sku(s) read -> {len(buckets)} bucket(s), "
            f"{len(refusals)} refused  ({done}/{len(needed)} done)")

        if host_down and (lost or refused_in_a_row >= archive_walk.REFUSED_BATCHES_TO_STOP):
            say("")
            say("the price service answered nothing in this batch — stopping this pass here. "
                "Every bucket committed above is safe, and the next run asks again.")
            stopped_early = True
            break

        if blocked_count and not had_signal:
            # A 403 with no answer yet this pass is not a throttle `classify_refusals` can call
            # one, so there is no pace to measure. Asking the next chunk would meet the same wall.
            say("")
            say(f"the host refused from the first sku ({blocked_count} answered HTTP 403, none "
                "answered) — stopping this pass here. No bucket was written. Check "
                "BANCHI_TCG_USER_AGENT, then re-run `archive sweep --write`.")
            stopped_early = True
            break

        if blocked_count and had_signal:
            elapsed = time.monotonic() - pass_start
            requests_made = requests_baseline + market.requests
            new_delay = archive_walk.measured_pace(requests_made, elapsed)
            say("")
            say(f"the host throttled this session: {blocked_count} sku(s) answered HTTP "
                f"403 after {requests_made} request(s) over {elapsed:.0f}s this pass")
            archive_walk.save_pace(
                pace_file, new_delay, requests_made=requests_made,
                elapsed_seconds=elapsed, at=int(time.time()),
            )
            if backed_off_already:
                say(f"still throttled at {new_delay:.2f}s between requests — stopping this "
                    "pass here.")
                say("every bucket committed above is safe. Re-run `archive sweep --write` "
                    "later to resume; it skips each SKU that has a recent bucket in every range.")
                stopped_early = True
                break
            say(f"pacing to {new_delay:.2f}s between requests (was "
                f"{starting_delay:.2f}s) and continuing")
            requests_baseline = requests_made
            market = pricehistory.Market(
                cache_dir=market_cache_dir(), user_agent=_user_agent(),
                courtesy_delay=new_delay,
            )
            backed_off_already = True

    say("")
    say(f"{total_buckets} bucket(s) read this pass, over {len(ranges)} range(s)")
    for r in ranges:
        t = totals[r]
        say(f"  {r:<10} {t['answered']}/{len(rows)} sku(s) answered, {t['refused']} refused")

    if all_resolved_via_ledger:
        say("")
        say(f"{len(all_resolved_via_ledger)} sku(s) resolved via the ledger's own row "
            "after the card row could not:")
        for sku in sorted(all_resolved_via_ledger):
            say(f"  {sku}")

    say("")
    if all_refusals:
        say(f"{len(all_refusals)} sku(s) asked for and never answered:")
        for line in archive_walk.format_refusals(all_refusals):
            say(f"  {line}")
    elif not outage:
        say("every sku asked for came back with an answer or a known reason it could not")

    # A REFUSAL THAT NAMES THE CARD'S OWN IDENTIFICATION, NEVER ONE ABOUT THE NETWORK, GOES
    # TO THE REVIEW QUEUE WITH ITS PHOTO (`cli/archive_review.py`, this task's own rule off
    # `CLAUDE.md`: "ambiguity goes to the review queue with its photo"). `archive_review.apply`
    # refreshes a card already waiting for this reason, never re-asks an answered one (D167), and
    # leaves one that waits for another reason or in Parked as it is.
    id_refusals = {
        sku: message
        for sku, message in all_refusals.items()
        if archive_review.is_identification_refusal(message)
    }
    if id_refusals:
        inventory = Store().read().inventory
        matches = archive_review.cards_for_refusals(inventory, rows, id_refusals)
        boxes = {match.card.box for match in matches}
        views = run_resolve.box_views(inventory, boxes=boxes)
        build = archive_review.queue_entries(matches, views)
        entries = build.entries
        if entries:
            tally: Counter = Counter()
            with Store().write() as writable:
                archive_review.apply(writable.review, entries, writable.parked, tally)
            say("")
            say(
                f"review queue     {tally['new']} new, {tally['refreshed']} refreshed, "
                f"{tally['other_reason']} left for another reason, {tally['answered']} answered "
                f"already, {tally['parked']} left in Parked"
            )
            say("                   a new card goes in with its photograph, identification unresolved")
        # CLAUDE.md's own hard rule, "never drop a card without saying so" (review round,
        # HIGH finding, 2026-09-24, widened lane 7). A bound card matched this sweep's own
        # refusal but could not be queued — no recorded reading, or no photograph on record
        # (`archive_review.QueueBuild.unavailable`) — named BY POSITION in this press's own
        # output, never folded into a bare count and never left for a reader to notice is
        # missing.
        if build.unavailable:
            say("")
            say(
                f"unavailable      {len(build.unavailable)} card(s) matched this sweep's "
                f"own refusal but could not be queued:"
            )
            for skipped in build.unavailable:
                say(f"                   {skipped.position}  {skipped.reason}")

    say("")
    say(f"written          {total_buckets} bucket(s) folded in across up to {len(chunks)} "
        "commit(s), never deleting one this pass did not mention")
    if outage and not stopped_early:
        say(_ENDS_FAILED)
    if total_buckets == 0 and not stopped_early and not all_refusals and not outage:
        say("every sku asked for was answered with no sale, so the pass wrote nothing")

    # THE SAVED DELAY COMES DOWN ONLY ON A CLEAN PASS (`eased_pace`). Unthrottled, `market` is
    # the one this pass started with, so its count is the whole pass's.
    if not throttled and not outage:
        eased = archive_walk.eased_pace(starting_delay, market.requests)
        if eased < starting_delay:
            archive_walk.save_pace(
                pace_file, eased, requests_made=market.requests,
                elapsed_seconds=time.monotonic() - pass_start, at=int(time.time()),
            )
            say(f"no throttle in {market.requests} request(s): the next run waits {eased:.2f}s "
                f"between requests (was {starting_delay:.2f}s)")
    return 1 if stopped_early or outage else 0


@_ends_on_store_fault
def _show(args, say) -> int:
    snapshot = _read_store(say)
    if snapshot is None:
        return 1

    current = snapshot.archive
    entries = dict(current.entries)
    sources = current.sources_payload()
    say(f"{len(entries)} bucket(s) archived, over {len(sources)} range(s) last swept")
    for source in sources:
        say(f"  {source['range']:<10} {source['answered']}/{source['requested']} sku(s) "
            f"answered  at {source['at']}")

    sku = getattr(args, "sku", None)
    if sku:
        say("")
        found = current.for_sku(sku)
        if not found:
            say(f"{sku}: no bucket archived")
            return 0
        say(f"{sku}: {len(found)} bucket(s)")
        for bucket in found:
            say(f"  {bucket.range:<10} {bucket.start}  market {bucket.market}  "
                f"qty {bucket.quantity}  width {bucket.width_days}d")
    return 0


def run(args, say) -> int:
    if args.archive_command == "sweep":
        return _sweep(args, say)
    return _show(args, say)
