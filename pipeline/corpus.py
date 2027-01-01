"""The pricing corpus — one listing answer per card, for the whole store (D86, amended).

WHY THIS FILE EXISTS, IN THE OWNER'S WORDS: *"why can't it be my front end is largely a
pricing corpus/dashboard of everything, with boxes feeding it? why is it we've made a
federalist state system when this is best done as a centralized system?"*

They are right, and the repo had already written down the evidence twice without acting on
it. D86 named the gap — *"no durable home for a hold outside the run directory; no cross-run
view of what is being held"* — and D278 repeated *"No cross-run view."*

THE ARGUMENT, WHICH IS ABOUT SCOPE AND NOT ABOUT TIDINESS. `runs/<n>/decisions.json` held two
different kinds of fact in one file:

    rule / basis / sub_threshold     arguably a property of the lot     (D180's argument)
    overrides / no_market_data       a property of the CARD             (D7's argument)

The second half is what a price actually is. TCGplayer prices per SKU globally, D7 states
*"price is per-SKU and shared across copies"*, and `pipeline/join.py` spends the live cap
against every box at once. Storing that answer inside a run directory means one card carries
one answer per drawer it has ever been photographed in — measured on this machine, 75 stored
rows for 66 distinct SKUs, **8 of them answered in more than one file**, and **3 of those a
`withheld` hold answered with a price in a later sitting**.

WHAT THAT COST, AND WHY IT IS NOT AN ABSTRACTION ARGUMENT. SKU 9191210 was held `bullish`
above $5 out of box 3 and listed at $3.45 out of box 4 the next day. Nothing could have said
so. The first build of D86 answered it with machinery — a fan-out write into N files,
conflict detection on the row, and an agreement refusal before a merged file could be written
— all of which exists only to reconcile a duplication that a single store does not have. The
conflict class stops existing here rather than being reported.

D180 IS NARROWED, NOT REPEALED. That entry's subject is a RUN: one reading, one queue, one
join. All of that stays per run and is untouched. What leaves the run
directory is the pricing ANSWER. The policy fields go too, on the owner's instruction, with a
per-run override kept for the lot that genuinely differs — see `for_run`.

THE FILE IS THE AUTHORITY AND THE RUN IS THE RECORD, which is D86 Part One unchanged and
pointed one level up: `join` still writes what it ran with into the manifest, and a record of
what happened is not an answer to what should happen.

NOTHING HERE READS THE STORE OR THE CATALOG. It holds answers, produces a
`pipeline/decisions.py:Decisions` for a run, and is otherwise inert — which is what lets
`join`, `emit` and every test written before it stay exactly as they are.

THE POLICY HAS ONE DEFAULT AND TWO KEYS READ IT. A `sub_threshold` the file leaves absent or
null reads as `DEFAULT_SUB_THRESHOLD` (D9, amended 2026-09-02), so a fresh store's first emit
is not refused for want of an answer the owner has already given once; a `threshold` the file
leaves out reads the SAME figure, because they are one variable (D99) and a store that has
chosen neither must not partition at one price and sell at another.
"""

from __future__ import annotations

import contextlib
import json
from datetime import datetime, timezone
from dataclasses import dataclass, field
from pathlib import Path
from decimal import Decimal, InvalidOperation
from typing import Dict, Iterable, List, Optional, Tuple

from pipeline import decisions as decisions_mod, pricing, suggest

FILENAME = "prices.json"

#: The document version. Bumped only when a reader would get an OLD file wrong — a new
#: optional key is not a version change, because `parse` round-trips what it does not know.
VERSION = 1

#: THE STORE'S STANDING CUT-OFF WHEN THE POLICY IS SILENT — ONE FIGURE FOR BOTH KEYS (D99,
#: on the owner's ruling of 2026-09-03: *"threshold and cheap card are the same variable and
#: should be the same"*).
#:
#: THIS CONSTANT EXISTS BECAUSE THE MERGE PUT THE INVERSION BACK AT THE DEFAULT. D9's amendment
#: of 2026-09-02 gave `sub_threshold` a default of flat $0.49 so a fresh store's first emit is
#: not refused for want of an answer the owner has already given once; `threshold` separately
#: read `pricing.THRESHOLD`, $0.40. Both are reasonable alone and together they are the defect
#: D99 was written to end: a store that has set neither partitions at $0.40 and prices the half
#: below it at $0.49, so a card worth $0.38 lists ABOVE one worth $0.42 — the card that failed
#: the bar going out dearer than the one that cleared it, which is the whole of the argument.
#:
#: SO THE DEFAULT IS ONE VALUE READ BY BOTH KEYS, and the two cannot disagree unless somebody
#: writes them apart deliberately. D9's $0.40 derivation is not repealed — it is a labor bar
#: and it is still the argument for having a cut-off at all — but the figure a store that has
#: chosen nothing reads is the owner's, and they set it at $0.49 twice.
DEFAULT_CUTOFF: str = "0.49"

#: The same figure in the sub-threshold key's own `{"flat": "<price>"}` shape. Applied where
#: that key is ABSENT OR NULL and nowhere else — a file that says `"floor"` says floor. Applied
#: on READ, never written on read: `Corpus.read` serves GET routes, and the default reaches the
#: file on the next ordinary write (every join's `book.write()`, every `#/pricing` save).
DEFAULT_SUB_THRESHOLD: dict = {decisions_mod.FLAT_KEY: DEFAULT_CUTOFF}


@contextlib.contextmanager
def _setting(key: str):
    """Name the policy key on a refusal raised inside: the file is sound and that one setting is not."""
    try:
        yield
    except ValueError as exc:
        exc.setting = key
        raise


@dataclass
class Answer:
    """One card's answer, and the provenance of it.

    THE SHAPES ARE D86's, UNCHANGED. A price is a string; a hold is `withheld` plus an optional
    `watch_above` and `note`. They are round-tripped rather than re-modelled so that
    `Decisions.parse` — the one parser for what an answer MEANS — stays the only one.

    `at` AND `from_run` ARE PROVENANCE AND NEVER INPUT. They say when this answer was written
    and, for a row the migration folded in, which run it came out of. Nothing prices from them;
    they exist so a corpus that absorbed eight run files can still be audited against them.
    """

    value: object
    at: Optional[str] = None
    from_run: Optional[str] = None
    #: Which of `decisions.json`'s two tables this answer belongs in — `"price"` for
    #: `overrides`, `"unknown"` for `no_market_data`.
    #:
    #: THE CHANNEL IS NOT COSMETIC AND DROPPING IT BROKE A GATE. `pipeline/decisions.py:
    #: blocking` reads `no_market_data` ALONE to decide whether `emit` must refuse, and
    #: `app/src/readiness.ts` mirrors it. Route a hand-entered answer for a card the catalog
    #: has no price for through `overrides` instead and `prices_for` still prices it correctly
    #: — layer 1 beats layer 2 — while `blocking` stops being able to see the channel at all.
    #: The screen would then report nothing owed for a run `emit` refuses.
    channel: str = "price"
    #: WHOSE PRICE IT IS. `store/postings.py`'s `SUGGESTED` on a kept suggestion that was sent (D273): the card's
    #: price, and not one the owner typed, so no rule for typed prices reads it as his. `None` on every other answer.
    source: Optional[str] = None

    @property
    def is_hold(self) -> bool:
        if isinstance(self.value, dict):
            return decisions_mod.WITHHELD_KEY in self.value
        return str(self.value).strip().lower() == decisions_mod.pricing.UNLISTED


