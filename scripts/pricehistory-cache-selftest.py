#!/usr/bin/env python3
"""`pipeline/pricehistory.py`'s cache lifetimes, proved against a fake clock and a counting
fetcher — no network, no disk cache directory (DEBT34).

Protects: Catalog answers never expire from the cache while current prices keep their own finite lifetime.

THE RULING THIS PROVES. The owner: the set of cards in a catalogue set does not change from
pull to pull, so `CATALOG_TTL_SECONDS` (categories/groups/products) never expires.
`Market.prices` answers CURRENT prices, which move daily, and keeps its own separate,
finite `PRICE_TTL_SECONDS` — the one way to get this change wrong is letting `prices`
silently inherit the catalogue's new infinite lifetime, and this file's second arm is
built specifically to catch that.

TWO ARMS, AND THE SECOND ONE IS THE WHOLE RISK IN THIS CHANGE.

1. A catalogue entry (`groups`) fetched once and asked for again after 20 years of fake
   clock time is served from cache — the fetcher is called exactly once.
2. A price entry (`prices`) fetched once and asked for again after the SAME 20 years is
   NOT served from cache — the fetcher is called a second time. A mutation arm then makes
   `prices` share `CATALOG_TTL_SECONDS` (the bug this entry exists to prevent) and shows
   the same 20-year-later request wrongly reuses the stale cache — the real code's
   `PRICE_TTL_SECONDS` is proved to matter, not merely present.
"""

from __future__ import annotations

import os
import sys
import tempfile
import threading
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

from pipeline import pricehistory  # noqa: E402
from store import files  # noqa: E402

PASS = 0
FAIL = 0


def ok(condition: bool, label: str, detail: str = "") -> None:
    global PASS, FAIL
    if condition:
        PASS += 1
        print(f"  ok     {label}")
    else:
        FAIL += 1
        print(f"  FAIL   {label}  {detail}")


class Clock:
    def __init__(self, start: float = 1_000_000.0):
        self.now = start

    def __call__(self) -> float:
        return self.now

    def advance_years(self, years: float) -> None:
        self.now += years * 365 * 24 * 60 * 60


class CountingFetcher:
    """Answers a canned payload for any URL and counts how many times it was asked."""

    def __init__(self, payload):
        self.payload = payload
        self.calls = 0

    def __call__(self, url: str):
        self.calls += 1
        return dict(self.payload)


def test_catalog_never_expires():
    print("groups() — never expires, even 20 fake years later")
    clock = Clock()
    fetcher = CountingFetcher({"results": [{"groupId": 1, "name": "Vendetta"}]})
    market = pricehistory.Market(fetcher=fetcher, now=clock, courtesy_delay=0)

    market.groups(1)
    ok(fetcher.calls == 1, "first call fetches once", str(fetcher.calls))

    clock.advance_years(20)
    market.groups(1)
    ok(fetcher.calls == 1, "20 years later, still served from cache", str(fetcher.calls))


def test_prices_do_expire():
    print("prices() — has its own finite lifetime, unlike groups()")
    clock = Clock()
    fetcher = CountingFetcher({"results": []})
    market = pricehistory.Market(fetcher=fetcher, now=clock, courtesy_delay=0)

    market.prices(1, 1)
    ok(fetcher.calls == 1, "first call fetches once", str(fetcher.calls))

    clock.advance_years(20)
    market.prices(1, 1)
    ok(fetcher.calls == 2, "20 years later, prices is re-fetched, never served stale",
       str(fetcher.calls))


def test_mutation_prices_inheriting_catalog_ttl_is_wrong():
    print("mutation — prices sharing CATALOG_TTL_SECONDS silently makes it permanent")
    clock = Clock()
    fetcher = CountingFetcher({"results": []})
    market = pricehistory.Market(fetcher=fetcher, now=clock, courtesy_delay=0)

    # The bug this entry exists to prevent: `prices` calls `self.get(..., ttl=...)` with
    # `CATALOG_TTL_SECONDS` instead of its own `PRICE_TTL_SECONDS`. Reproduced here by
    # calling the cache primitive directly with the WRONG constant, rather than editing the
    # real method — this is the mutant, not the subject.
    market.get(
        f"{pricehistory.CATALOG_HOST}/tcgplayer/1/1/prices",
        "tcgcsv/1/1/prices",
        pricehistory.CATALOG_TTL_SECONDS,
    )
    ok(fetcher.calls == 1, "mutant's first call fetches once", str(fetcher.calls))

    clock.advance_years(20)
    market.get(
        f"{pricehistory.CATALOG_HOST}/tcgplayer/1/1/prices",
        "tcgcsv/1/1/prices",
        pricehistory.CATALOG_TTL_SECONDS,
    )
    mutant_calls = fetcher.calls

    # The real `prices()` method, over the SAME cache slug and clock, correctly re-fetches.
    real_fetcher = CountingFetcher({"results": []})
    real_market = pricehistory.Market(fetcher=real_fetcher, now=clock, courtesy_delay=0)
    real_market.prices(1, 1)
    clock.advance_years(20)
    real_market.prices(1, 1)

    ok(
        mutant_calls == 1 and real_fetcher.calls == 2,
        "the mutant wrongly serves a 20-year-old price from cache; the real prices() "
        "method does not",
        f"mutant_calls={mutant_calls} real_calls={real_fetcher.calls}",
    )


def _groups(*names):
    return {"results": [{"groupId": i + 1, "name": name} for i, name in enumerate(names)]}


