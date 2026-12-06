## DEBT99 — the empty-slot check still takes about 7 ms an uncached photograph

**What.** The empty-slot check reads each photograph that has no cached answer at full size, before the quote is printed. `cli/cmd_identify._run` reads them through `identify/match.py` `luminance_p99_all`, which `_run` calls directly. The check runs before the dry-run quote can skip it, so a dry run pays for the whole pass.

- **Measured** on 2,500 synthetic 3840x2160 JPEGs (real card art on a noisy mat, not rig photographs), `identify --engine haiku --dry-run`, 15 cores: 119 s (47.7 ms a photo) before; 63 s with the exact histogram read; 18 s (7.3 ms a photo) with it on 4 threads. `match.read` no longer repeats the luminance read of a frame the dark pass read (6.3 ms a photo on 4 threads, measured on an empty index). A frame that is not dark is still opened once at the crop, which is the free reader's own read and not this debt's cost.
- **Left:** the JPEG entropy decode, about 13 ms a photo of CPU at any scale (a 1/8-scale draft still takes 13 ms), so more threads are the only lever left. The half-size read was measured and dropped: it saves about 4 ms and can dilute thin bright lines.
- **Result:** a dry run over 2,500 new photographs waits about 18 s before it prints a quote.
- **Not fixed because** the check is correct and catches the empty slots it was built for. Only its cost is left.
- **Closes when** a measured dry run over 2,500 uncached photographs takes a few seconds, on rig photographs. Options: more threads, or no check in the dry run (the quote then counts empty slots as sends).
- **Points to** D1 (capture is dumb, batch identifies later). The check is a free step that runs before any paid send.

**Note: card 2/95.** Haiku named a black photograph "Mewtwo ex" at high confidence. The owner says the card was not a Mewtwo. The dark check before any paid send now catches this class: a dark photograph is queued as an empty slot and is not sent.

**Outcome at risk.** The owner waits about 18 s for a quote on a 2,500-card new box, and may press without one.
