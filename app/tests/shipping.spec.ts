// Protects: The shipping export routes rows into three lanes and never reaches the capture server.
// Governs: D16, D61, D63, D117, D196, D218
import { readFile } from 'node:fs/promises'
import { test, expect, type Download, type Locator, type Page, type Route } from '@playwright/test'
import { sealEveryTest, unloadPrevented } from './shell'
import { batchOf, order as orderRow, payloadOf, progressOf, shippingRow as row, threeLaneBatch } from './routeFixtures'

import type { OrderLineProgress, OrderRow, ShippingBatch } from '../src/types'
import { overlaps, rectOf } from './changedElsewhere'
import { isPhoneWidth, setViewport } from './phoneSwitch'
import { sameBox, settleMotion, type BoxRect } from './motionSettled'

/* NOTHING HERE MAY REACH THE CAPTURE SERVER, AND THE SHELL'S OWN READ IS NOT THIS SCREEN'S.
   `app/tests/shell.ts` carries the argument; the call has to sit above every hook and every
   case in the file, which is what `make docs-audit`'s `spec seal` row checks. */
sealEveryTest()

/* THE SHIPPING SCREEN, ASSERTED WHERE NOTHING ELSE CAN SEE IT.
 *
 * `make design-check` ONLY, AND NOT A HARNESS TEST — it must never become one. `docs/GATES.md`'s
 * harness contract is seven Python tests run at the Stop hook, and this starts a browser.
 *
 * WHY IT EXISTS AT ALL. `CLAUDE.md`'s hard rule is "A ROUTE IS NOT A FEATURE", and step 7's own
 * record is 7b shipping with three screens missing from `App.tsx`'s ROUTES table while harness,
 * lint, typecheck and docs-audit were ALL green. Nothing on the path that decides whether a
 * commit proceeds can tell whether a human can open a screen. This file is that check for
 * `#/shipping`, which is why its first case is the dullest one in it: does the hash resolve, and
 * does the nav offer the chord.
 *
 * THE STRONGEST CASES HERE ARE ABSENCES, and an absence is the form a later refactor cannot
 * quietly satisfy:
 *
 *   NO FIGURE IS EVER RENDERED AS ZERO. `pipeline/shipping.py` abstains precisely because a
 *   figure is missing — it refuses to let an absent weight mean a light one — and a screen that
 *   printed `0.0000 oz/item` under "No usable weight on the row" would undo the whole abstention
 *   in the one place the operator looks. Case 4 is that rule.
 *
 *   THE UNJUDGED ROW DRAWS NEITHER QUALITY WORD. `certain` is a two-way split on a JUDGED row —
 *   a published price against a published threshold, or an inference off a weight ratio — and on
 *   an abstention the same word would be a third meaning wearing one label. Case 3 asserts the
 *   absence beside the two presences.
 *
 *   THE FILTER REMOVES AND NEVER REORDERS. Case 5 records the rendered order, hides the middle
 *   lane, and asserts the survivors keep their original relative order — which is the property a
 *   `sort` slipped in later would break and a count-based assertion would not notice.
 *
 *   THE DOWNLOAD IS PRESSED ONLY OVER A STUBBED FILE ROUTE. Case 6 asserts the `href` and the
 *   `download` attribute; the cases that press it answer the file themselves (`FILE_ROUTE`).
 *
 * NO REAL REQUEST IS EVER MADE. Every route is intercepted, and the POST that hands the export
 * over is RECORDED rather than performed — which is what lets case 9 assert the exact shape the
 * screen would have sent.
 */

const VIEW_ROUTE = '/#/shipping'
const VIEW = 'main.shipping'

/** The browser is not told how long a file is held before it reads one, so no sentence names it. */
const A_TIME_SPAN = /\bmin(ute)?s?\b|half an hour/i

/** The batch id every stub answers with, and the one case 6 expects to find inside the
 *  download's `href`. */
const BATCH = 'b-2026-08-30-01'

/** Where the Download press fetches the file from. */
const FILE_ROUTE = /\/shipping\/batches\/[^/]+\/file\?/

/** A CSV body with no meaning whatsoever: the file never reaches a parser, because the route
 *  that would parse it is stubbed. What it has to be is a real `File` the browser can read as
 *  text, so `app/src/csvUpload.ts:readUpload` resolves and the screen gets as far as posting. */
const CSV = 'Order #,FirstName\nA2FFC195-0000F4-006AC,Ada\n'

type Wire = { method: string; path: string; body: unknown }

/* `row` and `batchOf` moved to `./routeFixtures` (D284's copy-ratchet fixtures) so
 * `copy-budget.spec.ts` can build the same `#/shipping` shapes without a second, drifting
 * copy. `routeFixtures.ts:batchOf`'s default `batch` id is this file's own `BATCH` constant,
 * kept in step deliberately — see that file's comment. */

/**
 * Land on the screen with every route it can reach intercepted, and return the log of what it
 * sent. Nothing is fetched on mount — that is the screen's own rule — so this leaves it on the
 * pre-read empty state and the cases drive it from there.
 *
 * THE ROUTES ARE THE ONES THE INTEGRATION PASS WIRES: `POST /shipping/batches` hands an upload
 * over and answers a batch, and `DELETE /shipping/batches/<batch>` forgets one. The file route
 * is stubbed by each case that presses Download.
 */
async function open(
  page: Page,
  options: {
    batch?: ShippingBatch
    refuse?: { code: string; message: string }
    /** The ledger's own orders (D63), for UX-008: a row whose order number is in here opens
     *  it via `OrderLink`. Empty by default, which is what leaves a row as plain text. */
    orders?: OrderRow[]
  } = {},
): Promise<Wire[]> {
  const wire: Wire[] = []

  /* THE HUB'S TWO READS, WHICH ARE NOT THIS SCREEN'S AND WERE THEREFORE MISSED. `#/shipping`
     is the Ship stage of `OrdersHub` — `Shipping.tsx` does nothing but point the route at it
     with `stage="ship"` — so the hub's own `getOrders` and `getInventory` fire on mount here
     as surely as they do on `#/orders`. Nothing in this file asked for them and nothing
     stubbed them, so both went to the capture port until `sealEveryTest` named them.

     EMPTY IS THE HONEST ANSWER RATHER THAN A CONVENIENCE. Every case in this file works from
     an uploaded export; D63's ledger is `orders.spec.ts`'s subject. What matters is that the
     Ship stage draws its lanes out of the file and not out of a store, which these two make
     true by holding nothing. */
  await page.route(/\/orders$/, async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(
        options.orders === undefined
          ? { summary: 'no orders', orders: [], resolution: { orders: [], counts: {} } }
          : payloadOf(options.orders, []),
      ),
    })
  })

  await page.route(/\/inventory$/, async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ version: 2, cards: {}, boxes: {}, listings: {} }),
    })
  })

  await page.route(/\/shipping\/batches$/, async (route) => {
    wire.push({
      method: route.request().method(),
      path: new URL(route.request().url()).pathname,
      body: route.request().postDataJSON(),
    })
    if (options.refuse !== undefined) {
      await route.fulfill({
        status: 400,
        contentType: 'application/json',
        /* THE ENVELOPE THE CAPTURE SERVER ACTUALLY SENDS — `{error: {code, message}}`, which
           `app/src/server.ts:errorEnvelope` is the only reader of. A flatter stub falls through
           to the invented `http_error` message, so the panel would draw "400 Bad Request from
           …" and this case would pass while asserting nothing about the sentence the server
           wrote. */
        body: JSON.stringify({ error: options.refuse }),
      })
      return
    }
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(options.batch ?? batchOf([row()])),
    })
  })

  await page.route(/\/shipping\/batches\/[^/]+$/, async (route) => {
    wire.push({
      method: route.request().method(),
      path: new URL(route.request().url()).pathname,
      body: null,
    })
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ batch: BATCH, forgotten: true }),
    })
  })

  await page.goto(VIEW_ROUTE)
  await expect(page.locator(VIEW)).toBeVisible()
  return wire
}

/** Hand the screen a file, the way the operator does: a real `File` on the real input, so
 *  `readUpload` runs and the screen posts what it read. `Buffer` is `capture-undo.spec.ts`'s
 *  precedent in this suite — Playwright's `setInputFiles` takes one and nothing else. */
async function readExport(page: Page): Promise<void> {
  /* BY ITS ACCESSIBLE NAME, NOT BY A CLASS. The stage was rebuilt around a drop zone whose
     input is visually hidden inside its label, so the old `.shipping-plain input` is gone; what
     has not changed is that the control a person uses to hand this screen an export is a file
     input they can name. A selector on the name survives the next redraw too. */
  await page.getByLabel('Read an export').setInputFiles({
    name: 'TCGplayer_ShippingExport_20260830.csv',
    mimeType: 'text/csv',
    buffer: Buffer.from(CSV),
  })
}

/* -------------------------------------------------------------------------------------- 1 */

test('the route resolves, and the nav offers it under its own chord', async ({ page }) => {
  await open(page)

  /* THE DULLEST ASSERTION IN THE FILE AND THE ONE THAT PAYS FOR IT. A screen absent from
     `App.tsx`'s ROUTES table renders the unresolved-hash page instead, which nothing else in
     this repo can tell — harness, lint, typecheck and docs-audit all stay green over it. */
  await expect(page.locator(VIEW)).toBeVisible()

  /* The chord is still `,S`, and it is still printed on the nav link — the keycap's own class
     went with the rebuild, so this reads the `kbd` inside the link for this route. */
  await expect(page.locator('a.app-nav-link[href="#/shipping"] kbd')).toHaveText(',S')
})

/* -------------------------------------------------------------------------------------- 2 */

test('before any file is read it says where the file comes from, and offers nothing else', async ({
  page,
}) => {
  await open(page)

  await expect(page.locator('.shipping-empty')).toContainText('Orders → Export Shipping')

  /* NOTHING IS DRAWN FROM A BATCH THERE IS NOT ONE OF. A chip strip of three zeroes or a dead
     download anchor would both be state the server does not hold — this screen makes no read on
     mount, and these two absences are what that decision looks like on screen. */
  await expect(page.locator('a.shipping-file')).toHaveCount(0)
  await expect(page.locator('.shipping-chip')).toHaveCount(0)
})

/* -------------------------------------------------------------------------------------- 3 */

const VALUE_ORDER = 'A2FFC195-0000F4-006AC'
const WEIGHT_ORDER = 'B31A0C7D-0001A2-00311'
const UNJUDGED_ORDER = 'C99E4410-0002B8-004F0'

/** One of each kind the screen has to tell apart: a certainty, an inference, and an
 *  abstention. */
function threeKinds(): ShippingBatch {
  return batchOf([
    row({ order: VALUE_ORDER, lane: 'parcel', reason: 'value_at_threshold', certain: true }),
    row({
      order: WEIGHT_ORDER,
      lane: 'parcel',
      reason: 'non_card_signal',
      certain: false,
      value: '12.40',
      weight_per_item_oz: '2.5000',
      item_count: 1,
    }),
    row({
      order: UNJUDGED_ORDER,
      lane: 'unjudged',
      reason: 'no_weight_data',
      certain: false,
      value: '18.00',
      weight_per_item_oz: null,
      item_count: 2,
    }),
  ])
}

