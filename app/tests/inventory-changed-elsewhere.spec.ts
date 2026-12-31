// Protects: A window that changed under the Inventory screen says so in a toast when the person comes back to it, and nothing on screen moves until they press "Show it again". A return that reads the same answer, or fails to read, shows nothing, and a later toast does not push the changed toast out. A whole-box press from a screen that another device has passed names the box as the screen read it, is refused, and offers the box as it is now.
// Governs: D313
import { expect, test, type Locator, type Page } from '@playwright/test'
import { card as inventoryCard } from './cardFixtures'
import { sealEveryTest, settleAnimations, unloadPrevented } from './shell'
import { setViewport } from './phoneSwitch'
import { afterPaint } from './motionSettled'
import { markNow, watchShifts } from './layoutShift'
import { addStatusToast } from './statusToast'
import { focusUnderDialog } from './focusHeld'
import { changedToast, gate, rectOf, returnToWindow, shiftsSince, showAgain } from './changedElsewhere'
import { POUNCING, RENGAR_BOXES, RENGAR_CARDS, UNSEEN_ALT, UNSEEN_PLAIN, openInventory, searchFor, type InventoryStore } from './inventoryWire'

sealEveryTest({ store: true })

/** The store where another window has changed the search answer: "rengar" now finds two cards, not three. */
function rengarStore(): InventoryStore {
  return {
    boxes: RENGAR_BOXES,
    cards: { ...RENGAR_CARDS },
    search: (query) => ({ query, groups: [UNSEEN_PLAIN, UNSEEN_ALT, POUNCING] }),
  }
}
const withoutPouncing = (query: string) => ({ query, groups: [UNSEEN_PLAIN, UNSEEN_ALT] })
const ORDERS_DOWN = { status: 500, contentType: 'application/json', body: JSON.stringify({ error: { code: 'store_unavailable', message: 'The store did not answer.' } }) }
/** Two names stay, so the walk draws copy rows and not the printing chooser. */
const withoutAlternateArt = (query: string) => ({ query, groups: [UNSEEN_PLAIN, POUNCING] })

/* INVENTORY SEARCH RESULTS. The screen shows the answer it had; the return reads `/search?q=rengar` again,
 * and the answer now names two cards. The toast shows, and all three rows stay drawn until the press. */
for (const width of [1440, 820]) {
  test.describe(`a return that changes the search answer at ${width}`, () => {
    test.use({ viewport: { width, height: 900 } })

    test('shows the toast and leaves the old rows drawn', async ({ page }) => {
      const store = rengarStore()
      await watchShifts(page)
      await openInventory(page, store)
      await searchFor(page, 'rengar')
      await expect(page.locator('.browse-row', { hasText: 'Rengar, Pouncing' }), 'the search shows Rengar, Pouncing before the return').toHaveCount(1)

      store.search = withoutPouncing
      const mark = await markNow(page)
      await returnToWindow(page)

      await expect(changedToast(page), 'a return that reads a different search answer shows the toast').toBeVisible()
      await expect(showAgain(page), 'the toast offers "Show it again"').toBeVisible()
      await expect(page.locator('.browse-row', { hasText: 'Rengar, Pouncing' }), 'the rows stay as they were until the press').toHaveCount(1)
      await shiftsSince(page, mark)
    })
  })
}

/* AN ORDER FETCHED ELSEWHERE. The copies are the same, and the return reads `/orders` too: the copy is now wanted. The
 * toast shows, and the buyer's mark waits for the press. A press whose orders read fails keeps the toast, or the copy
 * would read as free. */
test.describe('a return that finds a new order for the card on screen, at 1440', () => {
  test.use({ viewport: { width: 1440, height: 900 } })

  test('shows the toast, and "Show it again" draws the buyer\'s mark', async ({ page }) => {
    const store = rengarStore()
    store.owed = []
    const read = page.waitForResponse(/\/orders$/)
    await openInventory(page, store)
    await read
    const mark = page.locator('.card-locations-owner .card-locations-claim')
    await expect(page.locator('.card-locations-owner .card-locations-row').first(), 'the copies are drawn before the return').toBeVisible()
    await expect(page.locator('.inventory-copies [aria-busy="true"]')).toHaveCount(0)
    await expect(mark, 'no order wants the card yet').toHaveCount(0)

    store.owed = [{ number: '90201', buyer: 'Older Buyer', lines: [{ sku: '9300001', outstanding: 1 }] }]
    await returnToWindow(page)

    await expect(changedToast(page), 'a return that reads a new order shows no toast').toBeVisible()
    await expect(mark, 'the mark is drawn before the press').toHaveCount(0)

    let down = true
    await page.route(/\/orders$/, (route) => (down ? route.fulfill(ORDERS_DOWN) : route.fallback()))
    const failed = page.waitForResponse(/\/orders$/)
    await showAgain(page).click()
    await failed
    await expect(changedToast(page).getByText('It did not load.', { exact: true }), 'a press whose orders read failed does not say it did not load').toBeVisible()
    await expect(mark, 'the failed press drew a mark').toHaveCount(0)

    down = false
    await changedToast(page).getByRole('button', { name: 'Try again', exact: true }).click()
    await expect(mark, 'the press does not draw the buyer on the wanted copy').toContainText('Older Buyer')
  })
})

