// Protects: Every word, mark and edge can be read on the ground it stands on, in every theme: each screen at 1440 wide, and a selected row, a tag, a notice, a state word, a press under the pointer, a finished Pricing row, an old trend strip and the Capture stage. The screenshot tool's route list names every screen.
// Governs: D50, D313
import { test, expect, type Page } from '@playwright/test'
import { readdirSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import ts from 'typescript'
import { THEMES } from '../src/deviceMemory'
import { addAxe, runAxe } from './axe'
import { settleFonts } from './fontsReady'
import { settleMotion } from './motionSettled'
import { setViewport } from './phoneSwitch'
import { ROUTE_TABLE } from './routeTable'
import { sealEveryTest } from './shell'
import { wear } from './themeAttrs'

/* EVERY SCREEN, IN EVERY THEME. `ROUTES` and `THEMES` are read from their homes, so a new screen or theme
 * joins with no edit here. Each screen loads once, with the replies `scaffold.spec.ts` draws it with, and is
 * then drawn in each theme by the attributes that theme puts on `<html>`. */

sealEveryTest({ store: true, cards: 40 })

/** The screen's own ready mark: its frame is drawn and nothing but the kit page's busy specimens is still
 *  loading. It fails rather than measure a skeleton. */
async function ready(page: Page, path: string): Promise<void> {
  await page.waitForLoadState('networkidle')
  await settleFonts(page)
  await expect(page.locator('main').first(), `${path} drew no <main>`).toBeVisible()
  await expect(page.locator('[aria-busy="true"]:not([data-specimen] *)'), `${path} is still loading`).toHaveCount(0)
}

for (const route of ROUTE_TABLE) {
  test(`${route.path} keeps its text readable in every theme`, async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce', colorScheme: 'light' })
    await setViewport(page, { width: 1440, height: 900 })
    await page.goto(`/#${route.path}`)
    await ready(page, route.path)
    await addAxe(page)

    const faint: string[] = []
    const grounds = new Set<string>()
    for (const { id } of THEMES) {
      await wear(page, id)
      grounds.add(await page.evaluate(() => getComputedStyle(document.body).backgroundColor + getComputedStyle(document.documentElement).getPropertyValue('--bn-accent')))
      const { violations, judged } = await runAxe(page, [['body']], {
        runOnly: { type: 'rule', values: ['color-contrast'] },
      })
      expect(judged, `${route.path} in ${id}: the contrast rule judged no text`).toBeGreaterThan(0)
      for (const v of violations) faint.push(`${route.path} ${id}: ${v.target}. ${v.says}`)
    }
    expect(grounds.size, 'control: each theme painted its own colors').toBe(THEMES.length)
    expect(faint, `text too faint to read:\n${faint.join('\n')}`).toEqual([])
  })
}

/* THE GROUNDS, AS THEY ARE DRAWN. Each probe wears the class a screen wears, on `#/gallery`, where every sheet
 * of the app is loaded. A probe's markup names the element whose background is chosen (`data-host`), the element
 * whose ground is asked for (`data-probe`) and the words measured on it (`data-word`). A canvas composites the
 * backgrounds, the opacity of each element and the word's own color, so the number is the pixel that is drawn. */
type Rgb = readonly number[]
type Drawn = { ground: Rgb; words: { name: string; ink: Rgb; ground: Rgb; weight: number }[] }

/* Two grounds no token holds: an opaque ground reads the same on both. */
const SENTINELS = ['rgb(255, 0, 255)', 'rgb(0, 255, 0)'] as const
const PAGE_GROUNDS = ['var(--bn-bg)', 'var(--bn-surface)', 'var(--bn-surface-3)'] as const

const BLOOMS: readonly string[] = ['abyssal-bloom', 'carnival-midway']

/** Put the markup on the page, alone and on top, so a pointer can reach it. */
async function mount(page: Page, html: string): Promise<void> {
  await page.evaluate((markup) => {
    document.getElementById('contrast-probe')?.remove()
    const box = document.createElement('div')
    box.id = 'contrast-probe'
    box.style.cssText = 'position:fixed;top:0;left:0;width:480px;z-index:2147483647'
    box.innerHTML = markup
    document.body.append(box)
  }, html)
  await settleMotion(page)
}

