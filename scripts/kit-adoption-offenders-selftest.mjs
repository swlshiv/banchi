#!/usr/bin/env node
/**
 * The R3 half of `make kit-adoption`: a screen that draws a raw control or paints for itself
 * fails, one offense at a time. Every case is fed strings, through the checker's own exports.
 *
 *     node scripts/kit-adoption-offenders-selftest.mjs
 *
 * WHAT THE CASES ASSUME OF `kit-adoption.mjs`:
 *   - `analyze(files)` reads the `.css` entries of the map as well as the `.ts` and `.tsx` ones;
 *   - each R3 violation carries `entry`, the string the list holds for it;
 *   - `judge` reads a third block, `offenders`: file -> rule -> [entry, ...];
 *   - `growth` counts that block by the rule with what was typed, over all screens.
 *
 * NEVER WRITES.
 */

import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import { analyze, growth, judge, RULES } from './kit-adoption.mjs'

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)))

const APP = "import { Home } from './Home'\nexport const ROUTES: readonly Route[] = [\n" +
  "  { path: '/', label: 'Home', view: Home, persona: 'owner' },\n]\n"
const HOME = "import { Page } from './kit'\nexport function Home() { return <Page title=\"Home\"><p>hi</p></Page> }\n"

/** A screen file holding one component that returns `jsx`. */
const screen = (jsx, name = 'Panel', head = '') => `${head}export function ${name}() { return <div>${jsx}</div> }\n`

/** The R3 violations of a tree: one passing route, the kit, and the files a case adds. */
function offenses(extra) {
  const files = new Map([
    ['app/src/App.tsx', APP],
    ['app/src/Home.tsx', HOME],
    ['app/src/kit/index.tsx', "export { Page } from './Page'\n"],
    ['app/src/kit/Page.tsx', 'export function Page({ children }) { return <main>{children}</main> }\n'],
    ...Object.entries(extra),
  ])
  return analyze(files).violations.filter((v) => v.rule.startsWith('R3-'))
}

const rules = (found) => found.map((v) => v.rule)
const entries = (found) => found.map((v) => v.entry)

/** The `offenders` block that lists exactly these violations, one entry for each copy. */
function listOf(found) {
  const out = {}
  for (const v of found) {
    assert.equal(typeof v.entry, 'string', `an ${v.rule} violation carries no entry to list`)
    ;((out[v.file] ??= {})[v.rule] ??= []).push(v.entry)
  }
  return out
}

const allowing = (offenders) => ({ static: {}, runtime: {}, offenders })

/** `judge` of a tree against a list: no errors, and what is unlisted and stale. */
function judged(found, offenders) {
  const out = judge(found, allowing(offenders))
  assert.deepEqual(out.errors, [], 'the offenders block is refused')
  return out
}

/** Growth from one `offenders` block to another, under rules both ends define. */
function grown(before, after, baseHas = () => true) {
  const all = new Set([...Object.keys(RULES), ...Object.values(before).flatMap(Object.keys), ...Object.values(after).flatMap(Object.keys)])
  const at = { static: new Set([...all].filter(baseHas)), runtime: new Set() }
  return growth(allowing(before), allowing(after), at, { static: all, runtime: new Set() })
}

const cases = []
const test = (name, body) => cases.push({ name, body })

/* ---- raw elements ---- */

const RAW = {
  button: '<button onClick={f}>Save</button>',
  a: '<a href="#/x">Orders</a>',
  img: '<img src="x.png" alt="" />',
  table: '<table><tbody /></table>',
  input: '<input type="text" />',
  textarea: '<textarea />',
  svg: '<svg viewBox="0 0 4 4" />',
}

for (const [tag, jsx] of Object.entries(RAW)) {
  test(`a raw <${tag}> on a screen is R3-${tag}, and the same tag in the kit is not`, () => {
    const found = offenses({ 'app/src/Panel.tsx': screen(jsx), 'app/src/kit/Thing.tsx': screen(jsx, 'Thing') })
    assert.deepEqual(found.map((v) => [v.file, v.rule]), [['app/src/Panel.tsx', `R3-${tag}`]])
    assert.ok(`R3-${tag}` in RULES, `R3-${tag} is not in RULES, so the list cannot name it`)
  })
}