/* THE PRESS THAT THE FAILED LINE HIDES hands its focus on: under the keys sheet, a focus that drops reaches the page behind it. */
test('"Show it again" that fails does not drop the focus to the page behind the open sheet', async ({ page }) => {
  await setViewport(page, { width: 1440, height: 900 })
  const store = rengarStore()
  await openInventory(page, store)
  await searchFor(page, 'rengar')
  await expect(page.locator('.browse-row', { hasText: 'Rengar, Pouncing' })).toHaveCount(1)
  store.search = withoutPouncing
  await returnToWindow(page)
  await expect(showAgain(page)).toBeVisible()
  await page.locator('body').click({ position: { x: 2, y: 2 } })
  await page.keyboard.press('?')
  await expect(page.getByRole('dialog')).toBeVisible()
  await page.route(/\/search\?/, (route) => route.fulfill(ORDERS_DOWN))
  await showAgain(page).focus()
  await expect(showAgain(page), 'control: the press holds the focus').toBeFocused()

  await page.keyboard.press('Enter')

  await expect(changedToast(page).getByText('It did not load.', { exact: true }), 'control: the press failed').toBeVisible()
  expect(await focusUnderDialog(page), 'the hidden press dropped the focus').toBe('the dialog or a message')
})

/* BOX BROWSE WITH THE MANAGE SHEET OPEN. Another window added a card to box 1. The toast sits left of the
 * sheet, and the box stays as it was until the press. */
for (const width of [1440, 820]) {
  test.describe(`a return that changes the box under an open Manage sheet at ${width}`, () => {
    test.use({ viewport: { width, height: 900 } })

    test('shows the toast left of the sheet and moves nothing', async ({ page }) => {
      const store = rengarStore()
      await watchShifts(page)
      await openInventory(page, store)
      await expect(page.getByRole('list', { name: 'Captured cards, in box-walk order' }), 'the box lists its captured cards before the return').toBeVisible()

      await page.getByRole('button', { name: 'Manage', exact: true }).click()
      const sheet: Locator = page.locator('.bn-sheet.inv-sheet')
      await expect(sheet, 'Manage opens the box sheet').toBeVisible()
      await settleAnimations(page)

      store.cards = {
        ...RENGAR_CARDS,
        '1/4': { ...inventoryCard({ box: 1, index: 4, section: 2, name: 'Rengar, Pouncing', number: '025', sku: '9300004', condition: 'Near Mint' }), printed_total: '221' },
      }
      const mark = await markNow(page)
      await returnToWindow(page)

      await expect(changedToast(page), 'a return that reads a different box shows the toast').toBeVisible()
      const t = await rectOf(changedToast(page), 'the toast')
      const s = await rectOf(sheet, 'the Manage sheet')
      expect(t.right <= s.left + 1, `the toast sits left of the sheet: toast right ${t.right}, sheet left ${s.left}`).toBe(true)
      await expect(page.getByRole('button', { name: 'Box 1, 3 captured', exact: true }), 'the box rail still reads three captured until the press').toBeVisible()
      await shiftsSince(page, mark)
    })
  })
}

