// Protects: the demo's copy of the aim refuses with the same codes and statuses as the server's `_aim_refusal`, so a demo screen handles a stale card the way the app does on the Mac.
// Governs: `store/master.py` `Inventory.aimed_card` (the aim), `app/src/demoServer.ts` `aimed` (its named copy), D172
import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { test, expect } from './unit'
import { lifted } from './lifted'

const HERE = dirname(fileURLToPath(import.meta.url))
const ROOT = resolve(HERE, '..', '..', '..')
const DEMO_SERVER = resolve(ROOT, 'app', 'src', 'demoServer.ts')
const CAPTURE_SERVER = resolve(ROOT, 'server', 'capture_server.py')

const STATUS_NUMBERS: Record<string, number> = { BAD_REQUEST: 400, NOT_FOUND: 404, CONFLICT: 409 }

/** The codes and statuses the demo's `aimed` refuses with. `refuse(code, message, status = 409)`. */
function demoRefusals(): Record<string, number> {
  const body = lifted(readFileSync(DEMO_SERVER, 'utf8'), 'aimed', 'function')
  const found: Record<string, number> = {}
  for (const match of body.matchAll(/refuse\('([a-z_]+)',\s*[^,)]+?(?:,\s*(\d+))?\)/g)) {
    found[match[1]!] = match[2] === undefined ? 409 : Number(match[2])
  }
  return found
}

/** The codes and statuses `_aim_refusal` answers with, read from its own source. */
function serverRefusals(): Record<string, number> {
  const source = readFileSync(CAPTURE_SERVER, 'utf8')
  const start = source.indexOf('\ndef _aim_refusal(')
  const ends = ['\ndef ', '\nclass ']
    .map((marker) => source.indexOf(marker, start + 1))
    .filter((at) => at !== -1)
  const body = source.slice(start, Math.min(...ends))
  const found: Record<string, number> = {}
  for (const match of body.matchAll(/HTTPStatus\.([A-Z_]+),\s*"([a-z_]+)"/g)) {
    found[match[2]!] = STATUS_NUMBERS[match[1]!]!
  }
  return found
}

/** The demo routes that name a card by its position: each `return <route>(box, index, body)` in the POST dispatch. */
function positionRoutes(): string[] {
  const source = readFileSync(DEMO_SERVER, 'utf8')
  return [...source.matchAll(/return (\w+)\(box, index, body\)/g)].map((match) => match[1]!)
}

test('the demo aim refuses with the codes and statuses the server aim answers with', () => {
  const server = serverRefusals()
  expect(Object.keys(server).sort()).toEqual(['card_changed', 'card_not_found', 'card_unnamed', 'cid_required'])
  expect(demoRefusals()).toEqual(server)
})

test('every demo route that names a card by position calls the aim before its first write', () => {
  const source = readFileSync(DEMO_SERVER, 'utf8')
  const routes = positionRoutes()
  expect(routes.sort()).toEqual(['answer', 'retire', 'sold', 'standDown'])
  for (const route of routes) {
    const body = lifted(source, route, 'function')
    const aimedAt = body.indexOf('aimed(box, index, body)')
    const writes = [body.indexOf('moveCard('), body.search(/queues\.\w+ = /)].filter((at) => at !== -1)
    expect(aimedAt, `${route} calls aimed`).toBeGreaterThan(-1)
    expect(aimedAt, `${route} aims before it writes`).toBeLessThan(Math.min(...writes))
  }
})