async function drawn(page: Page, under: string): Promise<Drawn> {
  return page.evaluate((hostGround) => {
    const box = document.getElementById('contrast-probe')!
    const host = box.querySelector<HTMLElement>('[data-host]')!
    host.style.background = hostGround
    const canvas = document.createElement('canvas')
    canvas.width = canvas.height = 1
    const paint = canvas.getContext('2d', { willReadFrequently: true })!
    const pixel = () => Array.from(paint.getImageData(0, 0, 1, 1).data.slice(0, 3))
    const fill = (color: string, alpha: number) => {
      paint.globalAlpha = alpha
      paint.fillStyle = color
      paint.fillRect(0, 0, 1, 1)
    }
    const under = (el: Element) => {
      const chain: Element[] = []
      for (let e: Element | null = el; e && e !== host.parentElement; e = e.parentElement) chain.unshift(e)
      let alpha = 1
      for (const e of chain) {
        const style = getComputedStyle(e)
        alpha *= Number(style.opacity)
        fill(style.backgroundColor, alpha)
        /* a flat tint laid over a ground as a gradient of one color */
        for (const flat of style.backgroundImage.matchAll(/linear-gradient\(((?:rgba?|color)\([^)]*\))/g)) fill(flat[1]!, alpha)
        /* a flat tint laid as an inset shadow with no offset, spread wider than the element; a 1px ring is no tint */
        for (const flat of style.boxShadow.matchAll(/((?:rgba?|color)\([^)]*\)) 0px 0px 0px ([\d.]+)px inset/g)) {
          if (Number(flat[2]) >= 100) fill(flat[1]!, alpha)
        }
      }
      return { alpha, ground: pixel() }
    }
    const probe = box.querySelector('[data-probe]')!
    return {
      ground: under(probe).ground,
      words: Array.from(box.querySelectorAll<HTMLElement | SVGElement>('[data-word]')).map((el) => {
        const { alpha, ground } = under(el)
        const style = getComputedStyle(el)
        /* a drawn line has no `color` of its own: its ink is its stroke */
        fill(el instanceof SVGElement ? style.stroke : style.color, alpha)
        return { name: el.dataset.word ?? '', ink: pixel(), ground, weight: Number(style.fontWeight) }
      }),
    }
  }, under)
}

/** A color as a canvas draws it over `base`; `share` is how much of it is laid. */
async function over(page: Page, color: string, base: string, share = 1): Promise<Rgb> {
  return page.evaluate(
    ([color, base, share]) => {
      const resolve = (css: string) => {
        const el = document.createElement('span')
        el.style.color = css
        document.body.append(el)
        const value = getComputedStyle(el).color
        el.remove()
        return value
      }
      const canvas = document.createElement('canvas')
      canvas.width = canvas.height = 1
      const paint = canvas.getContext('2d', { willReadFrequently: true })!
      paint.fillStyle = resolve(base as string)
      paint.fillRect(0, 0, 1, 1)
      paint.globalAlpha = share as number
      paint.fillStyle = resolve(color as string)
      paint.fillRect(0, 0, 1, 1)
      return Array.from(paint.getImageData(0, 0, 1, 1).data.slice(0, 3))
    },
    [color, base, share] as const,
  )
}

const hex = (rgb: Rgb) => `#${rgb.map((v) => v.toString(16).padStart(2, '0')).join('')}`
const apart = (a: Rgb, b: Rgb) => Math.max(...a.map((v, i) => Math.abs(v - b[i]!)))
const ratio = (a: Rgb, b: Rgb) => {
  const light = (rgb: Rgb) => {
    const [r, g, bl] = rgb.map((c) => (c / 255 <= 0.04045 ? c / 255 / 12.92 : ((c / 255 + 0.055) / 1.055) ** 2.4))
    return 0.2126 * r! + 0.7152 * g! + 0.0722 * bl!
  }
  const [hi, lo] = [light(a), light(b)].sort((x, y) => y - x)
  return (hi! + 0.05) / (lo! + 0.05)
}
/* Each word under 4.5 to 1, as one line of the failure. */
const faintWords = (at: string, shot: Drawn) =>
  shot.words.filter((w) => ratio(w.ink, w.ground) < 4.5).map((w) => `${at}: ${w.name} ${ratio(w.ink, w.ground).toFixed(2)} to 1`)
