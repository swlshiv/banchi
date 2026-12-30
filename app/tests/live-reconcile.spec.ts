// Protects: The store-wide reconcile against a live export is reachable from a screen, previews without writing, and settles only after the preview answers.
// Governs: D33, D87, D313, D174, D218
import { test, expect, type Page } from '@playwright/test'
import { settleFonts } from './fontsReady'
import { settleMotion } from './motionSettled'
import { revealServerSaid, sealEveryTest, stubSignIn, signInThenTriedAgain, SIGN_IN_PRESS } from './shell'
import { setViewport } from './phoneSwitch'

/* THE FOURTH COMMAND, OVER THE WHOLE STORE — asserted where nothing else can see it (D87).
 *
 * `CLAUDE.md`'s hard rule: a capability that exists only in `server/` is not done. The CLI has
 * a harness block (T7's `check_live_reconcile`) and the route answers; what neither can say is
 * whether a person can reach any of it. That is this file.
 *
 * THE STRONGEST CASES HERE ARE ABSENCES, which is the form a later refactor cannot quietly
 * satisfy: the settle control does NOT exist before a preview has answered, and the preview
 * request carries `write: false`. Both are D33's two-step gate applied to the press that
 * settles the ledger rather than the one that spends.
 *
 * IT IS A SHEET NOW, NOT AN INLINE PANEL, and every case here goes through the control that
 * opens it. That is not a layout detail dressed up as behaviour: reachability from a screen IS
 * the property this file exists to assert, and a sheet nobody can open is the server-only
 * capability the hard rule refuses. The old assertions asserted their way into a panel that was
 * merely present in the DOM — which the closed sheet still is — so each is re-pointed at the
 * opened sheet rather than at markup that happens to exist.
 *
 * NO REAL REQUEST IS MADE. The route is intercepted and its body recorded, which is what lets
 * these cases assert what the screen WOULD have sent.
 */

const VIEW = '/#/runs'

type Wire = { path: string; body: { write?: boolean; export?: { name?: string } } }

const REPORT = `
live export      /tmp/live.csv
ledger           443 SKU(s) with a listing record

agreed           400 SKU(s) — every pushed copy is live or marked sold

unexplained      55 copy(ies) across 32 SKU(s)
  copies        sku push live sold hand  card
       3    9027215    3    0    0    3  Boots of Swiftness
`.trim()

/** A sentence longer than the sheet is wide, as the command's warnings and refusals are. */
const WARNING = `warning          ${'live beyond on hand, so this card is named here. '.repeat(6).trim()}`

/** A report taller than the log, with its warning on the first lines. */
const LONG_REPORT = [WARNING, ...Array.from({ length: 80 }, (_, i) => `       3    ${9027215 + i}    3    0    0    3  Boots of Swiftness`)].join('\n')

/** The sheet itself. A dialog, so a screen reader is told the rest of the page is behind it. */
const panel = (page: Page) => page.getByRole('dialog', { name: 'Check what is live' })

/** The control on the Runs header that opens it — the only way in, and the reachability claim.
 *  F5 verbiage cut: its own accessible name is "Refresh" now (row 87), the dialog it opens
 *  keeps its own title, "Check what is live", untouched. */
const opener = (page: Page) => page.getByRole('button', { name: 'Refresh' })

/** The press that settles. Named apart from the opener above: the opener's accessible name is
 *  "Refresh" and this one's is "Match the store" (UX-102: one name per job). */
const settle = (page: Page) => page.getByRole('button', { name: /^Match the store$/ })

/** What the command says when it stops on a file it cannot read whole. */
const REFUSAL = 'not reconciled   The live export has no Total Quantity column. Nothing was written.'

/** A crash trace taller than the log, with the reason on its last line. */
const LONG_REFUSAL = ['Traceback (most recent call last):', ...Array.from({ length: 80 }, (_, i) => `  File "command", line ${i + 1}, in run`), REFUSAL].join('\n')

/** `refuses` picks the requests the command stops on: an HTTP 200 whose `ok` is false. */
async function open(
  page: Page,
  refuses: (write: boolean, nth: number) => boolean = () => false,
  report: string = REPORT,
  refusal: string = REFUSAL,
  /* The route's own field: the command's counts, or null where it printed none. */
  counts: { copies: number; recorded: number; caught_up?: number } | null = null,
): Promise<Wire[]> {
  const wire: Wire[] = []
  await page.route(/\/pipeline\/reconcile-live$/, async (route) => {
    const body = route.request().postDataJSON()
    wire.push({ path: '/pipeline/reconcile-live', body })
    const refused = refuses(Boolean(body.write), wire.length)
    const done = body.write ? `${report}\n\nsettled          393 listing(s)` : report
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        ok: !refused,
        exit_code: refused ? 1 : 0,
        wrote: Boolean(body.write) && !refused,
        console: refused ? refusal : done,
        counts: refused ? null : counts,
      }),
    })
  })
  /* THE REST OF THE SCREEN, ANSWERED EMPTY. This file is about one sheet; a box list is what
     the run picker draws and neither reaches nor is reached by it. */
  await page.route(/\/boxes(\?.*)?$/, async (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: '{"boxes":[]}' }),
  )
  await page.route(/\/pipeline\/runs$/, async (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: '{"runs":[]}' }),
  )
  /* The claims panel's own read (D174): `#/runs` draws it on mount, and the
     seal makes an unstubbed read a FAILURE rather than a missing panel. Empty, for this
     stub's stated reason — this file is about one sheet. */
  await page.route(/\/pipeline\/submissions$/, async (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: '{"claims":[],"counts":{"claims":0,"keys":0,"stale":0}}' }),
  )
  /* THE IDENTIFY COMPOSER'S TWO READS, WHICH `#/runs` MAKES ON MOUNT whether or not the dialog
     is ever opened. Its first stage asks which STATE — every card photographed and not
     identified — and `GET /inventory`'s card map is the only place a per-drawer, per-game or
     per-sitting count of that state exists on this wire; `GET /games` is what can NAME a game.
     Empty for the claims stub's reason: this file is about one sheet. Without them the seal
     fails every case here with "reads reached the capture server", which on the main checkout
     is the owner's live store. */
  await page.route(/\/inventory$/, async (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: '{"version":2,"cards":{}}' }),
  )
  await page.route(/\/games$/, async (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: '{"games":[]}' }),
  )
  /* `#/runs` REDIRECTS TO `#/review` since the review lane folded the runs screen into it, and
     the review queue reads `GET /queues` on mount. Empty, for the claims stub's reason: this
     file is about one sheet. */
  await page.route(/\/queues$/, async (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: '{"review":[],"parked":[]}' }),
  )
  await page.goto(VIEW)
  await settleFonts(page)
  await opener(page).click()
  await expect(panel(page)).toBeVisible()
  return wire
}

