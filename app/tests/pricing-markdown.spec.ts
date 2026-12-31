// Protects: The one list on Pricing reprices live TCGplayer listings and leaves the new-copy flow untouched.
// Governs: D28, D278, D103, D107, D313, D218, D273, D277
import { HEAD_CENTER_PX, headOffsets, refsBesideItem, valueMeasures, VALUE_CENTER_PX, KEPT_LEFT_PX, KEPT_RIGHT_ZERO } from './shell'
import { test, expect, type Page } from '@playwright/test'
import { sealEveryTest, stubSignIn, undoSignIn, signInThenTriedAgain, SIGN_IN_PRESS } from './shell'
import { afterPaint, settleMotion } from './motionSettled'
import { settleFonts } from './fontsReady'
import { sendSummary, stubHistoryCard } from './routeFixtures'
import { readAfterWrite, recordSent } from './wireOrder'

import type { MarkdownSku } from '../src/types'
import { setViewport } from './phoneSwitch'
import { expectPressesReach, expectPressesUnder } from './noticePresses'

/* `#/pricing` AS A LENS OVER LIVE TCGPLAYER LISTINGS (D103): live listings are rows of the one list, with no tab (pricing-suggest spec, section 2; D277, Q6).
 *
 * ITS OWN FILE, AND `pricing.spec.ts` IS NOT TOUCHED. That suite is the gate the source seam
 * was built against: the run path had to keep passing it UNEDITED through every commit of this
 * work, which is the only thing that proves the second source cost the first one nothing. A
 * case added there would have made that claim unfalsifiable.
 *
 * THE STRONGEST CASES HERE ARE ABSENCES, which is this screen's own house style: no quantity
 * cell and no thumbnail exist in the DOM at all — not hidden, not zeroed — because a live
 * listing is not a copy in a drawer and CLAUDE.md's rule is that a control a persona may not
 * use is not focusable and not reachable by a screen reader. And the write press does not
 * EXIST until a check has answered.
 *
 * NO REAL REQUEST IS EVER MADE. The apply is recorded rather than performed, which is what
 * lets these cases assert what the screen WOULD have sent — and on this path that is the whole
 * question, because what it sends is the file that moves money at a marketplace.
 */

const STAMP = '20260906-000001'
const ROUTE = `/#/pricing?markdown=${STAMP}`
const VIEW = 'main.pricing'

type Wire = { method: string; path: string; body: unknown }

/** One live listing in the shape `cli/cmd_reprice.py:_surveyed` writes — every field, because a
 *  partial fixture here does not fail partially: the adapter reads `row['Set Name']` and the row
 *  reads `row['Number']`, so a record missing either takes the screen down and every assertion
 *  reads as "element not found", which looks exactly like an unregistered route. */
function live(over: Partial<MarkdownSku> = {}): MarkdownSku {
  const sku = over.sku ?? '8608859'
  return {
    sku,
    standing: 'offered',
    skip: null,
    name: 'Articuno - 161/159',
    condition: 'Near Mint Holofoil',
    live: 3,
    asking: '20.0000',
    market: '22.03',
    above_market: '-9',
    at_risk: '60.00',
    proposed: '18.00',
    cut: '2.00',
    given_up: '6.00',
    owned_since: '2026-08-01T00:00:00.000+00:00',
    presets: {
      market_match: '22.03',
      market_undercut_5: '20.93',
      low_undercut_1: '19.79',
    },
    listed_since: null,
    held_here: true,
    last_sold: null,
    priced_at: null,
    ...over,
    row: {
      'TCGplayer Id': sku,
      'Product Line': 'Pokemon',
      'Set Name': 'SV09: Journey Together',
      'Product Name': 'Articuno',
      Number: '161/159',
      Rarity: 'Illustration Rare',
      Condition: 'Near Mint Holofoil',
      'TCG Market Price': '22.03',
      'TCG Direct Low': '',
      'TCG Low Price With Shipping': '22.98',
      'TCG Low Price': '21.98',
      'Total Quantity': '3',
      'Add to Quantity': '0',
      'TCG Marketplace Price': '20.0000',
      'Photo URL': '',
      ...(over.row ?? {}),
    },
  }
}

async function open(
  page: Page,
  options: {
    skus?: MarkdownSku[]
    counts?: Record<string, number>
    /** What the apply route answers. A function so a case can differ between the check and
     *  the write, which is the pair this screen's two presses are about. */
    apply?: (body: Record<string, unknown>) => Record<string, unknown>
    /** When this mark-down was published, asked anew on each apply that writes the default answer. Default: it was not. */
    publishedAt?: () => string | undefined
    /** Whether the default apply answer says a send of this read is unconfirmed, asked anew on each apply. Default: it does not. */
    unconfirmed?: () => boolean
    /** The SKUs the default apply answer says the file took. Default: it names none. */
    filed?: string[]
    /** The SKUs the table says this read sent, asked anew on each read. Default: it names none. */
    sent?: () => string[] | undefined
    /** Answers `POST /pipeline/markdowns/<stamp>/apply` with a refusal or a 5xx instead of the file. The POST is recorded first. */
    applyFailure?: { status: number; code: string }
    /** Only the first this many applies answer `applyFailure`; a later one writes the file. Default: all of them. */
    applyFailures?: number
    /** The first apply that answers `applyFailure`, counted from 1; an earlier one writes the file. Default: the first. */
    applyFailuresFrom?: number
    /** Awaited by each apply after it is recorded and before it is answered, told which apply it is, counted from 1. */
    applyWait?: (apply: number) => Promise<void> | undefined
    /** Awaited by each save (`PUT /pricing`) after it is recorded and before it is answered. */
    saveWait?: () => Promise<void>
    /** What `POST /pipeline/live-check` answers: 200, or a refusal of `status`. A promise holds the check. Default: the shell's. */
    liveCheck?: () => { status: number; code?: string } | Promise<{ status: number; code?: string }>
    /** Answers the saved prices' re-read (`GET /pricing`) with a 5xx once an apply is in the wire, so nothing lands over the digest the apply answered. */
    corpusReadFailsAfterApply?: boolean
    /** The revision the saved prices' re-read (`GET /pricing`) answers once an apply is in the wire. Default: `rev-1`, the revision the screen reads first. */
    corpusRevisionAfterApply?: string
    /** What `POST /pipeline/markdowns/<stamp>/send` answers: 200 with a receipt that went
     *  live, or a refusal code. Nothing here reaches TCGplayer. */
    send?: () => { status: number; code?: string; drop?: boolean; badBody?: boolean; left?: { sku: string }[]; over?: Record<string, unknown>; data?: Record<string, unknown> }
    /** What `GET /pipeline/sends` answers, asked anew on each read. `refused` answers that envelope instead. Default: the shell's. */
    sends?: () => { refused?: { status: number; code: string } } & Record<string, unknown>
    /** What `POST /pipeline/markdowns/<stamp>/dismiss` answers, as a status. Default: 200. */
    dismiss?: () => number
    /** Awaited by each send after it is recorded and before it is answered. */
    sendWait?: () => Promise<void>
    /** HOLD THE SEND OPEN THIS LONG, so a case can measure the bar while the press runs
     *  (D313). */
    sendDelayMs?: number
    /** When the read was taken. Default: a minute ago, a fresh read (the owner's ruling,
     *  2026-09-26: "require a fresh read"). */
    at?: string
    /** The read's settings, as `survey.json`'s `asked` carries them. */
    asked?: Record<string, unknown>
    /** Where the case opens. Default: the read itself. */
    route?: string
    /** The answers `prices.json` already holds, SKU -> answer. Default: none. */
    answers?: Record<string, { value: string; at?: string; source?: 'suggested' }>
    /** What `GET /pipeline/trends-saved` answers: the strips the daily job saved (spec 7b, check 19). */
    saved?: { skus: Record<string, unknown>; note: unknown }
    /** `GET /pipeline/markdowns` gives no list of reads: a 503, (`no_body`) a 200 whose body is `null`, or (`no_answer`) nothing yet. */
    listFails?: boolean | 'no_body' | 'no_answer'
    /** What the list's one row says in place of this read's own, as for a list that does not hold the read on screen. */
    listed?: Record<string, unknown>
    /** The read's push receipt as the list of reads carries it (`_markdown_summary`), asked anew on each read. */
    pushed?: () => Record<string, unknown> | null
    /** The batches the worklist could not read, as `do_pipeline_worklist` answers them. */
    skipped?: { run: string; code: string; message: string }[]
    /** What `GET /pipeline/runs` lists. Default: none. */
    runs?: Record<string, unknown>[]
    /** The answers `prices.json` holds once an apply is in the wire, as another tab left them. Default: `answers`. */
    answersAfterApply?: Record<string, { value: string; at?: string; channel?: string; source?: 'suggested' }>
    /** Do not wait for the screen and its rows: for a case where the defect stops the screen, so its own assert says so. */
    noWait?: boolean
    /** The cards a send left behind, as the read's table carries them (`markdown_stayed`). Default: none. */
    stayed?: Record<string, unknown>[]
    /** The store's floor, as the read's table carries it. Default: $0.49. */
    floor?: string
    /** The store's floor as the saved prices carry it, which the rows and the Send button judge by. Default: $0.49. */
    threshold?: string
    /** One batch behind the list, with this many of its cards waiting in Review. Default: no batch. */
    queued?: number
  } = {},
): Promise<Wire[]> {
  const wire: Wire[] = []
  const skus = options.skus ?? [live()]
  const at = options.at ?? new Date(Date.now() - 60_000).toISOString()
  const asked = options.asked ?? { days: 7, rule: 'undercut:10' }
  const batches =
    options.queued === undefined
      ? []
      : [
          {
            run: '2026-08-30-box7-01',
            path: '/tmp/runs/2026-08-30-box7-01',
            box: 7,
            box_name: 'Riftbound epics',
            created_at: null,
            live: false,
            phase: 'emit',
            joined: true,
            collected: true,
            counts: { skus: 1, cards_in: 3, queued_main: 0, queued_parked: 0 },
            in_review: options.queued,
            batch_ids: [],
            usage: {},
          },
        ]

  await page.route(/\/pipeline\/markdowns\/[^/]+\/send$/, async (route) => {
    wire.push({ method: 'POST', path: new URL(route.request().url()).pathname, body: route.request().postDataJSON() })
    if (options.sendDelayMs !== undefined) await new Promise((r) => setTimeout(r, options.sendDelayMs)) // keep: stubbed answer held options.sendDelayMs ms on purpose, a latency fixture
    await options.sendWait?.()
    const answer: { status: number; code?: string; drop?: boolean; badBody?: boolean; left?: { sku: string }[]; over?: Record<string, unknown>; data?: Record<string, unknown> } = options.send?.() ?? { status: 200 }
    /* THE CONNECTION IS LOST after the request left, or the body that comes back is not the server's. */
    if (answer.drop === true) return route.abort('connectionreset')
    if (answer.badBody === true) return route.fulfill({ status: 200, contentType: 'application/json', body: '{"stamp":' })
    await route.fulfill({
      status: answer.status,
      contentType: 'application/json',
      body: JSON.stringify(
        answer.status === 200
          ? {
              stamp: STAMP,
              published: { upload_id: 'u-1', rows: 1, accepted: 1, messages: [], pushed_at: '2026-09-24T12:00:00+00:00', published_at: '2026-09-24T12:00:05+00:00' },
              left: answer.left ?? [],
              ...answer.over,
            }
          : { error: { code: answer.code ?? 'refused', message: 'The server said no.', data: answer.data } },
      ),
    })
  })

  /* The dismiss of a check's result, as `do_markdown_dismiss` answers it. */
  await page.route(/\/pipeline\/markdowns\/[^/]+\/dismiss$/, async (route) => {
    wire.push({ method: 'POST', path: new URL(route.request().url()).pathname, body: route.request().postDataJSON() })
    const status = options.dismiss?.() ?? 200
    await route.fulfill({
      status,
      contentType: 'application/json',
      body: JSON.stringify(status === 200 ? { dismissed: true } : { error: { code: 'store_unavailable', message: 'The server said no.' } }),
    })
  })

  if (options.sends !== undefined) {
    await page.route(/\/pipeline\/sends$/, async (route) => {
      const { refused, ...status } = options.sends!()
      wire.push({ method: 'GET', path: '/pipeline/sends', body: null })
      await route.fulfill({
        status: refused?.status ?? 200,
        contentType: 'application/json',
        body: JSON.stringify(refused === undefined ? status : { error: { code: refused.code, message: 'The server said no.' } }),
      })
    })
  }

  if (options.liveCheck !== undefined) {
    await page.route(/\/pipeline\/live-check$/, async (route) => {
      wire.push({ method: 'POST', path: '/pipeline/live-check', body: route.request().postDataJSON() })
      const answer = await options.liveCheck!()
      await route.fulfill({
        status: answer.status,
        contentType: 'application/json',
        body: JSON.stringify(answer.status === 200 ? { ran: true, checked: [] } : { error: { code: answer.code ?? 'refused', message: 'The server said no.' } }),
      })
    })
  }

  await page.route(/\/pipeline\/markdowns\/[^/]+\/apply$/, async (route) => {
    const body = route.request().postDataJSON() as Record<string, unknown>
    wire.push({ method: 'POST', path: new URL(route.request().url()).pathname, body })
    const applies = wire.filter((row) => row.path.endsWith('/apply')).length
    await options.applyWait?.(applies)
    const failing = applies >= (options.applyFailuresFrom ?? 1) && applies <= (options.applyFailures ?? Number.POSITIVE_INFINITY)
    if (options.applyFailure !== undefined && failing) {
      await route.fulfill({
        status: options.applyFailure.status,
        contentType: 'application/json',
        body: JSON.stringify({ error: { code: options.applyFailure.code, message: 'The server said no.' } }),
      })
      return
    }
    const answer = options.apply?.(body) ?? {
      ok: true,
      exit_code: 0,
      wrote: Boolean(body.write),
      console: body.write === true ? 'wrote import.csv' : 'DRY RUN — nothing written.',
      stamp: STAMP,
      revision: 'rev-after',
      published_at: options.publishedAt?.(),
      unconfirmed: options.unconfirmed?.(),
      skus: options.filed,
    }
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(answer) })
  })

  await page.route(/\/pipeline\/markdowns\/[^/]+\/trends/, async (route) => {
    const url = new URL(route.request().url())
    /* THE QUERY VERBATIM, because `sku` REPEATS on this route rather than carrying a comma
       list. The count of those repeats is the assertion that the press is scoped to the
       filter, which is what keeps a 441-row survey from being a five-minute walk. */
    wire.push({ method: 'GET', path: `${url.pathname}${url.search}`, body: null })
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ markdown: STAMP, asked: 0, skipped: 0, skus: {}, refused: {} }),
    })
  })

  await page.route(/\/pipeline\/trends-saved$/, async (route) => {
    wire.push({ method: 'GET', path: '/pipeline/trends-saved', body: null })
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(options.saved ?? { skus: {}, note: null }) })
  })
  for (const local of [/\/pipeline\/price-facts/, /\/pipeline\/prices\/refresh$/, /\/pipeline\/movers$/]) {
    await page.route(local, async (route) => {
      wire.push({ method: route.request().method(), path: new URL(route.request().url()).pathname, body: null })
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ threshold: '0.10', listed: 0, unmeasured: 0, movers: [], refresh: null, state: 'idle', step: null, done: 0, total: 0, note: null }) })
    })
  }

  await page.route(/\/pipeline\/markdowns\/[^/]+\/table$/, async (route) => {
    wire.push({ method: 'GET', path: new URL(route.request().url()).pathname, body: null })
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        stamp: new URL(route.request().url()).pathname.split('/').at(-2),
        sent: options.sent?.(),
        stayed: options.stayed,
        at,
        asked,
        counts: options.counts ?? { considered: skus.length, offered: 1, deferred: 0, refused: 0 },
        source: {},
        skus,
        says: { too_young: 'owned for less than the window', sold_out: 'TCGplayer holds no copies' },
        unpriceable: ['not_this_store', 'sold_out'],
        /* THE SAME FIGURE AS `policy.threshold` BELOW, because the server cannot send anything
           else (D9, amended 2026-09-09): the cut-off IS the floor, and `do_markdown_table` reads
           one key for both. This said '0.40' beside a threshold of '0.49' — a wire shape that had
           stopped being producible, which is the way a stub quietly stops testing the product. */
        floor: options.floor ?? '0.49',
        /* `reprice.fresh_for_s`, which the server sends so the screen never types its own. */
        stale_after_s: 86400,
      }),
    })
  })

  await page.route(/\/pricing$/, async (route) => {
    if (route.request().method() === 'PUT') {
      wire.push({ method: 'PUT', path: '/pricing', body: route.request().postDataJSON() })
      await options.saveWait?.()
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ ok: true, written: '/tmp/prices.json', answers: 1, revision: 'rev-2' }),
      })
    }
    wire.push({ method: 'GET', path: '/pricing', body: null })
    if (options.corpusReadFailsAfterApply === true && wire.some((row) => row.path.includes('/apply'))) {
      await route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ error: { code: 'store_unavailable', message: 'The server said no.' } }) })
      return
    }
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        corpus: {
          version: 1,
          policy: { rule: 'match', basis: 'market', sub_threshold: { flat: options.threshold ?? '0.49' }, threshold: options.threshold ?? '0.49' },
          skus: (wire.some((row) => row.path.includes('/apply')) ? options.answersAfterApply : undefined) ?? options.answers ?? {},
        },
        path: '/tmp/prices.json',
        revision: options.corpusRevisionAfterApply !== undefined && wire.some((row) => row.path.includes('/apply')) ? options.corpusRevisionAfterApply : 'rev-1',
      }),
    })
  })

  /* THE ONE LIST READS THE WORKLIST (pricing-suggest spec, section 2): no new copies here, and one live row
     per fixture listing at the rule, in the shape `PricingWorklist.live` carries it. Registered after the
     `/pricing$` stub above, which also matches this path, so this one answers. */
  await page.route(
    (url) => url.pathname === '/pipeline/pricing',
    async (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          runs: batches,
          roster: [],
          skus: [],
          written_at: {},
          skipped: options.skipped ?? [],
          asked: [],
          threshold: '0.49',
          floor: '0.49',
          live: skus.map((one) => ({ sku: one.sku, asking: one.asking, last_sold_at: null, group: 'at_rule', price: one.asking, source: 'Live', reason: '' })),
        }),
      }),
  )

  /* THE ONE LIST READS THE LIST OF READS (D277, Q6): it names the newest one on its line. */
  await page.route(/\/pipeline\/markdowns$/, async (route) => {
    if (options.listFails === 'no_answer') return
    await route.fulfill(
      options.listFails === 'no_body'
        ? { status: 200, contentType: 'application/json', body: 'null' }
        : options.listFails === true
        ? { status: 503, contentType: 'application/json', body: JSON.stringify({ error: { code: 'store_unavailable', message: 'The server said no.' } }) }
        : {
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify({
              markdowns: [{ stamp: STAMP, at, asked, source: null, skus: skus.length, files: [], pushed: options.pushed?.() ?? null, ...options.listed }],
            }),
          },
    )
  })

  await page.route(/\/pipeline\/runs$/, async (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ runs: options.runs ?? batches }) }),
  )
  /* One batch on the list has the screen read its detail, which no case here draws. */
  await page.route(/\/pipeline\/runs\/2026-08-30-box7-01$/, async (route) =>
    route.fulfill({ status: 404, contentType: 'application/json', body: JSON.stringify({ error: { code: 'not_found', message: 'No such batch.' } }) }),
  )

  /* THE PRICE-HISTORY CARD'S TWO READS: a price field in focus opens the card, which reads them. Not recorded in `wire`. */
  await stubHistoryCard(page)

  await page.goto(options.route ?? ROUTE)
  if (options.noWait === true) return wire
  await page.locator(VIEW).waitFor()
  await page.locator('.pricing-row').first().waitFor()
  return wire
}

sealEveryTest()

test('the lens draws every live listing the survey saw, and no run-shaped cell exists at all', async ({
  page,
}) => {
  await open(page, {
    skus: [live(), live({ sku: '8608464', name: 'Dunsparce', standing: 'deferred', asking: '5.0000' })],
    counts: { considered: 2, offered: 1, deferred: 1, refused: 0 },
  })

  await expect(page.locator('.pricing-row')).toHaveCount(2)

  /* THE TWO ABSENCES. A live listing is not a copy this store holds — it may never have held
     it at all — so there is no photograph to draw and no quantity going into a file. NOT
     HIDDEN: `toHaveCount(0)` is out of the accessibility tree, which is what CLAUDE.md's rule
     asks for and what `display: none` would not give. */
  await expect(page.locator('.pricing-thumb')).toHaveCount(0)
  await expect(page.locator('.pricing-qty')).toHaveCount(0)
  await expect(page.locator('.pricing-caption .pricing-col-qty')).toHaveCount(0)

  /* AND THE GRID FOLLOWS: the list says it holds no copies, and the caption and the rows share
     one template, so a cell removed from one and not the other would shear every column. */
  await expect(page.locator('.pricing-list')).toHaveAttribute('data-copies', 'none')
  const [row, caption] = await Promise.all([
    page.locator('.pricing-row').first().evaluate((el) => getComputedStyle(el).gridTemplateColumns),
    page.locator('.pricing-caption').first().evaluate((el) => getComputedStyle(el).gridTemplateColumns),
  ])
  expect(row).toBe(caption)

  await expect(page.locator(`${VIEW} .pricing-caption .pricing-col-price`)).toHaveText('New price')
})

/* NO TYPED MIDDLE DOT OR BULLET REACHES THE LENS (D218). `Live listings, read <date>` and the
 * meta row's condition/set/number join are the same components `pricing.spec.ts` covers, drawn
 * here over the markdown SOURCE rather than a run — the separator is CSS either way. */
test('no typed middle dot or bullet reaches the pricing lens (D218)', async ({ page }) => {
  await open(page, {
    skus: [live(), live({ sku: '8608464', name: 'Dunsparce', standing: 'deferred', asking: '5.0000' })],
    counts: { considered: 2, offered: 1, deferred: 1, refused: 0 },
  })
  await expect(page.locator('.pricing-row')).toHaveCount(2)

  const text = await page.locator(VIEW).innerText()
  expect(text).not.toMatch(/[·•]/)
})

/* `POST /pipeline/markdowns` refuses a price file it cannot read with `export_unreadable`, before `reprice list` runs.
 * A command that then fails answers 200 with `ok: false`, no stamp and its own output. */
async function readThisFile(page: Page, answer: Record<string, unknown>, status = 200): Promise<void> {
  await open(page)
  await page.route(/\/pipeline\/markdowns$/, (route) =>
    route.request().method() === 'POST'
      ? route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(answer) })
      : route.fallback(),
  )
  await page.getByRole('button', { name: 'Change', exact: true }).click()
  const sheet = page.getByRole('dialog', { name: 'What to mark down' })
  await sheet.locator('input[type="file"]').setInputFiles({ name: 'short.csv', mimeType: 'text/csv', buffer: Buffer.from('TCGplayer Id,Set Name\r\n"1","A"\r\n"2"\r\n') })
  const answered = page.waitForResponse((res) => res.request().method() === 'POST' && res.url().endsWith('/pipeline/markdowns'))
  await sheet.getByRole('button', { name: 'Read this file' }).click()
  await answered
}

const NOT_READ = /nothing was read|was not read|could not (be )?read/i

test('a price file that was not read says so on the screen', async ({ page }) => {
  await readThisFile(page, { error: { code: 'export_unreadable', message: 'Line 3: 1 fields, header has 2. Nothing was read from this price file.' } }, 400)
  await expect(page.getByText(NOT_READ).first(), 'a file that was not read is refused with no message').toBeVisible()
  await expect(page.getByText('Line 3: 1 fields, header has 2. Nothing was read from this price file.').first(), 'the refusal does not name the short line in the open').toBeVisible()
})

test('a command that fails after the file was read does not blame the file', async ({ page }) => {
  await readThisFile(page, {
    ok: false,
    exit_code: 1,
    wrote: false,
    stamp: null,
    console: 'Traceback (most recent call last):\npipeline.decisions.MalformedDecisions: the saved prices could not be read\n',
  })
  await expect(page.getByText('The new prices were not worked out, and nothing was written.').first(), 'the failed command is not said').toBeVisible()
  await expect(page.getByText(/price file was not read/i), 'a file that was read is blamed').toHaveCount(0)
  await expect(page.getByText(/Traceback/).first(), 'the command’s own traceback is drawn').toBeHidden()
})

test('a price file that was read says no such thing', async ({ page }) => {
  await readThisFile(page, { ok: true, exit_code: 0, wrote: true, stamp: null, console: '' })
  await expect(page.getByRole('dialog', { name: 'What to mark down' })).toBeHidden()
  await expect(page.getByText(NOT_READ)).toHaveCount(0)
})

test('a live count is drawn and it is TCGplayer’s own, never a copy count', async ({ page }) => {
  /* The read was taken three days ago. */
  await open(page, { skus: [live({ live: 4 })], at: new Date(Date.now() - 3 * 86_400_000 - 60_000).toISOString() })
  await expect(page.locator('.pricing-row .pricing-live')).toContainText('4')
  /* THE HOVER DATES THE READ: its age, never a year thousands of years ahead. */
  await expect(page.locator('.pricing-row .pricing-live')).toHaveAttribute('title', /3 days ago/)
})

test('staleness is a filter and All is the default, which is the whole of the lens', async ({
  page,
}) => {
  /* THE OWNER'S RULING, AND THE MEASUREMENT BEHIND IT: on their own export a seven-day gate
     selects 109 of 441 rows and a ten-day gate selects NONE, because the oldest capture in the
     store is nine days old. A gate hands back an empty screen for a reason about the store's
     age rather than about the listings, so the terms narrow what is already loaded instead. */
  await open(page, {
    skus: [
      live(),
      live({ sku: '8608464', name: 'Dunsparce', standing: 'refused', skip: 'too_young' }),
    ],
    counts: { considered: 2, offered: 1, deferred: 0, refused: 1 },
  })

  await expect(page.locator('.pricing-row')).toHaveCount(2)
  await page.getByRole('button', { name: /Not Selling/ }).click()
  await expect(page.locator('.pricing-row')).toHaveCount(1)
  await expect(page.locator('.pricing-name').first()).toContainText('Articuno')

  await page.getByRole('button', { name: /^All/ }).click()
  await expect(page.locator('.pricing-row')).toHaveCount(2)
})

test('the one list draws the strips of the rows on screen, and asks no market host', async ({ page }) => {
  const at = Math.floor(Date.now() / 1000) - 3600
  const range = (name: string) => ({ range: name, from: '2026-08-01', to: '2026-08-30', fraction: '0.1', points: ['13.5', '15.2', '18.4'] })
  const entry = { at, ranges: [range('month'), range('annual')] }
  const wire = await open(page, {
    skus: [
      live(),
      live({ sku: '8608464', name: 'Dunsparce', standing: 'refused', skip: 'too_young' }),
    ],
    counts: { considered: 2, offered: 1, deferred: 0, refused: 1 },
    saved: { skus: { '8608859': entry, '8608464': entry }, note: null },
  })

  /* THE TRENDS PRESS IS GONE (spec 7b): the filter narrows what is drawn, and nothing is asked. */
  await page.getByRole('button', { name: /Not Selling/ }).click()
  await expect(page.locator('.pricing-row')).toHaveCount(1)
  await expect(page.locator('.pricing-row .pricetrend svg')).toHaveCount(2)
  expect(wire.filter((row) => /\/trends(\?|$)/.test(row.path))).toHaveLength(0)
})

test('a raise is named on the row and sent, not refused', async ({ page }) => {
  await open(page)

  /* THIS CASE OUTLIVED THE RULE IT WAS WRITTEN FOR, AND THE TITLE HAD TO MOVE WITH IT (D107).
     It read "a raise is refused on the row, before the press rather than by it", because
     `Application.fatal` used to refuse the whole file over one raised row. The owner asked for
     raises; the refusal is gone and the LABEL is not — the rule only ever proposes a cut, so a
     row pointing up is one a person typed, and inside a screen called a markdown that is the
     row most worth a second look. What changed is that it is a notice rather than a warning of
     a refusal to come. */
  const field = page.locator('.pricing-input').first()
  await field.click()
  await field.fill('')
  await field.type('25.00')
  await field.blur()
  await expect(page.locator('.pricing-state').first()).toHaveText('Above the live price')

  /* NO REFUSAL IS PROMISED ANYWHERE: the raise is sent as typed (D107). */
  await expect(page.locator(VIEW)).not.toContainText('only lowers')
  await expect(page.locator(VIEW)).not.toContainText('refuses the whole upload')

  await field.click()
  await field.fill('')
  await field.type('17.50')
  await field.blur()
  await expect(page.locator('.pricing-state').first()).toHaveText('Down from $20.00')
})

