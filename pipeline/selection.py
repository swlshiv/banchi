"""WHICH CARDS A PRESS IS OVER — one object, and the drawer is one of its terms.

THE BOX STOPPED BEING THE UNIT OF WORK HERE. `server/pipeline_routes.py:_resolve_scope`
refused any request that did not name a positive integer `box` — *"A run is always scoped to
one box"* — and `banchi identify` took exactly one directory. So "identify everything that
still needs it" was not a thing an operator could ask for, and a pile spanning two drawers was
two presses whatever the cards were.

THE TERMS ARE NAMES THE STORE ALREADY HAS FOR A GROUP OF CARDS, and that is the whole of the
design rule. Nothing here invents a grouping: `box` and `index` are `store/master.py:Card`'s
own two coordinates (the card record's, which is where a moved card is, and not its sidecar's, which
still names the drawer it left), `bid` is D145's true index, a section is the dividers somebody put in the
drawer (D10), `game` is D21's per-card claim, `state` is `master.STATES` verbatim, a key is
`identify/sidecar.py:Capture.key` — the same string the cache, the queues, the join and D174's
claim table are all keyed by — and `run` is a run directory's own card list. A term that
needed a new vocabulary would be a second answer to a question the store already answers.

EVERY TERM NARROWS AND NONE WIDENS, so the order they are applied in cannot change the answer
and there is no precedence to remember. The roots say which photographs are in view; each term
removes some of them. That is also what makes the empty answer safe to refuse rather than
having to be interpreted: nothing matched means these terms name no card, not that one term
overrode another.

THE ROOTS ARE PATHS AND THE TERMS ARE FACTS ABOUT CARDS, which is the one asymmetry worth
knowing. `captures/cards/box3` is a CONVENTION — `identify/sidecar.py`'s own header says the
box marker in a path is a recovery route and the card record is the claim — and this store has two
runs that prove it: `2026-08-29-box1-01`'s 99 cards and `2026-09-02-box6-01`'s 65 are all in
box 3 today, while the path says 1 and 6. So `--box 3` filters on the drawer the card record names, or
on what the sidecar RECORDED for a photograph with no card, and never on where the file sits.
Pointing at a path is how you say "these photographs", not "this drawer".

`narrow` READS NOTHING: `needs_store` and `needs_run` say what a caller has to fetch, and it
takes them, and the `places` of each photograph's card, as arguments, so the harness can drive every branch without a store. `resolve` is the
reader, and a selection with no path reads only the sidecars of the cards the store says it
names: its `keys`, its `run`'s keys, or the cards its `state`, `since`, `box`, `bid`, `section`
and `game` terms choose.
"""

from __future__ import annotations

import os
import re
from dataclasses import dataclass, fields, replace
from pathlib import Path
from typing import Any, Callable, Dict, Iterable, List, Mapping, Optional, Sequence, Tuple

from pipeline import games
from store import db, files, master
from store import photos

# HOW MANY KEYS ONE SELECTION MAY NAME. The bound is `ARG_MAX` and not a judgement about how
# many cards an operator may tick: `Selection.flags` puts the list in a child's argv, and Darwin
# caps argv-plus-environment at 1,048,576 bytes (`getconf ARG_MAX`, measured). A comma-joined
# list of 20,000 `box/index` keys is about 180 KB of that. The store holds 2,535 photographs and
# its largest drawer 887, so this is an order of magnitude above anything physical and an order
# of magnitude below the ceiling that would turn a big tick list into `E2BIG` — which is the
# failure mode worth bounding, because it arrives as an `OSError` from `Popen` rather than as a
# refusal anybody can read.
MAX_KEYS = 20_000

# A position key, `box/index`, exactly as `identify/sidecar.py:Capture.key` composes it. Both
# halves are positive integers with no padding: `store/master.py:position_key` is the other end
# of this string and `3/017` is not a key it would ever write.
KEY = re.compile(r"^([1-9][0-9]*)/([1-9][0-9]*)$")

# The capture root every box's directory sits under. Named here rather than imported from
# `server/pipeline_routes.py:box_capture_dir` for `cli/cmd_identify.py:_scope_for`'s reason —
# the pipeline does not depend on the server — and it is the same expression in both places.
CAPTURES = ("captures", "cards")


def _drawers(one: str, many: str, values: Sequence[int]) -> str:
    """`box 3`, `boxes 3 and 5`, `boxes 3, 4 and 5`. Sentences on screen, not machine strings.

    `docs/DESIGN.md`'s register rule reaches a refusal as much as a heading — this string is
    what the preflight's own report, the selection sentence and every refusal in
    `server/pipeline_routes.py` all print, so `boxes [3, 4, 5]` would be a Python repr leaking
    into the one line an operator reads before spending money.
    """
    names = [str(v) for v in values]
    if len(names) == 1:
        return f"{one} {names[0]}"
    if len(names) == 2:
        return f"{many} {names[0]} and {names[1]}"
    return f"{many} {', '.join(names[:-1])} and {names[-1]}"


# What the cards of each state of `store/master.py:STATES` are called in a sentence.
_STATE_WORDS = {
    master.CAPTURED: "every card still to be read",
    master.IDENTIFIED: "every card already read",
    master.SOLD: "every sold card",
    master.RETIRED: "every retired card",
    master.MOVED: "every moved card",
}

# What a refusal says after "no card" where a state has none.
_STATE_NONE = {
    master.CAPTURED: "is still to be read",
    master.IDENTIFIED: "has been read",
    master.SOLD: "is sold",
    master.RETIRED: "is retired",
    master.MOVED: "has been moved",
}


def _boxes_said(values: Sequence[int], inventory) -> str:
    """The drawers by the names the store has for them (D259), by number where each name is the number."""
    entries = [None if inventory is None else inventory.box(n) for n in values]
    names = [((entry.name or "") if entry is not None else "").strip() for entry in entries]
    if all(not name or name.casefold() == f"box {n}" for n, name in zip(values, names)):
        return _drawers("box", "boxes", values)
    said = [name or f"Box {n}" for n, name in zip(values, names)]
    return said[0] if len(said) == 1 else f"{', '.join(said[:-1])} and {said[-1]}"


class SelectionError(Exception):
    """A selection that cannot be read, or that names no card.

    TWO KINDS AND THE CALLER NEEDS TO TELL THEM APART, which is what `empty` is for. A term
    this cannot parse is the request's fault and is a 400; a well-formed selection that matched
    nothing is a 404, and `server/pipeline_routes.py` maps it to one. The CLI prints either and
    exits 1, because a terminal has no status codes to disagree about.
    """

    def __init__(self, code: str, message: str, *, empty: bool = False):
        super().__init__(message)
        self.code = code
        self.empty = empty


def _positives(raw: Any, term: str) -> Tuple[int, ...]:
    """`3` or `[3, 4, 5]` -> a tuple of drawer numbers, deduplicated and in order.

    A BARE INTEGER READS AS A LIST OF ONE, which is D180's own read-side widening applied to the
    thing that replaced it — every request ever written against `_resolve_scope` sent
    `{"box": 3}` and still means box 3, with no migration and no second spelling.

    THE LIST IS WHY THE ONE MULTI-DRAWER PRESS THIS STORE HAS MADE IS NOT A REGRESSION.
    Measured: on 2026-09-01T21:50:52 the operator sent boxes 3, 4 and 5 in one press — three
    run directories created in the same second, all `started_by: app` — so a selection that
    could name only one drawer would have taken a capability away. A filter naming three values
    is still one filter, one selection, one reading and ONE run, which is strictly less work
    downstream than the three runs that press actually produced.
    """
    values = raw if isinstance(raw, (list, tuple)) else [raw]
    if not values:
        raise SelectionError(
            "selection_invalid",
            f"`{term}` must be a positive integer or a non-empty array of them.",
        )
    out: List[int] = []
    for value in values:
        if not isinstance(value, int) or isinstance(value, bool) or value <= 0:
            raise SelectionError(
                "selection_invalid",
                f"`{term}` holds {value!r}, which is not a positive integer.",
            )
        if value not in out:
            out.append(value)
    return tuple(sorted(out))


