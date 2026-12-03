# C1 — Card anatomy, verified on physical cards

The face side carries everything needed. Single-sided capture, no flipping.

- **QR code** decodes to `https://tcg.pokemon.com/en-us/tcgl/#redeem?2d_code=<CODE>`. The payload is
  the code only, with no set or product metadata.
- **Printed code**, format `XXX-XXXX-XXX-XXX`.
- **Product SKU** printed directly above the code: `EN` + set code + product suffix. Observed:
  `ENME1BST` (Mega Evolution booster), `ENSV8P5BST` (Prismatic Evolutions booster). This is the
  identification key.
- **Plain-English name line** at the bottom ("Scarlet & Violet—Prismatic Evolutions"). It is a
  secondary cross-check only. Em-dashes and spaces make it a worse OCR target.
- **Reverse art is useless.** Five randomized designs, set-independent, across the whole modern
  range.