/* ON A READ OPENED BY ITS STAMP only a typed price goes, so the release of a row with none never says that it goes out. */
test('release toast: on a stamped read it says a row goes out only when a typed price rides', async ({ page }) => {
  const wire = await open(page, {
    skus: [live({ sku: '8608464', name: 'Dunsparce', asking: '5.0000' }), live({ sku: '8608465', name: 'Wattrel', asking: '5.0000' })],
  })
  const typed = page.getByRole('textbox', { name: 'Price for Dunsparce' })
  await typed.fill('4.00')
  await typed.press('Tab')

  for (const [name, says] of [
    ['Dunsparce', 'It goes out with the next send.'],
    ['Wattrel', 'It is no longer held. It is not in the next send.'],
  ] as const) {
    await page.getByRole('button', { name: `Keep ${name} off TCGplayer`, exact: true }).click()
    await page.getByRole('button', { name: 'Keep it off' }).click()
    await page.getByRole('button', { name: `Release ${name}`, exact: true }).click()
    await expect.soft(page.locator('.bn-toast', { hasText: `Released ${name}` }), `the release of ${name}`).toContainText(says)
  }

  await page.getByRole('button', { name: 'Send 1 Price to TCGplayer' }).click()
  await expect.poll(() => wire.filter((row) => row.path.includes('/apply')).length).toBe(1)
  expect((wire.find((row) => row.path.includes('/apply'))?.body as Record<string, unknown>).edits, 'the file carries the typed price alone').toEqual([
    { sku: '8608464', price: '4.00' },
  ])
})

test('the press sends only the rows a hand priced, and carries the revision it read', async ({
  page,
}) => {
  const wire = await open(page, {
    skus: [live(), live({ sku: '8608464', name: 'Dunsparce', asking: '5.0000' })],
  })

  const field = page.locator('.pricing-input').first()
  await field.click()
  await field.fill('')
  await field.type('17.50')
  await field.blur()
  await expect.poll(() => wire.filter((row) => row.method === 'PUT').length).toBeGreaterThan(0)

  await page.getByRole('button', { name: 'Send 1 Price to TCGplayer' }).click()
  await expect.poll(() => wire.filter((row) => row.path.includes('/apply')).length).toBe(1)

  const sent = wire.find((row) => row.path.includes('/apply'))?.body as Record<string, unknown>
  /* ONE ROW, NOT TWO. The untouched listing is simply absent, which `read_back` reports as
     `dropped` — "left alone, which is what deleting a line means". */
  expect(sent.edits).toEqual([{ sku: '8608859', price: '17.50' }])
  expect(sent.write).toBe(true)
  /* AND NO `worklist`. This client writes no CSV — `app/package.json` carries two runtime
     dependencies and PapaParse is not one — so the pairs go as JSON and the ROUTE materialises
     them with the repo's own writer. */
  expect(sent.worklist).toBeUndefined()
  /* THE DIGEST TRAVELS, because `apply --write` writes the corpus from a subprocess and would
     otherwise refuse a screen that is already current. */
  expect(typeof sent.revision).toBe('string')
})

/* WHAT WENT IS SAID AND IS NOT OFFERED AGAIN. The second row's price was typed before, above the live price, so it rides the press and
   is listed; the server leaves that row out of the file, so one price went and not two. */
test('one press writes the file, sends it and makes it live', async ({ page }) => {
  const wire = await open(page, {
    skus: [live(), live({ sku: '8608464', name: 'Dunsparce', asking: '5.0000' })],
    answers: { '8608464': { value: '6.00' } },
    send: () => ({ status: 200, left: [{ sku: '8608464' }] }),
  })
  await stubRead(page, READ_DONE)

  const field = page.locator('.pricing-input').first()
  await field.click()
  await field.fill('')
  await field.type('17.50')
  await field.blur()

  /* ONE PRESS (`D273`, Q7): the file is written, then the server
     reads what is live, sends it and makes it live. No check press and no second press. */
  await expect(page.getByRole('button', { name: 'Check these prices' })).toHaveCount(0)
  const earlier = sendCard(page).locator('.pricing-earlier')
  await expect(earlier, 'the earlier price is listed before the press').toHaveCount(1)
  await page.getByRole('button', { name: 'Send 2 Prices to TCGplayer' }).click()
  await expect.poll(() => wire.filter((row) => row.path.endsWith('/send')).length).toBe(1)
  await expect(pressLine(page)).toHaveText('')
  await expect(sendCard(page).locator('.pricing-bar-says'), 'the read view says what was sent').toHaveText('Sent 1 price to TCGplayer')
  await expect(toastSaying(page, '1 price is live'), 'the toast counts the same prices').toBeVisible()
  await expect(earlier, 'the earlier price is not listed again').toHaveCount(0)
  await expect(sendCard(page).locator('.send-press'), 'Send is off after the send').toBeDisabled()
  const order = wire.filter((row) => row.path.includes('/apply') || row.path.endsWith('/send')).map((row) => row.path.split('/').pop())
  expect(order).toEqual(['apply', 'send'])
  expect(wire.find((row) => row.path.endsWith('/send'))?.body).toEqual({ confirm: true })

  /* No pointer: the toast can lie over the row. */
  await page.locator('.pricing-input').first().fill('19.99')
  await page.locator('.pricing-input').first().blur()
  await expect(page, 'the changed price starts a new read').toHaveURL(new RegExp(NEW_STAMP))
  await expect(sendCard(page).locator('.send-press'), 'a changed price turns Send on, on the new read').toBeEnabled()
  expect(wire.filter((row) => row.path.endsWith('/send')), 'the sent read is not sent again').toHaveLength(1)
})

test('Download writes it and sends nothing', async ({ page }) => {
  const wire = await open(page)
  const field = page.locator('.pricing-input').first()
  await field.click()
  await field.fill('')
  await field.type('17.50')
  await field.blur()

  await page.getByRole('button', { name: 'Download' }).click()
  await expect(page.getByRole('link', { name: 'import.csv' })).toHaveCount(1)
  expect(wire.filter((row) => row.path.endsWith('/send'))).toHaveLength(0)
})

test('a refused write sends nothing and says so', async ({ page }) => {
  const wire = await open(page, {
    apply: () => ({
      ok: false,
      exit_code: 1,
      wrote: false,
      console: 'REFUSED — the whole file, not the row:\n  8608859 above the live price',
      stamp: STAMP,
      revision: 'rev-after',
    }),
  })

  const field = page.locator('.pricing-input').first()
  await field.click()
  await field.fill('')
  await field.type('17.50')
  await field.blur()
  await page.getByRole('button', { name: 'Send 1 Price to TCGplayer' }).click()

  await expect(page.getByRole('region', { name: 'Send these prices' })).toContainText('These prices could not be written, so nothing was sent.')
  expect(wire.filter((row) => row.path.endsWith('/send'))).toHaveLength(0)
})

/* REREAD FOLLOW-ON (D73, `afterWrite`). The one list's press is two writes. The file's write (`apply`) changes the saved prices, so the
   saved prices are read again, as a corpus write is. The send (`send`) makes the listings live, so the worklist's live rows are read
   again, as a successful send's own reload reads them. A write that fails re-reads what it may have moved. Each red case asserts the
   read came after its own POST. The success control is what the failure must match. */
const APPLY_PATH = `/pipeline/markdowns/${STAMP}/apply`
const SEND_PATH = `/pipeline/markdowns/${STAMP}/send`

async function typePrice(page: Page, price: string, row = 0): Promise<void> {
  const field = page.locator('.pricing-input').nth(row)
  await field.click()
  await field.fill('')
  await field.type(price)
  await field.blur()
}

async function pressOnePrice(page: Page): Promise<void> {
  await typePrice(page, '17.50')
  await page.getByRole('button', { name: 'Send 1 Price to TCGplayer' }).click()
}

/* THE DIGEST AN APPLY THAT WROTE NOTHING CARRIES. `do_markdown_apply` answers the corpus digest on every apply, but `wrote` is false when no
   import file was written, so that digest is not one this screen wrote. The re-read after the apply is failed here: a re-read that lands takes its
   own digest over the answer, which would hide the adoption. The next save must still name the digest the screen holds: its own save's receipt, `rev-2`. */
/** Presses one price, lets the apply's answer and its re-read settle, then saves a new price. Returns the digest that save names.
 *  The re-read fails unless `reread` says how it answers. */
async function digestOfSaveAfterApply(
  page: Page,
  answer: Record<string, unknown>,
  reread: { corpusReadFailsAfterApply?: boolean; corpusRevisionAfterApply?: string } = { corpusReadFailsAfterApply: true },
): Promise<string | undefined> {
  const wire = await open(page, { apply: () => answer, ...reread })
  const sent = recordSent(page)
  await pressOnePrice(page)
  await expect.poll(() => readAfterWrite(sent, 'POST', APPLY_PATH, '/pricing'), {
    message: 'the apply is followed by its re-read of the saved prices, which this case fails',
  }).toBe(true)
  const putsBefore = wire.filter((row) => row.method === 'PUT').length
  const field = page.locator('.pricing-input').first()
  await field.click()
  await field.fill('')
  await field.type('19.99')
  await field.blur()
  await expect.poll(() => wire.filter((row) => row.method === 'PUT').length, { message: 'the next save reached the server' }).toBeGreaterThan(putsBefore)
  return (wire.filter((row) => row.method === 'PUT').at(-1)?.body as { revision?: string } | undefined)?.revision
}

test('reread follow-on: a markdown apply that answers wrote false does not take the digest it carries', async ({ page }) => {
  const digest = await digestOfSaveAfterApply(page, {
    ok: true,
    exit_code: 0,
    wrote: false,
    console: 'DRY RUN — nothing written.',
    stamp: STAMP,
    revision: 'rev-moved',
  })
  expect(digest, 'the next save names the digest the screen holds, not the one an apply that wrote nothing carried').toBe('rev-2')
})

/* THE CONTROL: the same press, with an answer that carries no digest. The screen keeps the one it holds, so this passes on the old code, and the
   red above differs from it by the digest the answer carries and nothing else. */
test('reread follow-on control: a markdown apply that answers wrote false with no digest keeps the digest the screen holds', async ({ page }) => {
  const digest = await digestOfSaveAfterApply(page, {
    ok: true,
    exit_code: 0,
    wrote: false,
    console: 'DRY RUN — nothing written.',
    stamp: STAMP,
  })
  expect(digest, 'with no digest in the answer, the next save names the digest the screen holds').toBe('rev-2')
})

/* THE RE-READ'S KIND WHEN THE RE-READ LANDS. An apply that wrote nothing owes an `other` re-read, so a re-read that answers takes no digest either.
   The failed re-read above cannot tell that half of the kind from `failed` alone, so this case lets the re-read land with its own revision. */
test('reread follow-on: a markdown apply that answers wrote false takes no digest from a re-read that lands', async ({ page }) => {
  const digest = await digestOfSaveAfterApply(
    page,
    { ok: true, exit_code: 0, wrote: false, console: 'DRY RUN — nothing written.', stamp: STAMP, revision: 'rev-moved' },
    { corpusRevisionAfterApply: 'rev-moved' },
  )
  expect(digest, 'the next save names the digest the screen holds; a re-read that lands after an apply that wrote nothing takes no digest').toBe('rev-2')
})

test('reread follow-on: a write of the file that the server fails with a 5xx re-reads the saved prices', async ({ page }) => {
  await open(page, { applyFailure: { status: 503, code: 'store_unavailable' } })
  const sent = recordSent(page)
  await pressOnePrice(page)
  await expect.poll(() => sent.some((r) => r.method === 'POST' && r.path === APPLY_PATH), { message: 'the write reached the server' }).toBe(true)
  await expect.poll(() => readAfterWrite(sent, 'POST', APPLY_PATH, '/pricing'), {
    message: 'the write that failed with a 5xx is followed by a read of the saved prices: no GET /pricing reached the server after it',
  }).toBe(true)
})

test('reread follow-on: a write of the file that the server refuses re-reads the saved prices', async ({ page }) => {
  await open(page, { applyFailure: { status: 409, code: 'revision_moved' } })
  const sent = recordSent(page)
  await pressOnePrice(page)
  await expect.poll(() => sent.some((r) => r.method === 'POST' && r.path === APPLY_PATH), { message: 'the write reached the server' }).toBe(true)
  await expect.poll(() => readAfterWrite(sent, 'POST', APPLY_PATH, '/pricing'), {
    message: 'the write that was refused is followed by a read of the saved prices: no GET /pricing reached the server after it',
  }).toBe(true)
})

test('reread follow-on: a send that the server fails with a 5xx re-reads the prices worklist', async ({ page }) => {
  await open(page, { send: () => ({ status: 503, code: 'store_unavailable' }) })
  const sent = recordSent(page)
  await pressOnePrice(page)
  await expect.poll(() => sent.some((r) => r.method === 'POST' && r.path === SEND_PATH), { message: 'the send reached the server' }).toBe(true)
  await expect.poll(() => readAfterWrite(sent, 'POST', SEND_PATH, '/pipeline/pricing'), {
    message: 'the send that failed with a 5xx is followed by a read of the prices worklist: no GET /pipeline/pricing reached the server after it',
  }).toBe(true)
})

test('reread follow-on: a send that the server refuses re-reads the prices worklist', async ({ page }) => {
  await open(page, { send: () => ({ status: 409, code: 'send_busy' }) })
  const sent = recordSent(page)
  await pressOnePrice(page)
  await expect.poll(() => sent.some((r) => r.method === 'POST' && r.path === SEND_PATH), { message: 'the send reached the server' }).toBe(true)
  await expect.poll(() => readAfterWrite(sent, 'POST', SEND_PATH, '/pipeline/pricing'), {
    message: 'the send that was refused is followed by a read of the prices worklist: no GET /pipeline/pricing reached the server after it',
  }).toBe(true)
})

test('reread follow-on control: a send that answers re-reads the prices worklist', async ({ page }) => {
  await open(page)
  const sent = recordSent(page)
  await pressOnePrice(page)
  await expect.poll(() => sent.some((r) => r.method === 'POST' && r.path === SEND_PATH), { message: 'the send reached the server' }).toBe(true)
  await expect.poll(() => readAfterWrite(sent, 'POST', SEND_PATH, '/pipeline/pricing'), {
    message: 'the send that answered is followed by a read of the prices worklist: its own reload reads it',
  }).toBe(true)
})

test('a send the live read refuses says nothing changed, and offers Try again', async ({ page }) => {
  await open(page, { send: () => ({ status: 502, code: 'live_check_failed' }) })
  const field = page.locator('.pricing-input').first()
  await field.click()
  await field.fill('')
  await field.type('17.50')
  await field.blur()
  await page.getByRole('button', { name: 'Send 1 Price to TCGplayer' }).click()
  await expect(page.getByText('Nothing was sent. The prices at TCGplayer did not change.')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Try again' })).toHaveCount(1)
})

/* `server/send_routes.py` `_fetch_live` keeps the dead sign-in's own code on a mark-down send too. */
for (const [what, code] of [
  ['an expired sign-in', 'tcg_session_expired'],
  ['no saved sign-in', 'tcg_cookie_missing'],
] as const) {
  test(`a mark-down send ${what} stopped offers the sign-in press, and sends again after the save`, async ({ page }) => {
    await setViewport(page, { width: 820, height: 1180 })
    let release = () => {}
    const held = new Promise<void>((done) => (release = done))
    let first = true
    await open(page, {
      send: () => ({ status: 502, code }),
      sendWait: () => {
        if (!first) return Promise.resolve()
        first = false
        return held
      },
    })
    const saves = await stubSignIn(page)
    const sent = recordSent(page)
    const press = sendCard(page).locator('.send-press')
    await pressOnePrice(page)
    const posts = () => sent.filter((call) => call.method === 'POST' && call.path === SEND_PATH).length
    await expect.poll(posts, { message: 'control: the send reached the server' }).toBe(1)
    await settleFonts(page)
    /* Where the press stands in the document, so a scroll cannot answer for a move. */
    const top = () => press.evaluate((el) => Math.round(el.getBoundingClientRect().top + window.scrollY))
    const before = await top()
    release()
    await expect(page.getByRole('button', { name: SIGN_IN_PRESS }).first(), 'the stopped send offers the sign-in press').toBeVisible()
    await settleMotion(page)
    expect(await top(), 'the send press moved when the failure arrived').toBe(before)
    await signInThenTriedAgain(page.locator('body'), saves, posts, /try again/i)
    /* The stub stops the second send too, so its answer on screen says the press is over. */
    await expect(page.getByRole('button', { name: SIGN_IN_PRESS }).first(), 'control: the second send is answered').toBeVisible()
    await expect(pressLine(page)).toHaveText('')
    await afterPaint(page)
    expect(posts(), 'one send after the save, never two').toBe(2)
  })
}

/* THE SEND CARD'S PRESS IS NOT THE ONE THE READ DREW: a save there answers both refusals on the read, and a later one is said again.
   Undo of that save says both again. */
for (const undone of [false, true]) {
  test(`a mark-down send and a live read the sign-in stopped are not said as expired after a save at the send card${undone ? ', until Undo' : ''}`, async ({ page }) => {
    await page.route(/\/pipeline\/live-export$/, (route) =>
      route.fulfill({ status: 409, contentType: 'application/json', body: JSON.stringify({ error: { code: 'tcg_session_expired', message: 'No session.' } }) }),
    )
    await open(page, { send: () => ({ status: 502, code: 'tcg_session_expired' }), liveCheck: () => ({ status: 502, code: 'tcg_session_expired' }) })
    const saves = await stubSignIn(page)
    const send = sendCard(page).locator('.pricing-send-trouble')
    const read = page.locator('.bn-status-slot > .bn-notice').filter({ hasText: 'The TCGplayer sign-in has expired' })
    await page.getByRole('button', { name: 'Read Again' }).click()
    await expect(read, 'control: the live read is said as stopped').toHaveCount(1)
    await pressOnePrice(page)
    await expect(send, 'control: the send is said as stopped').toContainText('The TCGplayer sign-in has expired')

    await page.evaluate(() => (window.location.hash = '#/pricing'))
    await page.getByRole('button', { name: 'Refresh', exact: true }).click()
    await page.locator('.send-failure').getByRole('button', { name: SIGN_IN_PRESS }).click()
    await expect.poll(saves, { message: 'control: the sign-in was saved' }).toBe(1)
    await expect(read, 'the live read is no longer said as expired').toHaveCount(0)

    await goToRead(page, STAMP)
    await expect(sendCard(page).locator('.send-press'), 'control: the read is drawn again').toBeVisible()
    await expect(send, 'the mark-down send is no longer said as expired').toHaveCount(0)
    if (undone) {
      await undoSignIn(page)
      await expect(send, 'after Undo the mark-down send is said as expired again').toContainText('The TCGplayer sign-in has expired')
      await expect(read, 'and so is the live read').toHaveCount(1)
      return
    }
    await page.getByRole('button', { name: 'Read Again' }).click()
    await expect(read, 'a read refused after the save is said').toHaveCount(1)
  })
}

/** The line that says what the press is doing; empty once it is over. A drawn failure can be a status too, so it is named by class. */
const pressLine = (page: Page) => page.getByRole('region', { name: 'Send these prices' }).locator('.bn-sr[role="status"]')

/* TRY AGAIN REPEATS THE PRESS THAT FAILED. The apply fails once with a 5xx, so Try Again is drawn and its second apply writes the file.
   A failed Download File must then stop at the file; a failed Send must go on and send. */
for (const failed of [
  { press: 'Download File', sends: 0 },
  { press: 'Send 1 Price to TCGplayer', sends: 1 },
]) {
  test(`Try again after a failed ${failed.press} repeats that press`, async ({ page }) => {
    const wire = await open(page, { applyFailure: { status: 503, code: 'store_unavailable' }, applyFailures: 1 })
    const field = page.locator('.pricing-input').first()
    await field.click()
    await field.fill('')
    await field.type('17.50')
    await field.blur()
    await page.getByRole('button', { name: failed.press }).click()

    const card = page.getByRole('region', { name: 'Send these prices' })
    await card.getByRole('button', { name: 'Try again' }).click()
    await expect.poll(() => wire.filter((row) => row.path.endsWith('/apply')).length, { message: 'Try again wrote the file again' }).toBe(2)
    /* The press is over once its status line is empty again. */
    await expect(pressLine(page)).toHaveText('')
    expect(wire.filter((row) => row.path.endsWith('/send')), `sends after Try again on a failed ${failed.press}`).toHaveLength(failed.sends)
  })
}

/** `GET /pipeline/sends` as `do_sends` answers it with no listing receipt and no mark-down waiting on a check. It lists no mark-down,
 *  so one still running reads this way too. */
const SENDS_CLEAN = { sends: [], unconfirmed: { copies: 0, stamps: [] }, due: false, check_at: null, now: '2026-09-24T12:00:00+00:00' }

/* THE SEND GOT NO ANSWER, so TCGplayer may have taken the prices. `already_published` sent nothing on this press, but the prices are live. */
for (const lost of [
  { what: 'a lost connection', send: { status: 0, drop: true }, never: /Nothing was sent|did not change/i, unanswered: true },
  { what: 'an answer that cannot be read', send: { status: 200, badBody: true }, never: /Nothing was sent|did not change/i, unanswered: true },
  { what: 'a 500', send: { status: 500, code: 'server_error' }, never: /Nothing was sent|did not change/i, unanswered: true },
  { what: 'a refusal of prices already live', send: { status: 409, code: 'already_published' }, never: /did not change/i, unanswered: false },
]) {
  test(`the send's title is true after ${lost.what}`, async ({ page }) => {
    const wire = await open(page, { send: () => lost.send, sends: () => SENDS_CLEAN })
    await pressOnePrice(page)
    await expect.poll(() => wire.filter((row) => row.path.endsWith('/send')).length).toBe(1)
    const card = page.getByRole('region', { name: 'Send these prices' })
    await expect(pressLine(page)).toHaveText('')
    await expect(card.getByText('What the server said').or(card.getByRole('button', { name: 'Try again' })).first(), 'the failure is drawn').toBeVisible()
    await expect(card, `after ${lost.what}`).not.toContainText(lost.never)
    if (!lost.unanswered) {
      /* A PRICE TYPED SINCE IS NOT LIVE, so the title speaks of the read and not of the prices on screen. */
      await typePrice(page, '19.99')
      await expect(card, 'after a new price is typed, the title says how to send it').toContainText(/to send a new price/i)
      await expect(card, 'after a new price is typed, the title does not call the prices live').not.toContainText(/prices (are|went) live/i)
      return
    }
    await expect.soft(card, `after ${lost.what}, the card says TCGplayer may have the prices`).toContainText(/TCGplayer may/i)
    await expect(card, `after ${lost.what}, the card says to check what is live`).toContainText(/what is live/i)
  })
}

/** Press every control that would send these prices again, where one is drawn and on, and let each press finish. */
async function pressEveryResend(page: Page): Promise<void> {
  const card = page.getByRole('region', { name: 'Send these prices' })
  for (const control of [card.getByRole('button', { name: 'Try again' }), card.locator('.send-press')]) {
    if ((await control.count()) === 0 || !(await control.isEnabled())) continue
    await control.click()
    await expect(pressLine(page)).toHaveText('')
  }
}

/* NO SECOND SEND until the receipts were read again and show nothing running or unconfirmed. */
for (const receipts of [
  { what: 'cannot be read', answer: { refused: { status: 503, code: 'store_unavailable' } } },
  {
    what: 'show a send still running',
    answer: { ...SENDS_CLEAN, sends: [{ stamp: '20260924-115900', kind: 'send', state: 'sending', copies: 1, at: '2026-09-24T11:59:00+00:00' }] },
  },
  /* A HELD MARK-DOWN IS NO RECEIPT: it shows only as the moment the next check is due. */
  { what: 'show a mark-down waiting for its check', answer: { ...SENDS_CLEAN, check_at: '2026-09-24T12:17:00+00:00' } },
]) {
  test(`after a lost connection nothing sends again while the send receipts ${receipts.what}`, async ({ page }) => {
    let pressed = false
    const wire = await open(page, {
      send: () => {
        pressed = true
        return { status: 0, drop: true }
      },
      sends: () => (pressed ? receipts.answer : SENDS_CLEAN),
    })
    await pressOnePrice(page)
    await expect.poll(() => wire.filter((row) => row.path.endsWith('/send')).length).toBe(1)
    await expect(pressLine(page)).toHaveText('')
    await pressEveryResend(page)
    expect(wire.filter((row) => row.path.endsWith('/send')), `sends while the receipts ${receipts.what}`).toHaveLength(1)
  })
}

/* ---- A HELD SEND: what releases it, what does not, and what it says meanwhile ------------------------------------------- */

/** `GET /pipeline/sends` with `do_sends`'s word for this mark-down. */
const sendsSaying = (word: string | null) => ({ ...SENDS_CLEAN, markdowns: word === null ? {} : { [STAMP]: word } })

const sendCard = (page: Page) => page.getByRole('region', { name: 'Send these prices' })
const checkButton = (page: Page) => sendCard(page).getByRole('button', { name: 'Check What Is Live' })
/** A toast still standing. A dismissed one keeps its hidden box while a newer one stands (`kit/toast.tsx` `dismissToast`). */
const toastSaying = (page: Page, title: string | RegExp) => page.locator('.bn-toast:not([data-leaving])', { hasText: title })
/** Every toast that says a held send stays held. */
const STAYS_OFF = /stays off|has not confirmed these prices|could not check what is live/i
const count = (wire: Wire[], end: string) => wire.filter((row) => row.path.endsWith(end)).length
const twoFrames = (page: Page) => page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))))

/** The result the check writes for a held read it has settled, and the sentence it draws. */
const heldResult = (state: string) => ({ ...checked('11.60', '11.60'), state })
const HELD_SAYS = 'Zapdos ex - 202/165 did not change, still $11.60.'
/* A result with no `sent_at` names no time. */
const UNREAD_SAYS = 'Banchi could not read a price change. Check its prices on TCGplayer.'

/* THE HOLD ENDS on a check that answered and a status read that settles this mark-down. A read found live was sent, so Send
   stays off; one found not live goes again. */
for (const settled of [
  { word: 'live', said: 'The prices in that send are live', unread: false },
  { word: 'not_live', said: 'These prices did not go live', unread: false },
  /* THE CHECK COULD NOT READ WHAT WAS SENT, so it proved nothing about these prices. */
  { word: 'not_live', said: 'Banchi could not tell if these prices went live', unread: true },
]) {
  test(`a held send is released when the check finds the mark-down ${settled.word}${settled.unread ? ' and cannot read what was sent' : ''}`, async ({ page }) => {
    let word = 'unknown'
    let sends = 0
    let pressed = false
    let publishedAt: string | undefined
    const wire = await open(page, {
      /* THE LIST OF READS HOLDS THE SEND TOO, as the server's does, until the check settles it. The `live` row leaves it out: a
         read listed as published starts a new read at the next price, which the reload case below covers. */
      pushed: () =>
        pressed && settled.word === 'not_live'
          ? { upload_id: 'u-1', published_at: null, unknown: { stage: 'publish', at: WENT, resolved: word === 'unknown' ? undefined : word } }
          : null,
      send: () => {
        pressed = true
        sends += 1
        return sends === 1 ? { status: 0, drop: true } : { status: 200 }
      },
      publishedAt: () => publishedAt,
      sends: () => {
        if (!pressed) return SENDS_CLEAN
        const result = settled.unread ? { ...heldResult(word), unchanged: [], unread: true } : heldResult(word)
        return { ...sendsSaying(word), markdown_outcomes: word === 'unknown' ? [] : [result] }
      },
      liveCheck: () => ({ status: 200 }),
    })
    await pressOnePrice(page)
    const send = sendCard(page).locator('.send-press')
    await checkButton(page).click()
    await expect(toastSaying(page, 'TCGplayer has not confirmed these prices yet.'), 'the first check says the send stays held').toBeVisible()
    await expect(send, 'while the mark-down is unconfirmed').toBeDisabled()

    word = settled.word
    if (settled.word === 'live') publishedAt = '2026-09-24T12:00:05+00:00'
    await checkButton(page).click()
    await expect(toastSaying(page, settled.said), `the release says the mark-down is ${settled.word}`).toBeVisible()
    await expect(toastSaying(page, STAYS_OFF), 'no toast still says the send stays off').toHaveCount(0)
    await expect(checkButton(page), 'the hold line is gone').toHaveCount(0)
    const result = settled.unread ? sendCard(page).getByText(UNREAD_SAYS) : sendCard(page).getByText(HELD_SAYS)
    await expect(result, 'the check\u2019s result is in view').toBeInViewport()
    if (settled.word === 'live') {
      await expect(toastSaying(page, settled.said), 'the live toast promises no later check').not.toContainText(/checks TCGplayer|after the wait/)
      await expect(sendCard(page).locator('.pricing-bar-says'), 'the read view says the held prices went').toHaveText('The prices in that send are live')
      await expect(send, 'what went is not offered again').toBeDisabled()
      /* No pointer: the release toast can lie over the row. */
      const field = page.locator('.pricing-input').first()
      await field.fill('19.99')
      await field.blur()
      await expect(field).toHaveValue('19.99')
      await expect(send, 'a price typed since leaves Send off: this read was sent').toBeDisabled()
      expect(count(wire, '/send'), 'one send for a read found live').toBe(1)
      return
    }
    await expect(send, 'Send is on again after the release').toBeEnabled()
    await send.click()
    await expect.poll(() => count(wire, '/send'), { message: 'Send sends again after the release' }).toBe(2)
  })
}

/* A HOLD WITH NO PRICE OF ITS OWN ENDS AS A READ THAT WAS SENT: the screen does not know what went, so it offers nothing
   of this read and counts what the read says it sent. A press refused `send_held` reaches one. A reload over a send nobody
   confirmed reaches none: the read is closed. */
