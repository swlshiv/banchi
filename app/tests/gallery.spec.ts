// Protects: The Kit sheet draws every part the kit exports, in every state and look, so no part or state can hide.
// Governs: D24, D68, D41, D313, D119, D269, D272
import { test, expect, type Locator, type Page } from '@playwright/test'
import { readdirSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import ts from 'typescript'
import { THEMES } from '../src/deviceMemory'
import { addAxe, runAxe } from './axe'
import { wear } from './themeAttrs'
import { sealEveryTest, covered, settleAnimations, dismissToasts, everyStackHidesNothingItNeedNot, placesOf, raiseRefusal, toastsComeAndKeepClear, type Control } from './shell'
import { afterPaint, settleMotion } from './motionSettled'
import { focusUnderDialog } from './focusHeld'
import { PHONE_OFF_REASON, PHONE_SPECS_ON, phoneOff, setViewport } from './phoneSwitch'

/* THE ROW SHAPES `#/gallery` DRAWS THAT NOTHING ELSE IN THIS APP EVER DRAWS.
 *
 * The gap this closed: the kit sheet is "rendered by the build so it cannot go
 * stale", and it renders `CardLocations` — but until this file existed its fixture group held
 * four copies that were all LOCATED and all carried a slot number. Two of that component's four
 * row shells were therefore reachable in the product and unreachable on the sheet:
 *
 *   - the DEPARTED row (`is-gone is-nobar`), the shell a sold or retired copy gets once
 *     `server.ts:isDeparted` is true of its place — a null slot beside a real
 *     `join.departed_label`. The sheet's sold specimen inherited `slot: 40` from the base
 *     fixture, so `isDeparted` was false for it and this shell was drawn nowhere.
 *   - the POOLED row (`is-nobar`, `located: false`), D24's count-with-no-place.
 *
 * A SPECIMEN THAT IS NEVER RENDERED IS NOT A SPECIMEN, and the failure mode is the quiet one
 * this repo keeps a document about: the sheet stays green, `make screenshot` renders a page with
 * no departed row on it, and nobody looking at that page can tell the shell has stopped existing.
 * So the fixture gained the two rows and this file asserts they are actually on the page.
 *
 * WHY THIS IS A BROWSER ASSERTION AND NOT A `scripts/docs-audit.py` ROW. The condition under
 * test is `isDeparted(place) && state === 'sold'` resolved by React against a TypeScript fixture.
 * A Python row could only re-implement that predicate over the literal in `Gallery.tsx` — and it
 * would then go green over a fixture that renders nothing at all, which is exactly the vacuous
 * green docs/debts/ warns about. Only the DOM can say the shell was drawn.
 *
 * OBSERVED RED BEFORE IT WAS KEPT. Mutation: give `Gallery.tsx`'s `DEPARTED` fixture a numeric
 * `slot`. `isDeparted` goes false, `noBar` goes false, both classes drop, and the first case
 * below reports 0 where it wants 1.
 *
 * NOT A HARNESS TEST AND MUST NOT BECOME ONE. `docs/GATES.md`'s contract is nine Python tests at
 * the Stop hook; this starts a browser. `make design-check` runs it.
 */

/* The hash form verbatim, for the reason every other spec in this directory records: a
   path-style '/gallery' is served index.html by Vite, mounts the app with an empty hash and
   renders HOME — a passing navigation to the wrong view. */
const GALLERY = '/#/gallery'

/** The departed shell. `is-gone` AND a lens that says so: `is-gone` alone is any sold copy —
 *  including one sold out of a box it is still sitting in — and `data-gone` on the lens is the
 *  row's own statement that this copy has left, which is what `isDeparted` decides.
 *
 *  IT WAS `.is-gone.is-nobar` UNTIL D313, and the pair meant the same thing for a reason that
 *  has since been repealed: a departed row drew no bar at all (D68), so having none was how you
 *  recognised one. That absence was 20px of row height arriving on the press that sold the copy,
 *  which moved every row beneath it — so the lens stays now and its MARK is what leaves. The
 *  conjunction is still what is under test; one half of it has a new spelling. */
const DEPARTED_ROW = '.card-locations-row.is-gone:has(.position-bar[data-gone])'

/** A row with no bar that has NOT left — the pooled copy, and only the pooled copy since D119. */
const NOBAR_PRESENT = '.card-locations-row.is-nobar:not(.is-gone)'

/** Page-wide and not scoped to the owner specimen, deliberately. `CardLocations`'s Fulfiller
 *  skin renders `.card-locations-copy` and no `.card-locations-row` at all, so a page-wide count
 *  is the stronger claim: exactly one departed row shell exists anywhere on this sheet. If the
 *  Fulfiller's skin ever started emitting owner row classes, that is a defect and this notices. */
/* NOTHING HERE MAY REACH THE CAPTURE SERVER. This file registers no fixtures of its own, so it
   takes the shared small store — `app/tests/shell.ts` carries the argument for both halves. The
   call has to sit above every hook and every case, which `make docs-audit`'s `spec seal` row
   checks: the navigation below happens inside a hook, and a seal declared under it would be
   installed after the requests it exists to catch.  */
sealEveryTest({ store: true })

test.beforeEach(async ({ page }) => {
  await page.goto(GALLERY)
  await expect(page.locator('[data-kit-section="locations"]')).toBeVisible()
})

test('the departed row shell is drawn', async ({ page }) => {
  await expect(page.locator(DEPARTED_ROW)).toHaveCount(1)
})

test('the departed row says one state and offers no action', async ({ page }) => {
  const row = page.locator(DEPARTED_ROW)

  /* NO PILL (S2, round 2, `CardLocations.tsx`'s own comment on this span): a departed copy's
     state pill was deleted outright, not merely hidden for the current row — the struck
     figure `PositionLabel` draws is this row's own mark, in past tense
     (`data-departed`/`aria-label="Was at …"`, `PositionLabel.tsx`), and pairing it with a
     second, present-tense "Sold" pill said the same fact twice in two tenses. This case
     asserted the pre-S2 pill until this round: `git show 0ebe59cf:app/src/CardLocations.tsx`
     already carried the exclusion, so the code was already this way three rounds ago and the
     case was simply never run against it (`gallery.spec.ts` was outside round 2's own
     design-check scope) — not a regression this lane's own round 3-5 work introduced. */
  const pills = row.locator('.card-locations-state .bn-pill')
  await expect(pills).toHaveCount(0)
  const mark = row.locator('.card-locations-label [data-departed="true"]').first()
  await expect(mark).toHaveAttribute('data-departed', 'true')
  await expect(mark).toHaveAttribute('aria-label', /^Was at /)

  /* AND NOTHING WHERE AN ACTION WOULD BE. `Mark sold` on a copy that is already gone is the
     press this component refuses to offer, and the state pill beside it has already said so —
     `CardLocations.tsx` renders null rather than a disabled control or a second word.

     THE SLOT IS STILL THERE, EMPTY, AND THAT IS D313 rather than a leak: the cell holds its
     137x28 whether or not it has a control in it, because a slot that collapses when its button
     becomes a result slides everything beside it. Empty TEXT is the claim; a zero-width box
     never was. */
  await expect(row.locator('.card-locations-action')).toHaveText('')
  const slot = await row.locator('.card-locations-action').boundingBox()
  /* The foot is a row of its own now (card-detail spec), so what it reserves is its 40px height. */
  expect(slot?.height ?? 0, 'the action slot keeps its height with nothing in it').toBeGreaterThanOrEqual(40)
})

test('the pooled row is the only no-bar shell that has not left', async ({ page }) => {
  /* ONE, not two. The copy the walk stands on used to be the second — its lens was drawn in the
     location card above the list — and D119 gave it a bar like every other row. A pooled copy is
     now the only row that carries no bar without having left the box, and the count is asserted
     so a fixture that quietly loses it is caught. */
  await expect(page.locator(NOBAR_PRESENT)).toHaveCount(1)

  /* The pooled one names itself. `.card-locations-boxname` is rendered only by the pooled branch
     of `OwnerRows` — a located row puts the box's name inside `PositionLabel`'s note instead —
     so this is the pooled shell and not a lookalike. */
  const pooled = page.locator(`${NOBAR_PRESENT}:has(.card-locations-boxname)`)
  await expect(pooled).toHaveCount(1)
  await expect(pooled.locator('.card-locations-boxname')).toContainText('pooled')

  /* AND NO POSITION LABEL ANYWHERE ON IT (D24). A pool has no coordinate; a row that fell back
     to `box/index` would print a slot number for a card that is in no slot, which is the one
     thing that ruling forbids. */
  await expect(pooled.locator('.position-parts')).toHaveCount(0)
})

test('the current row is drawn, and it is a row like every other', async ({ page }) => {
  /* `currentKey` is passed to the owner specimen so the `is-current` treatment is on the sheet
     too — a marker and a rail saying where the walk stands, and a statement about the walk
     rather than about the card. */
  const current = page.locator('.card-locations-row.is-current')
  await expect(current).toHaveCount(1)
  await expect(current).toHaveAttribute('aria-current', 'true')
  await expect(current.locator('.card-locations-viewing')).toHaveText('Viewing')

  /* AND IT DRAWS A BAR (D119). This is the assertion the retitle is for: `is-current` is a
     marker on an ORDINARY row now, not a third reason to carry no bar. The specimen's current
     copy sits in an open box and has a slot to draw. */
  await expect(current.locator('.position-bar')).toHaveCount(1)
  await expect(current).not.toHaveClass(/is-nobar/)
})

/** A path-led specimen on the kit sheet — the flow `PositionLabel.css`'s re-rank fires under. */
const PATH_LED = ".kit-poslabel:has(.position-parts[data-lead='path'])"

test('a label with no figure re-ranks its path, and a live one does not (D41)', async ({ page }) => {
  /* THE SITE THIS MOVED FROM IS GONE. It was asserted on `#/inventory`'s location card until
     D119 deleted that card, and after the deletion NO screen in this product renders a
     `lead='path'` label with a void in it — the copies list, the order picker and the walk are
     all `lead='slot'`, and `PositionLabel.css`'s re-rank fires under `path` alone. The rule
     survives with this sheet as its only renderer, which is exactly the condition CLAUDE.md
     calls an exception with no reader: assert it here or nowhere.

     The two specimens sit side by side in the `position-label` section at one inline size, so
     the comparison is between the rule and nothing else. */
  const size = (sel: string) =>
    page.locator(sel).evaluate((node) => Number.parseFloat(window.getComputedStyle(node).fontSize))
  /* BOTH SPECIMENS PINNED TO `lead='path'`, so the only thing that differs between them is the
     void. The sheet draws a slot-led live label too, and comparing against that one would be a
     measurement of the LEAD as much as of the re-rank — which is the rule's own condition and
     not a control for it. */
  const departed = await size(`${PATH_LED}:has(.position-void) .position-path`)
  const live = await size(`${PATH_LED}:not(:has(.position-void)) .position-path`)
  expect(
    departed,
    `a departed path at ${departed}px is drawn in a live label's metadata register`,
  ).toBeGreaterThan(live)
})

/* THE SPECIMEN IS DRAWN IN THE LAYOUT THE PRODUCT DRAWS, AND UNTIL 2026-09-05 IT WAS NOT.
 *
 * `CardLocations.css` answers to `@container copies` in one place: `(max-width: 619px)` is the
 * narrow layout — the neighbours line and the state pills each take their own full-width row,
 * where the base (wide) grid packs them beside each other instead — which that file's comment
 * calls "most of the time, because the pane is one column of a three-column screen". The
 * identity and the action icons share one row at every width (Direction B, 2026-09-25): that
 * half of the grid does not change under the query.
 *
 * `container-name: copies` was established in exactly ONE place in this app, `Inventory.css`'s
 * `.inventory-detail`. This sheet is not inside it. So every one of those rules was dead
 * here and the specimen drew the base grid at every width — measured at 390, where the address
 * collapsed to one word a line and `ME01 commons` clipped to `M…`. The row was on the page and
 * it was the wrong row, which is the failure this whole file exists to catch one level up.
 *
 * OBSERVED RED BEFORE IT WAS KEPT. Mutation: drop `container-name: copies` from `.kit-copies` in
 * `Gallery.css`. The query stops matching, the computed areas fall back to the base
 * `"place action" / "neighbors state" / "bar bar"`, and this reports that string instead.
 *
 * The viewport is set here rather than in the config because it is the thing under test: this
 * case is about what happens to the specimen when its container is narrow, and every other case
 * in this file is about what is in the DOM at any width.
 */
test('the copies specimen answers to its own width, as the screen does', async ({ page }) => {
  await setViewport(page, { width: 400, height: 900 })

  const row = page.locator('.card-locations-owner .card-locations-row').first()
  await expect(row).toBeVisible()

  /* The row is one column at every width (card-detail spec), so the areas are the same narrow as
     wide. Comparing the resolved areas rather than
     asserting a class is what makes this a statement about the CASCADE — a class can be present
     while the rule that reads it never matches, and that is precisely the defect. */
  const areas = await row.evaluate((el) => getComputedStyle(el).gridTemplateAreas)
  expect(areas).toBe('"place" "neighbors" "bar" "state" "action"')
})

/* THE SHEET'S IMAGERY IS THE SHEET'S, AND UNTIL 2026-09-06 IT WAS THE OWNER'S STORE'S.
 *
 * `Gallery.tsx`'s fixture gives four copies `has_photo: true`, and `CardLocations`'s Fulfiller
 * skin drew each one as `photoUrl(box, index)` — `GET /photo/<box>/<index>` on the capture port.
 * So the kit sheet showed whatever was in box 3 slot 40, box 7 slot 12, box 4 slot 1 and box 3
 * slot 31 of whichever store was up, and showed different cards as those boxes changed. The
 * page whose entire purpose is being compared against a reference was the one page whose
 * contents nobody could reproduce, and a pooled capture's photograph is a live code card (D24)
 * that `make screenshot` would have written into `captures/ui/`.
 *
 * WHY THE SEAL ALONE DOES NOT PROVE THIS. `app/tests/shell.ts`'s `stubStore` answers
 * `/photo/<box>/<index>` with an inline SVG, so the catch-all never fires for it and every case
 * above went green over a component that was asking. Reading the `src` back off the DOM is the
 * assertion that survives the stub — and the check it makes is the one that matters, since a
 * screenshot run has no Playwright in it at all. (Proof of the other half, once, by hand:
 * delete that stub and the whole file still passes, because nothing asks any more.)
 *
 * WHY THIS IS NOT SATISFIED BY `has_photo: false` ON THE FOUR. That is the one-line version and
 * it deletes the photo-bearing shell from the sheet, which is the trade this entire file exists
 * to refuse for the departed and pooled rows. So the count is asserted in both directions: four
 * images and two missing-photo sentences, the two shells the skin can draw.
 *
 * OBSERVED RED BEFORE IT WAS KEPT. Mutation: drop `photoSrc` from the fulfiller specimen in
 * `Gallery.tsx`. `src` reverts to the capture origin, the `data:` assertion reports
 * `http://localhost:<capture>/photo/3/40`, and `naturalWidth` goes to whatever the stub served.
 */
const PHOTO = '.card-locations-fulfiller .card-locations-photo'

test('every photograph on the sheet is its own specimen, not a stored capture', async ({
  page,
}) => {
  const photos = page.locator(PHOTO)

  /* FOUR, BECAUSE FOUR FIXTURE COPIES CARRY `has_photo: true`. A count rather than a
     `toBeVisible` so that buying a closed sheet by emptying the fixture fails here. */
  await expect(photos).toHaveCount(4)

  /* AND THE OTHER SHELL IS STILL DRAWN BESIDE IT — the two copies with no photograph. Both
     states are on the page or neither is specified. */
  await expect(
    page.locator('.card-locations-fulfiller .card-locations-copy').filter({
      hasText: 'The photo is missing.',
    }),
  ).toHaveCount(2)

  /* NOTHING ADDRESSES THE PHOTO SERVICE. `/photo/` is the literal `server.ts:photoUrl` mints,
     and the same shape `scripts/docs-audit.py`'s `views opsec` row refuses in the manifest. */
  const sources = await photos.evaluateAll((nodes) =>
    nodes.map((node) => (node as HTMLImageElement).getAttribute('src') ?? ''),
  )
  expect(sources).toHaveLength(4)
  for (const src of sources) {
    expect(src.startsWith('data:image/svg+xml')).toBe(true)
    expect(src).not.toContain('/photo/')
  }

  /* AND THE SPECIMEN ACTUALLY DECODED. A bundled image that fails to parse draws a broken
     shell, `onError` moves the copy into `missing`, and the sheet silently becomes the
     no-photograph page this case just refused — with every assertion above still green. */
  const natural = await photos.evaluateAll((nodes) =>
    nodes.map((node) => (node as HTMLImageElement).naturalWidth),
  )
  for (const width of natural) expect(width).toBeGreaterThan(0)
})

/* ================================================================================
   THE SIDEBAR REVIEW'S SHARED-KIT ITEMS (2026-09-20): `.bn-stat`, `.bn-progress` and
   `.bn-seg` each shipped able to serve only one call site's own ratio or size, so Orders and
   Inventory hand-rolled their own. These cases prove the ADDED capability on the sheet — none
   of them touch Orders.tsx, Orders.css, orderView.ts, OrdersWalkPane.tsx or how Inventory
   itself draws today; #/orders and #/inventory's own specs, unchanged and still green (see
   inventory.spec.ts's own review of `.browse-boxcell`'s aria-label, S16, next to this file),
   ARE the proof that no screen's current output moved.
   ================================================================================ */

test('stat sm and xs read Orders\' and Inventory\'s own ratios (S9)', async ({ page }) => {
  const spec = page.locator('[data-specimen="stat-sizes"]')
  const base = spec.locator('.bn-stat').nth(0)
  const sm = spec.locator('.bn-stat').nth(1)
  const xs = spec.locator('.bn-stat').nth(2)

  /* The base size is untouched: every existing <Stat> in the product keeps reading 22:12. */
  await expect(base.locator('.bn-stat-value')).toHaveCSS('font-size', '22px')
  await expect(base.locator('.bn-stat-label')).toHaveCSS('font-size', '12px')

  /* `-sm` reads Orders' own two tokens: `--bn-fs-base` (14px) over `--bn-fs-xs` (11px),
     `.orders-index-figure b` / `.orders-index-figure`'s own measured pair. */
  await expect(sm.locator('.bn-stat-value')).toHaveCSS('font-size', '14px')
  await expect(sm.locator('.bn-stat-label')).toHaveCSS('font-size', '11px')

  /* `-xs` reads Inventory's own single token for both: `.browse-boxcell-count` beside
     `.browse-boxcell-meta`, both `--bn-fs-xs` (11px), value un-bolded (weight 600, not 800). */
  await expect(xs.locator('.bn-stat-value')).toHaveCSS('font-size', '11px')
  await expect(xs.locator('.bn-stat-value')).toHaveCSS('font-weight', '600')
  await expect(xs.locator('.bn-stat-label')).toHaveCSS('font-size', '11px')
})

test('progress-sm composes with -ok, which Inventory\'s own bar cannot (S9)', async ({ page }) => {
  const spec = page.locator('[data-specimen="progress-sm-done"]')
  const bars = spec.locator('.bn-progress')
  await expect(bars).toHaveCount(2)

  /* Both bars are the small height Inventory's own hand-rolled `.browse-boxcell-bar` (44x5)
     carries, which the kit's base 6px size never matched. */
  for (const bar of await bars.all()) await expect(bar).toHaveCSS('height', '5px')

  /* The first is mid-fill and reads the accent color; the second is at 100% and, because it
     composes `bn-progress-ok`, reads the ok color instead — the exact combination
     Inventory's own bar (no `-ok` modifier at all) can never draw. */
  const accent = await bars.nth(0).locator('span').evaluate((el) => getComputedStyle(el).backgroundColor)
  const done = await bars.nth(1).locator('span').evaluate((el) => getComputedStyle(el).backgroundColor)
  expect(done).not.toBe(accent)
  await expect(bars.nth(1).locator('span')).toHaveCSS('width', '44px')
})

test('segmented sm totals 28px, flush with a 28px button beside it (S10)', async ({ page }) => {
  const spec = page.locator('[data-specimen="seg-sm"]')
  const seg = spec.locator('.bn-seg')
  const btn = spec.locator('.bn-btn')
  const segBox = await seg.evaluate((el) => el.getBoundingClientRect().height)
  const btnBox = await btn.evaluate((el) => el.getBoundingClientRect().height)
  expect(Math.round(segBox)).toBe(28)
  expect(Math.round(btnBox)).toBe(28)
})

test('bn-truncate clips a name too long for its row (S13)', async ({ page }) => {
  const el = page.locator('[data-specimen="truncate"] .bn-truncate')
  await expect(el).toHaveCSS('text-overflow', 'ellipsis')
  await expect(el).toHaveCSS('overflow-x', 'hidden')
  const [scrollWidth, clientWidth] = await el.evaluate((node) => [node.scrollWidth, node.clientWidth])
  /* The text is wider than the box it sits in — proof the ellipsis is actually doing
     something inside a flex row, and not merely declared and unreachable. `.bn-truncate`
     needed no extra property for this: its own `overflow: hidden` already zeroes a flex
     item's automatic minimum size (kit.css's own note on this rule). */
  expect(scrollWidth).toBeGreaterThan(clientWidth)
})

/* ================================================================================================
   THE KIT FRAME (the UX overhaul's wave 0, 2026-09-23). `#/gallery` is the first screen built on
   `Page`, and the one page that draws every part of the frame, so the frame is asserted here:
   one width, one top gap, one h1 (D272), the notice disclosure (D269), a
   status slot that never moves a row on a one-line answer (D313) and never clips a long one,
   the layer stack, the confirm, the popover, the contrast floors, reduced motion, key hints on a
   touch screen, the toggle focus ring, and axe. Each case went red on its own defect before it
   was kept (a `.bak` mutation per case).
   ============================================================================================== */

const WIDTHS: readonly (readonly [number, number])[] = [
  [1440, 900],
  [820, 1180],
  [720, 900],
  [390, 844],
]

/** A token's value as the browser resolves it, as a color. */
async function tokenColor(page: import('@playwright/test').Page, token: string): Promise<string> {
  return page.evaluate((t) => {
    const el = document.createElement('span')
    el.style.color = `var(${t})`
    document.body.append(el)
    const c = getComputedStyle(el).color
    el.remove()
    return c
  }, token)
}

test('the kit is a Page: one h1, one width, one top gap, no sideways scroll, at every width', async ({ page }) => {
  for (const [width, height] of WIDTHS) {
    if (phoneOff(width)) continue
    await setViewport(page, { width, height })
    await afterPaint(page)
    const m = await page.evaluate(() => {
      const main = document.querySelector<HTMLElement>('main[data-bn-page]')
      const h1 = main?.querySelector('h1')
      const probe = document.createElement('div')
      probe.style.height = 'var(--bn-page-top)'
      probe.style.width = 'var(--bn-page-w)'
      document.body.append(probe)
      const topPx = probe.getBoundingClientRect().height
      const wPx = getComputedStyle(probe).width
      probe.remove()
      return {
        pages: document.querySelectorAll('[data-bn-page]').length,
        h1s: document.querySelectorAll('main h1').length,
        h1: h1?.textContent?.trim() ?? null,
        maxWidth: main ? getComputedStyle(main).maxWidth : null,
        wPx,
        gap: main && h1 ? Math.round(h1.getBoundingClientRect().top - main.getBoundingClientRect().top) : null,
        topPx: Math.round(topPx),
        sideways: document.documentElement.scrollWidth - document.documentElement.clientWidth,
      }
    })
    expect(m.pages, `${width}: one page`).toBe(1)
    expect(m.h1s, `${width}: one h1`).toBe(1)
    expect(m.h1, `${width}: the h1 is the title`).toBe('Kit')
    expect(m.maxWidth, `${width}: the page reads --bn-page-w`).toBe(m.wPx)
    expect(m.gap, `${width}: the title sits --bn-page-top below the page's top`).toBe(m.topPx)
    expect(m.topPx, `${width}: --bn-page-top is 16 on a phone and 24 above`).toBe(width < 768 ? 16 : 24)
    expect(m.sideways, `${width}: nothing scrolls sideways`).toBeLessThanOrEqual(0)
  }
})

test('a notice keeps the machine\'s words behind "What the server said" (D269)', async ({ page }) => {
  const notice = page.locator('[data-specimen="notice-said"] .bn-notice')
  const code = notice.locator('.bn-notice-code')
  const said = notice.locator('details.bn-notice-said')
  await expect(said).not.toHaveAttribute('open')
  await expect(code).toBeHidden()
  await expect(notice).not.toContainText('sku_not_a_candidate', { useInnerText: true })
  await said.locator('summary').click()
  await expect(code).toBeVisible()
  await expect(code).toHaveText('sku_not_a_candidate')
})

test('the status slot: a one-line answer moves nothing at 390, 720, 820 and 1440 (D313)', async ({ page }) => {
  for (const width of [390, 720, 820, 1440]) {
    if (phoneOff(width)) continue
    await setViewport(page, { width, height: 900 })
    const spec = page.locator('[data-specimen="status-slot"]')
    const under = spec.locator('[data-kit-under-slot]')
    await spec.getByRole('button', { name: 'Clear' }).click()
    await expect(spec.locator('.bn-notice')).toHaveCount(0)
    await spec.scrollIntoViewIfNeeded()
    const top = () => under.evaluate((el) => el.getBoundingClientRect().top + window.scrollY)
    const before = await top()
    await spec.locator('[data-kit-answer="short"]').click()
    await expect(spec.locator('.bn-notice')).toBeVisible()
    const lines = await spec.locator('.bn-notice-text').evaluate((el) => Math.round(el.getBoundingClientRect().height / parseFloat(getComputedStyle(el).lineHeight)))
    expect(lines, `${width}: the specimen answer is one line`).toBeLessThanOrEqual(1)
    const answered = await top()
    await spec.locator('summary').click()
    await expect(spec.locator('.bn-notice-code')).toBeVisible()
    const opened = await top()
    expect(Math.abs(answered - before), `${width}: a one-line answer moved the row under the slot`).toBeLessThanOrEqual(0.5)
    expect(Math.abs(opened - before), `${width}: opening "What the server said" moved the row under the slot`).toBeLessThanOrEqual(0.5)
  }
})

test('at 390 a 300-character answer is never cut, and its disclosure stays inside the gutter', async ({ page }) => {
  await setViewport(page, { width: 390, height: 844 })
  const spec = page.locator('[data-specimen="status-slot"]')
  await spec.scrollIntoViewIfNeeded()
  await spec.locator('[data-kit-answer="long"]').click()
  const notice = spec.locator('.bn-notice')
  await expect(notice).toBeVisible()
  const body = notice.locator('.bn-notice-body')
  expect((await body.innerText()).length, 'the specimen answer is a long one').toBeGreaterThanOrEqual(240)
  const cut = await notice.evaluate((root) => {
    const out: string[] = []
    for (const el of Array.from(root.querySelectorAll<HTMLElement>('.bn-notice-title, .bn-notice-body, .bn-notice-text'))) {
      const cs = getComputedStyle(el)
      if (cs.textOverflow === 'ellipsis' && cs.whiteSpace === 'nowrap') out.push(`${el.className} ellipsis`)
      if (el.scrollWidth > el.clientWidth + 1) out.push(`${el.className} wider than its box`)
      if (el.scrollHeight > el.clientHeight + 1 && cs.overflowY !== 'visible') out.push(`${el.className} taller than its box`)
    }
    const r = root.getBoundingClientRect()
    const slot = root.parentElement?.getBoundingClientRect()
    if (slot !== undefined && r.bottom > slot.bottom + 1) out.push('the notice spills out of the slot')
    return out
  })
  expect(cut, 'the answer is clipped').toEqual([])
  await notice.locator('summary').click()
  const panel = notice.locator('.bn-notice-said-body')
  await expect(panel).toBeVisible()
  const box = await panel.evaluate((el) => {
    const r = el.getBoundingClientRect()
    return { left: r.left, right: r.right }
  })
  expect(box.left, 'the panel starts left of the gutter').toBeGreaterThanOrEqual(16 - 1)
  expect(box.right, 'the panel ends right of the gutter').toBeLessThanOrEqual(390 - 16 + 1)
})

for (const kind of ['sheet', 'modal'] as const) {
  test(`a ${kind} keeps focus inside, closes on Escape, and gives focus back`, async ({ page }) => {
    const opener = page.locator(`[data-kit-open="${kind}"]`)
    await opener.scrollIntoViewIfNeeded()
    await opener.focus()
    await page.keyboard.press('Enter')
    const dialog = page.locator(`[data-bn-overlay="${kind}"]`)
    await expect(dialog).toBeVisible()
    await expect(dialog).toHaveAttribute('aria-modal', 'true')
    await expect(dialog.locator('h2')).toHaveCount(1)
    await expect(dialog.getByRole('button', { name: 'Close' })).toHaveCount(1)
    await expect.poll(() => dialog.evaluate((el) => el.contains(document.activeElement))).toBe(true)
    for (let i = 0; i < 12; i++) {
      await page.keyboard.press(i % 3 === 2 ? 'Shift+Tab' : 'Tab')
      const inside = await dialog.evaluate((el) => el.contains(document.activeElement))
      expect(inside, `Tab ${i + 1} left the ${kind}`).toBe(true)
    }
    await page.keyboard.press('Escape')
    await expect(dialog).toHaveCount(0)
    await expect(opener).toBeFocused()
  })
}

/* `[TABINDEX="-1"]` IS NEVER A TAB STOP, WHATEVER TAG IT IS ON (kit-frame-2, 2026-09-24 — the
 * shell lane's own finding: focus escaped the palette). `focusables()` (kit/overlay.tsx)
 * selected by TAG for the elements that are focusable by default — `button:not([disabled])`
 * and its siblings — and `tabindex="-1"` on one of THOSE never disqualified it, only on an
 * element whose sole claim to being focusable WAS its `tabindex`. A control marked
 * `tabindex="-1"` on purpose (a row a screen reader announces but a keyboard should skip past,
 * the shape the palette's own selected row takes) was therefore still counted in `items`.
 * A REAL BROWSER'S OWN TAB KEY ALREADY SKIPS `tabindex="-1"` — that half of the trap was never
 * broken, and a blind press-Tab-N-times loop never observes this defect, because native Tab
 * traversal ignores `focusables()` entirely except at the trap's own edges. The actual escape is
 * in the WRAP: `onKey`'s `first?.focus()` / `last?.focus()` call `.focus()` PROGRAMMATICALLY,
 * which — unlike a real Tab press — works on a `tabindex="-1"` element without complaint. So the
 * marker is placed FIRST in the panel (making it `items[0]` under the buggy selector), and the
 * probe is Tab pressed from the panel's true LAST control: the trap sees `at === last` and calls
 * `first.focus()`, landing on the marker if the selector still counts it.
 * A RAW ELEMENT, INJECTED, RATHER THAN A NEW SPECIMEN: `Gallery.tsx` is not this lane's file,
 * and the defect is in `focusables()`'s own selector, not in anything a specimen draws — so the
 * fixture is built the same way `tokenColor()` above builds its own, prepended straight into an
 * already-open, already-trapped panel, ahead of even its own header.
 * OBSERVED RED BEFORE IT WAS KEPT. Mutation: `.bak` `kit/overlay.tsx` and put back
 * `[tabindex]:not([tabindex="-1"])` as the ONLY clause carrying that exclusion. Tab from Cancel
 * wraps onto the marker instead of Close, and both assertions below fail. */
test('a tabindex="-1" control is never landed on when focus wraps inside a trapped layer', async ({ page }) => {
  const opener = page.locator('[data-kit-open="sheet"]')
  await opener.scrollIntoViewIfNeeded()
  await opener.click()
  const sheet = page.locator('[data-bn-overlay="sheet"]')
  await expect(sheet).toBeVisible()
  await sheet.evaluate((panel) => {
    const marker = document.createElement('button')
    marker.type = 'button'
    marker.tabIndex = -1
    marker.id = 'kf2-not-a-tab-stop'
    marker.textContent = 'a row a screen reader hears and a keyboard skips'
    panel.prepend(marker)
  })
  // Cancel is the panel's own true last focusable control (its footer's last button).
  await sheet.getByRole('button', { name: 'Cancel' }).focus()
  await page.keyboard.press('Tab')
  const id = await page.evaluate(() => document.activeElement?.id ?? null)
  expect(id, 'Tab wrapped from the last real control onto the tabindex="-1" marker').not.toBe('kf2-not-a-tab-stop')
  await expect(sheet.getByRole('button', { name: 'Close' }), 'Tab from the last control should wrap to the panel\'s true first, Close').toBeFocused()
  await page.keyboard.press('Escape')
  await expect(sheet).toHaveCount(0)
})

test('a confirm is an alertdialog, its first focus is Cancel, and a held Enter confirms nothing', async ({ page }) => {
  const opener = page.locator('[data-kit-open="confirm"]')
  await opener.scrollIntoViewIfNeeded()
  await opener.focus()
  /* hold Enter: the press that opens it, then the key's own repeats landing inside it */
  await page.keyboard.down('Enter')
  const dialog = page.locator('[data-bn-overlay="modal"]')
  await expect(dialog).toBeVisible()
  await expect(dialog).toHaveAttribute('role', 'alertdialog')
  await expect(dialog.getByRole('button', { name: 'Cancel' })).toBeFocused()
  /* a second `down` on a held key is the browser's own auto-repeat (`repeat: true`), trusted, and
     it lands on Cancel: were a held key honoured, Cancel would close the confirm right here */
  for (let i = 0; i < 5; i++) await page.keyboard.down('Enter')
  await page.keyboard.up('Enter')
  /* a closing layer keeps drawing for its leave beat, so wait it out and ask whether it is leaving */
  await afterPaint(page)
  await expect(dialog, 'a held Enter closed the confirm').toBeVisible()
  await expect(dialog, 'a held Enter closed the confirm').not.toHaveAttribute('data-leaving')
  await page.keyboard.press('Escape')
  await expect(dialog).toHaveCount(0)
  await expect(opener).toBeFocused()
})

test('a busy confirm cannot be closed by Close, Escape or the scrim', async ({ page }) => {
  const opener = page.locator('[data-kit-open="busy-confirm"]')
  await opener.scrollIntoViewIfNeeded()
  await opener.click()
  const dialog = page.locator('[data-bn-overlay="modal"]')
  await expect(dialog).toBeVisible()
  await dialog.getByRole('button', { name: 'Delete 3 cards' }).click()
  await expect(dialog.getByRole('button', { name: 'Close' })).toBeDisabled()
  await page.keyboard.press('Escape')
  await page.mouse.click(4, 4)
  await afterPaint(page)
  await expect(dialog, 'a busy confirm closed').toBeVisible()
  await expect(dialog, 'a busy confirm closed').not.toHaveAttribute('data-leaving')
  /* the specimen's write finishes, and then it closes */
  await expect(dialog).toHaveCount(0, { timeout: 5000 })
})

test('layers stack: the top one takes focus and Escape, and each gives focus back in turn', async ({ page }) => {
  const opener = page.locator('[data-kit-open="layered"]')
  await opener.scrollIntoViewIfNeeded()
  await opener.focus()
  await page.keyboard.press('Enter')
  const first = page.locator('[data-bn-overlay="modal"]').filter({ hasText: 'The first layer' })
  await expect(first).toBeVisible()
  const secondOpener = first.locator('[data-kit-open="second"]')
  await secondOpener.focus()
  await page.keyboard.press('Enter')
  const second = page.locator('[data-bn-overlay="modal"]').filter({ hasText: 'The second layer' })
  await expect(second).toBeVisible()
  await expect.poll(() => second.evaluate((el) => el.contains(document.activeElement))).toBe(true)
  for (let i = 0; i < 6; i++) {
    await page.keyboard.press('Tab')
    expect(await second.evaluate((el) => el.contains(document.activeElement)), `Tab ${i + 1} left the top layer`).toBe(true)
  }
  await page.keyboard.press('Escape')
  await expect(second).toHaveCount(0)
  await expect(first, 'one Escape closed both layers').toBeVisible()
  await expect(secondOpener).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(first).toHaveCount(0)
  await expect(opener).toBeFocused()
})

/* A rectangle in VIEWPORT coordinates — `getBoundingClientRect()`'s own frame, which is what
 * `elementFromPoint` reads too, so a point computed from one is valid for the other. */
type Box = { readonly x: number; readonly y: number; readonly width: number; readonly height: number }

async function boxOf(target: Locator): Promise<Box> {
  return target.evaluate((el) => {
    const r = el.getBoundingClientRect()
    return { x: r.x, y: r.y, width: r.width, height: r.height }
  })
}

/** A point inside `lower` and outside `upper` — whichever margin `lower` extends past `upper`
 *  on (top, bottom, left or right), the midpoint of that strip. `null` when `upper` fully
 *  covers `lower`, which would make a point that is "inside lower, outside upper" undefined. */
function pointOutside(lower: Box, upper: Box): { readonly x: number; readonly y: number } | null {
  if (lower.y < upper.y) {
    return { x: lower.x + lower.width / 2, y: (lower.y + Math.min(lower.y + lower.height, upper.y)) / 2 }
  }
  if (lower.y + lower.height > upper.y + upper.height) {
    return { x: lower.x + lower.width / 2, y: (Math.max(lower.y, upper.y + upper.height) + lower.y + lower.height) / 2 }
  }
  if (lower.x < upper.x) {
    return { x: (lower.x + Math.min(lower.x + lower.width, upper.x)) / 2, y: lower.y + lower.height / 2 }
  }
  if (lower.x + lower.width > upper.x + upper.width) {
    return { x: (Math.max(lower.x, upper.x + upper.width) + lower.x + lower.width) / 2, y: lower.y + lower.height / 2 }
  }
  return null
}

/* A SECOND SCRIMMED LAYER'S OWN SCRIM HAS TO DIM THE FIRST LAYER'S PANEL — a review finding,
 * 2026-09-23. `useOverlayLayer` gives the panel a z-index from its own position in the stack
 * (`kit/overlay.tsx`), but until this fix every scrim shared ONE static number (60, kit.css)
 * regardless of which layer it belonged to — so a second scrim (60) sat BELOW the first layer's
 * own panel (61) instead of above it, and the layer underneath was never actually dimmed. Two
 * shapes: a `ConfirmSheet` opened from inside an open `Sheet`, and the kit's own `Modal`-over-
 * `Modal` fixture (`layered`/`second`). Both read the SAME two things: the upper scrim's own
 * z-index against both panels' (`assertUpperScrimDims`), and a real point — computed, not
 * guessed — where only the scrim, not the upper panel itself, could be covering the lower one. */
async function assertUpperScrimDims(page: Page, lower: Locator, upper: Locator): Promise<void> {
  // The upper panel's own entrance transform (`bn-dialog-in`/`bn-sheet-up`, kit.css) is still
  // animating for `toBeVisible()`'s whole first frame — a `getBoundingClientRect()` read mid
  // scale is a real but TRANSIENT box, not the settled one this geometry is about (the same
  // shape of reading `fulfillment.spec.ts`'s own `settleMotion` calls exist for).
  await settleMotion(page)
  const scrims = page.locator('.bn-scrim')
  await expect(scrims).toHaveCount(2)
  const [lowerZ, upperZ, scrimZs] = await Promise.all([
    lower.evaluate((el) => Number(window.getComputedStyle(el).zIndex)),
    upper.evaluate((el) => Number(window.getComputedStyle(el).zIndex)),
    scrims.evaluateAll((els) => els.map((el) => Number(window.getComputedStyle(el).zIndex))),
  ])
  const upperScrimZ = Math.max(...scrimZs)
  expect(upperScrimZ, `scrims: ${scrimZs.join(', ')}, lower panel: ${lowerZ}`).toBeGreaterThan(lowerZ)
  expect(upperScrimZ, `scrims: ${scrimZs.join(', ')}, upper panel: ${upperZ}`).toBeLessThan(upperZ)

  const [lowerBox, upperBox] = await Promise.all([boxOf(lower), boxOf(upper)])
  const point = pointOutside(lowerBox, upperBox)
  expect(point, 'no margin between the two panels to probe an uncovered point in').not.toBeNull()
  const covering = await page.evaluate(({ x, y }) => document.elementFromPoint(x, y)?.className ?? null, point!)
  expect(covering, `element at (${point!.x}, ${point!.y}): "${covering}"`).toContain('bn-scrim')
}

test('a confirm opened from inside an open sheet dims the sheet with its own scrim, not the sheet\'s', async ({
  page,
}) => {
  const openSheet = page.locator('[data-kit-open="sheet"]')
  await openSheet.scrollIntoViewIfNeeded()
  await openSheet.click()
  const sheet = page.locator('[data-bn-overlay="sheet"]')
  await expect(sheet).toBeVisible()

  await sheet.locator('[data-kit-open="confirm-in-sheet"]').click()
  const confirm = page.locator('[role="alertdialog"]')
  await expect(confirm).toBeVisible()

  await assertUpperScrimDims(page, sheet, confirm)

  await confirm.getByRole('button', { name: 'Cancel' }).click()
  await expect(confirm).toHaveCount(0)
  await expect(sheet).toBeVisible()
})

/* F6, THE PR 2 INTEGRATION REVIEW: A POPOVER INSIDE A SHEET CLOSES ON A PRESS ELSEWHERE IN
 * THAT SHEET. The popover's outside check counted every layer in the stack as inside, the Sheet
 * beneath it too, so a press on the Sheet's own text left it open. Only layers above it count. */
test('a popover inside a sheet closes on a press elsewhere in that sheet', async ({ page }) => {
  const openSheet = page.locator('[data-kit-open="sheet"]')
  await openSheet.scrollIntoViewIfNeeded()
  await openSheet.click()
  const sheet = page.locator('[data-bn-overlay="sheet"]')
  await expect(sheet).toBeVisible()

  await sheet.locator('[data-kit-open="popover-in-sheet"]').click()
  const menu = page.locator('[data-bn-overlay="popover"]', { hasText: 'Set a hint' })
  await expect(menu).toBeVisible()

  await sheet.getByRole('heading', { name: 'The hint' }).click()
  await expect(menu).toHaveCount(0)
  await expect(sheet).toBeVisible()
})

test('a second modal over the first dims it with its own scrim, not the first modal\'s', async ({ page }) => {
  const opener = page.locator('[data-kit-open="layered"]')
  await opener.scrollIntoViewIfNeeded()
  await opener.click()
  const first = page.locator('[data-bn-overlay="modal"]').filter({ hasText: 'The first layer' })
  await expect(first).toBeVisible()

  await first.locator('[data-kit-open="second"]').click()
  const second = page.locator('[data-bn-overlay="modal"]').filter({ hasText: 'The second layer' })
  await expect(second).toBeVisible()

  await assertUpperScrimDims(page, first, second)

  await page.keyboard.press('Escape')
  await expect(second).toHaveCount(0)
  await expect(first).toBeVisible()
})

/* A THIRD SCRIMMED LAYER IS A DEVELOPMENT-TIME CRASH, AND A PRODUCTION-TIME LOG (coordinator
 * review, 2026-09-24, amending kit-frame-2's first cut of this). `layerZ` (kit/overlay.tsx)
 * clamps at `MAX_LAYER_DEPTH` (2): past it, a scrimmed layer's own scrim would reuse the SECOND
 * layer's pair and land BELOW its panel — undimmed, the same defect `assertUpperScrimDims`
 * above exists to catch, reappearing one layer deeper where nothing here was checking. Nothing
 * this product opens goes three scrimmed layers deep (the file's own argument). In DEVELOPMENT
 * `useOverlayLayer` throws rather than joining the stack, and the nearest route's own error
 * boundary (App.tsx's `RouteBoundary`) is where that lands — the same door a real defect uses.
 * This case proves that half. The next one proves PRODUCTION never crashes over the same thing.
 * NO NEW SPECIMEN NEEDED: the existing "Open a modal" trigger (`data-kit-open="modal"`) still
 * sits in the DOM under the two open layers, so calling its own `.click()` reaches its
 * independent `Modal` — exactly a third concurrent scrimmed layer. A `page.locator(...).click()`
 * would hit the top scrim instead (it covers the viewport and is what a real pointer would
 * land on), which is the wrong thing to be testing: this proves the THIRD LAYER is refused, not
 * that a click can be aimed through two others.
 * OBSERVED RED BEFORE IT WAS KEPT. Mutation: `.bak` `kit/overlay.tsx` and drop the `throw` (keep
 * the two `push`es). The third layer opens, `.no-such-view` never appears, and the assertion
 * below reports 0 where it wants 1 — silently wrong, exactly the failure mode this guards. */
test('in development, a third scrimmed layer crashes loudly rather than drawing a broken dim', async ({ page }) => {
  const opener = page.locator('[data-kit-open="layered"]')
  await opener.scrollIntoViewIfNeeded()
  await opener.click()
  const first = page.locator('[data-bn-overlay="modal"]').filter({ hasText: 'The first layer' })
  await expect(first).toBeVisible()

  await first.locator('[data-kit-open="second"]').click()
  const second = page.locator('[data-bn-overlay="modal"]').filter({ hasText: 'The second layer' })
  await expect(second).toBeVisible()

  await page.locator('[data-kit-open="modal"]').evaluate((el) => (el as HTMLElement).click())
  await expect(page.locator('.no-such-view')).toBeVisible()
  await expect(page.locator('.no-such-view-path')).toHaveText('Too many things tried to open on this screen at once.')

  /* `sealEveryTest`'s own `afterEach` (shell.ts) refuses to end ANY case on this crash page — a
     defect this suite is built to notice, and this case's own assertion just above is the one
     place that is meant to see it. "Reload this screen" is `RouteBoundary`'s own recovery, the
     same one a real crash offers, and it leaves the route fully fresh (every specimen's state
     was in the tree the boundary discarded). */
  await page.getByRole('button', { name: 'Reload this screen' }).click()
  await expect(page.locator('.no-such-view')).toHaveCount(0)
  await expect(page.locator('h1')).toHaveText('Kit')
})

/* THE PRODUCTION HALF. `make design-check`'s webServer is always `vite dev` (devPort.ts's own
 * header), so `import.meta.env.DEV` is `true` in every browser this suite ever drives — a real
 * production bundle (`vite build`) is a different command this suite never runs, and Vite
 * inlines that constant at build time, so no page script can flip it after the fact either.
 * `window.__overlaySetDevModeForTest` (kit/overlay.tsx, registered only while `import.meta.env.
 * DEV` is true, which a real build never is) is the STUB the coordinator's review asked for:
 * it overrides the internal check `useOverlayLayer` actually reads, so this drives the exact
 * branch a production bundle would take without needing a second webServer or a built dist/.
 * OBSERVED RED BEFORE IT WAS KEPT. Mutation: `.bak` `kit/overlay.tsx` and drop the
 * `overlayIsDevMode()` branch, always throwing. The third layer never opens and the
 * `toBeVisible()` below times out. */
test('in production, a third scrimmed layer opens (clamped) and logs once, never crashing', async ({ page }) => {
  await page.evaluate(() => (window as unknown as { __overlaySetDevModeForTest: (v: boolean) => void }).__overlaySetDevModeForTest(false))
  const errors: string[] = []
  page.on('console', (msg) => {
    if (msg.type() === 'error') errors.push(msg.text())
  })

  const opener = page.locator('[data-kit-open="layered"]')
  await opener.scrollIntoViewIfNeeded()
  await opener.click()
  const first = page.locator('[data-bn-overlay="modal"]').filter({ hasText: 'The first layer' })
  await expect(first).toBeVisible()

  await first.locator('[data-kit-open="second"]').click()
  const second = page.locator('[data-bn-overlay="modal"]').filter({ hasText: 'The second layer' })
  await expect(second).toBeVisible()

  await page.locator('[data-kit-open="modal"]').evaluate((el) => (el as HTMLElement).click())
  const third = page.locator('[data-bn-overlay="modal"]').filter({ hasText: 'One decision' })
  await expect(third, 'the third layer opened instead of being dropped').toBeVisible()
  await expect(page.locator('.no-such-view'), 'production crashed the whole screen').toHaveCount(0)
  await expect
    .poll(() => errors.some((e) => e.includes('a third scrimmed layer opened')), 'a console.error named the degraded stacking')
    .toBe(true)

  await page.evaluate(() => (window as unknown as { __overlaySetDevModeForTest: (v: boolean | null) => void }).__overlaySetDevModeForTest(null))
})

/** The rendered width of the single space between two known words inside an element's own text
 *  node, isolated with a `Range` rather than read off the whole element — the only way to
 *  measure one character's own advance rather than the string's total width. Returns -1 if the
 *  two words are not adjacent, single-spaced text inside the element. */
async function wordSpaceWidth(el: Locator, before: string, after: string): Promise<number> {
  return el.evaluate(
    (node, [b, a]) => {
      const walker = document.createTreeWalker(node, NodeFilter.SHOW_TEXT)
      for (let text = walker.nextNode(); text !== null; text = walker.nextNode()) {
        const content = text.textContent ?? ''
        const at = content.indexOf(`${b} ${a}`)
        if (at < 0) continue
        const range = document.createRange()
        range.setStart(text, at + b.length)
        range.setEnd(text, at + b.length + 1)
        return range.getBoundingClientRect().width
      }
      return -1
    },
    [before, after] as [string, string],
  )
}

/* `.bn-overlay-title` IS AN `h2` (kit/overlay.tsx) with no class of its own governing type, so
 * it falls to base.css's bare `h1, h2, h3, h4` rule: Manrope, `letter-spacing:
 * var(--bn-tracking-tight)`, -0.02em, -0.32px at this title's own 16px (`--bn-fs-h3`).
 * `letter-spacing` is added after EVERY character INCLUDING THE SPACE GLYPH, and Manrope's own
 * space advance at 16px is narrow enough that this shaves it to under 3px — a two-word title
 * reads as one word: "Go to" measured at 2.9px wide, visually "Goto". The defect is
 * viewport-independent (letter-spacing is a font-metric effect, not a layout one), but this
 * checks both widths this suite otherwise verifies, in case a future rule makes it size-aware.
 * OBSERVED RED BEFORE IT WAS KEPT. Mutation: `.bak` `kit.css` and drop `.bn-overlay-title`'s
 * `word-spacing` rule (below). The measured space falls back under 3px at both widths and the
 * assertion below fails. */
for (const width of [1440, 390]) {
  test(`an overlay title's word space stays visible at ${width}`, async ({ page }) => {
    await setViewport(page, { width, height: 900 })
    const opener = page.locator('[data-kit-open="modal"]')
    await opener.scrollIntoViewIfNeeded()
    await opener.click()
    const dialog = page.locator('[data-bn-overlay="modal"]').filter({ hasText: 'One decision' })
    await expect(dialog).toBeVisible()
    const space = await wordSpaceWidth(dialog.locator('.bn-overlay-title'), 'One', 'decision')
    expect(space, "the rendered width of the space in the overlay title's two words").toBeGreaterThanOrEqual(3.5)
    await page.keyboard.press('Escape')
    await expect(dialog).toHaveCount(0)
  })
}

test('a popover closes on Escape, and on Tab past its last item, and gives focus back to its trigger', async ({ page }) => {
  const opener = page.locator('[data-kit-open="popover"]')
  await opener.scrollIntoViewIfNeeded()
  const pop = page.locator('[data-bn-overlay="popover"]')
  await opener.click()
  await expect(pop).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(pop).toHaveCount(0)
  await expect(opener).toBeFocused()

  await opener.click()
  await expect(pop).toBeVisible()
  const items = pop.locator('button')
  await items.last().focus()
  await page.keyboard.press('Tab')
  await expect(pop).toHaveCount(0)
  await expect(opener, 'Tab past the last item walked on into the page').toBeFocused()
})

test('at 390 a popover near the foot opens above its trigger, clear of the tab bar', async ({ page }) => {
  await setViewport(page, { width: 390, height: 844 })
  const opener = page.locator('[data-kit-open="popover"]')
  await opener.scrollIntoViewIfNeeded()
  /* put the trigger just above the tab bar, where there is no room below it */
  await opener.evaluate((el) => {
    const bar = document.querySelector('.bn-tabbar')?.getBoundingClientRect().top ?? window.innerHeight
    const r = el.getBoundingClientRect()
    window.scrollBy(0, r.bottom - bar + 12)
  })
  await opener.click()
  const pop = page.locator('[data-bn-overlay="popover"]')
  await expect(pop).toBeVisible()
  const m = await pop.evaluate((el) => {
    const r = el.getBoundingClientRect()
    const bar = document.querySelector('.bn-tabbar')
    const floor = bar !== null && bar.getClientRects().length > 0 ? bar.getBoundingClientRect().top : window.innerHeight
    return { top: r.top, bottom: r.bottom, left: r.left, right: r.right, floor, width: window.innerWidth, squashed: el.scrollHeight > el.clientHeight + 1 }
  })
  expect(m.squashed, 'the popover is squashed into the room below instead of opening above').toBe(false)
  expect(m.bottom, 'the popover runs under the tab bar').toBeLessThanOrEqual(m.floor)
  expect(m.top, 'the popover runs off the top').toBeGreaterThanOrEqual(0)
  expect(m.left).toBeGreaterThanOrEqual(0)
  expect(m.right).toBeLessThanOrEqual(m.width)
  await page.keyboard.press('Escape')
})

/** A token pair under its floor today, as "look name ratio". In each palette the live and the danger pill inks are
 *  of one lightness, so their hue alone tells them apart. An entry that no longer happens fails its case, so the list only shrinks. */
const TOKEN_KNOWN: readonly string[] = [
  'abyssal-bloom live pill against danger pill 1.00',
  'carnival-midway live pill against danger pill 1.00',
]

for (const { id: theme } of THEMES) {
  test(`ink-4 is a visible non-text tier, and the pills and the field edge reach their floors (${theme})`, async ({ page }) => {
    await wear(page, theme)
    const r = await page.evaluate(() => {
      /* A palette may answer `color(srgb ...)`, so the browser rasterizes each color to read it. */
      const canvas = document.createElement('canvas')
      const draw = canvas.getContext('2d', { willReadFrequently: true })!
      const parse = (c: string) => {
        draw.clearRect(0, 0, 1, 1)
        draw.fillStyle = c
        draw.fillRect(0, 0, 1, 1)
        const [r, g, b, a] = draw.getImageData(0, 0, 1, 1).data
        return { rgb: [r!, g!, b!], a: a! / 255 }
      }
      const lum = (rgb: number[]) => {
        const f = (v: number) => {
          const x = v / 255
          return x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4
        }
        return 0.2126 * f(rgb[0] ?? 0) + 0.7152 * f(rgb[1] ?? 0) + 0.0722 * f(rgb[2] ?? 0)
      }
      const ratio = (a: number[], b: number[]) => {
        const x = lum(a)
        const y = lum(b)
        return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05)
      }
      const over = (top: { rgb: number[]; a: number }, bot: number[]) => top.rgb.map((v, i) => v * top.a + (bot[i] ?? 0) * (1 - top.a))
      const probe = (css: string) => {
        const el = document.createElement('span')
        el.style.color = css
        document.body.append(el)
        const c = getComputedStyle(el).color
        el.remove()
        return parse(c)
      }
      const grounds = ['--bn-bg', '--bn-surface', '--bn-surface-2'].map((t) => probe(`var(${t})`).rgb)
      /* A TAG STANDS ON ONE OPAQUE GROUND, its tone's tint over the surface, wherever it lies. */
      const surface = probe('var(--bn-surface)').rgb
      const ink3 = probe('var(--bn-ink-3)').rgb
      const ink4 = probe('var(--bn-ink-4)').rgb
      const edge = probe('var(--bn-field-edge)').rgb
      const pills = ['accent', 'ok', 'warn', 'danger', 'live'].map((tone) => {
        const ink = probe(`var(--bn-pill-ink-${tone})`).rgb
        const tint = probe(`var(--bn-${tone}-tint)`)
        return { tone, ink, worst: ratio(ink, over(tint, surface)) }
      })
      const hue = (rgb: number[]) => {
        const [r, g, b] = rgb.map((v) => v / 255) as [number, number, number]
        const max = Math.max(r, g, b)
        const min = Math.min(r, g, b)
        if (max === min) return 0
        const d = max - min
        const h = max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4
        return (h * 60 + 360) % 360
      }
      const live = pills.find((p) => p.tone === 'live')?.ink ?? [0, 0, 0]
      const danger = pills.find((p) => p.tone === 'danger')?.ink ?? [0, 0, 0]
      const apart = Math.min(Math.abs(hue(live) - hue(danger)), 360 - Math.abs(hue(live) - hue(danger)))
      const lightness = ratio(live, danger)
      return {
        ink4: Math.min(...grounds.map((g) => ratio(ink4, g))),
        tier: ratio(ink3, ink4),
        edge: Math.min(...grounds.map((g) => ratio(edge, g))),
        pills: pills.map((p) => ({ tone: p.tone, worst: p.worst })),
        apart,
        lightness,
      }
    })
    const floors: [string, number, number][] = [
      ['ink-4 on its worst ground', r.ink4, 3],
      ['ink-4 as a step below ink-3', r.tier, 1.25],
      ['field edge on its worst ground', r.edge, 3],
      ...r.pills.map((p): [string, number, number] => [`${p.tone} pill word`, p.worst, 4.5]),
    ]
    if (theme !== 'light') floors.push(['live pill against danger pill', r.lightness, 1.2])
    const under = floors.filter(([, ratio, floor]) => ratio < floor).map(([name, ratio]) => `${theme} ${name} ${ratio.toFixed(2)}`)
    expect(under, 'edges and tones under their floor, against the list of those that stand today').toEqual(
      TOKEN_KNOWN.filter((k) => k.startsWith(`${theme} `)),
    )
    expect(r.apart, 'the live and danger pills are two hues').toBeGreaterThanOrEqual(15)
    const field = page.locator('[data-kit-section="fields"] .bn-input').first()
    await expect(field).toHaveCSS('border-top-color', await tokenColor(page, '--bn-field-edge'))
    const okPill = page.locator('[data-kit-section="pills"] .bn-pill-ok').first()
    await expect(okPill).toHaveCSS('color', await tokenColor(page, '--bn-pill-ink-ok'))
  })
}

