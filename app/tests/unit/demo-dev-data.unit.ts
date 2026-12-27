// Protects: `VITE_DEMO=1 npm --prefix app run dev` serves the recorded demo and its photographs, with no install step first.
// Governs: `app/demoSplit.ts` `demoSplit` (its dev-server half), D295
import { spawn, type ChildProcess } from 'node:child_process'
import { createServer, type AddressInfo } from 'node:net'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { test, expect } from './unit'
import { DEMO_DATA_DIR, recentCards } from '../../src/demoShared'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..', '..')

async function freePort(): Promise<number> {
  const probe = createServer()
  await new Promise<void>((done) => probe.listen(0, '127.0.0.1', done))
  const { port } = probe.address() as AddressInfo
  await new Promise((done) => probe.close(done))
  return port
}

let dev: ChildProcess | null = null
test.afterEach(() => {
  // The group, because npm starts Vite as its child.
  if (dev?.pid !== undefined && dev.exitCode === null) process.kill(-dev.pid, 'SIGTERM')
  dev = null
})

test('the demo dev server answers with recorded data', async () => {
  test.setTimeout(90_000)
  const port = await freePort()
  let log = ''
  const child = spawn('npm', ['--prefix', 'app', 'run', 'dev', '--', '--port', String(port)], {
    cwd: ROOT,
    env: { ...process.env, VITE_DEMO: '1', DEMO_BASE: '/' },
    detached: true,
  })
  dev = child
  child.stdout.on('data', (part) => (log += String(part)))
  child.stderr.on('data', (part) => (log += String(part)))

  const base = `http://localhost:${port}/`
  await expect
    .poll(() => fetch(base).then((reply) => reply.ok).catch(() => false), { timeout: 45_000, message: 'the dev server never answered' })
    .toBe(true)

  const read = async (name: string): Promise<Record<string, unknown>> => {
    const reply = await fetch(`${base}${DEMO_DATA_DIR}/${name}`)
    expect(reply.headers.get('content-type'), `${name} is not JSON: Vite's page fallback answered.\n${log}`).toContain('application/json')
    expect(reply.status, name).toBe(200)
    return (await reply.json()) as Record<string, unknown>
  }

  const index = (await read('index.json')) as Record<string, string>
  for (const key of ['/status', '/boxes', '/orders', '/inventory/recent']) {
    expect(index[key], `the index holds no ${key}`).toBeDefined()
  }
  const recent = (await read(index['/inventory/recent']!))['/inventory/recent'] as { body: { cards: object } }
  const [first] = Object.keys(recent.body.cards)
  expect(first, "Home's deck has no cards").toBeDefined()

  const photo = await fetch(`${base}demo/photos/${first}.jpg`)
  expect(photo.headers.get('content-type'), `the photograph of ${first}`).toContain('image/jpeg')

  const missing = await fetch(`${base}${DEMO_DATA_DIR}/no-such-file.json`)
  expect(missing.status, 'an unknown file is a 404, never the page').toBe(404)
})

/* The recording holds each card's `condition` and no `listing`, and Home draws the finish of a card with a SKU from
 * `listing.finish` (`app/src/CardHero.tsx` `finishWords`). The server composes it off the condition (`store/skus.py`
 * `parse_condition`), and names none for a plain SKU. */
test("the demo's Home deck names the finish of a card whose SKU has one", () => {
  const recorded = (sku: string, condition: string, captured: string) => ({ sku, condition, name: sku, photo: 'p.jpg', state: 'identified', captured_at: captured })
  const deck = recentCards(
    {
      '1/1': recorded('900001', 'Near Mint Foil', '2026-09-03'),
      '1/2': recorded('900002', 'Lightly Played Reverse Holofoil', '2026-09-02'),
      '1/3': recorded('900003', 'Near Mint', '2026-09-01'),
    },
    3,
  ) as { cards: Record<string, { listing?: { finish?: string } | null }> }
  const finish = (key: string) => deck.cards[key]?.listing?.finish
  expect(finish('1/3'), 'control: a plain SKU names no finish').toBeUndefined()
  expect.soft(finish('1/1'), 'a Foil card draws no finish').toBe('Foil')
  expect.soft(finish('1/2'), 'a Reverse Holofoil card draws no finish').toBe('Reverse Holofoil')
})