for (const route of [
  { what: 'a press refused as held', reload: false },
  { what: 'a lost answer and a reload', reload: true },
]) {
  test(`a held send with no price of its own ${route.reload ? 'offers no second press' : 'ends as sent'}, after ${route.what}`, async ({ page }) => {
    let sends = 0
    let word = 'unknown'
    let publishedAt: string | undefined
    const wire = await open(page, {
      send: () => {
        sends += 1
        return route.reload ? { status: 0, drop: true } : { status: 409, code: 'send_held' }
      },
      unconfirmed: () => route.reload && sends > 0 && publishedAt === undefined,
      publishedAt: () => publishedAt,
      sent: () => (publishedAt === undefined ? undefined : ['8608859']),
      sends: () => (sends > 0 ? sendsSaying(word) : SENDS_CLEAN),
      liveCheck: () => ({ status: 200 }),
    })
    await pressOnePrice(page)
    if (route.reload) {
      /* AFTER A RELOAD THE STATUS CLOSES THE HELD READ, so no second press is offered and nothing more is asked. */
      await expect(checkButton(page), 'the first send is held').toBeVisible()
      await page.reload()
      await page.locator('.pricing-row').first().waitFor()
      await typePrice(page, '19.99')
      await expect(sendCard(page).locator('.pricing-bar-says')).toContainText('TCGplayer did not confirm these prices.')
      await expect(sendCard(page).locator('.send-press'), 'Send is off on a held read').toBeDisabled()
      await expect(page.getByRole('button', { name: 'Download File' }), 'and so is Download File').toBeDisabled()
      expect(count(wire, '/send'), 'nothing more is sent').toBe(1)
      return
    }
    await expect.poll(() => count(wire, '/send')).toBe(1)
    await expect(checkButton(page), 'the send is held').toBeVisible()
    const line = sendCard(page).locator('.pricing-send-trouble')
    await expect(line, 'these prices wait on the earlier send').toContainText('These prices wait on a send TCGplayer has not confirmed, so nothing was sent.')
    await expect(line, 'these prices did not go').not.toContainText(/TCGplayer may have taken these prices/i)

    word = 'live'
    publishedAt = '2026-09-24T12:00:05+00:00'
    await checkButton(page).click()
    await expect(checkButton(page), 'the hold ends').toHaveCount(0)
    await expect(sendCard(page).locator('.pricing-bar-says'), 'the read says what it sent, and calls no price on screen live').toHaveText('Sent 1 price to TCGplayer')
    const send = sendCard(page).locator('.send-press')
    await expect(send, 'Send is off once the read is sent').toBeDisabled()
    /* No pointer: the release toast can lie over the row. A price no press carried is not offered either. */
    const field = page.locator('.pricing-input').first()
    await field.fill('18.50')
    await field.blur()
    await expect(field).toHaveValue('18.50')
    await expect(send, 'Send stays off whatever the field says').toBeDisabled()
    await expect(sendCard(page).locator('.pricing-bar-says')).toHaveText('Sent 1 price to TCGplayer')
  })
}

/* THE SAME HELD READ OPENED AFRESH. No press is left on the page, so the check that is due runs by itself; the case holds it
   until the held read is drawn. */
for (const found of [
  { word: 'not_live', says: '1 new price ready', sends: 'on' },
  { word: 'live', says: 'These prices are live. Your next price starts a new read.', sends: 'off' },
]) {
  test(`after a reload, a check that finds the held read ${found.word} ${found.sends === 'on' ? 'opens it again' : 'reads it as sent'}`, async ({ page }) => {
    let word = 'unknown'
    const check = gate()
    await open(page, {
      answers: RIDES,
      pushed: () => ({
        upload_id: 'u-1',
        published_at: word === 'live' ? WENT : null,
        unknown: { stage: 'publish', at: WENT, resolved: word === 'unknown' ? undefined : word },
      }),
      sends: () => ({ ...sendsSaying(word), due: word === 'unknown', markdown_outcomes: word === 'unknown' ? [] : [heldResult(word)] }),
      liveCheck: async () => {
        await check.wait
        word = found.word
        return { status: 200 }
      },
    })
    const says = sendCard(page).locator('.pricing-bar-says')
    const send = sendCard(page).locator('.send-press')
    await expect(says, 'the read is held before the check answers').toContainText('TCGplayer did not confirm these prices.')
    await expect(send).toBeDisabled()
    check.end()
    await expect(says).toHaveText(found.says)
    await expect(sendCard(page).getByText(HELD_SAYS), 'the check\u2019s result is in view').toBeInViewport()
    if (found.sends === 'on') await expect(send, 'Send is on again').toBeEnabled()
    else await expect(send, 'what went is not offered again').toBeDisabled()
  })
}

test('a send another page started says it is being sent, and is followed to its end', async ({ page }) => {
  let word = 'sending'
  await open(page, {
    answers: RIDES,
    pushed: () => (word === 'live' ? { upload_id: 'u-1', rows: 1, accepted: 1, published_at: WENT } : null),
    sends: () => sendsSaying(word),
  })
  const says = sendCard(page).locator('.pricing-bar-says')
  await expect(says).toHaveText('These prices are being sent to TCGplayer.')
  await expect(sendCard(page).locator('.send-press')).toBeDisabled()
  word = 'live'
  /* The status is read again every few seconds while a send runs. */
  await expect(says, 'the page follows the send it did not start').toContainText('These prices went live at', { timeout: 15_000 })
})

/* A ROW THE FILE LEFT OUT (under the floor) DOES NOT GO ON THIS READ: a read is sent once, so a new price for it starts
   the next read. Both prices are stored from an earlier visit, so both still ride after the send's re-read. */
test('a row left out of the file beside a sent one is not offered again on that read', async ({ page }) => {
  let sends = 0
  const wire = await open(page, {
    skus: [live(), live({ sku: '8608464', name: 'Dunsparce', asking: '5.0000' })],
    answers: { '8608859': { value: '25.00' }, '8608464': { value: '6.00' } },
    filed: ['8608859'],
    send: () => {
      sends += 1
      return { status: 200 }
    },
    /* The sent read's table names what went. The next read's table names nothing. */
    sent: () => (sends > 0 && page.url().includes(STAMP) ? ['8608859'] : undefined),
  })
  await stubRead(page, READ_DONE)
  const says = sendCard(page).locator('.pricing-bar-says')
  const send = sendCard(page).locator('.send-press')
  await page.getByRole('button', { name: 'Send 2 Prices to TCGplayer' }).click()
  await expect.poll(() => count(wire, '/send')).toBe(1)
  await expect(pressLine(page)).toHaveText('')
  await expect(says, 'the line counts the price that went').toHaveText('Sent 1 price to TCGplayer')
  await expect(send, 'the left-out price is not offered again as it stands').toBeDisabled()

  const leftOut = page.locator('.pricing-row', { hasText: 'Dunsparce' }).locator('.pricing-input')
  await leftOut.fill('7.00')
  await leftOut.blur()
  await expect(page, 'a new price for the left-out row starts a new read').toHaveURL(new RegExp(NEW_STAMP))
  expect(count(wire, '/send'), 'the sent read is not sent again').toBe(1)
  expect(count(wire, '/apply'), 'no second file is written on the sent read').toBe(1)
})

/* A READ THE TABLE ANSWERS AS SENT, OPENED FRESH: this visit made no press, so only the table says it went. Both stored
   answers are above the asking price, so both would ride on a read that was not sent. */
test('a read that was sent, opened fresh, says how many went and keeps Send off', async ({ page }) => {
  await open(page, {
    skus: [live(), live({ sku: '8608464', name: 'Dunsparce', asking: '5.0000' })],
    answers: { '8608859': { value: '25.00' }, '8608464': { value: '6.00' } },
    sent: () => ['8608859', '8608464'],
  })
  const says = sendCard(page).locator('.pricing-bar-says')
  const send = sendCard(page).locator('.send-press')
  await expect(send, 'Send is off on a read that was sent').toBeDisabled()
  await expect.soft(send, 'a press with nothing to send counts no price').toHaveText('Send to TCGplayer')
  await expect(says, 'the line says how many were sent').toHaveText('Sent 2 prices to TCGplayer')
  await expect(sendCard(page), 'the card says how to change a price').toContainText('To change a price now, press Read Again.')

  const field = page.locator('.pricing-input').first()
  await typePrice(page, '19.99')
  await expect(field).toHaveValue('19.99')
  await expect(send, 'a price typed since leaves Send off').toBeDisabled()
  await expect(says).toHaveText('Sent 2 prices to TCGplayer')
})

/* WHAT DOES NOT END THE HOLD. In the last two rows the status says `live`, so only the failed check or the unread status holds it. */
for (const held of [
  { what: 'the mark-down is unconfirmed', word: 'unknown', check: 200, unread: false, said: 'TCGplayer has not confirmed these prices yet.' },
  { what: 'the mark-down is still sending', word: 'sending', check: 200, unread: false, said: 'TCGplayer has not confirmed these prices yet.' },
  { what: 'the status has no word for the mark-down', word: null, check: 200, unread: false, said: 'TCGplayer has not confirmed these prices yet.' },
  { what: 'the check fails', word: 'live', check: 502, unread: false, said: 'Banchi could not check what is live at TCGplayer.' },
  { what: 'the status cannot be read after the check', word: 'live', check: 200, unread: true, said: 'Could not read your last sends, so Send stays off.' },
]) {
  test(`a held send stays held while ${held.what}`, async ({ page }) => {
    let pressed = false
    let checked = false
    const wire = await open(page, {
      send: () => {
        pressed = true
        return { status: 0, drop: true }
      },
      sends: () => {
        if (held.unread && checked) return { refused: { status: 503, code: 'store_unavailable' } }
        return pressed ? sendsSaying(held.word) : SENDS_CLEAN
      },
      liveCheck: () => {
        checked = true
        return { status: held.check, code: 'tcg_unreachable' }
      },
    })
    await pressOnePrice(page)
    await expect(checkButton(page), 'the send is held before any check').toBeVisible()
    await checkButton(page).click()
    const said = toastSaying(page, held.said)
    const notLive = toastSaying(page, 'These prices did not go live')
    await expect(said.or(notLive).first(), 'the check is answered').toBeVisible()
    /* COUNTED ONCE: that toast leaves by itself, so a waiting assertion would outlast it. */
    expect(await notLive.count(), `no toast says the prices did not go live while ${held.what}`).toBe(0)
    await expect(said, 'the check says why Send stays off').toBeVisible()

    /* A SECOND CHECK REPLACES THE TOAST: the first one is marked, so the wait is for the new one. */
    await said.evaluate((node) => node.setAttribute('data-first', 'true'))
    await checkButton(page).click()
    await expect(page.locator('.bn-toast:not([data-first])', { hasText: held.said }), 'the second check is answered').toBeVisible()
    await expect(toastSaying(page, STAYS_OFF), 'one toast says Send stays off, not one for each check').toHaveCount(1)
    await expect(sendCard(page).locator('.send-press'), `Send while ${held.what}`).toBeDisabled()
    await expect(checkButton(page), 'the hold still offers its check').toBeVisible()
    expect(count(wire, '/send'), 'nothing sent again').toBe(1)

    await page.evaluate(() => (window.location.hash = '#/pricing'))
    await expect(toastSaying(page, STAYS_OFF), 'leaving the read takes the toast with it').toHaveCount(0)
  })
}

test('a check that answers after the read is left says nothing', async ({ page }) => {
  let answer: () => void = () => {}
  const gate = new Promise<void>((resolve) => (answer = resolve))
  let pressed = false
  const wire = await open(page, {
    send: () => {
      pressed = true
      return { status: 409, code: 'send_unknown' }
    },
    sends: () => (pressed ? sendsSaying('unknown') : SENDS_CLEAN),
    liveCheck: async () => {
      await gate
      return { status: 200 }
    },
  })
  await pressOnePrice(page)
  await checkButton(page).click()
  await expect.poll(() => count(wire, '/live-check')).toBe(1)
  const line = sendCard(page).locator('.pricing-send-trouble')
  await expect(line, 'while the check runs').toContainText('Do not send them again.')
  await expect(line, 'while the check runs, no later check is promised').not.toContainText(/Banchi checks/i)

  /* The list the person lands on reads the status once itself. That read ends before the check is answered. */
  const landed = page.waitForResponse(/\/pipeline\/sends$/)
  await page.evaluate(() => (window.location.hash = '#/pricing'))
  await (await landed).finished()
  await expect(sendCard(page).locator('.pricing-send-trouble')).toHaveCount(0)
  const checked = page.waitForResponse(/\/pipeline\/live-check$/)
  const after = page.waitForResponse(/\/pipeline\/sends$/)
  answer()
  await checked
  await (await after).finished()
  /* TWO FRAMES: the toast would be raised in the task that follows that read's answer. */
  await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))))
  await expect(toastSaying(page, STAYS_OFF), 'no toast for a hold no longer drawn').toHaveCount(0)
})

test('an unconfirmed send offers Check What Is Live, and says when the automatic check failed', async ({ page }) => {
  let pressed = false
  const wire = await open(page, {
    send: () => {
      pressed = true
      return { status: 409, code: 'send_unknown' }
    },
    /* DUE at once, so the read after the press runs the automatic check. */
    sends: () => (pressed ? { ...sendsSaying('unknown'), due: true } : SENDS_CLEAN),
    liveCheck: () => ({ status: 502, code: 'tcg_unreachable' }),
  })
  await pressOnePrice(page)
  await expect.poll(() => count(wire, '/live-check'), { message: 'the due check ran by itself' }).toBe(1)
  await expect(checkButton(page)).toBeVisible()
  await expect(sendCard(page).getByRole('button', { name: 'Try again' }), 'no press repeats an unconfirmed send').toHaveCount(0)
  await expect(sendCard(page).locator('.pricing-send-trouble')).toContainText('Banchi could not check. Do not send them again.')
})

/* NO CHECK IS PROMISED THAT WILL NOT RUN: one is due, scheduled, or not coming. A due check that already failed waits for the next
   visit, so the failed one is run by the list, before the press. */
for (const next of [
  { what: 'one is scheduled', status: { check_at: '2026-09-24T12:17:00+00:00' }, failedBefore: false, promised: true },
  { what: 'none is scheduled', status: { check_at: null }, failedBefore: false, promised: false },
  { what: 'the due check already failed', status: { due: true }, failedBefore: true, promised: false },
]) {
  test(`an unconfirmed send promises a later check only where ${next.what}`, async ({ page }) => {
    let pressed = false
    const wire = await open(page, {
      send: () => {
        pressed = true
        return { status: 409, code: 'send_unknown' }
      },
      sends: () => (pressed ? { ...sendsSaying('unknown'), ...next.status } : next.failedBefore ? { ...SENDS_CLEAN, ...next.status } : SENDS_CLEAN),
      liveCheck: () => ({ status: 502, code: 'tcg_unreachable' }),
      ...(next.failedBefore ? { route: '/#/pricing' } : {}),
    })
    if (next.failedBefore) {
      await expect.poll(() => count(wire, '/live-check'), { message: 'the list ran the due check' }).toBe(1)
      await page.evaluate((route) => (window.location.hash = route), `#/pricing?markdown=${STAMP}`)
    }
    await pressOnePrice(page)
    await expect(checkButton(page), 'the send is held').toBeVisible()
    const line = sendCard(page).locator('.pricing-send-trouble')
    await expect(line).toContainText('Do not send them again.')
    if (next.promised) await expect(line, 'a scheduled check is promised').toContainText('Banchi checks after the wait.')
    else await expect(line, 'no check is promised where none will run').not.toContainText(/Banchi checks/i)
    expect(count(wire, '/live-check'), 'no check ran after the press').toBe(next.failedBefore ? 1 : 0)
  })
}

/* TWO READS. The markdown routes stubbed by `open` answer any stamp, so a second read is the same list under another stamp. */
const OTHER = '20260907-000002'
/* A STORED ANSWER ABOVE THE 20.00 ASKING PRICE RIDES WITH NOTHING TYPED, so it is still the price to send after a send clears the typed marks. */
const RIDES = { '8608859': { value: '25.00' } }

/** Go to a read and wait for its own table, since both reads draw the same rows. */
async function goToRead(page: Page, stamp: string): Promise<void> {
  const table = page.waitForResponse((res) => res.url().endsWith(`/pipeline/markdowns/${stamp}/table`))
  await page.evaluate((hash) => (window.location.hash = hash), `#/pricing?markdown=${stamp}`)
  await (await table).finished()
}

/** A wait the case ends by hand. */
function gate(): { wait: Promise<void>; end: () => void } {
  let end: () => void = () => {}
  const wait = new Promise<void>((resolve) => (end = resolve))
  return { wait, end }
}

/** Go to a read and wait until its load has drawn: the load asks three things, and lays them together. */
async function goToLoadedRead(page: Page, stamp: string): Promise<void> {
  const answered = [/\/pipeline\/pricing$/, /(?<!pipeline)\/pricing$/].map((url) => page.waitForResponse(url))
  await goToRead(page, stamp)
  for (const response of await Promise.all(answered)) await response.finished()
  await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))))
}

/** Answer the held apply, and wait until its press is over: Download File is on again. */
async function answerApply(page: Page, held: { end: () => void }): Promise<void> {
  const answered = page.waitForResponse(/\/apply$/)
  held.end()
  await (await answered).finished()
  await expect(page.getByRole('button', { name: 'Download File' }), 'the press is over').toBeEnabled()
}

/* A FAILED DOWNLOAD BELONGS TO ITS READ: its Try Again downloads that read, so another read draws neither. */
test('a download that fails after another read is opened draws nothing there, and its Try Again stays with its read', async ({ page }) => {
  const held = [gate(), gate()]
  const wire = await open(page, {
    answers: RIDES,
    applyWait: (apply) => held[apply - 1]?.wait,
    applyFailure: { status: 503, code: 'store_unavailable' },
    applyFailures: 2,
  })
  const download = page.getByRole('button', { name: 'Download File' })
  const notice = sendCard(page).locator('.pricing-send-trouble')
  const tryAgain = sendCard(page).getByRole('button', { name: 'Try again' })

  await download.click()
  await expect.poll(() => count(wire, '/apply')).toBe(1)
  await goToLoadedRead(page, OTHER)
  await answerApply(page, held[0]!)
  await expect(notice, 'the other read draws no notice of the first one').toHaveCount(0)
  await expect(tryAgain, 'and no Try Again').toHaveCount(0)

  await goToLoadedRead(page, STAMP)
  await download.click()
  await expect.poll(() => count(wire, '/apply')).toBe(2)
  await goToLoadedRead(page, OTHER)
  await goToLoadedRead(page, STAMP)
  await answerApply(page, held[1]!)
  await expect(notice, 'the read the press was made on draws its failure').toContainText('Banchi did not confirm the file.')
  await tryAgain.click()
  await expect.poll(() => count(wire, '/apply')).toBe(3)
  expect(wire.filter((row) => row.path.endsWith('/apply')).map((row) => row.path), 'every file is the first read').toEqual(Array(3).fill(APPLY_PATH))
  expect(count(wire, '/send'), 'nothing is sent').toBe(0)
})

test('a failed download still stands with its Try Again after another read was opened and left', async ({ page }) => {
  /* The first file of each read fails; each Try Again writes it. */
  const wire = await open(page, { answers: RIDES, applyFailure: { status: 503, code: 'store_unavailable' }, applyFailures: 2 })
  const notice = sendCard(page).locator('.pricing-send-trouble')
  const download = page.getByRole('button', { name: 'Download File' })
  const tryAgain = sendCard(page).getByRole('button', { name: 'Try again' })
  const applied = () => wire.filter((row) => row.path.endsWith('/apply')).map((row) => row.path)
  await download.click()
  await expect(notice, 'the failure is drawn').toContainText('Banchi did not confirm the file.')

  await goToLoadedRead(page, OTHER)
  await expect(notice, 'the other read draws no notice of the first one').toHaveCount(0)
  await download.click()
  await expect(notice, 'the second read draws its own failure').toContainText('Banchi did not confirm the file.')

  await goToLoadedRead(page, STAMP)
  await expect(notice, 'back on the first read the failure still stands').toContainText('Banchi did not confirm the file.')
  await tryAgain.click()
  await expect.poll(() => applied().length).toBe(3)
  expect(applied()[2], 'Try Again on the first read downloads the first read').toBe(APPLY_PATH)
  await expect(download, 'that press is over').toBeEnabled()

  await goToLoadedRead(page, OTHER)
  await expect(notice, 'the second read still draws its failure').toContainText('Banchi did not confirm the file.')
  await tryAgain.click()
  await expect.poll(() => applied().length).toBe(4)
  expect(applied()[3], 'Try Again on the second read downloads the second read').toBe(`/pipeline/markdowns/${OTHER}/apply`)
  expect(count(wire, '/send'), 'nothing is sent').toBe(0)
})

/* A WRITE ANSWERED AFTER ANOTHER READ WAS OPENED belongs to the read it was pressed on: it is said there, and nowhere else. */
for (const late of [
  { what: 'answers not written', written: false },
  { what: 'wrote its file', written: true },
]) {
  test(`a Download File that ${late.what} after another read is opened shows on its own read only`, async ({ page }) => {
    const held = gate()
    const wire = await open(page, {
      answers: RIDES,
      applyWait: () => held.wait,
      ...(late.written ? {} : { apply: () => ({ ok: false, exit_code: 1, wrote: false, console: 'no file', stamp: STAMP, revision: 'rev-1' }) }),
    })
    const notice = sendCard(page).locator('.pricing-send-trouble')
    const file = sendCard(page).getByRole('link', { name: 'import.csv' })
    await page.getByRole('button', { name: 'Download File' }).click()
    await expect.poll(() => count(wire, '/apply')).toBe(1)
    await goToLoadedRead(page, OTHER)
    await answerApply(page, held)
    /* TWO FRAMES: a notice, a link or a toast drawn from that answer is on screen by now. */
    await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))))
    await expect(notice, 'the other read draws no notice of the first one').toHaveCount(0)
    await expect(file, 'the other read offers no file').toHaveCount(0)
    await expect(toastSaying(page, 'The file is written'), 'no toast over the other read speaks of a file').toHaveCount(0)

    await goToLoadedRead(page, STAMP)
    if (late.written) await expect(file, 'back on the first read its file is offered').toBeVisible()
    else await expect(notice, 'back on the first read its notice stands').toContainText('These prices could not be written')
    expect(count(wire, '/send'), 'nothing is sent').toBe(0)
  })
}

/* A HELD SEND CLOSES THE READ: its file is the record of what went, so no press writes over it, and nothing on screen says nothing was sent. */
test('Download File is off under a held send, and nothing says nothing was sent', async ({ page }) => {
  let pressed = false
  let word = 'unknown'
  const wire = await open(page, {
    send: () => {
      pressed = true
      return { status: 0, drop: true }
    },
    sends: () => (pressed ? sendsSaying(word) : SENDS_CLEAN),
    liveCheck: () => ({ status: 200 }),
  })
  await pressOnePrice(page)
  await expect(checkButton(page), 'the send is held').toBeVisible()
  const download = page.getByRole('button', { name: 'Download File' })
  await expect(download, 'Download File under a held send').toBeDisabled()
  await expect(page.locator('body'), 'nothing says nothing was sent').not.toContainText(/nothing was sent/i)
  expect(count(wire, '/apply'), 'the file is not written again').toBe(1)

  word = 'not_live'
  await checkButton(page).click()
  await expect(download, 'Download File comes back once the check finds nothing went live').toBeEnabled()
})

/* BETWEEN A READ CHANGE AND THE LANDING OF ITS TABLE the other read's rows stand under the new stamp, so no press is on until it lands. */
test('no press is on while the table of the read just opened has not landed', async ({ page }) => {
  /* Dunsparce is under the floor and nobody answered it, so Mark down and the floor press each have a row. */
  const skus = [live(), live({ sku: '8608464', name: 'Dunsparce', market: '0.20' })]
  const wire = await open(page, { skus, answers: RIDES, applyFailure: { status: 503, code: 'store_unavailable' }, applyFailures: 1 })
  const download = page.getByRole('button', { name: 'Download File' })
  const send = sendCard(page).locator('.send-press')
  const tryAgain = sendCard(page).getByRole('button', { name: 'Try again' })
  const markDown = page.getByRole('button', { name: /^Mark down \d+$/ })
  const cheap = page.getByRole('textbox', { name: 'Price for Dunsparce' })
  const sheet = page.getByRole('dialog', { name: 'What to mark down' })
  const bulk = sheet.locator('.pricing-sheet-presets button')
  const change = page.getByRole('button', { name: 'Change', exact: true })
  await download.click()
  await expect(tryAgain, 'precondition: the first read holds a failed download').toBeVisible()
  await goToLoadedRead(page, OTHER)

  const held = gate()
  let asked = false
  await page.route(new RegExp(`/pipeline/markdowns/${STAMP}/table$`), async (route) => {
    asked = true
    await held.wait
    await route.fallback()
  })
  await page.evaluate((hash) => (window.location.hash = hash), `#/pricing?markdown=${STAMP}`)
  await expect.poll(() => asked, { message: 'the table of the first read is asked for' }).toBe(true)
  await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))))
  const on = (name: string | RegExp) => sendCard(page).getByRole('button', { name, disabled: false })
  await expect.soft(page.getByRole('button', { name: 'Download File', disabled: false }), 'Download File is held').toHaveCount(0)
  await expect.soft(on(/^Send /), 'Send is held').toHaveCount(0)
  await expect.soft(on('Try again'), 'Try again is held').toHaveCount(0)
  /* The other read's rows are on screen: a bulk press would write their prices. */
  await expect.soft(markDown, 'Mark down is held').toBeDisabled()
  await change.click()
  await expect(bulk.filter({ hasText: 'at the floor' }), 'precondition: the sheet has its floor press').toHaveCount(1)
  for (const press of await bulk.all()) await expect.soft(press, `${await press.innerText()} is held`).toBeDisabled()
  for (const press of await bulk.all()) await press.click({ force: true })
  await sheet.getByRole('button', { name: 'Close' }).click()
  await markDown.click({ force: true })
  await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))))
  await expect.soft(cheap, 'no held press wrote a price').toHaveValue('')
  expect.soft(wire.filter((row) => row.method === 'PUT'), 'and none saved one').toHaveLength(0)

  held.end()
  await expect(download, 'control: once the table lands, the presses are on').toBeEnabled()
  await expect(send).toBeEnabled()
  await expect(tryAgain).toBeEnabled()
  await change.click()
  for (const press of await bulk.all()) await expect(press, 'control: each sheet press is on again').toBeEnabled()
  await sheet.getByRole('button', { name: 'Close' }).click()
  await markDown.click()
  await expect(cheap, "control: Mark down writes once the table is the read's own").toHaveValue('18.00')
})

test('Reload on a read drops the failed press and file link of that read, and keeps those of the other', async ({ page }) => {
  /* Each read writes its file once, then fails: both reads hold a file link and a failed press. */
  await open(page, { answers: RIDES, applyFailure: { status: 503, code: 'store_unavailable' }, applyFailuresFrom: 3 })
  const notice = sendCard(page).locator('.pricing-send-trouble')
  const file = sendCard(page).getByRole('link', { name: 'import.csv' })
  const download = page.getByRole('button', { name: 'Download File' })
  const both = async (when: string) => {
    await expect(notice, `${when}: the failed press stands`).toContainText('Banchi did not confirm the file.')
    await expect(file, `${when}: the file is offered`).toBeVisible()
  }
  await download.click()
  await expect(file, 'the first read writes its file').toBeVisible()
  await goToLoadedRead(page, OTHER)
  await download.click()
  await expect(file, 'the second read writes its file').toBeVisible()
  await download.click()
  await both('on the second read')
  await goToLoadedRead(page, STAMP)
  await download.click()
  await both('on the first read')

  const table = page.waitForResponse((res) => res.url().endsWith(`/pipeline/markdowns/${STAMP}/table`))
  await page.getByRole('button', { name: 'Reload' }).click()
  await (await table).finished()
  await expect(notice, 'Reload drops the notice').toHaveCount(0)
  await expect(file, 'Reload drops the file link').toHaveCount(0)

  await goToLoadedRead(page, OTHER)
  await both('after that Reload, on the second read')
})

/* THE TABLE SAYS THE READ WAS SENT, so there is nothing left for a failed press to repeat. */
test('a failed Send on a read whose table then answers sent offers no Try Again', async ({ page }) => {
  let pressed = false
  await open(page, {
    answers: RIDES,
    send: () => {
      pressed = true
      return { status: 502, code: 'live_check_failed' }
    },
    sent: () => (pressed ? ['8608859'] : undefined),
  })
  const tryAgain = sendCard(page).getByRole('button', { name: 'Try again' })
  await sendCard(page).locator('.send-press').click()
  await expect(tryAgain, 'the failed send offers Try Again').toBeVisible()

  await goToLoadedRead(page, OTHER)
  await goToLoadedRead(page, STAMP)
  await expect(sendCard(page).locator('.pricing-bar-says'), 'the table answers that the read was sent').toHaveText('Sent 1 price to TCGplayer')
  await expect(tryAgain, 'a sent read offers no Try Again').toHaveCount(0)
})

/* A PRICE ONLY TYPED LOSES ITS MARK ON A READ CHANGE, so there is no price for a Try Again to carry. */
test('a failed press with no price left to carry is still said, and offers no Try Again', async ({ page }) => {
  await open(page, { applyFailure: { status: 503, code: 'store_unavailable' } })
  const notice = sendCard(page).locator('.pricing-send-trouble')
  const tryAgain = sendCard(page).getByRole('button', { name: 'Try again' })
  await typePrice(page, '17.50')
  await page.getByRole('button', { name: 'Download File' }).click()
  await expect(tryAgain, 'with its price typed, the failure offers Try Again').toBeVisible()

  await goToLoadedRead(page, OTHER)
  await goToLoadedRead(page, STAMP)
  await expect(notice, 'back on the read the failure is still said').toContainText('Banchi did not confirm the file.')
  await expect(sendCard(page).locator('.send-press'), 'no price is left to send').toBeDisabled()
  await expect(tryAgain, 'so there is no Try Again').toHaveCount(0)
})

