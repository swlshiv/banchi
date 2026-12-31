// Protects: no user-visible string on a screen speaks in the first person (R4, R4a), and every label, heading, button, tab, nav link, column header and chip takes Chicago Title Case (R5).
// Governs: DESIGN.md "Copy rules" (R4, R4a, R5), D196, D284, D173
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { test, expect, type Page } from '@playwright/test'
import ts from 'typescript'

import { settleFonts } from './fontsReady'
import { card, sealEveryTest } from './shell'
import { POPULATED_ROUTE_SEEDS, line, order, payloadOf, seedPopulatedCodes, severalOrdersWalkPlan } from './routeFixtures'
import { sweepEveryRoute } from './routeSweep'
import { setViewport } from './phoneSwitch'
import { casingProblems, fieldLabelProblems, isSentence, isSpokenSentences, labelsOf, sentenceProblems, spokenNameProblems, statProblems, stripTyped, voiceHits } from './copyRules'

/* ONE SWEEP, TWO CHECKS (D284, the shape `text-checks.spec.ts` set). Each screen is opened ONCE by
 * `routeSweep.ts:sweepEveryRoute`, the same owner routes and the same populated store the text checks
 * read. The Fulfiller's `#/fulfillment` is NOT in that sweep (`routeExclusions.ts` excludes it for the
 * text checks), so it is read here after the sweep, at 1440 only. The kit, `#/gallery`, stays out.
 *
 * WHAT IS READ. Each screen's landing state, as the browser draws it: every rendered text node
 * (sidebar, bars and view), plus every rendered `aria-label`, `title`, `placeholder` and `alt`. A control's
 * labels are every line that carries a letter, is not a key cap and is not a sentence (`copyRules.ts:labelsOf`), so a tile's
 * figure above its label is skipped, and a stat label (`dt`) is read as a label. Four states the landing
 * sweep never builds are read after it (the two Review states and the two Pricing send states, see
 * `MATCH_SWEEP`). A sheet,
 * modal, toast or palette is NOT opened, so its copy is not read. Key caps (`kbd`, the chord letters the
 * rail draws) and machine strings (`.bn-mono`, `code`) are NOT prose, so the voice check skips them.
 *
 * THE RULES LIVE IN `copyRules.ts`, one home. The browser sends raw strings in; Node classifies them.
 *
 *   copy-voice   R4, R4a. A visible line or an attribute holds "I", "my", "me" or "mine" as a whole word.
 *                Pending list `copy-voice-allow.json`: route -> finding -> lane.
 *   copy-casing  R5. A heading, title, button, tab, radio option, nav link, column header or chip is not
 *                Chicago Title Case. Skipped: prose (text nodes and description lines), anything inside `.bn-mono`,
 *                `code` or `kbd`, anything CSS draws in uppercase, a value under a `data-typed` marker, and numbers or units.
 *                Pending list `copy-casing-allow.json`: route -> finding -> lane.
 *
 * A PENDING ENTRY EXCUSES ONE FINDING AND NO OTHER, and an entry that matches nothing this run is STALE
 * and red until deleted, so each list only shrinks. Both lists start EMPTY: the sweep in a later lane
 * fixes the strings, not the list.
 *
 * THE RECEIPT. Every run writes `.serve/copy-checks.json`: the offender counts, the ten most common
 * texts, and the full casing list. It gates nothing. It is what a reader needs to count the work.
 */

const HERE = dirname(fileURLToPath(import.meta.url))
const ROOT = resolve(HERE, '..', '..')
const RECEIPT_PATH = resolve(ROOT, '.serve', 'copy-checks.json')

/* THE SCREEN'S HASH, READ FROM App.tsx's ROUTES TABLE AT RUN TIME. A screen named here must have a row in that table, or this
 * throws. Reading the table (not the nav strip) keeps this a read: the nav is only reachable by navigating to Home, which would
 * move the page in the middle of a state. A name is the route's path without its slash (`review`); `''` is Home. */
const APP_TSX = resolve(HERE, '..', 'src', 'App.tsx')
function hashOf(name: string): string {
  const wanted = name === '' ? '/' : `/${name}`
  const file = ts.createSourceFile(APP_TSX, readFileSync(APP_TSX, 'utf8'), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX)
  for (const statement of file.statements) {
    if (!ts.isVariableStatement(statement)) continue
    for (const decl of statement.declarationList.declarations) {
      const table = decl.initializer
      if (!ts.isIdentifier(decl.name) || decl.name.text !== 'ROUTES' || table === undefined || !ts.isArrayLiteralExpression(table)) continue
      for (const row of table.elements) {
        if (!ts.isObjectLiteralExpression(row)) continue
        for (const prop of row.properties) {
          if (ts.isPropertyAssignment(prop) && ts.isIdentifier(prop.name) && prop.name.text === 'path' && ts.isStringLiteral(prop.initializer) && prop.initializer.text === wanted) {
            return `#${wanted}`
          }
        }
      }
    }
  }
  throw new Error(`no ROUTES row with path ${wanted} in App.tsx`)
}

/** The one route the owner sweep does not read, opened here by hash. */
const FULFILLER = hashOf('fulfillment')
/** A floor on how much casing text the sweep found, so an empty read cannot pass green. */
const CASING_FLOOR = 20

type Allow = Record<string, Record<string, string>>

function readAllow(name: string): Allow {
  const { _about, ...rest } = JSON.parse(readFileSync(resolve(HERE, name), 'utf8')) as Allow & { _about?: string }
  void _about
  return rest
}

interface Attr {
  tag: string
  attr: string
  value: string
}

interface Casing {
  role: string
  // The control's visible lines, in order, as the browser draws them (innerText split on newlines, blanks dropped).
  lines: string[]
  // The text of each key cap (`kbd`) inside the control. A key cap is never the label (`H` before `Set hint`).
  keyCaps: string[]
  // The accessible name, read when no line is a label (an icon control with no visible text of its own).
  aria: string
  mono: boolean
  upper: boolean
  typed: boolean
  // The text of each data-typed element inside this control. That text is taken out of the label before the check.
  marked: string[]
  // Whether the control is a press: true for every control, and for a stat label (`dt`) only when a button or link holds it.
  // A stat label outside a press is a caption under a figure, and `statProblems` does not read it.
  press: boolean
  // For a field label (`label`): the control it names, `checkbox`, `radio`, `search`, `text`, `select` or '' when none. Read by
  // `copyRules.ts:fieldLabelProblems`, so a checkbox's option sentence is prose and a field label is graded.
  control: string
}

interface CopyScan {
  /** The body's rendered text, for the "drew text" floor only. */
  text: string
  /** Each rendered text node outside key caps (`kbd`), machine strings (`.bn-mono`) and `code`. */
  prose: string[]
  attrs: Attr[]
  casing: Casing[]
}

/** Runs INSIDE the page via `page.evaluate(scanCopy)`. It closes over nothing from this file, because
 *  `page.evaluate` sends the function by `toString()`. Every inner helper is declared here for that reason. */