@dataclass(frozen=True)
class Selection:
    """The cards a press is over, as it was asked for.

    FROZEN AND DERIVED-ONLY, so the thing that was quoted and the thing that is spent are the
    same object. D33's two-step gate is a preflight and a confirm over one selection, and the
    one way that gate fails in substance is the confirm describing a different send from the
    quote. `Selection` is built once per request from the payload, hashes and compares by
    value, and `flags` is a pure function of it — so the argv the preflight child gets and the
    argv the paid child gets are equal strings whenever the selections are equal.
    """

    # The directories whose photographs are in view. Empty means every capture in the store,
    # which is the one selection a terminal will not perform without `--all` being typed.
    paths: Tuple[str, ...] = ()
    state: Optional[str] = None
    # THE DRAWERS, AND IT IS A TUPLE BECAUSE ONE PRESS HAS NAMED THREE. `box` is the number on
    # the shelf and `bid` is D145's true index; both are filters over what each capture
    # recorded, and both accept one value or several. `section` below needs exactly one, because
    # a divider is a boundary inside one drawer.
    box: Optional[Tuple[int, ...]] = None
    bid: Optional[Tuple[int, ...]] = None
    section: Optional[int] = None
    game: Optional[str] = None
    since: Optional[str] = None
    keys: Optional[Tuple[str, ...]] = None
    run: Optional[str] = None

    # --------------------------------------------------------------- what it asks of a caller

    @property
    def named(self) -> bool:
        """Does this selection narrow anything at all?

        THE ONE PROPERTY THE TWO SURFACES DISAGREE ABOUT, and the disagreement is deliberate
        rather than a default that drifted. A selection that names nothing is every photograph
        in the store, and the two callers are not in the same position to be handed that: the
        screen has the free preflight and a confirm in front of it, and a terminal has a
        newline. So `cli/cmd_identify.py` refuses `not named` unless `--all` is typed, the
        route does not refuse it, and `flags` emits `--all` so the child the route spawns does
        not refuse itself. Both gates are written where they apply; neither is a default.
        """
        return bool(
            self.paths
            or self.state
            or self.box
            or self.bid
            or self.section
            or self.game
            or self.since
            or self.keys
            or self.run
        )

    @property
    def needs_store(self) -> bool:
        """Do any of these terms have to be looked up in the store to JUDGE a capture?

        `narrow` takes the store for an id and a section (the registry's) and a state and a
        capture time (the card record's). `box` and `game` are judged by the card record too, but
        through `places`, which `resolve` reads; `keys` too, by the card's record position, while a `run`
        is judged by the key each sidecar kept, or for a moved card by its recorded photograph. `answered_by_store`
        below is the other question: which photographs `resolve` reads.
        """
        return bool(self.bid or self.section or self.state or self.since)

    @property
    def answered_by_store(self) -> bool:
        """Does the store pick which photographs `resolve` reads, so no walk is needed?

        `box`, `bid`, `section`, `game`, `state` and `since` are columns of the card record,
        and `section` always comes with a box or an id (`check`). `narrow` then judges each
        photograph read, by its card's record, so the store only narrows the reading.
        `keys` and `run` name positions and are answered by `resolve` through the store a
        different way: `keys` by the card's record position, `run` by the capture key each photograph was taken under or, for a moved card, its recorded photograph.
        """
        return bool(self.state or self.since or self.box or self.bid or self.game)

    @property
    def needs_run(self) -> bool:
        return bool(self.run)

    def roots(self, home: Path) -> List[Path]:
        """The directories to scan. The whole capture root where nothing was named.

        ONE ROOT RATHER THAN ONE PER BOX, AND THAT IS WHAT MAKES `--box` A FILTER. Scanning
        `captures/cards` finds the same 2,535 photographs in 0.386 s (measured) that five
        per-box scans would, and `identify/sidecar.py:position_from_path` still recovers a box
        from the `box3` directory above a photograph because it walks up as far as the root it
        was given. What it adds is that a card the store files in box 3 is found by `--box 3`
        wherever the file happens to sit — which is the fault the two mis-filed runs above have
        and no narrower root can see.

        AND THE CONTENT-ADDRESSED STORE IS A SECOND DEFAULT ROOT, SINCE D172 (written in
        parallel with this module, neither seeing the other). `store/photos.write` is what
        `do_capture` has filed every photograph under from the moment D172 landed — the card's
        own name, under `<home>/photos/`, a sibling of `captures/cards/` and a directory this
        method never named until now. Left alone, a card captured after both changes merge
        scans as zero photographs FOREVER, on the one caller of this method that spends money
        (`server/pipeline_routes.py:do_pipeline_identify`, through the CLI child it spawns).
        `identify/sidecar.py`'s own header already carries the fourth filename convention for
        this exact layout — no index in a content-addressed name, position read off the
        SIDECAR instead, which `do_capture` writes with `box`/`index` on it — so the reader was
        ready; only the root list here was not.

        GUARDED BY AN EXISTENCE CHECK, so a store with nothing captured since D172 landed scans
        exactly as it always did — this can never raise `FileNotFoundError` for a directory
        that is not there, which matters because `cli/cmd_identify.py` treats that as a hard
        refusal for ANY root it is handed. And an explicit `paths` selection (a caller naming
        its own directories) is never widened behind its back.
        """
        if not self.paths:
            roots = [home.joinpath(*CAPTURES)]
            content_root = photos.root(home)
            if content_root.is_dir():
                roots.append(content_root)
            return roots
        return [Path(p) for p in self.paths]

    # -------------------------------------------------------------------------- the spellings

    def flags(self) -> List[str]:
        """This selection as the argv a child gets. The CLI's spelling of the same object.

        THE ROUTE SPAWNS `banchi identify` AND NO LONGER BUILDS IT A DIRECTORY, which is the
        deletion this module exists for. `_scope_dir` symlinked the chosen photographs into
        `.scopes/box3-<n>-<stamp>` so that a subset could be expressed as the one thing
        `identify` accepted — a path. Measured on the owner's checkout: 264 such directories,
        every single one named `-1-`, so every one was built by the crop PREVIEW stepping one
        card at a time and not one of them was ever a submission. A flag says the same thing
        with nothing on disk to sweep.
        """
        out: List[str] = list(self.paths)
        if self.state:
            out += ["--state", self.state]
        if self.box:
            out += ["--box", ",".join(str(n) for n in self.box)]
        if self.bid:
            out += ["--bid", ",".join(str(n) for n in self.bid)]
        if self.section:
            out += ["--section", str(self.section)]
        if self.game:
            out += ["--game", self.game]
        if self.since:
            out += ["--since", self.since]
        if self.run:
            out += ["--run", self.run]
        if self.keys:
            out += ["--keys", ",".join(self.keys)]
        if not self.named:
            out.append("--all")
        return out

    def describe(self) -> Dict[str, Any]:
        """The selection on the wire and in the run's manifest: the terms that were SET.

        ABSENT RATHER THAN NULL, so a reader can tell a term nobody used from a term set to
        nothing. `_summary` and `runScope.ts` read the manifest's `scope` block for the drawer
        and D145's id; this block sits beside it and records what was ASKED FOR, which is the
        one fact those two cannot reconstruct — a run over box 3 and a run over the store that
        happened to find only box 3 are the same cards and different presses.
        """
        out: Dict[str, Any] = {}
        if self.paths:
            out["paths"] = list(self.paths)
        for term in ("state", "section", "game", "since", "run"):
            value = getattr(self, term)
            if value:
                out[term] = value
        # ALWAYS A LIST HERE, EVEN FOR ONE DRAWER, and that is the opposite of the input rule
        # one function up on purpose: `parse` widens so that no request has to be rewritten,
        # and this narrows so that no READER has to ask which shape it got before it can ask
        # anything else. D180 made exactly that argument about its response shape and it is the
        # half of that entry worth keeping.
        for term in ("box", "bid"):
            value = getattr(self, term)
            if value:
                out[term] = list(value)
        if self.keys:
            out["keys"] = list(self.keys)
        if not self.named:
            out["all"] = True
        return out

    def sentence(self, inventory=None) -> str:
        """What this press is over, in words, for a refusal and a report to agree on. `inventory` names
        the boxes; with none a box is said by its number.

        COMPOSED ONCE FOR EVERY SITE, which is `store/submissions.py:conflict_sentence`'s rule
        one register over: a selection spelled one way by the command's report and another by
        the route's refusal is two things an operator has to learn to read as one.
        """
        parts: List[str] = []
        if self.paths:
            parts.append("under " + ", ".join(self.paths))
        if self.box:
            parts.append(_boxes_said(self.box, inventory))
        if self.bid:
            parts.append(_drawers("drawer id", "drawer ids", self.bid))
        if self.section:
            parts.append(f"section {self.section}")
        if self.game:
            parts.append(str(games.get(self.game).get("label") or self.game))
        if self.state:
            parts.append(_STATE_WORDS[self.state])
        if self.since:
            parts.append(f"photographed since {self.since}")
        if self.run:
            parts.append(f"the cards of run {self.run}")
        if self.keys:
            parts.append(f"{len(self.keys)} named card{'' if len(self.keys) == 1 else 's'}")
        return ", ".join(parts) if parts else "every photograph in the store"


