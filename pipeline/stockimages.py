"""Stock card images: `(game, set_name, number)` -> a hotlinked photo URL, or `None`.

`docs/specs/stock-images.md` is the spec — read it first. This module is a thin resolver,
never a mirror (the owner's own call): it answers with a URL on someone else's CDN and never
downloads or stores the bytes. A join miss answers `None`, never a guess (`CLAUDE.md`'s hard
rule against guessing an identification, applied here to a photo instead of a name).

TWO SOURCES, ONE PER PRODUCT LINE. Riftbound and One Piece go through `tcgcsv.com`, reusing
`pipeline/pricehistory.py:Market` for the categories/groups/products walk that module already
built and caches — a second HTTP client here would be the workaround `CLAUDE.md` says to
check for a primitive before writing. Pokemon goes through the vendored
`vendor/pokemon-tcg-data/` tree (D15) instead of `api.pokemontcg.io`, and that is a deliberate
departure from this feature's own research notes, not an oversight: the research found the
live API at 100% coverage for one set; a live check made while building this (2026-09-26)
found it answering HTTP 500/502 on every query, including the exact one the research recorded
working. The vendored snapshot carries the SAME `images.pokemontcg.io` CDN URLs, verbatim,
committed and refreshed on demand by `make catalog-refresh` — no network call, no flakiness,
and nothing to stub in a test. DEBT44 records the live API as the future path once the
vendored tree lags a new set, and why this module does not depend on it today.

SEVERAL SKUS SHARE ONE URL, ON PURPOSE (the owner's own addition, mid-build): a foil and a
normal printing of one card are the same physical product to both catalogs, so both resolve to
the same image. This module never dedupes a caller's rows over that — it only ever answers the
question it is asked, one `(game, set_name, number)` at a time.

CACHED PER GROUP OR SET, NEVER PER CARD: one fetch (tcgcsv) or one file read (Pokemon) answers
every card in it, so a screen asking about the second card of a set already open costs nothing
more.

THE TCGCSV WALK NEVER RUNS ON A REQUEST THREAD (the review, 2026-09-26, measured: a cold
`/pipeline/sets` costs ~2s, and four cold requests filled every `REQUEST_SLOTS` and made an
unrelated fifth wait 1.8s). `url_for` for Riftbound/One Piece reads `_cache` ONLY. A miss or a
stale entry schedules `_warm_one` on a background thread (`warm`, below) and answers with
whatever is cached right now — `None` on a cold key, the last-known URL on a stale one — never
blocking for the fetch. `warm` is the one scheduling primitive: `server/capture_server.py`
calls it once at server start with every `(game, set_name)` pair the store holds, and
`_tcgcsv_lookup` calls it again, inertly, on every read past the key's own TTL — the SAME
mechanism serves the start-up prime and the periodic refresh, so there is no second, polling
thread to keep in step with it. `warm` REFUSES A POKEMON PAIR BY DEFAULT, and that default
still matters: a Pokemon CARD's number reads local disk in well under a millisecond and was
never the slow one this exists for, so warming it at startup would be a real fetch for
nothing (measured, 2026-09-27 review: 5 wasted requests for 3 Pokemon sets on this
checkout's own test fixture — 1 categories, 1 groups, 3 products — against 0 with the
refusal restored). A Pokemon SEALED PRODUCT (F2, below) is a different question the
vendored tree cannot answer at all, and reaches this cache too — but only reactively,
through `_tcgcsv_name_lookup`'s own named exception, never at startup.

SEALED PRODUCT (F2, 2026-09-27): a Sales row can carry no card number at all — a booster box,
an ETB. `url_for_product` answers that question by PRODUCT NAME instead of number, off the
SAME cached tcgcsv group `url_for` already fetched (`_ImageIndex.by_name`, built in the same
walk as `by_number`), and it takes `product_line` text directly rather than a `game` key —
`games.game_for_product_line` is the one join the caller (`do_skus_photos`, which reads a
`SkuRow` and has no `game` field) needs to reach it.
"""

from __future__ import annotations

import json
import re
import threading
import time
from collections import Counter
from pathlib import Path
from typing import Dict, Iterable, List, NamedTuple, Optional, Set, Tuple

from pipeline import games as game_registry
from pipeline import join
# The one parser of TCGplayer's "<Product> [- #<Number>] - <Condition>" line title.
from pipeline.pricearchive import _split_ledger_tail
from pipeline.pricehistory import (
    CATALOG_HOST,
    Blocked,
    EXTENDED_NUMBER,
    PriceHistoryError,
    Market,
    NotResolvable,
    ProductIndex,
    Unreachable,
    extended,
)

# A SHORT TTL, NEVER `pricehistory.CATALOG_TTL_SECONDS` (which is infinite): that constant is
# right for the archive sweep's own products list, which barely moves. This resolver's whole
# reason to exist is fresh art on a screen the owner is looking at right now, so it asks
# tcgcsv again well within one sitting rather than trusting a fetch from days ago forever.
TCGCSV_TTL_SECONDS = 3600.0

# How long a pair whose fetch FAILED (the catalogue was unreachable) is left alone before
# `warm` tries it again. Short, because a failure is not an answer: it is never stored as an
# index, so it cannot hold a final "no photo" for the ttl. Not shorter than
# `pricehistory.OFFLINE_WAIT_SECONDS`, so Market's stale-list latch has lapsed by the time this does.
# The app re-asks a pending photo for about 31 s, and the retry must land inside that.
FETCH_RETRY_SECONDS = 20.0