function scanCopy(): CopyScan {
  const shown = (el: Element): boolean => {
    for (let node: Element | null = el; node; node = node.parentElement) {
      const style = getComputedStyle(node)
      if (style.display === 'none' || style.visibility === 'hidden') return false
    }
    return el.getClientRects().length > 0
  }

  // THE CONTROL A LABEL NAMES: its `control` (a wrapped or `for=` control), read as its input type. '' when it names none.
  const labelControlOf = (label: HTMLLabelElement): string => {
    const target = label.control
    if (target === null) return ''
    if (target instanceof HTMLInputElement) return target.type
    if (target instanceof HTMLSelectElement) return 'select'
    return 'text'
  }

  const roleOf = (el: Element): string | null => {
    const tag = el.tagName.toLowerCase()
    const role = el.getAttribute('role')
    if (el.matches('a.bn-nav-link')) return 'nav link'
    if (tag === 'a') return 'icon link'
    if (tag === 'th') return 'column header'
    if (role === 'tab') return 'tab'
    if (role === 'radio') return 'option'
    if (tag === 'button' || role === 'button') return 'button'
    if (tag === 'h1') return 'page title'
    if (tag === 'h2' || tag === 'h3') return 'heading'
    if (tag === 'label') return 'field label'
    if (tag === 'dt') return 'stat label'
    if (el.matches('[class*="title"]')) return 'title'
    if (el.matches('[class*="chip"]')) return 'chip'
    // A TILE'S LEAD IS ITS TITLE, a `<p>` the kit draws (`kit/index.tsx` Tile). Its class is `bn-tile-lead`, which holds no word
    // `title`, so the selector above does not reach it. It is graded as a sentence (`copyRules.ts:sentenceProblems`).
    if (el.matches('.bn-tile-lead')) return 'tile lead'
    return null
  }

  // THE VISIBLE LINES, WALKED. innerText glues inline siblings that have no whitespace between them (`SV commons`
  // then `Section 1` read as `SV commonsSection 1`), so this walk adds a space at each inline edge and a line break
  // at each block edge, the way innerText breaks lines, and skips what is not drawn.
  const linesOf = (root: HTMLElement): string[] => {
    let text = ''
    const walk = (node: Node): void => {
      if (node.nodeType === Node.TEXT_NODE) {
        text += node.textContent ?? ''
        return
      }
      if (!(node instanceof HTMLElement)) return
      // SPOKEN-ONLY TEXT AND DATA VALUES ARE NOT LABEL LINES: `.bn-sr` is read aloud and never drawn (a section title's count
      // clause), and `data-value` marks a figure beside a label (a box cell's `797 on hand`). Their text stays out of the lines.
      // THE ROOT IS NEVER SKIPPED: a candidate that is itself screen-reader text (`<h2 class="bn-sr">`) is still graded.
      // A PRESS'S DETAIL LINE (`.bn-set-op-detail`, the caption under a press such as `Can be undone`) is prose under the press, not
      // a label line: the press's own label (`.bn-set-op-label`) is what is graded.
      // A KIT STATE CAPTION (`.bn-thumb-none`, the `No Photo Found` line drawn over an image frame, aria-hidden) is prose too.
      if (node !== root && (node.classList.contains('bn-sr') || node.hasAttribute('data-value') || node.classList.contains('bn-set-op-detail') || node.classList.contains('bn-thumb-none'))) return
      const style = getComputedStyle(node)
      if (style.display === 'none' || style.visibility === 'hidden') return
      if (node.tagName === 'BR') {
        text += '\n'
        return
      }
      // innerText breaks a line only at block-level boxes, so every inline-level display (inline, inline-block, inline-flex) takes a space.
      const edge = style.display.startsWith('inline') || style.display === 'contents' ? ' ' : '\n'
      text += edge
      node.childNodes.forEach(walk)
      text += edge
    }
    walk(root)
    return text.split('\n').map((line) => line.replace(/\s+/g, ' ').trim()).filter((line) => line !== '')
  }

  const attrs: Attr[] = []
  for (const el of Array.from(document.querySelectorAll('[aria-label], [title], [placeholder], [alt]'))) {
    if (!shown(el)) continue
    for (const attr of ['aria-label', 'title', 'placeholder', 'alt']) {
      const value = (el.getAttribute(attr) ?? '').trim()
      if (value !== '') attrs.push({ tag: el.tagName.toLowerCase(), attr, value })
    }
  }

  const casing: Casing[] = []
  // THE ICON LINK. An icon control drawn as a link (`IconButton` with an `href`, such as the Fulfiller's
  // `Cards to pull` on Orders) is an `<a>`, not a button, so the list below must name it too.
  const candidates = document.querySelectorAll(
    'a.bn-nav-link, a[aria-label], th, [role="tab"], [role="radio"], button, [role="button"], h1, h2, h3, dt, label, [class*="title"], [class*="chip"], .bn-tile-lead',
  )
  for (const el of Array.from(candidates)) {
    const role = roleOf(el)
    if (role === null || !shown(el)) continue
    // THE LINES AND THE KEY CAPS ARE SENT; Node picks the label (`copyRules.ts:labelsOf`). A tile draws its figure
    // above its label, and a row draws its key cap before its name, so the first line is not always the label.
    const lines = linesOf(el as HTMLElement)
    const keyCaps = Array.from(el.querySelectorAll('kbd'), (key) => (key.textContent ?? '').replace(/\s+/g, ' ').trim()).filter((key) => key !== '')
    casing.push({
      role,
      lines,
      keyCaps,
      aria: (el.getAttribute('aria-label') ?? '').trim(),
      mono: el.closest('.bn-mono, code, kbd') !== null,
      upper: getComputedStyle(el).textTransform === 'uppercase',
      typed: el.matches('[data-typed]'),
      marked: Array.from(el.querySelectorAll('[data-typed]'), (m) => (m.textContent ?? '').replace(/\s+/g, ' ').trim()),
      press: el.tagName !== 'DT' || el.closest('button, [role="button"], a') !== null,
      control: el instanceof HTMLLabelElement ? labelControlOf(el) : '',
    })
  }

  // THE ICON TIP. An icon control's visible label is its `.bn-icon-tip`, a tooltip portaled into <body>. It
  // is always mounted and hidden until a hover, so the `shown` test above never reaches it. The control's
  // accessible name can differ from its label (`name` overrides the label), so the tip is read on its own.
  // Its key cap (`kbd`) is not part of the label.
  for (const tip of Array.from(document.querySelectorAll('.bn-icon-tip'))) {
    const text = Array.from(tip.childNodes)
      .filter((node) => !(node instanceof HTMLElement && node.tagName === 'KBD'))
      .map((node) => node.textContent ?? '')
      .join('')
      .replace(/\s+/g, ' ')
      .trim()
    if (text !== '') casing.push({ role: 'tooltip', lines: [text], keyCaps: [], aria: '', mono: false, upper: getComputedStyle(tip).textTransform === 'uppercase', typed: tip.matches('[data-typed]'), marked: [], press: true, control: '' })
  }

  const prose: string[] = []
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT)
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const parent = node.parentElement
    if (!parent || parent.closest('script, style, kbd, code, .bn-mono') !== null || !shown(parent)) continue
    const value = (node.textContent ?? '').replace(/\s+/g, ' ').trim()
    if (value !== '') prose.push(value)
  }

  return { text: document.body.innerText, prose, attrs, casing }
}

/** Runs INSIDE the page. Paints one first-person line into the view (the mutation for copy-voice). */
function paintVoiceDefect(): void {
  const line = document.createElement('p')
  line.textContent = 'Under my price'
  document.querySelector('.bn-view')?.appendChild(line)
}

/** Runs INSIDE the page. Paints one lower-case button into the view (the mutation for copy-casing). */
function paintCasingDefect(): void {
  const button = document.createElement('button')
  button.textContent = 'Show all'
  document.querySelector('.bn-view')?.appendChild(button)
}

/** Runs INSIDE the page. Paints a visible two-sentence button label (must fail) and an icon button whose spoken name is
 *  two sentences with no visible text (must pass). The mutation for the spoken-name rule. */
function paintSentenceDefect(): void {
  const visible = document.createElement('button')
  visible.textContent = 'Mark sold. Undo'
  const icon = document.createElement('button')
  icon.setAttribute('aria-label', 'Order: High to low. Press to reverse.')
  document.querySelector('.bn-view')?.append(visible, icon)
}

/** Runs INSIDE the page. Paints a tile lead in Title Case (the mutation for the tile-lead rule). It must go red. */
function paintLeadDefect(): void {
  const lead = document.createElement('p')
  lead.className = 'bn-tile-lead'
  lead.textContent = 'Every Card Is Priced'
  document.querySelector('.bn-view')?.appendChild(lead)
}

/** Runs INSIDE the page. Paints a button that holds a typed box name and one lower-case word (the mutation for the
 *  typed-descendant rule). The name is taken out; the lower-case word must still go red. */
function paintTypedDefect(): void {
  const button = document.createElement('button')
  const name = document.createElement('span')
  name.setAttribute('data-typed', '')
  name.textContent = 'SV commons'
  button.append(name, ' card')
  document.querySelector('.bn-view')?.appendChild(button)
}

/** Waits until the body's text holds still, for four samples 150ms apart. Fulfiller's screen has no
 *  `.bn-shell`, so `routeSweep.ts:openSettled` cannot be used for it. */
async function settleBody(page: Page, route: string): Promise<void> {
  await page.goto(`/${route}`)
  await settleFonts(page)
  const deadline = Date.now() + 10_000
  let previous = ''
  let stable = 0
  while (Date.now() < deadline) {
    await new Promise((resolveWait) => setTimeout(resolveWait, 150)) // keep: the sample interval of the settle wait
    const next = await page.evaluate(() => document.body.innerText)
    stable = next === previous ? stable + 1 : 0
    previous = next
    if (stable >= 4 && next.trim() !== '') return
  }
  throw new Error(`${route}: the body never settled to readable text`)
}

/* THE STATES THE LANDING SWEEP NEVER BUILDS. Each is opened by its own stubs, after the sweep, and read by the same
 * classifier under its screen's route, so the allow lists apply to it too. Each one is asserted built before it is
 * read, so a green read cannot be a state that never drew. Review: the matched figure above zero, which makes its
 * tile a button (`ReviewBand`'s `Stat press`), and the empty queue, which draws `All caught up` and its two buttons.
 * Pricing: a run with two SKUs and copies to send, which draws the send press, and a send that the
 * server says can be taken back, which draws `Take N copies back`. */
const MATCH_SWEEP = /\/pipeline\/match\/sweep(\?.*)?$/
const QUEUES = /\/queues$/
const PRICING_WORKLIST = /\/pipeline\/pricing/
const SENDS = /\/pipeline\/sends$/
const RUN = '2026-09-24-box7-01'

const answer = (body: unknown) => ({ status: 200, contentType: 'application/json', body: JSON.stringify(body) })

const NO_SWEEP = { on: true, running: false, blocked: null, aside: 0, matched: 0, matched_here: 0, matched_keys: [], paid: 0, paid_keys: [], unread: 0, unhinted: 0 }
const SENDS_NONE = { sends: [], unconfirmed: { copies: 0, stamps: [] }, due: false, check_at: null, now: '2026-09-24T12:00:00+00:00' }