# ------------------------------------------------------------------------------- reading one


def _keys_of(raw: Any) -> Tuple[str, ...]:
    """`["3/17", "4/210"]` -> the same, validated and deduplicated in position order.

    ONE BAD MEMBER REFUSES THE WHOLE LIST rather than being dropped from it, which is the rule
    the finish claim already follows and the rule the old `indices` followed. A selection that
    silently shed the key it could not read would be a press over fewer cards than the operator
    ticked, and `CLAUDE.md`'s standing rule is that a card is never silently dropped.
    """
    if not isinstance(raw, list) or not raw:
        raise SelectionError(
            "selection_invalid",
            "`keys` must be a non-empty array of `box/index` position keys. An empty array is "
            "refused rather than read as every card.",
        )
    if len(raw) > MAX_KEYS:
        raise SelectionError(
            "selection_invalid",
            f"{len(raw)} keys in one selection, and the limit is {MAX_KEYS}. The list reaches "
            f"a child's argv, which Darwin caps at 1 MB.",
        )
    out: List[str] = []
    for value in raw:
        if not isinstance(value, str) or not KEY.match(value):
            raise SelectionError(
                "selection_invalid",
                f"`keys` holds {value!r}, which is not a `box/index` position key.",
            )
        if value not in out:
            out.append(value)
    return tuple(sorted(out, key=lambda k: tuple(int(p) for p in k.split("/"))))


def _state_of(raw: Any) -> str:
    """One of `store/master.py:STATES`, which is the whole vocabulary and is not copied here.

    `master.check_state` IS THE READER, so this list cannot drift from the store's. A sixth
    state added there is selectable the same day with no edit in this file.

    `unjoined` WAS ASKED FOR AND IS NOT HERE, named rather than quietly dropped. It is a
    property of a RUN — whether that run has been joined against an export — and not of a card,
    so it would be a sixth value beside five real ones with a different kind of answer behind
    it. Nothing would identify an unjoined card either: the join is the next step over an answer
    already bought, not a re-read of the photograph. `--state identified` plus
    `--reidentify-stale` is the re-read, and `--run <name>` is how a run's own cards are named.
    """
    if not isinstance(raw, str):
        raise SelectionError("selection_invalid", f"{raw!r} is not a card state.")
    try:
        return master.check_state(raw)
    except Exception:
        raise SelectionError(
            "selection_invalid",
            f"{raw!r} is not a card state. The states are {', '.join(master.STATES)}.",
        ) from None


def _game_of(raw: Any) -> str:
    """A game the registry knows, refused by name where it does not.

    `games.get` IS THE READER for the same reason `check_state` is above, and the refusal is
    worth making here rather than letting the filter quietly match nothing: a mistyped game
    would otherwise be an empty selection reported as "these terms name no card", which blames
    the store for a typo.
    """
    if not isinstance(raw, str) or not raw.strip():
        raise SelectionError("selection_invalid", f"`game` is {raw!r}, which is not a game.")
    key = raw.strip()
    try:
        games.get(key)
    except Exception:
        raise SelectionError(
            "selection_invalid",
            f"`game` is {key!r}, which is not a game this pipeline knows. D22 makes the "
            f"taxonomies hand-authored per game, so an unregistered one has no prompt and no "
            f"export scope.",
        ) from None
    return key


def _since_of(raw: Any) -> str:
    """An ISO-8601 instant, compared as a STRING and that is on purpose.

    `store/master.py` writes `captured_at` through one `now()`, so every stamp in the store is
    the same shape and lexicographic order IS chronological order over them. Parsing to
    `datetime` here would buy nothing and would introduce a timezone question the store does
    not have — and it would make a stamp the store wrote unreadable to the filter if either end
    ever normalised differently.
    """
    if not isinstance(raw, str) or not raw.strip():
        raise SelectionError(
            "selection_invalid", f"`since` is {raw!r}, which is not an ISO-8601 instant."
        )
    value = raw.strip()
    if not re.match(r"^\d{4}-\d{2}-\d{2}([T ]\d{2}:\d{2}(:\d{2})?)?", value):
        raise SelectionError(
            "selection_invalid",
            f"`since` is {value!r}. It is an ISO-8601 instant — `2026-09-12` or "
            f"`2026-09-12T14:30:00` — compared against each card's `captured_at`.",
        )
    return value


def _run_of(raw: Any) -> str:
    """A run NAME, validated as a name and never joined onto a path blind.

    `server/pipeline_routes.py:_open_run`'s posture, applied here because this value reaches a
    directory read on both surfaces: `runs.create` builds `<date>-<slug>-<nn>` and nothing else
    ever should, so anything carrying a separator or a dot-dot is not a run name.
    """
    if not isinstance(raw, str) or not re.fullmatch(r"[A-Za-z0-9._-]+", raw or ""):
        raise SelectionError("selection_invalid", f"{raw!r} is not a run name. Open a run from the list of runs.")
    return raw


