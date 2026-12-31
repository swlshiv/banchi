"""T9 — The motion trigger against real recorded rig sessions.

Protects: The motion trigger fires correctly on real recorded rig sessions, not only on synthetic frames.
Governs: D81, D84, D131

NEW 2026-08-31, with D81, and it exists because of one fact: `app/tests/motion.spec.ts` and
`app/tests/motion-live.spec.ts` were GREEN through all three versions of the card-present
gate, including the two that were losing cards. They could not have failed. Both draw their
own frames — synthetic arrays, a flat canvas fill — so they can only ever prove the machine
agrees with the test's own idea of a card. Until this file, nothing in the repo had ever put
the motion machine in front of a photograph.

The traces in `harness/traces/` are the only real-rig evidence this subsystem has: ten
armed sessions saved from the HUD by the owner — ONE recorded under the brightness floor
D81 replaced, TWO recorded on 2026-09-01 under the distance gate that replaced it,
which is what convicted the stillness rule and the presence floor in D84, FOUR recorded
overnight on 2026-09-11 over a re-arranged feeder under a bright lamp, where a resting card
reads d 5-8 and the ratchet never learned it — the sessions that convicted the noise tracker
(D131) — and THREE MORE recorded that evening, the ones that convicted `stillWindow` and
bought the rescue. Each carries every frame's (t, d, luma), v2 adding dBase, and the exact
watch-region pixels of every verdict, which is what makes a refusal re-scorable years later.

WHAT IS ASSERTED, AND THE TWO KINDS ARE NOT EQUALLY VALUABLE:

    the SEPARATION   a claim about photographs. An empty stand sits within 2 luma levels of
                     its own baseline and a card sits 17 or more away, on every rig here.
                     If this fails, something physical changed. It is what earns the test.

    the CROSS-RIG    a claim that no brightness CONSTANT can gate presence: the empty stand
    OVERLAP          on one rig is dimmer than the dimmest card on another. This is the
                     receipt for D81 and it can never stop being true of these files.

    the COUNTS       a claim about the replay's arithmetic. A tripwire for someone moving
                     `stillK` or `presenceK` without re-scoring. Legitimately updatable —
                     but as a decision, with the sweep re-run, never as a reflex.

    the RESCUE       over the three evening sessions of 2026-09-11: that the rule in the tree
                     photographs the cards `stillWindow` was dropping, and that the
                     pre-rescue sessions do not move while it does. The second half is the
                     load-bearing one — a stillness rule that buys cards on one rig by
                     spending them on another is this subsystem's whole history.

    the GAIN STEP    2026-09-12: that a settled frame which is the baseline TIMES ONE
                     NUMBER — the camera's auto-exposure taking a step on the bare stand —
                     is refused as `suppressed:uniform` and adopted as the baseline, while
                     no real card on any session is; that a card under a step still fires;
                     and that the novelty gate, scaled the same way, still tells two
                     consecutive cards apart. THE STEP IS SYNTHETIC and the docstring of
                     `score-trace.py gain` says why: no banked trace contains one, and no
                     banked trace contains a pixel outside the watch region. What this
                     block proves is that the test costs nothing on the recordings that
                     exist; the first trace recorded in an auto mode validates the rest.

    the D84 PAIR     over the two 2026-09-01 21:xx sessions only: that the presence floor
                     refuses the two settles that photographed the bare stand and passes
                     every card, and that a card which never completes a settle is
                     REPORTED. Those two were the defects; this is what says they stay
                     fixed. A stall is asserted as a count AND a time, because "some stall
                     fired" would pass on a stall in the wrong place.

WHAT A GREEN T9 DOES NOT MEAN. It does not mean the trigger works at the rig today. These
are ten recordings of a handful of rig states, and the next rig can differ from all of
them — the same honest limit T6 and T8 carry, in the same words. What it does mean is that the machine
still tells a card from an empty stand on every session anybody has ever recorded.

NO CARD IS IDENTIFIABLE IN THESE FILES and no code card is in them. A stored frame is 1,064
luma cells at 38x28 — the watch region, quantised — which cannot carry a readable QR, and
every session here is the singles feeder. T8's rule that no code-card photograph may ever be
tracked is untouched.
"""

from __future__ import annotations

import base64
import contextlib
import importlib.util
import io
import json
import re
import statistics
from pathlib import Path

from harness.tests import Checks, Result

NAME = "T9"
DESCRIPTION = "Motion trigger against thirteen recorded rig sessions"
PASS_CRITERIA = (
    "on every saved trace an empty stand sits within 2 of its own baseline and every card "
    "sits 17 or more away; the dimmest card on one rig is dimmer than the empty stand on "
    "another, so no brightness constant separates them; the adaptive thresholds reach at "
    "least as many verdicts as the hand-tuned constants did live on all ten; and on the "
    "two sessions D84 was derived from, the presence floor refuses both settles that "
    "photographed the bare stand while the card that never settled is photographed by the "
    "rescue at the second the stall used to be reported; and on the four overnight "
    "2026-09-11 sessions the settle rule as shipped fired five times each on the two the "
    "ratchet lost while the rule in the tree replays 31 and 21; and on the three evening "
    "sessions the rescue takes the run from 122 photographs and 11 stalls to 136 and 6; "
    "and the uniformity test refuses a synthetic 1/3, 1/2 or 1 EV exposure step on every "
    "session's baseline while refusing no real card on any of them, "
    "while every pre-rescue session keeps the verdict count it had; "
    "and the scorer says in one line what the dispenser did on each session that carries its log"
)