@dataclass
class Corpus:
    """Every answer, plus the standing policy.

    `unknown` IS THE ROUND-TRIP AND IT IS LOAD-BEARING. `PUT /pricing` replaces this document
    wholesale, so a key a later version adds — or `_note`, which a person writes by hand —
    must survive a screen that has never heard of it. D86 gave `decisions.json` the same
    property for the same reason and it is the reason `to_payload` is not a field list.
    """

    rule: str = "match"
    basis: str = "market"
    sub_threshold: object = field(default_factory=lambda: dict(DEFAULT_SUB_THRESHOLD))
    #: The D9 cut-off, as the string it was typed as. `DEFAULT_CUTOFF` is the default, and it
    #: is the SAME figure `sub_threshold` falls back to — see that constant for why they may
    #: not differ.
    #:
    #: IT IS POLICY AND NOT AN ANSWER, which is why it sits here beside `rule` and `basis`
    #: rather than in `skus`. D9 calls the threshold *"configurable"* and derives $0.40 from a
    #: labor bar; a labor bar is a fact about the operator's hour, not about any one card, and
    #: a per-SKU cut-off is just a per-SKU price with extra steps. Stored as a STRING for the
    #: reason every price in this file is: `Decimal` is not JSON, and the figure the operator
    #: typed is the figure that comes back.
    #:
    #: IT SHARES `sub_threshold`'s DEFAULT AND THE SYMMETRY IS THE POINT. The two were
    #: asymmetric for a day — a defaulted cheap price beside a constant threshold — and the
    #: pair inverted. One figure, one fallback.
    #:
    #: IT IS THE FLOOR AS WELL, AND THERE IS NO `policy.floor` (D9, amended 2026-09-09). Three
    #: roles, one figure: the market price at or above which a card earns a listing, the price
    #: the cheap half goes out at, and the price no rule and no markdown may go below.
    #: `pipeline/join.py:SkuMatch.list_price` clamps at it and `cli/cmd_reprice.py` hands it to
    #: `plan` and `read_back`. A separate floor key was considered and refused: it is coherent
    #: only when it equals this figure — a floor ABOVE the cut-off prices a card the operator
    #: called listable above its own market, and one BELOW it undercuts the price the cheap half
    #: is already going out at — so it would be a second control that can only be set wrong.
    #: What was actually wrong for a week was that nothing read it at all: the floor stayed
    #: `pipeline/pricing.py`'s constant while this key said $0.29, and 293 hand-priced live
    #: listings were refused `below_floor` on the way to the upload.
    threshold: object = DEFAULT_CUTOFF
    #: The suggestion limit (a fraction: 0.25 is 25%) and the value line (dollars), owner settings
    #: that `pipeline/suggest.py` reads. Strings, like `threshold`. The defaults live there.
    limit: object = str(suggest.DEFAULT_LIMIT)
    value_line: object = str(suggest.DEFAULT_VALUE_LINE)
    answers: Dict[str, Answer] = field(default_factory=dict)
    #: run name -> the policy keys that run overrides. Empty for every run that takes the
    #: standing policy, which is expected to be almost all of them.
    overrides: Dict[str, dict] = field(default_factory=dict)
    unknown: dict = field(default_factory=dict)

    # ------------------------------------------------------------------------ reading

    @classmethod
    def parse(cls, payload: Optional[dict]) -> "Corpus":
        if payload is None:
            return cls()
        if not isinstance(payload, dict):
            from store import files  # local: `pipeline/` must not import `store/` at module scope

            raise decisions_mod.MalformedDecisions(
                f"The store's price settings file ({Path(FILENAME).name}) does not hold a set of settings. "
                f"{files.BACKUP_HOLDS_IT} {files.DEFAULT_SETTINGS_WAY_OUT}"
            )
        policy = payload.get("policy") or {}
        priced = payload.get("skus") or {}
        for name, held in (("policy", policy), ("skus", priced)):
            if not isinstance(held, dict):
                raise decisions_mod.MalformedDecisions(
                    f"The price settings are not in a shape Banchi reads: the {name} part does not give each entry a name."
                )
        answers: Dict[str, Answer] = {}
        for sku, row in priced.items():
            if row is None:
                # `null` DROPS AN ANSWER AND NEVER ROUND-TRIPS — D86's rule for clearing a key,
                # kept identical here so a screen clears an answer the way it always has.
                continue
            if isinstance(row, dict) and "value" in row:
                answers[str(sku)] = Answer(
                    value=row["value"],
                    at=row.get("at"),
                    from_run=row.get("from_run"),
                    channel=str(row.get("channel") or "price"),
                    source=row.get("source"),
                )
            else:
                # A BARE VALUE IS AN ANSWER WITH NO PROVENANCE, which is what a person editing
                # this file by hand will write. Accepted for the reason D86 accepts a bare
                # `"unlisted"`: the spelling a terminal user reaches for has to work.
                answers[str(sku)] = Answer(value=row)
        keep = {k: v for k, v in payload.items() if k not in ("policy", "skus", "version")}
        # VALIDATED AT READ TIME, SO THE REFUSAL LANDS WHERE A COMMAND IS ALREADY CATCHING IT.
        # `rule` and `basis` are round-tripped as STRINGS here — the corpus stores what was
        # written — so nothing in this class would have raised on `undercut:not-a-number`, and
        # the `UnknownRule` surfaced later at `pricing.Rule.parse` in the middle of `emit`,
        # outside every `except` that exists to turn it into a sentence. D86 recorded this
        # exact shape once already: these are `ValueError`s, not `MalformedDecisions`, and
        # nothing above `cli/__main__.py` catches them. The results are discarded; only the
        # raising matters.
        with _setting("rule"):
            pricing.Rule.parse(policy.get("rule", "match"))
        with _setting("basis"):
            pricing.check_basis(policy.get("basis", "market"))
        # VALIDATED HERE FOR THE SAME REASON AND WITH ONE DIFFERENCE: the parsed value is
        # discarded like the two above, but a MISSING key is the store that has never set one
        # and reads `DEFAULT_CUTOFF`, where a present-and-unusable one is refused by name.
        with _setting("threshold"):
            pricing.check_threshold(policy.get("threshold"))
        with _setting("limit"):
            suggest.check_setting(policy.get("limit"), suggest.DEFAULT_LIMIT, "limit")
        with _setting("value_line"):
            suggest.check_setting(policy.get("value_line"), suggest.DEFAULT_VALUE_LINE, "value_line")
        # THE STANDING CAP IS RETIRED, AND A STORE THAT STILL HOLDS ONE IS REFUSED BY NAME
        # (D7, amended 2026-09-08). Ignoring the key would silently UNCAP a store that had
        # asked to be bounded — the same defect D86 refuses a legacy `decisions.json` for,
        # and for its reason: "a legacy file read as a fallback" and "a legacy file ignored
        # in silence" are one defect wearing two coats. `Corpus.parse` rebuilds `policy` from
        # named fields and `keep` below preserves only unknown TOP-LEVEL keys, so an
        # unrecognised POLICY key is destroyed on the next write rather than carried — which
        # is what makes silence here irreversible as well as quiet.
        #
        # `null` IS NOT A LEFTOVER AND PASSES. It is what a store that has cleared its cap
        # holds, and what `to_payload` wrote for as long as the key existed.
        if policy.get("live_cap") is not None:
            with _setting("live_cap"):
                raise decisions_mod.MalformedDecisions(
                    f"This store holds a standing cap of {policy['live_cap']!r} live copies per card, which was retired on 2026-09-07. "
                    "Ask for a cap when you send instead (the ship bar on Pricing), and remove the standing cap from the "
                    "store's price settings file, or set it to nothing, to continue."
                )
        # THE ONE KEY WITH A DEFAULT VALUE, AND ONLY WHERE THE FILE IS SILENT. Absent or `null`
        # reads as `DEFAULT_SUB_THRESHOLD`; `"floor"` and a written flat price are what they
        # say. Validated ONCE here, by the parser `Decisions.parse` uses, for the argument the
        # comment above makes for `rule`: a malformed policy refuses at read time, where
        # `cli/cmd_join.py` and `cli/cmd_emit.py` already catch `MalformedDecisions`.
        sub_threshold = policy.get("sub_threshold")
        if sub_threshold is None:
            sub_threshold = dict(DEFAULT_SUB_THRESHOLD)
        with _setting("sub_threshold"):
            decisions_mod.parse_sub_threshold(sub_threshold)
        return cls(
            rule=str(policy.get("rule", "match")),
            basis=str(policy.get("basis", "market")),
            sub_threshold=sub_threshold,
            threshold=(
                DEFAULT_CUTOFF
                if policy.get("threshold") is None
                else str(policy["threshold"]).strip()
            ),
            limit=str(suggest.DEFAULT_LIMIT if policy.get("limit") is None else policy["limit"]).strip(),
            value_line=str(
                suggest.DEFAULT_VALUE_LINE if policy.get("value_line") is None else policy["value_line"]
            ).strip(),
            answers=answers,
            overrides={
                str(name): dict(over)
                for name, over in (policy.get("per_run") or {}).items()
                if isinstance(over, dict)
            },
            unknown=keep,
        )

    @classmethod
    def read(cls, path: Optional[Path] = None) -> "Corpus":
        """The corpus, or an empty one. A missing file is not an error.

        A STORE THAT HAS NEVER PRICED ANYTHING IS NOT A BROKEN STORE, which is the same
        posture `cli/runs.py` takes to a runs directory that does not exist yet. The first
        answer creates the file. A store that HAS priced and lost the file is refused in
        `cli/` (`cli/cmd_prices.py` `lost_prices`), because this module reads no store.
        """
        from store import files  # local: `pipeline/` must not import `store/` at module scope

        target = Path(path) if path is not None else files.prices_path()
        if not target.is_file():
            return cls()
        try:
            return cls.parse(json.loads(target.read_text("utf-8")))
        except json.JSONDecodeError as exc:
            raise decisions_mod.MalformedDecisions(
                f"The store's price settings file ({target.name}) is damaged and could not be read. "
                f"{files.BACKUP_HOLDS_IT} {files.DEFAULT_SETTINGS_WAY_OUT}"
            ) from exc

    # ------------------------------------------------------------------------ writing

    def to_payload(self) -> dict:
        out = dict(self.unknown)
        policy: dict = {
            "rule": self.rule,
            "basis": self.basis,
            "sub_threshold": self.sub_threshold,
            # WRITTEN EVEN WHEN IT IS THE DEFAULT, unlike `per_run` below. `#/pricing` reads
            # `policy.threshold` to draw the control, and a key that appears only once
            # somebody has changed it is a control that cannot draw its own current value.
            "threshold": self.threshold,
            "limit": self.limit,
            "value_line": self.value_line,
        }
        if self.overrides:
            policy["per_run"] = self.overrides
        out["version"] = VERSION
        out["policy"] = policy
        out["skus"] = {
            sku: {
                "value": answer.value,
                **({"at": answer.at} if answer.at else {}),
                **({"from_run": answer.from_run} if answer.from_run else {}),
                **({"channel": answer.channel} if answer.channel != "price" else {}),
                **({"source": answer.source} if answer.source else {}),
            }
            for sku, answer in sorted(self.answers.items())
        }
        return out

    def write(self, path: Optional[Path] = None) -> Path:
        from store import files

        target = Path(path) if path is not None else files.prices_path()
        target.parent.mkdir(parents=True, exist_ok=True)
        files.write_json(target, self.to_payload())
        return target

    # ------------------------------------------------------------------------ using

    def for_run(self, run_name: str) -> decisions_mod.Decisions:
        """This corpus as the `Decisions` one run is priced with.

        THE WHOLE POINT OF THIS METHOD IS THAT NOTHING DOWNSTREAM CHANGED. `join`, `emit`,
        `prices_for` and every harness case already take a `Decisions`; handing them one built
        from the corpus means the pipeline never learns that answers moved, which is the same
        property D180 spent its length protecting when the CART changed and the run did not.

        THE PER-RUN OVERRIDE IS POLICY ONLY, AND DELIBERATELY NOT PER-SKU. A lot of commons
        can want a different `sub_threshold` from a lot of hits — that is D180's argument and it
        survives. A per-SKU override would re-create the duplication this file exists to end,
        so there is no shape here that can express one.

        EVERY ANSWER GOES TO EVERY RUN, and the filtering happens in `prices_for`, which walks
        the report's own matches. A corpus answer for a card this run does not hold is simply
        never reached — except by `sku_dispositions`' unknown-key check, which is why the
        payload below routes answers through `overrides`/`no_market_data` exactly as a run file
        did and lets `Decisions.parse` decide which is which.
        """
        return self._decisions(run_name, self.answers.keys(), ())

    def holds_for_run(self, run_name: str) -> decisions_mod.Decisions:
        """`for_run` narrowed to the holds, for a caller that only asks what is withheld. It parses no
        stored price, so one card's unreadable answer stops no run that does not hold that card."""
        return self._decisions(run_name, [sku for sku, answer in self.answers.items() if answer.is_hold], ())

    def _decisions(
        self, run_name: Optional[str], wanted: Iterable[str], unpriced: Iterable[str]
    ) -> decisions_mod.Decisions:
        """One `Decisions`, built from the corpus, for the SKUs named.

        THE TWO TABLES ARE KEPT APART BY `Answer.channel` — see that field for the gate that
        breaks when they are not.

        `unpriced` SEEDS A NULL FOR EVERY CARD THIS RUN COULD NOT PRICE AND THE CORPUS HAS NOT
        ANSWERED. That was `Decisions.add_unpriced`'s job in the per-run world (gone with D86's
        amendment) and it has to keep happening: a `no_market_data` key with a `null` value is
        precisely what makes `blocking` say the run owes an answer, and D9 forbids inventing one
        — *a missing price is an unknown price, never the floor by default*.
        """
        keys = set(wanted)
        prices: dict = {}
        unknown: dict = {}
        for sku, answer in self.answers.items():
            if sku not in keys:
                continue
            # AN ALLOW-LIST, AND IT WAS A DENY-LIST UNTIL 2026-09-06. It read
            # `unknown if channel == "unknown" else prices`, so EVERY value but one landed in
            # `overrides` — the table `pipeline/join.py:prices_for` consults FIRST, which
            # beats the rule, the market and the sub-threshold policy, for every future copy
            # out of every future box. A channel nobody had thought of yet would therefore
            # have priced cards, silently, in the money direction.
            #
            # `docs/specs/tcgplayer-portal-api.md` §4 rule 4 states this repo's position on
            # the shape — "Never a deny-list. A guard that blocks named-dangerous calls fails
            # open on the one nobody named" — and it was written after a dry-run interceptor
            # built from the wrong names let 100 real rows reach TCGplayer. The same shape was
            # sitting on the file that decides what every card lists at. An unrecognised
            # channel now falls to `no_market_data`, which never outranks the rule for a card
            # that has a market price. Where that answer is empty, a send leaves the card out
            # (D277 Q3) rather than pricing it: the safe direction is the one that does not
            # price.
            (prices if answer.channel == "price" else unknown)[sku] = answer.value
        for sku in unpriced:
            if sku not in prices and sku not in unknown:
                unknown[sku] = None
        payload: dict = {
            **self.policy_for(run_name),
            "overrides": prices,
            "no_market_data": unknown,
        }
        return decisions_mod.Decisions.parse(payload)

    def policy_for(self, run_name: Optional[str] = None) -> Dict[str, object]:
        """The standing policy, with this run's override folded over it.

        SEPARATE FROM `scoped_to` BECAUSE THE TWO ARE NEEDED AT DIFFERENT MOMENTS.
        `cli/resolve.py:load` prices every match and so needs `rule` and `basis` BEFORE the
        matches exist; the per-SKU answers cannot be scoped until they do. One document, two
        reads, rather than a document read twice.
        """
        over = self.overrides.get(run_name or "") or {}
        # AN EXPLICIT `null` IN AN OVERRIDE MEANS "TAKE THE STANDING POLICY", not "unset": the
        # standing key can no longer be null after `parse`, and an override that could put a
        # null back would reopen the refusal the default exists to end.
        # `threshold` RIDES THE SAME RULE AS THE OTHER THREE. NOTHING HERE IS PARSED:
        # `check_basis` and `check_threshold` are called by the CALLER for the same reason —
        # this method answers what the policy SAYS, and the commands that price from it
        # already catch the refusal a bad value raises.
        standing = {
            "rule": self.rule,
            "basis": self.basis,
            "sub_threshold": self.sub_threshold,
            "threshold": self.threshold,
            "limit": self.limit,
            "value_line": self.value_line,
        }
        return {
            key: (over[key] if over.get(key) is not None else value)
            for key, value in standing.items()
        }

    def scoped_to(
        self,
        skus: Iterable[str],
        *,
        run_name: Optional[str] = None,
        unpriced: Iterable[str] = (),
    ) -> decisions_mod.Decisions:
        """`for_run`'s answers narrowed to the SKUs a batch actually holds.

        `cli/cmd_emit.py` REFUSES WHEN A DISPOSITION NAMES A SKU THE BATCH DOES NOT HOLD, and
        that check is right for a run file — a name in it that matches nothing is a typo. It is
        WRONG for a corpus, which holds every card this operator has ever priced and is
        expected to name thousands the run in front of it does not. The narrowing happens here
        rather than by weakening the check, because the check is what catches a real typo.
        """
        return self._decisions(run_name, skus, unpriced)