def parse(payload: Dict[str, Any]) -> Selection:
    """The wire's spelling: one JSON object, every term optional.

    `{"box": 3}` STILL MEANS BOX 3 AND THERE IS NO MIGRATION. Every request written against
    `_resolve_scope` named a positive integer `box` and nothing else was legal, so every one of
    them is a well-formed selection here and resolves to the same cards — the drawer press is
    one click and one field, exactly as it was.

    `indices` IS GONE AND IS NOT ACCEPTED. `{"box": 3, "indices": [17]}` and
    `{"keys": ["3/17"]}` are one idea spelled twice, and the second is the spelling the cache,
    the queues, the join and D174's claim table already use. `app/src/server.ts` composes the
    key from the handoff's box and indices, so the tick list is unchanged on the screen and
    there is exactly one shape on the wire. A payload still carrying `indices` is refused BY
    NAME rather than ignored: a filter that silently did nothing would be a press over the
    whole drawer reported as a press over one card.
    """
    if not isinstance(payload, dict):
        raise SelectionError("selection_invalid", "A selection is a JSON object.")
    if "indices" in payload:
        raise SelectionError(
            "selection_invalid",
            "`indices` is not a selection term. Name the cards as `keys`, a list of "
            "`box/index` position keys — the same spelling the cache, the queues and the join "
            "use. `{\"box\": 3, \"indices\": [17]}` is `{\"keys\": [\"3/17\"]}`.",
        )
    if "scopes" in payload:
        raise SelectionError(
            "selection_invalid",
            "`scopes` is not a selection term. A send is one selection over cards, not a cart "
            "of boxes — name the drawers' cards with `keys`, or the whole lot with `state`.",
        )

    # A null term is refused, never read as absent: an all-null payload would otherwise select
    # every photograph, and a press must not pay for cards it did not name. "Any" is the key left out.
    for term in (f.name for f in fields(Selection)):
        if term in payload and payload[term] is None:
            raise SelectionError(
                "selection_invalid",
                f"The {term} term is null. A null term does not mean any. Leave the key out "
                "to leave that term unconstrained.",
            )

    raw_paths = payload.get("paths")
    paths: Tuple[str, ...] = ()
    if raw_paths is not None:
        if not isinstance(raw_paths, list) or not raw_paths:
            raise SelectionError(
                "selection_invalid",
                "`paths` must be a non-empty array of capture directories, or absent.",
            )
        for value in raw_paths:
            if not isinstance(value, str) or not value.strip():
                raise SelectionError(
                    "selection_invalid", f"`paths` holds {value!r}, which is not a path."
                )
        paths = tuple(value.strip() for value in raw_paths)

    selection = Selection(
        paths=paths,
        state=_state_of(payload["state"]) if payload.get("state") is not None else None,
        box=_positives(payload["box"], "box") if payload.get("box") is not None else None,
        bid=_positives(payload["bid"], "bid") if payload.get("bid") is not None else None,
        section=(
            _positives(payload["section"], "section")[0]
            if payload.get("section") is not None
            else None
        ),
        game=_game_of(payload["game"]) if payload.get("game") is not None else None,
        since=_since_of(payload["since"]) if payload.get("since") is not None else None,
        keys=_keys_of(payload["keys"]) if payload.get("keys") is not None else None,
        run=_run_of(payload["run"]) if payload.get("run") is not None else None,
    )
    return check(selection)


def check(selection: Selection) -> Selection:
    """The rules that are about two terms together rather than about either one.

    ONE READER FOR BOTH SURFACES. `parse` validates the wire and `cli/cmd_identify.py` builds
    the same object out of argparse, so a cross-term rule written in only one of them would
    hold on one surface and not the other — which is the shape D43's port bug had.
    """
    if selection.section is not None and len(selection.box or selection.bid or ()) != 1:
        raise SelectionError(
            "selection_invalid",
            "`section` names a divider inside ONE drawer, so it needs exactly one `box` or "
            "`bid` beside it. Section 2 is a different set of cards in every box, and a "
            "section number over three drawers would name three unrelated runs of cards.",
        )
    if selection.box is not None and selection.bid is not None:
        raise SelectionError(
            "selection_invalid",
            "A drawer can be named by its number on the shelf or by its permanent id, not both. Use one of them.",
        )
    return selection


# ------------------------------------------------------------------------------- the filter


def _placed(capture: Any, places: Optional[Dict[str, Tuple[Any, Any, str]]]) -> Tuple[Any, Any, str]:
    """The `(box, index, game)` the drawer terms and the run's drawer judge this capture by: its
    card's record where it has a card, and what its sidecar recorded where it has none."""
    if places is not None:
        found = places.get(os.fspath(capture.photo))
        if found is not None:
            return found
    return (capture.box, capture.index, capture.game_or_default)


def _at_its_record(capture: Any, places: Optional[Dict[str, Tuple[Any, Any, str]]]) -> Any:
    """The capture at the position its card's record gives it, where that differs from its sidecar's.

    A CARD MOVED AFTER ITS CAPTURE KEEPS A SIDECAR THAT NAMES THE POSITION IT LEFT, and every key
    downstream (the cache, the queues, the join, the claim table) is the capture's position. A
    press that selected the card by its record and filed its answer under the old position would
    write it onto whichever card sits there now. So `resolve` returns the record's position (D36,
    the store decides a card's slot). Only a capture that HAS a position is moved: one with none is
    still keyed by its file and filed as `no_position`, as `cli/cmd_identify.py` promises, and a
    photograph with no card keeps what its sidecar recorded. The photograph path and every other
    claim stay the sidecar's: a claim edit rewrites them there, and `narrow` already judged the game
    by the record.
    """
    box, index, _ = _placed(capture, places)
    if not capture.has_position or box is None or index is None or (capture.box, capture.index) == (box, index):
        return capture
    return replace(capture, box=box, index=index)


def _position_key(capture: Any, places: Optional[Dict[str, Tuple[Any, Any, str]]]) -> Optional[str]:
    """`box/index` where the capture's card is now, else its sidecar's key, else None."""
    box, index, _ = _placed(capture, places)
    return None if box is None or index is None else f"{box}/{index}"


def narrow(
    selection: Selection,
    captures: Sequence[Any],
    *,
    inventory: Optional[master.Inventory] = None,
    run_keys: Optional[Callable[[str], Sequence[str]]] = None,
    chosen: Optional[Sequence[Tuple[Any, ...]]] = None,
    places: Optional[Dict[str, Tuple[Any, Any, str]]] = None,
    run_photos: Optional[Callable[[str], Optional[set]]] = None,
) -> List[Any]:
    """The captures this selection is over, in the order they were scanned.

    `chosen` is `_chosen`'s answer when the caller already read it, so the store is asked once.
    `places` is `_places`'s answer: each photograph's card's `(box, index, game)`, which the drawer
    terms (`box`, `bid`, `section`, `game`) judge by wherever a photograph has a card. A photograph
    with no card, or no `places`, is judged by what its sidecar recorded.

    ORDER IS PRESERVED BECAUSE IT IS THE PRESS'S ORDER. `sidecar.scan` returns filename order
    and `cli/cmd_identify.py` walks that list to hash, prepare and submit, so re-sorting here
    would quietly reorder a batch's requests against the run report that describes it.

    A CAPTURE WITH NO POSITION SURVIVES EVERY POSITION TERM IT IS NOT ASKED ABOUT and is
    dropped by the ones it is. `identify/sidecar.py`'s first promise is that a card is never
    skipped — a photograph whose position could not be recovered is identified anyway and
    routed to the review queue flagged `no_position` — so an unpositioned capture under a path
    the operator named is still that press's business. What it cannot be is the answer to
    `--box 3`, because nothing knows whether it is in box 3. Measured on the owner's store:
    0 of 2,535 captures lack a position, so this arm is a rule rather than a workload.
    """
    out = list(captures)

    if selection.bid is not None and inventory is None:  # pragma: no cover — a caller that ignored `needs_store`
        raise SelectionError("selection_invalid", "`bid` needs the store to resolve.")
    boxes = _boxes_of(selection, inventory)

    if boxes is not None:
        wanted_boxes = set(boxes)
        out = [c for c in out if _placed(c, places)[0] is not None and int(_placed(c, places)[0]) in wanted_boxes]

    if selection.section is not None:
        if inventory is None:  # pragma: no cover — a caller that ignored `needs_store`
            raise SelectionError("selection_invalid", "`section` needs the store to resolve.")
        # THE DIVIDERS SOMEBODY PUT IN THE BOX, AND NOTHING ELSE (D10 amended). An undeclared
        # box is ONE section — `Position.layout` falls back to `(1,)`, the divider at the front
        # of every drawer — so `--section 1` over an undeclared box is the whole drawer and
        # `--section 2` is refused rather than inventing a boundary at 25 cards.
        box = (boxes or (0,))[0]
        dividers = inventory.sections_for(box) or (1,)
        if not (1 <= selection.section <= len(dividers)):
            raise SelectionError(
                "selection_invalid",
                f"{inventory.box_title(box)} has {len(dividers)} section"
                f"{'' if len(dividers) == 1 else 's'}, so there is no section "
                f"{selection.section}. A box's sections are the dividers somebody put in it.",
            )
        start = dividers[selection.section - 1]
        end = (
            dividers[selection.section]
            if selection.section < len(dividers)
            else None
        )
        # INDEX SPACE AND NOT SLOT SPACE, which is the side of D58 a photograph lives on. A
        # capture carries an `index` — the `/inventory/<box>/<index>` path its photograph is
        # named after and the key every write aims by — and `Place.slot` is the number a person
        # counts to, which differs by the cards that have departed in front of this one. The
        # dividers editor speaks slots and `join.divider_index` maps it back; a selection over
        # PHOTOGRAPHS has no slot to speak, because a departed card still has a photograph.
        # THE DIVIDERS ARE IN THE BOX'S ORDER (D294), so each index is read in that order.
        order = inventory.box_order(box)
        out = [
            c
            for c in out
            if _placed(c, places)[1] is not None
            and order.of(_placed(c, places)[1]) >= start
            and (end is None or order.of(_placed(c, places)[1]) < end)
        ]

    if selection.game is not None:
        out = [c for c in out if _placed(c, places)[2] == selection.game]

    if selection.keys is not None:
        wanted = set(selection.keys)
        out = [c for c in out if c.has_position and _position_key(c, places) in wanted]

    if selection.run is not None:
        if run_keys is None:  # pragma: no cover — a caller that ignored `needs_run`
            raise SelectionError("selection_invalid", "`run` needs the run directory to read.")
        wanted = set(run_keys(selection.run))
        # A RUN NAMES THE PHOTOGRAPHS TAKEN IN IT. A moved card's sidecar key and record position
        # differ, and either may be the key a run recorded (before or after the move) while the same key
        # can belong to a different card, so it is the run's when its PHOTOGRAPH is one the run recorded
        # (`run_photos`: the digests of the run's photographs, by name or by `photo_sha256`). A capture
        # at the position its sidecar kept must be both: the run names that key, and the photograph is
        # its own, or a card shot again into a used place would join the old run. A run whose
        # photographs cannot all be named, or a capture with no digest, is read by the sidecar key.
        taken: Optional[set] = None
        asked = False

        def in_run(c: Any) -> bool:
            nonlocal taken, asked
            if not c.has_position:
                return False
            unmoved = _position_key(c, places) == c.key
            if unmoved and c.key not in wanted:
                return False
            if not asked and run_photos is not None:
                asked, taken = True, run_photos(selection.run)
            digest = photos.digest_of(os.path.splitext(os.path.basename(os.fspath(c.photo)))[0])
            return digest in taken if taken and digest else c.key in wanted

        out = [c for c in out if in_run(c)]

    if selection.state is not None or selection.since is not None:
        if inventory is None:  # pragma: no cover — a caller that ignored `needs_store`
            raise SelectionError("selection_invalid", "`state` needs the store to resolve.")
        if chosen is None:
            chosen = _chosen(selection, inventory)
        wanted = {f"{box}/{idx}" for box, idx, *_ in chosen}
        # A PHOTOGRAPH THE STORE HAS NO RECORD OF IS DROPPED BY THESE TWO TERMS AND NOTHING
        # ELSE. Both ask a question only a card record can answer, so a capture with no record
        # has no answer — and the honest reading of "the cards in state `captured`" is the ones
        # the store says are, not those plus the ones it has never heard of. A CARD MOVED AFTER ITS
        # CAPTURE IS JUDGED BY WHERE ITS RECORD SAYS IT IS NOW, not by the key its sidecar kept
        # (waiting-page item 178): the card is in the answer, whichever drawer it left.
        out = [c for c in out if _position_key(c, places) in wanted]

    return out


