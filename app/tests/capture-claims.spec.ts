// Protects: Every claim control on the Capture screen (box, game, set hint, finish, rarity) works in a real browser.
// Governs: D3, D10, D27, D65, D313, D142, D145, D218
import { expect, test } from '@playwright/test'
import { raiseReceipt, raiseRefusal, sealEveryTest, settleAnimations, stubSignIn, signInThenTriedAgain, SIGN_IN_PRESS } from './shell'
import type { Page } from '@playwright/test'
import type { GameRegistry } from '../src/types'
import { phoneOff, setViewport } from './phoneSwitch'
import { afterPaint } from './motionSettled'
import { connectCanvasCamera, installCanvasCamera } from './canvasCamera'

/* THE CAPTURE SCREEN'S CLAIM CONTROLS, IN A BROWSER — the screen the owner spends the most
 * hours in, and the one whose controls nothing ran until this file existed.
 *
 * `motion-live.spec.ts` is the other spec on this screen and it is about the trigger: it
 * takes the screen as it comes and never touches a field. So when D3 rung 1's finish claim
 * became a SET on 2026-08-23 and the Finish track went from single-select to multi-select,
 * `tsc`, `eslint` and every Playwright spec in the tree stayed green over a control that
 * had never been pressed by anything but a human. That is the same shape as the failure
 * `docs/GATES.md` records for 7b — four green checks and three screens nobody could open —
 * and this file is the check for this control.
 *
 * NO CAPTURE IS EVER TAKEN. `GET /games` is intercepted so the vocabulary is fixed rather
 * than whatever `pipeline/games.py` authors today, and the shutter is never pressed — the
 * same rule `motion-live.spec.ts` states for the same reason: a capture would POST into a
 * real store. Every assertion here is about what the control HOLDS, which is what decides
 * what the wire would carry.
 *
 * "ONLY READS ARE STUBBED, AND NO BOX IS EVER SELECTED" WAS THE RULE AND HALF OF IT MOVED on
 * 2026-08-29, when the divider act arrived: `S` writes to a BOX, so its cases have to have
 * one selected and have to stub `POST /boxes/<box>/sections`. The property that mattered is
 * kept and is stated as itself — nothing here reaches a store — and `/capture` is stubbed to
 * FAIL in those cases, so a stray press says so instead of writing a card. The spec that
 * genuinely captures is `capture-undo.spec.ts`, which is a separate file for exactly this
 * reason.
 *
 * IT IS NOT A HARNESS TEST AND MUST NOT BECOME ONE. `docs/GATES.md`'s contract is seven
 * Python tests at the Stop hook; this starts a browser, which `make design-check` runs.
 */

/** Pokemon's three finishes and a rarity matrix that narrows: `Common` stocks `normal`
 *  alone, so claiming it excludes the other two. Verbatim from the registry's shape, cut to
 *  what these cases read — a fixture that invented a fourth finish would be testing itself. */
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

/** Pokemon's THIRTEEN rarities, verbatim from `pipeline/games.py` — stack order and matrix
 *  both. The three-rarity fixture above cannot see the case these last cases are about: the
 *  option alphabet only runs past the digits when a vocabulary does, and Pokemon's is the
 *  longest one any game authors. Copied rather than trimmed for the header's reason — a
 *  fixture that invented a rarity would be testing itself. */
const THIRTEEN = {
  default: 'pokemon',
  games: [
    {
      ...GAMES.games[0],
      rarities: [
        'Common',
        'Uncommon',
        'Rare',
        'Holo Rare',
        'Double Rare',
        'Radiant Rare',
        'ACE SPEC Rare',
        'Illustration Rare',
        'Ultra Rare',
        'Special Illustration Rare',
        'Hyper Rare',
        'Secret Rare',
        'Rainbow Rare',
      ],
      finish_by_rarity: {
        Common: ['normal', 'holo', 'reverse_holo'],
        Uncommon: ['normal', 'holo', 'reverse_holo'],
        Rare: ['normal', 'holo', 'reverse_holo'],
        'Holo Rare': ['holo', 'reverse_holo'],
        'Double Rare': ['holo'],
        'Radiant Rare': ['holo'],
        'ACE SPEC Rare': ['holo'],
        'Illustration Rare': ['holo'],
        'Ultra Rare': ['holo'],
        'Special Illustration Rare': ['holo'],
        'Hyper Rare': ['holo'],
        'Secret Rare': ['holo'],
        'Rainbow Rare': ['holo'],
      },
    },
  ],
}

/** The settings the capture screen now remembers on the DEVICE (D142), as `deviceMemory.ts`
 *  stores them — seven since `bid` joined them (D145). Partial, because a case seeds the one
 *  field it is about and the reader fills the rest from `NO_CAPTURE_SETUP`. */
type SeedSetup = {
  box?: number | null
  /** WHICH DRAWER that box number was, at the moment it was picked. Seeded apart from `box` on
   *  purpose: the cases worth having are the ones where the two disagree, and a browser that
   *  predates the field carries a box and no id at all — which is what seeding `box` alone
   *  reproduces exactly. */
  bid?: number | null
  game?: string | null
  setHint?: string
  finish?: readonly string[]
  rarityClaim?: readonly string[]
  product?: string | null
}

/** What `banchi.capture.setup` holds right now, parsed. `null` where the key is absent —
 *  which is what a clear leaves and what a browser that has never been here has. */
async function storedSetup(page: Page): Promise<Record<string, unknown> | null> {
  return page.evaluate(() => {
    /* eslint-disable-next-line no-restricted-syntax -- READING THE VERY KEY UNDER TEST.
       `banchi.capture.setup` lives in `app/src/deviceMemory.ts` where the argument for it is
       (D142); a spec that asserts what the screen stored has to open the
       store. `inventory.spec.ts` carries the same disable over `banchi.box-recency` for the
       same reason, and the rule's own message asks for exactly this rather than a file
       exemption — a waiver over everything this file will ever store. */
    const raw = window.localStorage.getItem('banchi.capture.setup')
    return raw === null ? null : (JSON.parse(raw) as Record<string, unknown>)
  })
}

async function open(
  page: Page,
  setup?: SeedSetup,
  games: unknown = GAMES,
  boxes: unknown = { boxes: [] },
  /** THE KEY PROBE, WHICH ONE STATE OF THIS SCREEN CANNOT ANSWER. See the probe itself below
   *  for why it exists. It presses `F`, and `F` reaches the key handler only while focus is
   *  NOT in a text field — `isEditableTarget` swallows letters typed into one, correctly and
   *  deliberately, or naming a set would photograph five cards.
   *
   *  D142's restored-box check opens the Box field with focus in its entry, which is exactly
   *  that state, so the probe presses `F` into a search box forever and times out. The two
   *  cases about that check press no keys at all, so the probe is buying them nothing: it is
   *  insurance for a case whose first act is a letter. `probe: false` is for those, and for
   *  nothing else — a case that presses a key and skips this is reintroducing the lost-press
   *  flake the probe was measured against. */
  opts: { probe?: boolean } = {},
): Promise<void> {
  await page.route(/\/games$/, async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(games),
    })
  })
  /* THE TWO READS THE CAPTURE SCREEN MAKES ON MOUNT BESIDE THE REGISTRY, WHICH THIS HELPER
     NEVER STUBBED. `CaptureScreen.tsx`'s box-field effect fires on mount rather than when the
     field opens — its guard is `openField !== null && openField !== 'box'` and `openField`
     starts null — so `GET /boxes` went to the capture port from every case using this helper,
     nineteen of them. `openWithBox` below stubs it and the cases that used that helper were
     the only ones covered. `GET /tcg/sets` is deliberately NOT stubbed here beside
     it: `routeSets` is called by its cases BEFORE this helper, and Playwright takes the newest
     handler — so a stub here would shadow every one of their fixtures rather than back them up.

     EMPTY IS THE ANSWER THIS ONE WANTS. These cases are about the claim tracks and the keys
     that reach them; a box is what `openWithBox` is for.

     THE `/status` STUB THAT SAT HERE IS GONE, and it is `sealEveryTest`'s now. It answered
     `{cards: 0, next_index: {}}` — two of the eight keys `ServerStatus` carries — which is the
     shape `nav.spec.ts` records taking the whole shell down when `Sidebar` reads
     `status.cards` off a short payload. It survived here only because this screen renders no
     sidebar. */
  await page.route(/\/boxes(\?.*)?$/, async (route) => {
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(boxes) })
  })

  /* Seeded BEFORE the app script runs, because `storedCaptureSetup` is the `useState`
     initialiser — it reads once, on the first render, and a value written afterwards would
     never be seen.

     `localStorage` SINCE 2026-09-11 (D142). These six were seven
     `sessionStorage` keys under D27; the owner overruled the session scope for the SETTINGS,
     and `banchi.session.captureId` is the one key left on the old clock. Seeding a whole
     document rather than a key per field is what the app now writes, so a case that seeds one
     field is seeding the same shape the screen reads. */
  if (setup !== undefined) {
    await page.addInitScript((seed: SeedSetup) => {
      /* eslint-disable-next-line no-restricted-syntax -- SEEDING THE VERY KEY UNDER TEST; see
         `storedSetup` above for the argument. */
      window.localStorage.setItem(
        'banchi.capture.setup',
        JSON.stringify({
          box: null,
          bid: null,
          game: null,
          setHint: '',
          finish: [],
          rarityClaim: [],
          product: null,
          ...seed,
        }),
      )
    }, setup)
  }

  await page.goto('/#/capture')
  await expect(finishRow(page)).toBeVisible()

  /* AND THE SCREEN IS PROVABLY LISTENING BEFORE THIS RETURNS. Every case below presses a
     letter the moment this helper hands back, and a visible row is not the same fact as a
     subscribed handler: `CaptureScreen.tsx`'s key listener is registered in an effect whose
     dependencies include `gameEntry`, React runs passive effects AFTER paint, and Playwright
     sees the paint. A press dispatched inside that window reaches a document with nobody
     listening and is gone — there is no queue for it to sit in. Measured on this tree: 1
     whole-file run in 4 lost the very first press of the first case to start, always in
     `openFinish`, and it read as the Finish track never existing.

     SO IT PRESSES UNTIL ONE LANDS, and the retry is over the TEST's timing rather than the
     screen's behaviour. `F` opens the Finish field, `Escape` puts the screen back exactly as
     it was, and no case reaches its own first press without a listener behind it. It weakens
     nothing: `F` still has to open that field for this to return at all, and the case that is
     ABOUT the field letters presses once and asserts once, with no retry of its own. */
  if (opts.probe === false) return
  await expect(async () => {
    await page.keyboard.press('f')
    await expect(finishCells(page).first()).toBeVisible({ timeout: 1_000 })
  }).toPass({ timeout: 15_000 })
  await page.keyboard.press('Escape')
  await expect(finishCells(page)).toHaveCount(0)
}

/** The Finish row, open or collapsed. `capture-trackline` is the open track's wrapper, so
 *  this matches the row by its label either way. */
function finishRow(page: Page) {
  return page.locator('.capture-row, .capture-open').filter({ hasText: /Finish/ }).first()
}

function finishCells(page: Page) {
  return page.locator('.capture-track[aria-label="Finish"] .capture-cell')
}

/* THE CELLS ARE NAMED BY THEIR LABEL NOW, AND THE ENUM IS ASSERTED ONE LAYER DOWN.
 * `CaptureScreen.tsx:finishLabel` draws `reverse_holo` as `Reverse holo`, and the owner
 * ruled for the label (2026-09-03) — the raw member is no longer text on the cell and is
 * not on its accessible name either, so a text selector for `reverse_holo` can only be a
 * selector for a string the product deliberately stopped drawing.
 *
 * WHAT THAT WOULD COST IF IT WERE ALL THAT MOVED: the label is a rendering and the MEMBER is
 * what the wire carries, so pointing a click at a label and asserting nothing else would
 * leave `Reverse holo` free to store `holo`. It is not all that moved, and the join is
 * asserted in BOTH directions rather than assumed — the cases that claim a member read
 * `banchi.session.finish` back and name it, and the legacy-session case seeds the MEMBER
 * and asserts the labelled cell it presses. */
const FINISH = {
  normal: /^Normal$/,
  holo: /^Holo$/,
  reverse_holo: /^Reverse holo$/,
} as const

function finishCell(page: Page, member: keyof typeof FINISH) {
  return finishCells(page).filter({ hasText: FINISH[member] })
}

async function openFinish(page: Page): Promise<void> {
  await page.keyboard.press('f')
  await expect(finishCells(page).first()).toBeVisible()
}

/* NOTHING HERE MAY REACH THE CAPTURE SERVER — `app/tests/shell.ts` carries the argument. This
   file already stubbed the shell's own `/status` by hand; the shared call replaces it so there
   is one spelling of the rule, and adds what a hand-written stub could not: a catch-all that
   REFUSES and names anything else that gets out. The call has to sit above the file's first
   `test.beforeEach`, which is what `make docs-audit`'s `spec seal` row checks. */
sealEveryTest()

test('the finish claim is a SET: two cells read as pressed at once', async ({ page }) => {
  await open(page)
  await openFinish(page)

  /* THE STATE THE PRODUCT HAD NO WAY TO EXPRESS BEFORE. D3: a stack that genuinely holds two
     finishes could either name one and be wrong about half the cards, or claim nothing and
     throw away the half of the truth the operator did know. Both are worse than saying what
     is true, and a single-select track is what made them the only options. */
  await finishCell(page, 'normal').click()
  await finishCell(page, 'reverse_holo').click()

  await expect(finishCell(page, 'normal')).toHaveAttribute(
    'aria-pressed',
    'true',
  )
  await expect(finishCell(page, 'reverse_holo')).toHaveAttribute(
    'aria-pressed',
    'true',
  )
  /* And an unclaimed member is not pressed — a multi-select, not a track that latches on. */
  await expect(finishCell(page, 'holo')).toHaveAttribute(
    'aria-pressed',
    'false',
  )
})

test('the claim is stored in the game’s enum order, never the order it was tapped', async ({
  page,
}) => {
  await open(page)
  await openFinish(page)

  /* Tapped backwards through the enum on purpose. `pipeline/variant.py:_check_claim`,
     `identify/sidecar.py:_check_variant` and the capture route all canonicalise to the
     game's own order so that two identical claims are ONE value; the screen doing it too is
     what makes the value the wire carries already canonical, so a restated correction diffs
     as no change instead of churning a sidecar and a history line. */
  await finishCell(page, 'reverse_holo').click()
  await finishCell(page, 'normal').click()

  expect((await storedSetup(page))?.finish).toEqual(['normal', 'reverse_holo'])
})

