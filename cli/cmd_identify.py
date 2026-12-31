"""`banchi identify <capture-dir>` — the only command that costs money.

Because it costs money, everything that can be checked for free is checked first and
printed before a single byte is submitted: card count, payload size, batch chunks, estimated
cost, prompt fingerprint, and how many answers the cache already owns. `--dry-run` does all
of it and stops — so a mistyped directory, a malformed sidecar, and an unreadable photo all
surface for nothing.

RESUME BEATS RESUBMIT. Batch results stay retrievable for 29 days, so a run whose script
died mid-poll already owns its answers. Re-running reattaches by default; `--force-resubmit`
pays again on purpose, which is what you want after a prompt change and never otherwise.

RETRY, THEN CROP RETRY. A card that errored, expired, was cancelled, ran out of tokens or came
back malformed is re-sent within `--retry-budget` (default 1). A card that ran out of tokens is
re-sent once with a larger cap (`prompt.RETRY_MAX_TOKENS`), never the same request; a second cap stop is final at any budget. A card that came back `low` confidence or
malformed is re-sent WITH CROPS: the card found in the frame, deskewed, plus enlarged title
and number bands. A `025` rendered 40px wide is a coin flip; the same digits at 600px are
not. If the card cannot be found in the frame there is no crop retry at all — cropping blind
produces a miss indistinguishable from a bad read — and the failure is named in the report so
a systematic rig problem reads as a pattern rather than as scattered bad luck.

HASH, THEN CACHE, THEN PREPARE — in that order, since 2026-09-12. The cache is keyed by the
photograph's sha256, which is a property of the bytes on disk, so consulting it needs no
decode at all. Every photograph is hashed (0.687 ms), the store is asked what it already
owns, and only what is left is cropped and downscaled (114.96 ms). Both figures measured on
this machine over box 4's own 678 JPEGs at the operator's flags. One dry-run leg of that
directory went from 79 s to 26 s and submitted the same 214 cards.

NOTHING IS EVER SKIPPED. Every photograph in the directory comes out of this command as an
identification, a cache hit, or a named failure. That is v1 bug #5 stated as a property —
and `Item.stage` is what keeps it true through the reorder above, because `prepared is None`
used to mean "unreadable" and now also means "the store already answered this one". See the
STAGE_* constants.
"""

from __future__ import annotations

import contextlib
import hashlib
import json
import os
import signal
import sys
from dataclasses import dataclass, field, replace
from decimal import ROUND_CEILING, Decimal
from pathlib import Path
from typing import Dict, List, Optional, Sequence

import geometry
from cli import cmd_session, runs
from identify import batch, cost, images, match, printread, prompt, sidecar
from identify.matchconst import UNREAD_EMPTY_SLOT
from pipeline import games
from pipeline import join
from pipeline import selection as selection_mod
from store import cache as cache_mod
from store import files as store_files
from store import master
from store import photos
from store import submissions
from store.session import Store

# THE RATES MOVED TO `identify/cost.py` ON 2026-09-11, and nothing about them changed. They
# went because `server/pipeline_routes.py` needed them to report what a finished run cost and
# could not import this module for them: its own rule is stdlib-only at module scope, and this
# file reaches geometry, PIL and sqlite. `identify/cost.py` is dependency-free and is now the
# only place in this repo that multiplies a token count by a rate.
#
# An ESTIMATE, printed before you spend: it exists so that a mistyped directory of 40,000
# photos is visibly a different number from a box of 400. Not an invoice, and nothing
# reconciles against it. That is what the three constants below are for — the rates above it
# are what the run is BILLED at, which is a different number and is recorded rather than
# guessed.
PIXELS_PER_TOKEN = Decimal("750")
# MEASURED, NOT ASSUMED, as of 2026-08-23. This read 500 and was wrong by about half: box 2's
# 544-card run billed 1,315,698 input tokens — 2,419 per card — against roughly 1,416 of image
# at that configuration, leaving ~1,000 tokens of system and user turn. The estimate came in at
# $0.62 against an actual $0.71, 15% low.
#
# The docstring above is right that this is an estimate and not an invoice, and nothing
# reconciles against it. But it is the number somebody reads while deciding whether to spend,
# so a bias that runs consistently in the cheap direction is the wrong bias to leave in place.
# One real run is better evidence than the round number that was here.
#
# It is Pokemon's turn that was measured. `misc` and the code-card profile carry different
# prompts and are not separately measured; per-profile overhead is the refinement to reach for
# if a run of those ever misses by enough to matter.
SYSTEM_TOKENS = 1000
OUTPUT_TOKENS = 60

# What triggers which kind of retry (v2 §4.4, §4.5).
PLAIN_RETRY_STATUSES = ("errored", "expired", "canceled", "absent", batch.MAX_TOKENS_STOP)
CROP_RETRY_STATUSES = ("malformed",)
WEAK_CONFIDENCE = "low"

DETECTED = "found"
NOT_DETECTED = "not_found"
NOT_ATTEMPTED = "not_attempted"
# A card was found and the box was not fit to cut to — `images.crop_refusal` said so. A
# THIRD state rather than `NOT_DETECTED`, because the two ask for different things: not_found
# is a photograph to look at, unfit is a detector that answered confidently and wrongly.
UNFIT_CROP = "unfit_crop"

# How many of the guard's refusals the preflight prints in full before it summarises. Enough
# to see the pattern — one bad frame reads as a card that moved, five in a row reads as the
# rig — and few enough that a box where the guard fires on everything cannot bury the
# figures above it.
UNFIT_CROPS_SHOWN = 5

# The refusal code for a card whose sidecar names a game outside the registry. Its
# siblings — `unwritten_prompt`, `unknown_strategy` — live in `identify/batch.py`, where
# the transport answers them; this one is the command's own, because the transport never
# sees a game, only a strategy, and a card with no registry entry has not even that.
UNKNOWN_GAME = "unknown_game"

# ------------------------------------------------------------------- the preflight stage
#
# WHERE A PHOTOGRAPH STOPPED BEFORE ANY MONEY WAS SPENT, and the sentinel that made the
# hash-first reorder safe. Read the reorder first, at the top of `run`.
#
# Until 2026-09-12 this command prepared EVERY photograph and then consulted the cache, so
# `prepared is None` carried two meanings at once that could not come apart: "this
# photograph could not be read" AND "there are no bytes to send for this card". Five loops
# tested it — the cache consult, the prompt refusal, the `to_send` filter, the `unreadable`
# roster, and the retry rounds — and a sixth site wrote `item.prepared.sha256` into the run
# payload.
#
# Hashing before preparing breaks that equivalence: a CACHE HIT is never prepared, so
# `prepared is None` would be true of it too, and every one of those six sites would then
# answer for the cards it exists to process — the `unreadable` roster in particular would
# name 464 healthy cards on the operator's own last press. That is the one failure mode
# `CLAUDE.md` forbids outright ("Never silently drop a card"), so the reorder does not ship
# with the old test reordered. It ships with this field.
#
# ONE FIELD, THREE CLAUSES RETIRED. The old send filter read
# `not i.cached and i.prepared is not None and i.status == "pending"` — not cached, readable,
# not refused. Those are the three ways out of the preflight and they are now three values
# of one field, which is why this is a simplification rather than a new concept.
#
# WHY NOT `Item.status`: that field is the MODEL's answer, or the transport's refusal to ask
# for one (`succeeded`, `errored`, `expired`, `malformed`, `unwritten_prompt`,
# `unknown_game`). It is written into `identifications.json` and read downstream. This field
# is this command's own account of how far a photograph got before a byte was submitted.
# They answer different questions, and nothing on the wire moves because of this one.
STAGE_PENDING = "pending"  # undecided; once the preflight is over, this IS the send list
STAGE_CACHED = "cached"  # the store already owns this answer — never prepared, never sent
STAGE_UNREADABLE = "unreadable"  # the bytes would not hash, or would not decode
STAGE_HELD = "held"  # a cleared answer that will not parse: in review, not sent, not adopted
STAGE_EMPTY = "empty_slot"  # the photograph shows an empty slot: not sent on any engine, queued with its photo
STAGE_REFUSED = "refused"  # no prompt to read it with — named, not sent, not dropped
STAGE_OTHER = "other"  # a resume's selection holds it and the run being resumed did not: left unread


def _selection_from(args) -> selection_mod.Selection:
    """The CLI's spelling of one selection. `pipeline/selection.py` does every check.

    THE SAME OBJECT THE WIRE PARSES, AND THE SAME READER. `parse` validates a JSON payload and
    this validates argparse's output, and both end at `selection.check` — so a cross-term rule
    (a section needs a box; a box and an id are two answers to one question) holds on both
    surfaces because it is written once. Two validators agreeing by accident is the shape D43's
    port bug had.

    `--keys` IS REPEATABLE AND COMMA-SPLIT, which is one flag for both habits: `--keys 3/1,3/2`
    and `--keys 3/1 --keys 3/2` are the same selection. Splitting here rather than in the module
    keeps the wire's `keys` a plain array — a comma inside a JSON string would be a second
    encoding of a list that JSON can already express.
    """
    raw_keys = getattr(args, "keys", None)
    keys = None
    if raw_keys:
        keys = [
            part.strip()
            for chunk in raw_keys
            for part in str(chunk).split(",")
            if part.strip()
        ]
    return selection_mod.check(
        selection_mod.Selection(
            paths=tuple(str(p) for p in (getattr(args, "capture_dir", None) or ())),
            state=selection_mod._state_of(args.state) if getattr(args, "state", None) else None,
            box=_numbers(getattr(args, "box", None), "box"),
            bid=_numbers(getattr(args, "bid", None), "bid"),
            section=(
                selection_mod._positives(args.section, "section")[0]
                if getattr(args, "section", None)
                else None
            ),
            game=selection_mod._game_of(args.game) if getattr(args, "game", None) else None,
            since=selection_mod._since_of(args.since) if getattr(args, "since", None) else None,
            keys=selection_mod._keys_of(keys) if keys else None,
            run=selection_mod._run_of(args.run) if getattr(args, "run", None) else None,
        )
    )


def _empty_flag(args) -> Optional[str]:
    """The first selection flag given with an empty value, or None.

    AN EMPTY VALUE IS NOT AN ABSENT FLAG. `--since "$SITTING"` with the variable unset reaches
    `_selection_from` as "", which its truthiness tests read as not given, so a press narrowed
    to one bound would silently cover the whole box. Refused before any work, exit 2.
    """
    for name in ("state", "game", "since", "run"):
        value = getattr(args, name, None)
        if value is not None and not str(value).strip():
            return name
    for name in ("box", "bid", "keys"):
        for chunk in getattr(args, name, None) or ():
            if not any(part.strip() for part in str(chunk).split(",")):
                return name
    if getattr(args, "section", None) == 0:
        return "section"
    if any(not str(p).strip() for p in getattr(args, "capture_dir", None) or ()):
        return "path"
    return None


def _numbers(raw, term: str):
    """`--box 3 --box 5` and `--box 3,5` are the same selection. One flag, both habits.

    SPLIT HERE AND NOT IN THE MODULE, for `--keys`' reason: the wire's `box` is a JSON array,
    and a comma inside a JSON string would be a second encoding of a list JSON can already
    express. The module takes the list; argparse's job is to produce one.
    """
    if not raw:
        return None
    values = [
        int(part.strip())
        for chunk in (raw if isinstance(raw, list) else [raw])
        for part in str(chunk).split(",")
        if part.strip()
    ]
    return selection_mod._positives(values, term) if values else None


def _run_keys_of(name: str, say) -> List[str]:
    """`Run.answered_keys` for `--run <name>`.

    A RUN WHOSE CARDS CANNOT BE NAMED REFUSES HERE, after saying why. An empty list would refuse one
    step later with the selection's own sentence, that the run names no photograph. A run that sent
    nothing names the cards of its press.
    """
    try:
        return runs.open_run(name).answered_keys()
    except Exception as exc:  # noqa: BLE001
        say(f"--run {name}: {exc}")
        raise selection_mod.SelectionError("run_unreadable", "that run's cards cannot be named, so nothing was run.") from None


def _recorded_dir(roots: Sequence[Path]) -> Optional[str]:
    """What goes in the manifest's `capture_dir`: the ONE root, or nothing.

    NEVER A JOINED STRING AND NEVER THE FIRST OF SEVERAL. `Run.capture_dir` is typed
    `Optional[Path]` and absence already means "this run does not say" to every reader of it;
    the first of three roots would be a path that looks authoritative and describes a third of
    the run. The full list is in the manifest's `selection` block, which is where a reader that
    wants all of them should look.

    IT HAS NO PYTHON READER LEFT. It was the input to `server/pipeline_routes.py:_run_box`'s
    path arm, which this entry deletes for being confidently wrong on two of this store's runs,
    and it is on the wire for a person to read.
    """
    return str(roots[0]) if len(roots) == 1 else None


def _default_label(selection: selection_mod.Selection, roots: Sequence[Path]) -> str:
    """What a run is CALLED when `--label` did not say. Still the directory name where there is one.

    A PATH KEEPS ITS BASENAME, which is what `capture_dir.name` gave every run before this and
    is what every run directory on this store is named after. A selection with no path is named
    for its narrowest term instead, and a press over everything is `store`. Nothing reads this
    back — `_run_box` reads the scope block and no longer parses a name — so it is a handle for
    a person and is allowed to be short.
    """
    if len(roots) == 1 and selection.paths:
        return roots[0].name
    if selection.box:
        return f"box{selection.box}"
    if selection.bid:
        return f"drawer{selection.bid}"
    if selection.run:
        return f"rerun-{selection.run}"
    if selection.game:
        return str(selection.game)
    if selection.state:
        return str(selection.state)
    if selection.keys:
        return f"cards{len(selection.keys)}"
    return "store"


def _scope_for(items: List["Item"], inventory: master.Inventory) -> Optional[dict]:
    """What this run is over, in the shape the screen's own press records — WITH THE BID.

    THE DERIVATION MOVED TO `pipeline/selection.py:scope_block` AND THIS IS THE ADAPTER. It was
    a second implementation of what `server/pipeline_routes.py` wrote for a pressed run, and the
    only thing holding the two together was a comment in each pointing at the other — T7's own
    assertion message says *"the shape `_resolve_scope` writes on the route"* about a call into
    this function. One derivation, two callers, and the agreement is structural now.

    THE CAPTURE DIRECTORY IS NO LONGER AN ARGUMENT, because `whole_box` no longer asks whether
    the run was pointed AT the drawer. Under a selection the path is the scan ROOT and the
    drawer is a filter, so `capture_dir == captures/cards/box3` stopped being answerable —
    `scope_block` counts instead: did this run read every photograph the drawer holds? That is
    the question the field has always meant, and it is right for a press over the store that
    swept up all of box 3 as well as for one aimed at it.

    THE BOX COMES FROM THE CARD RECORD WHERE A PHOTOGRAPH HAS A CARD, THE SIDECAR WHERE IT HAS NONE,
    AND NEVER FROM THE PATH, and two boxes still get NO scope rather than a guessed one. A card
    moved after its capture is in the drawer it moved to (D180, waiting-page item 177). The no-guess
    rule is the part of D180 this change keeps: a scope block naming one of two drawers would be a claim about cards it
    is wrong about, and the run that produced this function — `2026-08-29-box1-01`, whose 99
    cards are all in box 3 — is what a guess costs.
    """
    return selection_mod.scope_block(
        [item.capture for item in items],
        home=store_files.home(),
        inventory=inventory,
    )


@dataclass
class Item:
    """One capture on its way through this command."""

    capture: sidecar.Capture
    prepared: Optional[images.Prepared] = None
    # A DRY RUN'S STAND-IN FOR `prepared`: `(sent_size, payload_bytes)`, an UPPER BOUND read off
    # the file header, never a decode. See `_quote_bound`.
    quoted: Optional[tuple] = None
    # WHERE THIS PHOTOGRAPH STOPPED IN THE PREFLIGHT — see the STAGE_* constants above for
    # why this exists and what `prepared is None` used to be asked to mean on its own.
    stage: str = STAGE_PENDING
    # THE DIGEST OF THE FILE ON DISK, CARRIED APART FROM `prepared`, and the reason is
    # `cli/resolve.realign`. D36's realign builds its `verifiable` map out of the run
    # payload's `photo_sha256` and drops every record without one into `blind` — a card it
    # can no longer re-bind to a slot. `prepared.sha256` was the only source for that field,
    # so hash-first would have written `None` for every cache hit and blinded 464 of the 678
    # records on the operator's last press. Hashing is now its own step, so the digest
    # belongs to the item and not to the bytes that were sent.
    #
    # It is `None` in exactly one case now, where it used to be `None` in two: a file whose
    # bytes could not be READ at all. A photograph that hashed and then failed to DECODE
    # keeps its digest, so `blind` is strictly smaller than it was.
    photo_sha256: Optional[str] = None
    # THE CARD AT THIS PLACE WHEN IT WAS READ, `(cid, capture_id)`, or None where there was none. A
    # paid answer is out for minutes to an hour and belongs to this card, not to the place (`_land`).
    card: Optional[tuple] = None
    # That card's claims when it was read (`_claims_at`), so a correction made during the read is seen.
    claims_read: Dict[str, object] = field(default_factory=dict)
    # The photograph's 99th-percentile luminance from the dark pass, handed to `match.Request` so the
    # free reader does not read it again. None until that pass runs, or when the photograph will not open.
    p99: Optional[float] = None
    error: Optional[str] = None
    cached: bool = False
    stale_prompt: bool = False
    identification: Optional[dict] = None
    # THE SAME ANSWER TWICE, AND BOTH ARE NEEDED. `identification` is the model's RAW
    # payload — what the cache stores, what the run's identifications.json records, and
    # therefore per-profile in shape (`number` for Pokemon, `printed_id` for misc, `code`
    # for a code card). `parsed` is that payload already read through the profile's own
    # parser by `identify/batch.py`, which is the ONE place the per-profile key mapping
    # lives — so everything downstream of collection that wants "the fields the record
    # carries" reads this and never re-implements a mapping per strategy. None whenever
    # `identification` is None, and ALSO for a cache hit, whose payload was parsed on the
    # run that paid for it and is not re-parsed on a run that did not.
    parsed: Optional[prompt.Identification] = None
    status: str = "pending"
    detection: str = NOT_ATTEMPTED
    retries: int = 0
    retry_reasons: List[str] = field(default_factory=list)
    # THE GAME THIS CARD IS PROCESSED AS, and its registry entry. `game` is D21's read-side
    # BACKFILLED key — `capture.game_or_default` — because this is a read and the backfill
    # belongs at the read; the run payload below still records the sidecar's RAW claim, so a
    # file that predates the field stays distinguishable from one that chose Pokemon.
    #
    # `entry` IS `None` FOR A GAME NOBODY REGISTERED, and that is a state rather than a
    # failure to tidy away. `identify/sidecar.py` deliberately keeps an unrecognised string
    # instead of dropping it — a dropped game reads as an absent one and backfills to
    # Pokemon — so this is where that string stops. Everything downstream branches on `entry
    # is None` and refuses by name.
    game: str = games.DEFAULT_GAME
    entry: Optional[dict] = None
    strategy: Optional[str] = None
    # WHICH ENGINE ANSWERED THIS CARD. `haiku` is the paid read; `marqo-b` the free one. A cache
    # hit carries the engine of the entry it adopted.
    engine: str = cache_mod.ENGINE_HAIKU
    # Why the free reader did not accept this card: its `match.Result`, with the top pick. A card
    # that carries one went to the paid second look in the same press, and its answer is held
    # for the review queue (the engine-pick spec, section 2).
    unread: Optional[match.Result] = None
    # The second-look marker of a CACHED answer, read off the entry. A card adopted from the cache
    # has no `unread`, and this keeps its review hold (the engine-pick spec, section 2).
    held_second_look: Optional[dict] = None
    # The print read off this card's photograph (`identify/printread.py`), None where it is not read.
    printed: Optional[dict] = None
    print_tried: bool = False

    @property
    def key(self) -> str:
        return self.capture.key

    @property
    def confidence(self) -> Optional[str]:
        return (self.identification or {}).get("confidence")

    @property
    def weak(self) -> bool:
        return self.confidence == WEAK_CONFIDENCE


def _quote_bound(path, max_edge: int, crop: bool) -> tuple:
    """`(sent_size, payload_bytes)` that the real send can never exceed, from the header alone.

    THE MONEY GATE: the quote may be cheaper to make than the send, never smaller. The cost
    reads `sent_size`. A crop is clamped to the frame (`images.card_crop`) and `downscale`
    never upscales, so each sent edge is at most `min(frame edge, max_edge)`. Without a crop the
    size is exact (the same `images.downscale_size`). With a crop the box is unknown, so the
    bound is the product of the per-edge caps, which is at least any crop's scaled size.
    Bytes: a verbatim send is the file itself. Anything re-encoded is bounded at 3 bytes a pixel
    (raw RGB; a JPEG at quality 90 is far below it), and a crop keeps the file size in the
    max too, because a refused or missing box sends the file verbatim."""
    images._require()
    try:
        with images.Image.open(path) as opened:
            size = opened.size
    except Exception as exc:
        raise images.ImageError(f"{path}: {exc}") from exc
    capped = (min(size[0], max_edge), min(size[1], max_edge))
    file_bytes = Path(path).stat().st_size
    if crop:
        raw = max(file_bytes, capped[0] * capped[1] * 3)
    else:
        capped = images.downscale_size(size, max_edge)
        verbatim = capped == tuple(size) and Path(path).suffix.lower() in images.MEDIA_TYPES
        raw = file_bytes if verbatim else capped[0] * capped[1] * 3
    return capped, (raw + 2) // 3 * 4