/** A control's drawn edge under 3 to 1 today, as "look classes ratio".
 *  An entry that no longer happens fails its case, so the list only shrinks. */
const RINGED_BUTTONS = [
  'bn-btn',
  'bn-btn.bn-btn-danger',
  'bn-btn.bn-btn-danger.bn-btn-lg',
  'bn-btn.bn-btn-danger.bn-btn-sm',
  'bn-btn.bn-btn-danger.bn-btn-xl',
  'bn-btn.bn-btn-icon',
  'bn-btn.bn-btn-lg',
  'bn-btn.bn-btn-ok',
  'bn-btn.bn-btn-ok.bn-btn-lg',
  'bn-btn.bn-btn-ok.bn-btn-sm',
  'bn-btn.bn-btn-ok.bn-btn-xl',
  'bn-btn.bn-btn-pill',
  'bn-btn.bn-btn-sm',
  'bn-btn.bn-btn-xl',
  'bn-chip',
]
/* In the three dark looks a button and a chip draw a hairline ring. In dark, a button sits on two grounds. */
const DRAWN_KNOWN: readonly string[] = [
  ...RINGED_BUTTONS.flatMap((name) => (name === 'bn-btn' ? [`dark ${name} 1.6`, `dark ${name} 1.7`] : [`dark ${name} 1.6`])),
  ...['abyssal-bloom', 'carnival-midway'].flatMap((look) => RINGED_BUTTONS.map((name) => `${look} ${name} 1.7`)),
]