test('re-tapping the last claimed cell clears the claim, and stores nothing', async ({
  page,
}) => {
  await open(page)
  await openFinish(page)

  await finishCell(page, 'holo').click()
  await finishCell(page, 'holo').click()

  await expect(finishCell(page, 'holo')).toHaveAttribute(
    'aria-pressed',
    'false',
  )
  /* Toggling the last member off IS the clear — there is no "no claim" cell to return to
     (owner's ruling, 2026-08-23) and no separate reset to learn. Empty is now stored as `[]`
     rather than as an absent key, and that is a consequence of the move to one document
     (D142): the old per-key store had to spell "cleared" as "absent" so a
     cleared field and an unwritten one read alike, and a document that is present or absent
     as a whole has nothing left for that trick to buy. What the wire carries is unchanged —
     an empty claim is still NO claim (D3), and the screen omits the key from the capture. */
  expect((await storedSetup(page))?.finish).toEqual([])

  /* And the collapsed row says so IN WORDS, at full contrast. The removed "no claim" cell
     handed that job to this row; a bitfield would say it only in an aria-label.
     `No claim` rather than `no claim`: `CaptureScreen.tsx:NO_CLAIM_LABEL` is a sentence-case
     label now, which is the same words in the register the rest of the screen was rebuilt in.
     What is asserted is unchanged — the row says it, rather than leaving the row blank. */
  await page.keyboard.press('Escape')
  await expect(finishRow(page)).toContainText('None')
})

test('a session written before the claim was a set reads back as ONE member, not as nothing', async ({
  page,
}) => {
  /* D27's key held a BARE STRING until 2026-08-23, so every capture tab open at that moment
     has one under it right now. Without the read-side backfill in `readSessionFinish` the
     first reload after the change starts a run with the claim silently gone — on the screen
     where a lost claim costs a review-queue tap per card for the rest of the stack, and with
     nothing on screen saying anything was dropped.

     The value is UNQUOTED, which is what the old writer wrote: `JSON.parse` throws on it,
     and the salvage has to be in the `catch` rather than only in the array branch. */
  await open(page, { finish: ['reverse_holo'] })

  /* The ROW draws the label and the STORE held the member, which is the whole of the
     backfill: the seeded string is `reverse_holo` and the cell it presses below is the one
     labelled `Reverse holo`. Read the two lines together and the salvage is asserted end to
     end — a `catch` that dropped the value would leave the row saying `No claim`. */
  await expect(finishRow(page)).toContainText('Reverse holo')
  await openFinish(page)
  await expect(finishCell(page, 'reverse_holo')).toHaveAttribute(
    'aria-pressed',
    'true',
  )
})

test('narrowing a two-member claim down to one CLEARS it rather than promoting it', async ({
  page,
}) => {
  await open(page)
  await openFinish(page)
  await finishCell(page, 'normal').click()
  await finishCell(page, 'reverse_holo').click()
  await page.keyboard.press('Escape')

  /* `Common` stocks `normal` alone in this registry, so claiming it excludes `reverse_holo`
     and would leave the survivor `{normal}` — a ONE-MEMBER claim, which DETERMINES: it
     outranks the catalog at rung 2 and is what detection is cross-checked against at rung 3.
     The operator said "this stack is normals and reverse holos"; nothing here is entitled to
     turn that into "the operator said normal". D23 refuses auto-selection in words for this
     exact reason, and keeping a manufactured survivor is auto-selection by the back door. */
  await page.keyboard.press('r')
  /* BY NAME ALONE, because the keycap left the accessible name: `kit/Kbd` renders
     `aria-hidden`, so the option that read as `1 Common` to a screen reader now reads as
     `Common`. `exact` is what keeps it off `Uncommon`, which is the row directly under it.
     The key itself is still asserted — off `.capture-k`, by the option-alphabet cases. */
  await page.getByRole('button', { name: 'Common', exact: true }).click()
  await page.keyboard.press('Escape')

  await expect(finishRow(page)).toContainText('None')
  expect((await storedSetup(page))?.finish).toEqual([])
})

/* ---- THE OPTION ALPHABET (owner's ruling, 2026-08-24) --------------------------------
 *
 * The chips ran `1`-`9` and stopped, so Pokemon's last four rarities — `Special
 * Illustration Rare`, `Hyper Rare`, `Secret Rare`, `Rainbow Rare` — could be claimed only
 * with a mouse, on the screen whose whole keyboard argument is that a claim costs one
 * press. `CaptureScreen.tsx:OPTION_KEYS` carries the replacement: digits, then `0`, then
 * every letter this screen has not already spent.
 *
 * THE THIRD CASE IS THE ONE THAT MATTERS AND IT IS NEGATIVE. A literal `a`-`z` would have
 * put `Rainbow Rare` on `c`, which is the shutter, at a 623 ms feeder cadence — so the
 * alphabet SKIPS the eleven keys this screen has spent. Nothing in the type system says so
 * and nothing in the render says so; a later session widening the string by hand would
 * break it silently, one card at a time, which is why it is asserted rather than argued.
 */

/** One row of the open rarity list, by its rendered name. `.capture-opt-name` is stem plus
 *  a de-emphasised ` Rare` in two spans, which normalises to the whole cell. */
function rarityOpt(page: Page, name: string) {
  return page
    .locator('.capture-opts .capture-opt')
    .filter({ has: page.locator('.capture-opt-name', { hasText: name }) })
}

async function openRarity(page: Page): Promise<void> {
  await page.keyboard.press('r')
  await expect(rarityOpt(page, 'Rainbow Rare')).toBeVisible()
}

test('the tenth rarity rides 0 and the eleventh rides A — past the digits, by key', async ({
  page,
}) => {
  await open(page, undefined, THIRTEEN)
  await openRarity(page)

  /* The chips first, because the operator never computes the alphabet — they read it off
     the row. The DOM text is lower case; `text-transform` in CaptureScreen.css is what
     draws `A`, which is how the owner named this key. */
  await expect(rarityOpt(page, 'Special Illustration Rare').locator('.capture-k')).toHaveText(
    '0',
  )
  await expect(rarityOpt(page, 'Hyper Rare').locator('.capture-k')).toHaveText('a')

  await page.keyboard.press('0')
  await page.keyboard.press('a')

  await expect(rarityOpt(page, 'Special Illustration Rare')).toHaveAttribute(
    'aria-pressed',
    'true',
  )
  await expect(rarityOpt(page, 'Hyper Rare')).toHaveAttribute('aria-pressed', 'true')

  /* Stored in the game's stack order (D22), not the order the keys were pressed — the same
     canonicalisation the finish claim above asserts, over a different control. */
  expect((await storedSetup(page))?.rarityClaim).toEqual([
    'Special Illustration Rare',
    'Hyper Rare',
  ])
})

test('the alphabet skips the keys this screen has spent: the last two ride D and E, not B and C', async ({
  page,
}) => {
  await open(page, undefined, THIRTEEN)
  await openRarity(page)

  await expect(rarityOpt(page, 'Secret Rare').locator('.capture-k')).toHaveText('d')
  await expect(rarityOpt(page, 'Rainbow Rare').locator('.capture-k')).toHaveText('e')

  await page.keyboard.press('e')
  await expect(rarityOpt(page, 'Rainbow Rare')).toHaveAttribute('aria-pressed', 'true')
})

test('C stays the shutter and B stays the box: an option key never shadows one already spent', async ({
  page,
}) => {
  await open(page, undefined, THIRTEEN)
  await openRarity(page)

  /* `c` with the rarity field open. Under a literal `a`-`z` alphabet this is position 13,
     `Rainbow Rare` — the claim would move and the operator, whose finger is on the shutter
     at feeder pace, would have no way to know which act fired. No box is selected here, so
     the capture itself refuses before it reaches the wire (CaptureScreen: `box === null`);
     what is asserted is that the press did not land on the list. */
  await page.keyboard.press('c')
  await expect(rarityOpt(page, 'Rainbow Rare')).toHaveAttribute('aria-pressed', 'false')
  expect((await storedSetup(page))?.rarityClaim).toEqual([])

  /* And `b` — position 12 under a literal alphabet — still opens the Box field, which is
     the other half of "every existing key keeps the meaning it had". The field letters are
     tested before the option lookup and are excluded from it, so neither can win a press
     the other wanted. */
  await page.keyboard.press('b')
  await expect(rarityOpt(page, 'Secret Rare')).toHaveCount(0)
  await expect(page.locator('.capture-open').filter({ hasText: /Box/ })).toBeVisible()
})

/* ---- THE DIVIDER ACT (owner, 2026-08-29) ---------------------------------------------
 *
 * "just like C is capture, I want S for Sectioning (remap S for set hint to H)". Two
 * things nothing else in the tree can catch:
 *
 * THE REMAP IS A SWAP, and a swap has two halves that fail independently. `FIELD_KEYS`
 * losing `s` without gaining `h` leaves the set hint mouse-only; gaining `h` without the
 * act taking `s` leaves the letter dead. `tsc` sees a record of strings either way.
 *
 * THE ACT IS THE ONLY CONTROL ON THIS SCREEN THAT WRITES TO A BOX RATHER THAN TO A CARD,
 * so the request it sends is worth pinning: no index in the body, because the store reads
 * `next_index` inside its own lock (D10 amended, `server.ts:openSection`). A client that
 * started sending one would still pass a type check and would still look right on screen.
 *
 * THE STORE IS STILL NEVER TOUCHED, which is this file's own rule. The box list and the
 * section route are both stubbed, and `/capture` is stubbed to FAIL — so if a press ever
 * reached the shutter with a box selected, this spec says so instead of writing a card.
 */

/** One box, as `GET /boxes` renders it. Every field of `BoxRecord`, because `RunPanel`'s
 *  spec records what a short fixture costs: the screen reads `sections_detail` and a record
 *  missing it crashes the render rather than failing an assertion. */
const ONE_BOX = {
  boxes: [
    {
      box: 3,
      bid: 3,
      name: 'S key',
      sections: [],
      state: 'open',
      capacity: null,
      fill: 40,
      next_index: 41,
      cards: 40,
      sold: 0,
      retired: 0,
      listed: 0,
      sections_detail: [{ section: 1, start: 1, end: 40, count: 40 }],
    },
  ],
}

/** The box row the section route answers with: the same box, now divided at 41. */
const DIVIDED = {
  ...ONE_BOX.boxes[0],
  sections: [1, 41],
  sections_detail: [
    { section: 1, start: 1, end: 40, count: 40 },
    { section: 2, start: 41, end: null, count: 0 },
  ],
}

/** The screen with a box selected and every write stubbed. Returns the bodies the section
 *  route was called with, so a case can assert what went over the wire. */
async function openWithBox(page: Page): Promise<string[]> {
  const bodies: string[] = []
  /* THE BOX FIXTURE IS HANDED TO `open` RATHER THAN REGISTERED AHEAD OF IT. `open` stubs
     `GET /boxes` now — the capture screen reads it on mount and nineteen cases were sending
     that read to the capture port — and Playwright takes the NEWEST handler, so a second one
     here would be shadowed by the one registered later inside `open`. One parameter, one
     handler, and the case that wants a box says which. */
  await page.route(/\/boxes\/\d+\/sections$/, async (route) => {
    bodies.push(route.request().postData() ?? '')
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(DIVIDED),
    })
  })
  /* A tripwire, not a stub: nothing in these cases should ever reach the shutter, and a
     404 with a body the screen would render is how this file finds out if one does. */
  await page.route(/\/capture$/, async (route) => {
    await route.fulfill({
      status: 500,
      contentType: 'application/json',
      body: JSON.stringify({ error: 'no capture may happen in this spec' }),
    })
  })
  await open(page, undefined, GAMES, ONE_BOX)

  await page.keyboard.press('b')
  /* WAIT FOR THE BOX TO BE OFFERED BEFORE TYPING AT IT. Under `fullyParallel` this raced:
     `GET /boxes` had not landed, the field read `0 boxes`, and Enter took `3` as the name of
     a NEW box — a `POST /boxes` no route in this file answers, which is the one request that
     could reach a real store from a spec whose header promises it never does. Waiting on the
     offered row is what makes the press land on the box the fixture describes. */
  await expect(page.locator('.capture-opt').filter({ hasText: /S key/ })).toBeVisible()
  await page.keyboard.type('3')
  await page.keyboard.press('Enter')
  /* THE ROW NAMES THE BOX AND NO LONGER NUMBERS IT (D142), so this asserts
     the NAME the fixture gives box 3. It read `toContainText('3')` against a row that opened
     `Box 3`; the owner's instruction was that the number comes off this screen, and the name
     is the stronger assertion anyway — `3` also matches a `next 3`. */
  await expect(page.locator('.capture-row').filter({ hasText: /Box/ })).toContainText('S key')
  return bodies
}

function sectionButton(page: Page) {
  return page.locator('.capture-section > button')
}

test('S is the divider and H is the set hint: the remap, both halves', async ({ page }) => {
  /* THE SET VOCABULARY, BECAUSE THIS CASE OPENS THE FIELD THAT FETCHES IT. Pressing `h` is
     what `CaptureScreen.tsx:loadSets` is gated on, so this case — which is about the KEYS and
     not about the list — was asking the capture port for the real set names. Named by
     `sealEveryTest`; empty is the answer, because nothing below reads a row. */
  await routeSets(page, { game: 'pokemon', sets: [], aliases: {}, reason: null })
  await open(page)

  /* `s` no longer opens a field. Asserted as an ABSENCE of the set hint's open state rather
     than as the presence of something else, because that is the half a partial remap
     breaks: `FIELD_KEYS` still carrying `s` would open this and nothing would say so. */
  await page.keyboard.press('s')
  await expect(page.locator('.capture-open').filter({ hasText: /set hint/i })).toHaveCount(0)

  await page.keyboard.press('h')
  await expect(page.locator('.capture-open').filter({ hasText: /set hint/i })).toBeVisible()

  /* And the chip says so. The operator never computes a key — they read it off the row, the
     same rule the option alphabet above is asserted by. */
  await expect(page.locator('.capture-open').locator('.capture-k').first()).toHaveText('H')
  await page.keyboard.press('Escape')
  /* The keycap is the kit `Button`'s own `kbd` now rather than a hand-rolled `.capture-key`
     span, so the assertion follows the control to the element that carries the letter. The
     claim is unchanged and is still the one that matters: the divider act ADVERTISES `S`, so
     the operator reads the key off the button instead of computing it. */
  await expect(sectionButton(page).locator('kbd')).toHaveText('S')
})

test('with no box the divider is disabled — not absent, and it writes nothing', async ({
  page,
}) => {
  await open(page)

  /* docs/DESIGN.md's absent-not-disabled rule is about the control that COMMITS to
     something irreversible; this one is free and reversible, and a control that vanished
     until a box was picked would read as a missing feature on the screen the owner cannot
     afford to hunt on. So: present, named, disabled. */
  await expect(sectionButton(page)).toBeVisible()
  await expect(sectionButton(page)).toBeDisabled()

  await page.keyboard.press('s')
  await expect(page.locator('.capture-section-note p')).toHaveCount(0)
})

