### T3 — Join coverage

For a batch of identified cards, every card matches exactly one fixture row for its resolved condition string. Report unmatched in **both** directions before any output is written.

Required cases:
- Secret rares where the number exceeds the denominator (`161/159`)
- Blank-`Number` rows (name-matching fallback)
- Names with apostrophes and ampersands (`Billy & O'Nare`)
- 7 identical cards → one row, `Add to Quantity` = 4, 3 recorded as backstock
- Multi-set key collisions: a key that maps to rows in two `Set Name`s resolves by the sidecar set hint. Without the hint, it reviews as `set_ambiguous`. Non-colliding keys are left untouched.
- The condition scope (D137): against a WIDE export, one carrying Lightly Played through Damaged, the catalog holds only this game's Near Mint strings and `Unopened`. No number loses a finish. A number stocked in one finish resolves `catalog_forced` rather than queueing. Asserted against the wide fixtures on purpose. The Near-Mint-only `SOURCE_FIXTURE` cannot see this rule. It was green through the ten days the real catalog carried every grade.

- **Pass**: zero unmatched, or every unmatched card reported both ways and routed to a standing queue with its position, before any output is written

Output is **not** suppressed by a non-empty queue (batch script v2 §5.6). An unresolved card sits at a known position in a box. It is not lost, and it is not urgent. Holding 400 good cards hostage to 7 ambiguous ones is the wrong trade. The pass criterion requires that the report and the queue file both exist *before* the emitter writes anything. A card may leave the pipeline unlisted, never unrecorded. `emit_import` enforces it by refusing to write while any unmatched card has not been routed.

- **Copies out is a quantity, never a set of positions (D147, D59).** `_check_committed_from_counts` pins how the store's per-SKU counts bound a send. Copies of one SKU are one pool. Unsent is copies on hand minus copies out (`pipeline/sendguard.py` `unsent`), and no copy is marked as the listed one. A sold copy does not shrink what its SKU may list.