test.describe('the toast at 1440, against a control and a full stack', () => {
  test.use({ viewport: { width: 1440, height: 900 } })

  /* THE CONTROL. A return that reads the same answer, or whose read fails, shows nothing. The changed answer is
   * set before the failing read, so a toast from a read that did land would show here. */
  test('a return that matches, or whose read fails, shows no toast', async ({ page }) => {
    const store = rengarStore()
    store.owed = [{ number: '90201', lines: [{ sku: '9300001', outstanding: 1 }] }]
    await openInventory(page, store)
    await searchFor(page, 'rengar')

    // A return reads the search, then the box on the walk and the box roster, in that order, each after the last.
    // The reads land after the 300ms debounce, so the case waits for each one and not for a clock.
    const matched = Promise.all([
      page.waitForResponse(/\/search\?q=rengar/),
      page.waitForResponse(/\/inventory\/1$/),
      page.waitForResponse(/\/boxes(\?with_digest=1)?$/),
    ])
    await returnToWindow(page)
    await matched
    await afterPaint(page)
    await expect(changedToast(page), 'a return that reads the same answer shows no toast').toHaveCount(0)

    let failing = false
    await page.route(/\/search\?/, (route) =>
      failing
        ? route.fulfill({ status: 500, contentType: 'application/json', body: '{"error":"read failed"}' })
        : route.fallback(),
    )
    store.search = withoutAlternateArt
    failing = true
    const failed = page.waitForResponse(/\/search\?/)
    await returnToWindow(page)
    await failed
    await afterPaint(page)
    await expect(changedToast(page), 'a return whose read fails shows no toast').toHaveCount(0)
    const alternate = page.locator('.browse-row', { hasText: 'Alternate Art' })
    await expect(alternate, 'the rows stay as they were').toHaveCount(1)

    /* A FAILED ORDERS READ HIDES NOTHING THAT WAS READ. The copies read, and they differ, so the change is said. The
       press draws every answer or none, so it draws nothing while the orders read still fails. */
    failing = false
    const claims = page.locator('.card-locations-owner .card-locations-claim')
    await expect(claims, 'the fixture marks no copy').not.toHaveCount(0)
    let ordersDown = true
    await page.route(/\/orders$/, (route) => (ordersDown ? route.fulfill(ORDERS_DOWN) : route.fallback()))
    const unread = page.waitForResponse(/\/orders$/)
    await returnToWindow(page)
    await unread
    await expect(changedToast(page), 'a failed orders read hid that the copies changed in another window').toBeVisible()
    await expect(claims, 'the failed return read took the mark away').not.toHaveCount(0)
    const refused = page.waitForResponse(/\/orders$/)
    await showAgain(page).click()
    await refused
    await expect(changedToast(page).getByText('It did not load.', { exact: true }), 'a press whose orders read failed does not say it did not load').toBeVisible()
    await expect(alternate, 'the failed press drew part of the new answers').toHaveCount(1)

    ordersDown = false
    await changedToast(page).getByRole('button', { name: 'Try again', exact: true }).click()
    await expect(alternate, '"Try again" does not draw the copies that were read').toHaveCount(0)
  })

  /* A SIXTH TOAST DOES NOT PUSH THIS ONE OUT. The changed toast stands; five other toasts follow it. The kit
   * fades its oldest toast once more than five stand (`kit/toast.tsx`, `toast`), so the changed toast must be
   * kept out of that fade. */
  test('a later toast does not push the changed toast out', async ({ page }) => {
    const store = rengarStore()
    await openInventory(page, store)
    await searchFor(page, 'rengar')

    store.search = withoutPouncing
    await returnToWindow(page)
    await expect(changedToast(page), 'a return that reads a different search answer shows the toast').toBeVisible()

    for (let n = 1; n <= 5; n += 1) await addStatusToast(page, `Another toast ${n}`)
    await expect(page.locator('.bn-toast', { hasText: 'Another toast 5' }), 'the five later toasts are drawn').toBeVisible()

    await expect(changedToast(page), 'a later toast pushed the changed toast out of the stack').not.toHaveAttribute('data-leaving', 'true')
    await expect(showAgain(page), 'the changed toast still offers "Show it again"').toBeVisible()
  })
})

/* THE PRESS, AT 1440. "Show it again" reads the answer again and draws it only when that read lands. While the
 * read is out, the press is busy and the old rows stay. A read that fails says so in the toast and draws nothing. */
const pouncingRows = (page: Page) => page.locator('.browse-row', { hasText: 'Rengar, Pouncing' })

/** Records what the changed toast's press does, in the page, so a case waits for the press to end with no clock:
 *  `pressFinished` turns true once the press has gone busy and come back. */
async function recordPress(page: Page): Promise<void> {
  await page.evaluate(() => {
    const press = { wentBusy: false, finished: false }
    ;(window as unknown as { __press: typeof press }).__press = press
    const observer = new MutationObserver(() => {
      if (document.querySelector('.bn-toast-action[data-busy="true"]') !== null) press.wentBusy = true
      else if (press.wentBusy) press.finished = true
    })
    observer.observe(document.body, { subtree: true, attributes: true, attributeFilter: ['data-busy'] })
  })
}
const pressFinished = (page: Page) => page.evaluate(() => (window as unknown as { __press?: { finished: boolean } }).__press?.finished === true)

const dismissStatusToast = (page: Page, title: string) =>
  page.locator('.bn-toast', { hasText: title }).getByRole('button', { name: 'Dismiss', exact: true }).click()

/** The server's answer to marking Box 1 Card 1 sold. The store takes the sale when the request comes, and the answer
 *  goes out when `hold` opens, or at once when no hold is given. */
async function answerSale(page: Page, store: InventoryStore, hold: ReturnType<typeof gate> | null): Promise<void> {
  await page.route(/\/inventory\/1\/1\/sold$/, async (route) => {
    store.cards = { ...store.cards, '1/1': { ...store.cards['1/1']!, state: 'sold' } }
    store.search = (query) => ({ query, groups: [UNSEEN_ALT, POUNCING] })
    if (hold !== null) await hold.promise
    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ position: '1/1', box: 1, index: 1, undone: false, state: 'sold', previous_state: 'identified', restores_to: 'identified', listing: null, card: null }),
    })
  })
}

/* A SALE IN THIS WINDOW. The person marks a copy sold on this screen, which draws its own answer. A return that
 * then reads the same answer shows no toast: the only thing that changed is this window's own write. */
