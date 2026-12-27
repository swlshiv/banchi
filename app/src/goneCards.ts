/* THE SENTENCE FOR GONE CARDS, in a module that imports no component, so that a harness case can
 * bundle it without reading the screens. */
import { count } from './kit/dataRules'

/** The cards a run held that the store no longer has, by last-known name, one entry per card, as
 *  one sentence. It words them as `cli/resolve.py` `gone_sentence` does, which the screen cannot
 *  call: each name once, with its copies past one, and semicolons between names, since a name may
 *  hold a comma. Past three names it gives the count of copies, names three and says how many more. */
export function goneSentence(gone: readonly string[]): string {
  const copies = new Map<string, number>()
  for (const name of gone) copies.set(name, (copies.get(name) ?? 0) + 1)
  const named = [...copies].slice(0, 3)
  const names = named.map(([name, n]) => (n === 1 ? name : `${name}, ${count(n, 'copy', 'copies')}`)).join('; ')
  const more = gone.length - named.reduce((sum, [, n]) => sum + n, 0)
  const who = copies.size > 3 ? `${gone.length} copies (${names}; and ${more} more)` : names
  return `Not sent: ${who}. ${gone.length === 1 ? 'It is' : 'They are'} no longer in the store.`
}
