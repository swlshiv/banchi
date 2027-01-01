"""T7 group: the free card reader, phase 1 (`docs/specs/identify-engine-pick.md`).

Part of `harness/tests/t7_store_and_seams.py` (one verdict). `CHECKS` is this group's checks in
the order `CHECK_ORDER` runs them. Nothing here loads the model or touches the network: the
matcher's embedder and crop are replaced, and the model download runs against a local HTTP
server on 127.0.0.1.
"""

from __future__ import annotations

import errno
import hashlib
import http.server
import json
import math
import threading
import time
import urllib.error
import urllib.request
from pathlib import Path
from unittest import mock

from harness.tests import Checks
from harness.tests.t7.common import REPO_ROOT, attempt, card_photo, isolated_home, quiet, scripted_wire, cid_at
from harness.tests.t7.match_claim import offline_catalog
from identify import batch, images as identify_images, match, prompt
from pipeline import games, join, routing, tcgcsv
from store import cache as cache_mod


# ------------------------------------------------------------------------ the accept rule


class _FakeIndex:
    """The three calls `match.read` makes of an index, over vectors the case chose."""

    def __init__(self, sims, names, blocked=()):
        self.sims, self.names, self.blocked = sims, names, set(blocked)

    def meta(self, key, value=None):
        return match.MODEL_SHA256

    def set_names(self, game):
        return ["Set A"]

    def pool(self, game, set_names):
        import numpy as np

        # Row i has cosine `sims[i]` to the query e0 EXACTLY: [s, sqrt(1 - s*s), 0, 0] . e0 = s.
        rows = [[s, math.sqrt(1.0 - s * s), 0.0, 0.0] for s in self.sims]
        return match.Pool(
            vectors=np.array(rows, dtype=np.float64),
            rows=[(game, "Set A", f"p{i}", f"{i + 1:03d}") for i in range(len(rows))],
            names=list(self.names),
            printed=["100"] * len(rows),
            blocked=self.blocked,
            sets=("Set A",),
        )


def _read_one(sims, names, blocked=(), *, hint=None, promo_games=frozenset()):
    """One Riftbound card read against a pool whose cosines are `sims`, best first.

    `promo_games` is passed explicitly, so no case reads the store's own promo census."""
    import numpy as np

    real_crop, real_embed = match._crop, match.embed
    match._crop = lambda _photo, _aspect: object()
    match.embed = lambda cards, _path=None: np.array([[1.0, 0.0, 0.0, 0.0]] * len(cards))
    try:
        request = match.Request("1/1", Path("unused.jpg"), "riftbound", "riftbound_card_v1", hint)
        with mock.patch.object(match, "_stock_images", offline_catalog):
            return match.read([request], _FakeIndex(sims, names, blocked), promo_games=set(promo_games))[0]
    finally:
        match._crop, match.embed = real_crop, real_embed


def check_matcher_accept_rule(checks: Checks) -> None:
    """The accept rule: margin 0.04 and floor 0.69, one home (`match.MARGIN_MIN`, `match.FLOOR_MIN`).

    TWO DOUBLES ABOVE 0.5 DIFFER BY A MULTIPLE OF 2**-53, and 0.04 is not one, so "exactly 0.04"
    cannot be built from two cosines. The cases below use the pair whose difference is the
    nearest the arithmetic gives (0.9 - 0.86, 0.04000000000000004) and a pair 0.039 apart, so a
    margin moved either way across 0.04 changes an answer."""
    checks.note("")
    checks.note("MATCHER ACCEPT RULE — margin 0.04 at the floor, top candidates kept, look-alike guard")
    names = ["Vex, Gloomist", "Vex, Gloomist (Alternate Art)", "Other Card"]

    at_margin = _read_one([0.9, 0.86, 0.5], names)
    checks.ok(
        0.04 <= at_margin.margin < 0.0400001,
        "the 0.9 and 0.86 pair is a margin of 0.04 as the arithmetic gives it",
        f"margin {at_margin.margin!r}",
    )
    checks.ok(at_margin.accepted, "a margin of 0.04, at a floor of 0.9, is accepted", at_margin.detail)
    checks.equal(
        at_margin.payload["engine"] if at_margin.payload else None,
        cache_mod.ENGINE_MATCHER,
        "and the accepted answer names the free reader as its engine",
    )

    under = _read_one([0.9, 0.861, 0.5], names)
    checks.ok(0.0389 < under.margin < 0.0391, "the 0.9 and 0.861 pair is a margin of 0.039", f"{under.margin!r}")
    checks.ok(not under.accepted, "a margin of 0.039 is not accepted")
    checks.equal(under.code, match.UNREAD_MARGIN, "and it is left unread for the margin, by its code")

    # A NON-ACCEPTED RESULT KEEPS WHAT THE READER THOUGHT: the second look and the review screen
    # show the top pick beside the paid answer, so every unread code keeps the top candidates.
    weak = _read_one([0.68, 0.5, 0.4], names)
    for label, result, code in (
        ("margin", under, match.UNREAD_MARGIN),
        ("floor", weak, match.UNREAD_FLOOR),
    ):
        checks.equal(result.code, code, f"the {label} case is unread for its own code")
        checks.equal(
            [c["name"] for c in result.candidates],
            names,
            f"a card unread for the {label} keeps its top {match.TOP_N} candidates, best first",
        )
        checks.ok(
            result.floor is not None and result.margin is not None,
            f"and keeps the floor and the margin it was judged on ({label})",
        )

    # THE LOOK-ALIKE GUARD. The best answer shares its name with a printing that has no stock
    # photo, so the stock photo shown may be the wrong printing: never accepted, whatever the
    # margin. The control is the same read with nothing blocked.
    blocked = {match.card_name("Vex, Gloomist (Alternate Art)")}
    guarded = _read_one([0.95, 0.4, 0.3], names, blocked)
    control = _read_one([0.95, 0.4, 0.3], names)
    checks.ok(control.accepted, "control: a 0.55 margin at a 0.95 floor is accepted with nothing blocked")
    checks.ok(not guarded.accepted, "the same answer is unaccepted when a no-image printing shares its name")
    checks.equal(guarded.code, match.UNREAD_LOOKALIKE, "and the code is the look-alike guard's")
    checks.equal(
        [c["name"] for c in guarded.candidates][0],
        "Vex, Gloomist",
        "and it still keeps the top candidate for the review screen",
    )

    # THE PROMO GUARD (spec section 2). A store that holds a promo card of a game has an incomplete
    # pool for it: an unhinted card of that game is held back, a hinted one is read as before.
    unhinted = _read_one([0.95, 0.4, 0.3], names, promo_games={"riftbound"})
    checks.equal(
        (unhinted.accepted, unhinted.code),
        (False, match.UNREAD_PROMO_HELD),
        "an unhinted card of a game the store holds a promo of is not accepted, and is held for the promo guard",
    )
    checks.equal(
        [c["name"] for c in unhinted.candidates] if unhinted.candidates else [],
        [],
        "and the promo hold is a pool rule, so it carries no candidates",
    )
    hinted = _read_one([0.95, 0.4, 0.3], names, hint="Set A", promo_games={"riftbound"})
    checks.ok(hinted.accepted, "a hinted card of that game is left alone by the guard", hinted.detail)
    other = _read_one([0.95, 0.4, 0.3], names, promo_games={"pokemon"})
    checks.ok(other.accepted, "and a promo held in another game does not touch this one")
    checks.equal(
        _read_one([0.95, 0.4, 0.3], names, promo_games={match.ALL_GAMES}).code,
        match.UNREAD_PROMO_HELD,
        "a store that could not be read holds a promo in every game",
    )

    # THE SAME GUARD THROUGH THE REAL INDEX: a `no_url` row blocks its name, an `ok` row reads.
    import tempfile

    import numpy as np

    with tempfile.TemporaryDirectory() as tmp:
        with match.Index(Path(tmp) / "fingerprints.sqlite") as index:
            index.meta("model_sha256", match.MODEL_SHA256)
            index.db.execute(
                "insert into sets values(?,?,?,?,?,?,?)",
                ("riftbound", "Set A", "tcgcsv", "", 2, 0, "t"),
            )
            vec = np.array([1.0, 0.0] + [0.0] * (match.DIM - 2), np.float32)
            far = np.array([0.0, 1.0] + [0.0] * (match.DIM - 2), np.float32)
            for pid, name, status_, blob in (
                ("1", "Vex, Gloomist", match.S_OK, vec.tobytes()),
                ("2", "Other Card", match.S_OK, far.tobytes()),
                ("3", "Vex, Gloomist (Alternate Art)", match.S_NO_URL, None),
            ):
                index.db.execute(
                    "insert into vec values(?,?,?,?,?,?,?,?,?,?)",
                    ("riftbound", "Set A", pid, pid.zfill(3), name, "", status_, None, blob, "t"),
                )
            index.db.commit()
            real_crop, real_embed = match._crop, match.embed
            match._crop = lambda _photo, _aspect: object()
            match.embed = lambda cards, _path=None: np.stack([vec] * len(cards))
            try:
                request = match.Request("1/1", Path("unused.jpg"), "riftbound", "riftbound_card_v1")
                with mock.patch.object(match, "_stock_images", offline_catalog):
                    real = match.read([request], index, promo_games=set())[0]
            finally:
                match._crop, match.embed = real_crop, real_embed
        checks.equal(
            (real.accepted, real.code),
            (False, match.UNREAD_LOOKALIKE),
            "through a real index, a card whose name a no-image printing shares is left unread by the guard",
        )


# ------------------------------------------------------------------------ the download


class _ModelServer(http.server.BaseHTTPRequestHandler):
    body = b"GOOD" * 1000
    wrong_sum = b"EVIL" * 1000  # the pinned size, another content

    def do_GET(self):  # noqa: N802 (http.server's name)
        routes = {"/good": self.body, "/short": self.body[:-1], "/sum": self.wrong_sum}
        if self.path not in routes:
            self.send_error(404)
            return
        data = routes[self.path]
        self.send_response(200)
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def log_message(self, *_args):
        pass


def check_matcher_hub_correction(checks: Checks) -> None:
    """The hub correction on a real index. A stock photo that sits close to ten others (`r` 0.95)
    ranks by `cosine - HUB_BETA * r`, so the true card (0.70, no close neighbors) leads the hub
    card (0.71 raw, 0.235 corrected), though its own one close neighbor takes it to 0.675. The floor reads the chosen entry's RAW cosine; the margin is
    on corrected scores."""
    import tempfile
    from unittest import mock

    import numpy as np

    checks.note("")
    checks.note("MATCHER HUB CORRECTION — a stock photo near many others loses its lead, on a real index")
    checks.equal((match.FLOOR_MIN, match.MARGIN_MIN), (0.69, 0.04), "the owner's floor and margin")

    def vec(*head):
        out = np.zeros(match.DIM, np.float32)
        out[: len(head)] = head
        return out

    hub, target = vec(1.0), vec(0.0, 1.0)
    side = math.sqrt(1.0 - 0.95 * 0.95)
    neighbors = [vec(0.95, 0.0, *([0.0] * (1 + i)), side) for i in range(10)]
    # One close neighbor of the true card, far from the photo: it makes the true card's `r` 0.05, so its
    # corrected score (0.675) is under the floor and only a raw read accepts it.
    beside = vec(-0.8, 0.5, *([0.0] * 18), math.sqrt(0.11))
    photo = vec(0.71, 0.70, math.sqrt(1.0 - 0.71 * 0.71 - 0.70 * 0.70))
    entries = [("Hub Card", hub), ("Target Card", target)] + [(f"Near {i}", v) for i, v in enumerate(neighbors)]
    entries.append(("Beside Target", beside))
    with tempfile.TemporaryDirectory() as tmp, match.Index(Path(tmp) / "fingerprints.sqlite") as index:
        index.meta("model_sha256", match.MODEL_SHA256)
        index.db.execute("insert into sets values(?,?,?,?,?,?,?)", ("riftbound", "Set A", "tcgcsv", "", 13, 0, "t"))
        for pid, (name, v) in enumerate(entries):
            index.db.execute(
                "insert into vec values(?,?,?,?,?,?,?,?,?,?)",
                ("riftbound", "Set A", str(pid), str(pid + 1).zfill(3), name, "", match.S_OK, None, v.tobytes(), "t"),
            )
        index.db.commit()
        with mock.patch.object(match, "_crop", lambda *_a: object()), \
                mock.patch.object(match, "embed", lambda cards, _path=None: np.stack([photo] * len(cards))), \
                mock.patch.object(match, "SERVED_GAMES", ("riftbound",)):
            request = match.Request("1/1", Path("unused.jpg"), "riftbound", "riftbound_card_v1", "Set A")
            res = match.read([request], index, promo_games=set())[0]
    checks.ok(res.accepted, "the true card is accepted over the hub card that scores higher raw", f"code={res.code} {res.detail}")
    checks.ok(bool(res.payload and res.payload.get("name") == "Target Card"), "and the pick is the true card")
    checks.ok(res.floor is not None and abs(res.floor - 0.70) < 1e-4, "the floor is the chosen entry's raw cosine", f"floor {res.floor!r}")
    checks.ok(res.margin is not None and res.margin > 0.4, "the margin is on corrected scores (0.675 against 0.235)", f"margin {res.margin!r}")
    checks.equal([c["name"] for c in res.candidates][:2], ["Target Card", "Hub Card"], "candidates rank corrected, best first")


