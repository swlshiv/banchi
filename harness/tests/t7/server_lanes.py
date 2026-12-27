"""T7 group: request slots, photo lane, lock-free lane, slow line, connection close.

Part of `harness/tests/t7_store_and_seams.py` (one verdict). `CHECKS` is this group's checks in
the order `CHECK_ORDER` runs them.
"""

from __future__ import annotations

import base64
import contextlib
import io
import re
import select
import socket
import threading
import time

from contextlib import redirect_stderr
from http import HTTPStatus
from harness.tests import Checks
from server import capture_server
from store import files
from store.session import Store
from scripts import serve
from harness.tests.t7.common import (
    QuietHandler,
    _spawn_server,
    capture_payload,
    cid_at,
    error_code,
    error_message,
    isolated_home,
    request,
)


@contextlib.contextmanager
def _counting_walks(calls: list):
    """Records the box of every walk of a box's records, by either reader: `walk_rows_in` (the columns `_Places._walk`
    reads) and `records_in` (a `Card` per record). Counting both keeps the rule about the walk, not about which reader
    the walk calls today."""
    from store import master

    saved = {name: getattr(master.Inventory, name) for name in ("walk_rows_in", "records_in")}

    def counted(name):
        def walk(self, box):
            calls.append(int(box))
            return saved[name](self, box)

        return walk

    for name in saved:
        setattr(master.Inventory, name, counted(name))
    try:
        yield
    finally:
        for name, real in saved.items():
            setattr(master.Inventory, name, real)


def _ask(port: int, method: str, path: str, timeout: float, payload=None):
    """One request with its own client deadline. `(status, body)`, or `(None, b"")` when no answer came in time."""
    import http.client
    import json

    headers = {"Connection": "close"}
    data = None
    if payload is not None:
        data = json.dumps(payload).encode("utf-8")
        headers["Content-Type"] = "application/json"
        headers["Origin"] = capture_server.DEFAULT_ALLOWED_ORIGINS[0]
    conn = http.client.HTTPConnection("127.0.0.1", port, timeout=timeout)
    try:
        conn.request(method, path, body=data, headers=headers)
        answer = conn.getresponse()
        return int(answer.status), answer.read()
    except (OSError, http.client.HTTPException):
        return None, b""
    finally:
        conn.close()


def _until(condition, seconds: float = 5.0) -> bool:
    """Poll `condition` until it holds or `seconds` pass. Returns what it last said."""
    deadline = time.monotonic() + seconds
    while not condition():
        if time.monotonic() > deadline:
            return False
        time.sleep(0.01)
    return True


def _stalled(port: int, count: int, sent: bytes) -> list:
    """`count` raw sockets that send `sent` and then nothing more."""
    held = []
    for _ in range(count):
        sock = socket.create_connection(("127.0.0.1", port), timeout=10)
        if sent:
            sock.sendall(sent)
        held.append(sock)
    return held


class _CountingPool:
    """A server pool that counts what is handed to it, so a case knows a connection was routed."""

    def __init__(self, real) -> None:
        self.real, self.submitted = real, 0

    def submit(self, *args, **kwargs):
        future = self.real.submit(*args, **kwargs)
        self.submitted += 1
        return future

    def shutdown(self, *args, **kwargs):
        return self.real.shutdown(*args, **kwargs)


@contextlib.contextmanager
def _clock_that_can_jump(sleep_moves_it: bool = False):
    """The server's and the store lock's clock, which a case moves forward by writing `offset[0]`.

    Time spent in line is then a number the case sets, not a wait it sits through. With `sleep_moves_it`,
    a `sleep` moves the clock and does not wait, so a whole lock timeout passes at once."""
    offset = [0.0]

    class Clock:
        def __getattr__(self, name):
            return getattr(time, name)

        def monotonic(self):
            return time.monotonic() + offset[0]

        def perf_counter(self):
            return time.perf_counter() + offset[0]

        def sleep(self, seconds):
            if sleep_moves_it:
                offset[0] += seconds
            else:
                time.sleep(seconds)

    saved = capture_server.time, files.time
    capture_server.time = files.time = Clock()
    try:
        yield offset
    finally:
        capture_server.time, files.time = saved


def check_sitting_read_walks_each_box_once(checks: Checks) -> None:
    """`GET /capture/sitting` re-hydrated the whole box once PER CARD (72 s on a 490-card
    sitting in a 1,100-card box). One read walks a box once, and the rows are the
    ones a per-card `_card_summary` gives, which is the oracle.

    THE COUNT MUST BE ABLE TO SEE THE WALK. `_Places._walk` reads columns (`walk_rows_in`), so a counter on
    `records_in` alone reads 0 for any walk and passes a per-card one. The read is held at exactly one walk
    of box 1, and the same read with `_walk` made to forget its cache must count more: a meter that sees
    nothing fails the first, a meter blind to the walk fails the second."""
    checks.note("")
    checks.note("SITTING READ: ONE BOX WALK PER BOX, NOT PER CARD")
    from datetime import datetime, timedelta, timezone

    from harness.tests.t7.common import fake_cid

    with isolated_home():
        stale = (datetime.now(timezone.utc) - timedelta(hours=3)).isoformat()
        with Store().write() as snapshot:
            inv = snapshot.inventory
            for n in range(1100):
                card, _ = inv.allocate_capture(1, cid=fake_cid(f"sit-{n}"))
                if n < 600:
                    card.captured_at = stale
        calls: list = []
        with _counting_walks(calls):
            started = time.monotonic()
            body = capture_server.do_capture_sitting()
            elapsed = time.monotonic() - started
        checks.equal(len(body["cards"]), 500, "the open sitting is the 500 fresh cards")
        checks.equal(
            calls.count(1),
            1,
            "box 1 is walked once for the whole read, not once per card",
        )
        inventory = Store().read().inventory
        wants = [
            capture_server._card_summary(  # noqa: SLF001 — the per-card oracle
                inventory, inventory.cards[row["key"]], created=False
            )
            for row in body["cards"]
        ]
        checks.equal(
            [{k: row[k] for k in want} for row, want in zip(body["cards"], wants)],
            wants,
            "every row's places are the per-card summary's, unchanged",
        )
        checks.ok(elapsed < 10, f"and the read is not minutes: {elapsed:.1f}s")

        walk, forgetful = capture_server._Places._walk, []

        def per_card(self, box):
            self._boxmates.pop(int(box), None)  # the cache `_walk` fills: forgetting it walks again for every card
            return walk(self, box)

        capture_server._Places._walk = per_card
        try:
            with _counting_walks(forgetful):
                capture_server.do_capture_sitting()
        finally:
            capture_server._Places._walk = walk
        checks.ok(
            forgetful.count(1) > 1,
            f"the meter can tell: a `_walk` that forgets its cache walks box 1 once per card, {forgetful.count(1)} walks",
        )


def check_connection_close(checks: Checks) -> None:
    """Every response closes its connection, INCLUDING the 304 — the pool's whole premise.

    `CaptureServer` submits one worker per CONNECTION and its own comment states the trap:
    "a worker holding an idle connection serves nobody, so N idle browser tabs starve a pool
    of N completely. Closing after every response is the answer, and it is why a pool is safe
    here and would not have been before."

    THE ANSWER HAD AN EXCEPTION AND NOTHING SAW IT. `_photo`'s 304 branch answers a conditional
    GET by hand and never touches `_send`, which was the only place `Connection: close` was
    sent. `do_photo` sets `Cache-Control: no-cache`, so a 304 is the NORMAL answer on any
    revisit rather than an edge — `GET /photo` is the app's most-requested route — and four
    concurrent revalidations held all four workers until `timeout = 15` reaped them.

    WHY `request()` CANNOT ASK THIS QUESTION. That helper sends `Connection: close` from the
    CLIENT, so the socket goes away whatever the server does and the starvation is invisible.
    The second leg therefore drives raw `http.client` connections and DELIBERATELY DOES NOT
    CLOSE THEM. Using the helper here would be the vacuous green this file keeps finding.

    THE MUTATION IT IS KEPT FOR: delete the `send_header("Connection", "close")` from
    `CaptureHandler.end_headers`. Before this check that mutation left T7 entirely green and
    showed up only as `make harness` HANGING, with no sentence naming a cause.
    """
    import http.client

    checks.note("")
    checks.note("Connection: close — the invariant one worker per request rests on")

    def blob(i: int) -> str:
        return base64.b64encode(b"\xff\xd8\xff" + bytes([i]) * 64).decode("ascii")

    with isolated_home():
        for i in (1, 2):
            capture_server.do_capture(
                {"box": 3, "capture_id": f"p{i}", "image": blob(i), "set_hint": "sv9"}
            )
        httpd = capture_server.CaptureServer(("127.0.0.1", 0), QuietHandler)
        port = httpd.server_address[1]
        thread = _spawn_server(httpd)
        held: list = []
        try:
            # ------------------------------------------------ leg 1: the header, every path
            status, _, headers = request(port, "GET", "/photo/3/1")
            etag = headers.get("ETag")
            checks.equal(status, 200, "a photo answers 200 with its bytes")
            checks.equal(
                headers.get("Connection"),
                "close",
                "and closes — the 200 photo path goes through `_send`, which always did",
            )

            status, _, headers = request(
                port, "GET", "/photo/3/1", extra_headers={"If-None-Match": etag}
            )
            checks.equal(status, 304, "an unchanged photo revalidates to 304")
            checks.equal(
                headers.get("Connection"),
                "close",
                "AND THE 304 CLOSES TOO — the branch that answers by hand, which sent no "
                "`Connection` header at all while the pool depended on it",
            )

            status, _, headers = request(port, "GET", "/status")
            checks.equal(
                headers.get("Connection"),
                "close",
                "and so does a JSON route, so the invariant is the handler's and not one "
                "route's",
            )

            # -------------------------------------- leg 2: the starvation the header prevents
            # RAW CONNECTIONS, HELD OPEN ON PURPOSE. Each one answers 304 and is not closed by
            # this client, so if the server does not close it the worker that served it is
            # still parked in `handle()` waiting for a second request that never comes.
            for _ in range(capture_server.REQUEST_SLOTS):
                conn = http.client.HTTPConnection("127.0.0.1", port, timeout=10)
                conn.request("GET", "/photo/3/1", headers={"If-None-Match": etag})
                conn.getresponse().read()
                held.append(conn)

            started = time.monotonic()
            fresh = http.client.HTTPConnection("127.0.0.1", port, timeout=5)
            answered = True
            try:
                fresh.request("GET", "/status")
                fresh.getresponse().read()
            except Exception:
                answered = False
            finally:
                with contextlib.suppress(Exception):
                    fresh.close()
            elapsed = time.monotonic() - started

            checks.ok(
                answered and elapsed < 2.0,
                "REQUEST_SLOTS revalidations later, a fresh caller is still served at once "
                f"({elapsed:.2f}s) — every worker went back to the pool when its response "
                "closed. Without the close all of them are parked on an idle socket and this "
                "waits out `CaptureHandler.timeout = 15`",
            )
        finally:
            for conn in held:
                with contextlib.suppress(Exception):
                    conn.close()
            httpd.shutdown()
            httpd.server_close()
            thread.join(timeout=5)

    _check_long_replies(checks)