async function pick(page: Page) {
  await page.locator('.livecheck input[type=file]').setInputFiles({
    name: 'TCGplayer__MyPricing.csv',
    mimeType: 'text/csv',
    buffer: Buffer.from('TCGplayer Id,Total Quantity\n8608859,2\n'),
  })
}

/* NOTHING HERE MAY REACH THE CAPTURE SERVER, AND THE SHELL'S OWN READ IS NOT THIS SCREEN'S.
   `app/tests/shell.ts` carries the argument; the call has to sit above every hook and every
   case in the file, which is what `make docs-audit`'s `spec seal` row checks. */
sealEveryTest()

test('the store-wide reconcile is reachable from the pipeline screen', async ({ page }) => {
  await open(page)

  /* ON `#/runs` BECAUSE THIS SCREEN'S OWN LEDE NAMES THE FOUR COMMANDS — "identify · join ·
     emit · reconcile" — and this is the fourth in the only shape that can answer both
     directions. It is NOT on `#/inventory`, which is where a card's state changes; this
     changes no card's state (D7). */
  await expect(panel(page)).toContainText('My Pricing')
  await expect(panel(page)).toContainText('marks no card sold')
})

test('the sheet is not open until it is asked for, and Escape puts it away', async ({ page }) => {
  await page.route(/\/boxes(\?.*)?$/, async (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: '{"boxes":[]}' }),
  )
  await page.route(/\/pipeline\/runs$/, async (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: '{"runs":[]}' }),
  )
  /* The claims panel's own read (D174): `#/runs` draws it on mount, and the
     seal makes an unstubbed read a FAILURE rather than a missing panel. Empty, for this
     stub's stated reason — this file is about one sheet. */
  await page.route(/\/pipeline\/submissions$/, async (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: '{"claims":[],"counts":{"claims":0,"keys":0,"stale":0}}' }),
  )
  /* THE IDENTIFY COMPOSER'S TWO READS, WHICH `#/runs` MAKES ON MOUNT whether or not the dialog
     is ever opened. Its first stage asks which STATE — every card photographed and not
     identified — and `GET /inventory`'s card map is the only place a per-drawer, per-game or
     per-sitting count of that state exists on this wire; `GET /games` is what can NAME a game.
     Empty for the claims stub's reason: this file is about one sheet. Without them the seal
     fails every case here with "reads reached the capture server", which on the main checkout
     is the owner's live store. */
  await page.route(/\/inventory$/, async (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: '{"version":2,"cards":{}}' }),
  )
  await page.route(/\/games$/, async (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: '{"games":[]}' }),
  )
  /* `#/runs` REDIRECTS TO `#/review` since the review lane folded the runs screen into it, and
     the review queue reads `GET /queues` on mount. Empty, for the claims stub's reason: this
     file is about one sheet. */
  await page.route(/\/queues$/, async (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: '{"review":[],"parked":[]}' }),
  )
  await page.goto(VIEW)
  await settleFonts(page)

  /* CLOSED IS AN ABSENCE, not a thing drawn off-screen: the sheet is `hidden`, so it is out of
     the accessibility tree and nothing in it can be reached by a keyboard or read out. Asserted
     because the markup IS in the DOM either way — every case below would pass against a sheet
     no one could open, exactly as they did before this file was re-pointed. */
  await expect(panel(page)).toHaveCount(0)

  await opener(page).click()
  await expect(panel(page)).toBeVisible()

  /* Escape is the way out of any modal, and this one settles the ledger — leaving with the
     keyboard must not need a press aimed at a button. */
  await page.keyboard.press('Escape')
  await expect(panel(page)).toHaveCount(0)
})

test('picking a file previews, and the preview asks for no write', async ({ page }) => {
  const wire = await open(page)
  await pick(page)

  await expect.poll(() => wire.length).toBe(1)
  /* THE LOAD-BEARING ABSENCE. A first press that wrote would be the settlement happening
     before anything was read — D33's two-step gate, pointed at the ledger. */
  expect(wire[0]?.body.write).toBe(false)
  expect(wire[0]?.body.export?.name).toBe('TCGplayer__MyPricing.csv')
  await expect(page.locator('.livecheck-console')).toContainText('unexplained')
})