test('each heading level on a screen is an offense, and <header> is not', () => {
  for (const level of [1, 2, 3, 4, 5, 6]) {
    const found = offenses({ 'app/src/Panel.tsx': screen(`<header><h${level}>Boxes</h${level}></header>`) })
    assert.equal(found.length, 1, `<h${level}>: ${JSON.stringify(rules(found))}`)
    assert.match(found[0].rule, new RegExp(`^R3-(heading|h${level})$`))
    assert.ok(found[0].rule in RULES, `${found[0].rule} is not in RULES`)
  }
})

test('an element entry is the component, the tag and its label or words, with no line number', () => {
  const jsx = '<button onClick={f}>Save</button><button aria-label="Close" className="x">\u00d7</button>'
  const at = (lead) => offenses({ 'app/src/Panel.tsx': `${lead}${screen(jsx)}` })
  assert.deepEqual(entries(at('')).sort(), ['Panel button Close', 'Panel button Save'])
  assert.deepEqual(entries(at('\n\n\n')).sort(), ['Panel button Close', 'Panel button Save'])
})

test('a second raw button in a component that has one listed is unlisted', () => {
  const one = offenses({ 'app/src/Panel.tsx': screen('<button>Save</button>') })
  const two = offenses({ 'app/src/Panel.tsx': screen('<button>Save</button><button>Save</button>') })
  assert.equal(two.length, 2, 'a repeated offense is one violation for each copy')
  assert.equal(judged(one, listOf(one)).unlisted.length, 0, 'the listed button still fails')
  assert.equal(judged(two, listOf(one)).unlisted.length, 1, 'one entry excused two copies')
  assert.equal(judged(one, listOf(two)).stale.length, 1, 'two entries outlived one copy')
})

test('an entry whose offense is gone is stale, and removing both passes', () => {
  const before = offenses({ 'app/src/Panel.tsx': screen('<button>Save</button>') })
  const after = offenses({ 'app/src/Panel.tsx': screen('<p>Saved</p>') })
  const stale = judged(after, listOf(before))
  assert.equal(stale.stale.length, 1)
  assert.match(JSON.stringify(stale.stale), /Panel button Save/)
  const clean = judged(after, {})
  assert.deepEqual([clean.unlisted, clean.stale], [[], []])
  assert.deepEqual(grown(listOf(before), {}).refused, [])
})

test('an older `static` entry excuses no R3 offense', () => {
  const found = offenses({ 'app/src/Panel.tsx': screen('<button>Save</button>') })
  const out = judge(found, { static: { 'app/src/Panel.tsx': { 'R3-button': 'lane' } }, runtime: {} })
  assert.equal(found.length, 1)
  assert.ok(out.unlisted.length === 1 || out.errors.length > 0, 'one `static` key excused every button in the file')
})

test('an unknown rule in `offenders` is refused by name', () => {
  const out = judge([], allowing({ 'app/src/Panel.tsx': { 'R3-nope': ['x'] } }))
  assert.match(out.errors.join('\n'), /R3-nope/)
})

test('a renamed or moved component with its entries passes and is no growth', () => {
  const before = offenses({ 'app/src/Panel.tsx': screen('<button>Save</button>') })
  const after = offenses({ 'app/src/Split.tsx': screen('<button>Save</button>', 'Renamed') })
  const other = offenses({ 'app/src/Panel.tsx': screen('<button>Delete</button>') })
  assert.equal(after.length, 1)
  const out = judged(after, listOf(after))
  assert.deepEqual([out.unlisted, out.stale], [[], []])
  assert.deepEqual(grown(listOf(before), listOf(after)).refused, [], 'a rename or a split read as growth')
  assert.equal(grown(listOf(before), listOf(other)).refused.length, 1, 'a different button replaced a listed one')
})