test.describe('a sale in this window, at 1440', () => {
  test.use({ viewport: { width: 1440, height: 900 } })

  test('a sale in this window, then a return, shows no toast', async ({ page }) => {
    const store = rengarStore()
    await openInventory(page, store)
    await searchFor(page, 'rengar')

    await answerSale(page, store, null)
    const sold = page.waitForResponse(/\/inventory\/1\/1\/sold$/)
    await page.getByRole('button', { name: 'Mark Sold: Box 1, Section 1, Card 1', exact: true }).click()
    await sold
    await expect(page.getByRole('button', { name: 'Mark Sold: Box 1, Section 1, Card 1', exact: true }), 'the screen shows the copy sold').toHaveCount(0)

    const matched = Promise.all([
      page.waitForResponse(/\/search\?q=rengar/),
      page.waitForResponse(/\/inventory\/1$/),
      page.waitForResponse(/\/boxes(\?with_digest=1)?$/),
    ])
    await returnToWindow(page)
    await matched
    await afterPaint(page)
    await expect(changedToast(page), 'a return after this window\'s own sale shows no toast').toHaveCount(0)
  })
})

/* A SALE THAT BEGINS WHILE THE RETURN READS. The orders read is held, the person marks a copy sold, and only then
 * does the read land with a new order. What it found is older than this window's own write, so nothing is said. */
test.describe('a sale that begins while the return reads, at 1440', () => {
  test.use({ viewport: { width: 1440, height: 900 } })

  test('shows no toast', async ({ page }) => {
    const store = rengarStore()
    store.owed = []
    const first = page.waitForResponse(/\/orders$/)
    await openInventory(page, store)
    await first
    await searchFor(page, 'rengar')
    await expect(page.locator('.inventory-copies [aria-busy="true"]')).toHaveCount(0)

    const read = gate()
    await page.route(/\/orders$/, async (route) => {
      await read.promise
      return route.fallback()
    })
    store.owed = [{ number: '90201', buyer: 'Older Buyer', lines: [{ sku: '9300001', outstanding: 1 }] }]
    const asked = page.waitForRequest(/\/orders$/)
    await returnToWindow(page)
    await asked

    const sale = gate()
    await answerSale(page, store, sale)
    const sent = page.waitForRequest(/\/inventory\/1\/1\/sold$/)
    await page.getByRole('button', { name: 'Mark Sold: Box 1, Section 1, Card 1', exact: true }).click()
    await sent

    // Every request from here but the held sale must end before the screen is judged.
    let out = 0
    page.on('request', () => { out += 1 })
    page.on('requestfinished', () => { out -= 1 })
    page.on('requestfailed', () => { out -= 1 })
    const landed = page.waitForResponse(/\/orders$/)
    read.open()
    await (await landed).finished()
    await expect.poll(() => out <= 0).toBe(true)
    await afterPaint(page)
    await expect(changedToast(page), 'a read that a write of this window passed shows no toast').toHaveCount(0)
    sale.open()
  })
})

/* NO LEFTOVER BOXES. The changed toast stands, so the stack never empties on its own. Two other toasts are dismissed
 * while it stands; each keeps its box until the stack empties, so once they have faded they must take their boxes
 * away, or they hold the rail's space for as long as the changed toast stands. */
test.describe('dismissing other toasts while the changed toast stands, at 1440', () => {
  test.use({ viewport: { width: 1440, height: 900 } })

  test('dismissing other toasts while the changed toast stands leaves no leftover boxes', async ({ page }) => {
    const store = rengarStore()
    await openInventory(page, store)
    await searchFor(page, 'rengar')
    store.search = withoutPouncing
    await returnToWindow(page)
    await expect(changedToast(page), 'a return that reads a different search answer shows the toast').toBeVisible()

    await addStatusToast(page, 'Another toast 1')
    await addStatusToast(page, 'Another toast 2')
    for (const n of [1, 2]) await dismissStatusToast(page, `Another toast ${n}`)
    await expect(page.locator('.bn-toast'), 'the dismissed toasts leave their boxes behind while the changed toast stands').toHaveCount(1)
    await expect(changedToast(page), 'the changed toast still stands').toBeVisible()
  })

  /* A DISMISSED TOAST BENEATH THE CHANGED ONE. The stack grows up from the bottom, so a toast made before the
   * changed one stands below it. When that toast fades it keeps its box, so the changed toast does not move. */
  test('a dismissed toast beneath the changed toast leaves the changed toast where it stands', async ({ page }) => {
    const store = rengarStore()
    await openInventory(page, store)
    await searchFor(page, 'rengar')
    await addStatusToast(page, 'Earlier toast')
    store.search = withoutPouncing
    await returnToWindow(page)
    await expect(changedToast(page), 'a return that reads a different search answer shows the toast').toBeVisible()
    await addStatusToast(page, 'Later toast')
    await expect(page.locator('.bn-toast', { hasText: 'Later toast' }), 'the later toast is drawn').toBeVisible()
    await settleAnimations(page)
    const before = await rectOf(changedToast(page), 'the changed toast')

    await dismissStatusToast(page, 'Earlier toast')
    await dismissStatusToast(page, 'Later toast')
    // The earlier toast's fade runs first, so once the later toast's box has gone, both fades have run. The wait is
    // on that box, not on a count, because a count can pass through a state that holds only for a moment.
    await expect(page.locator('.bn-toast', { hasText: 'Later toast' }), 'the later toast fades away').toHaveCount(0)
    const after = await rectOf(changedToast(page), 'the changed toast')
    const moved = Math.max(Math.abs(after.top - before.top), Math.abs(after.bottom - before.bottom))
    expect(moved, `the changed toast moved by ${moved}px when a dismissed toast faded beneath it: before ${before.top}-${before.bottom}, after ${after.top}-${after.bottom}`).toBeLessThan(0.5)
  })
})

