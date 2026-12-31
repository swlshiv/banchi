// Protects: The ten-deep undo stack on Capture walks back the right card each time, so an undo never deletes the record of a different physical card.
// Governs: D10, D41, D58, D101, D117, D313, D164, D196
import { afterPaint } from './motionSettled'
import { expect, test } from '@playwright/test'
import { expectRetrySavingFirst, raiseRefusal, sealEveryTest, unloadPrevented } from './shell'
import type { Page, Route } from '@playwright/test'
import type { GameRegistry } from '../src/types'
import { setViewport } from './phoneSwitch'
import { linesSaying } from './canvasCamera'

/* THE UNDO STACK ON THE CAPTURE SCREEN — the owner's ask of 2026-08-29: "a list of 10 rather
 * than the one I can see right now", with `U` still undoing the most recent.
 *
 * WHY THIS IS ITS OWN FILE, AND NOT MORE CASES IN `capture-claims.spec.ts`. That file states
 * in its header that no capture is ever taken and no box is ever selected, because a capture
 * against a dev server would POST into a real store. This one has to capture — the stack IS
 * the session's captures — so it does the opposite and says why it is safe: `POST /capture`
 * and `DELETE /inventory/...` are both intercepted, so nothing reaches a store, and the
 * camera is a canvas rather than a device.
 *
 * WHAT ONLY A BROWSER CAN CATCH HERE. The walk-back is N sequential requests where the
 * (N+1)th is only legal because the Nth succeeded — `store/master.py` deletes the newest
 * card in a box and refuses anything else (D10). Nothing in the type system says the
 * requests must be ordered, sequential, and abandoned at the first refusal; a Promise.all
 * would type-check, pass every unit test that could exist for it, and delete one card of
 * three while reporting three.
 *
 * THE CAMERA IS A CANVAS, `motion-live.spec.ts`'s trick with the seam moved one step
 * earlier: that file injects a stream into the <video> because it only needs pixels, and
 * this one stubs `getUserMedia` because it needs `useCamera` to reach `ready` — which is
 * what `canCapture` gates the shutter on.
 */

/* TYPED AGAINST THE WIRE, so a field added to `GameRegistry` is a failed commit here rather
 * than a crash in a browser nothing on the commit path runs. `app/tests/inventory.spec.ts`
 * carries the whole account: D101's `products` was added to that type and to the screens and
 * omitted from every one of these fixtures, and four of its cases died on it silently.
 * `tsconfig.json` includes `tests`, so this annotation is checked by `make check`. */
const GAMES: GameRegistry = {
  default: 'pokemon',
  /* C10's vocabulary, as `GET /games` really answers it — see the annotation note above. */
  products: [
    { key: 'booster', display: 'Booster pack', premium: false, redeem_limit: 400 },
    { key: 'pc_etb', display: 'Pokémon Center ETB', premium: true, redeem_limit: 4 },
  ],
  product_game: 'pokemon_code',
  games: [
    {
      key: 'pokemon',
      display: 'Pokémon',
      product_line: 'Pokemon',
      rarities: ['Common', 'Uncommon', 'Rare'],
      finishes: ['normal', 'holo', 'reverse_holo'],
      condition_by_finish: {
        normal: 'Near Mint',
        holo: 'Near Mint Holofoil',
        reverse_holo: 'Near Mint Reverse Holofoil',
      },
      finish_by_rarity: {
        Common: ['normal'],
        Uncommon: ['normal', 'reverse_holo'],
        Rare: ['normal', 'holo', 'reverse_holo'],
      },
      located: true,
      join_key: 'number_over_printed_total',
      prompt: 'pokemon',
      crop_bands: ['title', 'number'],
      card_aspect: 0.716,
      unverified: false,
      catalogued: true,
    },
  ],
}

/** Box 3, undeclared and empty, so the first capture lands at index 1 and the labels this
 *  file asserts are the ones D10's amendment renders: one section, card = index. */
const BOX = {
  box: 3,
  bid: 13,
  name: 'S key',
  sections: [],
  state: 'open',
  capacity: null,
  fill: 0,
  next_index: 1,
  cards: 0,
  sold: 0,
  retired: 0,
  listed: 0,
  sections_detail: [],
}

/** A SECOND DRAWER, and the whole reason the cases below this file's original five exist.
 *  Undeclared and empty like box 3, so the labels are D10's amendment's again. Its name
 *  shares no digit with either box number, so typing `4` into the Box field can only mean
 *  this one. */
const BOX4 = {
  box: 4,
  bid: 14,
  name: 'Next drawer',
  sections: [],
  state: 'open',
  capacity: null,
  fill: 0,
  next_index: 1,
  cards: 0,
  sold: 0,
  retired: 0,
  listed: 0,
  sections_detail: [],
}

/** Every DELETE the screen sent, in order. The ORDER is the assertion — newest first — so
 *  this is a list and never a set. `sections` is every `PUT /boxes/<box>` the screen sent
 *  with a `sections` field. `closes` is every `DELETE /boxes/<box>/sections?div=<key>`, as
 *  `<box>:<div>`, UN-15's own
 *  undo (`closeSection`), by box. */
type Wire = {
  deletes: string[]
  removes: string[]
  captures: number
  sections: { box: string; sections: number[] }[]
  closes: string[]
  /** The stub's own divider lists by box, so a case can play a dividers-editor save. */
  layouts: Record<string, number[]>
}

async function open(
  page: Page,
  options: {
    refuseDeleteFrom?: number
    nextIndex?: Record<string, number>
    /** The `GET /boxes` roster this screen reads on mount. Defaults to `[BOX, BOX4]` — a
     *  case that needs a box shaped differently (a sold card, D58) passes its own. */
    boxes?: readonly unknown[]
    /** Section 6: the index a single-card remove refuses over (`renumber_blocked`). */
    blockRemoveOf?: number
    /** D58: the box's on-hand count BEFORE this sitting, keyed by box. Defaults to 0 — a
     *  fresh box, where on-hand after the Nth capture is simply N. A box carrying a
     *  departed card starts here above 0, so the stub's on_hand answers stay correct
     *  through a sitting that captures on top of one. */
    onHandStart?: Record<string, number>
    /** The card a reload's head read answers with (`GET /inventory/<box>`, the blind U's aim). A case
     *  that wants the undo drawn with no capture response behind it names that card here. */
    head?: { box: number; index: number; cid: string; state?: string }
  } = {},
): Promise<Wire> {
  const wire: Wire = {
    deletes: [],
    removes: [],
    captures: 0,
    sections: [],
    closes: [],
    layouts: {},
  }

  /* A canvas camera, installed before the app script runs. `useCamera` reads
     `navigator.mediaDevices` at call time, so replacing the two methods is enough — and the
     stream is a real MediaStream, so the <video> gets metadata and `ready` flips exactly as
     it does with a Cam Link. */
  await page.addInitScript(() => {
    const canvas = document.createElement('canvas')
    canvas.width = 640
    canvas.height = 360
    const context = canvas.getContext('2d')
    if (context !== null) {
      context.fillStyle = 'rgb(180,180,180)'
      context.fillRect(0, 0, 640, 360)
    }
    const stream = canvas.captureStream(30)
    const media = navigator.mediaDevices as unknown as {
      enumerateDevices: () => Promise<unknown[]>
      getUserMedia: () => Promise<MediaStream>
    }
    media.enumerateDevices = async () => [
      { deviceId: 'canvas', kind: 'videoinput', label: 'Canvas Cam Link', groupId: 'g' },
    ]
    media.getUserMedia = async () => stream
  })

  await page.route(/\/games$/, (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(GAMES) }),
  )
  await page.route(/\/status$/, (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ cards: 0, next_index: options.nextIndex ?? {} }),
    }),
  )
  await page.route(/\/boxes(\?.*)?$/, (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ boxes: options.boxes ?? [BOX, BOX4] }),
    }),
  )
  if (options.head !== undefined) {
    const { box, index, cid, state = 'captured' } = options.head
    await page.route(new RegExp(`/inventory/${box}$`), (route) =>
      route.request().method() === 'GET'
        ? route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify({ version: 2, cards: { [`${box}/${index}`]: { box, index, cid, capture_id: null, state } }, listings: {} }),
          })
        : route.fallback(),
    )
  }

  /* The store, as far as this screen can tell: an index that climbs by one per capture and
     the label `pipeline/join.py:Position` would render for an undeclared box — one section,
     card = index (D10, amended 2026-08-29). Composed here rather than imported because the
     app must never compose one; a fixture that got it wrong would be testing itself. */
  /* THE ALLOCATOR IS PER BOX, as `store/master.py:next_index` is: a drawer's indices are its
     own, and a second drawer starts at 1 while the first is at 394. Modelling this as one
     global counter would make every cross-drawer case below assert against an index space the
     store does not have — and the `serverNewest` comparison the blind arm turns on reads one
     drawer's high-water mark, so a shared counter would quietly change which arm fires. */
  const allocated: Record<string, number> = { ...(options.nextIndex ?? {}) }
  /* D58: this sitting's own capture COUNT per box, separate from `allocated`'s stored
   * index — the two only coincide when nothing was ever departed. On-hand after the Nth
   * capture into a box is `onHandStart + N`. */
  const capturedThisSitting: Record<string, number> = {}
  const onHandAfterCapture = (box: string): number => {
    capturedThisSitting[box] = (capturedThisSitting[box] ?? 0) + 1
    return (options.onHandStart?.[box] ?? 0) + capturedThisSitting[box]
  }
  await page.route(/\/capture$/, (route) => {
    wire.captures += 1
    const asked = route.request().postDataJSON() as { box?: number }
    const box = asked.box ?? 3
    const index = allocated[String(box)] ?? 1
    allocated[String(box)] = index + 1
    route.fulfill({
      status: 201,
      contentType: 'application/json',
      body: JSON.stringify({
        box,
        index,
        key: `${box}/${index}`,
        label: `Box ${box}, Section 1, Card ${index}`,
        section: 1,
        card: index,
        new_box: index === 1,
        created: true,
        photo: `/tmp/${box}-${index}.jpg`,
        capture_id: null,
        // D58, R1d: `place.box_total`, the box's on-hand count after this capture —
        // `onHandStart` plus this sitting's own capture count, never the stored index.
        place: { box_total: onHandAfterCapture(String(box)) },
      }),
    })
  })

  await page.route(/\/inventory\/\d+\/\d+\/remove$/, (route) => {
    const path = new URL(route.request().url()).pathname
    if (route.request().method() !== 'POST') return route.fallback()
    wire.removes.push(path)
    const match = /\/inventory\/(\d+)\/(\d+)\/remove$/.exec(path)
    if (match === null) return route.fallback()
    const box = match[1] ?? ''
    const index = match[2] ?? ''
    if (options.blockRemoveOf !== undefined && Number(index) === options.blockRemoveOf) {
      return route.fulfill({
        status: 409,
        contentType: 'application/json',
        body: JSON.stringify({
          error: {
            code: 'renumber_blocked',
            message: `${route.request().postDataJSON()?.removing === true ? 'Removing' : 'Deleting'} Box ${box}, Section 1, Card ${index} would renumber every higher card in the box, and that is blocked: Section 1, Card 6 is sold. A sold or retired card above it keeps its place on record. Undo a mistaken sale or retirement, or leave the gap.`,
          },
        }),
      })
    }
    const higher = Number(allocated[box] ?? 1) - 1 - Number(index)
    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        deleted: `${box}/${index}`,
        box: Number(box),
        index: Number(index),
        photo_deleted: true,
        sidecar_deleted: true,
        review_deleted: false,
        parked_deleted: false,
        cache_deleted: true,
        shifted: Math.max(0, higher),
        next_index: Number(allocated[box] ?? 1) - 1,
        // D58, R1d: on-hand after this remove. Removing any one card (middle or newest)
        // drops the on-hand count by exactly one, from the same fixture-shape argument the
        // undo stub's own comment makes.
        on_hand: Number(allocated[box] ?? 1) - 2,
      }),
    })
  })

  await page.route(/\/inventory\/\d+\/\d+(\?.*)?$/, (route) => {
    const path = new URL(route.request().url()).pathname
    if (route.request().method() !== 'DELETE') return route.fallback()
    wire.deletes.push(path)
    /* A refusal partway down the plan, which is the case the walk-back exists to survive.
       `undo_not_newest` is the real code and the real shape — `_fail` writes the error as a
       nested object and `describeFailure` reads it there. */
    if (
      options.refuseDeleteFrom !== undefined &&
      wire.deletes.length >= options.refuseDeleteFrom
    ) {
      return route.fulfill({
        status: 409,
        contentType: 'application/json',
        body: JSON.stringify({
          error: {
            code: 'undo_not_newest',
            message: 'Box 3, Section 1, Card 4 is the newest card in box 3.',
          },
        }),
      })
    }
    // D58, R1d: `on_hand` after this undo. Every box this file captures into is a plain
    // append with nothing ever departed, so deleting the newest card (index `N`) always
    // leaves `N - 1` on hand — the same number `store/master.py`'s own `_Places.total`
    // would answer for this fixture's shape.
    const deletedIndex = Number(path.split('/').pop())
    // The store hands the newest index out again once that card is gone.
    const deletedBox = path.split('/')[2] ?? ''
    if (deletedIndex === (allocated[deletedBox] ?? 1) - 1) allocated[deletedBox] = deletedIndex
    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        deleted: path.replace('/inventory/', ''),
        on_hand: deletedIndex - 1,
      }),
    })
  })

  /* UN-15: dividers, tracked the way the store keeps them — one divider list per box. The
     section route APPENDS (`openSection`'s own contract, `server.ts`) and its DELETE takes the
     last divider back out (`closeSection`, UN-15's undo); the box route REPLACES wholesale
     (`updateBox({ sections })`). A box's starting dividers are its fixture's own. */
  const sectionsByBox = wire.layouts
  const boxRecord = (box: string): Record<string, unknown> => {
    const base =
      (options.boxes ?? [BOX, BOX4]).find(
        (entry) => (entry as { box: number }).box === Number(box),
      ) ?? BOX
    const sections = sectionsByBox[box] ?? (base as { sections?: number[] }).sections ?? []
    return {
      ...base,
      box: Number(box),
      sections,
      /* `div` IS THE DIVIDER'S OWN KEY, and this fixture's own dividers are always whole
       * numbers — `String(start)` is exactly `store/master.py:divider_key`'s answer for one
       * (subbox-capture.md 1.1), so the real path (`opened.div`) is what these cases
       * exercise, not `doSection`'s older-server fallback. See capture-section.spec.ts for
       * that fallback's own case, which drops this field on purpose. */
      sections_detail: sections.map((start, at) => ({
        section: at + 1,
        start,
        end: sections[at + 1] === undefined ? start : sections[at + 1]! - 1,
        count: (sections[at + 1] ?? start) - start,
        name: null,
        div: String(start),
      })),
    }
  }
  await page.route(/\/boxes\/\d+\/sections(\?.*)?$/, (route) => {
    const method = route.request().method()
    if (method !== 'POST' && method !== 'DELETE') return route.fallback()
    const url = new URL(route.request().url())
    const box = /\/boxes\/(\d+)\/sections$/.exec(url.pathname)![1]!
    const held = (boxRecord(box).sections as number[]) ?? []
    if (method === 'DELETE') {
      // The store's rule: only the divider named by `div`, and only while it is the last.
      const div = url.searchParams.get('div')
      wire.closes.push(`${box}:${div}`)
      if (div === null || Number(div) !== held[held.length - 1]) {
        return route.fulfill({
          status: 409,
          contentType: 'application/json',
          body: JSON.stringify({
            error: {
              code: 'divider_built_on',
              message: 'The divider you added is no longer the last one in S key, so it stays.',
            },
          }),
        })
      }
      sectionsByBox[box] = held.slice(0, -1)
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(boxRecord(box)),
      })
    }
    const at = allocated[box] ?? 1
    sectionsByBox[box] = [...held, at]
    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(boxRecord(box)),
    })
  })
  await page.route(/\/boxes\/\d+$/, (route) => {
    if (route.request().method() !== 'PUT') return route.fallback()
    const path = new URL(route.request().url()).pathname
    const box = /\/boxes\/(\d+)$/.exec(path)![1]!
    const patch = route.request().postDataJSON() as { sections?: number[] }
    if (patch.sections !== undefined) {
      wire.sections.push({ box, sections: patch.sections })
      sectionsByBox[box] = patch.sections
    }
    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(boxRecord(box)),
    })
  })

  /* The photo service. Every row in the stack draws one, and an unrouted image request
     would reach the dev server as a 404 — noise in the console rather than a failure, but
     the kind that makes a real failure hard to see. */
  await page.route(/\/photo\/\d+\/\d+/, (route) =>
    route.fulfill({
      status: 200,
      contentType: 'image/gif',
      body: Buffer.from('R0lGODlhAQABAAAAACw=', 'base64'),
    }),
  )

  await page.goto('/#/capture')
  await expect(page.locator('.capture-row').filter({ hasText: /Finish/ })).toBeVisible()

  /* The box, by name, then the camera, by its row. Both keyboard: this screen's own path.

     PRESSED UNTIL IT LANDS. A visible row is not a subscribed handler: `CaptureScreen.tsx`
     registers its key listener in an effect whose dependencies include `gameEntry`, React runs
     passive effects after paint, and Playwright sees the paint — so the first press of a run
     can reach a document nobody is listening to and simply vanish. The retry is over this
     file's timing and not over the screen's behaviour: `B` still has to open the box field and
     offer the fixture's box, or this never returns. */
  await expect(async () => {
    await page.keyboard.press('b')
    await expect(page.locator('.capture-opt').filter({ hasText: /S key/ })).toBeVisible({
      timeout: 1_000,
    })
  }).toPass({ timeout: 15_000 })
  await page.keyboard.type('3')
  await page.keyboard.press('Enter')
  /* The camera opens on an explicit press and not on load — the field opens with an "Open the
     camera" button and nothing else, so a test that skipped it would be skipping the design.
     The device list only exists after it. */
  await page.keyboard.press('v')
  /* SCOPED TO THE RIG, because the sentence is on the screen three times now: the stage draws
     it over the dead viewfinder, the blocked-capture list draws it as a shortcut, and the
     Camera field draws it where `V` just put the operator. All three call `camera.retry`, so
     the choice is about which control this file drives rather than about which one works —
     and the field is the one the keypress above opened. */
  await page.getByLabel('Rig').getByRole('button', { name: 'Connect' }).click()
  await page.locator('.capture-opt').filter({ hasText: /Canvas Cam Link/ }).click()
  await page.keyboard.press('Escape')
  /* THE SHUTTER, BY ITS NAME. It was `.pull-confirm` — a class borrowed from another screen's
     confirm button — and the rebuild gave it the kit `Button`. The class is gone; the claim it
     stood for is not, and it is the precondition every case below rests on: with a box picked
     and a camera ready, the shutter is LIVE. Asserted by role and name rather than by class,
     so the next restyle cannot take it out again. */
  await expect(shutter(page)).toBeEnabled()
  return wire
}

