"""`identifications.json` — answers already paid for.

Keyed by POSITION, because position is the card's identity. The photo hash and the prompt
fingerprint ride along as staleness checks, not as part of the key, and each does a
different job:

  photo sha256        a re-shot card gets re-read. Without this the cache would confidently
                      return the answer to a picture that no longer exists — the single
                      worst failure available to a cache in this pipeline, because the
                      answer is plausible and the photo that disproves it is gone.
  prompt fingerprint  RECORDED per entry — the hash of the PROFILE THAT READ the
                      answer, which since the per-game dispatch is not one value per
                      run: a misc answer carries misc_card_v1's hash, a Pokemon answer
                      Pokemon's. Deliberately NOT a reuse gate.

WHY A PROMPT CHANGE DOES NOT INVALIDATE. T1 must invalidate strictly — a score has to come
from the prompt being scored, and the harness already does that. Production inventory is a
different problem: re-reading thousands of correct answers because one line was reworded
costs real money to mostly reproduce them. So a stale-prompt answer is reused, and the run
report says how many came from an older prompt. The fingerprint's production value is that
it is recorded, which is what makes a *targeted* re-read possible later.

STALENESS IS JUDGED PER POSITION, against the profile that would read that card today —
never against one run-wide hash. Game is a per-card claim (D21) and prompt follows game,
so a run may legally mix contracts; measured against another game's contract, every misc
answer would read stale forever, against a prompt it was never read with. The two listers
below take a mapping for exactly this reason, and the caller supplies it because strategy
lives on the sidecar, which this file never reads.

`--reidentify-stale` is that targeted re-read: only entries that are both WEAK (confidence
`low`, or currently sitting in a queue) and UNCLEARED. Everything else stands.

A HUMAN-CLEARED IDENTIFICATION IS PERMANENT (D317). If a later run
reads that photo and disagrees, `disagreements()` reports it, but the human answer stands.

NOTHING SETS `cleared_by_human` ON THE CACHE. The review screen shipped 2026-08-13 and its
answer route sets the flag on the queue entry, not here — deliberately: marking a model
answer human-cleared would claim a person vouched for the NAME AND NUMBER the model read,
while what he picked was a catalog row. `server/capture_server.py:do_review_answer` carries
the argument. Gate B's 16 answers on 2026-08-22 went that way, so the permanence rule above
is still real code on an untravelled path — and whether the chosen row should replace the
model's answer here is the open decision that run put on the table.

EVERY ENTRY NAMES THE ENGINE THAT READ IT (`docs/specs/identify-engine-pick.md` section 7).
`haiku` is the paid read and is the value of every entry written before the field existed.
`marqo-b` is the free stock-photo reader. The two never stand for each other:

  - a matcher write never overwrites ANY entry, so a paid or human answer is never lost to a
    free one, and a card already answered is skipped, not re-read;
  - a paid write may replace a matcher entry (that is the way back), and never a cleared one;
  - the prompt-staleness listers look at paid entries only. A matcher entry has no prompt,
    and "stale against the prompt" would be a claim about a contract it was never read with;
  - a paid press adopts a matcher entry as answered by default. `reread_matcher` is the
    explicit choice to buy those cards again, and it never reaches a cleared entry.
"""

from __future__ import annotations

from dataclasses import asdict, dataclass, field
from datetime import datetime, timezone
from typing import Iterable, List, Mapping, Optional

from identify.matchconst import ENGINE_MATCHER
from store.rows import Rows, TableSpec

WEAK_CONFIDENCE = "low"

# The engine names. An entry with no `engine` is `haiku`. `ENGINE_MATCHER` is defined where the
# background reader's watcher can read it, which cannot import this package.
ENGINE_HAIKU = "haiku"


def now() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


@dataclass
class CacheEntry:
    """One paid-for answer, with everything needed to decide whether it still applies."""

    identification: dict
    photo_sha256: str
    prompt_fingerprint: str
    at: str
    cleared_by_human: bool = False
    engine: str = ENGINE_HAIKU
    # THE REVIEW HOLD RIDES THE ENTRY. A Haiku answer read as a second look (the free reader did
    # not accept the card) carries the matcher's pick here. Any later press that adopts the entry
    # hands it to the run record, so `default_router` still sends the card to review until a
    # person answers it. Absent on every other entry.
    second_look: Optional[dict] = None
    # The card's own name (`cid`), recorded by the background reader. A move or a renumber changes
    # the position key and never the cid, so the row can be matched back to its card.
    cid: Optional[str] = None
    # The game the card was read under. Absent on every entry written before this field: such an
    # entry is judged by its shape alone (`cli/cmd_identify.cached_refusal`).
    game: Optional[str] = None

    @property
    def confidence(self) -> Optional[str]:
        return self.identification.get("confidence")

    @property
    def weak(self) -> bool:
        return self.confidence == WEAK_CONFIDENCE


def _parse_entry(key: str, record: dict) -> Optional[CacheEntry]:
    """One paid answer from its stored record, or None for a shape that will not
    construct — re-reading such a card is cheap, and the rule is the same for a JSON
    record and a database row."""
    if str(key).startswith("_") or not isinstance(record, dict):
        return None
    if not isinstance(record.get("identification"), dict):
        return None
    known = {k: v for k, v in record.items() if k in CacheEntry.__annotations__}
    try:
        return CacheEntry(**known)
    except TypeError:
        return None