test.describe('the press on the changed search toast, at 1440', () => {
  test.use({ viewport: { width: 1440, height: 900 } })

  /** Opens the search, then changes the answer under it and returns: the toast stands, the rows are unchanged. */
  async function openChangedSearch(page: Page, store: InventoryStore): Promise<void> {
    await openInventory(page, store)
    await searchFor(page, 'rengar')
    store.search = withoutPouncing
    await returnToWindow(page)
    await expect(showAgain(page), 'a return that reads a different search answer shows the toast').toBeVisible()
  }

  test('a press is busy until its read lands, then draws the new answer', async ({ page }) => {
    const store = rengarStore()
    await openChangedSearch(page, store)

    const release = gate()
    let holding = false
    await page.route(/\/search\?/, async (route) => {
      if (holding) await release.promise
      return route.fallback()
    })
    holding = true
    const answered = page.waitForResponse(/\/search\?/)
    // A failed assertion below ends the case before this read is awaited; the handler keeps its timeout out of the report.
    answered.catch(() => undefined)
    await showAgain(page).click()

    await expect(showAgain(page), 'the press is busy while its read is out').toHaveAttribute('data-busy', 'true')
    await expect(showAgain(page), 'the busy press says it is busy to assistive tech').toHaveAttribute('aria-busy', 'true')
    await expect(pouncingRows(page), 'the old rows stay drawn while the press reads').toHaveCount(1)

    release.open()
    await answered
    await expect(pouncingRows(page), 'the press draws the new answer: Rengar, Pouncing is gone').toHaveCount(0)
    await expect(changedToast(page), 'a press that drew the answer dismisses the toast').toHaveCount(0)
  })

  test('a press whose read fails says it did not load, and "Try again" draws the new answer', async ({ page }) => {
    const store = rengarStore()
    await openChangedSearch(page, store)

    let failing = false
    await page.route(/\/search\?/, (route) =>
      failing
        ? route.fulfill({ status: 500, contentType: 'application/json', body: '{"error":"read failed"}' })
        : route.fallback(),
    )
    failing = true
    const failed = page.waitForResponse(/\/search\?/)
    await showAgain(page).click()
    await failed

    await expect(changedToast(page).getByText('It did not load.', { exact: true }), 'a failed press says it did not load').toBeVisible()
    await expect(pouncingRows(page), 'the old rows stay drawn after a failed press').toHaveCount(1)

    failing = false
    await changedToast(page).getByRole('button', { name: 'Try again', exact: true }).click()
    await expect(pouncingRows(page), '"Try again" draws the new answer').toHaveCount(0)
    await expect(changedToast(page), 'a try that drew the answer dismisses the toast').toHaveCount(0)
  })

  /* A PRESS DURING THIS WINDOW'S OWN WRITE. While a write of this window's is out, the press reads nothing: it is
   * refused and stays a press, so "Show it again" stays and nothing says it did not load. */
  test('a press during this window\'s own write keeps "Show it again"', async ({ page }) => {
    const store = rengarStore()
    await openChangedSearch(page, store)

    const hold = gate()
    await answerSale(page, store, hold)
    const sent = page.waitForRequest(/\/inventory\/1\/1\/sold$/)
    const answered = page.waitForResponse(/\/inventory\/1\/1\/sold$/)
    answered.catch(() => undefined)
    await page.getByRole('button', { name: 'Mark Sold: Box 1, Section 1, Card 1', exact: true }).click()
    await sent
    await recordPress(page)

    await showAgain(page).click()
    await expect.poll(() => pressFinished(page), 'the press runs to its end while the write is out').toBe(true)
    await expect(showAgain(page), 'a press during a write keeps "Show it again"').toBeVisible()
    await expect(changedToast(page).getByText('It did not load.', { exact: true }), 'a press during a write does not say it did not load').toBeHidden()

    hold.open()
    await answered
  })

  test('dismissing the toast with x, then a later return with the same change, shows it again', async ({ page }) => {
    const store = rengarStore()
    await openChangedSearch(page, store)

    await changedToast(page).getByRole('button', { name: 'Dismiss', exact: true }).click()
    await expect(changedToast(page), 'x dismisses the toast').toHaveCount(0)
    await expect(pouncingRows(page), 'dismissing keeps the old rows').toHaveCount(1)

    // A presence check polls until the toast draws, so it needs no read to wait on.
    await returnToWindow(page)
    await expect(changedToast(page), 'a later return that reads the change shows the toast again').toBeVisible()
  })
})

/* A WHOLE-BOX PRESS FROM AN OLD SCREEN. Another device changed box 1 after the Manage sheet read it. The press names the
 * box as this screen read it (`content_digest`), never as it is at the press, and the server refuses the old name. */
