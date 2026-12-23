# Nested states are never reviewed: why the landing pages are good and the states under them are not

Claim tested: each screen's landing page is well built, and anything opened under it (sheet, popout, expanded list, detail, error, empty state) gets ugly fast.
Verdict: confirmed on the process side, partly measured on the pixel side. Sources: this checkout at the main head, the parent session's Pricing shots, three read-only agents (state count, stale decisions, outside survey). The live shots at 1440 and 820 in both themes were not taken: the machine stayed over the load brake for 540 seconds and the demo build never started. Those reads are **unknown**, not clear.

## 1. The count: 14 landing pages reviewed, 139 nested states mostly not

A state means one thing a press opens: a sheet, modal, popover, disclosure, expanded list, detail view, inline editor, error, refusal, empty state, or a toast with Undo.

| Screen | States | Shot or layout-asserted | Behavior only | None | Unknown |
|---|---|---|---|---|---|
| Capture | 8 | 1 | 3 | 2 | 2 |
| Review (with the runs sheet) | 27 | 11 | 3 | 4 | 9 |
| Pricing | 19 | 5 | 4 | 2 | 8 |
| Orders | 19 | 3 | 4 | 3 | 9 |
| Shipping | 6 | 2 | 0 | 1 | 3 |
| Sales | 7 | 2 | 0 | 1 | 4 |
| Inventory | 22 | 5 | 3 | 5 | 9 |
| Codes (dormant) | 9 | 0 | 0 | 7 | 2 |
| Slabs | 6 | 0 | 2 | 0 | 4 |
| Cards to Pull | 4 | 1 | 0 | 0 | 3 |
| Kit gallery | 9 | 4 | 1 | 2 | 2 |
| Product | 3 | 0 | 1 | 0 | 2 |
| **Total (a floor)** | **139** | **34 (24%)** | **21** | **27** | **57** |

Home and Runs have none (Runs redirects into Review). The shell adds 6 more, counted once: 3 shot, 2 behavior only, 1 unknown.

How far to trust it: "shot" is a heuristic. A state counts when a spec that loads the screen names the state's own class or title and also makes a layout or look assertion. That assertion may be about something else on the page. The 57 unknowns are states whose trigger or test could not be read. The count is a floor: the shared Filters sheet is missing on five screens, and the five largest screen files were read in part. Re-reading the unknowns is the first follow-up. Against that, all 14 landing pages are covered by every sweep.

The manifest `scripts/views.txt` lists 12 views. All are landings. Its one nested row, `revenue-mix`, loads by URL, not by a press. None of the 139 states is in it.

## 2. Causes in the process

Each suspect from the brief, with the evidence.

| Suspect | Verdict | Evidence |
|---|---|---|
| Reviews shoot only resting states | **Confirmed** | `app/tests/routeSweep.ts` header: "WHAT NO SWEEP READS ... No sheet, modal, popover, toast, drawer or the palette is opened". The sweep carries text-checks, copy-checks, page-edge, themes, wide and button-stack. Skill `design-review` step 1 captures "each changed page", meaning a route. `scripts/views.txt` is landings only. |
| Mockups draw only landings | **Partly confirmed** | The `designer` agent draws "one HTML mockup per screen" and `design-explore` culls whole screens. The designer file allows state deep links (`#s=empty`, `#s=error`) but nothing requires them. Whether past mockups drew nested states is unmeasured. |
| Sheets became the default answer | **True in effect** | The kit offers `Sheet`, `Modal`, `Popover`, `ConfirmSheet`, `Dialog` and no in-place expand primitive. D291 (Runs folded into Review) put a whole screen into a sheet, with the composer modal mounted inside it. |
| No tokens or components for nested states | **Confirmed** | `app/src/*.css` and `app/src/kit.css` hold 63 `z-index` declarations. They are raw numbers (1, 2, 3, 5, 20, 25, 30, 40, 60, 61, 62, 65, 70, 80, 90, 100) with no `--bn-z-*` scale. The kit has no `Disclosure`, expand row or long-list primitive. Four hand-written `<details>` sit in `CaptureScreen.tsx` alone. `docs/DESIGN.md` has a table for what a sheet is for and no rule for a long list in place. |
| Guards exist but guard motion, not looks | **Confirmed, a fifth cause** | Stability and press (D313), cursor, edge and button-stack specs all assert motion or alignment. Nothing asserts overlap, clipping or reach for a nested state. The two layout checks in lane `pricing-needs-today` are the first that do, and they run on landings. |