test('the settle control does not exist until the preview has answered', async ({ page }) => {
  await open(page)

  /* ABSENT, NOT DISABLED. D33 spends a paragraph on the difference for the control that
     spends: a disabled button is a thing you can see and intend to press, and the state
     before a preview is one where there is nothing to agree to. */
  await expect(settle(page)).toHaveCount(0)
  await pick(page)
  await expect(settle(page)).toBeVisible()
})

test('the settle press sends the same bytes the preview read, and then goes away', async ({
  page,
}) => {
  const wire = await open(page)
  await pick(page)
  await expect.poll(() => wire.length).toBe(1)

  await settle(page).click()
  await expect.poll(() => wire.length).toBe(2)

  /* THE SAME FILE, HELD RATHER THAN RE-PICKED. Re-reading it for the write would let the
     preview and the settlement describe two different exports — the straddle
     `do_pipeline_pricing` argues about one level down, at the moment the ledger changes. */
  expect(wire[1]?.body.write).toBe(true)
  expect(wire[1]?.body.export?.name).toBe(wire[0]?.body.export?.name)

  /* AND IT LEAVES ONCE IT HAS RUN, so a second press cannot settle the same export twice
     against a ledger the first press already moved. */
  await expect(settle(page)).toHaveCount(0)
  await expect(page.locator('.livecheck-console')).toContainText('settled')
})

/* A preview that would correct nothing and record nothing. The press stays, because a match still records
   that a check ran, and the sentence must not ask him to write a change that is not there. */
test('a live check that finds nothing says that nothing would change', async ({ page }) => {
  await open(page, undefined, REPORT, REFUSAL, { copies: 0, recorded: 0 })
  await pick(page)
  await expect(settle(page)).toBeVisible()
  const notice = panel(page).locator('.bn-notice')
  await expect(notice).toContainText(/nothing[^.]*would change|would change nothing|nothing to (change|correct)/i)
  await expect(notice).toContainText(/\bcheck/i)
  await expect(notice).not.toContainText(/correct 0|0 live cop/i)
  await expect(notice).not.toContainText(/to write it/i)
})

test('a live check with something to correct still says the count, and to match', async ({ page }) => {
  await open(page, undefined, REPORT, REFUSAL, { copies: 3, recorded: 0 })
  await pick(page)
  const notice = panel(page).locator('.bn-notice')
  await expect(notice).toContainText('correct 3 live copies')
  await expect(notice).toContainText('Match the store')
  await expect(notice).not.toContainText(/nothing[^.]*would change|would change nothing/i)
})

test('a live check that would only record listings never says that nothing would change', async ({ page }) => {
  await open(page, undefined, REPORT, REFUSAL, { copies: 0, recorded: 2 })
  await pick(page)
  const notice = panel(page).locator('.bn-notice')
  await expect(notice).toContainText('record 2 listings')
  await expect(notice).not.toContainText(/nothing[^.]*would change|would change nothing/i)
})

/* A sale the export already shows corrects no copy, and a match still raises what is for sale. */
test('a live check that only drops sales the export already shows never says that nothing would change', async ({ page }) => {
  await open(page, undefined, REPORT, REFUSAL, { copies: 0, recorded: 0, caught_up: 2 })
  await pick(page)
  const notice = panel(page).locator('.bn-notice')
  await expect(notice).toContainText('2 sales')
  await expect(notice).toContainText('may go up')
  await expect(notice).toContainText('Match the store')
  await expect(notice).not.toContainText(/nothing[^.]*would change|would change nothing/i)
})

test('a refused live check preview reads as a refusal, with nothing to match', async ({ page }) => {
  await open(page, (_write, nth) => nth === 1)
  await pick(page)

  /* THE ANSWER IS ON SCREEN FIRST: Match is also absent before any answer has arrived. */
  await expect(page.locator('.livecheck-console')).toContainText(REFUSAL)
  await expect(panel(page)).toContainText('The check stopped, and nothing was written')
  await expect(panel(page)).not.toContainText('Preview — nothing written yet')
  await expect(settle(page)).toHaveCount(0)

  /* AND THE NEXT FILE IS NOT HELD BY THE LAST ONE'S REFUSAL. */
  await pick(page)
  await expect(panel(page)).toContainText('Preview — nothing written yet')
  await expect(settle(page)).toBeVisible()
})

test('a refused live check match is unconfirmed, never called a preview', async ({ page }) => {
  await open(page, (write) => write, REPORT, LONG_REFUSAL)
  await pick(page)
  await settle(page).click()

  const console_ = page.locator('.livecheck-console')
  await expect(console_).toContainText(REFUSAL)
  await revealServerSaid(panel(page))
  await settleFonts(page)
  expect(await console_.evaluate((el) => el.scrollHeight - el.clientHeight), 'PRECONDITION: the trace is taller than its log').toBeGreaterThan(0)
  await expect
    .poll(() => console_.evaluate((el) => el.scrollHeight - el.clientHeight - el.scrollTop), { message: 'pixels of the stopped match log below the view, where its reason stands' })
    .toBeLessThanOrEqual(1)
  await expect(panel(page)).toContainText('The store did not confirm the match')
  await expect(panel(page)).not.toContainText('nothing was written')
  await expect(panel(page)).not.toContainText('Preview — nothing written yet')
  await expect(settle(page)).toHaveCount(0)
})