test('S puts a divider in front of the next card, and sends no index', async ({ page }) => {
  const bodies = await openWithBox(page)
  await expect(sectionButton(page)).toBeEnabled()

  await page.keyboard.press('s')

  /* The receipt names the section the SERVER rendered and the card it starts at — read off
     `sections_detail`, never off `sections.length`, which is the section arithmetic D10
     keeps out of the app. */
  await expect(page.locator('.capture-section-note p')).toContainText('Section')
  /* THE DOT IS CSS NOW, NOT TYPED TEXT (D218) — `.capture-list-part + .capture-list-part::before`
     draws it, so the two facts' own text runs together with no separator character. */
  await expect(page.locator('.capture-section-note p')).toContainText(/Section 2(?!\d)/)
  // The new section's first card is its card 1; 41 is its place counted through the box.
  await expect(page.locator('.capture-section-note p')).not.toContainText(/card 41(?!\d)/i)

  /* THE BODY IS EMPTY, and that is the contract rather than a detail. The divider goes
     where the store's own high-water mark says the next card lands; an index on the wire
     would be one read across a round trip, which at a 623 ms feeder cadence is a real race
     (`server.ts:openSection`). `{}` and not nothing: every write in the capture server
     refuses an absent body as `body_required`. */
  expect(bodies).toEqual(['{}'])
})

test('a refused divider is a sentence beside the control, and never a halt', async ({
  page,
}) => {
  await openWithBox(page)
  await page.route(/\/boxes\/\d+\/sections$/, async (route) => {
    await route.fulfill({
      status: 409,
      contentType: 'application/json',
      /* The server's own envelope — `_fail` writes `{"error": {"code", "message"}}` and
         `server.ts:describeFailure` reads exactly that. A flatter fixture reaches the
         screen as a bare "409 Conflict ... http_error", which is what this spec caught the
         first time it ran and is precisely the sentence the operator must never get. */
      body: JSON.stringify({
        error: {
          code: 'section_empty',
          message: 'section 2 of box 3 already starts at card 41 and holds nothing yet.',
        },
      }),
    })
  })

  await page.keyboard.press('s')

  /* OWNER, 2026-09-28: an empty section is a normal no-op. One capitalised sentence, quiet
     (not the red refusal), and no machine string anywhere on the screen. `text-checks.spec`
     sweeps loaded screens only and never an error state, so this is where the raw reason
     code is caught: any snake_case token in the visible text is red. */
  const note = page.locator('.capture-section .capture-quiet').filter({ hasText: 'still empty' })
  await expect(note).toHaveText(/^Section \d+ is still empty\. Capture a card first\.$/)
  await expect(page.locator('.capture-section .capture-refused')).toHaveCount(0)
  await expect(page.locator('.capture-halt-code')).toHaveCount(0)
  const visible = await page.locator('.bn-view').evaluate((el) => (el as HTMLElement).innerText)
  expect(visible).not.toMatch(/\b[a-z]+_[a-z_]+\b/)

  /* AND THE RUN IS NOT HALTED. Spec 5.5 stops the run when a card may have gone past
     unrecorded; a refused divider changed nothing at all. The halt banner is the thing that
     must not be here. */
  await expect(page.locator('.capture-halt')).toHaveCount(0)
})

// ------------------------------------ the hint offers a real vocabulary (D65)

async function routeSets(page: Page, body: unknown) {
  await page.route(/\/tcg\/sets/, async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(body),
    })
  })
}

test('the set hint offers the real set names, and still takes free text', async ({ page }) => {
  await routeSets(page, {
    game: 'pokemon',
    sets: [{ name: 'SV09: Journey Together', id: '4242' }],
    aliases: { JTG: 'SV09' },
    reason: null,
  })
  await open(page)
  await page.keyboard.press('h')

  // Case-insensitive on purpose: the copy sweep is the casing guard; these specs check behaviour.
  const hint = page.getByLabel(/set hint/i)
  await expect(hint).toBeVisible()

  /* A DATALIST AND NOT A SELECT, which is what makes this safe on the rig's own screen: it
     suggests without constraining. The alias is offered beside the name because the operator
     types `JTG` and TCGplayer publishes `SV09: Journey Together` — two vocabularies for one
     set, which is the whole reason the hint needed a list. */
  await expect(hint).toHaveAttribute('list', 'capture-set-names')
  await expect(page.locator('#capture-set-names option[value="SV09: Journey Together"]')).toHaveCount(1)
  await expect(page.locator('#capture-set-names option[value="JTG"]')).toHaveCount(1)

  await hint.fill('something nobody listed')
  await expect(hint).toHaveValue('something nobody listed')
})

test('a set vocabulary that could not be fetched leaves the hint field working', async ({
  page,
}) => {
  await routeSets(page, { game: 'pokemon', sets: [], aliases: {}, reason: 'tcg_cookie_missing' })
  await open(page)
  await page.keyboard.press('h')

  /* THE RIG DOES NOT STOP FOR AN AUTOCOMPLETE. No cookie, no network, the portal down — the
     control is the plain text input it was before D65 and a capture is unaffected. Asserted
     as the ABSENCE of options plus a working input, because the failure worth forbidding is
     a field that will not open. */
  const hint = page.getByLabel(/set hint/i)
  await expect(hint).toBeVisible()
  await expect(page.locator('#capture-set-names option')).toHaveCount(0)
  await hint.fill('sv09')
  await expect(hint).toHaveValue('sv09')

  // The note says it as every screen does: the sign-in, with the press that mends it under it.
  const note = hintNote(page)
  await expect(note, 'scope: the note is the one for a missing sign-in').toContainText('stored exactly as typed')
  await expect.soft(note, 'no other screen says `session` here').not.toContainText(/session/i)
  await expect.soft(note).toContainText(/sign-in/i)
  await expect
    .soft(note, 'the note says why, and sends nobody to another screen')
    .toHaveText('No usable TCGplayer sign-in is saved, so the set list could not be read. The hint is stored exactly as typed.')
  await expect.soft(page.locator('.capture-open').getByRole('button', { name: SIGN_IN_PRESS }), 'the set field offers the sign-in press').toBeVisible()
})

test('an expired session says so where the suggestions would have been', async ({ page }) => {
  await routeSets(page, {
    game: 'pokemon',
    sets: [],
    aliases: {},
    reason: 'tcg_session_expired',
  })
  await open(page)
  await page.keyboard.press('h')

  /* An expired sign-in and a game with no sets give the same empty list, so the note says which
     it is, in the words every screen uses for it, with the press that mends it. */
  await expect(hintNote(page)).toHaveText(
    'The TCGplayer sign-in has expired, so the set list could not be read. The hint is stored exactly as typed.',
  )
  await expect(page.locator('.capture-open').getByRole('button', { name: SIGN_IN_PRESS }), 'with the press that mends it').toBeVisible()

  /* And it is still only a note: the field takes text exactly as before. */
  const hint = page.getByLabel(/set hint/i)
  await hint.fill('sv09')
  await expect(hint).toHaveValue('sv09')
})

test('a set list stopped by an expired sign-in offers the sign-in press, and is asked again after a save', async ({ page }) => {
  let saves = () => 0
  let asked = 0
  await page.route(/\/tcg\/sets/, async (route) => {
    asked += 1
    const body =
      saves() === 0
        ? { game: 'pokemon', sets: [], aliases: {}, reason: 'tcg_session_expired' }
        : { game: 'pokemon', sets: [{ name: 'SV09: Journey Together', id: '4242' }], aliases: {}, reason: null }
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) })
  })
  await open(page)
  saves = await stubSignIn(page)
  await page.keyboard.press('h')
  const field = page.locator('.capture-open')
  await expect(field, 'control: the list says why it is empty').toContainText('TCGplayer sign-in has expired')
  await expect(field.getByRole('button', { name: SIGN_IN_PRESS }), 'the set field offers the sign-in press').toBeVisible()
  await signInThenTriedAgain(field, saves, () => asked, /try again/i)
  await expect(field, 'the reason goes once the list is read').not.toContainText('TCGplayer sign-in has expired')
})

// ------------------------------- the vocabulary is drawn as a RULE, not only offered (D65)

/* THE FIELD ALWAYS HAD RULES AND DREW NONE OF THEM. A `datalist` offers the real set names
   and says nothing at all about the string typed, so `Spiritforge` and `Spiritforged` look
   identical at the rig and part company an hour of captures later at the fetch: one scopes
   the export to that set, the other resolves to nothing and widens to the whole category.
   These cases are that verdict, in the two registers the box field beside it already uses —
   a terse meta pinned to the entry, and a sentence under the field.

   EVERY ONE OF THEM ALSO ASSERTS THAT NOTHING IS REFUSED. That is not politeness about
   coverage: D65's rule is that the rig does not stop for an autocomplete, and a verdict that
   grew teeth would break it. So each case types its string and reads it back. */

const RIFTBOUND_SETS = {
  game: 'riftbound',
  sets: [
    { name: 'Origins', id: '24000' },
    { name: 'Origins: Proving Grounds', id: '24001' },
    { name: 'Spiritforged', id: '24020' },
    /* A TWO-WORD SET, so the abbreviation rule is exercised across a space and not only
       inside one word — `SEC` is Secret Garden the same way `SFD` is Spiritforged. */
    { name: 'Secret Garden', id: '24040' },
  ],
  aliases: { OGN: 'Origins' },
  reason: null,
}

/** The live state pinned to the right of the entry — the box field's `next 60` / `new box`,
 *  one field over. */
function hintMeta(page: Page) {
  return page.locator('.capture-open .capture-entrymeta')
}

/** The sentence under the field: what that state MEANS. */
function hintNote(page: Page) {
  return page.locator('.capture-open .capture-opennote')
}

test('a hint that names no set says so, and the capture screen still takes it', async ({
  page,
}) => {
  await routeSets(page, RIFTBOUND_SETS)
  await open(page)
  await page.keyboard.press('h')

  const hint = page.getByLabel(/set hint/i)
  await hint.fill('Spiritfoged')

  /* THE TYPO THIS EXISTS FOR, and it is a DROPPED MIDDLE LETTER rather than a truncation on
     purpose: `Spiritforge` is a unique PREFIX of `Spiritforged` and resolves, which is the
     completion case below. This one resolves to nothing, and before the verdict the two were
     indistinguishable until the export came back wide. */
  await expect(hintMeta(page)).toHaveText(/names no set/i)
  await expect(hintNote(page)).toContainText('No set of')
  await expect(hintNote(page)).toContainText('widens to the whole game')

  /* NOT A REFUSAL. The string is still what the field holds, and the note says what will
     happen to it rather than asking for a different one. */
  await expect(hint).toHaveValue('Spiritfoged')

  /* And it is visible from the ROW, so a stack captured against a typo does not need the
     field opened to be found. */
  await page.keyboard.press('Escape')
  const row = page.locator('.capture-row').filter({ hasText: /set hint/i })
  await expect(row).toContainText('Spiritfoged')
  await expect(row.locator('.capture-sub')).toHaveText(/names no set/i)
})

test('a hint that names a set says that instead, and says nothing at rest', async ({ page }) => {
  await routeSets(page, RIFTBOUND_SETS)
  await open(page)
  await page.keyboard.press('h')

  const hint = page.getByLabel(/set hint/i)
  await hint.fill('spiritforged')

  /* FOLDED, because `match_sets` folds: the operator types what is on the divider and the
     case it is written in is not a claim about anything. */
  await expect(hintMeta(page)).toHaveText(/names a set/i)
  await expect(hintNote(page)).toContainText('Spiritforged')

  /* The ordinary case is drawn as the ordinary case — the row carries the value and no
     annotation, so the mark on a bad hint means something. */
  await page.keyboard.press('Escape')
  const row = page.locator('.capture-row').filter({ hasText: /set hint/i })
  await expect(row).toContainText('spiritforged')
  await expect(row.locator('.capture-sub')).toHaveCount(0)
})

test('a three-letter set code names its set, and the typo one letter away still does not', async ({
  page,
}) => {
  await routeSets(page, RIFTBOUND_SETS)
  await open(page)
  await page.keyboard.press('h')

  const hint = page.getByLabel(/set hint/i)

  /* `SFD` IS SPIRITFORGED AND NOTHING IN THE STRING SAYS SO. It is not a prefix, not a colon
     code, and had no row in `pipeline/games.py:set_aliases` — before the abbreviation rule it
     resolved to nothing and silently widened the export to all of Riftbound. The rule is the
     hint's own letters, in order, through the set's name. */
  await hint.fill('SFD')
  await expect(hintMeta(page)).toHaveText(/enter completes/i)
  await expect(hintNote(page)).toContainText('Spiritforged')

  /* THE CAP IS WHAT KEEPS THIS OFF MISSPELLED NAMES, and it is the half worth asserting:
     uncapped, the same subsequence rule reads `Spiritfoged` as Spiritforged too, and then
     almost every string "names a set" and the warning above never fires again. Eleven
     characters is a name that is wrong, not a code. */
  await hint.fill('Spiritfoged')
  await expect(hintMeta(page)).toHaveText(/names no set/i)

  /* And a code answering to two sets resolves to neither, the same as any other tie. */
  await hint.fill('SEC')
  await expect(hintMeta(page)).toHaveText(/enter completes/i)
  await expect(hintNote(page)).toContainText('Secret Garden')
})

test('Enter completes a hint that resolved to one set but is not its name', async ({ page }) => {
  await routeSets(page, RIFTBOUND_SETS)
  await open(page)
  await page.keyboard.press('h')

  const hint = page.getByLabel(/set hint/i)
  await hint.fill('Spirit')

  /* A UNIQUE PREFIX RESOLVES THE EXPORT AND IS STILL NOT THE SET'S NAME, which is the form
     `pipeline/join.py:set_matches` needs at join time — one fold, no shape rules. So the
     keystroke that leaves the field is the one that makes the stored string exact. */
  await expect(hintMeta(page)).toHaveText(/enter completes/i)
  await hint.press('Enter')

  const row = page.locator('.capture-row').filter({ hasText: /set hint/i })
  await expect(row).toContainText('Spiritforged')
})

test('an ambiguous hint names the sets it could be, and resolves to none of them', async ({
  page,
}) => {
  await routeSets(page, RIFTBOUND_SETS)
  await open(page)
  await page.keyboard.press('h')

  const hint = page.getByLabel(/set hint/i)

  /* `Origins` AND `Origins: Proving Grounds` ARE THE REAL SHAPE, and the hint that cannot
     choose between them is one letter short of both — `Origins` itself is a set's own name
     and resolves outright on rule one. A prefix answering to two sets answers to neither, so
     `match_sets` calls it a MISS and widens. The screen says which two it is between, because
     that is the fact that lets the operator choose; `match_sets` cannot. */
  await hint.fill('Origin')
  await expect(hintMeta(page)).toHaveText(/2 sets/i)
  await expect(hintNote(page)).toContainText('Origins: Proving Grounds')
  await expect(hintNote(page)).toContainText('widens to all of')

  /* Enter does not complete what did not resolve. */
  await hint.press('Enter')
  const row = page.locator('.capture-row').filter({ hasText: /set hint/i })
  await expect(row).toContainText('Origin')
  await expect(row.locator('.capture-sub')).toHaveText(/names no set/i)
})