test('a card says its reason only where it differs from its lane, and never the machine code', async ({
  page,
}) => {
  await open(page, { batch: threeKinds() })
  await readExport(page)

  const value = page.locator('.shipping-row').filter({ hasText: VALUE_ORDER })
  const weight = page.locator('.shipping-row').filter({ hasText: WEIGHT_ORDER })
  const unjudged = page.locator('.shipping-row').filter({ hasText: UNJUDGED_ORDER })

  /* TXT-01/UX-015: `value_at_threshold` IS the Parcel lane's own rule — its chip already says
     "$50 or more" — so the sentence would repeat the header on every such card and this row
     draws none. `non_card_signal` is the ground two grounds reach one lane on (D61), so it
     keeps its own sentence. The unjudged lane names no single ground in its header, so every
     abstention still says which one it is. */
  await expect(value.locator('.shipping-says')).toHaveCount(0)
  await expect(weight.locator('.shipping-says')).toHaveText(
    'Heavier per item than cards run, so something in it is not a card.',
  )
  await expect(unjudged.locator('.shipping-says')).toHaveText('Unweighed')

  /* UX-005/TXT-02: NO CARD PRINTS ITS RAW REASON STRING ANY MORE (D196). */
  await expect(page.locator('.shipping-reason')).toHaveCount(0)

  /* UX-063/TXT-03: the word moves off the card and into the icon's tooltip and accessible
     name — the visible face is the icon alone. */
  await expect(value.locator('.shipping-quality')).not.toContainText('Certain')
  await expect(value.locator('.shipping-quality')).toHaveAttribute('aria-label', /^Certain/)
  await expect(weight.locator('.shipping-quality')).not.toContainText('Inferred')
  await expect(weight.locator('.shipping-quality')).toHaveAttribute('aria-label', /^Inferred/)
  /* The word still exists once on screen, in the legend above the lanes. */
  await expect(page.locator('.shipping-quality-legend')).toContainText('Certain')
  await expect(page.locator('.shipping-quality-legend')).toContainText('Inferred')

  /* NEITHER WORD ON THE ABSTENTION. An abstention is not a low-confidence answer, it is the
     absence of one, and either word here would be a third meaning wearing one label. */
  await expect(unjudged.locator('.shipping-quality')).toHaveCount(0)

  /* The abstention lane is still counted and still named in words of its own — the words are
     'Needs a Look' now, which is the same third answer D61 argued for under a label that says
     what to do about it. */
  const chip = page.locator('.shipping-chip-unjudged')
  await expect(chip.locator('.shipping-chip-label')).toHaveText('Needs a Look')
  await expect(chip.locator('.shipping-chip-count')).toHaveText('1')
})

/* -------------------------------------------------------------------------------------- 3b */

test('a weight is shown only as evidence, rounded for a person, and never the plain card constant', async ({
  page,
}) => {
  /* Both rows carry the SAME weight, so this proves the gate is the REASON and not merely
     whether a weight is present — the defect (TXT-04) is 187 identical `0.0700` figures on
     cards whose reason never needed the number at all. */
  const cardsOnly = 'A1000000-000100-00100'
  const overWeight = 'A2000000-000200-00200'
  await open(page, {
    batch: batchOf([
      row({ order: cardsOnly, lane: 'envelope', reason: 'cards_only', certain: false, value: '4.25', weight_per_item_oz: '0.0700', item_count: 1 }),
      row({ order: overWeight, lane: 'parcel', reason: 'value_at_threshold', certain: true, value: '55.00', weight_per_item_oz: '0.0700', item_count: 1 }),
      row({
        order: WEIGHT_ORDER,
        lane: 'parcel',
        reason: 'non_card_signal',
        certain: false,
        value: '12.40',
        weight_per_item_oz: '2.5000',
        item_count: 1,
      }),
    ]),
  })
  await readExport(page)

  /* `cards_only` and `value_at_threshold` are the two reasons a lane's own rule already
     explains (LANE_OWN_REASON): the weight they happen to carry is not evidence. */
  await expect(page.locator('.shipping-row').filter({ hasText: cardsOnly }).locator('.shipping-figures')).not.toContainText('oz')
  await expect(page.locator('.shipping-row').filter({ hasText: overWeight }).locator('.shipping-figures')).not.toContainText('oz')

  /* `non_card_signal` is evidence — the ratio is heavier than cards run — so the weight stays,
     rounded to two places and read as "each" rather than the module's own four decimal places
     and "/item". */
  const weight = page.locator('.shipping-row').filter({ hasText: WEIGHT_ORDER })
  await expect(weight.locator('.shipping-figures')).toContainText('2.50 oz each')
  await expect(weight.locator('.shipping-figures')).not.toContainText('2.5000')
})

/* -------------------------------------------------------------------------------------- 4 */

test('an absent figure draws nothing at all, and never a zero', async ({ page }) => {
  const noWeight = 'D4410AAB-0003C1-00922'
  const noValue = 'E7712FF0-0004D3-00A05'
  await open(page, {
    batch: batchOf([
      /* A row the value rule answered without ever consulting the proxy — `pipeline/
         shipping.py` records that this is 58 of the fixture's 97 weightless orders, and the
         worst of them is a $1750 order with one item and no weight at all. */
      row({
        order: noWeight,
        lane: 'parcel',
        reason: 'value_at_threshold',
        certain: true,
        value: '1750.00',
        weight_per_item_oz: null,
        item_count: null,
      }),
      row({
        order: noValue,
        lane: 'unjudged',
        reason: 'no_value_data',
        certain: false,
        value: null,
        weight_per_item_oz: '0.0700',
        item_count: 2,
      }),
    ]),
  })
  await readExport(page)

  /* `0.0000 oz/item` under "no usable weight" is the defect this case exists for: it undoes the
     abstention in the last inch, and it is the exact shape a float pass already manufactured
     once — the spec records "a phantom sub-0.07 row" on a distribution whose true minimum is
     exactly 0.07. */
  const weightless = await page.locator('.shipping-row').filter({ hasText: noWeight }).innerText()
  expect(weightless).not.toMatch(/oz\/item/)

  /* And `$0.00` beside "no value on the row" would claim a free order. */
  const valueless = await page.locator('.shipping-row').filter({ hasText: noValue }).innerText()
  expect(valueless).not.toContain('$')
})

/* -------------------------------------------------------------------------------------- 5 */

test('the filter removes and never reorders', async ({ page }) => {
  /* THE LANES ARE THREE COLUMNS NOW, so the export's order survives WITHIN a lane rather than
     across the whole list, and the fixture is shaped to catch a sort inside one: two envelope
     orders, separated in the export by an order of another lane, whose ids sort the OTHER way
     round. A screen that sorted its rows would hand back `[secondEnvelope, firstEnvelope]`.
     A screen that grouped them is what this branch built, and grouping is a layout choice; the
     promise being asserted is that nothing reorders and the collapse only removes. */
  const firstEnvelope = 'F3000000-0005E4-00B11'
  const middle = 'F2000000-0006F5-00C22'
  const secondEnvelope = 'F1000000-000706-00D33'
  const parcel = 'F4000000-000817-00E44'

  /* THE ABSTENTION SITS IN THE MIDDLE OF THE EXPORT ON PURPOSE. With it at either end, a screen
     that quietly sorted its list would still pass — the survivors would come back in the order
     they went in by accident. From the middle, a sort has somewhere to move them to. */
  await open(page, {
    batch: batchOf([
      row({ order: firstEnvelope, lane: 'envelope', reason: 'cards_only', certain: false, value: '4.25' }),
      row({
        order: middle,
        lane: 'unjudged',
        reason: 'sub_single_weight',
        certain: false,
        value: '9.10',
        weight_per_item_oz: '0.0350',
        item_count: 2,
      }),
      row({ order: secondEnvelope, lane: 'envelope', reason: 'cards_only', certain: false, value: '6.10' }),
      row({ order: parcel, lane: 'parcel', reason: 'value_at_threshold', certain: true }),
    ]),
  })
  await readExport(page)

  /* `toHaveText` AND NOT `expect(await ...allTextContents())`. The second form is a SNAPSHOT
     with no auto-wait: it reads once, and a list that has not rendered yet reads as `[]` and
     fails an assertion about a product that is fine. It cost this file a red run on the first
     full-suite pass. The web-first form retries until the list matches or the timeout ends,
     and asserts exactly the same thing — count, text and order. */
  const envelope = page.locator('.shipping-lane-col-envelope .shipping-order')
  await expect(envelope).toHaveText([firstEnvelope, secondEnvelope])

  const orders = page.locator('.shipping-order')
  await expect(orders).toHaveText([firstEnvelope, secondEnvelope, parcel, middle])

  const chip = page.locator('.shipping-chip-unjudged')
  await chip.click()
  await expect(chip).toHaveAttribute('aria-pressed', 'false')
  await expect(orders).toHaveText([firstEnvelope, secondEnvelope, parcel])

  await chip.click()
  await expect(chip).toHaveAttribute('aria-pressed', 'true')
  await expect(orders).toHaveText([firstEnvelope, secondEnvelope, parcel, middle])
  await expect(envelope).toHaveText([firstEnvelope, secondEnvelope])
})

/* -------------------------------------------------------------------------------------- 6 */

test('the parcel file is offered as a download, and no press on the card opens to a single word', async ({
  page,
}) => {
  await open(page, { batch: threeKinds() })
  await readExport(page)

  const file = page.locator('a.shipping-file')
  const href = await file.getAttribute('href')

  /* The link keeps its address and attribute, which a modified press still follows. */
  expect(href ?? '').toMatch(
    new RegExp(`/shipping/batches/${BATCH}/file\\?name=pirateship-import\\.csv$`),
  )
  await expect(file).toHaveAttribute('download', 'pirateship-import.csv')

  const ship = page.locator('.shipping-ship')
  /* UX-150/TXT-05: the count is said ONCE, on the download button — the redundant "2 orders in
     the parcel lane are in this file" sentence beside it is gone. */
  await expect(ship).not.toContainText('in the parcel lane are in this file')
  await expect(ship.locator('.shipping-download-count')).toContainText('2 orders')

  /* A card may carry no fold at all. One it does carry opens to a sentence, and its press meets the
     40px thumb floor (D117): the hit area is the summary's box or its `::before` inset. */
  for (const fold of await ship.locator('details').all()) {
    const summary = fold.locator('summary')
    const hit = await summary.evaluate((el) =>
      Math.max(el.getBoundingClientRect().height, parseFloat(getComputedStyle(el, '::before').height) || 0),
    )
    expect.soft(hit, 'the fold press is under the thumb floor').toBeGreaterThanOrEqual(40)
    await summary.click()
    const opened = await fold.evaluate((el) =>
      [...el.children]
        .filter((child) => child.tagName !== 'SUMMARY')
        .map((child) => (child as HTMLElement).innerText)
        .join(' ')
        .trim(),
    )
    expect.soft(opened.split(/\s+/).length, `the fold opens to "${opened}", which says no limit`).toBeGreaterThanOrEqual(4)
  }
  await expect.soft(ship.getByText('Manual', { exact: true }), 'the card says the lone word Manual').toHaveCount(0)
})