test('the report is the command stdout, verbatim, and no row is summarised', async ({ page }) => {
  await open(page)
  await pick(page)

  /* D33: every command's stdout verbatim. Summarising it here would be a second opinion about
     which of the four answers mattered, taken on the operator's behalf at the one moment the
     ledger changes. The fixed-width columns are why it is a `pre`. */
  const console_ = page.locator('.livecheck-console')
  await expect(console_).toContainText('agreed           400 SKU(s)')
  await expect(console_).toContainText('9027215')
  await revealServerSaid(panel(page))
  await expect(console_).toHaveCSS('white-space', 'pre-wrap')
})

for (const width of [1440, 820]) {
  test(`a long warning in the live check report is read whole with no sideways scroll, at ${width}`, async ({ page }) => {
    await setViewport(page, { width, height: 900 })
    await open(page, () => false, LONG_REPORT)
    await pick(page)
    const console_ = page.locator('.livecheck-console')
    await expect(console_).toContainText('named here')
    await revealServerSaid(panel(page))
    await settleFonts(page)

    const hidden = await console_.evaluate((el) => el.scrollWidth - el.clientWidth)
    expect(hidden, 'pixels of the report cut off at the right edge of the log').toBeLessThanOrEqual(0)
  })
}

test('the live check report opens at its first line, before and after the match', async ({ page }) => {
  await open(page, () => false, LONG_REPORT)
  await pick(page)
  const console_ = page.locator('.livecheck-console')
  await expect(console_).toContainText('named here')
  await revealServerSaid(panel(page))
  const hiddenBelow = () => console_.evaluate((el) => el.scrollHeight - el.clientHeight)
  expect(await hiddenBelow(), 'PRECONDITION: the report is taller than its log').toBeGreaterThan(0)
  await expect.poll(() => console_.evaluate((el) => el.scrollTop), { message: 'the preview opened below its first line' }).toBe(0)

  await settle(page).click()
  await expect(console_).toContainText('settled')
  await revealServerSaid(panel(page))
  await expect.poll(() => console_.evaluate((el) => el.scrollTop), { message: 'the match receipt opened below its first line' }).toBe(0)
})

/* THE LOG WELL'S FOLD TOGGLE IS A THUMB TARGET, AND IT WAS 28px EVERYWHERE BUT ONE SHEET.
 *
 * `Runs.css` lifted it to 36px in a phone block near the top of the file and set its 28px base
 * height further down at the SAME specificity — so the base won inside the media query too, and
 * the lift was dead from the day it was written. The only rule that ever took effect was a
 * `.markdown`-scoped 40px copy, which reached the markdown sheet and nothing else: not this sheet,
 * not the identify composer, not the run panel. `CLAUDE.md`'s floor is 40px on a coarse pointer.
 *
 * THIS SHEET IS THE ASSERTION BECAUSE IT IS NOT THAT SHEET. A case inside `.markdown` would have
 * passed against the defect for as long as the scoped copy existed, which is exactly how the
 * defect survived — the one place anybody looked was the one place it did not apply. */
test('the log well fold toggle is a thumb target on a phone, outside the markdown sheet too', async ({
  page,
}) => {
  await open(page)
  await pick(page)
  await expect(page.locator('.livecheck-console')).toContainText('agreed')
  await revealServerSaid(panel(page))
  await expect(page.locator('.livecheck .runslog')).toBeVisible()

  await setViewport(page, { width: 390, height: 844 })
  await settleFonts(page)

  const seen = await page.evaluate(() => {
    const well = document.querySelector('.livecheck .runslog') as HTMLElement
    const toggle = well.querySelector('.runslog-toggle') as HTMLElement
    return {
      insideMarkdownSheet: well.closest('.markdown') !== null,
      toggle: +toggle.getBoundingClientRect().height.toFixed(1),
    }
  })

  /* If this ever reads true the case has stopped testing what it says it does. */
  expect(seen.insideMarkdownSheet).toBe(false)
  expect(seen.toggle).toBeGreaterThanOrEqual(40)
})

/* ESCAPE HOLDS HERE TOO, AND THIS SHEET IS WHERE IT WAS WIRED AND NOT TESTED.
 *
 * `LiveReconcile.tsx` passes `busy` as `useOverlayFocus`'s `hold`, the same as the markdown sheet,
 * and until now the only case for it lived in `markdown.spec.ts` — so this sheet's half of the
 * contract was asserted by a file that does not render it. The two sheets share one hook and
 * nothing else; a case in one is not coverage of the other.
 *
 * WHAT THE HOLD IS FOR, restated because it is narrow: this sheet stays mounted, so a picked file
 * and a preview survive a close and reopen intact. What does not survive is a request nobody can
 * see — nothing aborts it, and its receipt toasts for a sheet that is gone. Everything else closes
 * on Escape as it always has, which the second half asserts. */
test('Escape leaves this sheet alone while it is mid-request, and closes it once the answer lands', async ({
  page,
}) => {
  const wire: Wire[] = []
  let release = () => {}
  const held = new Promise<void>((resolve) => {
    release = resolve
  })

  await open(page)

  /* Registered AFTER `open`, which installs its own route for this path: Playwright matches the
     most recently registered first, so this one has to come second to win. Getting that backwards
     is silent — `open`'s route answers instantly, the sheet never enters the state under test, and
     the only thing that catches it is the `wire` length at the end of this case. */
  await page.route(/\/pipeline\/reconcile-live$/, async (route) => {
    wire.push({ path: '/pipeline/reconcile-live', body: route.request().postDataJSON() })
    await held
    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ ok: true, exit_code: 0, wrote: false, console: REPORT }),
    })
  })

  await pick(page)

  /* In flight, said by the drop zone's own input — disabled by `busy` and nothing else, unlike
     the footer's presses. */
  await expect(page.locator('.livecheck input[type=file]')).toBeDisabled()
  await page.keyboard.press('Escape')
  await expect(panel(page)).toBeVisible()

  release()
  await expect(settle(page)).toBeVisible()

  /* Answered: it closes, which is what says the hold was the request and not the sheet. */
  await page.keyboard.press('Escape')
  await expect(panel(page)).toHaveCount(0)
  expect(wire).toHaveLength(1)
})