/** The capture button. `Capture` is its whole accessible name — the `C` keycap is
 *  `aria-hidden`, and in motion mode there is no keycap at all. */
function shutter(page: Page) {
  return page.getByRole('button', { name: 'Capture', exact: true })
}

/** N captures, awaited one at a time. The shutter is held while a capture is in flight, so
 *  pressing faster than the screen commits is how a test loses a card — the same property
 *  the feeder has, arrived at for the same reason.
 *
 *  IT WAITS ON THE TOP ROW'S CARD, NOT ON A ROW COUNT, and the count is what it waited on
 *  first: past the tenth capture the count stops moving, so the wait was satisfied by the
 *  PREVIOUS card and the next press landed while the shutter was still held. The screen
 *  swallowed it — correctly — and the twelfth capture never happened. A test that presses
 *  faster than the screen commits measures the test. */
async function shoot(page: Page, count: number): Promise<void> {
  await shootInto(page, 3, 1, count)
}

/** The same, into whatever drawer the Box field is on. `first` is the index the next capture
 *  lands at in THAT drawer, because the stub allocates per box as the store does — so after a
 *  switch to a fresh drawer this is 1 again while box 3 sits at 3.
 *
 *  IT WAITS ON THE DRAWER AS WELL AS THE CARD. `Card 1$` alone matches box 3's first card and
 *  box 4's, so a wait written that way is satisfied by a stack that never moved — which is the
 *  precise defect these cases are for, and it would make them pass against it. */
async function shootInto(page: Page, box: number, first: number, count: number): Promise<void> {
  for (let at = 0; at < count; at += 1) {
    await page.keyboard.press('c')
    await expect(rows(page).first()).toHaveAttribute(
      'aria-label',
      new RegExp(`Box ${box}, Section 1, Card ${first + at}$`),
    )
  }
}

/** Change the Box field — one keystroke, `B`, a digit and Enter, which is the whole of what
 *  it used to take to refill the undo stack from another drawer. */
async function switchBox(page: Page, box: number): Promise<void> {
  await expect(async () => {
    await page.keyboard.press('b')
    await expect(page.locator('.capture-opts')).toBeVisible({ timeout: 1_000 })
  }).toPass({ timeout: 10_000 })
  await page.keyboard.type(String(box))
  await page.keyboard.press('Enter')
  // The field is closed and shows the new drawer, so nothing below races the change.
  await expect(page.locator('.capture-opts')).toBeHidden()
}

function rows(page: Page) {
  return page.locator('.capture-undo-row')
}

/* NOTHING HERE MAY REACH THE CAPTURE SERVER — `app/tests/shell.ts` carries the argument. This
   file already stubbed the shell's own `/status` by hand; the shared call replaces it so there
   is one spelling of the rule, and adds what a hand-written stub could not: a catch-all that
   REFUSES and names anything else that gets out. The call has to sit above the file's first
   `test.beforeEach`, which is what `make docs-audit`'s `spec seal` row checks. */
sealEveryTest()

/* UN-1: THE CAP IS GONE (D164, Q1). The owner's own example — "undo the 24th capture in my
 * capturing run when i'm on capture 36" — is the case this proves: with the old `UNDO_DEPTH`
 * of 10, capture 24 was the 13th newest and had no row at all. */
test('the stack is the whole sitting, newest first, and reaches the 13th row', async ({
  page,
}) => {
  test.slow() // 36 real captures, each grabbed, saved and drawn before the next: no one wait to cut, and a cold runner passes 30s
  const wire = await open(page)
  await shoot(page, 36)

  // Every capture is a row. Nothing is out of reach.
  await expect(rows(page)).toHaveCount(36)
  await expect(rows(page).first()).toHaveAttribute('aria-label', /Card 36$/)
  await expect(rows(page).last()).toHaveAttribute('aria-label', /Card 1$/)

  /* THE ADDRESS IS READ OFF `aria-label` AND NOT OFF THE TEXT — D41's repair, right twice
     over. `PositionLabel` draws the path as a muted stack and the slot as a figure, so no
     contiguous `Card N` survives in the text content; the label rides `aria-label`
     verbatim, which is what keeps the split a view of the server's string. That entry also
     records the trap in the other direction: a text assertion of this shape goes VACUOUS
     the day the DOM stops containing the string, and passes forever after. */
  // Capture 24 is the 13th newest (36, 35, …, 25, 24) — row index 12.
  await expect(rows(page).nth(12)).toHaveAttribute('aria-label', /Card 24$/)
  await expect(rows(page).nth(12).locator('.capture-key')).toHaveText('13')

  // "Undo back to 24" — the row's own click walks the plan back to it.
  await rows(page).nth(12).click()
  // 36 rows, 13 deleted (36 down to 24): 23 remain.
  await expect(rows(page)).toHaveCount(23)
  expect(wire.deletes.length).toBe(13)
  expect(wire.deletes[0]).toBe('/inventory/3/36')
  expect(wire.deletes[12]).toBe('/inventory/3/24')

  // And the heading counts the whole sitting, not a capped figure.
  await expect(page.locator('.capture-undo-depth')).toHaveText('23 recent')
})

/* AN UNDO REFETCHES NO OTHER ROW'S PHOTOGRAPH, AND A REUSED SLOT SHOWS ITS NEW ONE.
 * A nameless row is drawn off the slot, so its `?v=` is the only thing that tells a browser the
 * bytes moved. Undo rewrites one slot; the capture that takes the index back rewrites it again. */
test('an undo keeps every other thumbnail URL, and a reused slot gets a new one', async ({
  page,
}) => {
  await open(page)
  await shoot(page, 3)
  const thumb = (n: number) => rows(page).nth(n).locator('img.capture-undo-thumb')
  const before = [await thumb(1).getAttribute('src'), await thumb(2).getAttribute('src')]
  const old3 = await thumb(0).getAttribute('src')

  await page.keyboard.press('u')
  await expect(rows(page)).toHaveCount(2)
  expect([await thumb(0).getAttribute('src'), await thumb(1).getAttribute('src')]).toEqual(before)

  await shootInto(page, 3, 3, 1) // lands on index 3 again: same slot, new bytes
  await expect(rows(page)).toHaveCount(3)
  const new3 = await thumb(0).getAttribute('src')
  expect(new3).not.toBe(old3)
  expect([await thumb(1).getAttribute('src'), await thumb(2).getAttribute('src')]).toEqual(before)
})

/* UN-15: A DIVIDER'S OWN UNDO. `S`/"Section" appends a divider (`openSection`), and `U`
 * takes that one divider back out through `closeSection`, "while no card is behind it"
 * (undo.md 11.1). Never through `updateBox({ sections })`: that route reads card counts, and
 * a box's `sections` are order keys. */
test('U undoes a divider while no card is behind it', async ({ page }) => {
  const wire = await open(page)
  await shoot(page, 2)

  await page.getByRole('button', { name: 'Section', exact: true }).click()
  await expect(page.locator('.capture-refused, .capture-note-ok').last()).toContainText(
    'Section',
  )

  await page.keyboard.press('u')

  // The divider comes back out through its own route, named by the key S got back, and no
  // layout is re-sent. The stub's S put it at 3, where the next card goes.
  await expect.poll(() => wire.closes).toEqual(['3:3'])
  expect(wire.sections).toEqual([])
  expect(wire.deletes).toEqual([])
  // Neither capture was touched.
  await expect(rows(page)).toHaveCount(2)
})

/* THE DIVIDER PROOF'S F2, ON A BOX WITH A SOLD CARD. 3 captures, S, 3 captures, sell card 1:
 * the stored dividers are the keys `[1, 4]`, and the second section starts at card 3 by
 * count. The old undo re-sent those keys through `PUT /boxes/<box>`, which reads counts, so
 * the store moved the second divider to `[1, 5]`. The undo must send no layout at all. */
test('U after S on a box with a sold card takes out only that divider (F2)', async ({ page }) => {
  const DIVIDED = {
    ...BOX,
    sections: [1, 4],
    cards: 6,
    sold: 1,
    on_hand: 5,
    fill: 6,
    next_index: 7,
  }
  const wire = await open(page, { boxes: [DIVIDED, BOX4], nextIndex: { '3': 7 } })

  await page.getByRole('button', { name: 'Section', exact: true }).click()
  await expect(page.locator('.capture-refused, .capture-note-ok').last()).toContainText(
    'Section',
  )
  await page.keyboard.press('u')

  await expect.poll(() => wire.closes).toEqual(['3:7'])
  expect(wire.sections, 'no layout is re-sent, so no other divider can move').toEqual([])
})

/* THE STALE U (the Opus review's first finding). S, then a dividers-editor save on another
 * device adds a divider behind it, then U. The undo names S's own divider, the store refuses
 * it, and the screen says so in one sentence and drops the pending divider, so the next U
 * reaches the captures. */
test('a stale U after an editor save is refused, said, and not retried', async ({ page }) => {
  const wire = await open(page)
  await shoot(page, 2)
  await page.getByRole('button', { name: 'Section', exact: true }).click()
  await expect(page.locator('.capture-refused, .capture-note-ok').last()).toContainText(
    'Section',
  )
  wire.layouts['3'] = [...(wire.layouts['3'] ?? []), 9]

  await page.keyboard.press('u')
  await expect.poll(() => wire.closes).toEqual(['3:3'])
  await expect(page.getByText('The divider you added is no longer the last one')).toBeVisible()
  expect(wire.layouts['3'], 'the editor\'s divider stays').toEqual([3, 9])

  await page.keyboard.press('u')
  await expect.poll(() => wire.deletes).toEqual(['/inventory/3/2'])
  expect(wire.closes, 'the refused divider undo is not sent again').toEqual(['3:3'])
})

/* THE OTHER HALF: ONCE A CARD IS CAPTURED BEHIND IT, THE DIVIDER IS "BUILT ON" and `U` reaches
 * the capture instead — undo.md 11.1's own table row for Divider. */
test('a capture behind the divider is built on it, and U reaches the capture instead', async ({
  page,
}) => {
  const wire = await open(page)
  await shoot(page, 2)
  await page.getByRole('button', { name: 'Section', exact: true }).click()
  await expect(page.locator('.capture-refused, .capture-note-ok').last()).toContainText(
    'Section',
  )
  // The third card, into the same box the divider was opened in — the fixture's own
  // allocator is already at 3, and `shoot`'s helper assumes a fresh box starting at 1.
  await shootInto(page, 3, 3, 1)

  await page.keyboard.press('u')

  await expect.poll(() => wire.deletes).toEqual(['/inventory/3/3'])
  expect(wire.sections).toEqual([])
})

/* UN-2: A RELOAD KEEPS THE SITTING. `GET /capture/sitting` is the read this proves — the
 * strip appears with NO capture made in this browser at all, which is the one thing
 * `shoot()` could never demonstrate on its own. */
test('a reload rebuilds the strip from the store (UN-2), and never a moved card', async ({
  page,
}) => {
  const sittingCard = (index: number, state: string) => ({
    box: 3,
    index,
    key: `3/${index}`,
    label: `Box 3, Section 1, Card ${index}`,
    section: 1,
    card: index,
    new_box: index === 1,
    // As `GET /capture/sitting` sends every row, a card that this browser never took among them.
    created: false,
    photo: `/tmp/3-${index}.jpg`,
    capture_id: null,
    place: { box_total: index },
    captured_at: '2026-09-25T12:00:00+00:00',
    set_hint: null,
    metadata_finish: null,
    game: 'pokemon',
    state,
  })
  await page.route(/\/capture\/sitting$/, (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        open: true,
        gap_minutes: 30,
        /* THE SERVER ALREADY LEAVES A MOVED CARD OUT OF THIS LIST (lane S's own review
         * round). Card 3 is here anyway — the client's OWN filter is what this case
         * proves, not the server's, because an undo here deletes a photograph and that is
         * one guard too important to rest on a single reader. Card 2 is identified: the
         * undo reaches it until its SKU has a listing hold (D10 ruling 2). */
        cards: [sittingCard(1, 'captured'), sittingCard(2, 'identified'), sittingCard(3, 'moved')],
      }),
    }),
  )
  const wire = await open(page)

  // A photo that decodes, registered after `open()`'s own `/photo` stub so it wins, then read again.
  const card = '<svg xmlns="http://www.w3.org/2000/svg" width="63" height="88"/>'
  await page.route(/\/photo\//, (route) => route.fulfill({ status: 200, contentType: 'image/svg+xml', body: card }))
  await page.reload()

  // The last-shot frame is small on screen: it asks for a scaled photo, never the whole file.
  await expect.soft(page.locator('.capture-frame-last img'), 'the last-shot frame loads the whole photo').toHaveAttribute(
    'src',
    /\/photo\/.*[?&]width=(480|960)\b/,
  )

  // Two rows, newest first — never card 3, whatever state it moved to.
  await expect(rows(page)).toHaveCount(2)
  await expect(rows(page).first()).toHaveAttribute('aria-label', /Card 2$/)
  await expect(rows(page).last()).toHaveAttribute('aria-label', /Card 1$/)
  // He has pressed nothing, so no card was recorded twice.
  await expect(page.locator('.capture-last'), 'a restored card reads as a replay').not.toContainText('Already recorded')

  // And the undo reaches the hydrated identified card — a hydrated row is not a read-only picture.
  await page.keyboard.press('u')
  expect(wire.deletes).toEqual(['/inventory/3/2'])
})

/* THE BLIND ARM, A MOVED CARD. After a reload the newest card is read from its box and the undo
 * aims by the cid that read gave (`CaptureScreen.tsx`'s `head`). A card that moved after the read
 * answers `card_moved`: the screen says so, the card stays in the strip, and the undo sent
 * carried that read cid in its query, never a blank one. "Undo Move" then sends the move's own
 * undo, aimed by what the refusal carried. */
test('a blind U after a reload aims by the cid the box read gave, and a moved card is refused', async ({
  page,
}) => {
  const sent: string[] = []
  // The reload's own read answers with the card at the high-water index, and its cid is what the
  // undo aims by. `open` registers that read before the page mounts. The undo's DELETE is this
  // test's own route, registered after `open`: `open`'s shared DELETE mock takes `?cid=` too, and
  // the newest route is the one that answers.
  await open(page, { nextIndex: { '3': 2 }, head: { box: 3, index: 1, cid: 'read-cid-1' } })
  await page.route(/\/inventory\/3\/1(\?.*)?$/, (route) => {
    const url = new URL(route.request().url())
    if (route.request().method() !== 'DELETE') return route.fallback()
    sent.push(url.search)
    return route.fulfill({
      status: 409,
      contentType: 'application/json',
      body: JSON.stringify({
        error: {
          code: 'card_moved',
          message: 'Box 3, Section 1, Card 1 was moved to 4/1. Press Undo Move to undo that move first.',
          data: { undo_move: { box: 3, index: 1, cid: 'moved:read-cid-1' } },
        },
      }),
    })
  })

  await expect(rows(page)).toHaveCount(1)
  await page.keyboard.press('u')

  await expect.poll(() => sent).toEqual(['?cid=read-cid-1'])
  await expect(page.getByText('was moved to 4/1')).toBeVisible()
  await expect(rows(page), 'the refused card stays in the strip').toHaveCount(1)

  const moveUndos: unknown[] = []
  await page.route(/\/inventory\/3\/1\/move$/, (route) => {
    moveUndos.push(route.request().postDataJSON())
    return route.fulfill({ status: 200, contentType: 'application/json', body: '{}' })
  })
  const undoMove = page.getByRole('button', { name: 'Undo Move' })
  await expect(undoMove, 'the refusal offers the press it names').toBeVisible()
  await undoMove.click()

  await expect.poll(() => moveUndos).toEqual([{ undo: true, cid: 'moved:read-cid-1' }])
  await expect(page.getByText('Move undone')).toBeVisible()
})

test('a blind head that is a moved card draws no row to undo', async ({ page }) => {
  const read = page.waitForResponse(/\/inventory\/3$/)
  const wire = await open(page, { nextIndex: { '3': 2 }, head: { box: 3, index: 1, cid: 'moved:read-cid-1', state: 'moved' } })
  await read
  await afterPaint(page)
  await expect(rows(page)).toHaveCount(0)
  await page.keyboard.press('u')
  await afterPaint(page)
  expect(wire.deletes).toEqual([])
})

/* UNDO MOVE WITH NO ANSWER. The press may have undone the move, so the note counts no captures, and calls
 * the strip current only where the read after it answered. */
