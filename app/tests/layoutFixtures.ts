// Protects: The `#/pricing` state the layout checks read: a new copy whose name is 70 characters over a long set name, a live listing with no name, and live copies whose fold draws, so the send bar and its "Show N Live Copies" list are on the screen.
// Governs: D284, D313

import type { Page } from '@playwright/test'

import type { LiveListing } from '../src/types'
import { pricingRow, seedPopulatedPricing } from './routeFixtures'

/* THE FIXTURE, ONE HOME. `routeFixtures.ts:seedPopulatedPricing` owns the two pricing wire routes and
 * takes the rows, the live listings and the groups as arguments. This file only supplies those values, so
 * the wire shape is not copied here. Every name and SKU is invented: the live snapshot the owner's
 * numbers were read from is reference data for the SHAPE only, and it is never committed.
 *
 * The state, and why each part is in it:
 *   8600101  a new copy named with 70 characters over a long set name   (a name that must clip or wrap)
 *   8600102  live copies of a card moving to a new price, and
 *   8600103  a second one at another price                             (two prices make `MovesList` draw)
 *   4000101  a live listing with a sentence reason, in `needs_you`      (listings make the send bar draw)
 *   4000102  live listings in the open worklist (`needs_you` and `suggested`), names of 33 to 64 characters.
 *   4000103  On a coarse pointer their name cell is an `inline-flex` box (`kit/data.css`) and cuts mid-letter
 *   4000104  with no ellipsis; at a fine pointer it is a block that ellipsizes, which is why the sweep also
 *   4000105  reads a coarse-pointer 820 arm.
 *   8016667  a live listing whose name is null                          (`listedRow` draws "Listing 8016667")
 */

const LONG_NAME = 'Example Charizard Ex Special Illustration Rare Alt Art Gold Edition Pk'
const LONG_SET = 'Example Prismatic Evolutions Ultra Premium Collection Special Box Set Bundle Edition'

export const LAYOUT_GROUPS = {
  '8600101': 'needs_you',
  '8600102': 'at_rule',
  '8600103': 'at_rule',
} as const

export function layoutRows() {
  const place = (box: number, index: number) => ({
    box,
    index,
    label: `Box ${box}, Section 1, Card ${index}`,
    cid: `layout-cid-${box}-${index}`,
    capture_id: `cap-${box}-${index}`,
  })
  const onList = (sku: string, name: string, market: string, live: string, copies: number, box: number) => ({
    ...pricingRow(sku, name, market, live, place(box, 1)),
    live_before: copies,
    live_now: { export: 'live-layout.csv', copies, price: live },
  })
  return [
    { ...pricingRow('8600101', LONG_NAME, '22.03', '21.98', place(2, 1)), set_name: LONG_SET },
    onList('8600102', 'Example Promo Card', '22.03', '19.50', 2, 3),
    onList('8600103', 'Example Energy Card', '2.06', '1.90', 2, 4),
    pricingRow('8600104', '', '1.50', '1.10', place(5, 1)),
  ]
}

export function layoutLive(): LiveListing[] {
  const base = { last_sold_at: null, image_url: null, source: 'Suggested' as const, ticked: null }
  return [
    {
      ...base,
      sku: '4000101',
      asking: '84.95',
      name: 'Example Tin Alpha',
      set_name: 'Example Tin Set',
      market: '73.99',
      low: '70.00',
      group: 'needs_you',
      price: '82.86',
      reason: 'unsold 95 days, priced 18% over market; others list at $72.00 with shipping, 15% under yours; at or above $25.00',
    },
    {
      ...base,
      sku: '4000102',
      asking: '95.99',
      name: 'Example Ornn, Fire Below the Mountain (Overnumbered)',
      set_name: 'Example Spiritforged Set',
      market: '70.42',
      low: '71.00',
      group: 'needs_you',
      price: '80.98',
      source: 'Live',
      reason: 'market down 26% since listed; unsold 81 days, priced 36% over market',
    },
    {
      ...base,
      sku: '4000103',
      asking: '60.00',
      name: 'Example Jhin, Virtuoso (Signature Alternate Art)',
      set_name: 'Example Spiritforged Set',
      market: '29.50',
      low: '30.72',
      group: 'suggested',
      price: '33.93',
      reason: 'unsold 81 days, priced 103% over market; others list at $30.72',
    },
    {
      ...base,
      sku: '4000104',
      asking: '33.00',
      name: 'Example Sivir, Battle Mistress (Overnumbered) Alternate Art Gold',
      set_name: 'Example Spiritforged Set',
      market: '18.10',
      low: '17.40',
      group: 'needs_you',
      price: '19.02',
      source: 'Live',
      reason: 'unsold 40 days, priced 5% over market',
    },
    {
      ...base,
      sku: '4000105',
      asking: '12.50',
      name: 'Example Fall 2023 Collector Chest',
      set_name: 'Example Miscellaneous Products',
      market: '10.20',
      low: '9.80',
      group: 'needs_you',
      price: '11.00',
      source: 'Live',
      reason: 'unsold 40 days',
    },
    {
      ...base,
      sku: '8016667',
      asking: '164.99',
      name: null,
      set_name: null,
      market: '150.10',
      low: '148.00',
      group: 'needs_you',
      price: '157.93',
      reason: 'unsold 95 days, priced 20% over market; at or above $25.00',
    },
  ]
}

/** The `#/pricing` seed the layout spec registers AFTER the sweep's own (`sweepEveryRoute`'s `afterSeeds`). */
export async function seedLayoutPricing(page: Page): Promise<void> {
  await seedPopulatedPricing(page, 0, layoutLive(), [], LAYOUT_GROUPS, layoutRows())
}

/* A DISCLOSURE'S PRESS READS `GET /tcg/sets` (a set picker opens and asks TCGplayer for its names). The
 * sweep never presses one, so `routeFixtures` has no answer for it, and `sealCapture` would fail the run on
 * the read. The answer here is the empty one, the same answer `capture-claims.spec.ts` gives its
 * "no sets" case: no set names, no reason. Nothing is asserted about the names. */
export async function seedLayoutSets(page: Page): Promise<void> {
  await page.route(/\/tcg\/sets/, (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ game: 'pokemon', sets: [], aliases: {}, reason: null }),
    }),
  )
}