for (const { id: look } of THEMES) {
  test(`every control on the page draws its edge at 3 to 1 (${look})`, async ({ page }) => {
    await wear(page, look)
    await page.mouse.move(0, 0)
    const { judged, under } = await page.evaluate(() => {
      const canvas = document.createElement('canvas')
      const draw = canvas.getContext('2d', { willReadFrequently: true })!
      /* The colors painted one over the next, the first one opaque. */
      const painted = (layers: string[]) => {
        for (const layer of layers) {
          draw.fillStyle = layer
          draw.fillRect(0, 0, 1, 1)
        }
        return [...draw.getImageData(0, 0, 1, 1).data].slice(0, 3)
      }
      const lum = (rgb: number[]) => {
        const [r, g, b] = rgb.map((v) => (v / 255 <= 0.04045 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4))
        return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!
      }
      const clear = (c: string) => c === 'transparent' || /(,|\/)\s*0\)$/.test(c)
      const found = new Set<string>()
      let seen = 0
      const controls = document.querySelectorAll<HTMLElement>(
        '[data-kit-section] :is(input:not([type="checkbox"], [type="radio"], [type="range"], [type="hidden"]), textarea, select, button, .bn-input, .bn-seg)',
      )
      for (const el of controls) {
        /* A specimen held in hover or focus is measured by its own case, not as an edge at rest. */
        if (el.closest('[data-force-state="hover"], [data-force-state="focus"]') !== null) continue
        if (el.matches(':disabled, [aria-disabled="true"]') || el.getClientRects().length === 0) continue
        const style = getComputedStyle(el)
        /* An edge is a border, or a ring drawn as a shadow with no offset and no blur. */
        const ring = /^((?:rgba?|color|oklab|oklch)\([^)]*\)) 0px 0px 0px [\d.]+px/.exec(style.boxShadow)
        const bordered = parseFloat(style.borderTopWidth) > 0 && style.borderTopStyle !== 'none' && !clear(style.borderTopColor)
        const edge = bordered ? style.borderTopColor : (ring?.[1] ?? 'transparent')
        if (clear(edge)) continue
        seen += 1
        const grounds = [getComputedStyle(document.body).backgroundColor]
        const above: string[] = []
        for (let at = el.parentElement; at !== null; at = at.parentElement) {
          const s = getComputedStyle(at)
          /* A tint laid over an opaque ground is a gradient of one color, which `backgroundColor` does not hold. */
          above.unshift(s.backgroundColor, ...Array.from(s.backgroundImage.matchAll(/linear-gradient\(((?:rgba?|color)\([^)]*\))/g), (flat) => flat[1]!))
        }
        grounds.push(...above)
        const ground = painted(grounds)
        const drawn = painted([...grounds, edge])
        const [hi, lo] = [lum(drawn), lum(ground)].sort((a, b) => b - a)
        const ratio = (hi! + 0.05) / (lo! + 0.05)
        const name = [...el.classList].filter((c) => !c.startsWith('is-')).join('.') || el.tagName.toLowerCase()
        if (ratio < 3) found.add(`${name} ${ratio.toFixed(1)}`)
      }
      return { judged: seen, under: [...found].sort() }
    })
    expect(judged, 'control: the page draws edges to judge').toBeGreaterThan(10)
    expect(
      under.map((u) => `${look} ${u}`),
      'edges under 3 to 1, against the list of those that stand today',
    ).toEqual(DRAWN_KNOWN.filter((k) => k.startsWith(`${look} `)))
  })
}

