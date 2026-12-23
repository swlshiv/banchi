# Known gaps, deliberately unfixed

Each file here is one finding. A finding is recorded and not repaired. It says what is wrong,
what it costs, and why nobody fixed it. A green `make docs-audit` means only that the checks
which exist have passed. These entries name what those checks do not cover.

This is not a backlog to burn down on sight. An entry leaves when someone argues that it should, or
when its gap closes. A closed entry is deleted, and history lives in version control. A number is
never reused, so each gap in the sequence is a deleted entry. The gaps are:

```
1, 4, 5, 10, 12, 13, 15, 16, 17, 18, 21, 24, 25, 28, 29, 35,
36, 37, 40, 42, 43, 45, 47, 49, 51, 52, 53, 54, 55, 56, 57, 58,
66, 71, 72, 73, 74, 76, 78, 79, 80, 81, 87, 88, 92, 93, 94, 95,
97, 98, 105, 107, 108, 111, 116, 117, 127, 128, 131
```

## How to find one

- **By id.** A file is named `<zero-padded number>-<slug>.md`, and a glob sorts it into
  corpus order. Entry 11 is `011-...`. Cite an entry as `DEBT<n>`, never by path and never as
  a bare `§<n>`.
- **By the index below.** `make docs-audit` reconciles it against the files, in both
  directions.

## How to add one

A branch writes `_<slug>.md` under this folder. The file opens with a frontmatter block, which holds an
empty `id:` line and a `title:` line, and then `## DEBT-<slug> — <title>`. The first paragraph after that line
opens with `**What.**` and one plain sentence that says the gap. The records page takes its gist from that
sentence, and the shared records build fails on a debt without it. The branch cites the file as `DEBT-<slug>`.
`make merge` claims the number, renames the file to `<n>-<slug>.md`, fills in `id:`, rewrites every citation, and
rewrites the index. A branch never picks its own number.

## Index

```
DEBT2 The map's reach
DEBT3 The claim chain
DEBT6 T7 leaves two capture-server facts unchecked
DEBT8 Recorded and correctly unfixed
DEBT9 The sigil check matches text, so a renamed local walks past it
DEBT11 A writer parked on the store lock still holds a request slot, and the heavy lock-free reads wait behind it
DEBT14 A pooled card reaches the pricing table and the box walk, and `located` suppresses the label everywhere and the photograph nowhere
DEBT19 The revert guard is exact, and three shapes of reversal walk past it
DEBT20 Two liveness oracles read a pid, and a recycled one lies to both
DEBT22 A control shrunk inside its own sticky bar is invisible to the thumb-floor sweep
DEBT23 A sale fixture that moves after the press is only wrong sometimes, so no check can flag it
DEBT26 The Intelligent Mail barcode encoder is written, correct against the Postal Service's own examples, and parked on a branch
DEBT27 `Fulfillment.tsx`'s store-wide `GET /inventory` browse is argued and left
DEBT30 The copies panel flash guard is shelved by owner ruling
DEBT31 The path guard never reads code, so a decision cited by path in a comment goes unchecked
DEBT32 The archive sweep is scheduled, and only runs on a day the Mac is on
DEBT33 An answered queue entry can never resurface, even when it is wrong
DEBT34 Categories and products never expire, on a membership claim this store cannot re-check on its own
DEBT39 the public demo refuses every box map move
DEBT41 Pricing never offers "Make this the rule"
DEBT44 pokemontcg.io is deprecated (ends 2027-03-01), and `pipeline/stockimages.py` does not call it today
DEBT48 code-side mechanization left open
DEBT50 git and gh CLI traps hit from this checkout
DEBT59 an unreadable live submission claim has no way out on screen
DEBT60 the demo builds with Hide unpullable forced off
DEBT61 build proposals are still open
DEBT62 the demo photos are about 180 MB of plain git, and the owner left them there
DEBT63 T1 has never been compared with TCGplayer Scan & Identify
DEBT64 the collector number's printed total is not cross-checked against the local catalog
DEBT65 the number-corner crop is sent only on a retry
DEBT67 capture photographs exist in one place
DEBT68 the posted-price history has no screen
DEBT69 the daily price read skips some runs, "moved since listing" needs an archive bucket, and no live price is pushed automatically
DEBT70 realized prices inform no listing rule
DEBT77 every phone-width spec is off
DEBT82 The Fulfiller's boxes slide once when the Pick list lands
DEBT83 Off-screen rail tiles still cost a little per capture
DEBT84 The public demo's first screen sits just under its byte budget, and its time on a slow network is unmeasured
DEBT85 The read-budget check proves some routes on their miss path only
DEBT86 Capabilities written twice that have not drifted yet
DEBT89 the send bar draws, then disappears, with zero runs or a failed load
DEBT90 a send notice joins the bar after the worklist lands
DEBT91 the send press widens when the worklist lands
DEBT96 Fulfillment still shows the owner's photo first
DEBT99 the empty-slot check still takes about 7 ms an uncached photograph
DEBT100 the free number reader for same-art printings is shelved
DEBT101 a sent copy whose SKU left the live export is refused every time
DEBT102 a send writes its import file outside the store lock
DEBT103 A nightly sweep that stops still ends the job with exit 0
DEBT104 a death between an Unhold's receipt write and its store commit leaves the mark without the change
DEBT106 a package install in design-check can fail a shard on a mirror stall
DEBT109 the assertion after Escape goes red on the CI runner, and the cause is unread
DEBT110 the merge-speed guard's 10 s wall-clock backstop can fail on a loaded machine
DEBT113 three design-check tests went red once on main, with no cause read
DEBT114 the waiting-page scan misses some address and credential shapes
DEBT115 a new copy's tick on the pricing list outlives a change to its price
DEBT118 a new code file with no map line passes the commit and fails only in make check and CI
DEBT119 a stale list makes a network fault look like an unknown set
DEBT121 a hold take-off writes a price with no posting
DEBT122 the owner's 2 to 4 second saves are not fully reproduced
DEBT123 a card retired as lost has no screen that takes it off TCGplayer
DEBT125 each export fetch keeps a new copy of the whole catalog
DEBT126 the pre-commit code-layout check passes lowercase, spaced and en-dash code shapes, and skips added lines that start with two plus signs
DEBT129 the compliance scorecard rewrite drops its STALE003 marks, so tree-cites reds every PR
DEBT130 an ste-disable-line STALE003 mark silences its whole line, and nothing limits marks to gitignored cites
DEBT132 One byte that is not UTF-8 in .env stops every read of the file
DEBT133 The live export follows a same-host redirect to plain http with the cookie
DEBT134 No TCGplayer login-page sample tells a login page from a maintenance page
DEBT135 The sign-in press has had no live run
DEBT136 No check fails when a warning covers a control
```
