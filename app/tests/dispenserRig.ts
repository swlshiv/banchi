import { expect } from '@playwright/test'
import type { Page } from '@playwright/test'

/* THE DISPENSER'S BROWSER RIG, shared by `dispenser.spec.ts` and `capture-freeze.spec.ts`:
 * a fake `navigator.bluetooth` that answers every START with COMPLETE after 420 ms and records
 * every write on `window.__writes`, a canvas camera, motion armed from the Trigger group, and a
 * scene canvas the test drives to put a card in front of the lens. No product gate is touched. */

const SERVICE = '7e8a1e10-1234-4bcd-8aef-1234567890ab'
export const GAP_LUMA = 20
export const CARD = 170

/** One reply to a START: the word, how long after the START it comes, and what the stand does as it is sent: a card
 *  lands (the lens is crossed, as `crossLens` does, and settles on that level), or the card on it is shaken. A shake
 *  stays; a `jolts` one moves and settles back onto the same picture. `stirs` moves the EMPTY stand by less than a
 *  landing and leaves it as it was. `exposes` is the camera's gain from then on. */
export type Reply = { word: string; at: number; lands?: number; shakes?: boolean; jolts?: boolean; stirs?: boolean; exposes?: number }

/** `script[n]` holds the replies to START `n + 1`. A START past the script gets one COMPLETE after 420 ms, and an
 *  empty `script[n]` gets none: the test says the word itself, with `window.__say`. */
export async function fakeBluetooth(page: Page, script: Reply[][] = []): Promise<void> {
  await page.addInitScript(({ service, script: scripted }) => {
    const w = window as unknown as { __writes: string[]; __chooser: number; __completes: number; __say: (word: string) => void }
    w.__writes = []
    w.__completes = 0
    w.__chooser = 0
    const listeners: Array<(e: unknown) => void> = []
    w.__say = (word) => {
      const value = new DataView(new TextEncoder().encode(word).buffer)
      if (word === 'MOTOR:COMPLETE') w.__completes += 1
      for (const fn of listeners) fn({ target: { value } })
    }
    const write = async (data: BufferSource) => {
      const bytes = ArrayBuffer.isView(data) ? new Uint8Array(data.buffer, data.byteOffset, data.byteLength) : new Uint8Array(data)
      const text = new TextDecoder().decode(bytes)
      w.__writes.push(text)
      if (text === 'MOTOR:START') {
        const n = w.__writes.filter((x) => x === 'MOTOR:START').length
        for (const reply of scripted[n - 1] ?? [{ word: 'MOTOR:COMPLETE', at: 420 } as Reply]) {
          setTimeout(() => { // keep: recorded dealer reply delay
            const scene = (window as unknown as { __scene?: { path: number[]; patch: boolean; jolt: number; stir: number; gain: number } }).__scene
            if (scene !== undefined && reply.lands !== undefined) {
              scene.patch = false
              scene.path = [...Array.from({ length: 10 }, (_, i) => 60 + i * 16), reply.lands]
            }
            if (scene !== undefined && reply.shakes === true) scene.patch = true
            if (scene !== undefined && reply.jolts === true) scene.jolt = 8 // draws: a few frames of the stream
            if (scene !== undefined && reply.stirs === true) scene.stir = 24
            if (scene !== undefined && reply.exposes !== undefined) scene.gain = reply.exposes
            w.__say(reply.word)
          }, reply.at)
        }
      }
    }
    const characteristic = (): Record<string, unknown> => {
      const self: Record<string, unknown> = {
        writeValue: write,
        writeValueWithResponse: write,
        writeValueWithoutResponse: write,
        startNotifications: async () => self,
        addEventListener: (name: string, fn: (e: unknown) => void) => {
          if (name === 'characteristicvaluechanged') listeners.push(fn)
        },
        removeEventListener: () => {},
      }
      return self
    }
    const server = {
      connected: true,
      connect: async () => server,
      disconnect: () => {},
      getPrimaryService: async (uuid: string) => {
        if (uuid !== service) throw new Error('no such service')
        return { getCharacteristic: async () => characteristic() }
      },
    }
    const device = { name: 'ESP_OTA_GATTS', gatt: server, addEventListener: () => {}, removeEventListener: () => {} }
    /* A READY CAMERA THE WAY THE PRODUCT READS IT: a canvas stream behind getUserMedia, one device
       in enumerateDevices, as capture-section.spec.ts does. No product gate is touched. */
    const canvas = document.createElement('canvas')
    canvas.width = 640
    canvas.height = 360
    const context = canvas.getContext('2d')
    if (context !== null) {
      context.fillStyle = 'rgb(20,20,20)'
      context.fillRect(0, 0, 640, 360)
      // a canvas stream delivers frames only when something is drawn, and metadata needs a frame
      let tick = 0
      setInterval(() => {
        tick += 1
        context.fillStyle = `rgb(${20 + (tick % 2)},20,20)`
        context.fillRect(0, 0, 640, 360)
      }, 33)
    }
    const stream = canvas.captureStream(30)
    const media = navigator.mediaDevices as unknown as {
      enumerateDevices: () => Promise<unknown[]>
      getUserMedia: () => Promise<MediaStream>
    }
    media.enumerateDevices = async () => [{ deviceId: 'canvas', kind: 'videoinput', label: 'Canvas Cam Link', groupId: 'g' }]
    media.getUserMedia = async () => stream
    Object.defineProperty(navigator, 'bluetooth', {
      configurable: true,
      value: {
        requestDevice: async () => {
          w.__chooser += 1
          return device
        },
      },
    })
  }, { service: SERVICE, script })
}

