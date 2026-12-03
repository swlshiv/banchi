/* HOW THE LEAVE RULE NAMES A READ, AND WHICH READS IT CHARGES TO THE SCREEN THAT WAS LEFT.
 *
 * A read is named by its method, its path with numbers folded, and the NAMES of its query (never the
 * values). Capture's sweep read is `GET /pipeline/match/sweep`; Review's is `GET /pipeline/match/sweep?keys`.
 * Named by path alone they were one read, and Review's own read, sent once its queue answered, was charged
 * to Capture whenever the cold mount of Review had gone quiet before it.
 *
 * BLIND SPOT: Capture's keyed poll (`?keys`) shares Review's name, so a leak of that one read would pass as Review's.
 * Reads left open are still judged by name alone in `kept`. */

/** `/boxes/12/photos?x=1` -> `/boxes/:n/photos`. Spacing is judged per path, not per id. */
export const shape = (url: string): string => new URL(url, 'http://x').pathname.replace(/\d+/g, ':n')

/** `GET /path?a&b`: method, folded path, then the sorted query names. */
export function askedAs(method: string, url: string): string {
  const names = [...new Set(new URL(url, 'http://x').searchParams.keys())].sort()
  return `${method} ${shape(url)}${names.length === 0 ? '' : `?${names.join('&')}`}`
}

/** The reads asked after a leave that only the left screen asks: its own mount asked them, the next screen's did not,
 *  and they are not the shell's. */
export function readsStillAsked(afterLeave: readonly string[], leftMount: ReadonlySet<string>, nextMount: ReadonlySet<string>, shell: ReadonlySet<string>): string[] {
  return [...new Set(afterLeave)].filter((one) => leftMount.has(one) && !nextMount.has(one) && !shell.has(one))
}
