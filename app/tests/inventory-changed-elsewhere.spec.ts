// Protects: A window that changed under the Inventory screen says so in a toast when the person comes back to it, and nothing on screen moves until they press "Show it again". A return that reads the same answer, or fails to read, shows nothing, and a later toast does not push the changed toast out.
// Governs: D313
import { expect, test, type Locator } from '@playwright/test'
import { card as inventoryCard } from './cardFixtures'
import { sealEveryTest, settleAnimations } from './shell'
import { afterPaint } from './motionSettled'
import { markNow, watchShifts } from './layoutShift'
import { changedToast, rectOf, returnToWindow, shiftsSince, showAgain } from './changedElsewhere'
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
    await openInventory(page, store)
    await searchFor(page, 'rengar')

    await returnToWindow(page)
    await afterPaint(page)
    await expect(changedToast(page), 'a return that reads the same answer shows no toast').toHaveCount(0)

    let failing = false
    await page.route(/\/search\?/, (route) =>
      failing
        ? route.fulfill({ status: 500, contentType: 'application/json', body: '{"error":"read failed"}' })
        : route.fallback(),
    )
    store.search = withoutPouncing
    failing = true
    await returnToWindow(page)
    await afterPaint(page)
    await expect(changedToast(page), 'a return whose read fails shows no toast').toHaveCount(0)
    await expect(page.locator('.browse-row', { hasText: 'Rengar, Pouncing' }), 'the rows stay as they were').toHaveCount(1)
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

    await page.evaluate(async () => {
      const kit = (await import('/src/kit/toast.tsx' as string)) as {
        toast: (input: { kind: 'status'; title: string; ttlMs: number }) => number
      }
      for (let n = 1; n <= 5; n += 1) kit.toast({ kind: 'status', title: `Another toast ${n}`, ttlMs: 0 })
    })
    await expect(page.locator('.bn-toast', { hasText: 'Another toast 5' }), 'the five later toasts are drawn').toBeVisible()

    await expect(changedToast(page), 'a later toast pushed the changed toast out of the stack').not.toHaveAttribute('data-leaving', 'true')
    await expect(showAgain(page), 'the changed toast still offers "Show it again"').toBeVisible()
  })
})