test('the list only shrinks: one more copy is refused, and a rule born here may list its first', () => {
  const one = offenses({ 'app/src/Panel.tsx': screen('<button>Save</button>') })
  const two = offenses({ 'app/src/Panel.tsx': screen('<button>Save</button><button>Save</button>') })
  assert.ok(grown(listOf(one), listOf(two)).refused.length > 0, 'a second listed copy is not seen as growth')
  const born = grown({}, listOf(one), (rule) => !rule.startsWith('R3-'))
  assert.deepEqual(born.refused, [])
  assert.ok(born.allowed.length > 0, 'growth does not read the offenders block')
})

test('a tag in a string, a comment or a template literal is not an element; one after a lone quote is', () => {
  const head = "const s = '<button>'\nconst t = `\n  /* <table>\n  // <img>\n`\nconst u = '//'\n// <a href=\"x\">\n"
  const quiet = offenses({ 'app/src/Panel.tsx': screen("{s}{t}{u}{/* <svg /> */}<p>Don't</p>", 'Panel', head) })
  assert.deepEqual(rules(quiet), [])
  const loud = offenses({ 'app/src/Panel.tsx': screen("{u}<p>Don't</p><button>Save</button>", 'Panel', head) })
  assert.deepEqual(rules(loud), ['R3-button'])
})

/* ---- replaced parts ---- */

const REPLACED = {
  './CardLocations': ['MarkSoldButton', 'UndoSaleButton'],
  './PullConfirm': ['PullConfirm'],
  './PositionLabel': ['PositionLabel'],
  './PositionBar': ['PositionBar'],
  './PlaceNeighbors': ['PlaceNeighbors'],
  './kit': ['Refusal', 'Retry', 'FailureNotice', 'UnreadLine', 'Tile', 'Chip', 'SectionPicker', 'PageHeader'],
}

for (const [from, names] of Object.entries(REPLACED)) {
  test(`a screen that imports ${names.join(', ')} from ${from} is R3-old-import, once for each`, () => {
    const head = `import { ${names.join(', ')} } from '${from}'\n`
    const found = offenses({ 'app/src/Pricing.tsx': screen('', 'Pricing', head), 'app/src/kit/Thing.tsx': screen('', 'Thing', head.replace("'./", "'../")) })
    assert.deepEqual(found.map((v) => [v.file, v.rule, v.entry]).sort(), names.map((n) => ['app/src/Pricing.tsx', 'R3-old-import', n]).sort())
  })
}

test('what nothing replaces is not on the list, and an alias does not hide a part that is', () => {
  const green = "import { CardLocations, ReadingAge, WantedWho, layoutsOf } from './CardLocations'\n" +
    "import { Button, Notice, type ChipProps } from './kit'\nimport type { PositionBarProps } from './PositionBar'\n"
  assert.deepEqual(rules(offenses({ 'app/src/Pricing.tsx': screen('', 'Pricing', green) })), [])
  const red = "import { Chip as Choice } from './kit'\n"
  assert.deepEqual(entries(offenses({ 'app/src/Pricing.tsx': screen('', 'Pricing', red) })), ['Chip'])
})

/* ---- card facts ---- */

test('a card fact written into the page by hand is R3-card-fact', () => {
  const reads = ['set_name', 'set', 'number', 'number_display', 'condition', 'rarity', 'finish', 'printing'].map((f) => `card.${f}`)
  for (const read of [...reads, 'card.number_display ?? "-"', 'card.listing.finish']) {
    const found = offenses({ 'app/src/Panel.tsx': screen(`<span>{${read}}</span>`) })
    assert.deepEqual(rules(found), ['R3-card-fact'], `{${read}}`)
  }
})

test('a card fact read for a filter, a sort, a key or CardLine, and an order number, are no offense', () => {
  const green = screen(
    "{rows.filter((card) => card.condition === 'NM').sort((a, b) => a.rarity.localeCompare(b.rarity))" +
      '.map((card) => <CardLine key={card.number} name={card.name} set={card.set_name} number={card.number} condition={card.condition} />)}' +
      '<p>Order {order.number}</p><p>{sale.order.number}</p>',
  )
  assert.deepEqual(rules(offenses({ 'app/src/Panel.tsx': green })), [])
  const red = green.replace('<p>Order', '<b>{card.condition}</b><p>Order')
  assert.deepEqual(rules(offenses({ 'app/src/Panel.tsx': red })), ['R3-card-fact'])
})