/** What a failed POST answers, by its code. */
export const failedSave = (code = 'capture_failed') => ({ status: 500, code, message: 'The capture failed.' })

/** `POST /capture` answers a real capture, but only after `ms`: a slow save. `posts` counts every POST
 *  that reached the wire, answered or not. Nothing reaches the real store. */
export async function slowCapture(
  page: Page,
  ms: number | ((post: number) => number),
  failIf: (post: number) => boolean = () => false,
  failWith = failedSave(),
): Promise<{
  posts: () => number
  answered: () => number
  events: () => string[]
  bodies: () => string[]
  sections: () => string[]
  hold: () => void
  release: () => void
}> {
  let posts = 0
  let answered = 0
  let saved = 0 // the slot a successful save takes: failed POSTs burn none
  const events: string[] = [] // `sent:N` when POST N arrives, `answered:N` when its reply goes out
  const sections: string[] = [] // the `section` each POST asked for, '' for the box's last
  const bodies: string[] = [] // a short digest of each POST's body: the same frame resent matches itself
  let gated = false
  const unanswered: Array<() => void> = [] // answers `hold` is keeping back
  await page.route(/\/capture$/, (route) => {
    posts += 1
    const post = posts
    events.push(`sent:${post}`)
    const raw = route.request().postData() ?? ''
    let digest = 0
    for (let i = 0; i < raw.length; i += 1) digest = (digest * 31 + raw.charCodeAt(i)) | 0
    bodies.push(`${raw.length}:${digest}`)
    let claimed = ''
    try {
      claimed = String((JSON.parse(raw) as { section?: unknown }).section ?? '')
    } catch {
      claimed = '?'
    }
    sections.push(claimed)
    const delay = typeof ms === 'number' ? ms : ms(post)
    const answer = () => setTimeout(() => { // keep: the slow save held
      answered += 1
      events.push(`answered:${post}`)
      if (failIf(post)) {
        void route.fulfill({
          status: failWith.status,
          contentType: 'application/json',
          body: JSON.stringify({ error: { code: failWith.code, message: failWith.message } }),
        })
        return
      }
      saved += 1
      const index = saved
      void route.fulfill({
        status: 201,
        contentType: 'application/json',
        body: JSON.stringify({
          box: 5, index, key: `5/${index}`, label: `Box 5, Card ${index}`, section: 1, card: index, section_div: '1',
          new_box: false, created: true, photo: `/tmp/5-${index}.jpg`, capture_id: null,
          place: { box_total: index, located: true, label: `Box 5, Card ${index}` },
        }),
      })
    }, delay)
    if (gated) unanswered.push(answer)
    else answer()
  })
  return {
    posts: () => posts,
    answered: () => answered,
    events: () => events.slice(),
    bodies: () => bodies.slice(),
    sections: () => sections.slice(),
    /** Answer nothing until `release`: a POST that arrives meanwhile counts, and its `ms` starts at release.
     *  A test that needs a later step to land while a save is out holds the answers until that step is seen,
     *  because the stub's clock does not slow with a throttled page. */
    hold: () => { gated = true },
    release: () => {
      gated = false
      for (const answer of unanswered.splice(0)) answer()
    },
  }
}