const word = (name: string, attrs: string) => `<span data-word="${name}" ${attrs}>Word</span>`

async function gallery(page: Page): Promise<void> {
  await page.emulateMedia({ reducedMotion: 'reduce', colorScheme: 'light' })
  await setViewport(page, { width: 1440, height: 900 })
  await page.goto('/#/gallery')
  await ready(page, '/gallery')
}

/* The words a row carries. A name that is not built yet falls back to the color that does that job today. */
const ROW_WORDS = [
  word('the name', ''),
  word('a value', 'style="color:var(--bn-ink-2)"'),
  word('a quiet word', 'style="color:var(--bn-ink-3)"'),
  word('a link', 'style="color:var(--bn-link, var(--bn-accent))"'),
  word('an ok state word', 'class="pricing-state-ok"'),
  word('a warning state word', 'class="pricing-state-warn"'),
  word('a danger state word', 'style="color:var(--bn-word-danger, var(--bn-danger))"'),
  word('a live state word', 'style="color:var(--bn-word-live, var(--bn-live))"'),
].join(' ')

const SELECTED_ROWS = [
  ['button', 'class="bn-list-row" aria-selected="true"'],
  ['button', 'class="bn-list-row" aria-current="true"'],
  ['button', 'class="browse-boxcell" aria-current="true"'],
  ['button', 'class="browse-row" aria-current="true"'],
  ['div', 'class="orders-index-item is-selected"'],
  ['button', 'class="orders-walk-press bn-here" aria-current="true"'],
  ['div', 'class="review-row" aria-current="true"'],
  ['button', 'class="run-row" aria-current="true"'],
  ['button', 'class="bn-cmdk-item bn-here" aria-selected="true"'],
] as const

test('a selected row stands on one opaque ground in every theme, under the pointer too, and its words can be read', async ({ page }) => {
  /* The same kind of sweep: 25 s on a shared runner, against a 30 s limit. */
  test.slow()
  await gallery(page)
  const seeThrough: string[] = []
  const wrongGround: string[] = []
  const hoverSeeThrough: string[] = []
  const faint: string[] = []
  for (const { id } of THEMES) {
    await wear(page, id)
    /* light lays its own 10%, dark its own 14%, and the two blooms come down from 16% to 10% */
    const share = BLOOMS.includes(id) ? 0.1 : null
    const want = share
      ? await over(page, 'var(--bn-accent)', 'var(--bn-surface)', share)
      : await over(page, 'var(--bn-accent-tint)', 'var(--bn-surface)')
    for (const [tag, attrs] of SELECTED_ROWS) {
      const at = `${id} ${attrs}`
      await page.mouse.move(1000, 800)
      await mount(page, `<div data-host><${tag} ${attrs} data-probe>${ROW_WORDS}</${tag}></div>`)
      const [a, b] = [await drawn(page, SENTINELS[0]), await drawn(page, SENTINELS[1])]
      if (apart(a.ground, b.ground) > 1) seeThrough.push(at)
      for (const ground of PAGE_GROUNDS) {
        const shot = await drawn(page, ground)
        if (apart(shot.ground, want) > 1) wrongGround.push(`${at} on ${ground}: ${hex(shot.ground)}, not ${hex(want)}`)
        faint.push(...faintWords(`${at} on ${ground}`, shot))
      }
      await page.locator('#contrast-probe [data-probe]').hover()
      await settleMotion(page)
      const [c, d] = [await drawn(page, SENTINELS[0]), await drawn(page, SENTINELS[1])]
      if (apart(c.ground, d.ground) > 1) hoverSeeThrough.push(at)
    }
  }
  expect.soft(seeThrough, 'selected rows whose ground shows what is under them').toEqual([])
  expect.soft(hoverSeeThrough, 'selected rows that turn see-through under the pointer').toEqual([])
  expect.soft(wrongGround, 'selected rows that are not the accent tint over the surface').toEqual([])
  expect.soft(faint, 'words too faint on a selected row').toEqual([])
})

