## DEBT-save-slowdown-unattributed — the owner's 2 to 4 second saves are not fully reproduced

**What.** The save's whole-box reads were fixed and counted, but the owner's `POST /capture` lines of 2 to 4 seconds were not reproduced on a copy of the store, so part of that cost has no measured cause.

- **Measured.** The owner's server log (`.serve/capture.log`, 150 slow `POST /capture` lines, 2.2 to 4.3 s) shows `slot_wait=0.00s` and `lock_wait=0.00s` on every one: the time is in the save itself, in a store with a box of about 1300 cards. On this checkout a capture into a 4500-card box cost 308 ms before the fix and 47 ms after, and `GET /capture/sitting` cost 2.3 s there. 60 captures into a near-empty box cost 29 ms (captures 21 to 30) and 104 ms (captures 51 to 60), median, with no trend. None of these reaches 2 s.
- **Cause not read.** What makes the owner's save 10 to 40 times dearer than the same save here: machine load (the log also shows `GET /status`, a 6 ms read here, over 2 s 68 times), disk speed, or the owner's data. The server cannot say, because `slow request:` splits the total into slot wait and lock wait only.
- **Owner.** shivinate7. **Fix by.** the next sitting after this merges.
- **Outcome at risk.** Saves that slow as a sitting grows freeze the operator's hand-fed run.
- **Closes when.** A slow save's log line names its phases (decode, name, lock, store, photo, answer), a sitting's slow lines are read, and the phase that holds the seconds is fixed or ruled out. DEBT108 holds the browser half.