def _group_id(market, name):
    try:
        return market.group_id(1, name)
    except pricehistory.PriceHistoryError as exc:
        return exc


def test_stale_list_miss_is_a_network_fault():
    print("group_id() — a set missing from a list that could not be refreshed is a network fault")
    clock = Clock()
    fetcher = CountingFetcher(_groups("Vendetta"))
    market = pricehistory.Market(fetcher=fetcher, now=clock, courtesy_delay=0)
    market.groups(1)

    def down(url):
        raise pricehistory.Unreachable("no answer")

    market._fetch = down
    clock.advance_years(1)
    got = _group_id(market, "Steam Siege")
    ok(
        isinstance(got, pricehistory.Unreachable),
        "the refusal says the mirror did not answer, not that the set is unknown",
        type(got).__name__,
    )

    # The set's own product list, one hop down: a card it lacks is the same silence.
    def mirror(url):
        if url.endswith("/products"):
            return {"results": [{"productId": 7, "name": "Held Card"}]}
        if url.endswith("/groups"):
            return _groups("Vendetta")
        return {"results": [{"categoryId": 1, "name": "Riftbound"}]}

    def card(name):
        return {
            pricehistory.tcgcsv.PRODUCT_LINE_COLUMN: "Riftbound",
            pricehistory.tcgcsv.SET_COLUMN: "Vendetta",
            pricehistory.tcgcsv.NAME_COLUMN: name,
            pricehistory.tcgcsv.NUMBER_COLUMN: "",
        }

    market = pricehistory.Market(fetcher=mirror, now=clock, courtesy_delay=0)
    ok(market.product_id_for_row(card("Held Card")) == 7, "control: a card the fresh list holds resolves")
    market._fetch = down
    clock.advance_years(1)
    try:
        got = market.product_id_for_row(card("Newer Card"))
    except pricehistory.PriceHistoryError as exc:
        got = exc
    ok(
        isinstance(got, pricehistory.Unreachable),
        "a card missing from a product list that could not be refreshed is a network fault",
        type(got).__name__,
    )


def test_new_set_is_found_after_a_success():
    print("group_id() — a set released after a successful fetch is found by the same Market")
    clock = Clock()
    fetcher = CountingFetcher(_groups("Vendetta"))
    market = pricehistory.Market(fetcher=fetcher, now=clock, courtesy_delay=0)
    market.groups(1)
    fetcher.payload = _groups("Vendetta", "Steam Siege")
    clock.advance_years(1)
    got = _group_id(market, "Steam Siege")
    ok(got == 2, "the new set resolves without a restart", type(got).__name__)


def test_repeated_miss_does_not_refetch():
    print("group_id() — control: a second miss at once asks the mirror nothing more")
    clock = Clock()
    fetcher = CountingFetcher(_groups("Vendetta"))
    market = pricehistory.Market(fetcher=fetcher, now=clock, courtesy_delay=0)
    _group_id(market, "Nothing")
    asked = fetcher.calls
    got = _group_id(market, "Nothing")
    ok(
        fetcher.calls == asked and isinstance(got, pricehistory.NotResolvable),
        "no further request, and a fresh list still refuses the set",
        f"calls={fetcher.calls} before={asked} got={type(got).__name__}",
    )


def _temps_of_two_threads(owner, attribute, write):
    """The temporary names two live threads hand to `owner.attribute` while writing one path."""
    real = getattr(owner, attribute)
    seen = []
    both = threading.Barrier(2)

    def spy(source, target):
        seen.append(str(source))
        both.wait(timeout=30)
        try:
            return real(source, target)
        except FileNotFoundError:
            return None  # the other thread already moved the shared name away

    setattr(owner, attribute, spy)
    try:
        threads = [threading.Thread(target=write) for _ in range(2)]
        for thread in threads:
            thread.start()
        for thread in threads:
            thread.join()
    finally:
        setattr(owner, attribute, real)
    return seen


def test_two_threads_write_a_store_file_through_different_temporaries():
    print("files.write_atomic() — two threads writing one path never share a temporary")
    with tempfile.TemporaryDirectory() as folder:
        path = Path(folder) / "one.json"
        seen = _temps_of_two_threads(os, "replace", lambda: files.write_atomic(path, b"{}"))
    ok(len(seen) == 2 and len(set(seen)) == 2, "each thread has its own temporary", str(seen))


def test_two_threads_write_a_cache_entry_through_different_temporaries():
    print("Market._store() — two threads writing one entry never share a temporary")
    with tempfile.TemporaryDirectory() as folder:
        market = pricehistory.Market(cache_dir=Path(folder), fetcher=CountingFetcher({}), courtesy_delay=0)
        seen = _temps_of_two_threads(Path, "replace", lambda: market._store("one", {"results": []}))
    ok(len(seen) == 2 and len(set(seen)) == 2, "each thread has its own temporary", str(seen))


TESTS = [
    test_catalog_never_expires,
    test_prices_do_expire,
    test_mutation_prices_inheriting_catalog_ttl_is_wrong,
    test_stale_list_miss_is_a_network_fault,
    test_new_set_is_found_after_a_success,
    test_repeated_miss_does_not_refetch,
    test_two_threads_write_a_store_file_through_different_temporaries,
    test_two_threads_write_a_cache_entry_through_different_temporaries,
]


def main() -> int:
    for test in TESTS:
        test()
    print()
    print(f"{PASS} passed, {FAIL} failed")
    return 1 if FAIL else 0


if __name__ == "__main__":
    raise SystemExit(main())