test('a hint is never accused while there is no list to check it against', async ({ page }) => {
  await routeSets(page, { game: 'pokemon', sets: [], aliases: {}, reason: 'tcg_cookie_missing' })
  await open(page, { setHint: 'Spiritfoged' })

  /* THE VERDICT IS `unchecked`, WHICH IS NOT `unmatched`. No cookie, no network, the portal
     down — this screen cannot tell, and D65's whole rule is that it degrades to the control
     it was before rather than to an accusation. The row carries the hint and no mark. */
  const row = page.locator('.capture-row').filter({ hasText: /set hint/i })
  await expect(row).toContainText('Spiritfoged')
  await expect(row.locator('.capture-sub')).toHaveCount(0)

  await page.keyboard.press('h')
  await expect(hintMeta(page)).toHaveText(/not checked/i)
  await expect(hintNote(page)).toContainText('stored exactly as typed')
})

/* ---- THE SETUP THIS BROWSER REMEMBERS (D142) ------------------------
 *
 * THREE THINGS THE OWNER ASKED FOR ON 2026-09-11, and each fails in a way nothing else here
 * would catch. The setup outliving the browser is a STORE change, so it is asserted against
 * the store rather than against the screen alone. The box order is a SORT, so it is asserted
 * against a fixture whose fullness and recency disagree — a fixture where they agree would
 * pass under either rule and prove nothing. And the clear is a WRITE, so what it leaves
 * behind is read back.
 *
 * `banchi.session.captureId` IS THE ONE KEY THAT DID NOT MOVE, and the case for it is here
 * rather than in a comment: a stale in-flight id restored into a new shift asks the operator
 * to re-feed a card that was recorded hours ago, and D10's high-water mark then burns a
 * position. That is the carve-out D27 exists for and it has never had a test.
 */

/** Four boxes whose FULLNESS and NUMBER disagree, which is what makes the order falsifiable:
 *  sorted by number it is 1,2,3,4; by cards held it is 4,1,3,2. A fixture with the two in
 *  step would pass under the rule this replaced. */
const HAND_BOXES = {
  boxes: [
    { box: 1, bid: 21, name: 'Bulk', sections: [], state: 'open', capacity: null, fill: 10, next_index: 11,
      cards: 10, sold: 0, retired: 0, moved: 0, listed: 0, on_hand: 10,
      sections_detail: [{ section: 1, start: 1, end: 10, count: 10 }] },
    { box: 2, bid: 22, name: 'Slabs', sections: [], state: 'open', capacity: null, fill: 3, next_index: 4,
      cards: 3, sold: 0, retired: 0, moved: 0, listed: 0, on_hand: 3,
      sections_detail: [{ section: 1, start: 1, end: 3, count: 3 }] },
    { box: 3, bid: 23, name: 'Epics', sections: [], state: 'open', capacity: null, fill: 7, next_index: 8,
      cards: 7, sold: 0, retired: 0, moved: 0, listed: 0, on_hand: 7,
      sections_detail: [{ section: 1, start: 1, end: 7, count: 7 }] },
    { box: 4, bid: 24, name: 'Commons', sections: [], state: 'open', capacity: null, fill: 40, next_index: 41,
      cards: 40, sold: 0, retired: 0, moved: 0, listed: 0, on_hand: 40,
      sections_detail: [{ section: 1, start: 1, end: 40, count: 40 }] },
  ],
}

/* THE IDS ABOVE ARE DELIBERATELY NOT THE NUMBERS (D145). A fixture where box 2 carries id 2
   passes a comparison of the two even when the code compares the wrong pair, which is the one
   thing these cases exist to catch. 21-24 also keeps every id two digits, so a case that
   searches the picker for `2` gets a stable answer off the NUMBERS alone. */

/** The same four with box 2 DELETED, for the restore that has to fail softly. A box has no
 *  seal any more (`D299`), so a deleted box is the case left to let go of. */
const HAND_BOXES_WITHOUT_2 = {
  boxes: HAND_BOXES.boxes.filter((row) => row.box !== 2),
}

/** The box rows as drawn, in order, each collapsed to one line, without the trail: what a row may say about its
 *  next card has its own case below. */
function boxOptionText(page: Page): Promise<string[]> {
  return page.locator('.capture-opt').evaluateAll((nodes) =>
    nodes.map((node) => (node as HTMLElement).innerText.replace(/\s+/g, ' ').replace(/ next [\d,?]+\s*$/i, '').trim()),
  )
}

/* `next_index` IS THE STORE'S HIGH-WATER MARK and counts the cards that have left. It is never a card number. */
test('the Box field never prints the stored slot mark', async ({ page }) => {
  const sold = { boxes: [{ ...HAND_BOXES.boxes[0]!, name: 'Sold Down', fill: 748, cards: 1401, on_hand: 748, next_index: 1402 }] }
  await open(page, undefined, GAMES, sold)
  await page.keyboard.press('b')
  const field = page.locator('.capture-open')
  await expect(field.locator('.capture-opt').first(), 'scope: the box is listed').toContainText('Sold Down')
  await expect.soft(field, 'the list prints the stored slot mark').not.toContainText(/1,?402/)
  await page.keyboard.type('Sold Down')
  await expect(field.locator('.capture-opt'), 'scope: the typed name takes the one box').toHaveCount(1)
  await expect(field, 'the entry prints the stored slot mark').not.toContainText(/1,?402/)
})

test('the box list leads with the fullest box, and the number is last', async ({ page }) => {
  await open(page, undefined, GAMES, HAND_BOXES)
  await page.keyboard.press('b')
  await expect(page.locator('.capture-opt').first()).toBeVisible()

  /* NOTHING HAS BEEN REACHED FOR YET, so recency is silent everywhere and the second term
     decides: 40, 10, 7, 3. Sorted by NUMBER — which is what this field did until
     2026-09-11 — `Commons` would be LAST rather than first, so this assertion is the one
     the old rule fails. */
  /* AND NOT ONE OF THEM DRAWS ITS NUMBER (D145). Nothing is typed, so no row is an answer to
     a typed number and the number is doing no job on any of them — which is the owner's
     instruction, *"i shouldn't even need to see box. numbers here"*, asserted at rest. */
  expect(await boxOptionText(page)).toEqual(['Commons', 'Bulk', 'Epics', 'Slabs'])
})

test('the box picked last time leads, even when it is the emptiest', async ({ page }) => {
  await open(page, undefined, GAMES, HAND_BOXES)
  await page.keyboard.press('b')
  await expect(page.locator('.capture-opt').first()).toBeVisible()

  /* `Slabs` HOLDS THREE CARDS AND IS LAST ON FULLNESS. Picking it is what the owner means by
     "most recently selected", and the whole point of the rule is that the hand outranks the
     count — so this is the assertion that separates the two terms rather than testing them
     together. */
  await page.getByRole('button', { name: /^Slabs/ }).click()
  await expect(page.locator('.capture-row').filter({ hasText: /Box/ })).toContainText('Slabs')

  /* THE SAME STORE `#/inventory`'s RAIL SORTS ON, which is the shared-fact ruling: one
     operator, one hand, one record of which drawer it is in. A capture-only recency store
     would pass every assertion above and leave the two screens disagreeing. */
  const recency = await page.evaluate(() =>
    /* eslint-disable-next-line no-restricted-syntax -- READING `banchi.box-recency` to prove
       the two screens share ONE store, which is the ruling this case exists for. The key is
       `deviceMemory.ts`'s and `inventory.spec.ts` reads it back the same way. */
    JSON.parse(window.localStorage.getItem('banchi.box-recency') ?? '{}'),
  )
  expect(Object.keys(recency)).toEqual(['2'])

  await page.keyboard.press('b')
  await expect(page.locator('.capture-opt').first()).toBeVisible()
  expect((await boxOptionText(page))[0]).toBe('Slabs')
})

test('the setup survives a reload, and the in-flight capture id is not on the device', async ({
  page,
}) => {
  /* THE HINT FIELD FETCHES ITS VOCABULARY THE MOMENT IT OPENS (D65), and `open` deliberately
     does not stub `/tcg/sets` — see its own comment, which keeps that fixture with the cases
     that own it. Without this the press below reaches the capture port, which `sealEveryTest`
     catches in `afterEach` and which in the main checkout is the owner's real store. */
  await routeSets(page, { game: 'pokemon', sets: [], aliases: {}, reason: null })
  await open(page, undefined, GAMES, HAND_BOXES)

  /* A BOX AND A HINT, SET THE WAY THE OPERATOR SETS THEM — pressed, not seeded. A seeded value
     that came back would only prove the reader reads; what is under test is that a LIVE edit
     is written, so the write and the read are both exercised. */
  await page.keyboard.press('b')
  await page.getByRole('button', { name: /^Epics/ }).click()
  await page.keyboard.press('h')
  await page.getByLabel(/set hint/i).fill('MEG')
  await page.getByLabel(/set hint/i).press('Enter')

  /* A RELOAD IS WHAT THIS CAN TEST DIRECTLY, and it is a real one: the whole screen is torn
     down and every value comes back through `storedCaptureSetup` on a fresh mount. It is
     WEAKER than the owner's own test (close the tab, open a new one) only in that a tab is
     what `sessionStorage` dies with — and that is exactly why the second half below is
     asserted about the STORE rather than about survival. */
  await page.reload()
  await expect(finishRow(page)).toBeVisible()

  await expect(page.locator('.capture-row').filter({ hasText: /Box/ })).toContainText('Epics')
  await expect(page.locator('.capture-row').filter({ hasText: /set hint/i })).toContainText('MEG')
  expect(await storedSetup(page)).toMatchObject({ box: 3, setHint: 'MEG' })

  /* AND `captureId` IS NOWHERE ON THE DEVICE, which is the half a reload cannot show by
     survival — `sessionStorage` survives a reload too, so planting one and finding it again
     would prove nothing at all. What IS falsifiable is the store it lives in: if a later
     session folded it in with the other six "for consistency", it would appear either as a
     field of this document or as a `localStorage` key of its own, and both are checked.
     That is the whole of D27's surviving carve-out, stated as a property rather than as a
     comment. */
  expect(Object.keys((await storedSetup(page)) ?? {})).not.toContain('captureId')
  /* eslint-disable-next-line no-restricted-syntax -- ENUMERATING the device store to prove a
     key is absent from it; see `storedSetup` above for the argument. */
  const deviceKeys = await page.evaluate(() => Object.keys(window.localStorage))
  expect(deviceKeys.filter((key) => key.toLowerCase().includes('capture'))).toEqual([
    'banchi.capture.setup',
  ])
})

test('a restored box that has been deleted since is let go of', async ({ page }) => {
  /* SEEDED AS BOX 2, WHICH THE FIXTURE HAS DELETED. Between two sittings a box can be
     deleted, or deleted and its number reused by `next_box_number`'s lowest-free allocation —
     and the last of those is refused nowhere, because the box exists and takes cards. It is
     simply not the drawer the operator thinks they are looking at, which is why the restore
     falls back to NOTHING rather than to a guess. */
  await open(page, { box: 2 }, GAMES, HAND_BOXES_WITHOUT_2, { probe: false })

  /* THE STAGE FOOT AND NOT `.capture-box-val`, which is the RESTING row and does not exist
     while a field is open — and this check opens the box field on purpose. The foot is drawn
     in both states and is the screen's standing answer to "which drawer is this". */
  await expect(page.locator('.capture-foot-box-name')).toHaveText('None')

  /* IT SAYS WHY: the box is not in the store any more. */
  const note = page.locator('.capture-refused').filter({ hasText: /not in the store any more/ })
  await expect(note).toBeVisible()

  /* AND THE REMEDY IS THE PRESS THEY WERE ABOUT TO MAKE: the field is open with focus in the
     entry, which is where `Pick a box` would have put them. */
  await expect(page.getByLabel(/box.s name or number/i)).toBeFocused()
})

test('a restored box that is gone is let go of, and says so without naming a drawer', async ({
  page,
}) => {
  await open(page, { box: 99 }, GAMES, HAND_BOXES, { probe: false })

  await expect(page.locator('.capture-foot-box-name')).toHaveText('None')
  await expect(page.locator('.capture-refused').filter({ hasText: /not in the store/ })).toBeVisible()
  await expect(page.getByLabel(/box.s name or number/i)).toBeFocused()
})

/* ============================================================================================
   THE RESTORE COMPARES THE DRAWER'S ID, NOT ITS NUMBER (D145)

   D142 enumerated three ways a restored box goes stale and built two of them. The third — the
   number deleted and handed to a different physical drawer by `next_box_number`'s lowest-free
   allocation — passed `found !== undefined` and `state !== 'closed'` and kept the restore,
   because box 7 really does exist and really does take cards. Every photograph of that sitting
   then goes to an address that does not match the shelf, and nothing says a word.

   THE FIXTURE'S IDS ARE NOT ITS NUMBERS, on purpose (see `HAND_BOXES`). A case here that
   compared the wrong pair would pass against a fixture where box 2 wears id 2.
   ========================================================================================== */

/** The four boxes as a store that has never issued an id: every row's `bid` is null, which is
 *  what a box holding cards with no registry entry answers, and what a store an older build
 *  migrated answers for all of them. */
const HAND_BOXES_NO_IDS = {
  boxes: HAND_BOXES.boxes.map((row) => ({ ...row, bid: null })),
}

test('a restored box whose number now belongs to another drawer is let go of', async ({
  page,
}) => {
  /* THE OWNER'S OWN CASE, 2026-09-11: *"i deleted an old box 1, started writing into a new box
     (now new box 1)"*. This browser was set to box 3 when box 3 was the drawer with id 40; the
     store says box 3 is id 23 today, so the drawer they left is gone and this is not it. */
  await open(page, { box: 3, bid: 40 }, GAMES, HAND_BOXES, { probe: false })

  await expect(page.locator('.capture-foot-box-name')).toHaveText('None')

  /* IT SAYS SO AS A FACT, because it holds one — D145 forbids an id softening what it knows.
     AND IT SAYS IT BY NUMBER, which is the one sentence on this screen that has to: the number
     is the only thing the two drawers share, and naming the box now at it (`Epics`) would be
     telling the operator their drawer is something it has never been. */
  const note = page.locator('.capture-refused').filter({ hasText: /different drawer now/ })
  await expect(note).toContainText('Box 3')
  await expect(note).not.toContainText('Epics')

  await expect(page.getByLabel(/box.s name or number/i)).toBeFocused()
})

test('a restored box the store still calls the same drawer is kept', async ({ page }) => {
  /* THE ARM THAT STOPS THE GUARD BEING VACUOUS. A comparison that cleared unconditionally would
     satisfy every case above it, and the operator would lose their box on every single load. */
  await open(page, { box: 3, bid: 23 }, GAMES, HAND_BOXES)

  await expect(page.locator('.capture-foot-box-name')).toHaveText('Epics')
  await expect(page.locator('.capture-refused')).toHaveCount(0)
})