export async function writes(page: Page): Promise<string[]> {
  return page.evaluate(() => (window as unknown as { __writes: string[] }).__writes)
}

/** Waits until the dispenser has answered COMPLETE `n` times: card `n` has landed. The screen takes a card's
 *  photo only after its COMPLETE, so a test that puts card `n` in front of the lens waits for it first. */
export async function cardLanded(page: Page, n: number): Promise<void> {
  await page.waitForFunction((want) => (window as unknown as { __completes: number }).__completes >= want, n, { timeout: 10_000 })
}

/* THE DEALER'S WAITS ARE WALL-CLOCK WINDOWS, and a slow runner can lose a race against one. Each timer of exactly one of
 * `waits` ms runs tenfold, so a test waits on events and never on a clock, and `endStretchedWaits` runs the ones still
 * out, at the test's own word. Every other timer is untouched. Call it before the page loads. */
export async function stretchWaits(page: Page, ...waits: number[]): Promise<void> {
  await page.addInitScript((long) => {
    const w = window as unknown as { __endStretchedWaits: () => void }
    const set = window.setTimeout.bind(window) as (fn: TimerHandler, ms?: number, ...args: unknown[]) => number
    const clear = window.clearTimeout.bind(window)
    const out = new Map<number, () => void>()
    window.setTimeout = ((fn: TimerHandler, ms?: number, ...args: unknown[]) => {
      if (typeof fn !== 'function' || ms === undefined || !long.includes(ms)) return set(fn, ms, ...args)
      const run = (): void => {
        out.delete(id)
        fn(...args)
      }
      const id = set(run, ms * 10)
      out.set(id, run)
      return id
    }) as typeof window.setTimeout
    window.clearTimeout = ((id?: number) => {
      if (id !== undefined) out.delete(id)
      clear(id)
    }) as typeof window.clearTimeout
    w.__endStretchedWaits = () => {
      for (const [id, run] of [...out]) {
        clear(id)
        run()
      }
    }
  }, waits)
}

export const endStretchedWaits = (page: Page): Promise<void> =>
  page.evaluate(() => (window as unknown as { __endStretchedWaits: () => void }).__endStretchedWaits())

export const control = (page: Page, name: string) => page.getByRole('button', { name, exact: true })

export async function armMotion(page: Page): Promise<void> {
  // picking a box folds the Rig group, a moment after the pick; open it again whenever it is shut
  const rig = page.getByRole('region', { name: 'Rig' }).getByRole('button', { name: /^Rig/ })
  const trigger = page.getByRole('button', { name: /Trigger/ })
  const motion = page.getByRole('button', { name: 'motion', exact: true })
  /* THE WHOLE SEQUENCE RETRIES AS ONE: the fold lands a render after the pick, so a Trigger seen
     visible can be folded before the press reaches it (a 15 s hang on a slow runner). A hand-opened
     Rig stays open, so the second pass holds. */
  await expect(async () => {
    if (!(await motion.isVisible())) {
      if (!(await trigger.isVisible())) await rig.click({ timeout: 1_000 })
      await trigger.click({ timeout: 1_000 })
    }
    await motion.click({ timeout: 1_000 })
    await expect(page.locator('.capture-trigger')).toHaveAttribute('data-trigger', 'motion', { timeout: 1_000 })
  }).toPass({ timeout: 15_000 })
}