# How long a set whose product list answered "not found" is left alone. Only a real 404: an
# outage or a dropped read says nothing about the set, and is asked again.
GONE_SET_SECONDS = 24 * 3600.0

VENDOR_ROOT = Path(__file__).resolve().parent.parent / "vendor" / "pokemon-tcg-data"

POKEMON_KEY = "pokemon"

# A STORE'S OWN `set_name` OFTEN CARRIES A COMMUNITY CODE OR A SERIES NAME THE VENDORED TREE DOES NOT
# (measured on a real-store copy, the review round: "ME01: Mega Evolution" against the
# vendored set's plain "Mega Evolution", 0 of 542 Pokemon rows resolving before this).
# `pipeline/join.py:normalize_set` is NOT touched for this — that fold drives the pricing
# join (D25) and D22's own taxonomies, and this resolver is neither. The prefix is stripped
# here, once, and only as a SECOND try after the unstripped name has already missed, so a
# name the tree holds as written is never cut. TCGplayer also writes two series with a dash
# ("SM - Cosmic Eclipse", "XY - Evolutions"), which the tree names without it.
_CODE_PREFIX = re.compile(r"^(?:[^:]+:\s*|(?:SM|XY) - )")

# A RAW ON-HAND NUMBER SOMETIMES CARRIES SPACES AROUND THE SLASH ("019 / 166"). This used to
# need a lookup-only fold ahead of `join.number_index_key`, because that function used to keep
# whitespace verbatim. The owner's ruling 2026-09-27 ("Fold in the shared key") moved the fold
# into `number_index_key` itself, which now strips ALL whitespace in the cell — a superset of
# the slash-only fold this module used to do. Call it directly.


def _title_number(rest: str) -> str:
    """The number an order line's title carries, "" for a sealed product (no "#" segment, or a bare "#")."""
    split = _split_ledger_tail(rest)
    return split[1] if split else ""