/** One SKU of the worklist, in the shape `Pricing` reads. A worklist of one run, two SKUs, three copies each. */
function worklistSku(sku: string, name: string) {
  return {
    sku,
    game: 'pokemon',
    row: {
      'TCGplayer Id': sku,
      'Product Line': 'Pokemon',
      'Set Name': 'SV: Prismatic Evolutions',
      'Product Name': name,
      Title: '',
      Number: '161/159',
      Rarity: 'Secret Rare',
      Condition: 'Near Mint Holofoil',
      'TCG Market Price': '22.03',
      'TCG Direct Low': '21.98',
      'TCG Low Price With Shipping': '22.98',
      'TCG Low Price': '21.98',
      'Total Quantity': '0',
      'Add to Quantity': '0',
      'TCG Marketplace Price': '',
      'Photo URL': '',
    },
    bucket: 'listable',
    copies: 3,
    add_to_quantity: 3,
    backstock: 0,
    live_before: 0,
    committed: 0,
    copies_out: 0,
    nothing_to_add: null,
    at_cap: false,
    condition: 'Near Mint Holofoil',
    set_name: 'SV: Prismatic Evolutions',
    name,
    image_url: null,
    snap: { market: '22.03', direct_low: null, low: '21.98', low_with_shipping: '22.98', now: null },
    presets: { market_match: '22.03', market_undercut_5: '20.93', low_undercut_1: '21.76' },
    rule_price: '22.03',
    positions: [
      { box: 7, index: 1, label: 'Box 7, Section 1, Card 1' },
      { box: 7, index: 2, label: 'Box 7, Section 1, Card 2' },
      { box: 7, index: 3, label: 'Box 7, Section 1, Card 3' },
    ],
    listing: null,
    /* THE SERVER NAMES A GROUP ON EVERY NEW COPY (`worklist.new_copy_groups`); a copy that arrives with none files under Needs You and
       waits for a tick, so a stub without one never draws `Send all`. */
    group: 'at_rule',
    in: [{ run: RUN, add_to_quantity: 3 }],
    claimed_add: 3,
    over_cap: false,
  }
}

/** A worklist row whose live copies sit on the store at `now`. A `capped` row adds no copies (`at_cap`), so a price typed on it
 *  is a price change; an uncapped row adds copies, so a changed price moves its live copies. */
function liveSku(sku: string, name: string, live: number, now: string, capped: boolean) {
  return {
    ...worklistSku(sku, name),
    listing: { pushed: live, staged: 0, live },
    snap: { market: '10.00', direct_low: null, low: '9.50', low_with_shipping: '10.50', now },
    ...(capped ? { at_cap: true, add_to_quantity: 0, live_before: live, nothing_to_add: 'Every copy in this run is already listed or has left the box.' } : {}),
  }
}

/** The worklist over these rows: one run when there are rows, and none when there are not (the screen then draws its
 *  own `Price your live listings` empty state). */
function worklistOf(skus: readonly unknown[]) {
  const run = { run: RUN, path: `/tmp/runs/${RUN}`, box: 7, box_name: 'Riftbound epics', created_at: null, live: false, phase: 'emit', joined: true, collected: true, counts: { skus: skus.length, cards_in: 3 * skus.length, queued_main: 0, queued_parked: 0 }, batch_ids: [], usage: {} }
  return {
    runs: skus.length > 0 ? [run] : [],
    roster: skus.length > 0 ? [{ ...run, owes: ['never emitted'], owed: [{ code: 'never_emitted', count: null }], open: true, unsent: 0 }] : [],
    skus,
    written_at: {},
    skipped: [],
    asked: [],
    threshold: '0.40',
    floor: '0.40',
  }
}

/** The stored answers, by SKU, in the corpus's own shape. A press that moves live copies reads these. */
async function stubCorpus(page: Page, prices: Record<string, unknown>): Promise<void> {
  await page.route(/\/pricing$/, (route) => {
    if (route.request().url().includes('/pipeline/')) return route.fallback()
    if (route.request().method() === 'PUT') return route.fulfill(answer({ ok: true, written: '/tmp/prices.json', answers: 0, revision: 'rev-2' }))
    const skus = Object.fromEntries(Object.entries(prices).map(([sku, value]) => [sku, { value }]))
    return route.fulfill(answer({ corpus: { version: 1, policy: { rule: 'match', basis: 'market', sub_threshold: { flat: '0.49' } }, skus }, path: '/tmp/prices.json', revision: 'rev-1' }))
  })
}

/** Types one price into a row's price field and leaves it, as the owner does. A price typed this visit is what a change counts. */
async function typePrice(page: Page, name: string, price: string): Promise<void> {
  const field = page.getByRole('textbox', { name: `Price for ${name}` })
  await field.fill(price)
  await field.press('Tab')
}

/** The run the worklist names, read by the run route. Its two SKUs are the ones `worklist()` draws. */
async function stubRun(page: Page): Promise<void> {
  await page.route(/\/pipeline\/runs\/[^/]+$/, (route) =>
    route.fulfill(
      answer({ run: RUN, path: `/tmp/runs/${RUN}`, box: 7, box_name: 'Riftbound epics', live: false, phase: 'emit', joined: true, collected: true, counts: { skus: 2, cards_in: 6, queued_main: 0, queued_parked: 0 }, batch_ids: [], usage: {}, console: '', files: [], manifest: {} }),
    ),
  )
}

function worklist() {
  const run = { run: RUN, path: `/tmp/runs/${RUN}`, box: 7, box_name: 'Riftbound epics', created_at: null, live: false, phase: 'emit', joined: true, collected: true, counts: { skus: 2, cards_in: 6, queued_main: 0, queued_parked: 0 }, batch_ids: [], usage: {} }
  return {
    runs: [run],
    roster: [{ ...run, owes: ['never emitted'], owed: [{ code: 'never_emitted', count: null }], open: true, unsent: 0 }],
    skus: [worklistSku('8608859', 'Articuno - 161/159'), worklistSku('8608860', 'Articuno - 162/159')],
    written_at: {},
    skipped: [],
    asked: [],
    threshold: '0.40',
    floor: '0.40',
  }
}

/** One send the server says can be taken back: a check ran past the wait, and six copies were not found. */
const TAKEABLE = {
  stamp: '20260924-120000',
  kind: 'send',
  state: 'short',
  at: '2026-09-24T12:00:00+00:00',
  copies: 6,
  prices: 0,
  price_check: null,
  rows: 2,
  published_at: '2026-09-24T12:00:05+00:00',
  check_after: '2026-09-24T12:15:05+00:00',
  checked_at: '2026-09-24T12:18:00+00:00',
  check: { export: 'live.csv', found: 0, expected: 6, missing: [] },
  trimmed: [],
  trimmed_copies: 0,
  accepted: 2,
  turned_away: 0,
  failure: null,
  unknown: null,
  held: false,
  staged: false,
  takeable: 6,
  take_back_after: null,
  files: ['import.csv'],
  taken_back_at: null,
  warning: null,
  prices_left: [],
  moves: [],
}

/** One product's history with a quarter range. Product History draws a quarter range under the heading `3-Day`. */
const QUARTER_HISTORY = {
  sku: '555123',
  product_id: 42,
  name: 'Vilemaw',
  set_name: 'Twilight Masquerade',
  condition: 'Near Mint',
  source: 'archive',
  history_begins: '2026-03-01',
  never_sold: false,
  ranges: [
    {
      range: 'quarter',
      width_days: 3,
      buckets: 2,
      from: '2026-07-01',
      to: '2026-08-05',
      latest_market: '16.33',
      points: [
        { at: '2026-07-01', market: '15.00', quantity: 2, low: '14.00', high: '16.00' },
        { at: '2026-07-04', market: '16.33', quantity: 1, low: '12.54', high: '20.35' },
      ],
    },
  ],
}

const LIVE_STAMP = '20260924-093000'
const DAY_MS = 86_400_000
const readAt = (agoMs: number): string => new Date(Date.now() - agoMs).toISOString()

/** One listing of a live read, in the shape `Pricing` reads (the same fields `pricing-markdown.spec.ts`'s `live()` carries). */
function liveRow() {
  return {
    sku: '8608859',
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
    presets: { market_match: '22.03', market_undercut_5: '20.93', low_undercut_1: '19.79' },
    listed_since: null,
    held_here: true,
    last_sold: null,
    priced_at: null,
    on_hand: 3,
    row: {
      'TCGplayer Id': '8608859',
      'Product Line': 'Pokemon',
      'Set Name': 'SV: Prismatic Evolutions',
      'Product Name': 'Articuno',
      Number: '161/159',
      Rarity: 'Secret Rare',
      Condition: 'Near Mint Holofoil',
      'TCG Market Price': '22.03',
      'TCG Direct Low': '21.98',
      'TCG Low Price': '21.98',
      'TCG Low Price With Shipping': '22.98',
      'Total Quantity': '3',
      'Add to Quantity': '0',
      'TCG Marketplace Price': '',
      'Photo URL': '',
    },
  }
}