def check_hub_cache_moves_on_replace(checks: Checks) -> None:
    """`Index.hubness` is cached per game. A fingerprint replaced in place (same key, new vector)
    must move the answer: the same index instance answers what a fresh read of the file answers.
    The highest-rowid row is replaced too, because a key of count alone cannot see that change."""
    import tempfile

    import numpy as np

    checks.note("")
    checks.note("HUB CACHE — an in-place replace moves the answer on the same index instance")

    def vec(*head):
        out = np.zeros(match.DIM, np.float32)
        out[: len(head)] = head
        return out

    def put(index, pid, v):
        index.db.execute(
            "insert or replace into vec values(?,?,?,?,?,?,?,?,?,?)",
            ("riftbound", "Set A", str(pid), str(pid), f"Card {pid}", "", match.S_OK, None, v.tobytes(), "t"),
        )

    def same(a, b):
        return a.keys() == b.keys() and all(abs(a[k] - b[k]) < 1e-6 for k in a)

    with tempfile.TemporaryDirectory() as tmp:
        path = Path(tmp) / "fingerprints.sqlite"
        with match.Index(path) as index:
            put(index, 1, vec(1.0))
            put(index, 2, vec(0.9, 0.1))
            put(index, 3, vec(0.0, 1.0))
            put(index, 4, vec(0.0, 0.0, 1.0))
            index.db.commit()
            before = index.hubness("riftbound")
            put(index, 1, vec(0.0, 0.0, 0.0, 1.0))
            index.db.commit()
            after = index.hubness("riftbound")
            with match.Index(path) as fresh:
                truth = fresh.hubness("riftbound")
            checks.ok(not same(before, truth), "a replaced fingerprint changes the answer (a fresh read differs from before)")
            checks.ok(same(after, truth), "the same instance answers what a fresh read of the file answers", f"cached {after!r}\nfresh  {truth!r}")

            put(index, 4, vec(1.0, 0.2))
            index.db.commit()
            latest = index.hubness("riftbound")
            with match.Index(path) as fresh:
                truth = fresh.hubness("riftbound")
            checks.ok(not same(after, truth), "replacing the highest-rowid fingerprint changes the answer too")
            checks.ok(same(latest, truth), "and the same instance still answers what a fresh read gives", f"cached {latest!r}\nfresh  {truth!r}")


def check_model_download(checks: Checks) -> None:
    """`match.download_model` against a local server: a wrong file is thrown away, a right one kept.

    The pin is swapped for a 4,000-byte file's size and hash for the length of the check: the real
    model is 371 MB and nothing here may download it."""
    checks.note("")
    checks.note("MODEL DOWNLOAD — wrong size, wrong checksum, 404, right file (127.0.0.1 only)")
    server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), _ModelServer)
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    base = f"http://127.0.0.1:{server.server_address[1]}"
    # No proxy: a `http_proxy` in the environment must not carry a loopback request elsewhere.
    opener = urllib.request.build_opener(urllib.request.ProxyHandler({})).open
    saved = match.MODEL_BYTES, match.MODEL_SHA256
    match.MODEL_BYTES = len(_ModelServer.body)
    match.MODEL_SHA256 = hashlib.sha256(_ModelServer.body).hexdigest()
    try:
        with isolated_home() as home:
            for path, fragment, label in (
                ("/short", "wrong size or checksum", "a file of the wrong size"),
                ("/sum", "wrong size or checksum", "a file of the right size and the wrong sha256"),
                ("/missing", "answered 404", "a 404"),
            ):
                dest = Path(home) / label.replace(" ", "-") / "model.onnx"
                caught = checks.raises(
                    match.ModelDownloadError,
                    lambda dest=dest, path=path: match.download_model(dest, base + path, opener=opener),
                    f"{label} is refused with a named error",
                )
                checks.ok(
                    caught is not None and fragment in str(caught),
                    f"and the message says so plainly ({fragment!r})",
                    f"message: {caught}",
                )
                checks.ok(
                    not dest.exists() and not dest.with_name(dest.name + ".part").exists(),
                    f"{label} leaves neither a model file nor a part file",
                )
            dest = Path(home) / "right" / "model.onnx"
            got = match.download_model(dest, base + "/good", opener=opener)
            checks.equal(got, dest, "the right file is accepted and returned at its path")
            checks.equal(dest.read_bytes(), _ModelServer.body, "with its bytes intact")
            checks.ok(
                not dest.with_name(dest.name + ".part").exists() and match.model_ready(dest),
                "and no part file is left, and `model_ready` agrees",
            )
    finally:
        match.MODEL_BYTES, match.MODEL_SHA256 = saved
        server.shutdown()
        server.server_close()


_REFUSED = urllib.error.URLError(ConnectionRefusedError(errno.ECONNREFUSED, "simulated: connection refused"))


def check_model_download_retries_through_the_one_home(checks: Checks) -> None:
    """D319 (one retry home): `match.download_model` retries a failed connect or a 503.

    It used to make one request and give up, so one dropped connection cost the owner the
    Prepare press. Rule C now decides: no connection, 429, 502, 503 and 504 are retried; a plain
    500 is one request. The wire is scripted below `urlopen` (`harness/tests/t7/common.py`), so no
    socket is opened. The pin is swapped for a 4,096-byte file's size and hash for the length of
    the check, as in `check_model_download`. No `opener=` is passed: the home owns the request."""
    checks.note("")
    checks.note("MODEL DOWNLOAD — a 503 or a refused connection, then the file (scripted wire)")
    body = bytes(range(256)) * 16
    length = {"Content-Length": str(len(body))}
    saved = match.MODEL_BYTES, match.MODEL_SHA256
    match.MODEL_BYTES = len(body)
    match.MODEL_SHA256 = hashlib.sha256(body).hexdigest()
    try:
        with isolated_home() as home:
            def download(steps, name):
                dest = Path(home) / name / "model.onnx"
                with scripted_wire(*steps) as wire:
                    got, caught = attempt(
                        lambda: match.download_model(dest, f"https://models.example.test/{name}.onnx")
                    )
                return got, caught, wire, dest

            for name, first in (("after-503", 503), ("after-refused", _REFUSED)):
                got, caught, wire, dest = download([first, (200, body, length)], name)
                checks.ok(
                    got == dest and dest.exists() and dest.read_bytes() == body and len(wire.requests) == 2
                    and not dest.with_name(dest.name + ".part").exists(),
                    f"{name.replace('-', ' ')}: the file is fetched on the second request and kept whole",
                    f"got {got!r} {caught!r} after {len(wire.requests)} requests",
                )
            got, caught, wire, dest = download([500, (200, body, length)], "plain-500")
            checks.ok(
                isinstance(caught, match.ModelDownloadError) and len(wire.requests) == 1 and not dest.exists(),
                "a plain 500 is one request, refused with a named error, and leaves no file",
                f"got {got!r} {caught!r} after {len(wire.requests)} requests",
            )
    finally:
        match.MODEL_BYTES, match.MODEL_SHA256 = saved


def check_fetch_bytes_retries_through_the_one_home(checks: Checks) -> None:
    """D319 (one retry home): `match.fetch_bytes` keeps its pacing and loses its own retry loop.

    It used to retry EVERY failure up to six times, a plain 500 included, with its own pauses. Rule C
    now decides, through the one home: a 503 or a refused connection is retried, a plain 500 is one
    request, and the loop gives up after the home's three. What stays here is the global gap between
    request starts (`gate`, `clock`) and the answer for a file the CDN does not hold: 403, 404 and 410
    are `(None, "http_<code>")` at once, because the file is not there (`no_photo`).

    The wire is scripted below `urlopen`. No `opener=` or `attempts=` is passed."""
    checks.note("")
    checks.note("FETCH BYTES — rule C through the one home, the gap kept (scripted wire)")

    def read(steps, host, **kwargs):
        with scripted_wire(*steps) as wire:
            got, caught = attempt(lambda: match.fetch_bytes(f"https://{host}.example.test/a.jpg", **kwargs))
        return got, caught, wire

    got, caught, wire = read([503, b"image"], "a")
    checks.ok(
        got == (b"image", None) and len(wire.requests) == 2,
        "a 503 then an answer is read: (bytes, None) after 2 requests",
        f"got {got!r} {caught!r} after {len(wire.requests)} requests",
    )
    got, caught, wire = read([_REFUSED, _REFUSED, b"image"], "b")
    checks.ok(
        got == (b"image", None) and len(wire.requests) == 3,
        "two refused connections then an answer is read after 3 requests",
        f"got {got!r} {caught!r} after {len(wire.requests)} requests",
    )
    got, caught, wire = read([500, b"image"], "c")
    checks.ok(
        caught is None and got[0] is None and got[1] and len(wire.requests) == 1 and not wire.pauses,
        "a plain 500 is ONE request, with no pause, and a named cause: it is no longer retried",
        f"got {got!r} {caught!r} after {len(wire.requests)} requests, pauses {wire.pauses}",
    )
    got, caught, wire = read([503], "d")
    checks.ok(
        caught is None and got[0] is None and 1 < len(wire.requests) <= 3,
        "a 503 that never clears is asked 3 times at most (the home's limit, not six)",
        f"got {got!r} {caught!r} after {len(wire.requests)} requests",
    )
    for code in (403, 404, 410):
        got, caught, wire = read([code, b"image"], f"e{code}")
        checks.ok(
            got == (None, f"http_{code}") and len(wire.requests) == 1 and not wire.pauses,
            f"HTTP {code} is an answer, not a failure: (None, 'http_{code}') after 1 request",
            f"got {got!r} {caught!r} after {len(wire.requests)} requests, pauses {wire.pauses}",
        )

    gate, clock = threading.Lock(), [0.0]
    with scripted_wire(b"one", b"two") as wire, mock.patch.object(time, "time", lambda: 1000.0):
        first, caught_first = attempt(
            lambda: match.fetch_bytes("https://paced.example.test/1.jpg", gate=gate, clock=clock)
        )
        second, caught_second = attempt(
            lambda: match.fetch_bytes("https://paced.example.test/2.jpg", gate=gate, clock=clock)
        )
    checks.ok(
        first == (b"one", None) and second == (b"two", None) and len(wire.pauses) == 1 and 0 < wire.pauses[0] <= 1.0,
        "the global gap still paces request starts: the second read on the same gate and clock waits once, a gap long",
        f"got {first!r} {caught_first!r} then {second!r} {caught_second!r}, pauses {wire.pauses}",
    )


# ------------------------------------------------------------------------ cmd_identify


def _unaccepted(key, code=match.UNREAD_MARGIN):
    return match.Result(
        key, False, code=code, detail="the free reader is not sure", margin=0.031, floor=0.91,
        candidates=[{"product_id": "9", "set": "Base Set", "number": "026", "name": "Raichu", "cosine": 0.91}],
    )


def _accepted(key):
    payload = {
        "name": "Pikachu", "number": "025", "printed_total": "102", "finish": "normal",
        "confidence": "high", "engine": cache_mod.ENGINE_MATCHER,
    }
    return match.Result(key, True, payload=payload, margin=0.2, floor=0.95)