export async function injectScene(page: Page): Promise<void> {
  await page.evaluate((first) => {
    const video = document.querySelector<HTMLVideoElement>('.capture-media')
    if (video === null) throw new Error('no video element on the capture screen')
    const canvas = document.createElement('canvas')
    canvas.width = 640
    canvas.height = 360
    const context = canvas.getContext('2d')
    if (context === null) throw new Error('no 2d context')
    // `path`: the levels the next draws take, one per draw (`crossLens`); `arrived` fires after the last
    // `patch`: a sixth of the watch region a shade darker, which is a card shifted a little on the stand
    // `jolt`: that many draws carry the patch, and the picture then comes back
    // `stir`: draws left of a half of the empty stand going a shade lighter and back, three draws each way
    // `faint`: the level of a dim card on the plate, in bands over three sevenths of the watch region. Lifting it
    // moves the picture by less than a landing, even as the exposure steps in the same draw.
    const scene = { base: first, path: [] as number[], arrived: null as (() => void) | null, patch: false, jolt: 0, stir: 0, gain: 1, faint: 0 }
    const gray = (level: number) => {
      const v = Math.min(255, Math.round(level * scene.gain))
      return `rgb(${v},${v},${v})`
    }
    const draw = () => {
      const next = scene.path.shift()
      if (next !== undefined) scene.base = next
      context.fillStyle = gray(scene.base)
      context.fillRect(0, 0, 640, 360)
      if (scene.base !== first) {
        for (let y = 0; y < 360; y += 40) {
          const up = Math.min(255, scene.base + 40)
          const down = Math.max(0, scene.base - 40)
          context.fillStyle = gray(up)
          context.fillRect(0, y, 640, 20)
          context.fillStyle = gray(down)
          context.fillRect(0, y + 20, 640, 20)
        }
        if (scene.patch || scene.jolt > 0) {
          const shade = Math.max(0, scene.base - 60)
          context.fillStyle = gray(shade)
          context.fillRect(192, 108, 128, 144)
        }
      }
      if (scene.base === first && Math.floor(scene.stir / 3) % 2 === 1) {
        context.fillStyle = gray(first + 30)
        context.fillRect(0, 0, 320, 360)
      }
      if (scene.faint > 0) {
        context.fillStyle = gray(scene.faint)
        for (let y = 0; y < 360; y += 70) context.fillRect(0, y, 640, 30)
      }
      scene.stir = Math.max(0, scene.stir - 1)
      scene.jolt = Math.max(0, scene.jolt - 1)
      if (next !== undefined && scene.path.length === 0) scene.arrived?.()
      window.requestAnimationFrame(draw)
    }
    draw()
    ;(window as unknown as { __scene: typeof scene }).__scene = scene
    video.srcObject = canvas.captureStream(30)
    void video.play()
  }, GAP_LUMA)
}

/* SOMETHING CROSSES THE LENS AND THE SCENE SETTLES BACK ONTO `rest`: CROSSING_LEVELS rising levels,
 * then `rest`, one level per drawn frame, so the pace is the frames and never a clock.
 *
 * The screen photographs a picture that stands still for its settle window. Every level differs
 * from every other by at least CROSSING_STEP, so any two frames the stream delivers differ and the
 * picture cannot stand still until it is back on `rest`, where it books its one no-card verdict.
 * 16 is twice the motion machine's `tHi` at the seed (8), so each change reads as movement. */
const CROSSING_STEP = 16
const CROSSING_LEVELS = 10
export async function crossLens(page: Page, rest = GAP_LUMA): Promise<void> {
  await page.evaluate(
    ({ rest: to, step, levels }) =>
      new Promise<void>((done) => {
        const scene = (window as unknown as { __scene: { path: number[]; arrived: (() => void) | null } }).__scene
        scene.arrived = done
        scene.path = [...Array.from({ length: levels }, (_, i) => 60 + i * step), to]
      }),
    { rest, step: CROSSING_STEP, levels: CROSSING_LEVELS },
  )
}

/** `DISPENSER_CPU_THROTTLE=<n>` slows this page's CPU n-fold, to replay a case the way a loaded runner
 *  runs it. Unset or 1 does nothing. */
export async function throttleCpu(page: Page): Promise<void> {
  const rate = Number(process.env.DISPENSER_CPU_THROTTLE ?? 1)
  if (rate > 1) await (await page.context().newCDPSession(page)).send('Emulation.setCPUThrottlingRate', { rate })
}
