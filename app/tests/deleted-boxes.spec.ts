// Protects: Inventory's Deleted boxes shelf lists the records of deleted boxes, the old Graveyard tab is gone, and a moved card names where it came from.
// Governs: D134, D196, D313
import { test, expect, type Locator, type Page, type Route } from '@playwright/test'
import { settleFonts } from './fontsReady'
import { afterPaint, settleMotion } from './motionSettled'
import { setViewport } from './phoneSwitch'
import { openDetails, sealEveryTest } from './shell'

/* THE DELETED BOXES SHELF, AND `#/inventory`'S "MOVED FROM" (D134 point 5, amended by the owner's
 * ruling "A: delete the tab"; the UX review's ruling "Move Moved out of Graveyard").
 *
 * A sold or retired record outlives its box as a `buried` line, and Inventory's box rail ends with
 * a shelf that reads those lines. This file proves the CLIENT: given an answer shaped the way
 * `GET /graveyard` answers (standing rows and buried rows mixed), the shelf counts and draws the
 * buried ones only, groups them by the box they sat in, opens one in the same card pane every other
 * card uses, and offers none of the card's actions. `do_graveyard` is Python and is proved by the
 * harness. It also proves the tab is gone: the nav has no such row and the old address is the
 * not-found page, which was chosen over a redirect so no route outlives the screen it named.
 *
 * NOT A HARNESS TEST AND MUST NOT BECOME ONE. `docs/GATES.md`'s contract is Python tests at the
 * Stop hook; this starts a browser, alongside `inventory.spec.ts` and `nav.spec.ts`.
 */

function departed(over: {
  how: 'sold' | 'retired'
  name: string
  box: number
  index: number
  boxName: string | null
  buried: boolean
  sku?: string | null
  retireReason?: string | null
}) {
  return {
    left_at: '2026-09-24T10:00:00+00:00',
    how: over.how,
    box: over.box,
    index: over.index,
    box_name: over.boxName,
    name: over.name,
    number: '025',
    game: 'pokemon',
    set_hint: null,
    sku: over.sku ?? null,
    condition: over.sku ? 'Near Mint' : null,
    retire_reason: over.retireReason ?? null,
    order: null,
    run: null,
    captured_at: '2026-09-01T10:00:00+00:00',
    photo_sha256: null,
    buried: over.buried,
    buried_at: over.buried ? '2026-09-26T00:00:00+00:00' : null,
  }
}

/** Two standing rows (they belong to Sales and to Inventory's own shelves) and three buried ones in
 *  two deleted boxes. The shelf counts and draws the three. */
const DEPARTED = [
  departed({ how: 'sold', name: 'Volcanion', box: 1, index: 1, boxName: 'Common bulk', buried: false, sku: '9191210' }),
  departed({ how: 'retired', name: 'Corviknight', box: 1, index: 2, boxName: 'Common bulk', buried: false, retireReason: 'damaged' }),
  departed({ how: 'sold', name: 'Ambessa, Respected and Feared', box: 3, index: 2, boxName: 'Old rares', buried: true, sku: '9191486' }),
  departed({ how: 'retired', name: 'Thievul', box: 3, index: 1, boxName: 'Old rares', buried: true, retireReason: 'miscut' }),
  departed({ how: 'sold', name: 'Eiscue', box: 4, index: 1, boxName: 'Spare bulk', buried: true }),
]

sealEveryTest()

