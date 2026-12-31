## 11 — A long write keeps its slot, and enough slow or waiting requests fill the pool

**What.** The capture server bounds what executes by slots and its threads by pool size. A slot is kept while an answer is made, not while its body is sent. Enough requests that wait, stop part way, or take a reply slowly fill the pool.

**What is bounded.** `server/capture_server.py` serves on `class CaptureServer(ThreadingHTTPServer)`
with `request_queue_size = 128`. A `ThreadPoolExecutor` of `POOL_WORKERS = 32` runs one request per
worker. Every response sends `Connection: close` from `end_headers`, 304 included. A worker therefore
lives for one request and never for one keep-alive connection. `CaptureHandler.timeout = 15` bounds
each read and each send of one piece of a reply (`SEND_PIECE_BYTES`, 64 KB). `REQUEST_SLOTS = 4`
bounds executing reads and the read-only POSTs. `WRITE_SLOTS = 4` bounds every other write, so a
write never waits for a read. A POST is read-only when it is in `NOT_A_CHANGE_POSTS` and not in
`WRITING_NOT_A_CHANGE_POSTS`. The second list holds the live check, which writes the store and is
not the owner's change. A slot is taken after the request
head is read, and after the body of a POST, PUT or DELETE. It is taken before the request counts as in
flight, so the supervisor's drain never waits on a queued request. It is freed when the answer is
whole, before its body is sent. The request stays in flight until the reply has ended.

**The wait.** It counts from when the request reaches its pool: in line for a worker, then for a
slot. The limit is `files.LOCK_TIMEOUT_SECONDS`, and the refusal is `server_busy` (`photo_busy` in the
lane). What a request spent in line comes off its first wait for the store lock. A request that waited
longer than the limit for a worker is served when a place is free, and refused when none is.

**The lane.** `PHOTO_SLOTS = 4` bounds a second pool of four workers with its own semaphore and its
own refusal, `photo_busy`. It carries what needs no store lock. `PHOTO_LANE_PREFIXES` holds `/photo/`,
`/assets/` and `/pipeline/match/sweep?keys=`. `PHOTO_LANE_EXACT` holds `/status`, `/queues`,
`/capture/sitting`, `/games` and `/pipeline/match`. The cost of `/queues` and `/capture/sitting` on a
store of 2,500 cards is unmeasured. `photo_lane_path` is the one predicate. One sorter thread peeks
each connection's request line and picks the pool. A partial request line of under 64 bytes goes to
the slot pool. `_dispatch` bounds by the parsed path, so a wrong sort costs a lane and never the bound.
A fault in the sorter degrades the server to the slot pool alone.

**Why 4.** GIL-bound work slows down as concurrency rises. On the owner's store the sweep gave 53
requests per second at one slot and 12 with no bound. The value is 4 and not 1 because one slow answer
would stall every read. The lane sweep was flat from 2 to 16 for throughput. The `/status` probe
collapsed at 16.

**The gap.** A figure is measured on a copy of the owner's store. The rest is read from the code.

- A write that waits on the network or the store lock keeps its write slot. Four such writes make
  every other write wait. A live check keeps its write slot through its fetch, and a second check
  that waits for the first keeps one too.
- `POOL_WORKERS` requests that wait for a slot, stopped part way through their head or body, or take a
  reply slowly, fill the pool. The next request waits for a worker, a write included: with the pool
  full of slow and waiting reads, a sale took 21.5 s.
- 32 silent connections hold a request for about 15 s.
- A sale behind four large reads takes 0.66 to 2.14 s.
- The photo pool has four workers. Four clients that send a whole photo request line and no end of
  headers fill it for `CaptureHandler.timeout`. Four slow replies fill it too, until one ends.
- A write's body is in memory while its request waits for a slot, and a reply's body while it is sent.
  The worst case is one of each per worker.

**Lock-free has one exception.** The first open after a schema upgrade, a legacy import or a
NULL-cid repair takes the lock (`db.connect`'s `_ensure_schema`, `_upgrade` and `_repair`). A
lane read can wait then too.

**How to measure it now.** A request over `SLOW_REQUEST_SECONDS` (2 s), counted from when it reached
its pool, writes one line to the server log, starting `slow request:`. It gives the route, the total,
the time in line as `slot_wait` with its slots (`read`, `write` or `photo`), the store lock wait, and
`supervisor_busy`. That field reads `app-build`, `app-change`, `sync`, `restart` or `source-change`
from `.serve/busy`, which the supervisor writes while it works. A stall with a high `slot_wait` is
this gap. A stall with a high `lock_wait` is another job that holds the store. A stall with
`supervisor_busy` set is a rebuild or a sync. A high total with none of these is the upload, the
request's own work, a slow reply or the machine: a `cpu` near the total is the work, and a small one
beside a high `load` or `major_faults` is the machine. `make status` prints the last five under
SERVING. The line holds no query string and no card data.

**Proof.** In `harness/tests/t7/server_lanes.py`: `check_request_slots` proves the slot bound, the
thread bound, the refusal over the shipped pool, the in-flight order, that a write does not wait for
reads, and that an unfinished body holds no slot. `check_lockfree_lane` parks real writers on a held
store lock and requires `/status`, `/queues`, `/capture/sitting`, `/games` and `/inventory` to answer
200 within 3 s. It does not probe `/pipeline/match` or the sweep prefix under that lock.
`check_slow_request_line` proves the line and the time in line.
`check_photo_lane_threads_and_faults` proves the lane's thread bound, the sorter's degrade and that
stalled clients hold up no read. `check_connection_close` proves that a long reply arrives whole.
`harness.tests.t7.engine_pick.check_match_route_lane` proves only that `photo_lane_path` sorts
`/pipeline/match` into the lane and `/pipeline/match/prepare` out of it. `check_photo_lane` proves the
lane's own bound and refusal.

**A wedge is not fixed by a restart.** Never restart the owner's server. `make launch-agent` keeps
it alive over a real store, and a kill with a write in flight is not survivable. `make
design-check` on a fleet of browsers is the known trigger. Run the full suite once, at the end.