/* ============================================================================================
   THE RIG PANEL FOLDS ONCE THE SETUP IS ALREADY KNOWN (D211)
   ========================================================================================== */

test('the Rig panel starts open with no remembered box, and folded with one', async ({ page }) => {
  /* THE WALKTHROUGH'S FINDING: seven settings stood between opening Capture and picking a box,
     on a screen that already remembers the box across sittings (D142). A first-time browser has
     nothing to fold FROM — the fields have to be visible to choose the first time.
     GAME MOVED TO STACK (owner's feedback, 2026-09-26) and is never folded, so the Rig's own
     fold is read off one of its three REMAINING fields — Camera — instead. */
  await open(page, undefined, GAMES, HAND_BOXES, { probe: false })
  await expect(page.locator('.capture-rig-summary')).toHaveAttribute('aria-expanded', 'true')
  await expect(page.locator('.capture-row').filter({ hasText: /Camera/ })).toBeVisible()
  await expect(page.locator('.capture-row').filter({ hasText: /Game/ })).toBeVisible()
})

test('a remembered box folds the Rig panel behind a one-line summary', async ({ page }) => {
  await open(page, { box: 3, bid: 23 }, GAMES, HAND_BOXES, { probe: false })
  const summary = page.locator('.capture-rig-summary')
  await expect(summary).toHaveAttribute('aria-expanded', 'false')
  /* THE FIELDS ARE GONE, NOT MERELY HIDDEN — this is a fold and not a scroll. Game is not
     one of them any more (it lives in Stack), so it stays visible through the fold. */
  await expect(page.locator('.capture-row').filter({ hasText: /Camera/ })).toHaveCount(0)
  await expect(page.locator('.capture-row').filter({ hasText: /Game/ })).toBeVisible()
  await expect(summary).toContainText('Manual')

  /* AND A PRESS REACHES IT LIKE ANY OTHER DISCLOSURE. */
  await summary.click()
  await expect(summary).toHaveAttribute('aria-expanded', 'true')
  await expect(page.locator('.capture-row').filter({ hasText: /Camera/ })).toBeVisible()
})

test('a keyboard shortcut into a folded field opens it anyway', async ({ page }) => {
  /* EVERY OPTION RIDES A KEY, REGARDLESS OF THE FOLD. A shortcut fired while the panel reads
     closed must not open a picker into hidden markup — the operator would be typing into a
     field they cannot see. Camera (`v`), not Game: Game is never folded now. */
  await open(page, { box: 3, bid: 23 }, GAMES, HAND_BOXES)
  await expect(page.locator('.capture-rig-summary')).toHaveAttribute('aria-expanded', 'false')
  await page.keyboard.press('v')
  await expect(page.locator('.capture-open').filter({ hasText: 'Camera' })).toBeVisible()
})

test('a box remembered before ids existed is let go of, and says it cannot tell', async ({
  page,
}) => {
  /* THE MIGRATION ARM. A browser holding a setup written before this landed has a number and no
     id, and the honest answer is that nothing can tell whether that number still means the same
     drawer. It clears — the same fallback D142 already chose for its other two cases — and the
     cost is one press, once, because the very next pick records an id. */
  await open(page, { box: 1 }, GAMES, HAND_BOXES, { probe: false })

  await expect(page.locator('.capture-foot-box-name')).toHaveText('None')

  /* AND IT DOES NOT CLAIM THE DRAWER CHANGED, which would be a fact it does not hold. It names
     the box the operator would recognise, because that box probably IS theirs. */
  const note = page.locator('.capture-refused').filter({ hasText: /may not be the drawer/ })
  await expect(note).toContainText('Bulk')
  await expect(note).not.toContainText('different drawer now')
})

test('a store that issues no ids keeps the restore, rather than refusing it forever', async ({
  page,
}) => {
  /* THE OTHER SILENCE, AND IT IS NOT THE SAME SILENCE. A browser with no id is one press from
     having one. A STORE with no ids can never answer the question, so clearing here would empty
     a good box on every load for ever, over something the operator cannot fix from this screen.
     The rule that predates the id decides, unchanged — which is D145's own two-arm shape. */
  await open(page, { box: 1 }, GAMES, HAND_BOXES_NO_IDS)

  await expect(page.locator('.capture-foot-box-name')).toHaveText('Bulk')
  await expect(page.locator('.capture-refused')).toHaveCount(0)
})

test('picking a box records which drawer it was, so the next sitting can compare', async ({
  page,
}) => {
  /* THE HALF THAT MAKES THE REST WORK. Without this the id is never written, every restore falls
     down the "cannot tell" arm for ever, and that would look exactly like a working guard while
     throwing the whole feature away. */
  await open(page, undefined, GAMES, HAND_BOXES)
  await page.keyboard.press('b')
  await expect(page.locator('.capture-opt').first()).toBeVisible()
  await page.getByRole('button', { name: /^Slabs/ }).click()

  expect(await storedSetup(page)).toMatchObject({ box: 2, bid: 22 })
})

/* ============================================================================================
   THE PICKER DRAWS NAMES, AND A NUMBER ONLY WHERE ONE WAS TYPED (D145)
   ========================================================================================== */

test('a typed number puts the number back on the rows that answer it', async ({ page }) => {
  /* D142 KEPT THE NUMBER HERE FOR EXACTLY THIS, and the reason is still good: *"a row that hid
     the number would answer a search for `9` with nine rows that do not visibly contain a 9."*
     What changed is that the reason is spent where it applies instead of on every row always. */
  await open(page, undefined, GAMES, HAND_BOXES)
  await page.keyboard.press('b')
  await expect(page.locator('.capture-opt').first()).toBeVisible()

  await page.keyboard.type('2')
  await expect(page.locator('.capture-opt')).toHaveCount(1)
  expect(await boxOptionText(page)).toEqual(['Slabs Box 2'])

  /* AND A NAME SEARCH BRINGS NO NUMBER BACK, because none of those rows matched on one. The
     second row is the create-box offer, which every non-exact entry draws last. */
  await page.keyboard.press('Backspace')
  await page.keyboard.type('om')
  await expect(page.locator('.capture-opt')).toHaveCount(2)
  expect(await boxOptionText(page)).toEqual(['Commons', 'om New'])
})

test('an unnamed box draws its number once, typed or not', async ({ page }) => {
  /* AN UNNAMED BOX IS NOT AN EXCEPTION TO THE INSTRUCTION — D20 leaves a name optional, so the
     number is the only thing such a drawer HAS to be called, and a placeholder would draw a
     fault where there is none (D56). The hazard is the other way round: `captureBoxLabel` has
     already put the number in the name's place, so a suffix drawn beside it reads `Box 6 Box 6`.
   */
  const UNNAMED = {
    boxes: [
      { ...HAND_BOXES.boxes[0], box: 6, bid: 26, name: null },
      /* A name that is only whitespace is unnamed to `captureBoxLabel`, which trims — and was
         NOT unnamed to the `name === null` test this replaced, so it doubled. */
      { ...HAND_BOXES.boxes[1], box: 7, bid: 27, name: '   ' },
    ],
  }
  await open(page, undefined, GAMES, UNNAMED)
  await page.keyboard.press('b')
  await expect(page.locator('.capture-opt')).toHaveCount(2)
  expect(await boxOptionText(page)).toEqual(['Box 6', 'Box 7'])

  await page.keyboard.type('6')
  await expect(page.locator('.capture-opt')).toHaveCount(1)
  expect(await boxOptionText(page)).toEqual(['Box 6'])
})

test('clearing the setup empties every claim, forgets the key, and can be undone', async ({
  page,
}) => {
  /* `bid` SEEDED TO THE FIXTURE'S OWN, so the restore holds and this case is about the CLEAR
     (D145). Seeding `box` alone is a browser that remembered a number before it recorded which
     drawer that was, and the restore lets such a box go — correctly, and it would empty the
     screen before this case pressed anything. */
  await open(page, { box: 3, bid: 23, setHint: 'MEG', finish: ['normal'] }, GAMES, HAND_BOXES)

  const clear = page.getByRole('button', { name: 'Clear' })
  await expect(clear).toBeEnabled()
  await clear.click()
  await page.getByRole('alertdialog').getByRole('button', { name: 'Clear' }).click()

  await expect(page.locator('.capture-box-val')).toContainText('None')
  await expect(page.locator('.capture-row').filter({ hasText: /set hint/i })).toContainText('None')
  await expect(finishRow(page)).toContainText('None')

  /* THE GAME GOES TO THE REGISTRY'S DEFAULT, not to null. A null game draws the blocked
     reason for a registry that has not ARRIVED — "Waiting for the game list from the server"
     — which after a successful load is a sentence that is simply untrue.

     GAME LIVES IN STACK NOW, NEVER FOLDED (owner's feedback, 2026-09-26 — "at least game
     belongs in the stack section"), so it needs no Rig unfold to read. THE RIG PANEL STILL
     COLLAPSES ONCE A BOX IS REMEMBERED (this batch's item 17), over its three remaining
     fields — Camera, Rotation, Trigger. */
  await expect(page.locator('.capture-row').filter({ hasText: /Game/ })).toContainText('Pokémon')

  /* AND NOTHING IN THE STORE WAS ASKED TO DO ANYTHING. `sealEveryTest` records every request
     that reached the capture origin and this spec's header promises none writes; the clear
     calling a route would be the one press here that could. */
  const receipt = page.locator('.bn-toast').filter({ hasText: 'Setup cleared' })
  await expect(receipt).toBeVisible()
  await expect(receipt).toContainText('untouched')

  await receipt.getByRole('button', { name: 'Undo' }).click()

  await expect(page.locator('.capture-row').filter({ hasText: /Box/ })).toContainText('Epics')
  await expect(page.locator('.capture-row').filter({ hasText: /set hint/i })).toContainText('MEG')
  expect(await storedSetup(page)).toMatchObject({ box: 3, setHint: 'MEG', finish: ['normal'] })
})

test('Clear asks first: cancel and Esc change nothing, confirm and Enter clear', async ({
  page,
}) => {
  await open(page, { box: 3, bid: 23, setHint: 'MEG', finish: ['normal'] }, GAMES, HAND_BOXES)
  const dialog = page.getByRole('alertdialog')
  const hintRow = page.locator('.capture-row').filter({ hasText: /set hint/i })

  // The sentence moved into the confirmation; nothing is written under the button.
  await expect(page.locator('.capture-clear')).not.toContainText('Resets the box')
  await page.getByRole('button', { name: 'Clear' }).click()
  await expect(dialog).toContainText('Resets the box, game, and claims. The camera, rotation, and store are untouched.')

  await dialog.getByRole('button', { name: 'Cancel' }).click()
  await expect(dialog).toHaveCount(0)
  await expect(hintRow).toContainText('MEG')
  expect(await storedSetup(page)).toMatchObject({ box: 3, setHint: 'MEG' })

  await page.getByRole('button', { name: 'Clear' }).click()
  // Ready: the sheet is drawn and first focus has landed, so its key listeners are attached.
  await expect(dialog.getByRole('button', { name: 'Cancel' })).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(dialog).toHaveCount(0)
  await expect(hintRow).toContainText('MEG')

  await page.getByRole('button', { name: 'Clear' }).click()
  // Ready: the sheet is drawn and first focus has landed, so its key listeners are attached.
  await expect(dialog.getByRole('button', { name: 'Cancel' })).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(dialog).toHaveCount(0)
  await expect(hintRow).toContainText('None')
})

test('a held Enter that opened the Clear sheet does not confirm it', async ({ page }) => {
  await open(page, { box: 3, bid: 23, setHint: 'MEG', finish: ['normal'] }, GAMES, HAND_BOXES)
  await page.getByRole('button', { name: 'Clear' }).click()
  const dialog = page.getByRole('alertdialog')
  await expect(dialog).toBeVisible()
  // An auto-repeated keydown, as a held key sends it.
  await page.evaluate(() =>
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', repeat: true, bubbles: true, cancelable: true })),
  )
  await expect(dialog).toBeVisible()
  await expect(page.locator('.capture-row').filter({ hasText: /set hint/i })).toContainText('MEG')
})

test('the clear is disabled while there is nothing to clear, rather than absent', async ({
  page,
}) => {
  await open(page, undefined, GAMES, HAND_BOXES)

  /* DISABLED, NOT HIDDEN (D313). A control that appears and disappears with the state it acts
     on moves the rail's height under the operator's hand — and this one sits at the foot of
     the column, so everything above it would move too. */
  const clear = page.getByRole('button', { name: 'Clear' })
  await expect(clear).toBeVisible()
  await expect(clear).toBeDisabled()
})

/* ------------------------------------------------------------------------------------------
 * A GAME WHOSE EXPORT NEEDS THE HINT SAYS SO AT THE RIG — AND STILL TAKES THE CLAIM
 *
 * `pokemon` carries `export_needs_hint` in the registry: its whole TCGplayer category is
 * 32,629,598 B, too wide to widen into on a guess, so a run whose own cards
 * under-specify the scope is refused at the fetch rather than quietly widened. That refusal
 * lives on the server. What lives HERE is telling the operator while it is still free to
 * fix, because the alternative is learning it an hour of captures later — which is the exact
 * defect `app/src/setHint.ts` was written for.
 *
 * THE LOAD-BEARING HALF IS THAT NOTHING IS REFUSED. D65's rule stands: the rig does not stop
 * for an autocomplete, and a shutter that refused mid-feeder at a 623 ms cadence would leave
 * a physical card in the drawer with no record and every card behind it renumbered. The
 * field still takes any text, the row still draws, and no control is disabled.
 *
 * THE STUB CARRIES THE FLAG BECAUSE THE REGISTRY DOES. `GET /games` serves the entry
 * verbatim, so this boolean is the same literal `_scope_for_run` refuses on — there is no
 * second threshold on this side to drift out of step with it.
 */
const NEEDS_HINT = {
  default: 'pokemon',
  games: [{ ...GAMES.games[0], export_needs_hint: true, export_category_bytes: 32629598 }],
}