# ------------------------------------------------------------------ the kept clears (UN-11)

#: Every mass-clear not yet restored, kept beside `prices.json` so its undo outlives the toast
#: and a reload. EVERY ONE, NOT ONLY THE NEWEST (the owner's standing undo rule, "until it's
#: built on"): a second clear must not take away the first one's way back. A restore removes
#: the clear it restored. A send that carries a cleared SKU builds on that clear, and the
#: route refuses it from then on.
LAST_CLEAR_FILENAME = "prices-cleared.json"


def last_clear_path() -> Path:
    from store import files

    return files.prices_path().with_name(LAST_CLEAR_FILENAME)


def read_clears() -> List[dict]:
    """Every kept clear, oldest first, each `{id, at, cleared}`. A file that will not parse is
    no clears: the undo is lost, and nothing in `prices.json` is at risk. A file in the older
    one-clear shape `{at, cleared}` reads as one clear whose id is its `at`."""
    target = last_clear_path()
    if not target.is_file():
        return []
    try:
        data = json.loads(target.read_text("utf-8"))
    except (OSError, ValueError):
        return []
    if not isinstance(data, dict):
        return []
    rows = data.get("clears")
    if rows is None and "cleared" in data:
        rows = [{"id": str(data.get("at")), **data}]
    out = []
    for row in rows if isinstance(rows, list) else []:
        if isinstance(row, dict) and isinstance(row.get("cleared"), dict) and isinstance(row.get("at"), int):
            out.append({"id": str(row.get("id") or row["at"]), "at": row["at"], "cleared": row["cleared"]})
    return out


