// Protects: No text item in a screen's view runs past its box with no ellipsis, and no unbroken line runs out of its box over a neighbour, at the landing state of a screen.
// Governs: D284, D313

/* THE CLIP MEASUREMENT, `layout-checks.spec.ts`'s second check. It reads the LANDING state of each
 * screen (`openSettled`), before any disclosure opens: `layoutOverlap.ts` opens them, and that
 * state is read after this one.
 *
 * A TEXT NODE IS CLIPPED when a clipping ancestor (overflow-x `hidden` or `clip`) between it and `.bn-view`
 * cuts its line rects past that ancestor's padding box by more than 1px. It passes when an element on
 * the path from the text's parent up to that ancestor has `text-overflow: ellipsis`, `overflow` other
 * than `visible`, and `white-space: nowrap` (or a `-webkit-line-clamp` box), and its box sits inside that
 * ancestor's padding box (or it is the ancestor). Range rects report the whole text width, so an ellipsis on
 * a box wider than the clip cannot be told from the text alone; the box test tells them apart.
 * text-overflow reaches only BLOCK boxes. A box whose display is `flex` or `grid` (a link made a flex item, or
 * `inline-flex` on a coarse pointer, `kit/data.css`) cuts its text mid-letter with no ellipsis, so it is not
 * an ellipsis path.
 * A SCROLL CONTAINER (overflow-x `auto` or `scroll`) ends the walk: the text scrolls, which is legitimate.
 *
 * AN UNCLIPPED OVERRUN is the second finding: an element with `overflow-x: visible` and nowrap text whose
 * own text rects run past its box by more than 1px. The text then lies over a neighbour.
 *
 * NOT READ: `.bn-sr` and any `clip` other than `auto`, `<input>`, `<textarea>`, `<select>`, `<option>`,
 * `<script>`, `<style>`, text with no rect (`display: none`), and text under `visibility: hidden` (the
 * `.send-toggle > [data-hidden]` copies). A clipping ancestor that is 1px or less wide or tall, or has a
 * `clip-path`, is a visually hidden label: the walk ends there and the text is not read.
 *
 * `measureClip` is serialised by `toString()` (Playwright's `page.evaluate`), so it closes over nothing
 * outside itself. The mutation proof injects one clipped line with `injectClipDefect`. */

export interface ClipFinding {
  key: string
  detail: string
}

export interface ClipRead {
  noView: boolean
  findings: ClipFinding[]
}