test('where this device is not the Mac, the parcel file offers no link, its Download is off and says why, after Locations too', async ({
  page,
}) => {
  const held = threeKinds()
  const elsewhere: ShippingBatch = { ...held, file: { ...held.file, downloads_here: false } }
  await open(page, { batch: elsewhere })
  await page.route(/\/shipping\/batches\/[^/]+\/stamps$/, async (route) => {
    const filled: ShippingBatch = { ...elsewhere, stamps: { ledger_orders: 3, matched: 2, stamped: 2, unstamped: 0 } }
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(filled) })
  })
  await readExport(page)

  const ship = page.locator('.shipping-ship')
  const offersNothing = async (when: string) => {
    await expect(ship.locator('.shipping-download-count'), `${when}: the card drew no Download at all`).toBeVisible()
    await expect(ship.locator('a.shipping-file'), `${when}: a link the server would refuse is offered`).toHaveCount(0)
    await expect(ship.getByRole('button', { name: /Download/ }), `${when}: the Download press is not off`).toHaveAttribute(
      'aria-disabled',
      'true',
    )
    await expect(ship.getByText(/downloads on the Mac only/), `${when}: nothing says where the file downloads`).toBeVisible()
  }
  await offersNothing('after the read')

  await ship.getByRole('button', { name: 'Locations', exact: true }).click()
  await expect(ship.getByRole('button', { name: 'Refill', exact: true }), 'Locations did not replace the batch').toBeVisible()
  await offersNothing('after Locations')
})

/* -------------------------------------------------------------------------------------- 6b */

test('the file card names an object with its verb, and says its own memory note once', async ({
  page,
}) => {
  await open(page, { batch: threeKinds() })
  await readExport(page)

  /* UX-108: a verb and its object, so a screen reader and a skim both learn what is dropped. */
  await expect(page.getByRole('button', { name: 'Forget This File', exact: true })).toBeVisible()

  /* UX-150/TXT-05: one line for the memory note, not "held in memory for about N minutes" next
     to "nothing written to disk" — the empty state already says the file is never written. */
  const meta = page.locator('.shipping-file-meta')
  await expect(meta).toContainText('kept')
  await expect(meta).toContainText('min')
  await expect(meta).not.toContainText('written to disk')

  /* The icon and its word center together in the room the longer label holds. */
  const off = await page.locator('.shipping-file-card .shipping-pick').evaluate((button) => {
    const face = button.querySelector('.shipping-swap-btn > span:not([data-ghost])') as Element
    const icon = face.querySelector('svg') ?? (button.querySelector('svg') as Element)
    const word = document.createRange()
    word.selectNodeContents([...face.childNodes].find((node) => node.textContent === 'Replace') as Node)
    const outer = button.getBoundingClientRect()
    return icon.getBoundingClientRect().left - outer.left - (outer.right - word.getBoundingClientRect().right)
  })
  expect(Math.abs(off), `the Replace icon and word sit ${off}px off the middle of their button`).toBeLessThanOrEqual(1)
})

/* -------------------------------------------------------------------------------------- 7 */

test('an unjudged order is not in the parcel file', async ({ page }) => {
  await open(page, { batch: threeKinds() })
  await readExport(page)

  await expect(page.locator('.shipping-ship')).toBeVisible()

  /* AN ABSTENTION IS NEVER DEFAULTED INTO A LANE, and the download block is where that would
     leak: sweeping the unjudged pile into the parcel file spends money on postage nobody asked
     for, and doing it silently is worse than doing it. */
  await expect(page.locator('.shipping-ship')).not.toContainText(UNJUDGED_ORDER)
})

/* -------------------------------------------------------------------------------------- 8 */

test('a refusal is a sentence and a code, with nothing to press beside it', async ({ page }) => {
  await open(page, {
    refuse: {
      code: 'export_not_shipping',
      message:
        'That file is a Pricing export, not a Shipping export. Orders → Export Shipping is the ' +
        'one that carries an address.',
    },
  })
  await readExport(page)

  /* The refusal is drawn with the kit's Notice now — the server's sentence in its title slot
     and the reason code in its own — so this reads those two slots inside the screen's notice.
     What is asserted is unchanged: the sentence the SERVER wrote, and the code beside it. */
  const note = page.locator('.shipping-note')
  await expect(note.locator('.bn-notice-title')).toContainText(
    'That file is a Pricing export, not a Shipping export.',
  )
  await expect(note.locator('.bn-notice-code')).toHaveText('export_not_shipping')

  /* NO ANSWER CONTROL, AND NO DISABLED RETRY. Every refusal this route sends has one remedy —
     read a different file — and the file input in the header already is that control. A second
     button that only ever repeats the same rejection teaches the operator that pressing it means
     nothing. */
  await expect(note.locator('button')).toHaveCount(0)
  await expect(note.locator('a')).toHaveCount(0)
})

/* -------------------------------------------------------------------------------------- 9 */

test('the export crosses the wire as exactly a name and a body', async ({ page }) => {
  const wire = await open(page)
  await readExport(page)
  await expect(page.locator('.shipping-list')).toBeVisible()

  const posted = wire.find((one) => one.method === 'POST')
  expect(posted).toBeDefined()

  /* `CsvUpload` AND NOTHING ELSE. A field this screen invented on the way out — a lane, a
     threshold, a weight — would be a second copy of a rule `pipeline/shipping.py` owns, and the
     drift D16 exists to catch. The route takes a file; every judgement is made on the far side
     of it. */
  expect(Object.keys(posted?.body as Record<string, unknown>).sort()).toEqual(['content', 'name'])
})

/* -------------------------------------------------------------------------------------- 10 */

/* D218: NO DOT IS TYPED. `threeKinds()` puts a real batch on screen — a shipment count, an
 * expiry note and a parcel count on the download button — which is what actually reaches
 * `.shipping-file-meta` and `.shipping-download`; an empty batch (`before any file is read`,
 * above) never draws either element at all. */
test('no dot is typed on the file card or the download button (D218)', async ({ page }) => {
  await open(page, { batch: threeKinds() })
  await readExport(page)

  await expect(page.locator('.shipping-file-meta')).toContainText('order')
  await expect(page.locator('.shipping-download')).toContainText('order')

  const typedDot = /[·•]/
  await expect(page.locator('.shipping-file-meta')).not.toContainText(typedDot)
  await expect(page.locator('.shipping-download')).not.toContainText(typedDot)
})

/* -------------------------------------------------------------------------------------- 11 */

test('an order the ledger already knows opens it; an order it does not stays plain text (UX-008)', async ({
  page,
}) => {
  await open(page, { batch: threeKinds(), orders: [orderRow({ key: `TCGplayer:${VALUE_ORDER}`, number: VALUE_ORDER })] })
  await readExport(page)

  const value = page.locator('.shipping-row').filter({ hasText: VALUE_ORDER })
  const link = value.locator('a.bn-datalink')
  await expect(link).toHaveText(VALUE_ORDER)
  await expect(link).toHaveAttribute('href', '#/orders?order=' + encodeURIComponent(`TCGplayer:${VALUE_ORDER}`))

  /* The ledger never heard of this one (D63: the export and the ledger are two maps that only
     sometimes agree), so it stays a plain string rather than a link to nothing. */
  const weight = page.locator('.shipping-row').filter({ hasText: WEIGHT_ORDER })
  await expect(weight.locator('a.bn-datalink')).toHaveCount(0)
  await expect(weight.locator('.shipping-order')).toHaveText(WEIGHT_ORDER)
})

/* -------------------------------------------------------------------------------------- 12 */

test('on a phone every lane opens folded; off a phone every lane opens shown (UX-016/D61)', async ({
  page,
}) => {
  await setViewport(page, { width: 390, height: 844 })
  await open(page, { batch: threeKinds() })
  await readExport(page)

  /* THE LANE ORDER IS UNCHANGED (the owner's ruling keeps it) — what changes is that the
     operator sees three counts before a 37,000 px scroll, not after one. */
  for (const chip of await page.locator('.shipping-chip').all()) {
    await expect(chip).toHaveAttribute('aria-pressed', 'false')
  }
  await expect(page.locator('.shipping-row')).toHaveCount(0)
})

test('at 1440 every lane still opens shown, the desktop default', async ({ page }) => {
  await open(page, { batch: threeKinds() })
  await readExport(page)

  for (const chip of await page.locator('.shipping-chip').all()) {
    await expect(chip).toHaveAttribute('aria-pressed', 'true')
  }
  await expect(page.locator('.shipping-row')).toHaveCount(3)
})

/* ux-w2 B15 (order-pipeline.md). Asserts the "Needs a look" frame carries a solid warning border, not a
   dashed one. The dash belongs to the upload area alone. The frame is found by its accessible name, whatever its casing. */
test('ux-w2 B15: the "Needs a look" frame has a solid border and no dashed edge', async ({ page }) => {
  await open(page, { batch: threeKinds() })
  await readExport(page)
  const frame = page.getByRole('button', { name: /needs a look/i })
  await expect(frame, 'the Needs a look frame is drawn').toBeVisible()
  const styles = await frame.evaluate((el) => {
    const cs = getComputedStyle(el)
    return { border: [cs.borderTopStyle, cs.borderRightStyle, cs.borderBottomStyle, cs.borderLeftStyle], outline: cs.outlineStyle }
  })
  expect(styles.border, 'no border edge is dashed').not.toContain('dashed')
  expect(styles.outline, 'the outline is not dashed').not.toBe('dashed')
  expect(
    styles.border.includes('solid') || styles.outline === 'solid',
    `the frame draws a solid edge (reads ${JSON.stringify(styles)})`,
  ).toBe(true)
})

/* -------------------------------------------------------------------- the parcel name (D193) */

/* THE SHIP STAGE DRAWS THE PARCEL NAME ON EACH ROW THAT CARRIES ONE, IN BOLD, AND SAYS "SHIP TO IN
   BOLD" ONCE IN THE LEGEND ABOVE THE LANES. The legend appears only when a row has a name to key it
   to, so a file with no names never explains a word it does not use. */

test('a row with a parcel name draws Ship To with the name in bold, and the legend says so once', async ({ page }) => {
  await open(page, { batch: threeLaneBatch({ [VALUE_ORDER]: 'Mina Park' }) })
  await readExport(page)

  const value = page.locator('.shipping-row').filter({ hasText: VALUE_ORDER })
  await expect(value.locator('.bn-shipto')).toContainText('Ship To')
  await expect(value.locator('.bn-shipto-name')).toHaveText('Mina Park')
  await expect(value.locator('.bn-shipto-name')).toHaveCSS('font-weight', '600')
  await expect(page.locator('.shipping-legend-shipto')).toHaveCount(1)
  await expect(page.locator('.shipping-legend-shipto')).toHaveText('Ship To in Bold')

  /* A row with no name keeps no Ship To line of its own. */
  const weight = page.locator('.shipping-row').filter({ hasText: WEIGHT_ORDER })
  await expect(weight.locator('.bn-shipto')).toHaveCount(0)
})

test('the Ship To in Bold legend is drawn only when a row carries a parcel name', async ({ page }) => {
  await open(page, { batch: threeLaneBatch() })
  await readExport(page)
  await expect(page.locator('.shipping-row').filter({ hasText: VALUE_ORDER })).toBeVisible()

  await expect(page.locator('.shipping-legend-shipto')).toHaveCount(0)
  await expect(page.locator('.bn-shipto')).toHaveCount(0)
})

/* A ROW WHOSE PARCEL NAME IS SOMEONE ELSE'S ALSO SAYS WHOSE ORDER IT IS: "BOUGHT BY" AND THE BUYER,
   READ FROM THE LEDGER. A ROW WHOSE PARCEL NAME IS THE BUYER'S SAYS THE NAME ONCE, AND NO BUYER
   TWICE. A ROW WHOSE ORDER NUMBER THE LEDGER HOLDS TWICE SAYS NO BUYER AT ALL, because one name would
   be a guess about which order. Each absence asserts the parcel line first, so it cannot pass on a
   screen that draws no name. */