const TAGS = [
  ...['accent', 'ok', 'warn', 'danger', 'live'].map((tone) => `class="bn-pill bn-pill-${tone}"`),
  'class="review-chip review-chip-warn"',
  'class="review-chip review-chip-sorted"',
  'class="review-tag review-tag-sorted"',
  'class="nb-end"',
  'class="review-claim"',
]
/* A notice's words, by the classes its own screen gives them. `the quiet words` are the faintest it carries. */
const NOTICE_WORDS = [
  word('the title', 'class="bn-notice-title"'),
  word('the sentence', 'class="bn-notice-body"'),
  word('the quiet words', 'class="bn-notice-code"'),
].join(' ')
const BANNER_WORDS = [word('the title', ''), word('the sentence', '')].join(' ')
const REASON_WORDS = [
  word('the title', 'class="orders-line-says"'),
  word('the sentence', 'class="orders-line-remedy"'),
  word('the quiet words', 'class="orders-line-breakdown"'),
].join(' ')
const NOTICES = [
  ...['', ' bn-notice-ok', ' bn-notice-warn', ' bn-notice-danger'].map((tone) => [`class="bn-notice${tone}"`, NOTICE_WORDS] as const),
  ...['is-warn', 'is-danger'].map((tone) => [`class="codes-banner ${tone}"`, BANNER_WORDS] as const),
  ...['ok', 'warn', 'danger'].map((tone) => [`class="orders-reason orders-reason-${tone}"`, REASON_WORDS] as const),
]

test('a tag and a notice stand on an opaque tint of their tone in every theme, and their words can be read', async ({ page }) => {
  /* One mount and measure for each probe in each theme: 28 s alone on a shared runner, against a 30 s limit. */
  test.slow()
  await gallery(page)
  const seeThrough: string[] = []
  const untinted: string[] = []
  const faint: string[] = []
  const quiet: string[] = []
  const cases = [...TAGS.map((attrs) => [attrs, word('its word', '')] as const), ...NOTICES]
  for (const { id } of THEMES) {
    await wear(page, id)
    const surface = await over(page, 'var(--bn-surface)', 'var(--bn-surface)')
    const ink2 = hex(await over(page, 'var(--bn-ink-2)', 'var(--bn-surface)'))
    for (const [attrs, words] of cases) {
      const at = `${id} ${attrs}`
      await mount(page, `<div data-host><div ${attrs} data-probe>${words}</div></div>`)
      const [a, b] = [await drawn(page, SENTINELS[0]), await drawn(page, SENTINELS[1])]
      if (apart(a.ground, b.ground) > 1) seeThrough.push(at)
      for (const ground of PAGE_GROUNDS) {
        const shot = await drawn(page, ground)
        if (apart(shot.ground, surface) <= 1) untinted.push(`${at} on ${ground}`)
        faint.push(...faintWords(`${at} on ${ground}`, shot))
      }
      const faintest = (await drawn(page, 'var(--bn-surface)')).words.find((w) => w.name === 'the quiet words')
      if (faintest && hex(faintest.ink) !== ink2) quiet.push(`${at}: ${hex(faintest.ink)}, not ${ink2}`)
      /* the same tag on a selected row */
      await mount(page, `<div data-host><div class="bn-list-row" aria-selected="true"><div ${attrs} data-probe>${words}</div></div></div>`)
      faint.push(...faintWords(`${at} on a selected row`, await drawn(page, 'var(--bn-surface)')))
    }
  }
  /* a red or green press on a notice of its own tone, under the pointer: one tint over the surface, never two */
  const presses: string[] = []
  const bare: string[] = []
  for (const { id } of THEMES) {
    await wear(page, id)
    const surface = await over(page, 'var(--bn-surface)', 'var(--bn-surface)')
    for (const tone of ['danger', 'ok']) {
      const at = `${id} bn-btn-${tone} on bn-notice-${tone}`
      await page.mouse.move(1000, 800)
      await mount(page, `<div data-host><div class="bn-notice bn-notice-${tone}"><button class="bn-btn bn-btn-${tone}" data-probe>${word('its word', '')}</button></div></div>`)
      await page.locator('#contrast-probe [data-probe]').hover()
      await settleMotion(page)
      const shot = await drawn(page, 'var(--bn-surface)')
      if (apart(shot.ground, surface) <= 1) bare.push(at)
      presses.push(...faintWords(at, shot))
    }
  }
  expect.soft(bare, 'control: each press under the pointer was drawn with its tint').toEqual([])
  expect.soft(presses, 'words too faint on a press under the pointer, on a notice of its tone').toEqual([])
  expect.soft(seeThrough, 'tags and notices whose ground shows what is under them').toEqual([])
  expect.soft(untinted, 'tags and notices that lost the tint of their tone').toEqual([])
  expect.soft(quiet, "a notice's quiet words are ink-2").toEqual([])
  expect.soft(faint, 'words too faint on a tag or a notice').toEqual([])
})