def check_identify_free_first(checks: Checks) -> None:
    """`identify --engine marqo-b` with a fake matcher and a fake batch transport.

    Four Pokemon photographs: `4/1` the free reader accepts, `4/2` to `4/4` it does not. Only the
    last three may reach the paid batch; the quote's counts are measured, or wait for the run when
    the selection is long; a press with no index is refused; the run record keeps what the free reader thought
    of each card it passed on, on a cached press and on a resumed one too."""
    from decimal import Decimal

    from cli import __main__ as cli_entry
    from cli import cmd_identify, resolve
    from identify import cost
    from store.session import Store
    from server import pipeline_routes

    checks.note("")
    checks.note("IDENTIFY, FREE FIRST — fake matcher, fake batch (nothing paid, nothing downloaded)")

    def spoken(lines, prefix):
        return next((line for line in lines if line.startswith(prefix)), "")

    def photos(directory, box, count):
        directory.mkdir()
        for index in range(1, count + 1):
            card_photo((40 * index, (90 + 30 * index + 70 * box) % 256, 200 - 50 * index)).save(
                directory / f"{box}-00{index}.jpg", "JPEG"
            )
            (directory / f"{box}-00{index}.json").write_text(
                json.dumps({"box": box, "position": index, "game": "pokemon", "set_hint": "SV09"}), "utf-8"
            )

    def newest_cards(home):
        runs = sorted(d for d in (Path(home) / "runs").iterdir() if d.is_dir())
        return json.loads((runs[-1] / "identifications.json").read_text("utf-8"))["cards"]

    with isolated_home() as home:
        caps = Path(home) / "free-caps"
        photos(caps, 4, 4)
        sent: list = []
        asked: list = []
        accepted = {"4/1"}

        def answer(custom_id, strategy):
            return batch.Outcome(
                custom_id, batch.SUCCEEDED,
                identification=prompt.parse(
                    {"name": "Raichu", "number": "026", "printed_total": "102", "finish": "normal", "confidence": "high"},
                    strategy,
                ),
            )

        def fake_run_batch(requests, log=None, on_submit=None):
            sent.extend(r.custom_id for r in requests)
            return batch.BatchRun(outcomes={r.custom_id: answer(r.custom_id, r.strategy) for r in requests})

        def fake_read(requests, index, model=None, aspect=0.716, log=lambda _m: None, promo_games=None):
            asked.append([r.key for r in requests])
            return [_accepted(r.key) if r.key in accepted else _unaccepted(r.key) for r in requests]

        real = (cmd_identify.batch.run_batch, match.read, match.status, match.preflight, match.MEASURE_MAX)
        cmd_identify.batch.run_batch = fake_run_batch
        match.read = fake_read

        def press(directory, *extra):
            lines: list = []
            argv = ["identify", str(directory), "--engine", "marqo-b", *extra]
            with quiet():
                code = cmd_identify.run(cli_entry.build_parser().parse_args(argv), lines.append)
            return code, lines

        try:
            # ------------------------------------------------ no index: every card a second look, and refused
            match.status = lambda *_a, **_k: {"ready": False}
            code, lines = press(caps, "--dry-run")
            checks.equal(code, 0, "a free dry run with no index exits 0")
            checks.equal(
                spoken(lines, "second look"),
                "second look     4 of 4 certain",
                "with no index every card is a certain second look: the pool rules cannot read any",
            )
            checks.equal(spoken(lines, "free read"), "free read       0 of 4 certain", "and the free read is certain too: nothing is read")
            checks.equal(
                pipeline_routes._parse_preflight("\n".join(lines)).get("second_look_measured"),
                False,
                "the server reads 'certain' as an unmeasured second look",
            )
            checks.ok(
                not [line for line in lines if "estimated" in line and not line.startswith("estimated cost")],
                "and no line calls that count 'estimated': it is the pool rules' floor, not an assumed share",
                "\n".join(lines),
            )
            checks.equal(asked, [], "and the estimate read no photograph")
            code, lines = press(caps)
            checks.equal(code, 1, "the press with no index is refused")
            checks.ok(
                any("not prepared" in line for line in lines),
                "and the refusal says the free reader is not prepared",
                "\n".join(lines[-4:]),
            )
            checks.equal(sent, [], "and nothing reached the paid batch")
            checks.equal(list(Path(home).glob("**/identifications.json")), [], "and no run record was written")

            # ------------------------------------------------ a long selection: counted when the run starts
            # Raised rates, so that one send and its retry differ by dollars and rounding cannot decide.
            with mock.patch.multiple(cost, INPUT_PER_MTOK=Decimal(1000), OUTPUT_PER_MTOK=Decimal(5000)):
                _code, lines = press(caps, "--dry-run")  # still no index: one send of all four cards
                one_send = float(spoken(lines, "estimated cost").split("$")[-1])
                match.status = lambda *_a, **_k: {"ready": True}
                match.MEASURE_MAX = 3
                ceilings = []
                for can_read in (4, 1, 0):
                    match.preflight = lambda requests, *_a, can_read=can_read, **_k: {
                        "cards": len(requests), "can_read": can_read, "unread": {}, "state": {"ready": True},
                    }
                    code, lines = press(caps, "--dry-run")
                    checks.equal(
                        spoken(lines, "second look"),
                        "second look     counted when the run starts",
                        f"a dry run over 4 > MEASURE_MAX cards with {can_read} readable by the pool rules states no count",
                    )
                    checks.equal(spoken(lines, "free read"), "", f"and no free read count ({can_read} readable)")
                    checks.equal(spoken(lines, "estimated cost"), "", f"and no estimated cost ({can_read} readable)")
                    most = spoken(lines, "at most")
                    figure = most.split("$")[-1].split()[0] if "$" in most else "0"
                    checks.equal(
                        most,
                        f"at most         ${figure}  if every card went to the second look",
                        f"and it says what the most is for ({can_read} readable)",
                    )
                    checks.ok(
                        one_send > 0 and float(figure) >= 2 * one_send,
                        f"and it names the most it can cost: every card a second look ({can_read} readable)",
                        f"{figure} against one send of {one_send}",
                    )
                    checks.equal(
                        pipeline_routes._parse_preflight("\n".join(lines)).get("ceiling_usd"),
                        float(figure),
                        f"the server reads that line into ceiling_usd ({can_read} readable)",
                    )
                    checks.ok(
                        not any("estimated" in line for line in lines),
                        f"and no line says 'estimated' ({can_read} readable)",
                        "\n".join(lines),
                    )
                    ceilings.append(figure)
            checks.equal(len(set(ceilings)), 1, "and the most is the same however many cards the pool rules can read")
            checks.equal(asked, [], "and a dry run past MEASURE_MAX never runs the matcher")
            checks.ok(not hasattr(match, "UNACCEPTED_SHARE"), "and the assumed share is gone from the matcher")
            match.MEASURE_MAX, match.preflight = real[4], real[3]

            # ------------------------------------------------ an index: measured, only 4/2 to 4/4 paid
            code, lines = press(caps, "--dry-run")
            checks.equal(code, 0, "a free dry run with an index exits 0")
            checks.equal(
                spoken(lines, "second look"),
                "second look     3 of 4 measured",
                "within MEASURE_MAX the count is MEASURED by a free pass over the selection",
            )
            checks.equal(spoken(lines, "free read"), "free read       1 of 4 measured", "and so is the free read")
            checks.ok(
                not [line for line in lines if "estimated" in line and not line.startswith("estimated cost")],
                "and no count line says 'estimated'",
                "\n".join(lines),
            )
            checks.equal(sent, [], "a dry run sends nothing")

            code, lines = press(caps)
            checks.equal(code, 0, "the free press with an index exits 0")
            checks.equal(
                sorted(sent),
                ["4-2f-2", "4-2f-3", "4-2f-4"],
                "ONLY THE CARDS THE FREE READER DID NOT ACCEPT reach the Haiku batch (`4/2` to `4/4`)",
            )
            cards = newest_cards(home)
            checks.equal(sorted(cards), ["4/1", "4/2", "4/3", "4/4"], "the record holds all four cards")
            checks.equal(cards["4/1"].get("second_look"), None, "the accepted card carries no second_look")
            checks.equal(cards["4/1"].get("engine"), cache_mod.ENGINE_MATCHER, "and names the free reader as its engine")
            look = cards["4/2"].get("second_look") or {}
            checks.equal(
                (look.get("code"), look.get("name"), look.get("number"), look.get("set"), look.get("floor"), look.get("margin")),
                (match.UNREAD_MARGIN, "Raichu", "026", "Base Set", 0.91, 0.031),
                "a passed-on card carries second_look: why, the top pick, and the figures",
            )
            checks.equal(cards["4/2"].get("engine"), cache_mod.ENGINE_HAIKU, "and its answer names the paid read")

            # ------------------------------------------------ the cache keeps the hold
            held = Store().read().cache.get("4/2")
            checks.equal(held.second_look, look if look else None, "the cache entry of a second-look answer carries the hold")
            sent_before = len(sent)
            code, _lines = press(caps)
            checks.equal(code, 0, "a second press over the same cards exits 0")
            checks.equal(len(sent), sent_before, "and buys nothing: every answer is cached")
            again = newest_cards(home)
            checks.equal(again["4/2"].get("cached"), True, "the second-look card was adopted from the cache")
            checks.equal(
                again["4/2"].get("second_look"),
                look,
                "AND ITS RECORD STILL CARRIES second_look: a cached hold is never lost to a later press",
            )
            checks.equal(again["4/1"].get("second_look"), None, "while the accepted card still carries none")

            pick = resolve._second_look(again["4/2"].get("second_look"))
            card = join.IdentifiedCard(
                position=join.Position(box=3, index=1), name="Dunsparce", number="120", printed_total="159",
                metadata_finish="normal", photo="captures/box3/0001.jpg", confidence="high", second_look=pick,
            )
            catalog = join.Catalog(tcgcsv.read_export(REPO_ROOT / "fixtures/sv09_export_untouched.csv"))
            joined = join.join_batch([card], catalog, router=join.default_router(review_below=routing.CONFIDENCE_NONE))
            checks.equal(
                ([q.destination.reason for q in joined.queued], list(joined.matches)),
                ([routing.READERS_DISAGREE], []),
                "and the join routes that cached card to review under review_below=none",
            )

            # ------------------------------------------------ a resume keeps the hold from the manifest
            resumed = Path(home) / "resume-caps"
            photos(resumed, 5, 2)
            accepted.clear()
            accepted.add("5/1")

            def dying_batch(requests, log=None, on_submit=None):
                if on_submit is not None:
                    on_submit("msgbatch_x")
                raise batch.BatchError("the line dropped")

            cmd_identify.batch.run_batch = dying_batch
            code, _lines = press(resumed)
            checks.equal(code, 1, "a free press whose batch dies exits 1")
            run_dir = sorted(d for d in (Path(home) / "runs").iterdir() if d.is_dir())[-1]
            manifest_file = run_dir / "manifest.json"
            manifest = json.loads(manifest_file.read_text("utf-8")) if manifest_file.exists() else {}
            rows = manifest.get("second_look") or []
            checks.equal(
                [(row.get("key"), row.get("code")) for row in rows],
                [("5/2", match.UNREAD_MARGIN)],
                "the manifest lists each second-look card as a dict with its key and its code, before the batch",
            )
            # The resumed press's matcher now accepts both cards, so only the manifest can say 5/2 was held.
            accepted.add("5/2")

            def fake_collect(ids, **_kwargs):
                # Only what the dead batch held: the free reader's own match never went to it.
                return batch.BatchRun(outcomes={"5-2f-2": answer("5-2f-2", "pokemon_card_v1")})

            real_collect = cmd_identify.batch.collect_batches
            cmd_identify.batch.collect_batches = fake_collect
            try:
                code, _lines = press(resumed, "--run-dir", str(run_dir))
            finally:
                cmd_identify.batch.collect_batches = real_collect
            checks.equal(code, 0, "a resume into that run reattaches and exits 0")
            records = json.loads((run_dir / "identifications.json").read_text("utf-8"))["cards"]
            checks.equal(
                ((records["5/1"].get("identification") or {}).get("name"), records["5/1"].get("engine")),
                ("Pikachu", cache_mod.ENGINE_MATCHER),
                "and the resume applies the free reader's own match, which no batch holds",
            )
            checks.equal(
                (records["5/2"].get("identification") or {}).get("name"), "Raichu",
                "while the card the batch holds keeps the paid answer, whatever the free reader says now",
            )
            checks.equal(
                (records["5/2"].get("second_look") or {}).get("code"),
                match.UNREAD_MARGIN,
                "THE RESUMED RECORD KEEPS second_look: the hold came from the manifest, this process never ran the matcher",
            )
            checks.equal((records["5/2"].get("second_look") or {}).get("name"), "Raichu", "with the matcher's pick")
            checks.ok("key" not in (records["5/2"].get("second_look") or {}), "and without the manifest's own key field")
        finally:
            cmd_identify.batch.run_batch, match.read, match.status, match.preflight, match.MEASURE_MAX = real


# ------------------------------------------------------------------------ the join