def _boxes_of(selection: Selection, inventory: Optional[master.Inventory]) -> Optional[Tuple[int, ...]]:
    """The box numbers `box` or `bid` name, or None where neither was named. No inventory is a
    store with no drawer, so every `bid` is then unknown.

    ONE READING OF `bid` FOR `narrow` AND `_chosen`, so a mistyped id is refused by one sentence
    from whichever reaches it first. An id is never reused, so an unknown one was mistyped.
    """
    if selection.bid is None:
        return selection.box
    found: List[int] = []
    for bid in selection.bid:
        entry = None if inventory is None else inventory.box_by_id(bid)
        if entry is None:
            raise SelectionError(
                "selection_invalid",
                f"No drawer has the permanent id {bid}. Ids are never reused, so this one was mistyped "
                "rather than deleted.",
            )
        found.append(int(entry.box))
    return tuple(sorted(set(found)))


def _chosen(
    selection: Selection,
    inventory: master.Inventory,
    *extra: str,
    boxes: Optional[Sequence[int]] = None,
    game: Optional[str] = None,
) -> List[Tuple[Any, ...]]:
    """`(box, index, *extra)` of every card the `state` and `since` terms choose, `extra` being
    more columns of the same row (`cid`, for the caller that finds photographs). `boxes` and
    `game` narrow it further to those drawers and that game, for the caller that has no
    `state` or `since` to start from (`resolve`).

    ONE COLUMN READ FOR ALL OF THEM. `cards.select` builds no card objects, where
    `Inventory.in_state` builds one per row, so asking once for the columns is the difference
    between a column read and an object per card. `narrow` judges by these positions and
    `_keyed` finds the photographs by these names, so the two cannot disagree on the cards.

    `state` and a drawer are equality reads on indexed columns. `since` and `game` are judged on
    the rows read. A card with no `game` claim is the default game's, and a claim is compared
    stripped and lower-cased, as `_places` keeps it for `narrow`.
    """
    if selection.state is not None:
        master.check_state(selection.state)
    equals = {"state": selection.state} if selection.state is not None else {}
    wanted_game = None if game is None else game.strip().lower()
    # `game` is a column only a `game` term reads, so a state or capture time read asks for what it always did.
    tail = ("captured_at", "game") if wanted_game is not None else ("captured_at",)
    columns = ("box", "idx", *extra, *tail)
    rows: List[Any] = []
    for box in (dict.fromkeys(boxes) if boxes is not None else (None,)):
        rows += inventory.cards.select(columns, **(equals if box is None else {**equals, "box": box}))
    chosen: List[Tuple[Any, ...]] = []
    for _, (box, idx, *rest) in rows:
        captured_at = rest[len(extra)]
        if box is None or idx is None:
            continue
        if selection.since is not None and not (isinstance(captured_at, str) and captured_at >= selection.since):
            continue
        if wanted_game is not None and str(rest[-1] or games.DEFAULT_GAME).strip().lower() != wanted_game:
            continue
        chosen.append((box, idx, *rest[: len(extra)]))
    return chosen


def _places(
    home: Path, inventory: master.Inventory, photographs: Iterable[Any]
) -> Tuple[Dict[str, Tuple[Any, Any, str]], bool]:
    """`({path: (box, index, game)}, stray)` for these photographs, each looked up by its own name.

    THE CARD'S OWN RECORD, NOT ITS SIDECAR'S. A card moved after its capture keeps its photograph and
    its sidecar where they were (`store/photos.py`), so the sidecar names the drawer it left and the
    card record names the one it is in. The drawer terms judge by the record. A photograph is a card's
    at its content name (`cards_cid`) or at its legacy address (the card at that
    position); one that is neither is a STRAY and `stray` is True. Cost follows the photographs asked
    about, which the request has already listed or read, never the table, in one `IN` statement per chunk of bound variables.
    A card with no `game` claim is the default game's, as `Capture.game_or_default` reads a sidecar with none.
    """
    places: Dict[str, Tuple[Any, Any, str]] = {}
    by_cid: Dict[str, str] = {}  # photograph filed at a content name: path -> cid
    by_position: Dict[str, str] = {}  # photograph at a legacy address: path -> the position key
    stray = False
    for photo in photographs:
        path = os.fspath(photo)
        stem = os.path.splitext(os.path.basename(path))[0]
        folder = re.fullmatch(r"box(\d+)", os.path.basename(os.path.dirname(path)))
        if photos.is_photo_cid(stem) and os.fspath(photos.path(stem, home)) == path:
            by_cid[path] = stem
        elif folder and stem.isdigit() and os.fspath(photos.legacy_path(int(folder.group(1)), int(stem), home)) == path:
            by_position[path] = master.position_key(int(folder.group(1)), int(stem))
        else:
            stray = True
    columns = ("box", "idx", "game")
    named = {values[0]: values[1:] for _, values in inventory.cards.select_in(("cid", *columns), "cid", list(by_cid.values()))}
    held = dict(inventory.cards.select_in(columns, "key", list(by_position.values())))
    found = [(path, named.get(cid)) for path, cid in by_cid.items()]
    found += [(path, held.get(key)) for path, key in by_position.items()]
    for path, row in found:
        if row is None or row[0] is None or row[1] is None:
            stray = True
            continue
        box, idx, game = row
        places[path] = (box, idx, str(game or games.DEFAULT_GAME).strip().lower())
    return places, stray