test.describe('under reduced motion', () => {
  /* `emulateMedia` and not `test.use`, which this Playwright's fixture types do not accept for
     `reducedMotion` (brand.spec.ts says the same, and there it used a context of its own). */
  test('the shimmer and the live dot stop, and nothing moves faster (UX-125)', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' })
    const shimmer = await page.locator('.bn-skeleton').first().evaluate((el) => getComputedStyle(el, '::after').animationIterationCount)
    const dot = await page.locator('.bn-dot-live').first().evaluate((el) => getComputedStyle(el).animationIterationCount)
    expect(shimmer, 'the skeleton shimmer still loops').toBe('1')
    expect(dot, 'the live dot still pulses').toBe('1')
  })
})

test.describe('on a touch screen', () => {
  test.skip(!PHONE_SPECS_ON, PHONE_OFF_REASON)
  test.use({ hasTouch: true, isMobile: true, viewport: { width: 390, height: 844 } })

  test('a key hint leaves as a whole phrase, a keycap in a control hides, and a bare keycap stays (UX-040)', async ({ page }) => {
    const drawn = (sel: string) =>
      page.evaluate((s) => Array.from(document.querySelectorAll<HTMLElement>(s)).filter((el) => el.getClientRects().length > 0).length, sel)
    expect(await page.locator('main .bn-keyhint').count(), 'the sheet draws a key hint').toBeGreaterThan(0)
    expect(await drawn('main .bn-keyhint'), 'a key hint still drawn on a touch screen').toBe(0)
    expect(await page.locator('main .bn-btn .bn-kbd').count(), 'the sheet draws keycaps in buttons').toBeGreaterThan(0)
    expect(await drawn('main .bn-btn .bn-kbd'), 'a keycap inside a button still drawn').toBe(0)
    /* a bare keycap in running text is left alone: hiding it alone breaks its sentence */
    const bare = page.locator('[data-kit-section="kbd"] .kit-row > .bn-kbd').first()
    await expect(bare).toBeVisible()
  })
})