/* NO TYPED MIDDLE DOT OR BULLET ON THIS SHEET (D218). The eyebrow used to type one between
 * `Store-wide` and `free`; it is now two sibling spans with the separator drawn by
 * `.bn-eyebrow > *:not(:last-child)::after` in `app/src/kit.css`, which never reaches
 * `innerText`. PROVED RED: putting the old `<span className="bn-eyebrow">Store-wide · free
 * </span>` back over this file failed the assertion below. */
test('no typed interpunct reaches the reconcile sheet', async ({ page }) => {
  await open(page)
  await pick(page)
  await expect(page.locator('.livecheck-console')).toContainText('agreed')

  const text = await panel(page).innerText()
  expect(text).not.toMatch(/[·•]/)
})

/* F3, THE PR 2 INTEGRATION REVIEW: THIS SHEET'S SCRIM COVERS THE RUNS SHEET IT WAS OPENED FROM.
 * Review opens Runs in a kit `Sheet`, and this sheet opens from there. Its scrim used to keep the
 * stylesheet's static z-index, under the Runs sheet, so about 580px of Runs stayed bright and
 * pressable behind an `aria-modal` sheet. The scrim is registered with the overlay stack now,
 * one step under this sheet and above Runs. A press on the part of Runs this sheet does not cover
 * lands on the scrim (and closes this sheet), never on Runs. */
test('the reconcile sheet dims the Runs sheet it was opened from, and a press there never reaches it', async ({ page }) => {
  await open(page)
  const runs = await page.locator('.review-runs-sheet').boundingBox()
  const sheet = await panel(page).boundingBox()
  expect(runs, 'the Runs sheet is on screen under this one').not.toBeNull()
  expect(sheet).not.toBeNull()
  const x = runs!.x + 20
  const y = runs!.y + runs!.height / 2
  expect(x, 'a strip of the Runs sheet this sheet does not cover').toBeLessThan(sheet!.x)

  const hit = await page.evaluate(([px, py]) => {
    const el = document.elementFromPoint(px, py)
    return {
      inRuns: el?.closest('.review-runs-sheet') !== null,
      scrim: el?.classList.contains('bn-scrim') ?? false,
    }
  }, [x, y] as const)
  expect(hit.inRuns, 'the press reaches the Runs sheet behind a modal').toBe(false)
  expect(hit.scrim, 'the dim layer covers the Runs sheet').toBe(true)

  await page.mouse.click(x, y)
  await expect(panel(page)).toBeHidden()
  await expect(page.locator('.review-runs-sheet')).toBeVisible()
})

/* The sheet's notice has no title, so a read the server gave no words for still needs a sentence. */
test('a fetch that fails with no words from the server still says the read failed', async ({ page }) => {
  await open(page)
  await page.route(/\/pipeline\/live-export$/, async (route) =>
    route.fulfill({ status: 202, contentType: 'application/json', body: '{"state":"running","step":"listings","done":0,"total":1,"note":null}' }),
  )
  await page.route(/\/pipeline\/prices\/refresh$/, async (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: '{"state":"failed","step":null,"done":1,"total":1,"note":{"steps":{"listings":{"ok":false,"code":"live_read_failed"}}}}',
    }),
  )
  await panel(page).getByRole('button', { name: 'Fetch your live listings', exact: true }).click()
  const notice = panel(page).locator('.bn-notice', { hasText: 'The live listings could not be read.' })
  await expect(notice).toBeVisible()
  await expect(notice, 'a code the app made up is not drawn as the server\u2019s').not.toContainText('live_read_failed')
})

/* THE FETCH PRESS KEEPS ITS WORDS AND ITS BOX WHILE IT RUNS (D313, the busy-press list from
   b-runs round 9). It read "Asking TCGplayer…" while busy, so it changed size under the finger.
   Held open by a delayed stub and measured before and during. Nothing reaches TCGplayer. */
test('the fetch press keeps its place and size while it runs', async ({ page }) => {
  await page.route(/\/pipeline\/live-export$/, async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 1500)) // keep: stubbed answer held 1500 ms on purpose, a latency fixture
    await route.fulfill({
      status: 409,
      contentType: 'application/json',
      body: JSON.stringify({ error: { code: 'tcg_cookie_missing', message: 'No session.' } }),
    })
  })
  await open(page)
  /* THE SHEET SLIDES IN; a box measured mid-slide is the slide, not the press. */
  await settleMotion(page)
  const press = panel(page).getByRole('button', { name: 'Fetch your live listings', exact: true })
  const before = await press.boundingBox()
  await press.click()
  await expect(press).toHaveAttribute('data-busy', 'true')
  await expect(press).toHaveText('Fetch your live listings')
  const during = await press.boundingBox()
  for (const side of ['x', 'y', 'width', 'height'] as const) {
    expect(Math.abs((during?.[side] ?? 0) - (before?.[side] ?? 0)), side).toBeLessThanOrEqual(0.5)
  }
})