test.describe('the Deleted boxes shelf', () => {
  test('counts the records of deleted boxes only, and ends the rail', async ({ page }) => {
    await openInventory(page, DEPARTED)
    const shelf = page.getByRole('button', { name: 'Records from deleted boxes' })
    await expect(shelf).toBeVisible()
    await expect(shelf).toContainText('3 records')
    // Last in the rail, after every box.
    await expect(page.locator('.browse-boxcell').last()).toHaveAccessibleName('Records from deleted boxes')
  })

  test('is absent when no box was ever deleted', async ({ page }) => {
    await openInventory(page, DEPARTED.filter((row) => !row.buried))
    await expect(page.locator('.browse-boxcell').first()).toBeVisible()
    await expect(page.getByRole('button', { name: 'Records from deleted boxes' })).toHaveCount(0)
  })

  test('a press walks the records by the box they sat in and opens one in the card pane', async ({ page }) => {
    await openInventory(page, DEPARTED)
    await page.getByRole('button', { name: 'Records from deleted boxes' }).click()

    const list = page.getByRole('list', { name: 'Records from deleted boxes' })
    await expect(list.locator('.browse-secttitle')).toHaveText(['Old rares', 'Spare bulk'])
    await expect(list.locator('.browse-row')).toHaveCount(3)
    // Standing rows never reach this shelf.
    await expect(list.getByText('Volcanion')).toHaveCount(0)
    // Slot order inside a box: Thievul (1) before Ambessa (2).
    await expect(list.locator('.browse-row-name').first()).toHaveText('Thievul')

    await expect(page.getByRole('heading', { name: 'Thievul' })).toBeVisible()
    await expect(page.getByText('The photograph went with the box.')).toBeVisible()
    await expect(page.locator('.browse-fact', { hasText: 'Where it sat' })).toContainText('Old rares')
    await expect(page.locator('.browse-fact', { hasText: 'How it left' })).toContainText('Retired, miscut')

    await list.getByRole('button', { name: /Ambessa/ }).click()
    await expect(page.getByRole('heading', { name: 'Ambessa, Respected and Feared' })).toBeVisible()
    await expect(page.getByRole('link', { name: /price history/ })).toHaveAttribute('href', '#/product?sku=9191486')

    // A record with no SKU has no price history to open.
    await list.getByRole('button', { name: /Eiscue/ }).click()
    await expect(page.getByRole('link', { name: /price history/ })).toHaveCount(0)
  })

  test('offers no card action, since a buried record cannot come back', async ({ page }) => {
    await openInventory(page, DEPARTED)
    await page.getByRole('button', { name: 'Records from deleted boxes' }).click()
    await expect(page.getByRole('heading', { name: 'Thievul' })).toBeVisible()
    await expect(page.getByRole('button', { name: 'Card actions' })).toHaveCount(0)
    await expect(page.getByText('Mark sold')).toHaveCount(0)
  })

  test('the shelf asks for no price while he walks its records', async ({ page }) => {
    const skus = ['9191400', '9191486']
    await openInventory(page, [
      departed({ how: 'retired', name: 'Thievul', box: 3, index: 1, boxName: 'Old rares', buried: true, sku: skus[0] }),
      departed({ how: 'sold', name: 'Ambessa, Respected and Feared', box: 3, index: 2, boxName: 'Old rares', buried: true, sku: skus[1] }),
    ])
    const asked: string[][] = []
    await page.route(/\/pipeline\/price-now\?/, (route) => {
      asked.push(new URL(route.request().url()).searchParams.getAll('sku'))
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ prices: {} }) })
    })
    await page.getByRole('button', { name: 'Records from deleted boxes' }).click()
    await expect(page.getByRole('heading', { name: 'Thievul' })).toBeVisible()
    await page.getByRole('list', { name: 'Records from deleted boxes' }).getByRole('button', { name: /Ambessa/ }).click()
    await expect(page.getByRole('heading', { name: 'Ambessa, Respected and Feared' })).toBeVisible()
    await afterPaint(page)
    expect(asked, 'a pane that draws no Market figure asked for a price').toEqual([])
  })

  for (const width of [1440, 820]) {
    test(`box panels: the shelf's name stands in the boxes' column and is said once, at ${width}`, async ({ page }) => {
      await setViewport(page, { width, height: 900 })
      await openInventory(page, DEPARTED)
      const shelf = page.getByRole('button', { name: 'Records from deleted boxes' })
      const box = page.locator('.browse-boxcell').first().locator('.browse-boxcell-name')
      const left = async (name: Locator) => Math.round((await name.boundingBox())!.x)
      expect
        .soft(await left(shelf.locator('.browse-boxcell-name')), "the shelf's name stands off the column of box names")
        .toBe(await left(box))
      await shelf.click()
      await expect(page.getByRole('list', { name: 'Records from deleted boxes' })).toBeVisible()
      const rail = page.locator('.browse-map')
      await expect.soft(rail.getByText('Deleted boxes', { exact: true }).filter({ visible: true }), '"Deleted boxes" stands twice').toHaveCount(1)
      await expect.soft(rail.getByText('3 records', { exact: true }).filter({ visible: true }), 'the record count stands twice').toHaveCount(1)
      await expect(rail, 'the shelf still explains itself').not.toContainText('before their box was deleted')
    })
  }

  test('moves nothing above the shelf when it is pressed (D313)', async ({ page }) => {
    await openInventory(page, DEPARTED)
    const first = page.locator('.browse-boxcell').first()
    await expect(first).toBeVisible()
    await settleMotion(page)
    const before = await first.boundingBox()
    await page.getByRole('button', { name: 'Records from deleted boxes' }).click()
    await expect(page.getByRole('heading', { name: 'Thievul' })).toBeVisible()
    expect(await first.boundingBox(), 'the first box cell moved when the shelf was pressed').toEqual(before)
  })
})

