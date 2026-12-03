# C9 — The QR is the whole identification, and the OCR half is retired

Ratified by measurement. Section 3 carries the argument. This entry records the decision and what it
overturns.

**The redemption code IS the QR's payload.** Confirmed first-party by reading the official redeemer's
JavaScript bundle. It reads a `2d_code` parameter and feeds the value straight into the redemption form.
The one field that must be exactly right is the thing being sold. It is recovered by arithmetic over
pixels. There is no model call, no network call and no cost.

**Measured on zxing-cpp 2.3.0 at 3840x2160, the rig's frame size: 140 of 140 physically-possible frames, ZERO mis-reads, 87 ms
each.** Three cases are unrecoverable. Ablation against eleven transforms established them: a QR under
about 40 px, a 3.5 px defocus, and glare that clips the symbol to white. All three return nothing.

**C2's OCR half is retired, not deferred,** on three findings:

1. Vision OCR returned **confidence 1.0 on all 24 renders, 10 of them misreads**. It offered a single
   candidate every time. An OCR that is confidently wrong, with no alternative, cannot be an authority over
   a bearer instrument.
2. **Tesseract's character whitelist does not work with its default LSTM engine.** Its maintainers confirm
   this. The whitelist was the mitigation C2 depended on.
3. There is **no published list of code-card SKU strings**, official or community, to fuzzy-match against.
   A GitHub code search for the two examples in the fork's own notes returns zero hits. C2's "build the
   table empirically" would build the only copy in existence. Nobody would keep it honest.

**The decoder is `zxing-cpp==3.1.1`, pinned to the newest release that passes T8.** The venv is Python 3.12,
which every 3.x wheel supports. The pin is a gate: raise it only after T8 passes on the new release.

**OpenCV was declined twice. The first refusal stands.** A first pass tested opencv's two QR detectors on a
benchmark whose frames were at most 1600 px wide. That is not this rig. Re-measured at 3840x2160, opencv scored
72.7% at 211 ms. It scored **0 of 8 on a card filling a quarter of the frame, and 0 of 8 with glare**.
zxing-cpp scored 100% at 67 ms. The 46 MB stays unspent.