test.describe('on a touch screen at 1440', () => {
  /* THE POINTER DECIDES, NOT THE WIDTH (CLAUDE.md, docs/DESIGN.md's own "an iPad in portrait is
     820px wide and all thumb"). `.bn-status-slot`'s two-row layout (kit.css) fires on
     `(max-width: 1023px), (hover: none) and (pointer: coarse)` — an OR of a width and a pointer
     — and every status-slot case above only ever drove the WIDTH half of it, always at a fine
     (mouse) pointer. A coarse pointer at a DESKTOP width was never exercised, so an `and` typed
     where the rule means `or` would still read green above (kit-frame-2, 2026-09-24).
     OBSERVED RED BEFORE IT WAS KEPT. Mutation: `.bak` kit.css and change this query's leading
     `,` to `and`. The grid stays four columns at 1440 on a touch context and both assertions
     below fail. */
  test.use({ hasTouch: true, viewport: { width: 1440, height: 900 } })

  test('the status slot still draws two rows at 1440 on a coarse pointer (D313)', async ({ page }) => {
    const spec = page.locator('[data-specimen="status-slot"]')
    await spec.scrollIntoViewIfNeeded()
    await spec.locator('[data-kit-answer="short"]').click()
    const notice = spec.locator('.bn-notice')
    await expect(notice).toBeVisible()
    const icon = notice.locator('.bn-icon').first()
    const said = notice.locator('.bn-notice-said > summary')
    const [iconTop, saidTop, columns] = await Promise.all([
      icon.evaluate((el) => el.getBoundingClientRect().top),
      said.evaluate((el) => el.getBoundingClientRect().top),
      notice.evaluate((el) => getComputedStyle(el).gridTemplateColumns.split(' ').length),
    ])
    expect(columns, 'a coarse pointer drops the notice grid to three columns, even at 1440').toBe(3)
    expect(saidTop, 'the disclosure sits on a second row, under the sentence').toBeGreaterThan(iconTop + 4)
  })
})

/* THE DESK BEGINS AT 640: a half-width window with a mouse draws controls at their desk size, and a
 * coarse pointer keeps its finger sizes at every width. `test.use` sizes the page, since
 * `setViewport` counts a width under 768 as a phone. */
for (const { width, touch, pointer, heights } of [
  { width: 640, touch: false, pointer: 'a mouse', heights: [28, 34, 40] },
  { width: 720, touch: false, pointer: 'a mouse', heights: [28, 34, 40] },
  { width: 720, touch: true, pointer: 'a finger', heights: [40, 42, 46] },
]) {
  test.describe(`at ${width} with ${pointer}`, () => {
    test.use({ hasTouch: touch, viewport: { width, height: 900 } })

    test(`a button is ${touch ? "a finger's" : "the desk's"} height at ${width} with ${pointer}`, async ({ page }) => {
      expect(await page.evaluate(() => matchMedia('(pointer: coarse)').matches), 'the pointer is not the one this case names').toBe(touch)
      const drawnHeights = await page.evaluate(() =>
        ['bn-btn bn-btn-sm', 'bn-btn', 'bn-btn bn-btn-lg'].map((className) => {
          const button = document.createElement('button')
          button.className = className
          button.textContent = 'Press'
          document.body.append(button)
          const height = button.offsetHeight
          button.remove()
          return height
        }),
      )
      expect(drawnHeights, 'the small, the plain and the large button').toEqual(heights)

      /* A place is no finger size: the gap above a page's title stays with the page's side inset, narrow below 768. */
      const pageTop = await page.evaluate(() => {
        const probe = document.createElement('div')
        probe.style.height = 'var(--bn-page-top)'
        document.body.append(probe)
        const height = probe.offsetHeight
        probe.remove()
        return height
      })
      expect(pageTop, `--bn-page-top at ${width}`).toBe(16)

      /* A screen's own press block and a kit thumb row each have a finger block of their own: one of each sheet. */
      const own = await page.evaluate(() => {
        const draw = <T>(html: string, read: (el: HTMLElement) => T): T => {
          const host = document.createElement('div')
          host.innerHTML = html
          document.body.append(host)
          const value = read(host.querySelector<HTMLElement>('[data-probe]')!)
          host.remove()
          return value
        }
        const height = (html: string) => draw(html, (el) => el.offsetHeight)
        const floor = (html: string) => draw(html, (el) => parseFloat(getComputedStyle(el).minHeight) || 0)
        const press = (className = '') => `<button class="bn-btn ${className}" data-probe>Press</button>`
        return {
          'the paid read foot': height(`<div class="runs-composer-foot">${press()}</div>`),
          'a Capture press': height(`<div class="capture-section">${press()}</div>`),
          'the Runs back press': height(press('runs-back')),
          'the re-check foot': height(`<div class="review-recheck-foot">${press()}</div>`),
          'a Review chip': height('<button class="review-chip" data-probe>Chip</button>'),
          'a kit list row floor': floor('<div class="bn-list-row" data-probe>Row</div>'),
          'a kit data link floor': floor('<a class="bn-datalink" href="#/gallery" data-probe>Link</a>'),
        }
      })
      const press = touch ? 40 : 34
      expect(own, 'the presses and rows with a finger block of their own').toEqual({
        'the paid read foot': press,
        'a Capture press': press,
        'the Runs back press': press,
        'the re-check foot': press,
        'a Review chip': touch ? 40 : 30,
        'a kit list row floor': touch ? 48 : 0,
        'a kit data link floor': touch ? 40 : 0,
      })
    })
  })
}

/* THE PHONE CHROME'S OWN SEAM MOVED TO 640, NOT 768 (owner ruling, the shell lane: 720 gets the
 * DESKTOP rail, docs/DESIGN.md's "640 the phone/tablet seam"). Two of the kit's own rules
 * answered to the shell's OLD seam (767) rather than to `.bn-tabbar`'s actual presence: the
 * sheet/dialog bottom-rise (kit.css, "on a phone every sheet and dialog rises from the bottom")
 * and the toast stack's 64px lift for the tab bar it clears. At 720 — a width that now draws the
 * desktop rail and NO tab bar — either rule still answering to 767 would rise a sheet from the
 * bottom of a desktop page, or lift a toast for a bar that is not there.
 * A REAL `Sheet` FOR THE FIRST HALF: the "sheet" specimen, edge-to-edge and pinned to the bottom
 * only below the seam.
 * A RAW `.bn-toasts` ELEMENT FOR THE SECOND: the kit's `Toaster` (kit/toast.tsx, not this lane's
 * file) only mounts one when a real toast is pushed, and nothing here can reach its module-scoped
 * `toast()` from outside React — so, exactly as `tokenColor()` above probes a token with a
 * disposable element, this probes kit.css's OWN rule the same way: append the one class the rule
 * matches, read where the box lands, remove it. Nothing about `Toaster`'s own behaviour is
 * under test here, only the stylesheet rule this lane changed.
 * OBSERVED RED BEFORE IT WAS KEPT. Mutation: `.bak` kit.css and put both media queries back at
 * `max-width: 767px`. At 720 the sheet rises from the bottom and the toast reports a 64px lift,
 * and both assertions below fail. */
for (const width of [639, 720] as const) {
  const phone = width < 640
  test(`at ${width}, ${phone ? 'a sheet rises from the bottom and the toast clears the tab bar' : 'a sheet stays on its own edge and the toast sits at the page corner'} (kit-frame-2)`, async ({
    page,
  }) => {
    await setViewport(page, { width, height: 900 })

    const opener = page.locator('[data-kit-open="sheet"]')
    await opener.scrollIntoViewIfNeeded()
    await opener.click()
    const sheet = page.locator('[data-bn-overlay="sheet"]')
    await expect(sheet).toBeVisible()
    const sheetBox = await sheet.evaluate((el) => {
      const r = el.getBoundingClientRect()
      return { left: Math.round(r.left), bottom: Math.round(r.bottom) }
    })
    if (phone) {
      expect(sheetBox.left, `${width}: the sheet spans edge to edge`).toBe(0)
      expect(sheetBox.bottom, `${width}: the sheet rises from the bottom of the viewport`).toBeGreaterThanOrEqual(899)
    } else {
      expect(sheetBox.left, `${width}: the sheet keeps its own width, not edge to edge`).toBeGreaterThan(0)
    }
    await page.keyboard.press('Escape')
    await expect(sheet).toHaveCount(0)

    const toastLift = await page.evaluate(() => {
      const el = document.createElement('div')
      el.className = 'bn-toasts'
      document.body.append(el)
      const lift = window.innerHeight - el.getBoundingClientRect().bottom
      el.remove()
      return Math.round(lift)
    })
    if (phone) {
      expect(toastLift, `${width}: the toast clears a 64px tab bar`).toBeGreaterThanOrEqual(60)
    } else {
      expect(toastLift, `${width}: the toast sits at the page's own corner gap, not lifted for a bar`).toBeLessThan(30)
    }
  })
}

test('every toggle shows the focus ring, whatever outline it wears (UX-100)', async ({ page }) => {
  const toolbar = page.locator('[data-specimen="toolbar"]')
  await toolbar.scrollIntoViewIfNeeded()
  /* the shape Shipping's dashed lane chip has: a one-class outline of its own, declared after
     base.css, which outranked the ring by source order before the toggle floor existed */
  await page.addStyleTag({ content: '.kit-test-dashed { outline: 1.5px dashed red; outline-offset: -1.5px; }' })
  const chip = toolbar.locator('.bn-chip').first()
  await chip.evaluate((el) => el.classList.add('kit-test-dashed'))
  await toolbar.locator('input').focus()
  await page.keyboard.press('Tab')
  await expect(chip).toBeFocused()
  await expect(chip).toHaveCSS('outline-style', 'solid')
  await expect(chip).toHaveCSS('outline-width', '2px')
})

test('the toolbar: one control height, and at 390 the field takes the whole first row', async ({ page }) => {
  for (const width of [1440, 390]) {
    if (phoneOff(width)) continue
    await setViewport(page, { width, height: 900 })
    const toolbar = page.locator('[data-specimen="toolbar"] .bn-toolbar')
    await toolbar.scrollIntoViewIfNeeded()
    const m = await toolbar.evaluate((root) => {
      const kids = Array.from(root.children) as HTMLElement[]
      const boxes = kids.map((el) => el.getBoundingClientRect())
      const rootBox = root.getBoundingClientRect()
      const field = boxes[0]
      return {
        heights: [...new Set(boxes.map((b) => Math.round(b.height)))],
        fieldFull: field !== undefined && Math.abs(field.width - rootBox.width) <= 1,
        othersBelow: boxes.slice(1).every((b) => field !== undefined && b.top >= field.bottom - 1),
      }
    })
    expect(m.heights, `${width}: one control height`).toHaveLength(1)
    if (width === 390) {
      expect(m.fieldFull, '390: the field takes the whole first row').toBe(true)
      expect(m.othersBelow, '390: the chips and the sort wrap below the field').toBe(true)
    }
  }
})

test('a section inside a layer is an h3, and on the page an h2', async ({ page }) => {
  await expect(page.locator('[data-specimen="section"] section.bn-section h2')).toHaveCount(1)
  const opener = page.locator('[data-kit-open="sheet"]')
  await opener.scrollIntoViewIfNeeded()
  await opener.click()
  const sheet = page.locator('[data-bn-overlay="sheet"]')
  await expect(sheet.locator('section.bn-section h3')).toHaveCount(1)
  await page.keyboard.press('Escape')
})

/* EVERY LAYER AND MESSAGE THE PAGE OFFERS. They are found by what a press says about itself, so a new one is read
 * with no edit here. A layer opened from inside a layer is found the same way. */
const OPENERS =
  'main [data-kit-open], main [aria-haspopup]:not(:disabled, [aria-disabled="true"]), main [data-float-door], main [data-kit-answer]'
const OPENED = '[data-bn-overlay], [data-history-float], .bn-pick-panel'

/** Open each in turn and hand it to `read`. `keep` picks the presses of one case, so that no case holds them all.
 *  Returns the presses that say they open a layer and open none. */