def _write_clears(clears: List[dict]) -> None:
    from store import files

    if not clears:
        last_clear_path().unlink(missing_ok=True)
        return
    files.write_json(last_clear_path(), {"clears": clears})


def kept_rows(book: "Corpus", skus: Iterable[str]) -> dict:
    """The answers `book` holds for `skus`, in the shape a kept clear keeps them."""
    return {
        sku: {
            "value": answer.value,
            **({"at": answer.at} if answer.at else {}),
            **({"from_run": answer.from_run} if answer.from_run else {}),
        }
        for sku in skus
        if (answer := book.answers.get(sku)) is not None
    }


def never_removed(cleared: dict, present: dict) -> bool:
    """Whether any row of a kept clear is still in `present` exactly as kept. A clear removes all
    its rows in one write, so one such row means that write never happened."""
    return any(sku in present and present[sku] == row for sku, row in cleared.items())


def write_last_clear(cleared: dict, at: int) -> str:
    """Keep the answers a clear removed, verbatim, and the unix second it removed them, beside
    every clear kept before it. Returns the new clear's id.

    An older one holding a row this one holds, as it is, was never removed (a kill landed between
    the two writes), so this one replaces it.

    `at` is on the posted-price clock (`store/postings.py`), because a send is what builds
    on a clear, and the two stamps must compare.
    """
    clears = read_clears()
    taken = {row["id"] for row in clears}
    ident, n = str(int(at)), 1
    while ident in taken:
        n += 1
        ident = f"{int(at)}-{n}"
    clears = [row for row in clears if not never_removed(row["cleared"], cleared)]
    clears.append({"id": ident, "at": int(at), "cleared": dict(cleared)})
    _write_clears(clears)
    return ident