def check_second_look_routing(checks: Checks) -> None:
    """A second-look card is reviewed whatever the gate says, and only it carries `matcher_pick`."""
    from cli import resolve

    checks.note("")
    checks.note("SECOND LOOK ROUTING — review under review_below=none, matcher_pick on the entry")
    catalog = join.Catalog(tcgcsv.read_export(REPO_ROOT / "fixtures/sv09_export_untouched.csv"))
    pick = join.MatcherPick(code=match.UNREAD_MARGIN, name="Raichu", number="026", set="Base Set", floor=0.91, margin=0.03)

    def card(index, second_look=None, confidence="high"):
        return join.IdentifiedCard(
            position=join.Position(box=3, index=index), name="Dunsparce", number="120",
            printed_total="159", metadata_finish="normal", photo=f"captures/box3/{index:04d}.jpg",
            confidence=confidence, second_look=second_look,
        )

    router = join.default_router(review_below=routing.CONFIDENCE_NONE)
    plain = join.join_batch([card(1)], catalog, router=router)
    checks.ok(len(plain.matches) == 1 and not plain.queued, "control: a high-confidence card lists under review_below=none")

    looked = join.join_batch([card(2, pick)], catalog, router=router)
    checks.equal(list(looked.matches), [], "a card with second_look lists nothing even under review_below=none")
    checks.equal(
        [q.destination.reason for q in looked.queued],
        [routing.READERS_DISAGREE],
        "it routes to review, as readers_disagree",
    )
    if looked.queued:
        read = resolve.queue_entry(looked.queued[0]).read
        checks.equal(
            read.get("matcher_pick"),
            {"name": "Raichu", "number": "026", "set": "Base Set", "reason": match.UNREAD_MARGIN},
            "its queue entry carries matcher_pick: the top pick and why it was not accepted",
        )

    other = join.join_batch([card(3, None, confidence="low")], catalog, router=join.default_router())
    checks.ok(bool(other.queued), "control: a low-confidence card with no second_look is queued too")
    if other.queued:
        checks.ok(
            "matcher_pick" not in resolve.queue_entry(other.queued[0]).read,
            "and its queue entry has no matcher_pick key at all",
        )

    checks.equal(resolve._second_look({"code": "x", "name": "N"}), join.MatcherPick(code="x", name="N"), "a record's second_look block parses to the carrier")
    checks.equal(
        [resolve._second_look(raw) for raw in (None, {}, {"name": "N"}, "text")],
        [None] * 4,
        "an absent, empty, codeless or malformed block parses to None, never a guess",
    )


SV09_SET = "SV09: Journey Together"  # the set cell of the fixture export's Dunsparce 120/159 row
DUNSPARCE_SKU = "8608459"


def check_second_look_agreement(checks: Checks) -> None:
    """The owner's ruling: the free reader refused but named a pick, and a HIGH paid read names
    the SAME printing (set and number through `identity_binding.number_agrees`; name alone
    never counts), so the card is not held. Disagreement, or a paid read below high, still is,
    and the reason says which, never `low_confidence` over a high read."""
    import re

    from cli import requeue, resolve
    from harness.tests.t7.common import capture_payload, entry, write_export
    from server import capture_server
    from store import master
    from store.session import Store

    checks.note("")
    checks.note("SECOND LOOK AGREEMENT — agree + high resolves; every other pairing is held, for its own reason")
    catalog = join.Catalog(tcgcsv.read_export(REPO_ROOT / "fixtures/sv09_export_untouched.csv"))
    router = join.default_router()

    def pick(name="Dunsparce", number="120", set=SV09_SET):
        return join.MatcherPick(code=match.UNREAD_MARGIN, name=name, number=number, set=set, floor=0.91, margin=0.03)

    def card(index, second_look, confidence):
        return join.IdentifiedCard(
            position=join.Position(box=3, index=index), name="Dunsparce", number="120",
            printed_total="159", metadata_finish="normal", photo=f"captures/box3/{index:04d}.jpg",
            confidence=confidence, second_look=second_look,
        )

    agreed = join.join_batch([card(1, pick(), "high")], catalog, router=router)
    checks.equal(list(agreed.matches), [DUNSPARCE_SKU], "agree + high: the card lists as the card both readers named")
    checks.equal([q.destination.reason for q in agreed.queued], [], "agree + high: nothing is queued")

    unsure = join.join_batch([card(2, pick(), "medium")], catalog, router=router)
    checks.equal(len(unsure.queued), 1, "agree + medium: held for review")
    why = [q.destination.reason for q in unsure.queued]
    checks.ok(
        bool(why) and why[0] != routing.LOW_CONFIDENCE and re.search(r"disagree|unsure", why[0]) is not None,
        f"agree + medium: the reason says the paid read was unsure, got {why}",
    )

    disagreed = join.join_batch([card(3, pick("Raichu", "026", "Base Set"), "high")], catalog, router=router)
    checks.equal(len(disagreed.queued), 1, "disagree + high: held for review")
    why = [q.destination.reason for q in disagreed.queued]
    checks.ok(
        bool(why) and why[0] != routing.LOW_CONFIDENCE and "disagree" in why[0],
        f"disagree + high: the reason says the readers disagreed, never low_confidence, got {why}",
    )

    # Same name, other printing: a name never counts as agreement.
    other = join.join_batch([card(4, pick("Dunsparce", "199", SV09_SET), "high")], catalog, router=router)
    checks.equal(len(other.queued), 1, "same name, other number + high: held, name alone never agrees")

    # An OPEN entry that already meets the rule leaves on the next re-resolve, unanswered.
    with isolated_home() as home:
        for _ in range(2):
            capture_server.do_capture(capture_payload(1))
        export = write_export(home / "agree-export.csv")
        catalogs, _, _ = requeue.catalogs_from([export])
        with Store().write() as snapshot:
            for index in (1, 2):
                snapshot.inventory.record_identification(
                    master.position_key(1, index), name="Dunsparce", number="120", printed_total="159", confidence="high",
                )
                # The capture's finish claim settles the two Dunsparce condition rows, as `card()` above does.
                snapshot.inventory.cards[master.position_key(1, index)].metadata_finish = ["normal"]
            for index, said in ((1, pick()), (2, pick("Raichu", "026", "Base Set"))):
                snapshot.review.upsert(entry(
                    1, index, reason=routing.LOW_CONFIDENCE, confidence="high",
                    read={"name": "Dunsparce", "number": "120", "matcher_pick": {
                        "name": said.name, "number": said.number, "set": said.set, "reason": said.code}},
                ))
        snap = Store().read()
        plan = requeue.plan(snap.inventory, snap.review, snap.parked, catalogs)
        checks.equal([c.position for c in plan.resolved], ["1/1"], "re-resolve: the open agree + high entry leaves the queue with no answer")
        held = [c for c in plan.refreshed if c.position == "1/2"]
        checks.ok(
            len(held) == 1 and held[0].after is not None
            and held[0].after.reason != routing.LOW_CONFIDENCE and "disagree" in held[0].after.reason,
            "re-resolve: the open disagree + high entry stays, with the readers-disagreed reason",
        )

    # The free reader's top three: a paid read that names the same printing as ANY of them agrees.
    # Each block is the wire shape `cmd_identify._second_look_record` writes, parsed by `resolve._second_look`.
    wrong, right = ("Raichu", "026", "Base Set"), ("Dunsparce", "120", SV09_SET)

    def top_three(*picks):
        first = picks[0]
        return {
            "code": match.UNREAD_MARGIN, "name": first[0], "number": first[1], "set": first[2],
            "floor": 0.91, "margin": 0.03,
            "picks": [{"name": n, "number": no, "set": s, "score": 0.9} for n, no, s in picks],
        }

    def old_block(name, number, set):
        return {"code": match.UNREAD_MARGIN, "name": name, "number": number, "set": set, "floor": 0.91, "margin": 0.03}

    def judged(index, block, confidence):
        return join.join_batch([card(index, resolve._second_look(block), confidence)], catalog, router=router)

    pick_two = judged(5, top_three(wrong, right, wrong), "high")
    checks.equal(list(pick_two.matches), [DUNSPARCE_SKU], "top3: pick 2 agrees + high: the card lists")
    checks.equal([q.destination.reason for q in pick_two.queued], [], "top3: pick 2 agrees + high: nothing is queued")

    pick_three = judged(6, top_three(wrong, wrong, right), "high")
    checks.equal(list(pick_three.matches), [DUNSPARCE_SKU], "top3: pick 3 agrees + high: the card lists")
    checks.equal([q.destination.reason for q in pick_three.queued], [], "top3: pick 3 agrees + high: nothing is queued")

    pick_two_medium = judged(7, top_three(wrong, right, wrong), "medium")
    checks.equal(list(pick_two_medium.matches), [], "top3: pick 2 agrees + medium: nothing lists")
    checks.equal(
        [q.destination.reason for q in pick_two_medium.queued], [routing.SECOND_LOOK_UNSURE],
        "top3: pick 2 agrees + medium: held as second_look_unsure",
    )

    other_total = judged(8, top_three(wrong, ("Dunsparce", "120/200", SV09_SET), wrong), "high")
    checks.equal(list(other_total.matches), [], "top3: pick 2 with another printed total + high: nothing lists")
    checks.equal(
        [q.destination.reason for q in other_total.queued], [routing.READERS_DISAGREE],
        "top3: pick 2 with another printed total + high: held as readers_disagree",
    )

    old_right = judged(9, old_block(*right), "high")
    checks.equal(list(old_right.matches), [DUNSPARCE_SKU], "top3: old block with no picks, right pick + high: the card lists")

    old_wrong = judged(10, old_block(*wrong), "high")
    checks.equal(list(old_wrong.matches), [], "top3: old block with no picks, wrong pick + high: nothing lists")
    checks.equal(
        [q.destination.reason for q in old_wrong.queued], [routing.READERS_DISAGREE],
        "top3: old block with no picks, wrong pick + high: held as readers_disagree",
    )

    # The per-pick guards: a pick past the first must name the same set and the same total too.
    # Pick 1 is wrong in both cases, so only pick 2's own guard decides.
    rift = join.Catalog(tcgcsv.read_export(REPO_ROOT / "fixtures/riftbound_export_untouched.csv"))

    def riftbound_pick_two(index, set_label):
        block = top_three(wrong, ("Fortified Position", "279/298", set_label), wrong)
        return join.join_batch([join.IdentifiedCard(
            position=join.Position(box=3, index=index), name="Fortified Position (Oversized)", number="279/298",
            metadata_finish=("normal",), photo=f"captures/box3/{index:04d}.jpg", confidence="high",
            second_look=resolve._second_look(block), game="riftbound", set_hint="Origins: Proving Grounds",
        )], rift, router=router)

    short_set = riftbound_pick_two(11, "Origins")
    checks.equal(list(short_set.matches), [], "top3: pick 2 says Origins for Origins: Proving Grounds, number and total agree + high: nothing lists")
    checks.equal(
        [q.destination.reason for q in short_set.queued], [routing.READERS_DISAGREE],
        "top3: pick 2 with a short set label + high: held as readers_disagree",
    )
    full_set = riftbound_pick_two(12, "Origins: Proving Grounds")
    checks.equal(len(full_set.matches), 1, "top3: control, pick 2 with the full set label + high: the card lists")

    def sv_pick_two(index, printed_total):
        block = top_three(wrong, ("Dunsparce", "120", SV09_SET), wrong)
        return join.join_batch([join.IdentifiedCard(
            position=join.Position(box=3, index=index), name="Dunsparce", number="120",
            printed_total=printed_total, metadata_finish="normal", photo=f"captures/box3/{index:04d}.jpg",
            confidence="high", second_look=resolve._second_look(block),
        )], catalog, router=router)

    bare_number = sv_pick_two(13, None)
    checks.equal(list(bare_number.matches), [], "top3: pick 2 bare number 120 + blank card total + high: nothing lists")
    checks.equal(
        [q.destination.reason for q in bare_number.queued], [routing.READERS_DISAGREE],
        "top3: pick 2 bare number 120 + blank card total + high: held as readers_disagree",
    )
    with_total = sv_pick_two(14, "159")
    checks.equal(list(with_total.matches), [DUNSPARCE_SKU], "top3: control, pick 2 bare number 120 with total 159 + high: the card lists")


def check_disagree_candidates_hold_both(checks: Checks) -> None:
    """A `readers_disagree` entry offers BOTH printings, so one numbered press answers it: the
    free pick resolves to its catalog row(s) through the same lookup the candidates use."""
    from cli import resolve

    checks.note("")
    checks.note("READERS DISAGREE — the entry's candidates hold the paid card and the free pick")
    catalog = join.Catalog(tcgcsv.read_export(REPO_ROOT / "fixtures/sv09_export_untouched.csv"))
    router = join.default_router()

    def queued(number):
        pick = join.MatcherPick(code=match.UNREAD_MARGIN, name="Dudunsparce ex", number=number, set=SV09_SET)
        card = join.IdentifiedCard(
            position=join.Position(box=3, index=1), name="Dunsparce", number="120",
            printed_total="159", metadata_finish="normal", photo="captures/box3/0001.jpg",
            confidence="high", second_look=pick,
        )
        report = join.join_batch([card], catalog, router=router)
        return resolve.queue_entry(report.queued[0]) if report.queued else None

    found = queued("121")
    skus = [c["sku"] for c in found.candidates] if found else []
    checks.ok(DUNSPARCE_SKU in skus, f"the paid read's own row is a candidate, got {skus}")
    checks.ok("8608469" in skus, f"the free pick's row (Dudunsparce ex 121/159) is a candidate too, got {skus}")

    gone = queued("999")
    checks.ok(gone is not None and gone.reason == routing.READERS_DISAGREE, "a pick with no catalog row still holds the card as readers_disagree")
    checks.ok(
        gone is not None and [c["sku"] for c in gone.candidates].count("8608469") == 0 and gone.read.get("matcher_pick", {}).get("number") == "999",
        "and offers no invented row: the pick stays on the entry, the candidates stay the paid read's alone",
    )