/* ---- paint ---- */

const sheet = (css, file = 'app/src/Pricing.css') => offenses({ [file]: css })

const PAINT = [
  'color: red', 'background: var(--bn-surface)', 'background-color: red', 'background-image: url(x.png)',
  'border: 1px solid var(--bn-line)', 'border-bottom-color: red', 'outline: 2px solid red', 'box-shadow: var(--bn-shadow)',
  'text-shadow: 0 1px red', 'border-radius: var(--bn-r-sm)', 'font-size: var(--bn-fs-sm)', 'font-weight: 700',
  'font-family: var(--bn-font-mono)', 'font: 12px serif', 'letter-spacing: 0.1em', 'text-decoration: underline', 'fill: red',
  'stroke: red', 'opacity: 0.5', 'filter: blur(2px)', 'z-index: 4', 'text-overflow: ellipsis', '-webkit-line-clamp: 2',
]

test('each kind of paint in a screen sheet is R3-paint', () => {
  const missed = PAINT.filter((decl) => rules(sheet(`.pricing-row { ${decl}; }`)).join() !== 'R3-paint')
  assert.deepEqual(missed, [])
  assert.ok('R3-paint' in RULES)
})

test('layout, custom properties and the always-legal values are no paint', () => {
  const green = '.a { display: grid; gap: var(--bn-2); grid-template-columns: 1fr auto; margin: 0 auto; padding: 4px; width: 90px; transform: scale(2); overflow: hidden; --tone: var(--bn-ok); }\n' +
    '.b { color: inherit; background: none; border: 0; outline: none; box-shadow: none; fill: currentColor; stroke: transparent; }\n'
  assert.deepEqual(rules(sheet(green)), [])
  assert.deepEqual(rules(sheet(`${green}.c { color: var(--bn-ink); }`)), ['R3-paint'])
})

test('`color: var(--bn-ink)` on a new selector of a listed sheet is unlisted, and a new gap or grid is not', () => {
  const base = '.pricing-row { color: var(--bn-ink); }\n'
  const listed = listOf(sheet(base))
  const layout = judged(sheet(`${base}.pricing-new { display: grid; gap: var(--bn-3); }`), listed)
  assert.deepEqual([layout.unlisted, layout.stale], [[], []])
  const painted = sheet(`${base}.pricing-new { color: var(--bn-ink); }`)
  assert.equal(judged(painted, listed).unlisted.length, 1)
  assert.equal(grown(listed, listOf(painted)).refused.length, 1)
})

test('a paint entry names the at-rule, the selector and the property, and never the value', () => {
  const css = (value) => `@media (max-width: 820px) { .pricing-row { color: ${value}; } }`
  const [entry] = entries(sheet(css('var(--bn-ink)')))
  assert.equal(typeof entry, 'string')
  for (const part of ['@media (max-width: 820px)', '.pricing-row', 'color']) assert.ok(entry.includes(part), `${entry} lacks ${part}`)
  assert.ok(!entry.includes('bn-ink'), `${entry} holds the value, so a new token is a new offense`)
  assert.deepEqual(entries(sheet(css('var(--bn-ink-2)'))), [entry])
})