test.describe('the Deleted boxes shelf in a store with nothing on hand', () => {
  test('a store with no box still reaches its records, and opens on them', async ({ page }) => {
    await openInventory(page, DEPARTED, { boxes: { boxes: [] } })
    await expect(page.getByRole('button', { name: 'Records from deleted boxes' })).toBeVisible()
    await expect(page.getByRole('heading', { name: 'Thievul' })).toBeVisible()
    await expect(page.getByText('No boxes yet')).toHaveCount(0)
  })

  test('a store whose boxes hold no card still reaches its records', async ({ page }) => {
    const empty = { boxes: [{ ...BOXES.boxes[1]! }] }
    await openInventory(page, DEPARTED, { boxes: empty })
    await page.getByRole('button', { name: 'Records from deleted boxes' }).click()
    await expect(page.getByRole('heading', { name: 'Thievul' })).toBeVisible()
  })
})

test.describe('the Deleted boxes shelf reads and steps like a box', () => {
  test('a failed read says so and tries again; the walk marks the record the pane shows; arrows step it', async ({ page }) => {
    let failing = true
    await openInventory(page, DEPARTED, {
      graveyard: (route) => {
        if (failing) return route.abort()
        return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ departed: DEPARTED }) })
      },
    })
    await expect(page.getByText('The records from deleted boxes could not be read.')).toBeVisible()
    await expect(page.getByRole('button', { name: 'Records from deleted boxes' })).toHaveCount(0)
    failing = false
    await page.getByRole('button', { name: 'Try Again', exact: true }).click()
    await page.getByRole('button', { name: 'Records from deleted boxes' }).click()

    const marked = page.locator('.browse-list .browse-row[aria-current="true"]')
    await expect(marked).toHaveCount(1)
    await expect(marked).toContainText('Thievul')
    await expect(page.getByRole('heading', { name: 'Thievul' })).toBeVisible()

    await page.keyboard.press('ArrowRight')
    await expect(marked).toContainText('Ambessa')
    await expect(page.getByRole('heading', { name: 'Ambessa, Respected and Feared' })).toBeVisible()
    await page.keyboard.press('ArrowLeft')
    await expect(page.getByRole('heading', { name: 'Thievul' })).toBeVisible()
  })

  test('the shelf is reached while the boxes are unread', async ({ page }) => {
    let failing = true
    /* More boxes than the list above the shelf can show at once. */
    const many = { boxes: [...BOXES.boxes, ...Array.from({ length: 30 }, (_, at) => ({ ...BOXES.boxes[1]!, box: 100 + at, name: `Shelf ${at + 1}` }))] }
    await openInventory(page, DEPARTED, {
      boxesRoute: (route) => (failing ? boxesFail(route) : route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(many) })),
    })
    await expect(page.getByText('Could not read your boxes')).toBeVisible()
    const shelf = page.getByRole('button', { name: 'Records from deleted boxes' })
    await expect(shelf, 'the shelf is hidden although its own read worked').toBeVisible()
    await shelf.click()
    await expect(page.getByRole('heading', { name: 'Thievul' })).toBeVisible()
    await expect(page.getByRole('searchbox'), 'a search stands over boxes that were never read').toHaveCount(0)

    // The next read of the boxes works. The pressed box's own read is held, so the case can look while it is out.
    let release = () => {}
    const held = new Promise<void>((resolve) => {
      release = resolve
    })
    await page.route(/\/inventory\/1$/, async (route) => {
      await held
      await route.fallback()
    })
    failing = false
    await page.getByRole('button', { name: 'Try Again', exact: true }).click()
    await expect(page.getByText('Could not read your boxes')).toHaveCount(0)
    const cells = page.locator('.browse-boxcell')
    await expect(cells, 'no rail after Try Again, so no way on').toHaveCount(many.boxes.length + 1)
    await expect.soft(shelf, 'the chosen Deleted boxes cell fell out of view when the boxes filled the list').toBeInViewport({ ratio: 0.9 })
    await expect(page.locator('.browse-body-loading'), 'the loading shape stands after the boxes were read').toHaveCount(0)
    await expect(page.getByRole('heading', { name: 'Thievul' })).toBeVisible()
    await expect(page.getByRole('searchbox'), 'Try Again did not bring the search back').toHaveAttribute('placeholder', /^Search \d+ box/)

    const boxRead = page.waitForRequest(/\/inventory\/1$/)
    await cells.filter({ hasText: 'Common bulk' }).click()
    await boxRead
    await expect(cells, 'the rail left while the pressed box was being read').toHaveCount(many.boxes.length + 1)
    release()
    // "Moved from" is a fact of the box's own card, which no record of a deleted box draws.
    await openDetails(page)
    await expect(page.getByText('Moved from', { exact: true })).toBeVisible()
  })

  test('a search carried by the address opens no box while the boxes are unread', async ({ page }) => {
    const answered = page.waitForResponse(/\/search\?/)
    await openInventory(page, DEPARTED, { hash: '?q=eevee', boxesRoute: boxesFail })
    await answered
    await expect(page.getByText('Could not read your boxes')).toBeVisible()
    const shelf = page.getByRole('button', { name: 'Records from deleted boxes' })
    await expect(shelf, 'the search left the deleted boxes for a box that was never read').toBeVisible()
    await shelf.click()
    await expect(page.getByRole('heading', { name: 'Thievul' })).toBeVisible()
    await expect(page.getByRole('heading', { name: 'Eevee' }), 'a card of an unread box is drawn').toHaveCount(0)
  })

  test('the phone bar offers no Search while the boxes are unread', async ({ page }) => {
    await setViewport(page, { width: 390, height: 844 })
    let failing = true
    await openInventory(page, DEPARTED, {
      boxesRoute: (route) => (failing ? boxesFail(route) : route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(BOXES) })),
    })
    const bar = page.locator('.browse-mobilebar')
    await expect(bar).toBeVisible()
    await expect(bar.getByRole('button', { name: 'Search' }), 'a Search is offered over boxes that were never read').toHaveCount(0)
    failing = false
    await page.getByRole('button', { name: 'Try Again', exact: true }).click()
    await expect(bar.getByRole('button', { name: 'Search' }), 'Try Again did not bring Search back').toBeVisible()
  })

  test('a late answer moves nothing: the screen waits for it before drawing the rail (D313)', async ({ page }) => {
    // The answer is held until the case has measured the walk, so "late" is a state the case holds, not a guessed delay.
    let release = () => {}
    const held = new Promise<void>((resolve) => {
      release = resolve
    })
    await openInventory(page, DEPARTED, {
      graveyard: async (route) => {
        await held
        await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ departed: DEPARTED }) })
      },
    })
    const cells = page.locator('.browse-boxcell')
    const walk = page.locator('.browse-walk')
    // Still unanswered: the screen waits, so no rail and no shelf are drawn yet.
    await expect(cells).toHaveCount(0)
    await expect(walk).toHaveCount(0)
    release()
    await expect(walk).toBeVisible()
    await settleMotion(page)
    const before = await walk.boundingBox()
    // The shelf may arrive after the first box cell did, but the walk beneath must not move for it.
    await expect(page.getByRole('button', { name: 'Records from deleted boxes' })).toBeVisible()
    expect(await walk.boundingBox(), 'the walk moved when the shelf arrived').toEqual(before)
    await expect(cells).toHaveCount(3)
  })
})