async function everyOpened(
  page: Page,
  read: (where: string, include: string[][]) => Promise<void>,
  keep: (at: number) => boolean,
): Promise<string[]> {
  await answerPriceReads(page)
  const dead: string[] = []
  const layers = page.locator(OPENED)
  const openers = page.locator(OPENERS)
  const total = await openers.count()
  expect(total, 'control: the page offers layers to open').toBeGreaterThan(10)
  for (let i = 0; i < total; i++) {
    if (!keep(i)) continue
    const opener = openers.nth(i)
    const where = await opener.evaluate(
      (el) => el.getAttribute('data-kit-open') ?? el.getAttribute('data-kit-answer') ?? el.getAttribute('aria-label') ?? el.textContent ?? '',
    )
    const answer = (await opener.getAttribute('data-kit-answer')) !== null
    /* A list takes the room beside its press, and one with little room scrolls. From the middle of the window it
     * has its full height, wherever the press before left the page. */
    await opener.evaluate((el) => el.scrollIntoView({ block: 'center', behavior: 'instant' }))
    await opener.click()
    await settleMotion(page)
    if (answer) {
      await read(where, [['[data-specimen="status-slot"]']])
      continue
    }
    if ((await layers.count()) === 0) {
      dead.push(where)
      continue
    }
    /* A price card is read once its own reads have answered. */
    await expect(page.locator('[data-history-float]:not([data-state="ready"])')).toHaveCount(0)
    await settleAnimations(page)
    await read(where, [[OPENED]])
    const inner = page.locator('[data-bn-overlay] :is([data-kit-open], [aria-haspopup]:not(:disabled))')
    const nested = await inner.count()
    for (let j = 0; j < nested; j++) {
      const before = await layers.count()
      await inner.nth(j).click()
      await expect(layers, `${where}: the press inside it opened nothing`).toHaveCount(before + 1)
      await settleMotion(page)
      await read(`${where} > ${j}`, [[OPENED]])
      await page.keyboard.press('Escape')
      await expect(layers).toHaveCount(before)
    }
    await page.keyboard.press('Escape')
    await expect(layers, `${where}: Escape left it open`).toHaveCount(0)
  }
  return dead
}

/* AXE ON THE KIT, IN EVERY LOOK, AT REST AND WITH EACH LAYER OPEN. What fails today is listed by look and selector
   with its reason. A violation not listed fails. A listed entry that matches nothing in its look fails too, so the
   list only shrinks: take the entry out in the commit that fixes it. */
/** `where` is "at rest", or the press that opened the layer. */
type Known = { readonly look: string; readonly where: string; readonly rule: string; readonly selector: string; readonly why: string }

const listed = (looks: readonly string[], where: string, rule: string, selectors: readonly string[], why: string): Known[] =>
  looks.flatMap((look) => selectors.map((selector) => ({ look, where, rule, selector, why })))

const AXE_KNOWN: readonly Known[] = [
  ...['SetAnyAny', 'empty-pick'].flatMap((where) =>
    listed(
      THEMES.map((t) => t.id),
      where,
      'aria-required-children',
      [where === 'empty-pick' ? '#kit-empty-pick-list' : '-list'],
      "a pick list with no choices is a listbox with no option; a change to the kit's PickPanel mends it",
    ),
  ),
  ...['popover', 'sheet'].flatMap((where) =>
    listed(
      THEMES.map((t) => t.id),
      where,
      'aria-required-children',
      ['.bn-popover'],
      "the specimen's menu holds rows with no menu item role; a change to the kit page mends it",
    ),
  ),
  ...['Volcanion', 'Gardevoir ex', 'Charizard'].flatMap((card) =>
    listed(
      ['light', 'dark'],
      `Price History for ${card}`,
      'color-contrast',
      ['.hfloat-quiet'],
      'the price card says a price is missing in ink-4, the tone for drawings, under 4.5:1',
    ),
  ),
]

/** Part 0 is the page at rest. Parts 1 to `SHARES` each open one share of the layers. More layers on the page
 *  need more shares, so that each case ends well inside its timeout. */
const SHARES = 12

for (const { id: look } of THEMES) {
  for (const width of [1440, 820]) {
    for (let part = 0; part <= SHARES; part++) {
      const what = part === 0 ? 'the page at rest' : `layers, share ${part} of ${SHARES}`
      test(`axe finds nothing on the kit but what is listed: ${what} (${look}, ${width})`, async ({ page }) => {
        await page.emulateMedia({ reducedMotion: 'reduce' })
        await setViewport(page, { width, height: 900 })
        await wear(page, look)
        await addAxe(page)
        const seen = new Set<number>()
        const unlisted = new Set<string>()
        const opened = new Set<string>()
        const read = async (where: string, include: string[][]) => {
          const from = where.split(' > ')[0]!
          opened.add(from)
          const { violations } = await runAxe(page, include, { resultTypes: ['violations'] })
          for (const v of violations) {
            const at = AXE_KNOWN.findIndex((k) => k.look === look && k.where === from && k.rule === v.rule && v.target.includes(k.selector))
            if (at >= 0) seen.add(at)
            else unlisted.add(`${where}: ${v.rule} ${v.target}`)
          }
        }
        if (part === 0) await read('at rest', [['main[data-bn-page]']])
        else {
          const dead = await everyOpened(page, read, (at) => at % SHARES === part - 1)
          expect(dead, 'presses that say they open a layer and open none').toEqual([])
        }
        expect([...unlisted], `axe violations nobody owns:\n${[...unlisted].join('\n')}`).toEqual([])
        const stale = AXE_KNOWN.filter((k, at) => k.look === look && opened.has(k.where) && !seen.has(at)).map((k) => `${k.where}: ${k.rule} ${k.selector}`)
        expect(stale, 'listed violations that are gone: take them off the list').toEqual([])
      })
    }
  }
}

test('Mark sold is the same icon-only accent button and the same width on every row', async ({ page }) => {
  /* OWNER RULING (card-detail spec): one control, no chosen copy, an icon with no visible words (the accessible name stays). Read as computed style so a
     row that drifts to another variant or width goes red. */
  const sells = page.locator('.card-locations-owner .card-locations-sell')
  expect(await sells.count()).toBeGreaterThan(1)
  const drawn = await sells.evaluateAll((els) =>
    els.map((el) => {
      const s = getComputedStyle(el)
      return { bg: s.backgroundColor, ink: s.color, width: Math.round(el.getBoundingClientRect().width), iconOnly: el.classList.contains('bn-icon-btn') && (el.textContent ?? '').trim() === '', name: el.getAttribute('aria-label') ?? '' }
    }),
  )
  for (const one of drawn) {
    expect(one.iconOnly, 'every row draws the seal with no visible text').toBe(true)
    expect(one.name).toContain('Mark Sold')
    expect({ ...one, name: '' }).toEqual({ ...drawn[0]!, name: '' })
  }
  expect(drawn[0]!.width).toBe(128)
})

test('a meter with many cells never paints them over its end label at a narrow width', async ({ page }) => {
  /* A pane of 410px leaves the Live figure little: 13 cells at 14px cannot fit beside "Cap 13,
     1 over", so the cells shrink and the label wraps under them, and never lies on top of them. */
  const meter = page.locator('.kit-meter-wide')
  await meter.evaluate((el) => { (el as HTMLElement).style.width = '100px' })
  const box = (await meter.boundingBox())!
  const end = (await meter.locator('.bn-meter-end').boundingBox())!
  /* THE CELLS THEMSELVES, not their container: a container squeezed to 6px still paints 13 cells. */
  const cellRects = await meter.locator('.bn-meter-cells > span').evaluateAll((els) =>
    els.map((el) => {
      const r = el.getBoundingClientRect()
      return { x: r.x, y: r.y, right: r.right, bottom: r.bottom }
    }),
  )
  expect(end.x + end.width, 'the label stays inside the meter').toBeLessThanOrEqual(box.x + box.width + 0.5)
  for (const cell of cellRects) {
    expect(cell.right, 'a cell stays inside the meter').toBeLessThanOrEqual(box.x + box.width + 0.5)
    const apart = end.y >= cell.bottom - 0.5 || end.x >= cell.right - 0.5
    expect(apart, 'no cell is painted over the label').toBe(true)
  }
})

/* WHOLE PHOTOGRAPH, NEVER A CROP: THE FULFILLER'S PHOTOGRAPH DRAWS THE WHOLE IMAGE, AT OR OVER THE SCREEN FLOOR.
 *
 * `object-fit: cover` filled the frame by construction, so a floor on painted size (320px, short
 * edge) passed while the card's bottom edge, where its number and rarity sit, was cut off. A
 * detector reading would catch that and is slow and can refuse, so this asks the two
 * things that make a clipping impossible: the fit is not a clipping one, and the frame has the
 * image's own aspect, so `contain` leaves no bar and the painted short edge is the frame's. */
test('the fulfiller photograph holds the whole image, clear of the 320px floor', async ({
  page,
}) => {
  const photo = page.locator(PHOTO).first()
  await expect(photo).toHaveCSS('object-fit', 'contain')
  const box = await photo.evaluate((node) => {
    const img = node as HTMLImageElement
    const r = img.getBoundingClientRect()
    return { w: r.width, h: r.height, nw: img.naturalWidth, nh: img.naturalHeight }
  })
  expect(box.nw).toBeGreaterThan(0)
  expect(Math.abs(box.w / box.h - box.nw / box.nh)).toBeLessThan(0.01)
  expect(Math.min(box.w, box.h)).toBeGreaterThanOrEqual(320)
})

test('the index lists every section the sheet draws', async ({ page }) => {
  const sections = await page.locator('[data-kit-section]').evaluateAll((els) => els.map((el) => (el as HTMLElement).dataset.kitSection))
  expect(sections.length).toBeGreaterThan(20)
  await expect(page.locator('.kit-index-link'), `the index misses some of: ${sections.join(', ')}`).toHaveCount(sections.length)
})

test('the sample of a refused write shows its refusal, never an app fault', async ({ page }) => {
  const specimen = page.locator('[data-specimen="SettingsGroup and SettingsOp"]')
  await specimen.getByRole('button', { name: /Write that refuses/ }).click()
  const notice = specimen.locator('.bn-notice')
  await expect(notice).toBeVisible()
  await expect(notice, 'the sample reads as a fault in the app').not.toContainText(/failed before the server|hit a problem|Reload the page/i)
  await expect(notice).toContainText(/refused/i)
})

/** What the real routes answer for a SKU no card has carried, as the sample's made-up cards are. */
async function answerPriceReads(page: Page): Promise<void> {
  await page.route(/\/pipeline\/products\/[^/]+\/history$/, (route) =>
    route.fulfill({ status: 404, contentType: 'application/json', body: JSON.stringify({ error: { code: 'sku_unknown', message: 'No card in this store has ever carried SKU GALLERY-1.' } }) }),
  )
  await page.route(/\/pipeline\/price-facts/, (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ sku: 'GALLERY-1', name: null, at: null, through: null, prices: null, shelf: null, days: [], facts: {} }) }),
  )
}

test('the price history card sample draws a chart when the store has never held its made-up cards', async ({ page }) => {
  await answerPriceReads(page)
  await page.locator('[data-float-row="1"] [data-float-price]').click()
  const card = page.locator('[data-history-float]')
  await expect(card).toHaveAttribute('data-state', 'ready')
  await expect(card, 'the sample shows a refusal about a made-up card').not.toContainText('No card in this store')
  await expect(card.locator('.producthistory-chart')).toHaveCount(1)
})

/* EVERY LAYER OF THE KIT STANDS UNDER THE TOAST STACK, so each keeps its title and its buttons clear of a refusal that stays. */
for (const [kind, name, verbs] of [
  ['sheet', 'sheet', ['Save', 'Cancel']],
  ['confirm', 'confirm', ['Delete 3 cards', 'Cancel']],
] as const) {
  for (const size of [
    { width: 1440, height: 900 },
    { width: 1440, height: 800 },
    { width: 1180, height: 820 },
    { width: 820, height: 1180 },
    { width: 820, height: 800 },
  ]) {
    test(`refusal toasts that stay neither cover nor move a ${name}’s title and buttons, at ${size.width}x${size.height}`, async ({ page }) => {
      await setViewport(page, size)
      const opener = page.locator(`[data-kit-open="${kind}"]`)
      await opener.scrollIntoViewIfNeeded()
      await opener.click()
      const layer = page.locator('[data-bn-overlay]')
      const controls: Control[] = [
        ['the title', layer.locator('h2')],
        ['Close', layer.getByRole('button', { name: 'Close', exact: true })],
        ...verbs.map((verb): Control => [verb, layer.getByRole('button', { name: verb, exact: true })]),
      ]
      const before = await toastsComeAndKeepClear(page, controls)
      /* Where the dialog is short and the window's corner is free, the stack stays in its corner. */
      if (kind === 'confirm' && size.width === 1440) {
        const gap = await page.locator('.bn-toasts').evaluate((el) => {
          const r = el.getBoundingClientRect()
          /* The scrim fills what a fixed box can use: the window less its scrollbar gutter. */
          const usable = document.querySelector('.bn-scrim')!.getBoundingClientRect()
          return Math.max(usable.right - r.right, usable.bottom - r.bottom)
        })
        expect(gap, 'the stack left a free corner of the window').toBeLessThanOrEqual(24)
      }
      await dismissToasts(page)
      expect.soft(await placesOf(controls), 'dismissing the toasts moved a control of the layer').toEqual(before)
      if (kind === 'confirm') await everyStackHidesNothingItNeedNot(page, layer)
    })
  }
}

/* A MESSAGE REPLACED, OR A PRESS TAKEN AWAY, HANDS ITS FOCUS BACK to the dialog under it. */
for (const [how, act] of [
  ['a newer word about one thing replaces the message', 'replace'],
  ['its press is cleared', 'clear'],
] as const) {
  test(`the focus stays in the open dialog when ${how}`, async ({ page }) => {
    const opener = page.locator('[data-kit-open="confirm"]')
    await opener.scrollIntoViewIfNeeded()
    await opener.click()
    await expect(page.locator('[data-bn-overlay="modal"]')).toBeVisible()
    const id = await page.evaluate(async () => {
      const kit = (await import('/src/kit/toast.tsx' as string)) as {
        toastOnce: (input: { kind: 'receipt'; title: string; about: string; ttlMs: number; action: { label: string; onPress: () => void } }) => number
      }
      return kit.toastOnce({ kind: 'receipt', title: 'Marked sold', about: 'one-card', ttlMs: 0, action: { label: 'Undo', onPress: () => undefined } })
    })
    const press = page.locator('.bn-toasts').getByRole('button', { name: how.startsWith('its') ? 'Undo' : 'Dismiss', exact: true })
    await press.focus()
    await expect(press, 'control: the message holds the focus').toBeFocused()

    await page.evaluate(
      async ([what, at]) => {
        const kit = (await import('/src/kit/toast.tsx' as string)) as {
          toastOnce: (input: { kind: 'receipt'; title: string; about: string; ttlMs: number }) => number
          clearToastAction: (id: number) => void
        }
        if (what === 'clear') kit.clearToastAction(at as number)
        else kit.toastOnce({ kind: 'receipt', title: 'Marked sold again', about: 'one-card', ttlMs: 0 })
      },
      [act, id] as const,
    )

    expect(await focusUnderDialog(page), 'the focus of the message that changed dropped').toBe('the dialog or a message')
  })
}