for (const reread of ['answers', 'fails'] as const) {
  test(`Undo Move with no answer, where the read after it ${reread}`, async ({ page }) => {
    await open(page, { nextIndex: { '3': 2 }, head: { box: 3, index: 1, cid: 'read-cid-1' } })
    await page.route(/\/inventory\/3\/1(\?.*)?$/, (route) => {
      if (route.request().method() !== 'DELETE') return route.fallback()
      return route.fulfill({
        status: 409,
        json: {
          error: {
            code: 'card_moved',
            message: 'That card was moved. Press Undo Move to undo that move first.',
            data: { undo_move: { box: 3, index: 1, cid: 'moved:read-cid-1' } },
          },
        },
      })
    })
    await expect(rows(page)).toHaveCount(1)
    await page.keyboard.press('u')
    const undoMove = page.getByRole('button', { name: 'Undo Move' })
    await expect(undoMove).toBeVisible()

    await page.route(/\/inventory\/3\/1\/move$/, (route) => route.abort())
    await page.route(/\/capture\/sitting$/, (route) =>
      reread === 'fails' ? route.abort() : route.fulfill({ json: { open: true, gap_minutes: 30, cards: [] } }),
    )
    await undoMove.click()

    const note = page.locator('.capture-undo-note')
    await expect(note).toContainText('did not confirm the undo')
    await expect(note).toContainText(
      reread === 'fails' ? 'Reload the page to see what the store holds now.' : 'The strip shows what the store holds now.',
    )
    await expect(note).not.toContainText('Undid')
    /* The strip leaves out a moved card, so U would take another one: the press that works stays. */
    await expect(undoMove).toBeVisible()
    if (reread === 'answers') await expect(note).toContainText('If the card is still moved, press Undo Move again.')
  })
}

/* A PRESS WITH NO ANSWER may have gone through: the note says it is not confirmed and what to press, and counts nothing. */
for (const [press, route, thing, again] of [
  ['U', /\/inventory\/3\/2(\?.*)?$/, 'undo', 'press U again'],
  ['Delete just this card', /\/inventory\/3\/2\/remove$/, 'delet', 'delete it again'],
] as const) {
  test(`${press} with no answer says it is not confirmed`, async ({ page }) => {
    await open(page)
    await shoot(page, 2)
    await page.route(route, (asked) => asked.abort())
    await page.route(/\/capture\/sitting$/, (asked) => asked.fulfill({ json: { open: true, gap_minutes: 30, cards: [] } }))
    if (press === 'U') await page.keyboard.press('u')
    else {
      await drops(page).nth(0).click()
      await confirmDelete(page)
    }
    const note = page.locator('.capture-undo-note')
    await expect(note).toContainText(new RegExp(`did not confirm the ${thing}`, 'i'))
    await expect(note).toContainText(new RegExp(again, 'i'))
    await expect(note, 'the permanent act has a second name').not.toContainText(/remov/i)
    await expect(note).not.toContainText('Undid')
  })
}

/* A FULL DISK IS CURED BY NO SECOND PRESS: every press the strip makes names the disk, as `507 disk_full` words it. */
const FULL = {
  status: 507,
  json: { error: { code: 'disk_full', message: "The Mac's disk is full. Free some space, then check what was saved and try again." } },
}

for (const press of ['U', 'Delete just this card', 'a divider undo', 'Undo Move'] as const) {
  test(`${press} on a full disk names the disk`, async ({ page }) => {
    const moved = press === 'Undo Move'
    await open(page, moved ? { nextIndex: { '3': 2 }, head: { box: 3, index: 1, cid: 'read-cid-1' } } : {})
    await page.route(/\/capture\/sitting$/, (asked) => asked.fulfill({ json: { open: true, gap_minutes: 30, cards: [] } }))
    if (moved) {
      await page.route(/\/inventory\/3\/1(\?.*)?$/, (route) => {
        if (route.request().method() !== 'DELETE') return route.fallback()
        const data = { undo_move: { box: 3, index: 1, cid: 'moved:read-cid-1' } }
        return route.fulfill({ status: 409, json: { error: { code: 'card_moved', message: 'That card was moved. Press Undo Move to undo that move first.', data } } })
      })
      await page.route(/\/inventory\/3\/1\/move$/, (route) => route.fulfill(FULL))
      await expect(rows(page)).toHaveCount(1)
      await page.keyboard.press('u')
      await page.getByRole('button', { name: 'Undo Move' }).click()
    } else {
      await shoot(page, 2)
      if (press === 'a divider undo') {
        await page.getByRole('button', { name: 'Section', exact: true }).click()
        await expect(page.locator('.capture-refused, .capture-note-ok').last()).toContainText('Section')
        await page.route(/\/boxes\/3\/sections\?/, (asked) => (asked.request().method() === 'DELETE' ? asked.fulfill(FULL) : asked.fallback()))
        await page.keyboard.press('u')
      } else if (press === 'U') {
        await page.route(/\/inventory\/3\/2(\?.*)?$/, (asked) => asked.fulfill(FULL))
        await page.keyboard.press('u')
      } else {
        await page.route(/\/inventory\/3\/2\/remove$/, (asked) => asked.fulfill(FULL))
        await drops(page).nth(0).click()
        await confirmDelete(page)
      }
    }
    const note = page.locator('.capture-undo-note')
    await expect(note).toContainText('did not confirm')
    await expect(note, 'the full disk is not named').toContainText('disk is full')
  })
}

/* THE DIVIDER STAYS PENDING WHILE IT MAY STAND, so the next U takes no card in its place. */
for (const read of ['shows the divider', 'fails', 'shows it gone'] as const) {
  test(`a divider undo with no answer, where the read after it ${read}`, async ({ page }) => {
    const wire = await open(page)
    await shoot(page, 2)
    await page.getByRole('button', { name: 'Section', exact: true }).click()
    await expect(page.locator('.capture-refused, .capture-note-ok').last()).toContainText('Section')
    let closes = 0
    await page.route(/\/boxes\/3\/sections\?/, (asked) => {
      if (asked.request().method() !== 'DELETE') return asked.fallback()
      closes += 1
      return asked.abort()
    })
    await page.route(/\/capture\/sitting$/, (asked) =>
      read === 'fails' ? asked.abort() : asked.fulfill({ json: { open: true, gap_minutes: 30, cards: [] } }),
    )
    const spans = (read === 'shows it gone' ? ['1'] : ['1', '3']).map((div, at) => ({ section: at + 1, start: Number(div), end: Number(div), count: 1, name: null, div }))
    await page.route(/\/boxes(\?.*)?$/, (asked) => asked.fulfill({ json: { boxes: [{ ...BOX, sections_detail: spans }, BOX4] } }))

    await page.keyboard.press('u')
    const note = page.locator('.capture-undo-note')
    await expect(note).toContainText('did not confirm the undo')
    await expect(note).not.toContainText('Undid')
    if (read === 'shows the divider') await expect(note).toContainText('The divider is still there, so press U again.')

    await page.keyboard.press('u')
    if (read !== 'shows it gone') await expect.poll(() => closes, 'the second U tries the divider again').toBe(2)
    await afterPaint(page)
    if (read === 'shows it gone') expect(closes, 'a divider that is gone is not tried again').toBe(1)
    else expect(wire.deletes, 'no card is taken in the divider’s place').toEqual([])
  })
}

test('a blocked removal over a move offers Undo Move, which sends that move’s undo', async ({ page }) => {
  await open(page)
  await shoot(page, 3)
  await page.route(/\/inventory\/3\/2\/remove$/, (route) =>
    route.fulfill({
      status: 409,
      json: {
        error: {
          code: 'renumber_blocked',
          message: 'A moved card above it keeps its old place on record. Press Undo Move to undo that move first.',
          data: { undo_move: { box: 3, index: 3, cid: 'moved:three' } },
        },
      },
    }),
  )
  const moveUndos: unknown[] = []
  await page.route(/\/inventory\/3\/3\/move$/, (route) => {
    moveUndos.push(route.request().postDataJSON())
    return route.fulfill({ json: {} })
  })
  await page.route(/\/capture\/sitting$/, (route) => route.fulfill({ json: { open: true, gap_minutes: 30, cards: [] } }))

  await drops(page).nth(1).click()
  await confirmDelete(page)

  const undoMove = page.getByRole('button', { name: 'Undo Move' })
  await expect(undoMove, 'the refusal offers the press it names').toBeVisible()
  await undoMove.click()
  await expect.poll(() => moveUndos).toEqual([{ undo: true, cid: 'moved:three' }])
  await expect(page.getByText('Move undone')).toBeVisible()
})

for (const [width, height] of [[1440, 700], [820, 900]] as const) {
  test(`with a long stack of recent cards, the Undo Move under a long note comes into view (${width})`, async ({ page }) => {
    await setViewport(page, { width, height })
    await open(page)
    await shoot(page, 12)
    await page.evaluate(() => window.scrollTo(0, 0))
    await page.route(/\/inventory\/3\/12(\?.*)?$/, (route) => {
      if (route.request().method() !== 'DELETE') return route.fallback()
      const data = { undo_move: { box: 3, index: 12, cid: 'moved:twelve' } }
      const message = 'Deleting Box 3, Section 1, Card 12 would renumber every higher card in the box, and that is blocked: Section 1, Card 13 was moved; Section 1, Card 14 was moved; Section 1, Card 15 was moved. A moved card above it keeps its old place on record. The move of Section 1, Card 15 is built on, so it can no longer be undone. Press Undo Move to undo that move first.'
      return route.fulfill({ status: 409, json: { error: { code: 'renumber_blocked', message, data } } })
    })
    await page.keyboard.press('u')
    const undoMove = page.getByRole('button', { name: 'Undo Move' })
    await expect(undoMove).toBeVisible()
    await expect(undoMove, 'the press the note names is below the fold').toBeInViewport({ ratio: 1 })
  })
}

/* A note that is not done and offers no press answers a press too, so its words come into view. */
for (const answer of ['a refused remove', 'a damaged store after U', 'a remove that renumbers cards'] as const) {
  test(`with a long stack of recent cards, the note of ${answer} comes into view`, async ({ page }) => {
    await setViewport(page, { width: 1440, height: 1000 })
    await open(page, { blockRemoveOf: 12 })
    await shoot(page, 12)
    await page.evaluate(() => window.scrollTo(0, 0))
    const strip = await page.locator('.capture-undo').boundingBox()
    expect(strip!.y + strip!.height, 'scope: the end of the strip, where the note stands, is below the fold').toBeGreaterThan(1000)
    if (answer !== 'a damaged store after U') {
      await drops(page).nth(answer === 'a refused remove' ? 0 : 2).click()
      await confirmDelete(page)
    } else {
      const error = { code: 'store_damaged', message: "Banchi's store on the Mac is damaged. Stop the app, then restore the store from a backup." }
      await page.route(/\/inventory\/3\/12(\?.*)?$/, (route) =>
        route.request().method() === 'DELETE' ? route.fulfill({ status: 500, json: { error } }) : route.fallback(),
      )
      await page.route(/\/capture\/sitting$/, (route) => route.abort())
      await page.keyboard.press('u')
    }
    const note = page.locator('.capture-undo-note p')
    const said = { 'a refused remove': 'Card 6 is sold', 'a damaged store after U': 'store on the Mac is damaged', 'a remove that renumbers cards': '2 cards' }
    await expect(note).toContainText(said[answer])
    await expect(note, 'the answer to the press is below the fold').toBeInViewport({ ratio: 1 })
    if (answer !== 'a remove that renumbers cards') return
    // A plain U's own note renumbers nothing, so it moves nothing on screen.
    await page.evaluate(() => window.scrollTo(0, 0))
    await page.keyboard.press('u')
    await expect(note).not.toContainText('2 cards')
    await afterPaint(page)
    expect(await page.evaluate(() => window.scrollY), 'a plain U scrolled the page').toBe(0)
  })
}

test('under a refusal that says to press Undo Move first, Undo Move stands above Open on Inventory', async ({ page }) => {
  // The card read back off the store has a cid, so "Open on Inventory" can name it.
  await open(page, { nextIndex: { '3': 2 }, head: { box: 3, index: 1, cid: 'read-cid-1' } })
  await expect(rows(page)).toHaveCount(1)
  await page.route(/\/inventory\/3\/1(\?.*)?$/, (route) => {
    if (route.request().method() !== 'DELETE') return route.fallback()
    const data = { undo_move: { box: 3, index: 3, cid: 'moved:three' } }
    const message =
      'Box 3, Section 1, Card 1 is not the newest capture, and a position is never reused once it is passed. ' +
      'A later card, Box 3, Section 1, Card 4, was moved here after this card, and Undo does not delete a moved card. ' +
      'The card after it, Card 2, now at Box 4, Section 1, Card 1, was moved: press Undo Move to undo that move first, then delete Box 3, Section 1, Card 1 on Inventory.'
    return route.fulfill({ status: 409, json: { error: { code: 'capture_built_on', message, data } } })
  })
  // The first Undo Move gets no answer, the second undoes the move.
  let moveUndos = 0
  await page.route(/\/inventory\/3\/3\/move$/, (route) => (++moveUndos === 1 ? route.abort() : route.fulfill({ json: {} })))
  await page.route(/\/capture\/sitting$/, (route) => route.fulfill({ json: { open: true, gap_minutes: 30, cards: [] } }))
  await page.keyboard.press('u')
  const move = page.getByRole('button', { name: 'Undo Move' })
  const open_ = page.locator('.capture-undo').getByRole('button', { name: 'Open on Inventory' })
  await expect(move).toBeVisible()
  await expect(open_).toBeVisible()
  expect((await move.boundingBox())!.y, 'the press to make first stands below the other one').toBeLessThan(
    (await open_.boundingBox())!.y,
  )

  /* The refusal says to delete the card on Inventory after that press, so the way to the card stays through
   * each answer to it. */
  await move.click()
  await expect(page.locator('.capture-undo-note'), 'scope: the press got no answer').toContainText('press Undo Move again')
  await expect(open_, 'Open on Inventory is gone after Undo Move got no answer').toBeVisible()
  await move.scrollIntoViewIfNeeded()
  const pressed = (await move.boundingBox())!
  const point = { x: pressed.x + pressed.width / 2, y: pressed.y + pressed.height / 2 }
  await move.click()
  await expect(page.getByText('Move undone')).toBeVisible()
  await expect(open_, 'Open on Inventory is gone after the move was undone').toBeVisible()
  // The card is still to be deleted, so the note says that next step.
  await expect
    .soft(page.locator('.capture-undo-note'), 'the note does not say to delete the card on Inventory')
    .toContainText(/delet[\s\S]*Inventory|Inventory[\s\S]*delet/i)
  // This refusal is the store's word that no sale or retirement stands after the card (`_above_a_capture`).
  await expect
    .soft(page.locator('.capture-undo-note'), 'the note names a sale or a retirement where none stands')
    .not.toContainText(/\b(sale|sold|retired|retirement)\b/i)
  // A second press on the same point must not land on another press.
  await afterPaint(page)
  const next = (await open_.boundingBox())!
  const under = point.x >= next.x && point.x <= next.x + next.width && point.y >= next.y && point.y <= next.y + next.height
  expect.soft(under, 'Open on Inventory came to stand under the pointer').toBe(false)

  // Inventory mounts on the press: its own reads are answered here.
  await page.route(/\/graveyard(\?.*)?$/, (route) => route.fulfill({ json: { departed: [] } }))
  await page.route(/\/queues$/, (route) => route.fulfill({ json: { review: [], parked: [] } }))
  await page.route(/\/orders$/, (route) =>
    route.fulfill({
      json: {
        summary: '0 orders',
        orders: [],
        resolution: { orders: [], counts: { resolved: 0, short: 0, no_copies_on_hand: 0, sku_unknown: 0, sku_unseen: 0, not_a_single: 0 } },
      },
    }),
  )
  await page.route(/\/inventory\/\d+(\?.*)?$/, (route) =>
    route.request().method() === 'GET' ? route.fulfill({ json: { version: 2, cards: {} } }) : route.fallback(),
  )
  await open_.click()
  await expect
    .poll(() => page.evaluate(() => window.location.hash), { message: 'Inventory does not open at the refused card' })
    .toBe('#/inventory?box=3&card=read-cid-1')
})

/* UN-2's fix-after: once the sitting has ended, the ordinary
 * undo route refuses `capture_built_on` (undo.md 11.1's own table row for Capture), and the
 * strip offers the route that DOES still reach the card: Inventory, open at that card. */