test.describe('two deleted boxes that had the same number', () => {
  /** One record of a deleted box. The server writes each `buried` line with its own stamp, so the
   *  records of one delete are milliseconds apart. */
  const buried = (name: string, boxName: string, bid: number | null, index: number, at: string) => ({
    ...departed({ how: 'sold', name, box: 12, index, boxName, buried: true }),
    bid,
    buried_at: at,
  })

  for (const [what, trades, bulk] of [
    ['each with its own id', 7, 9],
    ['buried before a box had an id on record', null, null],
  ] as const) {
    test(`a press opens one record and its own box, ${what}`, async ({ page }) => {
      await openInventory(page, [
        buried('Volcanion', 'Trades', trades, 1, '2026-09-26T00:00:00.001+00:00'),
        buried('Eiscue', 'Bulk', bulk, 1, '2026-09-20T00:00:00.001+00:00'),
      ])
      await page.getByRole('button', { name: 'Records from deleted boxes' }).click()
      const list = page.getByRole('list', { name: 'Records from deleted boxes' })
      const marked = list.locator('.browse-row[aria-current="true"]')

      for (const [name, boxName] of [['Eiscue', 'Bulk'], ['Volcanion', 'Trades']] as const) {
        await list.getByRole('button', { name: new RegExp(name) }).click()
        await expect(marked).toHaveCount(1)
        await expect(marked).toContainText(name)
        await expect(page.getByRole('heading', { name })).toBeVisible()
        await expect(page.locator('.browse-fact', { hasText: 'Where it sat' })).toContainText(boxName)
      }
    })

    test(`two boxes that shared a name stay two groups, one for each delete, ${what}`, async ({ page }) => {
      await openInventory(page, [
        buried('Volcanion', 'Box 12', trades, 1, '2026-09-26T00:00:00.001+00:00'),
        buried('Thievul', 'Box 12', trades, 2, '2026-09-26T00:00:00.002+00:00'),
        buried('Eiscue', 'Box 12', bulk, 1, '2026-09-20T00:00:00.001+00:00'),
      ])
      await page.getByRole('button', { name: 'Records from deleted boxes' }).click()
      const list = page.getByRole('list', { name: 'Records from deleted boxes' })
      await expect(list.locator('.browse-row')).toHaveCount(3)
      await expect(list.locator('.browse-secttitle')).toHaveCount(2)
      /* The delete dates differ, so the two heads must read differently. */
      // The text, not what is drawn: the head's style sets it in capitals.
      const heads = await list.locator('.browse-secttitle').allTextContents()
      expect(new Set(heads).size, `two groups read the same: ${heads.join(' / ')}`).toBe(2)
      for (const head of heads) expect(head, 'the box’s name is gone from its head').toContain('Box 12')
    })

    if (trades !== null) test('two boxes of one name deleted in the same minute still read apart', async ({ page }) => {
      await openInventory(page, [
        buried('Volcanion', 'Box 12', trades, 1, '2026-09-26T12:00:01.000+00:00'),
        buried('Eiscue', 'Box 12', bulk, 1, '2026-09-26T12:00:30.000+00:00'),
      ])
      await page.getByRole('button', { name: 'Records from deleted boxes' }).click()
      const heads = page.getByRole('list', { name: 'Records from deleted boxes' }).locator('.browse-secttitle')
      await expect(heads).toHaveCount(2)
      const said = await heads.allTextContents()
      expect(new Set(said).size, `two groups read the same: ${said.join(' / ')}`).toBe(2)
    })
  }
})