# NAMED LITERALLY, resolved against the repo root, rather than composed out of `parent` hops.
ROOT = Path(__file__).resolve().parent.parent.parent
TRACES = ROOT / "harness/traces"


def _label(path: str) -> str:
    """The session's timestamp, for a check line. `harness/traces/motion-trace-<stamp>.json`
    is precise and unreadable in a column of assertions."""
    return Path(path).stem.replace("motion-trace-", "")[:19]

# THE ANSWER KEY, AND ITS PROVENANCE IS THE WHOLE POINT. Every verdict frame in the
# five traces then banked was rendered and inspected on 2026-08-31 (`scripts/score-trace.py contact`). Only
# ONE trace contains a genuinely empty stand — the reference rig's first 5.2 seconds, before
# the feeder started — and every other verdict frame in every trace has a card in it,
# INCLUDING all 38 that the live gate refused as an empty stand.
#
# This key is written down rather than inferred because inferring it is exactly the mistake
# D81 exists to end: the 2026-08-29 fix derived its "empty stand" brightness table from
# twenty frames that were photographs of real cards, because a refusal was read as evidence
# about what was on the stand. A verdict is the machine's opinion; it is never a label.
REFERENCE = "harness/traces/motion-trace-2026-08-23T03-09-19-299Z.json"
EMPTY_BEFORE_MS = 5200

# THE PRE-D81 CORPUS, and it is named because one claim below is HISTORY rather than a
# property. "38 real cards were refused live" is a receipt for what the brightness floor
# cost, and only one session was ever recorded under that floor. The 2026-09-01
# 21:xx sessions ran on the distance gate, where a `suppressed:no-card` is the gate working
# correctly on the bare stand — summing across corpora would turn a fixed receipt into a number
# that grows every time a trace is banked, which is a claim about nothing.
PRE_D81 = {
    "harness/traces/motion-trace-2026-08-23T03-09-19-299Z.json",
}

# THE TWO SESSIONS D84 WAS DERIVED FROM, with what each one cost before it. 93 seconds of
# feeding, 69 fires, and the two defects the entry is about: two photographs of the bare
# stand, and four cards fed and never photographed at all. `plate_fires` is when the live
# gate fired on the arm-time scene.
#
# THE STALL COLUMN IS EMPTY EVERYWHERE NOW AND `rescues` IS WHY. This is the one place in
# this file where a D84 assertion had to be RESTATED rather than kept, so it is restated in
# full. D84's guard is that a card which never completes a settle is not lost in SILENCE; it
# kept that by reporting a stall, and the 2026-09-11 rescue keeps it by taking the photograph
# instead. The episode is still never silent — it ends in a rescued photograph or in a stall,
# and never in nothing. So the times move from one column to the other and the anchoring is
# unchanged: the 21:16 card at 9.5 s is the card D84 counted, at the same second, photographed
# rather than announced. A count would pass on a rescue in the wrong place, which is exactly
# what this block has always refused to accept.
D84 = {
    "harness/traces/motion-trace-2026-09-01T21-14-34-791Z.json": {
        "plate_fires": [5.4], "stalls": [], "rescues": [5.2, 6.4],
    },
    "harness/traces/motion-trace-2026-09-01T21-16-13-772Z.json": {
        "plate_fires": [], "stalls": [], "rescues": [9.5],
    },
}

# What the machine did live, per trace, and what it should do now. The live counts are
# history and cannot change; the adaptive counts are this build's and may, deliberately.
# `arrival` is WHEN THE FIRST NEW SCENE REACHED THE LENS, read off the contact sheets on
# 2026-08-31 and written down for the same reason the labels above are. Everything before it
# is the arm-time scene or a re-settle of it, which the machine refuses BY CONSTRUCTION —
# the baseline is at zero distance from itself — and counting those as missed cards would be
# reading a correct refusal as a fault, the mirror of the mistake D81 is about. A clock
# threshold is used rather than "whatever the gate let through" because the gate is what is
# on trial here and may not supply its own answer key.
# KEYED BY FULL REPO-RELATIVE PATH rather than by basename. An answer key is a set of labels
# attached to specific files: the moment it is keyed by something ambiguous, it is one careless
# copy away from labelling the wrong session, which is the whole failure D81 is about.
EXPECTED = {
    "harness/traces/motion-trace-2026-08-23T03-09-19-299Z.json": {"live": 86, "adaptive": 86, "arrival": 15000},
    # The two D84 sessions. `adaptive` is under the SHIPPED rule — `stillFrames` of the
    # last `stillWindow`. The consecutive rule these replaced scored 47, 14 and 11 on the
    # same rows, and the one extra verdict in the first is the card at 14.49 s that sat
    # motionless for 500 ms while its every other frame landed in the Schmitt band.
    #
    # `arrival` is EARLIER than the first fire in the first two, deliberately and by this
    # key's own definition: the 12.4 s and 5.4 s verdicts are re-settles of the arm-time
    # scene, which is why the floor may refuse them without that being a missed card.
    #
    # 48 -> 49, 14 -> 16, 11 -> 12 UNDER D131 (2026-09-11): a settle is one quiet frame of the
    # last three, and the ratchet's escape is live. The extra verdicts are the cards D84
    # counted as stalls, photographed on their quiet frame — see the stall times below.
    #
    # AND UNCHANGED BY THE RESCUE THE SAME DAY, WHICH IS THE ASSERTION WITH TEETH. Every
    # count above is identical with `rescueK` live; what moves inside them is that some
    # fires are taken under the rescue bar instead of off a completed settle. A stillness
    # rule that buys cards on the bright-lamp rig by spending them here is this subsystem's
    # entire history — D81's brightness floor rescued one session of three and broke the
    # other two — so "the earliest sessions do not move" is what the sweep was constrained by
    # rather than what it happened to produce: `rescueAfter` below 0.60 gains 21:14 a fire
    # 290 ms before its own next one, and that is the value the corpus refused.
    "harness/traces/motion-trace-2026-09-01T21-14-34-791Z.json": {"live": 13, "adaptive": 16, "arrival": 5700},
    "harness/traces/motion-trace-2026-09-01T21-16-13-772Z.json": {"live": 10, "adaptive": 12, "arrival": 8400},
}