test('a capture built on its sitting refuses, and offers that card on Inventory', async ({ page }) => {
  // A card read back off the store carries its own name, as each card the real server answers does.
  const wire = await open(page, { nextIndex: { '3': 2 }, head: { box: 3, index: 1, cid: 'read-cid-1' } })
  await expect(rows(page)).toHaveCount(1)
  let refused = ''
  // Registered after `open()`'s own DELETE stub, so it wins (Playwright matches newest first).
  await page.route(/\/inventory\/\d+\/\d+(\?.*)?$/, (route) => {
    if (route.request().method() !== 'DELETE') return route.fallback()
    const asked = new URL(route.request().url())
    wire.deletes.push(asked.pathname)
    refused = asked.searchParams.get('cid') ?? ''
    return route.fulfill({
      status: 409,
      contentType: 'application/json',
      body: JSON.stringify({
        error: {
          code: 'capture_built_on',
          message: 'The sitting that took Box 3, Section 1, Card 1 has ended, so the capture can no longer be undone. Delete it on Inventory instead.',
        },
      }),
    })
  })

  await page.keyboard.press('u')

  await expect(page.locator('.capture-refused')).toContainText('has ended')
  await expect(page.locator('.capture-halt-code')).toHaveCount(0)
  expect(refused, 'scope: the delete was aimed by the card’s own name').not.toBe('')
  await expect(page.getByRole('button', { name: 'Manage box' }), 'the link is named for a sheet it does not open').toHaveCount(0)
  const strip = page.locator('.capture-undo')
  const fix = strip.getByRole('button', { name: /inventory/i }).or(strip.getByRole('link', { name: /inventory/i }))
  await expect(fix, 'no press says it leads to Inventory').toBeVisible()

  /* The button's own press changes the hash to `#/inventory`, and that screen mounts and
   * reads its own routes — `#/review` and `#/orders`'s own reads, which this file never
   * otherwise needs. Stubbed here, not globally: this is the one test in this file that
   * ever lets the hash leave `#/capture`. */
  // Inventory's Deleted boxes shelf reads the burial lines; this store has none.
  await page.route(/\/graveyard(\?.*)?$/, (route) => route.fulfill({ status: 200, contentType: 'application/json', body: '{"departed":[]}' }))
  await page.route(/\/queues$/, (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ review: [], parked: [] }),
    }),
  )
  await page.route(/\/orders$/, (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        summary: '0 orders',
        orders: [],
        resolution: {
          orders: [],
          counts: {
            resolved: 0,
            short: 0,
            no_copies_on_hand: 0,
            sku_unknown: 0,
            sku_unseen: 0,
            not_a_single: 0,
          },
        },
      }),
    }),
  )
  /* AND THE BOX'S OWN READ. `#/inventory?box=3` reads `GET /inventory/3` as it mounts. Unstubbed,
     it raced the test's end: on a quiet machine the test finished first, and under load the
     read reached the capture server and `sealEveryTest` failed the test ("reads reached the
     capture server"). The Opus re-review of `ux/subbox-store` found it, 2026-09-26. */
  await page.route(/\/inventory\/\d+(\?.*)?$/, (route) =>
    route.request().method() === 'GET'
      ? route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ version: 2, cards: {} }) })
      : route.fallback(),
  )
  await fix.click()
  await expect
    .poll(() => page.evaluate(() => window.location.hash), { message: 'Inventory does not open at the refused card' })
    .toBe(`#/inventory?box=3&card=${encodeURIComponent(refused)}`)
})

test('U undoes the most recent one, and only that one', async ({ page }) => {
  const wire = await open(page)
  await shoot(page, 4)

  await page.keyboard.press('u')
  await expect(rows(page)).toHaveCount(3)

  expect(wire.deletes).toEqual(['/inventory/3/4'])
  await expect(rows(page).first()).toHaveAttribute('aria-label', /Card 3$/)
  await expect(page.locator('.capture-undo .capture-quiet').last()).toContainText('Undone')
})

/** `PUT /inventory/<box>/<index>`, the Save note. Each answer waits on `answer`. */
async function answerNotes(page: Page, answer: Promise<void> = Promise.resolve()): Promise<void> {
  await page.route(/\/inventory\/\d+\/\d+(\?.*)?$/, async (route) => {
    if (route.request().method() !== 'PUT') return route.fallback()
    await answer
    return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ box: 3, index: 1 }) })
  })
}

async function saveNoteOnNewest(page: Page, text: string): Promise<void> {
  const note = page.locator('input[name="capture-note"]')
  await note.fill(text)
  await note.press('Enter')
}

test('U back to a card with a saved note, and a re-shot on its place, ask nothing before unload', async ({ page }) => {
  await open(page)
  await answerNotes(page)
  const note = page.locator('input[name="capture-note"]')
  await shoot(page, 1)
  await saveNoteOnNewest(page, 'water damage')
  await expect(page.getByText(/^Note saved on/)).toBeVisible()
  await expect.poll(() => unloadPrevented(page), 'a saved note still holds the page').toBe(false)

  await shootInto(page, 3, 2, 1)
  await page.keyboard.press('u')
  await expect(rows(page)).toHaveCount(1)
  await expect(note).toHaveValue('')
  await afterPaint(page)
  expect(await unloadPrevented(page), 'nothing is typed after U, and the page still asks').toBe(false)

  await page.keyboard.press('u')
  await expect(rows(page)).toHaveCount(0)
  await shoot(page, 1)
  await expect(note).toHaveValue('')
  await afterPaint(page)
  expect(await unloadPrevented(page), 'nothing is typed on the re-shot card, and the page still asks').toBe(false)
})

test('a note saved after the next card landed leaves the new field holding nothing', async ({ page }) => {
  await open(page)
  let release = (): void => {}
  await answerNotes(page, new Promise<void>((done) => (release = done)))
  await shoot(page, 1)
  await saveNoteOnNewest(page, 'water damage')
  await shootInto(page, 3, 2, 1)
  release()
  await expect(page.getByText(/^Note saved on/)).toBeVisible()
  await afterPaint(page)
  expect(await unloadPrevented(page), 'the late answer made the empty field count as not saved').toBe(false)

  await page.keyboard.press('u')
  await expect(rows(page)).toHaveCount(1)
  await afterPaint(page)
  expect(await unloadPrevented(page), 'nothing is typed after U, and the page still asks').toBe(false)
})

test('a row undoes that card and everything after it, newest first', async ({ page }) => {
  const wire = await open(page)
  await shoot(page, 5)

  // Row 3 is `Card 3`: pressing it deletes 5, 4 and 3, in that order.
  await rows(page).nth(2).click()
  await expect(rows(page)).toHaveCount(2)

  /* THE ORDER IS THE ASSERTION. Each of these is only legal because the one before it
     succeeded — the route deletes the newest card in a box and refuses anything else (D10),
     so a set-equality check here would pass for an implementation that fired all three at
     once and deleted one. */
  expect(wire.deletes).toEqual(['/inventory/3/5', '/inventory/3/4', '/inventory/3/3'])

  await expect(rows(page).first()).toHaveAttribute('aria-label', /Card 2$/)
  const note = page.locator('.capture-undo .capture-quiet').last()
  await expect(note).toContainText('3 captures, back to')
  /* `.position-run`, not `.position-parts`: the inline form keeps D41's RANK and drops the
     geometry, so it sits inside a sentence rather than stacking a path above a figure —
     and it is its own element with its own class. Both carry the server's string on
     `aria-label`, which is the half that matters here. */
  await expect(note.locator('.position-run')).toHaveAttribute('aria-label', /Card 3$/)
})

test('a walk that is refused partway says how far it got, in the server’s own words', async ({
  page,
}) => {
  // The third DELETE refuses, so cards 5 and 4 go and card 3 stays.
  const wire = await open(page, { refuseDeleteFrom: 3 })
  await shoot(page, 5)

  await rows(page).nth(2).click()

  /* IT STOPS AT THE REFUSAL rather than carrying on down the plan: the next card is only
     undoable because this one was going to be gone. Four requests would mean the screen
     kept aiming after the store said no. */
  await expect(page.locator('.capture-undo-partial')).toHaveText('Undid 2 of 3.')
  expect(wire.deletes).toEqual(['/inventory/3/5', '/inventory/3/4', '/inventory/3/3'])

  // The two that went are gone from the list; the one that refused is still on it, on top.
  await expect(rows(page)).toHaveCount(3)
  await expect(rows(page).first()).toHaveAttribute('aria-label', /Card 3$/)

  // The server's sentence, verbatim, and its machine string beside it (docs/DESIGN.md).
  await expect(page.locator('.capture-refused')).toContainText('is the newest card in box 3')
  await expect(page.locator('.capture-halt-code')).toHaveCount(0)

  // The place chip is not the end of the refusal's last sentence: it has a line of its own, or it is not drawn.
  const runsOn = await page.locator('.capture-undo-note p').evaluate((note) => {
    const chip = note.querySelector('.capture-inline-label')
    if (chip === null) return false
    const before = document.createRange()
    before.setStart(note, 0)
    before.setEndBefore(chip)
    const lines = Array.from(before.getClientRects()).filter((rect) => rect.width > 0)
    return chip.getBoundingClientRect().top < lines[lines.length - 1]!.bottom - 2
  })
  expect(runsOn, 'the place stands at the end of the last sentence and reads as part of it').toBe(false)
})

/* THE ONE UNDO TARGET THIS SESSION NEVER SAW A CAPTURE RESPONSE FOR, which is the only row in
 * this screen that can carry no label at all — and, until 2026-09-04, the only one that drew the
 * store key wearing the count's sigil.
 *
 * `undoStack` composes it from `GET /status`'s `next_index` rather than from a capture it made:
 * `serverNewest = next_index[box] - 1`, taken whenever the server's high-water mark is ahead of
 * anything this session shot (`CaptureScreen.tsx`). That is every reload mid-run — the operator
 * refreshes, the session's own list is empty, and the newest card in the drawer is still undoable.
 * The record has a box and an index and NOTHING ELSE, so `positionText` and `undoFigure` both fall
 * through to the box's name (D259).
 *
 * WHAT IT GUARDS. `undoFigure` used to draw `#{slotNumber(target)}` here, and `slotNumber` returned
 * the raw index — D58's countable number spelled over the store key, three functions away from the
 * `#`, which is why `make sigil-check` was green over that line from the day it was written
 * (DEBT9). Nothing in this suite reached the branch: the fix shipped in `42e6b96` with
 * no test file touched at all, and its only evidence was a render somebody looked at once.
 *
 * `toHaveText` and an anchored `aria-label` rather than a `contains`: `B3 #7` contains `#7`, so a
 * loose assertion here passes against the exact defect it is written for. */