def _sized(item: Item) -> Optional[tuple]:
    if item.prepared is not None:
        return item.prepared.sent_size, item.prepared.payload_bytes
    return item.quoted


def _estimate(items: List[Item]) -> Decimal:
    total_input = 0
    for item in items:
        sized = _sized(item)
        if sized is None:
            continue
        width, height = sized[0]
        total_input += int(Decimal(width * height) / PIXELS_PER_TOKEN) + SYSTEM_TOKENS
    # QUANTIZED HERE AND NOT IN `cost.usd`, so the printed line is unchanged to the byte:
    # `server/pipeline_routes.py:_ESTIMATE` is a regex over `^estimated cost\s+\$([0-9.]+)$`
    # and `app/tests/run-panel.spec.ts`'s fixture is that exact layout.
    return cost.usd(total_input, OUTPUT_TOKENS * len(items)).quantize(Decimal("0.01"))


def _ceiling(items: List[Item], retry_budget: int) -> Decimal:
    """The most a press over `items` is quoted to cost: one send, then every retry round with every
    card cropped (the whole frame again, the card and each band at the largest edge) and on the larger
    answer cap. Rounded up."""
    region = int(Decimal(images.MAX_EDGE * images.MAX_EDGE) / PIXELS_PER_TOKEN)
    total_input = total_output = 0
    for item in items:
        sized = _sized(item)
        if sized is None:
            continue
        width, height = sized[0]
        frame = int(Decimal(width * height) / PIXELS_PER_TOKEN) + SYSTEM_TOKENS
        bands = len(item.entry["crop_bands"]) if item.entry is not None else 0
        total_input += frame + region * (1 + bands)
        total_output += prompt.RETRY_MAX_TOKENS
    retries = cost.usd(total_input * retry_budget, total_output * retry_budget)
    return (_estimate(items) + retries).quantize(Decimal("0.01"), rounding=ROUND_CEILING)


def _custom_id(key: str) -> str:
    """The store's key, translated for the Batch API's `custom_id` — and ONLY for it.

    The API enforces `^[a-zA-Z0-9_-]{1,64}$`, and the store's position key is `box/index`
    (`sidecar.py:key`), so the very first real submission this repo ever made — Gate B,
    2026-08-22, 53 captures — was refused whole for the slash. T1 never saw it: eval ids
    are hyphenated card ids, and the shakedown stopped at `--dry-run`, which builds
    everything and submits nothing.

    Translate at this seam rather than change the key: `3/7` is load-bearing in the
    store, the cache, the queues and the join. The encoding is deterministic, so a
    resumed run recomputes the same ids it submitted (RESUME BEATS RESUBMIT above), and
    `_apply`'s lookup dict is built through this same function, so nothing ever decodes.
    Illegal characters become `-xx-` hex; a result over the API's 64-char cap — reachable
    only through the `file:` fallback key, never through a position — keeps its head and
    takes a digest tail, trading reversibility nothing needs for uniqueness the batch
    does."""
    safe = "".join(
        ch if (ch.isascii() and ch.isalnum()) or ch in "_-" else f"-{ord(ch):02x}-"
        for ch in key
    )
    if len(safe) > 64:
        digest = hashlib.sha256(key.encode("utf-8")).hexdigest()[:16]
        safe = safe[:48] + digest
    return safe


def _requests(items: List[Item], with_crops: bool, say) -> List[batch.ImageRequest]:
    """Batch requests for the items that still need sending, each under its own strategy.

    An item with no strategy at all — an unregistered game — is never built into a
    request: the refusal loop in `run` has already named it `unknown_game`, and a request
    without a real strategy could only be submitted under some other game's prompt.

    THE `prepared is None` TEST HERE IS NOT `Item.stage`'S BUSINESS and is deliberately
    left alone. This function is handed the list it is to build requests for, so it is
    asserting its CALLER's contract — every item in `to_send` was prepared by the pass that
    produced it — rather than asking where a photograph got to. `_estimate` is the same
    shape for the same reason. Both would be wrong to read `stage`: an item is not
    excluded from a batch because of where it stopped, it is excluded because it was never
    handed here.
    """
    out: List[batch.ImageRequest] = []
    for item in items:
        if item.prepared is None or item.strategy is None:
            continue
        regions: List[batch.Attachment] = []
        # A cap stop needs room, not a crop: the card was never misread.
        if with_crops and item.status != batch.MAX_TOKENS_STOP:
            regions = _crop_attachments(item, say)
        out.append(
            batch.ImageRequest(
                custom_id=_custom_id(item.key),
                media_type=item.prepared.media_type,
                data_b64=item.prepared.data_b64,
                set_hint=item.capture.set_hint,
                # D23's stack claim is DELIBERATELY NOT SENT TO THE MODEL. The claim still
                # does jobs 1 and 2 — the ladder cross-check reads it off the sidecar and
                # the capture screen narrows chips with it — but the prompt clause (job c)
                # was measured on 2026-08-23 with best-case claims (each card's true rarity,
                # $0.17, harness/results/t1-rarity.json) and it LOST on every axis the
                # Someday entry said to watch: holdout 0.9706 -> 0.9559, high-confidence
                # misses 5 -> 7, and the finish distribution hardened (unknown 27 -> 5)
                # against the carve-out sentence telling it not to — which is rung 3's one
                # signal being made more decisive exactly when it is wrong. Re-enable by
                # passing `rarity_claim=item.capture.rarity_claim` here, and only with a
                # rig-photo measurement that says otherwise; BANCHI_T1_RARITY=1 is the
                # instrument.
                rarity_claim=None,
                regions=regions,
                strategy=item.strategy,
                # Per card, from its own status: a retry round mixes cards, and only the one
                # that ran out of tokens gets more room.
                max_tokens=prompt.RETRY_MAX_TOKENS if _cap_raised(item) else None,
            )
        )
    return out


def _crop_attachments(item: Item, say) -> List[batch.Attachment]:
    """Enlarged bands for a crop retry, or none when the card cannot be found.

    None is a real answer here, not a degraded one: §4.5 rung 3 says a card that cannot be
    located goes to a human rather than being cropped on a guess.

    THE TWO REGISTRY FIELDS THIS FUNCTION EXISTS TO READ, wired 2026-08-23. Both were
    authored, audited and consumed by nobody, while this function asked the geometry package
    for whatever it decided on its own:

      card_aspect   the shape `detect_card` gates on. It defaulted to the detector's own
                    63x88mm constant, which is right for all four catalogued games and is
                    `None` for `misc` — a population printed at two different sizes. `None`
                    raises `UnknownCardShape`, caught below with every other `GeometryError`,
                    so a misc card gets no crop retry and goes to a human. That is the
                    cheapest possible refusal: the card is being handled by hand anyway.
      crop_bands    which bands to cut. `None` meant "all of them", so `pokemon_code`,
                    `riftbound`, `one_piece` and `misc` — every one of which claims NO bands,
                    because nobody has measured where those cards print a title or a number —
                    would have had Pokemon's rectangles cut over them and sent as evidence.
    """
    if item.entry is None:
        item.detection = NOT_DETECTED
        say(
            f"  {item.key}: game {item.game!r} is not in the registry — no shape to detect "
            f"with and no bands to cut, so no crop retry. Fix the sidecar's `game`."
        )
        return []

    bands = tuple(item.entry["crop_bands"])
    try:
        box = images.card_box_for(item.capture.photo, aspect=item.entry["card_aspect"])
    except geometry.GeometryError as exc:
        item.detection = NOT_DETECTED
        say(f"  {item.key}: detection unavailable — {exc}")
        return []

    if box is None:
        item.detection = NOT_DETECTED
        say(f"  {item.key}: card not found in the frame — no crop retry")
        return []

    # THE SAME GUARD THE FIRST READING USES, over the same box, for a sharper reason. A retry
    # is what happens after a reading came back malformed or unsure, and the bands it attaches
    # are cut out of THIS rectangle — so a box that is really the card's rules-text panel
    # sends an enlarged picture of the rules text and calls it the collector number. That is
    # the retry answering confidently about nothing, which §4.5 rung 3 sends to a human
    # instead.
    try:
        unfit = images.crop_refusal(
            item.capture.photo, box, aspect=item.entry["card_aspect"]
        )
    except images.ImageError as exc:
        unfit = f"the photograph could not be re-read to check the crop — {exc}"
    if unfit is not None:
        item.detection = UNFIT_CROP
        say(f"  {item.key}: the detected box is not the card — {unfit} No crop retry.")
        return []

    item.detection = DETECTED
    regions = geometry.crop_regions(
        item.capture.photo, box, bands=bands, aspect=item.entry["card_aspect"]
    )
    attachments = []
    # The registered card first and then the game's own bands, in the registry's order. For
    # `pokemon` that is card, title, number — byte-identical to the fixed triple this loop
    # used to walk, which is why nothing about a Pokemon retry moves.
    for name in (geometry.REGION_CARD,) + bands:
        region = regions.get(name)
        if region is None:
            continue
        prepared = images.prepare_region(region)
        attachments.append(
            batch.Attachment(
                media_type=prepared.media_type, data_b64=prepared.data_b64
            )
        )
    return attachments


def _attach_registry(item: Item) -> None:
    """Resolve the card's game to its registry entry, once, before anything reads a field.

    NEVER COERCED AND NEVER DEFAULTED PAST THE BACKFILL. `games.get` raises rather than
    handing back Pokemon, which is the one outcome D21 spends a paragraph forbidding — so an
    unregistered string leaves `entry` as None and every reader below refuses by name. The
    sidecar has already recorded the same string as a `problem`, and the preflight prints the
    count, so the card is visible three times before a byte is submitted.
    """
    item.game = item.capture.game_or_default
    try:
        item.entry = games.get(item.game)
    except games.UnknownGame:
        item.entry = None
        item.strategy = None
        return
    item.strategy = str(item.entry["prompt"])


def _game_lines(items: List[Item]) -> List[str]:
    """The per-game preflight block: what each group is, and what will be done to it.

    WORTH ITS SIX LINES BECAUSE THIS COMMAND IS THE ONE THAT SPENDS MONEY, and until now its
    preflight could not tell a box of Pokemon from a box of Yu-Gi-Oh. D21 makes mixed boxes
    legal on purpose; a preflight that prints one card count for a mixed directory is
    reporting on a run it has not actually described.
    """
    grouped: Dict[str, List[Item]] = {}
    for item in items:
        grouped.setdefault(item.game, []).append(item)

    lines = []
    for game in sorted(grouped):
        group = grouped[game]
        entry = group[0].entry
        if entry is None:
            lines.append(
                f"  {game:<14} {len(group):>4}  NOT IN THE REGISTRY — no prompt, no card "
                f"shape, no catalog. Fix the sidecar's `game`."
            )
            continue
        bands = ",".join(entry["crop_bands"]) or "none"
        aspect = entry["card_aspect"]
        lines.append(
            f"  {game:<14} {len(group):>4}  prompt={entry['prompt']} "
            f"aspect={'none' if aspect is None else aspect} bands={bands} "
            f"{'joins a catalog' if entry['catalogued'] else 'never joins'}"
        )
    return lines


def _match_request(item: Item) -> match.Request:
    return match.Request(
        key=item.key,
        photo=Path(item.capture.photo),
        game=item.game,
        strategy=str(item.strategy),
        set_hint=item.capture.set_hint,
        rarity_claim=item.capture.rarity_claim,
        p99=item.p99,
    )


def _run_matcher(to_read: List[Item], say) -> batch.BatchRun:
    """The free reader's whole read, in the transport's own result shape, so `_apply` and
    everything after it is the one path for either engine.

    An ACCEPTED card becomes a `succeeded` outcome carrying the same `Identification` a paid
    answer parses to. Any other card gets no outcome and keeps its `match.Result` in `unread`:
    the caller sends it to the paid second look in the same press. Nothing is guessed."""
    with match.Index() as index:
        results = match.read([_match_request(i) for i in to_read], index, log=say)
    by_key = {item.key: item for item in to_read}
    outcomes: Dict[str, batch.Outcome] = {}
    for result in results:
        item = by_key[result.key]
        if result.accepted and result.payload is not None:
            item.engine = cache_mod.ENGINE_MATCHER
            outcomes[_custom_id(item.key)] = batch.Outcome(
                custom_id=_custom_id(item.key),
                status=batch.SUCCEEDED,
                identification=prompt.parse(result.payload, str(item.strategy)),
            )
        else:
            item.unread = result
    return batch.BatchRun(outcomes=outcomes)


def _second_look_record(item: Item) -> Optional[dict]:
    """What the free reader thought of a card it did not accept, for the review queue."""
    if item.unread is None:
        return item.held_second_look
    # An empty slot has no pick to name: its best match is a score on the record, not a card.
    top = item.unread.candidates[0] if item.unread.candidates and item.unread.p99 is None else {}
    return {
        "code": item.unread.code,
        "name": top.get("name"),
        "number": top.get("number"),
        "set": top.get("set"),
        "floor": item.unread.floor,
        "margin": item.unread.margin,
        **({"p99": item.unread.p99, "best_match": item.unread.best_match} if item.unread.p99 is not None else {}),
        # the top three for the agree test; the first repeats the flat fields, `score` is the cosine
        "picks": [
            {"name": c.get("name"), "number": c.get("number"), "set": c.get("set"), "score": c.get("cosine")}
            for c in item.unread.candidates[:3]
        ],
    }


def _apply(items_by_key: Dict[str, Item], run_result: batch.BatchRun) -> None:
    for key, outcome in run_result.outcomes.items():
        item = items_by_key.get(key)
        if item is None:
            continue
        item.status = outcome.status
        if outcome.identification is not None:
            item.identification = dict(outcome.identification.raw)
            item.parsed = outcome.identification
        else:
            item.error = outcome.error


def _cap_raised(item: Item) -> bool:
    """True once a cap stop has put this card on the larger cap (`RETRY_MAX_TOKENS`).

    `run` appends the reason before it builds the request, so at build time this is true for
    every send after the first cap stop and false for the first send. It stays true if a
    later round re-sends the card for another reason.
    """
    return batch.MAX_TOKENS_STOP in item.retry_reasons


def _needs_retry(item: Item):
    """(retry?, crop?, reason). Crop retry is for a bad READ; plain retry is for no read.

    A cap stop on the larger cap is final at any budget: the same request would run out the same way.
    """
    if item.status == batch.MAX_TOKENS_STOP and _cap_raised(item):
        return False, False, ""
    if item.status in PLAIN_RETRY_STATUSES:
        return True, False, item.status
    if item.status in CROP_RETRY_STATUSES:
        return True, True, item.status
    if item.identification is not None and item.weak:
        return True, True, "low_confidence"
    return False, False, ""


# ---------------------------------------------------------------- the code ledger (C8)

# The registry key for the one game whose identifications are transcribed codes. A
# LITERAL, not read off some entry attribute, because "which game feeds the code ledger"
# is C8's own ruling rather than a property any registry field carries — the same way
# `pipeline/games.DEFAULT_GAME` names Pokemon by its key.
CODE_GAME = "pokemon_code"


def _code_ledger_lines(items: List[Item], run_name: str, captured_at_of):
    """(lines, skipped): one C8 ledger line per code card this run holds a code for.

    THE LINE IS THE DISPUTE FLOW'S INDEX ENTRY — code text beside the position its
    photograph is keyed by — so a line is written exactly when there is a code to look up:

      - a code card with no position is already a named failure (`no_position`, main
        queue); there is no key to file its line under, and it is not silently dropped —
        it is loudly queued, which is the stronger guarantee.
      - an empty transcription is a card the model saw no code on. Nothing to look a
        dispute up by, so no index entry; the empty read still stands in the run payload
        and on the record like any other, and `skipped` names the position.
      - a CACHED code card is included: its answer was paid for on an earlier run, and
        re-upserting the same line is idempotent while also healing a ledger file that
        was lost — `inventory/` is never in git, so nothing else would re-create it. The
        cached payload is parsed here under the card's own strategy; one that no longer
        parses (a profile's schema moved under it) is skipped BY NAME rather than
        guessed at, and re-identifying it is the remedy.

    `captured_at` comes off the store record rather than the sidecar, because the record
    is where capture time has lived since the server first stamped it and this function
    runs inside the same locked session that just upserted the record.
    """
    lines: List[dict] = []
    skipped: List[str] = []
    for item in items:
        if item.game != CODE_GAME or item.identification is None:
            continue
        if not item.capture.has_position:
            skipped.append(f"{item.capture.photo.name}: no position to key the line by")
            continue
        parsed = item.parsed
        if parsed is None:
            try:
                parsed = prompt.parse(item.identification, item.strategy)
            except (prompt.MalformedIdentification, LookupError) as exc:
                skipped.append(f"{item.key}: cached answer does not parse — {exc}")
                continue
        if not parsed.number:
            skipped.append(f"{item.key}: the model read no code off this card")
            continue
        lines.append(
            {
                "box": item.capture.box,
                "index": item.capture.index,
                "code": parsed.number,
                "name": parsed.name or None,
                "photo": str(item.capture.photo),
                "set_hint": item.capture.set_hint,
                "captured_at": captured_at_of(item.key),
                "confidence": parsed.confidence,
                "run": run_name,
            }
        )
    return lines, skipped


def _adopt_cached(item: Item, entry, fingerprints: Dict[str, str]) -> None:
    """Take an answer the store already owns onto this item. NOT a cache read — the caller did
    that and hands the entry in.

    IT IS A FUNCTION BECAUSE IT HAS TWO CALLERS, and the second one is the reason the first was
    extracted (D174). The consult pass below reads the cache once, minutes
    and thousands of file reads before the claim is written; `claim_or_refuse` reads it AGAIN
    inside the transaction it writes the claim in, and a key that became a hit in between is
    dropped from the claim. A card dropped there would otherwise be submitted with nothing
    holding it, and reporting it as a failure instead would be an `identification_failed` queue
    entry for a card whose answer is sitting in the store. So the narrowing adopts the answer,
    through this, and the two paths cannot drift.

    `parsed` IS LEFT None ON PURPOSE, which is `Item.parsed`'s own rule: a cache hit's payload
    was parsed on the run that paid for it and is not re-parsed on a run that did not.
    """
    item.cached = True
    item.stage = STAGE_CACHED
    item.engine = entry.engine
    item.held_second_look = entry.second_look
    item.identification = dict(entry.identification)
    item.status = batch.SUCCEEDED
    expected = fingerprints.get(item.strategy)
    # A matcher entry was never read by a prompt, so it is never stale against one.
    item.stale_prompt = (
        entry.engine == cache_mod.ENGINE_HAIKU
        and expected is not None
        and entry.prompt_fingerprint != expected
    )


def blank_answer(identification) -> bool:
    """True when a saved answer names nothing: the model's reply for a photograph with no card."""
    said = identification if isinstance(identification, dict) else {}
    return not any(said.get(field) for field in ("name", "number", "printed_id", "code"))


def retires_as_empty_slot(item: Item, held) -> bool:
    """The one rule for retiring an empty slot, asked by the quote and by the press alike so the two
    agree. True when the photograph is dark AND its best match over the whole pool is weak, the card is
    one the store allows (`Inventory.can_retire_empty_slot`: captured, or filed `identified` with no
    name), no person has answered it: no review stand-down, parked answer or flagged saved answer,
    and nobody has put it back from this same retirement (`_put_back`).
    `held` is a store snapshot or the open writable session. A position the store has not recorded yet
    is captured by this press, so it counts."""
    if item.stage != STAGE_EMPTY or not item.capture.has_position or item.unread is None:
        return False
    if not match.retires_empty_slot(item.unread):
        return False
    if item.key in held.inventory.cards and not held.inventory.can_retire_empty_slot(item.key):
        return False
    answered = (held.review.entries.get(item.key), held.parked.entries.get(item.key), held.cache.get(item.key))
    if any(a is not None and a.cleared_by_human for a in answered):
        return False
    return item.key not in held.inventory.cards or not _put_back(item.key, held)


def _put_back(key: str, held) -> bool:
    """True when this card was retired as an empty slot and a person took that back, with no new
    photograph since. The caller has a card that is not retired now, so a retirement line with no
    `reshot` line after it is one that was undone. Unreadable history answers True: nothing is retired."""
    try:
        events = Store(held.directory).history_at(key)
    except (store_files.StoreError, OSError, ValueError):
        return True
    card = held.inventory.cards[key]
    taken_back = False
    for event in events:
        same = event.get("cid") == card.cid if event.get("cid") else event.get("position") == key
        if not same:
            continue
        if event.get("event") == master.RETIRED and event.get("reason") == master.EMPTY_SLOT:
            taken_back = True
        elif event.get("event") == master.RESHOT:
            taken_back = False
    return taken_back