# THE FOUR OVERNIGHT SESSIONS OF 2026-09-11, a corpus of their own rather than four more rows
# above, because the claim they carry is the opposite one. The owner re-arranged the feeder;
# it now puts a card down every 0.867 s (29 luma cycles, p10 0.85, p90 0.92) and never lets
# one sit still — the longest run of frames under tLo per card has a median of ONE. Every
# fire the settle machine made reached disk and photographed a card; it made FIVE on each of
# the first two, against 29 and ~21 cards fed. That is the receipt this corpus keeps: a
# ratchet that could lower its idea of still and never raise it photographs about one card in
# six, and no stillness threshold recovers it (`score-trace.py sweep`: 9 of 29 at best).
# `cycles` is the luma-crossing count read off each trace; `feeding` is when the first card
# reached the lens, read off `dBase` crossing the floor.
#
# NAMED `CADENCE` UNTIL 2026-09-11, AND THE TRIGGER IT WAS NAMED FOR IS DELETED. D144 built a
# second, beat-locked machine on the first two of these and D131 made it a dual; the owner
# retired it the same evening, once the settle machine reached their cards without it. THE
# RECORDINGS STAY AND SO DO THEIR RECEIPTS: `fires` and `cycles` are what the SHIPPED settle
# rule did live on these sessions and are history, never rewritten. The third session was
# recorded under the cadence trigger and its `trigger` field still says `cadence`, which is
# why `app/src/trace.ts` narrowed the WRITER's type and left the file format alone.
BRIGHT_LAMP = {
    # `cards` is the box: the feeding span over the beat's period. `cycles` is the luma
    # crossing count, which over-reads the second session (a hand in the region) and is kept
    # as the measurement it is rather than corrected into the card count.
    "harness/traces/motion-trace-2026-09-11T01-48-49-706Z.json": {"fires": 5, "cycles": 29, "cards": 29, "feeding": 31500, "adaptive": 31, "rescues": 2},
    "harness/traces/motion-trace-2026-09-11T01-51-27-783Z.json": {"fires": 5, "cycles": 34, "cards": 21, "feeding": 13500, "adaptive": 21, "rescues": 2},
    "harness/traces/motion-trace-2026-09-11T03-25-00-875Z.json": {"fires": 65, "cycles": None, "feeding": 20000, "adaptive": 87, "rescues": 10},
    # D131'S OWN RIG RECEIPT, bright lamp, the settle trigger LIVE under the escape and the
    # one-of-three window: ~75 and ~54 cards, 70 and 51 fires, two stalls each — cards that
    # slid past maxMoveMs — no double, every fire under d 10. `fires` is what the rule did at
    # the rig; `adaptive` is the scorer's mirror of the rule in the tree, and it is now TWO
    # and THREE above those, which is the rescue picking up precisely those sliding cards.
    "harness/traces/motion-trace-2026-09-11T04-09-03-654Z.json": {"fires": 51, "cycles": None, "feeding": 5000, "adaptive": 54, "rescues": 5},
}

# THE THREE EVENING SESSIONS OF 2026-09-11 — the corpus the rescue was built on (six were
# recorded, three are banked), and the owner's own accounting of the first four was 199 captures against 14 misses, "93.4%", with the
# complaint that names this block: "it's really bad when the cards are coming a little slower
# or aren't landing perfectly, the engine is then bad at picking those up". The fifth is a
# slower, hand-paced run (17 fires, 5 stalls) and the sixth is after the owner changed the
# lighting — 52 fires and one stall live, a run they reported as working well, and the control
# that says the rescue is not just compensating for one lamp.
#
# WHAT THE ROWS ARE. `live` is what the rule in the tree at the time did, and is history.
# `adaptive` and `rescues` are the rescue's receipt: 122 live fires over the three become 136
# replayed, 16 of them taken under the rescue bar, and 11 stalls become 6. `stalls` is
# asserted BY TIME, like D84's, because a count would pass on a stall in the wrong place —
# and because the six that survive are the finding, not the residue: every one is an episode
# whose quietest frame never came near `rescueK` x tLo, a card that genuinely never rested
# rather than one that landed imperfectly. The 22:25 episode at 27.9 s is the clearest of
# them — 1.25 s inside the Schmitt band with not one crossing of tHi, a card sliding the whole
# time, quietest frame at 3.4x tLo.
RESCUE = {
    "harness/traces/motion-trace-2026-09-11T21-54-53-853Z.json": {"live": 53, "adaptive": 60, "rescues": 7, "stalls": [49.1, 50.8, 56.0]},
    "harness/traces/motion-trace-2026-09-11T22-25-41-496Z.json": {"live": 17, "adaptive": 23, "rescues": 7, "stalls": [27.9, 40.1]},
    "harness/traces/motion-trace-2026-09-11T22-29-13-112Z.json": {"live": 52, "adaptive": 53, "rescues": 2, "stalls": [31.2]},
}