const BUYER = 'Ada Lovelace'

test('a row whose parcel name differs from its buyer draws Bought By the buyer, read from the ledger', async ({
  page,
}) => {
  await open(page, {
    batch: threeLaneBatch({ [VALUE_ORDER]: 'Mina Park' }),
    orders: [orderRow({ key: `TCGplayer:${VALUE_ORDER}`, number: VALUE_ORDER, buyer: BUYER })],
  })
  await readExport(page)

  const value = page.locator('.shipping-row').filter({ hasText: VALUE_ORDER })
  await expect(value, 'the row is drawn').toBeVisible()
  await expect(value.locator('.bn-shipto-by'), 'Bought By names the buyer the ledger holds').toContainText(
    `Bought By ${BUYER}`,
  )
  await expect(value.locator('.bn-shipto-name'), 'the parcel name is drawn as Ship To').toHaveText('Mina Park')
})

test('a row whose parcel name is its buyer draws the name once, and no Bought By', async ({ page }) => {
  await open(page, {
    batch: threeLaneBatch({ [VALUE_ORDER]: BUYER }),
    orders: [orderRow({ key: `TCGplayer:${VALUE_ORDER}`, number: VALUE_ORDER, buyer: BUYER })],
  })
  await readExport(page)

  const value = page.locator('.shipping-row').filter({ hasText: VALUE_ORDER })
  await expect(value, 'the row is drawn').toBeVisible()
  await expect(value.locator('.bn-shipto-name'), 'the parcel name is drawn as Ship To').toHaveText(BUYER)
  await expect(value, 'no Bought By, because the parcel goes to the buyer').not.toContainText('Bought By')
})

test('an order number the ledger holds twice draws the parcel name, and no Bought By', async ({ page }) => {
  await open(page, {
    batch: threeLaneBatch({ [VALUE_ORDER]: 'Mina Park' }),
    orders: [
      orderRow({ key: `TCGplayer:${VALUE_ORDER}`, number: VALUE_ORDER, buyer: BUYER }),
      orderRow({ key: `Other:${VALUE_ORDER}`, source: 'Other', number: VALUE_ORDER, buyer: 'Grace Hopper' }),
    ],
  })
  await readExport(page)

  const value = page.locator('.shipping-row').filter({ hasText: VALUE_ORDER })
  await expect(value, 'the row is drawn').toBeVisible()
  await expect(value.locator('.bn-shipto-name'), 'the parcel name is drawn as Ship To').toHaveText('Mina Park')
  await expect(value, 'no Bought By, because the ledger cannot say which buyer').not.toContainText('Bought By')
})

/* THE EMPTY STAGE SAYS WHAT A READ KEEPS, AND THE FILE CARD SAYS WHAT A READ SAVED. A read saves only
   each order's parcel name, on the order; the street stays in the file the operator downloaded. */

test('before a file is read, the empty stage says a read saves only the name each order ships to', async ({
  page,
}) => {
  await open(page)

  const note = page.locator('.shipping-empty-note')
  await expect(note, 'the empty-stage note is drawn').toBeVisible()
  await expect(note, 'it says a read saves only the name each order ships to').toContainText(
    'Reading it saves only the name each order ships to',
  )
  await expect(note, 'it says the street stays in the downloaded file').toContainText(
    'The street stays in the file you download',
  )
  await expect(note, 'the empty-stage note names a number of minutes').not.toContainText(A_TIME_SPAN)
})

test('a read that saves names says Ship To saved on the file card, with the count', async ({ page }) => {
  await open(page, { batch: { ...threeLaneBatch(), ship_to_saved: { named: 2, unchanged: 0, unknown: 0 } } })
  await readExport(page)

  await expect(page.locator('.shipping-file-meta'), 'the file card names how many orders were saved').toContainText(
    'Ship To saved on 2 orders',
  )
})

test('a read whose names were saved before says Ship To already saved, and no count', async ({ page }) => {
  await open(page, { batch: { ...threeLaneBatch(), ship_to_saved: { named: 0, unchanged: 2, unknown: 0 } } })
  await readExport(page)

  const meta = page.locator('.shipping-file-meta')
  await expect(meta, 'the file card says the names were already saved').toContainText('Ship To already saved')
  await expect(meta, 'the file card names no count for a read that saved nothing new').not.toContainText(
    'Ship To saved on',
  )
})

/* ------------------------------------------------------ what the ledger says about a row */

/** A ledger line of `wanted` copies with `recorded` pulled, stood down when `closed`. */
function ledgerLine(sku: string, wanted: number, recorded: number, closed = false): OrderLineProgress {
  const line = progressOf({ wanted, recorded })[0] as OrderLineProgress
  return {
    ...line,
    sku,
    closed_at: closed ? '2026-08-30T12:00:00+00:00' : null,
    closed_reason: closed ? 'not_shipping' : null,
  }
}

/** The row of `VALUE_ORDER`, over a ledger order in the state given. Every one of these is closed. */
async function ledgerRow(page: Page, over: Partial<OrderRow>) {
  const held = orderRow({ key: `TCGplayer:${VALUE_ORDER}`, number: VALUE_ORDER, open: false, ...over })
  await open(page, { batch: threeKinds(), orders: [held] })
  await readExport(page)
  return page.locator('.shipping-row').filter({ hasText: VALUE_ORDER })
}

const SHORT_ROWS: { name: string; over: Partial<OrderRow>; count: string | null; says: RegExp }[] = [
  {
    name: 'a canceled order with nothing pulled',
    over: { status: 'Canceled', terminal: true },
    count: '0 of 1',
    says: /cancell?ed/i,
  },
  {
    name: 'a shipped order one copy short',
    over: {
      status: 'Shipped - In Transit',
      terminal: true,
      wanted: 2,
      recorded: 1,
      progress: [ledgerLine('9191486', 2, 1)],
    },
    count: '1 of 2',
    says: /shipped/i,
  },
  {
    name: 'a stood-down order with nothing pulled',
    over: { status: 'Completed - Paid', progress: [ledgerLine('9191486', 1, 0, true)] },
    count: '0 of 1',
    says: /closed/i,
  },
  {
    name: 'an over-filled line beside a short one',
    over: {
      status: 'Completed - Paid',
      wanted: 2,
      recorded: 2,
      progress: [ledgerLine('9191486', 1, 2), ledgerLine('9191487', 1, 0, true)],
    },
    count: null,
    says: /closed/i,
  },
]

for (const shape of SHORT_ROWS) {
  test(`${shape.name} says so, and never that every copy is pulled`, async ({ page }) => {
    const line = await ledgerRow(page, shape.over)
    await expect(line).toHaveCount(1)
    await expect.soft(line).not.toContainText(/every copy pulled/i)
    await expect.soft(line).toContainText(shape.says)
    if (shape.count !== null) await expect.soft(line).toContainText(shape.count)
    // Two copies wanted and two recorded is not every line pulled, so the totals may not be shown as the count.
    else await expect.soft(line).not.toContainText('2 of 2')
  })
}

test('a shipped order says it already shipped, even with every copy pulled', async ({ page }) => {
  const line = await ledgerRow(page, {
    status: 'Shipped - In Transit',
    terminal: true,
    recorded: 1,
    progress: [ledgerLine('9191486', 1, 1)],
  })
  await expect(line).toContainText(/shipped/i)
})

test('an order with every line pulled still says every copy pulled', async ({ page }) => {
  const line = await ledgerRow(page, {
    status: 'Completed - Paid',
    recorded: 1,
    progress: [ledgerLine('9191486', 1, 1)],
  })
  await expect(line).toContainText(/every copy pulled/i)
})

/* ----------------------------------------------------------------- an export that is gone */

/* `server/shipping_routes.py`'s own refusal for a batch it no longer holds. */
const GONE = {
  code: 'no_such_batch',
  message:
    'That export is no longer held. Banchi keeps a file for 30 minutes, 4 at a time at most, ' +
    'and a restart of the server drops it. Read the file again on the Shipping screen.',
}

/* The note's drawn text only: the server's own sentence may sit behind a closed disclosure. */
async function expectLetGo(page: Page) {
  await expect.soft(page.locator('a.shipping-download')).toHaveCount(0)
  await expect.soft(page.getByRole('button', { name: /^(Locations|Refill)$/ })).toHaveCount(0)
  await expect.soft(page.getByRole('button', { name: 'Forget This File' })).toHaveCount(0)
  await expect.soft(page.getByLabel('Read an export')).toBeAttached()
  const note = page.locator('.shipping-note')
  await expect.soft(note).toBeVisible()
  await expect.soft(note).not.toContainText(/restart/i, { useInnerText: true })
}

test('an export that runs out of time is let go, with a sentence that says why', async ({ page }) => {
  await page.clock.install()
  await open(page, { batch: { ...threeKinds(), expires_in: 90 } })
  await readExport(page)
  await expect(page.locator('a.shipping-download'), 'held while it has time left').toBeVisible()

  await page.clock.runFor(120_000)

  await expectLetGo(page)
  await expect.poll(() => unloadPrevented(page), 'an export the server dropped still holds the page').toBe(false)
  await expect.soft(page.locator('.shipping-note')).toContainText(/expired|ran out|no longer/i)
  await expect.soft(page.locator('.shipping-note'), 'the expired card names a number of minutes').not.toContainText(
    A_TIME_SPAN,
    { useInnerText: true },
  )
})

test('a replacement read before the old deadline outlives it', async ({ page }) => {
  await page.clock.install()
  await open(page)
  let reads = 0
  await page.route(/\/shipping\/batches$/, async (route) => {
    reads += 1
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ ...threeKinds(), expires_in: reads === 1 ? 90 : 1800 }),
    })
  })
  await readExport(page)
  await expect(page.locator('a.shipping-download')).toBeVisible()
  await page.clock.runFor(60_000)
  await page.locator('.shipping-file-actions input[type="file"]').setInputFiles({
    name: 'second.csv',
    mimeType: 'text/csv',
    buffer: Buffer.from(CSV),
  })
  await expect.poll(() => reads).toBe(2)
  await page.clock.runFor(60_000)

  await expect(page.locator('a.shipping-download')).toBeVisible()
})

test('a read export holds the page, on another screen too, until it is forgotten', async ({ page }) => {
  await open(page, { batch: threeKinds() })
  expect(await unloadPrevented(page), 'no file is read, so a reload asks nothing').toBe(false)
  await readExport(page)
  await expect(page.locator('a.shipping-download')).toBeVisible()
  await expect.poll(() => unloadPrevented(page), 'a reload drops the read export with no question').toBe(true)
  await page.evaluate(() => {
    window.location.hash = '#/gallery'
  })
  await expect(page.locator(VIEW)).toHaveCount(0)
  expect(await unloadPrevented(page), 'on another screen a reload drops the read export with no question').toBe(true)
  await page.evaluate(() => {
    window.location.hash = '#/shipping'
  })
  await page.getByRole('button', { name: 'Forget This File', exact: true }).click()
  await expect(page.locator('a.shipping-download')).toHaveCount(0)
  await expect.poll(() => unloadPrevented(page), 'a forgotten export still holds the page').toBe(false)
})