/* The text colors of each look. `word-*` is a state word that stands alone: the plain tone where that reads on
 * every ground of the look, else the ink a tag of that tone has. `danger` and `live` are the fills and marks,
 * which keep their reds, and money keeps its color. */
const COLORS: Record<string, Record<string, string>> = {
  light: { 'word-ok': '#11733a', 'word-warn': '#a14b09', 'word-danger': '#b91c1c', 'word-live': '#a53f12', 'ink-3': '#666c76', danger: '#b91c1c', live: '#d63d2b', money: '#0f1217' },
  dark: { 'word-ok': '#3ddc84', 'word-warn': '#f5a524', 'word-danger': '#ff5c5c', 'word-live': '#ff6a58', 'ink-3': '#88909d', danger: '#ff5c5c', live: '#ff6a58', money: '#eef0f4' },
  'abyssal-bloom': { 'word-ok': '#4dffb8', 'word-warn': '#ffb020', 'word-danger': '#ff5f81', 'word-live': '#fe6644', 'ink-3': '#8bb3c4', danger: '#ff2e6d', live: '#ff5a36', money: '#ffd76a' },
  'carnival-midway': { 'word-ok': '#4dff9e', 'word-warn': '#ffab2e', 'word-danger': '#ff4a72', 'word-live': '#fe514b', 'ink-3': '#ad95c6', danger: '#ff1a63', live: '#ff3b3b', money: '#ffe066' },
}

test('each look has the new color names, its text colors, and keeps its fills, marks and money', async ({ page }) => {
  await gallery(page)
  expect(THEMES.map((t) => t.id as string).sort(), 'control: the table names every theme').toEqual(Object.keys(COLORS).sort())
  for (const { id } of THEMES) {
    await wear(page, id)
    const missing = await page.evaluate(() => {
      const root = getComputedStyle(document.documentElement)
      return ['--bn-link', '--bn-track', '--bn-row-here', '--bn-word-ok', '--bn-word-warn', '--bn-word-danger', '--bn-word-live'].filter(
        (name) => root.getPropertyValue(name).trim() === '',
      )
    })
    expect.soft(missing, `${id}: names that are not built`).toEqual([])
    for (const [name, value] of Object.entries(COLORS[id]!)) {
      expect.soft(hex(await over(page, `var(--bn-${name}, transparent)`, 'rgb(1, 2, 3)')), `${id}: --bn-${name}`).toBe(value)
    }
    if (missing.length) continue
    expect.soft(hex(await over(page, 'var(--bn-link)', 'rgb(1, 2, 3)')), `${id}: a link is the accent`).toBe(hex(await over(page, 'var(--bn-accent)', 'rgb(1, 2, 3)')))
    const onPink = await over(page, 'var(--bn-row-here)', SENTINELS[0])
    expect.soft(apart(onPink, await over(page, 'var(--bn-row-here)', SENTINELS[1])), `${id}: --bn-row-here is opaque`).toBeLessThanOrEqual(1)
  }
})

