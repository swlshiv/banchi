import type { Page } from '@playwright/test'

/** A status toast that stays until it is dismissed, posted by the case from the page's own toast kit. */
export async function addStatusToast(page: Page, title: string): Promise<void> {
  await page.evaluate(async (words) => {
    const kit = (await import('/src/kit/toast.tsx' as string)) as {
      toast: (input: { kind: 'status'; title: string; ttlMs: number }) => number
    }
    kit.toast({ kind: 'status', title: words, ttlMs: 0 })
  }, title)
}