test('a game whose export needs a set hint says so, in all three states of the field', async ({
  page,
}) => {
  /* THE VOCABULARY IS STUBBED BECAUSE `unchecked` OUTRANKS EVERY OTHER VERDICT, and rightly:
     a portal outage must read as "cannot tell" rather than as a judgement (D65). Without
     this the note under the field is the transport refusal and says nothing about hints. */
  await routeSets(page, RIFTBOUND_SETS)
  await open(page, { box: 3, bid: 23 }, NEEDS_HINT, HAND_BOXES)
  await page.keyboard.press('h')

  /* THREE PLACES, BECAUSE THE OPERATOR MEETS THIS FIELD IN THREE STATES: the head while it
     is open, the meta beside the cursor, and the row once it is shut. The row is the one
     that matters at the rig — it is where the screen sits for every card of a sitting
     nobody pressed H on, and `None` on its own reads as a choice that was made.
     THE HEAD'S OWN META READS `Needed` NOW, NOT `Needed for this game` (TXT-33, density):
     the closed row a few pixels away already says `Needed`, and the open head's meta had no
     other job than repeating it in more words. */
  await expect(page.locator('.capture-open').filter({ hasText: /set hint/i })).toContainText(
    'Needed',
  )
  await expect(hintMeta(page), 'the field says Needed twice').not.toHaveText(/needed/i)
  await expect(hintNote(page)).toContainText('needs one')
  await expect(hintNote(page)).toContainText('will refuse the run')
  // The places are named in words. A route is not a thing the operator can press.
  await expect(hintNote(page)).not.toContainText('#/')
  await expect(hintNote(page)).toContainText('Review')
  /* Inventory draws the control as a gear named `Manage`; no control there is named `Manage box`. */
  await expect.soft(hintNote(page), 'the note names a control Inventory does not draw').not.toContainText('Manage box')
  await expect(hintNote(page)).toContainText(/\bManage\b/)
  /* the whole list is downloaded on Runs, so the note does not call it too wide to download */
  await expect(hintNote(page)).not.toContainText(/too wide to download/i)

  /* AND IT NAMES THE WAY BACK. A note saying only "this will be refused" leaves an operator
     who has already captured the box with nowhere to go; the retroactive claim editor is
     where a hint is set after the fact, and it is on the screen this sentence names. */
  await expect(hintNote(page)).toContainText('Inventory')

  /* THE RESTING ROW SAYS `Needed`, NEVER `None`. `None` beside a sub-line reading "needed
     for this game" read at a glance as "none needed for this game" — the opposite of what
     the row means — and the owner's screenshot showed exactly that, clipped mid-word by the
     chevron on top of it. The value now states the requirement directly and carries no
     sub-line for this state at all. */
  await page.keyboard.press('Escape')
  const row = page.locator('.capture-row').filter({ hasText: /set hint/i })
  await expect(row).not.toContainText('None')
  await expect(row.locator('.capture-val')).toHaveText('Needed')
  await expect(row.locator('.capture-sub')).toHaveCount(0)
})

/* ------------------------------------------------------------------------------------------
 * NO SUB-LINE IN A CAPTURE ROW MAY EVER BE CLIPPED BY ITS CONTAINER
 *
 * `.capture-sub` used to live INSIDE `.capture-val`, which is `overflow: hidden`. The stack
 * card sits in a narrow column, so any row combining a value with a sub-line — the typed
 * hint beside "names no set" here, the resolution beside "under target" on the camera row —
 * clipped the sub-line the instant the row was narrower than value + sub, which on a real
 * rig it always is. The fix moved the sub-line out to be a sibling of the value inside
 * `.capture-right`, so only `.capture-val-name` is ever allowed to clip.
 *
 * THIS IS THE MUTATION-TESTED HALF: reverting the CSS fix alone (see the entry's own report)
 * turns this red while every other case in this file stays green, because nothing else here
 * measures a bounding box.
 */
test('a set hint that names no set never clips its sub-line, at every width this app is verified at', async ({
  page,
}) => {
  /* MEASURED AT REST, NEVER MID-TRANSITION. Below 1280 the shell collapses the sidebar
     to the rail, and `.bn-shell` animates `grid-template-columns` over `--bn-t-slow`. The PR 2
     CI trace caught this case reading the row and its value about 200ms into that animation at
     820, with the main column still narrowing between the two reads. Reduced motion is base.css's
     own floor, which ends every transition at once, so the boxes below are the settled layout. */
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await routeSets(page, RIFTBOUND_SETS)
  await open(page, { box: 3, bid: 23 }, NEEDS_HINT, HAND_BOXES)
  await page.keyboard.press('h')

  const hint = page.getByLabel(/set hint/i)
  await hint.fill('Spiritfoged')
  await expect(hintMeta(page)).toHaveText(/names no set/i)

  await page.keyboard.press('Escape')
  const row = page.locator('.capture-row').filter({ hasText: /set hint/i })
  await expect(row).toContainText('Spiritfoged')
  const sub = row.locator('.capture-sub')
  await expect(sub).toHaveText(/names no set/i)

  /* MEASURED AT REST, IN ONE FRAME. A resize across 1280 collapses the shell to the
     rail a task later (`App.tsx:useRailNarrow`, a `matchMedia` listener into React state), and
     `.bn-shell` then animates `grid-template-columns`. The PR 2 CI trace caught this case at 820
     reading the row, then its value, about 200ms into that collapse: the main column was still
     narrowing, the stack card above reflowed between the two reads, and the value read 25px above
     the row it sits in. So every box is read in ONE `evaluate` (one frame, no gap between reads),
     and only once two reads in a row agree. Reduced motion is base.css's own floor and ends the
     column's transition at once. The assertions are unchanged. */
  await page.emulateMedia({ reducedMotion: 'reduce' })
  const boxes = () =>
    row.evaluate((node) => {
      const box = (el: Element | null) => {
        if (el === null) return null
        const r = el.getBoundingClientRect()
        return { x: r.x, y: r.y, width: r.width, height: r.height, overflow: el.scrollWidth - el.clientWidth }
      }
      return { row: box(node), value: box(node.querySelector('.capture-val')), sub: box(node.querySelector('.capture-sub')) }
    })

  for (const width of [1440, 820, 390]) {
    if (phoneOff(width)) continue
    await setViewport(page, { width, height: 900 })
    await expect(row).toContainText('Spiritfoged')
    await expect(sub).toHaveText(/names no set/i)

    let last = ''
    await expect
      .poll(async () => {
        const now = JSON.stringify(await boxes())
        const still = now === last
        last = now
        return still
      }, { message: `the layout holds still at ${width}` })
      .toBe(true)
    const measured = JSON.parse(last) as Awaited<ReturnType<typeof boxes>>
    const rowBox = measured.row
    expect(rowBox).not.toBeNull()

    for (const elBox of [measured.value, measured.sub]) {
      expect(elBox).not.toBeNull()
      // Fully inside the row's own box, on both edges — a clipped element still reports its
      // full un-clipped bounding box in the accessibility tree, but not once its content has
      // actually overflowed a hidden ancestor, which is the next check.
      expect(elBox!.x).toBeGreaterThanOrEqual(rowBox!.x - 0.5)
      expect(elBox!.x + elBox!.width).toBeLessThanOrEqual(rowBox!.x + rowBox!.width + 0.5)
      expect(elBox!.y).toBeGreaterThanOrEqual(rowBox!.y - 0.5)
      expect(elBox!.y + elBox!.height).toBeLessThanOrEqual(rowBox!.y + rowBox!.height + 0.5)

      // And its own content is not overflowing ITS box — the direct symptom of being nested
      // inside an `overflow: hidden` ancestor narrower than it needs.
      expect(elBox!.overflow).toBeLessThanOrEqual(1)
    }
  }
})

test('the same blank field on a game that needs no hint reads Optional, and is not flagged', async ({
  page,
}) => {
  /* THE OTHER DIRECTION, AND IT IS THE ARM THAT MATTERS AS MUCH AS THE FIRST. A note that
     fired on every game would be a note nobody reads, and an outcome assertion cannot tell
     "drawn correctly" from "drawn always" — so this pair differs in exactly one boolean, on
     the same stub, at the same blank field, and asserts the opposite of each claim above. */
  await routeSets(page, RIFTBOUND_SETS)
  await open(page, { box: 3, bid: 23 }, GAMES, HAND_BOXES)
  await page.keyboard.press('h')

  await expect(page.locator('.capture-open').filter({ hasText: /set hint/i })).toContainText(
    'Optional',
  )
  await expect(hintMeta(page)).toHaveText(/no hint/i)
  await expect(hintNote(page)).toContainText('Optional')
  await expect(hintNote(page)).not.toContainText('needs one')

  await page.keyboard.press('Escape')
  const row = page.locator('.capture-row').filter({ hasText: /set hint/i })
  await expect(row.locator('.capture-sub')).toHaveCount(0)
})

/* ==========================================================================================
   D218: NO TYPED MIDDLE DOT OR BULLET REACHES THIS SCREEN. `CaptureScreen.tsx`, `PositionBar.tsx`
   and `position.ts` built several captions by joining facts with a literal `' · '` — the
   section receipt, the rarity and finish claims, the odometer's verdict and its drawer split,
   the tuning summary, the Rig fold and the Trigger meta. Every one of those now draws its
   facts as sibling elements and lets CSS paint the separator, so none of them can put U+00B7
   or U+2022 into the DOM text a screen reader or a copy-paste sees. This exercises as many of
   those captions as one flow can reach and reads the WHOLE screen's visible text once, rather
   than asserting each site — a fix that moved the dot two pixels left would still pass a
   per-site assertion; only reading the rendered screen proves none of it typed the character.
   ========================================================================================== */
test('no typed middle dot or bullet reaches the capture screen', async ({ page }) => {
  await openWithBox(page)

  // The section receipt (`capture-inline-label`: "Section N" + "from card N").
  await page.keyboard.press('s')
  await expect(page.locator('.capture-section-note p')).toContainText('Section')

  // The Rarity claim, two members (the joined-list case), FIRST — narrowing the Finish claim
  // afterwards would clear a mid-selection state the union has not caught up to yet.
  // `openRarity` waits for a rarity from the thirteen-member fixture other cases use; this one
  // opens the field directly against `GAMES`'s own three (Common, Uncommon, Rare).
  await page.keyboard.press('r')
  await expect(rarityOpt(page, 'Rare')).toBeVisible()
  await page.keyboard.press('1')
  await page.keyboard.press('2')
  await page.keyboard.press('Escape')

  // The Finish claim, two members (the joined-list case) — both are in the union
  // `finish_by_rarity` offers for Common + Uncommon.
  await openFinish(page)
  await finishCell(page, 'normal').click()
  await finishCell(page, 'reverse_holo').click()
  await page.keyboard.press('Escape')

  // The Rig folds itself once a box is picked (D211). Unfold it so its own two-part
  // summary line (rotation, trigger — Game moved to Stack) is in the DOM, then reach the
  // Trigger row inside it.
  const rigSummary = page.locator('.capture-rig-summary')
  if ((await rigSummary.getAttribute('aria-expanded')) === 'false') await rigSummary.click()

  // Arm the motion trigger: the mode lamp ("Armed" / "no signal") and the Tuning summary
  // ("armed" / "no frames yet") both read from `motionDiag === null`.
  await page.getByRole('button', { name: /Trigger/ }).click()
  await page.getByRole('button', { name: 'motion', exact: true }).click()
  await expect(page.locator('.capture-trigger')).toHaveAttribute('data-trigger', 'motion')
  await page.keyboard.press('Escape')

  const view = page.locator('.bn-view')
  await expect(view).toBeVisible()
  const text = await view.innerText()
  expect(text).not.toContain('·')
  expect(text).not.toContain('•')
})

/* The pause/play overlay's own cases moved to capture-undo.spec.ts: this file's own rule is
   that the shutter is never pressed and no capture is ever taken, and proving the manual key
   fires while paused means pressing it. See capture-undo.spec.ts's "pause/play" block. */

/* ------------------------------------------------------------------------------------------
 * UX-069 (D313): "PIN THE SHUTTER, so it keeps one fixed position whatever opens above it."
 * Every setup field, opened in turn, against the shutter's own rect before and after.
 * ------------------------------------------------------------------------------------------ */

function shutter(page: Page) {
  return page.getByRole('button', { name: 'Capture', exact: true })
}

test('the shutter keeps one fixed position whatever field opens above it (D313)', async ({
  page,
}) => {
  // Set hint fetches the game's export sets the moment it opens; unstubbed, that reaches
  // the real capture server, which `shell.ts`'s seal refuses.
  await routeSets(page, { game: 'pokemon', sets: [], aliases: {}, reason: null })
  await open(page, { box: 3, bid: 23 }, GAMES, HAND_BOXES)
  const rigSummary = page.locator('.capture-rig-summary')
  if ((await rigSummary.getAttribute('aria-expanded')) === 'false') await rigSummary.click()

  const fields: readonly { key: string; label: string | RegExp }[] = [
    { key: 'b', label: 'Box' },
    { key: 'h', label: /set hint/i },
    { key: 'r', label: 'Rarity' },
    { key: 'f', label: 'Finish' },
    { key: 'g', label: 'Game' },
    { key: 'v', label: 'Camera' },
    { key: 'o', label: 'Rotation' },
    { key: 't', label: 'Trigger' },
  ]

  // DOCUMENT-relative, not viewport-relative: opening a field low on the page (Set hint,
  // Rarity, ... on a phone, order 5-6 behind the shutter's own order 2) can scroll it into
  // view, and a scroll moves every element's VIEWPORT rect without moving anything in the
  // page's own layout — the opposite of what D313 is about. `getBoundingClientRect().top +
  // scrollY` is stable across a scroll; `boundingBox()` alone is not.
  const docRect = () =>
    shutter(page).evaluate((el) => {
      const r = el.getBoundingClientRect()
      return { x: r.left + window.scrollX, y: r.top + window.scrollY, width: r.width, height: r.height }
    })

  // Both widths the owner named: 1440 desktop, 390 phone — the shutter's own row reflows
  // between them (D205's tab bar, the phone's single column), so each gets its own baseline.
  for (const width of [1440, 390]) {
    if (phoneOff(width)) continue
    await setViewport(page, { width, height: width === 1440 ? 900 : 844 })
    const baseline = await docRect()

    for (const field of fields) {
      await page.keyboard.press(field.key)
      await expect(page.locator('.capture-open').filter({ hasText: field.label })).toBeVisible()
      const opened = await docRect()
      expect(opened, `${width}px, ${field.label} open`).toEqual(baseline)
      await page.keyboard.press('Escape')
      await expect(page.locator('.capture-open')).toHaveCount(0)
    }
  }
})

/* ------------------------------------------------------------------------------------------
 * UX-138: every field agrees on where focus goes when it opens — the body's own first
 * control. Box and Set hint already focused their text entry; this is the fields that used to
 * open with focus left on the body.
 * ------------------------------------------------------------------------------------------ */

test('every field puts focus on its own first control when it opens, not the body', async ({
  page,
}) => {
  await open(page, { box: 3, bid: 23 }, GAMES, HAND_BOXES)
  const rigSummary = page.locator('.capture-rig-summary')
  if ((await rigSummary.getAttribute('aria-expanded')) === 'false') await rigSummary.click()

  const fields: readonly { key: string; label: string | RegExp }[] = [
    { key: 'r', label: 'Rarity' },
    { key: 'f', label: 'Finish' },
    { key: 'g', label: 'Game' },
    { key: 'v', label: 'Camera' },
    { key: 'o', label: 'Rotation' },
    { key: 't', label: 'Trigger' },
  ]

  for (const field of fields) {
    await page.keyboard.press(field.key)
    const body = page
      .locator('.capture-open')
      .filter({ hasText: field.label })
      .locator('.capture-open-body')
    await expect(body).toBeVisible()
    // Focus is somewhere inside the open body, not on `document.body` (the pre-fix state)
    // and not stuck on the row that opened it.
    const focusedInBody = await body.evaluate(
      (node) => node.contains(document.activeElement) && document.activeElement !== document.body,
    )
    expect(focusedInBody, `${field.label} focus`).toBe(true)
    await page.keyboard.press('Escape')
    await expect(page.locator('.capture-open')).toHaveCount(0)
  }
})