test('the live check report sits behind What the server said, before and after the match', async ({ page }) => {
  await open(page)
  await pick(page)
  const raw = panel(page).getByText('Boots of Swiftness').locator('visible=true')
  const fold = panel(page).locator('summary').filter({ hasText: 'What the server said' }).locator('visible=true')
  await expect(settle(page)).toBeVisible()
  await expect(fold.first(), 'there is a closed "What the server said" to open').toBeVisible()
  await expect(raw, 'the preview report is in plain view').toHaveCount(0)
  await settle(page).click()
  await expect(panel(page)).toContainText('The store now matches TCGplayer')
  await expect(raw, 'the match report is in plain view').toHaveCount(0)
  await revealServerSaid(panel(page))
  await expect(raw.first()).toBeVisible()
})

test('a match that left listings as they were says so and counts them, not that the store now matches', async ({ page }) => {
  await open(page)
  await page.route(/\/pipeline\/reconcile-live$/, (route) => {
    const write = Boolean(route.request().postDataJSON().write)
    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ ok: true, exit_code: 0, wrote: write, console: REPORT, counts: { copies: 4, recorded: 0, ...(write ? { held: 2, kept: 1 } : {}) } }),
    })
  })
  await pick(page)
  await settle(page).click()
  await expect.soft(panel(page), 'no notice says listings were left').toContainText('Some listings were left as they were')
  await expect.soft(panel(page), 'the held listings are not counted').toContainText('2 listings were published too recently for this export to show them.')
  await expect.soft(panel(page), 'the newer listing is not counted').toContainText('1 listing is newer in the store than in this export.')
  await expect.soft(panel(page), 'the panel says the store matches').not.toContainText('The store now matches TCGplayer')
  await expect.soft(page.locator('.bn-toast').filter({ hasText: 'Store reconciled' }), 'the toast says every listing was written').toContainText('3 listings left as they were.')
})

/* A CHECK THAT FINDS NOTHING ASKS FOR NO CHANGE. The press may stay, to record that a check ran.
 * A sale the export already shows is still taken off in the store, so a match with no copy to correct can still
 * raise what is for sale. */
for (const found of [
  { copies: 0, caughtUp: 0, says: /nothing would change in the live quantities/i },
  { copies: 0, caughtUp: 1, says: /no live copy would be corrected.*already shows 1 sale that the store still takes off, so the copies for sale may go up/i },
  { copies: 4, caughtUp: 0, says: /would correct 4 live copies/ },
]) {
  const also = found.caughtUp ? ` and ${found.caughtUp} sale the export already shows` : ''
  test(`a preview that would correct ${found.copies} copies${also} says what would change`, async ({ page }) => {
    await open(page)
    await page.route(/\/pipeline\/reconcile-live$/, (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ ok: true, exit_code: 0, wrote: false, console: REPORT, counts: { copies: found.copies, recorded: 0, caught_up: found.caughtUp } }),
      }),
    )
    await pick(page)
    await expect(panel(page)).toContainText('Preview')
    await expect(panel(page)).toContainText(found.says)
    if (found.copies === 0 && found.caughtUp === 0) {
      await expect.soft(panel(page), 'a change of nothing is offered to be written').not.toContainText(/correct 0|to write it/i)
      await expect.soft(panel(page), 'the press is said to only record the check').not.toContainText(/only to record/i)
    }
    if (found.caughtUp) {
      await expect.soft(panel(page), 'a change to a listing is called nothing').not.toContainText(/nothing would change/i)
    }
  })
}

/* `live_read_at` is the store's own reading time on the answer, the field `LiveReconcile.tsx` names.
   `harness/tests/t7/emit_pricing.py` pins that the route sends it. */
for (const answer of [
  { name: 'a store with a recorded check says when it was', readAt: '2026-09-20T10:00:00+00:00', said: /Last checked \S/ },
  { name: 'a store with no recorded check says no time is on record', readAt: null, said: /No time is on record for the last check\./ },
]) {
  test(answer.name, async ({ page }) => {
    await open(page)
    await page.route(/\/pipeline\/reconcile-live$/, (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ ok: true, exit_code: 0, wrote: false, console: REPORT, live_read_at: answer.readAt }),
      }),
    )
    await pick(page)
    await expect(settle(page)).toBeVisible()
    await expect(panel(page)).toContainText(answer.said)
    /* A null time is not the same claim as a store never checked. */
    await expect(panel(page)).not.toContainText('Not checked yet')
  })
}


/* THE LIVE READ RUNS IN THE BACKGROUND, through the worker "Refresh now" uses, so its end also carries how the
   catalog and join steps went. The bodies below are `GET /pipeline/prices/refresh` as `do_prices_refresh_state`
   and `pipeline/pricerefresh.py` write them: the listings note on top, then `steps`, then `skipped`. */
const EARLIER = 1_790_000_000
const LATER = EARLIER + 600

const FRESH_FILE = 'live-fresh.csv'
const OLD_FILE = 'live-old.csv'

const listingsStep = (at: number, fetched: string) => ({ at, ok: true, live_rows: 2, fetched, last_ok_at: at })

function refreshNote(at: number, fetched: string, extra: Record<string, unknown> = {}, more: Record<string, unknown> = {}) {
  return {
    at,
    ok: true,
    live_rows: 2,
    steps: { listings: listingsStep(at, fetched), join: { at, ok: true, runs: 0, joined: 0, message: '' }, ...extra },
    ...more,
  }
}

const CATALOG_FAILED = { catalog: { at: LATER, ok: false, runs: 1, fetched: 0, message: 'run 4: the card list could not be read.' } }