for (const press of [
  { button: 'Forget This File', path: /\/shipping\/batches\/[^/]+$/ },
  { button: 'Locations', path: /\/shipping\/batches\/[^/]+\/stamps$/ },
  { button: 'Download', path: FILE_ROUTE },
]) {
  test(`${press.button} on an export the server dropped lets it go`, async ({ page }) => {
    await open(page, { batch: threeKinds() })
    await page.route(press.path, async (route) => {
      await route.fulfill({
        status: 404,
        contentType: 'application/json',
        body: JSON.stringify({ error: GONE }),
      })
    })
    await readExport(page)
    const control =
      press.button === 'Download' ? page.locator('a.shipping-download') : page.getByRole('button', { name: press.button, exact: true })
    await control.click()

    await expectLetGo(page)
  })
}

const HELD = 'TCGplayer_ShippingExport_20260830.csv'

type Reply = Parameters<Route['fulfill']>[0] | 'no answer' | 'cut off'

function refusing(status: number, code: string, message: string): Reply {
  return { status, contentType: 'application/json', body: JSON.stringify({ error: { code, message } }) }
}

const WRONG_FILE = refusing(400, 'export_not_shipping', 'That file is not the Export Shipping file this screen reads.')

/** Hand the held export's own file control a second file. */
async function pickReplacement(page: Page, name: string): Promise<void> {
  await page.locator('.shipping-file-actions input[type="file"]').setInputFiles({
    name,
    mimeType: 'text/csv',
    buffer: Buffer.from(CSV),
  })
}

/** Read one export (`first`), then hand the screen a second file (`name`) and answer that read with `reply`. `before`
 *  runs while the export is held and no second file is chosen. */
async function replaceWith(
  page: Page,
  reply: Reply,
  before: () => Promise<void> = async () => {},
  { first = threeKinds(), name = 'wrong.csv' }: { first?: ShippingBatch; name?: string } = {},
): Promise<void> {
  await open(page)
  let reads = 0
  await page.route(/\/shipping\/batches$/, async (route) => {
    reads += 1
    if (reads === 1) {
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(first) })
    } else if (reply === 'no answer' || reply === 'cut off') await route.abort()
    else await route.fulfill(reply)
  })
  await readExport(page)
  await expect(page.locator('.shipping-row')).toHaveCount(3)
  if (reply === 'cut off') {
    /* A route can answer whole or not at all, so the page's own `fetch` sends a status and then
       drops the body. */
    await page.evaluate(() => {
      const real = window.fetch.bind(window)
      window.fetch = async (input, init) =>
        init?.method === 'POST' && String(input).endsWith('/shipping/batches')
          ? new Response(new ReadableStream({ start: (body) => body.error(new TypeError('cut off')) }), { status: 200 })
          : real(input, init)
    })
  }
  await before()
  await pickReplacement(page, name)
}

const REPLACEMENTS: { name: string; reply: Reply; says: string[]; never: RegExp }[] = [
  {
    name: 'a wrong replacement file leaves the held export in place and says why',
    reply: WRONG_FILE,
    says: ['wrong.csv did not load.', 'not the Export Shipping file', `${HELD} is still loaded.`],
    never: /no answer came back|could not take/i,
  },
  {
    name: 'a server fault on a replacement says the server could not take it, and what is still loaded',
    reply: refusing(500, 'server_error', 'The server hit a fault.'),
    says: ['The server could not take wrong.csv.', 'The server hit a fault.', `${HELD} is still loaded.`],
    never: /no answer came back|did not load/i,
  },
  {
    name: 'a replacement that got no answer says so, and claims nothing about the held export',
    reply: 'no answer',
    says: ['No answer came back for wrong.csv.'],
    never: /could not take|did not load|still loaded/i,
  },
  {
    name: 'a replacement whose answer was cut off after its status is no answer either',
    reply: 'cut off',
    says: ['No answer came back for wrong.csv.', 'The connection dropped'],
    never: /could not take|did not load|still loaded/i,
  },
  {
    name: 'an unreadable answer to a replacement is not called no answer',
    reply: { status: 200, contentType: 'text/html', body: '<p>not this server</p>' },
    says: ['wrong.csv did not load.', `${HELD} is still loaded.`],
    never: /no answer came back/i,
  },
]

for (const one of REPLACEMENTS) {
  test(one.name, async ({ page }) => {
    await replaceWith(page, one.reply)

    const note = page.locator('.shipping-note')
    for (const sentence of one.says) await expect.soft(note).toContainText(sentence)
    await expect.soft(note).not.toContainText(one.never)
    await expect(page.locator('.shipping-row')).toHaveCount(3)
    await expect(page.locator('a.shipping-download')).toBeVisible()
  })
}

/* `server/shipping_routes.py`'s longest refusal of a file, so it wraps at both widths. */
const NOT_CSV = refusing(
  400,
  'export_not_csv',
  "That file's first line has no comma in it, so it is not a CSV. This screen wants TCGplayer's " +
    "Orders -> Export Shipping file, not the Pricing tab's Filtered Export.",
)

/* Hyphenated names, which a plain line of text breaks wherever a line happens to end. */
const HELD_HYPHENS = 'orders-shipping-aug-30.csv'
const WRONG_HYPHENS = 'price-list-aug-30.csv'

const toneOf = (notice: Locator) => notice.evaluate((el) => (/bn-notice-(warn|danger|ok)/.exec(el.className) ?? ['info'])[0])

for (const width of [1440, 820]) {
  test(`a refused replacement is the empty stage's own notice, keeps both file names whole and clears the old toast, at ${width}`, async ({
    page,
  }) => {
    await setViewport(page, { width, height: 900 })
    const still = [page.locator('.shipping-file-card .shipping-pick'), page.locator('a.shipping-download')]
    const boxes = async () => {
      await settleMotion(page)
      return Promise.all(still.map((one) => one.boundingBox()))
    }
    let held: Awaited<ReturnType<typeof boxes>> = []
    const standing = page.locator('.bn-toasts .bn-toast:not([data-leaving])')
    /* Filled already, so the press keeps one label and no later fill moves anything of its own. */
    const first: ShippingBatch = {
      ...threeKinds(),
      name: HELD_HYPHENS,
      stamps: { ledger_orders: 2, matched: 2, stamped: 2, unstamped: 0 },
    }
    await replaceWith(
      page,
      NOT_CSV,
      async () => {
        /* Measured before the fill: the wait for still boxes outlasts a toast. */
        held = await boxes()
        await page.route(/\/shipping\/batches\/[^/]+\/stamps$/, async (route) => {
          await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(first) })
        })
        /* Twice, so a toast that the first fill posted has the second to outlive it. */
        for (let press = 0; press < 2; press += 1) {
          const answered = page.waitForResponse(/\/stamps$/)
          await page.getByRole('button', { name: 'Refill', exact: true }).click()
          await answered
          await expect(page.locator('a.shipping-download')).not.toHaveAttribute('aria-disabled', 'true')
        }
        /* Read at once, as below. */
        expect.soft(await standing.count(), 'two fills do not leave one toast').toBe(1)
        await expect.soft(standing, 'the toast miscounts the orders with none').toContainText('2 of 2 parcel orders carry one; 0 do not.')
      },
      { first, name: WRONG_HYPHENS },
    )

    await expect(page.getByText('did not load'), 'control: the refusal is said').toBeVisible()
    /* Read at once: a toast leaves by itself after five seconds, and a retry would wait it out. */
    expect
      .soft(await standing.count(), 'a toast about the older file still stands')
      .toBe(0)
    await expect.soft(page.getByText(/kept \d+ min/), 'the refusal hides how long the file is kept').toBeVisible()
    expect.soft(await boxes(), 'Replace or Download moved').toEqual(held)

    const notice = page.locator('.bn-notice').filter({ hasText: 'did not load' })
    await expect(notice, 'the refusal is not drawn as a notice').toHaveCount(1)
    const mark = await notice.evaluate((el) => {
      const title = el.querySelector('.bn-notice-title') as Element
      const range = document.createRange()
      range.selectNodeContents(title)
      const line = range.getClientRects()[0] as DOMRect
      const icon = (el.querySelector('.bn-icon') as Element).getBoundingClientRect()
      return { middle: icon.top + icon.height / 2, right: icon.right, top: line.top, bottom: line.bottom, left: line.left }
    })
    expect.soft(mark.middle, `the mark sits above the first line (${JSON.stringify(mark)})`).toBeGreaterThanOrEqual(mark.top)
    expect.soft(mark.middle, `the mark sits below the first line (${JSON.stringify(mark)})`).toBeLessThanOrEqual(mark.bottom)
    expect.soft(mark.right, `the mark is not left of the words (${JSON.stringify(mark)})`).toBeLessThanOrEqual(mark.left + 0.5)

    /* Every width the notice may take, so that a line end falls inside a name at one of them. */
    const broken: string[] = []
    for (let wide = 320; wide <= 640; wide += 8) {
      await notice.evaluate((el, to) => ((el as HTMLElement).style.width = `${to}px`), wide)
      for (const name of [HELD_HYPHENS, WRONG_HYPHENS]) {
        const said = await saidOn(notice, name.replaceAll('.', '\\.'))
        if (said.length === 0 || said.some((one) => one.lines !== 1)) broken.push(`${name} at ${wide}px`)
      }
    }
    expect.soft(broken, 'a file name is missing from the notice or breaks across lines').toEqual([])
    const tone = await toneOf(notice)

    /* The same reply before any file is held draws the tone to match. */
    await page.getByRole('button', { name: 'Forget This File', exact: true }).click()
    await readExport(page)
    const empty = page.locator('.shipping-empty .bn-notice')
    await expect(empty, 'control: the empty stage draws its notice').toBeVisible()
    expect(tone, 'the two refusals differ in tone').toBe(await toneOf(empty))
  })
}

/* ------------------------------------------------------------------------- the Download press */

/** Answer the file the press fetches. `before` runs while the request is still unanswered. */
async function serveFile(page: Page, body: string, before: () => Promise<void> = async () => {}): Promise<string[]> {
  const asked: string[] = []
  await page.route(FILE_ROUTE, async (route) => {
    asked.push(route.request().url())
    await before()
    await route.fulfill({ status: 200, contentType: 'text/csv', body })
  })
  return asked
}

test('a press on Download saves the file the server answers with', async ({ page }) => {
  await open(page, { batch: threeKinds() })
  const asked = await serveFile(page, 'Order,Name\n1,Ada\n')
  await readExport(page)
  const saved: Download[] = []
  page.on('download', (download) => saved.push(download))

  await page.locator('a.shipping-download').click()

  await expect.poll(() => saved.length, { message: 'the press saved no file' }).toBe(1)
  const file = saved[0] as Download
  expect(file.suggestedFilename()).toBe('pirateship-import.csv')
  expect(await readFile(await file.path(), 'utf8')).toBe('Order,Name\n1,Ada\n')
  expect(asked).toHaveLength(1)
})

test('the Download link is busy while its own fetch runs', async ({ page }) => {
  await open(page, { batch: threeKinds() })
  let finishFile = () => {}
  const fileHeld = new Promise<void>((done) => (finishFile = done))
  await serveFile(page, 'Order\n1\n', () => fileHeld)
  await readExport(page)
  const link = page.locator('a.shipping-download')

  await link.click()
  await expect.soft(link, 'its own fetch runs and the link is not busy').toHaveAttribute('data-busy', 'true')
  await expect.soft(link).toHaveCSS('opacity', '1')
  finishFile()
  await expect(link).not.toHaveAttribute('data-busy', 'true')
})

