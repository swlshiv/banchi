// Protects: A status poll that the server answered, by a refusal or by the client's own probe, never draws the offline banner.
// Governs: D207
import { test, expect } from '@playwright/test'
import { sealEveryTest } from './shell'
import type { ServerStatus } from '../src/types'

/* `/status` SHARES THE PHOTO LANE, so a photo flood can turn it away `photo_busy` (503). The
 * server answered, so it is up. `useServerPresence` used to mark the app offline on ANY poll
 * error; now only "no response at all" does. `sealEveryTest`'s afterEach also asserts the
 * banner is absent, so a regression fails twice, once as itself here. */
sealEveryTest({ store: true })

test('a 503 from /status keeps the shell online', async ({ page }) => {
  // The wire shape the poll reads, so a rename in `ServerStatus` is seen here.
  const shape: keyof ServerStatus = 'cards'
  expect(shape).toBe('cards')
  const refusal = {
    status: 503,
    code: 'photo_busy',
    message: 'The server is busy with 4 photo, file and status requests already. Try again in a moment.',
  }
  await page.route(/\/status$/, (route) =>
    route.fulfill({
      status: refusal.status,
      contentType: 'application/json',
      headers: { 'Access-Control-Allow-Origin': '*' },
      body: JSON.stringify({ error: { code: refusal.code, message: refusal.message } }),
    }),
  )
  const answered = page.waitForResponse((r) => /\/status$/.test(r.url()) && r.status() === refusal.status)
  await page.goto('/')
  /* THE EVENT IS THE READ FINISHING, NOT A GUESSED 300ms. The refusal's body is read to its end,
     then two frames run, which is one React commit and one paint of whatever the poll's `onError`
     set. A banner the regression would draw is on screen by then. */
  await (await answered).finished()
  await page.evaluate(() => new Promise<void>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done()))))
  await expect(page.locator('.bn-banner')).toHaveCount(0)
})

/* A dropped `/status` read is followed by the client's own probe of the same address. The first
 * ask here is the read, the second the probe. Every later ask is left out, so no later read can
 * clear a banner that the dropped one drew. */
test('a /status read that drops while its probe is answered keeps the shell online', async ({ page }) => {
  let asked = 0
  await page.route(/\/status$/, (route) => {
    asked += 1
    if (asked === 1) return route.abort()
    if (asked > 2) return
    return route.fulfill({ status: 200, contentType: 'application/json', headers: { 'Access-Control-Allow-Origin': '*' }, body: '{}' })
  })
  const probed = page.waitForResponse((r) => /\/status$/.test(r.url()))
  await page.goto('/')
  /* The dropped read ends with the probe's answer. Then two frames, as above. */
  await (await probed).finished()
  await page.evaluate(() => new Promise<void>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done()))))
  await expect(page.locator('.bn-banner'), 'the server answered the probe and the shell says it cannot be reached').toHaveCount(0)
})