def read_last_clear() -> Optional[dict]:
    """The newest kept clear, or None."""
    clears = read_clears()
    return clears[-1] if clears else None


def drop_clear(ident: str) -> None:
    """Remove one kept clear, by id. The others stay."""
    _write_clears([row for row in read_clears() if row["id"] != ident])


def drop_unrun_clears(before: "Corpus") -> None:
    """Forget every kept clear whose rows are all still in `before`, the file as a writer found it.

    A kill between a clear's two writes leaves one. Only its untouched rows tell it apart from a
    clear that ran: once each row is edited or emptied, it would be offered for prices it never
    cleared. So every writer that changes or removes a row asks first, inside the corpus lock.
    """
    clears = read_clears()
    ran = [row for row in clears if kept_rows(before, row["cleared"]) != row["cleared"]]
    if len(ran) != len(clears):
        _write_clears(ran)


# ------------------------------------------------------------------ the kept ticks

#: The ticks the owner pressed on `#/pricing`, kept beside `prices.json` so they survive a reload
#: (the owner asked that ticks save, so he never re-ticks). SKU -> `{"price", "on"}`: `price` is
#: the suggested price the press was made against, `on` is the press, so an untick is kept too,
#: `group` is the group the row sat in when it was pressed (`needs_you` or `suggested`), and `asking`
#: is the price TCGplayer showed then.
#:
#: A SIDE FILE AND NOT A KEY IN `prices.json`, for the reason the kept clears are one: a tick is a
#: change to what the next send carries and no answer for a card. In the corpus it would move the
#: file's revision on every press, and `PUT /pricing` would answer 409 to the screen's own autosave.
#: Whether a kept tick still holds is `pipeline/worklist.py:with_ticks`'s call.
TICKS_FILENAME = "pricing-ticks.json"


def ticks_path() -> Path:
    from store import files

    return files.prices_path().with_name(TICKS_FILENAME)


def ticks_revision() -> str:
    """The digest of the kept ticks. No file is no ticks, which has a digest too: `""` reads as "no digest" to a
    caller that tests it, so a write by another writer would not be seen from empty."""
    import hashlib

    return revision(ticks_path()) or hashlib.sha256(b"").hexdigest()[:16]


def read_ticks() -> Dict[str, dict]:
    """Every kept tick, SKU -> `{"price", "on", "group"}`, and `asking` where one was kept. A file that will not
    parse is no ticks: a tick lost is a tick pressed again, and nothing in `prices.json` is at risk. A tick with no
    group (one kept before the group was stored) is not read: it could hold in no group."""
    target = ticks_path()
    if not target.is_file():
        return {}
    try:
        data = json.loads(target.read_text("utf-8"))
    except (OSError, ValueError):
        return {}
    rows = data.get("ticks") if isinstance(data, dict) else None
    out: Dict[str, dict] = {}
    for sku, row in (rows if isinstance(rows, dict) else {}).items():
        if isinstance(row, dict) and isinstance(row.get("price"), str) and isinstance(row.get("on"), bool) and isinstance(row.get("group"), str):
            out[str(sku)] = _tick(row)
    return out


def _tick(row: dict) -> dict:
    """The fields of one kept tick."""
    asking = {"asking": row["asking"]} if isinstance(row.get("asking"), str) else {}
    typed = {"typed": True} if row.get("typed") is True else {}
    return {"price": row["price"], "on": row["on"], "group": row["group"], **asking, **typed}


def change_ticks(keep: Dict[str, dict], drop: Iterable[str] = ()) -> None:
    """Keep `keep` (SKU -> `{"price", "on", "group", "asking"}`) over the ticks already kept, and forget `drop`.
    The caller holds the store lock (`files.exclusive`). The file goes when no tick is left."""
    from store import files

    ticks = read_ticks()
    for sku in drop:
        ticks.pop(str(sku), None)
    ticks.update({str(sku): _tick(row) for sku, row in keep.items()})
    if not ticks:
        ticks_path().unlink(missing_ok=True)
        return
    files.write_json(ticks_path(), {"ticks": ticks})


# ------------------------------------------------------------------ provenance and the digest


def revision(path: Optional[Path] = None) -> str:
    """A short digest of the corpus as it stands on disk, or `""` if there is no file.

    ONE IMPLEMENTATION, FOR BOTH WRITERS, AND THAT IS THE WHOLE REASON IT IS HERE. This was
    `server/pipeline_routes.py:_corpus_revision` and served the route alone, so `PUT /pricing`
    was guarded against a stale write while `banchi reprice apply` and `prices adopt` — which
    read-modify-write the same file from a subprocess — were not. `cli/` may not import
    `server/`, so the guard could not be shared until it moved down here.

    IT ALSO CLOSES A HAZARD THE ROUTE'S OWN TEST NAMES. `check_corpus_revision`'s header warns
    that a digest CACHE in the route would leave a route-only test green while the real refusal
    silently stopped firing. One reader of the file, for every writer, is what makes that
    unrepresentable rather than merely untested.

    OUT OF BAND, IN THE ENVELOPE, AND NEVER INSIDE THE DOCUMENT. `#/pricing` decides "unsaved"
    by comparing the corpus object it holds against the one it last sent, BY IDENTITY. A
    revision inside the document would mean rebuilding that object every time a write lands,
    which is the endless unsaved -> saving -> unsaved oscillation that screen was built to
    avoid.
    """
    import hashlib

    from store import files  # local: `pipeline/` must not import `store/` at module scope

    target = Path(path) if path is not None else files.prices_path()
    if not target.is_file():
        return ""
    return hashlib.sha256(target.read_bytes()).hexdigest()[:16]


def typed_digest(book: "Corpus") -> str:
    """A digest of what a person set in `book`: the policy, and each price and hold.

    For a press that writes the file itself before it prices from it, where `revision` would refuse the press's own
    write: a join seeds an empty answer for a card with no market price, which sets nothing and does not move this.
    """
    import hashlib

    answers = {sku: [answer.value, answer.channel] for sku, answer in book.answers.items() if answer.value is not None}
    body = json.dumps([book.to_payload()["policy"], answers], sort_keys=True)
    return hashlib.sha256(body.encode("utf-8")).hexdigest()[:16]