test.describe('the Graveyard tab is gone', () => {
  test('the nav has no such row, and the old address is the not-found page', async ({ page }) => {
    await openInventory(page)
    await expect(page.locator('.bn-side').getByRole('link', { name: /^Graveyard/ })).toHaveCount(0)
    await page.goto('/#/graveyard')
    await expect(page.getByRole('heading', { name: 'Nothing lives at this address.' })).toBeVisible()
  })
})

// --------------------------------------------------------------------------- moved-from

const PHOTO_SVG =
  '<svg xmlns="http://www.w3.org/2000/svg" width="1" height="1"><rect width="1" height="1"/></svg>'

function place(box: number, section: number, card: number, boxTotal: number) {
  return {
    located: true,
    label: `Box ${box}, Section ${section}, Card ${card}`,
    box,
    index: card,
    section,
    card,
    box_name: null,
    section_start: 1,
    section_end: null,
    box_total: boxTotal,
    fraction: card,
    neighbors: null,
    section_gaps: 0,
  }
}

/** One `InventoryCard`, in `GET /inventory/<box>`'s own shape — `card-variants.spec.ts`'s own
 *  fixture shape, plus `moved_from`, the field this whole item is about. */
function invCard(over: {
  box: number
  index: number
  name: string
  movedFrom: string | null
}) {
  return {
    box: over.box,
    index: over.index,
    label: `Box ${over.box}, Section 1, Card ${over.index}`,
    section: 1,
    card: over.index,
    place: place(over.box, 1, over.index, 1),
    photo: `photos/${over.box}/${over.index}.jpg`,
    set_hint: null,
    moved_from: over.movedFrom,
    metadata_finish: 'normal',
    game: 'pokemon',
    rarity_claim: null,
    note: null,
    captured_at: '2026-08-20T10:00:00+00:00',
    capture_id: `cap-${over.box}-${over.index}`,
    name: over.name,
    number: '090',
    printed_total: '202',
    confidence: null,
    sku: null,
    condition: null,
    state: 'identified',
    state_at: '2026-09-15T10:00:00+00:00',
    retire_reason: null,
  }
}