/* A STACK IN ITS CORNER MOVES when only the dialog's content grows under it, so no choice stays covered. */
test('a choice that a dialog gains under standing refusals in the corner is not covered', async ({ page }) => {
  await setViewport(page, { width: 820, height: 1180 })
  const opener = page.locator('[data-kit-open="layered"]')
  await opener.scrollIntoViewIfNeeded()
  await opener.click()
  /* This dialog has no foot, so nothing below its body keeps the stack off. */
  const dialog = page.locator('[data-bn-overlay="modal"]')
  await expect(dialog).toBeVisible()
  await settleAnimations(page)
  /* Four stand tall enough for a dialog's content to grow into their corner. */
  for (let n = 0; n < 4; n += 1) await raiseRefusal(page)
  const stack = page.locator('.bn-toasts')
  expect(
    await stack.evaluate((el) => [el.hasAttribute('data-over'), el.hasAttribute('data-beside')]),
    'control: the stack stands in its corner',
  ).toEqual([false, false])
  const stood = (await stack.locator('.bn-toast').evaluateAll((all) => all.map((el) => el.getBoundingClientRect().toJSON() as DOMRect)))
    .sort((a, b) => a.y - b.y)[0]!

  /* What a late read does: the body gains a choice, and no one has pressed anything. The dialog is centered, so it
     grows by half at each end. */
  const body = dialog.locator('.bn-overlay-body')
  await body.evaluate((el, under) => {
    const gap = document.createElement('div')
    gap.style.cssText = `flex:none;grid-column:1 / -1;height:${Math.max(0, 2 * (under + 40 - el.getBoundingClientRect().bottom) - 60)}px`
    const choice = document.createElement('button')
    choice.textContent = 'A choice read late'
    choice.style.cssText = 'display:block;flex:none;grid-column:1 / -1;width:100%;height:60px'
    el.append(gap, choice)
  }, stood.y)
  await afterPaint(page)
  await settleAnimations(page)

  const choice: Control[] = [['the late choice', dialog.getByRole('button', { name: 'A choice read late' })]]
  const late = (await choice[0]![1].boundingBox())!
  expect(
    late.x < stood.x + stood.width && late.x + late.width > stood.x && late.y < stood.y + stood.height && late.y + late.height > stood.y,
    `the choice ${JSON.stringify(late)} did not grow under the place of the stack ${JSON.stringify(stood)}, so nothing is tested`,
  ).toBe(true)
  const view = (await body.boundingBox())!
  expect(late.y + late.height, 'control: the whole choice is in the view of the grown body').toBeLessThanOrEqual(view.y + view.height + 1)
  const stayed = await covered(page, choice)
  /* A window resize places the stack anew: this proves that a clear place exists. */
  await page.evaluate(() => window.dispatchEvent(new Event('resize')))
  await settleAnimations(page)
  expect(await covered(page, choice), 'control: placed anew, the stack leaves the choice clear').toEqual([])
  expect(stayed, 'the stack stayed on the choice that the dialog gained').toEqual([])
})

/* A STANDING TOAST IS NEVER REBUILT OR MOVED IN THE TREE when a dialog opens or closes: either restarts its drain bar, drops
 * what was pressed inside it and reads the alert out again. */
test('a dialog that opens and closes leaves a standing toast as it was', async ({ page }) => {
  await raiseRefusal(page)
  /* Raised with no settle after it, so the drain bar's animation is still running. */
  await page.evaluate(async () => {
    const kit = (await import('/src/kit/toast.tsx' as string)) as {
      toast: (input: { kind: 'receipt'; title: string; ttlMs: number }) => number
    }
    kit.toast({ kind: 'receipt', title: 'Marked sold', ttlMs: 600_000 })
  })
  await expect(page.locator('.bn-toasts .bn-toast-drain')).toHaveCount(1)
  type Held = { toastsHeld: Element[]; drainHeld: Animation | undefined; toastsInserted: number }
  await page.evaluate(() => {
    const held = window as unknown as Held
    held.toastsHeld = [...document.querySelectorAll('.bn-toasts .bn-toast')]
    held.drainHeld = document.querySelector('.bn-toasts .bn-toast-drain')?.getAnimations()[0]
    held.toastsInserted = 0
    new MutationObserver((records) => {
      for (const record of records) {
        for (const node of record.addedNodes) {
          if (held.toastsHeld.some((toast) => node.contains(toast))) held.toastsInserted += 1
        }
      }
    }).observe(document.body, { childList: true, subtree: true })
  })
  const asHeld = () =>
    page.evaluate(() => {
      const held = window as unknown as Held
      const now = [...document.querySelectorAll('.bn-toasts .bn-toast')]
      return {
        sameToasts: held.toastsHeld.every((toast, i) => toast === now[i]),
        insertedAgain: held.toastsInserted,
        sameDrain: held.drainHeld !== undefined && document.querySelector('.bn-toasts .bn-toast-drain')?.getAnimations()[0] === held.drainHeld,
      }
    })
  const asItWas = { sameToasts: true, insertedAgain: 0, sameDrain: true }

  const opener = page.locator('[data-kit-open="confirm"]')
  await opener.scrollIntoViewIfNeeded()
  await opener.click()
  await expect(page.locator('[data-bn-overlay="modal"]')).toBeVisible()
  /* One more arrives over the open dialog, again with no settle. */
  await page.evaluate(async () => {
    const kit = (await import('/src/kit/toast.tsx' as string)) as { toast: (input: { kind: 'refusal'; title: string }) => number }
    kit.toast({ kind: 'refusal', title: 'Nothing was paid for' })
  })
  await expect(page.locator('.bn-toasts .bn-toast')).toHaveCount(3)
  expect(await asHeld(), 'the dialog opening, or a toast arriving over it, rebuilt a standing toast').toEqual(asItWas)
  await page.keyboard.press('Escape')
  await expect(page.locator('[data-bn-overlay="modal"]')).toHaveCount(0)
  expect(await asHeld(), 'the dialog closing rebuilt a standing toast').toEqual(asItWas)
})

/* WHAT THE BUTTON PAINTS, filters and all: a pixel of its own ground, left of the label, and the label's color. */
async function painted(page: Page, button: Locator): Promise<{ ground: number[]; ink: number[] }> {
  const box = (await button.boundingBox())!
  const shot = await page.screenshot({ clip: { x: box.x + 5, y: box.y + box.height / 2, width: 1, height: 1 }, animations: 'disabled' })
  const ink = await button.evaluate((el) => getComputedStyle(el).color)
  return page.evaluate(
    async ([png, color]) => {
      const canvas = document.createElement('canvas')
      const draw = canvas.getContext('2d', { willReadFrequently: true })!
      const image = new Image()
      image.src = `data:image/png;base64,${png}`
      await image.decode()
      draw.drawImage(image, 0, 0, 1, 1)
      const ground = [...draw.getImageData(0, 0, 1, 1).data].slice(0, 3)
      draw.fillStyle = color!
      draw.fillRect(0, 0, 1, 1)
      return { ground, ink: [...draw.getImageData(0, 0, 1, 1).data].slice(0, 3) }
    },
    [shot.toString('base64'), ink] as const,
  )
}

const contrast = (a: number[], b: number[]) => {
  const light = (rgb: number[]) => {
    const [r, g, bl] = rgb.map((c) => (c / 255 <= 0.04045 ? c / 255 / 12.92 : ((c / 255 + 0.055) / 1.055) ** 2.4))
    return 0.2126 * r! + 0.7152 * g! + 0.0722 * bl!
  }
  const [hi, lo] = [light(a), light(b)].sort((x, y) => y - x)
  return (hi! + 0.05) / (lo! + 0.05)
}

test('a solid red button stays red and readable under the pointer, in every theme', async ({ page }) => {
  const button = page.locator('[data-specimen="button-danger-solid"] .bn-btn-danger-solid').first()
  await button.scrollIntoViewIfNeeded()
  for (const { id } of THEMES) {
    await wear(page, id)
    await page.mouse.move(0, 0)
    const rest = await painted(page, button)
    await button.hover()
    const under = await painted(page, button)
    const moved = Math.hypot(...rest.ground.map((c, at) => c - under.ground[at]!))
    expect.soft(moved, `${id}: the red fill is gone under the pointer (rest ${rest.ground}, hovered ${under.ground})`).toBeLessThan(60)
    expect
      .soft(contrast(under.ink, under.ground), `${id}: the label is fainter under the pointer than at rest`)
      .toBeGreaterThanOrEqual(contrast(rest.ink, rest.ground) * 0.8)
  }
})

/* One case for each way to be off, and one button of each kind: with both ways in one case it took 20 of its 30 seconds,
 * and a slow runner passed the limit. */
for (const off of ['aria-disabled', 'disabled']) {
  test(`a button that is off by ${off} does not light up under the pointer, whatever its kind`, async ({ page }) => {
    const looks = (el: Element) => {
      const style = getComputedStyle(el)
      return [style.backgroundColor, style.color, style.boxShadow, style.filter].join(' | ')
    }
    const kinds = await page.locator('[data-specimen^="button-"] .kit-row:first-child .bn-btn:first-child').all()
    expect(kinds.length, 'the kit page draws no button of each kind').toBeGreaterThanOrEqual(8)
    for (const button of kinds) {
      await button.scrollIntoViewIfNeeded()
      await button.evaluate((el, name) => el.setAttribute(name, 'true'), off)
      await page.mouse.move(0, 0)
      await settleAnimations(page)
      const rest = await button.evaluate(looks)
      await button.hover({ force: true })
      await settleAnimations(page)
      expect
        .soft(await button.evaluate(looks), `${await button.evaluate((el) => el.className)} set ${off} lights up under the pointer`)
        .toBe(rest)
      await button.evaluate((el, name) => el.removeAttribute(name), off)
    }
  })
}

/* EVERY PART THE KIT EXPORTS IS ON THE PAGE. The exports and their props are read from the kit's own source by
 * TypeScript's checker, and what the page draws is read from React's own tree under `Gallery`, by the identity of
 * each function, so no name in the page's text counts as a drawing. */

/** A component that cannot stand alone as a specimen, by name, with the reason. An entry that the page does draw,
 *  or that the kit no longer exports, fails. */
const NOT_ALONE: Readonly<Record<string, string>> = {
  Toaster: "the app's one toast stack, mounted once by the app; a second would draw every toast twice",
  SheetHost: 'the mount point for the sheets that screens register; it draws nothing of its own',
}

/** The parts that hold words a person or the server typed, which have no bound on their length. */
const HOLDS_THEIR_WORDS = ['BoxLabel', 'CardLine', 'EmptyState', 'Notice', 'ProductLink', 'Refusal', 'Select', 'Tile']

const LISTS_FROM_THE_STORE = ['CardPicker', 'PickPanel', 'SectionPicker', 'Select']

type Part = { readonly name: string; readonly file: string; readonly states: readonly string[] }

let partsRead: Part[] | undefined
function kitParts(): Part[] {
  if (partsRead !== undefined) return partsRead
  const app = fileURLToPath(new URL('..', import.meta.url))
  const config = ts.parseJsonConfigFileContent(ts.readConfigFile(`${app}tsconfig.json`, (f) => ts.sys.readFile(f)).config, ts.sys, app)
  const files = readdirSync(`${app}src/kit`)
    .filter((f) => /\.tsx?$/.test(f) && !f.includes('.specimens.'))
    .map((f) => `${app}src/kit/${f}`)
  const program = ts.createProgram([...files, `${app}node_modules/vite/client.d.ts`], config.options)
  const checker = program.getTypeChecker()
  const found = new Map<ts.Symbol, Part>()
  for (const file of files) {
    const module = checker.getSymbolAtLocation(program.getSourceFile(file)!)
    if (module === undefined) continue
    for (const exported of checker.getExportsOfModule(module)) {
      const symbol = exported.flags & ts.SymbolFlags.Alias ? checker.getAliasedSymbol(exported) : exported
      const declared = symbol.valueDeclaration
      /* A component is a PascalCase value that can be called: a hook starts lower case, a constant is all capitals
         or cannot be called, and a type has no value. */
      if (declared === undefined || !/^[A-Z].*[a-z]/.test(symbol.name)) continue
      /* A context is a constant, though React lets it be called. */
      const made = ts.isVariableDeclaration(declared) ? declared.initializer : undefined
      if (made !== undefined && ts.isCallExpression(made) && made.expression.getText().endsWith('createContext')) continue
      const call = checker.getTypeOfSymbolAtLocation(symbol, declared).getCallSignatures()[0]
      if (call === undefined) continue
      const props = call.getParameters()[0]
      const states: string[] = []
      for (const prop of props === undefined ? [] : checker.getPropertiesOfType(checker.getTypeOfSymbolAtLocation(props, declared))) {
        const type = checker.getTypeOfSymbolAtLocation(prop, declared)
        const members = type.isUnion() ? type.types : [type]
        if (prop.name === 'disabled') states.push('off')
        if (prop.name === 'busy') states.push('busy')
        if (prop.name === 'busy' && members.some((m) => m.isStringLiteral() && m.value === 'queued')) states.push('queued')
        if (prop.name === 'pending') states.push('pending')
        if (prop.name === 'pressed') states.push('pressed')
        if (prop.name === 'failure') states.push('refused')
        if (prop.name === 'value' && members.some((m) => (m.flags & ts.TypeFlags.Null) !== 0)) states.push('no value')
        /* A list a screen types out is never empty; these parts draw a list that the store fills. */
        if (LISTS_FROM_THE_STORE.includes(symbol.name) && (prop.name === 'options' || prop.name === 'sections')) states.push(`empty ${prop.name}`)
      }
      if (HOLDS_THEIR_WORDS.includes(symbol.name)) states.push('long words')
      found.set(symbol, { name: symbol.name, file: `/${declared.getSourceFile().fileName.slice(app.length)}`, states })
    }
  }
  partsRead = [...found.values()].sort((a, b) => a.name.localeCompare(b.name))
  return partsRead
}

/** Add to `seen`, by part name, the states of the instances the page draws right now. */
async function collect(page: Page, parts: readonly Part[], seen: Map<string, Set<string>>): Promise<void> {
  const now = await page.evaluate(async ([wanted, long]) => {
    type Fiber = { type: unknown; child: Fiber | null; sibling: Fiber | null; return: Fiber | null; memoizedProps: Record<string, unknown>; stateNode: { current: Fiber } }
    const load = async (file: string) => (await import(file)) as Record<string, unknown>
    const names = new Map<unknown, string>()
    for (const part of wanted) names.set((await load(part.file))[part.name], part.name)
    const gallery = (await load('/src/Gallery.tsx')).Gallery
    const main = document.querySelector('main[data-bn-page]')!
    let fiber = (main as unknown as Record<string, Fiber>)[Object.keys(main).find((k) => k.startsWith('__reactFiber$'))!]!
    while (fiber.return !== null) fiber = fiber.return
    let top: Fiber | null = null
    const find: Fiber[] = [fiber.stateNode.current]
    while (top === null && find.length > 0) {
      const at = find.pop()!
      if (at.type === gallery) top = at
      else for (let c = at.child; c !== null; c = c.sibling) find.push(c)
    }
    const words = (value: unknown, depth: number): number => {
      if (typeof value === 'string') return value.length
      if (depth > 4 || value === null || typeof value !== 'object') return 0
      return Math.max(0, ...Object.entries(value).map(([key, v]) => (key.startsWith('_') || key === 'className' || key === 'src' ? 0 : words(v, depth + 1))))
    }
    const out: [string, string[]][] = []
    const walk: Fiber[] = top === null ? [] : [top]
    while (walk.length > 0) {
      const at = walk.pop()!
      for (let c = at.child; c !== null; c = c.sibling) walk.push(c)
      const name = names.get(at.type)
      if (name === undefined) continue
      const p = at.memoizedProps
      const states: string[] = []
      if (p.disabled === true) states.push('off')
      if (p.busy !== undefined && p.busy !== false) states.push(p.busy === 'queued' ? 'queued' : 'busy')
      if (p.pending === true) states.push('pending')
      if (p.pressed === true) states.push('pressed')
      if (p.failure !== undefined && p.failure !== null) states.push('refused')
      if (p.value === null) states.push('no value')
      for (const list of ['options', 'sections']) {
        const value = p[list]
        if (Array.isArray(value) && value.length === 0) states.push(`empty ${list}`)
      }
      if (long.includes(name) && words(p, 0) >= 60) states.push('long words')
      out.push([name, states])
    }
    return out
  }, [parts, HOLDS_THEIR_WORDS] as const)
  for (const [name, states] of now) {
    const had = seen.get(name) ?? new Set<string>()
    for (const state of states) had.add(state)
    seen.set(name, had)
  }
}