class _PokemonImages:
    """`set_name` -> `number` -> image URL, off the vendored pokemon-tcg-data tree (D15).

    NO NETWORK, EVER. `vendor/pokemon-tcg-data/sets/en.json` and `cards/en/<id>.json` are
    committed files, and both already carry the exact CDN URLs `api.pokemontcg.io` answers
    with — this class only ever reads disk. Cached by the file's own mtime, so a
    `make catalog-refresh` while the server is up is picked up on the next request rather
    than needing a restart, and nothing here needs a TTL to go stale by.
    """

    def __init__(self, root: Path = VENDOR_ROOT) -> None:
        self._root = root
        self._set_ids: Optional[Dict[str, str]] = None
        # `id -> the catalogue's own name`, loaded in the same pass as `_set_ids` — the
        # reverse of that mapping, so `display_name` answers the vendored tree's OWN
        # string rather than re-deriving one from whatever the store happened to send.
        self._names_by_id: Dict[str, str] = {}
        # `id -> printedTotal` off the same `sets/en.json` pass: the right half of the
        # collector number, which a whole-set listing (`products`) must carry.
        self._printed_by_id: Dict[str, str] = {}
        self._numbers: Dict[str, Dict[str, str]] = {}
        self._numbers_mtime: Dict[str, float] = {}
        self._products: Dict[str, Tuple[float, List["CatalogProduct"]]] = {}

    def _set_ids_by_name(self) -> Dict[str, str]:
        if self._set_ids is None:
            path = self._root / "sets" / "en.json"
            try:
                rows = json.loads(path.read_text("utf-8"))
            except (OSError, ValueError):
                rows = []
            ids: Dict[str, str] = {}
            names: Dict[str, str] = {}
            printed: Dict[str, str] = {}
            for row in rows:
                if not row.get("id") or not row.get("name"):
                    continue
                set_id = str(row["id"])
                ids[join.normalize_set(str(row["name"]))] = set_id
                names[set_id] = str(row["name"])
                if row.get("printedTotal") is not None:
                    printed[set_id] = str(row["printedTotal"])
            self._set_ids = ids
            self._names_by_id = names
            self._printed_by_id = printed
        return self._set_ids

    def _numbers_for(self, set_id: str) -> Dict[str, str]:
        path = self._root / "cards" / "en" / f"{set_id}.json"
        try:
            mtime = path.stat().st_mtime
        except OSError:
            return {}
        if self._numbers_mtime.get(set_id) != mtime:
            try:
                rows = json.loads(path.read_text("utf-8"))
            except (OSError, ValueError):
                rows = []
            index: Dict[str, str] = {}
            for row in rows:
                url = (row.get("images") or {}).get("small")
                number = row.get("number")
                if url and number:
                    index.setdefault(join.number_index_key(number), str(url))
            self._numbers[set_id] = index
            self._numbers_mtime[set_id] = mtime
        return self._numbers.get(set_id, {})

    def _set_id_for(self, set_name: str) -> Optional[str]:
        ids = self._set_ids_by_name()
        set_id = ids.get(join.normalize_set(set_name))
        if set_id is not None:
            return set_id
        stripped = _CODE_PREFIX.sub("", set_name, count=1)
        if stripped == set_name:
            return None
        return ids.get(join.normalize_set(stripped))

    def lacks(self, set_name: str) -> bool:
        """True when the set list was read and does not name this set. An unread list is False."""
        return self._set_id_for(set_name) is None and bool(self._set_ids)

    def url_for(self, set_name: str, number: str) -> Optional[str]:
        set_id = self._set_id_for(set_name)
        if set_id is None:
            return None
        index = self._numbers_for(set_id)
        url = index.get(join.number_index_key(number))
        if url is None and "/" in number:
            # A live export's `Number` cell is "161/131" (number/printed total); the vendored
            # tree's own `number` is "161". A store card carries the bare number, a SKU row
            # the total too, so a sold SKU with no photographed copy missed here.
            url = index.get(join.number_index_key(number.split("/", 1)[0]))
        return url

    def products(self, set_name: str) -> Optional[List["CatalogProduct"]]:
        """Every NUMBERED card of the set, with or without an image URL, off disk. `None` when
        the set does not resolve. The matcher's index is built from this, and a card with no
        image is listed with an empty URL rather than dropped: the look-alike guard needs the
        names of the printings that have no photo (`identify/match.py`)."""
        set_id = self._set_id_for(set_name)
        if set_id is None:
            return None
        self._set_ids_by_name()
        path = self._root / "cards" / "en" / f"{set_id}.json"
        try:
            mtime = path.stat().st_mtime
            held = self._products.get(set_id)
            if held is not None and held[0] == mtime:
                return held[1]
            rows = json.loads(path.read_text("utf-8"))
        except (OSError, ValueError):
            return None
        printed = self._printed_by_id.get(set_id, "")
        found = [
            CatalogProduct(
                product_id=str(row["id"]),
                name=str(row.get("name") or ""),
                number=str(row["number"]),
                printed_total=printed,
                url=str((row.get("images") or {}).get("small") or ""),
            )
            for row in rows
            if row.get("number") and row.get("id")
        ]
        self._products[set_id] = (mtime, found)
        return found

    def display_name(self, set_name: str) -> Optional[str]:
        """The vendored tree's OWN name for `set_name`, resolved the SAME two-try order
        `_set_id_for` already uses for the photo: the unstripped name first, and the
        community code prefix stripped only when the unstripped name has already missed.

        THIS IS WHY A BLIND STRIP IS WRONG, AND WHY THIS METHOD EXISTS (the review round,
        2026-09-27): a store's own `set_name` is sometimes a real name that HAPPENS to
        carry a colon — "Celebrations: Classic Collection" is a real Pokemon set — and a
        client that stripped `^[^:]+:\\s*` unconditionally turned it into "Classic
        Collection". Trying the unstripped name against the catalogue FIRST, exactly as
        the image join does, means a colon that is not a code prefix never gets touched;
        the stripped form is only ever consulted once the direct name has already missed.

        `None` on a join miss — the caller keeps the store's own name, never a guess."""
        set_id = self._set_id_for(set_name)
        if set_id is None:
            return None
        self._set_ids_by_name()  # ensures `_names_by_id` is loaded
        return self._names_by_id.get(set_id)


class CatalogProduct(NamedTuple):
    """One numbered card of a set, as the matcher's index needs it. `printed_total` is the
    right half of a Pokemon number ("132") and empty for the games whose `number` is the
    whole printed identifier. `url` is empty when the catalogue has no image for it."""

    product_id: str
    name: str
    number: str
    printed_total: str
    url: str
    rarity: str = ""  # the product's own `Rarity` cell; empty where the catalogue has none (Pokemon's vendored tree)
    card_type: str = ""  # the product's own `Card Type` cell ("Battlefield", "Unit"); empty where the catalogue has none


class _ImageIndex(NamedTuple):
    """One tcgcsv group's products, indexed for a photo lookup two ways.

    `by_number` is a single card's key, and holds no number that two products share: a number
    alone names neither. `products`/`urls_by_product_id` are F2's own
    addition (the owner: *"why does the sales page not pull the icons"*), for a SEALED
    product — a booster box, an ETB — which carries no card number at all.

    A NAME LOOKUP REUSES `pricehistory.ProductIndex.find` RATHER THAN A SECOND AMBIGUITY
    RULE (review round, 2026-09-27): a first build kept a `by_name: Dict[str, str]` here,
    `setdefault`, first-wins — the SAME shape `by_number` uses. That is wrong for a name:
    `ProductIndex.build`/`.find` already answer `None` when more than one product in a group
    shares a name (D35's shape, the blank-`Number` rung), and a `setdefault` copy of that
    same ambiguity silently answered the FIRST product's photo instead of refusing — D301's
    own rule, "a miss answers `None`, never a guess", broken by a second, worse copy of logic
    that already existed. `products` is built straight off the SAME payload `by_number`
    reads; `urls_by_product_id` is the only new index — a `productId`, unambiguous by
    definition, is never the thing two products can collide on, so it needs no ambiguity
    rule of its own. `_tcgcsv_name_lookup` composes the two: `products.find("", name)` for
    the id, this dict for the URL.
    """

    by_number: Dict[str, str]
    products: ProductIndex
    urls_by_product_id: Dict[int, str]