/* A SEND ANSWERED AFTER ANOTHER READ WAS OPENED reads what is on screen then, and leaves the typed marks of that read. The stored
   price is below the asking price, so it is offered only while it is marked as typed. */
test('a Send answered after another read is opened keeps the table and typed marks of that read', async ({ page }) => {
  const held = gate()
  const wire = await open(page, { answers: { '8608859': { value: '17.50' } }, sendWait: () => held.wait })
  const send = sendCard(page).locator('.send-press')
  await pressOnePrice(page)
  await expect.poll(() => count(wire, '/send')).toBe(1)
  await goToLoadedRead(page, OTHER)
  await typePrice(page, '17.50')
  await expect(send, 'the price is typed on the second read').toHaveText('Send 1 Price to TCGplayer')

  const before = wire.length
  const tables = () => wire.slice(before).filter((row) => row.path.endsWith('/table')).map((row) => row.path)
  const reread = page.waitForResponse(/\/table$/)
  held.end()
  await expect(toastSaying(page, '1 price is live'), 'the send is answered').toBeVisible()
  await expect.soft(toastSaying(page, '1 price is live'), 'over another read, the send is named by its time').toContainText(/\d{1,2}:\d{2}/)
  await (await reread).finished()
  /* TWO FRAMES: the table read again is drawn by now. */
  await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))))
  await expect(send, 'the typed price on this read is still marked').toHaveText('Send 1 Price to TCGplayer')
  await expect(send, 'and the press is over').toBeEnabled()
  expect(tables(), 'the table read again is the one on screen').toEqual([`/pipeline/markdowns/${OTHER}/table`])
})

/* A PRESS WAITS FOR A SAVE. A wait that ends on another read sends nothing there. */
test('a Send waiting for a save is dropped when another read is opened', async ({ page }) => {
  const save = gate()
  const wire = await open(page, { answers: RIDES, saveWait: () => save.wait })
  await typePrice(page, '26.00')
  await expect.poll(() => wire.filter((row) => row.method === 'PUT').length, { message: 'the save is in the wire' }).toBe(1)
  await sendCard(page).locator('.send-press').click()
  await goToLoadedRead(page, OTHER)
  await expect(page.getByRole('button', { name: 'Download File' }), 'no press waits on the other read').toBeEnabled()

  const saved = page.waitForResponse((res) => res.request().method() === 'PUT')
  save.end()
  await (await saved).finished()
  await expect(page.getByRole('button', { name: 'Download File' })).toBeEnabled()
  await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))))
  expect(count(wire, '/apply'), 'no file is written').toBe(0)
  expect(count(wire, '/send'), 'nothing is sent').toBe(0)
})

/* A HELD SEND IS KEPT BY ITS READ: a send held on a second read leaves the first one held. */
test('two held sends on two reads both keep Send off', async ({ page }) => {
  let presses = 0
  const wire = await open(page, {
    answers: RIDES,
    send: () => {
      presses += 1
      return { status: 0, drop: true }
    },
    /* The status has a word for a read only once a press was made on it. */
    sends: () => (presses > 0 ? { ...SENDS_CLEAN, markdowns: { [STAMP]: 'unknown', ...(presses > 1 ? { [OTHER]: 'unknown' } : {}) } } : SENDS_CLEAN),
  })
  const send = sendCard(page).locator('.send-press')
  const heldHere = async (read: string) => {
    await expect(send, `the price is still offered on ${read}`).toHaveText('Send 1 Price to TCGplayer')
    await expect(send, `Send stays off on ${read}`).toBeDisabled()
    await expect(checkButton(page), `${read} is still held`).toBeVisible()
  }
  await send.click()
  await expect(checkButton(page), 'the first read is held').toBeVisible()
  await goToRead(page, OTHER)
  await expect(checkButton(page), 'the second read is not held before its own press').toHaveCount(0)
  await send.click()
  await expect(checkButton(page), 'the second read is held').toBeVisible()
  await goToRead(page, STAMP)
  await heldHere('the first read')
  await goToRead(page, OTHER)
  await heldHere('the second read')
  expect(count(wire, '/send'), 'one send for each read').toBe(2)
})

/* A HOLD THAT SETTLES ON ANOTHER READ SAYS NOTHING OVER THE ONE ON SCREEN, and leaves its typed marks. The stored answer is below the
   asking price, so it is offered only while it is marked as typed. */
test('a hold that settles while another read is open says nothing there and leaves its typed marks', async ({ page }) => {
  let presses = 0
  let checked = false
  await open(page, {
    answers: { '8608859': { value: '17.50' } },
    send: () => {
      presses += 1
      return { status: 0, drop: true }
    },
    /* The status has a word for a read only once a press was made on it. */
    sends: () =>
      presses > 0 ? { ...SENDS_CLEAN, markdowns: { [STAMP]: checked ? 'live' : 'unknown', ...(presses > 1 ? { [OTHER]: 'unknown' } : {}) } } : SENDS_CLEAN,
    liveCheck: () => {
      checked = true
      return { status: 200 }
    },
  })
  const send = sendCard(page).locator('.send-press')
  await pressOnePrice(page)
  await expect(checkButton(page), 'the first read is held').toBeVisible()
  await goToRead(page, OTHER)
  await typePrice(page, '17.50')
  await send.click()
  await expect(checkButton(page), 'the second read is held').toBeVisible()
  await expect(send).toHaveText('Send 1 Price to TCGplayer')

  await checkButton(page).click()
  await expect(toastSaying(page, 'TCGplayer has not confirmed these prices yet.'), 'the check is answered for the read on screen').toBeVisible()
  /* TWO FRAMES: a toast or a cleared mark from the other read's settled hold would be drawn by now. */
  await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))))
  await expect(toastSaying(page, /prices in that send are live|did not go live/), 'no toast over this read speaks of the other').toHaveCount(0)
  await expect(send, 'the typed price on this read is still marked').toHaveText('Send 1 Price to TCGplayer')
  await expect(send).toBeDisabled()

  await goToRead(page, STAMP)
  await expect(sendCard(page).locator('.pricing-bar-says'), 'the first read says what its check found').toHaveText('The prices in that send are live')
  await expect(checkButton(page), 'and it is no longer held').toHaveCount(0)
})

test('the cut-off is the run\'s own control, and on a lens it is spent by a press', async ({
  page,
}) => {
  /* D103 AMENDED. The cut-off was drawn on the run door only, because "it decides which import
     file a row is bound for and a live listing is bound for none" — right about the FILE and
     wrong about the FIGURE, which D99 made one variable with the cheap price. So the same
     panel, the same `policy.threshold` and the same `bucketAt` partition serve both doors, and
     the ONLY difference is when the figure is spent: `emit` prices a run's cheap half at write
     time, and a lens has no emit, so a press writes real answers. */
  await open(page, {
    skus: [
      live({ sku: '8608859', name: 'Articuno', market: '22.03' }),
      live({ sku: '8608464', name: 'Dunsparce', market: '0.20' }),
    ],
    counts: { considered: 2, offered: 2, deferred: 0, refused: 0 },
  })

  /* THE PRESS LIVES IN THE LIVE TAB'S ONE SHEET (D277, Q5 and Q6). No run's own cut-off is
     offered here: a lens is not a lot, so there is no run to give one (D101). */
  await page.getByRole('button', { name: 'Change', exact: true }).click()
  const sheet = page.getByRole('dialog', { name: 'What to mark down' })
  await expect(sheet.getByRole('button', { name: 'Give this run its own floor' })).toHaveCount(0)

  const press = sheet.getByRole('button', { name: /at the floor/ })
  await expect(press).toHaveText('Price 1 at the floor')

  /* ADDRESSED BY CARD AND NEVER BY INDEX: the cut-off MOVES a row between the sections, which
     is the whole point of the partition, so an index here would assert against wherever the
     row happened to land. */
  const cheap = page.getByRole('textbox', { name: 'Price for Dunsparce' })
  const dear = page.getByRole('textbox', { name: 'Price for Articuno' })

  await press.click()
  /* ONE ROW, AND IT IS THE ONE UNDER THE LINE. The $22.03 row is above the cut-off and must be
     untouched: a press that priced the whole book would be a bulk write nobody asked for. */
  await expect(cheap).toHaveValue('0.49')
  await expect(dear).toHaveValue('')
  await expect(press).toHaveText('Price 0 at the floor')
  await expect(press).toBeDisabled()

  /* ONE ACT, ONE REVERSAL, on the receipt. The per-SKU undo stack is ten deep (D28), so a press
     moving ninety rows could not be undone through it at all. */
  await sheet.getByRole('button', { name: 'Close' }).click()
  await page.locator('.bn-toasts').getByRole('button', { name: 'Undo' }).click()
  await expect(cheap).toHaveValue('')
})

test('an untouched lens field ghosts the price the listing is live at', async ({ page }) => {
  /* THE OPERATOR'S ASK: the current price in faint gray, replaced whole by the first digit
     typed. A PLACEHOLDER and not a value, so there is nothing to select and nothing to
     backspace — and nothing is written by looking at it. */
  await open(page, { skus: [live({ sku: '8608859', asking: '20.0000' })] })
  const field = page.locator('.pricing-input').first()
  await expect(field).toHaveValue('')
  /* TO THE CENT (D221): the export's `20.0000` is drawn `20.00`, never four places. */
  await expect(field).toHaveAttribute('placeholder', '20.00')
})

test('a preset writes answers on a lens, and never the standing rule', async ({ page }) => {
  /* THE DEFECT THIS PINS, MEASURED ON THE OWNER'S OWN STORE 2026-09-07. A lens row carried
     `presets: {}`, so pressing `Market −5%` filled NOTHING — and still wrote `policy.rule` to
     `inventory/prices.json`, which is the store-wide setting every future joined run lists by.
     Both halves were wrong and the wrong one was the one that persisted: repricing a live book
     silently repriced the next box out of the camera.

     A RUN AND A LENS NEED OPPOSITE THINGS FROM ONE PRESS. `emit` prices a run's unanswered
     rows BY the standing rule at write time, so a run writes the rule and no per-SKU answer —
     writing 300 answers there would freeze a rule into figures (D54's staleness). A lens has
     no emit: `reprice apply` sends typed answers and nothing else, so the press must write
     answers and must not touch the rule. */
  const wire = await open(page, {
    skus: [
      live({ sku: '8608859', name: 'Articuno' }),
      live({ sku: '8608464', name: 'Dunsparce', presets: { market_match: '2.06', market_undercut_5: '1.96', low_undercut_1: null } }),
    ],
    counts: { considered: 2, offered: 2, deferred: 0, refused: 0 },
  })

  await page.getByRole('button', { name: 'Change', exact: true }).click()
  await page.getByRole('dialog', { name: 'What to mark down' }).getByRole('button', { name: 'Market −5%' }).click()
  await page.getByRole('dialog', { name: 'What to mark down' }).getByRole('button', { name: 'Close' }).click()

  /* BOTH ROWS TAKE THE PRESET'S OWN FIGURE — server-priced, so the client performs no
     arithmetic on money and the two doors cannot compute a different number for one card. */
  await expect(page.getByRole('textbox', { name: 'Price for Articuno' })).toHaveValue('20.93')
  await expect(page.getByRole('textbox', { name: 'Price for Dunsparce' })).toHaveValue('1.96')

  /* AND THE STORE'S STANDING RULE IS UNTOUCHED. This is the half that persisted past the
     screen, so it is asserted over the bytes rather than over what is drawn. */
  const writes = wire.filter((row) => row.method === 'PUT' && row.path === '/pricing')
  expect(writes.length).toBeGreaterThan(0)
  for (const write of writes) {
    const policy = (write.body as { policy?: Record<string, unknown> })?.policy ?? {}
    expect(policy.rule ?? 'match').toBe('match')
  }

  /* ONE ACT, ONE REVERSAL — the per-SKU undo stack is ten deep (D28) and a press over a real
     book moves hundreds. The receipt carries it. */
  await page.locator('.bn-toasts').getByRole('button', { name: 'Undo' }).click()
  await expect(page.getByRole('textbox', { name: 'Price for Articuno' })).toHaveValue('')
  await expect(page.getByRole('textbox', { name: 'Price for Dunsparce' })).toHaveValue('')
})

test('a preset leaves a row it cannot price, and says how many', async ({ page }) => {
  /* `null` IS A REAL ANSWER: 394 of 2,476 rows on the wide Pokemon export carry a blank
     `TCG Low Price`, so a Low-based preset has nothing to price them from. The screen prices
     what it can and names the rest rather than writing a row with no price. */
  await open(page, {
    skus: [
      live({ sku: '8608859', name: 'Articuno', presets: { market_match: '22.03', market_undercut_5: '20.93', low_undercut_1: null } }),
      live({ sku: '8608464', name: 'Dunsparce', presets: { market_match: '2.06', market_undercut_5: '1.96', low_undercut_1: '1.90' } }),
    ],
    counts: { considered: 2, offered: 2, deferred: 0, refused: 0 },
  })

  await page.getByRole('button', { name: 'Change', exact: true }).click()
  await page.getByRole('dialog', { name: 'What to mark down' }).getByRole('button', { name: 'TCG Low −1%' }).click()
  await page.getByRole('dialog', { name: 'What to mark down' }).getByRole('button', { name: 'Close' }).click()
  await expect(page.getByRole('textbox', { name: 'Price for Dunsparce' })).toHaveValue('1.90')
  await expect(page.getByRole('textbox', { name: 'Price for Articuno' })).toHaveValue('')
})

test('neither run ship bar is drawn on a lens', async ({ page }) => {
  await open(page)
  /* BY CONSTRUCTION RATHER THAN BY CARE: `loaded` derives from `work.runs`, which a lens never
     fetches, so both run bars hide themselves with no edit. Asserted because "the run path is
     untouched" is the claim this whole build rests on. */
  await expect(page.getByRole('region', { name: 'Ship these runs' })).toHaveCount(0)
  await expect(page.getByRole('region', { name: 'Send these prices' })).toHaveCount(1)
  await expect(page.getByRole('region', { name: 'Send to TCGplayer' })).toHaveCount(0)
  await expect(page.getByRole('button', { name: /Write the import file/ })).toHaveCount(0)
})

/* ---- UX-002, THE LENS'S OWN THIRD GRID AXIS: `data-copies='none'` --------------------------------
 *
 * `Pricing.css`'s `--pricing-cols` templates are shared with `pricing.spec.ts`'s run path, and
 * `data-copies='none'` is the one variant only this screen ever draws — a live listing carries no
 * thumbnail and no quantity cell (see this file's own header), so the section drops those two
 * tracks. TWO SEPARATE BUGS lived in that variant, at two tiers, and this file is the only one
 * that can catch either: the table tier's `--pricing-cols` still ended in the same `132px 68px`
 * pair UX-002's anchor fixed for every source, but the COMPACT tier (600-939px) hard-coded
 * `.pricing-price { grid-column: 3 }` / `.pricing-actions { grid-column: 4 }` against the
 * FOUR-track `data-copies='some'` template, and never noticed the three-track `none` one two
 * lines above it — price landed in the actions track, actions fell into an implicit fourth
 * column the template never declared, and the row grew past its own container by about the
 * width of a price field. Fixed the same way UX-002 was: anchored to the grid's last two
 * lines, which both templates share.
 */

const LONG_PRICE = '1234.56'

/** No horizontal clipping — the same measurement `pricing.spec.ts`'s own `legible()` makes,
 *  duplicated rather than imported: this file's own header states its independence from that
 *  suite on purpose. */
async function legible(page: Page, name: string): Promise<void> {
  const clipped = await page
    .getByRole('textbox', { name })
    .evaluate((el: HTMLInputElement) => el.scrollWidth > el.clientWidth + 1)
  expect(clipped, `the ${name} field clips its own value`).toBe(false)
}

test('the row and caption tracks agree at the table tier, and the price is not clipped (data-copies=none)', async ({
  page,
}) => {
  await setViewport(page, { width: 1440, height: 900 })
  await open(page)
  await expect(page.locator(VIEW)).toBeVisible()
  await expect(page.locator('.pricing-list')).toHaveAttribute('data-copies', 'none')
  await expect(page.locator('.pricing-thumb')).toHaveCount(0) // the absence this screen's own header states

  const [row, caption] = await Promise.all([
    page.locator('.pricing-row').first().evaluate((el) => getComputedStyle(el).gridTemplateColumns),
    page.locator('.pricing-caption').first().evaluate((el) => getComputedStyle(el).gridTemplateColumns),
  ])
  expect(row, `row tracks "${row}" disagree with caption tracks "${caption}"`).toBe(caption)

  const field = page.getByRole('textbox', { name: 'Price for Articuno' })
  await field.click()
  await field.fill(LONG_PRICE)
  await expect(field).toHaveValue(LONG_PRICE)
  await legible(page, 'Price for Articuno')
})

test('at 700 the row and caption tracks still agree, and the price is not clipped (data-copies=none)', async ({
  page,
}) => {
  /* 700 IS THE OWNER'S HALF-SCREEN DESK (D197's 720 width, minus a scrollbar): the column is
     under the 900px step, so Lowest and the trend leave the row, and both the caption and the
     rows drop them together. */
  await setViewport(page, { width: 700, height: 900 })
  await open(page)
  await expect(page.locator('.pricing-list')).toHaveAttribute('data-copies', 'none')
  await expect(page.locator('.pricing-caption .pricing-col-low')).toBeHidden()
  const [row, caption] = await Promise.all([
    page.locator('.pricing-row').first().evaluate((el) => getComputedStyle(el).gridTemplateColumns),
    page.locator('.pricing-caption').first().evaluate((el) => getComputedStyle(el).gridTemplateColumns),
  ])
  expect(row, `row tracks "${row}" disagree with caption tracks "${caption}"`).toBe(caption)

  const field = page.getByRole('textbox', { name: 'Price for Articuno' })
  await field.click()
  await field.fill(LONG_PRICE)
  await expect(field).toHaveValue(LONG_PRICE)
  await legible(page, 'Price for Articuno')
})

async function boxesOf(locators: Record<string, import('@playwright/test').Locator>) {
  const out: Record<string, { x: number; y: number; width: number; height: number } | null> = {}
  /* A SHORT WAIT, AND GONE IS NULL: an element that vanished during the press is the finding,
     never a timeout. */
  for (const [key, locator] of Object.entries(locators)) {
    out[key] = await locator.boundingBox({ timeout: 1000 }).catch(() => null)
  }
  return out
}

function expectStill(
  before: Record<string, { x: number; y: number; width: number; height: number } | null>,
  during: Record<string, { x: number; y: number; width: number; height: number } | null>,
) {
  for (const key of Object.keys(before)) {
    const a = before[key]
    const b = during[key]
    expect(b, `${key} is drawn during the press`).not.toBeNull()
    for (const side of ['x', 'y', 'width', 'height'] as const) {
      expect(Math.abs((b?.[side] ?? 0) - (a?.[side] ?? 0)), `${key} ${side}`).toBeLessThanOrEqual(0.5)
    }
  }
}

/* D313: A PRESS CHANGES WHAT IS ON THE SCREEN, NEVER WHERE THE REST OF IT IS. The lens's
   press read "Send 1 Price to TCGplayer" and became "Checking TCGplayer, then sending…" while it
   ran, so it changed its size under the finger and moved the door beside it. Measured before and
   during a press held open. */
for (const width of [390, 820]) {
  test(`r9: the lens press keeps its place and size while it runs (${width})`, async ({ page }) => {
    await setViewport(page, { width, height: 844 })
    const wire = await open(page, { sendDelayMs: 1500 })
    const field = page.locator('.pricing-input').first()
    await field.click()
    await field.fill('')
    await field.type('17.50')
    await field.blur()
    const bar = page.getByRole('region', { name: 'Send these prices' })
    await expect(bar.getByRole('button', { name: 'Send 1 Price to TCGplayer' })).toBeVisible()
    /* BY ITS PLACE AND NOT ITS NAME: the name is what changed under the finger. */
    const press = bar.locator('.pricing-emit')
    const locators = { press, door: bar.getByRole('button', { name: /Download/ }) }
    const before = await boxesOf(locators)
    await press.click()
    await expect.poll(() => wire.filter((row) => row.path.endsWith('/send')).length).toBe(1)
    await expect(press).toHaveAttribute('data-busy', 'true')
    expectStill(before, await boxesOf(locators))
  })
}

/* ROUND 9, R9-1: THE FILE'S LINK ALREADY ON SCREEN STAYS THROUGH THE PRESS. "Download the file
   instead" first puts the link beside the press; the link used to vanish when Send started, and
   the bar, set to the right, moved the press under the finger. */
for (const width of [390, 820]) {
  test(`r9: a file link already on screen holds its place through the send (${width})`, async ({ page }) => {
    await setViewport(page, { width, height: 844 })
    const wire = await open(page, { sendDelayMs: 1500 })
    const field = page.locator('.pricing-input').first()
    await field.click()
    await field.fill('')
    await field.type('17.50')
    await field.blur()
    const bar = page.getByRole('region', { name: 'Send these prices' })
    await bar.getByRole('button', { name: /^Download/ }).click()
    await expect(bar.getByRole('link', { name: 'import.csv' })).toBeVisible()
    const press = bar.locator('.pricing-emit')
    const locators = { press, door: bar.getByRole('button', { name: /Download/ }), link: bar.getByRole('link', { name: 'import.csv' }) }
    const before = await boxesOf(locators)
    await press.click()
    await expect.poll(() => wire.filter((row) => row.path.endsWith('/send')).length).toBe(1)
    await expect(press).toHaveAttribute('data-busy', 'true')
    expectStill(before, await boxesOf(locators))
  })
}


/* THE ONE LIST (D277, Q6; pricing-suggest spec, section 2): the Mark-down sheet is gone, and live listings are rows of the one list. */

test('the one list with no read yet says so and offers the read, and nothing is fetched by itself', async ({ page }) => {
  const wire: Wire[] = []
  await page.route(/\/pipeline\/markdowns$/, async (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ markdowns: [] }) }),
  )
  await page.route(/\/pipeline\/live-export$/, async (route) => {
    wire.push({ method: 'POST', path: '/pipeline/live-export', body: null })
    await route.fulfill({ status: 409, contentType: 'application/json', body: '{"error":{"code":"tcg_cookie_missing","message":"No session."}}' })
  })
  await page.route(/\/pipeline\/runs$/, async (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ runs: [] }) }),
  )
  await page.route(/\/pricing$/, async (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ corpus: { version: 1, policy: { rule: 'match', basis: 'market', sub_threshold: { flat: '0.49' }, threshold: '0.49' }, skus: {} }, path: '/tmp/prices.json', revision: 'rev-1' }) }),
  )
  /* THE WORKLIST HOLDS NOTHING: no new copies and no live listing. */
  await page.route(
    (url) => url.pathname === '/pipeline/pricing',
    async (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ runs: [], roster: [], skus: [], written_at: {}, skipped: [], asked: [], threshold: '0.49', floor: '0.49', live: [] }),
      }),
  )
  await page.goto('/#/pricing')
  await expect(page.getByText('Empty').first()).toBeVisible()
  /* NO TAB BAR: live listings are rows of the one list, so there is no tab to press. */
  await expect(page.locator('.pricing-tabs')).toHaveCount(0)
  /* THE READ IS A PRESS (D278's rule for anything that asks a remote host): opening the tab
     asks TCGplayer for nothing. */
  expect(wire).toHaveLength(0)
  /* F5 verbiage cut (row 102): unified to the one word "Refresh", the same as the To-send
     tab's "Check what is live". */
  await page.getByRole('button', { name: 'Refresh', exact: true }).first().click()
  await expect(page.getByRole('dialog', { name: 'What to mark down' })).toBeVisible()
  expect(wire).toHaveLength(0)
})

/** A read's `asked` as its manifest holds it (`pipeline/reprice.py` `plan`): the percent is inside `rule`, and there is no `percent`. */
const askedAs = (rule: string, over: Record<string, unknown> = {}) => ({
  days: 14,
  rule,
  basis: 'asking',
  above_market: null,
  limit: null,
  floor: '0.49',
  cap: '1.00',
  as_of: '2026-12-01T12:00:00.000+00:00',
  ...over,
})

/** The bodies of the reads asked of `POST /pipeline/markdowns`, as `stubRead` records them. */
const posted = (reads: string[]) => reads.map((body) => JSON.parse(body) as Record<string, unknown>)

const settingsSheet = (page: Page) => page.getByRole('dialog', { name: 'What to mark down' })

async function openSettings(page: Page) {
  await page.locator('.pricing-rule-line').getByRole('button', { name: 'Change', exact: true }).click()
  return settingsSheet(page)
}

test('a read opened by its stamp says how the read was taken, and draws no tab bar', async ({ page }) => {
  /* `open` lands on the stamped route. Nothing else is opened after it: the one list does not
     fetch the newest read at mount (the wire carries every row), so the stamp is the only way in. */
  await open(page, { asked: askedAs('undercut:15') })
  const reads = await stubRead(page, READ_DONE)
  await expect(page.locator('.pricing-tabs')).toHaveCount(0)
  const line = page.locator('.pricing-rule-line')
  await expect(line).toContainText('Not sold in 14 days')
  await expect.soft(line, 'the line says the percent of the read').toContainText(/\b15% under your asking price/)
  await expect.soft(line, 'the line never says the default percent').not.toContainText('10%')

  const sheet = await openSettings(page)
  await expect.soft(sheet.getByLabel('Percent under'), 'the settings sheet opens with the percent of the read').toHaveValue('15')
  await sheet.getByRole('button', { name: 'Close' }).click()
  await expect(sheet).toBeHidden()

  await page.getByRole('button', { name: 'Read Again' }).click()
  await expect.poll(() => reads.length, { message: 'Read Again asks a new read' }).toBe(1)
  expect(posted(reads)[0], 'Read Again asks the days, the percent and the cap of the read').toMatchObject({ days: 14, percent: '15', cap: '1.00' })
})

/* A read opened by its stamp holds its settings in its own table, so what the list of reads answers changes none of them. */
for (const list of [
  { what: 'the list of reads failed', options: { listFails: true }, says: 'Could not load when this was read.' },
  { what: 'the list of reads not yet answered', options: { listFails: 'no_answer' as const }, says: '15% under your asking price' },
  {
    what: 'a list of reads that holds only another read',
    options: { listed: { stamp: '20260907-000002', asked: askedAs('undercut:5', { days: 3, cap: '2.00' }) } },
    says: '15% under your asking price',
  },
]) {
  test(`a read opened by its stamp, with ${list.what}: the line, the settings sheet and Read Again keep its own settings`, async ({ page }) => {
    await open(page, { asked: askedAs('undercut:15'), ...list.options })
    const reads = await stubRead(page, READ_DONE)
    await expect.soft(page.locator('.pricing-rule-line'), 'the line says nothing of another read, nor that nothing was read').toContainText(list.says)

    const sheet = await openSettings(page)
    await expect.soft(sheet.getByLabel('Percent under'), 'the settings sheet opens with the percent of the read').toHaveValue('15')
    await expect.soft(sheet.getByLabel('Not sold in this many days'), 'the settings sheet opens with the days of the read').toHaveValue('14')
    await sheet.getByRole('button', { name: 'Close' }).click()
    await expect(sheet).toBeHidden()

    await page.getByRole('button', { name: 'Read Again' }).click()
    await expect.poll(() => reads.length, { message: 'Read Again asks a new read' }).toBe(1)
    expect(posted(reads)[0], 'Read Again asks the days, the percent and the cap of the read').toMatchObject({ days: 14, percent: '15', cap: '1.00' })
  })
}

test('a read taken at 7.5% under: the line, the settings sheet and the sheet’s own press keep 7.5', async ({ page }) => {
  await open(page, { asked: askedAs('undercut:7.5') })
  const reads = await stubRead(page, READ_DONE)
  const line = page.locator('.pricing-rule-line')
  await expect.soft(line, 'the line says the percent of the read').toContainText(', 7.5% under')
  const sheet = await openSettings(page)
  await expect.soft(sheet.getByLabel('Percent under'), 'the settings sheet opens with the percent of the read').toHaveValue('7.5')
  await sheet.getByRole('button', { name: 'Read what is live' }).click()
  await expect.poll(() => reads.length, { message: 'the sheet asks a new read' }).toBe(1)
  expect(posted(reads)[0], 'the sheet asks the percent of the read').toMatchObject({ percent: '7.5' })
})

/* A rule that is no cut under the price (`reprice list --rule` takes `markup:PCT`): no percent of it is a mark-down. */
for (const age of [
  { what: 'fresh', ago: 60_000 },
  { what: 'older than a day', ago: 3 * 86_400_000 },
]) {
  test(`a read whose rule gives no percent under, ${age.what}: no percent is said and Read Again is off`, async ({ page }) => {
    await open(page, { asked: askedAs('markup:5'), at: new Date(Date.now() - age.ago).toISOString() })
    const line = page.locator('.pricing-rule-line')
    await expect(line).toContainText('14 days')
    await expect.soft(line, 'the line still says the basis').toContainText('your asking price')
    await expect.soft(line, 'the line says no percent').not.toContainText('%')
    await expect(page.getByRole('button', { name: 'Read Again' }), 'Read Again is off').toBeDisabled()
    await expect(page.getByRole('button', { name: 'Read Again' }), 'Read Again says its reason, which is the percent').toHaveAccessibleDescription(/percent/i)
  })
}

