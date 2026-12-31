"""T7 group: request slots, photo lane, lock-free lane, slow line, connection close.

Part of `harness/tests/t7_store_and_seams.py` (one verdict). `CHECKS` is this group's checks in
the order `CHECK_ORDER` runs them.
"""

from __future__ import annotations

import base64
import contextlib
import hashlib
import io
import json
import os
import re
import select
import socket
import subprocess
import sys
import threading
import time
import uuid

from contextlib import redirect_stderr
from datetime import datetime, timedelta, timezone
from functools import lru_cache
from http import HTTPStatus
from pathlib import Path
from unittest import mock
from zoneinfo import ZoneInfo
from harness.tests import Checks
from harness.tests.home import run_folder
from server import capture_server
from store import db, files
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
    tracked_copy,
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
    _check_request_line_ms(checks)


def _check_request_line_ms(checks: Checks) -> None:
    """Each request line says how long the request took. The clock moves 1.5 s inside one read and not the other."""
    real = capture_server.do_status
    with _clock_that_can_jump() as offset:
        def slow_status():
            offset[0] += 1.5
            return real()

        def talk(port):
            _ask(port, "GET", "/status?q=quick-one", 10.0)
            capture_server.do_status = slow_status
            _ask(port, "GET", "/status?q=slow-one", 10.0)

        try:
            said = _against_the_server(capture_server.CaptureHandler, talk)
        finally:
            capture_server.do_status = real
    took = {}
    for name in ("quick-one", "slow-one"):
        line = next((ln for ln in said.splitlines() if name in ln), "")
        found = re.search(r"\bms=(\d+)", line)
        checks.ok(bool(line), f"(scope) a request line names {name}", said[-600:])
        took[name] = int(found.group(1)) if found else None
    checks.ok(
        took["slow-one"] is not None and took["slow-one"] >= 1500,
        "the request line of a read that took 1.5 s says so, as ms=", said[-600:])
    checks.ok(
        took["quick-one"] is not None and took["quick-one"] < 1500,
        "and a quick read's line says a small ms=", said[-600:])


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


# ------------------------------------------------------------------- every line has a time
#
# These cases run the product in a checkout of their own: a copy of the tracked sources, made a git
# repository, with a HOME of its own. So the server's log, the store, `~/.banchi` and the command's
# "main checkout" are all the case's, and nothing of this tree is read or written.

_REPO = Path(__file__).resolve().parents[3]
_MB = 1024 * 1024


@contextlib.contextmanager
def _checkout():
    """`(copy, env)`: the copy of the tracked sources and the environment its processes run in."""
    with run_folder() as folder:
        copy, home = folder / "checkout", folder / "home"
        copy.mkdir()
        home.mkdir()
        env = {
            k: v for k, v in os.environ.items()
            if not k.startswith(("GIT_", "BANCHI_", "ANTHROPIC", "TCG", "CARDLADDER", "POKEMONTCG"))
            and k != "PYTHONUNBUFFERED"
        }
        env.update(
            HOME=str(home), TZ="America/Chicago", PYTHONDONTWRITEBYTECODE="1",
            GIT_AUTHOR_NAME="t7", GIT_AUTHOR_EMAIL="t7@example.invalid",
            GIT_COMMITTER_NAME="t7", GIT_COMMITTER_EMAIL="t7@example.invalid",
        )
        tracked_copy(_REPO, copy, (".", ":!app", ":!docs", ":!.github"))
        for argv in (["init", "-q"], ["add", "-A"], ["commit", "-q", "--no-verify", "-m", "copy"]):
            subprocess.run(["git", *argv], cwd=copy, env=env, check=True, capture_output=True, timeout=120)
        yield copy, env


# The real `serve()`, with the three things that reach the network or start a process stubbed out.
# A case's own script runs inside the served process: `T7_FIRST` before `serve()`, `T7_CHATTER` where the
# sweep watcher would be started.
_BOOT = r"""
import builtins, os, sys, time
JUMP = [0.0]
for name, scale in (("time", 0), ("monotonic", 0), ("perf_counter", 0), ("time_ns", 10**9), ("monotonic_ns", 10**9)):
    real = getattr(time, name)
    setattr(time, name, lambda real=real, scale=scale: real() + (int(JUMP[0] * scale) if scale else JUMP[0]))
builtins.t7_jump = JUMP
root, port = sys.argv[1], int(sys.argv[2])
sys.path.insert(0, root)
os.chdir(root)
from server import capture_server, pipeline_routes

def run_case_script(name):
    script = os.environ.get(name)
    if script:
        exec(compile(open(script).read(), name, "exec"), {"__name__": name})

def chatter(*args, **kwargs):
    run_case_script("T7_CHATTER")

for name in ("warm_stock_images", "ensure_stock_setup", "stock_setup_loop"):
    setattr(pipeline_routes, name, lambda *args, **kwargs: None)
pipeline_routes.ensure_sweep = chatter
run_case_script("T7_FIRST")
capture_server.serve("127.0.0.1", port)
"""


@contextlib.contextmanager
def _served(copy: Path, env: dict, chatter: str = "", log: Path = None, first: str = ""):
    """`(port, up)` for the real server of `copy`, its output appended to `log` as the supervisor does it.
    Stopped with SIGTERM on the way out, so everything it buffered is in the file."""
    log = log or copy / ".serve" / "capture.log"
    log.parent.mkdir(parents=True, exist_ok=True)
    for name, text in (("T7_CHATTER", chatter), ("T7_FIRST", first)):
        if text:
            script = copy.parent / f"{name.lower()}.py"
            script.write_text(text, "utf-8")
            env = {**env, name: str(script)}
    with socket.socket() as probe:
        probe.bind(("127.0.0.1", 0))
        port = probe.getsockname()[1]
    with open(log, "a") as out:
        child = subprocess.Popen(
            [sys.executable, "-c", _BOOT, str(copy), str(port)], cwd=copy, env=env,
            stdin=subprocess.DEVNULL, stdout=out, stderr=subprocess.STDOUT,
        )
    try:
        answered: list = []

        def up_or_dead() -> bool:
            if _ask(port, "GET", "/status", 5.0)[0] == 200:
                answered.append(True)
            return bool(answered) or child.poll() is not None

        _until(up_or_dead, 90.0)
        yield port, bool(answered)
    finally:
        child.terminate()
        try:
            child.wait(timeout=60)
        except subprocess.TimeoutExpired:
            child.kill()
            child.wait()


def _logs(copy: Path) -> str:
    """Every turned capture log and the live one, oldest first."""
    serve_dir = copy / ".serve"
    names = [f"capture.log.{n}" for n in range(9, 0, -1)] + ["capture.log"]
    return "".join(
        (serve_dir / name).read_text("utf-8", "replace") for name in names if (serve_dir / name).is_file()
    )


_ISO = re.compile(r"^(\d{4}-\d\d-\d\d)([T ])(\d\d:\d\d:\d\d)\.(\d{3})(Z|\+00:00)?(?=\s)")
_EPOCH_MS = re.compile(r"^(\d{13})(?=\s)")


def _stamp_of(line: str):
    """The UTC time in ms that opens a log line, as ISO or as epoch milliseconds, or None."""
    found = _ISO.match(line)
    if found:
        day, _, clock_time, ms, _ = found.groups()
        return datetime.fromisoformat(f"{day}T{clock_time}.{ms}+00:00")
    found = _EPOCH_MS.match(line)
    return datetime.fromtimestamp(int(found.group(1)) / 1000, timezone.utc) if found else None


def _utc(day: int, hour: int, minute: int, second: int = 0) -> datetime:
    """A moment of December 2026 in UTC. Central is six hours behind it."""
    return datetime(2026, 12, day, hour, minute, second, tzinfo=timezone.utc)


@lru_cache(maxsize=1)
def _product_line_shape():
    """`(stamp, between)`: how the server itself writes the time and what it puts before a slow line, read
    from one line of a real served process, so a planted log is in the writer's own form. A server that
    stamps nothing gives ISO with a `Z`, and the cases that need the form are then red for that."""
    marker = "slow request: GET /t7-sample total=9.00s"
    with _checkout() as (copy, env):
        with _served(copy, env, f"from store import files\nfiles.log_note({marker!r})\n"):
            pass
        line = next((ln for ln in _logs(copy).splitlines() if ln.endswith(marker)), "")

    def iso(at: datetime, sep: str = "T", suffix: str = "Z") -> str:
        return f"{at:%Y-%m-%d}{sep}{at:%H:%M:%S}.{at.microsecond // 1000:03d}{suffix}"

    found = _ISO.match(line)
    if found:
        sep, suffix = found.group(2), found.group(5) or ""
        return (lambda at: iso(at, sep, suffix)), line[found.end(): line.index(marker)]
    found = _EPOCH_MS.match(line)
    if found:
        return (lambda at: str(int(at.timestamp() * 1000))), line[found.end(): line.index(marker)]
    return iso, " "