def _check_long_replies(checks: Checks) -> None:
    """A reply that still moves outlasts `CaptureHandler.timeout`; a stopped reader is dropped; a send that
    fails mid-reply writes no second status line into it."""
    checks.note("")
    checks.note("A LONG REPLY — the timeout is for a reply that stops, not for one that moves")
    done = threading.Event()

    class ShortTimeout(QuietHandler):
        timeout = 1.0

        def setup(self) -> None:
            super().setup()
            self.connection.setsockopt(socket.SOL_SOCKET, socket.SO_SNDBUF, 65536)

        def finish(self) -> None:
            try:
                super().finish()
            finally:
                done.set()

    def download(port: int, pause: float, stall: bool = False):
        """`(Content-Length, body bytes received, seconds)` for a client that reads `pause` apart."""
        sock = socket.socket()
        sock.setsockopt(socket.SOL_SOCKET, socket.SO_RCVBUF, 65536)
        sock.settimeout(20)
        raw = bytearray()
        started = time.monotonic()
        try:
            sock.connect(("127.0.0.1", port))
            sock.sendall(b"GET /inventory HTTP/1.1\r\nHost: 127.0.0.1\r\n\r\n")
            if stall:
                done.wait(timeout=10)  # reads nothing until the server has given the reply up
            while True:
                piece = sock.recv(65536)
                if not piece:
                    break
                raw += piece
                if pause:
                    time.sleep(pause)  # the slow link itself, not a wait for the server
        except OSError:
            pass
        finally:
            sock.close()
        head, _, body = bytes(raw).partition(b"\r\n\r\n")
        length = re.search(rb"Content-Length: (\d+)", head)
        return (int(length.group(1)) if length else 0), len(body), time.monotonic() - started

    original = capture_server.do_inventory
    capture_server.do_inventory = lambda *a, **k: {"pad": "x" * 8_000_000}
    httpd = capture_server.CaptureServer(("127.0.0.1", 0), ShortTimeout)
    thread = _spawn_server(httpd)
    port = httpd.server_address[1]
    try:
        with redirect_stderr(io.StringIO()):
            length, got, took = download(port, 0.02)
            done.wait(timeout=10)
            done.clear()
            stopped_length, stopped_got, _ = download(port, 0.0, stall=True)
    finally:
        capture_server.do_inventory = original
        httpd.shutdown()
        httpd.server_close()
        thread.join(timeout=5)
    checks.ok(took > ShortTimeout.timeout, f"the slow read outlasted the {ShortTimeout.timeout}s timeout — {took:.2f}s")
    checks.equal(got, length, "a reply its reader keeps taking arrives whole, however long it takes")
    checks.ok(
        stopped_length > 0 and stopped_got < stopped_length,
        f"and a reader that stops taking it is still dropped — {stopped_got} of {stopped_length}",
    )

    # ------------------------------------------------ a send that fails after the reply has begun
    fired: list = []
    done.clear()

    class CutsTheBody:
        """The first write is the headers. The next sends half and times out. Later writes pass."""

        def __init__(self, real) -> None:
            self.real, self.writes = real, 0

        def write(self, data):
            self.writes += 1
            if self.writes == 2:
                fired.append(True)
                self.real.write(bytes(data[: len(data) // 2]))
                raise TimeoutError("t7: injected mid-reply timeout")
            return self.real.write(data)

        def __getattr__(self, name):
            return getattr(self.real, name)

    escaped: list = []

    class Cut(ShortTimeout):
        def setup(self) -> None:
            super().setup()
            self.wfile = CutsTheBody(self.wfile)

        def _dispatch(self, handler) -> None:
            try:
                super()._dispatch(handler)
            except Exception as exc:  # noqa: BLE001 — what escapes is the assertion
                escaped.append(f"{type(exc).__name__}: {exc}")
                raise

    httpd = capture_server.CaptureServer(("127.0.0.1", 0), Cut)
    thread = _spawn_server(httpd)
    raw = bytearray()
    try:
        with redirect_stderr(io.StringIO()):
            sock = socket.create_connection(("127.0.0.1", httpd.server_address[1]), timeout=10)
            try:
                sock.sendall(b"GET /games HTTP/1.1\r\nHost: 127.0.0.1\r\n\r\n")
                while True:
                    piece = sock.recv(65536)
                    if not piece:
                        break
                    raw += piece
            except OSError:
                pass
            finally:
                sock.close()
            done.wait(timeout=10)
    finally:
        httpd.shutdown()
        httpd.server_close()
        thread.join(timeout=5)
    checks.ok(bool(fired), "the send failed after the headers had gone — the guard on the reading below")
    checks.equal(
        bytes(raw).count(b"HTTP/1.1 "),
        1,
        "a send that fails mid-reply writes no second status line into the reply",
    )
    checks.equal(escaped, [], "and no slot release raises: the slot it freed before the send is not freed again")
    checks.equal(
        (capture_server.photo_slots_in_use(), capture_server.slots_in_use(), capture_server.inflight()),
        (0, 0, 0),
        "with no slot held and nothing in flight afterwards",
    )


def check_request_slots(checks: Checks) -> None:
    """The bound on answers being made holds, and the drain does not see a queue.

    WHAT THIS PROVES AND WHAT IT DOES NOT, because the difference is the whole honesty of this
    check. It proves the MECHANISM: no more than `REQUEST_SLOTS` answers are being made at once,
    a reply that is going out holds no slot and is still in flight (leg 6), and a request waiting
    for a slot is not counted as in flight. It does NOT prove the
    bound fixes the failure DEBT11 records — that took 80 real browsers
    against a real store, and the reproduction was attempted and failed on an empty one, where
    every endpoint answers in under ten milliseconds and nothing contends the interpreter.

    THE `_inflight` HALF IS THE ONE WITH TEETH. `drain()` waits on that counter, and a request
    parked on the semaphore has not started and cannot finish — so if the slot were taken after
    the count rather than before it, the supervisor's drain would wait out its whole grace on
    work that is not happening and then kill it. That is the exact shape of the incident this
    bound came from, one layer down.

    THREE LEGS, AND THE SECOND AND THIRD EXIST BECAUSE THE FIRST WAS MEASURED VACUOUS OVER THE
    SEMAPHORE ON 2026-09-08. Leg 1 read the bound through `slots_in_use()`, which is
    `REQUEST_SLOTS - _slots._value` — the semaphore's own counter. Delete the semaphore and that
    instrument reads **0**, so `held <= REQUEST_SLOTS` and `max(seen) <= REQUEST_SLOTS` both pass
    while measuring an absence. Mutation run: `_slots.acquire(...)` replaced by an unconditional
    pass and the matching `release()` removed — the whole check stayed GREEN, reporting
    `held 0`. Section 11's claim that this was "observed failing … with the semaphore removed"
    is corrected there; what fails under that mutation is nothing, and leg 2 is why it does now.

    AND THE POOL IS THE CONFOUND, WHICH IS WHY LEG 2 WIDENS IT. `ThreadPoolExecutor(REQUEST_SLOTS)`
    plus one request per worker means the pool ALREADY bounds execution at four, so an
    independent counter over the shipped transport reads four whether the semaphore exists or
    not — section 11 says exactly this: *"With one request per worker the pool size is also the
    bound on concurrent execution, so `REQUEST_SLOTS` never blocks today."* A guard that cannot
    see the difference is not guarding the semaphore, it is guarding the pool twice. Leg 2 hands
    the server a DELIBERATELY OVERSIZED pool, so the semaphore is the only thing left that can
    hold execution at the bound — which is the invariant section 11 says the semaphore is kept
    for: *"on the day keep-alive returns, the pool bounds threads and the semaphore is the only
    thing still bounding execution."* Leg 2 is that day, staged.
    """
    import concurrent.futures
    import http.client

    checks.equal(
        capture_server.slots_in_use(),
        0,
        "no request holds a slot before one is made — the counter starts where it says it does",
    )

    # ------------------------------------------------------------------ shared instrumentation
    # AN INDEPENDENT COUNTER, NOT `slots_in_use()`. This one is incremented by the route itself
    # on entry and decremented on the way out, so it reports what actually got inside `_dispatch`
    # regardless of what mechanism was supposed to stop it. That is the whole repair: an
    # instrument that is part of the mechanism it measures reports zero when the mechanism is
    # deleted, and zero passes every assertion of the form `<= REQUEST_SLOTS`.
    original = capture_server.do_inventory

    def instrumented(gate: threading.Event, state: dict, hold: float = 5.0):
        """Patch `do_inventory` — the route the dispatcher calls AFTER taking a slot.

        PATCHED AT THE ROUTE AND NOT AT `do_GET`, AND THE FIRST DRAFT GOT THAT WRONG. The slot is
        acquired inside `_dispatch`, which `do_GET` calls — so a hold placed in `do_GET` parks the
        thread OUTSIDE the bound, every reading is 0, and the assertions pass while measuring
        nothing. `do_inventory` is invoked by the dispatcher after the slot is taken, so a hold here
        is a hold on a slot.
        """

        def slow_status(*args, **kwargs):
            with state["lock"]:
                state["depth"] += 1
                state["entered"] += 1
                state["peak"] = max(state["peak"], state["depth"])
                state["reported"].append(capture_server.slots_in_use())
            try:
                gate.wait(timeout=hold)
                return original(*args, **kwargs)
            finally:
                with state["lock"]:
                    state["depth"] -= 1

        return slow_status

    def fresh_state() -> dict:
        return {
            "lock": threading.Lock(),
            "depth": 0,
            "peak": 0,
            "entered": 0,
            "reported": [],
            "outcomes": [],
        }

    def fire(port: int, count: int, state: dict) -> list:
        """`count` callers at `GET /inventory`, each recording the status it was answered with.

        THE OUTCOME IS RECORDED BECAUSE LEG 2 NEEDS THE EXCESS CALLERS TO SAY SOMETHING. A caller
        that is refused 503 has demonstrably reached the semaphore and been turned away; a caller
        that is merely absent from the occupancy count has demonstrated nothing, and telling those
        two apart is the difference between evidence and a wall-clock guess.
        """
        callers = []
        for _ in range(count):

            def one() -> None:
                outcome = "error"
                try:
                    conn = http.client.HTTPConnection("127.0.0.1", port, timeout=30)
                    conn.request("GET", "/inventory")
                    response = conn.getresponse()
                    response.read()
                    outcome = int(response.status)
                    conn.close()
                except Exception:  # noqa: BLE001 — the outcome is the assertion, not the raise
                    pass
                with state["lock"]:
                    state["outcomes"].append(outcome)

            caller = threading.Thread(target=one, daemon=True, name="t7-caller")
            caller.start()
            callers.append(caller)
        return callers

    asking = capture_server.REQUEST_SLOTS + 6

    # ------------------------------------------------------- leg 1: the transport, as it ships
    checks.note("")
    checks.note("REQUEST SLOTS — leg 1: the shipped transport bounds THREADS")
    # Far more callers than any pool, so a thread per connection cannot pass for a bounded one.
    crowd = 100
    most_threads = 80

    state = fresh_state()
    gate = threading.Event()
    httpd = capture_server.CaptureServer(("127.0.0.1", 0), QuietHandler)
    port = httpd.server_address[1]
    thread = _spawn_server(httpd)
    capture_server.do_inventory = instrumented(gate, state)
    try:
        # EVERY THREAD ALIVE BEFORE THE LOAD, so the ones the SERVER makes can be told from the
        # ones this check makes. Naming the pool's workers and counting those was the first
        # attempt and it was VACUOUS: with the pool removed the server's threads are named
        # `Thread-N`, the filter matched none of them, and `0 <= REQUEST_SLOTS` passed while
        # measuring nothing at all.
        before = set(threading.enumerate())
        callers = fire(port, crowd, state)

        _until(lambda: state["peak"] >= capture_server.REQUEST_SLOTS)

        inflight = capture_server.inflight()
        # READ WHILE THE LOAD IS ON, beside the other two. Taken after `gate.set()` the callers
        # have finished and the server's threads have gone with them, so the count is 0 whatever
        # the transport does — which is how the first draft of this passed with the pool deleted.
        # THE ONE SORTER THREAD is excluded by name: it is ONE sorter thread shared by ALL
        # connections, a fixed cost of the photo lane and not a worker per connection. A filter on a name that MATCHES NOTHING is
        # the vacuous shape this leg was rebuilt to avoid, so only this one name is dropped.
        peak_serving = [0]

        def sample() -> bool:
            peak_serving[0] = max(peak_serving[0], len([
                t for t in threading.enumerate()
                if t not in before and t.name not in ("t7-caller", "sorter")
            ]))
            return peak_serving[0] > most_threads

        _until(sample, 1.5)  # the peak, sampled while the connections are still being routed
        gate.set()
        for caller in callers:
            caller.join(timeout=10)

        checks.ok(
            inflight <= capture_server.REQUEST_SLOTS,
            f"the queue is NOT counted as in flight — {inflight} in flight against {crowd} "
            f"callers, which is what keeps `drain()` from waiting out its grace on requests "
            f"that have not started",
        )
        # AND THE THREADS ARE BOUNDED TOO, which is the half the semaphore deliberately does not
        # do. `ThreadingMixIn` would have one per CONNECTION here — more callers, more threads,
        # without limit. The pool plus `Connection: close` makes a worker's life one REQUEST, so
        # the count cannot exceed the pool.
        checks.ok(
            peak_serving[0] <= most_threads,
            f"and the SERVER's threads are bounded — {peak_serving[0]} for {crowd} callers, "
            f"where one per connection would be all of them",
        )
    finally:
        capture_server.do_inventory = original
        gate.set()
        httpd.shutdown()
        httpd.server_close()

    # ------------------------------------- leg 2: the semaphore, with the pool taken out of it
    checks.note("")
    checks.note(
        "REQUEST SLOTS — leg 2: the semaphore bounds EXECUTION, over a pool too wide to help"
    )

    state = fresh_state()
    gate = threading.Event()
    httpd = capture_server.CaptureServer(("127.0.0.1", 0), QuietHandler)
    port = httpd.server_address[1]
    # THE POOL, WIDENED BEFORE THE FIRST CONNECTION. `process_request` builds one lazily only
    # when `_pool` is None, and `_pool` is a CLASS attribute — assigning here binds an INSTANCE
    # attribute, so nothing about this leaks into the server leg 1 built or the one the operator
    # runs. Three times the bound: enough that every caller below could execute at once if the
    # semaphore were not there, which is precisely the case this leg has to be able to see.
    wide = concurrent.futures.ThreadPoolExecutor(
        max_workers=asking, thread_name_prefix="t7-wide"
    )
    httpd._pool = wide  # noqa: SLF001 — the transport is the confound this leg removes
    thread = _spawn_server(httpd)
    capture_server.do_inventory = instrumented(gate, state)
    # THE WAIT FOR A SLOT, SHORTENED FOR THIS LEG, AND IT IS WHAT MAKES THE READING DETERMINISTIC
    # RATHER THAN TIMED. The first draft of this leg slept half a second after the bound was met
    # and then read the occupancy, on the reasoning that an unbounded build would have filled up
    # by then. That is a wall-clock bet on a machine running the rest of this suite, and it can
    # only ever fail SILENTLY — a loaded box where the excess callers are late reports a green
    # bound it never observed. With the timeout short, every excess caller RESOLVES: it is
    # refused 503 rather than parking for thirty seconds, so the condition below is a fact about
    # the callers instead of an interval, and `peak` is read once every one of them is accounted
    # for. `_dispatch` reads this attribute at call time, which is the seam; `files.exclusive`
    # binds it as a DEFAULT ARGUMENT at import and is untouched.
    real_timeout = files.LOCK_TIMEOUT_SECONDS
    files.LOCK_TIMEOUT_SECONDS = 0.3
    try:
        callers = fire(port, asking, state)

        # EVERY CALLER ACCOUNTED FOR, WHICH IS A CONDITION AND NOT A DURATION. In the shipped
        # tree exactly `REQUEST_SLOTS` get inside and hold, and the other six are refused — so
        # this resolves as soon as the last refusal lands. With the semaphore deleted all ten get
        # inside and it resolves on the tenth entry. Either way the count below is read after the
        # last caller has done whatever it was going to do; there is no window to be unlucky in.
        deadline = time.monotonic() + 20.0
        while time.monotonic() < deadline:
            # A CALLER IS ACCOUNTED FOR WHEN IT IS INSIDE `_dispatch` OR HAS BEEN ANSWERED, and
            # the two are disjoint while the gate is shut: a holder is inside and has answered
            # nobody, a refused caller is answered and is not inside.
            with state["lock"]:
                answered = len(state["outcomes"])
                inside = state["depth"]
            if answered + inside >= asking:
                break
            time.sleep(0.01)

        with state["lock"]:
            peak = state["peak"]
            entered = state["entered"]
            answered = len(state["outcomes"])
            inside = state["depth"]
            reported = list(state["reported"])
        inflight = capture_server.inflight()
        gate.set()
        for caller in callers:
            caller.join(timeout=30)
        with state["lock"]:
            refused = sum(1 for outcome in state["outcomes"] if outcome == 503)

        checks.equal(
            answered + inside,
            asking,
            f"every one of the {asking} callers is accounted for before anything is read — "
            f"{inside} inside `_dispatch` and {answered} already answered. THIS ASSERTION IS THE "
            f"GUARD ON THE ONES BELOW: read on a timer instead, a slow machine reports a bound "
            f"it never watched fill up, and the failure is a silent green",
        )
        checks.ok(
            peak <= capture_server.REQUEST_SLOTS,
            f"no more than REQUEST_SLOTS ({capture_server.REQUEST_SLOTS}) answers are being made "
            f"at once, with {asking} asking and a pool of {asking} that would let "
            f"every one of them in — peak {peak}, counted by the route itself rather than by "
            f"the semaphore's own counter",
        )
        checks.equal(
            refused,
            asking - capture_server.REQUEST_SLOTS,
            f"and the excess SAID SO — {asking - capture_server.REQUEST_SLOTS} callers reached "
            f"the semaphore and were refused 503, which is evidence that the bound turned them "
            f"away rather than the absence of evidence that they arrived. Entered {entered}, "
            f"refused {refused}",
        )
        checks.ok(
            inflight <= capture_server.REQUEST_SLOTS,
            f"and the queue is still NOT in flight with the transport widened — {inflight} "
            f"against {asking} callers, so the slot is taken BEFORE `_inflight_enter` and the "
            f"drain sees only work that has started",
        )
        checks.ok(
            max(reported, default=0) <= capture_server.REQUEST_SLOTS,
            f"and no handler observed the semaphore's own count above the bound from inside "
            f"itself — {max(reported, default=0)}. Kept as a cross-check on the counter above "
            f"and NOT as the guard: this reading is the mechanism reporting on itself",
        )
    finally:
        files.LOCK_TIMEOUT_SECONDS = real_timeout
        capture_server.do_inventory = original
        gate.set()
        httpd.shutdown()
        httpd.server_close()
        wide.shutdown(wait=False)

    # --------------------------------------- leg 3: the caller that cannot get a slot is REFUSED
    checks.note("")
    checks.note("REQUEST SLOTS — leg 3: a caller that waits out the timeout is refused, not hung")

    # OVER THE SHIPPED POOL, UNWIDENED: the refusal must be one a running server can send. A pool no
    # wider than the bound queues the next caller unrefused, for as long as the reads ahead of it run.
    checks.ok(
        files.LOCK_TIMEOUT_SECONDS < serve.DRAIN_GRACE_SECONDS,
        f"the wait for a slot ({files.LOCK_TIMEOUT_SECONDS:.0f}s, "
        f"`store/files.py:LOCK_TIMEOUT_SECONDS`) sits inside the supervisor's drain "
        f"({serve.DRAIN_GRACE_SECONDS:.0f}s, `scripts/serve.py:DRAIN_GRACE_SECONDS`), so a "
        f"queued request always resolves one way or the other before the drain gives up and "
        f"kills a write in flight",
    )

    state = fresh_state()
    gate = threading.Event()
    httpd = capture_server.CaptureServer(("127.0.0.1", 0), QuietHandler)
    port = httpd.server_address[1]
    thread = _spawn_server(httpd)
    capture_server.do_inventory = instrumented(gate, state)
    # THE TIMEOUT, SHORTENED FOR THE LENGTH OF THIS LEG ONLY. `_dispatch` reads
    # `files.LOCK_TIMEOUT_SECONDS` at call time, so the module attribute is the seam; nothing
    # else picks it up, because `files.exclusive` binds it as a DEFAULT ARGUMENT at import and
    # is therefore untouched by this. Thirty seconds is the shipped figure and is asserted
    # above; waiting it out here would put half a minute on the Stop hook to learn nothing more.
    real_timeout = files.LOCK_TIMEOUT_SECONDS
    files.LOCK_TIMEOUT_SECONDS = 0.3
    try:
        callers = fire(port, capture_server.REQUEST_SLOTS, state)
        deadline = time.monotonic() + 5.0
        while time.monotonic() < deadline and state["peak"] < capture_server.REQUEST_SLOTS:
            time.sleep(0.02)

        started = time.monotonic()
        status, body, _ = request(port, "GET", "/inventory")
        waited = time.monotonic() - started

        gate.set()
        for caller in callers:
            caller.join(timeout=10)

        checks.equal(
            status,
            int(HTTPStatus.SERVICE_UNAVAILABLE),
            "with every slot held, the next caller is REFUSED 503 rather than parked forever — "
            "a hang is the failure shape this whole bound exists to avoid, and it is the one a "
            "suite reports as a timeout naming nothing",
        )
        checks.equal(
            error_code(body),
            "server_busy",
            "and it is `server_busy` and not `store_busy` — the two refusals name different "
            "processes, and this one is about THIS server rather than the lock",
        )
        checks.ok(
            str(capture_server.REQUEST_SLOTS) in error_message(body),
            f"and the message says how many it is already answering "
            f"({capture_server.REQUEST_SLOTS}), so the operator is not told to retry against a "
            f"figure nothing on screen names",
        )
        checks.ok(
            waited < 3.0,
            f"and it refused after the wait rather than after the drain — {waited:.2f}s against "
            f"a timeout patched to 0.3s for this leg",
        )
    finally:
        files.LOCK_TIMEOUT_SECONDS = real_timeout
        capture_server.do_inventory = original
        gate.set()
        httpd.shutdown()
        httpd.server_close()
        thread.join(timeout=5)

    # ------------------------------------------------------------------ leg 4: a press and the reads
    checks.note("")
    checks.note("REQUEST SLOTS — leg 4: a write never waits for a read")

    def press(held_reads: int, name: str):
        """`held_reads` reads parked in their route, then a read-only POST, the live check and a write."""
        state = fresh_state()
        gate = threading.Event()
        with isolated_home():
            Store().read()
            httpd = capture_server.CaptureServer(("127.0.0.1", 0), QuietHandler)
            port = httpd.server_address[1]
            thread = _spawn_server(httpd)
            capture_server.do_inventory = instrumented(gate, state, hold=30.0)
            # THE LIVE CHECK IS STUBBED, so its turn is what is under test and nothing is fetched.
            checked: list = []
            marks: list = []
            real_check = capture_server.send_routes.do_live_check
            real_mark = files.mark_activity
            capture_server.send_routes.do_live_check = lambda body: checked.append(body) or {}
            files.mark_activity = lambda: marks.append(None)
            callers = []
            try:
                callers = fire(port, held_reads, state)
                parked = min(held_reads, capture_server.REQUEST_SLOTS)
                _until(lambda: state["depth"] >= parked)
                inside = state["depth"]
                copies = _ask(port, "POST", "/inventory/copies", 2.0, {"skus": ["1"]})[0]
                live = _ask(port, "POST", "/pipeline/live-check", 3.0, {})[0]
                live_marks = len(marks)
                wrote = _ask(port, "POST", "/boxes", 3.0, {"name": name})[0]
                still_held = state["depth"]
            finally:
                gate.set()
                for caller in callers:
                    caller.join(timeout=30)
                capture_server.do_inventory = original
                httpd.shutdown()
                httpd.server_close()
                thread.join(timeout=5)
                # THE STUB GOES BACK LAST: a live check that was still in line runs after the gate opens,
                # and must not reach the real one.
                _until(lambda: checked)
                _until(lambda: capture_server.slots_in_use() == 0)
                capture_server.send_routes.do_live_check = real_check
                files.mark_activity = real_mark
        return inside, still_held, copies, wrote, live, live_marks, len(marks)

    # More readers than places, so some are in line ahead of the press too.
    inside, still_held, copies, wrote, live, live_marks, marks = press(
        capture_server.REQUEST_SLOTS + 3, "behind reads"
    )
    checks.equal(
        (inside, still_held),
        (capture_server.REQUEST_SLOTS,) * 2,
        "every read place is held before and after the three presses — the guard on the readings below",
    )
    checks.equal(wrote, 201, "a write is answered while every read place is held and more reads wait")
    checks.equal(copies, None, "and a read-only POST (`/inventory/copies`) waits with the reads")
    checks.equal(
        live, 200, "the live check (`/pipeline/live-check`) writes the store, so it is answered while reads wait"
    )
    checks.equal(live_marks, 0, "and it marks no activity: the app also starts it on a timer")
    checks.ok(marks > 0, f"where the write of a box does mark it — {marks} marks")
    inside, _, copies, wrote, live, _, _ = press(capture_server.REQUEST_SLOTS - 1, "one place free")
    checks.equal((copies, live, wrote), (200, 200, 201), "with a read place free, all three POSTs are answered")

    # ------------------------------------------------------------------ leg 5: unfinished bodies
    checks.note("")
    checks.note("REQUEST SLOTS — leg 5: a write whose body has not arrived holds no place")
    with isolated_home():
        Store().read()
        httpd = capture_server.CaptureServer(("127.0.0.1", 0), QuietHandler)
        port = httpd.server_address[1]
        thread = _spawn_server(httpd)
        held: list = []
        try:
            with redirect_stderr(io.StringIO()):
                head = (
                    "POST /boxes HTTP/1.1\r\nHost: 127.0.0.1\r\nContent-Type: application/json\r\n"
                    f"Origin: {capture_server.DEFAULT_ALLOWED_ORIGINS[0]}\r\nContent-Length: 100\r\n\r\n{{"
                ).encode("ascii")
                held = _stalled(port, capture_server.REQUEST_SLOTS * 2, head)
                _until(lambda: capture_server.slots_in_use() >= capture_server.REQUEST_SLOTS, 2.0)
                wrote = _ask(port, "POST", "/boxes", 3.0, {"name": "beside stalled uploads"})[0]
                read = _ask(port, "GET", "/inventory", 3.0)[0]
                answered = len(select.select(held, [], [], 0)[0])
                for sock in held:
                    sock.close()
                _until(lambda: capture_server.slots_in_use() == 0)
        finally:
            for sock in held:
                sock.close()
            httpd.shutdown()
            httpd.server_close()
            thread.join(timeout=5)
    checks.equal(answered, 0, "no stalled upload is answered — the server is still waiting for its body")
    checks.equal(wrote, 201, "a write is answered beside writes that sent only part of their body")
    checks.equal(read, 200, "and so is a read")

    checks.equal(
        capture_server.slots_in_use(),
        0,
        "and every slot is given back — a leak here would wedge the server after N requests, "
        "which is worse than the unbounded server it replaces",
    )

    _check_slow_readers(checks)


def _check_slow_readers(checks: Checks) -> None:
    """Leg 6: `REQUEST_SLOTS` large replies that their readers are not taking. The slots are free, so the
    app's page, `/session` and a sale are answered at once, and the drain still waits for those replies.

    The readers read the start of each reply and then nothing, until the case has read the server."""
    checks.note("")
    checks.note("REQUEST SLOTS — leg 6: a reply that goes out slowly holds no slot")
    count = capture_server.REQUEST_SLOTS

    class SmallSendBuffer(QuietHandler):
        def setup(self) -> None:
            super().setup()
            self.connection.setsockopt(socket.SOL_SOCKET, socket.SO_SNDBUF, 65536)

    def rest_of(sock, raw: bytearray) -> bool:
        """Read the reply to its end. True when its body is as long as its `Content-Length` says."""
        try:
            while True:
                piece = sock.recv(65536)
                if not piece:
                    break
                raw += piece
        except OSError:
            pass
        head, _, body = bytes(raw).partition(b"\r\n\r\n")
        length = re.search(rb"Content-Length: (\d+)", head)
        return bool(length) and len(body) == int(length.group(1))

    real_inventory, real_dist = capture_server.do_inventory, capture_server.APP_DIST
    readers: list = []
    begun: list = []
    with isolated_home() as home:
        Store().read()
        capture_server.do_capture(capture_payload(3))
        cid = cid_at(3, 1)
        (home / "dist").mkdir()
        (home / "dist" / "index.html").write_text("<!doctype html><title>Banchi</title>", "utf-8")
        capture_server.APP_DIST = home / "dist"
        capture_server.do_inventory = lambda *a, **k: {"pad": "x" * 8_000_000}
        httpd = capture_server.CaptureServer(("127.0.0.1", 0), SmallSendBuffer)
        port = httpd.server_address[1]
        thread = _spawn_server(httpd)
        try:
            with redirect_stderr(io.StringIO()):
                for _ in range(count):
                    sock = socket.socket()
                    readers.append(sock)
                    sock.setsockopt(socket.SOL_SOCKET, socket.SO_RCVBUF, 65536)
                    sock.settimeout(10)
                    sock.connect(("127.0.0.1", port))
                    sock.sendall(b"GET /inventory HTTP/1.1\r\nHost: 127.0.0.1\r\n\r\n")
                    begun.append(bytearray(sock.recv(1024)))
                # A reply's headers reach its reader before its slot is freed, so wait for the count.
                _until(lambda: capture_server.slots_in_use() == 0, 2.0)
                slots_held = capture_server.slots_in_use()
                flying = capture_server.inflight()
                drained_early = capture_server.drain(0.3)
                page = _ask(port, "GET", "/", 3.0)[0]
                session = _ask(port, "GET", "/session", 3.0)[0]
                sale = _ask(port, "POST", "/inventory/3/1/sold", 3.0, {"cid": cid})[0]
                whole = [rest_of(sock, raw) for sock, raw in zip(readers, begun)]
                drained = capture_server.drain(5.0)
        finally:
            for sock in readers:
                sock.close()
            httpd.shutdown()
            httpd.server_close()
            thread.join(timeout=5)
            _until(lambda: capture_server.inflight() == 0)
            capture_server.do_inventory, capture_server.APP_DIST = real_inventory, real_dist

    checks.equal(
        [raw.startswith(b"HTTP/1.1 200") for raw in begun],
        [True] * count,
        "every slow reader's reply has begun — the guard on the readings below",
    )
    checks.equal(slots_held, 0, "a reply that is going out holds no slot")
    checks.equal(page, 200, "so a reload of `/` is answered at once beside them")
    checks.equal(session, 200, "and so is `GET /session`")
    checks.equal(sale, 200, "and so is a sale")
    checks.equal(flying, count, "those replies are still in flight")
    checks.ok(not drained_early, "so a drain waits for a reply that is going out although its slot is free")
    checks.equal(whole, [True] * count, "each reply then arrives whole — it was still going out when read above")
    checks.ok(drained, "and the drain returns once the replies have gone")
    checks.equal(capture_server.slots_in_use(), 0, "with every slot given back")


def check_photo_lane(checks: Checks) -> None:
    """The photo lane holds its own bound, apart from the slot pool (owner's ruling, 2026-09-28).

    WHAT IT PROVES: with more photo callers than `PHOTO_SLOTS`, exactly `PHOTO_SLOTS` execute and
    the rest are refused `photo_busy`; `GET /status` still answers while the lane is full; and the
    slot pool's own count stays at zero. WHAT IT DOES NOT: that the lane fixes a real store's
    latency. That is DEBT11's measurement.

    THE PHOTO POOL IS WIDENED, as `check_request_slots` leg 2 widens the slot pool: the pool is a
    confound, so the semaphore has to be the only thing left that can hold the bound. Occupancy is
    counted by the route itself (a patched `do_photo`), never by `photo_slots_in_use()`, which is
    the mechanism reporting on itself.

    THREE MUTATIONS IT IS KEPT FOR. The photo gate removed (unbounded lane): peak equals every
    caller, and no refusal is owed. Photos sent back through the slot gate: `slots_in_use()` reads
    the bound and `/status` is refused. Photos sent back through the slot POOL by the sorter:
    the same `/status` starvation. READ ON A CONDITION, NOT A CLOCK: every caller is inside or
    answered before anything is read, as in leg 2.
    """
    import concurrent.futures
    import http.client

    asking = capture_server.PHOTO_SLOTS + 6
    original = capture_server.do_photo
    lock = threading.Lock()
    state = {"depth": 0, "peak": 0, "outcomes": [], "closes": []}
    gate = threading.Event()

    def held_photo(*args, **kwargs):
        with lock:
            state["depth"] += 1
            state["peak"] = max(state["peak"], state["depth"])
        try:
            gate.wait(timeout=5.0)
            return original(*args, **kwargs)
        finally:
            with lock:
                state["depth"] -= 1

    httpd = capture_server.CaptureServer(("127.0.0.1", 0), QuietHandler)
    port = httpd.server_address[1]
    wide = concurrent.futures.ThreadPoolExecutor(max_workers=asking, thread_name_prefix="t7-wide")
    httpd._photo_pool = wide  # noqa: SLF001 — the pool is the confound this leg removes
    thread = _spawn_server(httpd)
    capture_server.do_photo = held_photo
    real_timeout = files.LOCK_TIMEOUT_SECONDS
    files.LOCK_TIMEOUT_SECONDS = 0.3
    checks.note("")
    checks.note("PHOTO LANE — its own bound, and the slot pool untouched")
    try:
        callers = []
        for _ in range(asking):

            def one() -> None:
                outcome, close, code = "error", None, None
                try:
                    conn = http.client.HTTPConnection("127.0.0.1", port, timeout=30)
                    conn.request("GET", "/photo/1/1")
                    response = conn.getresponse()
                    raw = response.read()
                    code = error_code(raw) if response.status == 503 else None
                    outcome, close = int(response.status), response.getheader("Connection")
                    conn.close()
                except Exception:  # noqa: BLE001 — the outcome is the assertion
                    pass
                with lock:
                    state["outcomes"].append((outcome, code))
                    state["closes"].append(close)

            caller = threading.Thread(target=one, daemon=True, name="t7-caller")
            caller.start()
            callers.append(caller)

        # THE LANE IS FULL when `PHOTO_SLOTS` photos hold. `/status` is probed AT THAT MOMENT,
        # while the holders are still holding: probed later, a build that sent photos through the
        # slot pool would have drained its queue by then and answer `/status` at once.
        deadline = time.monotonic() + 5.0
        while time.monotonic() < deadline:
            with lock:
                if state["depth"] >= capture_server.PHOTO_SLOTS:
                    break
            time.sleep(0.01)
        slots_held = capture_server.slots_in_use()
        started = time.monotonic()
        status, _, _ = request(port, "GET", "/inventory")
        status_wait = time.monotonic() - started
        deadline = time.monotonic() + 20.0
        while time.monotonic() < deadline:
            with lock:
                accounted = len(state["outcomes"]) + state["depth"]
            if accounted >= asking:
                break
            time.sleep(0.01)
        with lock:
            peak, inside, answered = state["peak"], state["depth"], len(state["outcomes"])
            refusals = [code for status, code in state["outcomes"] if status == 503]
        gate.set()
        for caller in callers:
            caller.join(timeout=30)

        checks.equal(
            answered + inside,
            asking,
            f"every one of the {asking} photo callers is accounted for before anything is read "
            f"({inside} inside, {answered} answered) — the guard on the readings below",
        )
        checks.ok(
            peak <= capture_server.PHOTO_SLOTS,
            f"no more than PHOTO_SLOTS ({capture_server.PHOTO_SLOTS}) photo requests execute at "
            f"once, with {asking} asking and a pool that would admit all of them — peak {peak}, "
            f"counted by the route itself",
        )
        checks.equal(
            refusals,
            ["photo_busy"] * (asking - capture_server.PHOTO_SLOTS),
            f"and the {asking - capture_server.PHOTO_SLOTS} excess were refused `photo_busy` — "
            f"the lane's own refusal, in `server_busy`'s shape, not `server_busy`",
        )
        checks.equal(
            status,
            int(HTTPStatus.OK),
            "`GET /inventory` (a slot-pool read; `/status` shares the lane now) answers 200 while "
            "the photo lane is full — a photo flood does not "
            "starve the app's other requests",
        )
        checks.ok(status_wait < 2.0, f"and it answered at once, not after a wait — {status_wait:.2f}s")
        checks.equal(
            slots_held,
            0,
            "and the slot pool's own count is untouched while the lane is full — photos hold no "
            "slot, so a writer parked on the store lock cannot starve them and they cannot starve it",
        )
        checks.ok(
            state["closes"] and all(c == "close" for c in state["closes"]),
            "and every photo response, refusals included, sends `Connection: close`",
        )
    finally:
        files.LOCK_TIMEOUT_SECONDS = real_timeout
        capture_server.do_photo = original
        gate.set()
        httpd.shutdown()
        httpd.server_close()
        thread.join(timeout=5)
        wide.shutdown(wait=False)

    checks.equal(
        capture_server.photo_slots_in_use(),
        0,
        "and every photo slot is given back",
    )


def check_lockfree_lane(checks: Checks) -> None:
    """Writers parked on the store lock starve no read, in the lane or out of it (DEBT11).

    WHAT IT PROVES: with the store lock held and three times `REQUEST_SLOTS` real writes sent, each
    route in `PHOTO_LANE_EXACT` and the slot read `/inventory` still answer 200 within a bound, over
    the SHIPPED transport (nothing widened), and the writes are not all running at once.

    THE WRITERS ARE REAL: `POST /boxes` takes the store lock and waits on it. They are counted by the
    route itself, never by a gate's own counter. The scratch store is opened first, because the first
    read of a fresh store upgrades it under the same lock. Released at the end so the writers finish
    and join, with no 30s wait.
    """
    import http.client

    checks.note("")
    checks.note("LOCK-FREE LANE — parked writers starve no read")
    bound = 3.0
    origin = capture_server.DEFAULT_ALLOWED_ORIGINS[0]
    with isolated_home():
        Store().read()  # the schema upgrade takes the lock; do it before the lock is held
        httpd = capture_server.CaptureServer(("127.0.0.1", 0), QuietHandler)
        port = httpd.server_address[1]
        thread = _spawn_server(httpd)
        writers = []
        results = {}
        asking = capture_server.REQUEST_SLOTS * 3
        inside: list = []
        real_create = capture_server.do_create_box

        def counted_create(*args, **kwargs):
            inside.append(None)
            return real_create(*args, **kwargs)

        capture_server.do_create_box = counted_create

        def write(n: int) -> None:
            with contextlib.suppress(Exception):
                request(port, "POST", "/boxes", origin=origin, payload={"name": f"parked {n}"})

        def probe(path: str):
            started = time.monotonic()
            try:
                conn = http.client.HTTPConnection("127.0.0.1", port, timeout=bound)
                conn.request("GET", path, headers={"Connection": "close"})
                answer = conn.getresponse()
                answer.read()
                conn.close()
                return int(answer.status), time.monotonic() - started
            except Exception:  # noqa: BLE001 — a timeout is the finding
                return None, time.monotonic() - started

        try:
            with files.exclusive(files.inventory_dir()):
                for n in range(asking):
                    writer = threading.Thread(target=write, args=(n,), daemon=True)
                    writer.start()
                    writers.append(writer)
                # Until as many writes are parked as there are read places, or the writes' own bound
                # holds the rest back.
                _until(lambda: len(inside) >= capture_server.REQUEST_SLOTS, 3.0)
                # A FIXED LIST, not the constant: a route dropped from `PHOTO_LANE_EXACT` must go red
                # here rather than leave the probe.
                for path in ("/status", "/queues", "/capture/sitting", "/games"):
                    results[path] = probe(path)
                slot_route = probe("/inventory")
                parked = len(inside)
        finally:
            for writer in writers:
                writer.join(timeout=30)
            httpd.shutdown()
            httpd.server_close()
            thread.join(timeout=5)
            capture_server.do_create_box = real_create
            _until(lambda: capture_server.slots_in_use() == 0)

    checks.ok(parked >= 1, f"writers are parked on the store lock — {parked}, the guard on the readings below")
    checks.ok(parked < asking, f"and writes stay bounded: {parked} of {asking} run at once")
    for path, (status, took) in results.items():
        checks.ok(
            status == int(HTTPStatus.OK) and took < bound,
            f"`GET {path}` answers 200 within {bound:.0f}s with writers parked on the store "
            f"lock — {status} in {took:.2f}s",
        )
    checks.equal(
        slot_route[0],
        int(HTTPStatus.OK),
        f"and a slot-pool read (`/inventory`) is not parked behind them — {slot_route[1]:.2f}s",
    )
    checks.equal(capture_server.slots_in_use(), 0, "and every slot is given back once the lock frees")


def check_lane_survives_bad_target(checks: Checks) -> None:
    """`photo_lane_path` runs before `_dispatch`'s `try`, so a target `urlparse` rejects must not raise."""
    import http.client

    checks.note("")
    checks.note("LANE PREDICATE — a target that is not a URL")
    try:
        in_lane = capture_server.photo_lane_path("//[")
    except ValueError:
        in_lane = "raised ValueError"
    checks.equal(in_lane, False, "`//[` is not in the lane and does not raise")
    httpd = capture_server.CaptureServer(("127.0.0.1", 0), QuietHandler)
    thread = _spawn_server(httpd)
    try:
        conn = http.client.HTTPConnection("127.0.0.1", httpd.server_address[1], timeout=5)
        conn.request("GET", "//[", headers={"Connection": "close"})
        status = conn.getresponse().status
        conn.close()
    except Exception as caught:  # noqa: BLE001 — a dropped socket is the finding
        status = repr(caught)
    finally:
        httpd.shutdown()
        httpd.server_close()
        thread.join(timeout=5)
    checks.ok(isinstance(status, int), f"and the server answers `GET //[` instead of dropping the socket — {status}")


def check_slow_request_line(checks: Checks) -> None:
    """A request parked on the store lock past the threshold logs ONE line that names the lock wait.

    WHAT IT PROVES: the slow-request line (`CaptureHandler._note_slow`) exists, carries the route
    without a query string, splits the slot wait from the lock wait, and reports what the
    supervisor's busy file says. WHAT IT DOES NOT: that the supervisor writes that file. A fast
    request writes no line. The log seam is `files.log_note`, replaced for the length of the check.
    """
    checks.note("")
    checks.note("SLOW REQUEST LINE — a stall names its cause")
    lines: list = []
    answer: list = []
    real_note, real_limit = files.log_note, capture_server.SLOW_REQUEST_SECONDS
    real_busy = capture_server.SUPERVISOR_BUSY_FILE
    # ONLY THIS CHECK'S OWN HANDLER'S LINES COUNT. A late `_note_slow` from an earlier check's server
    # (it runs after the response) must not be read as this check's line.
    mine = threading.local()

    class Mine(QuietHandler):
        def _note_slow(self, *args, **kwargs) -> None:
            mine.on = True
            try:
                super()._note_slow(*args, **kwargs)
            finally:
                mine.on = False

    files.log_note = lambda text: lines.append(text) if getattr(mine, "on", False) else None
    capture_server.SLOW_REQUEST_SECONDS = 0.3
    origin = capture_server.DEFAULT_ALLOWED_ORIGINS[0]
    with isolated_home() as home:
        Store().read()
        capture_server.SUPERVISOR_BUSY_FILE = home / "busy"
        capture_server.SUPERVISOR_BUSY_FILE.write_text("app-build\n", "utf-8")
        httpd = capture_server.CaptureServer(("127.0.0.1", 0), Mine)
        thread = _spawn_server(httpd)
        port = httpd.server_address[1]
        try:
            request(port, "GET", "/inventory?q=secret-card")  # fast: no line
            with files.exclusive(files.inventory_dir()):
                writer = threading.Thread(
                    target=lambda: answer.append(
                        request(port, "POST", "/boxes", origin=origin, payload={"name": "slow"})[:2]
                    ),
                    daemon=True,
                )
                writer.start()
                time.sleep(0.8)  # parked on the lock; released on leaving the block
            writer.join(timeout=30)
            # `_note_slow` runs in `_dispatch`'s `finally`, AFTER the response is sent. Wait for
            # the line on a condition, once and bounded, before the seams are put back.
            deadline = time.monotonic() + 5.0
            while time.monotonic() < deadline and not any(
                str(ln).startswith(capture_server.SLOW_LINE_PREFIX) and "POST /boxes " in str(ln)
                for ln in list(lines)
            ):
                time.sleep(0.01)
        finally:
            files.log_note = real_note
            capture_server.SLOW_REQUEST_SECONDS = real_limit
            capture_server.SUPERVISOR_BUSY_FILE = real_busy
            httpd.shutdown()
            httpd.server_close()
            thread.join(timeout=5)

    slow = [
        ln for ln in lines
        if str(ln).startswith(capture_server.SLOW_LINE_PREFIX) and "POST /boxes " in ln
    ]
    checks.equal(
        len(slow), 1,
        f"exactly one slow-request line for the parked write (log saw {lines!r}, "
        f"write answered {answer!r})",
    )
    line = slow[0] if slow else ""
    waited = re.search(r"lock_wait=([\d.]+)s", line)
    checks.ok(
        "POST /boxes " in line and "secret-card" not in line,
        f"it names the route and no query string — {line!r}",
    )
    checks.ok(
        bool(waited) and float(waited.group(1)) >= 0.3,
        f"it names the lock wait, at least the 0.3s threshold — {waited.group(0) if waited else None}",
    )
    checks.ok("slot_wait=0" in line, "and the slot wait apart from it")
    checks.ok("supervisor_busy=app-build" in line, "and what the supervisor was doing")
    # WHOSE FAULT THE WAIT WAS: the request's own processor seconds against the total, the
    # machine's load, and the page faults that a swapping Mac shows.
    for pattern, what in (
        (r"cpu\w*=[\d.]+", "the request's own processor time"),
        (r"load\w*=[\d.]+", "the machine's load"),
        (r"(flt|fault)\w*=\d+", "the page-fault count"),
    ):
        checks.ok(bool(re.search(pattern, line, re.IGNORECASE)), f"and {what} — {line!r}")

    _check_time_in_line(checks)
    _check_only_first_wait_is_shorter(checks)


def _against_the_server(handler_cls, talk) -> str:
    """Run `talk(port)` against a real server and return all that it printed or logged."""
    out, logged = io.StringIO(), []
    real_note = files.log_note
    files.log_note = logged.append
    try:
        with isolated_home(), contextlib.redirect_stdout(out), redirect_stderr(out):
            Store().read()
            httpd = capture_server.CaptureServer(("127.0.0.1", 0), handler_cls)
            thread = _spawn_server(httpd)
            try:
                talk(httpd.server_address[1])
            finally:
                httpd.shutdown()
                httpd.server_close()
                thread.join(timeout=5)
    finally:
        files.log_note = real_note
    return out.getvalue() + "".join(f"{line}\n" for line in logged)


def _raw(port: int, sent: bytes) -> bytes:
    """Send `sent` as it is and return what comes back before the server closes."""
    answered = b""
    with contextlib.suppress(OSError), socket.create_connection(("127.0.0.1", port), timeout=10) as client:
        if sent:
            client.sendall(sent)
        while block := client.recv(4096):
            answered += block
    return answered


def check_a_client_that_left_is_one_quiet_line(checks: Checks) -> None:
    checks.note("")
    checks.note("A CLIENT THAT LEFT — a screen that stopped waiting is no server error")

    class Gone:
        def write(self, _block):
            raise BrokenPipeError(32, "Broken pipe")

        def flush(self):
            pass

        def close(self):
            pass

        closed = False

    class Left(capture_server.CaptureHandler):
        def setup(self):
            super().setup()
            self.wfile = Gone()

    said = _against_the_server(
        Left, lambda port: _raw(port, b"GET /status HTTP/1.1\r\nHost: localhost\r\n\r\n"))
    checks.ok(
        "unhandled" not in said and "Traceback" not in said and " 500 " not in said,
        "a client that left is not logged as a server error and prints no traceback", said[-600:])
    checks.ok(said.count("\n") <= 2, "and it is one quiet line at most beside the request's", said[-600:])

    real = capture_server.do_status

    def broken():
        raise BrokenPipeError(32, "a pipe of the server's own work")

    answered: list = []
    capture_server.do_status = broken
    try:
        said = _against_the_server(
            capture_server.CaptureHandler,
            lambda port: answered.append(_raw(port, b"GET /status HTTP/1.1\r\nHost: localhost\r\n\r\n")))
    finally:
        capture_server.do_status = real
    checks.ok(
        "unhandled BrokenPipeError" in said and b" 500 " in (answered[0] if answered else b""),
        "control: a broken pipe in the handler's own work is still an error", said[-600:])


def check_the_request_logger_never_crashes(checks: Checks) -> None:
    checks.note("")
    checks.note("REQUEST LOGGER — an idle connection and a garbage request line are one line each")

    class Quick(capture_server.CaptureHandler):
        timeout = 0.3

    said = _against_the_server(Quick, lambda port: _raw(port, b""))
    checks.ok(
        "Traceback" not in said and "Error:" not in said,
        "an idle connection that times out prints no traceback", said[-600:])
    checks.ok("timed out" in said.lower(), "control: and the log still says that it timed out", said[-600:])

    answered: list = []
    said = _against_the_server(
        capture_server.CaptureHandler, lambda port: answered.append(_raw(port, b"GARBAGE\r\n\r\n")))
    checks.ok("Traceback" not in said, "a garbage request line prints no traceback", said[-600:])
    checks.ok(b"400" in (answered[0] if answered else b""), "and it is answered 400", repr(answered))


def _check_only_first_wait_is_shorter(checks: Checks) -> None:
    """Time in line comes off a request's first wait for the store lock and no later one. Another handle
    holds the lock, and the clock moves only when the wait sleeps."""
    checks.note("")
    checks.note("TIME IN LINE — only the first lock wait is shorter")
    limit = files.LOCK_TIMEOUT_SECONDS
    waits: list = []
    with isolated_home(), files.exclusive(files.inventory_dir()), _clock_that_can_jump(sleep_moves_it=True):
        try:
            files.lock_wait_reset(spent=limit - 10.0)
            for _ in range(2):
                before = files.lock_wait_seconds()
                try:
                    with files.exclusive(files.inventory_dir()):
                        pass
                except files.LockTimeout:
                    waits.append(round(files.lock_wait_seconds() - before))
        finally:
            files.lock_wait_reset()
    checks.equal(waits[:1], [10], "the first wait for the store lock is shorter by the time spent in line")
    checks.equal(
        waits[1:],
        [round(limit)],
        "a later wait keeps its whole timeout: a send that has gone out still has its receipt to write",
    )


def _check_time_in_line(checks: Checks) -> None:
    """The wait counts from when the request arrived: it is logged, refused past the limit, and comes off
    the time a write then has for the store lock. The line is made by a one-worker pool that is busy, and
    its length by a clock the case moves."""
    import concurrent.futures

    checks.note("")
    checks.note("TIME IN LINE — counted from arrival")
    lines: list = []
    real_note, real_inventory = files.log_note, capture_server.do_inventory

    def in_line(workers, jump, method, path, payload=None, held_reads=0, patience=8.0):
        """Ask while every worker is busy, move the clock `jump` seconds, free one worker."""
        gate, blocker = threading.Event(), threading.Event()
        inside: list = []
        answer: list = []

        def held(*args, **kwargs):
            inside.append(None)
            if len(inside) <= held_reads:
                gate.wait(timeout=30.0)
            return real_inventory(*args, **kwargs)

        capture_server.do_inventory = held
        httpd = capture_server.CaptureServer(("127.0.0.1", 0), QuietHandler)
        real_pool = concurrent.futures.ThreadPoolExecutor(max_workers=workers, thread_name_prefix="t7-narrow")
        httpd._pool = pool = _CountingPool(real_pool)  # noqa: SLF001 — the line is what is under test
        thread = _spawn_server(httpd)
        port = httpd.server_address[1]
        callers = [
            threading.Thread(target=_ask, args=(port, "GET", "/inventory", 30.0), daemon=True)
            for _ in range(held_reads)
        ]
        try:
            with _clock_that_can_jump() as offset:
                for caller in callers:
                    caller.start()
                _until(lambda: len(inside) >= held_reads)
                real_pool.submit(blocker.wait, 30.0)
                asker = threading.Thread(
                    target=lambda: answer.append(_ask(port, method, path, patience, payload)), daemon=True
                )
                asker.start()
                routed = _until(lambda: pool.submitted > held_reads)
                offset[0] = jump
                blocker.set()
                asker.join(timeout=patience + 5)
        finally:
            gate.set()
            blocker.set()
            for caller in callers:
                caller.join(timeout=30)
            httpd.shutdown()
            httpd.server_close()
            thread.join(timeout=5)
            capture_server.do_inventory = real_inventory
            _until(lambda: capture_server.slots_in_use() == 0)
        status, body = answer[0] if answer else (None, b"")
        return routed, status, error_code(body)

    files.log_note = lambda text: lines.append(str(text))
    try:
        with isolated_home():
            Store().read()
            with redirect_stderr(io.StringIO()):
                routed, status, _ = in_line(1, 0.0, "GET", "/inventory")
                checks.equal((routed, status), (True, 200), "a request that waited in line briefly is answered")

                slots = capture_server.REQUEST_SLOTS
                del lines[:]
                routed, status, code = in_line(slots + 1, 100.0, "GET", "/inventory?q=secret-card", held_reads=slots)
                checks.equal(
                    (routed, status, code),
                    (True, 503, "server_busy"),
                    "a request that was in line past the limit, with no place free, is refused `server_busy` "
                    "at once and not after a second full wait",
                )
                # The server logs after it answers, and the held reads log slow lines of their own: wait for this one.
                def refused_line():
                    return next(
                        (ln for ln in list(lines)
                         if ln.startswith(capture_server.SLOW_LINE_PREFIX) and "refused" in ln),
                        "",
                    )

                _until(refused_line)
                line = refused_line()
                waits = [float(v) for k, v in re.findall(r"(\w*wait)=([\d.]+)s", line) if k != "lock_wait"]
                checks.ok(
                    max(waits, default=0.0) >= 100.0 and "secret-card" not in line,
                    f"and the slow-request line carries the time in line, with no query string — {line!r}",
                )

                # 27 of the 30 seconds are spent in line, so the store lock has 3 left.
                with files.exclusive(files.inventory_dir()):
                    routed, status, code = in_line(
                        1, files.LOCK_TIMEOUT_SECONDS - 3.0, "POST", "/boxes", {"name": "late"}, patience=12.0
                    )
                checks.equal(
                    (routed, status, code),
                    (True, 503, "store_busy"),
                    "a write's time in line comes off its time for the store lock: it is refused inside the "
                    "one limit, not a whole second limit later",
                )
    finally:
        files.log_note = real_note


def check_photo_lane_threads_and_faults(checks: Checks) -> None:
    """The photo pool bounds THREADS, and a sorter fault degrades the server to base.

    LEG A: with more photo callers than `PHOTO_SLOTS`, the server holds no more than
    `PHOTO_SLOTS` threads (the one sorter aside). Kept for a thread per photo connection, which
    `check_photo_lane` cannot see because it widens the pool on purpose. READ ON A CONDITION: the
    read waits until every caller is inside or answered, which a thread-per-connection build
    reaches at once and the shipped pool never does, so the shipped read falls to a short deadline.

    LEG B: a fault in the sorter must never become an outage. Once the selector's `select()`
    raises, and once a route to the photo pool raises for one connection, `/status` and a photo
    still answer afterwards. A sorter that dies on either leaves accept taking connections that
    nothing serves.
    """
    import http.client

    def get(port: int, path: str):
        try:
            conn = http.client.HTTPConnection("127.0.0.1", port, timeout=5)
            conn.request("GET", path)
            response = conn.getresponse()
            response.read()
            conn.close()
            return int(response.status)
        except Exception:  # noqa: BLE001 — a hang or reset is the finding
            return None

    # ------------------------------------------------------------------ leg A: threads
    checks.note("")
    checks.note("PHOTO LANE — leg A: the photo pool bounds threads")
    asking = capture_server.PHOTO_SLOTS + 6
    original = capture_server.do_photo
    lock = threading.Lock()
    state = {"depth": 0, "answered": 0}
    gate = threading.Event()

    def held_photo(*args, **kwargs):
        with lock:
            state["depth"] += 1
        try:
            gate.wait(timeout=5.0)
            return original(*args, **kwargs)
        finally:
            with lock:
                state["depth"] -= 1

    httpd = capture_server.CaptureServer(("127.0.0.1", 0), QuietHandler)
    port = httpd.server_address[1]
    thread = _spawn_server(httpd)
    capture_server.do_photo = held_photo
    real_timeout = files.LOCK_TIMEOUT_SECONDS
    files.LOCK_TIMEOUT_SECONDS = 0.3
    try:
        before = set(threading.enumerate())

        def one() -> None:
            get(port, "/photo/1/1")
            with lock:
                state["answered"] += 1

        callers = [threading.Thread(target=one, daemon=True, name="t7-caller") for _ in range(asking)]
        for caller in callers:
            caller.start()
        deadline = time.monotonic() + 5.0
        while time.monotonic() < deadline:
            with lock:
                if state["depth"] >= capture_server.PHOTO_SLOTS:
                    break
            time.sleep(0.01)
        # THE PEAK, sampled through the wait: a refused caller's thread ends the moment it is
        # answered, so a single read at the end would miss it and pass a thread per connection.
        peak_serving = 0
        deadline = time.monotonic() + 1.5
        while time.monotonic() < deadline:
            peak_serving = max(peak_serving, len([
                t for t in threading.enumerate()
                if t not in before and t.name not in ("t7-caller", "sorter")
            ]))
            with lock:
                if state["depth"] + state["answered"] >= asking:
                    break
            time.sleep(0.005)
        serving = range(peak_serving)
        gate.set()
        for caller in callers:
            caller.join(timeout=30)
        checks.ok(
            len(serving) <= capture_server.PHOTO_SLOTS,
            f"the server holds no more than PHOTO_SLOTS ({capture_server.PHOTO_SLOTS}) threads "
            f"for {asking} photo callers — {len(serving)}, where one per connection would be more",
        )
    finally:
        files.LOCK_TIMEOUT_SECONDS = real_timeout
        capture_server.do_photo = original
        gate.set()
        httpd.shutdown()
        httpd.server_close()
        thread.join(timeout=5)

    # ------------------------------------------------------------------ leg B: sorter faults
    checks.note("")
    checks.note("PHOTO LANE — leg B: a sorter fault degrades to base, never to an outage")
    import types

    real_selectors = capture_server.selectors

    class FaultySelector(real_selectors.DefaultSelector):
        def select(self, timeout=None):
            raise RuntimeError("t7: injected select() fault")

    httpd = capture_server.CaptureServer(("127.0.0.1", 0), QuietHandler)
    port = httpd.server_address[1]
    thread = _spawn_server(httpd)
    capture_server.selectors = types.SimpleNamespace(
        DefaultSelector=FaultySelector, EVENT_READ=real_selectors.EVENT_READ
    )
    try:
        with redirect_stderr(io.StringIO()):
            status = [get(port, "/status") for _ in range(2)]
            photo = get(port, "/photo/1/1")
        checks.equal(status, [200, 200], "after `select()` raised, `/status` still answers")
        checks.ok(photo in (200, 404), f"and a photo still gets an answer, not a hang — {photo}")
    finally:
        capture_server.selectors = real_selectors
        httpd.shutdown()
        httpd.server_close()
        thread.join(timeout=5)

    class OnceBrokenPool:
        """A photo pool whose first submit raises, as a per-connection routing fault would."""

        def __init__(self, real):
            self.real, self.broken = real, True

        def submit(self, *args, **kwargs):
            if self.broken:
                self.broken = False
                raise RuntimeError("t7: injected per-connection fault")
            return self.real.submit(*args, **kwargs)

        def shutdown(self, *args, **kwargs):
            return self.real.shutdown(*args, **kwargs)

    import concurrent.futures

    httpd = capture_server.CaptureServer(("127.0.0.1", 0), QuietHandler)
    port = httpd.server_address[1]
    httpd._photo_pool = OnceBrokenPool(  # noqa: SLF001 — the fault under test
        concurrent.futures.ThreadPoolExecutor(max_workers=2, thread_name_prefix="t7-photo")
    )
    thread = _spawn_server(httpd)
    try:
        with redirect_stderr(io.StringIO()):
            first = get(port, "/photo/1/1")
            later = [get(port, "/status"), get(port, "/photo/1/1")]
        checks.ok(first in (200, 404), f"the connection whose routing raised is still answered — {first}")
        checks.ok(
            later[0] == 200 and later[1] in (200, 404),
            f"and the sorter goes on: `/status` and a photo answer afterwards — {later}",
        )
    finally:
        httpd.shutdown()
        httpd.server_close()
        thread.join(timeout=5)

    # ------------------------------------------------------------------ leg C: clients that say too little
    checks.note("")
    checks.note("STALLED CLIENTS — a connection with no whole request holds up nobody")
    real_sort = capture_server.SORT_SECONDS
    capture_server.SORT_SECONDS = 0.05  # a silent socket is otherwise not routed until a second has passed
    try:
        slot, photo = capture_server.REQUEST_SLOTS, capture_server.PHOTO_SLOTS
        headless = b"GET /inventory HTTP/1.1\r\nHost: 127.0.0.1\r\n"
        for label, sent, count, asked in (
            ("nothing", b"", slot, "/inventory"),
            ("part of a request line", b"GET /in", slot, "/inventory"),
            # A part line that names a photo could hold only the photo pool, so the photo pool is asked.
            ("part of a photo request line", b"GET /photo/", photo, "/status"),
            ("a request line and no end of headers", headless, slot, "/inventory"),
        ):
            with isolated_home():
                Store().read()
                httpd = capture_server.CaptureServer(("127.0.0.1", 0), QuietHandler)
                port = httpd.server_address[1]
                thread = _spawn_server(httpd)
                held: list = []
                try:
                    with redirect_stderr(io.StringIO()):
                        get(port, "/status")  # the pools exist from the first request
                        httpd._pool = pool = _CountingPool(httpd._pool)  # noqa: SLF001 — the shipped pool, counted
                        held = _stalled(port, count, sent)
                        _until(lambda counted=pool, wanted=count: counted.submitted >= wanted, 1.5)
                        read = _ask(port, "GET", asked, 3.0)[0]
                        for sock in held:
                            sock.close()
                        _until(lambda: capture_server.slots_in_use() == 0)
                finally:
                    for sock in held:
                        sock.close()
                    httpd.shutdown()
                    httpd.server_close()
                    thread.join(timeout=5)
            checks.equal(
                read,
                200,
                f"with {count} connections that sent {label}, `GET {asked}` is answered at once",
            )
    finally:
        capture_server.SORT_SECONDS = real_sort


CHECKS = (
    check_request_slots,
    check_photo_lane,
    check_lockfree_lane,
    check_lane_survives_bad_target,
    check_slow_request_line,
    check_a_client_that_left_is_one_quiet_line,
    check_the_request_logger_never_crashes,
    check_photo_lane_threads_and_faults,
    check_connection_close,
    check_sitting_read_walks_each_box_once,
)
