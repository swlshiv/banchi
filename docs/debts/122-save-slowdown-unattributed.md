## DEBT122 — the owner's 2 to 4 second saves and slow reads are not fully reproduced

**What.** The save's whole-box reads were fixed and counted, but the owner's `POST /capture` lines of 2 to 4 seconds were not reproduced on a copy of the store, so part of that cost has no measured cause. Slow reads have the same gap: a logged total is often far above the same read on a copy.

- **Reading a slow line.** Every `slow request:` line carries the request's own processor seconds (`cpu`), the machine's `load` and the server's `major_faults`. A total far above `cpu`, with no slot or lock wait, is the machine and not the request.

- **Measured.** The owner's server log (`.serve/capture.log`, 150 slow `POST /capture` lines, 2.2 to 4.3 s) shows `slot_wait=0.00s` and `lock_wait=0.00s` on every one: the time is in the save itself, in a store with a box of about 1300 cards. On this checkout a capture into a 4500-card box cost 308 ms before the fix and 47 ms after, and `GET /capture/sitting` cost 2.3 s there. 60 captures into a near-empty box cost 29 ms (captures 21 to 30) and 104 ms (captures 51 to 60), median, with no trend. None of these reaches 2 s.
- **Cause not read.** What makes the owner's save 10 to 40 times dearer than the same save here: machine load (the log also shows `GET /status`, a 6 ms read here, over 2 s 68 times), disk speed, or the owner's data. The slow `POST /capture` line logs the save's stages as `phases=` (`server/capture_server.py` `_phase_line`).
- **Lead, measured on the owner's Mac while idle.** Swap is 18,245 of 19,456 MB used, 1,355,231 pages sit in the compressor, 7,874 pages are free (24 GB of RAM, 16 KB pages), and swapins total 364 M since boot. The capture server's resident size is 5.4 MB, so it is almost wholly paged out, and each request waits to be read back first. This fits the zero-wait 2 to 4 s saves and the slow `/status`. Not proven for the sitting itself: no swap reading was taken during it.
- **Owner.** shivinate7. **Fix by.** the next sitting after this merges.
- **Outcome at risk.** Saves that slow as a sitting grows freeze the operator's hand-fed run.
- **Closes when.** A sitting's slow lines are read, and the phase that holds the seconds is fixed or ruled out.