def check_every_server_line_has_a_time(checks: Checks) -> None:
    checks.note("")
    checks.note("EVERY LINE HAS A TIME — prints, notes, tracebacks, threads and request lines of the real server")
    chatter = """
import sys, threading, traceback
from store import files
print("plain words from a print")
files.log_note("a log note on stderr")

def talk(name):
    for _ in range(50):
        print("thread", name, "line", "x" * 40)

talkers = [threading.Thread(target=talk, args=(name,)) for name in ("aa", "bb", "cc", "dd", "ee", "ff", "gg", "hh")]
for one in talkers:
    one.start()
for one in talkers:
    one.join()

def boom():
    raise ValueError("boom in a thread")

worker = threading.Thread(target=boom)
worker.start()
worker.join()
try:
    raise KeyError("caught-and-printed")
except KeyError:
    traceback.print_exc()
"""
    with _checkout() as (copy, env):
        before = datetime.now(timezone.utc)
        with _served(copy, env, chatter) as (port, up):
            _ask(port, "GET", "/status?q=Charizard", 10.0)
        after = datetime.now(timezone.utc)
        said = _logs(copy)
    lines = [ln for ln in said.splitlines() if ln.strip()]
    checks.ok(
        up and "plain words from a print" in said and "boom in a thread" in said and "stopped" in said,
        "(scope) the real server came up, said the planted words and stopped", said[-900:])
    bare = [ln for ln in lines if _stamp_of(ln) is None]
    checks.ok(
        not bare, "every line of the log opens with a UTC time in ms, a traceback's lines too",
        f"{len(bare)} of {len(lines)} do not, such as {bare[:4]}")
    slack = timedelta(seconds=120)
    stamps = [_stamp_of(ln) for ln in lines]
    checks.ok(
        all(at is not None and before - slack <= at <= after + slack for at in stamps),
        "and the time is the time it was written, in UTC and not the Mac's zone",
        f"ran {before} to {after}; first lines {lines[:3]}")
    threaded = [ln for ln in lines if re.search(r"thread (\w\w) line x{40}$", ln)]
    checks.ok(
        len(threaded) == 400 and all(ln.count("thread ") == 1 and _stamp_of(ln) is not None for ln in threaded),
        "eight threads printing at once give 400 whole lines, each with its own time",
        f"{len(threaded)} whole lines")
    checks.ok("q=Charizard" in said, "a request line keeps its query string", said[-900:])


def check_a_secret_never_reaches_the_log(checks: Checks) -> None:
    checks.note("")
    checks.note("SECRETS — keys, cookies, tokens and code-card codes are cut from every line; the rest stays")
    token = lambda: "t7" + uuid.uuid4().hex  # noqa: E731
    secrets = {
        "an Anthropic key from the settings": "sk-ant-" + token(),
        "the TCGplayer cookie from the settings": "TCGAuthTicket_Production=" + token(),
        "a sign-in token from the settings": token(),
        "a Cookie header's value": token(),
        "an Authorization header's value": token(),
        "a live code-card code": "-".join(("Q7K", "M2PX", "9RD", "T4W")),
    }
    key, cookie, refresh, header, bearer, code = secrets.values()
    chatter = f"""
import sys, threading
from store import files
print("kept-print Charizard Send Prices /tmp/photos/box 3/card.jpg note: bent corner")
print("kept-key " + {key!r})
files.log_note("kept-cookie " + {cookie!r})
print("kept-refresh " + {refresh!r}, file=sys.stderr)
print("kept-header Cookie: TCGAuthTicket_Production=" + {header!r})
print("kept-auth Authorization: Bearer " + {bearer!r})
print("kept-code " + {code!r})

def boom():
    raise ValueError("kept-traceback " + {key!r} + " " + {code!r})

worker = threading.Thread(target=boom)
worker.start()
worker.join()
"""
    with _checkout() as (copy, env):
        (copy / ".env").write_text(
            f"ANTHROPIC_API_KEY={key}\nTCGPLAYER_STORE_COOKIE={cookie}\nCARDLADDER_REFRESH_TOKEN={refresh}\n"
            "BANCHI_LAN_NAME=banchi.lan\n", "utf-8")
        with _served(copy, env, chatter) as (port, up):
            _ask(port, "GET", f"/status?q=Charizard&c={code}&host=banchi.lan", 10.0)
        said = _logs(copy)
    words = ("kept-print", "kept-key", "kept-cookie", "kept-refresh", "kept-header", "kept-auth", "kept-code",
             "kept-traceback")
    checks.ok(up and all(word in said for word in words), "(scope) every planted line was written", said[-900:])
    for what, value in secrets.items():
        checks.ok(value not in said, f"{what} is not in the log")
    kept = ("Charizard Send Prices /tmp/photos/box 3/card.jpg note: bent corner", "q=Charizard", "banchi.lan")
    checks.ok(
        all(word in said for word in kept),
        "and names, labels, paths, notes, query strings and a setting that is no secret are kept", said[-900:])


def check_long_and_repeated_lines(checks: Checks) -> None:
    checks.note("")
    checks.note("LONG AND REPEATED LINES — a line is cut at 2 KB; one repeated line writes 100 a minute")
    chatter = """
import builtins, sys
from store import files
from server import capture_server
print("long " + "y" * 10000)
for number in range(5640):
    print(f"price history 404 for product {number}", file=sys.stderr)
for number in range(150):
    files.log_note(f"{capture_server.SLOW_LINE_PREFIX} GET /slow total={number}.00s")
for first in "abcde":
    for second in "abcdefghij":
        print("distinct", first + second)
builtins.t7_jump[0] += 61.0
print("price history 404 for product 9999")
"""
    pad = "p" * 200
    with _checkout() as (copy, env):
        with _served(copy, env, chatter) as (port, up):
            def ask(numbers):
                for number in numbers:
                    _ask(port, "GET", f"/status?n=hour-{number}-&pad={pad}", 30.0)

            askers = [threading.Thread(target=ask, args=(range(start, 5200, 4),), daemon=True) for start in range(4)]
            if up:
                for asker in askers:
                    asker.start()
                for asker in askers:
                    asker.join(timeout=600)
        said = _logs(copy)
    lines = said.splitlines()
    long = [ln for ln in lines if "long yyyy" in ln]
    checks.ok(up and len(long) == 1, "(scope) the server came up and wrote the long line", said[-600:])
    checks.ok(
        bool(long) and len(long[0].encode()) <= 2048, "a line of 10,000 characters is cut at 2 KB",
        f"{len(long[0].encode()) if long else 0} bytes")
    repeated = [ln for ln in lines if "price history 404 for product" in ln]
    checks.equal(
        len(repeated), 101,
        "5,640 lines of one shape in a minute keep 100, and the next minute writes again (100 + 1)")
    checks.ok(
        any("dropped=5540" in ln for ln in lines), "and one line says how many were dropped: dropped=5540",
        str([ln for ln in lines if "dropped" in ln][:3]))
    checks.equal(sum("GET /slow total=" in ln for ln in lines), 150, "slow lines are never dropped")
    checks.equal(
        sum(bool(re.search(r"distinct [a-e][a-j]$", ln)) for ln in lines), 50,
        "(control) lines of different words are not dropped")
    hour = [ln for ln in lines if "n=hour-" in ln]
    checks.equal(len(hour), 5200, "the request lines of the heaviest capture hour are all kept, one per request")
    checks.ok(
        sum(len(ln.encode()) + 1 for ln in hour) <= 2 * _MB, "and they fit in 2 MB",
        f"{sum(len(ln.encode()) + 1 for ln in hour)} bytes")