test('an undo target the session never captured names its box, never a store key (D259)', async ({
  page,
}) => {
  /* Shoot nothing. The server says box 3 is at index 8, so the newest card in it is 7 — a card
     this session has no capture response for and therefore no label. D259 (owner, 2026-09-28):
     the tile and its accessible name say the box's name, and a `B<n> #<n>` key appears nowhere. */
  await open(page, { nextIndex: { '3': 8 }, head: { box: 3, index: 7, cid: '37'.repeat(32) } })

  await expect(rows(page)).toHaveCount(1)
  await expect(rows(page).first().locator('.capture-undo-pos')).toHaveText('S key')
  await expect(rows(page).first()).toHaveAttribute('aria-label', 'Undo the newest capture, S key')
  await expect(page.locator('.capture-undo-row').first()).not.toContainText(/B\d+ #\d+/)
  const everything = await page.locator('.bn-view').evaluate((el) => (el as HTMLElement).innerText)
  expect(everything).not.toMatch(/\bB\d+ #\d+/)
})

/* ════════════════════════════════════════════════════════════════════════════════════════
 * THE SITTING, NOT THE DRAWER (2026-09-12)
 *
 * Everything above this line was written against one box, which is why none of it could see
 * the defect these five are for: `undoStack` and `runCount` both filtered `shots` on
 * `shot.card.box === box` — the CURRENT value of a field the operator changes with one
 * keystroke. Switch drawers mid-sitting and the stack refilled from the new drawer, and
 * capture-undo deletes the record AND the photograph (D10 ruling 1).
 *
 * NOT HYPOTHETICAL. Clustering the owner's `captured_at` at `storeHistory.ts`'s own
 * `GAP_MINUTES` gives ten sittings, two of them across drawers: 2026-09-01 ran 555 cards in
 * 23.9 minutes across boxes 3 → 4 → 5, and 2026-09-11 ran 536 in 46.2 minutes across boxes 4
 * and 1. 1,091 of 2,535 cards — 43% of the store — were photographed in a sitting where this
 * was live end to end.
 *
 * EVERY ONE OF THESE WAS RUN AGAINST THE OLD CODE AND OBSERVED TO FAIL before it was kept.
 * The arms are in the decision entry; a sweep that goes green because the fixture never drew
 * the control is this repo's standing trap, which is why each case asserts a DRAWER and not
 * only a card number — `Card 1` alone is true of both drawers' first card.
 * ════════════════════════════════════════════════════════════════════════════════════════ */

test('the stack keeps this sitting’s cards when the drawer changes', async ({ page }) => {
  await open(page)
  await shoot(page, 3)
  await switchBox(page, 4)
  await shootInto(page, 4, 1, 2)

  /* FIVE ROWS, NOT TWO. Under the box filter this read two — the new drawer's own — and the
     three cards the hand had taken a minute earlier were not reachable by any control on the
     screen. */
  await expect(rows(page)).toHaveCount(5)

  // The order the hand took them, newest first, straight across the seam.
  await expect(rows(page).nth(0)).toHaveAttribute('aria-label', /Box 4, Section 1, Card 2$/)
  await expect(rows(page).nth(1)).toHaveAttribute('aria-label', /Box 4, Section 1, Card 1$/)
  await expect(rows(page).nth(2)).toHaveAttribute('aria-label', /Box 3, Section 1, Card 3$/)
  await expect(rows(page).nth(4)).toHaveAttribute('aria-label', /Box 3, Section 1, Card 1$/)

  /* AND EVERY ROW NAMES ITS DRAWER, including the ones in the drawer the Box field is on. A
     label on only the rows that differ would make the unlabelled ones read as "the current
     drawer" — the exact inference the filter used to invite. */
  await expect(page.locator('.capture-undo-drawer')).toHaveCount(5)
  await expect(rows(page).nth(0).locator('.capture-undo-drawer')).toHaveText('Next drawer')
  await expect(rows(page).nth(2).locator('.capture-undo-drawer')).toHaveText('S key')
})

test('a drawer already fed is not offered for undo when this sitting has shots', async ({
  page,
}) => {
  /* THE SHARP ARM, and the one that costs a card. Box 4 already holds 543 cards from an
     earlier sitting, so its high-water mark is #543. Under the old code, switching to it with
     no shots of this sitting in it fell through to `serverNewest` and offered THAT card —
     labelless, days old, one `U` press from a hard delete. On the owner's store box 2 has
     stood at #543 through nine consecutive sittings with exactly this exposure. */
  await open(page, { nextIndex: { '4': 544 } })
  await shoot(page, 2)
  await switchBox(page, 4)

  // Still this sitting's two cards, and the top of the stack is still box 3's newest.
  await expect(rows(page)).toHaveCount(2)
  await expect(rows(page).first()).toHaveAttribute('aria-label', /Box 3, Section 1, Card 2$/)

  /* NOTHING IN THE STRIP ADDRESSES BOX 4. Asserted as an absence over the whole list rather
     than as a property of the top row: an implementation that offered #543 second, or third,
     would still put it under a press. */
  await expect(page.locator('.capture-undo-pos')).toHaveCount(2)
  await expect(page.locator('.capture-undo-list')).not.toContainText('543')
})

test('the walk crosses the seam in order, and every delete is legal where it lands', async ({
  page,
}) => {
  /* THE HIGHER DRAWER FIRST, WHICH IS THE OWNER'S OWN 2026-09-11 SITTING — box 4 for 214
     cards, then box 1 for 322 — and it is deliberate rather than incidental. Ascending (their
     2026-09-01 sitting, boxes 3 → 4 → 5, which the case above uses) is the one shape where the
     hand's order and a sort by box NUMBER happen to agree, so a stack that had quietly sorted
     itself would pass every assertion written over it. Mutation-tested: sorting the stack by
     `(box, index)` survived this case until it was turned around. */
  const wire = await open(page)
  await switchBox(page, 4)
  await shootInto(page, 4, 1, 2)
  await switchBox(page, 3)
  await shootInto(page, 3, 1, 2)

  /* THE ORDER THE HAND TOOK THEM, WHICH HERE RUNS DOWNWARD THROUGH THE DRAWER NUMBERS. A sort
     by box would put B4 #2 on top; the hand put B3 #2 there. */
  await expect(rows(page).nth(0)).toHaveAttribute('aria-label', /Box 3, Section 1, Card 2$/)
  await expect(rows(page).nth(1)).toHaveAttribute('aria-label', /Box 3, Section 1, Card 1$/)
  await expect(rows(page).nth(2)).toHaveAttribute('aria-label', /Box 4, Section 1, Card 2$/)
  await expect(rows(page).nth(3)).toHaveAttribute('aria-label', /Box 4, Section 1, Card 1$/)

  // Row 3 is box 4's card 2: pressing it undoes B3 #2, B3 #1 and B4 #2, in that order.
  await rows(page).nth(2).click()

  /* THE DOM FIRST, THE WIRE SECOND, and the order of these two lines is not a style choice.
     `click()` resolves when the press is DISPATCHED, and the walk is three awaited requests
     after that — so reading `wire.deletes` first reads it one round-trip in, and this
     assertion failed on `['/inventory/4/2']` alone when it was written the other way round.
     The row count is the walk's own completion signal, which is why every case above waits on
     it before touching the wire. */
  await expect(rows(page)).toHaveCount(1)

  /* THE ORDER IS THE WHOLE ASSERTION, and it is what makes a cross-drawer stack safe at all.
     The route removes only the newest card in a box and refuses anything else (D10), so each
     of these is legal only because the one before it succeeded — reverse-chronological over
     the sitting preserves reverse-chronological WITHIN each drawer. A stack that sorted by
     box, or by index, would put `/inventory/3/2` before `/inventory/4/1` and earn a refusal
     from a store that was perfectly consistent. */
  expect(wire.deletes).toEqual(['/inventory/3/2', '/inventory/3/1', '/inventory/4/2'])

  await expect(rows(page).first()).toHaveAttribute('aria-label', /Box 4, Section 1, Card 1$/)
})

test('the odometer counts the sitting and says which drawers it went to', async ({ page }) => {
  await open(page)
  await shoot(page, 3)

  const captured = page.locator('.capture-odo .bn-stat').first().locator('.bn-stat-value')
  await expect(captured).toHaveText('3')
  /* THE LEAD-IN IS `bn-sr` (UX-096): visually hidden, absolutely positioned so it costs the
     paragraph no height, but still part of its textContent — hence the prefix here. It
     replaced an `aria-label` on a plain `<p>`, which axe's `aria-prohibited-attr` flags. */
  // The drawer is named, never numbered (D259).
  await expect(page.locator('.capture-odo-split')).toHaveText('Where this sitting went: S key 3')

  await switchBox(page, 4)

  /* THE FIGURE SURVIVES THE SWITCH. This is the moment it used to read 0 — on the owner's
     555-card sitting the stat went 394 → 0 → 56 → 0 → 105, three times claiming the work of
     the last twenty minutes had not happened. */
  await expect(captured).toHaveText('3')

  await shootInto(page, 4, 1, 2)
  await expect(captured).toHaveText('5')
  /* THE DOT IS CSS NOW, NOT TYPED TEXT (D218) — `.capture-odo-drawer:not(:last-child)::after`
     draws it, so the two drawers' own text runs together with no separator character. */
  await expect(page.locator('.capture-odo-split')).toHaveText(
    'Where this sitting went: S key 3Next drawer 2',
  )

  /* THE DOT STANDS MIDWAY between the left drawer's figure and the right drawer's name, read off the pixels:
     the blank before its ink and the blank after it are the same, within the glyphs' own bearings. */
  await page.evaluate(() => window.scrollTo(0, 0))
  const gap = await page.locator('.capture-odo-drawer').evaluateAll(([left, right]) => {
    const box = (node: Node) => {
      const range = document.createRange()
      range.selectNodeContents(node)
      return range.getBoundingClientRect()
    }
    const from = box(left!.querySelector('b')!)
    const to = box(right!.querySelector('[data-typed]')!)
    return { x: from.right + 1, y: from.top, width: to.left - from.right - 1, height: from.height, sameLine: Math.abs(from.top - to.top) < 4 }
  })
  expect(gap.sameLine, 'scope: both drawers are on one line').toBe(true)
  const shot = await page.screenshot({ clip: gap, scale: 'css' })
  const blanks = await page.evaluate(async (png) => {
    const image = await createImageBitmap(await (await fetch(`data:image/png;base64,${png}`)).blob())
    const canvas = new OffscreenCanvas(image.width, image.height)
    const ink = canvas.getContext('2d')!
    ink.drawImage(image, 0, 0)
    const { data } = ink.getImageData(0, 0, image.width, image.height)
    const inked: number[] = []
    for (let x = 0; x < image.width; x += 1) {
      for (let y = 0; y < image.height; y += 1) {
        const at = (y * image.width + x) * 4
        if ([0, 1, 2].some((c) => Math.abs(data[at + c]! - data[c]!) > 12)) {
          inked.push(x)
          break
        }
      }
    }
    return inked.length === 0 ? null : { before: inked[0]!, after: image.width - 1 - inked[inked.length - 1]! }
  }, shot.toString('base64'))
  expect(blanks, 'scope: the dot is drawn between the two drawers').not.toBeNull()
  expect(Math.abs(blanks!.before - blanks!.after), `the dot is off center: ${JSON.stringify(blanks)}`).toBeLessThanOrEqual(3)

  /* THE "INDEX SPAN" STAT IS GONE (UX-052, density): it duplicated the drawer split line a
     few pixels below it, in "index" language the owner called wasted space (D153), and this
     odometer now has exactly two stats — captured, and the next card. */
  await expect(page.locator('.capture-odo .bn-stat')).toHaveCount(2)
})

test('a box with a sold card shows the counted number, never the stored slot (D58, R1c)', async ({
  page,
}) => {
  /* THE TWO NUMBERS DISAGREE ON PURPOSE. `next_index` is the store's high-water mark over
   * every index the box has ever handed out (`store/master.py:next_index`) — 10 cards
   * captured, one later sold, so the mark still reads 11. `on_hand` is what D58 counts: 9
   * cards on hand, so the CARD a fresh capture gets is 10, not 11. A screen that showed 11
   * anywhere would be showing the slot the sold card's replacement will never occupy — D10
   * never reuses a stored index — as if it were the count. */
  const SOLD_BOX = {
    ...BOX,
    cards: 10,
    sold: 1,
    on_hand: 9,
    next_index: 11,
  }
  await open(page, { boxes: [SOLD_BOX, BOX4], nextIndex: { '3': 11 } })

  /* THE BOX ROW, CLOSED. `10`, never `11`, and the word is "card", never "index" (D196). */
  const boxRow = page.locator('.capture-row').filter({ hasText: /Box/ })
  await expect(boxRow).toContainText('card 10')
  await expect(boxRow).not.toContainText('11')
  await expect(boxRow).not.toContainText(/index/i)

  /* THE ODOMETER'S "NEXT CARD" STAT, THE SAME NUMBER. Two stats — captured, next card — so
   * the second one is the one this reads. */
  await expect(page.locator('.capture-odo .bn-stat').nth(1).locator('.bn-stat-value')).toHaveText(
    '10',
  )

  /* THE STAGE FOOT NAMES THE BOX ALONE, so its name has the room. */
  await expect(page.locator('.capture-stage-foot')).not.toContainText(/next card/i)
})

/** Reads the same number off both surfaces (Box row, odometer) and fails
 *  loudly if they disagree — the R1d bug's own shape. */
async function nextCardEverywhere(page: Page): Promise<number> {
  const boxText = await page
    .locator('.capture-row')
    .filter({ hasText: /Box/ })
    .innerText()
  const boxMatch = /card (\d+)/.exec(boxText)
  const odoText = await page
    .locator('.capture-odo .bn-stat')
    .nth(1)
    .locator('.bn-stat-value')
    .innerText()
  if (boxMatch === null) {
    throw new Error(`"card N" not found: box="${boxText}"`)
  }
  expect(boxMatch[1], 'box row vs odometer').toBe(odoText)
  await expect(page.locator('.capture-stage-foot'), 'the foot says a next card').not.toContainText(/next card/i)
  return Number(odoText)
}

test('the counted number stays true across a sitting: every capture, every undo (D58, R1d)', async ({
  page,
}) => {
  /* THE BUG THIS CASE CATCHES: `on_hand` is a fact off `GET /boxes`, and nothing re-fetches
   * it on a capture or an undo — only a field open/close, a box creation or a divider do.
   * So three captures with no field touched, using the R1c fix alone, drew the SAME "next
   * card N" three times running: the number came from a `boxRecords` entry that never
   * moved. Red on d452b5c4 for exactly that reason. */
  await open(page)

  await page.keyboard.press('c')
  await expect(rows(page).first()).toHaveAttribute('aria-label', /Box 3, Section 1, Card 1$/)
  const afterFirst = await nextCardEverywhere(page)

  await page.keyboard.press('c')
  await expect(rows(page).first()).toHaveAttribute('aria-label', /Box 3, Section 1, Card 2$/)
  const afterSecond = await nextCardEverywhere(page)
  expect(afterSecond).toBe(afterFirst + 1)

  await page.keyboard.press('c')
  await expect(rows(page).first()).toHaveAttribute('aria-label', /Box 3, Section 1, Card 3$/)
  const afterThird = await nextCardEverywhere(page)
  expect(afterThird).toBe(afterFirst + 2)

  await page.keyboard.press('u')
  await expect(rows(page)).toHaveCount(2)
  const afterUndo = await nextCardEverywhere(page)
  expect(afterUndo).toBe(afterSecond)
})

test('a departed card in the box and several live captures in the same sitting (D58, R2)', async ({
  page,
}) => {
  /* THE TWO BUGS TOGETHER, NOT SEPARATELY. R1c proved the STATIC divergence (a box that
   * already carries a sold card shows the counted number, not the stored slot) and R1d
   * proved the DYNAMIC tracking (the number moves with every capture). Neither alone
   * proves the box starts already offset AND keeps counting correctly on top of that
   * offset — a box with a departed card, on_hand 4 of 5 stored, where three fresh
   * captures must read 5, 6, 7, never 6, 7, 8 (which is what the stored slot, still
   * climbing from 6, would answer) and never 5, 5, 5 (which is what a `boxRecords` read
   * with no per-capture patch — the R1d bug — would answer). */
  const DEPARTED_BOX = {
    ...BOX,
    cards: 5,
    sold: 1,
    on_hand: 4,
    next_index: 6,
  }
  await open(page, {
    boxes: [DEPARTED_BOX, BOX4],
    nextIndex: { '3': 6 },
    onHandStart: { '3': 4 },
  })

  // BEFORE ANY CAPTURE: on_hand 4, so the upcoming card — the 5th on hand — reads 5.
  expect(await nextCardEverywhere(page)).toBe(5)

  await page.keyboard.press('c')
  await expect(rows(page).first()).toHaveAttribute('aria-label', /Box 3, Section 1, Card 6$/)
  expect(await nextCardEverywhere(page)).toBe(6)

  await page.keyboard.press('c')
  await expect(rows(page).first()).toHaveAttribute('aria-label', /Box 3, Section 1, Card 7$/)
  expect(await nextCardEverywhere(page)).toBe(7)

  await page.keyboard.press('c')
  await expect(rows(page).first()).toHaveAttribute('aria-label', /Box 3, Section 1, Card 8$/)
  expect(await nextCardEverywhere(page)).toBe(8)
})

test('the strip does not change height when the drawer label appears (D313)', async ({
  page,
}) => {
  await open(page)

  /* DOCUMENT-RELATIVE, NEVER `boundingBox()`. That returns VIEWPORT coordinates, and opening
     the Box field scrolls the page — so the naive version of this test compared a `y` of -151
     against one of 56 and reported a 207px move that was entirely the scrollbar. What D313
     forbids is a change in the DOCUMENT's layout, so that is what is measured: `rect.top +
     scrollY`, which no scroll can move. */

  /* THE SPLIT LINE BEFORE ANY CAPTURE AT ALL, which is the state its `min-height` exists for
     and the one the first version of this test never visited — it measured at three captures,
     where the line already has a drawer in it and holds its own height for free. Deleting the
     floor SURVIVED that. The transition that binds is empty → occupied, on the very first
     card, and the height is asserted rather than the top: the odometer's verdict pill appears
     in the same instant (`runCount` stops being null) and that is a pre-existing part of the
     header, not this line's business. */
  const splitEmpty = await place(page, '.capture-odo-split')
  await shoot(page, 3)
  const splitFilled = await place(page, '.capture-odo-split')
  expect(splitFilled.height).toBe(splitEmpty.height)

  // One drawer, so no row carries a label yet.
  await expect(page.locator('.capture-undo-drawer')).toHaveCount(0)
  const before = await place(page, '.capture-undo-list')
  const splitBefore = await place(page, '.capture-odo-split')

  await switchBox(page, 4)
  await shootInto(page, 4, 1, 1)

  // Now every row carries one, and the caption it lives in is absolute over the thumbnail.
  await expect(page.locator('.capture-undo-drawer')).toHaveCount(4)
  const after = await place(page, '.capture-undo-list')
  const splitAfter = await place(page, '.capture-odo-split')

  /* THE STRIP IS THE SAME HEIGHT AND IN THE SAME PLACE. The row's height is the thumbnail's
     `aspect-ratio` and the drawer label lives in a caption that is absolute against it, so the
     label grows UPWARD over the photograph and reaches no layout at all. A label added as a
     normal-flow line would add ~15px per row here and push the whole page down. */
  expect(after).toEqual(before)

  /* AND THE SPLIT LINE HELD ITS HEIGHT AND ITS PLACE while going from one drawer to two — it
     is floored by `min-height` for exactly this, so the header does not grow under the
     operator's hands at the moment they change drawers. */
  expect(splitAfter).toEqual(splitBefore)
})

/** Where an element sits in the DOCUMENT and how big it is — scroll-independent, which
 *  `boundingBox()` is not. Rounded, because a fractional layout that differs in the sixth
 *  decimal is not a thing a person can see and not what D313 is about. */
async function place(page: Page, selector: string): Promise<{ top: number; height: number }> {
  return page.locator(selector).evaluate((el) => {
    const rect = el.getBoundingClientRect()
    return { top: Math.round(rect.top + window.scrollY), height: Math.round(rect.height) }
  })
}

/** The corner control on each row — section 6, `removeCardInPlace`, beside `undoBack` and
 *  never instead of it. */
/** The question the delete window asks of one card. */
const DELETE_QUESTION = /^Delete .*card\?/

/** Presses the delete window’s own Delete. */
async function confirmDelete(page: Page): Promise<void> {
  await page.getByRole('dialog').getByRole('button', { name: /^Delete/ }).click()
}

function drops(page: Page) {
  return page.locator('.capture-undo-drop')
}

/* ════════════════════════════════════════════════════════════════════════════════════════
 * SECTION 6: THE GRANULARITY THE OWNER ASKED FOR UNPROMPTED (docs/specs/undo.md §6) —
 * "there's currently no way to undo an image that's in the middle of the capturings without
 * losing all the subsequent capturings from that session." `removeCardInPlace` is D10 ruling
 * 1's OTHER route: it deletes one card anywhere in a box and slides every higher card down
 * one, and it already exists (`BoxBrowse.tsx`'s `CardOps`). This is reach, not a build — a second
 * control on each row, beside the one `undoBack` already owns. `U` and a whole-row click are
 * untouched by every case below.
 * ════════════════════════════════════════════════════════════════════════════════════════ */

/* UN-3 (Q2, "keep the confirm here only"): "never ask" holds everywhere else, and this press
 * is the one exception the owner named — so its words carry the whole weight of that
 * exception. The dialog has to say plainly what the recommended undo-and-set-aside would have
 * made unnecessary to say: this is permanent, and the photograph goes with the record. */
test('the one confirm this screen keeps says plainly that the removal is permanent and deletes the photo', async ({
  page,
}) => {
  await open(page)
  await shoot(page, 3)

  await drops(page).nth(1).click()
  const confirm = page.getByRole('dialog')
  await expect.soft(confirm, 'the permanent act has a second name').not.toContainText(/remove/i)
  await expect.soft(confirm, 'the window speaks of the sitting').not.toContainText(/sitting/i)
  await expect.soft(confirm.getByRole('heading', { name: DELETE_QUESTION }), 'the window’s question').toBeVisible()
  await expect.soft(confirm.getByRole('button', { name: /^Delete/ }), 'the press does not say Delete').toBeVisible()
  const under = await confirm.locator('.inv-dialog-head').evaluate((el) => el.getBoundingClientRect().bottom - el.querySelector('.inv-dialog-title')!.getBoundingClientRect().bottom)
  expect.soft(under, 'pixels between the title and the line under it').toBeGreaterThanOrEqual(6)
  const body = page.locator('.inv-dialog-body')
  await expect(body).toContainText('permanently deletes')
  await expect(body).toContainText('photograph')
  await expect(body).toContainText('Refused if a later card of this box was sold, retired or moved.')
})

test('removing a middle row deletes that card alone, and the later ones survive shifted', async ({
  page,
}) => {
  const wire = await open(page)
  await shoot(page, 5)

  // Row 2 is Card 3 (newest-first: 5, 4, 3, 2, 1).
  await expect(rows(page).nth(2)).toHaveAttribute('aria-label', /Card 3$/)
  await drops(page).nth(2).click()

  await expect(page.getByRole('heading', { name: DELETE_QUESTION })).toBeVisible()
  await confirmDelete(page)

  await expect(rows(page)).toHaveCount(4)
  expect(wire.removes).toEqual(['/inventory/3/3/remove'])
  // ONLY THE ONE REQUEST — not a walk, not a second delete for the row that slid into its
  // place. That is what distinguishes this from `undoBack`'s own multi-row press.
  expect(wire.deletes).toEqual([])

  /* CARD 3 IS GONE. Cards 4 and 5 are not — they SLID to 3 and 4, which is the physical truth
     D10 ruling 1 permits the renumber for. Cards 1 and 2, below the cut, are untouched and
     keep their server-rendered labels; the two that shifted fall back to the box's name (D259),
     because `pipeline/join.py:Position.label` composed the old string against an index that
     is no longer theirs and this screen never composes a second one (D67). */
  // Each slid card still names ITS card (the old label's number minus one), so the two differ.
  await expect(rows(page).nth(0)).toHaveAttribute('aria-label', /S key, Card 4$/)
  await expect(rows(page).nth(1)).toHaveAttribute('aria-label', /S key, Card 3$/)
  await expect(rows(page).nth(0).locator('.capture-undo-pos')).toHaveText('#4')
  await expect(rows(page).nth(1).locator('.capture-undo-pos')).toHaveText('#3')
  await expect(rows(page).nth(2)).toHaveAttribute('aria-label', /Card 2$/)
  await expect(rows(page).nth(3)).toHaveAttribute('aria-label', /Card 1$/)

  // The receipt says how many labels just changed — the honesty `BoxBrowse.tsx`'s own remove
  // toast already carries, matched rather than reworded.
  await expect(page.locator('.capture-undo .capture-quiet').last()).toContainText('2 cards')
})

/* A SITTING OVER TWO SECTIONS. The routes below answer as the store does: a card number is counted inside its
 * own section, so a remove moves down only the cards behind the removed one in that section. Registered after
 * `open`, so they win over its one-section answers. `down` fails `GET /capture/sitting`. */
async function twoSections(page: Page): Promise<{
  down: boolean
  /** The next S writes its divider and its answer is lost. */
  loseNextS: boolean
  removes: string[]
  divideElsewhere: (behind: number) => void
  /** Keeps the next sitting read back, with the answer it had when it was asked. */
  holdNextRead: () => { asked: () => boolean; release: () => void }
}> {
  let held: { gate: Promise<void>; asked: boolean } | null = null
  const wire = {
    down: false,
    loseNextS: false,
    removes: [] as string[],
    divideElsewhere: (_behind: number) => {},
    holdNextRead: () => {
      let release: () => void = () => undefined
      const next = { gate: new Promise<void>((resolve) => (release = resolve)), asked: false }
      held = next
      return { asked: () => next.asked, release: () => release() }
    },
  }
  const sections = ['1']
  let cards: { index: number; section: string; captureId: string | null }[] = []
  // Another screen puts a divider behind the card at this index, so the cards after it in that section count from 1.
  wire.divideElsewhere = (behind) => {
    const from = cards.find((card) => card.index === behind)!.section
    const div = `d${sections.length}`
    sections.splice(sections.indexOf(from) + 1, 0, div)
    cards = cards.map((card) => (card.section === from && card.index > behind ? { ...card, section: div } : card))
  }
  const answer = (route: Route, body: unknown, status = 200) =>
    route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) })
  const summary = (card: (typeof cards)[number]) => {
    const section = sections.indexOf(card.section) + 1
    const number = cards.filter((c) => c.section === card.section && c.index <= card.index).length
    const label = `Box 3, Section ${section}, Card ${number}`
    return {
      box: 3, index: card.index, key: `3/${card.index}`, label, section, card: number,
      new_box: false, created: true, photo: `/tmp/3-${card.index}.jpg`, capture_id: card.captureId, cid: null,
      place: { box_total: cards.length, located: true, label, section, section_name: null, slot: number },
    }
  }
  const boxRow = () => {
    let start = 1
    const detail = sections.map((div, at) => {
      const count = cards.filter((c) => c.section === div).length
      const span = { section: at + 1, start, end: at === sections.length - 1 ? null : start + count - 1, count, name: null, div }
      start += count
      return span
    })
    return {
      ...BOX, sections: detail.map((s) => s.start), sections_detail: detail, layout_token: 'tok1',
      cards: cards.length, on_hand: cards.length, fill: cards.length, next_index: cards.length + 1,
    }
  }
  await page.route(/\/boxes$/, (route) => answer(route, { boxes: [boxRow(), BOX4] }))
  await page.route(/\/boxes\/3\/sections(\?.*)?$/, (route) => {
    if (route.request().method() === 'DELETE') {
      // U takes out an empty divider, so no card changes section.
      sections.splice(sections.indexOf(new URL(route.request().url()).searchParams.get('div')!), 1)
      return answer(route, boxRow())
    }
    const { after } = route.request().postDataJSON() as { after?: string }
    sections.splice(after === undefined ? sections.length : sections.indexOf(after) + 1, 0, `d${sections.length}`)
    if (wire.loseNextS) {
      wire.loseNextS = false
      return route.abort('connectionreset')
    }
    return answer(route, boxRow())
  })
  await page.route(/\/capture$/, (route) => {
    const asked = route.request().postDataJSON() as { section?: string; capture_id?: string }
    const card = { index: cards.length + 1, section: asked.section ?? sections[sections.length - 1]!, captureId: asked.capture_id ?? null }
    cards.push(card)
    return answer(route, { ...summary(card), section_div: card.section }, 201)
  })
  await page.route(/\/capture\/sitting$/, async (route) => {
    if (wire.down) return answer(route, { error: { code: 'server_error', message: 'The server failed.' } }, 500)
    const body = {
      open: true,
      gap_minutes: 30,
      cards: cards.map((card) => ({
        ...summary(card), created: false, captured_at: new Date().toISOString(),
        set_hint: null, metadata_finish: null, game: 'pokemon', state: 'captured',
      })),
    }
    const kept = held
    held = null
    if (kept !== null) {
      kept.asked = true
      await kept.gate
    }
    return answer(route, body)
  })
  await page.route(/\/inventory\/3\/\d+\/remove$/, (route) => {
    const path = new URL(route.request().url()).pathname
    wire.removes.push(path)
    const index = Number(path.split('/')[3])
    const behind = cards.filter((c) => c.index > index).length
    cards = cards.filter((c) => c.index !== index).map((c) => (c.index > index ? { ...c, index: c.index - 1 } : c))
    return answer(route, {
      deleted: `3/${index}`, box: 3, index, photo_deleted: true, sidecar_deleted: true, review_deleted: false,
      parked_deleted: false, cache_deleted: true, shifted: behind, next_index: cards.length + 1, on_hand: cards.length,
    })
  })
  return wire
}