def cached_refusal(item: Item, entry) -> Optional[str]:
    """Why this run's own parser refuses a cached answer, or None when it accepts it. The store
    cannot know a card's game; only the run holds its strategy, so only the run can judge a hit.
    A refused answer is a miss: the caller leaves the card pending and names the refusal.
    An entry that recorded another game is a miss; one with no recorded game is judged by shape."""
    recorded = getattr(entry, "game", None)
    if recorded is not None and recorded != item.game:
        return f"answer was read under game {recorded!r}, not {item.game!r}"
    if item.strategy is None:  # an unknown game never borrows Pokemon's profile
        return f"game {item.game!r} has no prompt strategy"
    try:
        prompt.parse(entry.identification, item.strategy)
    except (prompt.MalformedIdentification, LookupError) as exc:
        return str(exc)
    return None


def _queue_held(store, held, say) -> None:
    """Upsert one review entry per card whose human-cleared answer will not parse, through
    `store/queues.py`'s `Queue.upsert` as `cmd_match` and `cmd_emit` do. The cleared cache
    entry is not touched. A second press writes the same entry again."""
    from pipeline import routing
    from store import queues

    queued = already = 0
    unplaced: List[str] = []
    with store.write() as writable:
        for item, entry in held:
            if not item.capture.has_position:
                # Not queued here: it stays in the run's `cards`, and `cli/resolve.py` files it in
                # Review as `no_position` with its photograph on the next join.
                unplaced.append(item.capture.photo.name)
                continue
            said = entry.identification if isinstance(entry.identification, dict) else {}
            closed = writable.review.closed(item.key)
            writable.review.upsert(
                queues.QueueEntry(
                    position=item.key,
                    box=item.capture.box,
                    index=item.capture.index,
                    label=join.place_text(
                        item.game or games.DEFAULT_GAME,
                        join.Position(box=item.capture.box, index=item.capture.index),
                    ),
                    photo=str(item.capture.photo),
                    read={k: said[k] for k in ("name", "number", "printed_total") if said.get(k)},
                    reason=routing.CLEARED_ANSWER_UNREADABLE,
                )
            )
            if closed:
                already += 1  # `upsert` left the owner's answer alone
            else:
                queued += 1
    if queued:
        say(f"held            {queued} card(s) with a saved answer that cannot be used: in Review, not paid for")
    if already:
        say(f"held            {already} card(s) already answered in Review: left as answered, not paid for")
    if unplaced:
        say(
            f"held            {len(unplaced)} card(s) with a saved answer that cannot be used and no position, "
            f"not paid for; join files them as no_position: {', '.join(unplaced)}"
        )


def read_prints(items: Sequence[Item]) -> None:
    """Read the print of each answered card, once, before the store write that records it (D2).
    Several photographs go in one call. Run it outside the store lock."""
    due = [i for i in items if not i.print_tried and i.identification is not None and i.capture.has_position]
    for item, printed in zip(due, printread.read([(i.capture.photo, i.game) for i in due])):
        item.printed, item.print_tried = printed, True


def record_adopted(writable, item: Item, run_name: Optional[str] = None) -> bool:
    """Record one item's answer on its card. THE ONE HOME of the write a paid press, a press over
    cached answers and the background reader's adoption all make. Parses a cached item (its
    `parsed` is None by `_adopt_cached`'s rule). Returns whether a record was written.
    """
    if item.identification is None or not item.capture.has_position:
        return False
    if item.parsed is None:
        try:
            item.parsed = prompt.parse(item.identification, item.strategy)
        except (prompt.MalformedIdentification, LookupError):
            return False
    # THE PARSED FIELDS, NOT THE RAW PAYLOAD'S KEYS. The raw payload is
    # per-profile in shape — a misc card answers `printed_id`, a code card
    # answers `code` — and reading `.get("number")` off it wrote a record
    # only Pokemon's profile could ever fill. The parser is where each
    # profile already says which of its fields is the name and which is the
    # identifier, so the record reads the parser's answer: for a code card
    # that is C8's whole mechanism — the transcribed code lands in `number`,
    # which is the column `GET /search` matches, and the dispute lookup is
    # the existing search. For a Pokemon card the values differ from the raw
    # keys only by the parser's own hygiene (strip, `#`-removal, case fold
    # on confidence), which is what the join reads anyway.
    set_code = item.parsed.set_code or None
    if set_code is None and item.engine == cache_mod.ENGINE_MATCHER:
        # THE FREE READER'S ANSWER HAS NO SET CODE, so it says nothing about the one a paid read stored.
        card = writable.inventory.cards.get(item.key)
        set_code = None if card is None else card.read_set_code or None
    writable.inventory.record_identification(
        item.key,
        name=item.parsed.name,
        number=item.parsed.number,
        printed_total=item.parsed.printed_total,
        confidence=item.parsed.confidence,
        run=run_name,
        # THE RAW `finish` KEY, WHICH IS WHAT `cli/resolve.py:load` READS. The
        # parsed fields above are the parser's hygiene applied to the model's
        # answer; this one has no parsed twin, and `load` takes it off the
        # identification dict exactly like this before handing it to
        # `_detected` — so the store and the run record now carry one value,
        # read the same way. Interpreting it here would put the per-game finish
        # whitelist in a second place; `_detected` applies it at the point of
        # use and this line stores the raw answer unchanged.
        detected_finish=(item.identification or {}).get("finish"),
        set_code=set_code,
        printed=item.printed,
        read_disputes=_read_disputes_for(
            writable, item.key, item.parsed.name
        ),
    )
    return True


def _record_card(writable, item: Item) -> None:
    """Record the card of a photograph the store has none for at its place."""
    # A CARD THAT ALREADY EXISTS KEEPS ITS CLAIMS: one may have been corrected during the read.
    if not item.capture.has_position or writable.inventory.cards.get(item.key) is not None:
        return
    writable.inventory.record_capture(
        # THE CLAIM LIST IS RESTATED HERE — the fourth restatement, and the one
        # `store/master.py:CAPTURE_CLAIM_FIELDS` cannot reach, because this
        # builds a `Card` rather than calling `allocate_capture`. Every value is
        # the sidecar's raw claim: `record_capture` skips a None, so a sidecar
        # that names no game leaves the record's game alone rather than writing
        # a Pokemon into it, which is D21's write-side-default prohibition.
        master.Card(
            box=item.capture.box,
            index=item.capture.index,
            # THE CARD'S NAME, AND THIS SITE IS THE ONE `store/master.py`
            # CALLS "a seam to watch rather than a guarantee" (D172). A position
            # the store has never seen is BORN here rather than at
            # `allocate_capture` — an ordinary case — and `record_capture` refuses a nameless new card, so
            # without this line `identify` over such a directory refuses outright.
            #
            # `item.photo_sha256` IS THE RIGHT VALUE AND NOT MERELY AN AVAILABLE
            # ONE: it is `images.sha256_of(item.capture.photo)`, set for every item
            # before the cache is consulted, which is exactly D172's definition —
            # the sha256 of the photograph the store held when the id was issued,
            # read off the disk. Free here; the digest is already computed.
            cid=item.photo_sha256,
            photo=str(item.capture.photo),
            set_hint=item.capture.set_hint,
            # LIST, NOT THE READER'S TUPLE, and this conversion is load-bearing
            # rather than cosmetic. The claim is a set since D3 rung 1's
            # amendment; `identify/sidecar.py:Capture` holds it as a tuple
            # because that dataclass is frozen, and `store/master.py:Card` holds
            # a LIST because `to_payload` calls `asdict` — which PRESERVES a
            # tuple, so a tuple assigned here would be written to
            # `inventory.json` as an array and reload as a list, leaving
            # `to_payload` and `parse` no longer each other's inverse. Both
            # dataclasses say so at the field. `record_capture` skips a falsy
            # claim, so `None` still leaves the record's own claim alone.
            metadata_finish=(
                None
                if item.capture.metadata_finish is None
                else list(item.capture.metadata_finish)
            ),
            game=item.capture.game,
            rarity_claim=(
                None if item.capture.rarity_claim is None else list(item.capture.rarity_claim)
            ),
            product=item.capture.product,
            note=item.capture.note,
        )
    )


def _record_answer(writable, item: Item, run_name: str, fingerprint: str, game: str) -> Optional[dict]:
    """Write one answer to the cache and onto its card. Returns the disagreement with a person's
    answer, where there is one. `game` is the game the card was sent as."""
    clash = None
    # THE DIGEST GATES THE CACHE WRITE, not the prepared bytes. An entry is keyed by
    # the photograph it answers for, so a card with no digest has nothing to key on
    # — and a card with a digest but no `prepared` cannot reach here anyway, because
    # it was never sent and so has no `identification`. Reading the digest keeps the
    # write's precondition and the write's payload the same fact.
    if item.photo_sha256 is not None:
        clash = writable.cache.put(
            item.key,
            item.identification,
            item.photo_sha256,
            fingerprint,
            engine=item.engine,
            second_look=_second_look_record(item),
            game=game,
        )
    if item.capture.has_position and item.parsed is not None:
        record_adopted(writable, item, run_name)
    return clash


def _send_record(item: Item) -> dict:
    """What the manifest keeps of a card at send time, so a resume can find that same card and
    read the photograph that was sent."""
    card = {"digest": item.photo_sha256} if item.card is None else {"cid": item.card[0], "capture_id": item.card[1]}
    return {**card, "photo": str(item.capture.photo)}


def _card_at(inventory, key: str) -> Optional[tuple]:
    """The card at a place as `Item.card` names it, or None."""
    there = inventory.cards.get(key)
    return None if there is None else (there.cid, there.capture_id)


def _claims_at(inventory, key: str) -> Dict[str, object]:
    """The claims the card at a place makes now, the ones a person can correct while it is read.
    The photograph and the game stay as they were sent."""
    there = inventory.cards.get(key)
    if there is None:
        return {}
    return {
        name: getattr(there, name)
        for name in master.CAPTURE_CLAIM_FIELDS
        if name not in ("photo", "game", "product")
    }


def _corrected(inventory, item: Item) -> Dict[str, object]:
    """The claims corrected since this card was read. The run's record takes them: the join reads it."""
    if not item.capture.has_position:
        return {}
    return {
        name: value
        for name, value in _claims_at(inventory, item.key).items()
        if name in item.claims_read and item.claims_read[name] != value
    }


def _saved_identity(inventory, item: Item) -> dict:
    """The card and photograph a saved row answers for, as `_sent_card` reads them. A place with no
    card yet takes the one this save records: the digest as `cid`, and no `capture_id`."""
    there = inventory.cards.get(item.key) if item.capture.has_position else None
    cid, capture_id = (item.photo_sha256, None) if there is None else (there.cid, there.capture_id)
    return {"cid": cid, "capture_id": capture_id}


def _sent_card(inventory, key: str, record: dict):
    """The card a send record names, wherever it stands now. None where it was removed or re-shot.
    A photograph sent with no card names the card that has been recorded from it since, if any."""
    if "cid" not in record:
        found = inventory.cards.where(cid=record["digest"]) if record.get("digest") else []
        return found[0] if found else None
    found = inventory.cards.where(cid=record["cid"]) if record["cid"] else [inventory.cards.get(key)]
    there = found[0] if found else None
    return there if there is not None and there.capture_id == record["capture_id"] else None


def _run_captures(sent: Dict[str, dict], captures: list, inventory, variant_default) -> list:
    """The captures of the run's own cards that this selection does not hold. A resume is over the
    cards the run sent: `--state captured` no longer holds one the run has already saved."""
    held_cards = {_card_at(inventory, c.key) for c in captures if c.has_position}
    held_photos = {str(c.photo) for c in captures}
    missing = []
    for key, record in sent.items():
        photo = record.get("photo")
        if photo is None:
            continue
        card = _sent_card(inventory, key, record)
        if card is None:
            if "cid" in record or photo in held_photos or not Path(photo).is_file():
                continue
        elif (card.cid, card.capture_id) in held_cards or photo in held_photos:
            continue
        capture = sidecar.load(Path(photo), variant_default=variant_default)
        if card is not None:
            capture = replace(capture, box=int(card.box), index=int(card.index))
        missing.append(capture)
    return missing


def _same_cards(items: List[Item], sent: Dict[str, dict]) -> Dict[str, Item]:
    """The items that are still the cards a run sent, keyed by the place each was sent under. A card
    is matched by its `cid` and `capture_id`, wherever it stands now. A photograph sent with no card
    is matched by its digest, at its place or on the card recorded from it since. A sent place with
    no entry here has lost its card."""
    by_card = {item.card: item for item in items if item.card is not None}
    found: Dict[str, Item] = {}
    for key, record in sent.items():
        if "cid" in record:
            item = by_card.get((record["cid"], record["capture_id"]))
        else:
            same = [i for i in items if i.photo_sha256 == record["digest"]]
            item = next((i for i in same if i.key == key), None) or next(
                (i for i in same if i.card is not None and i.card[0] == record["digest"]), None
            )
        if item is not None:
            found[key] = item
    return found


def _records_by_photograph(run_dir, submitted, items: List[Item]) -> tuple:
    """Send records for a run that kept none. A card at a sent place is the run's only where the run's
    saved answers hold the digest of its photograph. `(records, {place: why it takes no answer})`."""
    saved = (store_files.read_json(runs.open_run(run_dir).path(runs.IDENTIFICATIONS)) or {}).get("cards") or {}
    records: Dict[str, dict] = {}
    refused: Dict[str, str] = {}
    for item in items:
        if submitted is not None and item.key not in submitted:
            continue
        digest = (saved.get(item.key) or {}).get("photo_sha256")
        if not digest:
            refused[item.key] = "this run kept no record of the photograph it sent from this place"
        elif digest != item.photo_sha256:
            refused[item.key] = "the photograph here now is not the one this run sent"
        else:
            records[item.key] = _send_record(item)
    return records, refused


def _displaced(inventory, item: Item) -> tuple:
    """`(moved, owner)`: whether this photograph's card has left the place it was scanned at, and the
    card that holds the photograph where one does. A store photograph is filed under its card's name,
    so another card at its place, or a file that is gone, means its card left too."""
    if not item.capture.has_position:
        return False, None
    there = inventory.cards.get(item.key)
    names = [item.capture.photo.stem, item.photo_sha256]
    if there is not None and (there.cid in names or there.photo == str(item.capture.photo)):
        return False, there
    for name in filter(photos.is_photo_cid, names):
        found = inventory.cards.where(cid=name)
        if found:
            return found[0].key != item.key, found[0]
    if not item.capture.photo.is_file():
        return True, None
    return there is not None and photos.is_photo_cid(item.capture.photo.stem), None


def _land(inventory, item: Item) -> bool:
    """Whether this item's answer may be written now. The item follows its card to the place where
    the card stands. False where that card was removed or re-shot, or where a photograph sent with
    no card finds another card in its place."""
    if not item.capture.has_position:
        return True
    if item.card is None:
        there = inventory.cards.get(item.key)
        if there is not None and there.cid == item.photo_sha256:
            return True
        # A card recorded from this photograph since, at another place, is the one. A second card of
        # its name would fail the whole save.
        found = inventory.cards.where(cid=item.photo_sha256) if item.photo_sha256 else []
        if not found:
            return there is None
        item.capture = replace(item.capture, box=int(found[0].box), index=int(found[0].index))
        return True
    cid, capture_id = item.card
    if cid:
        found = inventory.cards.where(cid=cid)
        there = found[0] if found else None
    else:
        there = inventory.cards.get(item.key)
    if there is None or there.capture_id != capture_id:
        return False
    item.capture = replace(item.capture, box=int(there.box), index=int(there.index))
    return True


def _set_open_counts(run_dir, read: int = 0, out: int = 0, unsent: int = 0, failed: Optional[int] = None) -> None:
    """What the screen says of a run that is still open: cards read and saved, cards sent with no
    answer yet, cards never sent, and cards whose read came back with no usable answer. A zero is left
    out. The last stands until a save counts it again (`failed` None)."""
    held = run_dir.manifest.get("counts") or {}
    counts = {k: v for k, v in held.items() if k not in (*runs.OPEN_COUNTS, runs.FAILED_COUNT)}
    counts.update({k: v for k, v in zip(runs.OPEN_COUNTS, (read, out, unsent)) if v})
    failed = held.get(runs.FAILED_COUNT, 0) if failed is None else failed
    if failed:
        counts[runs.FAILED_COUNT] = failed
    run_dir.set(counts=counts)


def _resume_naming(run_dir, keys) -> str:
    """The resume that sends these cards, as typed. A resume that names no card only collects."""
    return f"--run-dir {run_dir.directory} --keys {','.join(sorted(keys, key=submissions.by_position))}"


def _sent_a_batch(run_dir) -> bool:
    """Whether this run has a batch out, which is what `--run-dir` alone can collect."""
    with contextlib.suppress(runs.RunError, OSError, ValueError):
        held = runs.open_run(run_dir)
        return bool(runs.out_ids(held.batch_ids, held.manifest))
    return False


def _left_out(key: str, say) -> None:
    say(f"left out        {key}: its card was moved or removed while the press was preparing, "
        f"so this press does not read it")


def _unprepared(item: Item, exc: Exception, say) -> bool:
    """A photograph the prepare pass could not read. True where the file is gone, so the card was
    removed while the press prepared: it is left out. Else the card is marked unreadable."""
    if not Path(item.capture.photo).is_file():
        _left_out(item.key, say)
        return True
    item.error = str(exc)
    item.status = "unreadable"
    item.stage = STAGE_UNREADABLE
    return False


def _give_back_unspent(claim, run_dir, store, say, may_be_bought: Sequence[str] = ()) -> bool:
    """Release this run's claim IF it can be proved nothing was submitted. Returns whether it did.
    Call it only for a send that was definitely not taken: `batch.UnconfirmedSend` keeps the claim.

    THE ONE PLACE A CLAIM IS RELEASED WITHOUT ITS ANSWERS BEING BANKED, and it needs both halves:
    the send was definitely not taken, and this send has no batch id (`runs.out_ids`). `batch.run_batch`
    records every batch id through `on_submit` AS IT SUBMITS, so an id means a chunk is in flight.
    No id alone is not proof: a create whose reply was lost records none.

    WHY THIS IS NOT A `finally`. A submission that fails PART WAY through has ids recorded and
    batches paid for, keeping for 29 days — so the exception alone cannot tell an unspent press
    from a half-spent one, and releasing on the exception would hand the operator a green button
    over an invoice already rung up. The ids can.

    `may_be_bought` names places of an earlier send that got no reply. They stay held.

    WHAT IT IS FOR is the ordinary self-inflicted failure: a missing or bad API key, on the
    first press of a fresh checkout. Without it, that press leaves a drawer's worth of cards
    claimed by a run that spent nothing, and every later press is refused until somebody goes
    and releases it on `#/runs` — a stuck claim earned by a typo in `.env`.
    """
    if claim is None:
        return False
    out = runs.out_ids(run_dir.batch_ids, getattr(run_dir, "manifest", {}))
    if out:
        # Something WAS submitted. The claim stands, and the run is resumable — which is the
        # case `--run-dir` exists for, and `claim_or_refuse`'s `resuming` lets it re-claim.
        say(
            f"claim           {len(claim.keys)} card(s) STAY held under {claim.receipt}: "
            f"{len(out)} batch(es) were submitted and are not collected. "
            f"Resume first with --run-dir {run_dir.directory}: it saves what was bought. "
            f"Unlocking them on #/runs before that lets a press pay for those cards again."
        )
        return False
    held = set(may_be_bought) & set(claim.keys)
    if held:
        with store.write() as giving:
            freed_count = giving.submissions.drop_keys(set(claim.keys) - held, receipt=claim.receipt)
        say(
            f"claim           {freed_count} card(s) released ({claim.receipt}), as no batch was submitted "
            f"for them. {len(held)} card(s) from a send that was not confirmed stay held."
        )
        return False
    with store.write() as giving:
        freed = giving.submissions.release(claim.receipt, submissions.BY_RUN)
    said = (
        "this send was not taken, so nothing is being held. An earlier send that was not confirmed may be billed"
        if getattr(run_dir, "manifest", {}).get("may_be_billed")
        else "no batch was submitted, so nothing was spent and nothing is being held"
    )
    say(f"claim           {len(claim.keys)} card(s) released ({claim.receipt}) — {said}")
    return freed is not None