# ------------------------------------------------------------------------ the cache


def check_agreement_is_the_same_printing(checks: Checks) -> None:
    """False accepts: a set that merely contains the other's name, and a blank total, are no
    agreement. The pick must name the same set and the same number the paid read resolved to."""
    checks.note("")
    checks.note("AGREEMENT IS THE SAME PRINTING — set fold, blank total")
    router = join.default_router()

    def run(catalog, pick, **card):
        read = dict(position=join.Position(box=3, index=1), photo="captures/box3/0001.jpg",
                    metadata_finish=("normal",), confidence="high", second_look=pick)
        read.update(card)
        return join.join_batch([join.IdentifiedCard(**read)], catalog, router=router)

    # 1: `Origins` is not `Origins: Proving Grounds`, though both hold 279/298.
    rift = join.Catalog(tcgcsv.read_export(REPO_ROOT / "fixtures/riftbound_export_untouched.csv"))
    pick = join.MatcherPick(code=match.UNREAD_MARGIN, name="Fortified Position", number="279/298", set="Origins")
    report = run(rift, pick, name="Fortified Position (Oversized)", number="279/298", game="riftbound",
                 set_hint="Origins: Proving Grounds")
    checks.equal(list(report.matches), [], "Origins vs Origins: Proving Grounds, same number: not an agreement, nothing lists")
    checks.equal([q.destination.reason for q in report.queued], [routing.READERS_DISAGREE], "it is held as readers_disagree")

    # 2: a blank paid total is no evidence of agreement with a different number.
    catalog = join.Catalog(tcgcsv.read_export(REPO_ROOT / "fixtures/sv09_export_untouched.csv"))
    far = join.MatcherPick(code=match.UNREAD_MARGIN, name="Dudunsparce ex", number="999", set=SV09_SET)
    blank = run(catalog, far, name="Dunsparce", number="120", printed_total=None)
    checks.equal(list(blank.matches), [], "paid 120 with no total vs free 999: not an agreement, nothing lists")
    checks.equal([q.destination.reason for q in blank.queued], [routing.READERS_DISAGREE], "it is held as readers_disagree")
    guard = run(catalog, far, name="Dunsparce", number="120", printed_total="159")
    checks.equal([q.destination.reason for q in guard.queued], [routing.READERS_DISAGREE], "guard: with the total present it is held too")

    # 3: with no total, the pick's own rows are those whose number is the pick's, never its name-mates.
    near = join.MatcherPick(code=match.UNREAD_MARGIN, name="Dudunsparce ex", number="121", set=SV09_SET)
    card = join.IdentifiedCard(
        position=join.Position(box=3, index=1), name="Dunsparce", number="120", printed_total=None,
        confidence="high", second_look=near, photo="captures/box3/0001.jpg",
    )
    numbers = sorted(r[tcgcsv.NUMBER_COLUMN] for r in join._pick_rows(catalog, card, ()))
    checks.equal(set(numbers) - {"121/159"}, set(), f"_pick_rows with no total offers only the pick's number, got {numbers}")


def check_cache_engines(checks: Checks) -> None:
    """Which engine's answer may replace which (`store/cache.py`'s header, section 7 of the spec)."""
    checks.note("")
    checks.note("CACHE ENGINES — matcher never replaces, Haiku replaces a matcher entry")
    haiku, matcher = cache_mod.ENGINE_HAIKU, cache_mod.ENGINE_MATCHER
    said = lambda name: {"name": name, "number": "1", "printed_total": "9", "finish": "normal", "confidence": "high"}  # noqa: E731

    def held(engine, name, cleared=False):
        cache = cache_mod.Cache.parse({})
        cache.put("3/1", said(name), "sha-old", "fp", engine=engine)
        if cleared:
            cache.entries["3/1"].cleared_by_human = True
        return cache

    for label, cache in (
        ("a paid answer", held(haiku, "Paid")),
        ("a matcher answer", held(matcher, "Free")),
        ("a human-cleared answer", held(haiku, "Human", cleared=True)),
    ):
        before = cache.get("3/1").identification["name"]
        returned = cache.put("3/1", said("Matcher"), "sha-new", "", engine=matcher)
        entry = cache.get("3/1")
        checks.ok(
            returned is None and entry.identification["name"] == before and entry.photo_sha256 == "sha-old",
            f"a matcher put never replaces {label}",
        )
    empty = cache_mod.Cache.parse({})
    empty.put("3/1", said("Free"), "sha", "", engine=matcher)
    checks.equal(empty.get("3/1").engine, matcher, "a matcher put on an empty slot writes it, as a matcher entry")

    over = held(matcher, "Free")
    over.put("3/1", said("Paid"), "sha-new", "fp2", engine=haiku)
    entry = over.get("3/1")
    checks.equal(
        (entry.identification["name"], entry.engine, entry.photo_sha256),
        ("Paid", haiku, "sha-new"),
        "a Haiku put replaces a matcher entry, and the entry now reads as paid",
    )
    cleared = held(haiku, "Human", cleared=True)
    cleared.put("3/1", said("Paid"), "sha-new", "fp2", engine=haiku)
    checks.equal(cleared.get("3/1").identification["name"], "Human", "a Haiku put still never replaces a cleared entry")

    free_entry = held(matcher, "Free")
    checks.equal(free_entry.reusable("3/1", "sha-old"), free_entry.get("3/1"), "a matcher entry is reusable by an ordinary paid press")
    checks.equal(free_entry.reusable("3/1", "sha-old", reread_matcher=True), None, "reread_matcher returns None for an uncleared matcher entry")
    checks.equal(free_entry.reusable("3/1", "sha-old", reread_matcher=False), free_entry.get("3/1"), "and reread_matcher off returns the entry")
    cleared_free = held(matcher, "Free", cleared=True)
    checks.equal(cleared_free.reusable("3/1", "sha-other", reread_matcher=True), cleared_free.get("3/1"), "a cleared matcher entry is returned by reread_matcher, whatever the photo says")
    paid = held(haiku, "Paid")
    checks.equal(paid.reusable("3/1", "sha-old", reread_matcher=True), paid.get("3/1"), "reread_matcher leaves a paid entry reusable")

    # THE REVIEW HOLD RIDES THE ENTRY: a second-look answer put with its pick comes back with it.
    pick = {"code": match.UNREAD_MARGIN, "name": "Raichu", "number": "026", "set": "Base Set", "floor": 0.91, "margin": 0.03}
    holder = cache_mod.Cache.parse({})
    holder.put("3/1", said("Paid"), "sha", "fp", engine=haiku, second_look=pick)
    checks.equal(holder.reusable("3/1", "sha").second_look, pick, "an entry put with second_look is reusable with it, unchanged")
    checks.equal(held(haiku, "Paid").get("3/1").second_look, None, "and an entry put without one has none")
    checks.equal(
        cache_mod.Cache.parse(holder.to_payload()).get("3/1").second_look, pick, "and the hold survives a round trip through the store payload"
    )

    old = cache_mod.Cache.parse(
        {"3/1": {"identification": said("Old"), "photo_sha256": "s", "prompt_fingerprint": "f", "at": "t"}}
    )
    checks.equal(old.get("3/1").engine, haiku, "an entry stored with no engine reads as haiku")
    checks.equal(
        (old.stale_prompt({"3/1": "other"}), held(matcher, "Free").stale_prompt({"3/1": "other"})),
        (["3/1"], []),
        "and is judged against the prompt, where a matcher entry never is",
    )


def _outcome(fn):
    """The return value of `fn`, or the exception it raised, so a crash is a value to assert on."""
    try:
        return fn()
    except Exception as caught:  # noqa: BLE001 - the case is what the exception is
        return caught