def _filler(path: Path, size: int, word: str) -> None:
    line = f"{word} {'f' * 90}\n"
    text = line * (size // len(line))
    path.write_text(text + "." * (size - len(text) - 1) + "\n", "utf-8")


def _age(path: Path, days: float) -> None:
    then = time.time() - days * 86400
    os.utime(path, (then, then))


def check_the_server_turns_its_log_over(checks: Checks) -> None:
    checks.note("")
    checks.note("TURNOVER — at 10 MB the server turns capture.log itself, five kept, and loses no line")
    chatter = """
import os, sys
for first in "abcdefghij":
    for second in "abcdefghij":
        print("turnline", first + second, "z" * 60)
sys.stdout.flush()
os.write(1, b"raw-on-fd-one\\n")
os.write(2, b"raw-on-fd-two\\n")
"""
    with _checkout() as (copy, env):
        serve_dir = copy / ".serve"
        serve_dir.mkdir()
        _filler(serve_dir / "capture.log", 10 * _MB - 4000, "old-filler")
        for number in range(1, 6):
            turned = serve_dir / f"capture.log.{number}"
            turned.write_text(f"marker-{number}\n", "utf-8")
            _age(turned, 1)
        with _served(copy, env, chatter) as (port, up):
            for number in range(100):
                _ask(port, "GET", f"/status?n=req-{number}-", 10.0)
        live = (serve_dir / "capture.log").read_text("utf-8", "replace")
        first = serve_dir / "capture.log.1"
        turned_text = first.read_text("utf-8", "replace") if first.is_file() else ""
        rest = {
            n: (serve_dir / f"capture.log.{n}").read_text("utf-8", "replace")
            for n in range(2, 7) if (serve_dir / f"capture.log.{n}").is_file()
        }
    said = turned_text + live
    checks.ok(up, "(scope) the server came up", live[-600:])
    checks.ok(
        "old-filler" in turned_text and len(live) < _MB,
        "at 10 MB the full log is renamed to capture.log.1 and a new capture.log goes on",
        f"live is {len(live)} bytes, capture.log.1 starts {turned_text[:60]!r}")
    lost = [n for n in range(100) if said.count(f"n=req-{n}-") != 1]
    lost += [a + b for a in "abcdefghij" for b in "abcdefghij" if said.count(f"turnline {a + b} ") != 1]
    checks.ok(not lost, "every line written around the turnover is there once", f"{lost[:8]}")
    checks.ok(
        "raw-on-fd-one" in live and "raw-on-fd-two" in live,
        "what a child or a library writes to the two descriptors lands in the new log", live[-600:])
    checks.ok(
        sorted(rest) == [2, 3, 4, 5] and all(f"marker-{n - 1}" in rest.get(n, "") for n in (2, 3, 4, 5)),
        "the turned logs move up one and five are kept", str({n: text[:20] for n, text in rest.items()}))

    with _checkout() as (copy, env):
        serve_dir = copy / ".serve"
        serve_dir.mkdir()
        _filler(serve_dir / "capture.log", 6 * _MB, "six-megabytes")
        for number, days, word in ((2, 20, "twenty-days-old"), (3, 2, "two-days-old")):
            turned = serve_dir / f"capture.log.{number}"
            turned.write_text(f"{word}\n", "utf-8")
            _age(turned, days)
        with _served(copy, env) as (port, up):
            _ask(port, "GET", "/status?n=after-six", 10.0)
        live = (serve_dir / "capture.log").read_text("utf-8", "replace")
        everything = _logs(copy)
        first_there = (serve_dir / "capture.log.1").exists()
    checks.ok(up and "n=after-six" in live, "(scope) the server came up on a 6 MB log", live[-300:])
    checks.ok(
        "six-megabytes" in live and not first_there, "(control) a 6 MB log is not turned over")
    checks.ok("twenty-days-old" not in everything, "a turned log over 14 days old is deleted at start")
    checks.ok("two-days-old" in everything, "(control) and a two-day-old one stays")

    with _checkout() as (copy, env):
        serve_dir = copy / ".serve"
        serve_dir.mkdir()
        _filler(serve_dir / "capture.log", 11 * _MB, "not-my-output")
        with _served(copy, env, log=copy.parent / "elsewhere.log") as (port, up):
            _ask(port, "GET", "/status", 10.0)
        kept = (serve_dir / "capture.log").stat().st_size
        first_there = (serve_dir / "capture.log.1").exists()
    checks.ok(
        up and kept == 11 * _MB and not first_there,
        "(control) a server whose output is not capture.log leaves that file alone")

    with _checkout() as (copy, env):
        serve_dir = copy / ".serve"
        serve_dir.mkdir()
        _filler(serve_dir / "capture.log", 10 * _MB - 4000, "old-filler")
        failed = copy.parent / "open-failed"
        first = f"""
import errno, os
real_open = os.open

def open_that_fails_once(path, flags, *args, **kwargs):
    if str(path).endswith("capture.log") and flags & os.O_CREAT and not os.path.exists({str(failed)!r}):
        open({str(failed)!r}, "w").close()
        raise OSError(errno.EMFILE, "Too many open files")
    return real_open(path, flags, *args, **kwargs)

os.open = open_that_fails_once
"""
        with _served(copy, env, chatter, first=first) as (port, up):
            _ask(port, "GET", "/status?n=after-the-turn", 10.0)
        live_log, first_log = serve_dir / "capture.log", serve_dir / "capture.log.1"
        live = live_log.read_text("utf-8", "replace") if live_log.is_file() else ""
        turned_text = first_log.read_text("utf-8", "replace") if first_log.is_file() else ""
        planted = failed.exists()
    checks.ok(
        up and planted and "old-filler" in turned_text,
        "(scope) the log turned over, and the open of the new capture.log failed once", turned_text[-600:])
    checks.ok(
        "n=after-the-turn" in live, "after a failed open the next line tries again, and capture.log is made",
        f"capture.log holds {len(live)} bytes")
    checks.ok(
        0 < len(turned_text.encode("utf-8")) < 10 * _MB + 200,
        "and the line after the failed one is in capture.log, not in capture.log.1",
        f"capture.log.1 holds {len(turned_text.encode('utf-8'))} bytes")
    lost = [a + b for a in "abcdefghij" for b in "abcdefghij"
            if (turned_text + live).count(f"turnline {a + b} ") != 1]
    checks.ok(not lost, "and no line is lost around the failed open", f"{lost[:8]}")
    checks.ok(
        "raw-on-fd-one" in live and "raw-on-fd-two" in live,
        "and the two descriptors follow into the new log", live[-600:])


# A stdout and stderr on a full disk: while the file `full` stands, every write and flush raises, and each
# refused write adds a byte to `refused`. They are set as the process's own streams, so `stamp_output` wraps them.
_FULL_DISK = r"""
import errno, os, sys

class FullDisk:
    def __init__(self, real):
        self.real = real

    def refuse(self):
        if os.path.exists(FOLDER + "/full"):
            raise OSError(errno.ENOSPC, "No space left on device")

    def write(self, text):
        try:
            self.refuse()
        except OSError:
            with open(FOLDER + "/refused", "a") as count:
                count.write("w")
            raise
        return self.real.write(text)

    def flush(self):
        self.refuse()
        self.real.flush()

    def __getattr__(self, name):
        return getattr(self.real, name)

sys.stdout = sys.__stdout__ = FullDisk(sys.__stdout__)
sys.stderr = sys.__stderr__ = FullDisk(sys.__stderr__)
"""

# While the file `hold` stands, one `/status` waits in flight until the shutdown path reaches `drain`, and
# what `drain` returned is written to `drained`. The wait has a cap, so a server that never drains still ends.
_HELD_REQUEST = r"""
import threading
from server import capture_server
real_status, real_drain = capture_server.do_status, capture_server.drain
released = threading.Event()

def held_status():
    if os.path.exists(FOLDER + "/hold"):
        os.remove(FOLDER + "/hold")
        open(FOLDER + "/held", "w").close()
        released.wait(20)
    return real_status()

def watched_drain(timeout):
    released.set()
    done = real_drain(timeout)
    with open(FOLDER + "/drained", "w") as out:
        out.write(str(done))
    return done

capture_server.do_status, capture_server.drain = held_status, watched_drain
"""


# Standard output here is Python's own stream on a file that stops growing: the refusal comes from beneath the
# stream's buffer, after the start of a line is in the file. Five lines are said under the limit, which is
# then lifted. `gate` says them as the server does, else `serve.log` says them as the supervisor does.
_FILE_LIMIT = r"""
import os, resource, signal, sys
sys.path.insert(0, sys.argv[1])
from scripts import serve
from store import records

signal.signal(signal.SIGXFSZ, signal.SIG_IGN)
say = serve.log
if sys.argv[2] == "gate":
    records.stamp_output()
    say = print
say("t7-before")
soft, hard = resource.getrlimit(resource.RLIMIT_FSIZE)
resource.setrlimit(resource.RLIMIT_FSIZE, (os.fstat(1).st_size + 150, hard))
for n in range(5):
    say(f"t7-full-{n}-" + "x" * 60)
resource.setrlimit(resource.RLIMIT_FSIZE, (soft, hard))
say("t7-after")
"""

# A one-shot job: one line to its own log, then its own exit code.
_JOB_LINE = r"""
import sys
from pathlib import Path
sys.path.insert(0, sys.argv[1])
from store import records

records.append(Path(sys.argv[2]), "2026-12-29T23:10:00 t7 verdict")
sys.exit(7)
"""


def check_a_log_that_cannot_be_written(checks: Checks) -> None:
    checks.note("")
    checks.note("A FULL DISK — the server starts, answers and drains, and says how many log lines it lost")

    def refused(folder: Path) -> int:
        count = folder / "refused"
        return count.stat().st_size if count.exists() else 0

    with _checkout() as (copy, env):
        folder = copy.parent
        (folder / "full").touch()
        first = f"FOLDER = {str(folder)!r}\n" + _FULL_DISK + _HELD_REQUEST
        answered, held, asker = None, [], None
        with _served(copy, env, first=first) as (port, up):
            if up:
                answered = _ask(port, "GET", "/status", 10.0)[0]
                (folder / "hold").touch()
                asker = threading.Thread(
                    target=lambda: held.append(_ask(port, "GET", "/status", 60.0)[0]), daemon=True)
                asker.start()
                _until((folder / "held").exists, 30.0)
        if asker is not None:
            asker.join(timeout=90)
        said, lost = _logs(copy), refused(folder)
        drained = (folder / "drained").read_text("utf-8") if (folder / "drained").exists() else "never called"
    checks.ok(
        lost > 0 and "banchi capture server on" not in said,
        "(scope) stdout and stderr refused the server's lines", f"{lost} refused: {said[-600:]}")
    checks.ok(up, "a server whose stdout and stderr raise on write and flush starts", said[-900:])
    checks.equal(answered, 200, "and it answers a request")
    checks.equal(drained, "True", "and on stop it drains, with a request in flight")
    checks.equal(held, [200], "and the request in flight gets its answer")

    with _checkout() as (copy, env):
        folder = copy.parent
        (folder / "full").touch()
        with _served(copy, env, first=f"FOLDER = {str(folder)!r}\n" + _FULL_DISK) as (port, up):
            (folder / "full").unlink()
            for name in ("after-the-lift", "again"):
                _ask(port, "GET", f"/status?n={name}", 10.0)
        said, lost = _logs(copy), refused(folder)
    checks.ok(
        up and lost > 1 and "n=after-the-lift" in said and "n=again" in said,
        "(scope) lines were lost, and writing then worked again", f"{lost} refused: {said[-600:]}")
    told = [ln for ln in said.splitlines() if "were not written" in ln]
    checks.ok(len(told) == 1, "once writing works again, one line says that lines were lost", f"{told[:4]}")
    checks.ok(
        bool(told) and told[0].endswith(f" {lost} lines were not written: [Errno 28] No space left on device"),
        "and it gives how many were lost and why", f"{lost} were refused; the line: {told[:1]}")

    with _checkout() as (copy, env):
        for who in ("gate", "supervisor"):
            log = copy.parent / f"{who}.log"
            with open(log, "a") as out:
                ran = subprocess.run(
                    [sys.executable, "-c", _FILE_LIMIT, str(copy), who], cwd=copy, env=env,
                    stdin=subprocess.DEVNULL, stdout=out, stderr=subprocess.PIPE, text=True, timeout=120)
            lines = log.read_text("utf-8", "replace").splitlines()
            missing = [n for n in range(5) if not any(ln.endswith(f"t7-full-{n}-" + "x" * 60) for ln in lines)]
            counts = [
                int(found.group(1)) for ln in lines
                if (found := re.search(r" (\d+) lines were not written: \[Errno 27\]", ln))
            ]
            said = "\n".join(lines)[-900:]
            checks.ok(
                ran.returncode == 0 and len(counts) == 1,
                f"(scope) {who}: a real stream on a file at its size limit refused lines, and then said so",
                f"{ran.returncode} {ran.stderr[-600:]}\n{said}")
            checks.ok(
                counts == [len(missing)],
                f"{who}: the count it gives is the number of lines that are not in the file",
                f"it said {counts}, and lines {missing} of 5 are not there\n{said}")
            checks.ok(
                any(re.match(r"\[?\d{4}-\d\d-\d\d[T ][\d:.]+Z?\]? t7-after$", ln) for ln in lines),
                f"{who}: the line after the loss starts on its own line, with its time", said)

        # A job ends before a later write could count its loss, so the failed write itself says it.
        job_log = copy.parent / "job.log"
        job_log.mkdir()  # a folder where the job's log stands: no line can be added to it
        ran = subprocess.run(
            [sys.executable, "-c", _JOB_LINE, str(copy), str(job_log)], cwd=copy, env=env,
            stdin=subprocess.DEVNULL, capture_output=True, text=True, timeout=120)
    told = [ln for ln in ran.stderr.splitlines() if "was not written" in ln]
    checks.equal(ran.returncode, 7, "a job whose log cannot be written keeps its own exit code")
    checks.ok(
        len(told) == 1 and f"{job_log} was not written: [Errno 21]" in told[0],
        "and it says so once on its standard error, with the log and why", f"{told[:3]} {ran.stderr[-600:]}")


def check_the_supervisor_leaves_the_capture_log(checks: Checks) -> None:
    checks.note("")
    checks.note("TURNOVER — the supervisor no longer rotates capture.log: the server does")

    class Started:
        pid = os.getpid()

    real = subprocess.Popen
    started: list = []

    def popen(argv, *args, **kwargs):
        """Only the capture server is faked: whatever else the supervisor asks runs as it is."""
        if not str(argv[-1]).endswith("capture_server.py"):
            return real(argv, *args, **kwargs)
        started.append(kwargs)
        return Started()

    with run_folder() as folder:
        log = folder / ".serve" / "capture.log"
        log.parent.mkdir()
        _filler(log, 6 * _MB, "six-megabytes")
        with mock.patch.object(serve.subprocess, "Popen", popen):
            serve.spawn_capture(folder)
        checks.ok(len(started) == 1, "(scope) the supervisor started the capture server once")
        checks.ok(
            log.is_file() and log.stat().st_size == 6 * _MB and not (log.parent / "capture.log.1").exists(),
            "the supervisor leaves a 6 MB capture.log where it is", str(sorted(p.name for p in log.parent.iterdir())))
        if started:
            started[0]["stdout"].close()


def check_status_shows_stamped_slow_lines(checks: Checks) -> None:
    checks.note("")
    checks.note("MAKE STATUS — slow lines that open with a time, and the turned log when the live one is short")
    stamp, between = _product_line_shape()

    def slow(minute: int, route: str) -> str:
        return f"{stamp(_utc(30, 5, minute))}{between}slow request: GET {route} total=3.00s\n"

    ask = "import sys; sys.path.insert(0, '.'); from scripts import status; print(*status.slow_requests(), sep=chr(10))"

    with _checkout() as (copy, env):
        (copy / ".serve").mkdir()
        log = copy / ".serve" / "capture.log"
        (copy / ".serve" / "capture.log.1").write_text(
            "".join(slow(n, f"/turned-{n}") for n in range(1, 7)), "utf-8")

        def shown() -> str:
            ran = subprocess.run([sys.executable, "-c", ask], cwd=copy, env=env, capture_output=True, text=True,
                                 timeout=120)
            return ran.stdout + ran.stderr

        log.write_text(slow(20, "/live-1") + "slow request: GET /before-times total=4.00s\n", "utf-8")
        short = shown()
        log.write_text("".join(slow(30 + n, f"/live-{n}") for n in range(1, 7)), "utf-8")
        full = shown()
    checks.ok(
        "/live-1 " in short and "/before-times " in short,
        "a slow line that opens with a time is shown, and so is an older one with none", short)
    checks.ok(
        all(f"/turned-{n} " in short for n in (4, 5, 6)) and "/turned-1 " not in short,
        "a live log short of slow lines is filled up to five from capture.log.1, newest first kept", short)
    checks.ok(
        "/live-6 " in full and "/turned-" not in full,
        "(control) five live slow lines need none from the turned log", full)


def check_the_supervisor_line_has_a_date(checks: Checks) -> None:
    checks.note("")
    checks.note("SUPERVISOR LINE — the date and the clock")
    out = io.StringIO()
    with contextlib.redirect_stdout(out):
        serve.log("t7 planted words")
    said = out.getvalue()
    checks.ok("t7 planted words" in said, "(scope) the line was written", said)
    checks.ok(
        bool(re.search(r"\d{4}-\d\d-\d\d.?\d\d:\d\d:\d\d", said)), "a supervisor line carries the date and the time",
        said)


# The two detached children, with the model and its download faked: no network, no model, an empty store.
_MATCH_BOOT = r"""
import runpy, sys
root = sys.argv[1]
sys.path.insert(0, root)
from identify import match

def fail(*args, **kwargs):
    raise match.ModelDownloadError("planted download fault")

match.status = lambda *args, **kwargs: {"ready": False}
match.model_ready = lambda *args, **kwargs: False
match.download_model = fail
sys.argv = ["banchi", "match", *sys.argv[2:]]
runpy.run_path(root + "/cli/__main__.py", run_name="__main__")
"""


def check_the_detached_readers_stamp_their_lines(checks: Checks) -> None:
    checks.note("")
    checks.note("EVERY LINE HAS A TIME — the sweep worker and match prepare, which outlive the server")
    with _checkout() as (copy, env):
        for what, argv, words, code in (
            ("the sweep worker", ["--sweep-worker"], "nothing read", 3),
            ("match prepare", ["prepare"], "planted download fault", 1),
        ):
            log = copy.parent / "child.log"
            with open(log, "w") as out:
                ran = subprocess.run(
                    [sys.executable, "-c", _MATCH_BOOT, str(copy), *argv], cwd=copy, env=env,
                    stdin=subprocess.DEVNULL, stdout=out, stderr=subprocess.STDOUT, timeout=180,
                )
            said = log.read_text("utf-8", "replace")
            lines = [ln for ln in said.splitlines() if ln.strip()]
            checks.ok(
                ran.returncode == code and words in said, f"(scope) {what} ran and said why it stopped",
                f"exit {ran.returncode}: {said[-600:]}")
            checks.ok(
                bool(lines) and all(_stamp_of(ln) is not None for ln in lines),
                f"every line of {what} opens with a UTC time in ms", said[-600:])


# ------------------------------------------------------------------------- what happened


def _what_happened(script_root: Path, env: dict, *args: str):
    """`(exit, output)` of `what-happened.py` as the checkout at `script_root` holds it."""
    ran = subprocess.run(
        [sys.executable, str(script_root / "scripts" / "what-happened.py"), *args], cwd=script_root, env=env,
        stdin=subprocess.DEVNULL, capture_output=True, text=True, timeout=180,
    )
    return ran.returncode, ran.stdout + ran.stderr


def _plant_events(copy: Path, events: list) -> None:
    conn = db.connect(copy / "inventory")
    try:
        db.append_events(conn, events)
    finally:
        conn.close()


def _event(at: datetime, event: str, position: str, name: str = "", **extra) -> dict:
    """A history line. A real line most often holds no `name`, so none is written unless one is given."""
    line = {"at": at.isoformat(timespec="milliseconds"), "event": event, "position": position, **extra}
    return {**line, "name": name} if name else line


def _plant_unnamed_events(copy: Path) -> None:
    """Event lines with no name of their own, and the cards and SKU that the store names them by. Card 5/1
    was removed at 05:12 UTC, so each card behind it slid down one place."""
    conn = db.connect(copy / "inventory")
    try:
        conn.execute("INSERT INTO skus (key, product_name, payload) VALUES ('T7-SKU-SOLD', 'Trinity Force', '{}')")
        conn.executemany(
            "INSERT INTO cards (key, name, cid, captured_at, payload) VALUES (?, ?, ?, ?, '{}')",
            [(key, name, cid, at.isoformat()) for key, name, cid, at in (
                ("7/680", "Occupant Now", None, _utc(30, 5, 0)),
                ("8/9", "Cid Card", "t7-cid-8", _utc(30, 5, 0)),
                ("5/1", "First Slid", None, _utc(30, 5, 0)),
                ("5/2", "Slid Card", None, _utc(30, 5, 0)),
                ("5/3", "Wrong Neighbor", None, _utc(30, 5, 0)),
                ("6/1", "Newcomer", None, _utc(30, 5, 20)),
            )])
        db.append_events(conn, [
            _event(_utc(30, 5, 11), "sold", "7/680", sku="T7-SKU-SOLD"),
            _event(_utc(30, 5, 11), "captured", "8/1", cid="t7-cid-8"),
            _event(_utc(30, 5, 11), "corrected", "5/3"),
            _event(_utc(30, 5, 11), "parked", "6/1"),
            _event(_utc(30, 5, 12), "removed", "5/1"),
            _event(_utc(30, 5, 12), "renumbered", "5/1", box=5, count=2, **{"from": 1}),
            # The line a shifted card gets at its new place, with the removal's own stamp.
            _event(_utc(30, 5, 12), "identified", "5/2", renumbered_from="5/3"),
        ])
    finally:
        conn.close()


def _plant_postings(copy: Path, posted: list) -> None:
    """Posted prices, `(time, sku, price)` each, as the store holds them: `at` is epoch seconds."""
    conn = db.connect(copy / "inventory")
    try:
        db.append_postings(conn, [
            {"at": int(at.timestamp()), "sku": sku, "price": price, "source": "suggested", "run": None, "replaced": None}
            for at, sku, price in posted
        ])
    finally:
        conn.close()


def _plant_night(copy: Path, cookie: str) -> None:
    """The night of Dec 29: around 23:10 Central, which is 05:10 UTC on Dec 30."""
    stamp, between = _product_line_shape()
    serve_dir = copy / ".serve"
    serve_dir.mkdir(exist_ok=True)

    def slow(at, route):
        return f"{stamp(at)}{between}slow request: GET {route} total=8.50s\n"

    def press(at, kind, rest):
        return f"{stamp(at)} {kind} {rest}\n"

    (serve_dir / "capture.log.1").write_text(
        slow(_utc(20, 18, 0), "/first-ever") + slow(_utc(30, 5, 9), "/from-turned"), "utf-8")
    (serve_dir / "capture.log").write_text("".join((
        slow(_utc(30, 3, 0), "/too-early"),
        slow(_utc(30, 5, 10), "/in-span"),
        press(_utc(30, 5, 12), "press", 'screen=pricing control="Send Prices" paint=40 done=9000'),
        press(_utc(30, 5, 12, 30), "press", 'screen=orders control="Mark Shipped" paint=30 done=50'),
        press(_utc(30, 5, 13), "load", "screen=pricing rows=55614 net=3100 draw=900"),
        press(_utc(30, 5, 13, 1), "slow-input", 'screen=pricing field="search-box" ms=412'),
        press(_utc(30, 5, 13, 2), "freeze", "screen=pricing ms=733 rows=55614"),
        press(_utc(30, 5, 13, 3), "error", 'screen=pricing message="planted crash at send"'),
        press(_utc(30, 5, 13, 4), "dropped", "screen=pricing dropped=912"),
        press(_utc(30, 5, 14), "error", f'screen=pricing message="kept-words" header="Cookie: {cookie}"'),
        slow(_utc(30, 7, 0), "/too-late"),
    )), "utf-8")
    _plant_events(copy, [
        _event(_utc(30, 5, 11), "captured", "3:117", "Charizard ex"),
        _event(_utc(28, 5, 11), "captured", "9:001", "Another Night"),
    ])
    _plant_postings(copy, [(_utc(30, 5, 11, 30), "T7-SKU-NIGHT", "12.34"), (_utc(28, 5, 11), "T7-SKU-OTHER", "56.78")])
    # The receipts of a mark-down, each in the form its writer leaves.
    markdown = copy / "inventory" / "markdowns" / "20261230-050800"
    markdown.mkdir(parents=True)
    for name, held in (
        ("push.json", {"pushed_at": _utc(30, 5, 8).isoformat(), "published_at": _utc(30, 5, 12).isoformat()}),
        ("rollback.json", {"upload_id": "t7-upload", "at": _utc(30, 5, 14).isoformat(), "live": False}),
    ):
        (markdown / name).write_text(json.dumps(held), "utf-8")
        os.utime(markdown / name, (_utc(30, 5, 15).timestamp(),) * 2)


def check_what_happened_answers_for_a_time(checks: Checks) -> None:
    checks.note("")
    checks.note("WHAT HAPPENED — one time line for a screen and a local time, from the log and the store")
    cookie = "TCGAuthTicket_Production=t7" + uuid.uuid4().hex
    with _checkout() as (copy, env):
        _plant_night(copy, cookie)
        _plant_unnamed_events(copy)
        store = copy / "inventory" / "store.sqlite"
        before = hashlib.sha256(store.read_bytes()).hexdigest()
        code, said = _what_happened(copy, env, "2026-12-29", "23:10")
        _, pricing = _what_happened(copy, env, "pricing", "2026-12-29", "23:10")
        _, wide = _what_happened(copy, env, "2026-12-29", "23:10", "--span", "300")
        after = hashlib.sha256(store.read_bytes()).hexdigest()
        worktree = copy.parent / "worktree"
        subprocess.run(["git", "worktree", "add", "-q", "--detach", str(worktree)], cwd=copy, env=env, check=True,
                       capture_output=True, timeout=120)
        _, from_worktree = _what_happened(worktree, env, "2026-12-29", "23:10")
    checks.equal(code, 0, "the command answers for a date and a local time")
    shown = {
        "the slow line": "/in-span", "the slow line in the turned log": "/from-turned", "a press": "Send Prices",
        "another screen's press": "Mark Shipped", "a load": "net=3100", "a slow input": "search-box",
        "a freeze": "ms=733", "an error": "planted crash at send", "a dropped count": "dropped=912",
        "the event": "captured", "the event's position": "3:117", "the event's card": "Charizard ex",
    }
    missing = [what for what, text in shown.items() if text not in said]
    checks.ok(not missing, "it shows the log and the store for that quarter hour", f"missing {missing}: {said[-900:]}")
    checks.ok(
        bool(said) and all(text not in said for text in ("/too-early", "/too-late", "Another Night")),
        "and nothing from hours or days away", said[-900:])
    order = [said.find(text) for text in ("/from-turned", "/in-span", "Charizard ex", "Send Prices", "planted crash")]
    checks.ok(
        -1 not in order and order == sorted(order), "in one line of time, the log and the events together",
        f"{order}")
    line = next((ln for ln in said.splitlines() if "/in-span" in ln), "")
    checks.ok("capture" in line, "each line names the record it came from", line)
    checks.ok(
        "kept-words" in said and cookie.split("=")[1] not in said, "a secret in an old line is cut from the output",
        said[-900:])
    checks.ok(
        "Send Prices" in pricing and "Mark Shipped" not in pricing,
        "with a screen it leaves out the other screens' presses", pricing[-900:])
    checks.ok("/too-early" in wide and "/too-late" in wide, "--span widens the time it reads", wide[-900:])
    checks.equal(after, before, "the store is read and not changed")
    for event, position, card, what in (
        ("sold", "7/680", "Trinity Force", "by its SKU, not by the card at its place now"),
        ("captured", "8/1", "Cid Card", "by its card id, wherever the card stands now"),
        ("corrected", "5/3", "Slid Card", "by the card that stood there, followed through a later removal"),
        ("identified", "5/2", "Slid Card", "by its new place, where it was written for a shifted card"),
    ):
        line = next((ln for ln in said.splitlines() if f" events {event} {position}" in ln), "")
        checks.ok(line.endswith(f"{position} {card}"), f"an event with no name of its own is named {what}",
                  line or said[-900:])
    reused = next((ln for ln in said.splitlines() if " events parked 6/1" in ln), "")
    checks.ok(reused.endswith("parked 6/1"), "and names no card that took its place afterwards",
              reused or said[-900:])
    checks.ok("/in-span" in from_worktree, "from a worktree it still reads the main checkout", from_worktree[-900:])
    checks.ok(
        any("price-postings" in ln and "T7-SKU-NIGHT" in ln and "12.34" in ln for ln in said.splitlines()),
        "a price posted in that quarter hour shows, with its card and price", said[-900:])
    checks.ok(bool(said) and "T7-SKU-OTHER" not in said, "and a price posted another night does not", said[-900:])
    for record, key, what in (
        ("markdown-pushes", "published_at", "a published mark-down shows at its time"),
        ("markdown-rollbacks", " at", "a mark-down rolled back shows at its time"),
    ):
        checks.ok(
            any(record in ln and "20261230-050800" in ln and ln.endswith(key) for ln in said.splitlines()), what,
            said[-900:])
    section = re.search(r"^## Commands\n(.*?)(?=^## |\Z)", (_REPO / "CLAUDE.md").read_text("utf-8"), re.M | re.S)
    checks.ok(
        bool(section) and "scripts/what-happened.py" in section.group(1),
        "CLAUDE.md, under Commands, sends a session that is told of a fault to the command")


def check_what_happened_over_days_and_in_bulk(checks: Checks) -> None:
    checks.note("")
    checks.note("WHAT HAPPENED — a bare date or a range lists the worst; 200 lines at most, and it says what it cut")
    stamp, between = _product_line_shape()

    def slow(at, route):
        return f"{stamp(at)}{between}slow request: GET {route} total=8.50s\n"

    with _checkout() as (copy, env):
        code, empty = _what_happened(copy, env, "2026-12-29")
        made_a_store = (copy / "inventory" / "store.sqlite").exists()
        (copy / ".serve").mkdir(exist_ok=True)
        quiet = "".join(
            f'{stamp(_utc(30, 4, n // 60, n % 60))}{between}  GET    "GET /quiet-{n} HTTP/1.1" 200 - ms=3\n'
            for n in range(300))
        asked = (f'{stamp(_utc(30, 4, 30))}{between}  GET    '
                 f'"GET /t7-search?q=failed HTTP/1.1" 200 - ms=3\n')
        (copy / ".serve" / "supervisor.log").write_text("[2026-12-29 22:00:00] capture server exited (1).\n", "utf-8")
        job = Path(env["HOME"]) / ".banchi" / "demo-mirror-daily.log"
        job.parent.mkdir(parents=True, exist_ok=True)
        job.write_text("2026-12-29T21:00:00 t7 ordinary verdict\n"
                       "2026-12-29T21:00:01 error, nothing published: RuntimeError()\n"
                       "2026-12-29T21:00:02 stopped, nothing published: t7-halt\n"
                       # The words of a job that worked, then of two faults that are near to them.
                       "2026-12-29T21:00:03 archive sweep: written 62166 bucket(s) folded in across 3 commit(s), "
                       "never deleting one this pass did not mention\n"
                       "2026-12-29T21:00:04 daily prices: 900 rows saved for 2026-12-29, 0 group(s) failed\n"
                       "2026-12-29T21:00:05 every sku asked for came back with an answer or a known reason it could "
                       "not\n"
                       "2026-12-29T21:00:06 daily prices: 900 rows saved for 2026-12-29, 10 group(s) failed\n"
                       "2026-12-29T21:00:07 t7-host did not answer within 30s\n"
                       # A count of 0 before a failure phrase, and above it. Behind a URL and another colon, a
                       # word that is no exception's name.
                       "2026-12-29T21:00:08 t7 sync: 12 sent, 0 failed\n"
                       "2026-12-29T21:00:09 t7 sync: 12 sent, 10 failed\n"
                       "2026-12-29T21:00:10 t7 sweep: read https://t7.invalid/last-updated.txt: Updated: today\n",
                       "utf-8")
        _plant_postings(copy, [(_utc(20, 18, 0), "T7-SKU-FIRST", "1.00")])
        # The fingerprint summary that every Prepare prints, with 0, 3 and 10 unreadable, and the line it prints
        # before it downloads the model.
        (copy / "inventory" / "match-prepare.log").write_text("".join(
            f"{stamp(_utc(30, 5, 8, n))} fingerprints    0 read, 188 already held, 0 with no stock photo, "
            f"{n} could not be read\n" for n in (0, 3, 10)
        ) + f"{stamp(_utc(30, 5, 8))} downloading the model file (372 MB) from https://t7.invalid/model.onnx\n",
            "utf-8")
        service = "price service https://tcgcsv.com/tcgplayer/3/groups:"
        (copy / ".serve" / "capture.log").write_text("".join((
            slow(_utc(20, 18, 0), "/first-ever"),
            quiet, asked,
            f"{stamp(_utc(30, 5, 9))} rows after a committed move: OperationalError: locked\n",
            f"{stamp(_utc(30, 5, 9))} {service} URLError: <urlopen error [Errno 8] nodename nor servname "
            "provided, or not known>\n",
            f"{stamp(_utc(30, 5, 9))} {service} RemoteDisconnected: Remote end closed connection without "
            "response\n",
            f"{stamp(_utc(30, 5, 9))} price setting t7: sku: ValueError: not a number\n",
            f'{stamp(_utc(30, 5, 10))} press screen=pricing control="Send Prices" paint=40 done=9000\n',
            f"{stamp(_utc(30, 5, 11))} freeze screen=pricing ms=733 rows=10\n",
            f'{stamp(_utc(30, 5, 12))} error screen=pricing message="planted crash at send"\n',
            slow(_utc(30, 5, 13), "/that-night"),
            slow(_utc(30, 7, 0), "/next-day"),
        )), "utf-8")
        _, day = _what_happened(copy, env, "2026-12-29")
        _, both = _what_happened(copy, env, "2026-12-29..2026-12-30")
        _, early = _what_happened(copy, env, "2026-12-01")
        (copy / ".serve" / "capture.log").write_text(
            "".join(slow(_utc(30, 5, 10, n % 60), f"/bulk-{n}-") for n in range(450)), "utf-8")
        _, bulk = _what_happened(copy, env, "2026-12-29", "23:10")
        # More quick presses than the cap holds, and one that was sent while it still waited.
        (copy / ".serve" / "capture.log").write_text("".join((
            f'{stamp(_utc(30, 5, 9))} press screen=pricing control="t7-still-waiting" paint=40 waiting=90000\n',
            *(f'{stamp(_utc(30, 5, 10, n % 60))} press screen=pricing control="t7-quick-{n}" paint=4 done=100\n'
              for n in range(250)),
        )), "utf-8")
        _, waiting_day = _what_happened(copy, env, "2026-12-29")
    checks.ok(
        "t7-quick-" in waiting_day and "t7-still-waiting" in waiting_day,
        "a press that still waited ranks by how long it had waited, above the quick ones", waiting_day[-900:])
    checks.ok(code == 0 and not made_a_store, "with no records it answers, and makes no store", f"{code}: {empty[-600:]}")
    worst = ("Send Prices", "ms=733", "planted crash at send", "/that-night")
    checks.ok(all(text in day for text in worst), "a bare date lists the day's slow press, freeze, error and slow line",
              day[-900:])
    checks.ok(bool(day) and "/quiet-" not in day, "and not the ordinary requests", day[-900:])
    checks.ok(bool(day) and "/next-day" not in day, "a date is the local day", day[-900:])
    checks.ok("/next-day" in both and "/that-night" in both, "a range lists both days", both[-900:])
    for text, what in (
        ("rows after a committed move: OperationalError: locked", "the line the store writes for a caught error"),
        ("capture server exited (1).", "the supervisor's line for a server that exited"),
        ("error, nothing published: RuntimeError()", "a job that failed with an error"),
        ("stopped, nothing published: t7-halt", "a job that stopped itself"),
        ("10 group(s) failed", "a price job with ten groups that failed"),
        ("t7-host did not answer", "a host that did not answer"),
        (", 3 could not be read", "a fingerprint summary with three photos that could not be read"),
        (", 10 could not be read", "a fingerprint summary with ten photos that could not be read"),
        (", 10 failed", "a job with ten things that failed"),
        ("/3/groups: URLError: ", "an error whose line holds a URL before the exception name"),
        ("/3/groups: RemoteDisconnected: ", "an exception behind a URL whose name does not end in Error"),
        ("price setting t7: sku: ValueError: ", "an exception behind another colon"),
    ):
        checks.ok(text in day, f"a bare date lists {what}", day[-900:])
    for text, what in (
        ("did not mention", "a sweep that was written"),
        (", 0 group(s) failed", "a price job with no group that failed"),
        ("a known reason it could not", "a sweep that has an answer for every SKU"),
        (", 0 could not be read", "a fingerprint summary with no photo that could not be read"),
        (", 0 failed", "a job with nothing that failed"),
        ("model.onnx", "a download, which only quotes its URL"),
        ("Updated: today", "a sweep that names a URL and then a word that is no exception's name"),
    ):
        checks.ok(bool(day) and text not in day, f"a bare date does not list the success line of {what}", day[-900:])
    checks.ok(
        bool(day) and "t7 ordinary verdict" not in day and "/t7-search" not in day,
        "and neither an ordinary job line nor a request that was answered, whatever words its query holds",
        day[-900:])
    posted = next((ln for ln in early.splitlines() if "price-postings" in ln and "12-20" in ln), "")
    checks.ok(bool(posted), "it says when the posted prices start", early[-900:])
    started = next((ln for ln in early.splitlines() if "capture" in ln and re.search(r"12-20|Dec 20", ln)), "")
    checks.ok(bool(started), "asked for a day before the log begins, it says when the log starts", early[-900:])
    lines = bulk.splitlines()
    held = sum(1 for n in range(450) if f"/bulk-{n}-" in bulk)
    checks.ok(0 < held <= 200 and len(lines) <= 205, "450 matching lines are capped at 200",
              f"{held} of them in {len(lines)} lines")
    checks.ok(bool(re.search(rf"\b{450 - held}\b", bulk)), "and it says how many it cut", bulk[-600:])

    # A day with one good record and no fault.
    with _checkout() as (copy, env):
        db.connect(copy / "inventory").close()
        receipt = copy / "inventory" / "sends" / "20261230-051000" / "send.json"
        receipt.parent.mkdir(parents=True)
        receipt.write_text(json.dumps({"sent_at": _utc(30, 5, 10).isoformat()}), "utf-8")
        os.utime(receipt, (_utc(30, 5, 10).timestamp(),) * 2)
        _, quiet_day = _what_happened(copy, env, "2026-12-29")
        _, at_the_time = _what_happened(copy, env, "2026-12-29", "23:10")
    checks.ok(
        "send-receipts 20261230-051000 sent_at" in at_the_time and ": unknown" not in quiet_day,
        "(scope) every record was read, and the day holds the one receipt", f"{quiet_day}\n{at_the_time}")
    checks.ok(
        bool(quiet_day) and "nothing in the records" not in quiet_day,
        "a bare date over a good record and no error does not say that there is nothing", quiet_day[-900:])
    checks.ok(
        "no errors" in quiet_day and bool(re.search(r"\b1 other record\b", quiet_day)),
        "it says that there is no error, and that 1 other record was left out", quiet_day[-900:])
    checks.ok("HH:MM" in quiet_day, "and how to see it", quiet_day[-900:])


def check_what_happened_names_every_record(checks: Checks) -> None:
    checks.note("")
    checks.note("WHAT HAPPENED — a record with no line times is one entry; the dev guards' log is never read")
    with _checkout() as (copy, env):
        machine = Path(env["HOME"]) / ".banchi"
        planted = {
            copy / ".serve" / "match-sweep.log": 11,
            copy / ".serve" / "supervisor.log": 13,
            copy / "inventory" / "match-prepare.log": 17,
            copy / "runs" / "night-run" / "console.log": 19,
            copy / "runs" / "night-run" / "logs" / "rescue-20261230-051000.log": 31,
            machine / "price-refresh-daily.out": 37,
            machine / "backup-last-run": 1,
            copy / ".serve" / "app-build.json": 1,
        }
        for path, count in planted.items():
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_text("unprinted-body\n" * count, "utf-8")
            os.utime(path, (_utc(30, 5, 10).timestamp(),) * 2)
        # Older files of two of those records: five consoles in all, and three rescue logs.
        older = [copy / "runs" / f"early-run-{n}" / "console.log" for n in range(4)]
        older += [copy / "runs" / "night-run" / "logs" / f"rescue-20261230-050{n}00.log" for n in range(2)]
        for path in older:
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_text("unprinted-body\n" * 2, "utf-8")
            os.utime(path, (_utc(30, 5, 0).timestamp(),) * 2)
        for name in ("price-refresh-daily", "demo-mirror-daily"):
            (machine / f"{name}.log").write_text(f"2026-12-29T23:10:00 verdict of {name}\n", "utf-8")
        (copy / ".git" / "banchi-refusals.log").write_text("guard-command-text\n", "utf-8")
        _, said = _what_happened(copy, env, "2026-12-29", "23:10")
        # The same question, with three `.out` files and the five consoles all written the morning after.
        later = [machine / f"{name}.out" for name in ("price-refresh-daily", "demo-mirror-daily", "serve")]
        for path in later[1:]:
            path.write_text("unprinted-body\n", "utf-8")
        for path in later + [path for path in [*planted, *older] if path.name == "console.log"]:
            os.utime(path, (_utc(30, 14, 0).timestamp(),) * 2)
        _, morning = _what_happened(copy, env, "2026-12-29", "23:10")
    wrong = []
    for path, count in planted.items():
        # By its stem, so the entry may name the record or the file.
        stem = "rescue" if path.name.startswith("rescue-") else path.name.split(".")[0].removesuffix("-last-run")
        found = [ln for ln in said.splitlines() if stem in ln and "verdict of" not in ln]
        if len(found) != 1 or (count > 1 and not re.search(rf"\b{count}\b", found[0])):
            wrong.append(f"{path.name} ({count} lines): {found[:2]}")
    checks.ok(not wrong, "each record with no line times is one entry, with its name and line count",
              f"{wrong}\n{said[-900:]}")
    consoles = next((ln for ln in said.splitlines() if "console.log" in ln), "")
    checks.ok(
        consoles.count("console.log, written") == 3 and consoles.endswith(", and 2 more files"),
        "a record of five files names three, then says that there are 2 more", consoles or said[-900:])
    rescues = next((ln for ln in said.splitlines() if "rescue-" in ln), "")
    checks.ok(
        rescues.count("rescue-") == 3 and "more file" not in rescues,
        "(control) and a record of three files names all three, and counts no more", rescues or said[-900:])
    outs = next((ln for ln in morning.splitlines() if ".out, written" in ln), "")
    checks.ok(
        outs.count(".out, written") == 3 and "more file" not in outs,
        "three files written after the window are all named", outs or morning[-900:])
    consoles = next((ln for ln in morning.splitlines() if "console.log" in ln), "")
    checks.ok(
        consoles.count("console.log, written") == 3 and consoles.endswith(", and 2 more files"),
        "of five files written after the window, three are named and 2 more are counted", consoles or morning[-900:])
    checks.ok(
        "verdict of price-refresh-daily" in said and "verdict of demo-mirror-daily" in said,
        "a daily job's verdict shows at its local time", said[-900:])
    checks.ok(
        "motion trace: this command cannot read one, because it is in the browser tab; "
        "use Save Trace and hand the file over." in said.splitlines(),
        "it says that it cannot read a motion trace, why, and what to do", said[-900:])
    checks.ok(
        bool(said) and "guard-command-text" not in said and "unprinted-body" not in said,
        "and it prints no line of the dev guards' log or of a file it gave one entry", said[-900:])


def check_what_happened_with_a_store_it_cannot_read(checks: Checks) -> None:
    checks.note("")
    checks.note("WHAT HAPPENED — a record that cannot be read is named as unknown, and the rest is still read")
    stamp, between = _product_line_shape()

    def unknown(said: str, record: str) -> bool:
        return any(record in ln.split(": unknown", 1)[0] and ": unknown" in ln for ln in said.splitlines())

    with _checkout() as (copy, env):
        (copy / ".serve").mkdir(exist_ok=True)
        (copy / ".serve" / "capture.log").write_text(
            f"{stamp(_utc(30, 5, 10))}{between}slow request: GET /still-read total=8.50s\n", "utf-8")
        _plant_events(copy, [_event(_utc(30, 5, 11), "captured", "3:117", "Charizard ex")])
        _plant_postings(copy, [(_utc(30, 5, 11), "T7-SKU-NIGHT", "12.34")])
        store = copy / "inventory" / "store.sqlite"
        _, healthy = _what_happened(copy, env, "2026-12-29", "23:10")

        conn = db.connect(copy / "inventory")
        try:
            conn.execute("INSERT INTO events (at, event, position, payload) VALUES (?, 'removed', '9/1', 'not json')",
                         (_utc(28, 5, 0).isoformat(),))
        finally:
            conn.close()
        cards_code, cards_said = _what_happened(copy, env, "2026-12-29", "23:10")

        conn = db.connect(copy / "inventory")
        try:
            conn.execute("PRAGMA wal_checkpoint(TRUNCATE)")
            size = conn.execute("PRAGMA page_size").fetchone()[0]
            page = conn.execute("SELECT rootpage FROM sqlite_master WHERE name = 'price_postings'").fetchone()[0]
        finally:
            conn.close()
        with open(store, "r+b") as handle:
            handle.seek((page - 1) * size)
            handle.write(b"\xff" * size)
        table_code, table_said = _what_happened(copy, env, "2026-12-29", "23:10")

        for side in (Path(f"{store}-wal"), Path(f"{store}-shm")):
            side.unlink(missing_ok=True)
        store.write_bytes(b"t7 this is not a database\n" * 400)
        whole_code, whole_said = _what_happened(copy, env, "2026-12-29", "23:10")
    checks.ok(
        "Charizard ex" in healthy and "T7-SKU-NIGHT" in healthy and ": unknown" not in healthy,
        "(control) a sound store is read, and nothing in it is called unknown", healthy[-900:])
    checks.ok(
        cards_code == 0 and unknown(cards_said, "cards") and "/still-read" in cards_said
        and "T7-SKU-NIGHT" in cards_said,
        "cards that cannot be read are called unknown, and the rest is shown", f"{cards_code}: {cards_said[-900:]}")
    checks.ok(
        table_code == 0 and unknown(table_said, "price-postings") and "Charizard ex" in table_said,
        "a damaged table is called unknown, not shown as empty, and the others are read",
        f"{table_code}: {table_said[-900:]}")
    checks.ok(
        whole_code == 0 and "/still-read" in whole_said and "Traceback" not in whole_said,
        "with a store that is not a database it still answers from the logs", f"{whole_code}: {whole_said[-900:]}")
    checks.ok(
        unknown(whole_said, "events") and unknown(whole_said, "price-postings"),
        "and it says that the store's records are unknown", whole_said[-900:])

    # One read fails at a time, on a checkout with nothing in the window and nothing else wrong.
    with _checkout() as (copy, env):
        _plant_events(copy, [_event(_utc(28, 5, 11), "captured", "9:001", "Another Night")])

        def ask(**more: str) -> str:
            return _what_happened(copy, {**env, **more}, "2026-12-29", "23:10")[1]

        sound = ask()
        manifest = copy / "runs" / "night-run" / "manifest.json"
        manifest.parent.mkdir(parents=True)
        manifest.write_text("{t7 not json", "utf-8")
        os.utime(manifest, (_utc(30, 5, 10).timestamp(),) * 2)
        damaged = ask()
        manifest.unlink()

        runs = copy / "runs"
        runs.chmod(0)
        try:
            closed = not os.access(runs, os.R_OK)
            unlisted = ask()
        finally:
            runs.chmod(0o755)

        bare = copy.parent / "bare-home"
        bare.mkdir()
        no_store = ask(BANCHI_HOME=str(bare))
        made_a_store = (bare / "inventory").exists()

        tools = copy.parent / "tools"
        tools.mkdir()
        (tools / "git").write_text("#!/bin/sh\necho 't7 planted git failure' >&2\nexit 128\n", "utf-8")
        (tools / "git").chmod(0o755)
        no_git = ask(PATH=f"{tools}{os.pathsep}{env['PATH']}")
    checks.ok(
        "nothing in the records for that time" in sound and ": unknown" not in sound,
        "(control) with every record read and none in the window, it says that there is nothing", sound[-900:])
    checks.ok(closed, "(scope) the runs folder cannot be listed")
    for what, said, record, reason in (
        ("a damaged manifest.json", damaged, "run-manifests", "night-run/manifest.json"),
        ("a runs folder that cannot be listed", unlisted, "run-manifests", "PermissionError"),
        ("a BANCHI_HOME with no store", no_store, "events", "the store could not be read"),
        ("a git that fails", no_git, "capture", "t7 planted git failure"),
    ):
        checks.ok(
            unknown(said, record) and reason in said, f"{what} is named as unknown, with the reason", said[-900:])
        checks.ok(
            bool(said) and "nothing in the records" not in said,
            f"with {what} it does not say that there is nothing", said[-900:])
    checks.ok(not made_a_store, "and it makes no store where there is none")


# ----------------------------------------------------------------------------- the browser's lines
#
# `POST /app-log` takes `{"lines": [{"kind", "age", ...fields}]}`. `age` is how old the line is, in ms: the
# Mac sets the time. A press holds `screen control position value paint done`, a load `screen rows net draw`,
# a slow input `screen field ms`, a freeze `screen ms rows`, an error `screen message path stack build`, a
# drop count `screen dropped`.

_APP_ORIGIN = "http://t7-app.localhost:4173"


def _app_log(port: int, payload: dict, *, origin=_APP_ORIGIN, host=None, kind="text/plain;charset=UTF-8",
             timeout: float = 45.0):
    """One batch as a page sends it, a beacon's content type by default. `(status, body)`."""
    import http.client

    headers = {"Connection": "close", "Content-Type": kind}
    if origin is not None:
        headers["Origin"] = origin
    if host is not None:
        headers["Host"] = host
    conn = http.client.HTTPConnection("127.0.0.1", port, timeout=timeout)
    try:
        conn.request("POST", "/app-log", body=json.dumps(payload).encode("utf-8"), headers=headers)
        answer = conn.getresponse()
        return int(answer.status), answer.read()
    except (OSError, http.client.HTTPException):
        return None, b""
    finally:
        conn.close()


def _line(kind: str, age: int = 0, **fields) -> dict:
    return {"kind": kind, "age": age, "screen": "pricing", **fields}


def _lines_with(said: str, text: str) -> list:
    return [ln for ln in said.splitlines() if text in ln]


def _marks_script(marks: Path) -> str:
    """For `T7_FIRST`: note each activity mark, each load average read and each write that holds a batch."""
    return f"""
import os
from store import files
real_write, real_load, real_mark = os.write, os.getloadavg, files.mark_activity
def note(word):
    with open({str(marks)!r}, "a") as out:
        out.write(word + "\\n")
def write(fd, data):
    if b"t7-onewrite" in bytes(data):
        note("write")
    return real_write(fd, data)
def load():
    note("load")
    return real_load()
def mark():
    note("activity")
    return real_mark()
os.write, os.getloadavg, files.mark_activity = write, load, mark
"""


def check_the_browser_lines_reach_the_log(checks: Checks) -> None:
    checks.note("")
    checks.note("THE BROWSER'S LINES — a batch from the page lands in capture.log, at the time it happened")
    cookie = "t7" + uuid.uuid4().hex
    card = "-".join(("T7A", "BC2D", "EF3", "GH4"))
    batch = {"lines": [
        _line("press", 5000, control="t7-onewrite Send Prices", paint=40, done=9000),
        _line("error", 1000, message='t7-onewrite two\nrows and a "quote"', path="/pricing",
              stack=f"Cookie: TCGAuthTicket_Production={cookie}", build="t7-build"),
        _line("load", 0, rows=55614, net=3100, draw=900),
        _line("press", 0, control="t7-onewrite Code", value=card, paint=1, done=2),
    ]}
    with _checkout() as (copy, env):
        env = {**env, "BANCHI_ALLOWED_ORIGINS": _APP_ORIGIN}
        marks = copy.parent / "marks"
        marks.write_text("", "utf-8")
        with _served(copy, env, first=_marks_script(marks)) as (port, up):
            held = marks.read_text("utf-8").split()
            before = datetime.now(timezone.utc)
            status, body = _app_log(port, batch)
            after = datetime.now(timezone.utc)
            took = marks.read_text("utf-8").split()[len(held):]
            box, _ = _ask(port, "GET", "/status", 30.0)
            said = _logs(copy)
            written = len(marks.read_text("utf-8").split())
            _raw(port, (
                b"POST /boxes HTTP/1.1\r\nHost: 127.0.0.1\r\nOrigin: " + _APP_ORIGIN.encode()
                + b"\r\nContent-Type: application/json\r\nContent-Length: 2\r\nConnection: close\r\n\r\n{}"))
            control = marks.read_text("utf-8").split()[written:]
            waits = _app_log(port, {"lines": [_line("press", 0, control="t7-still-waiting", waiting=70000)]})[0]
            waited = _lines_with(_logs(copy), "t7-still-waiting")
        press = next(iter(_lines_with(said, "Send Prices")), "")
        at = _stamp_of(press) if press else None
        answered = ""
        if at is not None:
            local_at = at.astimezone(ZoneInfo("America/Chicago"))
            _, answered = _what_happened(copy, env, "pricing", f"{local_at:%Y-%m-%d}", f"{local_at:%H:%M}")
    checks.ok(up and box == 200, "(scope) the real server came up", said[-900:])
    checks.ok(status is not None and 200 <= status < 300, "a batch with a beacon's content type is taken",
              f"{status}: {body[:300]}")
    checks.ok(
        bool(re.search(r' press screen=pricing .*control="t7-onewrite Send Prices"', press))
        and "paint=40" in press and "done=9000" in press,
        "a press is one line: the time, its kind, its screen, its control in quotes and its times", press or said[-900:])
    slack = timedelta(seconds=2)
    ago = timedelta(seconds=5)
    checks.ok(
        at is not None and before - ago - slack <= at <= after - ago + slack,
        "the Mac sets the time, less the line's age", f"sent {before} to {after}, age 5 s, stamped {at}")
    checks.ok(
        waits is not None and waits < 300 and len(waited) == 1 and "waiting=70000" in waited[0],
        "a press that still waits is taken, and says how long it has waited", f"{waits}: {waited}")
    checks.ok(
        len(_lines_with(said, "two")) == 1 and "rows and a" in (_lines_with(said, "two") or [""])[0],
        "a message with a line break stays one line", str(_lines_with(said, "two")))
    checks.ok("t7-build" in said and "rows=55614" in said, "an error keeps its build and a load its rows",
              said[-900:])
    checks.ok(
        "t7-onewrite Code" in said and cookie not in said and card not in said,
        "a cookie and a code-card code in a browser line are cut", said[-900:])
    checks.ok(
        took.count("write") == 1 and took.count("load") == 1,
        "a batch is one write with one load average", f"{took.count('write')} writes, {took.count('load')} loads")
    checks.ok(
        "Send Prices" in said and "activity" not in took and "activity" in control,
        "a batch is no activity of the owner's, and a change still is", f"batch {took}; a change {control}")
    checks.ok("Send Prices" in said and "/app-log" not in said, "and it has no request line of its own", said[-900:])
    checks.ok(
        "Send Prices" in answered and "net=3100" in answered, "what-happened shows the lines for their screen",
        answered[-900:])

    checks.note("an hour of a busy browser")

    def name(i: int) -> str:
        return "".join("abcdefghij"[int(c)] for c in f"{i:04d}")

    screens = ("pricing", "inventory", "review", "orders", "fulfillment", "shipping", "revenue", "codes",
               "slabs", "capture")
    hour = (
        [_line("press", 0, control=f"Mark Sold {name(i)}", position="Box 3, Card 117", paint=16, done=420)
         for i in range(1800)]
        + [_line("press", 0, control=f"Card search {name(i)}", value="Charizard ex 4/102", paint=16, done=16)
           for i in range(600)]
        + [{**_line("load", 0, rows=55614, net=3100, draw=900), "screen": screens[i % 10]} for i in range(200)]
        + [{**_line("freeze", 0, ms=733, rows=55614), "screen": screens[i % 10]} for i in range(100)]
    )
    with _checkout() as (copy, env):
        env = {**env, "BANCHI_ALLOWED_ORIGINS": _APP_ORIGIN}
        with _served(copy, env) as (port, up):
            began = (copy / ".serve" / "capture.log").stat().st_size
            answers = [_app_log(port, {"lines": hour[i:i + 200]})[0] for i in range(0, len(hour), 200)]
            said = _logs(copy)
            grew = (copy / ".serve" / "capture.log").stat().st_size - began
    kept = sum(len(_lines_with(said, f" {kind} ")) for kind in ("press", "load", "freeze"))
    checks.ok(
        up and all(a is not None and a < 300 for a in answers) and kept == len(hour) and grew <= 512 * 1024,
        "an hour's 2,700 lines are all kept, in half a MB at most",
        f"answers {sorted({str(a) for a in answers})}, {kept} lines, {grew} bytes")


def check_a_bad_batch_is_refused_whole(checks: Checks) -> None:
    checks.note("")
    checks.note("THE BROWSER'S LINES, REFUSED — the same gates as any change, and nothing of a bad batch is kept")
    good = _line("press", control="t7-kept-nowhere", paint=1, done=1)
    refused = (
        ("an unknown kind", {"lines": [good, _line("gossip")]}, {}),
        ("an unknown field", {"lines": [good, _line("press", control="x", t7_unknown="y")]}, {}),
        ("a line over 2 KB", {"lines": [good, _line("error", message="m" * 3000)]}, {}),
        ("another site's page", {"lines": [good]}, {"origin": "http://t7-evil.example"}),
        ("a name that is not this Mac's", {"lines": [good]}, {"host": "t7-evil.example"}),
    )
    with _checkout() as (copy, env):
        env = {**env, "BANCHI_ALLOWED_ORIGINS": _APP_ORIGIN}
        with _served(copy, env) as (port, up):
            answers = [(what, _app_log(port, payload, **how)[0]) for what, payload, how in refused]
            nothing = _logs(copy)
            status, _ = _app_log(port, {"lines": [{**good, "control": "t7-control-line"}]})
            said = _logs(copy)
    checks.ok(
        up and status is not None and status < 300 and "t7-control-line" in said,
        "(control) a good batch is taken and written", f"{status}: {said[-900:]}")
    for what, answer in answers:
        # 404 is a route that is not there, which refuses nothing of a batch.
        checks.ok(
            answer is not None and 400 <= answer < 500 and answer != 404, f"{what} is refused", f"{answer}")
    checks.ok(
        "t7-control-line" in said and "t7-kept-nowhere" not in nothing and "gossip " not in nothing,
        "and no line of a refused batch is written, the good ones beside the bad one neither", nothing[-900:])


def check_the_browser_lines_have_their_own_slot(checks: Checks) -> None:
    checks.note("")
    checks.note("THE BROWSER'S LINES, THEIR OWN SLOT — one at a time, and never a read's or a write's")
    with _checkout() as (copy, env):
        env = {**env, "BANCHI_ALLOWED_ORIGINS": _APP_ORIGIN}
        marks = copy.parent / "marks"
        marks.write_text("", "utf-8")
        first = f"""
import threading, time
from server import capture_server
from store import files
files.LOCK_TIMEOUT_SECONDS = 3.0
for name in ("_slots", "_write_slots"):
    full = threading.BoundedSemaphore(1)
    full.acquire()
    setattr(capture_server, name, full)
real = capture_server.CaptureHandler._body
def body(self):
    if self.path.startswith("/app-log"):
        with open({str(marks)!r}, "a") as out:
            out.write("in\\n")
        time.sleep(0.3)
        with open({str(marks)!r}, "a") as out:
            out.write("out\\n")
    return real(self)
capture_server.CaptureHandler._body = body
"""
        with _served(copy, env, first=first) as (port, up):
            read, read_body = _ask(port, "GET", "/inventory", 30.0)
            answers: list = []
            senders = [
                threading.Thread(target=lambda: answers.append(
                    _app_log(port, {"lines": [_line("press", control="t7-slot", paint=1, done=1)]})[0]))
                for _ in range(4)
            ]
            for one in senders:
                one.start()
            for one in senders:
                one.join()
        seen = marks.read_text("utf-8").split()
    inside = deepest = 0
    for word in seen:
        inside += 1 if word == "in" else -1
        deepest = max(deepest, inside)
    checks.ok(up and read == 503, "(scope) every read and write slot is taken", f"{read}: {read_body[:200]}")
    checks.ok(
        len(answers) == 4 and all(a is not None and a < 300 for a in answers),
        "a batch is taken with every read and write slot full", f"{answers}")
    checks.ok(seen.count("in") == 4 and deepest == 1, "and batches are taken one at a time",
              f"{seen.count('in')} read, {deepest} at once")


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
    check_every_server_line_has_a_time,
    check_a_secret_never_reaches_the_log,
    check_long_and_repeated_lines,
    check_the_server_turns_its_log_over,
    check_a_log_that_cannot_be_written,
    check_the_supervisor_leaves_the_capture_log,
    check_status_shows_stamped_slow_lines,
    check_the_supervisor_line_has_a_date,
    check_the_detached_readers_stamp_their_lines,
    check_what_happened_answers_for_a_time,
    check_what_happened_over_days_and_in_bulk,
    check_what_happened_names_every_record,
    check_what_happened_with_a_store_it_cannot_read,
    check_the_browser_lines_reach_the_log,
    check_a_bad_batch_is_refused_whole,
    check_the_browser_lines_have_their_own_slot,
)