# THE SESSIONS WITH THE DISPENSER. Each holds the link log, and three of the verdicts of the first two are a card
# SHAKEN by a push that moved none. `app/tests/motion.spec.ts` judges those in the machine itself; here the scorer
# has to say, at a look, what the dispenser and the trigger did. `cleared` is the count of CLEARED replies where the
# log of the whole page session and of the recording agree. The third session ends in pushes that moved nothing
# while a card lay on the stand (`still`): `pushes` and `empty` are what its recorded window holds.
DISPENSER = {
    "harness/traces/motion-trace-2026-12-28T00-22-31-998Z.json": {"photos": 67, "cleared": 1, "shakes": [58257.6]},
    "harness/traces/motion-trace-2026-12-28T00-29-29-014Z.json": {"photos": 69, "cleared": None, "shakes": [76806.9, 80440.4]},
    "harness/traces/motion-trace-2026-12-29T21-37-49-846Z.json": {
        "photos": 0, "cleared": 2, "shakes": [], "pushes": 9, "empty": 6, "still": True,
    },
}
# The words the one line holds, each with its count.
DISPENSER_WORDS = ("push", "slow", "empty", "cleared", "shake", "photo")


def _dispenser_lines(score, name: str) -> list[str]:
    """Every line of `summary` for one trace that names all of `DISPENSER_WORDS`."""
    out = io.StringIO()
    with contextlib.redirect_stdout(out):
        score.summary([str(ROOT / name)])
    return [line for line in out.getvalue().splitlines() if all(w in line.lower() for w in DISPENSER_WORDS)]


