import { expect, type Page } from '@playwright/test'

/* THE CANVAS CAMERA, ONE HOME for the Capture cases that need a ready camera with a still picture. The ten-captures
 * case in `capture-freeze.spec.ts` paints its own, since its picture must change. A Capture press needs a box, a ready camera
 * and a game, and a camera that is not ready leaves the shutter disabled and nothing to halt. */

/** A canvas camera, installed before the app script runs. `useCamera` reads `navigator.mediaDevices` at call time,
 *  so replacing the two methods is enough. The stream is a real MediaStream, so the <video> gets metadata and the
 *  camera reads ready, as it does with a Cam Link. Call before `page.goto`. */
export async function installCanvasCamera(page: Page, size = { width: 640, height: 360 }): Promise<void> {
  await page.addInitScript(({ width, height }) => {
    const canvas = document.createElement('canvas')
    canvas.width = width
    canvas.height = height
    const context = canvas.getContext('2d')
    if (context !== null) {
      context.fillStyle = 'rgb(180,180,180)'
      context.fillRect(0, 0, width, height)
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
  }, size)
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