test('a read whose rule gives no percent under: the settings sheet guesses none, and asks only the percent he types', async ({ page }) => {
  await open(page, { asked: askedAs('markup:5') })
  const reads = await stubRead(page, READ_DONE)
  const sheet = await openSettings(page)
  const field = sheet.getByLabel('Percent under')
  const press = sheet.getByRole('button', { name: 'Read what is live' })
  await expect.soft(field, 'no percent is filled in by a guess').toHaveValue('')
  /* A blank percent posts none, and the command then reads at its own default of 10. */
  await expect.soft(press, 'the press is off while no percent is typed').toBeDisabled()
  await field.fill('12')
  await press.click()
  await expect.poll(() => reads.length, { message: 'a typed percent asks a new read' }).toBe(1)
  expect(posted(reads)[0], 'it asks the typed percent').toMatchObject({ percent: '12' })
})

/* What a read with no `rule:N` to take keeps: the match, an older manifest's `percent`, and the default of 10. */
for (const kept of [
  { what: 'a match', asked: askedAs('match', { cap: null }), says: 'priced at your asking price', sends: { rule: 'match' } },
  { what: 'an older manifest that holds a percent', asked: { days: 14, percent: '12', basis: 'asking' }, says: '12% under', sends: { percent: '12' } },
  { what: 'a read with no rule at all', asked: { days: 14, basis: 'asking' }, says: '10% under', sends: { percent: '10' } },
]) {
  test(`Read Again keeps the price setting of ${kept.what}`, async ({ page }) => {
    await open(page, { asked: kept.asked })
    const reads = await stubRead(page, READ_DONE)
    await expect(page.locator('.pricing-rule-line')).toContainText(kept.says)
    await page.getByRole('button', { name: 'Read Again' }).click()
    await expect.poll(() => reads.length, { message: 'Read Again asks a new read' }).toBe(1)
    const body = posted(reads)[0]!
    expect(body).toMatchObject(kept.sends)
    expect(Object.keys(body).filter((key) => key === 'rule' || key === 'percent'), 'one price setting goes, never both').toEqual(Object.keys(kept.sends))
  })
}

test('the one list with live rows and no stamp shows the rule and the floor, never a read’s words', async ({ page }) => {
  await open(page, { route: '/#/pricing' })
  const line = page.locator('.pricing-rule-line')
  await expect(line).toContainText('New cards list at market')
  await expect(line.locator('.bn-money')).toHaveText('$0.49')
  await expect(line).not.toContainText('Not sold in 7 days')
})

/* SPEC 7B, CHECK 19 (the one list half). The saved strips draw at first paint here too, with no
 * press and no request at the market host. `Pricing.tsx` reads `savedRead` on the run tab only
 * (`trend={trends[sku] ?? (liveTab ? undefined : ...)}`), so a Live tab shows no strip until the
 * Trends press is made. */
test('7b-19: the one list draws the saved strips of its own SKUs at first paint, with no press', async ({ page }) => {
  const at = Math.floor(Date.now() / 1000) - 3600
  const range = (name: string, points: string[]) => ({ range: name, from: '2026-08-01', to: '2026-08-30', fraction: '0.1', points })
  const strips = (sku: string) => ({ at, ranges: [range('month', ['13.5', '15.2', '18.4']), range('annual', ['29.1', '24.0', '19.2'])], sku })
  const wire = await open(page, {
    skus: [live(), live({ sku: '8608464', name: 'Dunsparce' })],
    counts: { considered: 2, offered: 2, deferred: 0, refused: 0 },
    saved: {
      skus: { '8608859': strips('8608859'), '8608464': strips('8608464') },
      note: { at, ok: true, asked: 2, read: 2, no_history: 0, unreadable: 0, failed: 0, message: '' },
    },
  })
  for (const row of [0, 1]) {
    await expect(page.locator('.pricing-row').nth(row).locator('.pricetrend svg')).toHaveCount(2)
  }
  expect(wire.filter((call) => call.path.includes('/trends') && !call.path.includes('trends-saved'))).toHaveLength(0)
})

for (const code of ['tcg_cookie_missing', 'tcg_session_expired']) {
  test(`Read again keeps its words and its place while it reads: ${code}`, async ({ page }) => {
    let reads = 0
    await page.route(/\/pipeline\/live-export$/, async (route) => {
      reads += 1
      await new Promise((resolve) => setTimeout(resolve, 1500)) // keep: stubbed answer held 1500 ms on purpose, a latency fixture
      await route.fulfill({ status: 409, contentType: 'application/json', body: JSON.stringify({ error: { code, message: 'TCGplayer is not signed in on this Mac.' } }) })
    })
    const saves = await stubSignIn(page)
    await open(page)
    await settleMotion(page)
    const press = page.getByRole('button', { name: 'Read Again' })
    const before = await press.boundingBox()
    await press.click()
    await expect(press).toHaveAttribute('data-busy', 'true')
    await expect(press).toHaveText('Read Again')
    const during = await press.boundingBox()
    for (const side of ['x', 'y', 'width', 'height'] as const) {
      expect(Math.abs((during?.[side] ?? 0) - (before?.[side] ?? 0)), side).toBeLessThanOrEqual(0.5)
    }
    /* The read's failure offers its press in Title Case. `exact`, or the match ignores case. */
    const failed = page.locator('.bn-notice').filter({ hasText: /what is live|TCGplayer accepted the new sign-in|sign-in/i })
    /* A sign-in that is missing or expired is fixed by one press, on the failure itself. */
    await expect(failed.getByRole('button', { name: SIGN_IN_PRESS }), 'the failed read offers the sign-in press').toHaveCount(1)
    await expect(page.getByRole('button', { name: SIGN_IN_PRESS }), 'the screen offers one press for it').toHaveCount(1)
    await expect(page.locator('.pricing-line-trouble'), 'the read’s own line says the stopped read a second time').toHaveCount(0)
    if (code === 'tcg_session_expired') await failed.getByRole('button', { name: SIGN_IN_PRESS }).click()
    await expect(failed.getByRole('button', { name: 'Try Again', exact: true })).toHaveCount(1)
    if (code === 'tcg_cookie_missing') await failed.getByRole('button', { name: SIGN_IN_PRESS }).click()
    await expect.poll(saves, { message: 'control: the sign-in was saved' }).toBe(1)
    /* TRY AGAIN READS AGAIN. It does not stop at a sheet of settings. A build that reads again by itself passes too. */
    const again = failed.getByRole('button', { name: 'Try Again', exact: true })
    if (reads === 1 && (await again.count()) === 1) await again.click()
    await expect.poll(() => reads, { message: 'what failed is read again after the save' }).toBe(2)
  })
}

/* The status slot draws a notice as one line, save one whose presses take a row of their own. */
test('a live read, a profile that signed out before its press: the status slot draws the choice under the sentence', async ({ page }) => {
  const stillSignedIn = [
    { label: 'Personal (Default)', folder: 'Default' },
    { label: 'Work (Profile 4)', folder: 'Profile 4' },
  ]
  await page.route(/\/pipeline\/live-export$/, (route) =>
    route.fulfill({ status: 409, contentType: 'application/json', body: JSON.stringify({ error: { code: 'tcg_session_expired', message: 'No session.' } }) }),
  )
  await page.route(/\/session\/save$/, (route) =>
    route.fulfill({
      status: 409,
      contentType: 'application/json',
      body: JSON.stringify({ error: { code: 'no_chrome_login', message: "Chrome profile 'Shop' holds no TCGplayer sign-in.", data: { state: 'profiles', profiles: stillSignedIn } } }),
    }),
  )
  await open(page, { queued: 19 })
  await page.getByRole('button', { name: 'Read Again' }).click()
  const notice = page.locator('.bn-status-slot > .bn-notice').filter({ has: page.locator('.bn-notice-code') })
  await notice.getByRole('button', { name: /Use Chrome.s Sign-in/i }).click()
  await expect(notice.locator('.bn-notice-code'), 'control: the signed-out answer is in the status slot').toHaveText('no_chrome_login')
  const presses = [...stillSignedIn.map((one) => one.label), 'Use Chrome’s Sign-in', 'Use a Copied Header']
  for (const width of [1440, 820]) {
    await setViewport(page, { width, height: 900 })
    await expectPressesReach(page, notice, presses, `the status slot at ${width}`)
    await expectPressesUnder(page, notice, `the status slot at ${width}`)
    const stacked = await page.locator('.bn-status-slot > .bn-notice').evaluateAll((all) =>
      all.map((one) => ({
        says: one.textContent ?? '',
        top: one.getBoundingClientRect().top,
        bottom: one.getBoundingClientRect().bottom,
        margin: getComputedStyle(one).marginTop,
      })),
    )
    expect(stacked.map((one) => one.says.includes('cards of this batch wait in Review')), `control at ${width}: the Review notice stands over the sign-in notice`).toEqual([true, false])
    expect.soft(stacked[1]!.top - stacked[0]!.bottom, `a gap parts the two notices at ${width} (px)`).toBeGreaterThan(0)
    expect.soft(stacked[0]!.margin, `the notice with none over it has no top margin at ${width}`).toBe('0px')
  }
})

/* The live read makes up this sentence itself, so neither the read's line nor the sheet calls it the
   server's words. */
test('a read turned away by another refresh is said plainly, on the page and in the sheet', async ({ page }) => {
  let reads = 0
  await page.route(/\/pipeline\/live-export$/, async (route) => {
    reads += 1
    await route.fulfill({ status: 202, contentType: 'application/json', body: '{"state":"running","started":true}' })
  })
  await open(page)
  await page.route(/\/pipeline\/prices\/refresh$/, async (route) => {
    const skipped = { at: 1_790_000_600, message: 'Skipped: another refresh is running.' }
    const now = reads > 0 ? { state: 'failed', note: null, skipped } : { state: 'idle', note: null }
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ step: null, done: 0, total: 0, ...now }) })
  })
  await page.getByRole('button', { name: 'Read Again' }).click()

  const says = 'another refresh is running. Try again when it ends.'
  const line = page.locator('.pricing-line-trouble')
  await expect(line).toContainText(says)
  await expect(line.getByText('What the server said'), 'on the page').toHaveCount(0)
  await page.getByRole('button', { name: 'Read Again' }).click()
  await expect.poll(() => reads, { message: 'Read Again reads what is live again' }).toBe(2)
  await expect(line, 'the read that failed again says why again').toContainText(says)

  await page.getByRole('button', { name: /^(Read settings|Change)$/ }).click()
  const sheet = page.getByRole('dialog', { name: 'What to mark down' })
  await expect(sheet.locator('.pricing-sheet-trouble')).toContainText(says)
  await expect(sheet.getByText('What the server said'), 'in the sheet').toHaveCount(0)
})

test('the one list’s Download keeps its words and its place while it writes', async ({ page }) => {
  await open(page)
  await page.route(/\/pipeline\/markdowns\/[^/]+\/apply$/, async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 1500)) // keep: stubbed answer held 1500 ms on purpose, a latency fixture
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ ok: true, exit_code: 0, wrote: true, console: 'wrote import.csv', stamp: STAMP, revision: 'rev-after' }),
    })
  })
  await settleMotion(page)
  const field = page.locator('.pricing-input').first()
  await field.click()
  await field.fill('')
  await field.type('17.50')
  await field.blur()
  const press = page.getByRole('region', { name: 'Send these prices' }).getByRole('button', { name: /^Download/ })
  await expect(press).toBeEnabled()
  const before = await press.boundingBox()
  await press.click()
  await expect(press).toHaveAttribute('data-busy', 'true')
  await expect(press).not.toContainText('Writing')
  const during = await press.boundingBox()
  for (const side of ['x', 'y', 'width', 'height'] as const) {
    expect(Math.abs((during?.[side] ?? 0) - (before?.[side] ?? 0)), side).toBeLessThanOrEqual(0.5)
  }
})


/* ---- THE OWNER'S RULINGS, 2026-09-26: a fresh read, no mark-down without a market price, a
 * dollar cap on top of the percentage, and Singles / Sealed on their own. ------------------------ */

test('a read older than a day offers Read again in place of Send, and no count as if current', async ({ page }) => {
  await open(page, { at: new Date(Date.now() - 3 * 86_400_000).toISOString() })
  const bar = page.getByRole('region', { name: 'Send these prices' })
  await expect(bar).toContainText('on an earlier day')
  await expect(bar.getByRole('button', { name: 'Read Again' })).toBeVisible()
  await expect(page.getByRole('button', { name: /^Send/ })).toHaveCount(0)
  await expect(page.getByRole('button', { name: /^Download/ })).toHaveCount(0)
  await expect(page.getByRole('button', { name: /^Mark down/ })).toHaveCount(0)
  /* THE LENSES DROP THEIR NUMBERS: a stale read's counts are not offered as current. */
  await expect(page.getByRole('button', { name: 'All', exact: true })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Not Selling', exact: true })).toBeVisible()

  /* A TYPED PRICE OFF A STALE READ OFFERS NO SEND EITHER. */
  const field = page.locator('.pricing-input').first()
  await field.click()
  await field.fill('17.50')
  await field.blur()
  await expect(page.getByRole('button', { name: /^Send/ })).toHaveCount(0)
})

/* THE STALE BAR'S PRESS STAYS INSIDE THE BAR. Its card takes what the says line leaves
 * (`.pricing-bar .send-card`), so the press can run past the bar's own edge. 1440 is the control. */
for (const theme of ['light', 'dark'] as const) {
  for (const width of [820, 1440]) {
    test(`a read older than a day keeps Read again inside its bar at ${width} in ${theme}`, async ({ page }) => {
      await page.emulateMedia({ colorScheme: theme })
      await setViewport(page, { width, height: 900 })
      await open(page, { at: new Date(Date.now() - 3 * 86_400_000).toISOString() })
      await settleMotion(page)
      const bar = page.getByRole('region', { name: 'Send these prices' })
      const press = bar.getByRole('button', { name: 'Read Again' })
      await expect(press).toBeVisible()
      const barBox = await bar.boundingBox()
      const pressBox = await press.boundingBox()
      expect(barBox).not.toBeNull()
      expect(pressBox).not.toBeNull()
      const b = barBox!
      const p = pressBox!
      const tol = 0.5
      expect.soft(p.x, `press left ${p.x} is left of bar left ${b.x} at ${width} ${theme}`).toBeGreaterThanOrEqual(b.x - tol)
      expect.soft(p.x + p.width, `press right ${p.x + p.width} is past bar right ${b.x + b.width} at ${width} ${theme}`).toBeLessThanOrEqual(b.x + b.width + tol)
      expect.soft(p.y, `press top ${p.y} is above bar top ${b.y} at ${width} ${theme}`).toBeGreaterThanOrEqual(b.y - tol)
      expect.soft(p.y + p.height, `press bottom ${p.y + p.height} is below bar bottom ${b.y + b.height} at ${width} ${theme}`).toBeLessThanOrEqual(b.y + b.height + tol)
    })
  }
}

test('Mark down fills the rule price to the cent, and Send counts and sends exactly those', async ({ page }) => {
  const wire = await open(page, {
    skus: [
      live({ sku: '8608859', name: 'Articuno', asking: '20.0000', proposed: '18.00' }),
      live({ sku: '8608464', name: 'Dunsparce', asking: '5.0000', proposed: '4.5' }),
      live({ sku: '8608000', name: 'Kled', standing: 'refused', skip: 'too_young', proposed: null }),
    ],
    counts: { considered: 3, offered: 2, deferred: 0, refused: 1 },
    /* A sent suggestion away from the live price is not a price he typed, so Mark Down does not skip it. */
    answers: { '8608464': { value: '6.00', source: 'suggested' } },
  })
  await expect(page.getByRole('button', { name: /^Mark down \d+$/ }), 'the sent suggestion is marked down with the rest').toHaveText('Mark down 2')
  await page.getByRole('button', { name: 'Mark down 2' }).click()
  await expect(page.getByRole('textbox', { name: 'Price for Articuno' })).toHaveValue('18.00')
  await expect(page.getByRole('textbox', { name: 'Price for Dunsparce' })).toHaveValue('4.50')
  await expect(page.getByRole('textbox', { name: 'Price for Kled' })).toHaveValue('')
  await page.getByRole('button', { name: 'Send 2 Prices to TCGplayer' }).click()
  await expect.poll(() => wire.filter((row) => row.path.includes('/apply')).length).toBe(1)
  const sent = wire.find((row) => row.path.includes('/apply'))?.body as Record<string, unknown>
  /* THE VALUE SENT IS THE VALUE SHOWN, to the cent. */
  expect(sent.edits).toEqual([
    { sku: '8608859', price: '18.00' },
    { sku: '8608464', price: '4.50' },
  ])
  expect(sent.kind).toBeUndefined()
})

test('U after a mark-down takes the mark-down back, and leaves the price typed before it', async ({ page }) => {
  await open(page, {
    skus: [live({ sku: '8608859', name: 'Articuno', proposed: '18.00' }), live({ sku: '8608000', name: 'Kled', standing: 'refused', skip: 'too_young', proposed: null })],
    counts: { considered: 2, offered: 1, deferred: 0, refused: 1 },
  })
  const articuno = page.getByRole('textbox', { name: 'Price for Articuno' })
  const kled = page.getByRole('textbox', { name: 'Price for Kled' })
  await kled.fill('3.00')
  await kled.press('Tab')
  /* The price history card of the field focus landed on can lie over the button, so the press is dispatched to it. */
  await page.getByRole('button', { name: 'Mark down 1' }).dispatchEvent('click')
  await expect(articuno, 'precondition: the mark-down filled the price').toHaveValue('18.00')
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur()) // a key press in a field types
  await page.keyboard.press('u')
  await expect.soft(articuno, 'the newest change was the mark-down, so it is taken back').toHaveValue('')
  await expect(kled, 'the older typed price stays').toHaveValue('3.00')
})

test('a card with no market price is never marked down, and leads the list for the owner to price', async ({ page }) => {
  await open(page, {
    skus: [
      live({ sku: '8608859', name: 'Articuno' }),
      /* STUB: the server's word on the row's group, as the field `group` (values of `LiveListing.group`). */
      { ...live({
        sku: '9000001',
        name: 'Kai Sa',
        asking: '6000.0000',
        market: null,
        standing: 'refused',
        skip: 'no_market',
        proposed: null,
        row: { 'TCG Market Price': '' },
      }), group: 'needs_you' } as MarkdownSku,
    ],
    counts: { considered: 2, offered: 1, deferred: 0, refused: 1 },
  })
  const groups = page.locator('.pricing-group-head')
  await expect(groups.first()).toContainText('Needs You')
  await expect(page.getByRole('textbox', { name: 'Price for Kai Sa' })).toHaveAttribute('placeholder', '6000.00')
  await page.getByRole('button', { name: 'Mark down 1' }).click()
  await expect(page.getByRole('textbox', { name: 'Price for Kai Sa' })).toHaveValue('')
  await expect(page.getByRole('button', { name: 'Send 1 Price to TCGplayer' })).toBeVisible()
})

test('the counts add up: All is Not selling plus Passed over, whatever the survey counted sold out', async ({ page }) => {
  await open(page, {
    skus: [
      live({ sku: '8608859', name: 'Articuno' }),
      live({ sku: '8608464', name: 'Dunsparce', standing: 'refused', skip: 'too_young', proposed: null }),
      live({ sku: '8608000', name: 'Kled', standing: 'refused', skip: 'sold_recently', proposed: null }),
    ],
    /* THE SURVEY'S OWN TALLY COUNTS SOLD-OUT ROWS IT NEVER DRAWS: this is how "Passed over 727"
       sat beside "All 408". */
    counts: { considered: 400, offered: 1, deferred: 0, refused: 399 },
  })
  await expect(page.getByRole('button', { name: 'All 3' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Not Selling 1' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Passed Over 2' })).toBeVisible()
})

test('the dollar cap is said on the rule line, and it is the rule\'s only: a typed price goes as typed', async ({ page }) => {
  const wire = await open(page, {
    skus: [live({ sku: '8608859', name: 'Articuno', asking: '20.0000', proposed: '18.50' })],
    asked: { days: 7, rule: 'undercut:10', cap: '1.50' },
  })
  await expect(page.locator('.pricing-rule-line')).toContainText('at most $1.50 off a card')
  /* "RULE ONLY" (the owner's ruling, 2026-09-26): $5 under the live price, past the cap, goes. */
  const field = page.getByRole('textbox', { name: 'Price for Articuno' })
  await field.click()
  await field.fill('15')
  await field.blur()
  await expect(field).toHaveValue('15.00')
  await expect(page.locator(VIEW)).not.toContainText('More than')
  await page.getByRole('button', { name: 'Send 1 Price to TCGplayer' }).click()
  await expect.poll(() => wire.filter((row) => row.path.includes('/apply')).length).toBe(1)
  const sent = wire.find((row) => row.path.includes('/apply'))?.body as Record<string, unknown>
  expect(sent.edits).toEqual([{ sku: '8608859', price: '15.00' }])
})

test('Singles and Sealed filter the tab from the URL, and the send carries the kind', async ({ page }) => {
  const wire = await open(page, {
    skus: [
      live({ sku: '8608859', name: 'Articuno' }),
      live({ sku: '7000001', name: 'Booster Box', condition: 'Unopened', sealed: true, row: { Condition: 'Unopened' } }),
    ],
    counts: { considered: 2, offered: 2, deferred: 0, refused: 0 },
    route: `/#/pricing?markdown=${STAMP}&kind=sealed`,
  })
  await expect(page.locator('.pricing-row')).toHaveCount(1)
  await expect(page.locator('.pricing-name').first()).toContainText('Booster Box')
  await expect(page.getByRole('button', { name: 'All 1' })).toBeVisible()
  await page.getByRole('button', { name: 'Mark down 1' }).click()
  await page.getByRole('button', { name: 'Send 1 Price to TCGplayer' }).click()
  await expect.poll(() => wire.filter((row) => row.path.includes('/apply')).length).toBe(1)
  const sent = wire.find((row) => row.path.includes('/apply'))?.body as Record<string, unknown>
  expect(sent.kind).toBe('sealed')
  expect(sent.edits).toEqual([{ sku: '7000001', price: '18.00' }])

  await page.getByRole('button', { name: 'Singles', exact: true }).click()
  await expect(page).toHaveURL(/kind=singles/)
  await expect(page.locator('.pricing-row')).toHaveCount(1)
  await expect(page.locator('.pricing-name').first()).toContainText('Articuno')
})

test('an earlier stored price rides only when it is above the live price, and is named before the press', async ({ page }) => {
  /* THE "280" ON THE OWNER'S SCREEN counted every stored answer on a surveyed row. The owner's
     ruling, 2026-09-26: "if the price i've typed is higher yea". Equal: nothing to send. Lower:
     never, unless written again on this visit. Higher: it rides, and the bar names it (D273). */
  const wire = await open(page, {
    skus: [
      live({ sku: '8608859', name: 'Articuno', asking: '20.0000' }),
      live({ sku: '8608464', name: 'Dunsparce', asking: '5.0000' }),
      live({ sku: '8608000', name: 'Kled', asking: '3.0000' }),
      /* A suggestion he sent and has since lowered by hand at TCGplayer: it is above the live price and he never typed it. */
      live({ sku: '8608001', name: 'Wattrel', asking: '3.0000' }),
    ],
    answers: { '8608859': { value: '20.00' }, '8608464': { value: '4.75' }, '8608000': { value: '3.5' }, '8608001': { value: '3.75', source: 'suggested' } },
  })
  const bar = page.getByRole('region', { name: 'Send these prices' })
  await expect(bar.getByRole('button', { name: 'Send 1 Price to TCGplayer' })).toBeVisible()
  await expect(bar).toContainText('1 of them is a price you typed before, above the live price')
  await bar.locator('.pricing-earlier summary').click()
  await expect(bar.locator('.pricing-earlier li')).toHaveText(['Kled: $3.00 to $3.50'])

  /* THE LOWER ONE GOES ONCE IT IS TYPED AGAIN, ON THIS VISIT. */
  const field = page.getByRole('textbox', { name: 'Price for Dunsparce' })
  await field.click()
  await field.fill('4.60')
  await field.blur()
  await bar.getByRole('button', { name: 'Send 2 Prices to TCGplayer' }).click()
  await expect.poll(() => wire.filter((row) => row.path.includes('/apply')).length).toBe(1)
  const sent = wire.find((row) => row.path.includes('/apply'))?.body as Record<string, unknown>
  expect(sent.edits).toEqual([
    { sku: '8608464', price: '4.60' },
    { sku: '8608000', price: '3.50' },
  ])
})

/* THE OWNER'S RULING, LEFT-BOX ROWS SIT LOWER (spec 7b-29; the Send tab's cases are in pricing.spec.ts).
 * In the one list, lens All, a row whose copies have ALL left the box (`on_hand` 0, from orders) sorts below
 * every row that still has a copy in a box, in the default order. Inside each half the old order holds
 * (market high to low, ties by name) and the No market price group stays on top. A header sort ignores the
 * rule. `on_hand` is the field the Send tab's worklist row already carries; a live row has none today.
 * The expected order is derived from the fixture, never typed. */
const LEFT_BOX_LIVE = [
  { sku: '961', name: 'Zeta', market: null, on_hand: 0 },
  { sku: '962', name: 'Yankee', market: null, on_hand: 2 },
  { sku: '963', name: 'Rone', market: '48.00', on_hand: 0 },
  { sku: '964', name: 'Rtwo', market: '41.00', on_hand: 2 },
  { sku: '965', name: 'Rthree', market: '33.00', on_hand: 0 },
  { sku: '966', name: 'Rfour', market: '22.00', on_hand: 1 },
  { sku: '967', name: 'Rfive', market: '17.00', on_hand: 0 },
  { sku: '968', name: 'Rsix', market: '9.00', on_hand: 3 },
]
const liveHandOf = (name: string) => LEFT_BOX_LIVE.find((row) => row.name === name)!.on_hand
function liveLeftBoxExpected(): [string, string[]][] {
  const byMarket = [...LEFT_BOX_LIVE].sort((a, b) => Number(b.market ?? 1e9) - Number(a.market ?? 1e9) || a.name.localeCompare(b.name))
  const group = (needs: boolean) => {
    const rows = byMarket.filter((row) => (row.market === null) === needs)
    return [...rows.filter((row) => row.on_hand > 0), ...rows.filter((row) => row.on_hand === 0)].map((row) => row.name)
  }
  return [['Needs You', group(true)], ['Suggested Changes', []], ['Going at the Rule', group(false)]]
}
async function openLiveLeftBox(page: Page): Promise<void> {
  await setViewport(page, { width: 1440, height: 900 })
  await open(page, {
    skus: LEFT_BOX_LIVE.map((row) =>
      // `on_hand` is not on `MarkdownSku` yet: the cast is the fixture stating the wire the rule needs.
      ({ ...live({ sku: row.sku, name: row.name, market: row.market, row: { 'TCG Market Price': row.market ?? '' } as Record<string, string> }), on_hand: row.on_hand, group: row.market === null ? 'needs_you' : 'at_rule' }) as MarkdownSku,
    ),
  })
  await expect(page.locator('.pricing-row')).toHaveCount(LEFT_BOX_LIVE.length)
}
const liveGroups = (page: Page) =>
  page.locator('.pricing-group').evaluateAll((groups) =>
    groups.map((group) => [group.getAttribute('aria-label') ?? '', [...group.querySelectorAll('.pricing-row .pricing-name')].map((cell) => cell.textContent ?? '')] as [string, string[]]),
  )
const liveHead = (page: Page) => page.locator('.pricing-caption').getByRole('button', { name: /^Market/i })

test('7b-29: one list, All lens: a row with every copy gone sorts below every row with a copy on hand, and the order inside each half holds', async ({ page }) => {
  await openLiveLeftBox(page)
  const groups = await liveGroups(page)
  for (const [head, names] of groups) {
    const firstGone = names.findIndex((name) => liveHandOf(name) === 0)
    if (firstGone >= 0) expect(names.slice(firstGone).every((name) => liveHandOf(name) === 0), `${head}: a left-box row is above a row with a copy on hand`).toBe(true)
  }
  expect(groups).toEqual(liveLeftBoxExpected())
})

test('7b-29: one list: the Market header sort ignores the left-box rule', async ({ page }) => {
  await openLiveLeftBox(page)
  await liveHead(page).click()
  const [, names] = (await liveGroups(page)).find(([head]) => head === 'Going at the Rule')!
  const market = (name: string) => Number(LEFT_BOX_LIVE.find((row) => row.name === name)!.market)
  expect(names.map(market)).toEqual([...names.map(market)].sort((a, b) => b - a))
  const hands = names.map(liveHandOf)
  expect(hands.some((value, at) => value === 0 && hands.slice(at + 1).some((later) => later > 0)), 'the sort was reordered by the rule').toBe(true)
})

test('7b-29: one list: the default order, back from a sort and after a reload, keeps the rule', async ({ page }) => {
  await openLiveLeftBox(page)
  for (let press = 0; press < 3; press += 1) await liveHead(page).click()
  expect(await liveGroups(page)).toEqual(liveLeftBoxExpected())
  await page.reload()
  await expect(page.locator('.pricing-row')).toHaveCount(LEFT_BOX_LIVE.length)
  expect(await liveGroups(page)).toEqual(liveLeftBoxExpected())
})