def _without_taken_places(
    captures: Sequence[Any], home: Path, inventory: master.Inventory, owned: Mapping[str, Any]
) -> Tuple[List[Any], List[Any]]:
    """`(kept, left out)`: a content-store photograph no card holds, whose sidecar names a position
    a card holds, is left out. A capture that failed after its photograph was written leaves one, and
    the next shot takes the same place: read as a second card under one key, it ends every paid read
    of that card. A stray at a free position is still a card, so no other photograph is skipped.

    `owned` is `_places`' answer over at least these photographs, so which ones a card holds is
    not read a second time: only a stray costs a read here."""
    loose: Dict[str, str] = {}  # path of a content-store photograph no card holds -> the position its sidecar names
    for capture in captures:
        path = os.fspath(capture.photo)
        if path in owned or not capture.has_position:
            continue
        stem = os.path.splitext(os.path.basename(path))[0]
        if photos.is_photo_cid(stem) and os.fspath(photos.path(stem, home)) == path:
            loose[path] = master.position_key(capture.box, capture.index)
    held = {key for key, _ in inventory.cards.select_in(("box",), "key", list(loose.values()))}
    taken = {path for path, key in loose.items() if key in held}
    kept = [capture for capture in captures if os.fspath(capture.photo) not in taken]
    return kept, [capture for capture in captures if os.fspath(capture.photo) in taken]


def _photographs_under(roots: Sequence[Path]) -> List[str]:
    """Every photograph under `roots` by name alone: one `os.walk`, no file opened or stat'd
    (about 0.09 s over the owner's 5,310). `sidecar.PHOTO_SUFFIXES` decides what a photograph is, as `scan` does."""
    from identify import sidecar

    return [
        os.path.join(folder, name)
        for root in roots
        for folder, _, names in os.walk(root)
        for name in names
        if os.path.splitext(name)[1].lower() in sidecar.PHOTO_SUFFIXES
    ]


def _places_of(chosen: Sequence[Tuple[Any, ...]], home: Path) -> Dict[str, Tuple[Any, Any, str]]:
    """`_places` for the rows `_chosen` read with `("cid", "game")`: only those cards' photographs."""
    places: Dict[str, Tuple[Any, Any, str]] = {}
    for box, idx, cid, game in chosen:
        place = (box, idx, str(game or games.DEFAULT_GAME).strip().lower())
        if photos.is_photo_cid(cid):
            places[os.fspath(photos.path(cid, home))] = place
        places.setdefault(os.fspath(photos.legacy_path(box, idx, home)), place)
    return places


def stored_inventory(read_inventory: Callable[[], master.Inventory]) -> Optional[master.Inventory]:
    """`read_inventory()` where the store has a file, else None. Opening a store that is not there creates
    it, and a free read and a refusal create nothing."""
    return read_inventory() if db.path(files.inventory_dir()).is_file() else None


def resolve(
    selection: Selection,
    home: Path,
    *,
    read_inventory: Callable[[], master.Inventory],
    assume_box: Optional[int] = None,
    variant_default: Optional[str] = None,
    run_keys: Optional[Callable[[str], Sequence[str]]] = None,
    run_photos: Optional[Callable[[str], Optional[set]]] = None,
    left_out: Optional[List[Any]] = None,
) -> Tuple[List[Any], int]:
    """`(captures, scanned)`: the cards this selection is over, reading only what it needs.

    A STRAY NEVER TAKES A PLACE A CARD HOLDS (`_without_taken_places`): where the scan answers, such
    a photograph is not returned, and it is appended to `left_out` for a caller that reports it.

    THE ONE RESOLVER. A selection that names `keys` or `run`, or names any of `state`, `since`,
    `box`, `bid`, `section` and `game` with no path (`answered_by_store`), is answered from the
    store: the chosen cards are one column read, a card knows its photograph, and only those
    sidecars are read, so a press over k cards reads about k sidecars and not every one in the
    store (5,310 on the owner's), the walk this avoids.
    THE SET IS THE SAME AS THE SCAN'S, and `narrow` still runs over it. It judges the drawer
    terms, `state`, `since` and `keys` by the card's record where the photograph has a card, and the
    `run` test by the key each sidecar RECORDED, or for a moved card by the photographs the run
    recorded (`run_photos`), because a run names the photographs taken in it, before or after a move. Every capture a card owns is
    returned at its record position. A `keys` selection takes the fast
    path only when the store has a card for every photograph under the roots and every key
    resolves to a card with a photograph on disk; otherwise it falls back to the full scan, so a
    photograph the store has no record of is still found. A `run`
    selection reads the run's own keys the same way, and falls back to the scan as well when a
    photograph read does not answer to every key the run names, so a run whose card has
    moved since is found by the walk and returned at its record position. A store-chosen selection never falls back: it keeps
    a chosen card's photograph at either address, drops a chosen card that has none, and drops
    a photograph that belongs to no chosen card even when its sidecar claims a chosen card's
    position or drawer, and a chosen card is judged by its record, so a moved card is in. `scanned` is the number of photographs read: every photograph on the
    full-scan path, and only the chosen cards' on the fast one, so it is a count of reading and
    never of what the store holds.

    A `box`, `bid`, `section` or `game` selection with no `state` or `since`, a `keys` selection
    and a `run` take the fast path only when the store file exists and has a card for every
    photograph under the roots (`_places` finds none that is a stray); a photograph with no card sends
    them to the scan, which keeps the answer the scan's. The file is looked for before any store
    read, so a free read of a home with no store creates none: every store read is then an empty
    inventory's. A card moved after its capture keeps the sidecar it was captured with, so the
    drawer terms judge by its record and the scan fallback agrees with the store path.

    RAISES `FileNotFoundError` (`.filename` is the root) for a root that is not a directory, as
    `sidecar.scan` does.
    """
    from identify import sidecar  # lazy: `identify` imports `pipeline`

    roots = selection.roots(home)
    if not selection.paths:
        # A missing DEFAULT root is skipped, as the scan did. A named path must still exist.
        roots = [root for root in roots if root.is_dir()]
    for root in roots:
        if not root.is_dir():
            raise FileNotFoundError(2, "capture directory not found", str(root))
    held: List[master.Inventory] = []
    # A STORE WITH NO FILE IS AN EMPTY STORE, and opening it would create it: a free read writes
    # nothing. So every store read below is answered by an empty inventory (no card, no drawer,
    # no divider) where the file is not there, which is exactly what a freshly created store holds.
    store_file = db.path(files.inventory_dir()).is_file()

    def inventory_once() -> master.Inventory:
        if not held:
            held.append(read_inventory() if store_file else master.Inventory())
        return held[0]

    # A run's key list is read once: `_keyed` finds photographs by it and `narrow` judges by it.
    run_seen: Dict[str, List[str]] = {}

    def run_keys_once(name: str) -> List[str]:
        if name not in run_seen:
            run_seen[name] = list(run_keys(name))
        return run_seen[name]

    reads_run = run_keys_once if run_keys is not None else None
    # A STORE WITH NO FILE HAS NO DRAWER, and opening it would create it: a `bid` is refused as unknown
    # without a read, as the open store would refuse it.
    if selection.bid is not None and not store_file:
        _boxes_of(selection, None)
    # THE STORE ANSWERS A POSITIONAL OR A DRAWER SELECTION ONLY WHEN IT KNOWS EVERY PHOTOGRAPH. A
    # photograph with no card is still a capture the scan returns for the position or drawer its
    # sidecar claims, and the first promise of `identify/sidecar.py` is that a photograph is never
    # skipped, so one such file sends the press to the scan. The store file is looked for BEFORE
    # any store read, because opening a store that is not there creates it and a free read writes
    # nothing; with no file every photograph is a stray. One directory listing and an indexed lookup per photograph
    # decide the rest (`_places`).
    # A RUN THAT NAMES NO KEY SELECTS NO CARD WHATEVER IS ON DISK, so it needs no guard.
    by_position = not selection.paths and bool(
        selection.keys or (selection.run is not None and reads_run is not None and reads_run(selection.run))
    )
    by_drawer = (
        not selection.paths
        and selection.answered_by_store
        and selection.state is None
        and selection.since is None
        and not (selection.keys or selection.run)
    )
    # EVERY PATH BELOW READS THE CARD RECORDS WHEN A STORE EXISTS, the scan's included, so the drawer
    # terms judge a photograph by its card's record on each and the store's answer and the scan's agree.
    named_by_time_or_state = selection.state is not None or selection.since is not None
    places = None
    knows_every_photograph = True
    # A POSITIONAL OR DRAWER SELECTION lists the photographs once and asks the store about each by
    # name: a photograph no card owns is a stray and sends the press to the scan.
    if by_position or by_drawer:
        if store_file:
            places, stray = _places(home, inventory_once(), _photographs_under(roots))
            knows_every_photograph = not stray
        else:
            knows_every_photograph = False
    chosen = None
    if named_by_time_or_state:
        # WITH THEIR GAME, so `narrow` judges each chosen card by its record: its position for
        # `state` and `since`, its drawer and game for the drawer terms.
        chosen = _chosen(selection, inventory_once(), "cid", "game")
        if places is None and not selection.paths:  # a path's photographs are all read, so they are all asked
            places = _places_of(chosen, home)
    elif by_drawer and knows_every_photograph:
        # A DRAWER OR A GAME WITH NO STATE OR TIME TO START FROM: the cards in those drawers, of
        # that game. With a `state` or `since` the cards are already few and the drawer term
        # stays `narrow`'s, which judges it by each card's record.
        inventory = inventory_once()
        chosen = _chosen(selection, inventory, "cid", boxes=_boxes_of(selection, inventory), game=selection.game)
    captures = _keyed(
        selection, home, roots, chosen, inventory_once, assume_box, variant_default, reads_run,
        not by_position or knows_every_photograph, places,
    )
    if captures is None:
        captures = []
        for root in roots:
            try:
                captures += sidecar.scan(root, box=assume_box, variant_default=variant_default)
            except OSError:
                if selection.paths:  # a named root that fails refuses; a default one is skipped
                    raise
        scanned = len(captures)
        if store_file:
            owned = places
            if owned is None or named_by_time_or_state:  # `_places_of` knows the chosen cards alone
                owned, _ = _places(home, inventory_once(), (capture.photo for capture in captures))
                places = owned if places is None else places
            captures, dropped = _without_taken_places(captures, home, inventory_once(), owned)
            if left_out is not None:
                left_out.extend(dropped)
    else:
        scanned = len(captures)
    if places is None and store_file:
        # EVERY OTHER FORM: the records of the photographs it read, so `resolve` hands each card back at
        # its record position (`_at_its_record`) and `keys`, `run` and a path's `state` judge by it too.
        places, _ = _places(home, inventory_once(), (capture.photo for capture in captures))
    inventory = inventory_once() if selection.needs_store else None
    kept = narrow(selection, captures, inventory=inventory, run_keys=reads_run, chosen=chosen, places=places, run_photos=run_photos)
    return [_at_its_record(capture, places) for capture in kept], scanned