def check_cache_position_key(checks: Checks) -> None:
    """`Cache.reusable` keys on POSITION (`master.position_key`, "box/index") and checks the
    photo sha256 on top (`store/cache.py` header, D36: the photograph is the truth, not the slot).
    A reuse that the photo does not support lists the wrong card."""
    checks.note("")
    checks.note("CACHE KEY — position is the key, the photo is the check (D36)")
    haiku = cache_mod.ENGINE_HAIKU
    # A good answer carries every key the Pokemon schema requires, read from the schema itself
    # (`identify/prompt.py` `parse` checks `chosen.schema["required"]`), never a copied list.
    pokemon_required = prompt.profile("pokemon_card_v1").schema["required"]

    def said(name):
        answer = {key: "x" for key in pokemon_required}
        answer.update(name=name, number="1", printed_total="9", finish="normal", confidence="high")
        return answer

    # (a) an answer stored for a position is returned for that position and the same photo.
    cache = cache_mod.Cache.parse({})
    cache.put("3/1", said("Alpha"), "sha-A", "fp", engine=haiku)
    hit = cache.reusable("3/1", "sha-A")
    checks.ok(
        hit is not None and hit.identification["name"] == "Alpha",
        "(a) the answer stored at 3/1 is returned for 3/1 with the same photo",
    )

    # (b) the photo at that position changes: the cache misses, and the old answer is not returned.
    checks.equal(cache.reusable("3/1", "sha-B"), None, "(b) the same position with a new photo misses")
    cache.put("3/1", said("Beta"), "sha-B", "fp", engine=haiku)
    checks.equal(cache.reusable("3/1", "sha-A"), None, "(b) after the re-read, the old photo finds nothing at 3/1")
    checks.equal(
        cache.reusable("3/1", "sha-B").identification["name"], "Beta",
        "(b) and the new photo finds the new answer",
    )

    # (c) a reallocated slot or box does not return the old card's answer.
    cache = cache_mod.Cache.parse({})
    cache.put("3/1", said("Alpha"), "sha-A", "fp", engine=haiku)
    checks.equal(cache.reusable("3/1", "sha-Z"), None, "(c) a different card in a reallocated slot (same key, new photo) misses")
    checks.equal(cache.reusable("3/2", "sha-A"), None, "(c) the same photo at another slot misses: the answer does not follow the photo")
    checks.equal(cache.reusable("4/1", "sha-A"), None, "(c) a reallocated box with the same index misses")

    # (c, permanence) a cleared answer IS returned for a new photo at the same position. The key
    # is the position, and a box id or stored index is never reused (D145), so a different photo
    # there is a re-shot of the same card. Permanence is correct here, and this pins it.
    cleared = cache_mod.Cache.parse({})
    cleared.put("3/1", said("Human"), "sha-A", "fp", engine=haiku)
    cleared.entries["3/1"].cleared_by_human = True
    held = cleared.reusable("3/1", "sha-Z")
    checks.ok(
        held is not None and held.identification["name"] == "Human",
        "(c, permanence) a cleared answer is returned for a new photo at the same position (a re-shot of the same card)",
    )

    # (d) a corrupt entry is a miss, never a crash and never an answer.
    checks.equal(
        cache_mod.Cache.parse({"3/1": {"identification": said("X")}}).reusable("3/1", "sha-A"),
        None,
        "(d) a record missing required fields is a miss",
    )
    checks.equal(len(cache_mod.Cache.parse({"_meta": {"x": 1}})), 0, "(d) a `_`-prefixed key is metadata, never an entry")
    for label, record in (("null", None), ("a string", "junk"), ("a list", ["x"])):
        outcome = _outcome(lambda record=record: cache_mod.Cache.parse({"3/1": record}).reusable("3/1", "sha-A"))
        checks.ok(outcome is None, f"(d) a corrupt entry ({label}) is a miss, not a crash")
    kept = cache_mod.Cache.parse({"3/0": None, "3/1": {"identification": said("Ok"), "photo_sha256": "sha-A", "prompt_fingerprint": "f", "at": "t"}})
    checks.equal(list(kept.entries), ["3/1"], "(d) a corrupt row is skipped and the rest of the store still reads")
    not_a_mapping = _outcome(
        lambda: cache_mod.Cache.parse({"3/1": {"identification": "junk", "photo_sha256": "sha-A", "prompt_fingerprint": "f", "at": "t"}})
        .reusable("3/1", "sha-A")
    )
    checks.ok(not_a_mapping is None, "(d) an identification that is not a mapping is a miss, not an answer")

    # (d) CONSUMER LEVEL. A cached answer that the run's own parser refuses (`prompt.parse`
    # for the card's strategy) is a miss at `cli/cmd_identify.py` `run`: not counted cached,
    # re-identified, and the refusal is not swallowed. The paid read is stubbed, so no network.
    from cli import __main__ as cli_entry, cmd_identify
    from store.session import Store

    shapes = (
        ("an empty mapping", {}),
        ("a name only", {"name": "A"}),
        ("an unrelated key", {"foo": 1}),
        # One Piece's shape: every key but `printed_total`, which Pokemon's schema requires.
        ("a one_piece-shaped answer", {"name": "Luffy", "number": "1", "finish": "normal", "confidence": "high"}),
    )
    with isolated_home() as home:
        caps = Path(home) / "cache-key-caps"
        caps.mkdir()
        card_photo((30, 120, 200)).save(caps / "4-001.jpg", "JPEG")
        (caps / "4-001.json").write_text(json.dumps({"box": 4, "position": 1, "game": "pokemon"}), "utf-8")
        digest = identify_images.sha256_of(caps / "4-001.jpg")
        sent: list = []

        def fake_run_batch(requests, log=None, on_submit=None):
            outcomes = {}
            for request in requests:
                sent.append(request.custom_id)
                outcomes[request.custom_id] = batch.Outcome(
                    request.custom_id,
                    batch.SUCCEEDED,
                    identification=prompt.parse(said("Pikachu"), request.strategy),
                )
            return batch.BatchRun(outcomes=outcomes)

        def press():
            lines: list = []
            with quiet():
                code = cmd_identify.run(
                    cli_entry.build_parser().parse_args(["identify", str(caps), "--engine", "haiku"]),
                    lines.append,
                )
            return code, lines

        def spoken(lines, prefix):
            return next((line for line in lines if line.startswith(prefix)), "")

        real_run_batch = cmd_identify.batch.run_batch
        cmd_identify.batch.run_batch = fake_run_batch
        try:
            code, _ = press()
            checks.equal(code, 0, "(d) the seed press over one readable Pokemon card exits 0")
            for label, answer in shapes:
                with Store().write() as snapshot:
                    snapshot.cache.put("4/1", answer, digest, "fp", engine=haiku)
                before = len(sent)
                code, lines = press()
                checks.equal(
                    len(sent) - before, 1,
                    f"(d) {label} in the cache: the card is re-identified (one paid read), not adopted",
                )
                checks.equal(
                    spoken(lines, "cache hits"), "cache hits      0",
                    f"(d) {label} in the cache: a cached run does not count it as a cache hit",
                )
        finally:
            cmd_identify.batch.run_batch = real_run_batch

    # (d, store level, non-dict only) a record or identification that is not a mapping is a
    # miss: asserted above. Dict shapes are judged by the consumer, which is the one holding the
    # run's strategy (D63: the store cannot know a game's profile).

    # (e) the permanence rule (`store/cache.py` header): a malformed human-cleared entry is never
    # overwritten by a paid put, and the put reports the disagreement.
    cleared = cache_mod.Cache.parse(
        {"3/1": {"identification": {"name": "Human"}, "photo_sha256": "sha-A", "prompt_fingerprint": "f",
                 "at": "t", "cleared_by_human": True}}
    )
    reported = cleared.put("3/1", said("Paid"), "sha-new", "fp2", engine=haiku)
    checks.equal(cleared.get("3/1").identification, {"name": "Human"}, "(e) a malformed human-cleared entry is not overwritten by a paid put")
    checks.equal(cleared.get("3/1").photo_sha256, "sha-A", "(e) and keeps its photo digest")
    checks.ok(reported is not None, "(e) and the put reports the disagreement instead of writing")

    # (c, undo) the one path that reuses an index is undo of the newest capture (D10, `do_delete_card`).
    # The position's cache entry goes with the card, so a new capture at the released index must not
    # inherit a cleared answer that belonged to the deleted card.
    from server import capture_server
    from harness.tests.t7.common import capture_payload

    with isolated_home():
        capture_server.do_capture(capture_payload(5))
        with Store().write() as snapshot:
            snapshot.cache.entries["5/1"] = cache_mod.CacheEntry(
                identification=said("Human"), photo_sha256="sha-A", prompt_fingerprint="fp",
                at="t", cleared_by_human=True,
            )
        capture_server.do_delete_card(5, 1, cid_at(5, 1))
        checks.equal(Store().read().cache.get("5/1"), None, "(c, undo) undoing the newest capture drops its cache entry with it")
        capture_server.do_capture(capture_payload(5))
        checks.ok("5/1" in Store().read().inventory.cards, "(c, undo) the released index is reused by the next capture")
        checks.equal(
            Store().read().cache.reusable("5/1", "sha-new"), None,
            "(c, undo) a new capture at the released index does not inherit the deleted card's cleared answer",
        )


def check_refused_hit_is_claimed(checks: Checks) -> None:
    """A cached answer the run's parser refuses is a miss, and a miss is CLAIMED
    (`store/submissions.py` `claim_or_refuse`). Outcome protected: the owner never pays twice for
    one card. The second press runs INSIDE the first press's paid read, while the first press's
    claim is live, so the overlap it meets is the one a concurrent press would meet."""
    from cli import __main__ as cli_entry, cmd_identify
    from store.session import Store

    haiku = cache_mod.ENGINE_HAIKU
    pokemon_required = prompt.profile("pokemon_card_v1").schema["required"]

    def said(name):
        answer = {key: "x" for key in pokemon_required}
        answer.update(name=name, number="1", printed_total="9", finish="normal", confidence="high")
        return answer

    checks.note("")
    checks.note("REFUSED HIT IS CLAIMED — a refused cached answer is held like a miss (one paid read per card)")

    def claim_case(label, positions, refused):
        with isolated_home() as home:
            caps = Path(home) / "claim-caps"
            caps.mkdir()
            digests = {}
            for position in positions:
                # Colours far apart: flat images one step apart can encode to identical bytes, and
                # identical bytes are one photograph, which the store refuses as a second card.
                color = [(30, 120, 200), (200, 40, 40)][position - 1]
                card_photo(color).save(caps / f"4-00{position}.jpg", "JPEG")
                (caps / f"4-00{position}.json").write_text(
                    json.dumps({"box": 4, "position": position, "game": "pokemon"}), "utf-8"
                )
                digests[position] = identify_images.sha256_of(caps / f"4-00{position}.jpg")
            with Store().write() as snapshot:
                for position in refused:
                    # `{}` is a mapping the store accepts and the Pokemon parser refuses.
                    snapshot.cache.put(f"4/{position}", {}, digests[position], "fp", engine=haiku)

            def press():
                lines: list = []
                with quiet():
                    code = cmd_identify.run(
                        cli_entry.build_parser().parse_args(["identify", str(caps), "--engine", "haiku"]),
                        lines.append,
                    )
                return code, lines

            sent: list = []
            seen: dict = {"nested": False, "claimed": None}
            nested: dict = {}

            def fake_run_batch(requests, log=None, on_submit=None):
                sent.extend(request.custom_id for request in requests)
                if not seen["nested"]:
                    seen["nested"] = True
                    seen["claimed"] = sorted(key for sub in Store().read().submissions.live() for key in sub.keys)
                    nested["code"], nested["lines"] = press()
                return batch.BatchRun(outcomes={
                    request.custom_id: batch.Outcome(
                        request.custom_id, batch.SUCCEEDED,
                        identification=prompt.parse(said("Pikachu"), request.strategy),
                    )
                    for request in requests
                })

            real_run_batch = cmd_identify.batch.run_batch
            cmd_identify.batch.run_batch = fake_run_batch
            try:
                first_code, _ = press()
            finally:
                cmd_identify.batch.run_batch = real_run_batch

            every = [f"4/{p}" for p in positions]
            checks.equal(
                seen["claimed"], sorted(every),
                f"{label}: while press 1 pays, its claim holds every card it pays for, refused hit included",
            )
            checks.equal(
                nested.get("code"), 1,
                f"{label}: a second press over the same cards is refused by the claim",
            )
            checks.ok(
                "already claimed" in "\n".join(nested.get("lines", [])),
                f"{label}: and says so, naming the claim",
            )
            checks.equal(
                sorted(sent), sorted(cmd_identify._custom_id(key) for key in every),
                f"{label}: exactly one paid read per card across both presses",
            )

    claim_case("a refused hit alone", [1], [1])
    claim_case("a refused hit beside a miss", [1, 2], [1])


def check_cache_game_miss(checks: Checks) -> None:
    """Each cache entry records the game it was read under (D317, the cache keeps a cleared
    answer); a card whose game changed is a miss. Outcome protected: a saved answer for one game
    is never used for a card of another game. Riftbound and One Piece answers have the same
    shape, so the parser alone cannot tell them apart. An entry with no recorded game (every
    entry on disk before this rule) still hits when its shape fits the card's game."""
    from cli import __main__ as cli_entry, cmd_identify
    from store.session import Store

    checks.note("")
    checks.note("CACHE ENTRY RECORDS ITS GAME — a card whose game changed is a miss")

    answer = {"name": "Old", "number": "1", "finish": "normal", "confidence": "high"}

    def case(label, entry_game, cleared, expect):
        """`entry_game` None writes an entry with no `game` key. The entry goes in through
        `Cache.parse`, the one reader of a stored record, so it is the same record a stored row is."""
        with isolated_home() as home:
            caps = Path(home) / "game-caps"
            caps.mkdir()
            card_photo((30, 120, 200)).save(caps / "4-001.jpg", "JPEG")
            (caps / "4-001.json").write_text(json.dumps({"box": 4, "position": 1, "game": "one_piece"}), "utf-8")
            record = {
                "identification": dict(answer), "photo_sha256": identify_images.sha256_of(caps / "4-001.jpg"),
                "prompt_fingerprint": "fp", "at": "t", "cleared_by_human": cleared,
            }
            if entry_game is not None:
                record["game"] = entry_game
            with Store().write() as snapshot:
                snapshot.cache.entries["4/1"] = cache_mod.Cache.parse({"4/1": record}).entries["4/1"]
            sent: list = []

            def fake_run_batch(requests, log=None, on_submit=None):
                sent.extend(request.custom_id for request in requests)
                return batch.BatchRun(outcomes={
                    r.custom_id: batch.Outcome(
                        r.custom_id, batch.SUCCEEDED,
                        identification=prompt.parse({**answer, "name": "Paid"}, r.strategy),
                    )
                    for r in requests
                })

            real_run_batch = cmd_identify.batch.run_batch
            cmd_identify.batch.run_batch = fake_run_batch
            try:
                with quiet():
                    cmd_identify.run(
                        cli_entry.build_parser().parse_args(["identify", str(caps), "--engine", "haiku"]),
                        lambda _line: None,
                    )
            finally:
                cmd_identify.batch.run_batch = real_run_batch
            after = Store().read()
            held = after.cache.get("4/1")
            queued = after.review.entries.get("4/1")
            if expect == "miss":
                checks.equal(sent, [cmd_identify._custom_id("4/1")], f"{label}: the card is read (paid) once")
                checks.equal(held.identification["name"] if held else None, "Paid", f"{label}: and the old entry is not used")
            elif expect == "hit":
                checks.equal(sent, [], f"{label}: no paid read")
                checks.ok(queued is None, f"{label}: and the card is not queued")
                checks.equal(held.identification["name"] if held else None, "Old", f"{label}: the saved answer is used")
            else:
                checks.equal(sent, [], f"{label}: no paid read")
                checks.equal(queued.reason if queued else None, "cleared_answer_unreadable", f"{label}: the card goes to Review as `cleared_answer_unreadable`")
                checks.equal(held.identification["name"] if held else None, "Old", f"{label}: and the cleared entry is unchanged")

    case("an entry read under Riftbound, card now One Piece", "riftbound", False, "miss")
    case("an entry read under One Piece, card One Piece (guard)", "one_piece", False, "hit")
    case("an entry with no recorded game, shape fits (guard)", None, False, "hit")
    case("a cleared entry read under Riftbound, card now One Piece", "riftbound", True, "review")


