# D323 — The photo backup runs once, and never overwrites a good copy

The photo backup runs once, when the owner asks, and a bad copy never replaces a good one.

Kind: process
Home: scripts/backup-daily.py

**The owner ruled it** (waiting-page item 60). The backup to the iCloud Drive
folder `Banchi backup` runs when the owner asks, through `make backup`. No nightly job is installed:
`make backup-agent` stays in the Commands block and is not run.

**A later bad copy never replaces an earlier good one.** A photo already in the backup is never
overwritten; a difference is counted and the run ends `failed`. Each store copy is dated and kept,
and is checked with `PRAGMA integrity_check` before it lands. A `--verify` pass compares each file's
SHA-256, source against backup. `scripts/backup-daily.py` holds these three, and DEBT67 (capture
photographs exist in one place) describes them.

**What cannot be made again is copied with the photos:** the typed prices, the codes, the send
receipts, the markdowns and the runs. A changed one replaces its backup copy, and the replaced copy
is kept under `earlier/<date>/`.

**Reopen** if the owner wants a schedule again, or a second copy off iCloud.