const CHANGED_SAID = 'Box 1 changed since this screen read it. Nothing was changed.'
const TWO_BOXES = {
  boxes: [
    { ...RENGAR_BOXES.boxes[0]!, sections: [1, 3] },
    {
      ...RENGAR_BOXES.boxes[0]!, box: 2, bid: 2, name: 'Spares', cards: 0, on_hand: 0, fill: 0, next_index: 1, sections: [1],
      layout_token: 'token-2', sections_detail: [{ section: 1, div: 'div-1', start: 1, end: 1, count: 0 }],
    },
  ],
}

type BoxWrite = { url: string; body: Record<string, unknown> | null }

/** The box writes, answered as the server answers them: a write that names another digest than the box's own is `box_changed`.
 *  The refusal goes out when `hold` opens. */
async function guardedBox(page: Page, store: InventoryStore, pattern: RegExp, method: string, writes: BoxWrite[], hold: ReturnType<typeof gate>): Promise<void> {
  await page.route(pattern, async (route) => {
    const request = route.request()
    if (request.method() !== method) return route.fallback()
    const body = request.postDataJSON() as Record<string, unknown> | null
    writes.push({ url: request.url(), body })
    await hold.promise
    const named = method === 'DELETE' ? new URL(request.url()).searchParams.get('content_digest') : body?.content_digest
    return named === store.digest
      ? route.fulfill({ status: 500, contentType: 'application/json', body: '{"error":"this case never sends a current digest"}' })
      : route.fulfill({ status: 409, contentType: 'application/json', body: JSON.stringify({ error: { code: 'box_changed', message: CHANGED_SAID } }) })
  })
}

const sheetOf = (page: Page) => page.locator('.boxops-sheet')

const OLD_PRESSES: readonly {
  title: string
  pattern: RegExp
  method: string
  /** Sets the press up and answers the button that sends the write. */
  press: (page: Page) => Promise<Locator>
  /** What the person presses while the write is out: the busy button again, or a plain text of the sheet. */
  meanwhile?: 'the button again' | '.bn-field-hint'
}[] = [
  {
    title: 'Delete this box',
    pattern: /\/boxes\/1(\?.*)?$/,
    method: 'DELETE',
    press: async (page) => {
      await page.getByRole('button', { name: /^Delete$/ }).click()
      return page.getByRole('button', { name: 'Delete this box permanently' })
    },
    meanwhile: 'the button again',
  },
  {
    title: 'Move, whole box',
    pattern: /\/inventory\/1\/move$/,
    method: 'POST',
    press: async (page) => {
      await page.getByRole('button', { name: /^Move,/ }).click()
      await sheetOf(page).locator('.bn-field .bn-pick').click()
      await page.locator('.bn-pick-opt', { hasText: 'Spares' }).click()
      await sheetOf(page).locator('.bn-section-pick-item').first().click()
      return sheetOf(page).getByRole('button', { name: 'Move', exact: true })
    },
    meanwhile: '.bn-field-hint',
  },
  {
    title: 'Claims, whole box',
    pattern: /\/inventory\/1$/,
    method: 'PUT',
    press: async (page) => {
      await page.getByRole('button', { name: /^Claims/ }).click()
      await page.locator('.boxops-claim-row', { hasText: /note/i }).getByRole('switch').check()
      await page.getByRole('textbox', { name: 'Note' }).fill('blue eyes')
      return page.getByRole('button', { name: /^Apply to/ })
    },
  },
  {
    title: 'Save names',
    pattern: /\/boxes\/1$/,
    method: 'PUT',
    press: async (page) => {
      await page.getByRole('button', { name: /^Section Names/ }).click()
      await sheetOf(page).getByRole('textbox').first().fill('Rares')
      return page.getByRole('button', { name: 'Save names' })
    },
    meanwhile: 'the button again',
  },
]