for (const theme of ['light', 'dark'] as const) {
  for (const width of [1440, 820]) {
    test(`7b-30: every header label but Item is centered over its column in the one list at ${width} in ${theme}`, async ({ page }) => {
      await page.emulateMedia({ colorScheme: theme })
      await setViewport(page, { width, height: 900 })
      await open(page)
      await page.goto('/#/pricing')
      await expect(page.locator('.pricing-row').first()).toBeVisible()
      const heads = await headOffsets(page)
      for (const { column, off } of heads) {
        expect.soft(Math.abs(off), `${column}: label is ${off.toFixed(1)}px off`).toBeLessThanOrEqual(HEAD_CENTER_PX)
      }
      /* AT 820 THE LABELS LEFT TO CENTER ARE PRICE AND ITEM: Market and Lowest are one labelled line under the facts line, not columns (list notes item 16). */
      if (width === 820) {
        const measured = heads.map((one) => one.column)
        expect(measured, 'the Price label is measured at 820').toContain('price')
        expect(measured, 'no Market label is a column header at 820').not.toContain('market')
        expect(measured, 'no Lowest label is a column header at 820').not.toContain('low')
      }
    })
  }
}

for (const theme of ['light', 'dark'] as const) {
  for (const width of [1440, 820]) {
    test(`7b-31: one list Market, Lowest and Range 7d values are centered in their cell, the others have not moved, at ${width} in ${theme}`, async ({ page }) => {
      await page.emulateMedia({ colorScheme: theme })
      await setViewport(page, { width, height: 900 })
      await open(page)
      await page.goto('/#/pricing')
      await expect(page.locator('.pricing-row').first()).toBeVisible()
      const seen = await valueMeasures(page, width)
      if (width === 820) {
        /* AT 820 MARKET AND LOWEST ARE NOT CELLS (list notes item 16): `valueMeasures` leaves them out, no row draws either as a column beside the item,
           and what is left to hold is Price, which keeps its place. */
        expect(await refsBesideItem(page), 'Market and Lowest sit under the facts line, not in columns beside the item').toEqual([])
        expect(seen.some((m) => m.column.startsWith('price')), 'a Price value is measured at 820').toBe(true)
      } else {
        expect(seen.some((m) => m.column.startsWith('market'))).toBe(true)
      }
      for (const m of seen) {
        const column = m.column.split('#')[0]!
        if (['market', 'low', 'range'].includes(column)) {
          expect.soft(Math.abs(m.off), `${m.column}: value is ${m.off.toFixed(1)}px off its cell's center`).toBeLessThanOrEqual(VALUE_CENTER_PX)
        } else {
          expect.soft(Math.abs(m.left - KEPT_LEFT_PX[column]!), `${m.column}: value moved, ${m.left.toFixed(1)}px from the cell's left`).toBeLessThanOrEqual(VALUE_CENTER_PX)
          if (KEPT_RIGHT_ZERO.includes(column)) expect.soft(Math.abs(m.right), `${m.column}: value moved, ${m.right.toFixed(1)}px from the cell's right`).toBeLessThanOrEqual(VALUE_CENTER_PX)
        }
      }
    })
  }
}


/* THE LOCKED PILL TAKES THE HELD PILL'S SHAPE (pricing-suggest spec, section 10): no icon, `--bn-2` side padding, and its words
 * never clip. It clipped at 1440 and 820 in both themes before. A listing TCGplayer holds no copies of is the locked row. */
for (const theme of ['light', 'dark'] as const) {
  for (const width of [1440, 820]) {
    test(`the locked pill has no icon, --bn-2 side padding and no clipping at ${width} in ${theme}`, async ({ page }) => {
      await page.emulateMedia({ colorScheme: theme })
      await setViewport(page, { width, height: 900 })
      await open(page, {
        skus: [live(), live({ sku: '8608464', name: 'Dunsparce', standing: 'refused', skip: 'sold_out' })],
        counts: { considered: 2, offered: 1, deferred: 0, refused: 1 },
      })
      const pill = page.locator('.pricing-locked')
      await expect(pill, 'the sold-out listing draws its locked pill').toHaveCount(1)
      const seen = await pill.evaluate((el) => {
        const style = getComputedStyle(el)
        const probe = document.createElement('i')
        probe.style.width = 'var(--bn-2)'
        document.body.append(probe)
        const side = getComputedStyle(probe).width
        probe.remove()
        return {
          icons: el.querySelectorAll('svg').length,
          left: style.paddingLeft,
          right: style.paddingRight,
          side,
          sw: el.scrollWidth,
          cw: el.clientWidth,
          sh: el.scrollHeight,
          ch: el.clientHeight,
        }
      })
      expect.soft(seen.icons, 'the locked pill draws no icon').toBe(0)
      expect.soft([seen.left, seen.right], 'side padding is --bn-2').toEqual([seen.side, seen.side])
      expect.soft(seen.sw, `locked pill scrollWidth ${seen.sw} against clientWidth ${seen.cw}`).toBeLessThanOrEqual(seen.cw)
      expect.soft(seen.sh, `locked pill scrollHeight ${seen.sh} against clientHeight ${seen.ch}`).toBeLessThanOrEqual(seen.ch)
    })
  }
}

/* ---- A PRICE CHANGE SAYS WHAT IT SENT: each refused or left-out card is named with why, a count never claims more than TCGplayer took,
 * and a press never ends with nothing on screen. `refused` is `{sku, name, why}` on the apply's answer, and `left` is `sendguard.PriceNote`
 * on the send's, both as the routes answer them. */

/** More letters than a result line cuts by count, all narrow enough to fit it. */
const NARROW_NAME = 'Lillie illustration lilt - 120/159'

const TWO = () => [live(), live({ sku: '8608464', name: 'Dunsparce - 120/159', asking: '5.0000' })]

/** Everything on the screen but the list's own rows, so a card's name drawn on its row cannot answer for a notice. */
async function outsideList(page: Page): Promise<string> {
  return page.evaluate(() => {
    const copy = document.body.cloneNode(true) as HTMLElement
    copy.querySelectorAll('.pricing-list').forEach((node) => node.remove())
    return (copy.textContent ?? '').replace(/\s+/g, ' ')
  })
}

/** The card's name and the reason said within one notice's length of it. */
function named(name: string, why: RegExp): RegExp {
  return new RegExp(`${name}[^]{0,200}(${why.source})|(${why.source})[^]{0,200}${name}`, 'i')
}

for (const press of ['Send 1 Price to TCGplayer', 'Download File']) {
  test(`${press}: every price refused is named with why, and nothing is sent`, async ({ page }) => {
    const wire = await open(page, {
      apply: () => ({
        ok: true,
        exit_code: 0,
        wrote: false,
        console: 'not uploading\n  below the floor   1 SKU(s)   [below_floor]\nnothing to upload.',
        stamp: STAMP,
        revision: 'rev-after',
        refused: [{ sku: '8608859', name: 'Articuno - 161/159', why: 'below_floor' }],
      }),
    })
    await typePrice(page, '0.10')
    await page.getByRole('button', { name: press }).click()
    await expect.poll(() => wire.filter((row) => row.path.endsWith('/apply')).length).toBe(1)
    await expect.poll(() => outsideList(page), { message: 'the refused card is named with why' }).toMatch(named('Articuno', /floor|below|under|lowest|least/))
    await expect.poll(() => outsideList(page), { message: 'the screen says nothing was sent or written' }).toMatch(/nothing was (sent|written)|not sent|no file/i)
    expect(await outsideList(page), 'no price is called live').not.toMatch(/prices? (is|are) (now )?live/i)
    expect(wire.filter((row) => row.path.endsWith('/send'))).toHaveLength(0)
  })
}

/** One card goes and one does not: how the screen counts, and how it names the one that stayed. */
for (const stayed of [
  {
    what: 'one price the file refuses',
    refused: [{ sku: '8608464', name: 'Dunsparce - 120/159', why: 'below_floor' }],
    left: [] as Record<string, unknown>[],
    why: /floor|below|under|lowest|least/,
  },
  {
    what: 'one card TCGplayer holds no copy of',
    refused: [] as Record<string, unknown>[],
    left: [{ sku: '8608464', name: 'Dunsparce - 120/159', why: 'not_live', price: '4.00', live: null, shown: '5.00', copies: 0 }],
    why: /no cop|sold|not live|left out|not sent|holds no|holds none/,
  },
]) {
  test(`a send with ${stayed.what} counts what went and names the other`, async ({ page }) => {
    const wire = await open(page, {
      skus: TWO(),
      apply: () => ({ ok: true, exit_code: 0, wrote: true, console: 'wrote import.csv', stamp: STAMP, revision: 'rev-after', refused: stayed.refused }),
      send: () => ({ status: 200, over: { left: stayed.left } }),
    })
    await typePrice(page, '17.50')
    await typePrice(page, '4.00', 1)
    await page.getByRole('button', { name: 'Send 2 Prices to TCGplayer' }).click()
    await expect.poll(() => wire.filter((row) => row.path.endsWith('/send')).length).toBe(1)
    await expect.poll(() => outsideList(page), { message: 'the card that stayed is named with why' }).toMatch(named('Dunsparce', stayed.why))
    const said = await outsideList(page)
    expect(said, 'two prices were not sent').not.toMatch(/\b2 prices (are )?(now )?live/i)
    expect(said, 'the one that went is counted').toMatch(/\b(took|sent) 1\b|\b1\b[^.]{0,60}\b(live|sent)\b/i)
  })
}

test('a send TCGplayer takes in part never counts the rows it did not take', async ({ page }) => {
  const wire = await open(page, {
    skus: TWO(),
    send: () => ({
      status: 200,
      over: { published: { upload_id: 'u-1', rows: 2, accepted: 1, messages: [], pushed_at: '2026-09-24T12:00:00+00:00', published_at: '2026-09-24T12:00:05+00:00' } },
    }),
  })
  await typePrice(page, '17.50')
  await typePrice(page, '4.00', 1)
  await page.getByRole('button', { name: 'Send 2 Prices to TCGplayer' }).click()
  await expect.poll(() => wire.filter((row) => row.path.endsWith('/send')).length).toBe(1)
  await expect(pressLine(page)).toHaveText('')
  await expect.poll(() => outsideList(page), { message: 'the count is what TCGplayer took' }).toMatch(/\btook 1\b|\b1\b[^.]{0,60}\b(live|took|taken)\b/i)
  expect(await outsideList(page), 'two prices are not claimed').not.toMatch(/\b2 prices (are )?(now )?live/i)
})

const NEW_STAMP = '20260906-000002'

const NO_RUN_YET = { state: 'idle', step: null, done: 0, total: 0, note: null }

/** `Read What Is Live` as the server runs it: the fetch starts and answers at once, the status names the file, then the read
 *  is made. The status answers `before` until the press, then `status`: the client tells this press's run by its stamps. */
async function stubRead(page: Page, status: Record<string, unknown>, list?: Record<string, unknown>, before: Record<string, unknown> = NO_RUN_YET): Promise<string[]> {
  const asked: string[] = []
  let pressed = false
  await page.route(/\/pipeline\/live-export$/, async (route) => {
    pressed = true
    await route.fulfill({ status: 202, contentType: 'application/json', body: JSON.stringify({ state: 'running', step: 'listings', done: 0, total: 1, note: null }) })
  })
  await page.route(/\/pipeline\/prices\/refresh$/, async (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(pressed ? status : before) }),
  )
  await page.route(/\/pipeline\/markdowns$/, async (route) => {
    if (route.request().method() !== 'POST') return route.fallback()
    asked.push(route.request().postData() ?? '{}')
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(list ?? { ok: true, exit_code: 0, wrote: true, console: 'wrote worklist.csv', stamp: NEW_STAMP }),
    })
  })
  return asked
}

const READ_DONE = { state: 'done', step: null, done: 1, total: 1, note: { steps: { listings: { at: 2, ok: true, fetched: 'live-20260906-000002.csv' } } } }

/* The read a typed price starts takes the same settings, and with no list of reads it has only the read's own table. */
for (const list of [
  { what: '', fails: false },
  { what: ', with the list of reads failed', fails: true },
]) {
  test(`after its prices go live a read is closed, and the next price starts a new read${list.what}`, async ({ page }) => {
    let published = false
    const wire = await open(page, {
      asked: askedAs('undercut:15'),
      listFails: list.fails,
      pushed: () => (published ? { upload_id: 'u-1', rows: 1, accepted: 1, published_at: new Date().toISOString() } : null),
      send: () => {
        published = true
        return { status: 200 }
      },
    })
    const reads = await stubRead(page, READ_DONE)
    await pressOnePrice(page)
    await expect.poll(() => wire.filter((row) => row.path.endsWith('/send')).length).toBe(1)
    await expect(pressLine(page)).toHaveText('')
    /* THE FILE IS THE RECORD OF WHAT WENT, so it takes no press, and nothing on screen says nothing was sent. */
    const sentLine = sendCard(page).locator('.pricing-bar-says')
    await expect(sentLine, 'the send is confirmed').toHaveText('Sent 1 price to TCGplayer')
    await expect(sentLine, 'and no notice covers it').not.toHaveAttribute('data-off', 'true')
    await expect(page.getByRole('button', { name: 'Download File' }), 'Download File under a confirmed send').toBeDisabled()
    await expect(page.locator('body'), 'nothing says nothing was sent').not.toContainText(/nothing was sent/i)
    await typePrice(page, '19.00')
    const again = page.locator('.send-press')
    if ((await again.count()) > 0 && (await again.isEnabled())) await again.click()
    await expect.poll(() => reads.length, { message: 'a new read is asked, with no press on Read Again' }).toBeGreaterThan(0)
    expect(wire.filter((row) => row.path === APPLY_PATH), 'no second file is written on the read whose prices are live').toHaveLength(1)
    expect(posted(reads)[0], 'the read a typed price starts keeps the days, the percent and the cap').toMatchObject({ days: 14, percent: '15', cap: '1.00' })
  })
}

test('a typed price on a closed read whose rule gives no percent under starts no read', async ({ page }) => {
  let published = false
  const wire = await open(page, {
    asked: askedAs('markup:5'),
    pushed: () => (published ? { upload_id: 'u-1', rows: 1, accepted: 1, published_at: new Date().toISOString() } : null),
    send: () => {
      published = true
      return { status: 200 }
    },
  })
  await stubRead(page, READ_DONE)
  /* The press that starts a read's fetch, seen as the page makes it: the read itself is posted several answers later. */
  const fetches: string[] = []
  page.on('request', (request) => {
    if (request.method() === 'POST' && request.url().endsWith('/pipeline/live-export')) fetches.push(request.url())
  })
  await pressOnePrice(page)
  await expect.poll(() => wire.filter((row) => row.path.endsWith('/send')).length).toBe(1)
  await expect(sendCard(page).locator('.pricing-bar-says'), 'the read is closed').toHaveText('Sent 1 price to TCGplayer')
  /* The new read starts once the typed price is saved, so a second save, made after the first landed, is past that start. */
  for (const price of ['19.00', '19.50']) {
    const saved = page.waitForResponse((res) => res.request().method() === 'PUT' && res.url().endsWith('/pricing'))
    await typePrice(page, price)
    await saved
    await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))))
  }
  expect(fetches, 'no live read is fetched by a guess of the percent').toEqual([])
})

/* THE LATER CHECK'S RESULT. `markdown_outcomes` is what `do_sends` lists once a mark-down with no answer has been checked. The card it
 * names is in no row, so only the result can draw it. */
for (const staged of [true, false]) {
  test(`a later check that finds prices unchanged names the cards${staged ? ' and warns about Staged' : ' with no Staged warning'}`, async ({ page }) => {
    await open(page, {
      sends: () => ({
        ...SENDS_CLEAN,
        markdowns: { [STAMP]: 'not_live' },
        markdown_outcomes: [{ stamp: STAMP, state: 'not_live', unchanged: [{ sku: '999999', name: 'Zapdos ex - 202/165', live: '11.60' }], staged }],
      }),
    })
    await expect.poll(() => outsideList(page), { message: 'the card whose price did not change is named' }).toMatch(named('Zapdos', /did not change|not changed|unchanged|not live|did not go live/))
    const said = await outsideList(page)
    expect(/Staged/.test(said), 'the Staged warning').toBe(staged)
  })
}

test('a read that fails says so and why', async ({ page }) => {
  await open(page)
  const reads = await stubRead(page, READ_DONE, {
    ok: false,
    exit_code: 1,
    wrote: false,
    console: 'live export not found: live-20260906-000002.csv',
    stamp: null,
  })
  await page.getByRole('button', { name: 'Read Again' }).click()
  await expect.poll(() => reads.length).toBe(1)
  /* The command gave no reason of its own, so the screen blames neither the file nor the read of what is live. */
  await expect.poll(() => outsideList(page), { message: 'the screen says the read failed' }).toContain('The new prices were not worked out, and nothing was written.')
  await expect(page.locator('details', { hasText: 'What the server said' }).filter({ visible: true }), 'and why, under the server’s name').toContainText('live export not found')
  await goToRead(page, OTHER)
  expect(await outsideList(page), 'another read does not say it').not.toContain('live export not found')
  await goToRead(page, STAMP)
  await expect.poll(() => outsideList(page), { message: 'the read it was pressed on still says it' }).toContain('live export not found')
})

/* THE NOTE KEEPS THE STEPS OF THE RUN BEFORE, so a `listings` that worked may be an older run's (`pricerefresh.note_skip`). */
const SKIP_SAYS = 'A price refresh is already running, so this one was skipped.'
const OLDER_STEPS = { listings: { at: 1, ok: true, fetched: 'live-20260905-000001.csv' } }
const refreshEnded = (state: string, note: Record<string, unknown>) => ({ state, step: null, done: 1, total: 1, note })

/* EVERY SENTENCE HERE IS THE APP'S OWN, so it stands in the open and is never put under the server's name. */
for (const run of [
  {
    what: 'was skipped',
    status: { ...refreshEnded('failed', { steps: OLDER_STEPS }), skipped: { at: 1, message: SKIP_SAYS } },
    says: 'The live listings were not read because another refresh is running. Try again when it ends.',
  },
  { what: 'a restarted server does not hold', status: refreshEnded('idle', { steps: OLDER_STEPS }), says: 'The server restarted during the read.' },
  {
    what: 'is still running when the wait ends',
    status: { state: 'running', step: 'listings', done: 0, total: 1, note: { steps: OLDER_STEPS } },
    says: 'The live listings are still being read. Try again in a minute.',
  },
  /* The server gave no words, so none is put under its name. */
  {
    what: 'fails with no words from the server',
    status: refreshEnded('failed', { steps: { listings: { at: 2, ok: false, code: 'live_read_failed' } } }),
    says: 'Could not read what is live.',
  },
]) {
  test(`a live read that ${run.what} hands on no file from an earlier run`, async ({ page }) => {
    test.setTimeout(120_000)
    /* THE WAIT IS 600 ASKS A SECOND APART. Each one-second timer of the page fires at once, so every ask still happens. */
    await page.addInitScript(() => {
      const later = window.setTimeout.bind(window)
      window.setTimeout = ((run: TimerHandler, ms?: number, ...rest: unknown[]) => later(run, ms === 1000 ? 0 : ms, ...rest)) as typeof window.setTimeout
    })
    await open(page)
    const reads = await stubRead(page, run.status, undefined, refreshEnded('done', { steps: OLDER_STEPS }))
    await page.getByRole('button', { name: 'Read Again' }).click()
    await expect.poll(() => outsideList(page), { message: 'the screen says why nothing was read', timeout: 90_000 }).toContain(run.says)
    await expect(page.getByText(run.says).filter({ visible: true }).first(), 'the sentence is in the open').toBeVisible()
    await expect(page.getByText('What the server said'), 'the server is not said to have said it').toHaveCount(0)
    expect(reads, 'no read is made of the older file').toEqual([])
  })
}

for (const run of [
  {
    what: 'a later step of the refresh failed',
    status: refreshEnded('failed', { code: 'join_failed', message: 'One batch could not be joined.', steps: READ_DONE.note.steps }),
  },
  { what: 'another press was skipped beside it', status: refreshEnded('done', { skipped: { at: 1, message: SKIP_SAYS }, steps: READ_DONE.note.steps }) },
]) {
  test(`a live read that worked is used even when ${run.what}`, async ({ page }) => {
    await open(page)
    const reads = await stubRead(page, run.status)
    await page.getByRole('button', { name: 'Read Again' }).click()
    await expect.poll(() => reads.length, { message: 'the fetched listings are read' }).toBe(1)
    await expect(page, 'the new read is opened').toHaveURL(new RegExp(NEW_STAMP))
    expect(await outsideList(page), 'and the app is not said to have a problem').not.toContain('The app hit a problem')
  })
}

for (const list of [
  { what: 'cannot be had', fails: true },
  { what: 'comes back empty of any list', fails: 'no_body' },
] as const) {
  test(`a list of reads that ${list.what} never says nothing was read`, async ({ page }) => {
    await open(page, { listFails: list.fails })
    await expect.poll(() => outsideList(page), { message: 'the failure is named' }).toMatch(/could not (be )?(load|read)/i)
    expect(await outsideList(page), 'a read is on screen').not.toContain('Nothing read from TCGplayer yet')
  })
}

test('a batch left out of the list says why', async ({ page }) => {
  await open(page, {
    route: '/#/pricing',
    skipped: [{ run: 'run-20260901-a', code: 'box_reallocated', message: 'Its box number was deleted and used again, so its cards are another box.' }],
    runs: [{ run: 'run-20260901-a', box: 3, box_name: '', skus: 1 }],
  })
  await expect.poll(() => outsideList(page)).toContain('Box 3 could not be read')
  expect(await outsideList(page), 'the reason is there to read').toContain('deleted and used again')
})

/* THE FIELD TAKES DIGITS AND ONE DOT ONLY, so a bare dot is the text a person can leave in it that is no price. */
test('text that is not a price is not saved from the field', async ({ page }) => {
  const wire = await open(page, { skus: TWO() })
  await typePrice(page, '.')
  await typePrice(page, '4.00', 1)
  const saved = () =>
    wire
      .filter((row) => row.method === 'PUT')
      .map((row) => (row.body as { corpus: { skus: Record<string, { value?: string }> } }).corpus.skus)
  await expect.poll(() => saved().some((skus) => skus['8608464']?.value === '4.00'), { message: 'the second price is saved' }).toBe(true)
  expect(saved().map((skus) => skus['8608859']?.value), 'no save carries the dot').not.toContain('.')
  await expect(page.locator('.pricing-input').first(), 'the field does not keep it').not.toHaveValue('.')
})

/* ---- WHAT THE CHECK AFTER THE WAIT SAYS, and the presses around it. */

const WENT = '2026-09-24T12:00:05+00:00'
/** One result as `do_sends` lists it, for a card that is in no row. */
const checked = (live: string, was: string) => ({
  stamp: STAMP,
  state: 'live',
  at: WENT,
  unchanged: [{ sku: '999999', name: 'Zapdos ex - 202/165', live, was, sent: '12.00' }],
  staged: false,
})

/* EVERY SENTENCE OF A PRICE THAT DID NOT TAKE NAMES ITS PRICE CHANGE AND TIME, so it is not read of another send. */
const SENT_NAMED = 'In the price change sent at 2:25 PM, '
const stillOld = (live: string, sku: string, name: string) => ({ sku, name, live, was: '11.60', sent: '12.00' })
const ZAPDOS = 'Zapdos ex - 202/165'
for (const found of [
  { what: 'a price something else set', rows: [stillOld('13.00', '999999', ZAPDOS)], says: `${SENT_NAMED}${ZAPDOS} shows $13.00 at TCGplayer, not $12.00.` },
  { what: 'the price from before the send', rows: [stillOld('11.60', '999999', ZAPDOS)], says: `${SENT_NAMED}${ZAPDOS} did not change, still $11.60.` },
  {
    what: 'two prices from before the send',
    rows: [stillOld('11.60', '999999', ZAPDOS), stillOld('11.60', '999998', 'Moltres ex - 201/165')],
    says: `${SENT_NAMED}2 prices did not change.`,
  },
]) {
  test(`a later check that finds ${found.what} says which`, async ({ page }) => {
    await page.clock.setFixedTime('2026-09-24T19:30:00+00:00')
    const result = { ...checked('11.60', '11.60'), sent_at: '2026-09-24T19:25:00+00:00', unchanged: found.rows }
    await open(page, { at: '2026-09-24T19:29:00+00:00', sends: () => ({ ...SENDS_CLEAN, markdown_outcomes: [result] }) })
    await expect.poll(() => outsideList(page)).toContain(found.says)
  })
}

/* AN UNREAD RESULT NAMES NO CARD, and that is not "every price is live". A second read that took all its prices does not swallow it. */
/* The time named is the send's (`sent_at`), never the check's (`at`). The page's clock and zone are fixed, so 19:25Z is 2:25 PM today. */
const SENT_FIRST = '2026-09-24T19:25:00+00:00'
const SENT_LATER = '2026-09-24T19:28:00+00:00'

for (const unread of [
  { what: 'one price change', second: {}, says: 'Banchi could not read the price change sent at 2:25 PM. Check its prices on TCGplayer.' },
  {
    what: 'two price changes',
    second: { unread: true },
    says: 'Banchi could not read 2 price changes, the first sent at 2:25 PM. Check their prices on TCGplayer.',
  },
  {
    what: 'one price change, beside two that show prices something else set,',
    second: { unchanged: [stillOld('13.00', '999999', ZAPDOS)] },
    first: { unchanged: [stillOld('13.00', '999998', 'Moltres ex - 201/165')] },
    says: '2 cards do not show the price sent, the first sent at 2:25 PM. Banchi could not read a price change.',
    listed: 'Banchi could not read the price change sent at 2:25 PM. Check its prices on TCGplayer.',
  },
]) {
  test(`a check that could not read what ${unread.what} sent says when, beside a read that took every price`, async ({ page }) => {
    await page.clock.setFixedTime('2026-09-24T19:30:00+00:00')
    const result = { state: 'live', at: '2026-09-24T19:29:00+00:00', unchanged: [], staged: false }
    await open(page, {
      route: '/#/pricing',
      at: '2026-09-24T19:29:00+00:00',
      sends: () => ({
        ...SENDS_CLEAN,
        markdown_outcomes: [
          { ...result, stamp: OTHER, sent_at: SENT_LATER, ...unread.second },
          { ...result, stamp: STAMP, sent_at: SENT_FIRST, unread: true, ...unread.first },
        ],
      }),
    })
    await expect.poll(() => outsideList(page)).toContain(unread.says)
    expect(await outsideList(page), 'no price is claimed live').not.toMatch(/(is|are) live/i)
    if (unread.listed !== undefined) {
      await page.getByRole('button', { name: 'Show 2 Cards' }).click()
      await expect(page.locator('.send-names .send-more'), 'the list holds the time and the next step').toHaveText(unread.listed)
    }
  })
}

/* A NEW SEND LEAVES A NEW RECEIPT, answered or refused: the earlier check's result goes with the old one, and the new wait gets its timer.
   The second status read is that timer's: it answers due, so the screen asks what is live. */
for (const next of [
  { what: 'an answered send', send: { status: 200 } },
  { what: 'a refused send', send: { status: 409, code: 'send_rolled_back' } },
]) {
  test(`after ${next.what} the earlier check's result is gone and the new wait is checked`, async ({ page }) => {
    let pressed = false
    let reads = 0
    const wire = await open(page, {
      send: () => {
        pressed = true
        return next.send
      },
      sends: () => {
        if (!pressed) return { ...SENDS_CLEAN, markdown_outcomes: [{ ...checked('11.60', '11.60'), state: 'not_live' }] }
        reads += 1
        return { ...SENDS_CLEAN, check_at: '2026-09-24T12:00:01+00:00', due: reads > 1 }
      },
      liveCheck: () => ({ status: 200 }),
    })
    await expect(sendCard(page).getByText(HELD_SAYS), 'precondition: the earlier result is on screen').toBeVisible()
    await pressOnePrice(page)
    await expect.poll(() => count(wire, '/send')).toBe(1)
    await expect(sendCard(page).getByText(HELD_SAYS), 'the earlier result left with its receipt').toHaveCount(0)
    await expect.poll(() => count(wire, '/pipeline/live-check'), { message: 'the new wait has its timer, so the check is asked' }).toBeGreaterThan(0)
  })
}

test('a press that TCGplayer took in part gives way to the check once the check has news', async ({ page }) => {
  const wire = await open(page, {
    skus: TWO(),
    sends: () => ({ ...SENDS_CLEAN, markdown_outcomes: [checked('11.60', '11.60')] }),
    send: () => ({
      status: 200,
      over: { published: { upload_id: 'u-1', rows: 2, accepted: 1, messages: [], pushed_at: WENT, published_at: WENT } },
    }),
  })
  await typePrice(page, '17.50')
  await typePrice(page, '4.00', 1)
  await page.getByRole('button', { name: 'Send 2 Prices to TCGplayer' }).click()
  await expect.poll(() => count(wire, '/send')).toBe(1)
  await expect(toastSaying(page, '1 price is live'), 'the press has answered').toBeVisible()
  await expect(sendCard(page), 'the check names the card').toContainText('did not change')
  await expect(sendCard(page), 'the press result no longer stands over it').not.toContainText('TCGplayer took 1 of')
})

