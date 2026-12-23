// Protects: `VITE_DEMO=1 npm --prefix app run dev` serves the recorded demo, so a developer or a cloud session sees data and never an empty store.
// Governs: `app/demoSplit.ts` `demoSplit` (its dev-server half), D295
import { spawn, type ChildProcess } from 'node:child_process'
import { createServer, type AddressInfo } from 'node:net'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { test, expect } from './unit'
import { DEMO_DATA_DIR } from '../../src/demoShared'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..', '..')
// The committed mirror, so this needs no `make demo-mirror-install` and changes nothing in the checkout.
const MIRROR = resolve(ROOT, 'demo-assets', 'mirror', 'bundle')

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
    env: { ...process.env, VITE_DEMO: '1', BANCHI_DEMO_BUNDLE: MIRROR, DEMO_BASE: '/' },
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
  expect(Object.keys(recent.body.cards).length, "Home's deck has no cards").toBeGreaterThan(0)

  const missing = await fetch(`${base}${DEMO_DATA_DIR}/no-such-file.json`)
  expect(missing.status, 'an unknown file is a 404, never the page').toBe(404)
})
