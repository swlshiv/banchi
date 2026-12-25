"""`banchi prices` — the pricing corpus: fold the run files in, look at what is in it, and answer
for a lost one.

WHY THERE IS A COMMAND AT ALL. `pipeline/corpus.py` moved the listing answer out of the run
directory and into one file for the store (D86, amended). Eight run directories on this
machine already hold answers, and a migration that ran implicitly on the next join would be a
data move nobody watched — with a real decision inside it, because 8 of those SKUs are
answered twice and 3 of the pairs are a `withheld` hold against a later price.

SO IT IS EXPLICIT, IT PREVIEWS BY DEFAULT, AND IT REPORTS EVERY CHOICE IT MAKES. `adopt`
without `--write` reads and prints; the owner's ruling on the contested rows is newest-wins,
and the three that lose a hold are named in as many words rather than counted.

AND IT RETIRES WHAT IT FOLDED (D86, amended 2026-09-02). `--write` renames each folded file
to `decisions.json.adopted` (`cli/runs.py:retire_decisions`), because `join` and `emit`
refuse unconditionally on a run still carrying the live name — the refusal was gated on an
EMPTY corpus before, and on the owner's store eight files sat ignored behind it. A re-adopt
over a corpus that already holds answers keeps the corpus's and retires the files without
`--force`; `--force` is only for the file's answer winning where the two differ.

THE STORE'S PRICE RULE, BASIS AND CHEAP-CARD PRICE COME FROM A RUN FILE ONLY WHEN THE STORE
HAS NO `prices.json`. An old run's file never puts them back, under `--force` either.
"""

from __future__ import annotations

import json
from typing import Optional

from cli import runs
from pipeline import corpus, decisions, pricing
from store import files
from store.session import Store

#: What the run panel draws for a join the price file stopped, with no file name: the file is
#: gone, cannot be read, or holds one setting that cannot be used.
LOST_JOIN_LINE = "Typed prices are missing. See Pricing."
UNREADABLE_JOIN_LINE = "Your typed prices cannot be read. See Pricing."
SETTING_JOIN_LINE = "A price setting cannot be used. See Pricing."


class PricesLost(RuntimeError):
    """The join-time seed met a store that has priced before and no `prices.json`."""


def lost_prices() -> Optional[str]:
    """The refusal for a store that has priced before and has no `prices.json`, else None.

    `Corpus.read` answers an empty corpus for a missing file, which is right for a new store and
    releases every held card in any other. ASK BEFORE EVERY WRITE OF THE FILE, since a new one
    ends this refusal, and before a command's own store write, since a join changes the answer.
    A join then calls `start_prices_file` before that write.
    """
    if files.prices_path().is_file() or not _priced_before(Store()):
        return None
    # THE WAY OUT COMES FIRST: a narrow panel draws one line of this and cuts off the rest.
    return (
        f"{corpus.FILENAME} is missing. {files.BACKUP_HOLDS_IT} Or accept the default price "
        f"settings with {files.ACCEPT_DEFAULTS}. {files.DEFAULTS_DROP} Nothing was written: this "
        "store has priced cards before, so every card you keep off TCGplayer would go out at the "
        "default price."
    )


def start_prices_file() -> None:
    """Write a `prices.json` of default settings where there is none, never over one.

    A JOIN AND A SEND CALL IT BEFORE THEIR STORE WRITE, after `lost_prices` answered None. That
    write is what makes a new store one that has priced before, so a crash or a full disk after it
    must find a file. A send may join a run no join ran. It reads no corpus. It takes the corpus lock, so never call it inside a
    `Store.write`.
    """
    with files.exclusive(files.inventory_dir()):
        if not files.prices_path().is_file():
            corpus.Corpus().write()


def start_new_store_prices_file() -> None:
    """The default `prices.json` for a new store, where the write is not one that must be refused
    over a lost file: a Review answer or group answer, which can give a store its first SKU outside
    a join or a send, and a master-set take-off's posting. A queue refresh can give the first SKU too:
    it refuses over a lost file itself (`cli/cmd_queue.py` `refresh`), then calls this. It writes
    nothing over a lost file, so that store stays refused.

    CALL IT LAST INSIDE THE `Store.write`, past every refusal: a refused press writes nothing, and
    the file is there before the commit. That write's lock is the corpus's own, so this takes no
    second one. `lost_prices` reads the store as last committed: the store this press found.
    """
    if not files.prices_path().is_file() and lost_prices() is None:
        corpus.Corpus().write()