def stamp_answers(before: "Corpus", after: "Corpus", at: str) -> List[str]:
    """Stamp `at` on every PRICE answer in `after` that `before` did not already hold, in place.

    Returns the SKUs stamped, so a caller can say how many answers it just dated.

    PURE, AND THE CLOCK COMES FROM THE CALLER — `pipeline/reprice.py:plan` takes its `now` the
    same way and for the same reason: a module that reads a clock cannot be driven by a test
    that wants to be at a particular moment.

    WHY IT EXISTS. `Answer.at` was written in exactly ONE place in this repo,
    `cli/cmd_reprice.py`'s apply, and read in exactly one, that command's own ratchet. So
    `priced_recently` meant "this store MARKED THIS DOWN recently" while D100 claimed it meant
    *"a card the operator hand-priced on `#/pricing` yesterday is not stale"*. It did not: the
    screen has never stamped anything. Hand-price fifty live listings and every one of them
    still read as stale the next morning.

    THREE RULES, AND EACH ONE IS LOAD-BEARING.

    1. DIFF-BASED, NEVER BLANKET. `#/pricing` PUTs the WHOLE document on every debounced save.
       Stamping unconditionally moves every answer's `at` to now on every keystroke, and the
       entire corpus reads `priced_recently` forever — the ratchet inverted into a permanent
       refusal. An answer whose value and channel are unchanged keeps the `at` it has.

    2. `channel == "price"` ONLY. `cli/cmd_join.py` seeds `Answer(value=None,
       channel="unknown")` for every card the catalog could not price, and `join` writes the
       book. Those are not answers; they are the ABSENCE of one, and `pipeline/decisions.py:
       blocking` reads that table to refuse an `emit`. Stamping them would make an UNPRICED
       card read as priced, which is the opposite of the truth in the one direction that costs
       money.

    3. A HOLD IS NOT A PRICE. `Answer.is_hold` covers both spellings — the `withheld` dict and
       a bare `unlisted` — and the ratchet already excludes holds on the read side. Stamping
       one would date a decision NOT to list as though it were a listing.

    NOT CALLED BY `prices adopt`. A folded run answer's real time is unknown, and `from_run` is
    the provenance that migration owes; inventing an `at` for it would date every adopted answer
    to the migration and refuse the whole corpus as `priced_recently` on the next survey.
    """
    stamped: List[str] = []
    # A HOLD'S `before.at` IS THE SERVER'S, NEVER THE CLIENT'S (the Opus review of the first-date
    # ruling, HIGH). A screen can hold a stale date for a price it typed this visit, and the
    # release below trusts `before.at`. So every hold's `before.at` is set here, from what the
    # store holds now, before any release is judged against it.
    for sku, answer in after.answers.items():
        if answer.is_hold and isinstance(answer.value, dict) and isinstance(answer.value.get("before"), dict):
            _seal_hold_date(answer.value["before"], before.answers.get(sku))
    for sku, answer in after.answers.items():
        if answer.channel != "price" or answer.is_hold:
            continue
        # THE COMPARISON IS ON THE ANSWER, NOT ON THE STAMP. `_token` folds `0.50` and `0.5`
        # into one answer for D86's reason, and the same fold has to apply here or a screen
        # that round-trips a price through a text field re-dates it on every save.
        previous = before.answers.get(sku)
        if (
            previous is not None
            and not previous.is_hold
            and previous.channel == answer.channel
            and _token(previous.value) == _token(answer.value)
        ):
            answer.at = previous.at
            continue
        # A PRICE RETURNING FROM A HOLD KEEPS ITS FIRST DATE (the owner's ruling, "Keep the first
        # date (Recommended)"). A hold carries the answer it replaced in `before`, date and all.
        # A release, or U on the hold, sends that same answer back with that same `at`. It is
        # the assertion that an answer given earlier was never withdrawn, as a restore is
        # (`do_pricing_restore`), so it is not re-dated. Every part must match: the value, the
        # channel, and the date. Anything else is a new answer, and dates today.
        returning = _hold_before(previous)
        if (
            returning is not None
            and returning.get("at")
            and answer.at == returning.get("at")
            and str(returning.get("channel") or "price") == answer.channel
            and _token(returning.get("value")) == _token(answer.value)
        ):
            continue
        answer.at = at
        stamped.append(sku)
    return stamped


def _seal_hold_date(kept: dict, previous: Optional["Answer"]) -> None:
    """Set a hold's `before.at` from the stored answer the hold replaces, in place.

    ANY DATE THE CLIENT SENT IS DROPPED FIRST. The date is kept only when the stored answer is
    the one `before` names, by value and channel: a stored price gives its own `at`, and a
    stored hold over the same answer gives the `before.at` this function set when that hold
    was first stored. Anything else leaves no date, so a release dates today.
    """
    kept.pop("at", None)
    if previous is None:
        return
    channel = str(kept.get("channel") or "price")
    source = _hold_before(previous) if previous.is_hold else {
        "value": previous.value, "channel": previous.channel, "at": previous.at,
    }
    if (
        source is not None
        and source.get("at")
        and str(source.get("channel") or "price") == channel
        and _token(source.get("value")) == _token(kept.get("value"))
    ):
        kept["at"] = source["at"]


def _hold_before(previous: Optional["Answer"]) -> Optional[dict]:
    """The answer a stored hold replaced (`#/pricing` keeps it in `before`), or None."""
    if previous is None or not previous.is_hold or not isinstance(previous.value, dict):
        return None
    before = previous.value.get("before")
    return before if isinstance(before, dict) else None


# ------------------------------------------------------------------- clearing typed prices


def parse_stamp(stamp: Optional[str]) -> Optional[datetime]:
    """An ISO stamp as an aware datetime; naive reads as UTC, garbage reads as `None`.

    IT LIVES HERE BECAUSE `Answer.at` DOES. This module defines the stamp, `stamp_answers`
    writes it, and `clearable` below reads it — a parser for it anywhere else is a second
    answer to *how old is this answer*. `pipeline/reprice.py:_parse_stamp` delegates to this
    one; its own docstring gave the reason it could not simply use `store/master.py`'s — *"this
    module does not import `store`"* — and that reason is satisfied here, since `pipeline/
    corpus.py` imports `store` only inside function bodies for the identical constraint.

    `store/master.py` keeps its own, and that is not drift: it parses stamps the STORE wrote,
    is reached from code that already has the database open, and `pipeline/` may not import it.
    """
    if not stamp:
        return None
    try:
        when = datetime.fromisoformat(str(stamp))
    except (TypeError, ValueError):
        return None
    if when.tzinfo is None:
        when = when.replace(tzinfo=timezone.utc)
    return when


def age_in_days(stamp: Optional[str], now: str) -> Optional[int]:
    """Whole days between `stamp` and `now`, or `None` when either does not parse.

    WHOLE DAYS AND NOT A RATIO, because the figure is read by a person choosing a window. An
    answer written five days and twenty hours ago is five days old, which is what
    `datetime.timedelta.days` says and what the operator would say.

    A STAMP IN THE FUTURE READS AS 0 rather than negative. Clocks move backwards — a restore, a
    timezone change on the rig — and a negative age would make an answer sort ahead of every
    other one in a control whose whole job is "older than".
    """
    when = parse_stamp(stamp)
    reading = parse_stamp(now)
    if when is None or reading is None:
        return None
    return max(0, (reading - when).days)