/** One saved live read, taken at `at`. `Pricing` opens the newest read on the Live tab, so the read is the sheet the lenses filter. */
async function stubLiveRead(page: Page, at: string): Promise<void> {
  const asked = { days: 7, rule: 'undercut:10' }
  await page.route(/\/pipeline\/markdowns$/, (route) =>
    route.fulfill(answer({ markdowns: [{ stamp: LIVE_STAMP, at, asked, source: null, skus: 1, files: [] }] })),
  )
  await page.route(/\/pipeline\/markdowns\/[^/]+\/table$/, (route) =>
    route.fulfill(
      answer({
        stamp: LIVE_STAMP,
        at,
        asked,
        counts: { considered: 1, offered: 1, deferred: 0, refused: 0 },
        source: {},
        skus: [liveRow()],
        says: {},
        unpriceable: [],
        floor: '0.49',
        stale_after_s: 86400,
      }),
    ),
  )
  await page.route(/\/pipeline\/trends-saved$/, (route) => route.fulfill(answer({ skus: {}, note: null })))
}

/** One order whose only line is `over`, so the buyer's sheet draws that line's stand-down presses. The line's order key is the
 *  fixture's own (`routeFixtures.ts`'s `order()`), so the read and the picks echo agree on it. */
async function stubStandDownOrder(page: Page, over: Parameters<typeof line>[0]): Promise<void> {
  const resolved = line(over)
  const payload = payloadOf([order()], [{ key: resolved.order_key, number: resolved.order, complete: false, outstanding: 1, lines: [resolved] }])
  await page.route(/\/orders$/, (route) => route.fulfill(answer(payload)))
  await page.route(/\/orders\/picks$/, (route) => route.fulfill(answer({ orders: payload.resolution.orders })))
  /* A walk plan that lists a copy of a gone line's card finds it again, and the line then draws no press. */
  if (resolved.on_hand === 0) {
    await page.route(/\/orders\/walk-plan$/, (route) => route.fulfill(answer({ ...severalOrdersWalkPlan(), stops: [] })))
  }
  await page.route(/\/boxes(\?.*)?$/, (route) => route.fulfill(answer({ boxes: [], facet_cells: [] })))
}

/** Opens the buyer's sheet and its first order's editor, where a line's stand-down presses are drawn (`orders.spec.ts`'s `openManage`). */
async function openStandDownSheet(page: Page): Promise<void> {
  await page.locator('main.orders .orders-manage').first().click()
  await page.locator('.orders-manage-sheet .bn-set-op').first().click()
}

async function visit(page: Page, route: string): Promise<void> {
  await page.goto('/')
  await settleBody(page, route)
}

interface Finding {
  check: 'copy-voice' | 'copy-casing'
  route: string
  id: string
  text: string
  kind: string
  detail: string
}

sealEveryTest({ store: true, cards: 122 })