/* The good result under a warning goes with it, or it comes up once the warning is gone. */
for (const dismissed of [
  { what: 'takes the result away', status: 200, under: [{ stamp: OTHER, state: 'live', at: WENT, unchanged: [], staged: false }] },
  { what: 'that fails keeps the result and says so', status: 503, under: [] },
]) {
  test(`Dismiss on a check's result ${dismissed.what}`, async ({ page }) => {
    const posted: string[] = []
    const listed = [...dismissed.under, checked('11.60', '11.60')]
    const wire = await open(page, {
      route: '/#/pricing',
      sends: () => ({ ...SENDS_CLEAN, markdown_outcomes: listed.filter((one) => !posted.includes(one.stamp)) }),
      dismiss: () => dismissed.status,
    })
    page.on('response', (answer) => {
      const stamp = /\/markdowns\/([^/]+)\/dismiss$/.exec(answer.url())?.[1]
      if (stamp !== undefined && answer.ok()) posted.push(stamp)
    })
    const end = page.locator('.send-unread')
    const line = end.getByText('did not change')
    await expect(line).toBeVisible()
    await end.getByRole('button', { name: 'Dismiss' }).click()
    await expect.poll(() => wire.filter((row) => row.path === `/pipeline/markdowns/${STAMP}/dismiss`).length, { message: 'the dismiss is posted' }).toBe(1)
    if (dismissed.status === 200) {
      await expect.poll(() => wire.filter((row) => row.path === `/pipeline/markdowns/${OTHER}/dismiss`).length, { message: 'the dismiss of the good result is posted too' }).toBe(1)
      await expect(line, 'the result is gone').toHaveCount(0)
      await expect(page.locator('body'), 'the good result does not come up in its place').not.toContainText(/(is|are) live/)
      return
    }
    await expect(toastSaying(page, 'Banchi could not dismiss this result. It stays here.')).toBeVisible()
    await expect(line, 'the result stays').toBeVisible()
  })
}

test('a held send the check finds live still names the card the press left out', async ({ page }) => {
  let pressed = false
  let word = 'unknown'
  await open(page, {
    send: () => {
      pressed = true
      return { status: 409, code: 'send_unknown', data: { left: [{ sku: '8608464', name: 'Dunsparce - 120/159', why: 'not_live' }] } }
    },
    sends: () => (pressed ? sendsSaying(word) : SENDS_CLEAN),
    liveCheck: () => ({ status: 200 }),
  })
  await pressOnePrice(page)
  await expect(checkButton(page), 'the send is held').toBeVisible()
  word = 'live'
  await checkButton(page).click()
  await expect.poll(() => outsideList(page), { message: 'the card left out is named once the hold is gone' }).toContain(
    'Dunsparce - 120/159 was left out: no copy is live now.',
  )
})

test('a price file that moved under the press sends nothing, says so, and takes the saved prices again', async ({ page }) => {
  const wire = await open(page, {
    apply: () => ({ ok: true, exit_code: 0, wrote: false, moved: true, console: 'REFUSED', stamp: STAMP, revision: 'rev-moved' }),
    corpusRevisionAfterApply: 'rev-moved',
    answersAfterApply: { '8608859': { value: '25.00' } },
  })
  await pressOnePrice(page)
  await expect(sendCard(page)).toContainText('The saved prices changed, so nothing was sent.')
  await expect(sendCard(page), 'the card another tab repriced is named').toContainText('Articuno - 161/159: priced after this read, now goes at $25.00.')
  expect(count(wire, '/send'), 'nothing is sent').toBe(0)
  const pressed = wire.find((row) => row.path.endsWith('/apply'))?.body as { revision?: string } | undefined
  expect(pressed?.revision, 'the press names the digest of this screen’s own save of the typed price, so the server can refuse it').toBe('rev-2')

  const puts = () => wire.filter((row) => row.method === 'PUT')
  const before = puts().length
  await typePrice(page, '19.99')
  await expect.poll(() => puts().length, { message: 'the next save reached the server' }).toBeGreaterThan(before)
  expect((puts().at(-1)?.body as { revision?: string }).revision, 'the next save names the digest of the prices read again').toBe('rev-moved')
  expect(count(wire, '/apply'), 'one press writes the file once').toBe(1)
})

test('a new read that fails after a price is typed keeps the price, and Try Again sends nothing', async ({ page }) => {
  const wire = await open(page)
  const reads = await stubRead(page, READ_DONE, { ok: false, exit_code: 1, wrote: false, console: 'live export not found', stamp: null })
  await pressOnePrice(page)
  await expect(toastSaying(page, '1 price is live')).toBeVisible()
  /* No pointer: the toast can lie over the row. */
  const field = page.locator('.pricing-input').first()
  await field.fill('19.00')
  await field.blur()
  await expect(sendCard(page), 'the failed read is said where the press was').toContainText('Your price is kept, not sent.')
  await sendCard(page).getByRole('button', { name: 'Try again' }).click()
  await expect.poll(() => reads.length, { message: 'Try again asks for the read again' }).toBe(2)
  expect(count(wire, '/send'), 'nothing was sent again').toBe(1)
})

/* THE SIGN-IN IS WHY THE NEW READ STOPPED: the notice above says it and has the presses, and the bar says the price is kept. */
test('a new read that a missing sign-in stops after a price is typed says the price is kept', async ({ page }) => {
  await open(page)
  await stubRead(page, READ_DONE)
  await page.route(/\/pipeline\/live-export$/, (route) =>
    route.fulfill({ status: 409, contentType: 'application/json', body: JSON.stringify({ error: { code: 'tcg_cookie_missing', message: 'No session.' } }) }),
  )
  await pressOnePrice(page)
  await expect(toastSaying(page, '1 price is live')).toBeVisible()
  /* No pointer: the toast can lie over the row. */
  const field = page.locator('.pricing-input').first()
  await field.fill('19.00')
  await field.blur()
  const above = page.locator('.bn-status-slot > .bn-notice').filter({ hasText: 'No usable TCGplayer sign-in is saved' })
  await expect(above, 'control: the notice above says why the read stopped').toHaveCount(1)
  await expect(sendCard(page), 'the bar says the typed price is kept').toContainText('Your price is kept, not sent.')
  await expect(sendCard(page).getByRole('button', { name: /try again/i }), 'and draws no press of its own').toHaveCount(0)
})

/* A PICKED FILE THE BROWSER CANNOT READ is said as the file's fault, never as the app's. */
test('a picked file that cannot be read says so, and not that the app has a problem', async ({ page }) => {
  await open(page)
  await page.evaluate(() => {
    FileReader.prototype.readAsText = function (this: FileReader) {
      queueMicrotask(() => this.onerror?.(new ProgressEvent('error') as ProgressEvent<FileReader>))
    }
  })
  await page.getByRole('button', { name: 'Change' }).click()
  await page.locator('.pricing-file').setInputFiles({ name: 'export.csv', mimeType: 'text/csv', buffer: Buffer.from('a,b\n') })
  await page.getByRole('button', { name: 'Read this file' }).click()
  const said = page.locator('.pricing-sheet-trouble')
  await expect(said).toContainText('That file could not be read.')
  await expect(said).not.toContainText('The app hit a problem')
})

/* THE CHECK'S RESULT NAMES EVERY CARD THAT NEVER WENT, after a reload too: the status is all this page has. */
const stayedResult = (stamp: string, left: Record<string, unknown>[]) => ({ stamp, state: 'live', at: WENT, unchanged: [], staged: false, left: left.length, left_rows: left })
const pricedAfter = (name: string, kept: string | null, sku = '999999') => ({ sku, name, why: 'priced_after', kept })

/* A CARD LEFT OUT IS A WARNING: the sentence counts it, and its reason is in the list, one card too. */
for (const card of [
  { what: 'with the price it keeps', kept: '25.00', why: 'priced after this read, $25.00 kept', over: { sent_at: SENT_FIRST }, says: 'The price change sent at 2:25 PM is live. 1 card was not sent.' },
  { what: 'with no kept price', kept: null, why: 'priced after this read', over: {}, says: 'The price change is live. 1 card was not sent.' },
  { what: 'of a price change that did not go live', kept: null, why: 'priced after this read', over: { state: 'not_live', sent_at: SENT_FIRST }, says: '1 card was not sent.' },
  { what: 'and one under the floor with its figure', kept: null, why: 'under the $0.49 floor', over: { left_rows: [{ sku: '999999', name: 'Zapdos ex - 202/165', why: 'below_floor' }] }, says: 'The price change is live. 1 card was not sent.' },
]) {
  test(`a check result names a card priced after the read ${card.what}`, async ({ page }) => {
    await page.clock.setFixedTime('2026-09-24T19:30:00+00:00')
    const result = { ...stayedResult(STAMP, [pricedAfter('Zapdos ex - 202/165', card.kept)]), ...card.over }
    await open(page, { at: '2026-09-24T19:29:00+00:00', sends: () => ({ ...SENDS_CLEAN, markdown_outcomes: [result] }) })
    await expect.poll(() => outsideList(page)).toContain(card.says)
    if (result.state !== 'live') expect(await outsideList(page), 'no price is claimed live').not.toMatch(/(is|are) live/)
    await expect(sendCard(page).locator('.bn-notice', { hasText: 'was not sent' }), 'the result is a warning').toHaveClass(/bn-notice-warn/)
    await sendCard(page).getByRole('button', { name: 'Show 1 Card' }).click()
    const row = sendCard(page).locator('.send-names li', { hasText: 'Zapdos ex - 202/165' })
    await expect(row.locator('.send-figure'), 'the reason of the card').toHaveText(card.why)
    await expect(row).toBeVisible()
  })
}

/* THE LIST IS NEWEST FIRST: the card both reads left out is one card, with the newer read's figures. */
test('check results for two reads count every card not sent once, and list each by name', async ({ page }) => {
  await page.clock.setFixedTime('2026-09-24T19:30:00+00:00')
  await open(page, {
    at: '2026-09-24T19:29:00+00:00',
    route: '/#/pricing',
    sends: () => ({
      ...SENDS_CLEAN,
      markdown_outcomes: [
        { ...stayedResult(STAMP, [pricedAfter('Zapdos ex - 202/165', '25.00', '999999')]), sent_at: SENT_LATER },
        { ...stayedResult(OTHER, [pricedAfter('Zapdos ex - 202/165', '19.00', '999999'), pricedAfter('Moltres ex - 201/165', null, '999998')]), sent_at: SENT_FIRST },
      ],
    }),
  })
  await expect.poll(() => outsideList(page)).toContain('2 price changes, the first sent at 2:25 PM, are live. 2 cards were not sent.')
  const show = page.getByRole('button', { name: 'Show 2 Cards' })
  await expect(show, 'the cards of both reads are listed').toBeVisible()
  await show.click()
  const zapdos = page.locator('.send-names li', { hasText: 'Zapdos ex - 202/165' })
  await expect(zapdos, 'the card both reads left out is listed once').toHaveCount(1)
  await expect(zapdos.locator('.send-figure')).toHaveText('priced after this read, $25.00 kept')
  await expect(page.locator('.send-names li', { hasText: 'Moltres ex - 201/165' })).toBeVisible()
})

/* ONE UNCHANGED PRICE AND LEFT-OUT CARDS, from two reads: the newer one, with only cards left out, is not hidden. Where
   both name one card, it is listed once, said with the newer read's reason alone, and not counted among the others. */
for (const beside of [
  {
    what: 'a left-out card beside an unchanged price is counted and listed with its reason',
    leftOut: [pricedAfter('Moltres ex - 201/165', null, '999998')],
    says: 'Zapdos ex - 202/165 did not change, still $11.60. 1 card was not sent.',
    cards: 'Show 2 Cards',
    figures: [['Zapdos ex - 202/165', 'still $11.60'], ['Moltres ex - 201/165', 'priced after this read']],
  },
  {
    what: 'a card a newer press left out is listed once, with that reason alone, and the other card is counted as other',
    leftOut: [pricedAfter('Zapdos ex - 202/165', null), pricedAfter('Moltres ex - 201/165', null, '999998')],
    says: 'Zapdos ex - 202/165 was left out: priced after this read. 1 other card was not sent.',
    cards: 'Show 2 Cards',
    figures: [['Zapdos ex - 202/165', 'priced after this read'], ['Moltres ex - 201/165', 'priced after this read']],
  },
]) {
  test(beside.what, async ({ page }) => {
    await open(page, {
      route: '/#/pricing',
      sends: () => ({ ...SENDS_CLEAN, markdown_outcomes: [stayedResult(OTHER, beside.leftOut), checked('11.60', '11.60')] }),
    })
    await expect.poll(() => outsideList(page)).toContain(beside.says)
    await page.getByRole('button', { name: beside.cards }).click()
    for (const [name, figure] of beside.figures) {
      const row = page.locator('.send-names li', { hasText: name })
      await expect(row, `${name} is listed once`).toHaveCount(1)
      await expect(row.locator('.send-figure')).toHaveText(figure!)
    }
  })
}

/* A REASON THAT WRAPS sits right under its own card's name, with a rule before the next card. */
test('a long reason in a check result reads as its own card\u2019s', async ({ page }) => {
  const long = (name: string, sku: string) => ({ sku, name: `${name} Special Illustration Rare`, why: 'live_moved', live: '1234.56', shown: '1200.00' })
  await open(page, {
    route: '/#/pricing',
    sends: () => ({ ...SENDS_CLEAN, markdown_outcomes: [stayedResult(STAMP, [long('Zapdos ex - 202/165', '999999'), long('Moltres ex - 201/165', '999998')])] }),
  })
  await page.getByRole('button', { name: 'Show 2 Cards' }).click()
  const rows = page.locator('.send-names li', { hasText: 'Special Illustration Rare' })
  await expect(rows).toHaveCount(2)
  const name = (await rows.first().locator('.send-name').boundingBox())!
  const reason = (await rows.first().locator('.send-figure').boundingBox())!
  expect(reason.y, 'PRECONDITION: the reason wraps under the name').toBeGreaterThanOrEqual(name.y + name.height - 1)
  expect.soft(reason.y - (name.y + name.height), 'pixels between the name and its wrapped reason').toBeLessThanOrEqual(0.5)
  await expect.soft(rows.nth(1), 'a rule before the next card').toHaveCSS('border-top-width', '1px')
})

/* D313: a timer draws the result, so the press row holds its height before there is one. The result has a row of its own
   under the presses at every width, and no result of the code grows it: a crowded one counts its cards, a long name is
   cut, and the list holds the rest. */
const LEFT_OUT = { ...stayedResult(STAMP, [pricedAfter('Moltres ex - 201/165', null)]), unread: true, sent_at: SENT_FIRST }
const LONG_CARD = 'Zapdos ex Special Illustration Rare Full Art Alternate '.repeat(4).trim()
const notTaken = (sku: string) => ({ sku, name: LONG_CARD, live: '1234.56', was: '1100.00', sent: '1200.00' })
/* THE LONGEST: two price changes sent yesterday, each with prices that TCGplayer does not show, a sent file nobody could
   read, a Staged upload and cards never sent. Every count is three figures. */
const SENT_YESTERDAY = '2026-09-23T19:25:00+00:00'
const LONGEST = [STAMP, OTHER].map((stamp, at) => ({
  ...stayedResult(
    stamp,
    Array.from({ length: 60 }, (_, i) => pricedAfter('Moltres ex - 201/165', null, String(800000 + at * 100 + i))),
  ),
  sent_at: SENT_YESTERDAY,
  unchanged: Array.from({ length: 60 }, (_, i) => notTaken(String(900000 + at * 100 + i))),
  staged: true,
  unread: true,
}))
/* One unchanged card with a long name and nothing else to say. */
const ONE_LONG_NAME = [{ ...stayedResult(STAMP, []), sent_at: SENT_FIRST, unchanged: [notTaken('999999')] }]

/** The left edge, top and width of each press drawn on the send card's row. A narrow page folds Download and Refresh
 *  behind More, so there the row draws Send and More. */
async function pressBoxes(page: Page): Promise<Record<string, { x: number; y: number; width: number }>> {
  const row = page.locator('.send-act')
  const presses = {
    Send: row.locator('.pricing-emit'),
    More: row.locator('.send-more-press'),
    Download: row.getByRole('button', { name: 'Download' }),
    Refresh: row.getByRole('button', { name: 'Refresh' }),
  }
  const boxes: Record<string, { x: number; y: number; width: number }> = {}
  for (const [name, press] of Object.entries(presses)) {
    if (!(await press.isVisible())) continue
    const { x, y, width } = (await press.boundingBox())!
    boxes[name] = { x, y, width }
  }
  return boxes
}

for (const held of [
  ...[1200, 1280, 1440, 820].map((width) => ({ width, what: 'an unread price change with a left-out card', outcomes: [LEFT_OUT] as object[], says: /Banchi could not read/ })),
  ...[1200, 1280, 1440, 820].map((width) => ({ width, what: 'the longest check result of the code', outcomes: LONGEST as object[], says: /Banchi could not read/ })),
  ...[1280, 820].map((width) => ({ width, what: 'a check result with a very long card name', outcomes: ONE_LONG_NAME as object[], says: /shows/ })),
]) {
  test(`${held.what} does not grow the press row (${held.width})`, async ({ page }) => {
    await setViewport(page, { width: held.width, height: 900 })
    await page.clock.setFixedTime('2026-09-24T19:30:00+00:00')
    let found = false
    await open(page, {
      route: '/#/pricing',
      at: '2026-09-24T19:29:00+00:00',
      sends: () => ({
        ...SENDS_CLEAN,
        markdown_outcomes: found ? held.outcomes : [],
      }),
    })
    const row = page.locator('.send-act')
    await expect(row.locator('.pricing-emit'), 'PRECONDITION: the send card is drawn').toBeVisible()
    await settleFonts(page)
    const before = (await row.boundingBox())!.height
    const pressesBefore = await pressBoxes(page)
    expect(Object.keys(pressesBefore), 'PRECONDITION: the presses this width draws').toEqual(held.width === 820 ? ['Send', 'More'] : ['Send', 'Download', 'Refresh'])
    const priceBox = page.locator('.pricing-input').first()
    const priceBefore = (await priceBox.boundingBox())!.y
    found = true
    await page.reload()
    const said = row.locator('.send-why', { hasText: held.says })
    await expect(said, 'PRECONDITION: the result is in the press row').toBeVisible()
    await settleFonts(page)
    const send = (await row.locator('.pricing-emit').boundingBox())!
    const words = (await said.boundingBox())!
    expect.soft(words.y, 'the result is on a row under the presses').toBeGreaterThanOrEqual(send.y + send.height - 0.5)
    expect.soft(Math.abs((await row.boundingBox())!.height - before), 'pixels the press row grew').toBeLessThanOrEqual(0.5)
    for (const [name, box] of Object.entries(await pressBoxes(page))) {
      for (const side of ['x', 'y', 'width'] as const) {
        expect.soft(Math.abs(box[side] - pressesBefore[name]![side]), `pixels ${name} changed in ${side}`).toBeLessThanOrEqual(0.5)
      }
    }
    const price = (await priceBox.boundingBox())!
    expect.soft(Math.abs(price.y - priceBefore), 'pixels the first price box moved').toBeLessThanOrEqual(0.5)
    /* On a desk the result's presses stand clear of Send above and of the block under the row. */
    if (held.width !== 820) {
      const under = (await page.locator('.send-act + *').first().boundingBox())!.y
      const presses = row.locator('.send-unread > .bn-btn, .send-unread > .bn-icon-btn')
      expect(await presses.count(), 'PRECONDITION: the result has a press').toBeGreaterThan(0)
      for (const press of await presses.all()) {
        const box = (await press.boundingBox())!
        expect.soft(box.y - (send.y + send.height), 'pixels between Send and a press of the result').toBeGreaterThanOrEqual(1.5)
        expect.soft(under - (box.y + box.height), 'pixels between a press of the result and the block under the row').toBeGreaterThanOrEqual(1.5)
      }
    }
    /* At 820 the bar is taller, so only the two desk sizes hold the first price box on the first screen. */
    if (held.width === 1280 || held.width === 1440) {
      expect.soft(price.y + price.height, 'the first price box ends on the first screen, 900 high').toBeLessThanOrEqual(900)
    }
    if (held.what.includes('very long card name')) {
      const name = row.locator('.send-card-name')
      await expect(name, 'the line names the card').toHaveCount(1)
      await expect.soft(name, 'the cut name stands whole in its title').toHaveAttribute('title', LONG_CARD)
      expect.soft(await name.evaluate((el) => el.scrollWidth > el.clientWidth), 'the name is cut in the line').toBe(true)
      await row.getByRole('button', { name: 'Show 1 Card' }).click()
      await expect.soft(row.locator('.send-names .send-name'), 'the list says the name whole').toHaveText(LONG_CARD)
    }
  })
}

/* A SHORT LAST SEND HOLDS SEND AND SAYS SO beside the presses (R14). The sentence comes with a status read, so no press may
   change its left edge or its width when it comes or goes. */
for (const width of [1280, 1440]) {
  for (const result of [false, true]) {
    test(`Deal with your last send first keeps Send, Download and Refresh in place, ${result ? 'with' : 'without'} a check result (${width})`, async ({ page }) => {
      await setViewport(page, { width, height: 900 })
      let short = false
      const missing = [{ sku: '8608459', name: 'Dunsparce', sent: 3, found: 0 }]
      await open(page, {
        route: '/#/pricing',
        sends: () => ({
          ...SENDS_CLEAN,
          sends: short ? [sendSummary({ state: 'short', check: { export: 'live.csv', found: 0, expected: 3, missing } })] : [],
          markdown_outcomes: result ? [LEFT_OUT] : [],
        }),
      })
      const row = page.locator('.send-act')
      const sentence = row.getByText('Deal with your last send first.')
      const measure = async (comes: boolean) => {
        short = comes
        await page.reload()
        await expect(row.locator('.pricing-emit'), 'PRECONDITION: the send card is drawn').toBeVisible()
        await expect(row.getByText('Banchi could not read the price change'), 'PRECONDITION: the check result is as the case says').toHaveCount(result ? 1 : 0)
        await expect(sentence, 'PRECONDITION: the sentence is there only beside a short send').toHaveCount(comes ? 1 : 0)
        await settleFonts(page)
        const boxes = await pressBoxes(page)
        expect(Object.keys(boxes), 'PRECONDITION: the presses this width draws').toEqual(['Send', 'Download', 'Refresh'])
        return boxes
      }
      const without = await measure(false)
      for (const comes of [true, false]) {
        const now = await measure(comes)
        for (const [name, box] of Object.entries(now)) {
          for (const side of ['x', 'width'] as const) {
            expect.soft(Math.abs(box[side] - without[name]![side]), `pixels ${name} changed in ${side} when the sentence ${comes ? 'came' : 'went'}`).toBeLessThanOrEqual(0.5)
          }
        }
      }
    })
  }
}

/* A FAILURE LONGER THAN THE READ'S WORDS wraps inside its cell, never over the presses beside it. */
test('a long failed read stays inside its cell', async ({ page }) => {
  await open(page, { listFails: true })
  const failed = { at: 2, ok: false, code: 'join_failed', message: 'One batch could not be joined.' }
  await stubRead(page, refreshEnded('failed', { steps: { listings: failed } }))
  await page.getByRole('button', { name: 'Read Again' }).click()
  const trouble = page.locator('.pricing-line-trouble')
  await expect(trouble).toContainText('What the server said')
  await settleFonts(page)
  const wider = await trouble.evaluate((el) => {
    const line = el as HTMLElement
    line.style.whiteSpace = 'nowrap'
    const over = line.scrollWidth > line.clientWidth
    line.style.whiteSpace = ''
    return over
  })
  expect(wider, 'PRECONDITION: on one line the failure is wider than its cell').toBe(true)
  const cell = (await page.locator('.pricing-line-cell').boundingBox())!
  const disclosure = (await trouble.locator('summary').boundingBox())!
  expect(disclosure.x + disclosure.width - (cell.x + cell.width), 'pixels the failure runs past its cell').toBeLessThanOrEqual(0.5)
})

test('a read from an earlier day still shows another read\u2019s warning', async ({ page }) => {
  await open(page, {
    at: new Date(Date.now() - 3 * 86_400_000).toISOString(),
    sends: () => ({ ...SENDS_CLEAN, markdown_outcomes: [{ ...checked('11.60', '11.60'), stamp: OTHER }] }),
  })
  await expect(sendCard(page).getByRole('button', { name: 'Read Again' }), 'the stale bar is drawn').toBeVisible()
  await expect(sendCard(page)).toContainText('Zapdos ex - 202/165 did not change')
})

test('Read Again after TCGplayer moved a price carries the typed price to the new read', async ({ page }) => {
  const answers: Record<string, { value: string }> = {}
  await open(page, {
    answers,
    send: () => ({ status: 409, code: 'price_refused', data: { refused: [{ sku: '8608859', name: 'Articuno - 161/159', why: 'live_moved', live: '30.00', shown: '20.00' }] } }),
  })
  await stubRead(page, READ_DONE)
  await typePrice(page, '17.50')
  answers['8608859'] = { value: '17.50' }
  await page.getByRole('button', { name: 'Send 1 Price to TCGplayer' }).click()
  await expect(sendCard(page)).toContainText('Articuno - 161/159: TCGplayer shows $30.00 now, not $20.00.')
  await sendCard(page).getByRole('button', { name: 'Read Again' }).click()
  await expect(page, 'the new read is opened').toHaveURL(new RegExp(NEW_STAMP))
  await expect(page.getByRole('button', { name: 'Send 1 Price to TCGplayer' }), 'the typed price rides on the new read').toBeEnabled()
})

/* "WILL NOT GO" IS SAID ONLY OF A CARD THE NEXT PRESS LEAVES BEHIND. A card it carries at the saved price goes at a new price. */
test('a moved price file counts the cards the next press carries apart from the card it leaves', async ({ page }) => {
  const wire = await open(page, {
    skus: [...TWO(), live({ sku: '8608000', name: 'Kled' }), live({ sku: '8608001', name: 'Iono' })],
    apply: () => ({ ok: true, exit_code: 0, wrote: false, moved: true, console: 'REFUSED', stamp: STAMP, revision: 'rev-moved' }),
    corpusRevisionAfterApply: 'rev-moved',
    /* Iono was saved by another tab as a card with no market price, which the apply does not read. */
    answersAfterApply: {
      '8608859': { value: '25.00' },
      '8608464': { value: '26.00' },
      '8608000': { value: 'unlisted' },
      '8608001': { value: '4.00', channel: 'unknown' },
    },
  })
  for (const row of [0, 1, 2, 3]) await typePrice(page, '17.50', row)
  await page.getByRole('button', { name: 'Send 4 Prices to TCGplayer' }).click()
  await expect(sendCard(page)).toContainText('The saved prices changed, so nothing was sent. Check them and press again. 2 cards go at new prices. 2 other cards will not go.')
  await expect(page.getByRole('button', { name: 'Send 2 Prices to TCGplayer' }), 'PRECONDITION: the next press carries two of the four').toBeEnabled()
  await sendCard(page).getByRole('button', { name: 'Show 4 Cards' }).click()
  for (const [name, figure] of [
    ['Articuno - 161/159', 'priced after this read, now goes at $25.00'],
    ['Dunsparce - 120/159', 'priced after this read, now goes at $26.00'],
    ['Kled', 'kept off TCGplayer after this read'],
    ['Iono', 'saved as a card with no market price, which a price change does not carry'],
  ]) {
    await expect(sendCard(page).locator('.send-names li', { hasText: name! }).locator('.send-figure'), `the reason of ${name}`).toHaveText(figure!)
  }
  expect(count(wire, '/send'), 'nothing is sent').toBe(0)
})

/* ANOTHER TAB SAVES A PRICE OF A CARD THE STOPPED PRESS DID NOT CARRY. It is named as the next press takes it: above its live
   price it goes and is counted, under it it stays, with why. */
const THREE = () => [...TWO(), live({ sku: '8608000', name: 'Kled' })]
const movedFile = { ok: true, exit_code: 0, wrote: false, moved: true, console: 'REFUSED', stamp: STAMP, revision: 'rev-moved' }
const NOTHING_SENT = 'The saved prices changed, so nothing was sent. Check them and press again.'
const listed = (page: Page, name: string) => sendCard(page).locator('.send-names li', { hasText: name }).locator('.send-figure')

test('a stopped press names the cards it did not carry that another tab priced, until a press sends', async ({ page }) => {
  let applies = 0
  const after: Record<string, { value: string }> = { '8608859': { value: '17.50' }, '8608464': { value: '6.01' }, '8608000': { value: '15.00' } }
  const wire = await open(page, {
    skus: THREE(),
    apply: () => (++applies === 1 ? movedFile : { ok: true, exit_code: 0, wrote: true, console: 'wrote import.csv', stamp: STAMP, revision: 'rev-after', refused: [] }),
    corpusRevisionAfterApply: 'rev-moved',
    answersAfterApply: after,
    send: () => ({ status: 200, over: { published: { upload_id: 'u-1', rows: 2, accepted: 2, messages: [], pushed_at: WENT, published_at: WENT } } }),
  })
  await pressOnePrice(page)
  await expect(sendCard(page), 'both cards outside the press are counted').toContainText(`${NOTHING_SENT} 1 card goes at a new price. 1 other card will not go.`)
  await expect.soft(page.getByRole('button', { name: 'Send 2 Prices to TCGplayer' }), 'the button counts the card above its live price only').toBeEnabled()
  await sendCard(page).getByRole('button', { name: 'Show 2 Cards' }).click()
  await expect.soft(listed(page, 'Dunsparce'), 'the card above its live price').toHaveText('priced after this read, now goes at $6.01')
  await expect.soft(listed(page, 'Kled'), 'the card under its live price').toHaveText('a lower price from an earlier visit')

  /* A price typed on another card leaves what the other tab changed on screen. */
  after['8608859'] = { value: '18.00' }
  await typePrice(page, '18.00')
  await expect.soft(sendCard(page), 'the changed cards stay named after a typed price').toContainText(`${NOTHING_SENT} 1 card goes at a new price. 1 other card will not go.`)
  await page.getByRole('button', { name: 'Send 2 Prices to TCGplayer' }).click()
  await expect.poll(() => count(wire, '/send'), { message: 'PRECONDITION: the second press sends' }).toBe(1)
  await expect.soft(sendCard(page), 'the sent line names the changed card it left').toContainText(
    'TCGplayer took 2 prices. Kled was left out: a lower price from an earlier visit.',
  )
})