/** Read the landing state of `.bn-view`. Self-contained. */
export function measureClip(): ClipRead {
  const view = document.querySelector('.bn-view')
  if (view === null) return { noView: true, findings: [] }
  const found = new Map<string, ClipFinding>()
  const style = new Map<Element, CSSStyleDeclaration>()
  const of = (el: Element): CSSStyleDeclaration => {
    let cs = style.get(el)
    if (cs === undefined) {
      cs = getComputedStyle(el)
      style.set(el, cs)
    }
    return cs
  }
  const rendered = (el: Element): boolean => {
    for (let at: Element | null = el; at !== null; at = at.parentElement) {
      if (of(at).display === 'none') return false
    }
    return of(el).visibility !== 'hidden' && of(el).visibility !== 'collapse'
  }
  const skipped = (el: Element): boolean =>
    el.closest('.bn-sr, input, textarea, select, option, script, style, noscript') !== null || of(el).clip !== 'auto'
  const describe = (el: Element): string => {
    const first = typeof el.className === 'string' ? el.className.trim().split(/\s+/)[0] : ''
    return first ? `${el.tagName.toLowerCase()}.${first}` : el.tagName.toLowerCase()
  }
  const key = (el: Element, text: string): string => `${describe(el)} ${text.replace(/\s+/g, ' ').trim().slice(0, 40)}`
  const ellipsis = (el: Element): boolean => {
    const cs = of(el)
    const clamped = cs.getPropertyValue('-webkit-line-clamp') !== 'none' && cs.getPropertyValue('-webkit-line-clamp') !== ''
    const block = ['block', 'inline-block', 'list-item', 'table-cell', '-webkit-box', '-webkit-inline-box'].includes(cs.display)
    return block && cs.textOverflow === 'ellipsis' && cs.overflowX !== 'visible' && (cs.whiteSpace === 'nowrap' || clamped)
  }
  /** Is `el`'s box inside `clip`'s padding box, or is it `clip`? */
  const fits = (el: Element, clip: Element): boolean => {
    if (el === clip) return true
    const inner = el.getBoundingClientRect()
    const box = clip.getBoundingClientRect()
    const cs = of(clip)
    const left = box.left + parseFloat(cs.borderLeftWidth) + parseFloat(cs.paddingLeft)
    const right = box.right - parseFloat(cs.borderRightWidth) - parseFloat(cs.paddingRight)
    return inner.left >= left - 1 && inner.right <= right + 1
  }
  const note = (el: Element, text: string, detail: string): void => {
    const k = key(el, text)
    if (!found.has(k)) found.set(k, { key: k, detail: `${detail} "${text.replace(/\s+/g, ' ').trim().slice(0, 80)}"` })
  }

  // 1. Text that a clipping ancestor cuts.
  const walker = document.createTreeWalker(view, NodeFilter.SHOW_TEXT)
  for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) {
    const text = node.textContent ?? ''
    const parent = node.parentElement
    if (text.trim() === '' || parent === null || skipped(parent) || !rendered(parent)) continue
    const range = document.createRange()
    range.selectNodeContents(node)
    const lines = Array.from(range.getClientRects()).filter((r) => r.width > 1 && r.height > 1)
    if (lines.length === 0) continue
    const path: Element[] = []
    for (let at: Element | null = parent; at !== null && view.contains(at); at = at.parentElement) {
      path.push(at)
      const overflow = of(at).overflowX
      if (overflow === 'auto' || overflow === 'scroll') break
      if (overflow !== 'hidden' && overflow !== 'clip') {
        if (at === view) break
        continue
      }
      const box = at.getBoundingClientRect()
      if (box.width <= 1 || box.height <= 1 || of(at).clipPath !== 'none') break
      const cs = of(at)
      const left = box.left + parseFloat(cs.borderLeftWidth) + parseFloat(cs.paddingLeft)
      const right = box.right - parseFloat(cs.borderRightWidth) - parseFloat(cs.paddingRight)
      const cut = lines.some((r) => r.right > right + 1 || r.left < left - 1)
      if (cut && !path.some((el) => ellipsis(el) && fits(el, at))) note(parent, text, `cut by ${describe(at)} with no ellipsis:`)
      if (at === view) break
    }
  }

  // 2. Unbroken text that runs out of a visible box over a neighbour.
  for (const el of Array.from(view.querySelectorAll('*'))) {
    if (skipped(el) || !rendered(el)) continue
    const cs = of(el)
    if (cs.overflowX !== 'visible' || (cs.whiteSpace !== 'nowrap' && cs.whiteSpace !== 'pre')) continue
    const box = el.getBoundingClientRect()
    if (box.width <= 1 || box.height <= 1) continue
    for (const child of Array.from(el.childNodes)) {
      if (child.nodeType !== Node.TEXT_NODE || (child.textContent ?? '').trim() === '') continue
      const range = document.createRange()
      range.selectNodeContents(child)
      const lines = Array.from(range.getClientRects()).filter((r) => r.width > 1 && r.height > 1)
      if (lines.some((r) => r.right > box.right + 1)) note(el, child.textContent ?? '', `runs out of ${describe(el)} over its neighbour:`)
    }
  }
  return { noView: false, findings: [...found.values()] }
}

/** The mutation proof's defect: one clipped line, no ellipsis, appended to `.bn-view`. Self-contained. */
export function injectClipDefect(): void {
  const view = document.querySelector('.bn-view')
  if (view === null) return
  const line = document.createElement('p')
  line.className = 'layout-mutant'
  line.setAttribute('style', 'width:40px;overflow:hidden;white-space:nowrap;margin:0')
  line.textContent = 'Mutant clipped words that run past their box'
  view.appendChild(line)
}
