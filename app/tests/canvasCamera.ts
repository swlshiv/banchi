import type { Page } from '@playwright/test'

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