/* A state word that stands alone, by the class a screen gives it. */
const STATE_WORDS = [
  ['word-ok', 'pricing-state-ok', 'class="pricing-state pricing-state-ok"'],
  ['word-warn', 'pricing-state-warn', 'class="pricing-state pricing-state-warn"'],
  ['word-warn', 'pricing-flag', 'class="pricing-flag" data-tone="warn"'],
  ['word-warn', 'pricing-reason', 'class="pricing-reason" data-tone="warn"'],
  ['word-warn', 'pricemovers-read', 'class="pricemovers-read" data-failed="true"'],
  ['word-warn', 'pricesasof-read', 'class="pricesasof-read" data-failed="true"'],
  ['word-warn', 'codes-unclaimed', 'class="codes-unclaimed"'],
  ['word-warn', 'capture-meta-alert', 'class="capture-meta-alert"'],
  ['word-danger', 'pricing-sheet-bad', 'class="pricing-sheet-bad"'],
] as const

test('a state word that stands alone takes the word color of its tone, and can be read on every ground', async ({ page }) => {
  await gallery(page)
  const wrong: string[] = []
  const faint: string[] = []
  for (const { id } of THEMES) {
    await wear(page, id)
    for (const [tone, name, attrs] of STATE_WORDS) {
      await mount(page, `<div data-host><div data-probe>${word(name, attrs)}</div></div>`)
      for (const ground of [...PAGE_GROUNDS, 'var(--bn-surface-2)']) {
        const shot = await drawn(page, ground)
        faint.push(...faintWords(`${id} on ${ground}`, shot))
        const ink = hex(shot.words[0]!.ink)
        if (ground === 'var(--bn-surface)' && ink !== COLORS[id]![tone]) wrong.push(`${id} ${name}: ${ink}, not ${COLORS[id]![tone]}`)
      }
    }
  }
  expect.soft(wrong, 'state words that do not wear the word color of their tone').toEqual([])
  expect.soft(faint, 'state words too faint to read').toEqual([])
})

/* A finished row is quieter and an old trend strip is muted, and neither is faded past reading. The first child of
 * `[data-host]` is a spacer in the striped probe, so the row is an even one. */
const FACTS = ['cond', 'set', 'number', 'rarity'].map((fact) => word(`the ${fact}`, `class="pricing-${fact}"`)).join(' ')
const figure = (col: string, label: string) =>
  `<span class="pricing-ref pricing-col-${col}">${word(`the ${label} label`, 'class="pricing-ref-label"')}${word(`the ${label} figure`, 'class="bn-money pricing-ref-money"')}</span>`
const pricingRow = (cap: 'full' | 'room') =>
  `<div class="pricing-row" data-cap="${cap}" data-probe><div class="pricing-id"><a href="#/gallery" data-word="the name" class="bn-datalink pricing-name">Name</a><span class="pricing-meta">${FACTS}</span></div>` +
  `<span class="pricing-refs">${figure('market', 'Market')}${figure('low', 'Lowest')}</span>` +
  `<span class="pricing-ref pricing-col-range">${word('the range line', 'class="pricing-range-line"')}</span></div>`
const strips = (stale: boolean) =>
  `<div data-probe>${['up', 'down', 'flat']
    .map(
      (direction) =>
        `<span class="pricetrend${stale ? ' bn-trend-old' : ''}"${stale ? ' data-stale="true"' : ''}>` +
        `<span class="pricetrend-mini${direction === 'flat' ? ' bn-trend-quiet' : ''}" data-direction="${direction}">` +
        `<svg class="pricetrend-spark" viewBox="0 0 56 18"><polyline data-word="the ${direction} line" points="0,14 56,4" pathLength="1" /></svg>` +
        `${word(`the ${direction} figure`, 'class="pricetrend-figure bn-trend-figure"')}</span></span>`,
    )
    .join('')}</div>`