test('a renamed selector is no growth, and a different property is', () => {
  const before = listOf(sheet('.a { color: red; }'))
  assert.deepEqual(grown(before, listOf(sheet('.b { color: red; }', 'app/src/Orders.css'))).refused, [])
  assert.equal(grown(before, listOf(sheet('.a { background: red; }'))).refused.length, 1)

  // An element's class is a selector and a card's variable is a name, so neither is what was typed.
  const listed = (jsx) => listOf(offenses({ 'app/src/Panel.tsx': screen(jsx) }))
  const refused = ([from, to]) => grown(listed(from), listed(to)).refused.length
  const button = (cls, words = 'Save') => `<button${cls && ` className="${cls}"`}>${words}</button>`
  const renamed = {
    'a renamed class': [button('orders-open'), button('orders-go')],
    'an added state class': [button('orders-open'), button('orders-open is-busy')],
    'a first class': [button(''), button('orders-open')],
    'a removed class': [button('orders-open'), button('')],
    'new words on a classed button': [button('orders-open'), button('orders-open', 'Keep')],
    'a class that moved from one button to another': [button('a', 'Keep') + button(''), button('s') + button('', 'Keep')],
    'a renamed link class': ['<a className="a-link">Orders</a>', '<a className="b-link">Orders</a>'],
    'a renamed input class': ['<input className="a-box" />', '<input className="b-box" />'],
    'a renamed heading class': ['<h2 className="a-head">Boxes</h2>', '<h2 className="b-head">Boxes</h2>'],
    'a renamed card variable': ['<span>{card.set_name}</span>', '<span>{c.set_name}</span>'],
  }
  for (const [what, pair] of Object.entries(renamed)) assert.equal(refused(pair), 0, `${what} read as growth`)
  const added = {
    'one more classed button': [button('a'), button('a') + button('b')],
    'a button turned into a link': [button('a'), '<a className="a">Save</a>'],
    'another card field': ['<span>{card.set_name}</span>', '<span>{card.rarity}</span>'],
  }
  for (const [what, pair] of Object.entries(added)) assert.equal(refused(pair), 1, `${what} passed as no growth`)
})

test('a `.bn-` class in a screen selector is R3-paint, and the text of one in a string or a comment is not', () => {
  assert.deepEqual(rules(sheet('.pricing-row .bn-btn { gap: 4px; }')), ['R3-paint'])
  const green = "/* .bn-btn { color: red } */\n.a::before { content: '.bn-btn { color: red }'; }\n.a { grid-area: bn-x; }"
  assert.deepEqual(rules(sheet(green)), [])
})

test('a comment opener inside a CSS string does not hide the paint after it', () => {
  assert.deepEqual(rules(sheet(".a::before { content: '/*'; color: red; }\n.b { color: red; } /* x */")), ['R3-paint', 'R3-paint'])
})

test("style={{ color: 'red' }} on a screen is R3-paint, in each shape that names the property", () => {
  for (const style of ["{{ color: 'red' }}", "{{ backgroundColor: tone }}", '{{ borderRadius: 4 }}', '{{ opacity: dim ? 0.5 : 1 }}', '{{ zIndex: 3 }}', "{on ? { color: 'red' } : undefined}"]) {
    assert.deepEqual(rules(offenses({ 'app/src/Panel.tsx': screen(`<p style=${style}>x</p>`) })), ['R3-paint'], style)
  }
})

test('a style prop may set layout, custom properties and the always-legal values', () => {
  const green = "<p style={{ width: `${pct}%`, transform: 'scale(2)', gridArea: 'a', '--i': 2, color: 'inherit', background: 'none', border: 0 } as CSSProperties}>x</p><p style={cropStyle(crop)}>y</p>"
  assert.deepEqual(rules(offenses({ 'app/src/Panel.tsx': screen(green) })), [])
  assert.deepEqual(rules(offenses({ 'app/src/Panel.tsx': screen(`${green}<p style={{ fontWeight: 700 }}>z</p>`) })), ['R3-paint'])
})

/* ---- outside the rules ---- */

const INSIDE = '<button style={{ color: tone }}>x</button>'
const PAINTED = '.a { color: red; }\n.bn-btn { background: red; }'

test('a new specimen in Gallery, SearchField, and the kit and its sheets are outside the rules', () => {
  const outside = {}
  for (const file of ['app/src/Gallery.tsx', 'app/src/SearchField.tsx', 'app/src/kit/Thing.tsx']) outside[file] = screen(`${INSIDE}<input /><h2>x</h2>`)
  for (const file of ['Gallery.css', 'SearchField.css', 'tokens.css', 'base.css', 'fonts.css', 'kit.css', 'kit/data.css']) outside[`app/src/${file}`] = PAINTED
  assert.deepEqual(offenses(outside).map((v) => v.file), [])
  const found = offenses({ ...outside, 'app/src/Pricing.css': '.a { color: red; }' })
  assert.deepEqual(found.map((v) => v.file), ['app/src/Pricing.css'])
})