def _addresses_of(box: Any, index: Any, cid: Any, home: Path) -> List[Path]:
    """Both addresses a photograph of the card at `box`/`index` named `cid` can be filed at."""
    content = [photos.path(cid, home)] if photos.is_photo_cid(cid) else []
    return [*content, photos.legacy_path(box, index, home)]


def _photographs_of(box: Any, index: Any, cid: Any, home: Path) -> List[Path]:
    """The photographs on disk of the card at `box`/`index` named `cid`, at either address."""
    return [path for path in _addresses_of(box, index, cid, home) if path.is_file()]


def _keyed(
    selection, home, roots, chosen, read_inventory, assume_box, variant_default, run_keys=None,
    positions_ok=True, places=None,
) -> Optional[List[Any]]:
    """The captures for a `keys`, `run` or store-chosen selection read straight from the chosen
    cards' own photographs, or None where the scan has to answer (a named path, no term that
    names cards, a key the store cannot place, or a run whose keys the photographs read do not
    all answer to)."""
    if selection.paths:
        return None
    by_state = chosen is not None and not (selection.keys or selection.run)
    # `positions_ok` is False where `resolve` found a photograph no card owns, or no store file.
    if not positions_ok and (selection.keys or selection.run is not None):
        return None
    named_keys: Optional[Sequence[str]] = selection.keys or None
    from_run = False
    if named_keys is None and selection.run is not None and run_keys is not None:
        named_keys = run_keys(selection.run)
        from_run = True
    if not named_keys and not by_state:
        # A RUN THAT NAMES NO CARD SELECTS NONE, which is what `narrow` would conclude from the
        # scan; only a run with keys is worth finding photographs for.
        return [] if from_run else None
    from identify import sidecar

    photographs: List[Path] = []
    if by_state:
        # EVERY PHOTOGRAPH A CHOSEN CARD HAS, AT EITHER ADDRESS AND WHETHER OR NOT THE STORE SAYS
        # THE MOVE IS DONE: the scan reads a leftover file at the legacy address, `photos.find`
        # does not once `photos_relocated` is set. A chosen card with no photograph is absent from
        # the scan too. `narrow` judges each by its card's record.
        for box, index, cid, *_ in chosen:
            photographs += _photographs_of(box, index, cid, home)
    else:
        inventory = read_inventory()
        for key in named_keys:
            try:
                box, index = (int(part) for part in key.split("/"))
            except ValueError:
                return None  # a run's `file:` key names no position the store could answer
            card = inventory.cards.get(master.position_key(box, index))
            photo = (
                None
                if card is None
                else photos.find(
                    card.cid, card.box, card.index,
                    relocated=bool(inventory.photos_relocated), home=home,
                )
            )
            if photo is None:
                return None
            photographs.append(photo)
    found: List[Tuple[int, Path, Path]] = []
    for photo in photographs:
        for number, root in enumerate(roots):
            if root in photo.parents:
                found.append((number, root, photo))
                break
        else:
            if not by_state:
                return None
    # ROOT ORDER THEN PATH ORDER, the order `sidecar.scan` returns.
    found.sort(key=lambda hit: (hit[0], hit[2]))
    loaded = [
        sidecar.load(photo, root=root, box=assume_box, variant_default=variant_default)
        for _, root, photo in found
    ]
    if from_run and not set(named_keys) <= {key for c in loaded if c.has_position for key in (c.key, _position_key(c, places))}:
        # THE STORE'S CARD AT A KEY IS NOT ALWAYS THE PHOTOGRAPH THAT KEY WAS READ FROM. A run
        # names the keys its sidecars carry, and a card moved or removed since leaves another card
        # (or none) at that position. The walk finds the photograph by its sidecar key.
        return None
    return loaded