test('a finished Pricing row and an old trend strip are quieter, and their words can be read in every theme', async ({ page }) => {
  await gallery(page)
  const faint: string[] = []
  const loud: string[] = []
  for (const { id } of THEMES) {
    await wear(page, id)
    const shoot = async (html: string) => {
      await page.mouse.move(1000, 800)
      await mount(page, `<div data-host>${html}</div>`)
      return drawn(page, 'var(--bn-surface)')
    }
    const nameOf = (shot: Drawn) => hex(shot.words.find((w) => w.name === 'the name')!.ink)
    for (const [ground, before] of [
      ['a row', ''],
      ['a striped row', '<div></div>'],
    ] as const) {
      const finished = await shoot(before + pricingRow('full'))
      expect(finished.words, 'control: the row drew its words').toHaveLength(10)
      faint.push(...faintWords(`${id} on ${ground}, finished`, finished))
      if (nameOf(finished) === nameOf(await shoot(before + pricingRow('room')))) loud.push(`${id} on ${ground}: a finished row's name is not quieter`)
    }
    await shoot(pricingRow('full'))
    await page.locator('#contrast-probe .pricing-name').hover()
    await settleMotion(page)
    faint.push(...faintWords(`${id} under the pointer, finished`, await drawn(page, 'var(--bn-surface)')))

    for (const ground of ['var(--bn-surface)', 'var(--bn-row-stripe)', 'var(--bn-hover)']) {
      const old = await shoot(`<div style="background:${ground}">${strips(true)}</div>`)
      expect(old.words, 'control: the three strips drew their lines and figures').toHaveLength(6)
      const fresh = await shoot(`<div style="background:${ground}">${strips(false)}</div>`)
      const freshOf = (name: string) => fresh.words.find((w) => w.name === name)!
      faint.push(...faintWords(`${id} on ${ground}, an old strip`, { ...old, words: old.words.filter((w) => w.name.endsWith('figure')) }))
      for (const w of old.words) {
        const at = `${id} on ${ground}: ${w.name} of an old strip`
        const now = freshOf(w.name)
        if (w.name.endsWith('line')) {
          if (hex(w.ink) === hex(now.ink)) loud.push(`${at} is not muted`)
          /* a line is a mark: 3 to 1 */
          if (ratio(w.ink, w.ground) < 3) faint.push(`${at}: ${ratio(w.ink, w.ground).toFixed(2)} to 1, under 3`)
          continue
        }
        /* a flat figure already wears the quiet ink, so only its weight can say that it is old */
        if (w.weight >= now.weight) loud.push(`${at} is as heavy as a fresh one`)
        if (w.name !== 'the flat figure' && hex(w.ink) === hex(now.ink)) loud.push(`${at} is not muted`)
      }
    }
  }
  expect.soft(loud, 'rows and strips that are no longer quieter').toEqual([])
  expect.soft(faint, 'words too faint on a finished row or an old trend strip').toEqual([])
})

/* THE MARKUP ABOVE IS TYPED BY HAND, so a shared class can leave a component or lose its rule in silence.
 * Each one this spec puts on a probe is listed with that markup. */
const SHARED: readonly (readonly [string, string])[] = [
  ...SELECTED_ROWS.filter(([, attrs]) => attrs.includes('bn-here')).map(([tag, attrs]) => ['bn-here', `<${tag} ${attrs}>Word</${tag}>`] as const),
  ['bn-trend-old', strips(true)],
  ['bn-trend-figure', strips(true)],
  ['bn-trend-quiet', strips(true)],
  ['pricing-ref-money', pricingRow('full')],
]

/* The class names a source file writes in a `className`, read by the compiler's parser. */
function wornIn(source: string): string[] {
  const worn: string[] = []
  const visit = (node: ts.Node, inClassName: boolean) => {
    if (inClassName && (ts.isStringLiteralLike(node) || ts.isTemplateHead(node) || ts.isTemplateMiddleOrTemplateTail(node))) {
      worn.push(...node.text.split(/\s+/).filter(Boolean))
    }
    const within = inClassName || (ts.isJsxAttribute(node) && node.name.getText() === 'className')
    ts.forEachChild(node, (child) => visit(child, within))
  }
  visit(ts.createSourceFile('probe.tsx', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX), false)
  return worn
}