/* THE VIEWFINDER PANEL HUGS ITS PORTRAIT FRAME (owner, 2026-09-28: "oddly too square for a
   capturing that's done in a portrait view"). The frame is 9:16 and height-bound; the panel was a
   1fr track that left 50px+ of dead dark on each side at desktop. Measured at rest, in one frame.
   At phone width (390, 375) the panel hugs the frame TOO and sits BESIDE the last-capture photo
   in one row (owner, 2026-09-28, picked from a mockup), so each shot is checked without a scroll. */
test('the stage panel hugs the portrait frame: no dead side bands', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await open(page)
  for (const [width, height] of [
    [1440, 900],
    [1280, 800],
    [1100, 900],
    [820, 1100],
    [390, 844],
    [375, 812],
  ] as const) {
    if (phoneOff(width)) continue
    await setViewport(page, { width, height })
    let last = ''
    await expect
      .poll(async () => {
        const now = JSON.stringify(
          await page.evaluate(() => {
            const box = (sel: string) => {
              const r = document.querySelector(sel)!.getBoundingClientRect()
              return {
                w: Math.round(r.width),
                h: Math.round(r.height),
                l: Math.round(r.left),
                r: Math.round(r.right),
                t: Math.round(r.top),
                b: Math.round(r.bottom),
              }
            }
            return {
              stage: box('.capture-stage'),
              frame: box('.capture-frame-live'),
              last: box('.capture-last'),
              scrollW: document.documentElement.scrollWidth,
            }
          }),
        )
        const still = now === last
        last = now
        return still
      })
      .toBe(true)
    type Box = { w: number; h: number; l: number; r: number; t: number; b: number }
    const { stage, frame, last: lastBox, scrollW } = JSON.parse(last) as {
      stage: Box
      frame: Box
      last: Box
      scrollW: number
    }
    // The 104px (101px on a phone, whose head, foot and padding are tighter) head + foot + padding constant in CaptureScreen.css (`--cap-stage-w`).
    expect(Math.abs(stage.h - frame.h - (width < 768 ? 101 : 104)), `overhead at ${width}x${height}`).toBeLessThanOrEqual(2)
    // Still a 9:16 portrait frame, within a pixel of rounding.
    expect(Math.abs(frame.w / frame.h - 9 / 16)).toBeLessThan(0.01)
    // Tablet and phone: the panel is the frame plus its 16px padding each side.
    if (width >= 1280) {
      // The desktop panel flexes with the sidebar (the demo's behaviour): the frame stays centred in it.
      expect(Math.abs(frame.l - stage.l - (stage.r - frame.r)), `frame centred at ${width}x${height}`).toBeLessThanOrEqual(2)
    } else {
      expect(stage.w - frame.w, `${width}x${height}`).toBeLessThanOrEqual(40)
    }
    if (width < 768) {
      // BESIDE: the last-capture panel starts where the stage ends and shares its rows, and
      // nothing scrolls sideways.
      expect(lastBox.l, `last starts right of the stage at ${width}`).toBeGreaterThanOrEqual(stage.r)
      expect(Math.abs(lastBox.t - stage.t), `same top at ${width}`).toBeLessThanOrEqual(2)
      expect(Math.abs(lastBox.b - stage.b), `same height at ${width}`).toBeLessThanOrEqual(2)
      expect(lastBox.w, `last has room at ${width}`).toBeGreaterThanOrEqual(120)
      expect(scrollW, `no sideways scroll at ${width}`).toBeLessThanOrEqual(width)
    }
  }
})

/* ux-w2 B2 (D211). Asserts that with no box chosen, the Setup panel does not repeat the stage's Camera control
   or the Shooting group's Box select. The sentence that says why stays. Add divider stays where it is. */
test('ux-w2 B2: with no box chosen, the Setup panel repeats neither the Camera control nor the Box select', async ({ page }) => {
  await open(page)
  const setup = page.getByRole('group', { name: /^setup$/i })
  await expect(setup, 'the Setup panel is drawn, so the absences below are not vacuous').toBeVisible()
  await expect(setup.getByRole('button', { name: /^camera$/i }), 'no Camera control in Setup').toHaveCount(0)
  await expect(setup.getByRole('button', { name: /^box$/i }), 'no Box select in Setup').toHaveCount(0)
  await expect(setup, 'the sentence that says why is kept').toContainText(/box/i)
})

/* ux-wave1 B1. With no box picked, Capture is off, and the button alone does not say why. The reason must
   be tied to the disabled button: the button's own aria-describedby must resolve to text that names the
   box. A reason that sits elsewhere on the screen (the Box field's own line, for one) does not count. */
test('ux-wave1: with no box chosen, the disabled Capture button is described by a reason that names the box', async ({ page }) => {
  await open(page)
  const shutter = page.locator('.capture-shutter')
  await expect(shutter).toBeVisible()
  await expect(shutter).toBeDisabled()
  const described = await shutter.evaluate((btn) =>
    (btn.getAttribute('aria-describedby') ?? '')
      .split(/\s+/)
      .filter(Boolean)
      .map((id) => document.getElementById(id)?.textContent?.trim() ?? ''),
  )
  expect(described.length, 'the disabled Capture button has an aria-describedby reason').toBeGreaterThan(0)
  expect(described.some((text) => /box/i.test(text)), `the described reason names the box (reads ${JSON.stringify(described)})`).toBe(true)
})

/* A PRODUCT CLAIM BELONGS TO THE PRODUCT GAME, can be seen there and can be cleared there. */
const WITH_CODES = {
  ...GAMES,
  games: [GAMES.games[0]!, { ...GAMES.games[0]!, key: 'pokemon_code', display: 'Code cards' }],
}

const storedProduct = async (page: Page) => (await storedSetup(page))?.product ?? null

test('P then a number on a game that is not the product game claims no product', async ({ page }) => {
  await open(page, { game: 'pokemon' }, WITH_CODES)
  await page.keyboard.press('p')
  await page.keyboard.press('1')
  await afterPaint(page)
  expect(await storedProduct(page), 'a sealed product was claimed with no row to show it').toBeNull()
})

test('control: on the product game P then a number claims the product', async ({ page }) => {
  await open(page, { game: 'pokemon_code' }, WITH_CODES)
  await page.keyboard.press('p')
  await page.keyboard.press('1')
  await expect.poll(() => storedProduct(page)).toBe('booster')
})

test('a change of game drops the product claim', async ({ page }) => {
  await open(page, { game: 'pokemon_code', product: 'booster' }, WITH_CODES)
  await expect.poll(() => storedProduct(page)).toBe('booster')
  await page.keyboard.press('g')
  await page.keyboard.press('1')
  await expect.poll(async () => (await storedSetup(page))?.game).toBe('pokemon')
  await expect.poll(() => storedProduct(page), { message: 'the claim rode on to the next game' }).toBeNull()
})

test('a stored product claim under another game is dropped on load', async ({ page }) => {
  await open(page, { game: 'pokemon', product: 'booster' }, WITH_CODES)
  await expect.poll(() => storedProduct(page), { message: 'an unseen claim stayed on the Pokémon stack' }).toBeNull()
})

test('a product picked with the mouse closes its list, and the note names no lanes', async ({ page }) => {
  await open(page, { game: 'pokemon_code' }, WITH_CODES)
  await page.keyboard.press('p')
  const option = page.locator('.capture-opt').filter({ hasText: /Booster pack/ })
  await expect(option).toBeVisible()
  await expect(page.locator('.capture-open')).not.toContainText(/channel lanes/i)
  await option.click()
  await expect.poll(() => storedProduct(page)).toBe('booster')
  await expect(option, 'the list stayed open after the pick').toHaveCount(0)
})

/* ENTER ON A NUMBER TAKES THAT NUMBER, never a box whose number only holds it. */
test('Enter on a box number with no such box makes that box, not the one that contains the digit', async ({ page }) => {
  // Ten boxes hold the digit, one more than the list draws, so its note about Enter is on screen.
  const fourteen = {
    boxes: [14, 24, 34, 40, 41, 42, 43, 44, 45, 46].map((box) => ({
      ...HAND_BOXES.boxes[0]!, box, bid: 100 + box, name: box === 14 ? 'Fourteen' : `Drawer ${box}`,
    })),
  }
  await open(page, undefined, GAMES, fourteen)
  const made: unknown[] = []
  await page.route(/\/boxes$/, (route) => {
    if (route.request().method() !== 'POST') return route.fallback()
    made.push(route.request().postDataJSON())
    return route.fulfill({
      status: 201,
      contentType: 'application/json',
      body: JSON.stringify({ ...HAND_BOXES.boxes[0]!, box: 4, bid: 44, name: null, fill: 0, cards: 0, on_hand: 0, next_index: 1, sections_detail: [] }),
    })
  })
  await page.keyboard.press('b')
  await expect(page.locator('.capture-opt').filter({ hasText: /Fourteen/ })).toBeVisible()
  await page.keyboard.type('4')
  await expect(page.locator('.capture-entrymeta'), 'the readout is of a box Enter does not take').toHaveText('New box')
  await expect(page.locator('.capture-opennote').filter({ hasText: 'boxes match' })).toContainText('press Enter to make Box 4')
  await page.keyboard.press('Enter')
  await expect.poll(async () => (await storedSetup(page))?.box, { message: 'Enter took box 14 for a typed 4' }).toBe(4)
  expect(made).toEqual([{ box: 4 }])
})

/* A FAILED READ SAYS SO AND OFFERS TO ASK AGAIN. */
const ASK_AGAIN = /ask again|try again|read again|retry/i

for (const [width, height] of [
  [1440, 900],
  [820, 1180],
] as const) {
  test(`a box list that cannot be read says so in view, and asking again fills it, at ${width}`, async ({ page }) => {
    await setViewport(page, { width, height })
    const many = {
      boxes: Array.from({ length: 9 }, (_, i) => ({ ...HAND_BOXES.boxes[0]!, box: i + 1, bid: 200 + i, name: `Drawer ${i + 1}` })),
    }
    let readsOut = 0
    const isRead = (r: { url: () => string; method: () => string }) => r.method() === 'GET' && /\/boxes$/.test(r.url())
    page.on('request', (r) => void (readsOut += isRead(r) ? 1 : 0))
    page.on('requestfinished', (r) => void (readsOut -= isRead(r) ? 1 : 0))
    await open(page, undefined, GAMES, many)
    // A read still open when `b` is pressed is joined, not sent again, so the failing route below is never asked.
    await afterPaint(page)
    await expect.poll(() => readsOut).toBe(0)
    let fail = true
    await page.route(/\/boxes$/, (route) =>
      fail
        ? route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ error: { code: 'server_error', message: 'The server failed.' } }) })
        : route.fallback(),
    )
    await page.keyboard.press('b')
    const again = page.getByRole('button', { name: ASK_AGAIN })
    await expect(again, 'the failed box read said nothing').toBeVisible()
    // In view at rest, with no scroll of the list.
    await expect(again).toBeInViewport({ ratio: 1 })
    fail = false
    await again.click()
    await expect(again).toHaveCount(0)
  })
}

test('a set list the app did not answer is not blamed on TCGplayer, and is asked for again', async ({ page }) => {
  let fail = true
  await page.route(/\/tcg\/sets/, (route) =>
    fail
      ? route.abort('connectionrefused')
      : route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(RIFTBOUND_SETS) }),
  )
  await open(page)
  const refused = page.waitForEvent('requestfailed', (r) => /\/tcg\/sets/.test(r.url()))
  await page.keyboard.press('h')
  await refused
  const field = page.locator('.capture-open')
  await expect(field).toContainText(/could ?n[o\u2019']t|did ?n[o\u2019']t|not answer|failed/i)
  await expect(field, 'the app not answering was blamed on TCGplayer').not.toContainText('TCGplayer could not be reached')
  fail = false
  await page.keyboard.press('Escape')
  await page.locator('h1').first().click()
  await page.keyboard.press('h')
  await expect
    .poll(() => page.locator('#capture-set-names option').count(), { message: 'the failed list was kept for good' })
    .toBeGreaterThan(0)
})

test('a camera error the app does not know reads as a sentence with a next step', async ({ page }) => {
  // The canvas camera lists one device, then its stream refuses with an error name the app has no sentence for.
  await installCanvasCamera(page)
  await page.addInitScript(() => {
    const media = navigator.mediaDevices as unknown as { getUserMedia: () => Promise<MediaStream> }
    media.getUserMedia = async () => {
      throw new Error('Could not start video source')
    }
  })
  await open(page)
  await page.keyboard.press('v')
  await page.getByLabel('Rig').getByRole('button', { name: 'Connect' }).click()
  await page.locator('.capture-opt').filter({ hasText: /Canvas Cam Link/ }).click()
  const said = page.locator('.capture-frame-body, .capture-refused').filter({ hasText: /camera did not open/i }).first()
  await expect(said).toBeVisible()
  await expect(said, "the browser's raw words are on screen").not.toContainText('Could not start video source')
  await expect(said).toContainText(/reopen|unplug/i)
})

/* THE STAGE IS DARK IN EVERY THEME, so the words on its chips take light inks in every theme. Each pill tone is
 * put in the lamp row beside the real lamps, because one capture does not reach all five. */
for (const theme of ['light', 'dark', 'abyssal-bloom', 'carnival-midway'] as const) {
  test(`every chip on the camera stage can be read in the ${theme} theme`, async ({ page }) => {
    await page.addInitScript((id) => {
      /* eslint-disable-next-line no-restricted-syntax -- seeds the theme's own device key (deviceMemory.ts) */
      window.localStorage.setItem('banchi.theme', id)
    }, theme)
    await open(page)
    const root = page.locator('html')
    if (theme === 'light') await expect(root, 'scope: the light theme is drawn').not.toHaveAttribute('data-theme', 'dark')
    else await expect(root, 'scope: a dark theme is drawn').toHaveAttribute('data-theme', 'dark')
    await expect(page.locator('.capture-lamps .capture-lamp')).toHaveCount(2)

    const thin = await page.locator('.capture-stage').evaluate((stage) => {
      const lamps = stage.querySelector('.capture-lamps')!
      for (const tone of ['accent', 'ok', 'warn', 'danger', 'live']) {
        const probe = document.createElement('span')
        probe.className = `bn-pill bn-pill-${tone} capture-lamp`
        probe.textContent = `probe ${tone}`
        lamps.appendChild(probe)
      }
      const canvas = document.createElement('canvas')
      canvas.width = canvas.height = 1
      const ink = canvas.getContext('2d', { willReadFrequently: true })!
      /* The colors painted one over the next, as the screen does; read back as the pixel they leave. */
      const painted = (...colors: string[]) => {
        ink.clearRect(0, 0, 1, 1)
        for (const color of colors) {
          ink.fillStyle = color
          ink.fillRect(0, 0, 1, 1)
        }
        return [...ink.getImageData(0, 0, 1, 1).data.slice(0, 3)]
      }
      const light = (rgb: number[]) => {
        const [r, g, b] = rgb.map((v) => (v / 255 <= 0.04045 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4))
        return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!
      }
      const grounds = ['--vf-bg', '--vf-bg-2'].map((name) => {
        const swatch = document.createElement('i')
        swatch.style.color = `var(${name})`
        stage.appendChild(swatch)
        const color = getComputedStyle(swatch).color
        swatch.remove()
        return color
      })
      return [...lamps.children].flatMap((chip) => {
        const style = getComputedStyle(chip)
        const ratio = Math.min(
          ...grounds.map((ground) => {
            const under = light(painted(ground, style.backgroundColor))
            const over = light(painted(ground, style.backgroundColor, style.color))
            return (Math.max(under, over) + 0.05) / (Math.min(under, over) + 0.05)
          }),
        )
        return ratio < 4.5 ? [`${chip.textContent?.trim()} ${ratio.toFixed(2)}`] : []
      })
    })
    expect(thin.join(', '), 'words under 4.5:1 on the dark viewfinder').toBe('')
  })
}