test('one sweep: every screen is read once by the copy-voice and copy-casing checks', async ({ page }) => {
  // THE SWEEP READS EVERY SCREEN AND EVERY STATE, one after another. On the owner's loaded machine (load average near 150) it took
  // 28 to 49 seconds, past the 30-second default, so the case gets room of its own.
  test.setTimeout(180_000)
  const voiceAllow = readAllow('copy-voice-allow.json')
  const casingAllow = readAllow('copy-casing-allow.json')
  const voiceUsed = new Set<string>()
  const casingUsed = new Set<string>()
  const findings: Finding[] = []
  const reads: Array<{ route: string; words: number; casing: number }> = []

  const read = (route: string, scan: CopyScan): void => {
    expect(scan.text.trim(), `${route} drew no text, so nothing was read`).not.toBe('')
    reads.push({ route, words: scan.text.split(/\s+/).length, casing: scan.casing.length })
    const seen = new Set<string>()

    const voice = (id: string, finding: Omit<Finding, 'check' | 'route' | 'id'>): void => {
      if (seen.has(`v|${id}`)) return
      seen.add(`v|${id}`)
      if (voiceAllow[route]?.[id] !== undefined) {
        voiceUsed.add(`${route}\u0000${id}`)
        return
      }
      findings.push({ check: 'copy-voice', route, id, ...finding })
    }
    for (const text of scan.prose) {
      for (const word of voiceHits(text)) {
        voice(`text ${word} ${JSON.stringify(text)}`, { text, kind: 'text', detail: `the word "${word}" in the rendered text` })
      }
    }
    for (const one of scan.attrs) {
      for (const word of voiceHits(one.value)) {
        voice(`${one.attr} ${word} ${JSON.stringify(one.value)}`, {
          text: one.value,
          kind: one.attr,
          detail: `the word "${word}" in the ${one.attr} of a <${one.tag}>`,
        })
      }
    }

    for (const one of scan.casing) {
      if (one.mono || one.upper || one.typed) continue
      // THE LABELS ARE THE CONTROL'S LABEL LINES (`copyRules.ts:labelsOf`): every lettered line that is not a sentence, so
      // a second label (`New` over `Set Hint`) is graded too. A control with none is a spoken name, read as its accessible name.
      const labels = labelsOf(one.lines, one.keyCaps)
      const spoken = labels.length === 0
      for (const text of spoken ? [one.aria] : labels) {
        if (text === '') continue
        const checked = stripTyped(text, one.marked)
        if (checked === '' || (spoken && isSpokenSentences(checked))) continue
        // A HEADING (h2, h3) OR A TITLE MAY BE A SENTENCE: an empty state or a greeting. A control, and a page title (h1),
        // is a label whatever its ending, so `Cards to pull.` on a control or an h1 is still checked.
        if ((one.role === 'heading' || one.role === 'title') && isSentence(checked)) continue
        const problems =
          spoken ? spokenNameProblems(checked)
          : one.role === 'stat label' ? statProblems(checked, one.press)
          : one.role === 'field label' ? fieldLabelProblems(checked, one.control)
          : one.role === 'tile lead' ? sentenceProblems(checked)
          : casingProblems(checked)
        if (problems.length === 0) continue
        // A FINDING IS KEYED BY ITS TEXT, not its role: a control's label often shows twice (its tip and its
        // accessible name), and one string is one offender.
        const id = JSON.stringify(text)
        if (seen.has(`c|${id}`)) continue
        seen.add(`c|${id}`)
        if (casingAllow[route]?.[id] !== undefined) {
          casingUsed.add(`${route}\u0000${id}`)
          continue
        }
        findings.push({ check: 'copy-casing', route, id, text, kind: one.role, detail: problems.join('; ') })
      }
    }
  }

  const swept = await sweepEveryRoute(page, async (route) => {
    // THE MUTATION PROOF, one variable per check, as `text-checks.spec.ts` does. Set it to a route's hash
    // and that route gets the check's own defect, painted into `.bn-view` through `page.evaluate`, so
    // only that check goes red on it. From `app/`:
    //   COPY_VOICE_MUTATE='#/pricing'  npx playwright test tests/copy-checks.spec.ts   (a first-person line)
    //   COPY_CASING_MUTATE='#/'        npx playwright test tests/copy-checks.spec.ts   (a lower-case button)
    //   COPY_SENTENCE_MUTATE='#/inventory' npx playwright test tests/copy-checks.spec.ts   (a visible two-sentence label must fail; a spoken one must pass)
    //   COPY_TYPED_MUTATE='#/'         npx playwright test tests/copy-checks.spec.ts   (a typed name beside a lower-case word)
    if (process.env.COPY_VOICE_MUTATE === route) await page.evaluate(paintVoiceDefect)
    if (process.env.COPY_CASING_MUTATE === route) await page.evaluate(paintCasingDefect)
    if (process.env.COPY_TYPED_MUTATE === route) await page.evaluate(paintTypedDefect)
    if (process.env.COPY_SENTENCE_MUTATE === route) await page.evaluate(paintSentenceDefect)
    if (process.env.COPY_LEAD_MUTATE === route) await page.evaluate(paintLeadDefect)
    read(route, await page.evaluate(scanCopy))
  })

  await setViewport(page, { width: 1440, height: 1000 })
  await settleBody(page, FULFILLER)
  read(FULFILLER, await page.evaluate(scanCopy))
  swept.add(FULFILLER)

  // THE REVIEW STATE WITH A MATCHED FIGURE: its tile is a button, so its label is read. Asserted drawn first.
  await setViewport(page, { width: 1440, height: 1000 })
  // EVERY COUNT ABOVE ZERO: the three tiles are buttons, so their labels are read; then the matched tile opens its sheet,
  // whose title (`N matched free`) is read too. Each tile and the sheet is asserted drawn first.
  await page.route(MATCH_SWEEP, (route) =>
    route.fulfill(answer({ ...NO_SWEEP, matched: 2, matched_here: 2, matched_keys: ['3/1', '3/2'], paid: 2, paid_keys: ['3/3', '3/4'], unread: 3 })),
  )
  await visit(page, hashOf('review'))
  // Case-insensitive on purpose: the copy sweep is the casing guard; these specs check behaviour.
  await expect(page.locator('.review-band-count', { hasText: /matched free/i }).getByRole('button'), 'the matched tile is a button').toHaveCount(1)
  await expect(page.locator('.review-band-count', { hasText: /waiting for a paid look/i }).getByRole('button'), 'the paid tile is a button').toHaveCount(1)
  await expect(page.locator('.review-band-count', { hasText: /not looked at yet/i }).getByRole('button'), 'the unread tile is a button').toHaveCount(1)
  read(hashOf('review'), await page.evaluate(scanCopy))
  await page.locator('.review-band-count', { hasText: /matched free/i }).getByRole('button').click()
  await expect(page.getByRole('dialog'), 'the matched sheet opens').toBeVisible()
  read(hashOf('review'), await page.evaluate(scanCopy))

  // THE SHELF'S LIFT BAR: a section lifted in Layout mode draws its scope picker (`This section`, `This and the next`,
  // `The whole box`, `Some Cards`). The grip is pressed from the keyboard, so the bar opens the same way for every reader.
  // THE SHELF'S OWN ANSWER, registered over the shell's for its read with a query. One box with two sections
  // gives the bar both range scopes (`This and the next`, `The whole box`).
  await page.route(/\/boxes\?.*$/, (route) =>
    route.fulfill(
      answer({
        boxes: [
          {
            box: 2,
            bid: 12,
            name: 'SV commons',
            sections: [1, 2],
            state: 'open',
            capacity: 100,
            fill: 4,
            next_index: 5,
            cards: 4,
            on_hand: 3,
            sold: 1,
            retired: 0,
            moved: 0,
            listed: 0,
            sections_detail: [
              { section: 1, start: 1, end: 2, count: 2, name: 'Commons' },
              { section: 2, start: 3, end: 4, count: 2, name: 'Uncommons' },
            ],
          },
        ],
        facets: { games: [], sets: {}, rarities: {} },
      }),
    ),
  )
  await visit(page, hashOf('inventory') + '?view=shelf')
  await page.getByRole('button', { name: 'Layout' }).click()
  const grip = page.getByRole('button', { name: /^(Drag|Move) section/ }).first()
  await grip.focus()
  await page.keyboard.press('Enter')
  await expect(page.locator('.shelf-lift'), 'the lift bar is drawn once a section is lifted').toBeVisible()
  read(hashOf('inventory'), await page.evaluate(scanCopy))
  await page.keyboard.press('Escape')
  // The walk reads `/boxes` with a query too, so this answer goes: the later states read the shell's boxes.
  await page.unroute(/\/boxes\?.*$/)

  // THE REVIEW BAND'S UNHINTED LINE: two cards with no set hint. Its health button is read, then its sheet opens and is read.
  await page.route(MATCH_SWEEP, (route) => route.fulfill(answer({ ...NO_SWEEP, unhinted: 2 })))
  await visit(page, hashOf('review'))
  const needSet = page.locator('.review-band-health').getByRole('button', { name: /need a set named/i })
  await expect(needSet, 'the unhinted line is a button').toHaveCount(1)
  read(hashOf('review'), await page.evaluate(scanCopy))
  await needSet.click()
  await expect(page.getByRole('dialog'), 'the unhinted sheet opens').toBeVisible()
  read(hashOf('review'), await page.evaluate(scanCopy))

  // THE PRICE FACTS SALES LABELS: the product view with sales saved, so the sales grid draws its five labels.
  await page.route(/\/pipeline\/price-facts/, (route) =>
    route.fulfill(
      answer({
        sku: '9191486',
        name: 'Volcanion',
        at: 1,
        through: '2026-10-01',
        prices: null,
        shelf: null,
        days: [
          ['2026-09-30', 2, 2, '14.00', '17.00', '16.00'],
          ['2026-10-01', 1, 1, '15.00', '15.00', '15.00'],
        ],
        facts: { sold_30d: 3, avg_30d: '15.67', low_30d: '14.00', high_30d: '17.00', sold_7d: 1, avg_7d: '15.00', low_7d: '15.00', high_7d: '15.00', best_day: ['2026-09-30', 2] },
      }),
    ),
  )
  await visit(page, hashOf('product') + '?sku=9191486')
  await expect(page.locator('.pricefacts-grid'), 'the sales grid is drawn').toBeVisible()
  read(hashOf('product') + '?sku=9191486', await page.evaluate(scanCopy))

  // THE CODES LOT LINE: one built lot, so the meta reads `N lots built` rather than `No Lots Built Yet`.
  await page.route(/\/codes\/lots$/, (route) =>
    route.fulfill(
      answer({
        lots: [
          {
            lot_id: 'LOT-1',
            scope: 'all',
            delivery: 'mail',
            venue: 'Mail',
            box: null,
            count: 2,
            by_product: [{ product: 'booster', display: 'Booster pack', premium: false, count: 2 }],
            sets: [],
            built_at: '2026-10-01T10:00:00Z',
          },
        ],
      }),
    ),
  )
  await visit(page, hashOf('codes'))
  read(hashOf('codes'), await page.evaluate(scanCopy))

  // THE CLAIM EDITOR ON A CARD: the walk's first card, Actions, then Correct. The sheet's field labels are read.
  await visit(page, hashOf('inventory'))
  // The walk's section folds start shut, and a row exists only inside an open fold: open every shut one first.
  const shutFold = page.locator('.browse-sectfold[aria-expanded="false"]')
  for (let guard = 0; guard < 40 && (await shutFold.count()) > 0; guard += 1) await shutFold.first().click()
  await page.locator('.browse-row').first().click()
  await page.getByRole('button', { name: 'Actions' }).click()
  await page.getByRole('menuitem', { name: 'Correct' }).click()
  await expect(page.getByRole('dialog'), 'the correct-claims sheet opens').toBeVisible()
  read(hashOf('inventory'), await page.evaluate(scanCopy))
  await page.keyboard.press('Escape')

  // THE CLAIM EDITOR ON A BOX: Manage, then Claims. The box's set-claims editor is read.
  await visit(page, hashOf('inventory'))
  await page.getByRole('button', { name: 'Manage' }).click()
  await page.getByRole('button', { name: /^Claims/ }).click()
  await expect(page.getByRole('dialog'), 'the set-claims sheet opens').toBeVisible()
  read(hashOf('inventory'), await page.evaluate(scanCopy))

  // THE REVIEW STATE WITH AN EMPTY QUEUE: `All caught up`, and its two buttons. Asserted drawn first.
  await page.route(QUEUES, (route) => route.fulfill(answer({ review: [], parked: [] })))
  await page.route(MATCH_SWEEP, (route) => route.fulfill(answer(NO_SWEEP)))
  await visit(page, hashOf('review'))
  await expect(page.locator('.review-done'), 'the empty queue draws its card').toBeVisible()
  read(hashOf('review'), await page.evaluate(scanCopy))

  // THE PRICING STATE WITH A RUN TO SEND: the press names the six copies. Asserted drawn first.
  await page.route(PRICING_WORKLIST, (route) => route.fulfill(answer(worklist())))
  await page.route(SENDS, (route) => route.fulfill(answer(SENDS_NONE)))
  await stubRun(page)
  await visit(page, hashOf('pricing'))
  await expect(page.getByRole('button', { name: /^Send (?!.*\bSKUs?\b).*\b6 copies\b/i }), 'the send press names six copies').toBeVisible()
  read(hashOf('pricing'), await page.evaluate(scanCopy))

  // THE PRICING STATE WITH A TAKEABLE SEND: the card offers `Take N copies back`. Asserted drawn first.
  await page.route(SENDS, (route) => route.fulfill(answer({ ...SENDS_NONE, sends: [TAKEABLE] })))
  await visit(page, hashOf('pricing'))
  await expect(page.getByRole('button', { name: /^Take \d+ copies back$/i }), 'the takeable send offers its take back').toBeVisible()
  read(hashOf('pricing'), await page.evaluate(scanCopy))

  // THE PRICE-CHANGE PRESS: two rows at cap carry live copies, and the owner types a new price on each this visit (a change
  // needs a typed price). The press names the copies and the changes as one label, read whole. Asserted drawn first.
  await page.route(SENDS, (route) => route.fulfill(answer(SENDS_NONE)))
  await page.route(PRICING_WORKLIST, (route) =>
    route.fulfill(
      answer(worklistOf([liveSku('8608459', 'Dunsparce', 2, '9.99', true), liveSku('8608659', 'Wattrel', 1, '4.00', true), worklistSku('8608559', 'Riftbound Ember'), worklistSku('8608560', 'Riftbound Tide')])),
    ),
  )
  await visit(page, hashOf('pricing'))
  await typePrice(page, 'Dunsparce', '12.50')
  await typePrice(page, 'Wattrel', '5.50')
  await expect(page.getByRole('button', { name: /^Send (?!.*\bSKUs?\b)(?=.*\b6 copies\b).*\b2 price\s+changes\b/i }), 'the press names the two price changes').toBeVisible()
  read(hashOf('pricing'), await page.evaluate(scanCopy))

  // THE MOVES PRESS: two uncapped rows add copies over live ones at new stored prices, so the press also names the moved copies.
  await stubCorpus(page, { '8608859': '11.00', '8608959': '8.00' })
  await page.route(PRICING_WORKLIST, (route) =>
    route.fulfill(answer(worklistOf([liveSku('8608859', 'Articuno', 2, '9.99', false), liveSku('8608959', 'Kled', 3, '7.00', false)]))),
  )
  await visit(page, hashOf('pricing'))
  await expect(page.getByRole('button', { name: /^Send (?!.*\bSKUs?\b)(?=.*\b6 copies\b).*\b5 live copies move to new prices\b/i }), 'the press names the moved copies').toBeVisible()
  read(hashOf('pricing'), await page.evaluate(scanCopy))

  // THE EMPTY WORKLIST: nothing to price yet. Live listings are rows of the one list, so there is no tab to open and no button for one. Asserted drawn first.
  await page.route(PRICING_WORKLIST, (route) => route.fulfill(answer(worklistOf([]))))
  await visit(page, hashOf('pricing'))
  await expect(page.locator('main.pricing'), 'the empty worklist draws the screen').toBeVisible()
  await expect(page.locator('.pricing-tabs'), 'the empty worklist draws no tab bar').toHaveCount(0)
  await expect(page.getByRole('button', { name: /^Price your live listings$/i }), 'the empty worklist offers no tab to open').toHaveCount(0)
  read(hashOf('pricing'), await page.evaluate(scanCopy))

  // THE ORDERS STAND-DOWN PRESSES. A line no copy can reach (`no_copies_on_hand`) draws `Already sent it` and `It isn't shipping`;
  // a line whose card is not a single (`not_a_single`) draws `Sealed product`. Each is asserted drawn before it is read.
  await stubStandDownOrder(page, { reason: 'no_copies_on_hand', fulfilled: 0, outstanding: 1, on_hand: 0, sold: 3, picks: [] })
  await visit(page, `${hashOf('orders')}?pullable=0`)
  await openStandDownSheet(page)
  await expect(page.getByRole('button', { name: /^already sent it$/i }), 'the gone line draws Already sent it').toBeVisible()
  await expect(page.getByRole('button', { name: /^it isn't shipping$/i }), 'the gone line draws It isn\'t shipping').toBeVisible()
  read(`${hashOf('orders')}?pullable=0`, await page.evaluate(scanCopy))

  await stubStandDownOrder(page, { reason: 'not_a_single', fulfilled: 0, outstanding: 1, on_hand: 1, picks: [] })
  await visit(page, `${hashOf('orders')}?pullable=0`)
  await openStandDownSheet(page)
  await expect(page.getByRole('button', { name: /^sealed product$/i }), 'the not-a-single line draws Sealed product').toBeVisible()
  read(`${hashOf('orders')}?pullable=0`, await page.evaluate(scanCopy))

  // THE PRODUCT HISTORY'S QUARTER RANGE: its heading is `3-Day`, drawn only when the history holds a quarter range. Asserted drawn first.
  const PRODUCT_SKU_ROUTE = `${hashOf('product')}?sku=${QUARTER_HISTORY.sku}`
  await page.route(/\/pipeline\/products\/[^/]+\/history$/, (route) => route.fulfill(answer(QUARTER_HISTORY)))
  await page.route(/\/pipeline\/products\/[^/]+\/realized$/, (route) => route.fulfill(answer({ sku: '0', configured: false })))
  await page.route(/\/search\?/, (route) => route.fulfill(answer({ query: QUARTER_HISTORY.name, groups: [] })))
  await visit(page, PRODUCT_SKU_ROUTE)
  await expect(page.getByRole('heading', { name: /^3-day$/i }), 'the quarter range draws its heading').toBeVisible()
  read(PRODUCT_SKU_ROUTE, await page.evaluate(scanCopy))

  // THE ONE LIST WITH A FRESH READ: `Read Again` is drawn, and the lens chips carry their counts. Asserted drawn first.
  await stubLiveRead(page, readAt(60_000))
  await visit(page, hashOf('pricing'))
  await expect(page.getByRole('group', { name: 'Which live listings to show' }), 'the one list draws its lens chips').toBeVisible()
  await expect(page.getByRole('button', { name: /^read again$/i }), 'a fresh read draws its Read Again press').toBeVisible()
  read(hashOf('pricing'), await page.evaluate(scanCopy))

  // THE ONE LIST WITH A STALE READ: the read is older than a day, so the chips drop their counts, and its bar offers Read Again in place of Send.
  await stubLiveRead(page, readAt(3 * DAY_MS))
  await visit(page, hashOf('pricing'))
  await expect(page.getByRole('button', { name: /^not selling$/i }), 'a stale read draws its chips without counts').toBeVisible()
  await expect(page.getByRole('region', { name: 'Send these prices' }).getByRole('button', { name: /^read again$/i }), 'a stale read offers Read Again in its bar').toBeVisible()
  read(hashOf('pricing'), await page.evaluate(scanCopy))

  const casingTotal = reads.reduce((sum, one) => sum + one.casing, 0)
  expect(casingTotal, `the sweep read ${casingTotal} labels, under the floor of ${CASING_FLOOR}`).toBeGreaterThan(CASING_FLOOR)

  // THE RECEIPT. Counts and the top ten, written before any assertion so a red run still leaves it.
  // One offender is one (check, route, text), however many reads saw it: a state read repeats the screen's landing copy.
  const offenders = findings.filter((one, at) => findings.findIndex((other) => other.check === one.check && other.route === one.route && other.id === one.id) === at)
  const tally = (check: Finding['check']) => {
    const mine = offenders.filter((one) => one.check === check)
    const byText = new Map<string, number>()
    for (const one of mine) byText.set(one.text, (byText.get(one.text) ?? 0) + 1)
    const top = [...byText.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, 10)
    return { offenders: mine.length, texts: byText.size, top: top.map(([text, count]) => ({ text, count })), all: mine }
  }
  const voiceTally = tally('copy-voice')
  const casingTally = tally('copy-casing')
  mkdirSync(dirname(RECEIPT_PATH), { recursive: true })
  writeFileSync(
    RECEIPT_PATH,
    `${JSON.stringify(
      {
        routes: [...swept].sort(),
        voice: { offenders: voiceTally.offenders, distinctTexts: voiceTally.texts, top: voiceTally.top },
        casing: { offenders: casingTally.offenders, distinctTexts: casingTally.texts, top: casingTally.top, all: casingTally.all },
      },
      null,
      2,
    )}\n`,
  )

  for (const [check, list, allow, used] of [
    ['copy-voice', voiceTally.all, voiceAllow, voiceUsed],
    ['copy-casing', casingTally.all, casingAllow, casingUsed],
  ] as const) {
    const problems: string[] = list.map(
      (one) =>
        `[${check}] ${one.route} ${one.kind} ${JSON.stringify(one.text)}: ${one.detail}. Not on the pending list: fix the string, or add a pending entry naming the lane that owes it.`,
    )
    for (const [route, ids] of Object.entries(allow)) {
      for (const [id, lane] of Object.entries(ids)) {
        if (!swept.has(route)) {
          problems.push(`[${check}] ${route} ${id}: pending for lane ${lane}, but that route was not swept. Delete the entry.`)
        } else if (!used.has(`${route}\u0000${id}`)) {
          problems.push(`[${check}] ${route} ${id}: pending for lane ${lane}, but nothing matched it this run, so the entry is stale. Delete it.`)
        }
      }
    }
    expect.soft(problems, problems.join('\n')).toEqual([])
  }
})

/* THE CLIP CASES (copy map: Pricing at 820, and Orders' hero once the chips load). A line clips when its `scrollWidth` is
 * above its `clientWidth`: its last fact is drawn past the edge of its box, and the box hides it or cuts it to an ellipsis.
 * Each screen is opened with the populated seeds the route sweep registers, so it draws the rows the sweep reads. */
async function seedEverySweepScreen(page: Page): Promise<void> {
  for (const seed of Object.values(POPULATED_ROUTE_SEEDS)) await seed(page)
}

test.describe('clip: no fact is cut off at 1440 or 820', () => {
  for (const width of [1440, 820, 360] as const) {
    // THE PRICING LINES ARE CHECKED AT 1440 AND 820 ONLY. The Orders hero is also checked at 360, where its meta line is narrowest.
    if (width !== 360) test(`pricing: no item line clips its last fact at ${width}`, async ({ page }) => {
      await setViewport(page, { width, height: 1000 })
      await seedEverySweepScreen(page)
      await page.goto(`/${hashOf('pricing')}`)
      await settleFonts(page)
      const lines = page.locator('.pricing-meta:not(.pricing-where)')
      await expect(lines.first(), 'the item rows are drawn').toBeVisible()
      const clipped = await lines.evaluateAll((els) =>
        els
          .filter((el) => el.scrollWidth > el.clientWidth + 1)
          .map((el) => `${(el.textContent ?? '').replace(/\s+/g, ' ').trim()} (drawn ${el.scrollWidth}px, box ${el.clientWidth}px)`),
      )
      expect(clipped, 'item lines whose last fact is cut off').toEqual([])
    })

    test(`orders: the card number stays whole once the chips load at ${width}`, async ({ page }) => {
      await setViewport(page, { width, height: 1000 })
      await seedEverySweepScreen(page)
      /* THE HERO'S OWN CARD, with a printed total and the rarity and finish chips a real walk shows. The seeds' copy has no
       * printed total, so its number is short and nothing can clip. */
      await page.route(/\/inventory\/copies$/, (route) => {
        const copy = {
          ...card({ box: 3, index: 21, section: 2, card: 17, name: 'Volcanion', boxName: 'SV commons', boxTotal: 3 }),
          /* `number_display` is the server's own fold and wins over `number` and `printed_total` (`cardNumber.ts`). */
          number_display: '078/076',
          number: '078',
          printed_total: '076',
          set_hint: 'Prismatic Evolutions',
          rarity_claim: ['Common', 'Uncommon'],
          metadata_finish: 'Normal',
          /* THE LINE'S OWN SKU (`routeFixtures.ts`'s `PRODUCT_SKU`): the store is indexed by it, so another SKU leaves the hero on its fallback. */
          sku: '9191486',
        }
        /* KEYED BY THE PICK'S OWN POSITION (`routeFixtures.ts`'s `pick`: box 3, index 21), the key the store indexes the hero by. */
        return route.fulfill(answer({ cards: { '3/21': copy } }))
      })
      await page.goto(`/${hashOf('orders')}`)
      await settleFonts(page)
      await expect(page.locator('.orders-pick-chip'), 'the pick chip has loaded').toBeVisible()
      /* NOT `toBeVisible`: once the chips take their room the meta line can shrink to no width at all, and Playwright then
       * calls it hidden. That is the clip itself, so the check measures what the line draws against the box it has. */
      const parts = page.locator('.browse-hero-parts').first()
      await expect(parts, 'the hero meta line is in the page').toHaveCount(1)
      await expect(parts, 'the hero meta line carries the card number').toHaveAttribute('title', /078\/076/)
      const measure = await parts.evaluate((el) => ({ drawn: el.scrollWidth, box: el.clientWidth }))
      expect(measure.drawn - measure.box, `the meta line draws ${measure.drawn}px in a ${measure.box}px box, so its number, set or game is cut off`).toBeLessThanOrEqual(1)
      /* THE NUMBER ITSELF. Its span has `overflow: hidden` and shrinks inside the line, so the line can pass while the digits are cut. */
      const number = page.locator('.browse-hero-number').first()
      await expect(number, 'the card number is drawn in its own span').toHaveText('078/076')
      const digits = await number.evaluate((el) => ({ drawn: el.scrollWidth, box: el.clientWidth }))
      expect(digits.drawn - digits.box, `the card number draws ${digits.drawn}px of text in a ${digits.box}px box, so its digits are cut off`).toBeLessThanOrEqual(1)
    })
  }
})

// SPOKEN-ONLY TEXT AND DATA VALUES ARE NOT LABELS. A section title's sr-only count clause is prose the screen reader hears
// (`Head, 3 cards`), and a box cell's figure (`797 on hand`) is a data value beside a label. A real label of the same shape still flags.
test.describe('reader: sr-only text and data values are not labels', () => {
  test('a screen-reader-only clause is spoken, not drawn, so it is not in the label', async ({ page }) => {
    await page.setContent('<main><button type="button"><div>Head<span class="bn-sr">, 3 cards</span></div></button></main>')
    const scan = await page.evaluate(scanCopy)
    const one = scan.casing.find((c) => c.role === 'button')
    expect(one?.lines, 'the drawn words are the label, and the spoken clause is not in it').toEqual(['Head'])
  })

  // THE ROOT ITSELF IS GRADED. A heading that is only screen-reader text is still a heading; only its spoken descendants are skipped.
  test('a screen-reader-only heading is graded, because the skip applies below the root only', async ({ page }) => {
    await page.setContent('<main><h2 class="bn-sr">by week and month</h2></main>')
    const scan = await page.evaluate(scanCopy)
    const one = scan.casing.find((c) => c.role === 'heading')
    expect(one?.lines, 'the sr-only heading is its own label line').toEqual(['by week and month'])
  })

  test('a data value is a figure beside a label, not a label of its own', async ({ page }) => {
    await page.setContent('<main><button type="button"><div>Box 1</div><div><span data-value="">797 on hand</span></div></button></main>')
    const scan = await page.evaluate(scanCopy)
    const one = scan.casing.find((c) => c.role === 'button')
    expect(one?.lines, 'the data value is not a label line').toEqual(['Box 1'])
  })

  test('a real label of the same shape still flags, so the rule is not a blanket pass', async ({ page }) => {
    await page.setContent('<main><button type="button"><div>Box 1</div><div>797 on hand</div></button></main>')
    const scan = await page.evaluate(scanCopy)
    const one = scan.casing.find((c) => c.role === 'button')
    expect(one?.lines, 'an unmarked second line is still a label line').toEqual(['Box 1', '797 on hand'])
  })
})

// THE READER JOINS ADJACENT ELEMENTS WITH A SPACE. innerText glued `SV commons` and `Section 1` into one word.
test.describe('reader: adjacent elements join with a space, not glued', () => {
  test('two inline spans in an icon link read as two words', async ({ page }) => {
    await page.setContent('<main><a href="#/x" aria-label="Set"><span>SV commons</span><span>Section 1</span></a></main>')
    const scan = await page.evaluate(scanCopy)
    const link = scan.casing.find((one) => one.role === 'icon link')
    expect(link?.lines, 'the two spans are two words, not one glued word').toEqual(['SV commons Section 1'])
  })
})

// THE FIELD LABEL IS A CONTROL'S LABEL. A search field's `<label>` holds the words a screen reader and a visually hidden
// label draw, so it is a candidate in its own right. Its text is graded, not read as prose.
test.describe('reader: a field label is graded as a label', () => {
  test('a visually hidden search field label is a candidate, so its text is graded', async ({ page }) => {
    await page.setContent('<main><label class="search-field-label bn-sr" for="q">Find a Product</label><input id="q" /></main>')
    const scan = await page.evaluate(scanCopy)
    const one = scan.casing.find((c) => c.role === 'field label')
    expect(one?.lines, 'the label text is the label line, so the casing rule reads it').toEqual(['Find a Product'])
    expect(one?.control, 'the label names a text field').toBe('text')
  })

  // THE CONTROL A LABEL NAMES. A checkbox's label is an option sentence (prose), so the reader names its control, and the rule
  // (`fieldLabelProblems`) does not grade it.
  test('a checkbox label names a checkbox, so its option sentence is prose', async ({ page }) => {
    await page.setContent('<main><label><input type="checkbox" /> Split in two files at the cut-off</label></main>')
    const scan = await page.evaluate(scanCopy)
    const one = scan.casing.find((c) => c.role === 'field label')
    expect(one?.control, 'the label names a checkbox').toBe('checkbox')
  })
})

// A PRESS'S DETAIL LINE IS PROSE. A settings press draws its label (`.bn-set-op-label`) and a detail caption (`.bn-set-op-detail`,
// `Can be undone`). The caption is not a label line; the press's own label still is, and a lower-case one still flags.
test.describe('reader: a press detail line is prose, the press label is graded', () => {
  test('the detail caption under a press is not a label line, and the press label is', async ({ page }) => {
    await page.setContent(
      '<main><button type="button" class="bn-set-op"><span class="bn-set-op-label">Cancelled or Refunded</span><span class="bn-set-op-detail">Can be undone</span></button></main>',
    )
    const scan = await page.evaluate(scanCopy)
    const one = scan.casing.find((c) => c.role === 'button')
    expect(one?.lines, 'only the press label is a label line').toEqual(['Cancelled or Refunded'])
  })

  // THE KIT STATE CAPTION IS PROSE, and a real label beside it still flags.
  test('a no-photo caption over an image frame is prose, and a real label beside it still flags', async ({ page }) => {
    await page.setContent(
      '<main><button type="button"><span class="bn-thumb-none" aria-hidden="true">No Photo Found</span></button><button type="button">show all</button></main>',
    )
    const scan = await page.evaluate(scanCopy)
    const buttons = scan.casing.filter((c) => c.role === 'button')
    expect(buttons[0]?.lines, 'the no-photo caption is not a label line').toEqual([])
    expect(buttons[1]?.lines, 'the real label beside it is a label line').toEqual(['show all'])
    expect(casingProblems('show all'), 'the real lower-case label still flags').not.toEqual([])
  })

  test('a real press label in lower case still flags, with its detail caption left out', async ({ page }) => {
    await page.setContent(
      '<main><button type="button" class="bn-set-op"><span class="bn-set-op-label">cancelled or refunded</span><span class="bn-set-op-detail">Can be undone</span></button></main>',
    )
    const scan = await page.evaluate(scanCopy)
    const one = scan.casing.find((c) => c.role === 'button')
    expect(one?.lines).toEqual(['cancelled or refunded'])
    expect(casingProblems(one?.lines[0] ?? ''), 'the lower-case press label is a casing problem').not.toEqual([])
  })
})

// THE STAT RULE (R5). A caption under a figure is prose and is not graded; a stat that is a press is a label and is graded.
test.describe('reader: a stat caption is prose, a press stat is a label', () => {
  test('a stat label outside a press is a caption, and is marked as not a press', async ({ page }) => {
    await page.setContent('<main><dl><dt>copies owed</dt><dd>3</dd></dl></main>')
    const scan = await page.evaluate(scanCopy)
    const one = scan.casing.find((c) => c.role === 'stat label')
    expect(one?.press, 'a stat label that no button holds is a caption under a figure').toBe(false)
  })

  test('a stat label inside a button is a press, and is marked as one', async ({ page }) => {
    await page.setContent('<main><button type="button"><dt>matched free</dt></button></main>')
    const scan = await page.evaluate(scanCopy)
    const one = scan.casing.find((c) => c.role === 'stat label')
    expect(one?.press, 'a stat label that a button holds is a press').toBe(true)
  })
})

// THE PRICE LINE IS NAMED FLOOR. The one list's rule line drew "Cut-off" before the words lane (docs/specs/pricing-suggest.md
// section 6), so the name is read off the drawn input and off every rendered string on the screen.
test('pricing: the one list names the price line Floor, and no rendered string says cut-off', async ({ page }) => {
  await stubLiveRead(page, readAt(60_000))
  await visit(page, hashOf('pricing'))
  await expect(page.getByRole('group', { name: 'Which live listings to show' }), 'the one list is drawn').toBeVisible()
  /* THE LIVE SETTINGS SHEET HOLDS THE FLOOR, so the one list's Change opens it first. It says what the floor is. */
  await page.getByRole('button', { name: 'Change', exact: true }).click()
  const sheet = page.getByRole('dialog', { name: 'What to mark down' })
  await expect(sheet.locator('.pricing-sheet-says', { hasText: 'The floor is' }), 'the Live settings sheet names its price line Floor').toBeVisible()
  const scan = await page.evaluate(scanCopy)
  expect(scan.text, 'no rendered text or label says cut-off').not.toMatch(/cut-off/i)
})

// THE OWNER'S HOLD HAS ONE NAME, on every state the screen draws. Its status was "Held", its filter "Show Held" and "Held N", and its
// confirm "Hold it" (docs/specs/pricing-suggest.md section 6). The send guard's trim keeps "held back", so the owner's words are checked
// on the screen, its attributes and the hold panel the row opens: no "Held", no "Hold it", and no "held back" while nothing was trimmed.
test("pricing: the owner's hold is one name, and no rendered string says Held, Hold it or held back for it", async ({ page }) => {
  await page.route(PRICING_WORKLIST, (route) => route.fulfill(answer(worklist())))
  await page.route(SENDS, (route) => route.fulfill(answer(SENDS_NONE)))
  await stubRun(page)
  await stubCorpus(page, { '8608859': { withheld: 'keeping' } })
  await visit(page, hashOf('pricing'))
  await expect(page.locator('[data-tile="held"]'), 'the kept-off tile is drawn').toContainText('1 kept off TCGplayer')

  const drawn = await page.evaluate(scanCopy)
  const attrText = drawn.attrs.map((a) => a.value).join(' | ')
  expect(drawn.text, 'no rendered text says Held, Hold it or held back for the owner\'s hold').not.toMatch(/\bheld\b|\bhold it\b/i)
  expect(attrText, 'no attribute says Held, Hold it or held back for the owner\'s hold').not.toMatch(/\bheld\b|\bhold it\b/i)

  await page.getByRole('button', { name: 'Keep Articuno - 162/159 off TCGplayer', exact: true }).click()
  await expect(page.locator('.pricing-holdpanel'), 'the hold panel is drawn').toBeVisible()
  const panel = await page.evaluate(scanCopy)
  expect(panel.text, 'the panel confirms with Keep it off').toContain('Keep it off')
  expect(panel.text, 'the panel never says Hold it').not.toMatch(/\bhold it\b/i)
})

// ONE PRESS SHOWS THE KEPT-OFF ROWS, AND IT IS A LABEL (docs/design/pricing-suggest/list-notes.md item 12: the kept-off tile
// "becomes the send bar's last figure ... and a filter press, 'Show kept off (2)'"; docs/DESIGN.md R5: a button takes Title Case).
// Today three controls open the same filter: a chip in the filter bar, the tile's press and, once the bar carries figures, the
// figures' press. The sweep reads the landing state of a store that keeps nothing off, so none of them is graded there. The label
// is graded by the sweep's own rule (`casingProblems`). The press reads "Show Kept Off (N)", the casing of the group heading "Kept Off"
// (R5, one casing for the phrase), so its count is a value phrase (`data-value`) and the label around it ends on "Off". The row's own
// lock ("Keep X off TCGplayer") says "Keep", not "kept", so it is not counted.
const LIVE_LISTING = {
  sku: '9000002', name: 'Gardevoir ex', set_name: 'Scarlet and Violet', image_url: null, market: '4.22', low: '4.35',
  asking: '3.40', last_sold_at: null, group: 'suggested', price: '4.01', source: 'Suggested', reason: 'Market up 18% since listed.',
}
for (const [state, withLive] of [['the send tiles', false], ['the send figures', true]] as const) {
  test(`pricing: one press shows the kept-off rows, in Title Case, beside ${state}`, async ({ page }) => {
    await page.route(PRICING_WORKLIST, (route) => route.fulfill(answer(withLive ? { ...worklist(), live: [LIVE_LISTING] } : worklist())))
    await page.route(SENDS, (route) => route.fulfill(answer(SENDS_NONE)))
    await stubRun(page)
    await stubCorpus(page, { '8608859': { withheld: 'keeping' } })
    await visit(page, hashOf('pricing'))
    const press = page.getByRole('button', { name: /kept off/i })
    await expect(press.first(), 'a press shows the kept-off rows').toBeVisible()
    await expect(press, 'one press shows them, not one in each place').toHaveCount(1)
    /* THE LABEL AS THE SWEEP READS IT: `scanCopy`'s lines (a `data-value` count stays out), `labelsOf` and `stripTyped`, then `casingProblems`. */
    const scan = await page.evaluate(scanCopy)
    const labels = scan.casing
      .filter((one) => one.role === 'button' && /kept off/i.test(one.lines.join(' ')))
      .flatMap((one) => labelsOf(one.lines, one.keyCaps).map((text) => stripTyped(text, one.marked)))
    expect(labels, 'the press has one label').toHaveLength(1)
    expect(labels[0], 'the press says what it does, in the heading\'s casing').toMatch(/^Show Kept Off\b/)
    expect(casingProblems(labels[0]!), `"${labels[0]}" takes Title Case`).toEqual([])
  })
}

/* `server/codes_routes.py:_lot_id` names a lot with no typed name `lot-<US Central day>-box<N>`, or `-mixed` for a
 * lot chosen by count. The venue is no part of it. The preview reply below is `do_codes_lot`'s, without `confirm`. */
for (const [when, at, day] of [
  ['8 PM, winter', '2026-12-22T20:00:00-06:00', '2026-12-22'],
  ['12:01 AM, summer', '2026-06-24T00:01:00-05:00', '2026-06-24'],
] as const) {
  for (const delivery of ['physical', 'digital'] as const) {
    test(`an empty Lot name previews the name a ${delivery} lot will get, at ${when}`, async ({ page }) => {
      await page.clock.setFixedTime(new Date(at))
      await seedPopulatedCodes(page)
      await page.route(/\/codes\/lots$/, (route) => {
        if (route.request().method() !== 'POST') return route.fallback()
        /* The server hands back the box and scope it was sent, and for a lot chosen by count the screen sends the
           typed number as the box too. */
        const asked = route.request().postDataJSON() as { box?: number; scope: string; count?: number }
        return route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            count: asked.count ?? 3,
            box: asked.box ?? null,
            scope: asked.scope,
            delivery,
            by_product: [{ product: 'booster', display: 'Booster pack', premium: false, count: 3 }],
            sets: [],
            premium_in_lot: 0,
            venue: 'ebay',
            built: false,
            sample: [],
            note: 'PREVIEW. Nothing is reserved.',
          }),
        })
      })
      await page.goto(`/${hashOf('codes')}`)
      await page.getByRole('button', { name: /Build a Lot/ }).first().click()
      const sheet = page.getByRole('dialog', { name: 'Build a Lot' })
      if (delivery === 'digital') {
        await sheet.getByRole('button', { name: 'Digital' }).click()
        await sheet.getByPlaceholder('1000').fill('3')
      } else {
        await sheet.getByRole('button', { name: /Choose a box/ }).click()
        await page.getByRole('option', { name: /SV commons/ }).click()
      }
      await sheet.getByRole('button', { name: 'Plan the lot' }).click()
      await expect(sheet.getByLabel('Lot name')).toHaveAttribute('placeholder', `lot-${day}-${delivery === 'digital' ? 'mixed' : 'box2'}`)
    })
  }
}