Concrete case, from the parent's shots of Pricing: the open-in-place list draws over the table under it and cuts at fifteen rows with a fade, and the side sheet is one unbounded column of the same names. Both are the same defect: a list of hundreds has no designed home, so each pattern failed in its own way.

Lane `pricing-needs-today` reported its two checks red on today's Pricing (overlap: the send-names list covers "Refresh Now"; clip: item names cut with no ellipsis at 820 coarse pointer). The same checks also hold 6 pending findings on Capture and 4 on Revenue.

## 3. What exists outside

Sources: `https://atlassian.design/foundations/elevation`, `https://atlassian.design/components/modal-dialog/usage`, `https://primer.style/product/components/dialog/guidelines/`, the Radix popover page, the shadcn sheet and drawer pages, and the Playwright, Storybook and axe docs. None shows a version date. Facts that matter:

- Atlassian (elevation page): a named layer scale with one z-index per layer (inline dialog 300, popup 400, blanket 500, modal 510, flag 600, spotlight 700, tooltip 800). Modal only for an immediate task, one at a time, never a dialog from a dialog.
- Primer (Dialog guidelines): a dialog is for one context, more than two nested is discouraged, content a person must link to goes on a page, and no side sheet that stays interactive or holds create or edit forms. This agrees with the owner's ruling.
- Radix and shadcn give mechanisms (`data-state`, collision props), not usage policy. Material 3 could not be read (unknown).
- None of the five publishes an "every component in every state" matrix in the pages read.
- Tools, none needs a model, all free except Chromatic's paid tier: Playwright `toHaveScreenshot`, `toMatchAriaSnapshot`, `@axe-core/playwright`, Lighthouse flows in snapshot mode, `stylelint-declaration-strict-value` for z-index, Storybook with the Vitest addon (the old test-runner is deprecated), `gremlins.js` (random clicks, no layout oracle), `boxy-layout` (clip and overlap linter, new, maturity unverified). Nothing judges "ugly". A pixel diff only reports change from a baseline that may be ugly.

### Agentation

Cause found in this checkout: `.mcp.json` runs `scripts/notes-mcp.py`, which exits 1 with "agentation-mcp is not installed. Run: python3 scripts/notes-mcp.py --install" because `scripts/notes-mcp/node_modules` does not exist here. Claude Code sees the exit as CONNECTION_CLOSED. Each checkout needs the install once (`npm ci --ignore-scripts`, a registry fetch, per `docs/specs/critique-tools.md`). Not run, since this lane only reads. The upstream guess (npx without `-y`, Node below 20, port 4747 held) does not apply: the launcher pins a version, Node is v26 and the port is per checkout (6373 here). The spec records that Agentation's line numbers are unreliable and its file can name the wrong component; React Grab gives the right file and line.

## 4. Ranked plan of mechanical fixes

Cost words are effort, not time (no measured range exists). "Model" says whether the check needs one.