test('the Download link looks off while another action runs, and a press on it fetches nothing', async ({ page }) => {
  await open(page, { batch: threeKinds() })
  let finishStamps = () => {}
  const stampsHeld = new Promise<void>((done) => (finishStamps = done))
  await page.route(/\/shipping\/batches\/[^/]+\/stamps$/, async (route) => {
    await stampsHeld
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(threeKinds()) })
  })
  const asked = await serveFile(page, 'Order\n1\n')
  await readExport(page)
  const link = page.locator('a.shipping-download')

  await page.getByRole('button', { name: 'Locations', exact: true }).click()
  await expect.soft(link, 'another action runs and the link does not say it is off').toHaveAttribute('aria-disabled', 'true')
  await expect.soft(link, 'another action runs and the link is drawn at full strength').toHaveCSS('opacity', /^0\./)
  await expect.soft(link, 'the link claims the other action as its own').not.toHaveAttribute('data-busy', 'true')
  await link.dispatchEvent('click')
  finishStamps()
  await expect(link).not.toHaveAttribute('aria-disabled', 'true')

  await link.click()
  await expect.poll(() => asked.length, { message: 'the later press fetched no file' }).toBeGreaterThan(0)
  expect(asked, 'the press made while another action ran fetched the file').toHaveLength(1)
})

test('a cancel that lands by the download leaves that parcel out of the counts on the card', async ({ page }) => {
  const held = threeKinds()
  const rows = held.rows.map((one) => (one.lane === 'parcel' ? { ...one, stamp: 'A1' } : one))
  const orders = (canceled: boolean) =>
    [VALUE_ORDER, WEIGHT_ORDER].map((number) =>
      orderRow({
        key: `TCGplayer:${number}`,
        number,
        ...(canceled && number === VALUE_ORDER ? { status: 'Canceled', terminal: true, open: false } : {}),
      }),
    )
  await open(page, {
    batch: { ...held, rows, stamps: { ledger_orders: 2, matched: 2, stamped: 2, unstamped: 0 } },
    orders: orders(false),
  })
  let canceled = false
  await page.route(/\/orders$/, async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(payloadOf(orders(canceled), [])),
    })
  })
  await serveFile(page, 'Order\n1\n')
  await readExport(page)
  const ship = page.locator('.shipping-ship')
  await expect(ship.locator('.shipping-download-count')).toHaveText('2 orders')
  await expect(ship).toContainText('2 of 2 carry a pick location, 0 do not')

  canceled = true
  await page.locator('a.shipping-download').click()

  await expect.soft(ship.locator('.shipping-download-count')).toHaveText('1 order')
  await expect.soft(ship.locator('.shipping-left-out')).toContainText('1 canceled order left out')
  await expect.soft(ship).toContainText('1 of 1 carry a pick location, 0 do not')
  await expect.soft(ship.locator('.shipping-file-size'), 'the size of the file before the cancel stays').toHaveCount(0)
})

/* -------------------------------------------------------------------- canceled after a download */

/** The import file for these orders, each one a whole quoted cell, as `pipeline/pirateship.py`
 *  `render` writes it. */
const savedFile = (...orders: string[]) => ['Name,Order ID', ...orders.map((order) => `"Ada","${order}"`), ''].join('\r\n')

/** The screen over `batch`, with its parcel orders in the ledger. The function returned cancels
 *  the orders it is given in every later read of the ledger. */
async function openParcels(page: Page, batch: ShippingBatch): Promise<(...numbers: string[]) => void> {
  const canceled = new Set<string>()
  const orders = () =>
    batch.rows.filter((one) => one.lane === 'parcel').map(({ order: number }) =>
      orderRow({
        key: `TCGplayer:${number}`,
        number,
        ...(canceled.has(number) ? { status: 'Canceled', terminal: true, open: false } : {}),
      }),
    )
  await open(page, { batch, orders: orders() })
  await page.route(/\/orders$/, async (route) => {
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(payloadOf(orders(), [])) })
  })
  return (...numbers) => numbers.forEach((number) => canceled.add(number))
}

/** `held` as the server answers it once it has seen these parcel orders canceled. */
function withCanceled(held: ShippingBatch, numbers: string[] = [VALUE_ORDER]): ShippingBatch {
  return {
    ...held,
    parcel_count: held.parcel_count - numbers.length,
    rows: held.rows.map((one) => (numbers.includes(one.order) ? { ...one, canceled: true } : one)),
  }
}

/** Press Download and wait until the screen is done with the file. The link itself goes when no
 *  parcel order is left to download. */
async function download(page: Page, asked: string[]): Promise<void> {
  const before = asked.length
  const link = page.locator('a.shipping-download')
  await link.click()
  await expect.poll(() => asked.length, { message: 'the press fetched no file' }).toBeGreaterThan(before)
  await expect(page.locator('a.shipping-download[data-busy="true"]')).toHaveCount(0)
}

const ONE_SINCE =
  '1 canceled order is in a file you saved. Do not import any file saved before the cancel. If you did, remove the order in Pirate Ship.'
const NEW_FILE = `${ONE_SINCE} A new download leaves it out.`

test('an order canceled after the download is still warned on after a file without it is saved', async ({ page }) => {
  const held = threeKinds()
  const cancel = await openParcels(page, held)
  const asked = await serveFile(page, savedFile(VALUE_ORDER, WEIGHT_ORDER))
  await readExport(page)
  await page.route(/\/shipping\/batches\/[^/]+\/stamps$/, async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        ...withCanceled(held),
        stamps: { ledger_orders: 2, matched: 1, stamped: 1, unstamped: 0 },
      }),
    })
  })
  const row = page.locator('.shipping-row').filter({ hasText: VALUE_ORDER })
  const ship = page.locator('.shipping-ship')
  const card = page.locator('.shipping-file-card')

  cancel(VALUE_ORDER)
  await download(page, asked)

  await expect.soft(row, 'the row').toContainText('In a file you saved')
  await expect.soft(ship, 'the import card').toContainText(NEW_FILE)
  await expect.soft(ship.locator('.shipping-left-out'), 'the count left out').toHaveText('1 canceled order left out')

  await page.getByRole('button', { name: 'Locations', exact: true }).click()
  await expect(ship).toContainText('1 of 1 carry a pick location')
  await expect.soft(row, 'the row, after Locations').toContainText('In a file you saved')
  await expect.soft(ship, 'the import card, after Locations').toContainText(ONE_SINCE)

  await page.route(/\/shipping\/batches$/, async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ ...withCanceled(held), name: 'again.csv' }),
    })
  })
  await pickReplacement(page, 'again.csv')
  await expect(card).toContainText('again.csv')
  await expect.soft(ship, 'the import card, after a new read').toContainText(ONE_SINCE)

  await download(page, await serveFile(page, savedFile(WEIGHT_ORDER)))

  await expect.soft(row, 'the row, once a file without the order is saved').toContainText('In a file you saved')
  await expect.soft(ship, 'the import card, once a file without the order is saved').toContainText(ONE_SINCE)
  await expect.soft(ship.locator('.shipping-left-out'), 'the count left out').toHaveText('1 canceled order left out')
})

/* 360 is a phone width, so `setViewport` skips it while the phone switch is off. */
for (const width of [1440, 820, 360]) {
  test(`a cancel the screen has not read when the next file is saved is warned on after the re-read, and moves no lane head and covers no press, at ${width}`, async ({
    page,
  }) => {
    await setViewport(page, { width, height: 900 })
    const cancel = await openParcels(page, threeKinds())
    const asked = await serveFile(page, savedFile(VALUE_ORDER, WEIGHT_ORDER))
    await readExport(page)
    // Two saved files hold the order, so the words may name no single one.
    for (let file = 0; file < 2; file += 1) {
      /* Each download reads the ledger again, and that read must end before the cancel. */
      const read = page.waitForResponse(/\/orders$/)
      await download(page, asked)
      await read
    }
    const ship = page.locator('.shipping-ship')
    await expect(ship, 'warned before any cancel').not.toContainText('Do not import')

    const heads = async (): Promise<BoxRect[]> => {
      await settleMotion(page)
      return Promise.all((await page.locator('.shipping-chip').all()).map((head) => head.boundingBox()))
    }
    /* The last download's own read of the ledger is held, so its press is over when the cancel arrives. */
    let answer = () => {}
    const held = new Promise<void>((done) => (answer = done))
    await page.route(/\/orders$/, async (route) => {
      await held
      await route.fallback()
    })
    cancel(VALUE_ORDER)
    await download(page, await serveFile(page, savedFile(WEIGHT_ORDER)))
    await expect(ship, 'control: the cancel is not read yet').not.toContainText('Do not import')
    const before = await heads()
    expect(before, 'control: the three lane heads are drawn').toHaveLength(3)
    answer()

    await expect.soft(ship.locator('.shipping-download-count'), 'the ledger was not read again').toHaveText('1 order')
    await expect.soft(ship, 'the import card').toContainText(NEW_FILE)

    const after = await heads()
    expect
      .soft(
        after.filter((head, at) => !sameBox(before[at] as BoxRect, head)),
        `a lane head moved with no press: ${JSON.stringify(before)} -> ${JSON.stringify(after)}`,
      )
      .toEqual([])
    const warning = await rectOf(page.getByRole('status').filter({ hasText: 'Do not import' }), 'the warning')
    expect.soft(warning.bottom, 'the warning covers a lane head').toBeLessThanOrEqual(Math.min(...after.map((head) => head?.y ?? 0)))
    const presses = {
      Locations: ship.getByRole('button', { name: 'Locations', exact: true }),
      Download: page.locator('a.shipping-download'),
      Replace: page.locator('.shipping-file-card .shipping-pick'),
      Forget: page.getByRole('button', { name: 'Forget This File', exact: true }),
    }
    for (const [name, press] of Object.entries(presses)) {
      expect.soft(overlaps(warning, await rectOf(press, name)), `the warning covers ${name}`).toBe(false)
    }

    /* A phone opens every lane folded, so its row needs this press, made once every box is read. */
    if (isPhoneWidth(width)) await page.locator('.shipping-chip-parcel').click()
    await expect.soft(page.locator('.shipping-row').filter({ hasText: VALUE_ORDER }), 'the row').toContainText('In a file you saved')
  })
}

/** Reload the page and read the same export again, which the server now answers with
 *  `VALUE_ORDER` canceled. */
async function reloadAndRead(page: Page, held: ShippingBatch): Promise<void> {
  await page.route(/\/shipping\/batches$/, async (route) => {
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(withCanceled(held)) })
  })
  await page.reload()
  await readExport(page)
}

test('after a reload, the same export read again still warns, and counts the order once', async ({ page }) => {
  const held = threeKinds()
  const cancel = await openParcels(page, held)
  const asked = await serveFile(page, savedFile(VALUE_ORDER, WEIGHT_ORDER))
  await readExport(page)
  await download(page, asked)

  cancel(VALUE_ORDER)
  await reloadAndRead(page, held)

  const ship = page.locator('.shipping-ship')
  await expect(ship.locator('.shipping-download-count')).toHaveText('1 order')
  await expect.soft(ship, 'the import card').toContainText(NEW_FILE)
  await expect.soft(page.locator('.shipping-row').filter({ hasText: VALUE_ORDER }), 'the row').toContainText('In a file you saved')
  await expect.soft(ship.locator('.shipping-left-out'), 'the count left out').toHaveText('1 canceled order left out')
})