def _priced_before(store: Store) -> bool:
    """A posted price, copies sent or staged, or a card with a SKU.

    A listing alone is not one: reading what is live records TCGplayer's own listings, which a
    new seller does before the first join. A SKU counts however it was bound, so every write that
    binds one in a new store starts the file first.
    """
    if store.postings_count():
        return True
    inventory = store.read().inventory
    return any(entry.pushed or entry.staged for entry in inventory.listings.values()) or any(
        card.sku for card in inventory.cards.values()
    )


def _defaults(args, say) -> int:
    """Write a `prices.json` of default settings where there is none. Never over a file, damaged
    or not: that would drop the holds it carries."""
    target = files.prices_path()
    if target.is_file():
        say(f"{target} is already there, so nothing was written.")
        return 1
    if not args.write:
        say(f"would write      {target} with default price settings: no held cards and no "
            f"typed prices. Re-run with --write.")
        return 0
    start_prices_file()
    say(f"written          {target}")
    say("                 default price settings. No card is held and no price is typed.")
    return 0


def _run_answers():
    """Every run's legacy `decisions.json`, OLDEST FIRST — the order newest-wins depends on.

    Run names are date-prefixed, so directory order is chronological. A run whose file cannot
    be parsed is REPORTED and skipped rather than taken as empty: an unreadable answer file is
    the one an operator most needs to be told about, and reading it as `{}` would silently
    adopt nothing from it.
    """
    root = files.runs_dir()
    if not root.is_dir():
        return [], []
    found, broken = [], []
    for entry in sorted(root.iterdir()):
        path = entry / runs.DECISIONS
        if not entry.is_dir() or not path.is_file():
            continue
        try:
            found.append((entry.name, json.loads(path.read_text("utf-8"))))
        except (OSError, ValueError) as exc:
            broken.append((entry.name, str(exc)))
    return found, broken


def _adopt(args, say) -> int:
    try:
        book = corpus.Corpus.read()
    except decisions.MalformedDecisions as exc:
        say(f"{corpus.FILENAME} is unusable: {exc}")
        return 1

    found, broken = _run_answers()
    for name, why in broken:
        say(f"SKIPPED {name}/{runs.DECISIONS}: {why}")
    if not found:
        say(f"no run carries a readable {runs.DECISIONS} — nothing to adopt")
        for name, why in broken:
            say(f"not retired      {files.runs_dir() / name / runs.DECISIONS} — {why}; "
                f"fix it or delete it")
        return 0

    # THE BASE IS ALWAYS THE CORPUS, AND `--force` DECIDES WHO WINS, NOT WHERE TO START. The
    # first form of this command folded `--force` into a FRESH corpus, which would have dropped
    # every answer written on `#/pricing` since the first adoption. Without `--force` a corpus
    # that already holds answers keeps them and the run files are folded around them; with
    # it the files win where the two differ. An empty corpus has nothing to keep, so the first
    # adoption is newest-wins whichever way it is asked for.
    replace = args.force or not book.answers
    # Read before `adopt`, which fills `book` in place. `over` is a run file going over an
    # answer the store holds, where nothing says the file's price is the newer one.
    over = args.force and bool(book.answers)
    had_file = files.prices_path().is_file()
    folded, changes, kept = corpus.adopt(found, book, replace=replace, had_file=had_file)
    retire = corpus.retirable(found, folded)
    say(f"{len(found)} run file(s) -> {len(folded.answers)} answer(s), "
        + ("the run files winning" if replace else "the corpus keeping what it already answers"))
    say(f"policy           rule={folded.rule} basis={folded.basis} sub_threshold={_rule(folded.sub_threshold)}")
    holds = sum(1 for answer in folded.answers.values() if answer.is_hold)
    say(f"holds            {holds} card(s) held back, and they outlive their run")

    if kept:
        differing = [row for row in kept if row.in_file != row.in_corpus]
        say("")
        # `--write` retires the files, so there is nothing left for `--force` to read.
        way = (
            "the files are retired now, so type a price you want from one on #/pricing"
            if args.write
            else "--force is how a run file overrides it"
        )
        say(f"{len(kept)} answer(s) kept as the corpus has them — the corpus is the newer "
            f"sitting, and {way}. {len(differing)} differ from the file:")
        for row in differing:
            say(f"  {row.sku}  kept {row.in_corpus_shown} (corpus) — file said {row.in_file_shown} ({row.run})")

    if changes:
        say("")
        wins = (
            "The run file wins over the store's answer, and a newer run file over an older one"
            if over
            else "Newest wins"
        )
        say(f"{len(changes)} card(s) were answered more than one way. {wins}:")
        for change in changes:
            mark = "  <-- A HOLD WAS REPLACED BY A PRICE" if change.hold_lost else ""
            say(f"  {change.sku}  kept {change.kept_shown}{mark}")
            for name, token in change.dropped_shown:
                say(f"      dropped {token} ({name})")
        lost = [change for change in changes if change.hold_lost]
        if lost:
            say("")
            # THE ONE OUTCOME WORTH SAYING TWICE. A hold is a deliberate "not this one", and
            # this fold resolves it to a price that was typed by somebody who could not see
            # it — which is the direction that cost money in the first place (D86).
            by = "a run file's price" if over else "a later price"
            say(f"{len(lost)} hold(s) were replaced by {by}. If any of those were")
            say("deliberate, re-hold the card on #/pricing — it is one answer now, not one")
            say("per box:")
            for change in lost:
                say(f"  {change.sku}")

    # WHAT LEAVES THE RUN DIRECTORY, NAMED BEFORE IT MOVES. A file is retired only when every
    # SKU it answers is answered in the corpus this fold produced; a file that could not be
    # parsed was never folded and is never retired — it is the one an operator most needs to
    # be told about, and a migration that moved it aside would hide it.
    say("")
    root = files.runs_dir()
    for name in retire:
        say(f"would retire     {root / name / runs.DECISIONS}")
    for name, _payload in found:
        if name not in retire:
            say(f"not retired      {root / name / runs.DECISIONS} — answers in it the corpus "
                f"does not hold")
    for name, why in broken:
        say(f"not retired      {root / name / runs.DECISIONS} — {why}; fix it or delete it")

    if not args.write:
        say("")
        say("DRY RUN — nothing written. Re-run with --write to adopt.")
        return 0

    with files.exclusive(files.inventory_dir()):
        corpus.drop_unrun_clears(corpus.Corpus.read())  # before `--force` changes a row
        written = folded.write()
    say("")
    say(f"written          {written}")
    for name in retire:
        old = root / name / runs.DECISIONS
        say(f"retired          {old} -> {runs.retire_decisions(root / name)}")
    say("                 a retired file is history: nothing reads it, and join and emit no")
    say("                 longer refuse the run for carrying it.")
    return 0