/* THE BOX UNDER THE VIEWFINDER IS NAMED WHOLE, in either trigger mode, and the Tuning chip gives way first,
 * down to its press. At 1440 the stage is held at 360px with a row's name and a three-digit next card: there
 * the box needs more than 60% of the foot while the foot still has room for it beside the press. */
const ROW_BOXES = {
  boxes: HAND_BOXES.boxes.map((row) =>
    row.box === 3
      ? {
          ...row, name: 'BOX 2 ROW 11', fill: 749, next_index: 750, cards: 749, on_hand: 749,
          sections_detail: [{ section: 1, start: 1, end: 749, count: 749 }],
        }
      : row,
  ),
}

for (const width of [1440, 820] as const) {
  test(`in Motion the box's name under the viewfinder is not cut (${width})`, async ({ page }) => {
    const wide = width === 1440
    const boxName = 'BOX 2 ROW 11'
    await setViewport(page, { width, height: 900 })
    await installCanvasCamera(page)
    await open(page, { box: 3, bid: 23 }, GAMES, ROW_BOXES, { probe: false })
    await connectCanvasCamera(page)
    if (wide) {
      const stage = page.locator('.capture-stage')
      await stage.evaluate((el: HTMLElement) => {
        el.style.width = '360px'
      })
      await expect.poll(async () => (await stage.boundingBox())!.width, { message: 'scope: the stage is 360px' }).toBe(360)
    }

    const name = page.locator('.capture-foot-box-name')
    const press = page.locator('.capture-tuning > summary')
    const whole = async (mode: string) => {
      await expect(name).toHaveText(boxName)
      await expect.soft(page.locator('.capture-stage-foot'), `the foot says a next card in ${mode}`).not.toContainText(/next card/i)
      await expect
        .poll(() => name.evaluate((el) => el.scrollWidth - el.clientWidth), { message: `the box name is cut in ${mode}` })
        .toBeLessThanOrEqual(0)
      // Manual has nothing to tune, so no press (its own case below).
      if (mode === 'Manual') return
      await expect(press, `the Tuning press is gone in ${mode}`).toBeVisible()
      const squeezed = await press.evaluate((summary) => {
        const right = summary.getBoundingClientRect().right
        const chevron = summary.querySelector('.capture-chev')!.getBoundingClientRect()
        const icons = [...summary.querySelectorAll(':scope > .bn-icon')].map((icon) => icon.getBoundingClientRect().width)
        return chevron.right > right || icons.some((size) => size < 12)
      })
      expect(squeezed, `the Tuning press is squeezed in ${mode}`).toBe(false)
    }

    // The trigger's marker stands in the rig's rows, so the rig is opened before it is read.
    const rig = page.locator('.capture-rig-summary')
    if ((await rig.getAttribute('aria-expanded')) === 'false') await rig.click()
    await expect(page.locator('.capture-trigger'), 'scope: Manual is on').toHaveAttribute('data-trigger', /^manual/)
    await whole('Manual')
    await page.getByRole('button', { name: /Trigger/ }).click()
    await page.getByRole('button', { name: 'motion', exact: true }).click()
    await page.keyboard.press('Escape')
    await expect(page.locator('.capture-trigger'), 'scope: Motion is on').toHaveAttribute('data-trigger', 'motion')
    await expect(page.locator('.capture-tuning-sum'), 'scope: the Tuning chip has its readout').toContainText('armed')
    await whole('Motion')
  })
}

test('Manual draws no Tuning press, and Motion does', async ({ page }) => {
  await open(page, { box: 3, bid: 23 }, GAMES, HAND_BOXES, { probe: false })
  const rig = page.locator('.capture-rig-summary')
  if ((await rig.getAttribute('aria-expanded')) === 'false') await rig.click()
  await expect(page.locator('.capture-trigger'), 'scope: Manual is on').toHaveAttribute('data-trigger', /^manual/)
  const press = page.locator('.capture-tuning > summary')
  await expect.soft(press, 'Manual draws a press that opens an empty bar').toBeHidden()
  await page.getByRole('button', { name: /Trigger/ }).click()
  await page.getByRole('button', { name: 'motion', exact: true }).click()
  await expect(page.locator('.capture-trigger'), 'scope: Motion is on').toHaveAttribute('data-trigger', 'motion')
  await expect(press, 'Motion lost its Tuning press').toBeVisible()
})

/* THE CHOICE GROUPS OF THE RIG AND THE STACK ARE ROWS OF PRESSES. Each choice stands inside its group, beside
 * the others, and nothing is painted over its middle. */
for (const width of [1440, 820] as const) {
  test(`each Finish, Rotation and Trigger choice is whole and takes its own press (${width})`, async ({ page }) => {
    await setViewport(page, { width, height: 900 })
    await open(page)
    const rig = page.locator('.capture-rig-summary')
    if ((await rig.getAttribute('aria-expanded')) === 'false') await rig.click()
    for (const [key, group] of [['f', 'Finish'], ['o', 'Rotation'], ['t', 'Trigger']] as const) {
      await page.keyboard.press(key)
      const track = page.getByRole('group', { name: group })
      await expect(track, `scope: ${group} is open`).toBeVisible()
      await track.scrollIntoViewIfNeeded()
      await settleAnimations(page)
      const broken = await track.evaluate((el) => {
        const out: string[] = []
        const frame = el.getBoundingClientRect()
        const cells = [...el.querySelectorAll('button')].map((cell) => ({ cell, box: cell.getBoundingClientRect() }))
        cells.forEach(({ cell, box }, i) => {
          const word = cell.textContent ?? ''
          if (box.left < frame.left - 1 || box.right > frame.right + 1 || box.top < frame.top - 1 || box.bottom > frame.bottom + 1)
            out.push(`${word} stands outside the group`)
          if (cell.scrollWidth > cell.clientWidth + 1) out.push(`${word} is cut`)
          if (cells.slice(i + 1).some(({ box: other }) => box.right > other.left + 1 && other.right > box.left + 1 && box.bottom > other.top + 1 && other.bottom > box.top + 1))
            out.push(`${word} lies on a later choice`)
          // A knob painted over a choice is the group's own box at that point.
          for (const f of [0.15, 0.5, 0.85]) {
            const hit = document.elementFromPoint(box.left + box.width * f, box.top + box.height / 2)
            if (hit === null || !cell.contains(hit)) out.push(`${word} is covered`)
          }
        })
        if (getComputedStyle(el, '::after').content !== 'none') out.push('a switch knob is painted on the group')
        return [...new Set(out)]
      })
      expect.soft(broken, `${group}: the choices`).toEqual([])
      await page.keyboard.press('Escape')
      await expect(track).toHaveCount(0)
    }
  })
}

/* A SET LIST THAT CAME BACK WITH A REASON IS ASKED FOR AGAIN BY A PRESS. `do_tcg_sets` answers 200 with no sets
 * and its reason, and it caches no refusal, so a second read can answer. */
test('a set list the portal refused can be asked for again', async ({ page }) => {
  let reads = 0
  await page.route(/\/tcg\/sets/, (route) => {
    reads += 1
    const body = reads === 1
      ? { game: 'pokemon', sets: [], reason: 'tcg_unreachable', message: 'TCGplayer could not be reached.' }
      : { game: 'pokemon', sets: [{ name: 'SV09: Journey Together' }], aliases: {}, reason: null }
    return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) })
  })
  await open(page)
  await page.keyboard.press('h')
  await expect(hintNote(page), 'scope: the reason is said').toContainText('TCGplayer could not be reached')
  await page.getByRole('button', { name: 'Ask again' }).click({ timeout: 5_000 })
  await expect.poll(() => reads, { message: 'Ask again read nothing' }).toBe(2)
  await expect(page.locator('.capture-open'), 'the reason stands after a good read').not.toContainText('could not be reached')
})

/* THE OPEN SET HINT FIELD IS LOW ON THE PAGE, and its note arrives after it opens. */
for (const size of [{ width: 1440, height: 900 }, { width: 820, height: 1180 }] as const) {
  test(`the open Set Hint field shows its note on screen (${size.width})`, async ({ page }) => {
    await routeSets(page, RIFTBOUND_SETS)
    await setViewport(page, size)
    await open(page, { box: 3, bid: 23 }, NEEDS_HINT, HAND_BOXES)
    await page.keyboard.press('h')
    const note = hintNote(page)
    await expect(note, 'scope: the note is drawn').toContainText('needs one')
    await expect(note, 'the note opens off screen').toBeInViewport({ ratio: 1 })
  })
}

/* EACH OF THESE WORDS NAMES ITS THING ONCE. */
test('the Trigger, the Rig and the clear press each say what they are', async ({ page }) => {
  await installCanvasCamera(page)
  await open(page, { box: 3, bid: 23 }, GAMES, HAND_BOXES, { probe: false })
  await connectCanvasCamera(page)
  await expect.soft(page.getByRole('button', { name: 'Clear Setup', exact: true }), 'the clear press does not name what it clears').toBeVisible()
  const rig = page.locator('.capture-rig-summary')
  if ((await rig.getAttribute('aria-expanded')) === 'false') await rig.click()
  // The canvas camera is 640 by 360, under what a card needs.
  await expect.soft(page.getByRole('region', { name: 'Rig' }), 'a low stream is not said to be low').toContainText(/640\s*[×x]\s*360\D*too low/i)
  await page.keyboard.press('t')
  const field = page.locator('.capture-open')
  await expect(field, 'scope: the Trigger field is open').toContainText('Manual')
  await expect.soft(field.getByRole('button', { name: /^key$/i }), 'the Manual choice is called Key').toHaveCount(0)
  await expect.soft(field.getByRole('button', { name: /^manual$/i }), 'no choice is called Manual').toHaveCount(1)
  const fires = (await field.innerText()).match(/C fires/g)?.length ?? 0
  expect.soft(fires, '"C fires" is not said exactly once').toBe(1)
})

/* A LOW STREAM IS SAID UNDER THE CAMERA'S NAME, so the name keeps the row's width and the row its height. */
for (const size of [{ width: 1440, height: 900 }, { width: 820, height: 1180 }] as const) {
  test(`a low stream does not cut the camera name, and the Camera row keeps its height (${size.width})`, async ({ page }) => {
    await installCanvasCamera(page)
    await setViewport(page, size)
    await open(page, { box: 3, bid: 23 }, GAMES, HAND_BOXES, { probe: false })
    await connectCanvasCamera(page)
    const rig = page.locator('.capture-rig-summary')
    if ((await rig.getAttribute('aria-expanded')) === 'false') await rig.click()
    const rows = page.getByRole('region', { name: 'Rig' }).locator('.capture-row')
    const camera = rows.filter({ hasText: 'Canvas Cam Link' })
    await expect(camera, 'scope: the stream is said to be low').toContainText(/too low/i)
    const cut = await camera.locator('.capture-val-name').evaluate((el) => el.scrollWidth - el.clientWidth)
    expect.soft(cut, 'the camera name is cut').toBeLessThanOrEqual(0)
    const height = async (row: typeof camera) => (await row.boundingBox())!.height
    expect.soft(await height(camera), 'the Camera row grew past the Rotation row').toBeCloseTo(await height(rows.filter({ hasText: 'Rotation' })), 0)
  })
}

/* THE ROW'S OWN SWITCH IS A TRACK ON AN EMPTY SPAN, not the kit's checkbox switch: no edge, and one knob. */
test('the Background Match row draws its switch track at 14 by 8, with no edge and no second knob', async ({ page }) => {
  await open(page)
  const rig = page.locator('.capture-rig-summary')
  if ((await rig.getAttribute('aria-expanded')) === 'false') await rig.click()
  const track = page.getByRole('switch', { name: /Background Match/ }).locator('span.bn-switch')
  await expect(track, 'scope: the switch state is read and its track is drawn').toBeVisible()
  await settleAnimations(page)
  const drawn = await track.evaluate((el: HTMLElement) => ({
    size: [el.offsetWidth, el.offsetHeight],
    border: getComputedStyle(el).borderTopWidth,
    before: getComputedStyle(el, '::before').content,
  }))
  expect.soft(drawn.size, 'the track is not 14 by 8').toEqual([14, 8])
  expect.soft(drawn.border, 'the track wears an edge').toBe('0px')
  expect(drawn.before, 'the track draws a second knob').toBe('none')
})

/* BELOW 1280px CAPTURE'S TOASTS SHARE ONE CELL, AND A RECEIPT'S UNDO CAN RUN OUT OF TIME. Over a dialog it must
 * not stand behind a newer toast, so the press at its own center has to reach it. */
test('below 1280px, over a Capture dialog, a receipt’s Undo is not behind a newer toast', async ({ page }) => {
  await setViewport(page, { width: 820, height: 1180 })
  await open(page, { box: 3, bid: 23, setHint: 'MEG', finish: ['normal'] }, GAMES, HAND_BOXES)
  await page.getByRole('button', { name: 'Clear' }).click()
  await expect(page.getByRole('alertdialog').getByRole('button', { name: 'Cancel' }), 'scope: the dialog is up').toBeFocused()
  await raiseReceipt(page)
  await raiseRefusal(page)

  const undo = page.locator('.bn-toasts .bn-toast-receipt button.bn-toast-action')
  await expect(undo).toHaveCount(1)
  await expect
    .poll(
      () =>
        undo.evaluate((button) => {
          const box = button.getBoundingClientRect()
          const at = document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2)
          return at !== null && button.contains(at) ? 'Undo' : (at?.closest('.bn-toast')?.textContent ?? at?.nodeName)
        }),
      { message: 'something stands on the receipt’s Undo' },
    )
    .toBe('Undo')
})