/** The walk of the page is made once, in this many cases, so that no case holds it all. */
const WALKS = 3

/** Add to `seen` what one share of the walk draws. All the shares together are the page at rest, each layer it
 *  opens, and each press on a specimen that holds a state behind a press. */
async function walkShare(page: Page, parts: readonly Part[], seen: Map<string, Set<string>>, share: number): Promise<void> {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await collect(page, parts, seen)
  /* The lists and the price cards are one part each, so one of each shows every component they hold. */
  const repeated = await page.locator(OPENERS).evaluateAll((els) => {
    const had = new Set<string>()
    return els.map((el) => {
      const kind = el.hasAttribute('data-float-door') ? 'door' : el.getAttribute('aria-haspopup') === 'listbox' ? 'list' : null
      const again = kind !== null && had.has(kind)
      if (kind !== null) had.add(kind)
      return again
    })
  })
  const dead = await everyOpened(page, () => collect(page, parts, seen), (at) => at % WALKS === share && repeated[at] !== true)
  expect(dead, 'presses that say they open a layer and open none').toEqual([])
  if (share > 0) return
  const rows = page.locator('[data-specimen="SettingsGroup and SettingsOp"]')
  await rows.getByRole('button', { name: /Write that refuses/ }).click()
  await collect(page, parts, seen)
  await expect(rows.locator('.bn-notice')).toBeVisible()
  await collect(page, parts, seen)
  await rows.getByRole('button', { name: /Rename/ }).first().click()
  await collect(page, parts, seen)
  await page.locator('[data-kit-open="busy-confirm"]').click()
  await page.locator('[data-bn-overlay]').getByRole('button', { name: 'Delete 3 cards' }).click()
  await collect(page, parts, seen)
}

test.describe('the parts of the kit', () => {
  /* The two checks read what the walk's cases saw, so all of them run in order in one worker. */
  test.describe.configure({ mode: 'serial' })
  const seen = new Map<string, Set<string>>()
  const walked = new Set<number>()

  /* Reading the kit's types takes seconds, so it is a hook's work and not a part of each case's time. */
  test.beforeAll(() => {
    kitParts()
  })

  for (let share = 0; share < WALKS; share++) {
    test(`the page is walked for its parts, share ${share + 1} of ${WALKS}`, async ({ page }) => {
      await walkShare(page, kitParts(), seen, share)
      expect([...seen.keys()], 'control: the page tree was read').toContain('Button')
      walked.add(share)
    })
  }

  test('every component the kit exports is drawn on the page', () => {
    expect(walked.size, 'control: the whole walk ran; run this case with the walk cases').toBe(WALKS)
    const parts = kitParts()
    expect(parts.length, 'control: the kit source was read').toBeGreaterThan(40)
    const missing = parts.filter((p) => !seen.has(p.name) && NOT_ALONE[p.name] === undefined).map((p) => `${p.name} (${p.file})`)
    expect(missing, 'kit components with no specimen on #/gallery').toEqual([])
    const stale = Object.keys(NOT_ALONE).filter((name) => seen.has(name) || !parts.some((p) => p.name === name))
    expect(stale, 'listed as not drawable alone, yet drawn or gone: take them off the list').toEqual([])
  })

  test('every state a part can take from its props is drawn', () => {
    expect(walked.size, 'control: the whole walk ran; run this case with the walk cases').toBe(WALKS)
    const parts = kitParts()
    expect(parts.flatMap((p) => p.states), 'control: the props were read').toContain('queued')
    const missing = parts
      .filter((p) => seen.has(p.name))
      .flatMap((p) => p.states.filter((state) => !seen.get(p.name)!.has(state)).map((state) => `${p.name}: ${state}`))
    expect(missing, 'states a part can take that the page never draws').toEqual([])
  })
})

/* HOVER AND FOCUS ARE HELD STILL ON THE PAGE, as `data-force-state` already holds a pressed one. A part has the
 * state when the real pointer or keyboard changes its paint; the held specimen then paints exactly that. */
const POINTED = ['.bn-btn', '.bn-icon-btn', '.bn-chip', '.bn-seg-item', '.bn-input', '[aria-haspopup="listbox"]', '.bn-hidetoggle']

/* The parts whose first instance on the page does not stand for them: a variant, a tone, or a part that answers only
 * inside its own surface. Each is read in its own held specimen, which is its own plain twin with the hold taken off. */
type HeldPart = { readonly specimen: string; readonly part: string; readonly only?: 'hover' | 'focus' }
const HELD_PARTS: readonly HeldPart[] = [
  ...['default', 'primary', 'ghost', 'quiet', 'danger', 'danger-solid', 'ok', 'tint'].map((v) => ({ specimen: `button-${v}`, part: '.bn-btn' })),
  { specimen: 'icon-button-danger', part: '.bn-icon-btn' },
  { specimen: 'sort-header-grid', part: '.bn-sortth-grid' },
  { specimen: 'textarea', part: '.bn-textarea' },
  { specimen: 'checkbox', part: 'input[type="checkbox"]', only: 'focus' },
  { specimen: 'card-picker', part: '.bn-set-picker-card', only: 'hover' },
  { specimen: 'tab', part: '.bn-tab[aria-selected="false"]' },
  { specimen: 'menu-item', part: '.bn-menu-item' },
  { specimen: 'menu-item-danger', part: '.bn-menu-item-danger' },
  { specimen: 'list-row', part: '.bn-list-row' },
  { specimen: 'table-row', part: 'tbody tr', only: 'hover' },
  { specimen: 'tile-act', part: '.bn-tile-act' },
  { specimen: 'toast-close', part: '.bn-toast-close' },
  { specimen: 'receipt', part: '.bn-receipt .bn-btn' },
  { specimen: 'setting-row-danger', part: '.bn-set-op-danger' },
  { specimen: 'clear-all', part: '.bn-filterchips-clear' },
  { specimen: 'unread-line', part: '.bn-unread button' },
]

for (const state of ['hover', 'focus'] as const) {
  test(`each part that answers ${state} is drawn held in that state`, async ({ page }) => {
    const paint = (el: Element) => {
      const s = getComputedStyle(el)
      return [s.backgroundColor, s.color, s.borderTopColor, s.boxShadow, s.outlineStyle, s.outlineColor, s.filter, s.textDecorationLine].join(' | ')
    }
    /* The hold is a rule of its own, after the kit's. A hold written into the kit's selector leaves a check that
     * drops the pointer state from it, as the cursor spec does, matching the held copies alone. */
    const holds = await page.evaluate((held) => {
      let count = 0
      const alone: string[] = []
      const walk = (parent: CSSStyleSheet | CSSGroupingRule) => {
        const rules = Array.from(parent.cssRules)
        for (const [at, rule] of rules.entries()) {
          if ('cssRules' in rule) walk(rule as CSSGroupingRule)
          if (!(rule instanceof CSSStyleRule) || !rule.selectorText.includes(`[data-force-state="${held}"]`)) continue
          count += 1
          const own = rules[at - 1]
          const kept = own instanceof CSSStyleRule && own.selectorText.includes(`:${held}`) && !own.selectorText.includes('[data-force-state') && own.style.cssText === rule.style.cssText
          if (!kept) alone.push(rule.selectorText)
        }
      }
      for (const sheet of Array.from(document.styleSheets)) {
        try {
          walk(sheet)
        } catch {
          continue
        }
      }
      return { count, alone }
    }, state)
    expect(holds.count, `control: the page holds some ${state} rule`).toBeGreaterThan(2)
    expect(holds.alone, `held ${state} rules with no rule of the kit's own, as written, before them`).toEqual([])
    const faults: string[] = []
    let answered = 0
    for (const part of POINTED) {
      const plain = page.locator(`main [data-kit-section] ${part}:not([data-force-state] *, :disabled, [aria-disabled="true"], [aria-pressed="true"])`).first()
      await plain.scrollIntoViewIfNeeded()
      await page.mouse.move(0, 0)
      await settleAnimations(page)
      const rest = await plain.evaluate(paint)
      if (state === 'hover') await plain.hover()
      else await plain.evaluate((el) => (el as HTMLElement).focus({ focusVisible: true } as FocusOptions))
      await settleAnimations(page)
      const real = await plain.evaluate(paint)
      await plain.evaluate((el) => (el as HTMLElement).blur())
      await page.mouse.move(0, 0)
      if (real === rest) continue
      answered += 1
      const classes = await plain.evaluate((el) => el.className)
      const held = page.locator(`main [data-force-state="${state}"] ${part}[class="${classes}"]`).first()
      if ((await held.count()) === 0) {
        faults.push(`${part}: no specimen holds it`)
        continue
      }
      await settleAnimations(page)
      const drawn = await held.evaluate(paint)
      if (drawn !== real) faults.push(`${part}: the held specimen paints ${drawn}, the real ${state} paints ${real}`)
    }
    expect(answered, `control: some part answers ${state}`).toBeGreaterThan(2)
    expect(faults, `${state} states the page does not hold`).toEqual([])
  })
}

/** The held parts are read in this many cases a state, so that no case holds them all. */
const HELD_SHARES = 3

for (const state of ['hover', 'focus'] as const) {
  for (let share = 0; share < HELD_SHARES; share++) {
    test(`each part that answers ${state} is drawn held in that state: in its own specimen, share ${share + 1} of ${HELD_SHARES}`, async ({ page }) => {
      const faults: string[] = []
      /* A part's paint is its own and its children's: a row or a column head paints a box inside it. */
      const paintAll = (el: Element) =>
        [el, ...el.querySelectorAll('*')]
          .map((one) => {
            const s = getComputedStyle(one)
            return [s.backgroundColor, s.color, s.borderTopColor, s.boxShadow, s.outlineStyle, s.outlineColor, s.filter, s.textDecorationLine].join(' | ')
          })
          .join(' / ')
      for (const { specimen, part, only } of HELD_PARTS.filter((_, at) => at % HELD_SHARES === share)) {
        if (only !== undefined && only !== state) continue
        const holder = page.locator(`main [data-specimen="held-${specimen}"] [data-force-state="${state}"]`)
        if ((await holder.locator(part).count()) === 0) {
          faults.push(`held-${specimen}: no specimen holds ${part}`)
          continue
        }
        const wrapper = (await holder.elementHandle())!
        const target = (await holder.locator(part).first().elementHandle())!
        await target.scrollIntoViewIfNeeded()
        await page.mouse.move(0, 0)
        await settleAnimations(page)
        const drawn = await target.evaluate(paintAll)
        await wrapper.evaluate((el) => el.removeAttribute('data-force-state'))
        await settleAnimations(page)
        const rest = await target.evaluate(paintAll)
        if (state === 'hover') await target.hover()
        else await target.evaluate((el) => (el as HTMLElement).focus({ focusVisible: true } as FocusOptions))
        await settleAnimations(page)
        const real = await target.evaluate(paintAll)
        await target.evaluate((el) => (el as HTMLElement).blur())
        await page.mouse.move(0, 0)
        await wrapper.evaluate((el, was) => (el as Element).setAttribute('data-force-state', was), state)
        if (real === rest) faults.push(`held-${specimen}: the real ${state} of ${part} paints as at rest`)
        else if (drawn !== real) faults.push(`held-${specimen}: the held specimen paints ${drawn}, the real ${state} paints ${real}`)
      }
      expect(faults, `${state} states the page does not hold`).toEqual([])
    })
  }
}

test('each specimen says in one line what is drawn', async ({ page }) => {
  const specimens = page.locator('main :is([data-specimen], .kit-spec)')
  expect(await specimens.count(), 'control: the specimens were found').toBeGreaterThan(20)
  const faults = await specimens.evaluateAll((els) =>
    els.flatMap((el) => {
      const name = el.getAttribute('data-specimen') ?? el.querySelector('.bn-label')?.textContent ?? '?'
      const lines = el.querySelectorAll(':scope > [data-specimen-says]')
      if (lines.length !== 1) return [`${name}: ${lines.length} lines of words`]
      if (lines[0] !== el.lastElementChild) return [`${name}: its words are not under it`]
      return (lines[0]!.textContent ?? '').trim().split(/\s+/).length < 3 ? [`${name}: says nothing`] : []
    }),
  )
  expect(faults, 'specimens with no line under them that says what is drawn').toEqual([])
  /* A line that counts or names what is drawn says what is there. */
  await expect
    .soft(page.locator('main [data-specimen="held-button"] > [data-specimen-says]'), 'the specimen draws the one page Undo button')
    .toHaveText('The page Undo button held in hover, then in focus.')
  const meant = await page.locator('main [data-specimen="icon-meanings"] .kit-meaning').count()
  expect(meant, 'control: the meanings were listed').toBeGreaterThan(10)
  await expect
    .soft(page.locator('main [data-specimen="icon-meanings"] > [data-specimen-says]'), 'only some icons have a written meaning')
    .toHaveText(`${meant} of these icons have a written meaning, listed here.`)
  await expect
    .soft(page.locator('main [data-kit-section="held"] .bn-section-lede'), 'the section holds parts, and claims no more than that')
    .toHaveText('Parts that answer the pointer or the keyboard, held still: hover first, then focus.')
})

test("the page's own words hold no file name, record number, date or history", async ({ page }) => {
  const prose = await page
    .locator('main :is(.bn-section-lede, .bn-page-lede, .kit-spec-label, .kit-spec-note, [data-specimen-says], [data-specimen] > .bn-label)')
    .allTextContents()
  expect(prose.length, 'control: the words were read').toBeGreaterThan(20)
  const banned: [string, RegExp][] = [
    ['a file name', /[\w-]+\.(tsx?|jsx?|css|md|json|py|mjs)\b|\bdocs\//],
    ['a record number', /\b(D|DEBT|UXR?|UN|FLT|[FS])-?\d+\b|\bD-[a-z]+(-[a-z]+)+\b/],
    ['a date', /\b\d{4}-\d{2}-\d{2}\b|\b(January|February|March|April|June|July|August|September|October|November|December) \d/],
    ['history', /\b(used to|no longer|until now|previously|owner's ruling|was (deleted|removed|renamed))\b/i],
  ]
  const faults = prose.flatMap((line) => banned.filter(([, shape]) => shape.test(line)).map(([what]) => `${what}: ${line}`))
  expect(faults, 'notes on the page that hold what a note may not').toEqual([])
  const position = await page.locator('[data-kit-section="position"] .bn-section-lede').allTextContents()
  expect(position.join(' '), 'the position bar draws no percentage, so its note promises none').not.toMatch(/percent/i)
})