1. **A nested-state registry, opened by one sweep, with the two layout checks run on every state.** One table of states (screen, trigger, fixture or held read that provokes it), discovered where possible rather than typed: every `summary`, `[aria-expanded]`, `[aria-haspopup]` and each kit `Sheet`, `Modal`, `Popover` mount. The sweep opens each at 1440 and 820 in light and dark, then runs overlap, clip, off-screen, zero-size and "more than one layer deep" checks, plus axe. Reuses the lane's two checks and the `routeSweep.ts` settle logic. A `docs-audit` row fails a state in the source that has no registry entry, so coverage cannot rot (the same argument `routes.ts` already makes for screens). Cost: high once (the 139 triggers, the failure states need held or refused reads, which the repo has as `heldPress` and the capture seal), low after. Catches: overlap, clipping, unreachable or covered controls, nested layers, axe violations. Misses: ugliness, density, hierarchy. Model: no. `scripts/views.txt`, the `designer` brief and `design-review` step 1 then take each screen's state list from the registry, and `routeSweep.ts` reads nested copy (D284).
2. **A layer scale and a lint for it.** `--bn-z-*` tokens (page, sticky, popover, sheet, modal, toast, tooltip), a docs-audit or Stylelint row refusing a raw `z-index`, and a sweep assertion that the overlay stack is at most one deep (the runs sheet plus composer modal fails it today). Cost: low to medium, mostly 63 declarations to move. Catches: stacking bugs, nested overlays. Model: no.
3. **Kit primitives for what nested states hold, and a "which one" table.** `Disclosure` (in place, owner ruling), `ListPreview` (a long list shows N rows with a count and "Show all", then grows the page, never an inner scroll box or a layer), and a DESIGN.md rule table in the style of Atlassian's and Primer's guidance. Extend `make kit-adoption` to refuse a hand-written `<details>` and a hand-rolled list cap. Cost: medium. Catches: one-off patterns, which is where the Pricing list went wrong twice. Model: no.
6. **Unblock Agentation here** (`python3 scripts/notes-mcp.py --install`, a registry fetch; ask first). Cost: low. Gives the owner a way to point at a state and get a component chain. Model: the session reads the note, the tool itself needs none.

## 5. Decisions most likely stale or harmful, ranked

Under the stale-decision protocol: each names what it protected, what it now costs, and a proposed fix. Every cost is **unmeasured** unless stated. Nothing is rewritten here. The owner rules.

3. **D291, Runs folded into Review.** Protected: one place for runs. Cost: the composer modal mounts inside Review's sheet (`app/src/RunsComposer.tsx`, `app/src/kit/overlay.tsx`), a nested overlay the owner has now ruled out. Fix: past runs and "Check first" become in-page steps.
5. **D278, one product view, two frames.** Protected: the product view reachable from every screen that draws a product name, and a pasteable link. The owner picked the hybrid over "link every name" and over "fold into one sheet", so a fix that retires the sheet frame would reverse that choice in part. Cost: `app/src/ProductHistory.tsx`'s sheet opens over any screen and can sit on top of another layer (unmeasured). Fix: ask whether the sheet frame still earns its place now that sheets are out. Guard for the link half: `ProductLink` in `app/src/kit/data.tsx`.
6. **D289, the walk list owns the rail.** Protected: the review measured a 183px list window at 1440 by 900, a rail that ran below the fold, and 720 drawing the phone layout. Held by `app/tests/inventory.spec.ts` and `app/tests/wide.spec.ts` (name only, unread). Cost: a list of three and a half boxes that scrolls inside the rail. Low rank: it is a measured fix to a real defect, and its scroll box is a rail, not a nested state. Fix: leave it unless the registry sweep finds a defect there.
8. **D275 and D272, the page scaffold.** Cost: overlay content sits outside `Page`, so none of its guards reach it. Fix: a scaffold rule for layers, or narrow the scope. Guards: `scaffold.spec.ts`, `kit-adoption`.

Not read in depth: D095 (the shell is rail, palette, reference sheet), D195 (stacked same-role buttons share a width) and D123 (design to the column, not to zoom). Their first paragraphs read as holding, not harmful. The ranking above comes from agent reads of the rulings plus my reads of D313, D277, D278, D289 and D105. Items 3 and 8 rest on the agent alone.

## 6. Recommendation: one route

**Build the registry and sweep first (plan items 1 and 2), not a batch of rulings.** Reason: rulings fix known places once; the registry catches the next sheet someone adds, and it makes every later ruling checkable. It cannot judge looks, so it pairs with the owner's no-side-sheet ruling. A periodic cull of decisions is the weaker route: it finds stale text, not defective screens.