test('each shared class the probes wear is still worn by a component, and paints', async ({ page }) => {
  const sample = `// <i className="in-a-line-comment" />
    const a = '/* not a comment'
    const b = <p>Don't</p>
    const c = <i className={on ? \`two\n// lines \${x} tail\` : '/*'} />
    /* <i className="in-a-block-comment" /> */`
  expect(wornIn(sample), 'control: the reader takes a className and no comment').toEqual(['two', '//', 'lines', 'tail', '/*'])

  /* the gallery only shows a part off, so it does not count as a screen that wears it */
  const src = fileURLToPath(new URL('../src/', import.meta.url))
  const worn = new Set(
    readdirSync(src, { recursive: true, encoding: 'utf8' })
      .filter((file) => file.endsWith('.tsx') && !file.endsWith('Gallery.tsx') && !file.endsWith('.specimens.tsx'))
      .flatMap((file) => wornIn(readFileSync(src + file, 'utf8'))),
  )
  expect.soft(SHARED.map(([name]) => name).filter((name) => !worn.has(name)), 'shared classes no component wears').toEqual([])

  await gallery(page)
  const bare: string[] = []
  const paint = () =>
    page.locator('#contrast-probe *').evaluateAll((els) =>
      els.map((el) => {
        const s = getComputedStyle(el)
        return [s.color, s.backgroundColor, s.boxShadow, s.opacity, s.fontWeight, s.stroke].join(' ')
      }),
    )
  for (const [name, html] of SHARED) {
    await mount(page, `<div data-host>${html}</div>`)
    const wearing = await paint()
    const took = await page.locator(`#contrast-probe .${name}`).evaluateAll((els, gone) => els.map((el) => el.classList.remove(gone)).length, name)
    expect(took, `control: the markup for .${name} wears it`).toBeGreaterThan(0)
    await settleMotion(page)
    if ((await paint()).join() === wearing.join()) bare.push(`.${name} in ${html.slice(0, 80)}`)
  }
  expect.soft(bare, 'shared classes that paint nothing').toEqual([])
})

/* The Capture stage is a ground of its own, dark in every theme. */
test('the Capture stage keeps its quiet words and its edges readable in every theme', async ({ page }) => {
  await gallery(page)
  const faint: string[] = []
  const words = [word('a quiet word', 'style="color:var(--vf-ink-3)"'), word('a quiet kit word', 'style="color:var(--bn-ink-3)"')].join(' ')
  const edges = [word('a mark', 'style="color:var(--bn-ink-4)"'), word("a field's edge", 'style="color:var(--bn-field-edge)"')].join(' ')
  for (const { id } of THEMES) {
    await wear(page, id)
    for (const ground of ['var(--vf-bg)', 'var(--vf-bg-2)']) {
      await mount(page, `<section class="capture-stage"><div data-host><div data-probe>${words} ${edges}</div></div></section>`)
      const shot = await drawn(page, ground)
      expect(shot.words, 'control: the stage drew its four probes').toHaveLength(4)
      for (const w of shot.words) {
        const floor = w.name.includes('word') ? 4.5 : 3
        const got = ratio(w.ink, w.ground)
        if (got < floor) faint.push(`${id} on ${ground}: ${w.name} ${got.toFixed(2)} to 1, under ${floor}`)
      }
    }
  }
  expect(faint, 'words or edges too faint on the stage').toEqual([])
})

test('the screenshot tool names every screen, in the two themes it takes', () => {
  const shoot = JSON.parse(readFileSync(fileURLToPath(new URL('../../.claude/shoot.json', import.meta.url)), 'utf8')) as {
    routes: string[]
    themes: string[]
  }
  const named = new Set(shoot.routes.map((r) => r.replace(/^\/#/, '').split('?')[0]))
  expect(ROUTE_TABLE.map((r) => r.path).filter((path) => !named.has(path)), 'screens .claude/shoot.json does not name').toEqual([])
  expect(shoot.themes).toEqual(['light', 'dark'])
})