def _rule(rule) -> str:
    """The sub-threshold rule in `Disposition.describe`'s words; as typed when it will not parse."""
    try:
        parsed = decisions.parse_sub_threshold(rule)
    except (decisions.MalformedDecisions, ValueError):
        parsed = None
    return parsed.describe if parsed else str(rule)


def _show(args, say) -> int:
    try:
        book = corpus.Corpus.read()
    except (decisions.MalformedDecisions, ValueError) as exc:
        # `ValueError` COVERS THE POLICY REFUSALS — `UnknownRule`, `UnknownBasis` and
        # `InvalidThreshold` are all `ValueError`s and none is a `MalformedDecisions`, so this
        # command answered a bad threshold with a traceback where `join` and `emit` answer it
        # with a sentence. It is the one command whose whole job is showing you this file.
        say(f"{corpus.FILENAME} is unusable: {exc}")
        return 1
    say(f"{files.prices_path()}")
    say(
        f"policy           rule={book.rule} basis={book.basis} "
        f"threshold={pricing.money(book.threshold)} sub_threshold={_rule(book.sub_threshold)}"
    )
    for name, over in sorted(book.overrides.items()):
        say(f"  override       {name}: {over}")
    held = {sku: answer for sku, answer in book.answers.items() if answer.is_hold}
    say(f"answers          {len(book.answers)} ({len(held)} held back)")
    if args.held:
        # THE CROSS-RUN VIEW OF WHAT IS BEING HELD — D86 named its absence and D278 repeated it.
        # It is one line here because the answers are in one file; it was unbuildable while
        # they were in eight.
        for sku, answer in sorted(held.items()):
            value = answer.value
            reason = value.get("withheld") if isinstance(value, dict) else "unlisted"
            watch = value.get("watch_above") if isinstance(value, dict) else None
            note = value.get("note") if isinstance(value, dict) else None
            line = f"  {sku}  {reason}"
            if watch:
                line += f" above {pricing.money(watch)}"
            if note:
                line += f" — {note}"
            say(line)
    return 0


def run(args, say) -> int:
    if args.prices_command == "adopt":
        return _adopt(args, say)
    if args.prices_command == "defaults":
        return _defaults(args, say)
    return _show(args, say)