// Box 1 is a standing box a moved-in card can be named from; box 5 is deliberately absent
// from `GET /boxes` below, the same as a box that was deleted after the move.
const INVENTORY_CARDS = {
  '1/1': invCard({ box: 1, index: 1, name: 'Thievul', movedFrom: '2/1' }),
  '1/2': invCard({ box: 1, index: 2, name: 'Sableye', movedFrom: '5/9' }),
  // A CARD CAPTURED WHERE IT STANDS — the negative case: no "Moved from" fact for a card
  // that was never a transplant, only ever null on the wire.
  '1/3': invCard({ box: 1, index: 3, name: 'Eevee', movedFrom: null }),
}

const BOXES = {
  boxes: [
    {
      box: 1, bid: 1, name: 'Common bulk', sections: [], state: 'open', capacity: null,
      fill: 2, next_index: 3, cards: 2, on_hand: 2, sold: 0, retired: 0, moved: 0, listed: 0,
      sections_detail: [{ section: 1, start: 1, end: 2, count: 2 }],
    },
    {
      box: 2, bid: 2, name: 'Rares', sections: [], state: 'open', capacity: null,
      fill: 0, next_index: 1, cards: 0, on_hand: 0, sold: 0, retired: 0, moved: 0, listed: 0,
      sections_detail: [],
    },
    // NO BOX 5 — the moved-from box a later delete removed. `Sableye`'s `moved_from` names
    // `5/9`, which no entry here resolves, on purpose.
  ],
}

function searchAnswer(query: string): { query: string; groups: unknown[] } {
  const asked = query.trim().toLowerCase()
  const bySku = (key: string, card: ReturnType<typeof invCard>) => ({
    sku: null,
    names: [card.name],
    number: card.number,
    printed_total: card.printed_total,
    number_display: `${card.number}/${card.printed_total}`,
    set_hint: null,
    set: null,
    rarity: null,
    condition: null,
    listed: { pushed: 0, staged: 0, live: 0 },
    sold_here: 0,
    live_as_of: null,
    on_hand: 1,
    listable: 1,
    copies: [
      {
        key,
        state: card.state,
        state_at: card.state_at,
        has_photo: true,
        capture_id: card.capture_id,
        place: card.place,
      },
    ],
  })
  if (asked === 'thievul') return { query, groups: [bySku('1/1', INVENTORY_CARDS['1/1'])] }
  if (asked === 'sableye') return { query, groups: [bySku('1/2', INVENTORY_CARDS['1/2'])] }
  if (asked === 'eevee') return { query, groups: [bySku('1/3', INVENTORY_CARDS['1/3'])] }
  return { query, groups: [] }
}

const boxesFail = (route: Route) =>
  route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ error: { code: 'store_unavailable', message: 'The store did not answer.' } }) })

