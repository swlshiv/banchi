# C2 — Identification architecture

**SUPERSEDED IN PART. Steps 1 and 2 stand. Steps 3, 4 and 5 are retired.** The QR decode is built
and is the primary path. The OCR half (SKU crop, Tesseract, fuzzy match against a hand-built SKU
table) is NOT built, and should not be. See C9. The cost argument below still holds. It is stronger
now, because the primary path costs nothing.

1. Decode QR locally. Deterministic, and it doubles as an "in frame and readable" check.
2. Use the QR as a fiducial. Its four corners give scale, rotation and perspective for free. Crop the
   SKU relative to the QR bounding box.
3. OCR the crop, `A-Z0-9` whitelist, Tesseract.
4. Fuzzy-match against the SKU table to get set and product type.
5. Low confidence: cross-check the English name line.
6. No match: review queue.

**The SKU table is built empirically.** Scan a few dozen cards across eras. Dump the unrecognized
strings. Map them by hand, once. A couple hundred entries cover everything. Haiku is the fallback for
unknown SKUs only. It has the same shape as the singles variant ladder.

On the primary path the cost is effectively zero. Haiku on every card would cost ~$0.002 a card. That
is 1–2% of a code's retail value. It is tolerable, but unnecessary.
