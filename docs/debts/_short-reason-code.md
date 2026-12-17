---
id:
title: A pricing row cuts the server's reason by its word order
---
## DEBT-short-reason-code — A pricing row cuts the server's reason by its word order

**What.** A Pricing row shows one clause of the server's reason sentence, picked by the position of "; " in it, because the server sends no short reason of its own.

- **Seen.** `pipeline/suggest.py` `_reason` joins trigger clauses with "; " and `review` appends the clause that put a row in Needs You ("capped at your N%" or "at or above $X"). The screen (`app/src/pricingReason.ts` `shortReason`) shows the last clause for a Needs You row and the first for a Suggested row, and rewords the two known last clauses through a small lookup. The whole sentence stays in the row's title and its details.
- **Not fixed because** the redesign of the screen may not change the worklist route (a rendering, layout and copy change only).
- **The fix.** The worklist route sends a short reason code and a short sentence beside the long one. The screen reads them and the cut goes.
- **Closes when** a live row's short reason comes from the server, and `shortReason` is deleted.

**Outcome at risk.** A change to the order or the wording of the server's clauses makes a row show the wrong clause, or a clause with no sense on its own, and nothing fails: the owner reads a wrong reason on a row that asks for their decision.