def _read_disputes_for(writable, key: str, read_name) -> Optional[bool]:
    """`read_disputes` for one `record_identification` call
    (docs/specs/identity-follows-sku.md §4.1, §4.2: "On a SKU-bound card the identity stays,
    and the caller recomputes read_disputes") — `record_identification` cannot compute this
    itself, because `store/` imports neither `pipeline/join` nor `pipeline/games` (D63).

    `None` — LEAVE THE STORED FLAG ALONE — for a card with no binding yet: there is no SKU
    row to compare the fresh read against, and `record_identification`'s own docstring is
    explicit that a caller with no fresh answer must not overwrite a real flag with a stale
    `False`. A BOUND card is checked against its own SKU row's `raw` payload
    (`store/skus.py:SkuRow.raw` — "the WHOLE CSV row, verbatim", the one
    `tcgcsv.Row`-shaped thing this table keeps), never against an export file — the same
    rule `bind_sku` itself follows (§3.2: "READS THE SKU'S ROW FROM `skus`... NEVER FROM AN
    EXPORT FILE").

    Pulled out of the write loop so it is a function with an answer, not a fact only provable
    by running the whole batch-collect machinery — `scripts/identity-cli-selftest.py` calls
    it directly, on a plain `Inventory`/`Skus` pair, the way
    `scripts/identity-store-selftest.py` proves `bind_sku` itself.
    """
    card = writable.inventory.cards.get(key)
    if card is None or card.identity_source != master.IDENTITY_SKU or not card.sku:
        return None
    row = writable.skus.entries.get(str(card.sku))
    if row is None:
        return None
    return join.name_disputes(read_name, [row.raw])


def _own_pid_marker(args) -> Optional[Path]:
    """This run's `running.pid` if it names THIS process, else None. The app's route writes it for the
    detached child it starts; a terminal run has none, and a marker naming another pid is not ours."""
    if not getattr(args, "run_dir", None):
        return None
    try:
        marker = runs.open_run(args.run_dir).directory / runs.PID_FILE
        return marker if int(marker.read_text().strip()) == os.getpid() else None
    except (runs.RunError, OSError, ValueError):
        return None


def _no_connection(run_dir) -> Optional[str]:
    """Why this run may not reach for TCGplayer, or None. NO SOCKET UNDER A TEST RUN: the harness and CI
    set one of these, and the owner's Mac holds a live TCGplayer cookie in the repo's settings file, so a
    harness press would otherwise download a real export. And `do_run_match` and `do_pipeline_export`
    take a run NAME and look it up in this store's runs folder, so a run directory anywhere else could
    be answered by a different run of the same name: only the run itself is joined."""
    if os.environ.get("CI") or os.environ.get("BANCHI_HARNESS"):
        return "this is a test run, which opens no connection to TCGplayer"
    if run_dir.directory.resolve() != (store_files.runs_dir() / run_dir.directory.name).resolve():
        return "this run directory is not in the store's runs folder, so it is not joined here"
    return None


# The two answers of `_join_now` after which the run does not wait for anyone to join it.
NOT_WAITING = "the run is not waiting for a join: it is already joined or still being read"
JOINING_ELSEWHERE = "another join of this run is already in progress"


def _join_now(run_dir, say, open_read: bool = False) -> Optional[str]:
    """Join this run against an export now, by the one path the screen's automatic match takes
    (`pipeline_routes.do_run_match`: the game's export, reused when it was fetched today, US Central (D166), or fetched,
    then `banchi join`). Returns None when the run is joined, else one plain sentence saying why not;
    the run then stays at phase `join` and its match record tells the screen. `open_read` matches what
    is saved of a read that is not finished."""
    refused = _no_connection(run_dir)
    if refused is not None:
        return refused
    try:
        from server import pipeline_routes

        say("joining         fetching the game's export (reused when fetched today), then joining the run")
        # A match of an open read is made again, so a problem an earlier one recorded is tried again.
        again = {"retry": True} if run_dir.manifest.get("read_open") else {}
        try:
            outcome = pipeline_routes.do_run_match(
                run_dir.directory.name, again, **({"open_read": True} if open_read else {})
            )
        except pipeline_routes.PipelineRefusal as refusal:
            return cmd_session.with_session_hint(f"the join was refused ({refusal.code}): {refusal}", refusal.code)
    except Exception as exc:  # noqa: BLE001 - the answers are banked already; say why the join did not run
        store_files.log_cause("identify auto-join", exc)
        return f"the join could not start because {store_files.plain_cause(exc)}"
    if outcome.get("ok"):
        return None
    problem = outcome.get("problem")
    if isinstance(problem, dict) and problem.get("message"):
        return cmd_session.with_session_hint(str(problem["message"]), problem.get("code"))
    reason = outcome.get("reason")
    if reason == "cut_off":
        return "the join was stopped before it finished"
    if reason == "running":
        return JOINING_ELSEWHERE
    if reason == "not_waiting":
        return NOT_WAITING
    if reason == "problem_stands":
        standing = (outcome.get("summary") or {}).get("match_problem") or {}
        return cmd_session.with_session_hint(f"an earlier join problem stands: {standing.get('message') or 'see the run'}", standing.get("code"))
    return f"the join did not run ({reason or 'no reason given'})"


def _nothing_to_join(run_dir) -> bool:
    """True when every card of this run was retired as an empty slot (`pipeline_routes.settle_nothing_to_join`,
    the question `do_run_match` asks too), and the run is then marked finished. A failed read is False: the join then runs as it always did."""
    try:
        from server import pipeline_routes

        return pipeline_routes.settle_nothing_to_join(run_dir.directory)
    except Exception as exc:  # noqa: BLE001 - the answers are banked already; only the skip is lost
        store_files.log_cause("identify nothing-to-join", exc)
        return False


def _unpriced_places(run_dir) -> frozenset:
    """The places the join matched to a row with no market price, off the pricing table it wrote.
    A table that will not read names none."""
    from pipeline import pricing, tcgcsv

    try:
        rows = json.loads(run_dir.path(runs.PRICING).read_text("utf-8"))["skus"]
    except (OSError, ValueError, KeyError):
        return frozenset()
    return frozenset(
        master.position_key(at["box"], at["index"])
        for row in rows if not pricing.has_market_data(tcgcsv.parse_price(row["snap"]["market"]))
        for at in row["positions"]
    )


def _held_now(snapshot, items, unpriced=frozenset()) -> str:
    """Where the store holds these cards now, read back from the queues: "9 held for review, 2 in the
    main queue, 13 settled". The review queue IS the main queue, so the split is by reason: the two
    second-look reasons are "held for review", every other open entry is "in the main queue". Parked is
    named only when a card is there. Settled is a card with no open entry in either queue, unless it
    is in `unpriced`: that one still needs a hand price, and is named as having no market price.
    A card with no position is looked up by its file key, which is how the join files it (no_position)."""
    from pipeline import routing

    held = main = parked = no_price = 0
    for item in items:
        entry = snapshot.review.entries.get(item.key)
        away = snapshot.parked.entries.get(item.key)
        if entry is not None and not entry.cleared_by_human:
            if entry.reason in (routing.READERS_DISAGREE, routing.SECOND_LOOK_UNSURE):
                held += 1
            else:
                main += 1
        elif away is not None and not away.cleared_by_human:
            parked += 1
        elif item.key in unpriced:
            no_price += 1
    parts = [f"{held} held for review", f"{main} in the main queue"]
    if parked:
        parts.append(f"{parked} parked")
    parts.append(f"{len(items) - held - main - parked - no_price} settled")
    if no_price:
        parts.append(f"{no_price} with no market price")
    return ", ".join(parts)


def run(args, say) -> int:
    """The command. A wrapper so the run's `running.pid` is gone when this process ends by a return, a
    raised error, or SIGTERM (turned into a normal exit so the `finally` runs). SIGKILL is the exception.
    It is removed only when it names this pid. The claim's release is NOT here (D174): a run that dies between submitting and
    collecting keeps its claim."""
    marker = _own_pid_marker(args)
    previous = None
    if marker is not None:
        previous = signal.signal(signal.SIGTERM, lambda _signo, _frame: sys.exit(143))
    logged = _also_to_run_log(args, say)
    last: List[str] = []

    def say(line: str = "") -> None:
        logged(line)
        if line.strip():
            last[:] = [line.strip()]

    code = None
    try:
        code = _run(args, say)
        return code
    except store_files.LockTimeout as exc:
        code = 1
        args.failed_reason = "The store was busy, so this press could not write to it."
        args.failed_sentence = f"{args.failed_reason} Press Identify Again."
        store_files.log_cause("identify store lock", exc)
        run_dir = getattr(args, "made_run_dir", None) or getattr(args, "run_dir", None)
        say("stopped: the store is busy, so this press could not write to it.")
        say("                  Try again in a moment. If it repeats, close other programs that use the store."
            " Answers already paid for are kept by the service for 29 days."
            + (f" Resume with --run-dir {run_dir}" if run_dir and _sent_a_batch(run_dir) else " Then press again."))
        return 1
    except SystemExit:
        args.stopped = True
        args.failed_reason = "The read was stopped."
        args.failed_sentence = "The read was stopped. Press Identify Again."
        raise
    except Exception as exc:
        args.failed_reason = f"The read stopped with an error: {exc}"
        args.failed_sentence = "The read stopped with an error. Press Identify Again."
        raise
    finally:
        if code != 0:
            _record_failed(args, getattr(args, "failed_reason", None) or (last[0] if last else None))
        if marker is not None:
            marker.unlink(missing_ok=True)
            signal.signal(signal.SIGTERM, previous or signal.SIG_DFL)


def _record_failed(args, why: Optional[str]) -> None:
    """Keep why a run that sent nothing ended, for the screen to read. A run with a batch out, an
    unconfirmed send or saved answers says what became of it already, and a collect sends nothing."""
    run_dir = getattr(args, "made_run_dir", None) or getattr(args, "run_dir", None)
    if not run_dir or getattr(args, "dry_run", False) or getattr(args, "collect_only", False):
        return
    try:
        run = runs.open_run(run_dir)
        manifest = run.manifest
        flying = runs.in_flight(manifest)
        if flying:
            # A CREATE THAT NEVER ENDED MAY HAVE BEEN TAKEN, so the run did not fail unspent. A process told
            # to stop records the lost reply while it still can; a killed one leaves `in_flight` to say it.
            if getattr(args, "stopped", False):
                run.set(unconfirmed=sorted(set(manifest.get("unconfirmed") or []) | set(flying)))
            return
        if (runs.out_ids(run.batch_ids, manifest) or manifest.get("unconfirmed")
                or manifest.get("collected") or manifest.get("joined")):
            return
        # `failed_reason` is what was raised or printed; `failed_sentence` is what the screen says.
        run.set(failed_reason=why, failed_sentence=getattr(args, "failed_sentence", None))
    except (runs.RunError, OSError, ValueError) as exc:
        store_files.log_cause("identify failed reason", exc)


def _nothing_to_collect(args, prior: dict) -> Optional[str]:
    """Why a collect of this run has nothing to do, or None. A collect is `--run-dir` naming no cards."""
    if args.force_resubmit:
        return "refused: a collect sends nothing, so it takes no --force-resubmit. Name the cards to send them again."
    if not prior:
        return f"refused: there is no run to collect at {args.run_dir}."
    flying = runs.in_flight(prior)  # a create that never ended puts a collected run out again
    if prior.get("collected") and not flying:
        return "this run's answers are already saved. Nothing was sent."
    if not runs.out_ids(prior.get("batch_ids") or [], prior):
        if prior.get("unconfirmed") or flying:
            return ("send not confirmed: this run's send got no usable reply, so there is nothing to collect. "
                    "Check the Anthropic console for the batch, then unlock the cards on #/runs.")
        return "this run sent no batch, so there is nothing to collect. Nothing was sent."
    if not runs.names_cards(prior):
        return "refused: this run records no card list. Name its cards with --run-dir to resume it."
    return None


def _also_to_run_log(args, say):
    """A resume typed at a terminal also writes into the run's own log, which the Runs screen shows.
    A run the app started already prints into that file."""
    if not getattr(args, "run_dir", None) or getattr(args, "dry_run", False):
        return say
    log = Path(args.run_dir) / runs.CONSOLE
    try:
        if not log.is_file():
            return say
        with contextlib.suppress(OSError, ValueError):  # a stdout with no file descriptor is not the log
            if os.path.samestat(os.fstat(sys.stdout.fileno()), log.stat()):
                return say
    except OSError:
        return say

    def both(line: str = "") -> None:
        say(line)
        with contextlib.suppress(OSError), log.open("a", encoding="utf-8") as out:
            out.write(f"{line}\n")

    return both


