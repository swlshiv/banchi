# C3 — Data model

**AMENDED (C9): the redemption limits below are SOFT, not hard caps.** Past a limit, a code grants a
small amount of in-game currency instead of the product. It is not refused. The figures are otherwise
confirmed against the official FAQ.

Fungible pool inventory. The code string is the natural primary key. That gives free dedupe and
structural protection against double-selling. Atomic dequeue on order assignment.

Per-code audit trail: source, `scanned_at`, capture photo, SKU, `order_id`, buyer, `delivered_at`.

Product type matters as much as set. Redemption limits: booster 400, Build & Battle 25, precon deck 4,
other products 4 (or 1 if only cosmetic). `BST` will dominate the pile. Non-`BST` codes are the scarce,
high-value ones, and they must be separated out.