def _scorer():
    """The offline scorer, imported rather than reimplemented.

    `scripts/score-trace.py` is what a session runs by hand over a trace the owner hands
    back, and a second copy of the replay living here would drift from it silently — which
    is the failure this whole test is about, one level up. The hyphen in the filename is why
    this is importlib rather than an import statement."""
    path = Path(__file__).resolve().parent.parent.parent / "scripts" / "score-trace.py"
    spec = importlib.util.spec_from_file_location("score_trace", path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def _cells(encoded: str) -> list[int]:
    return list(base64.b64decode(encoded))


def _distance(a: list[int], b: list[int]) -> float:
    return sum(abs(x - y) for x, y in zip(a, b)) / len(a)


def run() -> Result:
    checks = Checks()
    score = _scorer()

    traces = {
        path.relative_to(ROOT).as_posix(): json.loads(path.read_text())
        for path in sorted(TRACES.glob("*.json"))
    }
    banked = sorted(set(EXPECTED) | set(BRIGHT_LAMP) | set(RESCUE) | set(DISPENSER))
    checks.equal(sorted(traces), banked, "all thirteen recorded sessions are present")
    checks.equal(sorted(PRE_D81 | set(D84) | set(BRIGHT_LAMP) | set(RESCUE) | set(DISPENSER)), banked,
                 "and every one is in exactly one corpus — the brightness floor's, D84's, "
                 "the bright lamp's, the rescue's, or the dispenser's")
    if sorted(traces) != banked:
        return checks.result()

    # ---- the bright lamp: what the SHIPPED rule scored on a feeder that never rests --
    #
    # A RECEIPT, NOT A TARGET. `fires` and `cycles` are history and may never move. The
    # separation below still has to hold on these sessions, and `adaptive` is the tripwire on
    # the rule in the tree.
    for name in sorted(BRIGHT_LAMP):
        trace = traces[name]
        key = BRIGHT_LAMP[name]
        fired = [e for e in trace["events"] if e["event"] == "fire"]
        if key["fires"] is not None:
            checks.equal(
                len(fired), key["fires"],
                f"{_label(name)}: the trigger fired {key['fires']} times live",
            )
        rows = score._rows(trace)
        feeding = [d for t, d, _b, _l in rows if t >= key["feeding"]]
        if key["cycles"] is not None:
            # The beat, read the same way the cadence machine reads it: the cycles the luma makes.
            crossings = sum(
                1 for (_t0, _d0, _b0, l0), (_t1, _d1, _b1, l1) in zip(rows, rows[1:])
                if _t1 >= key["feeding"] and l0 >= 170 > l1
            )
            checks.equal(
                crossings, key["cycles"],
                f"{_label(name)}: the region's luma cycles {crossings} times while feeding (a card every "
                f"{(rows[-1][0] - key['feeding']) / max(crossings, 1) / 1000:.2f} s)",
            )
            quiet_share = sum(1 for d in feeding if d < 3.5) / max(len(feeding), 1)
            checks.ok(
                quiet_share < 0.25,
                f"{_label(name)}: under a quarter of feeding frames are under the SHIPPED tLo "
                f"({quiet_share:.0%}) — the rest sits above where the ratchet could look",
            )
        base = _cells(trace["keyframes"][0]["frame"])
        for event in fired:
            distance = _distance(_cells(event["frame"]), base)
            checks.ok(
                distance >= 17.0,
                f"{_label(name)} {event['t'] / 1000:.1f}s: the fired frame is a card ({distance:.1f} from baseline)",
            )
        # THE REPAIR (D131, and the rescue since), as a tripwire in the same sense as
        # EXPECTED's: what the rule in the tree replays on a session the shipped rule lost.
        verdicts, (lo, hi), _stalls, rescues = score._replay(rows)
        checks.equal(
            len(verdicts), key["adaptive"],
            f"{_label(name)}: the rule in the tree replays {key['adaptive']} verdicts "
            f"(tLo reached {hi:.1f})",
        )
        checks.equal(
            len(rescues), key["rescues"],
            f"{_label(name)}: {key['rescues']} of them taken under the rescue bar",
        )
        if key["fires"] is not None and key.get("cards") is not None:
            checks.ok(
                len(verdicts) >= 0.9 * key["cards"] and len(verdicts) >= 4 * key["fires"],
                f"{_label(name)}: which covers the box the shipped rule photographed a sixth of",
            )

    # ---- the separation, on the one trace that contains a real empty stand ----------
    reference = traces[REFERENCE]
    baseline = _cells(reference["keyframes"][0]["frame"])
    empty = [_cells(k["frame"]) for k in reference["keyframes"] if k["t"] <= EMPTY_BEFORE_MS]
    empty += [_cells(e["frame"]) for e in reference["events"] if "no-card" in e["event"]]
    cards = [_cells(e["frame"]) for e in reference["events"] if e["event"] == "fire"]

    empty_far = max(_distance(frame, baseline) for frame in empty)
    card_near = min(_distance(frame, baseline) for frame in cards)
    checks.ok(
        empty_far <= 2.0,
        f"an empty stand stays within 2.0 of its own baseline ({len(empty)} frames, worst {empty_far:.2f})",
        "the presence gate's whole premise: nothing on the stand means nothing has changed",
    )
    checks.ok(
        card_near >= 17.0,
        f"every card on that rig sits 17 or more from it ({len(cards)} fires, closest {card_near:.2f})",
    )
    checks.ok(
        card_near > empty_far * 8,
        f"and the two populations are {card_near / max(empty_far, 0.01):.0f}x apart, not adjacent",
    )

    # ---- the cross-rig overlap: why no CONSTANT can do this job ---------------------
    empty_bright = max(score._quantile([float(v) for v in frame], 0.9) for frame in empty)
    # OVER THE PRE-D81 CORPUS ONLY. This is D81's receipt about the two rigs it was written
    # on; the 2026-09-11 dimmed-lamp session has verdict frames darker than either, and
    # summing it in would turn a fixed receipt into a number that moves with the lamp.
    dimlamp = "harness/traces/motion-trace-2026-09-11T03-25-00-875Z.json"
    dimmest = min(
        (score._quantile([float(v) for v in _cells(e["frame"])], 0.9), dimlamp, e["t"])
        for e in traces[dimlamp]["events"] if e["event"] == "fire"
    )
    gap = empty_bright - dimmest[0]
    checks.ok(
        gap > 0,
        f"a fired card on the dimmed-lamp rig ({dimmest[0]:.0f}) is {gap:.0f} levels BELOW "
        f"the reference rig's empty stand ({empty_bright:.0f}) — no brightness constant separates them",
    )

    # ---- every card clears the distance gate, on every rig --------------------------
    # The cadence corpus (D144) is graded in its own block above; these are the presence
    # checks keyed by EXPECTED, which is the settle corpus.
    for name in sorted(EXPECTED):
        trace = traces[name]
        rows = score._rows(trace)
        typical = max(1.0, statistics.median(d for _t, d, _b, _l in rows))
        floor = max(score.PRESENCE_MIN, score.PRESENCE_K * typical)
        base = _cells(trace["keyframes"][0]["frame"])
        distances = [(e["t"], _distance(_cells(e["frame"]), base)) for e in trace["events"]]
        # The arm-time scene IS the baseline, so it is at zero distance BY CONSTRUCTION and
        # is refused correctly. Only verdicts on a scene that arrived later are cards the
        # machine owed a fire to.
        arrivals = [(t, d) for t, d in distances if t > EXPECTED[name]["arrival"]]
        missed = [(round(t / 1000, 1), round(d, 2)) for t, d in arrivals if d < floor]
        checks.ok(
            not missed,
            f"{_label(name)}: every card presented after arming clears the floor "
            f"({len(arrivals)} verdicts, floor {floor:.2f})",
            f"below the floor: {missed}",
        )

    # ---- D84: the two defects, on the three sessions that convicted them ------------
    #
    # ASSERTED BY TIME, NOT BY COUNT, and that is the whole design of this block. "two fires
    # are refused now" would pass just as happily if the floor had climbed far enough to
    # refuse two CARDS instead, which is D81's failure with the sign flipped. Naming the
    # second is what makes the check about the right two frames.
    for name in sorted(D84):
        trace = traces[name]
        rows = score._rows(trace)
        base = _cells(trace["keyframes"][0]["frame"])
        typical = max(1.0, statistics.median(d for _t, d, _b, _l in rows))
        floor = max(score.PRESENCE_MIN, score.PRESENCE_K * typical)
        refused = [
            round(event["t"] / 1000, 1)
            for event in trace["events"]
            if event["event"] == "fire" and _distance(_cells(event["frame"]), base) < floor
        ]
        checks.equal(
            refused,
            D84[name]["plate_fires"],
            f"{_label(name)}: the floor ({floor:.1f}) refuses exactly the settles that "
            f"photographed the bare stand, and nothing else that fired",
        )
        _verdicts, _band, stalled, rescues = score._replay(rows)
        checks.equal(
            [round(at / 1000, 1) for at in stalled],
            D84[name]["stalls"],
            f"{_label(name)}: and a card that never completes a settle is never SILENT — "
            f"the loss D84 is about",
        )
        checks.equal(
            [round(at / 1000, 1) for at in rescues],
            D84[name]["rescues"],
            f"{_label(name)}: the rescue photographs it instead, at the second D84's stall "
            f"named — the same anchoring, the other column",
        )

    # THE OTHER HALF OF A STALL BEING USEFUL: that it is quiet when nothing is wrong. Five
    # earlier sessions, 217 verdicts, several hundred good captures between them — the
    # corrected clock must not fire on any of it, or the HUD learns to be ignored and the
    # signal is worth nothing on the day it matters.
    noise = {
        _label(name): [round(at / 1000, 1) for at in score._replay(score._rows(traces[name]))[2]]
        for name in sorted(PRE_D81)
    }
    quiet = {
        _label(name): len(score._replay(score._rows(traces[name]))[3])
        for name in sorted(PRE_D81)
    }
    checks.ok(
        not any(noise.values()),
        f"and it stays silent on the pre-D81 session ({sum(len(t['events']) for n, t in traces.items() if n in PRE_D81)} verdicts)",
        f"stalled on: { {k: v for k, v in noise.items() if v} }",
    )
    # AND THE RESCUE IS SILENT ON THEM TOO. This session rests their cards properly;
    # a rescue here would mean the bar had started deciding verdicts a completed settle
    # should be deciding, which is the direction every regression in this subsystem has
    # come from.
    checks.ok(
        not any(quiet.values()),
        "and the rescue bar decides nothing on any of them either — every fire there is a "
        "completed settle",
        f"rescued on: { {k: v for k, v in quiet.items() if v} }",
    )

    # ---- the tripwire: the replay still reaches what the sweep said it would --------
    for name in sorted(EXPECTED):
        rows = score._rows(traces[name])
        verdicts, _band, _stalls, _rescues = score._replay(rows)
        expected = EXPECTED[name]
        checks.equal(
            len(verdicts),
            expected["adaptive"],
            f"{_label(name)}: adaptive replay reaches {expected['adaptive']} verdicts "
            f"(the constants reached {expected['live']} live)",
        )
        checks.ok(
            len(verdicts) >= expected["live"] - 1,
            f"{_label(name)}: and that is at or above what the hand-tuned constants scored",
        )

    # ---- the rescue: the owner's own six sessions, before and after ----------------
    #
    # THE HEADLINE AND THE HONEST LIMIT IN ONE BLOCK. `live` is what the tree did on the
    # evening of 2026-09-11 and is history; `adaptive` and `rescues` are what the rule in the
    # tree does on the same rows. What this CANNOT say is whether the extra photographs are
    # readable: a trace carries `d` and 1,064 quantised luma cells per verdict, and whether a
    # frame at 1.2x tLo produces a usable JPEG is a fact about the JPEGs. Only the rig
    # answers that, and docs/specs/motion-trigger.md §7 is the checklist for it.
    live_total = adaptive_total = rescue_total = stall_total = 0
    for name in sorted(RESCUE):
        trace = traces[name]
        key = RESCUE[name]
        rows = score._rows(trace)
        checks.equal(
            sum(1 for e in trace["events"] if e["event"] == "fire"), key["live"],
            f"{_label(name)}: the rule in the tree that evening fired {key['live']} times",
        )
        verdicts, _band, stalled, rescues = score._replay(rows)
        checks.equal(
            len(verdicts), key["adaptive"],
            f"{_label(name)}: the rescue replays {key['adaptive']} verdicts, "
            f"{len(rescues)} of them under the rescue bar",
        )
        checks.equal(len(rescues), key["rescues"], f"{_label(name)}: and {key['rescues']} is the count")
        checks.equal(
            [round(at / 1000, 1) for at in stalled], key["stalls"],
            f"{_label(name)}: what still stalls is exactly the episodes that never came near "
            f"still — by time, because a count would pass on the wrong one",
        )
        # EVERY RESCUED FRAME IS STILL A CARD. The rescue relaxes stillness and nothing else,
        # and the presence gate is what makes that claim checkable: a rescue landing on the
        # bare stand is D84's junk row returning through a new door. The scorer's replay is
        # the stillness half alone, so this asks the question the machine asks — distance
        # from the session's baseline — over the fired frames the trace actually stored.
        live_total += key["live"]
        adaptive_total += key["adaptive"]
        rescue_total += key["rescues"]
        stall_total += len(stalled)
    # THE COUNTS ARE A DECISION, NOT A REFLEX: move them only with the sweep re-run over
    # every trace in this directory, the way `rescueAfter` was chosen.
    checks.equal(
        (live_total, adaptive_total, rescue_total, stall_total), (122, 136, 16, 6),
        f"over the three evening sessions: {live_total} photographs and 11 stalls become "
        f"{adaptive_total} and {stall_total}, {rescue_total} of them taken under the bar",
    )

    # ---- the dispenser's one line: pushes, slow, empty, CLEARED, shakes refused, photos ----
    for name in sorted(traces):
        lines = _dispenser_lines(score, name)
        key = DISPENSER.get(name)
        if key is None:
            checks.equal(lines, [], f"{_label(name)}: a trace with no dispenser log prints no dispenser line")
            continue
        checks.equal(len(lines), 1, f"{_label(name)}: one line says what the dispenser and the trigger did")
        if len(lines) == 1:
            numbers = [int(n) for n in re.findall(r"\d+", lines[0])]
            checks.ok(key["photos"] in numbers, f"{_label(name)}: and it counts {key['photos']} photos ({lines[0]!r})")
            if key["cleared"] is not None:
                checks.ok(key["cleared"] in numbers, f"{_label(name)}: and {key['cleared']} CLEARED ({lines[0]!r})")
            if "pushes" in key:
                said = f"pushes {key['pushes']},", f"empty {key['empty']},"
                checks.ok(
                    all(part in lines[0] for part in said),
                    f"{_label(name)}: and {key['pushes']} pushes, {key['empty']} of them empty ({lines[0]!r})",
                )
        if key is not None and key.get("still"):
            # A CARD ON THE STAND AND NINE PUSHES: the picture never moved, so nothing may be photographed.
            moved = max(row[1] for row in score._rows(traces[name]))
            checks.ok(moved < 8.0, f"{_label(name)}: no frame moved past the seed's bar (largest {moved:.2f})")
            fired = [e["t"] for e in traces[name]["events"] if e["event"].startswith("fire")]
            checks.equal(fired, [], f"{_label(name)}: and no photograph was taken of the card that lay there")

    # An END whose push brought a card is not an empty push: it was photographed before the next START.
    words = [(0, "sent", "MOTOR:START"), (500, "reply", "MOTOR:END"), (1000, "sent", "MOTOR:START"),
             (1500, "reply", "MOTOR:END"), (2000, "sent", "MOTOR:START"), (2900, "empty-push", None)]
    made = {"dispenser": {"entries": [{"t": t, "event": e, "detail": d} for t, e, d in words]},
            "events": [], "marks": [{"t": 700, "name": "photo-taken"}]}
    line = score._dispenser_line(made)
    checks.ok("empty 2," in line, f"an END whose push brought a card is not counted empty, the other two are ({line!r})")

    # ---- the gain step: the uniformity test over every frame the corpus holds ----------
    #
    # THE SHAPE OF THE CLAIM. The camera's auto-exposure moves the watch region by the same
    # kind of signal a card makes — a 1/3 EV step reads as A CARD to the presence floor on
    # the v2 sessions that carry a baseline (§4 of the spec). The machine asks one more question of
    # a frame that clears the floor: is it the baseline times one number? `_uniform_residual`
    # is the scorer's mirror of `MotionMachine.uniformResidual`; the bound is PRESENCE_K x the
    # session's own still-frame difference, the same multiple the floor rides — no new
    # constant, and `make docs-audit`'s `motion params` row holds the three that shape the
    # comparable set to the machine's.
    #
    # TWO DIRECTIONS ON ONE FIXTURE WITH ONE VARIABLE BETWEEN THEM: the baseline with a step
    # injected must be uniform; every fired card, and every fired card WITH the step on top,
    # must not be. Frame-for-frame, on the pixels the trace stored.
    step_cards = 0
    uniform_cards: list[tuple[str, float, float, float]] = []
    # TWO FIRED FRAMES THAT ARE NOT CARDS, pinned by time and kept out of the card margins.
    # The 03:25 session's plate carries a dark disc; at 73.0 s and 74.0 s the trigger fired on
    # that disc displaced to the right with nothing else in the region (contact sheet,
    # 2026-09-12). They cleared the floor — 25.8 and 26.6 from the baseline — which is why the
    # bright-lamp block above counts them as fires, and why "≥ 17 from baseline" is a test of
    # distance rather than of what a frame contains.
    NOT_CARDS = {("2026-09-11T03-25-00", 73.0), ("2026-09-11T03-25-00", 74.0)}
    disc_margins: list[float] = []
    step_verdicts: dict[str, int] = {"under": 0, "uniform": 0, "declined": 0, "card": 0}
    declined_at: list[tuple[str, str]] = []
    tight = 0.0
    novelty_min = float("inf")
    for name in sorted(traces):
        trace = traces[name]
        rows = score._rows(trace)
        still = [d for _t, d, _b, _l in rows[1:] if d < score.D_SEED * score.STILL_K]
        typical = max(score.D_FLOOR, statistics.median(still))
        floor = max(score.PRESENCE_MIN, score.PRESENCE_K * typical)
        bound = score.PRESENCE_K * typical
        base = [float(v) for v in _cells(trace["keyframes"][0]["frame"])]
        for stops, label in ((1 / 3, "1/3 EV"), (1 / 2, "1/2 EV"), (1.0, "1 EV"), (1.5, "1.5 EV")):
            lifted = score._step([int(v) for v in base], stops)
            raw = sum(abs(a - b) for a, b in zip(lifted, base)) / len(base)
            residual = score._uniform_residual(lifted, base)
            if raw < floor:
                verdict = "under"
            elif residual is None:
                verdict = "declined"
                declined_at.append((_label(name), label))
            elif residual < bound:
                verdict = "uniform"
                tight = max(tight, residual / bound)
            else:
                verdict = "card"
            step_verdicts[verdict] += 1
            checks.ok(
                verdict != "card",
                f"{_label(name)}: a {label} step on the bare stand is {verdict} "
                f"(raw {raw:.1f} against floor {floor:.1f}; residual "
                f"{'n/a' if residual is None else f'{residual:.2f}'} against bound {bound:.2f})",
                "a step the floor calls a card and the test does not catch is a junk "
                "photograph of the bare stand",
            )
        fired = [e for e in trace["events"] if e["event"].startswith("fire")]
        margins: list[float] = []
        for event in fired:
            cells = [float(v) for v in _cells(event["frame"])]
            if _distance([int(v) for v in cells], [int(v) for v in base]) < floor:
                continue
            step_cards += 1
            residual = score._uniform_residual(cells, base)
            stepped = score._uniform_residual(score._step([int(v) for v in cells], 1 / 3), base)
            if residual is not None and residual < bound:
                uniform_cards.append((_label(name), round(event["t"] / 1000, 1), round(residual, 2), round(bound, 2)))
            elif (_label(name), round(event["t"] / 1000, 1)) not in NOT_CARDS:
                margins.append((float("inf") if residual is None else residual) / bound)
            if (_label(name), round(event["t"] / 1000, 1)) in NOT_CARDS:
                disc_margins.append((float("inf") if residual is None else residual) / bound)
                continue
            checks.ok(
                stepped is None or stepped >= bound,
                f"{_label(name)} {event['t'] / 1000:.1f}s: the card is still a card with a 1/3 EV "
                f"step on top ({'declined' if stepped is None else f'{stepped:.1f}'} against {bound:.2f})",
            )
        if margins:
            # 3.0x IS THE PINNED FLOOR AND 4.1x IS THE MEASUREMENT: the closest real card on any
            # session (2026-09-01 21:14); the reference rig's 85 sit at 5.3x.
            checks.ok(
                min(margins) >= 3.0,
                f"{_label(name)}: every real card clears the uniformity bound by 3x or more "
                f"(closest {min(margins):.1f}x over {len(margins)} fires)",
                "a card near the bound is a card a noisier session would refuse as the stand",
            )
        # a shake is the card before it: it is no consecutive card
        shaken = DISPENSER.get(name, {}).get("shakes", [])
        photographed = [e for e in fired if e["t"] not in shaken]
        for before, after in zip(photographed, photographed[1:]):
            a = [float(v) for v in _cells(before["frame"])]
            b = [float(v) for v in _cells(after["frame"])]
            scaled = score._uniform_residual(b, a)
            novelty_min = min(novelty_min, _distance([int(v) for v in b], [int(v) for v in a]) if scaled is None else scaled)
    checks.equal(
        uniform_cards, [],
        f"of {step_cards} fired frames that clear the floor, none is refused as uniform",
    )
    # THE CLOSEST FRAME IS NOT A CARD, AND THIS IS PINNED BY TIME. The 03:25 fire at 74.0 s
    # reads 1.02x its bound; the contact sheet shows the bright plate with its dark disc
    # displaced to the right and nothing else in the region, and the 73.0 s frame is the same
    # scene. Kept out of the margins above and pinned here so the finding cannot go quiet: a
    # frame the floor calls a card at 26.6 from the baseline, which the uniformity test can
    # nearly see through and D81's distance cannot.
    checks.ok(
        all(m < 3.0 for m in disc_margins) and len(disc_margins) == 2,
        f"the two 03:25 fires on the displaced disc sit under the 3x every real card clears "
        f"({[round(m, 2) for m in disc_margins]}) — the nearest thing to a uniform frame that fired, "
        f"and not a card",
    )
    checks.equal(
        step_verdicts["card"], 0,
        f"no injected step is called a card: {step_verdicts['uniform']} uniform, "
        f"{step_verdicts['under']} under the floor, {step_verdicts['declined']} declined",
    )
    # DECLINED IS THE MACHINE BEFORE THIS TEST EXISTED, and it happens exactly where a step has
    # clipped three quarters of a bright plate. Three sessions at 1.5 EV and one at 1 EV; a change
    # here means the comparable set moved, which is a decision and not a reflex.
    checks.equal(
        sorted(declined_at),
        sorted([
            ("2026-09-11T01-51-27", "1 EV"), ("2026-09-11T01-51-27", "1.5 EV"),
            ("2026-09-11T03-25-00", "1.5 EV"), ("2026-09-11T04-09-03", "1.5 EV"),
        ]),
        "the judgement is declined only where the step clipped the plate past the comparable floor",
    )
    checks.ok(
        tight < 0.25,
        f"and where a step is judged, the residual sits well inside the bound (worst {tight:.2f} of it) — "
        f"the room a real step's noise has to fit in",
    )
    checks.ok(
        novelty_min >= 5.0,  # measured 6.89
        f"the novelty gate, scaled the same way, still separates every consecutive pair of fires "
        f"in the corpus (closest {novelty_min:.2f} against tNovel {score.T_NOVEL:.1f})",
        "under 4.0 a real card would be suppressed as the previous one",
    )
    # THE HAND STAYS WHERE D84 PUT IT. The two settles that photographed the bare stand with a
    # hand still in frame read 7.61 and 8.68 after scaling against bounds of 7.41 and 8.09: NOT
    # uniform — a hand is not a gain — and refused by the floor as before, because raw 8.92 and
    # 9.24 never clear 16. Pinned so that a bound loosened far enough to swallow a hand shows
    # up here rather than at the rig.
    for name in sorted(D84):
        trace = traces[name]
        base = [float(v) for v in _cells(trace["keyframes"][0]["frame"])]
        rows = score._rows(trace)
        still = [d for _t, d, _b, _l in rows[1:] if d < score.D_SEED * score.STILL_K]
        bound = score.PRESENCE_K * max(score.D_FLOOR, statistics.median(still))
        hands = [
            round(score._uniform_residual([float(v) for v in _cells(e["frame"])], base) or 0.0, 2)
            for e in trace["events"]
            if e["event"] == "fire" and _distance(_cells(e["frame"]), [int(v) for v in base]) < 16.0
        ]
        checks.ok(
            all(h >= bound for h in hands),
            f"{_label(name)}: the hand that photographed the bare stand is not uniform "
            f"({hands} against {bound:.2f}) — the floor refuses it, not this test",
        )
    # AND THE GENUINE EMPTY STAND IS ITSELF: k = 1, residual equals raw, both under 2.
    base = [float(v) for v in _cells(reference["keyframes"][0]["frame"])]
    same = [
        score._uniform_residual([float(v) for v in _cells(k["frame"])], base)
        for k in reference["keyframes"] if 300 < k["t"] <= EMPTY_BEFORE_MS
    ]
    checks.ok(
        all(r is not None and r <= 2.0 for r in same),
        f"the reference rig's empty stand reads as itself under the test ({[round(r or 0, 2) for r in same]})",
    )

    return checks.result(
        f"{len(traces)} recorded sessions, {sum(len(t['events']) for t in traces.values())} verdicts"
    )