/** Three cards in section 1, S, three in section 2: newest first, rows 0-2 are section 2 and rows 3-5 section 1. */
async function shootTwoSections(page: Page): Promise<void> {
  await shoot(page, 3)
  await page.keyboard.press('s')
  await expect(page.locator('.capture-section-note')).toContainText('from card 1')
  for (const card of [1, 2, 3]) {
    await page.keyboard.press('c')
    await expect(rows(page).first()).toHaveAttribute('aria-label', new RegExp(`Section 2, Card ${card}$`))
  }
}

/** Presses the trash on row `at` and confirms it. */
async function removeRow(page: Page, at: number): Promise<void> {
  await drops(page).nth(at).click()
  await confirmDelete(page)
}

/** Each row, newest first, names this section and card, under the figure that goes with it. */
async function expectPlaces(page: Page, places: readonly (readonly [section: number, card: number])[]): Promise<void> {
  await expect(rows(page)).toHaveCount(places.length)
  for (const [at, [section, card]] of places.entries()) {
    await expect(rows(page).nth(at), `row ${at} names another place`).toHaveAttribute(
      'aria-label',
      new RegExp(`Section ${section}, Card ${card}$`),
    )
    await expect(rows(page).nth(at).locator('.capture-undo-pos'), `row ${at} draws another number`).toHaveText(`#${card}`)
  }
}

test('removing a card in one section keeps the numbers of a later section, on the strip and in the confirm', async ({ page }) => {
  await open(page)
  const wire = await twoSections(page)
  await shootTwoSections(page)

  await removeRow(page, 4) // section 1, card 2
  await expectPlaces(page, [[2, 3], [2, 2], [2, 1], [1, 2], [1, 1]])

  // Four cards slid down an index and one number changed, so the note claims no box-wide count.
  // Each text is read once, after it is drawn, so every wrong sentence is reported without a wait apiece.
  const note = page.locator('.capture-undo .capture-quiet').last()
  await expect(note).toContainText(/moved down/)
  const said = await note.innerText()
  expect.soft(said, 'the note does not say Deleted').toContain('Deleted.')
  expect.soft(said, 'the permanent act has a second name').not.toMatch(/removed\./i)
  expect.soft(said, 'the note does not limit the move to the section').toContain('in its section moved down one place')
  expect.soft(said, 'the note is silent on other sections').toContain('Other sections keep their card numbers')
  expect.soft(said, 'the note says four labels changed').not.toContain('4 cards')

  // The confirm for a card of the later section names it, and the press aims at the slot it slid to.
  await drops(page).nth(2).click()
  const confirm = page.getByRole('dialog')
  await expect(confirm).toContainText('Section 2, Card 1')
  const asked = await confirm.innerText()
  expect.soft(asked, 'the confirm does not limit the move to the section').toContain('in its section moves down one place')
  expect.soft(asked, 'the confirm is silent on other sections').toContain('Other sections keep their card numbers')
  expect.soft(asked, 'the confirm does not say the refusal covers the box').toContain('a later card of this box')
  await confirmDelete(page)
  await expect.poll(() => wire.removes).toEqual(['/inventory/3/2/remove', '/inventory/3/3/remove'])
})

test('when the read after a remove fails, no row is drawn with a number that is not its card\'s', async ({ page }) => {
  await open(page)
  const wire = await twoSections(page)
  await shootTwoSections(page)

  wire.down = true
  await removeRow(page, 4)
  await expect(rows(page)).toHaveCount(5)
  for (const [at, card] of [3, 2, 1, 2, 1].entries()) {
    // The box's name alone is fine. Another card's number is not.
    await expect(rows(page).nth(at), `row ${at} names another card`).not.toHaveAttribute(
      'aria-label',
      new RegExp(`Card (?!${card}\\b)\\d`),
    )
    await expect(rows(page).nth(at).locator('.capture-undo-pos'), `row ${at} draws another number`).not.toHaveText(
      new RegExp(`#(?!${card}\\b)\\d`),
    )
  }
})

test('a new section after a remove gives every row the place the store holds now', async ({ page }) => {
  await open(page)
  const wire = await twoSections(page)
  await shootTwoSections(page)

  wire.down = true
  await removeRow(page, 4)
  await expect(rows(page)).toHaveCount(5)
  wire.down = false
  await page.keyboard.press('[')
  await page.keyboard.press('s')
  await expectPlaces(page, [[3, 3], [3, 2], [3, 1], [1, 2], [1, 1]])

  // A card that lost a place to the remove now counts from another divider: the read's number wins.
  wire.divideElsewhere(1)
  await page.keyboard.press('u')
  await expectPlaces(page, [[3, 3], [3, 2], [3, 1], [2, 1], [1, 1]])
})

test('a label read that a remove started, answering after the strip was drawn again, changes no tile', async ({ page }) => {
  await open(page)
  const wire = await twoSections(page)
  await shootTwoSections(page)

  const early = wire.holdNextRead()
  await removeRow(page, 4)
  await expect.poll(early.asked).toBe(true)

  // Another screen moves a card, and a remove with no answer draws the strip from a fresh read.
  wire.divideElsewhere(1)
  await page.route(/\/inventory\/3\/\d+\/remove$/, (route) => route.abort('connectionreset'))
  await removeRow(page, 4)
  const now = [[3, 3], [3, 2], [3, 1], [2, 1], [1, 1]] as const
  await expectPlaces(page, now)

  const answered = page.waitForResponse(/\/capture\/sitting$/)
  early.release()
  await (await answered).finished()
  await afterPaint(page)
  await expectPlaces(page, now)
})

/** Row `at` draws no section and no card number but these. The box's name alone, or no place, is fine. */
async function expectNoOtherPlace(page: Page, at: number, section: number, card: number): Promise<void> {
  const row = rows(page).nth(at)
  await expect.soft(row, `row ${at} names another section`).not.toHaveAttribute('aria-label', new RegExp(`Section (?!${section}\\b)\\d`))
  await expect.soft(row, `row ${at} names another card`).not.toHaveAttribute('aria-label', new RegExp(`Card (?!${card}\\b)\\d`))
  await expect.soft(row.locator('.capture-undo-pos'), `row ${at} draws another number`).not.toHaveText(new RegExp(`#(?!${card}\\b)\\d`))
}

/** The words of the remove confirm for row `at`, which is then closed. */
async function confirmWords(page: Page, at: number): Promise<string> {
  await drops(page).nth(at).click()
  const confirm = page.getByRole('dialog')
  await expect(confirm.getByRole('heading', { name: DELETE_QUESTION })).toBeVisible()
  const said = await confirm.innerText()
  await page.keyboard.press('Escape')
  await expect(confirm).toHaveCount(0)
  return said
}

test('after an S whose answer is lost and a failed read, no tile and no confirm names a place the store does not hold', async ({
  page,
}) => {
  await open(page)
  const wire = await twoSections(page)
  await shootTwoSections(page)

  // S after section 1 is written, so the old section 2 is section 3 now.
  await page.keyboard.press('[')
  wire.down = true
  wire.loseNextS = true
  await page.keyboard.press('s')
  await expect(page.locator('.capture-section-note')).toContainText('did not confirm')
  await page.keyboard.press(']') // back to the last section
  await page.keyboard.press('c')
  await expect(rows(page)).toHaveCount(7)

  const older = await confirmWords(page, 2)
  expect.soft(older, 'the confirm names the section from before S').not.toMatch(/Section 2\b/i)

  await removeRow(page, 2) // an older card of the last section
  await expect(rows(page)).toHaveCount(6)
  const places = [[3, 3], [3, 2], [3, 1], [1, 3], [1, 2], [1, 1]] as const
  for (const [at, [section, card]] of places.entries()) await expectNoOtherPlace(page, at, section, card)
  const last = page.locator('.capture-last .capture-label')
  await expect.soft(last, 'Last capture names card 4, and the store holds card 3').not.toContainText('4')
  expect.soft(await confirmWords(page, 0), 'the confirm of the newest card names another place').not.toMatch(
    /Card 4\b|Section 2\b/i,
  )

  wire.down = false
  await page.getByRole('button', { name: 'Ask again' }).click()
  await expectPlaces(page, places)
  await expect(last, 'Last capture does not name the store\'s card').toContainText('3')
  expect(await confirmWords(page, 0), 'the confirm does not name the store\'s place').toMatch(/Section 3, Card 3\b/i)
})

/** Presses `key` and waits for the sitting read that follows it, whatever it answers. */
async function pressAndAwaitSitting(page: Page, key: string): Promise<void> {
  const read = page.waitForResponse(/\/capture\/sitting$/)
  await page.keyboard.press(key)
  await read
  await afterPaint(page)
}

/** Each row, newest first, draws this figure. */
async function expectFigures(page: Page, cards: readonly number[]): Promise<void> {
  await expect(rows(page)).toHaveCount(cards.length)
  await expect(rows(page).locator('.capture-undo-pos')).toHaveText(cards.map((card) => `#${card}`))
}

/** These rows, cards of the section behind the new divider, do not name `section`. */
async function expectNoSection(page: Page, behind: readonly number[], section: number): Promise<void> {
  for (const at of behind) {
    await expect(rows(page).nth(at), `row ${at} names section ${section}, where its card is not`).not.toHaveAttribute(
      'aria-label',
      new RegExp(`Section ${section}\\b`),
    )
  }
}

/** The three rows of section 1, in front of the divider, keep their whole place. */
async function expectFirstSection(page: Page, from: number): Promise<void> {
  for (const card of [3, 2, 1]) {
    await expect(rows(page).nth(from + 3 - card), 'a card in front of the divider lost its place').toHaveAttribute(
      'aria-label',
      new RegExp(`Section 1, Card ${card}$`),
    )
  }
}

test('after S in the middle with a failed read, a remove keeps the new card\'s number and names no old section', async ({ page }) => {
  await open(page)
  const wire = await twoSections(page)
  await shootTwoSections(page)

  wire.down = true
  await page.keyboard.press('[')
  await pressAndAwaitSitting(page, 's') // the new section 2: the old one is section 3 now
  await page.keyboard.press('c')
  await expect(rows(page).first()).toHaveAttribute('aria-label', /Section 2, Card 1$/)
  await expectFigures(page, [1, 3, 2, 1, 3, 2, 1])
  await expectFirstSection(page, 4)

  await drops(page).nth(2).click() // card 2 of the old section
  const confirm = page.getByRole('dialog')
  await expect(confirm).toContainText('Card 2')
  const asked = await confirm.innerText()
  await confirmDelete(page)
  await expect.poll(() => wire.removes).toEqual(['/inventory/3/5/remove'])

  // The new card keeps its number: it is not in the removed card's section.
  await expectFigures(page, [1, 2, 1, 3, 2, 1])
  expect.soft(asked, 'the confirm names the section the card was in before S').not.toMatch(/Section 2\b/)
  await expectNoSection(page, [1, 2], 2)
  await expect(rows(page).first(), 'the new card lost its place').toHaveAttribute('aria-label', /Section 2, Card 1$/)
  await expect(page.locator('.capture-last .capture-label .position-parts'), 'the Last capture panel shows no place').toHaveAttribute(
    'aria-label',
    /Section 2, Card 1$/,
  )
})

test('U after S in the middle with a failed read leaves no row naming the section the divider made', async ({ page }) => {
  await open(page)
  const wire = await twoSections(page)
  await shootTwoSections(page)

  await page.keyboard.press('[')
  await pressAndAwaitSitting(page, 's')
  await expect(rows(page).first()).toHaveAttribute('aria-label', /Section 3, Card 3$/)

  wire.down = true
  await pressAndAwaitSitting(page, 'u')
  await expectFigures(page, [3, 2, 1, 3, 2, 1])
  await expectNoSection(page, [0, 1, 2], 3)
  await expectFirstSection(page, 3)
})

test('removing the newest row costs nothing else — no shift, and the note says so', async ({
  page,
}) => {
  const wire = await open(page)
  await shoot(page, 2)

  await drops(page).nth(0).click()
  await confirmDelete(page)

  await expect(rows(page)).toHaveCount(1)
  expect(wire.removes).toEqual(['/inventory/3/2/remove'])
  await expect(page.locator('.capture-undo .capture-quiet').last()).toContainText(
    'nothing else moved',
  )
})

test('a blocked removal reaches the operator as a sentence naming what blocked it', async ({
  page,
}) => {
  const wire = await open(page, { blockRemoveOf: 3 })
  await shoot(page, 5)

  await drops(page).nth(2).click()
  const asked = page.waitForRequest(/\/inventory\/3\/3\/remove$/)
  await confirmDelete(page)
  await asked

  // NOTHING LEFT THE LIST. The refusal changed nothing, which is the whole point of a route
  // that checks before it writes a single file.
  await expect(rows(page)).toHaveCount(5)
  expect(wire.removes).toEqual(['/inventory/3/3/remove'])

  // THE DIALOG CLOSED, so the sentence is not trapped behind its own overlay.
  await expect(page.getByRole('heading', { name: DELETE_QUESTION })).toBeHidden()

  // AND THE SENTENCE NAMES WHAT BLOCKED IT — the server's own words, which is what "reaches
  // the operator" means on this screen (`describe()`, matched by every other refusal here).
  const refusal = page.locator('.capture-undo .capture-refused')
  await expect(refusal).toContainText('Card 6 is sold')
  // It was a removal, so the note says so and counts no undo, and it names that one act one way.
  await expect(refusal, 'the note does not say that nothing was deleted').toContainText(/delet/i)
  await expect(refusal, 'the permanent act has a second name').not.toContainText(/remov/i)
  await expect(page.locator('.capture-undo')).not.toContainText('Undid')
  await expect(page.locator('.capture-halt-code')).toHaveCount(0)

  // NO REGISTERED WORD FOR THE MECHANISM (D196): the sentence the operator reads never says
  // "capture id" or names the route, only what blocked it and why.
  await expect(refusal).not.toContainText('capture_id')
  await expect(refusal).not.toContainText('/inventory/')
})