/** Plays one background read: `before` is what the store holds until the press, `after` what the run leaves. */
async function liveRead(page: Page, after: { state: string; note: unknown }, started = true) {
  const before = { state: started ? 'idle' : 'running', note: refreshNote(EARLIER, OLD_FILE) }
  let pressed = false
  await page.route(/\/pipeline\/live-export$/, async (route) => {
    pressed = true
    await route.fulfill({ status: 202, contentType: 'application/json', body: JSON.stringify({ state: 'running', started }) })
  })
  await page.route(/\/pipeline\/prices\/refresh$/, async (route) => {
    const now = pressed ? after : before
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ step: null, done: 0, total: 0, ...now }),
    })
  })
}

const fetchPress = (page: Page) => panel(page).getByRole('button', { name: 'Fetch your live listings', exact: true })
const APP_PROBLEM = /hit a problem|client_bug|Reload the page/

const SKIPPED = { at: LATER, message: 'Skipped: another refresh is running.' }

for (const [what, note] of [
  ['the card list step of the same refresh failed', refreshNote(LATER, FRESH_FILE, CATALOG_FAILED)],
  ['a refresh that was turned away left its skip note', refreshNote(LATER, FRESH_FILE, {}, { skipped: SKIPPED })],
] as const) {
  test(`a live read that worked is compared although ${what}`, async ({ page }) => {
    await liveRead(page, { state: 'failed', note })
    const wire = await open(page)
    await fetchPress(page).click()

    await expect.poll(() => wire.length, { message: 'the download was dropped: no compare was asked for' }).toBe(1)
    expect((wire[0]?.body as { fetched?: string }).fetched).toBe(FRESH_FILE)
    await expect(page.locator('.livecheck-console')).toContainText('unexplained')
    await expect(panel(page)).not.toContainText(APP_PROBLEM)
  })
}

/* What `_refresh_worker` writes for a run that died. */
const DEATH =
  'The store could not finish the refresh because the store reported a problem. Try again, and if it repeats, restart the app on the Mac.'
const DIED = { refresh: { at: LATER, ok: false, message: DEATH } }

/* A joined run (`started: false`) keeps the file it read before the press, a later step that failed or died
   notwithstanding. `at` is the note's listings time after the wait. */
for (const [what, note, file] of [
  ['a later step failed', refreshNote(EARLIER, OLD_FILE, CATALOG_FAILED), OLD_FILE],
  ['it read the listings during the wait and then died', refreshNote(LATER, FRESH_FILE, DIED), FRESH_FILE],
] as const) {
  test(`a press that joins a running refresh takes the listings that refresh read, when ${what}`, async ({ page }) => {
    await liveRead(page, { state: 'failed', note }, false)
    const wire = await open(page)
    await fetchPress(page).click()

    await expect.poll(() => wire.length, { message: 'the joined run read the listings, and the press dropped them' }).toBe(1)
    expect((wire[0]?.body as { fetched?: string }).fetched).toBe(file)
  })
}

const SKIP_SAID = 'The live listings were not read because another refresh is running. Try again when it ends.'
/** No server sent the live read's own sentences. */
const serverSaid = (page: Page) => panel(page).getByText('What the server said')

/* The skip reaches the press in the note, or only on the server's state once the lock holder dropped the note.
   A joined run that was turned away, or died, has no read of its own: its note still holds an earlier file. */
const UNREAD: readonly { what: string; started: boolean; after: { state: string; note: unknown; skipped?: unknown }; says: string }[] = [
  { what: 'a skipped live read', started: true, after: { state: 'failed', note: refreshNote(EARLIER, OLD_FILE, {}, { skipped: SKIPPED }) }, says: SKIP_SAID },
  {
    what: 'a skipped live read whose note the lock holder dropped',
    started: true,
    after: { state: 'failed', note: refreshNote(EARLIER, OLD_FILE), skipped: SKIPPED },
    says: SKIP_SAID,
  },
  {
    what: 'a joined run that was turned away',
    started: false,
    after: { state: 'failed', note: refreshNote(EARLIER, OLD_FILE, {}, { skipped: SKIPPED }) },
    says: SKIP_SAID,
  },
  {
    what: 'a refresh that died before reading',
    started: true,
    after: { state: 'failed', note: refreshNote(EARLIER, OLD_FILE, DIED) },
    says: `The live listings were not read. ${DEATH}`,
  },
  {
    what: 'a joined run that died before reading',
    started: false,
    after: { state: 'failed', note: refreshNote(EARLIER, OLD_FILE, DIED) },
    says: `The live listings were not read. ${DEATH}`,
  },
]

for (const { what, started, after, says } of UNREAD) {
  test(`${what} says so, and never compares the earlier file`, async ({ page }) => {
    await liveRead(page, after, started)
    const wire = await open(page)
    await fetchPress(page).click()

    await expect(panel(page).locator('.bn-notice')).toContainText(says)
    await expect(panel(page)).not.toContainText(APP_PROBLEM)
    await expect(serverSaid(page), 'the app\'s own sentence is shown as the server\'s').toHaveCount(0)
    expect(wire, 'the earlier run\'s file was compared').toEqual([])
  })
}

test('a refused listings read shows the server\'s own sentence', async ({ page }) => {
  const refused = { at: LATER, ok: false, code: 'tcg_unreachable', message: 'TCGplayer did not answer.' }
  await liveRead(page, {
    state: 'failed',
    note: { at: LATER, ok: false, code: refused.code, message: refused.message, steps: { listings: refused } },
  })
  const wire = await open(page)
  await fetchPress(page).click()

  await expect(panel(page).locator('.bn-notice')).toContainText('TCGplayer did not answer.')
  await expect(serverSaid(page), 'a refusal the server sent keeps its disclosure').toHaveCount(1)
  expect(wire).toEqual([])
})