for (const old of OLD_PRESSES) {
  test(`${old.title} from an old screen names the box as it was read, and offers it as it is now`, async ({ page }) => {
    const store: InventoryStore = { ...rengarStore(), boxes: TWO_BOXES, digest: 'digest-read' }
    const writes: BoxWrite[] = []
    await page.route(/\/games$/, (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ games: [], default: 'riftbound', products: [], product_game: null }) }))
    await page.route(/\/inventory\/2$/, (route) => route.fulfill({ status: 200, contentType: 'application/json', body: '{"version":2,"cards":{},"listings":{}}' }))
    await openInventory(page, store)
    const hold = gate()
    await guardedBox(page, store, old.pattern, old.method, writes, hold)
    await page.getByRole('button', { name: 'Box 1, 3 captured', exact: true }).click()
    await expect(page.getByRole('list', { name: 'Captured cards, in box-walk order' }), 'box 1 is the box on screen').toBeVisible()
    await page.getByRole('button', { name: 'Manage', exact: true }).click()
    await expect(sheetOf(page).getByRole('button', { name: 'Rename' }), 'the Manage sheet is drawn').toBeVisible()

    // The other device: box 1 now holds five cards. Nothing tells this screen.
    store.digest = 'digest-now'
    store.boxes = { boxes: [{ ...TWO_BOXES.boxes[0]!, cards: 5, on_hand: 5, fill: 5, next_index: 6 }, TWO_BOXES.boxes[1]!] }
    const send = await old.press(page)
    // In the window first, so the click below does not scroll it away from the place read here.
    await send.scrollIntoViewIfNeeded()
    const at = await rectOf(send, 'the button that sends the write')
    await send.click()

    await expect.poll(() => writes.length, 'the press sends its write').toBe(1)
    if (old.meanwhile === 'the button again') {
      await expect(page.locator('.boxops-body button[data-busy="true"]').first(), 'control: the sheet is busy with the write').toBeVisible()
      // By place, not by locator: a busy button takes no pointer, so the press lands on what is under it.
      await page.mouse.click((at.left + at.right) / 2, (at.top + at.bottom) / 2)
    } else if (old.meanwhile !== undefined) {
      await sheetOf(page).locator(old.meanwhile).first().click()
    }
    hold.open()
    const named = old.method === 'DELETE' ? new URL(writes[0]!.url).searchParams.get('content_digest') : writes[0]!.body?.content_digest
    expect(named, 'the write names the box as this screen read it').toBe('digest-read')
    await expect(page.getByText(/changed since/i).first(), 'the refusal says that the box changed').toBeVisible()
    await expect(page.locator('.bn-toast', { hasText: /is gone|There is no undo/ }), 'a refused press never says the box is gone').toHaveCount(0)
    if (old.title === 'Save names') await expect(sheetOf(page).getByRole('textbox').first(), 'the typed name is kept').toHaveValue('Rares')

    await page.getByRole('button', { name: /show it again|reload|read it again/i }).first().click()
    await expect(page.getByRole('button', { name: 'Box 1, 5 captured', exact: true }), 'the press offered draws the box as it is now').toBeAttached()
  })
}

/* A NEWER READ CAN RENUMBER THE SECTIONS under the open names editor. A name that he did not type is no unsaved work. */
for (const typed of [false, true]) {
  test(`section names drawn again under new numbers hold the page ${typed ? 'for the name he typed' : 'for nothing where he typed none'}`, async ({ page }) => {
    const named = (...sections: (readonly [div: string, name: string])[]) => ({
      ...RENGAR_BOXES.boxes[0]!,
      sections: sections.map((_, at) => at + 1),
      sections_detail: sections.map(([div, name], at) => ({ section: at + 1, div, start: at + 1, end: at + 1, count: 1, name })),
    })
    const store: InventoryStore = { ...rengarStore(), boxes: { boxes: [named(['div-1', 'Rares'], ['div-2', 'Commons'])] }, digest: 'digest-read' }
    const writes: BoxWrite[] = []
    await openInventory(page, store)
    const hold = gate()
    await guardedBox(page, store, /\/boxes\/1$/, 'PUT', writes, hold)
    await page.getByRole('button', { name: 'Box 1, 3 captured', exact: true }).click()
    await manageOf(page).click()
    await page.getByRole('button', { name: /^Section Names/ }).click()
    const names = sheetOf(page).getByRole('textbox')
    await expect(names, 'control: each section has its field').toHaveCount(2)
    if (typed) await names.nth(1).fill('Bulk')

    // The other device puts a section in front, so both of these take a new number.
    store.digest = 'digest-now'
    store.boxes = { boxes: [named(['div-0', 'Holos'], ['div-1', 'Rares'], ['div-2', 'Commons'])] }
    await page.getByRole('button', { name: 'Save names' }).click()
    await expect.poll(() => writes.length, 'control: the press sends its write').toBe(1)
    hold.open()
    await page.getByRole('button', { name: /show it again/i }).first().click()

    await expect(names, 'control: the editor draws the box as it is now').toHaveCount(3)
    await expect(names.nth(1)).toHaveValue('Rares')
    await expect(names.nth(2)).toHaveValue(typed ? 'Bulk' : 'Commons')
    await afterPaint(page)
    expect(await unloadPrevented(page), typed ? 'the typed name no longer holds the page' : 'a name he did not type holds the page').toBe(typed)
  })
}

/* A REFUSAL THAT LANDS AFTER THE PERSON LEFT THE PRESS. The button it would stand at has left the page. */
const manageOf = (page: Page) => page.getByRole('button', { name: 'Manage', exact: true })
const cancelDelete = (page: Page) => page.locator('.boxops-confirm').getByRole('button', { name: 'Cancel' }).click()
async function closeManage(page: Page): Promise<void> {
  await page.keyboard.press('Escape')
  await expect(sheetOf(page), 'the sheet is closed').toHaveCount(0)
}