@dataclass
class Clear:
    """What a mass-clear would remove from a corpus, and what it would leave standing.

    EVERY LIST IS NAMED RATHER THAN COUNTED, because the screen that draws this has to be able
    to say *which* answers it is about to destroy and the route has to hand back the ones it
    did. A count cannot be undone.
    """

    #: The SKUs whose answer this clear removes.
    skus: List[str] = field(default_factory=list)
    #: In scope and left alone because a hold is a judgement, not a typed price (D86).
    holds: List[str] = field(default_factory=list)
    #: In scope and left alone because `channel != "price"` is the ABSENCE of an answer.
    unknown: List[str] = field(default_factory=list)
    #: In scope, a typed price, and left alone because an age filter cannot place an answer
    #: that carries no readable `at`. Empty when no age filter was asked for, since then
    #: there is nothing for an undated answer to fail.
    undated: List[str] = field(default_factory=list)


def clearable(
    book: "Corpus",
    *,
    now: str,
    skus: Optional[Iterable[str]] = None,
    older_than_days: Optional[int] = None,
) -> Clear:
    """Which of this corpus's answers a mass-clear may remove, and which it may not.

    WHY THE OPERATOR ASKED FOR THIS, IN THEIR WORDS: *"after several emits a lot of pricing is
    pre typed but stale and there's no way to mass clear"*. A typed answer pre-fills the field
    on every `#/pricing` row it appears on and there was no control anywhere that removed one
    without retyping it. Measured on their store, 2026-09-12: **269 of 407 typed prices — 66% —
    were answered on 2026-09-07**, five days before they were still being offered as the price
    to send.

    THIS IS A CONTROL AND NOT A POLICY, WHICH IS THE OWNER'S OWN RULING. Asked whether a typed
    price should go stale by itself after N days they said: *"Just give me a mass-clear
    button."* So there is no expiry here, no TTL and no auto-stale — `older_than_days` is a
    filter the operator points, spent by one press, and an answer nobody clears stands forever.

    THE SET IT MAY TOUCH IS THE TYPED PRICES: WHAT `stamp_answers` DATES, LESS A SENT SUGGESTION,
    and that tie to the date is the safety argument. That function stamps an answer when
    `channel == "price" and not is_hold`. A sent suggestion (`Answer.source`) passes that test and
    is dated, and the owner did not type it, so it is left out here. The other answers it must not
    touch are these:

    - A HOLD IS NOT A PRICE (D86). `withheld` carries a reason, a watch and a note — a
      judgement the operator wrote in words. Removing one does not return a row to a blank
      field with a suggestion behind it; it puts the card back into the next `emit`, which is
      a money consequence in the direction that costs. The owner's store carries **23**, every
      one of them `bullish`. A clear never touches them, and the screen says the figure rather
      than leaving it to be discovered.
    - `channel != "price"` IS THE ABSENCE OF AN ANSWER. `cli/cmd_join.py` seeds
      `Answer(value=None, channel="unknown")` for every card the catalogue could not price, and
      `pipeline/decisions.py:blocking` reads that table to refuse an `emit`. Clearing one would
      make an unpriced card read as though nothing were owed on it — again in the direction
      that costs money.
    - AN UNDATED ANSWER CANNOT BE PLACED BY AN AGE FILTER. 20 of the owner's carry no `at`:
      they predate `stamp_answers`, or the migration folded them in with `from_run` and D103
      states why inventing a date for those is refused. They are almost certainly the OLDEST
      answers in the file, and "almost certainly" is not something this repo clears money on.
      So an age filter leaves them alone and names them; `older_than_days=None` — the operator
      saying *all of them* — takes them like any other typed price.

    `skus` IS A SCOPE AND NEVER A PREDICATE. The route takes the client's list only to narrow
    *which* answers are considered — the worklist the operator is looking at — and re-derives
    membership here, from the file as it stands, on every call. A screen cannot name an answer
    into being clearable: hand this a hold's SKU and it lands in `holds`.

    `now` COMES FROM THE CALLER, for `stamp_answers`' reason: a module that reads a clock cannot
    be driven by a test that wants to be at a particular moment.
    """
    from store import postings  # local: `pipeline/` must not import `store/` at module scope

    scope = None if skus is None else {str(sku) for sku in skus}
    out = Clear()
    for sku, answer in sorted(book.answers.items()):
        if scope is not None and sku not in scope:
            continue
        if answer.source == postings.SUGGESTED:
            continue  # a sent suggestion is no typed price (`Answer.source`)
        if answer.channel != "price":
            out.unknown.append(sku)
            continue
        if answer.is_hold:
            out.holds.append(sku)
            continue
        if older_than_days is None:
            out.skus.append(sku)
            continue
        age = age_in_days(answer.at, now)
        if age is None:
            out.undated.append(sku)
        elif age >= older_than_days:
            out.skus.append(sku)
    return out


# ------------------------------------------------------------------ folding the run files in


@dataclass
class Change:
    """One SKU the migration had to choose an answer for, and what it chose."""

    sku: str
    kept: str
    dropped: List[Tuple[str, str]]
    hold_lost: bool
    #: `kept` and `dropped` as the owner reads them (`shown`); the fields above are compare keys.
    kept_shown: str = ""
    dropped_shown: List[Tuple[str, str]] = field(default_factory=list)


@dataclass
class Kept:
    """One SKU a run file answers that the corpus already answers, left as the corpus has it.

    THE CORPUS'S ANSWER IS THE NEWER FACT. After the first adoption every answer is written on
    `#/pricing` into the corpus, and a run file that still names the SKU is the older sitting
    by construction — so a re-adopt keeps the corpus and REPORTS the file, and only `--force`
    reverses that. `in_file` and `in_corpus` are `_token`s, so the line can say whether the
    two actually differ.
    """

    sku: str
    run: str
    in_file: str
    in_corpus: str
    in_file_shown: str = ""
    in_corpus_shown: str = ""