class StockImages:
    """One server process's resolver, ONE INSTANCE FOR THE PROCESS'S LIFE.

    A caller that constructs a fresh one per request gets no caching at all — `market`
    defaults to `cache_dir=None` (in-memory only), which is exactly the cache this class's
    OWN instance is for. `server/pipeline_routes.py:STOCK_IMAGES` is that one instance; a
    harness test that calls a route function directly passes no resolver at all (the
    functions default to `None` and answer every `image_url` as `None`), so no test opens a
    socket.
    """

    def __init__(
        self,
        market: Optional[Market] = None,
        pokemon: Optional[_PokemonImages] = None,
        ttl: float = TCGCSV_TTL_SECONDS,
    ) -> None:
        self._market = market if market is not None else Market(cache_dir=None)
        self._pokemon = pokemon if pokemon is not None else _PokemonImages()
        self._ttl = ttl
        # `(game, set_name) -> (fetched_at, _ImageIndex)`. Keyed on the
        # STORE's own pair rather than on `(categoryId, groupId)`: resolving those two hops
        # is itself part of the slow walk, so a cache keyed past them would still make the
        # request thread do that part synchronously. `_lock` guards this dict and `_pending`
        # together — both are read and written from request threads AND from the background
        # workers `warm` starts.
        self._cache: Dict[Tuple[str, str], Tuple[float, _ImageIndex]] = {}
        self._pending: Set[Tuple[str, str]] = set()
        # `(game, set_name) -> when its last fetch FAILED`, guarded by `_lock` with the two
        # above. A failure never writes `_cache`: a cold pair stays cold (so `group_pending`
        # stays True) and a stale pair keeps its last good index.
        self._failed_at: Dict[Tuple[str, str], float] = {}
        # `products list slug -> when it last answered 404`, read and written under `_market_lock`.
        self._gone_at: Dict[str, float] = {}
        self._lock = threading.Lock()
        # `Market` (`pipeline/pricehistory.py`) documents no thread safety of its own —
        # `_memory` and `_indexes` are plain dicts. `warm()` starts one daemon thread PER
        # `(game, set_name)` pair, all sharing this one `_market`, so two pairs warmed at
        # once could corrupt each other's read of it (a `RuntimeError` from a dict mutated
        # mid-iteration, uncaught by the `except` below because it is neither
        # `PriceHistoryError` nor `KeyError`) — found by `D301`'s own build:
        # every pair warmed at once left EVERY entry `None` forever, because a `_warm_one`
        # that raises never reaches its own `finally`-shaped cleanup and the pair stays
        # `_pending` (never retried). Background work only, never the request thread `warm`
        # itself never blocks — serializing it here costs nothing `url_for` can feel.
        self._market_lock = threading.Lock()

    def _products(self, category_id: int, group_id: int) -> Dict:
        """One set's product list, the one read both walks here make. The caller holds
        `_market_lock`.

        A SET THE CATALOGUE NO LONGER KNOWS IS LEFT ALONE FOR `GONE_SET_SECONDS` and its saved
        list is used. With none saved it raises `Unreachable`, as any failed read does, and
        asks nothing.
        """
        # SAME SLUG `pipeline/pricehistory.py:Market.products` ALREADY USES for this exact URL
        # (D301) — the archive sweep's own disk cache (`cli/cmd_pricearchive.py`) already
        # answers this on the owner's Mac, so this reads that primitive rather than warming a
        # second, private copy of it.
        slug = f"tcgcsv/{category_id}/{group_id}/products"
        gone_at = self._gone_at.get(slug)
        if gone_at is not None and time.time() - gone_at < GONE_SET_SECONDS:
            saved = self._market.saved(slug)
            if saved is None:
                raise Unreachable(f"The price service has no product list for set {group_id}.")
            return saved
        try:
            return self._market.get(
                f"{CATALOG_HOST}/tcgplayer/{category_id}/{group_id}/products", slug, self._ttl
            )
        except Unreachable as exc:
            if getattr(exc.__cause__, "status", None) != 404:
                raise
            self._gone_at[slug] = time.time()
            saved = self._market.saved(slug)
            if saved is None:
                raise
            return saved

    def _fetch_tcgcsv(self, game: str, set_name: str) -> Optional[_ImageIndex]:
        """The blocking walk: category, group, products. Called ONLY from a background
        thread (`_warm_one`) — never from `url_for`, `url_for_product`, `_tcgcsv_lookup` or
        `_tcgcsv_name_lookup`, which is the whole point of this split.

        `None` means the catalogue could not be reached (`Unreachable`, `Blocked`): no
        answer at all. An empty index is a real answer: the catalogue replied and has no
        such set (`NotResolvable`) or a payload this walk cannot read. A set missing from a
        groups list that `Market` served STALE after a failed refresh is no answer either:
        `Market.group_id` raises the failed refresh's own class for it.
        """
        try:
            with self._market_lock:
                product_line = str(game_registry.get(game)["product_line"])
                category_id = self._market.category_id(product_line)
                group_id = self._market.group_id(category_id, set_name)
                payload = self._products(category_id, group_id)
        except (Unreachable, Blocked):
            return None
        except (PriceHistoryError, KeyError):
            return _ImageIndex(
                by_number={}, products=ProductIndex(by_number={}, by_name={}), urls_by_product_id={}
            )
        results = payload.get("results") or ()
        # COUNTED OVER EVERY LISTED PRODUCT, one with no picture or no `productId` included.
        sharing = Counter(
            join.number_index_key(number)
            for number in (extended(product, EXTENDED_NUMBER) for product in results)
            if number
        )
        by_number: Dict[str, str] = {}
        urls_by_product_id: Dict[int, str] = {}
        for product in results:
            url = product.get("imageUrl")
            if not url:
                continue
            number = extended(product, EXTENDED_NUMBER)
            if number:
                # A NUMBER TWO PRODUCTS SHARE IS LEFT OUT: the first one listed would draw its
                # picture for the other printing. `url_for_card` answers it, by name.
                key = join.number_index_key(number)
                if sharing[key] == 1:
                    by_number[key] = str(url)
            try:
                product_id = int(product["productId"])
            except (KeyError, TypeError, ValueError):
                continue
            # KEYED ON `productId`, NEVER ON NAME: a `productId` is unique by definition, so
            # this dict alone can never be the thing that answers a wrong picture — the
            # ambiguity a shared NAME can raise is `products.find`'s question, not this one's.
            urls_by_product_id.setdefault(product_id, str(url))
        # SAME PAYLOAD, A SECOND WALK — `ProductIndex.build` derives its own `by_number`/
        # `by_name` from `results` again rather than being handed the loop above's output,
        # so this class's own ambiguity rule (`find`, D35's shape) is reused verbatim rather
        # than re-encoded from a dict this module built by hand.
        return _ImageIndex(
            by_number=by_number,
            products=ProductIndex.build(results),
            urls_by_product_id=urls_by_product_id,
        )

    def _warm_one(self, game: str, set_name: str) -> None:
        """One background fetch, and the only place `_cache`/`_pending` are written.

        `_pending` IS ALWAYS CLEARED, even on an exception `_fetch_tcgcsv` did not expect —
        a pair stuck `_pending` forever is a pair `warm()` never schedules again (D-demo-
        stock-images: this is what turned one race into a PERMANENT cold cache).
        """
        key = (game, set_name)
        index = None
        try:
            index = self._fetch_tcgcsv(game, set_name)
        finally:
            with self._lock:
                if index is None:
                    # A failed fetch is remembered for `FETCH_RETRY_SECONDS` and is NOT an
                    # answer: `_cache` is left as it was, the last good index included.
                    self._failed_at[key] = time.time()
                else:
                    self._cache[key] = (time.time(), index)
                    self._failed_at.pop(key, None)
                self._pending.discard(key)

    def _backing_off(self, key: Tuple[str, str]) -> bool:
        """True while `key`'s last fetch failed less than `FETCH_RETRY_SECONDS` ago.
        The caller holds `_lock`."""
        failed = self._failed_at.get(key)
        return failed is not None and (time.time() - failed) < FETCH_RETRY_SECONDS

    def warm(
        self, pairs: Iterable[Tuple[str, str]], *, allow_pokemon: bool = False
    ) -> List[threading.Thread]:
        """Schedule a background fetch for every `(game, set_name)` pair not already fresh.

        THE ONE SCHEDULING PRIMITIVE, called two ways. `server/capture_server.py:serve`
        calls it once at process start with every pair the store holds, so an operator's
        first request after a restart can already be warm. `_tcgcsv_lookup` calls it again
        on every read of a key whose entry has aged past `self._ttl` — the SAME check
        (`fresh`, below) decides both, so there is no second, polling thread's schedule to
        keep in step with this one.

        RETURNS THE THREADS IT STARTED, for a caller that wants to `.join()` them — the
        production caller (`serve`) never does, and a harness test does, which is what
        makes the warm deterministic there without a sleep.

        STILL NEVER SCHEDULES POKEMON BY DEFAULT, and this default is load-bearing rather
        than a leftover (review round, 2026-09-27, caught before merge): a Pokemon CARD's
        number reads local disk in `_PokemonImages` and never reaches this cache, so warming
        it would be a real tcgcsv fetch for a lookup `url_for` never makes.
        `server/pipeline_routes.py:warm_stock_images`'s startup pairs are every distinct
        `(game, set_name)` among IDENTIFIED CARDS — Pokemon singles included, one request per
        distinct Pokemon set the store holds, on every restart, for nothing. Measured on this
        checkout's own harness fixture (`check_stock_images_pokemon_warm_refusal`): 3
        Pokemon sets among on-hand cards, 5 real tcgcsv requests at startup with the skip
        removed (1 categories, 1 groups, 3 products), 0 with it back.

        `allow_pokemon=True` IS THE ONE NAMED EXCEPTION, and only `_tcgcsv_name_lookup` below
        passes it: a Pokemon SEALED PRODUCT (no number) has no vendored source at all and
        answers only through `url_for_product`'s tcgcsv walk (F2, `docs/decisions/
        D301-stock-images.md`'s amendment). `warm_stock_images`'s startup pairs come from
        `inventory.cards` alone (D299: sealed product is never captured, so it is never in
        that table) and never pass this flag, so a Pokemon sealed lookup is warmed only
        reactively, on the request that actually asks for one — never at startup.
        """
        started: List[threading.Thread] = []
        now = time.time()
        for game, set_name in pairs:
            if not game or not set_name or (game == POKEMON_KEY and not allow_pokemon):
                continue
            key = (game, set_name)
            with self._lock:
                entry = self._cache.get(key)
                fresh = entry is not None and (now - entry[0]) <= self._ttl
                if fresh or key in self._pending or self._backing_off(key):
                    continue
                self._pending.add(key)
            thread = threading.Thread(target=self._warm_one, args=(game, set_name), daemon=True)
            thread.start()
            started.append(thread)
        return started

    def _tcgcsv_lookup(self, game: str, set_name: str, number: str) -> Optional[str]:
        """`_cache` ONLY — never the fetch. Schedules a background refresh on a cold or
        stale key and answers with whatever is on hand right now: `None` on cold, the
        last-known index on stale (serve-stale-while-revalidate, so a set that resolved
        once does not flicker back to no photo every time its hour runs out).
        """
        with self._lock:
            entry = self._cache.get((game, set_name))
        self.warm([(game, set_name)])
        if entry is None:
            return None
        return entry[1].by_number.get(join.number_index_key(number))

    def _tcgcsv_name_lookup(self, game: str, set_name: str, product_name: str) -> Optional[str]:
        """`_tcgcsv_lookup`'s twin for a SEALED product: same cache entry, same
        cold/stale/fresh posture, `ProductIndex.find` instead of a number-keyed dict.

        `find("", product_name)` IS THE AMBIGUITY REFUSAL, REUSED RATHER THAN RETYPED
        (review round, 2026-09-27): an empty `number` sends every real card straight past
        the number rung — `join.number_index_key("")` folds to `""`, which `find` treats as
        no key to look up — onto the SAME name rung a blank-`Number` row already uses (D35's
        shape). Two products sharing a name in one group there means `len(hits) != 1`, which
        `find` answers `None` for — never a guess at the first one.
        """
        with self._lock:
            entry = self._cache.get((game, set_name))
        # `allow_pokemon=True`: THE ONE CALLER THAT MAY WARM A POKEMON PAIR — see `warm`'s
        # own docstring for why the default refuses one and why this call is the exception.
        self.warm([(game, set_name)], allow_pokemon=True)
        if entry is None:
            return None
        product_id = entry[1].products.find("", product_name)
        if product_id is None:
            return None
        return entry[1].urls_by_product_id.get(product_id)

    def url_for(self, game: str, set_name: str, number: str) -> Optional[str]:
        """The image for one card, or `None` on a join miss, a cold cache, or an
        unreachable catalogue, or a number that two products share (`url_for_card` answers that
        one by name). NEVER raises and NEVER blocks on a network call. A tcgcsv
        fetch that fails answers `None` exactly like a miss — `#/pricing` and Inventory's
        Sets view both draw fine with no photo, and a public mirror having a bad moment
        must not take either screen down with it (the same posture `_history_unreachable`
        already gives the price-history panel).
        """
        if not game or not set_name or not number:
            return None
        if game == POKEMON_KEY:
            return self._pokemon.url_for(set_name, number)
        return self._tcgcsv_lookup(game, set_name, number)

    def url_for_product(
        self, product_line: str, set_name: str, product_name: str
    ) -> Optional[str]:
        """The image for a SEALED product (F2, no card number) — a booster box, an ETB.

        `#/revenue`'s own gap, the owner's report: *"why does the sales page not pull the
        icons like you're able to do on sets and pricing?"* Sales asks `GET /skus/photos`
        with a SKU only, which carries `product_line` (a tcgcsv-style cell, `pipeline/skus.
        py`) and `set_name` — never a `game` key. `games.game_for_product_line` is the one
        reverse lookup that turns that text back into a registry key.

        POKEMON SEALED RESOLVES THROUGH TCGCSV TOO, unlike a Pokemon CARD. `url_for` sends
        `game == POKEMON_KEY` to the vendored tree, which is singles-only — there is no
        sealed row in `vendor/pokemon-tcg-data/` for a booster box to match. So this method
        never branches on `POKEMON_KEY` at all; every catalogued game, Pokemon included,
        answers through `_tcgcsv_name_lookup`.

        `None` on an unregistered product line, a join miss, a cold cache, or an
        unreachable catalogue — never a guess, and never blocks on a network call, same as
        `url_for`.
        """
        if not product_line or not set_name or not product_name:
            return None
        game = game_registry.game_for_product_line(product_line)
        if game is None:
            return None
        return self._tcgcsv_name_lookup(game, set_name, product_name)

    def group_pending(self, game: str, set_name: str) -> bool:
        """True while a catalogue group has never answered: no cache entry yet, so a
        `None` from a lookup means "ask again", not "no such image". A failed fetch stores
        nothing, so the group stays pending and is fetched again after `FETCH_RETRY_SECONDS`;
        an answer that holds no such set is a stored empty entry, a final miss. Vendored
        Pokemon cards never are pending."""
        with self._lock:
            return (game, set_name) not in self._cache

    def line_name_pending(self, line_name: str, number: Optional[str] = None) -> bool:
        """`url_for_line_name`'s twin: True when some candidate set split is still cold."""
        line, sep, rest = str(line_name or "").partition(" - ")
        game = game_registry.game_for_product_line(line) if sep else None
        number = _title_number(rest) or number
        if game is None or (number and game == POKEMON_KEY):
            return False  # a Pokemon card reads the vendored tree, which is never loading
        return any(
            self.group_pending(game, rest[:i])
            for i in range(len(rest))
            if rest[i : i + 2] == ": "
        )

    def url_for_line_name(self, line_name: str, number: Optional[str] = None) -> Optional[str]:
        """`match_line_name`'s picture alone."""
        return self.match_line_name(line_name, number)[0]

    def match_line_name(
        self, line_name: str, number: Optional[str] = None
    ) -> Tuple[Optional[str], Optional[str]]:
        """`(picture, set name)`: the image for an order line whose SKU the `skus` table does not
        hold (never captured, or delisted), from the line's own name and number. The set is the
        split that matched the picture; on a miss it is the one split the catalogue knows as a
        set, else `None`. The line is:
        "<Product Line> - <Set>: <Product> [- #<number>] [- <Condition or Unopened>]".
        The order feed sends no number field, so the title's "#" segment is read first.

        WITH A `number` IT IS A SINGLE, and the product must agree on BOTH the number and the
        name, with no fallback to either alone: "118a" never takes 118's picture.

        Every ": " is a candidate set/product split. The product must match the catalogue
        EXACTLY (a trailing " - Unopened" is the only suffix dropped, it is no variant), or
        the answer is `None`: a longer name is a different variant, never a shorter one's photo.

        THE CACHE IS READ ONLY, NEVER WARMED PER SPLIT. A cold answer schedules ONE background
        thread that fetches the candidates in turn and stops at the first set the catalogue
        knows, so a wrong split never costs a fetch of its own."""
        line, sep, rest = str(line_name or "").partition(" - ")
        game = game_registry.game_for_product_line(line) if sep else None
        if game is None:
            return None, None
        number = _title_number(rest) or number
        if number:
            url, set_name = self._url_for_line_card(game, rest, str(number))
        else:
            url, set_name = self._url_for_line_product(game, rest)
        return url, set_name or self._line_set(game, rest)

    def _line_set(self, game: str, rest: str) -> Optional[str]:
        """The one `<Set>: ` split of a line that names a set the catalogue knows, else `None`.
        Reads the vendored tree and the cache only."""
        known = []
        for i in range(len(rest)):
            if rest[i : i + 2] != ": ":
                continue
            set_name = rest[:i]
            if game == POKEMON_KEY and self._pokemon.products(set_name) is not None:
                known.append(set_name)
                continue
            with self._lock:
                entry = self._cache.get((game, set_name))
            if entry is not None and entry[1].urls_by_product_id:
                known.append(set_name)
        return known[0] if len(known) == 1 else None

    def _url_for_line_product(self, game: str, rest: str) -> Tuple[Optional[str], Optional[str]]:
        """The sealed half of `match_line_name`."""
        product_names = lambda product: (product, product.removesuffix(" - Unopened"))  # noqa: E731
        splits = [
            (rest[:i], rest[i + 2 :]) for i in range(len(rest)) if rest[i : i + 2] == ": "
        ]
        cold = []
        for set_name, product in splits:
            with self._lock:
                entry = self._cache.get((game, set_name))
            if entry is None:
                cold.append(set_name)
                continue
            for name in dict.fromkeys(product_names(product)):
                product_id = entry[1].products.find("", name)
                if product_id is not None and product_id in entry[1].urls_by_product_id:
                    return entry[1].urls_by_product_id[product_id], set_name
        if cold:
            threading.Thread(target=self._warm_until_known, args=(game, cold), daemon=True).start()
        return None, None

    def url_for_card(self, game: str, set_name: str, number: str, product_name: str) -> Optional[str]:
        """The single card that agrees on BOTH number and name, or `None`. A number alone
        names neither of two products that share it. A cold set is warmed, as `url_for` does."""
        if not game or not set_name or not number:
            return None
        self.warm([(game, set_name)])
        urls = self._card_urls(game, set_name, number, product_name)
        return urls.pop() if urls and len(urls) == 1 else None

    def _card_urls(self, game: str, set_name: str, number: str, product_name: str) -> Optional[Set[str]]:
        """The pictures of a set's products that carry this number AND this name; `None` while
        the set is cold. Reads the cache only."""
        key = join.number_index_key(number)
        name = join.name_index_key(product_name)
        if game == POKEMON_KEY:
            # The vendored tree's numbers are bare, so "161/131" is also asked as "161".
            keys = (key, join.number_index_key(number.split("/", 1)[0]))
            return {
                product.url
                for product in self._pokemon.products(set_name) or ()
                if product.url
                and join.number_index_key(product.number) in keys
                and join.name_index_key(product.name) == name
            }
        with self._lock:
            entry = self._cache.get((game, set_name))
        if entry is None:
            return None
        products = entry[1].products
        hits = set(products.by_number.get(key, ())) & set(products.by_name.get(name, ()))
        url = entry[1].urls_by_product_id.get(hits.pop()) if len(hits) == 1 else None
        return {url} if url else set()

    def _url_for_line_card(
        self, game: str, rest: str, number: str
    ) -> Tuple[Optional[str], Optional[str]]:
        """The single-card half of `match_line_name`. Splits that answer two different
        pictures are no answer."""
        found: Dict[str, str] = {}
        cold: List[str] = []
        for i in range(len(rest)):
            if rest[i : i + 2] != ": ":
                continue
            set_name = rest[:i]
            urls = self._card_urls(game, set_name, number, rest[i + 2 :].split(" - #", 1)[0])
            if urls is None:
                cold.append(set_name)
                continue
            for url in urls:
                found[url] = set_name
        if len(found) == 1:
            return next(iter(found.items()))
        if cold and not found:
            threading.Thread(target=self._warm_until_known, args=(game, cold), daemon=True).start()
        return None, None

    def _warm_until_known(self, game: str, set_names: List[str]) -> None:
        for set_name in set_names:
            with self._lock:
                if (game, set_name) in self._pending:
                    return
                if self._backing_off((game, set_name)):
                    continue
                self._pending.add((game, set_name))
            self._warm_one(game, set_name)
            with self._lock:
                entry = self._cache.get((game, set_name))
                if entry is not None and entry[1].urls_by_product_id:
                    return

    def catalog_lacks(self, game: str, set_name: str) -> bool:
        """Why `catalog_products` answered None. True when the catalogue answered and holds no such
        set, so asking again changes nothing. False when its list could not be read. BLOCKING."""
        if game == POKEMON_KEY:
            return self._pokemon.lacks(set_name)
        category_id = None
        try:
            with self._market_lock:
                category_id = self._market.category_id(str(game_registry.get(game)["product_line"]))
                self._market.group_id(category_id, set_name)
        except NotResolvable:
            # A miss on a list served stale after a failed refresh says nothing about the catalogue.
            return category_id is not None and not self._market.serving_stale(f"tcgcsv/{category_id}/groups")
        except (PriceHistoryError, KeyError):
            return False
        return False

    def catalog_products(
        self, game: str, set_name: str, group_id: Optional[int] = None
    ) -> Optional[Tuple[List[CatalogProduct], int]]:
        """`(numbered products, count of unnumbered ones)` for a whole set, or `None` when the
        set does not resolve. BLOCKING, so it is for the matcher's index build and NEVER a
        request thread (the header's rule for the tcgcsv walk).

        Pokemon answers from the vendored tree with an unnumbered count of 0 (the tree lists
        singles only). Every other game walks the same `Market` the image lookup uses, under
        the same `_market_lock`, so a build and a warm cannot corrupt each other's read."""
        if game == POKEMON_KEY:
            found = self._pokemon.products(set_name)
            return None if found is None else (found, 0)
        try:
            with self._market_lock:
                category_id = self._market.category_id(str(game_registry.get(game)["product_line"]))
                gid = group_id if group_id is not None else self._market.group_id(category_id, set_name)
                payload = self._products(category_id, gid)
        except (PriceHistoryError, KeyError):
            return None
        numbered: List[CatalogProduct] = []
        unnumbered = 0
        for product in payload.get("results") or ():
            number = extended(product, EXTENDED_NUMBER)
            if not number:
                unnumbered += 1
                continue
            numbered.append(
                CatalogProduct(
                    product_id=str(product["productId"]),
                    name=str(product.get("name") or ""),
                    number=str(number),
                    printed_total="",
                    url=str(product.get("imageUrl") or ""),
                    rarity=str(extended(product, "Rarity") or ""),
                    card_type=str(extended(product, "Card Type") or ""),
                )
            )
        return numbered, unnumbered

    def catalog_sets(self, game: str) -> List[Tuple[str, int]]:
        """`(set name, group id)` for every tcgcsv group of a game. Empty for Pokemon, whose
        sets come from the store's own cards (D170: a Pokemon run names its sets)."""
        if game == POKEMON_KEY:
            return []
        try:
            with self._market_lock:
                category_id = self._market.category_id(str(game_registry.get(game)["product_line"]))
                rows = self._market.groups(category_id)
        except (PriceHistoryError, KeyError):
            return []
        return [(str(row["name"]), int(row["groupId"])) for row in rows.values()]

    def catalog_published(self, game: str) -> Dict[str, str]:
        """`{set name: publishedOn}` for every tcgcsv group of a game that dates its release
        (an ISO timestamp). Empty for Pokemon, and where the mirror cannot answer."""
        if game == POKEMON_KEY:
            return {}
        try:
            with self._market_lock:
                category_id = self._market.category_id(str(game_registry.get(game)["product_line"]))
                rows = self._market.groups(category_id)
        except (PriceHistoryError, KeyError):
            return {}
        return {str(row["name"]): str(row["publishedOn"]) for row in rows.values() if row.get("publishedOn")}

    def display_name(self, game: str, set_name: str) -> Optional[str]:
        """The catalogue's own clean name for a set, when this resolver can name one.

        POKEMON ONLY: the community code-prefix convention this exists to strip
        ("ME01: Mega Evolution") was measured on Pokemon rows alone; Riftbound and One
        Piece set names already arrive clean, so there is nothing here for them to
        resolve — the same asymmetry `url_for` already has between `_pokemon.url_for`
        and `_tcgcsv_lookup`. `None` on a join miss or an unnamed game, never a guess —
        the caller (`do_pipeline_sets`) keeps the store's own `set_name` in that case."""
        if not game or not set_name or game != POKEMON_KEY:
            return None
        return self._pokemon.display_name(set_name)
