import { execFileSync } from 'node:child_process'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

/* `ROUTES` as `App.tsx` writes it, read by the static check's own reader (`kit-adoption.mjs --routes`), so
 * no sweep types a screen list of its own and a route added tomorrow joins each of them. */

export type RouteRow = {
  readonly path: string
  readonly label: string
  readonly title: string | null
  readonly persona: string | null
  readonly redirect: boolean
  readonly view: string
  readonly file: string
}

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..')

export const ROUTE_TABLE: readonly RouteRow[] = JSON.parse(
  execFileSync(process.execPath, [resolve(ROOT, 'scripts/kit-adoption.mjs'), '--routes'], { encoding: 'utf8' }),
) as RouteRow[]