@dataclass
class Cache:
    entries: "Rows" = field(default_factory=lambda: Rows(Cache.ENTRIES))

    # The `identifications` table (D88): the answer whole in the payload, the digest and
    # the cleared flag beside it so `sqlite3` can ask which answers a person vouched for.
    ENTRIES = TableSpec(
        "identifications",
        parse=_parse_entry,
        dump=asdict,
        columns=lambda entry: {
            "photo_sha256": entry.photo_sha256,
            "cleared_by_human": 1 if entry.cleared_by_human else 0,
            "at": entry.at,
        },
        column_names=("photo_sha256", "cleared_by_human", "at"),
    )

    def __post_init__(self) -> None:
        if not isinstance(self.entries, Rows):
            self.entries = Rows(Cache.ENTRIES, objects=dict(self.entries))

    @classmethod
    def parse(cls, payload: Optional[dict]) -> "Cache":
        entries = {}
        for key, record in (payload or {}).items():
            entry = _parse_entry(key, record)
            if entry is not None:
                entries[key] = entry
        return cls(entries=Rows(cls.ENTRIES, objects=entries))

    def to_payload(self) -> dict:
        return {key: asdict(entry) for key, entry in sorted(self.entries.items())}

    def __len__(self) -> int:
        return len(self.entries)

    def get(self, key: str) -> Optional[CacheEntry]:
        return self.entries.get(key)

    def reusable(
        self, key: str, photo_sha256: str, reread_matcher: bool = False
    ) -> Optional[CacheEntry]:
        """The answer to reuse for this position, or None to send the card again.

        A cleared answer is returned whatever the photo says — that is what permanent means.
        Otherwise the photo has to be the same photo.

        A matcher answer is reusable like any other, so a paid press skips the cards the free
        reader answered. `reread_matcher` is the owner's explicit choice to buy them again:
        it makes an uncleared matcher entry not reusable, and touches nothing else.
        """
        entry = self.entries.get(key)
        if entry is None:
            return None
        if entry.cleared_by_human:
            return entry
        if entry.photo_sha256 != photo_sha256:
            return None
        if reread_matcher and entry.engine == ENGINE_MATCHER:
            return None
        return entry

    def stale_prompt(self, current: Mapping[str, str]) -> List[str]:
        """Positions whose answer came from an older prompt. Reported, not invalidated.

        `current` maps each position of interest to the fingerprint of the profile that
        would read it today — see the header for why this is a mapping and not one hash.
        A position outside `current` is not the caller's to judge and is never returned.
        """
        return sorted(
            key
            for key, entry in self.entries.items()
            if key in current
            and entry.engine == ENGINE_HAIKU
            and entry.prompt_fingerprint != current[key]
        )

    def weak_and_uncleared(
        self, current: Mapping[str, str], queued: Iterable[str] = ()
    ) -> List[str]:
        """What `--reidentify-stale` re-reads: weak, uncleared, and read by an older prompt.

        Weak means the model said `low`, OR the card is sitting in a queue right now — a
        card in a queue is one the pipeline already declined to trust, whatever the model's
        own confidence claimed.

        `current` is per position, as in `stale_prompt` and for the header's reason: one
        run-wide hash would re-read every misc answer forever. A position the caller does
        not name — a card outside this run's capture dir, or one whose strategy has no
        written prompt to re-read it with — is left alone.
        """
        in_queue = set(queued)
        out = []
        for key, entry in self.entries.items():
            expected = current.get(key)
            if expected is None:
                continue
            if entry.cleared_by_human or entry.engine != ENGINE_HAIKU:
                continue
            if entry.prompt_fingerprint == expected:
                continue
            if entry.weak or key in in_queue:
                out.append(key)
        return sorted(out)

    def put(
        self,
        key: str,
        identification: dict,
        photo_sha256: str,
        prompt_fingerprint: str,
        engine: str = ENGINE_HAIKU,
        second_look: Optional[dict] = None,
        cid: Optional[str] = None,
        game: Optional[str] = None,
    ) -> Optional[dict]:
        """Store an answer. Refuses to overwrite a cleared one; reports a disagreement.

        Returns the disagreement record when a cleared entry was left in place and the new
        answer differs, so the caller can put it in the run report.

        A matcher write never overwrites any entry: the card is answered already, and a free
        read must not replace a paid or a human answer. It writes only where nothing is held.
        """
        existing = self.entries.get(key)
        if engine == ENGINE_MATCHER and existing is not None:
            return None
        if existing is not None and existing.cleared_by_human:
            if _differs(existing.identification, identification):
                return {
                    "position": key,
                    "human": _summary(existing.identification),
                    "model": _summary(identification),
                }
            return None
        self.entries[key] = CacheEntry(
            identification=identification,
            photo_sha256=photo_sha256,
            prompt_fingerprint=prompt_fingerprint,
            at=now(),
            engine=engine,
            second_look=second_look,
            cid=cid,
            game=game,
        )
        return None


def _summary(identification: dict) -> str:
    return "{0} {1}/{2}".format(
        identification.get("name"),
        identification.get("number"),
        identification.get("printed_total"),
    )


def _differs(left: dict, right: dict) -> bool:
    keys = ("name", "number", "printed_total")
    return any(str(left.get(k)) != str(right.get(k)) for k in keys)