/* ------------------------------------------------------------------------------------------
 * THE PAUSE/PLAY OVERLAY (owner, 2026-09-24, verbatim): "we shouldn't change any actions from
 * how it operates now, this pause button should literally be like if i switched it off motion
 * mode and play being switching it back onto motion mode." It calls the exact `switchTrigger`
 * the Trigger field's own track calls, through a button on the pane and through Space — no new
 * state, no new hold, no behaviour of its own. This is the file that captures for real
 * (capture-claims.spec.ts's own rule is the opposite), so it is the one that can prove the
 * manual key genuinely fires while paused and genuinely does not once resumed.
 * ------------------------------------------------------------------------------------------ */

/** Arms motion on the box `open()` already picked. D211 folds the Rig once a box is known;
 *  unfolded here defensively, the way the odometer test above does it. */
async function armMotion(page: Page): Promise<void> {
  const rigSummary = page.locator('.capture-rig-summary')
  if ((await rigSummary.getAttribute('aria-expanded')) === 'false') await rigSummary.click()
  await page.getByRole('button', { name: /Trigger/ }).click()
  await page.getByRole('button', { name: 'motion', exact: true }).click()
  await page.keyboard.press('Escape')
  await expect(page.locator('.capture-trigger')).toHaveAttribute('data-trigger', 'motion')
}

function pauseplay(page: Page) {
  return page.locator('.capture-pauseplay')
}

test('the pause button switches motion off, and the manual key fires while it is down', async ({
  page,
}) => {
  const wire = await open(page)
  await armMotion(page)
  await expect(pauseplay(page)).toHaveClass(/is-running/)

  await pauseplay(page).click()
  await expect(pauseplay(page)).toHaveClass(/is-paused/)
  await expect(pauseplay(page)).toHaveAccessibleName(/Resume motion/)
  // `switchTrigger('manual')` is the same call the track's own `key` cell makes — the machine
  // string is `manual:c`, not a name this button invented.
  await expect(page.locator('.capture-trigger')).toHaveAttribute('data-trigger', 'manual:c')

  // C is disarmed in motion mode and live in manual (map.py's own rule); firing it for real
  // is the proof that pausing switched the mode rather than only redrawing the button.
  await page.keyboard.press('c')
  await expect.poll(() => wire.captures).toBe(1)
})

test('the play button switches motion back on, and the manual key stops firing again', async ({
  page,
}) => {
  const wire = await open(page)
  await armMotion(page)
  await pauseplay(page).click()
  await expect(page.locator('.capture-trigger')).toHaveAttribute('data-trigger', 'manual:c')

  await pauseplay(page).click()
  await expect(pauseplay(page)).toHaveClass(/is-running/)
  await expect(pauseplay(page)).toHaveAccessibleName(/Pause motion/)
  await expect(page.locator('.capture-trigger')).toHaveAttribute('data-trigger', 'motion')

  await page.keyboard.press('c')
  // Asserted against something that DOES change on a real fire (the odometer's own count),
  // rather than a fixed pause after a negative — the wait this repo refuses elsewhere.
  await expect(page.locator('.capture-odo .bn-stat-value').first()).toHaveText('0')
  expect(wire.captures).toBe(0)
})

test('Space is the same toggle, and does nothing while typing', async ({ page }) => {
  await open(page)
  await armMotion(page)
  await page.keyboard.press(' ')
  await expect(page.locator('.capture-trigger')).toHaveAttribute('data-trigger', 'manual:c')
  await page.keyboard.press(' ')
  await expect(page.locator('.capture-trigger')).toHaveAttribute('data-trigger', 'motion')

  // Typing a space into the Box field's own entry must type a space, not toggle the trigger.
  await page.keyboard.press('b')
  const entry = page.locator('.capture-filter')
  await entry.fill('New')
  await entry.press(' ')
  await expect(entry).toHaveValue('New ')
  await expect(page.locator('.capture-trigger')).toHaveAttribute('data-trigger', 'motion')
  await page.keyboard.press('Escape')
})

test('pressing the pause button moves nothing else on the screen (D313)', async ({ page }) => {
  /* THE FLAKE'S REAL CAUSE, measured: the fixture's camera is one frame that never changes,
   * so armed motion reads it as a settled empty stand — motion.ts's own settle math runs
   * off `performance.now()`, on the video's real decode clock, not this test's. Given enough
   * REAL elapsed time, `noCardRun` crosses 3 and `.capture-stage-warn` renders above the
   * shutter — ON ITS OWN CLOCK, unrelated to this button — which shifts the shutter exactly
   * as this assertion reads it. The warning is gated on `triggerMode !== 'manual'`, so the
   * very act of pausing always hides it too, whether or not it had already appeared before
   * the click — a second, confounding way the shutter can move that has nothing to do with
   * the pause control's own layout. Freezing the clock only from the moment of the click
   * still lost this race once in 240: `armMotion` itself spends real frame time, so the
   * banner can already be up before there is any clock to freeze. D136's idiom (the fake
   * clock is installed and only ever moved on purpose) goes on BEFORE arming instead, so
   * `performance.now()` never advances at all and no settle can ever land — the only thing
   * left that can move the shutter for the rest of this test is the click itself. */
  await open(page)
  /* Frozen AFTER the page has mounted on real timers (freezing before navigation broke
   * something else — a smaller, unrelated shift — and is not needed: nothing before this
   * line reads the video). Frozen BEFORE `armMotion`, not just before the click: arming
   * itself spends real frame time opening the Rig and the Trigger field, which is enough
   * for the banner to already be up before there is any clock left to freeze. */
  await page.clock.install()
  /* NOT `Date.now()`: the install above spends real time, so the page's clock can already be
   * past the node clock and `pauseAt` refuses to go back ("Cannot fast-forward to the past",
   * 3 of 40 at 12 workers). One second ahead is always in the page's future. */
  await page.clock.pauseAt(Date.now() + 1000)
  await armMotion(page)
  /* The shutter's place is read on the page, not in the window. Opening the Trigger field can leave the page scrolled
   * (`OpenField` brings its list into view), and the click below may scroll it back to reach the pause button. That
   * scroll moves every box in the window and nothing on the page. */
  const place = () =>
    shutter(page).evaluate((el) => {
      const box = el.getBoundingClientRect()
      return { x: box.x + window.scrollX, y: box.y + window.scrollY, width: box.width, height: box.height }
    })
  const before = await place()
  await pauseplay(page).click()
  await expect(pauseplay(page), 'scope: the press paused motion').toHaveClass(/is-paused/)
  expect(await place(), 'the pause press moved the shutter').toEqual(before)
})

/* THE RACE ITSELF, WITH NO `await expect` BETWEEN THE CLICK AND THE KEY. The cases above
 * all put at least one polling `expect` between `pauseplay(page).click()` and the keyboard
 * press that follows it — `toHaveClass`, `toHaveAccessibleName`, `toHaveAttribute` — and each
 * of those polls for real time, which is exactly enough for a passive `useEffect` to flush
 * before the key ever reaches the page. That is why they passed even against a mutated
 * `useEffect` with a 50ms artificial delay on the re-arm: the poll ate the delay. These three
 * press the key on the very next line after the click, the way a fast human or a feeder
 * would, and prove the fix (`useLayoutEffect` on the three trigger-arming effects,
 * `CaptureScreen.tsx`) rather than the click's own render. `armMotion` already flips the
 * `captureTrigger` identity once at arm; the click flips it back, which is the transition
 * this file measured losing a press over. */
test('the manual key fires on the very next line after Resume — no wait in between', async ({
  page,
}) => {
  const wire = await open(page)
  await armMotion(page)
  await pauseplay(page).click() // motion -> manual: the capture key goes live right here
  await page.keyboard.press('c') // no awaited expect between the click and this press
  await expect.poll(() => wire.captures).toBe(1)
})

/* `U` and `S` are on `manualTrigger`s built with `useMemo(() => ..., [])` — a stable identity
 * across every render, so `switchTrigger` never changes what they are armed on and the
 * layout-effect fix above touches them only for consistency with the field-key listener's
 * own idiom, not because they shared the race. These two are the negative control: if they
 * DID share it, one of them would fail here exactly like the capture key did before the fix.
 * They pass under the ORIGINAL `useEffect` too — mutation-tested below, alongside the
 * capture-key case above. */
test('U fires on the very next line after Resume — no wait in between', async ({ page }) => {
  const wire = await open(page)
  await shoot(page, 1)
  await armMotion(page)
  await pauseplay(page).click()
  await page.keyboard.press('u')
  await expect.poll(() => wire.deletes.length).toBe(1)
})

test('S fires on the very next line after Resume — no wait in between', async ({ page }) => {
  await open(page)
  await armMotion(page)
  await pauseplay(page).click()
  await page.keyboard.press('s')
  // `openSection`'s own POST never touches `wire.sections` — that field is the UNDO route's
  // (`updateBox({ sections })`), a different call entirely. The receipt on screen is what a
  // fresh divider actually proves, the same reader `capture-claims.spec.ts` uses for it.
  await expect(page.locator('.capture-refused, .capture-note-ok').last()).toContainText(
    'Section',
  )
})

/* ------------------------------------------------------------------------------------------
 * UX-076 (owner, 2026-09-24): "do we have that data? if so name the reason." `halt.code`
 * already carried the server's own code; `CaptureScreen.tsx`'s `HALT_CODE_INFO` now maps
 * each one `POST /capture`'s call chain can answer with to its own headline, never the raw
 * code (D196) — that still shows only behind "What the server said". One case per code, plus
 * the fallback for a code this roster does not know.
 * ------------------------------------------------------------------------------------------ */

const HALT_CODES: readonly { code: string; headline: string }[] = [
  { code: 'server_busy', headline: 'the server is answering too many requests right now' },
  { code: 'origin_not_allowed', headline: 'this page is not the one the server trusts to write' },
  { code: 'store_busy', headline: 'the store is busy' },
  { code: 'store_unavailable', headline: 'the store could not be reached' },
  { code: 'inventory_conflict', headline: 'the store disagreed with what this screen expected' },
  { code: 'game_invalid', headline: 'capturing as a game the server does not know' },
  { code: 'game_unverified', headline: 'this game has no export to check its cards against' },
  { code: 'rarity_claim_invalid', headline: 'the Rarity claim no longer matches this game' },
  { code: 'variant_invalid', headline: 'the Finish claim no longer matches this game' },
  { code: 'box_required', headline: 'no box reached the server' },
  { code: 'box_invalid', headline: 'the box number did not reach the server whole' },
  { code: 'image_required', headline: 'no photograph reached the server' },
  { code: 'image_invalid', headline: 'the photograph did not reach the server intact' },
  { code: 'image_too_large', headline: 'the photograph was too large to send' },
  { code: 'image_not_jpeg', headline: 'the camera sent a frame the server will not store' },
  { code: 'server_error', headline: 'the server hit a problem' },
]

/** Overrides `open()`'s own always-succeeds `/capture` stub with one refusal, carrying the
 *  code a case names. Playwright takes the newest handler, so this shadows it without
 *  needing a second `open()` variant. */
async function refuseCapture(page: Page, code: string): Promise<void> {
  await page.route(/\/capture$/, (route) =>
    route.fulfill({
      status: 409,
      contentType: 'application/json',
      body: JSON.stringify({ error: { code, message: `refused: ${code}` } }),
    }),
  )
}

for (const { code, headline } of HALT_CODES) {
  test(`a ${code} halt reads its own headline, never the raw code`, async ({ page }) => {
    await open(page)
    await refuseCapture(page, code)
    await page.keyboard.press('c')

    const title = page.locator('.capture-halt-title')
    await expect(title).toContainText(headline)
    // D196: the code itself is never the headline — it is only behind the disclosure.
    await expect(title).not.toContainText(code)
    await expect(page.locator('.capture-halt-code')).toHaveText(code)
    // The photo is held, so Capture is blocked: the advice names the press that works.
    if (code === 'store_busy') await expect(page.locator('.capture-halt-main')).toContainText('Retry saving')
    // Retry saving takes a server stop down by itself, so the words ask for no Resume before it.
    if (['server_busy', 'store_busy', 'store_unavailable', 'server_error'].includes(code)) {
      const words = page.locator('.capture-halt-text')
      await expect.soft(words, 'the words do not name Retry saving as the press').toContainText(/then press Retry saving/i)
      await expect.soft(words, 'the words ask for Resume before Retry saving').not.toContainText(/then resume/i)
      await expectRetrySavingFirst(page.locator('.capture-halt'), page.getByRole('button', { name: /^Resume captures/ }))
    }
  })
}

/* A PHOTO THAT CANNOT BE SENT STOPS THE RUN WITH A LONE CLOSE, AND ITS NOTICE, IN A NARROW COLUMN. At 1280 the
 * stage column is narrow enough that a wrapping notice puts its mark on a line of its own. */
for (const size of [{ width: 1440, height: 900 }, { width: 1280, height: 900 }, { width: 820, height: 1180 }] as const) {
  test(`a cannot-send stop keeps its Close at the top right and its warn mark beside the title (${size.width})`, async ({ page }) => {
    await setViewport(page, size)
    await open(page)
    await refuseCapture(page, 'image_too_large')
    await page.keyboard.press('c')
    await expect(page.locator('.capture-halt').getByRole('button', { name: 'Close' }), 'scope: the stop holds its Close').toBeVisible()
    await expect(page.locator('.capture-unsaved'), 'scope: the photo is held').toContainText('was not saved')

    // Both boxes of a pair are read in one frame, so a scroll between two reads cannot move one of them.
    const at = await page.evaluate(() => {
      const box = (selector: string) => document.querySelector(selector)!.getBoundingClientRect().toJSON() as DOMRect
      return {
        words: box('.capture-halt-text'),
        close: box('.capture-halt-main button[aria-label="Close"]'),
        mark: box('.capture-unsaved .bn-notice > .bn-icon'),
        title: box('.capture-unsaved .bn-notice-title'),
      }
    })
    expect.soft(at.close.left, 'the Close does not stand to the right of the words').toBeGreaterThanOrEqual(at.words.right - 1)
    expect.soft(at.close.top, 'the Close stands below the top of the words').toBeLessThanOrEqual(at.words.top + 8)
    expect.soft(at.title.left, 'the warn mark is not to the left of its title').toBeGreaterThanOrEqual(at.mark.right - 1)
    expect.soft(at.mark.top, 'the warn mark sits on a line above its title').toBeGreaterThanOrEqual(at.title.top - 6)
  })
}

const UNKNOWN_CAUSES = [
  { what: 'an unmapped code', code: 'a_code_this_roster_does_not_know', refuse: (page: Page) => refuseCapture(page, 'a_code_this_roster_does_not_know') },
  {
    what: 'a save with no answer',
    code: 'unreachable',
    refuse: (page: Page) =>
      page.route(/\/capture$/, async (route) => {
        // The status read after the lost reply is dropped too: a server that answers it names the page's address.
        await page.route(/\/status$/, (probe) => probe.abort('connectionreset'), { times: 1 })
        await route.abort('connectionreset')
      }),
  },
] as const

for (const { what, code, refuse } of UNKNOWN_CAUSES) test(`${what} falls back to the honest, hedged sentence`, async ({ page }) => {
  await open(page)
  await refuse(page)
  await page.keyboard.press('c')

  await expect(page.locator('.capture-halt-title')).toHaveText(
    'Captures stopped — check whether that card was recorded.',
  )
  await expect(page.locator('.capture-halt-code')).toHaveText(code)
  // With no cause known and the photo held, Retry saving is the one press the words name.
  const words = page.locator('.capture-halt-text')
  await expect.soft(words, 'the words do not name Retry saving as the press').toContainText('Retry saving will not save it twice.')
  await expect.soft(words, 'the words ask for Resume before Retry saving').not.toContainText(/resume, then/i)
  await expectRetrySavingFirst(page.locator('.capture-halt'), page.getByRole('button', { name: /^Resume captures/ }))
  // A lost reply draws the shell's offline banner, which the next status read takes down.
  await page.evaluate(() => window.dispatchEvent(new Event('focus')))
  await expect(page.locator('.bn-banner')).toHaveCount(0)
})

/* F5, THE PR 2 INTEGRATION REVIEW: A DEGRADED PLACE CARRIES `box_total: 0`, AND THAT IS "NO
 * COUNT", NEVER "AN EMPTY BOX". The server answers a pooled card's place, and a place whose
 * position will not read, with `box_total: 0` beside `located: false` or a null label. The
 * capture used to write that 0 onto the box row, so the next card read "1" in a box holding 9.
 * The row keeps its last known count now. */
test('a capture whose place is unlabeled never writes a zero count onto the box', async ({ page }) => {
  const SOLD_BOX = { ...BOX, cards: 10, sold: 1, on_hand: 9, next_index: 11 }
  await open(page, { boxes: [SOLD_BOX, BOX4], nextIndex: { '3': 11 } })
  expect(await nextCardEverywhere(page)).toBe(10)

  await page.route(/\/capture$/, (route) =>
    route.fulfill({
      status: 201,
      contentType: 'application/json',
      body: JSON.stringify({
        box: 3,
        index: 11,
        key: '3/11',
        label: 'Box 3, Section 1, Card 11',
        section: 1,
        card: 11,
        new_box: false,
        created: true,
        photo: '/tmp/3-11.jpg',
        capture_id: null,
        place: { box_total: 0, label: null, located: true },
      }),
    }),
  )
  await shootInto(page, 3, 11, 1)
  expect(await nextCardEverywhere(page), 'the box row keeps its count, never "next card 1"').toBe(10)
})

/* THE 40PX THUMB FLOOR ON `.capture-undo-drop` (D117, the coordinator's review round,
 * 2026-09-25). `IconButton`'s own `size="sm"` face is 24px, and the kit's `::before` cannot
 * float this control's hit area past a coarse press on the NEXT card's row: at the old 12px
 * gap and a corner overhang, the extended reach landed on the neighbour's own `.capture-key`
 * — a coarse thumb aiming at "remove just this card" could fire the wrong card's undo
 * instead. The probe is the same one `phone.spec.ts` sweeps every screen with: the four
 * cardinal points at `FLOOR / 2 - 1` from centre must all resolve back to this control. */