def scope_block(
    captures: Sequence[Any],
    *,
    home: Path,
    inventory: Optional[master.Inventory] = None,
    places: Optional[Dict[str, Tuple[Any, Any, str]]] = None,
) -> Optional[Dict[str, Any]]:
    """WHICH DRAWER THIS RUN TURNED OUT TO BE OVER — the manifest's `scope`, from the cards.

    A CARD IS IN THE DRAWER ITS RECORD NAMES, as the drawer terms judge it (waiting-page item 177),
    and a photograph with no card, or no `inventory`, is in the one its sidecar names. So a press on
    a drawer that holds a moved-in card records that drawer, and `refuse_reallocated` (D36), the
    drawer label (D56) and D166's one-box rule read the drawer the card is in. `captures` are
    `resolve`'s answer, already at their record positions; `places` is `_places`'s answer when the
    caller has it, and for a capture with no position it is read from `inventory` otherwise.

    ONE IMPLEMENTATION, AND THERE WERE TWO. `cli/cmd_identify.py:_scope_for` built this block
    for a terminal run and `server/pipeline_routes.py:_resolve_scope` built it for a pressed
    one, and the only thing holding them together was a comment in each pointing at the other
    — T7's own assertion message says *"the shape `_resolve_scope` writes on the route"* about
    a call into the CLI's copy. Two functions asserted to agree by prose is the shape
    `make port-agreement` and `logo parity` exist to stop, and this one is small enough to
    simply not have twice.

    IT IS DERIVED FROM WHAT WAS READ AND NEVER FROM WHAT WAS ASKED FOR, which is why it is
    separate from `Selection.describe`. `scope` answers "which drawer is this run's cards in",
    which `_run_box`, `_run_box_id`, `refuse_reallocated` (D36) and `_summary`'s `box_name`
    (D56) all read; `describe` answers "what did the operator name", which none of them can
    reconstruct. A run over the whole store that happened to find only box 3 gets the same
    `scope` as a run over box 3 and a different `selection`.

    `None` FOR TWO DRAWERS, exactly as before (D180's rule, and the one part of it this entry
    keeps). A scope block naming one of two boxes would be a claim about cards it is wrong
    about, and the two runs on this store whose path says one drawer while their cards are in
    another are what that costs. What CHANGED is that being wrong is now the only thing a
    reader loses: `_run_box`'s path arm is gone, so a run with no scope block reads as "this
    run does not say", never as a confident number off a directory name.

    `whole_box` IS COUNTED RATHER THAN INFERRED FROM THE PATH. It used to be
    `capture_dir == captures/cards/boxN`, which cannot survive `--box 3` becoming a filter
    over a scan of the whole capture root — the path is the root now, not the drawer. So it
    asks the question the field has always MEANT: did this run read every photograph the
    drawer holds? One `glob`, and it is right for a press over the store that swept up all of
    box 3 as well as for a press aimed at it.
    """
    if places is None and inventory is not None:
        # `resolve` hands a positioned capture back at its record position, so only a capture with no
        # position of its own still needs its card's record asked for.
        places, _ = _places(home, inventory, [c.photo for c in captures if not c.has_position])
    drawers = [_placed(c, places)[0] for c in captures]
    boxes = {int(drawer) for drawer in drawers if drawer is not None}
    if len(boxes) != 1:
        return None
    box = boxes.pop()
    mine = [c for c, drawer in zip(captures, drawers) if drawer is not None and int(drawer) == box]
    own = home.joinpath(*CAPTURES) / f"box{box}"
    try:
        held = sum(
            1
            for path in own.iterdir()
            if path.is_file() and path.suffix.lower() in (".jpg", ".jpeg", ".png", ".webp")
        )
    except OSError:
        # THE DRAWER'S OWN DIRECTORY IS NOT THERE OR WILL NOT OPEN, which is a real state on
        # this store: two runs point at capture directories that have since been deleted. Not
        # the whole box, because nothing can say it was — and `cards` then carries the count,
        # which is strictly more than the `null` a `whole_box` guess would have left.
        held = 0
    whole_box = held > 0 and len(mine) == held
    entry = inventory.box(box) if inventory is not None else None
    return {
        "box": box,
        "whole_box": whole_box,
        "cards": None if whole_box else len(mine),
        # ABSENT-AS-None RATHER THAN WRONG where the registry has no entry for the box
        # (D145): a run with no id is read by the older rule, which is the arm that has
        # always worked.
        "bid": None if entry is None else master.int_or_none(entry.bid),
    }


def state_empty(
    selection: Selection,
    inventory,
    *,
    run_keys: Optional[Callable[[str], Sequence[str]]] = None,
    run_photos: Optional[Callable[[str], Optional[set]]] = None,
) -> Optional[str]:
    """What an empty `state` selection says, or None where it names no state.

    `_STATE_WORDS` before "names no photograph" says that such cards exist and lack photos, which is
    false where the store holds none. So a missing photograph is claimed only where a card that
    every term names has none. `run_keys` and `run_photos` are `resolve`'s, for a `run` term.
    """
    if selection.state is None:
        return None
    rest = replace(selection, state=None, since=None)
    where = ""
    if rest.named:
        where = f" {rest.sentence(inventory)}" if selection.paths else f" in {rest.sentence(inventory)}"
    since = f" photographed since {selection.since}" if selection.since else ""
    missing: List[Any] = []
    if inventory is not None:
        from identify import sidecar  # lazy: `identify` imports `pipeline`

        home = files.home()
        chosen = _chosen(selection, inventory, "cid", "game", boxes=_boxes_of(selection, inventory))
        if selection.paths:
            # A path leaves out photographs that are there, so only a card with none is missing one.
            # It is a card under a named path only where one of its addresses is.
            roots = {root.resolve() for root in selection.roots(home)}
            chosen = [
                row
                for row in chosen
                if not _photographs_of(*row[:3], home)
                and any(roots.intersection(at.resolve().parents) for at in _addresses_of(*row[:3], home))
            ]
        # `narrow` judges every term over each card as if its photograph were there, so a card that a
        # section, a run or a key list leaves out is not one whose photograph is missing.
        cards = [
            sidecar.Capture(
                photo=photos.path(cid, home) if photos.is_photo_cid(cid) else photos.legacy_path(box, index, home),
                box=box,
                index=index,
                game=str(game or games.DEFAULT_GAME).strip().lower(),
            )
            for box, index, cid, game in chosen
        ]
        missing = narrow(
            selection, cards, inventory=inventory, run_keys=run_keys, run_photos=run_photos, chosen=chosen
        )
    state = _STATE_NONE[selection.state]
    if not missing:
        return f"no card{since}{where} {state}"
    return f"no photo was found for a card{since}{where} that {state}"


def refuse_empty(
    selection: Selection,
    scanned: int,
    home: Optional[Path] = None,
    inventory=None,
    *,
    run_keys: Optional[Callable[[str], Sequence[str]]] = None,
    run_photos: Optional[Callable[[str], Optional[set]]] = None,
) -> None:
    """The one refusal a well-formed selection can earn: it names no card.

    IT NAMES THE TERMS AND HOW MANY PHOTOGRAPHS WERE READ, because those separate the three things
    an empty answer can mean — a mistyped box, a drawer whose cards are all identified already,
    and a capture root that is not there. `box_has_no_captures` could only ever say the first.
    A `state` selection is said by `state_empty`, with no count: the store chooses its photographs.

    "NO PHOTOS" IS DECIDED BY THE DEFAULT ROOTS, NEVER BY `scanned`. A press with no
    path reads only its chosen cards' photographs, so `scanned` is 0 whenever it
    chooses none, however many the store holds. Two directory looks answer it with no walk.
    """
    missing = None if home is None or selection.paths else home.joinpath(*CAPTURES)
    content_root = None if home is None else photos.root(home)
    why = (
        f" No photos found. The capture folder {missing} does not exist."
        if missing is not None
        and not missing.is_dir()
        and not (content_root.is_dir() and next(content_root.iterdir(), None) is not None)
        else ""
    )
    said = state_empty(selection, inventory, run_keys=run_keys, run_photos=run_photos) or (
        f"{selection.sentence(inventory)} names no photograph, out of {scanned} scanned"
    )
    raise SelectionError("selection_is_empty", f"Nothing to identify: {said}.{why}", empty=True)
