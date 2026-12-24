import { THEMES } from '../src/deviceMemory'

/* THE ATTRIBUTES A THEME PUTS ON `<html>`, read from `THEMES`: every theme but light is dark, and a palette
 * rides on top of dark. `themes.spec.ts` holds the app to this. */
export function attrsFor(id: string): { theme: 'dark' | null; palette: string | null } {
  const entry = THEMES.find((t) => t.id === id)
  return { theme: id === 'light' ? null : 'dark', palette: entry && 'palette' in entry ? entry.palette : null }
}