/* ANOTHER TAB SAVES A SENT SUGGESTION. It is not a price he typed, so it does not go even above the live price, and the
   result says why. Its row asks for no typing. */
test('a stopped press says that a saved suggestion another tab sent will not go', async ({ page }) => {
  await open(page, {
    skus: THREE(),
    apply: () => movedFile,
    corpusRevisionAfterApply: 'rev-moved',
    answersAfterApply: { '8608859': { value: '17.50' }, '8608464': { value: '6.01' }, '8608000': { value: '25.00', source: 'suggested' } },
  })
  await pressOnePrice(page)
  await expect.soft(sendCard(page), 'the suggestion is counted among the cards that will not go').toContainText(`${NOTHING_SENT} 1 card goes at a new price. 1 other card will not go.`)
  await expect.soft(page.getByRole('button', { name: 'Send 2 Prices to TCGplayer' }), 'the button does not count the suggestion').toBeEnabled()
  await sendCard(page).getByRole('button', { name: 'Show 2 Cards' }).click()
  await expect.soft(listed(page, 'Kled'), 'the reason of the saved suggestion').toHaveText('its saved price is a suggestion, not one you typed')
  const row = page.locator('.pricing-row', { hasText: 'Kled' })
  await expect(row.locator('.pricing-input'), 'PRECONDITION: the row has read the saved suggestion').toHaveValue('25.00')
  await expect(row, 'a sent suggestion was sent, so its row does not say it was not').not.toContainText('Not sent')
})

/* ONE CARD SAYS ITS REASON IN THE SENTENCE, and a long name that fits the line has no list to say it again. */
test('one card another tab priced under its live price is said in the sentence, with no list', async ({ page }) => {
  await setViewport(page, { width: 1440, height: 900 })
  await open(page, {
    skus: [live(), live({ sku: '8608464', name: NARROW_NAME, asking: '5.0000' })],
    apply: () => movedFile,
    corpusRevisionAfterApply: 'rev-moved',
    answersAfterApply: { '8608859': { value: '17.50' }, '8608464': { value: '4.00' } },
  })
  await pressOnePrice(page)
  await expect(sendCard(page)).toContainText(`${NOTHING_SENT} ${NARROW_NAME} will not go: a lower price from an earlier visit.`)
  await expect.soft(page.getByRole('button', { name: 'Send 1 Price to TCGplayer' }), 'the button does not count it').toBeEnabled()
  await settleFonts(page)
  const name = sendCard(page).getByTitle(NARROW_NAME)
  expect(await name.evaluate((el) => el.scrollWidth - el.clientWidth), 'PRECONDITION: the name fits the line').toBeLessThanOrEqual(1)
  await expect(sendCard(page).getByRole('button', { name: /^Show \d+ Cards?$/ }), 'no list says a whole name again').toHaveCount(0)
})

/* "NOW GOES AT" IS SAID ONLY OF A CARD THE NEXT PRESS CARRIES AT THAT PRICE. The saved prices cannot be read again here, so
   the server's word is all the screen has of the card, and the next press does not carry it. */
test('a card priced under its live price that the next press does not carry is not said to go at that price', async ({ page }) => {
  await open(page, {
    skus: TWO(),
    apply: () => ({ ...movedFile, refused: [{ sku: '8608464', name: 'Dunsparce - 120/159', why: 'priced_after', kept: '4.00' }] }),
    corpusReadFailsAfterApply: true,
  })
  await pressOnePrice(page)
  await expect(sendCard(page)).toContainText('Dunsparce - 120/159 will not go: priced after this read, $4.00 kept.')
  await expect(page.getByRole('button', { name: 'Send 1 Price to TCGplayer' }), 'PRECONDITION: the next press carries one card').toBeEnabled()
})

/* THE BUTTON'S FIGURE IS THE NUMBER OF ROWS THE NEXT PRESS UPLOADS: what the apply is asked, less what it refuses again. */
for (const reason of ['below_floor', 'not_live', 'sold_out', 'already', 'unchanged', 'earlier_lower', 'unreadable', 'duplicate', 'not_in_worklist', 'held']) {
  test(`after two cards are refused (${reason}), Send counts the rows the next press uploads`, async ({ page }) => {
    const refused = [
      { sku: '8608464', name: 'Dunsparce - 120/159', why: reason },
      { sku: '8608000', name: 'Kled', why: reason },
    ]
    const wire = await open(page, {
      skus: THREE(),
      apply: () => ({ ok: true, exit_code: 0, wrote: false, console: 'nothing to upload.', stamp: STAMP, revision: 'rev-after', refused }),
      /* A held card is one another tab kept off, so the saved prices say so when they are read again. */
      answersAfterApply: reason === 'held' ? { '8608859': { value: '17.50' }, '8608464': { value: 'unlisted' }, '8608000': { value: 'unlisted' } } : undefined,
    })
    await typePrice(page, '17.50')
    await typePrice(page, '0.10', 1)
    await typePrice(page, '0.10', 2)
    const send = page.getByRole('button', { name: /^Send \d+ Prices? to TCGplayer$/ })
    await send.click()
    await expect(sendCard(page), 'PRECONDITION: the press is answered').toContainText('2 cards were left out.')
    await expect(send, 'PRECONDITION: the next press is offered').toBeEnabled()
    const figure = Number(/Send (\d+) Price/.exec(await send.ariaSnapshot())?.[1])
    await send.click()
    await expect.poll(() => count(wire, '/apply'), { message: 'PRECONDITION: the second press is asked' }).toBe(2)
    const asked = wire.filter((row) => row.path.endsWith('/apply')).at(-1)!.body as { edits: { sku: string }[] }
    const uploaded = asked.edits.filter((edit) => !refused.some((row) => row.sku === edit.sku)).length
    expect(uploaded, 'PRECONDITION: one of the three cards goes').toBe(1)
    expect(figure, 'the figure on Send').toBe(uploaded)
  })
}

/* A PRICE SAVED ON AN EARLIER VISIT THAT WILL NOT GO is said on its row and left out of the count, before any press. A lower
   one keeps its words once the read is sent, and after a reload, when only the table says which cards went. */
test('an earlier price that will not go is said on its row and not counted, before and after the send', async ({ page }) => {
  const cards = [
    { sku: '8608464', name: 'Dunsparce', asking: '5.0000', saved: '4.00', says: 'Not sent: an old, lower price' },
    { sku: '8608000', name: 'Kled', asking: '0.2000', saved: '0.30', says: 'Not sent: under $0.49 floor' },
    { sku: '8608001', name: 'Iono', asking: '5.0000', saved: '0.40', says: 'Not sent: under $0.49 floor' },
    { sku: '8608002', name: 'Mew ex', asking: '5.0000', saved: 'abc', says: 'Not sent: not a price' },
  ]
  const saved = Object.fromEntries(cards.map((card) => [card.sku, { value: card.saved }]))
  let sends = 0
  const wire = await open(page, {
    skus: [live(), ...cards.map((card) => live({ sku: card.sku, name: card.name, asking: card.asking }))],
    answers: saved,
    answersAfterApply: { ...saved, '8608859': { value: '17.50' } },
    filed: ['8608859'],
    send: () => {
      sends += 1
      return { status: 200 }
    },
    sent: () => (sends > 0 ? ['8608859'] : undefined),
  })
  const row = (name: string) => page.locator('.pricing-row', { hasText: name })
  await typePrice(page, '17.50')
  for (const card of cards) {
    await expect.soft(row(card.name).locator('.pricing-stayed'), `the row of ${card.name}`).toHaveText(card.says)
  }
  const send = page.getByRole('button', { name: 'Send 1 Price to TCGplayer' })
  await expect(send, 'only the typed price is counted').toBeEnabled()

  await send.click()
  await expect.poll(() => count(wire, '/send'), { message: 'PRECONDITION: the price is sent' }).toBe(1)
  /* Kled's saved price is above its live one, so it never read as a price that came down. */
  const lower = cards.filter((card) => card.name !== 'Kled')
  for (const when of ['after the send', 'after a reload']) {
    if (when === 'after a reload') await page.reload()
    await expect(sendCard(page).locator('.pricing-bar-says'), `PRECONDITION: the read is sent, ${when}`).toHaveText('Sent 1 price to TCGplayer')
    for (const card of lower) {
      await expect.soft(row(card.name).locator('.pricing-stayed'), `the row of ${card.name}, ${when}`).toHaveText(card.says)
    }
    await expect.soft(row('Articuno'), `the sent row says nothing of it, ${when}`).not.toContainText('Not sent')
  }
})

/* ANOTHER TAB CLEARS A SAVED PRICE: its box empties, so leaving the box can never save the old figure again. */
test('after a stopped press a price another tab cleared is gone from its box and stays gone', async ({ page }) => {
  const wire = await open(page, {
    skus: TWO(),
    answers: { '8608464': { value: '6.00' } },
    apply: () => movedFile,
    corpusRevisionAfterApply: 'rev-moved',
    answersAfterApply: { '8608859': { value: '17.50' } },
  })
  const box = page.locator('.pricing-row', { hasText: 'Dunsparce' }).locator('.pricing-input')
  await expect(box, 'PRECONDITION: the box holds the saved price').toHaveValue('6.00')
  await typePrice(page, '17.50')
  await page.getByRole('button', { name: 'Send 2 Prices to TCGplayer' }).click()
  await expect(sendCard(page), 'PRECONDITION: the press is stopped').toContainText(NOTHING_SENT)
  await expect.soft(box, 'the box shows what a reload shows').toHaveValue('')
  /* One character erased and the box left: a box that still held the old price would save it. */
  await box.focus()
  await box.press('End')
  await box.press('Backspace')
  await box.blur()
  const puts = () => wire.filter((row) => row.method === 'PUT')
  const before = puts().length
  await typePrice(page, '18.00')
  await expect.poll(() => puts().length, { message: 'PRECONDITION: the other row is saved' }).toBeGreaterThan(before)
  const stored = (puts().at(-1)!.body as { corpus: { skus: Record<string, unknown> } }).corpus.skus
  expect(stored['8608464'], 'the cleared price is not stored again').toBeUndefined()
})

test('a send a moved price stops counts the moved price apart from the other card', async ({ page }) => {
  await open(page, {
    skus: TWO(),
    send: () => ({
      status: 409,
      code: 'price_refused',
      data: {
        refused: [
          { sku: '8608859', name: 'Articuno - 161/159', why: 'live_moved', live: '30.00', shown: '20.00' },
          { sku: '8608464', name: 'Dunsparce - 120/159', why: 'below_floor' },
        ],
      },
    }),
  })
  await typePrice(page, '17.50')
  await typePrice(page, '0.30', 1)
  await page.getByRole('button', { name: 'Send 2 Prices to TCGplayer' }).click()
  await expect(sendCard(page)).toContainText('Nothing was sent. 1 price moved at TCGplayer. 1 other card was not sent.')
})

/* A SERVER THAT SENDS NONE OF THE NEWER FIELDS: a status with no check results, a receipt with no take-off count, and a list of
   reads whose push holds only what the publish wrote. */
test('a status, a receipt and a list of reads with none of the newer fields draw as before, with no invented figure', async ({ page }) => {
  await open(page, {
    noWait: true,
    route: '/#/pricing',
    sends: () => ({ ...SENDS_CLEAN, sends: [sendSummary()] }),
    pushed: () => ({ upload_id: 'u-1', rows: 1, accepted: 1, messages: [], pushed_at: WENT, published_at: WENT }),
  })
  const receipt = page.locator('.send-standing')
  await expect(receipt, 'the receipt says what went').toContainText('3 copies went live at')
  await expect(receipt).toContainText('Banchi checks TCGplayer again after')
  await expect(page.locator('.send-card'), 'no take-off and no unknown figure is claimed').not.toContainText(/came off|are off|is off|undefined|NaN/)
})

test('a check result or a published read with no card list or live price claims nothing about them', async ({ page }) => {
  const row = { sku: '999999', name: 'Zapdos ex - 202/165', was: '11.60', sent: '12.00' }
  await open(page, {
    noWait: true,
    pushed: () => ({ upload_id: 'u-1', rows: 1, accepted: 1, messages: [], pushed_at: WENT, published_at: WENT, outcome: {} }),
    sends: () => ({
      ...SENDS_CLEAN,
      markdown_outcomes: [
        { stamp: STAMP, state: 'live', at: WENT, unchanged: [row], staged: false },
        { stamp: STAMP, state: 'live', at: WENT, staged: false },
      ],
    }),
  })
  const result = sendCard(page).locator('.pricing-send-trouble')
  await expect(result, 'the card is named with no price').toContainText('Zapdos ex - 202/165 did not change.')
  await expect(result, 'no price is stated for it').not.toContainText(/still|shows|\$/)
  await expect(sendCard(page).locator('.pricing-bar-says'), 'the published read says it went').toContainText('These prices went live at')
})

/* WHAT A SEND LEFT BEHIND IS SAID AFTER A RELOAD, before any check: the bar counts it, and each such row says why. */
test('after a reload a price that was not sent is said by the bar and by its row, until the price changes', async ({ page }) => {
  await open(page, {
    skus: [live(), live({ sku: '8608464', name: 'Dunsparce - 120/159', market: null, row: { 'TCG Market Price': '' } }), live({ sku: '8608000', name: 'Kled' })],
    answers: { '8608859': { value: '17.50' }, '8608464': { value: '0.10' }, '8608000': { value: 'unlisted' } },
    sent: () => ['8608859'],
    pushed: () => ({ upload_id: 'u-1', rows: 1, accepted: 1, messages: [], pushed_at: WENT, published_at: WENT }),
    stayed: [
      { sku: '8608464', name: 'Dunsparce - 120/159', why: 'below_floor', here: true, price: '0.10', kept: null },
      { sku: '8608000', name: 'Kled', why: 'held', here: true, price: '18.00', kept: null },
    ],
  })
  const row = (name: string) => page.locator('.pricing-row', { hasText: name })
  await expect.soft(sendCard(page), 'the bar counts what went live and what was not sent').toContainText('TCGplayer took 1 price. 2 cards were left out.')
  await expect.soft(row('Dunsparce').locator('.pricing-stayed'), 'the refused row says why').toHaveText('Not sent: under $0.49 floor')
  await expect(row('Dunsparce'), 'PRECONDITION: the refused row has no market price').toContainText('Market —')
  await expect.soft(row('Dunsparce').locator('.pricing-state'), 'a refused row with no market price says one line under its price').toHaveCount(1)
  await expect.soft(row('Articuno'), 'the sent row says nothing of it').not.toContainText('Not sent')
  /* A card held before this load is filed behind the kept-off press. */
  const keptOff = page.getByRole('button', { name: /^Show Kept Off/ })
  await keptOff.click()
  await expect.soft(row('Kled').locator('.pricing-stayed'), 'the kept-off row says why').toHaveText('Not sent: kept off after this read')
  await keptOff.click()
  /* The new price starts a new read, which fails here, so the screen stays on this one. */
  await stubRead(page, READ_DONE, { ok: false, exit_code: 1, wrote: false, console: 'live export not found', stamp: null })
  const field = row('Dunsparce').locator('.pricing-input')
  await field.fill('1.00')
  await field.blur()
  await expect(row('Dunsparce'), 'a new price takes the word away').not.toContainText('Not sent')
})

/* A ROW'S PRICE COLUMN HOLDS TWO LINES, so each reason is said short enough to be whole there, at the largest price and
   floor, with 12px to spare, so that a wider font still fits it. Only what the server keeps reaches a row after a reload: the prices the file
   refused (`refused.json`) and the ones the send left out (the push record's `left`). */
for (const width of [1440, 1280, 820]) {
  test(`after a reload every reason is whole on its row (${width})`, async ({ page }) => {
    await setViewport(page, { width, height: 900 })
    const most = '9999.99'
    const rows = [
      { sku: '8608859', name: 'Articuno', why: 'already', price: most },
      { sku: '8608464', name: 'Dunsparce', why: 'priced_after', price: '18.00', kept: most },
      { sku: '8608000', name: 'Kled', why: 'unreadable', price: most },
      { sku: '8608001', name: 'Iono', why: 'earlier_lower', price: most },
      { sku: '8608002', name: 'Mew ex', why: 'not_live', price: most },
      { sku: '8608003', name: 'Pecharunt ex', why: 'held', price: most },
      { sku: '8608004', name: 'Zapdos ex', why: 'below_floor', price: '0.10' },
      { sku: '8608005', name: 'Moltres ex', why: 'duplicate', price: most },
      { sku: '8608006', name: 'Roaring Moon ex', why: 'not_in_worklist', price: most },
      /* The row draws the live price beside its field, so its reason names no figure. */
      { sku: '8608007', name: 'Latias ex', why: 'live_moved', price: most, live: most, shown: '9999.98' },
    ]
    await open(page, {
      floor: most,
      threshold: most,
      skus: rows.map((row) => live({ sku: row.sku, name: row.name })),
      answers: Object.fromEntries(rows.map((row) => [row.sku, { value: row.why === 'held' ? 'unlisted' : (row.kept ?? row.price) }])),
      pushed: () => ({ upload_id: 'u-1', rows: 1, accepted: 1, messages: [], pushed_at: WENT, published_at: WENT }),
      stayed: rows.map((row) => ({ here: true, kept: null, ...row })),
    })
    /* One list of the rows that have less to spare, so one run names every one with its figure. */
    const short: string[] = []
    const measure = async (name: string) => {
      const line = page.locator('.pricing-row', { hasText: name }).locator('.pricing-stayed')
      await expect(line, `PRECONDITION: the row of ${name} says why`).toContainText('Not sent:')
      await settleFonts(page)
      const { full, spare, words } = await line.evaluate((el) => {
        const span = el as HTMLElement
        const full = span.clientWidth
        const cut = (width: number) => {
          span.style.width = `${width}px`
          return span.clientWidth !== width || span.scrollHeight - span.clientHeight > 1 || span.scrollWidth - span.clientWidth > 1
        }
        let width = full + 1
        while (width > full - 12 && !cut(width - 1)) width -= 1
        span.style.width = ''
        return { full, spare: full - width, words: span.textContent ?? '' }
      })
      if (spare < 12) short.push(`${name}: ${spare}px spare of ${full}px, "${words}"`)
    }
    await expect(page.locator('.pricing-row', { hasText: 'Zapdos ex' }).locator('.pricing-stayed'), 'PRECONDITION: the row draws the widest floor').toContainText(/9,?999\.99 floor/)
    for (const row of rows.filter((one) => one.why !== 'held')) await measure(row.name)
    await page.getByRole('button', { name: /^Show Kept Off/ }).click()
    await measure('Pecharunt ex')
    expect(short, 'rows whose reason has less than 12px to spare (-1px: cut as it stands)').toEqual([])
  })
}

/* A NAME IS CUT ONLY WHERE ITS RESULT FOLDS: one that fits the line has no list to say it again, however many letters. */
for (const fits of [
  { what: 'of few wide letters', name: 'WWWWW WWWWW WWWWW WWWWW WWWWW' },
  { what: 'of many narrow letters', name: NARROW_NAME },
]) {
  test(`a card name that its result does not fold is whole in the line, ${fits.what}`, async ({ page }) => {
    await setViewport(page, { width: 1440, height: 900 })
    await open(page, {
      route: '/#/pricing',
      sends: () => ({ ...SENDS_CLEAN, markdown_outcomes: [{ ...stayedResult(STAMP, []), unchanged: [{ ...notTaken('999999'), name: fits.name }] }] }),
    })
    const name = page.locator('.send-unread').getByTitle(fits.name)
    await expect(name, 'the line names the card').toHaveText(fits.name)
    await settleFonts(page)
    expect(await name.evaluate((el) => el.scrollWidth - el.clientWidth), 'pixels of the name that are cut off').toBeLessThanOrEqual(1)
    await expect(page.getByRole('button', { name: /^Show \d+ Cards?$/ }), 'no list says a whole name again').toHaveCount(0)
  })
}

/* THE OPEN LIST OF LEFT-OUT CARDS COVERS NO PRESS OF ITS BAR. */
for (const width of [1440, 820]) {
  test(`with the list of left-out cards open, Send takes its press (${width})`, async ({ page }) => {
    await setViewport(page, { width, height: 900 })
    const wire = await open(page, {
      skus: [...TWO(), live({ sku: '8608000', name: 'Kled' })],
      apply: () => ({
        ok: true,
        exit_code: 0,
        wrote: false,
        console: 'nothing to upload.',
        stamp: STAMP,
        revision: 'rev-after',
        refused: [
          { sku: '8608859', name: 'Articuno - 161/159', why: 'below_floor' },
          { sku: '8608464', name: 'Dunsparce - 120/159', why: 'below_floor' },
        ],
      }),
    })
    await typePrice(page, '0.10')
    await typePrice(page, '17.50', 2)
    const send = page.getByRole('button', { name: /^Send \d+ Prices? to TCGplayer$/ })
    await send.click()
    await page.getByRole('button', { name: 'Show 2 Cards' }).click()
    await expect(page.locator('.pricing-bar .send-names'), 'PRECONDITION: the list is open').toBeVisible()
    await settleMotion(page)
    const onTop = await send.evaluate((el) => {
      const box = el.getBoundingClientRect()
      return el.contains(document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2))
    })
    expect(onTop, 'nothing lies over the middle of Send').toBe(true)
    await send.click()
    await expect.poll(() => wire.filter((one) => one.path.endsWith('/apply')).length, { message: 'Send takes its press' }).toBe(2)
  })
}

/* A REFUSAL OF THE PRESS SAYS WHAT IS TRUE, AND ONLY WHILE IT IS TRUE. */
test('a mark-down that Banchi failed before TCGplayer was asked says nothing was sent, and Send stays on', async ({ page }) => {
  await open(page, { send: () => ({ status: 503, code: 'store_busy', data: { not_sent: true } }), sends: () => SENDS_CLEAN })
  await pressOnePrice(page)
  await expect(pressLine(page)).toHaveText('')
  await expect(sendCard(page), 'the card says nothing was sent').toContainText(/nothing was sent/i)
  await expect(sendCard(page), 'and does not say TCGplayer may have them').not.toContainText(/TCGplayer may|did not confirm/i)
  await expect(sendCard(page).locator('.send-press'), 'Send stays on').toBeEnabled()
})

test('a mark-down that only Banchi failed to record does not blame TCGplayer', async ({ page }) => {
  let pressed = false
  await open(page, {
    send: () => {
      pressed = true
      return { status: 409, code: 'send_unknown', data: { silent: 'banchi' } }
    },
    /* The read's own receipt keeps who could not say, which is all a reload has. */
    pushed: () => (pressed ? { upload_id: 'u-1', published_at: null, unknown: { stage: 'publish', at: WENT, silent: 'banchi' } } : null),
    sends: () => (pressed ? sendsSaying('unknown') : SENDS_CLEAN),
    liveCheck: () => ({ status: 200 }),
  })
  await pressOnePrice(page)
  await expect(sendCard(page), 'control: it warns against a second send').toContainText(/do not send/i)
  await expect(sendCard(page), 'TCGplayer was not the one silent').not.toContainText('TCGplayer did not confirm')
  await checkButton(page).click()
  await expect(toastSaying(page, STAYS_OFF), 'control: the check says the send stays held').toBeVisible()
  await expect.soft(toastSaying(page, 'The check has not settled these prices yet.'), 'the check names no one').toBeVisible()
  await expect.soft(toastSaying(page, 'TCGplayer has not confirmed'), 'and does not blame TCGplayer').toHaveCount(0)

  await page.reload()
  await expect(sendCard(page).locator('.pricing-bar-says'), 'after a reload, the held read still blames no one else').toHaveText(
    'Banchi could not record these prices. Do not send them again.',
  )
})

/* A FILE TOAST SPEAKS OF "THE FILE", which over another read would be that read's. A file press is said in a toast only
   on a read already sent, so the table here says sent while the press waits for its save. */
for (const failed of [
  { what: 'answers not written', says: 'The file could not be written.', answer: { apply: () => ({ ok: false, exit_code: 1, wrote: false, console: 'no file', stamp: STAMP, revision: 'rev-1' }) } },
  { what: 'gets a 503', says: 'Banchi did not confirm the file.', answer: { applyFailure: { status: 503, code: 'store_unavailable' } } },
]) {
  for (const leaves of [false, true]) {
    test(`a file write on a sent read that ${failed.what} ${leaves ? 'after another read is opened raises no toast' : 'says so in a toast'}`, async ({ page }) => {
      const save = gate()
      const held = gate()
      let taken = false
      const wire = await open(page, {
        answers: RIDES,
        saveWait: () => save.wait,
        applyWait: () => held.wait,
        sent: () => (taken && page.url().includes(STAMP) ? ['8608859'] : undefined),
        ...failed.answer,
      })
      await typePrice(page, '26.00')
      await expect.poll(() => wire.filter((row) => row.method === 'PUT').length, { message: 'control: the save is in the wire' }).toBe(1)
      await page.getByRole('button', { name: 'Download File' }).click()
      taken = true
      const table = page.waitForResponse(/\/table$/)
      await page.getByRole('button', { name: 'Reload', exact: true }).click()
      await (await table).finished()
      await twoFrames(page)
      save.end()
      await expect.poll(() => count(wire, '/apply'), { message: 'control: the press writes once the save lands' }).toBe(1)
      if (leaves) await goToLoadedRead(page, OTHER)
      const answered = page.waitForResponse(/\/apply$/)
      held.end()
      await (await answered).finished()
      if (!leaves) {
        await expect(toastSaying(page, failed.says), 'on its own read the failure is said').toBeVisible()
        return
      }
      await expect(page.getByRole('button', { name: 'Download File' }), 'control: the press is over').toBeEnabled()
      await twoFrames(page)
      await expect(toastSaying(page, failed.says), 'no toast over another read speaks of a file').toHaveCount(0)
    })
  }
}

/* THE ONE LIST NEVER HAD SEND OFF, so a hold that ends not live has nothing to say there. */
test('a held send that ends not live while the one list is open says nothing there', async ({ page }) => {
  let pressed = false
  let word = 'unknown'
  const wire = await open(page, {
    /* A price that rides with nothing typed, so the read still has one to send after it was left. */
    answers: RIDES,
    send: () => {
      pressed = true
      return { status: 0, drop: true }
    },
    sends: () => (pressed ? sendsSaying(word) : SENDS_CLEAN),
    liveCheck: () => ({ status: 200 }),
  })
  await sendCard(page).locator('.send-press').click()
  await expect(checkButton(page), 'control: the send is held').toBeVisible()

  await page.evaluate(() => (window.location.hash = '#/pricing'))
  const refresh = page.locator('.send-door', { hasText: 'Refresh' })
  await expect(refresh, 'control: the one list is drawn').toBeVisible()
  word = 'not_live'
  /* A TOAST LEAVES BY ITSELF, so a count taken later proves nothing: every one drawn from here on is written down. */
  await page.evaluate(() => {
    const drawn: string[] = []
    ;(window as unknown as { __toasts: string[] }).__toasts = drawn
    new MutationObserver(() => {
      for (const one of document.querySelectorAll('.bn-toast')) drawn.push(one.textContent ?? '')
    }).observe(document.body, { childList: true, subtree: true, characterData: true })
  })
  const before = wire.length
  await refresh.click()
  const after = () => wire.slice(before).map((row) => row.path)
  await expect
    .poll(() => after().indexOf('/pipeline/live-check') >= 0 && after().lastIndexOf('/pipeline/sends') > after().indexOf('/pipeline/live-check'), {
      message: 'control: the status is read after the check',
    })
    .toBe(true)
  await twoFrames(page)

  await goToLoadedRead(page, STAMP)
  await expect(sendCard(page).locator('.send-press'), 'control: the hold ended, so Send is on again on its read').toBeEnabled()
  const drawn = await page.evaluate(() => (window as unknown as { __toasts: string[] }).__toasts)
  expect(drawn.filter((text) => /did not go live|Send is on again/.test(text)), 'the hold that ended over the one list said nothing').toEqual([])
})

for (const code of ['send_in_progress', 'price_change_held']) {
  test(`a ${code} line on a read goes once that read is opened again`, async ({ page }) => {
    const wire = await open(page, { send: () => ({ status: 409, code }), sends: () => SENDS_CLEAN })
    await pressOnePrice(page)
    await expect.poll(() => count(wire, '/send')).toBe(1)
    const line = sendCard(page).locator('.pricing-send-trouble')
    await expect(line, 'control: the refusal is drawn').toBeVisible()
    await goToLoadedRead(page, OTHER)
    await goToLoadedRead(page, STAMP)
    await expect(line, 'the line is not kept after the read is opened again').toHaveCount(0)
  })
}

test('a send refused because the read was already sent turns Send off without a reload', async ({ page }) => {
  let pressed = false
  const wire = await open(page, {
    send: () => {
      pressed = true
      return { status: 409, code: 'already_published' }
    },
    pushed: () => (pressed ? { upload_id: 'u-1', rows: 1, accepted: 1, published_at: '2026-09-24T12:00:05+00:00' } : null),
    publishedAt: () => (pressed ? '2026-09-24T12:00:05+00:00' : undefined),
    sends: () => SENDS_CLEAN,
  })
  await pressOnePrice(page)
  await expect.poll(() => count(wire, '/send')).toBe(1)
  await expect(sendCard(page), 'control: it says the read was already sent').toContainText(/already sent/i)
  await expect(sendCard(page).locator('.send-press'), 'Send is off').toBeDisabled()
})