test('with a browser storage that throws, the screen works and only the warning is lost on a reload', async ({ page }) => {
  await page.addInitScript(() => {
    // eslint-disable-next-line no-restricted-syntax -- BREAKING THE STORE UNDER TEST, so every read of it throws.
    Object.defineProperty(window, 'localStorage', {
      get() {
        throw new DOMException('denied', 'SecurityError')
      },
    })
  })
  const faults: string[] = []
  page.on('pageerror', (error) => faults.push(error.message))
  const held = threeKinds()
  const cancel = await openParcels(page, held)
  const asked = await serveFile(page, savedFile(VALUE_ORDER, WEIGHT_ORDER))
  await readExport(page)
  await download(page, asked)

  cancel(VALUE_ORDER)
  await download(page, asked)
  const ship = page.locator('.shipping-ship')
  await expect(ship, 'the warning holds for this tab').toContainText(NEW_FILE)

  await reloadAndRead(page, held)

  await expect(ship.locator('.shipping-download-count')).toHaveText('1 order')
  await expect(ship.locator('.shipping-left-out')).toContainText('1 canceled order left out')
  await expect(ship).not.toContainText('Do not import')
  expect(faults, 'the screen threw').toEqual([])
})

test('a download keeps a saved order for 30 days and drops an older one', async ({ page }) => {
  const now = Date.parse('2026-08-30T12:00:00Z')
  const day = 24 * 60 * 60 * 1000
  const key = 'banchi.shipping.saved-orders'
  await page.clock.install({ time: now })
  await page.addInitScript(
    ([at, value]) => {
      // eslint-disable-next-line no-restricted-syntax -- SEEDING THE KEY UNDER TEST.
      if (localStorage.getItem(at as string) === null) localStorage.setItem(at as string, value as string)
    },
    [key, JSON.stringify({ 'OLD-31-DAYS': now - 31 * day, 'KEPT-29-DAYS': now - 29 * day })],
  )
  await openParcels(page, threeKinds())
  const asked = await serveFile(page, savedFile(VALUE_ORDER, WEIGHT_ORDER))
  await readExport(page)
  await download(page, asked)

  // eslint-disable-next-line no-restricted-syntax -- READING THE KEY UNDER TEST.
  const held = await page.evaluate((at) => Object.keys(JSON.parse(localStorage.getItem(at) ?? '{}')).sort(), key)
  expect(held).toEqual([VALUE_ORDER, WEIGHT_ORDER, 'KEPT-29-DAYS'].sort())
})

test('with every parcel order canceled after the download, the warning offers no new download', async ({ page }) => {
  const cancel = await openParcels(page, threeKinds())
  const asked = await serveFile(page, savedFile(VALUE_ORDER, WEIGHT_ORDER))
  await readExport(page)

  cancel(VALUE_ORDER, WEIGHT_ORDER)
  await download(page, asked)

  const ship = page.locator('.shipping-ship')
  await expect(ship).toContainText(
    '2 canceled orders are in files you saved. Do not import any file saved before the cancel. If you did, remove the orders in Pirate Ship.',
  )
  await expect.soft(ship).not.toContainText('A new download leaves')
})

test('once the export expires, the warning offers no new download', async ({ page }) => {
  await page.clock.install()
  const cancel = await openParcels(page, { ...threeKinds(), expires_in: 90 })
  const asked = await serveFile(page, savedFile(VALUE_ORDER, WEIGHT_ORDER))
  await readExport(page)

  cancel(VALUE_ORDER)
  await download(page, asked)
  const ship = page.locator('.shipping-ship')
  await expect(ship, 'offered while the file is held').toContainText(NEW_FILE)

  await page.clock.runFor(120_000)

  await expect(ship).toContainText('Nothing to download')
  await expect.soft(ship).toContainText(ONE_SINCE)
  await expect.soft(ship).not.toContainText('A new download leaves')
})

for (const width of [1440, 1024, 820]) {
  test(`a download, and a cancel read in after it, move no press at ${width}`, async ({ page }) => {
    await setViewport(page, { width, height: 900 })
    // Ten canceled of eleven: a two-digit count, the plural and the new-download sentence.
    const extra = Array.from({ length: 9 }, (_, at) => `D0000000-00000${at}-00000`)
    const canceled = [VALUE_ORDER, ...extra]
    const parcels = [...canceled, WEIGHT_ORDER]
    const plain = batchOf([...threeKinds().rows, ...extra.map((order) => row({ order }))])
    const held: ShippingBatch = {
      ...plain,
      rows: plain.rows.map((one) => (one.lane === 'parcel' ? { ...one, stamp: 'A1' } : one)),
      stamps: { ledger_orders: 11, matched: 11, stamped: 11, unstamped: 0 },
    }
    await openParcels(page, held)
    const asked = await serveFile(page, savedFile(...parcels))
    await readExport(page)
    await page.route(/\/shipping\/batches\/[^/]+\/stamps$/, async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          ...withCanceled(held, canceled),
          stamps: { ledger_orders: 11, matched: 1, stamped: 1, unstamped: 0 },
        }),
      })
    })
    const boxes = async (): Promise<Record<string, BoxRect>> => {
      await settleMotion(page)
      const of = {
        Replace: page.locator('.shipping-file-card .shipping-pick'),
        Forget: page.getByRole('button', { name: 'Forget This File' }),
        Refill: page.getByRole('button', { name: 'Refill', exact: true }),
        Download: page.locator('a.shipping-download'),
      }
      const read: Record<string, BoxRect> = {}
      for (const [name, one] of Object.entries(of)) read[name] = await one.boundingBox()
      return read
    }
    const moved = (was: Record<string, BoxRect>, is: Record<string, BoxRect>) =>
      Object.keys(was)
        .filter((name) => !sameBox(was[name] as BoxRect, is[name] as BoxRect))
        .map((name) => `${name}: ${JSON.stringify(was[name])} -> ${JSON.stringify(is[name])}`)
    const atRead = await boxes()
    await download(page, asked)
    expect.soft(moved(atRead, await boxes()), 'moved by the Download press').toEqual([])

    await page.getByRole('button', { name: 'Refill', exact: true }).click()
    await expect(page.locator('.shipping-ship')).toContainText('1 of 1 carry a pick location')
    await expect
      .soft(page.locator('.shipping-ship'))
      .toContainText(
        '10 canceled orders are in files you saved. Do not import any file saved before the cancel. If you did, remove the orders in Pirate Ship. A new download leaves them out.',
      )

    expect(moved(atRead, await boxes()), 'moved by the cancel read in').toEqual([])
  })
}

test('an export with no orders that expires offers to close it, not to clear a list', async ({ page }) => {
  await page.clock.install()
  await open(page, { batch: batchOf([], { expires_in: 90 }) })
  await readExport(page)
  await expect(page.getByRole('button', { name: 'Forget this export' })).toBeVisible()
  expect(await unloadPrevented(page), 'an export with no order holds the page').toBe(false)

  await page.clock.runFor(120_000)

  await expect.soft(page.getByRole('button', { name: 'Close This Export' })).toBeVisible()
  await expect.soft(page.getByRole('button', { name: 'Clear This List' })).toHaveCount(0)
})

/* ------------------------------------------------------------------- what the person reads */

/** Every place `pattern` is drawn under `root`, and how many lines each one takes. Text in a closed
 *  fold or a held, hidden room is not drawn. */
async function saidOn(root: Locator, pattern: string): Promise<{ text: string; lines: number }[]> {
  return root.evaluate((el, source) => {
    const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT)
    const parts: { node: Text; from: number }[] = []
    let all = ''
    for (let node = walker.nextNode() as Text | null; node !== null; node = walker.nextNode() as Text | null) {
      if (!node.parentElement?.checkVisibility({ visibilityProperty: true })) continue
      parts.push({ node, from: all.length })
      all += node.data
    }
    const place = (at: number) => [...parts].reverse().find((part) => part.from <= at) as { node: Text; from: number }
    return [...all.matchAll(new RegExp(source, 'gi'))].map((match) => {
      const start = place(match.index)
      const end = place(match.index + match[0].length - 1)
      const range = document.createRange()
      range.setStart(start.node, match.index - start.from)
      range.setEnd(end.node, match.index + match[0].length - end.from)
      const tops: number[] = []
      for (const box of range.getClientRects()) if (!tops.some((top) => Math.abs(top - box.top) < 4)) tops.push(box.top)
      return { text: match[0], lines: tops.length }
    })
  }, pattern)
}

/* TCGplayer's menu path, however it is joined: an arrow, `->` or "then". */
const MENU_PATH = 'Orders\\W{0,5}(then\\s+)?Export\\s+Shipping'

/** The warning glyph, `app/src/kit/Icon.tsx` `alert`. */
const WARNING_GLYPH = 'svg.bn-icon path[d^="M12 3l10 18H2z"]'

/* The server's own refusal of a file that is not the export (`server/shipping_routes.py`). */
const NOT_SHIPPING = {
  code: 'export_not_shipping',
  message:
    'That file is not the Export Shipping file this screen reads. In TCGplayer, open Orders, ' +
    'then Export Shipping, and download it again.',
}

/** A lane's drawn edge: an outline, a border and a shadow. */
const edgeOf = (lane: Locator) =>
  lane.evaluate((el) => {
    const css = getComputedStyle(el)
    return {
      outline: css.outlineStyle === 'none' ? 'none' : `${css.outlineStyle} ${css.outlineWidth} ${css.outlineColor}`,
      border: css.borderTopStyle === 'none' ? 'none' : `${css.borderTopStyle} ${css.borderTopWidth} ${css.borderTopColor}`,
      shadow: css.boxShadow,
    }
  })

test('a fill that finds no pick location says so once, with a warning, and the press keeps its name', async ({
  page,
}) => {
  await open(page, { batch: threeKinds() })
  await page.route(/\/shipping\/batches\/[^/]+\/stamps$/, async (route) => {
    const filled: ShippingBatch = { ...threeKinds(), stamps: { ledger_orders: 0, matched: 0, stamped: 0, unstamped: 2 } }
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(filled) })
  })
  await readExport(page)
  const ship = page.locator('.shipping-ship')
  await expect(ship.locator('.shipping-download-count'), 'control: the card is drawn').toBeVisible()
  await expect.soft(ship.getByText(/\bblank\b/i), 'before the press the card says Blank').toHaveCount(0)
  expect.soft(await saidOn(page.locator('body'), 'No pick locations found'), 'said before any press').toHaveLength(0)

  const answered = page.waitForResponse(/\/stamps$/)
  await ship.getByRole('button', { name: 'Locations', exact: true }).click()
  await answered

  await expect
    .poll(async () => (await saidOn(page.locator('body'), 'No pick locations found')).length, {
      message: 'the screen does not say once that no pick location was found',
    })
    .toBe(1)
  const warned = page.getByText(/No pick locations found/i).locator(`xpath=ancestor-or-self::*[position()<=3]`)
  await expect.soft(warned.locator(WARNING_GLYPH).first(), 'no warning mark beside the sentence').toBeVisible()
  expect.soft(await page.getByText(/Pick locations filled/i).count(), 'it says the locations were filled').toBe(0)
  await expect.soft(ship, 'the count is said a second time').not.toContainText('all three corners')
  await expect.soft(ship.getByRole('button', { name: 'Locations', exact: true }), 'the press lost its name').toBeVisible()
  await expect.soft(ship.getByRole('button', { name: 'Refill', exact: true }), 'the press is renamed').toHaveCount(0)
})

/** Press Locations over `threeKinds`, and answer the fill with that batch after `over`. */
async function fill(page: Page, over: Partial<ShippingBatch>): Promise<void> {
  const filled: ShippingBatch = { ...threeKinds(), ...over }
  await page.route(/\/shipping\/batches\/[^/]+\/stamps$/, async (route) => {
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(filled) })
  })
  const answered = page.waitForResponse(/\/stamps$/)
  await page.locator('.shipping-ship').getByRole('button', { name: 'Locations', exact: true }).click()
  await answered
}

