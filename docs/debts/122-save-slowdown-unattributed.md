## DEBT122 — slow saves after the set-hint fix and slow reads are not attributed

**What.** The set-hinted save's cost is fixed. Slow saves after that fix, and slow reads, have no measured cause: a logged total is often far above the same read on a copy.

- **Reading a slow line.** Every `slow request:` line carries the request's own processor seconds (`cpu`), the machine's `load` and the server's `major_faults`. A total far above `cpu`, with no slot or lock wait, is the machine and not the request.

- **Measured.** On this checkout a capture into a 4500-card box cost 308 ms before the fix and 47 ms after, and `GET /capture/sitting` cost 2.3 s there. 60 captures into a near-empty box cost 29 ms (captures 21 to 30) and 104 ms (captures 51 to 60), median, with no trend. The set-hint parse was the cause of the 2.8 to 4.2 second saves, fixed in `c57862b40`. Of the 31 slow `POST /capture` lines logged after that fix (2.0 to 14.3 s), none is attributed: they spread over upload, photo, allocate, commit, answer and decode. The first set-hinted save after a restart still parses every export once (DEBT125).
- **Cause not read.** What makes the owner's unattributed saves dearer than the same save on a copy: machine load, disk speed, or the owner's data. The slow `POST /capture` line logs the save's stages as `phases=` (`server/capture_server.py` `_phase_line`), and the phase that holds the seconds is not yet named.
- **Lead, measured on the owner's Mac while idle.** Swap is 18,245 of 19,456 MB used, 1,355,231 pages sit in the compressor, 7,874 pages are free (24 GB of RAM, 16 KB pages), and swapins total 364 M since boot. The capture server's resident size is 5.4 MB, so it is almost wholly paged out, and each request waits to be read back first. This could fit the unattributed slow saves and the slow `/status`. Not proven for the sitting itself: no swap reading was taken during it.
- **Owner.** shivinate7. **Fix by.** the next sitting after this merges.
- **Outcome at risk.** Saves that slow as a sitting grows freeze the operator's hand-fed run.
- **Closes when.** A sitting's slow lines are read, and the phase that holds the seconds is fixed or ruled out.