def _run(args, say) -> int:
    store = Store()

    # ------------------------------------------------------ WHICH CARDS, BEFORE ANY OTHER WORK
    #
    # THE SELECTION IS RESOLVED FIRST AND EVERY LATER PASS WALKS WHAT IT LEFT, which is the
    # whole point of doing it here rather than anywhere more convenient. `--box 3` over the
    # store's own capture root scans 2,535 photographs and narrows to 678 — and the passes
    # below are the expensive ones: hashing is 0.687 ms per photograph and crop-and-prepare is
    # 114.96 ms (D163's measurements). A filter applied after the hash loop would scan the same
    # files and hash 1,857 of them for nothing; a filter applied after the prepare pass would
    # be three and a half minutes of nothing. D163 is the same lesson one step down.
    empty = _empty_flag(args)
    if empty is not None:
        say(f"refused: the {empty} given is empty, so it would narrow nothing. Nothing was run.")
        return 2
    try:
        selection = _selection_from(args)
    except selection_mod.SelectionError as exc:
        say(f"refused: {exc}")
        return 1
    # A RUN DIRECTORY AND NO CARDS IS A COLLECT: the run's own cards, its sent batches, and nothing new.
    collect = bool(getattr(args, "run_dir", None)) and not selection.named and not getattr(args, "all", False)
    args.collect_only = collect
    if not collect and not selection.named and not getattr(args, "all", False):
        # THE TERMINAL DEFAULT IS REFUSE-AND-NAME-THE-FLAG, and the route's is not, which is
        # argued in `Selection.named`. `./banchi identify "$DIR"` with `$DIR` unset used to be
        # an argparse error; under a list positional it is an empty selection, and the one thing
        # this change must not do quietly is turn that typo into a paid store-wide submission.
        say("refused: this names no cards. Give a path, a selection flag, or `--all`.")
        say("         `--all` is every photograph in the store and is a word you type.")
        return 1

    roots = selection.roots(store_files.home())

    # ------------------------------------------------------------- is this a run continuing
    #
    # A RESUME FINISHES THE RUN IT NAMES, so it reads with that run's engine and stale choice, whatever
    # this command line says: a free run resumed without `--engine` would buy every free match.
    prior: dict = {}
    if getattr(args, "run_dir", None):
        # The run is opened again below, where a failure is said.
        with contextlib.suppress(runs.RunError, OSError, ValueError):
            prior = runs.open_run(args.run_dir).manifest
    # Places whose send got no reply: they may be bought already, so no resume sends them while their
    # claim is held. A process stopped inside a create got no reply either (`runs.in_flight`).
    flying = set(runs.in_flight(prior))
    unconfirmed = set() if args.force_resubmit else set(prior.get("unconfirmed") or []) | flying
    resumed = bool(
        not args.force_resubmit
        # A create that never ended puts the run out again, though an earlier send of it was collected.
        and (not prior.get("collected") or flying)
        # A run whose lost send was released is still that run, with its engine and its own cards.
        and (runs.out_ids(prior.get("batch_ids") or [], prior) or unconfirmed or prior.get("may_be_billed"))
    )
    prior_flags = (prior.get("flags") or {}) if resumed else {}
    # `{photograph digest: first answer}` of each card saved while its second read was still out.
    second_due = (prior.get("second_read_due") or {}) if resumed else {}
    # A COLLECT PAST THE KEEPING TIME FETCHES NOTHING: it finishes the run over the answers already saved.
    lapsed = collect and runs.answers_expired(prior)
    reidentify = bool(args.reidentify_stale or prior_flags.get("reidentify_stale"))

    if collect:
        why = _nothing_to_collect(args, prior)
        if why is not None:
            say(why)
            return 1
        if not prior.get("sent_cards"):
            # A run that recorded no card identities: its cards are the ones at the places it sent.
            selection = selection_mod.Selection(keys=tuple(prior["submitted"]))
            roots = selection.roots(store_files.home())

    def run_keys(name: str) -> List[str]:
        return _run_keys_of(name, say)

    def run_photos(name: str) -> Optional[set]:
        return runs.open_run(name).photograph_digests()

    # ONE SNAPSHOT FOR THE FILTER, and a second after the hash pass for the cache, deliberately:
    # the cache consult must see the store as it is when the send list is decided.
    strays: list = []
    try:
        # AN EMPTY SELECTION IS THE WHOLE STORE, so a collect with card identities resolves nothing.
        captures, scanned = ([], 0) if collect and prior.get("sent_cards") else selection_mod.resolve(
            selection,
            store_files.home(),
            read_inventory=lambda: store.read().inventory,
            assume_box=getattr(args, "assume_box", None),
            variant_default=getattr(args, "variant", None),
            run_keys=run_keys,
            run_photos=run_photos,
            left_out=strays,
        )
    except FileNotFoundError as exc:
        say(f"no capture directory at {exc.filename}")
        return 1
    except selection_mod.SelectionError as exc:
        say(f"refused: {exc}")
        return 1
    for stray in strays:
        say(
            f"left out        {stray.photo.name}: no card has this photograph, and a card holds "
            f"the place it names ({stray.key})"
        )

    saved_only: set = set()  # photographs here only for the answer the first send found saved
    if resumed:
        # BEFORE THE EMPTY TEST: a selection by state can hold none of the run's cards once it saved them.
        mine = _run_captures(
            prior.get("sent_cards") or {}, captures, store.read().inventory, getattr(args, "variant", None)
        )
        captures, scanned = captures + mine, scanned + len(mine)
        # THE CARDS ANSWERED WITHOUT BEING SENT ARE THE RUN'S TOO. A send that stopped wrote no answers
        # file, so only this record brings them back into the run.
        answered = _run_captures(
            prior.get("answered_cards") or {}, captures, store.read().inventory, getattr(args, "variant", None)
        )
        saved_only = {str(c.photo) for c in answered}
        captures, scanned = captures + answered, scanned + len(answered)

    if not captures and not collect:  # a collect whose cards are all gone still takes its answers
        try:
            names = selection_mod.stored_inventory(lambda: store.read().inventory)
            selection_mod.refuse_empty(
                selection, scanned, store_files.home(), names, run_keys=run_keys, run_photos=run_photos
            )
        except selection_mod.SelectionError as exc:
            say(f"{exc}")
        return 1

    items = [Item(capture=capture) for capture in captures]

    # ------------------------------------------------------- HASH, THEN CACHE, THEN PREPARE
    #
    # THE ORDER IS THE POINT, and it was the other way round until 2026-09-12. This loop used
    # to run `geometry.detect_card` and `images.prepare` over every photograph in the
    # directory, and the cache was consulted afterwards — so the decode was pure waste on
    # every card the store already owned an answer for.
    #
    # `store.cache.reusable(key, photo_sha256)` needs the DIGEST and nothing else, and
    # `images.prepare` computed that digest before opening the image anyway. So the decode
    # was never an input to the question being asked.
    #
    # MEASURED ON THIS MACHINE, box 4's own 678 JPEGs at the operator's flags
    # (`--crop --max-edge 1200`), page cache warm for both so neither gets the cold-read
    # penalty: 114.96 ms per photograph to crop+prepare against 0.687 ms to hash. 167x.
    # That press walked 678 photographs and submitted 214, and it walked them TWICE, because
    # `server/pipeline_routes.py:_preflight_leg` shells `identify --dry-run` first. One leg
    # of it took 79 s before this change and 26 s after; hashing all 2,535 photographs in
    # the store — 4.4 GB — takes 2.89 s.
    #
    # A PHOTOGRAPH THAT HASHES IS NOT YET A PHOTOGRAPH THAT DECODES, which is why the send
    # list is re-filtered after the prepare pass below: `sha256_of` proves the bytes can be
    # read, never that they are an image.
    for item in items:
        _attach_registry(item)
        try:
            item.photo_sha256 = images.sha256_of(item.capture.photo)
        except OSError as exc:
            # THE BYTES COULD NOT BE READ AT ALL — a deleted file, a bad permission, a
            # disconnected volume. This used to reach the operator as a bare OSError out of
            # `images.prepare`, which calls `sha256_of` OUTSIDE its own try, so the command
            # died on the first such file and said nothing about the other 677. Now it is a
            # named failure bound for the main queue, like every other one here.
            item.error = f"{item.capture.photo}: {exc}"
            item.status = "unreadable"
            item.stage = STAGE_UNREADABLE

    # ------------------------------------------------------------------ consult the cache
    snapshot = store.read()
    # A CARD CAN LEAVE ITS PLACE WHILE THE PHOTOGRAPHS ARE SCANNED (an Undo of a move). A fresh press
    # leaves it out before anything is paid. A resume follows its card: its answer may be paid for.
    left_places: set = set()
    for item in items:
        moved, owner = _displaced(snapshot.inventory, item)
        if not moved:
            continue
        if resumed and owner is not None:
            item.capture = replace(item.capture, box=int(owner.box), index=int(owner.index))
            continue
        left_places.add(id(item))
        _left_out(item.key, say)
    items = [i for i in items if id(i) not in left_places]
    if not items and not resumed:
        say("nothing to read: every card moved or was removed while the press was preparing. Press again.")
        return 1
    for item in items:
        if item.capture.has_position:
            item.card = _card_at(snapshot.inventory, item.key)
            item.claims_read = _claims_at(snapshot.inventory, item.key)
    # ONE FINGERPRINT PER PROFILE, LOOKED UP BY EACH CARD'S OWN STRATEGY. Both halves of
    # the paragraph that stood here moved together, as it said they must: the transport
    # carries a strategy per request now, so the cache is judged per profile too — every
    # comparison and every write below uses the hash of the profile that reads THAT card,
    # because a misc answer measured against Pokemon's contract is stale forever against a
    # prompt it was never read with. `fingerprint` alone stays run-wide: the DEFAULT
    # profile's hash, the manifest's and the report's headline, and the recorded contract
    # for the one answer that can arrive for a card without a strategy of its own (see the
    # cache write). A strategy the dispatch refuses has no hash here — nothing is
    # submitted under it, so there is no contract to record.
    fingerprint = prompt.prompt_fingerprint()
    fingerprints: Dict[str, str] = {}
    for item in items:
        if item.strategy is None or item.strategy in fingerprints:
            continue
        try:
            fingerprints[item.strategy] = prompt.prompt_fingerprint(item.strategy)
        except LookupError:  # unwritten or unregistered — refused below, never hashed
            continue
    queued = set(snapshot.review.entries) | set(snapshot.parked.entries)
    # THE FREE READER. `engine` is who reads this press. `reread_matcher` is the paid press's
    # explicit choice to buy matcher-read cards again; it means nothing to the free reader,
    # which skips every answered card.
    engine = prior_flags.get("engine") or getattr(args, "engine", cache_mod.ENGINE_HAIKU) or cache_mod.ENGINE_HAIKU
    reread_matcher = bool(
        prior_flags.get("reread_matcher") or getattr(args, "reread_matcher", False)
    ) and engine == cache_mod.ENGINE_HAIKU
    free = engine == cache_mod.ENGINE_MATCHER
    current_by_key = {
        item.key: fingerprints[item.strategy]
        for item in items
        if item.strategy in fingerprints
    }
    stale_targets = (
        set(snapshot.cache.weak_and_uncleared(current_by_key, queued))
        if reidentify
        else set()
    )

    matcher_read = 0
    refused_cached: List[str] = []
    held_cleared: list = []
    still_due: set = set()  # cards of `second_due`: read again from the run's batches, and held until then
    for item in items:
        # THE DIGEST, NOT THE PREPARED BYTES. This read `item.prepared.sha256` and skipped on
        # `prepared is None`; under hash-first that test would have skipped every card whose
        # answer the store already owns, which is exactly the set this loop exists to find.
        if item.photo_sha256 is None:
            continue
        held = snapshot.cache.get(item.key)
        if (
            held is not None
            and held.engine == cache_mod.ENGINE_MATCHER
            and (held.cleared_by_human or held.photo_sha256 == item.photo_sha256)
        ):
            matcher_read += 1  # answered by the free reader, whether this press skips it or not
        entry = snapshot.cache.reusable(
            item.key, item.photo_sha256, reread_matcher=reread_matcher
        )
        if entry is None:
            continue
        if item.key in stale_targets:
            item.retry_reasons.append("reidentify-stale")
            continue
        # A FIRST ANSWER SAVED WHILE ITS SECOND READ WAS OUT is not yet the card's answer: this resume
        # collects both and saves what the run ends with. A person's own answer stands as it is.
        if not entry.cleared_by_human and second_due.get(item.photo_sha256) == entry.identification:
            still_due.add(item.key)
            continue
        # A BLANK SAVED ANSWER FOR A DARK PHOTOGRAPH IS NEVER ADOPTED: it would file the empty slot
        # as `identified`. The card stays pending, and the empty-slot pass below takes it. A person's
        # own answer is left alone. ponytail: one 41 ms read per blank cached answer only.
        if not entry.cleared_by_human and blank_answer(entry.identification) and match.empty_slot(item.capture.photo):
            continue
        why = cached_refusal(item, entry)
        if why is not None and entry.cleared_by_human:
            # A PERSON SETTLED THIS CARD AND THE ANSWER CANNOT BE USED: never paid for, never
            # overwritten. It waits in review with its photograph (`_queue_held`).
            item.stage = STAGE_HELD
            held_cleared.append((item, entry))
            continue
        if why is not None:
            refused_cached.append(
                f"{item.key}: {why}; "
                + ("not read, refused below as an unknown game" if item.strategy is None else "read again")
            )
            continue
        _adopt_cached(item, entry, fingerprints)

    # One whose saved answer can no longer be taken is left out here, before the claim and the send list:
    # a resume claims and buys only its own cards.
    items = [i for i in items if str(i.capture.photo) not in saved_only or i.stage in (STAGE_CACHED, STAGE_HELD)]

    # A CARD NOBODY HAS A PROMPT FOR IS REFUSED HERE, BEFORE IT COSTS ANYTHING — the same
    # refusal, in the same words, that `identify/batch.py` would answer at submission. In
    # the preflight rather than left to the transport so that `--dry-run` shows it, and so
    # `to send` and the cost estimate count only what will actually be submitted. A
    # refused card keeps the NOTHING IS EVER SKIPPED property: it leaves this command as a
    # named failure bound for the main queue, never dropped — and never read with another
    # game's prompt (D21). A cached answer is left standing only when it has a strategy and
    # the strategy's parser accepts it (`cached_refusal`). A cached answer for a card with no
    # strategy is refused at the consult pass above and is refused here as UNKNOWN_GAME: named,
    # not adopted, not sent.
    for item in items:
        # STILL UNDECIDED ONLY — one clause where there were two. `cached or prepared is
        # None` meant "not a cache hit, and readable"; a card refused here is now refused
        # BEFORE it is prepared, so it costs no decode either.
        if item.stage != STAGE_PENDING:
            continue
        if item.strategy is None:
            item.status = UNKNOWN_GAME
            item.stage = STAGE_REFUSED
            item.error = (
                f"game {item.game!r} is not in the registry — no prompt to read it with. "
                f"Fix the sidecar's `game`."
            )
            continue
        refusal = batch.prompt_refusal(_custom_id(item.key), item.strategy)
        if refusal is not None:
            item.status = refusal.status
            item.stage = STAGE_REFUSED
            item.error = refusal.error

    # ------------------------------------------------------------- prepare what is going
    #
    # THE ONLY PHOTOGRAPHS THAT ARE DECODED, and the whole saving. Everything above answered
    # from the digest, so what is left is the cards this run is actually paying to read.
    #
    # THE CROP COUNTERS MOVED WITH IT, DELIBERATELY, AND THEIR DENOMINATOR IS ON THE LINE.
    # They used to run over every photograph in the directory because every photograph was
    # prepared; they now run over the send list, because a crop that is never made is not a
    # crop. That is the same rule the counters were already written to — "COUNTED OFF WHAT
    # WAS ACTUALLY MADE, not off what was asked for" — carried one step further. The
    # preflight line below therefore says `of the N being sent` in so many words: a counter
    # whose denominator changed without a sentence is how a published measurement rots.
    cropped = 0
    unfit: List[Item] = []
    vanished: set = set()  # cards removed while this pass ran
    for item in items:
        # THE MATCHER-FIRST PRESS PREPARES EVERY CARD TOO. The matcher crops and decodes its own
        # photograph, but the cards it cannot accept go to the paid second look in this same
        # press and need the prepared bytes. Preparing all of them costs a decode per card and
        # saves the restructure that would prepare only the unaccepted ones.
        if item.stage != STAGE_PENDING or collect:
            continue
        if args.dry_run:
            # NO DECODE: a quote needs the size bound, not the bytes (115 ms a photograph).
            try:
                item.quoted = _quote_bound(item.capture.photo, args.max_edge, args.crop)
            except (images.ImageError, OSError) as exc:
                if _unprepared(item, exc, say):
                    vanished.add(id(item))
            continue
        try:
            # CROP TO THE DETECTED CARD BEFORE THE DOWNSCALE, when asked for. Local and free:
            # `images.prepare_located` asks `geometry.locate_card`, the model with `detect_card`
            # behind it, and is the same cut the crop preview makes (D125).
            #
            # A REFUSAL FALLS BACK TO THE WHOLE FRAME rather than failing the card. Detection
            # answers `None` when it cannot find a card (T6: "'Not found' must be a refusal,
            # never a guess"), and the honest response to that is to send what we always sent
            # — the run costs a little more and reads exactly as it would have.
            box, item.prepared = images.prepare_located(
                item.capture.photo, max_edge=args.max_edge, crop=args.crop
            )
            # COUNTED OFF WHAT WAS ACTUALLY MADE, not off what was asked for. `prepare`
            # applies `images.crop_refusal` and can decline a box detection did return —
            # a rectangle inside the card, which crops the collector number away — so a
            # counter incremented beside the finder above would report a crop that
            # never happened. Three outcomes, and the preflight names all three.
            if box is not None:
                if item.prepared.crop_refused is None:
                    cropped += 1
                else:
                    unfit.append(item)
        except (images.ImageError, OSError) as exc:
            # HASHED AND STILL UNREADABLE. The bytes were there to digest and are not an
            # image the decoder will take — a truncated write, a renamed non-image. The
            # digest it already carries stays on the record, which is why this card is no
            # longer `blind` to D36's realign the way it was before the reorder.
            if _unprepared(item, exc, say):
                vanished.add(id(item))

    items = [i for i in items if id(i) not in vanished]
    if vanished and not items and not resumed:
        say("nothing to read: every card moved or was removed while the press was preparing. Press again.")
        return 1

    # ONE FIELD, AFTER THE PREPARE PASS. A card that failed to decode has just left
    # `STAGE_PENDING`, so this filter must be read here and not before it.
    # AN EMPTY SLOT IS NEVER SENT, ON ANY ENGINE. `--engine haiku` skips the free reader, so the check
    # runs here, before the send list is taken. `unread` carries the reason `cli/resolve.py` reads.
    # THE READS RUN ON A THREAD POOL (`match.luminance_p99_all`), and the answer rides on the item so the free
    # reader's `match.read` does not decode the same frame again (`Request.p99`).
    unchecked = [i for i in items if i.stage == STAGE_PENDING and not collect]
    for item, p99 in zip(unchecked, match.luminance_p99_all([Path(i.capture.photo) for i in unchecked])):
        item.p99 = p99
        if p99 is not None and p99 < match.EMPTY_SLOT_P99:
            # No best match yet: the free reader's one read below ranks it, when it runs at all.
            item.unread = match.Result(item.key, False, code=UNREAD_EMPTY_SLOT, detail="the slot holds no card", p99=p99)
            item.status = UNREAD_EMPTY_SLOT
            item.error = item.unread.detail
            item.stage = STAGE_EMPTY
    to_send = [i for i in items if i.stage == STAGE_PENDING]
    empties = [i for i in items if i.stage == STAGE_EMPTY]
    unreadable = [i for i in items if i.stage == STAGE_UNREADABLE]
    no_position = [i for i in items if not i.capture.has_position]

    # ------------------------------------------------------------------------ preflight
    payload_bytes = sum(_sized(i)[1] for i in to_send if _sized(i))
    chunks = max(1, -(-len(to_send) // batch.MAX_REQUESTS_PER_BATCH))
    say("")
    # WHAT THIS PRESS IS OVER, IN THE SENTENCE EVERY OTHER SITE USES. It said `capture dir` and
    # one path, which under a selection would be the scan root — `captures/cards` for a press
    # over box 3 — and therefore the least informative true line available. The sentence is
    # `Selection.sentence`, composed once so the report, the refusals and the screen cannot
    # describe one press three ways. `read` beside it is how many photographs were read, which
    # is the figure that says whether a selection did any narrowing after reading.
    say(f"selection       {selection.sentence(snapshot.inventory)}")
    if scanned != len(items):
        say(f"read            {scanned} photograph(s), narrowed to {len(items)}")
    say(f"photographs     {len(items)}")
    # COUNTED, NOT SUBTRACTED, and that is a repair the sentinel paid for. This read
    # `len(items) - len(to_send) - len(unreadable)`, and a card refused for want of a prompt
    # is neither of those — so every `unknown_game` and `unwritten_prompt` card in a
    # directory was reported to the operator as a CACHE HIT, on the one line they read to
    # decide whether the run is worth paying for. There is now a value that means cache hit.
    say(f"cache hits      {len([i for i in items if i.stage == STAGE_CACHED])}")
    for line in refused_cached:
        say(f"cache refused   {line}")
    if matcher_read:
        # THE PAID PRESS'S ASK. These cards were answered by the free reader. A paid press skips
        # them unless `--reread-matcher` asks to buy them again; either way the figure is here, so
        # the screen can show what the ask covers before it is turned on.
        say(f"matcher-read    {matcher_read} card(s) the free reader answered "
            f"({'being read again' if reread_matcher else 'skipped'} by this press)")
    if collect:
        say("collect         this run's sent cards. Nothing new is sent and nothing more is paid.")
    say(f"to send         {0 if collect else len(to_send)}")
    say(f"payload         {payload_bytes / 1_000_000:.1f} MB in {chunks} batch chunk(s)")
    # THE MATCHER-FIRST QUOTE (D180: money is named before it is spent). When the free reader is
    # prepared this is a MEASURED pass over the selection: the same read the press repeats, free
    # and bounded by the preflight's own timeout. A dry run over more than `match.MEASURE_MAX` cards
    # does not run it and states no count and no cost: nothing here is assumed. Before the index
    # exists every card is a certain second look, so that count needs no read.
    matcher_run: Optional[batch.BatchRun] = None
    second_look: List[Item] = list(to_send)
    measured = False
    ready = bool(free and (to_send or empties) and match.status()["ready"])
    # A DRY RUN OVER A LONG SELECTION STATES NOTHING, because the screen's request waits for it. A real
    # press runs in its own detached child and always counts. THE EMPTY SLOTS RIDE IN THE SAME READ,
    # for their best match; they are never accepted, so they stay out of `to_send` and the second look.
    uncounted = ready and args.dry_run and len(to_send) + len(empties) > match.MEASURE_MAX
    if ready and not uncounted:
        matcher_run = _run_matcher(to_send + empties, say)
        second_look = [i for i in to_send if i.unread is not None]
        measured = True
    if free and not uncounted:
        if measured:
            second_count = len(second_look)
            second_cost = _estimate(second_look)
        else:
            # NO INDEX: the pool rules send every card to the second look for certain.
            second_count = len(to_send) - match.preflight([_match_request(i) for i in to_send])["can_read"]
            share = Decimal(second_count) / Decimal(max(len(to_send), 1))
            second_cost = (_estimate(to_send) * share).quantize(Decimal("0.01"))
    retiring = [i for i in empties if retires_as_empty_slot(i, snapshot)]
    if not empties:
        say("empty slot      0")
    elif args.dry_run and not measured:
        say(f"empty slot      {len(empties)} photograph(s) show no card and are not sent; "
            f"the free read has not ranked them, so none is counted as retired")
    else:
        say(f"empty slot      {len(empties)} photograph(s) show no card and are not sent: "
            f"{len(retiring)} {'would be ' if args.dry_run else 'will be '}retired (dark and a weak match), "
            f"{len(empties) - len(retiring)} stay in the main queue")
    if uncounted:
        say("second look     counted when the run starts")
        # A MAXIMUM, NOT A SHARE: every card goes to the second look and takes every retry it may.
        ceiling = _ceiling(to_send, args.retry_budget)
        say(f"at most         ${ceiling}  if every card went to the second look")
    elif not collect:
        say(f"estimated cost  ${second_cost if free else _estimate(to_send)}")
    if free:
        # FREE FIRST, PAID ONLY ON THE LOW-CONFIDENCE CARDS. The pool rules refuse some cards
        # before any photograph is decoded, and those are counted here. The margin, the floor and
        # the look-alike guard judge the best answer, so they are counted only after the read.
        pre = match.preflight([_match_request(i) for i in to_send])
        basis = "measured" if measured else "certain"  # no index: every card is a certain second look
        say(f"engine          {engine} first, then haiku on the cards it cannot accept")
        if not uncounted:
            say(f"free read       {len(to_send) - second_count} of {len(to_send)} {basis}")
            say(f"second look     {second_count} of {len(to_send)} {basis}")
        say(f"can read        {pre['can_read']} of {len(to_send)} by the pool rules")
        for code, count in sorted(pre["unread"].items()):
            say(f"unread          {count} {code}")
    if args.crop and args.dry_run:
        # No detected box is stored anywhere (the finder runs at identify time), so a crop
        # cannot be priced without decoding: whole frames are the upper bound.
        say("crop            priced as whole frames")
    elif args.crop:
        # NAMED IN THE PREFLIGHT because it changes the bytes, and the preflight's whole job
        # is to say what is about to be sent. A refusal count of anything but zero is worth
        # seeing before spending: it means some cards are going as whole frames at whole-frame
        # cost, which is safe but is not what was asked for.
        #
        # TWO KINDS OF REFUSAL, AND THEY ARE NOT THE SAME FACT. Detection refusing means no
        # card was found in the frame and the operator should look at the photograph. The
        # guard refusing means a card WAS found and the box was not fit to cut to — a
        # rectangle inside the card, which is a detector finding rather than a rig one. A
        # single "sent whole" figure covering both would point at the wrong thing.
        #
        # THE DENOMINATOR IS THE SEND LIST AND THE LINE SAYS SO. It was every photograph in
        # the directory until 2026-09-12, because every photograph was prepared; hash-first
        # prepares only what is going, so these three figures now sum to `to send` and not to
        # `photographs`. The phrase `of the N being sent` is on the line rather than in a
        # comment on purpose — this is the figure an operator reads while deciding to spend,
        # and a denominator that changed silently is a published measurement rotting.
        not_found = len(to_send) - cropped - len(unfit)
        say(f"crop            to the detected card "
            f"— {cropped} cropped of the {len(to_send)} being sent"
            + (f", {not_found} sent whole (no card found)" if not_found else "")
            + (f", {len(unfit)} sent whole (box unfit to crop to)" if unfit else ""))
        # THE REASON, PER CARD, BEFORE ANY MONEY. `crop_refusal` writes a sentence rather
        # than a flag precisely so it can be read here; a count alone would tell the operator
        # that something was refused and nothing about what to do next.
        for item in unfit[:UNFIT_CROPS_SHOWN]:
            say(f"                {item.key}: {item.prepared.crop_refused}")
        if len(unfit) > UNFIT_CROPS_SHOWN:
            say(f"                and {len(unfit) - UNFIT_CROPS_SHOWN} more like it")
    say(
        f"prompt          {fingerprint}  (crop retry {prompt.retry_fingerprint()}, "
        f"rarity clause {prompt.rarity_fingerprint()})"
    )
    for name in sorted(fingerprints):
        if name != prompt.DEFAULT_PROFILE:
            say(f"                {fingerprints[name]}  ({name})")
    if free:
        say(f"model           {match.MODEL_FILENAME} {match.MODEL_SHA256[:12]}, then {prompt.MODEL}")
    else:
        say(f"model           {prompt.MODEL}")
    say("games")
    for line in _game_lines(items):
        say(line)

    # THE REFUSALS, ON SCREEN BEFORE ANY MONEY — standing where the `prompt mismatch`
    # warning stood until 2026-08-23, the day `ImageRequest` grew a strategy and the
    # comparison that warning printed stopped being true, which is how it promised to
    # retire. Two codes, two remedies, and the closing report counts every one of them
    # among the failures bound for the main queue: refused is not dropped.
    refused = [
        i
        for i in items
        if i.status in (batch.UNWRITTEN_PROMPT, batch.UNKNOWN_STRATEGY)
    ]
    unregistered = [i for i in items if i.status == UNKNOWN_GAME]
    if refused:
        names = ", ".join(sorted({str(i.strategy) for i in refused}))
        say(
            f"no prompt       {len(refused)} card(s) name {names}, which no profile in "
            f"identify/prompt.py answers — refused by name, NOT sent, NOT dropped. Write "
            f"the prompt, or fix the sidecar's `game`."
        )
    if unregistered:
        say(
            f"unknown game    {len(unregistered)} card(s) name a game not in the registry "
            f"— refused as {UNKNOWN_GAME}, NOT sent, NOT dropped. Fix the sidecar's `game`."
        )
    if unreadable:
        say(f"unreadable      {len(unreadable)} — these are NOT sent and NOT dropped:")
        for item in unreadable:
            say(f"                  {item.capture.photo.name}: {item.error}")
    if no_position:
        say(f"no position     {len(no_position)} -> main review queue, flagged no_position")
    recovered = [i for i in items if i.capture.source == sidecar.FROM_FILENAME]
    if recovered:
        say(f"position from filename: {len(recovered)}")
    claimed = [i for i in items if i.capture.rarity_claim]
    if claimed:
        # THIS LINE SAID "in the user turn" AND THAT STOPPED BEING TRUE the day the clause was
        # switched off. The preflight exists to say what a run is about to send before it
        # costs anything, so a stale sentence here is worse than no sentence: it describes
        # spending that is not happening, in the one place a reader checks precisely because
        # they are deciding whether to spend.
        #
        # What is true now: the claim is on the card, it is NOT in the prompt (see
        # `rarity_claim=None` above and the measurement cited there), and it still does its
        # other two jobs — the ladder cross-check at join time, and the chip narrowing on the
        # capture screen. Both happen without the model ever seeing it.
        say(
            f"rarity claims   {len(claimed)} card(s) carry a stack claim — NOT sent to the "
            f"model (measured and switched off); used by the ladder cross-check at join"
        )
    if getattr(args, "variant", None):
        flagged = [i for i in items if i.capture.variant_from_flag]
        kept = [
            i
            for i in items
            if i.capture.metadata_finish is not None and not i.capture.variant_from_flag
        ]
        say(
            f"--variant        {args.variant}: filled {len(flagged)} card(s) with no "
            f"recorded toggle; left {len(kept)} recorded toggle(s) alone"
        )
    say(f"store           {snapshot.queue_summary}")
    say("")

    if args.dry_run:
        say("--dry-run: nothing submitted, nothing written.")
        return 0

    if held_cleared:
        _queue_held(store, held_cleared, say)

    if free and to_send and not ready and not collect:
        args.failed_reason = "Matching is not prepared on this Mac. Press Prepare on the runs sheet first."
        args.failed_sentence = "Matching is not prepared on this Mac. Press Prepare on the runs sheet, then Identify Again."
        say("refused: the free reader is not prepared. Press Prepare on the runs sheet first: it "
            "downloads the model file and builds the fingerprints, once.")
        return 1

    # ------------------------------------------------------- claim what is about to be bought
    #
    # THE LAST FREE ACT BEFORE THE MONEY, AND THE ONLY THING THAT STOPS A DOUBLE INVOICE
    # (D174). Everything above this line is reads and decodes; everything below it can spend.
    # It is now the ONLY guard of any kind: `server/pipeline_routes.py:_busy_run` compared BOX
    # numbers, there is no longer a box on that route to compare, and a press over a pile
    # spanning two drawers was invisible to it in both directions anyway. Keyed by the cards
    # rather than by the drawer, in the one command every press goes through — the screen's, a
    # terminal's and an agent's.
    #
    # THE CHECK AND THE WRITE ARE ONE TRANSACTION AND THE SEND LIST IS RECOMPUTED INSIDE IT.
    # `to_send` was decided by the consult pass above, against a snapshot read before the
    # prepare pass — on 678 photographs that is a minute of decoding ago. Two presses can both
    # reach here believing they are first, so the intersection is computed against claims read
    # under the lock and the row is written before it is released. See `store/submissions.py`.
    claim = None
    by_key = {item.key: item for item in items}
    changed_own: set = set()  # a resume's own cards that changed while it prepared
    # THIS RUN'S OWN CARDS, when it has a send on record. `own` is keyed by the place each was sent as.
    own: Dict[str, Item] = {}
    sent_before: Dict[str, dict] = {}
    unproven: Dict[str, str] = {}  # places whose card cannot be shown to be the one sent, and why
    if resumed or unconfirmed:
        sent_before = prior.get("sent_cards") or {}
        if not sent_before:
            sent_before, unproven = _records_by_photograph(args.run_dir, prior.get("submitted"), items)
        own = _same_cards(items, sent_before)
        for key in sorted(unproven, key=submissions.by_position):
            say(f"no card         {key}: {unproven[key]}. An answer for it is kept with the run and written "
                f"to no card. A new press reads the card.")
    # Places a send got no reply for that this run no longer holds, answered or released: each may be billed.
    settled_unsure: set = set()
    if resumed and unconfirmed:
        # A PLACE STOPS BEING UNCONFIRMED when the store has its answer, or when the operator released
        # the claim that held it: they checked the console, and this resume may send it. Either way
        # that first send may be billed, so the run keeps it on record.
        released = snapshot.submissions.released_by_operator(Path(args.run_dir).name)
        settled_unsure = {
            key for key in unconfirmed
            if key in own and (own[key].cached or {key, own[key].key} & released)
        }
        unconfirmed -= settled_unsure
    unsure_items = [own[key] for key in sorted(unconfirmed) if key in own]
    unsure = {id(item) for item in unsure_items}
    to_send = [item for item in to_send if id(item) not in unsure]

    def say_unsure() -> None:
        """What becomes of the cards whose send got no reply, once every answer in hand is applied."""
        still = [i for i in own.values() if id(i) in unsure]
        lost_retry = sum(1 for i in still if i.identification is not None)
        waiting = len(still) - lost_retry
        if lost_retry:
            say(f"not confirmed   the second read of {lost_retry} card(s) got no reply, so it may be billed. Their "
                f"first answer is kept, so they are not held, and a new press does not send them again.")
        if waiting:
            say(f"send not confirmed: {waiting} card(s) from an earlier send stay held and are not "
                f"sent again. When this run has ended, check the Anthropic console, unlock the cards on #/runs "
                f"and resume once more to send them.")

    if not resumed:
        say_unsure()
    candidates = {item.key: item.photo_sha256 for item in to_send + unsure_items}
    # A RESUME WITH NOTHING LEFT TO CLAIM still comes through here: its own old claim is let go, and a
    # process that still runs it is still refused.
    if candidates or resumed:
        with store.write() as claiming:
            # A card undone or re-shot while this press prepared is not the card that was read: not bought.
            changed = [
                i for i in to_send
                if i.capture.has_position and _card_at(claiming.inventory, i.key) != i.card
            ]
            mine = {id(i) for i in own.values()}
            for item in changed:
                candidates.pop(item.key, None)
                again = " again" if id(item) in mine else ""
                say(f"                {item.key}: this card changed while the press was preparing, so it is not sent{again}")
            out_of_date = {id(i) for i in changed}
            to_send = [i for i in to_send if id(i) not in out_of_date]
            # NOT READ, SO NOT SAVED. A resume's own card stays: an answer already paid for still lands.
            changed_own = out_of_date & mine
            items = [i for i in items if id(i) not in out_of_date - mine]
            claim, conflicts = claiming.submissions.claim_or_refuse(
                candidates,
                claiming.cache,
                # THE DELIBERATE RE-READS, WHICH ARE CACHE HITS BY CONSTRUCTION. Without this
                # the recompute would drop every `--reidentify-stale` target from the claim and
                # the run would submit cards nothing was holding.
                force=stale_targets | still_due | {item.key for item in unsure_items},
                # THE RUN'S VERDICT ON A HIT: one the parser refuses is a miss, so it is claimed.
                accepts=lambda key, entry: cached_refusal(by_key[key], entry) is None,
                # A RESUME IS THIS RUN CONTINUING. `--run-dir` re-enters a run that already
                # claimed these cards, so its own stale claim is the first thing this would
                # collide with; naming it releases that run's claims and nobody else's.
                resuming=(Path(args.run_dir).name if getattr(args, "run_dir", None) else None),
                capture_dir=_recorded_dir(roots),
                # THE SAME CHOICE THE CONSULT PASS MADE. Recomputing without it would drop every
                # re-read card from the claim and bill them with nothing holding them.
                reread_matcher=reread_matcher,
            )
            # A RESUME'S CLAIM IS NAMED AS IT IS MADE: a claim with no run reads as never sent.
            if claim is not None and getattr(args, "run_dir", None):
                claiming.submissions.attach_run(claim.receipt, Path(args.run_dir).name)
            if conflicts:
                # NOTHING WAS WRITTEN, so leaving the block commits nothing — `Rows.changes()`
                # finds no diff. The refusal is the answer and the run is not created: a press
                # refused here has cost a preflight and not a run directory.
                args.failed_reason = (f"Another send already holds these cards. "
                                      f"{submissions.conflict_sentence(conflicts)}")
                args.failed_sentence = "Another send already holds these cards. Watch that run, then press Identify Again."
                say("")
                say("refused: these cards are already claimed by a live submission.")
                say(f"  {submissions.conflict_sentence(conflicts)}")
                say("")
                say(
                    "Two live batches over one card is two invoices for one answer. Watch that "
                    "run, or unlock its cards on #/runs if its holder is gone."
                )
                return 1
        if claim is None and to_send:
            # THE RECOMPUTE EMPTIED THE SEND LIST: every card this press was going to buy
            # became a cache hit while it was preparing, which means another run finished and
            # banked the answers. Nothing is claimed because nothing is being bought.
            say("")
            say(
                f"every one of the {len(to_send)} card(s) this run was going to send is now "
                f"answered in the store — another run banked them while this one was preparing. "
                f"Nothing is being submitted."
            )
            unclaimed: set = set()
            for item in to_send:
                entry = store.read().cache.reusable(
                    item.key, item.photo_sha256 or "", reread_matcher=reread_matcher
                )
                if entry is None:
                    unclaimed.add(item.key)
                    continue
                why = cached_refusal(item, entry)
                if why is not None:
                    say(f"cache refused   {item.key}: {why}; no claim holds it, so read on the next press")
                    unclaimed.add(item.key)
                    continue
                _adopt_cached(item, entry, fingerprints)
            to_send = [i for i in to_send if i.stage == STAGE_PENDING and i.key not in unclaimed]
        elif claim is not None and any(item.key not in claim.keys for item in to_send):
            # NARROWED, NOT REFUSED. Same cause as above and a partial version of it: the cards
            # the recompute dropped take the answer the store now owns, and the send list
            # becomes exactly what was claimed — which is the property the claim's whole
            # meaning rests on, asserted here rather than assumed.
            held = set(claim.keys)
            adopted = 0
            unclaimed: set = set()
            for item in list(to_send):
                if item.key in held:
                    continue
                entry = store.read().cache.reusable(
                    item.key, item.photo_sha256 or "", reread_matcher=reread_matcher
                )
                if entry is None:
                    continue
                why = cached_refusal(item, entry)
                if why is not None:
                    say(f"cache refused   {item.key}: {why}; not in this claim, so read on the next press")
                    unclaimed.add(item.key)
                    continue
                _adopt_cached(item, entry, fingerprints)
                adopted += 1
            to_send = [i for i in to_send if i.stage == STAGE_PENDING and i.key not in unclaimed]
            say("")
            say(
                f"claim           {len(claim.keys)} card(s) held under {claim.receipt}; "
                f"{adopted} dropped from the send — answered in the store since the preflight"
            )
        elif claim is not None:
            say(f"claim           {len(claim.keys)} card(s) held under {claim.receipt}")

    if not items and not resumed:
        say("nothing to read: every card changed while the press was preparing. Press again.")
        return 1

    # ------------------------------------------------------------------------- the run
    run_dir = (
        runs.open_run(args.run_dir)
        if getattr(args, "run_dir", None)
        else runs.create(args.label or _default_label(selection, roots))
    )
    # THE SCOPE, WITH THE BOX'S TRUE INDEX IN IT (D145). Written before anything is
    # submitted, so a run that dies mid-batch still records which drawer it was over.
    scope = _scope_for(items, snapshot.inventory)
    if scope is not None and not collect:
        run_dir.set(scope=scope)
    # AND WHAT WAS ASKED FOR, BESIDE WHAT WAS FOUND. `scope` answers which drawer this run's
    # cards are in and is derived from the cards; this answers what the press named, which no
    # reader can reconstruct — a press over the store that swept up only box 3 and a press aimed
    # at box 3 leave the same `scope` and different selections.
    if not collect:
        run_dir.set(selection=selection.describe())
    # AND WHICH CARDS THIS RUN SET OUT TO READ, BESIDE BOTH OF THOSE. `selection`
    # is the query and `scope` is the drawer it turned out to touch; neither says which
    # position keys were left to read this run — a cache-hit-heavy selection
    # can process 678 cards and leave 214, and nothing before this recorded that 214 anywhere
    # a caller could read without opening `identifications.json`. `to_send` is already final
    # here: the claim negotiation above (D174) has already narrowed it against cards another
    # run banked in the meantime. The list is not what was billed: it also holds cards the free
    # reader matched and cards that were never sent (D188).
    #
    # WRITTEN BEFORE ANYTHING IS SUBMITTED, like `scope` above: a run that dies mid-batch
    # still records what it was over. It is not the run's card list:
    # `--run <name>` reads `Run.answered_keys`.
    # A resume keeps the first send's record: it names the cards this run is over.
    # Written with the pruned `unconfirmed` below, so an early return cannot lose a send that may be billed.
    # `--force-resubmit` drops every unconfirmed place to send it again, and the first send may be billed.
    billed_before = set(run_dir.manifest.get("may_be_billed") or []) | settled_unsure
    if args.force_resubmit:
        billed_before |= set(prior.get("unconfirmed") or [])
        # So is a batch that was taken and never saved: this send drops it, and it was paid for.
        if set(runs.out_ids(prior.get("batch_ids") or [], prior)) - set(prior.get("banked") or []):
            billed_before |= set(prior.get("sent_cards") or prior.get("submitted") or [])
    if not resumed:
        billed_before |= flying
    free_answers: Dict[int, batch.Outcome] = {}
    # Each card's place as the claim names it, taken before a resume renames it to the place it was sent as.
    claimed_as = {id(item): item.key for item in items}
    if not resumed:
        run_dir.set(
            submitted=sorted(item.key for item in to_send + unsure_items),
            sent_cards={item.key: _send_record(item) for item in to_send + unsure_items},
            held_for_review=len(held_cleared),  # queued unread, so no screen says every card was cached
            # The cards `submitted` leaves out as answered from the store, `{place: card name}`. No answers
            # file names them until the press ends, and a run is counted and placed in its boxes before that.
            already_answered={
                item.key: item.card[0] if item.card else item.photo_sha256 for item in items if item.cached
            },
            # The same cards as a send record names them, so a resume can bring them back into the run.
            answered_cards={item.key: _send_record(item) for item in items if item.cached},
            unconfirmed=sorted(unconfirmed),
            may_be_billed=sorted(billed_before),
            retried={},
            batches_before=len(run_dir.batch_ids),
            batched=0,  # how many of `sent_cards` a batch holds
            failed_reason=None,
            failed_sentence=None,
            not_sent=[],
            sending=False,
            in_flight=[],  # a record that holds this key names each create itself (`runs.in_flight`)
            resent=[],  # places in `may_be_billed` that a batch of this send has taken since
            left_waiting=[],  # places a collect gave back with no answer
            uncounted=[],  # places no open count holds: a failed read, a card gone before its save, a free match
            second_read_due={},
            written=[],
            # A matched run's read stays open: without it the earlier match reads as finishing this send.
            read_open=bool(run_dir.manifest.get("joined") and run_dir.manifest.get("read_open")),
        )
        _set_open_counts(run_dir, failed=0)
    else:
        run_dir.set(
            unconfirmed=sorted(unconfirmed), may_be_billed=sorted(billed_before), sending=False,
            # A collected run is resumed only for a create that never ended, and it is out again.
            **({"collected": False} if run_dir.collected else {}),
        )
        mine = {id(i) for i in own.values()}
        others = [i for i in items if i.stage == STAGE_PENDING and id(i) not in mine]
        for item in others:
            item.stage = STAGE_OTHER
            if item.key not in unproven:  # named above, with why
                say(f"                {item.key}: not one of this run's cards, so this resume leaves it unread")
        if claim is not None and others:
            with store.write() as narrowing:
                narrowing.submissions.drop_keys([i.key for i in others], receipt=claim.receipt)
        to_send = [i for i in to_send if i.stage == STAGE_PENDING]
        if matcher_run is not None:
            free_answers = {
                id(i): matcher_run.outcomes[_custom_id(i.key)]
                for i in to_send
                if _custom_id(i.key) in matcher_run.outcomes
            }
        # Each card goes back under the place it was sent as, which is what its answer is named by.
        for key, item in own.items():
            if "cid" not in sent_before[key]:
                item.card = None
            if item.capture.has_position:
                box, index = key.split("/")
                item.capture = replace(item.capture, box=int(box), index=int(index))
    record_send = {} if collect else dict(
        capture_dir=_recorded_dir(roots),
        prompt_fingerprint=fingerprint,
        retry_fingerprint=prompt.retry_fingerprint(),
        rarity_fingerprint=prompt.rarity_fingerprint(),
        model=prompt.MODEL,
        flags={
            "max_edge": args.max_edge,
            "retry_budget": args.retry_budget,
            "reidentify_stale": reidentify,
            "force_resubmit": bool(args.force_resubmit),
            "variant": getattr(args, "variant", None),
            "engine": engine,
            "reread_matcher": reread_matcher,
        },
    )
    run_dir.set(**record_send)
    say(f"run             {run_dir.directory}")
    args.made_run_dir = str(run_dir.directory)

    # THE CLAIM LEARNS ITS RUN'S NAME, and this is the second of the two tiny transactions
    # `Submissions.attach_run` argues for. It cannot be folded into the claim above: the claim
    # has to be written BEFORE `runs.create`, or a press refused on intersection leaves an
    # empty run directory on `#/runs`. This write failing is harmless — the claim still holds,
    # still blocks and still releases; the screen just draws it without a run name.
    if claim is not None:
        with store.write() as naming:
            naming.submissions.attach_run(claim.receipt, run_dir.name)

    # Keyed by the SUBMITTED id, not the store key: outcomes come back named by
    # custom_id, and building the lookup through the same translation is what lets
    # `_apply` stay a plain dict.get with nothing to decode.
    items_by_key = {
        _custom_id(item.key): item for item in (own.values() if resumed else items)
    }
    usage_in = usage_out = 0

    # THE GAME EACH CARD WAS SENT UNDER, written to the manifest before every submission. A
    # reattached answer was read under that game's prompt, whatever the sidecar says now.
    sent_games = dict(run_dir.manifest.get("sent_games") or {})
    retried = dict(run_dir.manifest.get("retried") or {})
    # Every place this run's send named. A run that recorded no card identities names them in `submitted`
    # alone, and a card that is gone is in no selection.
    sent_keys = set(sent_before) | set(prior.get("submitted") or [] if resumed else [])
    # Sent places whose card is gone, with the answer paid for where one came back.
    gone: Dict[str, Optional[dict]] = {key: None for key in sorted(sent_keys) if resumed and key not in own}

    def not_sent_places() -> set:
        return set(run_dir.manifest.get("not_sent") or [])

    def note_sent(sent, unsaved: Sequence[Item] = ()) -> None:
        """Record the cards a paid create is about to name, and `unsaved`, the free reader's matches
        beside them. From here an open count holds each card of `sent`, so none of them is given back
        any more. None holds an `unsaved` one, and `uncounted` says so: a later press that reads it
        takes nothing off the cards still out (`server/pipeline_routes.py` `_read_since`)."""
        places = {i.key for i in sent}
        sent_games.update({i.key: i.game for i in sent})
        held = run_dir.manifest
        run_dir.set(
            sent_games=sent_games,
            not_sent=sorted(not_sent_places() - places),
            left_waiting=sorted(set(held.get("left_waiting") or []) - places),
            uncounted=sorted(set(held.get("uncounted") or []) - places | {i.key for i in unsaved}),
        )

    def note_not_sent(cards, custom_ids) -> List[Item]:
        """Record the cards of `cards` that no create was taken for. A definite outcome only."""
        going = set(custom_ids)
        never = [i for i in cards if _custom_id(i.key) in going]
        run_dir.set(not_sent=sorted(not_sent_places() | {i.key for i in never}))
        return never

    def reopen() -> None:
        if run_dir.collected:
            run_dir.set(collected=False)  # a second send of a finished run is out again

    got: List[str] = []  # the batches whose answers this process holds

    def note_batch(batch_id: str, **counted) -> None:
        # ONE WRITE: a stop between two would leave a batch whose cards read as never sent.
        run_dir.add_batch_id(batch_id, in_flight=[], **counted)  # this create was answered
        reopen()

    def open_counts() -> List[int]:
        """Cards read, out and not sent, as the run records them now."""
        counts = run_dir.manifest.get("counts") or {}
        return [counts.get(name, 0) for name in runs.OPEN_COUNTS]

    def marking(cards: Sequence[Item], on_submit):
        """`on_submit` for one send of `cards`, which keeps the record true wherever the process stops:
        it notes the places of each create (`runs.in_flight`), and moves the open counts with them."""
        chunk: List[Item] = []

        def creating(custom_ids) -> None:
            going = set(custom_ids)
            chunk[:] = [i for i in cards if _custom_id(i.key) in going]
            run_dir.set(in_flight=sorted(i.key for i in chunk))
            # A card with no answer is no longer "not sent": a create that never ends is not confirmed.
            read, out, unsent = open_counts()
            _set_open_counts(run_dir, read, out, max(0, unsent - sum(i.identification is None for i in chunk)))

        def taken(batch_id: str) -> None:
            # A place this batch takes no longer waits, and one that may be billed is now in a batch.
            places = {i.key for i in chunk}
            counted: Dict[str, List[str]] = {}
            billed_again = places & set(run_dir.manifest.get("may_be_billed") or [])
            if billed_again:
                counted["resent"] = sorted(billed_again | set(run_dir.manifest.get("resent") or []))
            on_submit(batch_id, **counted)
            # A card sent for a second read is counted as out until that read is in.
            read, out, unsent = open_counts()
            again = sum(i.identification is not None for i in chunk)
            _set_open_counts(run_dir, max(0, read - again), out + len(chunk), unsent)

        taken.creating = creating
        return taken

    def out_now() -> List[str]:
        return runs.out_ids(run_dir.batch_ids, run_dir.manifest)

    def under() -> str:
        return f" under {claim.receipt}" if claim is not None else ""

    def note_unconfirmed(cards, exc: batch.UnconfirmedSend) -> List[Item]:
        out = [i for i in cards if _custom_id(i.key) in set(exc.custom_ids)]
        unconfirmed.update(i.key for i in out)
        unsure.update(id(i) for i in out)
        run_dir.set(unconfirmed=sorted(unconfirmed))
        reopen()
        say(f"send not confirmed: {exc}")
        return out

    def may_be_bought() -> List[str]:
        return [claimed_as[id(i)] for i in items if id(i) in unsure]

    saved_first: Dict[str, dict] = {}  # {photograph digest: the answer a save before a retry wrote}
    disagreements: List[dict] = []
    released_early = 0

    def read_with(item: Item) -> str:
        """The prompt hash recorded for this card's answer: its own profile's. The default covers the
        one answer that arrives without a strategy of its own: a reattached result for a card whose
        sidecar no longer names one, which `_collect` parsed under the default for the same reason."""
        return fingerprints.get(item.strategy, fingerprint)

    def save_before_retry(sending: Sequence[Item]) -> None:
        """Save every answer in hand before a retry is sent and waited on, and let go of the cards the
        retry does not hold. The run's `identifications.json` is written once, at the end: a run reads
        as finished once that file exists (`pipeline_routes._record_written`)."""
        nonlocal released_early
        again = {id(i) for i in sending}
        due = {i.photo_sha256: i.identification for i in sending if i.identification is not None and i.photo_sha256}
        if due:
            run_dir.set(second_read_due={**(run_dir.manifest.get("second_read_due") or {}), **due})
        rows: List[tuple] = []
        done: set = set()
        read_prints([i for i in items if i.stage == STAGE_PENDING])
        with store.write() as writable:
            for item in items:
                if item.stage != STAGE_PENDING or item.identification is None:
                    continue  # no answer, or one the store already holds
                # `_land` moves an item to where its card stands, and the retry is named by the place it
                # was sent as, so the move is made on a copy.
                there = replace(item)
                if not _land(writable.inventory, there):
                    continue
                if saved_first.get(item.photo_sha256) != item.identification:
                    _record_card(writable, there)
                    clash = _record_answer(
                        writable, there, run_dir.name, read_with(there), sent_games.get(item.key, item.game)
                    )
                    if clash:
                        disagreements.append(clash)
                    if item.photo_sha256:
                        saved_first[item.photo_sha256] = item.identification
                    card = _saved_identity(writable.inventory, there)
                    rows.append((card["cid"], card["capture_id"]))
                if id(item) not in again:
                    done.add(there.key)
            if claim is not None and done:
                released_early += writable.submissions.drop_keys(done, receipt=claim.receipt)
        written = [tuple(row) for row in run_dir.manifest.get("written") or []]
        run_dir.set(written=list(dict.fromkeys(written + rows)))
        # THE RETRY IS WAITED ON WITH THE RUN OPEN, so the record says what is read before it goes out.
        ran = set(run_dir.manifest.get("sent_cards") or sent_before)
        unsent = not_sent_places() | {i.key for i in sending}
        _set_open_counts(
            run_dir,
            read=sum(1 for i in items if i.key in ran and i.identification is not None),
            out=sum(1 for i in unanswered if i.key not in unsent),  # taken by a resume's send, not collected
            unsent=sum(1 for i in items if i.key in unsent and i.identification is None),
        )
        run_dir.set(read_open=True)

    def send(cards, read_free: Sequence[Item] = (), saving: bool = False) -> bool:
        """The first paid read of `cards`. False where it did not answer. `read_free` holds the
        cards the free reader answered beside them, which no save has written yet. `saving` is a
        resume with answers in hand: nothing is given back here, as its save lets go of what it
        writes and holds the rest."""
        nonlocal usage_in, usage_out
        note_sent(cards, read_free)
        rounds = len(run_dir.batch_ids)
        read_before = (run_dir.manifest.get("counts") or {}).get("cards_read", 0)
        # True from here until the outcome is recorded: a process killed during the create leaves it.
        run_dir.set(sending=True, in_flight=[])
        _set_open_counts(run_dir, read_before, open_counts()[1], len(cards))
        try:
            requests = _requests(cards, with_crops=False, say=say)
            sizes = batch.chunk_sizes(requests)

            def note_chunk(batch_id: str, **counted) -> None:
                if sizes:
                    counted["batched"] = int(run_dir.manifest.get("batched") or 0) + sizes.pop(0)
                note_batch(batch_id, **counted)

            first = len(run_dir.batch_ids)
            result = batch.run_batch(requests, log=say, on_submit=marking(cards, note_chunk))
            got.extend(run_dir.batch_ids[first:])
        except batch.UnconfirmedSend as exc:
            out = note_unconfirmed(cards, exc)
            never = note_not_sent(cards, exc.never_sent)
            run_dir.set(sending=False)
            if saving:
                return False
            _set_open_counts(run_dir, read_before, len(cards) - len(out) - len(never), len(never))
            waiting = 0
            if claim is not None:
                # WHAT WAS NEVER BOUGHT IS LET GO: a card never sent, or read free here.
                with store.write() as narrowing:
                    narrowing.submissions.drop_keys(
                        [claimed_as[id(i)] for i in [*never, *read_free]], receipt=claim.receipt
                    )
                    waiting = len(narrowing.submissions.get(claim.receipt).key_set - set(may_be_bought()))
            say(f"                  The service may have taken {len(out)} card(s), so they stay held{under()}.")
            if waiting:
                say(f"                  {waiting} more card(s) under that claim were sent and are not saved yet. "
                    f"Resume first with --run-dir {run_dir.directory}: it saves them and lets them go. "
                    f"Unlocking them before that lets a press pay for them again.")
            if never:
                say(f"                  {len(never)} card(s) were never sent. A resume that names the cards sends "
                    f"them: {_resume_naming(run_dir, [i.key for i in never])}")
            say("                  Check the Anthropic console for the batch, then unlock the cards on #/runs "
                "to send again those that may have been taken.")
            return False
        except batch.BatchError as exc:
            args.failed_reason = f"The cards could not be sent: {exc}"
            args.failed_sentence = batch.refusal_sentence(exc)
            # With no new batch id, no card of this call was taken.
            taken = len(run_dir.batch_ids) > rounds
            never = note_not_sent(cards, exc.never_sent if taken else [_custom_id(i.key) for i in cards])
            run_dir.set(sending=False)
            say(f"identification did not {'finish' if out_now() else 'run'}: {exc}")
            if not saving:
                _set_open_counts(run_dir, read_before, len(cards) - len(never), len(never))
                _give_back_unspent(claim, run_dir, store, say, may_be_bought())
                if never and out_now():
                    say(f"                  {len(never)} of them were never sent. Once every batch that is out has "
                        f"been collected, send those with {_resume_naming(run_dir, [i.key for i in never])}")
            return False
        run_dir.set(sending=False)
        _apply(items_by_key, result)
        usage_in += result.usage.input_tokens
        usage_out += result.usage.output_tokens
        return True

    existing = [] if lapsed else out_now()
    if lapsed:
        got.extend(run_dir.manifest.get("banked") or [])
    unanswered: List[Item] = []  # a resume's send that did not answer, beside answers it has to save
    still_out: List[Item] = []  # in a batch that was taken and has not answered
    never_sent: List[Item] = []  # no create was taken for them, and this process does not send them
    collect_failed = False  # a later batch of a resume could not be collected
    answers: Dict[str, int] = {}  # how many collected batches answered each submitted id
    if resumed:
        if existing:
            say(f"reattaching to {len(existing)} unfinished batch(es) — results keep for 29 days")
        answered_ids: Dict[str, batch.Outcome] = {}
        # {custom_id: strategy} for every place this send named: the profile of the game it was sent
        # as, whatever the card says now, and for a card that is gone too. A manifest with no game
        # falls back to today's sidecar. An id outside the mapping parses under the default profile.
        strategies: Dict[str, str] = {}
        for key in sent_keys:
            game = sent_games.get(key)
            if game in games.keys():  # noqa: SIM118 - a module function, not a dict
                strategy = str(games.get(game)["prompt"])
            else:
                strategy = getattr(own.get(key), "strategy", None)
            if strategy is not None:
                strategies[_custom_id(key)] = strategy
        # ONE BATCH AT A TIME, so a retry's result lands over the round before it, as it did live.
        for batch_id in existing:
            try:
                result = batch.collect_batches(
                    [batch_id],
                    strategies=strategies,
                    log=say,
                )
            except batch.BatchError as exc:
                say(f"reattach failed: {exc}")
                if not answered_ids:
                    _give_back_unspent(claim, run_dir, store, say, may_be_bought())
                    return 1
                # WHAT THE EARLIER BATCHES ANSWERED IS SAVED, or releasing the claim buys it again.
                collect_failed = True
                break
            for custom in result.outcomes:
                answers[custom] = answers.get(custom, 0) + 1
                if custom in items_by_key and not items_by_key[custom].cached:
                    items_by_key[custom].engine = cache_mod.ENGINE_HAIKU
            _apply(items_by_key, result)
            got.append(batch_id)
            answered_ids.update(result.outcomes)
            usage_in += result.usage.input_tokens
            usage_out += result.usage.output_tokens
        for key in gone:
            outcome = answered_ids.get(_custom_id(key))
            if outcome is not None and outcome.identification is not None:
                gone[key] = dict(outcome.identification.raw)
        # THE MARKER SURVIVES A RESUME: the matcher's reason and pick were written to the
        # manifest before the batch was submitted, and this process never ran the matcher.
        held = {
            row["key"]: row
            for row in run_dir.manifest.get("second_look") or []
            if isinstance(row, dict) and "key" in row
        }
        for item in items:
            row = held.get(item.key)
            if row is not None and item.held_second_look is None:
                item.held_second_look = {k: v for k, v in row.items() if k != "key"}
        # A retry this run already bought is not bought again.
        for key, row in retried.items():
            if key in own:
                own[key].retries = row["retries"]
                own[key].retry_reasons = list(row["reasons"])
        # A RECORD WITH NO `in_flight` KEY, STOPPED IN A SEND, cannot say which part of it was taken. A card a
        # collected batch answered was taken. One that no batch answered may have been, so it is not confirmed.
        if prior.get("sending") and "in_flight" not in prior and not collect_failed:
            recorded = set(prior.get("unconfirmed") or [])  # a lost reply the run itself wrote down
            for key, item in own.items():
                if item.stage != STAGE_PENDING:
                    continue
                if answers.get(_custom_id(key)):
                    if item.identification is not None and key not in recorded and item.photo_sha256 not in second_due:
                        unsure.discard(id(item))
                        unconfirmed.discard(key)
                # After a free read, only the cards of its second look were ever sent.
                elif item.identification is None and key not in not_sent_places() and (not held or key in held):
                    unsure.add(id(item))
                    unconfirmed.add(key)
        # WHAT NO BATCH HOLDS: the free reader's matches, then whatever was never sent.
        unsent = [i for i in to_send if _custom_id(i.key) not in answered_ids and id(i) not in unsure]
        if not existing and not unsent and unsure:
            say("send not confirmed: this run's send got no usable reply, so there is nothing to collect. "
                "Check the Anthropic console for the batch, then unlock the cards on #/runs.")
            return 1
        say_unsure()
        read_free = []
        for item in unsent:
            found = free_answers.get(id(item))
            if found is not None:
                _apply({found.custom_id: item}, batch.BatchRun(outcomes={found.custom_id: found}))
                read_free.append(item)
        rest = [i for i in unsent if i.identification is None]
        if collect_failed:
            # NOTHING IS SENT: a card with no answer here may be in the batch that did not come. It is
            # still out, and so is a card whose paid retry no collected batch answered.
            free_read = {id(i) for i in read_free}
            waited = [
                i for i in own.values()
                if i.stage == STAGE_PENDING and id(i) not in unsure and id(i) not in free_read
                and answers.get(_custom_id(i.key), 0) <= i.retries
            ]
            never_sent = [i for i in waited if i.key in not_sent_places()]
            still_out = [i for i in waited if i.key not in not_sent_places()]
            rest = []
        elif collect and rest:
            # WHAT WAS NEVER SENT IS NOT BOUGHT HERE. It is left unread and its claim goes with the save.
            for item in rest:
                item.stage = STAGE_OTHER
            run_dir.set(left_waiting=sorted(
                # Past the keeping time, a card whose first answer is saved and whose second is lost is read.
                {i.key for i in rest if not (lapsed and i.photo_sha256 in second_due)}
                | set(run_dir.manifest.get("left_waiting") or [])))
            # A released card had a send with no reply: nothing shows that the service did not take it.
            taken = {id(own[key]) for key in billed_before if key in own}
            maybe = sum(1 for item in rest if id(item) in taken)
            if lapsed:
                say(f"not collected   {len(rest)} card(s) of this run have no answer that is still kept. They are "
                    f"waiting again, and a new press reads them.")
            elif maybe:
                say(f"not confirmed   {maybe} card(s) of this run were sent with no reply, so they may be billed. "
                    f"They are waiting again, and a new press reads them.")
            if not lapsed and len(rest) > maybe:
                say(f"never sent      {len(rest) - maybe} card(s) of this run were never sent. They are waiting "
                    f"again, and a new press reads them.")
            rest = []
        saving = bool(answered_ids or read_free)
        if rest and not send(rest, read_free, saving):
            if not saving:
                return 1
            # WHAT WAS COLLECTED IS STILL SAVED. The cards this send did not answer stay held.
            unanswered = [i for i in rest if id(i) not in unsure]
    elif to_send and free:
        # THE FREE READ WAS TAKEN IN THE PREFLIGHT, over the selection before the claim could
        # narrow it, so only the cards still in this press are applied.
        live = {_custom_id(i.key) for i in to_send}
        _apply(items_by_key, batch.BatchRun(
            outcomes={k: v for k, v in matcher_run.outcomes.items() if k in live}
        ))
        read_count = sum(1 for i in to_send if i.identification is not None)
        second = [i for i in to_send if i.identification is None]
        # THE RECEIPT'S FIGURES, in the manifest the runs sheet reads: how many the free reader
        # matched, and which cards went to the second look and why. Written before the paid
        # batch, so a run that dies later still says what the free read did.
        run_dir.set(
            matched=read_count,
            second_look=[
                {"key": item.key, **_second_look_record(item)}
                for item in second
                if item.unread is not None
            ],
        )
        say(f"read            {read_count} of {len(to_send)} by the free reader; "
            f"{len(second)} go to the second look")
        for item in second:
            if item.unread is not None:
                say(f"                {item.key}: {item.unread.code} - {item.unread.detail}")
        if second and not send(second, [i for i in to_send if i.identification is not None]):
            return 1
    elif to_send and not send(to_send):
        return 1

    # --------------------------------------------------------------------- retry rounds
    no_crop: set = set()
    for attempt in range(1, 1 if (collect or collect_failed) else args.retry_budget + 1):
        wanted = []
        crop_asked = set()
        for item in items:
            # ONLY WHAT THIS RUN SENT CAN BE RE-SENT. `cached or prepared is None` said the
            # same thing by naming two of the three ways out; under hash-first a refused card
            # and a cache hit are both unprepared, so the field says it directly. A card that
            # came back errored is still `STAGE_PENDING` — the stage is where the PREFLIGHT
            # left it, and the model's answer is `status`.
            if item.stage != STAGE_PENDING or item.retries >= attempt:
                continue
            if id(item) in unsure or id(item) in no_crop or id(item) in changed_own:
                continue
            # AN ANSWER READ UNDER THE GAME THE CARD HAD goes to Review, so no second read is bought for it.
            if item.identification is not None and sent_games.get(item.key, item.game) != item.game:
                continue
            retry, crop, reason = _needs_retry(item)
            if retry:
                item.retries = attempt
                item.retry_reasons.append(reason)
                wanted.append(item)
                if crop:
                    crop_asked.add(_custom_id(item.key))
        if not wanted:
            break
        say("")
        say(f"retry {attempt}/{args.retry_budget}: {len(wanted)} card(s) "
            f"({', '.join(sorted({r for i in wanted for r in i.retry_reasons}))})")
        requests = _requests(wanted, with_crops=bool(crop_asked), say=say)
        # A CARD THAT ASKED FOR A CROP AND HAS NONE WOULD BE THE SAME REQUEST, BILLED AGAIN.
        bare = {r.custom_id for r in requests if r.custom_id in crop_asked and not r.regions}
        for item in wanted:
            if _custom_id(item.key) in bare:
                item.retries = attempt - 1
                item.retry_reasons.pop()
                no_crop.add(id(item))
                say(f"  {item.key}: nothing to crop to, so the same picture is not sent again")
        requests = [r for r in requests if r.custom_id not in bare]
        if not requests:
            break
        going = {r.custom_id for r in requests}
        sending = [i for i in wanted if _custom_id(i.key) in going]
        note_sent(sending)
        rounds = len(run_dir.batch_ids)

        def note_retry(batch_id: str, sending: List[Item] = sending, **counted) -> None:
            note_batch(batch_id, **counted)
            retried.update({i.key: {"retries": i.retries, "reasons": list(i.retry_reasons)} for i in sending})
            run_dir.set(retried=retried)

        save_before_retry(sending)
        run_dir.set(sending=True, in_flight=[])  # a retry is a paid create, the same as the first
        try:
            result = batch.run_batch(requests, log=say, on_submit=marking(sending, note_retry))
            got.extend(run_dir.batch_ids[rounds:])
        except batch.UnconfirmedSend as exc:
            out = note_unconfirmed(sending, exc)
            run_dir.set(sending=False)
            answered_first = sum(1 for i in out if i.identification is not None)
            if answered_first:
                say(f"                  The service may have taken and billed the retry of {answered_first} card(s) "
                    f"that already have an answer. That answer is kept, and a new press does not send them again.")
            if answered_first < len(out):
                say(f"                  The service may have taken {len(out) - answered_first} card(s) that have "
                    f"no answer, so they stay held{under()}.")
            if len(run_dir.batch_ids) > rounds:
                never = set(exc.never_sent)
                still_out = [i for i in sending if id(i) not in unsure and _custom_id(i.key) not in never]
            break
        except batch.BatchError as exc:
            run_dir.set(sending=False)
            say(f"retry failed: {exc}")
            if len(run_dir.batch_ids) > rounds:
                # A later chunk of the retry was never sent: its cards keep what the first read said.
                still_out = [i for i in sending if _custom_id(i.key) not in set(exc.never_sent)]
            break
        run_dir.set(sending=False)
        _apply(items_by_key, result)
        usage_in += result.usage.input_tokens
        usage_out += result.usage.output_tokens

    # `collected` IS SET AFTER THE ANSWERS ARE IN THE STORE, never here: until then a resume has
    # to reattach to the batch that was paid for.
    model = run_dir.manifest.get("model")
    # A collect that fetched nothing has no tokens of its own, so the run keeps what it recorded.
    run_dir.set(
        **{} if lapsed else {"usage": {
            "input_tokens": usage_in,
            "output_tokens": usage_out,
            # WHAT IT COST, AT THE RATES IN FORCE THE DAY IT RAN. `cli/runs.py`'s header has
            # said since it was written that this manifest records "what it cost", and
            # docs/specs/batch-script.md's file map says the same — both were true of the
            # TOKENS and of nothing else, so a screen could report 290,470 tokens and no
            # figure. `server/pipeline_routes.py:_usage` fills this in for a run that
            # predates the field, and never over one that carries it: a recorded figure is
            # evidence and a computed one is an opinion about evidence.
            "cost_usd": cost.recorded(usage_in, usage_out, model),
        }},
    )

    retired_empty: List[Item] = []
    # A resume's send that did not answer holds two kinds: taken and uncollected, and never sent.
    unsent_places = not_sent_places()
    never_sent += [i for i in unanswered if i.key in unsent_places]
    unanswered = [i for i in unanswered if i.key not in unsent_places]
    ran = set(run_dir.manifest.get("sent_cards") or sent_before)  # the places this run's send named
    read_places: set = set()
    failed_places: set = set()  # read with no usable answer: neither read, out nor unsent
    out_ids = {id(i) for i in [*still_out, *unanswered, *never_sent]}
    # A CARD WHOSE SECOND READ IS OUT IS SAVED WITH ITS FIRST ANSWER AND STILL HELD. A resume reads this
    # list, so that answer is not taken for the card's last. Noted before the save, and cut to the
    # cards still out after it.
    due = {
        i.photo_sha256: i.identification
        for i in items
        if id(i) in out_ids and i.identification is not None and i.photo_sha256
    }
    if due:
        run_dir.set(second_read_due={**(run_dir.manifest.get("second_read_due") or {}), **due})
    # THE PRINTS, BEFORE THE LOCK: of each answer this press records. A cached answer is recorded only
    # onto a card still `captured`.
    now_held = store.read().inventory.cards
    read_prints([
        i for i in items
        if i.stage != STAGE_OTHER
        and (not i.cached or getattr(now_held.get(i.key), "state", master.CAPTURED) == master.CAPTURED)
    ])
    with store.write() as writable:
        # ------------------------------------------- which card each answer is for, on the store as it is
        games_sent = {id(i): sent_games.get(i.key, i.game) for i in items}
        banked: List[Item] = []
        lost: Dict[str, Optional[dict]] = dict(gone)
        keep: set = set()
        held_unsure: Dict[str, Item] = {}  # no reply and no answer, by the place each was sent as
        paid_read_out = 0  # cards the free reader passed on that have no paid answer yet
        for item in items:
            if item.stage == STAGE_OTHER:
                continue
            if id(item) in changed_own and item.identification is None and id(item) not in out_ids | unsure:
                continue  # not sent again and no answer: no failed read, and it was named above
            sent_as = item.key
            if not _land(writable.inventory, item):
                if item.stage != STAGE_HELD:
                    lost[sent_as] = item.identification
                continue
            # AN ANSWER THAT IS SAVED IS NOT HELD, even where its retry got no reply (D174).
            waiting = id(item) in unsure and item.identification is None
            if waiting:
                held_unsure[sent_as] = item
            if waiting or id(item) in out_ids:
                keep.add(item.key)
                # A card with no answer yet, out or not confirmed, is not a failed read.
                if item.identification is None:
                    paid_read_out += _second_look_record(item) is not None
                    continue
            elif sent_as in ran and item.identification is not None:
                read_places.add(sent_as)
            elif sent_as in ran and item.stage not in (STAGE_HELD, STAGE_EMPTY):
                failed_places.add(sent_as)
            banked.append(item)

        # --------------------------------------------------------------------------- record
        payload = {
            "prompt_fingerprint": fingerprint,
            "cards": {
                item.key: {
                    "photo": str(item.capture.photo),
                    "box": item.capture.box,
                    "index": item.capture.index,
                    "set_hint": item.capture.set_hint,
                    "metadata_finish": item.capture.metadata_finish,
                    # D23's stack claim as it was SENT — the validated tuple, post
                    # vocabulary check, because this is the record of what the model was
                    # told. The raw sidecar string survives in `sidecar_problem` when the
                    # two differ.
                    "rarity_claim": item.capture.rarity_claim,
                    # THE RAW CLAIM, NOT `game_or_default`. This payload is the run's record of
                    # what the sidecars said, and a backfilled `pokemon` written here would make
                    # a run against sidecars predating D21 indistinguishable from one where the
                    # operator chose Pokemon on every card. `cli/resolve.py` applies the backfill
                    # at the read, which is where D21 puts it. AN ANSWER READ UNDER ANOTHER GAME
                    # than the card claims now records the game it was read under, so
                    # `cli/resolve.py` `current_claims` sees the change and sends it to Review.
                    "game": (
                        games_sent[id(item)]
                        if not item.cached and item.identification is not None and games_sent[id(item)] != item.game
                        else item.capture.game
                    ),
                    # RESOLVED, unlike `game` above, which is the sidecar's raw claim: this is
                    # the strategy the card was processed under, because "which contract read
                    # it" is the question a later re-read asks. None == refused, nothing read it.
                    "strategy": item.strategy,
                    "note": item.capture.note,
                    "variant_from_flag": item.capture.variant_from_flag,
                    "position_source": item.capture.source,
                    "sidecar_problem": item.capture.problem,
                    "status": item.status,
                    "error": item.error,
                    "cached": item.cached,
                    "stale_prompt": item.stale_prompt,
                    "detection": item.detection,
                    "retries": item.retries,
                    "retry_reasons": item.retry_reasons,
                    "engine": item.engine,
                    # A SECOND-LOOK CARD'S ANSWER IS HELD FOR REVIEW, never listed on the paid read's
                    # word alone: `cli/resolve.py` routes any record carrying this to the queue, and
                    # shows the matcher's top pick beside the paid answer.
                    "second_look": _second_look_record(item),
                    "identification": item.identification,
                    # THE ITEM'S OWN DIGEST, NOT THE PREPARED BYTES'. This read
                    # `item.prepared.sha256 if item.prepared else None`, and under hash-first a
                    # cache hit is never prepared — so that expression would have written `None`
                    # for 464 of this directory's 678 records, and `cli/resolve.realign` puts
                    # every record without a digest into `blind`, where D36's realign can no
                    # longer re-bind it to a slot. Same value, read off the step that computes it.
                    "photo_sha256": item.photo_sha256,
                    **_saved_identity(writable.inventory, item),
                    **_corrected(writable.inventory, item),
                }
                for item in banked
                # A positioned held card is queued by `_queue_held`. A positionless one stays here so
                # the join files it as `no_position` with its photograph: never silently lost.
                if not (item.stage == STAGE_HELD and item.capture.has_position)
            },
        }
        # Paid answers whose card is gone, kept by the place each was sent as. The join reads `cards`.
        paid_for_gone = {key: answer for key, answer in lost.items() if answer is not None}
        if paid_for_gone:
            payload["no_card"] = paid_for_gone
        # What the earlier saves of this send wrote. A row is dropped once its card is gone, so this is
        # kept apart from the rows.
        written = [tuple(row) for row in run_dir.manifest.get("written") or []] if resumed or saved_first else []
        if resumed:
            # WHAT AN EARLIER SAVE OF THIS RUN WROTE STAYS. A resume's selection may no longer hold a card
            # that save wrote without sending it (a cache hit, an empty slot), and the join reads `cards`.
            earlier = store_files.read_json(run_dir.path(runs.IDENTIFICATIONS)) or {}
            unplaced_answers = {**(earlier.get("no_card") or {}), **paid_for_gone}
            if unplaced_answers:
                payload["no_card"] = unplaced_answers
            saved = earlier.get("cards") or {}
            for key, card in saved.items():
                # A ROW IS CARRIED ONLY FOR THE CARD AND PHOTOGRAPH IT WAS WRITTEN FOR. A re-shoot keeps
                # the `cid` and changes the `capture_id`.
                there = _sent_card(writable.inventory, key, card)
                if there is not None:
                    payload["cards"].setdefault(there.key, {**card, "box": there.box, "index": there.index})
        run_dir.write_identifications(payload)
        answered_rows = [
            (row.get("cid"), row.get("capture_id"))
            for row in payload["cards"].values() if row.get("identification") is not None
        ]
        run_dir.set(written=list(dict.fromkeys(written + answered_rows)))

        for item in banked:
            _record_card(writable, item)
            # RETIRED ONLY WHEN DARK AND A WEAK MATCH AGREE, on a card `retires_as_empty_slot` allows (the same
            # rule the quote used). The event names the reason and both measures, so a wrong retirement is
            # found from the store record alone.
            if (
                retires_as_empty_slot(item, writable)
                and writable.inventory.retire_empty_slot(
                    item.key, p99=round(item.unread.p99, 1), best_match=item.unread.best_match, identify_run=run_dir.name,
                )
            ):
                retired_empty.append(item)
            if item.cached:
                # A CACHED ANSWER IS ADOPTED ONTO A CARD THAT IS STILL `captured` AND NEVER ONTO
                # ONE THE READER OR AN EARLIER PRESS ALREADY IDENTIFIED. Without this a press over
                # cached free matches left every card `captured`.
                held = writable.inventory.cards.get(item.key)
                if held is not None and held.state == master.CAPTURED:
                    record_adopted(writable, item, run_dir.name)
                continue
            if item.identification is None:
                continue
            if item.photo_sha256 in saved_first and saved_first[item.photo_sha256] == item.identification:
                continue  # saved before the retry, and a person may have corrected the card since
            clash = _record_answer(
                writable, item, run_dir.name, read_with(item), games_sent[id(item)]
            )
            if clash:
                disagreements.append(clash)

        # THE RUN NAMES WHAT ITS READ RETIRED, by place and card, so its screen can say so and link each one. A
        # resume adds to what an earlier pass of the run recorded.
        if retired_empty:
            named = dict(run_dir.manifest.get("retired_empty") or {})
            for item in retired_empty:
                named[item.key] = writable.inventory.cards.get(item.key).cid
            run_dir.set(retired_empty=named)

        # C8's ledger, in the same locked session that recorded the cards it indexes.
        # TWO COPIES WITH TWO JOBS: `inventory/codes.jsonl` is the standing index the
        # dispute lookup reads — upserted by position, so "one line per code card" stays
        # literally true across re-identifications — and the run directory's copy is this
        # run's export, written whole beside identifications.json, deletable with the run
        # (runs/ is derived; inventory/ is the master). BOTH live under paths .gitignore
        # already covers, which was verified before a byte was written: a ledger of
        # unredeemed codes never reaches a commit.
        ledger_lines, ledger_skipped = _code_ledger_lines(
            banked,
            run_dir.name,
            lambda key: getattr(writable.inventory.cards.get(key), "captured_at", None),
        )
        if ledger_lines:
            store_files.upsert_jsonl(
                store_files.codes_ledger_path(), ledger_lines, ("box", "index")
            )
        if ledger_lines or ledger_skipped:
            store_files.write_atomic(
                Path(run_dir.directory) / store_files.CODES_LEDGER_NAME,
                "".join(
                    json.dumps(line, sort_keys=True) + "\n" for line in ledger_lines
                ).encode("utf-8"),
            )

        # THE CLAIM IS GIVEN BACK BY THE SAME COMMIT THAT BANKS WHAT IT BOUGHT
        # (D174). Both, or neither: the cards stop being held at the exact
        # moment the answers they paid for become the cache entries that make a second press
        # free. A `finally` here would be the defect — this command can die between submitting
        # a batch and collecting it, and the batch is paid for and keeps for 29 days, so a
        # claim released on the way out of a crash is a green button over an invoice that has
        # already been rung up. A run that does not reach this line KEEPS its claim, and the
        # release control on `#/runs` is the named way out.
        #
        # THE CARDS STILL OUT STAY HELD: `keep` names them by the place each stands at now.
        released_keys = released_early  # let go by the save before a retry
        if claim is not None and keep:
            released_keys += writable.submissions.drop_keys(
                set(claim.keys) - keep, receipt=claim.receipt
            )
        elif claim is not None:
            freed = writable.submissions.release(claim.receipt, submissions.BY_RUN)
            if freed is not None:
                released_keys += len(freed.keys)

    # A send with no reply stays on the record after its card stops being held: it may be billed.
    billed = set(run_dir.manifest.get("may_be_billed") or []) | (unconfirmed - set(held_unsure))
    if billed:
        run_dir.set(may_be_billed=sorted(billed))
    if unconfirmed or run_dir.manifest.get("unconfirmed"):
        run_dir.set(unconfirmed=sorted(held_unsure))
    run_dir.set(banked=got)  # the batches whose answers are now saved: none of them is left to collect
    waiting_on = [i for i in unanswered if i.key in keep]
    unsent_left = [i for i in never_sent if i.key in keep]
    left_open = bool(collect_failed or still_out or held_unsure or waiting_on or unsent_left)
    if due or run_dir.manifest.get("second_read_due"):
        run_dir.set(second_read_due=due)
    if left_open:
        out_left = sum(1 for i in [*still_out, *waiting_on] if i.key in keep)
        _set_open_counts(run_dir, len(read_places), out_left, len(unsent_left), len(failed_places))
        # A later press that reads one of these takes nothing off the cards still out
        # (`server/pipeline_routes.py` `_read_since`).
        run_dir.set(uncounted=sorted(failed_places | set(lost)))
        run_dir.set(read_open=True, paid_read_out=paid_read_out)  # the join's receipt does not call these settled
    else:
        _set_open_counts(run_dir, failed=0)
        run_dir.set(collected=True)

    # ------------------------------------------------------------------------ join, then report
    #
    # THE RUN JOINS ITSELF HERE, AFTER THE STORE WRITE AND THE CLAIM'S RELEASE, because the answers are banked
    # and a join that cannot run (no export, a refusal) costs nothing but the next step. The report below reads
    # the queues back after it: the outcomes "wait in review" and "main queue" are the join's, so they are said
    # from what the store holds, and "held until join" when it did not run.
    nothing = not left_open and _nothing_to_join(run_dir)  # a run of retired empty slots has no card to join and no export to fetch
    # WHAT IS SAVED IS MATCHED, EVEN WHILE THE READ IS OPEN, and the match is made again once it ends.
    tried = not left_open or any(i.identification is not None for i in banked)
    if not tried:
        not_joined: Optional[str] = "some cards are still out"
    else:
        not_joined = None if nothing else _join_now(run_dir, say, open_read=left_open)
    elsewhere = not_joined in (NOT_WAITING, JOINING_ELSEWHERE)
    joined_already = not_joined == NOT_WAITING
    after_join = None if (nothing or (not_joined and not joined_already)) else store.read()
    unpriced = frozenset() if after_join is None else _unpriced_places(run_dir)

    def held_card_where(cards) -> str:
        return "held until join" if after_join is None else _held_now(after_join, cards, unpriced)

    reported = [i for i in banked if i.stage != STAGE_HELD]  # a held card is neither read nor failed
    answered = [i for i in reported if i.identification is not None]
    second_looked = [i for i in banked if i.unread is not None and i.stage != STAGE_EMPTY]
    empty_slots = [i for i in banked if i.stage == STAGE_EMPTY]
    failed = [i for i in reported if i.identification is None and i.stage != STAGE_EMPTY]
    stale = [i for i in items if i.stale_prompt]
    not_detected = [i for i in items if i.detection == NOT_DETECTED]
    unfit_crops = [i for i in items if i.detection == UNFIT_CROP]

    say("")
    say(f"identified      {len(answered)}/{len(reported)}")
    if not lapsed:
        say(f"tokens          in {usage_in}, out {usage_out}")
    # THE RATES ARE NAMED ON THE LINE so the figure explains itself and nobody reads it as an
    # invoice. It cannot collide with the preflight's own line, which `_ESTIMATE` anchors at
    # `^estimated cost`.
    per = cost.rates(model)
    if lapsed:
        say("cost            nothing new: no answer was fetched")
    elif per is None:
        say(f"cost            not known: there is no price here for {model}")
    else:
        say(f"cost            ${cost.usd(usage_in, usage_out, model).quantize(Decimal('0.01'))} "
            f"at ${per[0]}/${per[1]} per MTok")
    if billed or held_unsure:
        say("                  a send that was not confirmed may be billed on top of this")
    if ledger_lines:
        say(
            f"code ledger     {len(ledger_lines)} line(s) -> "
            f"{store_files.codes_ledger_path()} (standing index, upserted by position) "
            f"and {Path(run_dir.directory) / store_files.CODES_LEDGER_NAME}"
        )
    for reason in ledger_skipped:
        say(f"                  no ledger line: {reason}")
    if stale:
        say(f"older prompt    {len(stale)} answer(s) reused from a previous prompt "
            f"(recorded, not re-read — see v2 §4.6)")
    if not_detected:
        say(f"not detected    {len(not_detected)} card(s) could not be found in frame; "
            f"no crop retry was possible:")
        for item in not_detected:
            say(f"                  {item.key} {item.capture.photo.name}")
    if unfit_crops:
        # KEPT APART FROM `not detected`, because they ask for different things. A card
        # nothing could find is a photograph to look at; a card whose box the guard refused
        # is a detector that answered confidently and wrongly, and a run full of these is a
        # rig finding rather than a scatter of bad frames.
        say(f"unfit crop      {len(unfit_crops)} card(s) were located and the box was not "
            f"the card, so no crop retry was sent:")
        for item in unfit_crops:
            say(f"                  {item.key} {item.capture.photo.name}")
    if disagreements:
        say(f"disagreements   {len(disagreements)} human-cleared answer(s) the model now "
            f"reads differently. The human answer stands:")
        for clash in disagreements:
            say(f"                  {clash['position']}: human {clash['human']} vs "
                f"model {clash['model']}")
    if second_looked:
        reasons: Dict[str, int] = {}
        for item in second_looked:
            reasons[str(item.unread.code)] = reasons.get(str(item.unread.code), 0) + 1
        say(f"second look     {len(second_looked)} card(s) the free reader could not accept went "
            f"to the paid read: "
            + ", ".join(f"{count} {code}" for count, code in sorted(reasons.items())))
        say(f"                  in the store now: {held_card_where(second_looked)}")
    if empty_slots:
        kept = [i for i in empty_slots if i not in retired_empty]
        # WHERE A KEPT SLOT IS IS READ BACK FROM THE QUEUES, never promised: the join files it, and when
        # the join did not run nothing has.
        say(f"empty slot      {len(empty_slots)} photograph(s) show no card. They were not sent to the "
            f"paid read. {len(retired_empty)} retired (dark and a weak match); {len(kept)} kept"
            + (f" ({held_card_where(kept)})." if kept else "."))
        for item in retired_empty:
            say(f"                retired {item.key}: p99 {item.unread.p99:.1f}, best match "
                f"{item.unread.best_match:.4f} (under {match.EMPTY_SLOT_WEAK_COSINE})")
    if failed:
        say(f"failed          {len(failed)} card(s) came back with no usable answer:")
        for item in failed:
            say(f"                  {item.key} {item.status}: {item.error}")
        say(f"                  in the store now: {held_card_where(failed)}")
    for key in sorted(lost, key=submissions.by_position):
        if key in unproven:  # named above, with why
            continue
        gone_card = f"no card         the card sent as {key} was removed or replaced"
        if lost[key] is None and key in unsent_places:
            say(f"no card         the card at {key} was removed or replaced before it was sent, so nothing was "
                f"bought for it")
        elif runs.written_before(
            written, sent_before.get(key) if resumed else (run_dir.manifest.get("sent_cards") or {}).get(key)
        ):
            say(f"{gone_card} after an earlier save of this run wrote its answer, so nothing more is written for it")
        elif lost[key] is not None:
            say(f"{gone_card} after it was read for this run, so its answer is written to no card. "
                f"The run keeps the answer.")
        elif key in unconfirmed or (collect_failed and _custom_id(key) not in answers):
            say(f"{gone_card} after it was read for this run. Its answer has not arrived.")
        else:
            say(f"{gone_card} after it was read for this run, so nothing was written for it")
    if claim is not None:
        # THE WORK, NOT THE OUTCOME. A guard whose figures are never printed is a guard nobody
        # can tell is armed — the addendum to the hash-first PR records deleting its gate and
        # watching every outcome stay green. So the press says how many cards it held and that
        # it gave them back, and `make submission-selftest` asserts both figures.
        say(f"claim           {released_keys} card(s) released ({claim.receipt})")
    say("")
    if collect_failed and not still_out:
        say("still open      a batch of this run could not be collected, so this run stays open.")
        say(f"                  Resume with --run-dir {run_dir.directory}")
    if still_out:
        say(f"still out       {len(still_out)} card(s) are in a batch that has not answered: "
            f"{', '.join(sorted((i.key for i in still_out), key=submissions.by_position))}. "
            f"They stay held and this run stays open.")
        first = sum(1 for i in still_out if i.identification is not None)
        if first:
            say(f"                  The first answer of {first} of them is saved. A resume reads the second.")
        say(f"                  Resume with --run-dir {run_dir.directory}")
    if waiting_on:
        say(f"no answer yet   {len(waiting_on)} card(s) are in a batch that could not be collected: "
            f"{', '.join(sorted((i.key for i in waiting_on), key=submissions.by_position))}. "
            f"They stay held and this run stays open.")
        say(f"                  Resume with --run-dir {run_dir.directory}")
    if unsent_left:
        uncollected = collect_failed or still_out or waiting_on
        after = " once every batch that is out has been collected" if uncollected else ""
        say(f"not sent yet    {len(unsent_left)} card(s) were never sent: "
            f"{', '.join(sorted((i.key for i in unsent_left), key=submissions.by_position))}. "
            f"They stay held and this run stays open. A resume sends them{after}.")
        say(f"                  Resume, naming the cards, with "
            f"{_resume_naming(run_dir, [i.key for i in unsent_left])}")
    if held_unsure:
        say(f"not confirmed   {len(held_unsure)} card(s) have no answer and may have been taken by the service: "
            f"{', '.join(sorted((i.key for i in held_unsure.values()), key=submissions.by_position))}. "
            f"They stay held and this run stays open.")
        say(f"                  {'Resume first. Then check' if still_out else 'Check'} the Anthropic console, "
            f"unlock the cards on #/runs, and resume, naming the cards, with "
            f"{_resume_naming(run_dir, [i.key for i in held_unsure.values()])} to send them.")
    if left_open:
        if tried and not_joined is None:
            say("matched so far  what is saved is matched against the game's export, and is matched again "
                "once the read ends.")
        elif tried:
            say(f"not joined      {not_joined}")
        return 1
    if nothing and runs.open_run(run_dir.directory).manifest.get("nothing_written"):
        say("nothing to join  no answer was written to a card")
    elif nothing:
        say("nothing to join  every card in this run was retired as an empty slot, so no export was fetched and the run has no join to wait for.")
    elif not_joined is None:
        say(f"joined          this run is joined against the game's export. next: banchi emit {run_dir.directory}")
    elif elsewhere:
        say(f"not joined      {not_joined}")
    else:
        say(f"not joined      {not_joined}")
        say(f"                  the run waits at join. next: banchi join {run_dir.directory} --export <filtered-export.csv>")
    return 0