/** No order in the parcel file carries a location. */
const NO_PARCEL_STAMP = { ledger_orders: 3, matched: 1, stamped: 0, unstamped: 2 }

test('a location on a row outside the parcel file is not called none found', async ({ page }) => {
  await open(page, { batch: threeKinds() })
  await readExport(page)
  const rows = threeKinds().rows.map((one) => (one.order === UNJUDGED_ORDER ? { ...one, stamp: 'Box 3' } : one))
  await fill(page, { rows, stamps: NO_PARCEL_STAMP })
  const ship = page.locator('.shipping-ship')
  const note = ship.locator('.shipping-stamp-note')

  await expect.soft(note, 'the card does not count the parcel file').toContainText('0 of 2 carry a pick location, 2 do not.')
  /* Read at once: a toast leaves by itself after five seconds, and a retry would wait it out. */
  expect
    .soft(await page.locator('.bn-toasts .bn-toast:not([data-leaving])').count(), 'a fill with no parcel order stamped posts a toast')
    .toBe(0)
  await expect.soft(note.locator(WARNING_GLYPH), 'no warning mark beside the sentence').toBeVisible()
  await expect.soft(ship, 'the card says none were found').not.toContainText('No pick locations found')
  await expect.soft(ship.getByRole('button', { name: 'Refill', exact: true }), 'the press did not turn to Refill').toBeVisible()
})

test('every stamped parcel order canceled after the fill does not turn the card to none found', async ({ page }) => {
  const held = threeKinds()
  const cancel = await openParcels(page, held)
  const asked = await serveFile(page, savedFile(VALUE_ORDER, WEIGHT_ORDER))
  await readExport(page)
  const rows = held.rows.map((one) => (one.order === VALUE_ORDER ? { ...one, stamp: 'Box 3' } : one))
  await fill(page, { rows, stamps: { ledger_orders: 2, matched: 1, stamped: 1, unstamped: 1 } })
  const ship = page.locator('.shipping-ship')
  await expect(ship, 'control: the fill is counted').toContainText('1 of 2 carry a pick location')
  await expect.soft(ship, 'the card, for one order with none').toContainText('1 of 2 carry a pick location, 1 does not.')
  await expect
    .soft(page.locator('.bn-toasts .bn-toast'), 'the toast, for one order with none')
    .toContainText('1 of 2 parcel orders carry one; 1 does not.')

  cancel(VALUE_ORDER)
  await download(page, asked)
  await expect(ship.locator('.shipping-left-out'), 'control: the card saw the cancel').toContainText('1 canceled order left out')

  await expect.soft(ship, 'the card does not count the order still going').toContainText('0 of 1 carry a pick location, 1 does not.')
  await expect.soft(ship, 'the card says none were found').not.toContainText('No pick locations found')
  await expect.soft(ship.getByRole('button', { name: 'Refill', exact: true }), 'the press lost the name Refill').toBeVisible()
  await expect.soft(ship.getByRole('button', { name: 'Locations', exact: true }), 'the press is renamed with no press').toHaveCount(0)
})

for (const { over, says } of [
  { over: [VALUE_ORDER], says: '1 needs more than 3 locations.' },
  { over: [VALUE_ORDER, WEIGHT_ORDER], says: '2 need more than 3 locations.' },
]) {
  test(`parcel orders over a label’s 3 are named as the reason, ${over.length} of them, and never none found`, async ({
    page,
  }) => {
    await open(page, { batch: threeKinds() })
    await readExport(page)
    await fill(page, { over_limit: over, stamps: NO_PARCEL_STAMP })
    const ship = page.locator('.shipping-ship')
    const note = ship.locator('.shipping-stamp-note')

    await expect.soft(note, 'the card does not give the reason').toContainText(`0 of 2 carry a pick location, 2 do not. ${says}`)
    /* Read at once: a toast leaves by itself after five seconds, and a retry would wait it out. */
    expect.soft(await page.locator('.bn-toasts .bn-toast:not([data-leaving])').count(), 'a fill with nothing filled posts a toast').toBe(0)
    await expect.soft(note, 'the card says none were found').not.toContainText('No pick locations found')
    await expect.soft(note.locator(WARNING_GLYPH), 'no warning mark beside the sentence').toBeVisible()
    await expect.soft(ship.getByRole('button', { name: 'Locations', exact: true }), 'the press lost its name').toBeVisible()
  })
}

for (const width of [1440, 820]) {
  test(`a good read posts no toast over the lanes, at ${width}`, async ({ page }) => {
    await setViewport(page, { width, height: 900 })
    await open(page, { batch: threeKinds() })
    const toasts = page.locator('.bn-toasts .bn-toast:not([data-leaving])')
    await readExport(page)
    await expect(page.locator('.shipping-row')).toHaveCount(3)
    /* Read at once: a toast leaves by itself after five seconds, and a retry would wait it out. */
    expect.soft(await toasts.count(), 'the first read covers the lanes with a toast').toBe(0)

    const again = page.waitForResponse(/\/shipping\/batches$/)
    await pickReplacement(page, 'again.csv')
    await again
    await expect(page.locator('.shipping-file-card .shipping-pick input')).toBeEnabled()
    expect.soft(await toasts.count(), 'a replacement covers the lanes with a toast').toBe(0)

    await page.getByRole('button', { name: 'Forget This File', exact: true }).click()
    await expect(toasts.filter({ hasText: 'Export forgotten' }), 'control: a forget still says so').toBeVisible()
  })

  test(`the two file cards hold no spare rows, and side by side stand at one height, at ${width}`, async ({ page }) => {
    await setViewport(page, { width, height: 900 })
    await open(page, { batch: threeKinds() })
    await readExport(page)
    await expect(page.locator('a.shipping-download')).toBeVisible()
    await settleMotion(page)

    const cards = await page.locator('.shipping-files > section').evaluateAll((sections) =>
      sections.map((section) => {
        const box = section.getBoundingClientRect()
        /* The lowest thing a person sees in the card: a word, a mark or a press. */
        let lowest = box.top
        const walker = document.createTreeWalker(section, NodeFilter.SHOW_TEXT)
        for (let node = walker.nextNode() as Text | null; node !== null; node = walker.nextNode() as Text | null) {
          if (node.data.trim() === '' || !node.parentElement?.checkVisibility({ visibilityProperty: true })) continue
          const range = document.createRange()
          range.selectNodeContents(node)
          for (const line of range.getClientRects()) lowest = Math.max(lowest, line.bottom)
        }
        for (const drawn of section.querySelectorAll('svg, button, a, label')) {
          if (drawn.checkVisibility({ visibilityProperty: true })) lowest = Math.max(lowest, drawn.getBoundingClientRect().bottom)
        }
        return { height: box.height, spare: box.bottom - lowest }
      }),
    )
    expect(cards, 'control: the two cards are drawn').toHaveLength(2)
    /* The card's padding, and no held row under it. */
    for (const [at, card] of cards.entries()) {
      expect.soft(card.spare, `card ${at + 1} holds ${card.spare}px of nothing at its foot`).toBeLessThanOrEqual(56)
    }
    if (width === 1440) {
      expect(Math.abs((cards[0]?.height ?? 0) - (cards[1]?.height ?? 0)), 'the two cards differ in height').toBeLessThanOrEqual(1)
    }
  })

  test(`the menu path stands once and unbroken, and Needs a Look has no edge before a file, at ${width}`, async ({
    page,
  }) => {
    await setViewport(page, { width, height: 900 })
    await open(page, { refuse: NOT_SHIPPING })
    const stage = page.locator(VIEW)
    const before = await saidOn(stage, MENU_PATH)
    expect.soft(before.length, 'before a file the screen does not name the path once').toBe(1)
    expect.soft(before.map((one) => one.lines), 'the path breaks in the drop zone').toEqual([1])
    await settleMotion(page)
    expect
      .soft(await edgeOf(page.locator('.shipping-guide-unjudged')), 'Needs a Look is edged before any data')
      .toEqual(await edgeOf(page.locator('.shipping-guide-envelope')))

    await readExport(page)
    await expect(page.locator('.shipping-empty .bn-notice'), 'control: the refusal is said').toBeVisible()
    const after = await saidOn(stage, MENU_PATH)
    expect.soft(after.length, `after a wrong file the screen names the path ${after.length} times`).toBe(1)
    expect.soft(after.map((one) => one.lines), 'the path breaks after a wrong file').toEqual(after.map(() => 1))
  })

  test(`the Needs a Look lane is edged only when it holds an order, at ${width}`, async ({ page }) => {
    await setViewport(page, { width, height: 900 })
    await open(page, { batch: batchOf([row()]) })
    await readExport(page)
    const unjudged = page.locator('.shipping-chip-unjudged')
    const envelope = page.locator('.shipping-chip-envelope')
    await expect(unjudged.locator('.shipping-chip-count')).toHaveText('0')
    await settleMotion(page)
    expect.soft(await edgeOf(unjudged), 'an empty Needs a Look lane is edged').toEqual(await edgeOf(envelope))

    await page.route(/\/shipping\/batches$/, async (route) => {
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(threeKinds()) })
    })
    await pickReplacement(page, 'again.csv')
    await expect(unjudged.locator('.shipping-chip-count'), 'control: it holds one order now').toHaveText('1')
    await settleMotion(page)
    expect(await edgeOf(unjudged), 'control: a lane that holds an order is edged').not.toEqual(await edgeOf(envelope))
  })

  test(`folded lane heads stand with one gap between them, at ${width}`, async ({ page }) => {
    await setViewport(page, { width, height: 900 })
    await open(page, { batch: threeKinds() })
    await readExport(page)
    const chips = page.locator('.shipping-chip')
    const boxes = async () => {
      await settleMotion(page)
      return Promise.all((await chips.all()).map(async (chip) => (await chip.boundingBox()) as NonNullable<BoxRect>))
    }
    const [envelopeOpen, parcelOpen] = await boxes()
    expect(Math.round(parcelOpen!.y), 'control: open, the first two lanes stand side by side').toBe(Math.round(envelopeOpen!.y))

    for (const chip of await chips.all()) await chip.click()
    for (const chip of await chips.all()) await expect(chip).toHaveAttribute('aria-pressed', 'false')
    await page.mouse.move(0, 0)
    const [a, b, c] = (await boxes()) as [NonNullable<BoxRect>, NonNullable<BoxRect>, NonNullable<BoxRect>]

    /* At 1440 the three heads are one row; narrower, they are one stack. */
    const stacked = width === 820
    const along = (one: NonNullable<BoxRect>) => (stacked ? { from: one.y, size: one.height, across: one.x, wide: one.width } : { from: one.x, size: one.width, across: one.y, wide: one.height })
    const [first, second, third] = [along(a), along(b), along(c)]
    for (const next of [second, third]) {
      expect.soft(Math.round(next.across), 'a folded head is out of line').toBe(Math.round(first.across))
      expect.soft(Math.round(next.wide), 'the folded heads differ in size').toBe(Math.round(first.wide))
    }
    const gaps = [second.from - first.from - first.size, third.from - second.from - second.size].map(Math.round)
    expect.soft(gaps[0], `the folded heads keep two gaps (${gaps.join(' and ')}px)`).toBe(gaps[1])
    expect(gaps[0], 'the heads overlap or touch').toBeGreaterThan(0)
  })
}
