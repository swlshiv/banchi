import { expect, type Page } from '@playwright/test'

/* THE CANVAS CAMERA, ONE HOME for the Capture cases that need a ready camera. `capture-undo.spec.ts` keeps its own
 * inline copy of this init script; the new callers here share this one. A Capture press needs a box, a ready camera
 * and a game, and a camera that is not ready leaves the shutter disabled and nothing to halt. */

/** A canvas camera, installed before the app script runs. `useCamera` reads `navigator.mediaDevices` at call time,
 *  so replacing the two methods is enough. The stream is a real MediaStream, so the <video> gets metadata and the
 *  camera reads ready, as it does with a Cam Link. Call before `page.goto`. */
export async function installCanvasCamera(page: Page): Promise<void> {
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
}

/** Connects the canvas camera on the Rig. A case that loads Capture calls it once the page is up; a case that
 *  reloads the page loses the live camera, so it calls this again before it presses Capture. */
export async function connectCanvasCamera(page: Page): Promise<void> {
  await page.keyboard.press('v')
  await page.getByLabel('Rig').getByRole('button', { name: 'Connect' }).click()
  await page.locator('.capture-opt').filter({ hasText: /Canvas Cam Link/ }).click()
  await page.keyboard.press('Escape')
  await expect(page.getByRole('button', { name: 'Capture', exact: true })).toBeEnabled()
}

/** How many lines of the page's text match `words`. A case counts before and after a press, so a line that was
 *  there already (a screen reader's reason, a standing label) is never read as the answer to the press. */
export async function linesSaying(page: Page, words: RegExp): Promise<number> {
  const text = await page.evaluate(() => document.body.innerText)
  return text.split('\n').filter((line) => words.test(line)).length
}

/** `POST /capture`'s reply to a picture the store already holds (a camera that stands still hands the
 *  same bytes over twice). Nothing was written. `server/capture_server.py` answers it. */
export const SAME_PICTURE = {
  status: 409,
  code: 'same_picture',
  message: 'This is the same picture as the card at S key, Section 1, Card 1, so no second card was made.',
}

/** What the screen says of it: the picture is the same, and the camera may have stopped. */
export const SAME_PICTURE_SAID = [/same (picture|photo)/i, /camera[^.]{0,40}(stopped|stalled|froze|frozen|asleep|stuck)/i]

/** What it never says: nothing is held, so no card is named as unsaved and no retry is offered, and no
 *  machine words. */
export const NOTHING_HELD_NEVER = /card \d+ was not saved|retry saving|unique|constraint|something went wrong|inside the server/i

/** As above, where no card has saved since the refusal: the passed card is not yet counted as unsaved. */
export const SAME_PICTURE_NEVER = new RegExp(`not saved|${NOTHING_HELD_NEVER.source}`, 'i')