test('a live read still running after ten minutes says so', async ({ page }) => {
  /* The wait polls once a second. Each one-second timer runs at once, so ten minutes pass in seconds. */
  await page.addInitScript(() => {
    const real = window.setTimeout.bind(window)
    window.setTimeout = ((fn: TimerHandler, ms?: number, ...rest: unknown[]) =>
      real(fn, ms === 1000 ? 0 : ms, ...rest)) as typeof window.setTimeout
  })
  await liveRead(page, { state: 'running', note: refreshNote(EARLIER, OLD_FILE) })
  const wire = await open(page)
  await fetchPress(page).click()

  await expect(panel(page).locator('.bn-notice')).toContainText('still being read', { timeout: 30_000 })
  await expect(panel(page)).not.toContainText(APP_PROBLEM)
  await expect(serverSaid(page), 'the app\'s own sentence is shown as the server\'s').toHaveCount(0)
  expect(wire).toEqual([])
})

/* A COPY THAT DID NOT HAPPEN SAYS SO in the log's own head, on top of the sheet and over no button. A plain-http
   address has no clipboard at all, and a browser can refuse the one it has. */
async function clipboard(page: Page, state: 'works' | 'refuses' | 'absent') {
  await page.addInitScript((state) => {
    const writeText = () =>
      state === 'works' ? Promise.resolve() : Promise.reject(new DOMException('Write permission denied.', 'NotAllowedError'))
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: state === 'absent' ? undefined : { writeText } })
  }, state)
}

const said = (page: Page) => page.locator('.bn-toast:visible, [role="alert"]:visible')

for (const state of ['refuses', 'absent'] as const) {
  test(`Copy on a run log says it failed when the clipboard ${state === 'absent' ? 'is absent' : 'refuses'}`, async ({ page }) => {
    /* One state at each width: the head is narrower at 820. */
    await setViewport(page, { width: state === 'absent' ? 1440 : 820, height: 900 })
    await clipboard(page, state)
    await open(page)
    await pick(page)
    /* The log and its fold are drawn only when the preview answers. */
    await expect(page.locator('.livecheck-console')).toContainText('agreed')
    await revealServerSaid(panel(page))
    const copy = panel(page).getByRole('button', { name: 'Copy what would change' })
    await expect(copy).toBeVisible()
    await expect(said(page)).toHaveCount(0)
    await copy.click()

    await expect(said(page), 'a press that copied nothing shows nothing').not.toHaveCount(0)
    await expect(said(page).first()).toContainText(/cop(y|ied)/i)
    await settleMotion(page)
    const onTop = await said(page).first().evaluate((el) => {
      const box = el.getBoundingClientRect()
      return el.contains(document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2))
    })
    expect(onTop, 'the words are behind the sheet').toBe(true)

    await copy.click()
    const words = panel(page).locator('.runslog').getByRole('alert')
    await expect(words, 'the failure is not said in the head of the log that was pressed').toHaveText('Not copied. Select the text by hand.')
    await expect(said(page), 'a second press stacked a second message').toHaveCount(1)
    const covered = await words.evaluate((el) => {
      const a = el.getBoundingClientRect()
      /* The sheet's own buttons: the page behind it is covered by the sheet, not by these words. */
      return [...el.closest('[role="dialog"]')!.querySelectorAll('button')]
        .filter((button) => {
          const b = button.getBoundingClientRect()
          return b.width > 0 && a.left < b.right - 0.5 && b.left < a.right - 0.5 && a.top < b.bottom - 0.5 && b.top < a.bottom - 0.5
        })
        .map((button) => button.getAttribute('aria-label') ?? button.textContent)
    })
    expect(covered, 'the words lie over a button').toEqual([])
  })
}

test('Copy on a run log that worked raises no failure', async ({ page }) => {
  await clipboard(page, 'works')
  await open(page)
  await pick(page)
  /* The log and its fold are drawn only when the preview answers. */
  await expect(page.locator('.livecheck-console')).toContainText('agreed')
  await revealServerSaid(panel(page))
  await panel(page).getByRole('button', { name: 'Copy what would change' }).click()

  await expect(panel(page).getByRole('status').filter({ hasText: 'Copied' })).toHaveCount(1)
  await expect(said(page)).toHaveCount(0)
})

/* `server/pipeline_routes.py` `do_live_export` passes `tcg_export`'s refusal through, under its own code. */
test('a fetch of the live listings an expired sign-in stopped offers the sign-in press, and fetches again after the save', async ({ page }) => {
  let fetches = 0
  await open(page)
  await page.route(/\/pipeline\/live-export$/, async (route) => {
    fetches += 1
    const message =
      "TCGplayer sent the download to its sign-in page, so the saved session has expired. Sign in again in Chrome on the Mac, then press Use Chrome's Sign-in. Nothing was written."
    await route.fulfill({ status: 502, contentType: 'application/json', body: JSON.stringify({ error: { code: 'tcg_session_expired', message } }) })
  })
  const saves = await stubSignIn(page)
  await panel(page).getByRole('button', { name: 'Fetch your live listings' }).click()
  await expect.poll(() => fetches, { message: 'control: the fetch reached the server' }).toBe(1)
  await expect(panel(page).getByRole('button', { name: SIGN_IN_PRESS }), 'the sheet offers the sign-in press').toBeVisible()
  await signInThenTriedAgain(panel(page), saves, () => fetches, /try again|fetch your live listings/i)
})
