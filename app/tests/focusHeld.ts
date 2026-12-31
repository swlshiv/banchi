import type { Page } from '@playwright/test'

/** THE ONE WAY A TEST READS WHICH ELEMENT HOLDS FOCUS, for the Mark sold / Undo swap in both the order walk and
 *  `#/inventory`. It returns the held element's class, so a case asserts the button that replaces the one pressed,
 *  or its tag when focus has dropped to the page (`BODY`). A caller reads it once the write has settled and never
 *  inside a retrying assertion: a button that takes focus and then loses it would pass a retry during the moment it
 *  holds it. */
export function heldFocus(page: Page): Promise<string> {
  return page.evaluate(() => document.activeElement?.getAttribute('class') ?? document.activeElement?.tagName ?? '')
}

/** Where the focus stands while a dialog is open: in the dialog, in a message, or dropped to the page behind them.
 *  Two frames first, because the browser drops the focus of a hidden or removed control only when it next renders. */
export async function focusUnderDialog(page: Page): Promise<string> {
  return page.evaluate(async () => {
    await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)))
    const at = document.activeElement
    if (at?.closest('[data-bn-overlay], [role="dialog"], [role="alertdialog"], .bn-toasts')) return 'the dialog or a message'
    return `the page behind: ${at?.tagName} ${(at?.textContent ?? '').trim().slice(0, 30)}`
  })
}
