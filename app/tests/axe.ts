import type { Page } from '@playwright/test'
import { createRequire } from 'node:module'

/* THE ONE AXE RUN. A spec loads axe once per document (`addAxe`) and runs it over the elements it names. */

export type AxeNode = { readonly rule: string; readonly target: string; readonly says: string }

export async function addAxe(page: Page): Promise<void> {
  await page.addScriptTag({ path: createRequire(import.meta.url).resolve('axe-core/axe.min.js') })
}

/** The violations under `include`, one row per element, and how many elements the rules looked at at all, so
 *  a caller can tell "nothing is wrong" from "nothing was read". */
export async function runAxe(
  page: Page,
  include: readonly (readonly string[])[],
  options: Record<string, unknown> = {},
): Promise<{ violations: AxeNode[]; looked: number }> {
  return page.evaluate(
    async ([include, options]) => {
      type Result = { id: string; nodes: { target: string[]; any: { message: string }[] }[] }
      const w = window as unknown as {
        axe: { run: (ctx: object, opts: object) => Promise<Record<'violations' | 'passes' | 'incomplete', Result[]>> }
      }
      const r = await w.axe.run({ include }, options as object)
      const rows = (results: Result[]) =>
        results.flatMap((v) => v.nodes.map((n) => ({ rule: v.id, target: n.target.join(' '), says: n.any[0]?.message ?? '' })))
      return { violations: rows(r.violations), looked: rows(r.violations).length + rows(r.passes).length + rows(r.incomplete).length }
    },
    [include, options] as const,
  )
}