async function openInventory(
  page: Page,
  departedRows: unknown[] = [],
  options: { boxes?: unknown; boxesRoute?: (route: Route) => unknown; graveyard?: (route: Route) => unknown; hash?: string } = {},
): Promise<void> {
  // Inventory reads the burial lines for its Deleted boxes shelf, so every case answers `GET /graveyard`.
  await page.route(
    /\/graveyard(\?.*)?$/,
    options.graveyard ??
      ((route) =>
        route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ departed: departedRows }) })),
  )
  await page.route(/\/photo\/\d+\/\d+/, (route) =>
    route.fulfill({ status: 200, contentType: 'image/svg+xml', body: PHOTO_SVG }),
  )
  await page.route(/\/pipeline\/runs$/, (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ runs: [] }) }),
  )
  await page.route(
    /\/boxes(\?.*)?$/,
    options.boxesRoute ??
      ((route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(options.boxes ?? BOXES) })),
  )
  // BOTH BOXES, NOT ONLY THE ONE THE FIRST TEST NEEDS. `BOXES` registers two open boxes
  // (`Common bulk` and the empty `Rares`), and the rail's own recency/prefetch can ask for
  // either one — an unstubbed `/inventory/2` reaches `sealEveryTest`'s catch-all and fails
  // the case with "reads reached the capture server" rather than the assertion under test.
  await page.route(/\/inventory\/\d+$/, (route) => {
    const box = Number(new URL(route.request().url()).pathname.split('/').pop())
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ version: 2, cards: box === 1 ? INVENTORY_CARDS : {}, listings: {} }),
    })
  })
  await page.route(/\/search\?/, (route) => {
    const asked = new URL(route.request().url()).searchParams.get('q') ?? ''
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(searchAnswer(asked)) })
  })
  await page.route(/\/queues$/, (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ review: [], parked: [] }) }),
  )
  await page.route(/\/orders$/, (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ orders: [], updated_at: null }) }),
  )

  await page.goto(`/#/inventory${options.hash ?? ''}`)
  await settleFonts(page)
  await expect(page.locator('main').first()).toBeVisible()
}

test.describe('#/inventory names where a moved card came from', () => {
  test('a card moved in from a box that still stands names it', async ({ page }) => {
    await openInventory(page)
    await page.getByPlaceholder('Search').fill('Thievul')

    await expect(page.getByRole('heading', { name: 'Thievul' })).toBeVisible()
    await openDetails(page)
    const fact = page.locator('.browse-fact', { hasText: 'Moved from' })
    await expect(fact).toBeVisible()
    await expect(fact).toContainText('Rares')
  })

  test('a card moved in from a box that was since deleted says so honestly', async ({ page }) => {
    await openInventory(page)
    await page.getByPlaceholder('Search').fill('Sableye')

    await expect(page.getByRole('heading', { name: 'Sableye' })).toBeVisible()
    await openDetails(page)
    const fact = page.locator('.browse-fact', { hasText: 'Moved from' })
    await expect(fact).toBeVisible()
    await expect(fact).toContainText('another box')
  })

  test('a card never moved carries no such fact at all', async ({ page }) => {
    await openInventory(page)
    await page.getByPlaceholder('Search').fill('Eevee')

    await expect(page.getByRole('heading', { name: 'Eevee' })).toBeVisible()
    await expect(page.locator('.browse-fact', { hasText: 'Moved from' })).toHaveCount(0)
  })
})

for (const width of [1440, 820]) {
  test(`a deleted box’s head with its delete date and time keeps to one line at ${width}`, async ({ page }) => {
    await setViewport(page, { width, height: 900 })
    const buried = (name: string, at: string) => ({ ...departed({ how: 'sold', name, box: 12, index: 1, boxName: 'Old rares', buried: true }), buried_at: at })
    await openInventory(page, [buried('Volcanion', '2026-09-26T12:00:00+00:00'), { ...buried('Eiscue', '2026-09-26T18:30:00+00:00'), box: 13 }])
    await page.getByRole('button', { name: 'Records from deleted boxes' }).click()
    const heads = page.getByRole('list', { name: 'Records from deleted boxes' }).locator('.browse-secttitle')
    await expect(heads).toHaveCount(2)
    await settleMotion(page)
    for (const head of await heads.all()) {
      const lines = await head.evaluate((el) => {
        const style = getComputedStyle(el)
        return (el.getBoundingClientRect().height - parseFloat(style.paddingTop) - parseFloat(style.paddingBottom)) / parseFloat(style.lineHeight)
      })
      expect(lines, `the head wraps: ${await head.textContent()}`).toBeLessThan(1.6)
    }
  })
}