test("Capture's four live pieces are outside the rules, and its other paint is not", () => {
  const css = ['.capture-lamp', '.capture-lamp.is-live .bn-icon', '.capture-meter-fill', '.capture-meter.is-present .capture-meter-fill',
    '.capture-ring-fill', '.capture-pauseplay', '.capture-pauseplay.is-paused'].map((s) => `${s} { color: red; }`).join('\n')
  const tsx = screen(
    '<svg className="capture-ring" viewBox="0 0 48 48"><circle className="capture-ring-track" /></svg>' +
      "<button type=\"button\" className={paused ? 'capture-pauseplay is-paused' : 'capture-pauseplay is-running'}>x</button>",
    'CaptureScreen',
  )
  const extra = { 'app/src/CaptureScreen.tsx': tsx, 'app/src/CaptureScreen.css': css }
  assert.deepEqual(entries(offenses(extra)), [])
  assert.deepEqual(rules(offenses({ ...extra, 'app/src/CaptureScreen.css': `${css}\n.capture-shutter { color: red; }` })), ['R3-paint'])
})

test("Home's card stack and ranked line are outside the rules, and the rest of Home is not", () => {
  const css = ['.home-deck-card', '.home-deck-card-1', '.home-standing-row', ".home-standing[data-tone='warn']"].map((s) => `${s} { color: red; }`).join('\n')
  const tsx = "import { Page } from './kit'\n" +
    'export function Home() { return <Page title="Home"><a className="home-deck" href="#/inventory"><img className="home-deck-photo bn-crop" src={src} alt="" /></a><StandingLine /></Page> }\n' +
    'function StandingLine() { return <a className="home-standing-row" href={href}>x</a> }\n'
  const extra = { 'app/src/Home.tsx': tsx, 'app/src/Home.css': css }
  assert.deepEqual(entries(offenses(extra)), [])
  const red = { 'app/src/Home.css': `${css}\n.home-box { color: red; }`, 'app/src/Home.tsx': tsx.replace('<StandingLine />', '<a className="home-more" href="#/runs">All</a>') }
  assert.deepEqual(rules(offenses(red)).sort(), ['R3-a', 'R3-paint'])
})

/* ---- the committed list, and the target that runs this file ---- */

test('the committed list names the paint of Pricing.css and the raw elements of the screens', () => {
  const { offenders = {} } = JSON.parse(fs.readFileSync(path.join(ROOT, 'scripts/kit-adoption-allow.json'), 'utf8'))
  assert.ok(offenders['app/src/Pricing.css']?.['R3-paint']?.length > 0, 'no paint of a screen sheet is listed')
  assert.ok(Object.values(offenders).some((byRule) => byRule['R3-button']?.length > 0), 'no raw button is listed')
})

test('`make kit-adoption-selftest` runs this file', () => {
  const makefile = fs.readFileSync(path.join(ROOT, 'Makefile'), 'utf8')
  const recipe = /^kit-adoption-selftest:.*\n((?:\t.*\n)+)/m.exec(makefile)?.[1] ?? ''
  assert.match(recipe, /kit-adoption-offenders-selftest\.mjs/)
  assert.match(recipe, /kit-adoption\.mjs --self-test/)
})

let failed = 0
for (const c of cases) {
  try {
    c.body()
    console.log(`  ok   ${c.name}`)
  } catch (error) {
    failed += 1
    const kind = error.code === 'ERR_ASSERTION' ? 'assert' : 'CRASH'
    console.log(`  FAIL ${c.name}\n       ${kind}: ${String(error.message).split('\n').slice(0, 3).join(' | ')}`)
  }
}
console.log(`kit-adoption offenders self-test: ${cases.length - failed} of ${cases.length} cases pass`)
if (failed > 0) process.exit(1)