test('the per-row remove control clears the 40px thumb floor on a phone (D117)', async ({
  page,
}) => {
  await setViewport(page, { width: 390, height: 844 })
  await open(page)
  await shoot(page, 2)

  const misses = await page.evaluate(() => {
    const FLOOR = 40
    const r = FLOOR / 2 - 1
    const el = document.querySelectorAll('.capture-undo-drop')[0] as HTMLElement
    // The document's scroll offset is not the test's to assume: it lands at 790 or 946 by how
    // tall the page settled, and at 946 the control sits under the sticky top bar, so every
    // probe resolves to the bar (or to null above the viewport). Centre it, instantly and in
    // the same synchronous turn as the probe, so no scroll can move it between measure and hit.
    el.scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'instant' })
    const box = el.getBoundingClientRect()
    const cx = box.left + box.width / 2
    const cy = box.top + box.height / 2
    const points: [string, number, number][] = [
      ['top', cx, cy - r],
      ['bottom', cx, cy + r],
      ['left', cx - r, cy],
      ['right', cx + r, cy],
    ]
    return points
      .filter(([, x, y]) => {
        const hit = document.elementFromPoint(x, y)
        return !(hit !== null && (hit === el || el.contains(hit)))
      })
      .map(([side]) => side)
  })
  expect(misses, 'a probe that does not resolve back to the drop control').toEqual([])
})

/* A KEY PRESSED UNDER A CAPTURE DIALOG NEVER ACTS ON THE SCREEN BEHIND IT: no photograph, no
   removed card, no new section, while the person is answering a question about something else. */
const CAPTURE_DIALOGS = [
  {
    name: 'Delete',
    open: async (page: Page) => {
      await drops(page).nth(1).click()
      await expect(page.getByRole('heading', { name: DELETE_QUESTION })).toBeVisible()
    },
    heading: DELETE_QUESTION,
  },
  {
    name: 'Clear',
    open: async (page: Page) => {
      await page.getByRole('button', { name: /^Clear( Setup)?$/ }).click()
      await expect(page.getByRole('alertdialog')).toBeVisible()
    },
    heading: 'Clear the setup?',
  },
] as const

const CAPTURE_KEYS = [
  { key: 'c', harm: 'took a photograph', count: (wire: Wire) => wire.captures },
  { key: 'u', harm: 'removed a card', count: (wire: Wire) => wire.deletes.length },
] as const

for (const dialog of CAPTURE_DIALOGS) {
  for (const { key, harm, count } of CAPTURE_KEYS) {
    test(`with the ${dialog.name} dialog open, ${key.toUpperCase()} does nothing behind it`, async ({ page }) => {
      const wire = await open(page)
      await shoot(page, 3)
      const before = count(wire)
      await dialog.open(page)

      await page.keyboard.press(key)
      await afterPaint(page)
      await page.keyboard.press('Escape')
      await expect(page.getByRole('heading', { name: dialog.heading })).toBeHidden()
      await expect(shutter(page)).toBeEnabled()
      expect(count(wire), `${key} ${harm} behind the ${dialog.name} dialog`).toBe(before)
    })
  }

  test(`control: once the ${dialog.name} dialog closes, C and U act again`, async ({ page }) => {
    const wire = await open(page)
    await shoot(page, 3)
    await dialog.open(page)
    await page.keyboard.press('Escape')
    await expect(page.getByRole('heading', { name: dialog.heading })).toBeHidden()

    await page.keyboard.press('c')
    await expect(rows(page).first()).toHaveAttribute('aria-label', /Card 4$/)
    await page.keyboard.press('u')
    await expect.poll(() => wire.deletes.length).toBe(1)
    await expect(rows(page)).toHaveCount(3)
  })
}

/* "Clear the setup?" confirms on Enter. Tab reaches a standing message's Dismiss, and Enter there is that press's own. */
test('with the Clear dialog open, Enter on the Dismiss of a standing message dismisses it and confirms nothing', async ({ page }) => {
  await open(page)
  await shoot(page, 1)
  /* The screen's own Clear. The dialog's confirm has the same name. */
  const clear = page.locator('.capture-clear > button')
  const dialog = page.getByRole('alertdialog')
  await clear.click()
  await expect(dialog).toBeVisible()
  await raiseRefusal(page)

  const dismiss = page.locator('.bn-toasts .bn-toast-refusal .bn-toast-close')
  const onDismiss = () => dismiss.evaluate((el) => el === document.activeElement)
  for (let press = 0; press < 8 && !(await onDismiss()); press += 1) await page.keyboard.press('Tab')
  await expect(dismiss, 'Tab never reaches the Dismiss of the message').toBeFocused()
  await page.keyboard.press('Enter')
  await afterPaint(page)
  await expect.soft(dialog, 'Enter on the message’s Dismiss confirmed the Clear behind it').toBeVisible()
  await expect.soft(clear, 'Enter on the message’s Dismiss cleared the setup').toBeEnabled()
  await expect(page.locator('.bn-toasts .bn-toast-refusal:not([data-leaving])'), 'Enter on the Dismiss left the message standing').toHaveCount(0)

  /* Control: Enter inside the dialog still confirms. */
  const inDialog = () => dialog.evaluate((el) => el.contains(document.activeElement))
  for (let press = 0; press < 8 && !(await inDialog()); press += 1) await page.keyboard.press('Tab')
  await page.keyboard.press('Enter')
  await expect(dialog, 'Enter inside the dialog no longer confirms').toBeHidden()
  await expect(clear, 'the confirmed Clear left the setup chosen').toBeDisabled()
})

test('Space on the Remove dialog’s Cancel presses Cancel, and leaves motion alone', async ({ page }) => {
  await open(page)
  await shoot(page, 2)
  const rigSummary = page.locator('.capture-rig-summary')
  if ((await rigSummary.getAttribute('aria-expanded')) === 'false') await rigSummary.click()
  const trigger = page.locator('.capture-trigger')
  await expect(trigger).toHaveAttribute('data-trigger', 'manual:c')
  await drops(page).nth(1).click()
  const cancel = page.getByRole('button', { name: 'Cancel', exact: true })
  await cancel.focus()
  await expect(cancel).toBeFocused()

  await page.keyboard.press(' ')
  await afterPaint(page)
  await expect(trigger, 'Space switched the trigger behind the dialog').toHaveAttribute('data-trigger', 'manual:c')
  await expect(page.getByRole('heading', { name: DELETE_QUESTION }), 'Space did not press Cancel').toBeHidden()

  /* Control: with no dialog, Space is still the motion key. */
  await page.locator('h1').first().click()
  await page.keyboard.press(' ')
  await expect(trigger).toHaveAttribute('data-trigger', 'motion')
})

/* LEAVING WITH A PHOTO THE STORE DOES NOT HAVE ASKS FIRST. The held frame lives only in this page. */
const unloadAsks = (page: Page) =>
  page.evaluate(() => {
    const event = new Event('beforeunload', { cancelable: true })
    window.dispatchEvent(event)
    return event.defaultPrevented
  })

test('with a photo held unsaved, leaving the screen or the page asks first', async ({ page }) => {
  await open(page)
  await refuseCapture(page, 'server_error')
  await page.keyboard.press('c')
  await expect(page.locator('.capture-unsaved')).toBeVisible()
  expect(await unloadAsks(page), 'a reload would drop the held photo with no question').toBe(true)
  const asked: string[] = []
  page.on('dialog', (dialog) => {
    asked.push(dialog.type())
    void dialog.dismiss()
  })
  await page.evaluate(() => {
    window.location.hash = '#/inventory'
  })
  await expect.poll(() => asked, { message: 'another screen opened with no question' }).toEqual(['confirm'])
  await expect(page.locator('.capture-unsaved')).toBeVisible()
})

test('with a photo still saving, a reload asks first, and once it has saved it does not', async ({ page }) => {
  await open(page)
  let release: () => void = () => undefined
  const gate = new Promise<void>((resolve) => (release = resolve))
  await page.route(/\/capture$/, async (route) => {
    await gate
    return route.fallback()
  })
  expect(await unloadAsks(page)).toBe(false)
  const sent = page.waitForRequest((r) => r.method() === 'POST' && /\/capture$/.test(r.url()))
  await page.keyboard.press('c')
  await sent
  await expect.poll(() => unloadAsks(page), { message: 'a reload would drop the photo being saved' }).toBe(true)
  release()
  await expect(rows(page)).toHaveCount(1)
  await expect.poll(() => unloadAsks(page)).toBe(false)
})

for (const save of ['lands', 'fails'] as const) test(`C pressed while a photo is still saving says why it took none, and the save ${save}`, async ({ page }) => {
  const wire = await open(page)
  let release: () => void = () => undefined
  const gate = new Promise<void>((resolve) => (release = resolve))
  await page.route(/\/capture$/, async (route) => {
    await gate
    return save === 'lands' ? route.fallback() : route.fulfill(serverFailed)
  })
  const sent = page.waitForRequest((r) => r.method() === 'POST' && /\/capture$/.test(r.url()))
  await page.keyboard.press('c')
  await sent
  const words = /still saving|not (taken|photographed|captured)|no photo/i
  const before = await linesSaying(page, words)
  await page.keyboard.press('c')
  await expect.poll(() => linesSaying(page, words), { message: 'the second press was swallowed in silence' }).toBeGreaterThan(before)
  release()
  if (save === 'fails') {
    await expect(page.locator('.capture-unsaved')).toBeVisible()
    await expect(page.getByText(/the last one was still saving/), 'a held photo blocks Capture, and the line says to press it').toHaveCount(0)
    return
  }
  await expect(rows(page)).toHaveCount(1)
  expect(wire.captures).toBe(1)
})

/* An undo holds the camera too, and the card at the lens is not photographed. A remove keeps its dialog over the screen. */
test('C pressed while the undo of a card is still saving says why it took no photo', async ({ page }) => {
  const wire = await open(page)
  await shoot(page, 2)
  let release: () => void = () => undefined
  const gate = new Promise<void>((resolve) => (release = resolve))
  await page.route(/\/inventory\/\d+\/\d+(\?.*)?$/, async (route) => {
    if (route.request().method() === 'DELETE') await gate
    return route.fallback()
  })
  const sent = page.waitForRequest((r) => r.method() === 'DELETE' && /\/inventory\/3\/\d+/.test(r.url()))
  await page.keyboard.press('u')
  await sent
  const line = page.getByText('No photo taken: the last change was still saving. Press Capture again.', { exact: true })
  await page.keyboard.press('c')
  await expect(line, 'the press was swallowed in silence').toBeVisible()
  release()
  await expect(rows(page)).toHaveCount(1)
  expect(wire.captures, 'the press took a photo once the change was saved').toBe(2)
  await expect(shutter(page)).toBeEnabled()
  await page.keyboard.press('c')
  await expect(rows(page)).toHaveCount(2)
  await expect(line, 'the line outlives the next photo').toHaveCount(0)
})

const READ_FAILED = /could ?n[o\u2019']t (be )?(read|load)|not (be )?(read|loaded)|(read|load)[a-z]* failed|did ?n[o\u2019']t (answer|load)/i
const ASK_AGAIN = /ask again|try again|read again|retry/i
const serverFailed = { status: 500, contentType: 'application/json', body: JSON.stringify({ error: { code: 'server_error', message: 'The server failed.' } }) }

test('a newest card that cannot be read says so, and asking again brings its undo back', async ({ page }) => {
  let fail = true
  await page.route(/\/inventory\/3$/, (route) =>
    fail
      ? route.fulfill(serverFailed)
      : route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ version: 2, cards: { '3/7': { box: 3, index: 7, cid: '37'.repeat(32), capture_id: null, state: 'captured' } }, listings: {} }),
        }),
  )
  await open(page, { nextIndex: { '3': 8 } })
  await expect.poll(() => linesSaying(page, READ_FAILED), { message: 'the undo row is gone with no word' }).toBeGreaterThan(0)
  fail = false
  await page.getByRole('button', { name: ASK_AGAIN }).click()
  await expect(rows(page)).toHaveCount(1)
})

const sittingRow = (index: number, box = 3) => ({
  box, index, key: `${box}/${index}`, label: `Box ${box}, Section 1, Card ${index}`, section: 1, card: index,
  new_box: index === 1, created: true, photo: `/tmp/${box}-${index}.jpg`, capture_id: null, place: { box_total: index },
  captured_at: '2026-09-25T12:00:00+00:00', set_hint: null, metadata_finish: null, game: 'pokemon', state: 'captured',
})
const sittingOf = (cards: number) => ({
  status: 200,
  contentType: 'application/json',
  body: JSON.stringify({ open: true, gap_minutes: 30, cards: Array.from({ length: cards }, (_, i) => sittingRow(i + 1)) }),
})

test('at 820, a sitting over eleven named boxes shows every name whole and nothing scrolls sideways', async ({ page }) => {
  const names = [
    'S key', 'Violet uncommons', 'Paldea rares', 'Obsidian holos', 'Temporal reverses', 'Surging commons',
    'Twilight rares', 'Shrouded holos', 'Stellar uncommons', 'Prismatic singles', 'Journey trainers',
  ]
  const boxes = names.map((name, at) => ({ ...BOX, box: at + 3, bid: at + 13, name }))
  await page.route(/\/capture\/sitting$/, (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ open: true, gap_minutes: 30, cards: boxes.map((each) => sittingRow(1, each.box)) }),
    }),
  )
  await setViewport(page, { width: 820, height: 1180 })
  await open(page, { boxes })
  const drawers = page.locator('.capture-odo-drawer')
  await expect(drawers).toHaveCount(names.length)
  await expect(drawers.locator('[data-typed]')).toHaveText(names)
  const cut = await drawers.evaluateAll((all) =>
    all
      .filter((el) => {
        const box = el.getBoundingClientRect()
        return box.left < 0 || box.right > document.documentElement.clientWidth
      })
      .map((el) => el.textContent),
  )
  expect.soft(cut, 'these boxes run off the screen').toEqual([])
  const sideways = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
  expect(sideways, 'the page scrolls sideways').toBeLessThanOrEqual(1)
})

test('a sitting that cannot be read says so, and asking again brings the recent cards', async ({ page }) => {
  let fail = true
  await page.route(/\/capture\/sitting$/, (route) => route.fulfill(fail ? serverFailed : sittingOf(2)))
  await open(page)
  await expect.poll(() => linesSaying(page, READ_FAILED), { message: 'the strip is empty with no word' }).toBeGreaterThan(0)
  fail = false
  await page.getByRole('button', { name: ASK_AGAIN }).click()
  await expect(rows(page)).toHaveCount(2)
})

for (const [stop, sentence] of [
  ['a lost camera', 'Nothing is recorded yet.'],
  ['a refused save', 'Nothing has been recorded in this session.'],
] as const) {
  test(`${stop} says nothing is recorded only once the sitting is read`, async ({ page }) => {
    let fail = true
    await page.route(/\/capture\/sitting$/, (route) => route.fulfill(fail ? serverFailed : sittingOf(0)))
    await open(page)
    await expect.poll(() => linesSaying(page, READ_FAILED)).toBeGreaterThan(0)
    // Only motion mode stops the run for a lost camera.
    if (stop === 'a lost camera') await armMotion(page)
    if (stop === 'a lost camera')
      await page.evaluate(async () => {
        const stream = await navigator.mediaDevices.getUserMedia({ video: true })
        stream.getVideoTracks()[0]!.dispatchEvent(new Event('ended'))
      })
    else {
      await page.route(/\/capture$/, (route) => route.fulfill(serverFailed))
      await page.keyboard.press('c')
    }
    const halt = page.locator('.capture-halt')
    await expect(halt).toBeVisible()
    await expect(halt, 'a strip that was never read is called empty').not.toContainText(sentence)
    fail = false
    await page.getByRole('button', { name: ASK_AGAIN }).filter({ hasNotText: /saving/i }).click()
    await expect(halt).toContainText(sentence)
  })
}

test('a last capture whose stored photo cannot be read says there is no photo', async ({ page }) => {
  await open(page)
  await page.route(/\/photo\//, (route) => route.fulfill({ status: 404, body: '' }))
  await shoot(page, 1)
  const panel = page.locator('.capture-last')
  await expect(panel, 'the panel holds a broken image').toContainText(/no photo/i)
  await expect(panel.locator('img')).toHaveCount(0)
})

test('a tile woken while a removal is out has its remove button disabled', async ({ page }) => {
  await page.route(/\/capture\/sitting$/, (route) => route.fulfill(sittingOf(40)))
  await open(page)
  await expect(rows(page)).toHaveCount(40)
  let release: () => void = () => undefined
  const gate = new Promise<void>((resolve) => (release = resolve))
  await page.route(/\/inventory\/3\/\d+\/remove$/, async (route) => {
    await gate
    return route.fallback()
  })
  await drops(page).first().click()
  const sent = page.waitForRequest((r) => /\/remove$/.test(r.url()))
  await confirmDelete(page)
  await sent
  await expect(rows(page).first()).toBeDisabled()
  // The oldest tile is far from the view: it has no remove button yet.
  const tail = page.locator('.capture-undo-list > li:has(.capture-undo-row)').last()
  await expect(tail.locator('.capture-undo-drop'), 'the oldest tile is awake already, so this proves nothing').toHaveCount(0)
  await tail.evaluate((el) => el.scrollIntoView({ block: 'nearest' }))
  await expect(tail.locator('.capture-undo-drop'), 'the far tile did not wake').toHaveCount(1)
  await expect(tail.locator('.capture-undo-drop'), 'a remove button is live during a write').toBeDisabled()
  release()
})