def check_cache_game_sent(checks: Checks) -> None:
    """A reattached answer is filed under the game its batch was SENT under, not the card's game
    now (D317, the cache keeps a cleared answer). Outcome protected: an answer read under one
    game's prompt is never filed as another game's answer. A run whose manifest has no
    `sent_games` (written before the rule) falls back to the card's game and still finishes.
    The answer is also parsed under that game's prompt, the one that was paid for."""
    from cli import __main__ as cli_entry, cmd_identify
    from store.session import Store

    checks.note("")
    checks.note("REATTACH FILES THE ANSWER UNDER THE GAME ITS BATCH WAS SENT UNDER")

    def case(label, manifest_has_sent_games, expect):
        with isolated_home() as home:
            caps = Path(home) / "reattach-caps"
            caps.mkdir()
            card_photo((30, 120, 200)).save(caps / "4-001.jpg", "JPEG")
            sidecar = caps / "4-001.json"

            def claim_game(game):
                sidecar.write_text(json.dumps({"box": 4, "position": 1, "game": game}), "utf-8")

            def press(*extra):
                with quiet():
                    return cmd_identify.run(
                        cli_entry.build_parser().parse_args(["identify", str(caps), "--engine", "haiku", *extra]),
                        lambda _line: None,
                    )

            def dying_batch(requests, log=None, on_submit=None):
                if on_submit is not None:
                    on_submit("msgbatch_x")
                raise batch.BatchError("the line dropped")

            parsed_under: dict = {}

            def fake_collect(ids, strategies=None, **_kwargs):
                parsed_under.update(strategies or {})
                outcomes = {}
                for cid, strategy in (strategies or {}).items():
                    answer = {"name": "Old", "number": "1", "finish": "normal", "confidence": "high"}
                    if "printed_total" in prompt.profile(strategy).schema["required"]:
                        answer["printed_total"] = "9"
                    outcomes[cid] = batch.Outcome(cid, batch.SUCCEEDED, identification=prompt.parse(answer, strategy))
                return batch.BatchRun(outcomes=outcomes)

            claim_game("pokemon")
            real_run, real_collect = cmd_identify.batch.run_batch, cmd_identify.batch.collect_batches
            cmd_identify.batch.run_batch = dying_batch
            try:
                first = press()
                run_dir = sorted(d for d in (Path(home) / "runs").iterdir() if d.is_dir())[-1]
                if not manifest_has_sent_games:
                    manifest = json.loads((run_dir / "manifest.json").read_text("utf-8"))
                    manifest.pop("sent_games", None)
                    (run_dir / "manifest.json").write_text(json.dumps(manifest), "utf-8")
                claim_game("riftbound")  # the box's game changes between the send and the reattach
                cmd_identify.batch.collect_batches = fake_collect
                second = press("--run-dir", str(run_dir))
            finally:
                cmd_identify.batch.run_batch, cmd_identify.batch.collect_batches = real_run, real_collect
            checks.equal(first, 1, f"{label}: the first press dies with its batch in flight")
            checks.equal(second, 0, f"{label}: the reattach finishes")
            checks.equal(
                parsed_under.get(cmd_identify._custom_id("4/1")),
                games.get(expect)["prompt"],
                f"{label}: the answer is parsed under the {expect!r} prompt",
            )
            held = Store().read().cache.get("4/1")
            checks.equal(getattr(held, "game", None), expect, f"{label}: the cache entry records {expect!r}")

    case("a batch sent as Pokemon, card now Riftbound", True, "pokemon")
    case("an old manifest with no sent_games (guard)", False, "riftbound")


def check_cleared_unparsed_goes_to_review(checks: Checks) -> None:
    """A human-cleared cache answer the card's own parser cannot read is never paid for and never
    used: the card waits in review with its photo and a reason, once, and the cleared entry stays
    as it is. Outcome protected: the owner never pays again for a card a person already settled.
    A cleared answer that parses is still used, with no paid read."""
    from dataclasses import asdict

    from cli import __main__ as cli_entry, cmd_identify
    from store.session import Store

    pokemon_required = prompt.profile("pokemon_card_v1").schema["required"]

    def said(name):
        answer = {key: "x" for key in pokemon_required}
        answer.update(name=name, number="1", printed_total="9", finish="normal", confidence="high")
        return answer

    checks.note("")
    checks.note("CLEARED ANSWER THAT DOES NOT PARSE — goes to review, is never paid for, is never changed")

    def case(label, identification, parses):
        with isolated_home() as home:
            caps = Path(home) / "cleared-caps"
            caps.mkdir()
            card_photo((30, 120, 200)).save(caps / "4-001.jpg", "JPEG")
            (caps / "4-001.json").write_text(json.dumps({"box": 4, "position": 1, "game": "pokemon"}), "utf-8")
            digest = identify_images.sha256_of(caps / "4-001.jpg")
            cleared = cache_mod.CacheEntry(
                identification=identification, photo_sha256=digest, prompt_fingerprint="fp",
                at="t", cleared_by_human=True,
            )
            with Store().write() as snapshot:
                snapshot.cache.entries["4/1"] = cleared
            before = asdict(Store().read().cache.get("4/1"))

            sent: list = []

            def fake_run_batch(requests, log=None, on_submit=None):
                sent.extend(request.custom_id for request in requests)
                return batch.BatchRun(outcomes={
                    request.custom_id: batch.Outcome(
                        request.custom_id, batch.SUCCEEDED,
                        identification=prompt.parse(said("Pikachu"), request.strategy),
                    )
                    for request in requests
                })

            def press():
                with quiet():
                    return cmd_identify.run(
                        cli_entry.build_parser().parse_args(["identify", str(caps), "--engine", "haiku"]),
                        lambda _line: None,
                    )

            real_run_batch = cmd_identify.batch.run_batch
            cmd_identify.batch.run_batch = fake_run_batch
            try:
                press()
                queued = Store().read().review.entries.get("4/1")
                queued_once = asdict(queued) if queued is not None else None
                press()
            finally:
                cmd_identify.batch.run_batch = real_run_batch

            after = Store().read()
            checks.equal(sent, [], f"{label}: two presses send no paid read for the cleared card")
            checks.equal(asdict(after.cache.get("4/1")), before, f"{label}: the cleared entry is unchanged after two presses")
            if parses:
                checks.ok(queued is None, f"{label}: a cleared answer that parses is used, not queued")
                return
            checks.ok(queued is not None, f"{label}: the card is in the review queue after the first press")
            if queued is not None:
                checks.ok(bool(queued.photo), f"{label}: with its photo")
                checks.ok(bool(queued.reason), f"{label}: and a reason")
            checks.equal(
                sorted(after.review.entries), ["4/1"], f"{label}: one entry for the card after two presses"
            )
            if queued is not None:
                checks.equal(
                    asdict(after.review.entries["4/1"]), queued_once,
                    f"{label}: the second press leaves that entry as the first wrote it",
                )

    case("a cleared answer that parses as nothing", {"name": "Human"}, parses=False)
    case("a cleared answer that parses (guard)", said("Pikachu"), parses=True)


def _cleared_press(home, cards, cache, review=()):
    """One `identify --engine haiku` press over `cards` with a fake paid batch. `cards` is a list
    of (file stem, sidecar or None); `cache` maps a key to a cleared answer; `review` is a list of
    queue entries stored first. Returns (custom ids sent, console lines). The paid batch answers
    Articuno for whatever it is sent."""
    from cli import __main__ as cli_entry, cmd_identify
    from store.session import Store

    caps = Path(home) / "cleared-caps"
    caps.mkdir()
    colors = [(30, 120, 200), (200, 40, 40), (40, 200, 40)]
    for n, (stem, sidecar) in enumerate(cards):
        card_photo(colors[n]).save(caps / f"{stem}.jpg", "JPEG")
        if sidecar is not None:
            (caps / f"{stem}.json").write_text(json.dumps(sidecar), "utf-8")
    with Store().write() as snapshot:
        for key, identification in cache.items():
            snapshot.cache.entries[key] = cache_mod.CacheEntry(
                identification=identification, photo_sha256="sha-old", prompt_fingerprint="fp",
                at="t", cleared_by_human=True,
            )
        for entry in review:
            snapshot.review.upsert(entry)
    answer = {key: "x" for key in prompt.profile("pokemon_card_v1").schema["required"]}
    answer.update(name="Articuno", number="161", printed_total="159", finish="normal", confidence="high")
    sent: list = []

    def fake_run_batch(requests, log=None, on_submit=None):
        sent.extend(request.custom_id for request in requests)
        return batch.BatchRun(outcomes={
            r.custom_id: batch.Outcome(r.custom_id, batch.SUCCEEDED, identification=prompt.parse(dict(answer), r.strategy))
            for r in requests
        })

    lines: list = []
    real_run_batch = cmd_identify.batch.run_batch
    cmd_identify.batch.run_batch = fake_run_batch
    try:
        with quiet():
            cmd_identify.run(
                cli_entry.build_parser().parse_args(["identify", str(caps), "--engine", "haiku"]), lines.append
            )
    finally:
        cmd_identify.batch.run_batch = real_run_batch
    return sent, lines


def check_cleared_unparsed_no_position_not_bought(checks: Checks) -> None:
    """A cleared answer that does not parse is never paid for, positioned or not. A photograph
    with no sidecar is keyed `file:<name>`; its saved answer is just as settled. It is never
    silently lost: a join files it in Review as `no_position`, with its photograph."""
    from cli import cmd_identify, runs
    from harness.tests.t7.common import capture_payload, command, write_export
    from server import capture_server
    from store.session import Store

    checks.note("")
    checks.note("CLEARED ANSWER THAT DOES NOT PARSE, NO POSITION — never bought, never lost")
    with isolated_home() as home:
        capture_server.do_capture(capture_payload(4))
        sent, lines = _cleared_press(
            home,
            [("scan", None), ("4-001", {"box": 4, "position": 1, "game": "pokemon"})],
            {"file:scan.jpg": {"name": "Human"}},
        )
        checks.equal(
            sent, [cmd_identify._custom_id("4/1")],
            "a cleared unreadable answer on a card with no position sends no paid read (the positioned card is the only one sent)",
        )
        kept = Store().read().cache.get("file:scan.jpg")
        checks.ok(kept is not None and kept.cleared_by_human and kept.identification == {"name": "Human"},
                  "and the cleared entry is unchanged")
        run = runs.latest()
        joined = ""
        if run is not None:
            joined = command(checks, "join", str(run.directory), "--export", str(write_export(run.path("export.csv"))))
        lost = Store().read().review.entries.get("file:scan.jpg")
        checks.equal(lost.reason if lost else None, "no_position",
                     "after a join the card is in Review as `no_position`, not silently dropped")
        checks.ok(bool(lost and lost.photo), "with its photograph")
        checks.ok("scan.jpg" in "\n".join(lines) + joined, "and the console names `scan.jpg`")


def check_cleared_unparsed_held_report_and_join(checks: Checks) -> None:
    """A held card is neither failed nor identified: not in the report's failed line, not in
    `identified N/M`, not in the run's `cards`. A later join leaves its review reason alone."""
    from cli import runs
    from harness.tests.t7.common import capture_payload, command, write_export
    from server import capture_server
    from store.session import Store

    checks.note("")
    checks.note("HELD CARD IS NOT A FAILURE — report, payload, and the join that follows")
    with isolated_home() as home:
        for _ in range(2):
            capture_server.do_capture(capture_payload(4))
        sent, lines = _cleared_press(
            home,
            [("4-001", {"box": 4, "position": 1, "game": "pokemon"}),
             ("4-002", {"box": 4, "position": 2, "game": "pokemon"})],
            {"4/1": {"name": "Human"}},
        )
        text = "\n".join(lines)
        checks.equal(len(sent), 1, "fixture: the other card is paid for once")
        checks.ok("identification_failed" not in text and not any(row.lstrip().startswith("failed") for row in lines),
                  "the held card is not reported as failed", text)
        checks.ok(any(row.split() == ["identified", "1/1"] for row in lines),
                  "and `identified N/M` counts only the card that was read", text)
        run = runs.latest()
        checks.ok(run is not None and "4/1" not in run.read_identifications().get("cards", {}),
                  "and the held card is not in the run's `cards`")
        checks.equal(run and run.manifest.get("held_for_review"), 1,
                     "the run records that it queued one card unread, so no screen says every card was cached")
        if run is not None:
            command(checks, "join", str(run.directory), "--export", str(write_export(run.path("export.csv"))))
        held = Store().read().review.entries.get("4/1")
        checks.equal(held.reason if held else None, "cleared_answer_unreadable",
                     "after a join its review reason is still `cleared_answer_unreadable`")


def check_cleared_unparsed_answered_in_review(checks: Checks) -> None:
    """The owner already answered this card in Review. `Queue.upsert` refuses to re-queue it, so
    the console must not claim it was sent there (D28: an answer outlives the question)."""
    from dataclasses import asdict
    from store import queues
    from store.session import Store

    checks.note("")
    checks.note("HELD CARD ALREADY ANSWERED IN REVIEW — the console says so, the answer stands")
    answered = queues.QueueEntry(
        position="4/1", box=4, index=1, label="Box 4, card 1", photo="p.jpg", reason="no_catalog_row",
        first_seen="2026-01-01", cleared_by_human=True,
    )
    with isolated_home() as home:
        sent, lines = _cleared_press(
            home, [("4-001", {"box": 4, "position": 1, "game": "pokemon"})],
            {"4/1": {"name": "Human"}}, review=[answered],
        )
        text = "\n".join(lines)
        checks.equal(sent, [], "a card answered in Review is not paid for")
        checks.ok("sent to Review" not in text, "the console does not say it was sent to Review", text)
        checks.ok("already answered" in text, "it says the card was already answered in Review", text)
        checks.equal(asdict(Store().read().review.entries["4/1"]), asdict(answered),
                     "and the owner's entry is left as the owner left it")