const LATE: readonly {
  after: string
  leave: (page: Page) => Promise<void>
  /** Whether the toast offers Show It Again: the opening of Manage that was pressed on still stands. */
  offers: boolean
  /** Manage is closed once the toast is up, in place of the press. */
  closesAfter?: true
  /** A later write on the box lands from the open sheet, in place of the press. */
  savesAfter?: true
  /** A second delete from the same opening is refused too, over a box that has changed again. */
  refusedAgain?: true
}[] = [
  { after: 'Cancel', leave: cancelDelete, offers: true },
  { after: 'Cancel, with Manage closed once the toast is up', leave: cancelDelete, offers: true, closesAfter: true },
  { after: 'Cancel, with a second delete refused from the same opening', leave: cancelDelete, offers: true, refusedAgain: true },
  { after: 'Escape', leave: closeManage, offers: false },
  {
    after: 'Manage was closed and opened again',
    offers: false,
    leave: async (page) => {
      await closeManage(page)
      await manageOf(page).click()
      await expect(sheetOf(page).getByRole('button', { name: 'Rename' }), 'the sheet is open again').toBeVisible()
    },
  },
  {
    after: 'Manage was closed and opened again, with a later write landing from it',
    offers: false,
    savesAfter: true,
    leave: async (page) => {
      await closeManage(page)
      await manageOf(page).click()
      await expect(sheetOf(page).getByRole('button', { name: 'Rename' }), 'the sheet is open again').toBeVisible()
    },
  },
]

for (const late of LATE) {
  test(`a refused delete that lands after ${late.after} is one toast, and the box is drawn as it is now`, async ({ page }) => {
    const store: InventoryStore = { ...rengarStore(), boxes: TWO_BOXES, digest: 'digest-read' }
    await openInventory(page, store)
    const hold = gate()
    const writes: BoxWrite[] = []
    await guardedBox(page, store, /\/boxes\/1(\?.*)?$/, 'DELETE', writes, hold)
    await page.getByRole('button', { name: 'Box 1, 3 captured', exact: true }).click()
    await manageOf(page).click()
    await page.getByRole('button', { name: /^Delete$/ }).click()

    // The other device: box 1 now holds five cards.
    store.digest = 'digest-now'
    store.boxes = { boxes: [{ ...TWO_BOXES.boxes[0]!, cards: 5, on_hand: 5, fill: 5, next_index: 6 }, TWO_BOXES.boxes[1]!] }
    await page.getByRole('button', { name: 'Delete this box permanently' }).click()
    await expect.poll(() => writes.length, 'the press sends its write').toBe(1)
    await late.leave(page)
    hold.open()

    const said = page.locator('.bn-toast', { hasText: 'Nothing was deleted.' })
    await expect(said, 'one toast says that nothing was deleted').toHaveCount(1)
    await expect.soft(said, 'the toast can stand over another box, so it names its own').toContainText('Box 1 changed since you opened it.')
    await expect(page.locator('.boxops-stale'), 'no popover stands with nothing to stand at').toHaveCount(0)
    const offer = said.getByRole('button', { name: 'Show It Again' })
    await expect(offer, 'the press is offered only to the opening of Manage that was pressed on').toHaveCount(late.offers ? 1 : 0)
    if (late.refusedAgain) {
      store.boxes = { boxes: [{ ...TWO_BOXES.boxes[0]!, cards: 6, on_hand: 6, fill: 6, next_index: 7 }, TWO_BOXES.boxes[1]!] }
      const holdAgain = gate()
      await guardedBox(page, store, /\/boxes\/1(\?.*)?$/, 'DELETE', writes, holdAgain)
      await page.getByRole('button', { name: /^Delete$/ }).click()
      await page.getByRole('button', { name: 'Delete this box permanently' }).click()
      await expect.poll(() => writes.length, 'control: the second press sends its write').toBe(2)
      await cancelDelete(page)
      holdAgain.open()
      // A toast that was replaced fades and keeps its box in the stack, so only the standing ones are counted.
      const standing = page.locator('.bn-toast:not([data-leaving])', { hasText: 'Nothing was deleted.' })
      await expect(standing.filter({ hasText: 'It has 6 now.' }), 'control: the newer refusal is up').toHaveCount(1)
      await expect(standing, 'the newer refusal takes the place of the older one on this box').toHaveCount(1)
      return
    }
    if (late.savesAfter) {
      const saves: string[] = []
      await page.route(/\/boxes\/1$/, (route) => {
        if (route.request().method() !== 'PUT') return route.fallback()
        saves.push(route.request().url())
        return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(store.boxes) })
      })
      await page.getByRole('button', { name: /^Section Names/ }).click()
      await sheetOf(page).getByRole('textbox').first().fill('Rares')
      await page.getByRole('button', { name: 'Save names' }).click()
      await expect.poll(() => saves.length, 'control: the later write went out').toBe(1)
      await expect(said, 'a later write on the box takes the refusal away').toHaveCount(0)
      return
    }
    if (late.closesAfter) {
      await closeManage(page)
      await expect(offer, 'a closed sheet takes the press with it').toHaveCount(0)
    } else {
      if (late.offers) await offer.click()
      await expect(page.getByRole('button', { name: 'Box 1, 5 captured', exact: true }), 'the box screen draws the box as it is now').toBeAttached()
    }

    if ((await sheetOf(page).count()) === 0) {
      await manageOf(page).click()
      await expect(said, 'opening Manage again takes the refusal away').toHaveCount(0)
    }
    /* A Delete panel that is still open already shows the count. */
    const confirm = page.locator('.boxops-confirm')
    if ((await confirm.count()) === 0) await page.getByRole('button', { name: /^Delete$/ }).click()
    await expect(confirm, 'the sheet draws the box as it is now').toContainText('5 cards')
  })
}