def adopt(
    run_answers: List[Tuple[str, dict]],
    corpus: Optional[Corpus] = None,
    *,
    replace: bool = True,
    had_file: bool = False,
) -> Tuple[Corpus, List[Change], List[Kept]]:
    """Fold per-run `decisions.json` documents into one corpus. Newest wins, changes reported.

    `replace=True`: every answer in a file lands over the base, newest file last. It is the
    first adoption, or `--force`. `replace=False`: a SKU the corpus already answers is left
    alone and returned as a `Kept`, and a SKU it does not is added. Both fold into the corpus
    handed in — never into a fresh one, which would drop every answer written on `#/pricing`
    since the last fold.

    `had_file` says the store already had a `prices.json`. Its price rule, basis and
    cheap-card price are then never touched, whatever `replace` is: an old run's file must
    not put them back. A replace over a store with no file takes the newest run's that stated
    one.

    `run_answers` is `(run name, parsed document)` OLDEST FIRST — run names are date-prefixed,
    so that is the directory order. The last writer wins, which is the owner's ruling on this
    migration: *"Newest run wins, flag what changed."*

    IT REPORTS EVERY OVERWRITE AND MARKS THE ONES THAT COST SOMETHING. Three of the eight
    contested SKUs on this machine are a `withheld` hold answered by a later price — the
    direction that lost money, because a hold is a deliberate "not this one" and the price that
    replaced it was typed by somebody who could not see it. Newest-wins resolves those to the
    price. `hold_lost` is how the report says so, and it is the reason this returns a list of
    `Change` rather than just writing.

    THE POLICY COMES FROM THE NEWEST RUN THAT STATED ONE, for the same reason and with the same
    caveat: measured, the three answers to `sub_threshold` on this machine are `.49`, `floor`
    and `.5`, given in three sittings within eleven minutes of each other. That reads as drift
    rather than as three deliberate lot decisions, which is the owner's reason for making
    policy global at all.
    """
    out = corpus or Corpus()
    # SNAPSHOTTED BEFORE THE WALK, so two files naming one SKU the corpus does not hold still
    # resolve newest-wins between themselves rather than the second reading as "already held".
    already = set(out.answers) if not replace else set()
    # AND IN REPLACE MODE THE CORPUS'S OWN ANSWER IS THE OLDEST ENTRY IN THE HISTORY, so a
    # `--force` that folds a run's price over a hold set on `#/pricing` reports it as the
    # hold-lost change it is, rather than as a SKU nobody disagreed about.
    prior = {sku: answer for sku, answer in out.answers.items()} if replace else {}
    seen: Dict[str, List[Tuple[str, object]]] = {}
    kept: List[Kept] = []
    for name, payload in run_answers:
        if not isinstance(payload, dict):
            continue
        if replace and not had_file:
            for key in ("rule", "basis", "sub_threshold"):
                if payload.get(key) is not None:
                    setattr(out, key, payload[key])
        for table in ("overrides", "no_market_data"):
            for sku, value in (payload.get(table) or {}).items():
                if value is None:
                    continue
                if str(sku) in prior and str(sku) not in seen:
                    held = prior[str(sku)]
                    seen[str(sku)] = [(held.from_run or "corpus", held.value)]
                if str(sku) in already:
                    kept.append(
                        Kept(
                            sku=str(sku),
                            run=name,
                            in_file=_token(value),
                            in_corpus=_token(out.answers[str(sku)].value),
                            in_file_shown=shown(value),
                            in_corpus_shown=shown(out.answers[str(sku)].value),
                        )
                    )
                    continue
                seen.setdefault(str(sku), []).append((name, value))
                out.answers[str(sku)] = Answer(
                    value=value,
                    from_run=name,
                    channel="unknown" if table == "no_market_data" else "price",
                )

    changes: List[Change] = []
    for sku, history in seen.items():
        if len(history) < 2:
            continue
        tokens = {_token(value) for _, value in history}
        if len(tokens) < 2:
            # SAME ANSWER IN TWO FILES IS NOT A CHANGE. Four of the eight contested SKUs are
            # `0.5` against `.5` — one figure typed twice — and reporting those would bury the
            # three that matter under noise nobody needs to read.
            continue
        kept_run, kept_value = history[-1]
        changes.append(
            Change(
                sku=sku,
                kept=f"{_token(kept_value)} ({kept_run})",
                dropped=[
                    (name, _token(value))
                    for name, value in history[:-1]
                    if _token(value) != _token(kept_value)
                ],
                hold_lost=(
                    any(_is_hold(value) for _, value in history[:-1])
                    and not _is_hold(kept_value)
                ),
                kept_shown=f"{shown(kept_value)} ({kept_run})",
                dropped_shown=[
                    (name, shown(value))
                    for name, value in history[:-1]
                    if _token(value) != _token(kept_value)
                ],
            )
        )
    return out, changes, kept


def retirable(run_answers: List[Tuple[str, dict]], corpus: Corpus) -> List[str]:
    """The run names whose every answered SKU the corpus now answers — the files `adopt` may retire.

    A FILE IS RETIRED ONLY WHEN NOTHING IN IT IS LOST, and "lost" is measured against the
    corpus rather than against what this fold added: a re-adopt that kept the corpus's answer
    for a SKU still leaves that SKU answered, so the file naming it has nothing left to say.
    A file the fold could not read is never in `run_answers` and so is never here.
    """
    out: List[str] = []
    for name, payload in run_answers:
        if not isinstance(payload, dict):
            continue
        answered = {
            str(sku)
            for table in ("overrides", "no_market_data")
            for sku, value in (payload.get(table) or {}).items()
            if value is not None
        }
        if answered <= set(corpus.answers):
            out.append(name)
    return out


def _is_hold(value: object) -> bool:
    if isinstance(value, dict):
        return decisions_mod.WITHHELD_KEY in value
    return str(value).strip().lower() == decisions_mod.pricing.UNLISTED


def shown(value: object) -> str:
    """An answer as the owner reads it: a price with cents, a hold's reason text untouched.
    Display only; `_token` is the compare key."""
    if isinstance(value, dict):
        reason = value.get(decisions_mod.WITHHELD_KEY, "")
        watch = value.get(decisions_mod.WATCH_KEY)
        return f"held: {reason}" + (f" above {pricing.money(watch)}" if watch else "")
    text = str(value).strip()
    if text.lower() == decisions_mod.pricing.UNLISTED:
        return "unlisted"
    return pricing.money(text)


def _token(value: object) -> str:
    """An answer as a comparable string. `0.50` and `0.5` are ONE answer, for D86's reason."""
    if isinstance(value, dict):
        reason = value.get(decisions_mod.WITHHELD_KEY, "")
        watch = value.get(decisions_mod.WATCH_KEY)
        return f"held: {reason}" + (f" above ${watch}" if watch else "")
    text = str(value).strip()
    if text.lower() == decisions_mod.pricing.UNLISTED:
        return "unlisted"
    try:
        # `normalize()` IS THE COMPARISON AND `_plain` IS THE RENDERING, and they were one
        # call until 2026-09-06. Normalising folds `0.50` and `0.5` into one answer, which is
        # the whole point — and it also folds `7000.00` into `7E+3`, because that is what
        # `Decimal.normalize` does to a round number of at least 100. Every string here is
        # printed to the operator by `cli/cmd_prices.py`, so the two highest-value figures
        # this repo has ever handled — a $7,000 listing and a $750 test publish — both
        # rendered as exponents in the report that names what a price was changed to.
        return f"${_plain(Decimal(text).normalize())}"
    except (ArithmeticError, InvalidOperation, ValueError):
        # A value `Decisions.parse` will refuse later. Reported as typed rather than guessed.
        return text


def _plain(number: Decimal) -> str:
    """A normalised `Decimal` as digits, never scientific notation.

    `Decimal("7000.00").normalize()` is `Decimal("7E+3")` and `str()` of it says so. The fix
    is `quantize` back to a whole exponent, which is exact for a value that only LOST
    trailing zeros — the case `normalize` produces — and cannot lose a significant digit.
    Small values are unaffected: `0.49` normalizes to itself.
    """
    if number == number.to_integral_value() and number.as_tuple().exponent > 0:
        return str(number.quantize(Decimal(1)))
    return str(number)