# ------------------------------------------------------------------------ the model verdict, the promo census, Prepare


def check_model_ready_hashes_once(checks: Checks) -> None:
    """`match.model_ready` hashes the 372 MB file once per (path, size, mtime), and again on a change.

    `GET /pipeline/match` is polled every few seconds. The pin is swapped for a small file's, and
    the hash function is replaced by a counter that calls the real one."""
    import os
    import tempfile

    checks.note("")
    checks.note("MODEL READY — one hash per stat, a new one after a change")
    body = b"MODEL" * 100
    saved = match.MODEL_BYTES, match.MODEL_SHA256, match.sha256_of_file
    calls: list = []

    def counting(path):
        calls.append(str(path))
        return saved[2](path)

    match.MODEL_BYTES, match.MODEL_SHA256, match.sha256_of_file = len(body), hashlib.sha256(body).hexdigest(), counting
    match._verdicts.clear()
    try:
        with tempfile.TemporaryDirectory() as tmp:
            target = Path(tmp) / "m.onnx"
            target.write_bytes(body)
            checks.ok(match.model_ready(target) and match.model_ready(target), "a right file is ready, twice")
            checks.equal(len(calls), 1, "and two calls with the same stat hash once")
            stat = target.stat()
            os.utime(target, ns=(stat.st_atime_ns, stat.st_mtime_ns + 5_000_000_000))
            checks.ok(match.model_ready(target), "a changed mtime on the same bytes is still ready")
            checks.equal(len(calls), 2, "and a changed mtime hashes again")
            target.write_bytes(b"EVIL!" * 100)  # the pinned size, other content, a new mtime
            os.utime(target, ns=(stat.st_atime_ns, stat.st_mtime_ns + 9_000_000_000))
            checks.ok(not match.model_ready(target), "a file replaced in place with other bytes of the same size is not ready")
            checks.equal(len(calls), 3, "because the replacement was hashed, not trusted from the old verdict")
            target.write_bytes(body + b"x")
            checks.ok(not match.model_ready(target), "a file of another size is not ready")
            checks.equal(len(calls), 3, "and a size change is refused without a hash")
            target.write_bytes(body)
            os.utime(target, ns=(stat.st_atime_ns, stat.st_mtime_ns + 11_000_000_000))
            checks.ok(match.model_ready(target), "restored bytes are ready again")
            checks.equal(len(calls), 4, "after a fresh hash")
    finally:
        match.MODEL_BYTES, match.MODEL_SHA256, match.sha256_of_file = saved
        match._verdicts.clear()


def check_promo_census(checks: Checks) -> None:
    """`match.held_promo_games` names the games the store holds a promo card of, and ignores a sold one."""
    import sqlite3

    from server import capture_server
    from harness.tests.t7.common import capture_payload
    from store import db, files

    checks.note("")
    checks.note("PROMO CENSUS — the games a held promo card makes unsafe to read unhinted")
    with isolated_home():
        checks.equal(match.held_promo_games(), set(), "a store that does not exist holds no promo")
        for _ in range(3):
            capture_server.do_capture(capture_payload(1))
        conn = sqlite3.connect(db.path(files.inventory_dir()))

        def mark(index, set_name, game, state="captured"):
            conn.execute(
                "update cards set set_name=?, game=?, state=? where box=1 and idx=?",
                (set_name, game, state, index),
            )
            conn.commit()

        checks.equal(match.held_promo_games(), set(), "a store of cards with no set holds none")
        mark(1, "Origins Promos", "riftbound")
        checks.equal(match.held_promo_games(), {"riftbound"}, "a held promo card names its game")
        mark(2, "SV Black Star Promo", None, state="sold")
        checks.equal(match.held_promo_games(), {"riftbound"}, "a SOLD promo card is ignored")
        mark(3, "SV Black Star Promo", None)
        checks.equal(match.held_promo_games(), {"riftbound", "pokemon"}, "a held promo card with no game is a Pokemon one")
        conn.close()
    with isolated_home():
        capture_server.do_capture(capture_payload(1))
        db.path(files.inventory_dir()).write_bytes(b"this is not a database")
        checks.equal(match.held_promo_games(), {match.ALL_GAMES}, "a store that cannot be read holds a promo in every game, never none")


def check_prepare_clears_stale_part(checks: Checks) -> None:
    """Prepare removes a half file from a dead download even when the model itself is ready."""
    from cli import cmd_match

    checks.note("")
    checks.note("PREPARE — a stale .part goes, whether or not the model is ready")
    with isolated_home():
        part = match.model_path().with_name(match.MODEL_FILENAME + ".part")
        part.parent.mkdir(parents=True, exist_ok=True)
        part.write_bytes(b"half a model")
        real_ready = match.model_ready
        match.model_ready = lambda *_a, **_k: True
        try:
            said: list = []
            code = cmd_match.prepare(said.append, model_only=True)
        finally:
            match.model_ready = real_ready
        checks.equal(code, 0, "a model-only Prepare over a ready model exits 0")
        checks.ok(not part.exists(), "and the stale part file is gone")
        checks.ok(any("already here" in line for line in said), "and the model was not downloaded again")


def check_prepare_dead_child(checks: Checks) -> None:
    """A Prepare child that exited is not running, even while it is still a zombie of the server, and
    `identify.sweep.pid_alive` is the one reader of that: signal 0 first, then the `ps` state."""
    import os
    import subprocess
    import sys
    import time

    from identify import sweep
    from server import pipeline_routes
    from store import submissions

    checks.note("")
    checks.note("PREPARE DEAD CHILD — an exited child (zombie or reaped) is not running, and the screen says so")
    for reaped in (False, True):
        with isolated_home():
            child = subprocess.Popen([sys.executable, "-c", "import sys; sys.exit(2)"], stdout=subprocess.PIPE)
            try:
                # EOF on the pipe means the child is exiting. It is not reaped until `child.wait()`,
                # so it ends as a zombie. A bounded look at its state, not an open-ended wait.
                child.stdout.read()
                for _ in range(100):
                    stat = subprocess.run(["ps", "-o", "stat=", "-p", str(child.pid)], capture_output=True, text=True)
                    if stat.stdout.strip().startswith("Z"):
                        break
                    time.sleep(0.02)
                checks.ok(stat.stdout.strip().startswith("Z"), f"setup: the child is a zombie (ps says {stat.stdout.strip()!r})")
                if reaped:
                    child.wait()
                match.progress_path().parent.mkdir(parents=True, exist_ok=True)
                match.progress_path().write_text(json.dumps({
                    "state": "running", "phase": "fingerprints", "done": 15, "total": 1773,
                    "message": "Reading stock photos", "pid": child.pid, "started": 1.0, "at": 2.0,
                }))
                answer = pipeline_routes.do_pipeline_match()
            finally:
                child.wait()
            kind = "reaped" if reaped else "zombie"
            checks.equal(answer["running"], False, f"a {kind} child: GET /pipeline/match says running false")
            progress = answer["progress"] or {}
            checks.equal(progress.get("state"), "failed", f"a {kind} child: the progress state is failed")
            checks.ok(
                "Press Prepare to carry on" in progress.get("message", ""),
                f"a {kind} child: the message tells the owner to press Prepare again",
            )

    other = os.getppid()  # a running process that is not this one, so `ps` is asked

    def ps_says(stdout, code=0):
        return mock.patch.object(subprocess, "run", lambda *a, **k: subprocess.CompletedProcess(a, code, stdout, ""))

    checks.note("")
    checks.note("PID ALIVE — signal 0 first, then the `ps` state; an unreadable state reads alive")
    with ps_says(""):
        checks.equal(sweep.pid_alive(other), True, "signal 0 passed and `ps` printed nothing: alive")
    with ps_says("", code=1):
        checks.equal(sweep.pid_alive(other), True, "signal 0 passed and `ps` failed: alive")
    with mock.patch.object(subprocess, "run", side_effect=subprocess.TimeoutExpired("ps", 2)):
        checks.equal(sweep.pid_alive(other), True, "signal 0 passed and `ps` timed out: alive")
        checks.equal(sweep.pid_alive(os.getpid()), True, "this process is alive")
        checks.equal(sweep.pid_alive(0), False, "pid 0 is not a process, though signal 0 accepts it")
    with ps_says("Z\n"):
        checks.equal(sweep.pid_alive(other), False, "a zombie state is not running")
    with ps_says("S\n"):
        checks.equal(sweep.pid_alive(other), True, "a sleeping state is running")
        checks.equal(sweep.pid_alive(-1), False, "a negative pid is not a process")
        checks.equal(sweep.pid_alive(2**80), False, "a pid too large for signal 0 is not a process")
        for error in (ProcessLookupError, PermissionError):
            with mock.patch.object(os, "kill", side_effect=error):
                checks.equal(sweep.pid_alive(other), False, f"signal 0 raised {error.__name__}: not running, whatever `ps` says")
    checks.ok(not hasattr(submissions, "process_alive"), "`store.submissions` holds no second reader of a live pid")


def check_prepare_runtime_missing(checks: Checks) -> None:
    """With the model runtime not importable, Prepare refuses before it spawns, and GET says why."""
    import sys
    from http import HTTPStatus
    from unittest import mock

    from server import pipeline_routes

    checks.note("")
    checks.note("PREPARE RUNTIME MISSING — refused before any spawn, in plain words; GET carries `runtime_missing`")
    spawned: list = []
    with isolated_home(), mock.patch.dict(sys.modules, {"onnxruntime": None}), mock.patch.object(
        pipeline_routes.subprocess, "Popen", lambda *a, **k: spawned.append(a) or mock.Mock(pid=1)
    ):
        refused = None
        try:
            pipeline_routes.do_pipeline_match_prepare({"confirm": True})
        except pipeline_routes.PipelineRefusal as caught:
            refused = caught
        checks.ok(refused is not None, "Prepare is refused")
        checks.equal(getattr(refused, "code", None), "runtime_missing", "with the code runtime_missing")
        checks.equal(getattr(refused, "status", None), HTTPStatus.CONFLICT, "and status 409")
        checks.equal(spawned, [], "and nothing is spawned")
        words = str(refused or "").lower()
        checks.ok(
            bool(words) and not any(w in words for w in ("onnx", "module", "package", "python", "pip", "venv", "import")),
            "the sentence names no module, package or tool",
        )
        checks.equal(pipeline_routes.do_pipeline_match().get("runtime_missing"), True, "GET /pipeline/match: runtime_missing is true")
    with isolated_home():
        checks.equal(
            pipeline_routes.do_pipeline_match().get("runtime_missing"), False,
            "control: with the runtime importable, runtime_missing is false",
        )


def check_match_route_lane(checks: Checks) -> None:
    """`GET /pipeline/match` is a photo-lane route (a stat, one cached verdict, a count), and its siblings are not."""
    from server import capture_server

    checks.note("")
    checks.note("LANE — the free reader's state is polled, so it rides the photo lane")
    lane = capture_server.photo_lane_path
    checks.ok(lane("/pipeline/match"), "`/pipeline/match` is served by the photo lane")
    checks.ok(lane("/pipeline/match?x=1") and lane("/pipeline/match/"), "with a query or a trailing slash too")
    checks.ok(not lane("/pipeline/match/prepare"), "`/pipeline/match/prepare` is not: it spawns a download")
    checks.ok(not lane("/pipeline/preflight") and not lane("/pipeline/runs"), "and no other pipeline route is")


CHECKS = (
    check_matcher_accept_rule,
    check_matcher_hub_correction,
    check_hub_cache_moves_on_replace,
    check_model_download,
    check_model_download_retries_through_the_one_home,
    check_fetch_bytes_retries_through_the_one_home,
    check_identify_free_first,
    check_second_look_routing,
    check_second_look_agreement,
    check_disagree_candidates_hold_both,
    check_agreement_is_the_same_printing,
    check_cache_engines,
    check_cache_position_key,
    check_refused_hit_is_claimed,
    check_cache_game_miss,
    check_cache_game_sent,
    check_cleared_unparsed_goes_to_review,
    check_cleared_unparsed_no_position_not_bought,
    check_cleared_unparsed_held_report_and_join,
    check_cleared_unparsed_answered_in_review,
    check_model_ready_hashes_once,
    check_promo_census,
    check_prepare_clears_stale_part,
    check_prepare_dead_child,
    check_prepare_runtime_missing,
    check_match_route_lane,
)
