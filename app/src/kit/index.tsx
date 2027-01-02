import { createContext, useContext, useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import type {
  ButtonHTMLAttributes, CSSProperties, ReactNode, Ref,
  FocusEvent as ReactFocusEvent, MouseEvent as ReactMouseEvent, TouchEvent as ReactTouchEvent,
} from 'react'
import { createPortal } from 'react-dom'
import { Icon, type IconName } from './Icon'
import { THEMES, rememberTheme, storedTheme, type Theme } from '../deviceMemory'
import { storeFaultSentence } from '../server'
import {
  CARD, DISPLAY_BRACKET, DISPLAY_CAPS, HOLO, HOLO_RECT,
  SHEEN_HEIGHT, SMALL_BRACKET, SMALL_STROKE, TILE,
} from './markGeometry'
import { DEFAULT_VARIANT, MARKS, SHEEN, type LogoVariant } from './markPalettes'
import { UNDO_KEY_LABEL } from './undo'
import { useScreenKeys } from './overlay'

export { Icon }
export type { IconName }
export { UNDO_KEY, UNDO_KEY_LABEL, useUndoHotkey } from './undo'

/* ---- Button ------------------------------------------------------------------ */
export type ButtonVariant = 'default' | 'primary' | 'ghost' | 'quiet' | 'danger' | 'danger-solid' | 'ok' | 'tint'
export type ButtonSize = 'sm' | 'md' | 'lg' | 'xl'

/** `R2-icon-only-button` clause (c)'s declared exception (the coordinator's ruling,
 *  2026-09-25): which of `docs/specs/iconography.md` section 2's numbered WORDS rules keeps a
 *  vocabulary-verb `<Button>` worded, when the variant alone cannot prove it (`primary`/
 *  `danger-solid`). Reused verbatim as `scripts/kit-adoption.mjs`'s `WORDS_REASONS` keys — a
 *  lane STATES its reason at the press, rather than picking a variant that happens to pass the
 *  check (the shipping lane's own finding: "Forget this export" moved to `danger-solid` only
 *  to get past the rule, not because that variant fit). */
export type WordsReason = 'irreversible' | 'fact-on-face' | 'only-primary' | 'word-only-control' | 'not-in-vocabulary'

/** What a press is doing. `true` is running: the ring replaces the label and the press is refused. `'queued'` is taken
 *  and waiting its turn behind another write: the label stays, a static badge arrives, the press is refused in
 *  script and the button is never `disabled`, so it keeps its own paint and does not read as refused. */
export type Busy = boolean | 'queued'

export type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & {
  readonly ref?: Ref<HTMLButtonElement>
  readonly variant?: ButtonVariant
  readonly size?: ButtonSize
  readonly icon?: IconName
  readonly iconRight?: IconName
  readonly kbd?: string
  /** `'labeled'` is running with the words kept: the ring takes the icon's place. For a press that runs long.
   *  `'waiting'` draws the same face for a press that has not acted yet, and a second press reaches `onClick` to take
   *  it back. */
  readonly busy?: Busy | 'labeled' | 'waiting'
  readonly block?: boolean
  readonly pill?: boolean
  readonly iconOnly?: boolean
  /** Declares why a vocabulary-verb label stays WORDS (see `WordsReason`). Read by
   *  `make kit-adoption` only — it never reaches the DOM and changes nothing on screen. */
  readonly words?: WordsReason
}

export function Button({
  variant = 'default',
  size = 'md',
  icon,
  iconRight,
  kbd,
  busy,
  block,
  pill,
  iconOnly,
  words: _words,
  className,
  children,
  type = 'button',
  disabled,
  onClick,
  ...rest
}: ButtonProps) {
  const queued = busy === 'queued'
  const labeled = busy === 'labeled'
  const waiting = busy === 'waiting'
  const iconSize = size === 'sm' ? 14 : size === 'xl' ? 20 : 16
  const classes = [
    'bn-btn',
    variant !== 'default' ? `bn-btn-${variant}` : '',
    size !== 'md' ? `bn-btn-${size}` : '',
    block ? 'bn-btn-block' : '',
    pill ? 'bn-btn-pill' : '',
    iconOnly ? 'bn-btn-icon' : '',
    className ?? '',
  ]
    .filter(Boolean)
    .join(' ')
  return (
    <button
      type={type}
      className={classes}
      data-busy={queued ? 'queued' : labeled ? 'labeled' : waiting ? 'waiting' : busy ? 'true' : undefined}
      {...rest}
      {...(queued ? { 'aria-busy': 'true', 'aria-disabled': 'true' } : null)}
      {...(labeled || waiting ? { 'aria-busy': 'true' } : null)}
      disabled={queued ? undefined : disabled}
      /* A queued press is refused here, so Enter and Space on the focused button queue nothing either. `preventDefault`
         keeps a submit button from submitting the form it sits in. */
      onClick={queued ? (event: { preventDefault?: () => void }) => event.preventDefault?.() : onClick}
    >
      {/* First, so the label stays the last child. Inline, not a shared part: the unit tier lifts `Button` alone, with only `Icon` and `Kbd` in reach. */}
      {queued ? <span className="bn-queued-mark" aria-hidden="true"><Icon name="queued" size={12} /></span> : null}
      {labeled || waiting ? <span className="bn-btn-ring" style={{ width: iconSize, height: iconSize }} aria-hidden="true" /> : icon ? <Icon name={icon} size={iconSize} /> : null}
      {iconOnly ? <span className="bn-sr">{children}</span> : children}
      {iconRight ? <Icon name={iconRight} size={size === 'sm' ? 14 : 16} /> : null}
      {kbd ? <Kbd>{kbd}</Kbd> : null}
    </button>
  )
}

/** THE WORDS FOR A QUEUED PRESS, beside the press (`busy="queued"`): the mark and one sentence, as a live status so a
 *  screen reader hears them when they arrive. Point the press at it with `aria-describedby`. The sentence is
 *  "Waits for <the write ahead> to save.": the press names itself, so the note does not repeat it. */
export function QueuedNote({ id, children }: { readonly id?: string; readonly children: ReactNode }) {
  return (
    <span className="bn-queued-note" id={id} role="status">
      <Icon name="queued" size={14} />
      {children}
    </span>
  )
}

/** THE BADGE ON A QUEUED PRESS, for a button that is not a kit `Button` (`PullConfirm`). `Button` and `IconButton`
 *  draw the same span inline. The press needs `data-busy="queued"` and `position: relative`. */
export function QueuedMark() {
  return (
    <span className="bn-queued-mark" aria-hidden="true">
      <Icon name="queued" size={12} />
    </span>
  )
}

/* ---- IconButton ---------------------------------------------------------------
   THE ONE ICON-ONLY BUTTON (owner's ruling, 2026-09-24, ICONOGRAPHY; D288;
   `docs/specs/iconography.md`): a common, repeated action from the vocabulary — Mark sold,
   Undo, Retire, Edit, Delete, Copy, Download, Open, Close, Filter, Sort, Hold, Release,
   Reveal, Hide, Clear, and the rest the spec names — becomes an icon with a `label` that is
   REQUIRED: an icon with no word is a guess, not a control. A press that spends money or
   cannot be undone (Send, Identify, Stand down) keeps its words and stays a plain `Button`.
   `kit-adoption`'s `R2-icon-only-button` rule refuses the shapes a screen reaches for
   instead — `iconOnly` on `Button`, a hand-rolled `<button>`/`<svg>`, or a worded `Button`
   whose label is a vocabulary verb — outside this file, so every icon action in the product
   goes through here.

   THE VISUAL BOX IS THE FACE — 28px at `size="md"`, the density a packed row like a walk or
   a table needs, matching `FLT-24` (one control height in a field row) — and the 40px thumb
   floor (D117) is a `::before` pseudo-element, `max(40px, 100%)` centred over the real box
   (kit.css). A round review found the earlier "outer box is the hit area" shape grew a
   34px field row to 40px on the first keystroke (`SearchField`) and broke `FLT-24` and the
   `.bn-sort-dir` field-edge floor everywhere else — this is that fix (the orchestrator's
   ruling, round 2, option a). The pseudo-element expands the CLICKABLE region past the
   painted box without moving anything, the same way base.css never lets `:hover`/`:active`
   touch layout (D313). Reuses `button`'s own D50 cursor/response/press floors for free (a
   bare-tag selector in base.css).

   `label` is BOTH the tooltip text and, when `name` is not given, the accessible name. `name`
   is for a row where every instance would otherwise announce the same word — "Undo the sale
   at Section 2, Card 5" as `name`, "Undo" as the short `label` a tooltip has room for. `name`,
   when given, MUST contain `label` (WCAG 2.5.3, "Label in Name" — a screen reader's voice
   command matches against the visible label, so the spoken name has to include it word for
   word); a call site that breaks this is loud in development, never silently wrong in
   production.

   THE TOOLTIP IS PORTALLED TO `<body>` (ROUND 3, replacing round 2's DOM-child shape:
   D288, the owner's report — "if i hover icons on the inventory on the first row they'll go
   above the height of the box"). Round 2 kept it a DOM child of the button and escaped
   clipping with `position: fixed`, on the premise that no ancestor ever re-anchors a fixed
   element's containing block. That premise is false at `#/inventory`: `.inventory-detail`
   (`Inventory.css`) sets `container-type: inline-size` for its own `copies` query container,
   which makes IT the containing block instead of the viewport, so `.card-locations-rows`'s
   rounded, scrolling panel (`CardLocations.css`) — nested inside it — clips the tooltip again,
   the same way `.bn-sheet` used to before round 2. Re-deriving the real clip rect per ancestor
   chain is a losing game against every future `container-type`/`transform`/`filter`/`contain`
   anywhere in the tree, AND it does not even fully fix the bug: `.card-locations-row` carries
   its own entrance `animation` (`CardLocations.css`), which makes each row its OWN stacking
   context permanently (a declared animation on transform/opacity does this whether or not it
   is still running) — so a tooltip flipped BELOW the first row's button, still a DOM
   descendant of that row, paints BEHIND the next row's own stacking context regardless of
   `z-index`, because z-index only orders siblings within one stacking context and the tip is
   nested three levels inside the wrong one. Measured directly: `elementFromPoint` at the
   tip's own corners returned the next row's `<li>`, not the tip.

   A portal to `<body>` fixes both at the cause: `<body>` has neither an `overflow` ancestor
   nor a `container-type`/`transform` one, so `position: fixed` always means the true viewport,
   and the tip becomes a plain sibling of the app root in the ROOT stacking context, where its
   own `z-index: 90` (kit.css) compares fairly against everything else instead of losing to an
   ancestor it never asked for. `app/tests/iconTooltip.ts` is the one place a test finds a
   button's tip now — `data-tip-id` on the control names the id `id` carries on the portalled
   span, since `button.querySelector('.bn-icon-tip')` can no longer reach a body-level sibling.

   VISIBILITY MOVES TO REACT STATE, because a portal breaks the descendant selectors
   (`.bn-icon-btn:hover .bn-icon-tip` and its neighbours) visibility used to run on: `hovering`
   (set only when `(hover: hover)` matches, so a touchscreen tap does not leave a phantom hover
   once the finger lifts — round 2's own finding, kept), `focusVisible` (read off the button's
   own `:focus-visible` match at focus time, never a plain mouse `:focus`, so a click does not
   leave the tip stuck open), `longPress` (the touch timer, unchanged) and `dismissed` (a click
   closes its own tooltip, unchanged) combine into one `visible` boolean, mirrored onto the
   portalled span as `data-tip-visible` — kit.css keys the fade on that attribute directly
   rather than on an ancestor's pseudo-class. `reposition()` runs on the same events that
   reveal the tip — pointer enter, focus, and the long-press timer firing — so the coordinates
   are set before the opacity transition starts and nothing visibly jumps. It is `aria-hidden`:
   the accessible name is the button's own `aria-label`, never the tooltip's text, so a screen
   reader is never told the label twice.

   `pressed` marks a toggle of one act (Hold/Release, Reveal/Hide) with `aria-pressed`, tinted
   like `Chip`'s own pressed state — change the label AND the icon together on a toggle, never
   the icon alone (D313). `badge` draws a small count at the corner, `aria-hidden` and
   `pointer-events: none`, so its arrival moves nothing (D313) — the accessible name for a
   badged control is the caller's job (`name`), because only the caller knows the right
   phrasing ("Filters, 3 on"). `kbd` also sets `aria-keyshortcuts`, so the key survives in the
   accessible name's own metadata even though it is drawn only in the tooltip, not the face. */
const LONG_PRESS_MS = 500
const FACE_PX: Record<ButtonSize, number> = { sm: 24, md: 28, lg: 34, xl: 40 }
const GLYPH_PX: Record<ButtonSize, number> = { sm: 12, md: 14, lg: 16, xl: 18 }
/** Clamp the tooltip inside the viewport, and flip it below the button when there is no room
 *  above. Portalled to `<body>` (round 3), so the viewport is always the real bound — no
 *  ancestor of `<body>` can re-anchor a `position: fixed` descendant. */
function positionTip(btn: HTMLElement, tip: HTMLElement): void {
  const b = btn.getBoundingClientRect()
  const tw = tip.offsetWidth
  const th = tip.offsetHeight
  const margin = 6
  let left = b.left + b.width / 2 - tw / 2
  left = Math.max(margin, Math.min(left, window.innerWidth - tw - margin))
  let top = b.top - th - 8
  if (top < margin) top = b.bottom + 8
  tip.style.left = `${Math.round(left)}px`
  tip.style.top = `${Math.round(top)}px`
}

/** The kit's tooltip for a control with words on its face, whose tip says why it is off: the `.bn-icon-tip` an
 *  `IconButton` draws, shown on hover, on keyboard focus and on a tap. Spread `on` onto the control, which does nothing
 *  else when pressed, and draw `tip` beside it. */
export function useTip(text: string) {
  const id = useId()
  const [over, setOver] = useState(false)
  const [focused, setFocused] = useState(false)
  /* A touch screen hovers nothing and gives a tapped button no keyboard focus, so the press itself shows the tip. */
  const [pressed, setPressed] = useState<HTMLElement | null>(null)
  const ref = useRef<HTMLSpanElement>(null)
  const place = (control: HTMLElement) => {
    if (ref.current) positionTip(control, ref.current)
  }
  /* The tip stands at a fixed place on the window, so a press elsewhere or a scroll takes it down. */
  useEffect(() => {
    if (pressed === null) return
    const drop = () => setPressed(null)
    const elsewhere = (event: Event) => {
      if (!pressed.contains(event.target as Node)) drop()
    }
    document.addEventListener('pointerdown', elsewhere, true)
    document.addEventListener('scroll', drop, true)
    return () => {
      document.removeEventListener('pointerdown', elsewhere, true)
      document.removeEventListener('scroll', drop, true)
    }
  }, [pressed])
  return {
    on: {
      'data-tip-id': id,
      onClick: (event: ReactMouseEvent<HTMLElement>) => {
        place(event.currentTarget)
        setPressed(event.currentTarget)
      },
      onMouseEnter: (event: ReactMouseEvent<HTMLElement>) => {
        place(event.currentTarget)
        setOver(window.matchMedia('(hover: hover)').matches)
      },
      onMouseLeave: () => {
        setOver(false)
        setPressed(null)
      },
      onFocus: (event: ReactFocusEvent<HTMLElement>) => {
        place(event.currentTarget)
        setFocused(event.currentTarget.matches(':focus-visible'))
      },
      onBlur: () => {
        setFocused(false)
        setPressed(null)
      },
    },
    tip: createPortal(
      <span ref={ref} id={id} className="bn-icon-tip" aria-hidden="true" data-tip-visible={over || focused || pressed?.isConnected === true ? 'true' : undefined}>
        {text}
      </span>,
      document.body,
    ),
  }
}

export type IconButtonProps = Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'children' | 'aria-label' | 'title'> & {
  readonly ref?: Ref<HTMLButtonElement | HTMLAnchorElement>
  readonly icon: IconName
  /** Renders an `<a>` instead of a `<button>` — same face, `::before` 40px hit area, tooltip
   *  and accessible name (D288' round-2 sibling). An icon-only control that opens
   *  another route or tab is a LINK, never a `window.open` in an `onClick`: only an `<a href>`
   *  gives the browser's own middle-click, right-click "open in new tab" and "copy link". */
  readonly href?: string
  readonly target?: string
  readonly rel?: string
  /** The tooltip text, and the accessible name unless `name` overrides it. Required. */
  readonly label: string
  /** A longer accessible name for a row where `label` alone would repeat on every instance
   *  ("Undo the sale at Section 2, Card 5"). The tooltip still shows the short `label`. MUST
   *  contain `label` (WCAG 2.5.3) — a dev-mode check names the call site that does not. */
  readonly name?: string
  readonly size?: ButtonSize
  /** The one variant this takes: everything that is not a danger press stays the kit's
   *  default icon-only look (ghost), which is what every icon-only close/reload button in the
   *  product already draws. */
  readonly tone?: 'danger'
  readonly busy?: Busy
  /** A toggle of one act: Hold vs. Release, Reveal vs. Hide. Change the label and the icon
   *  together with it, never the icon alone (D313). */
  readonly pressed?: boolean
  /** A small count at the corner — a filter bar's active-facet count. Never moves the layout
   *  (D313): it is `position: absolute`, drawn outside the flow. Pass `name` too: the count
   *  is `aria-hidden` and never reaches the accessible name by itself. */
  readonly badge?: number | string
  /** A keycap, shown inside the tooltip beside the label and set as `aria-keyshortcuts` on
   *  the button itself — an icon-only control has no room on its face to spare for one. */
  readonly kbd?: string
  /** Absolutely placed decoration drawn inside the face (the sale's bills): never takes a click,
   *  never moves the layout. */
  readonly burst?: ReactNode
}

export function IconButton({
  icon,
  label,
  name,
  size = 'md',
  tone,
  busy,
  pressed,
  badge,
  kbd,
  burst,
  className,
  type = 'button',
  href,
  target,
  rel,
  style,
  ref,
  disabled,
  onTouchStart,
  onTouchEnd,
  onTouchCancel,
  onMouseEnter,
  onMouseLeave,
  onFocus,
  onBlur,
  onClick,
  ...rest
}: IconButtonProps) {
  if (import.meta.env.DEV && name !== undefined && !name.includes(label)) {
    console.error(`IconButton: name "${name}" does not contain label "${label}" (WCAG 2.5.3, Label in Name).`)
  }
  const queued = busy === 'queued'
  const tipId = useId()
  const [longPress, setLongPress] = useState(false)
  /* HOVER AND KEYBOARD FOCUS, TRACKED IN REACT STATE (round 3): a portal breaks the descendant
     selectors (`.bn-icon-btn:hover .bn-icon-tip`) visibility used to run on entirely in CSS —
     see the block comment above. `hovering` only turns on when `(hover: hover)` matches, the
     same guard the old CSS media query carried, so a touchscreen tap does not leave a phantom
     hover once the finger lifts (round 2's own finding). `focusVisible` reads the button's own
     `:focus-visible` match at the moment it focuses, never a plain mouse `:focus`. */
  const [hovering, setHovering] = useState(false)
  const [focusVisible, setFocusVisible] = useState(false)
  /* A CLICK DISMISSES ITS OWN TOOLTIP (round 2, `icon-button.spec.ts`). The mouse does not
     move on a click, so `:hover` alone would leave "Mark sold" reading its own tooltip after
     the press already changed the card under it. Cleared on the next mouseleave or blur, so
     hovering away and back — or tabbing off and back — reads it again. */
  const [dismissed, setDismissed] = useState(false)
  /* No tip while the panel that this control opened is open, since the tip would lie over it. */
  const [panelOpen, setPanelOpen] = useState(false)
  const visible = !panelOpen && !dismissed && (hovering || focusVisible || longPress)
  const longPressFired = useRef(false)
  const timer = useRef<number | null>(null)
  const btnRef = useRef<HTMLButtonElement | HTMLAnchorElement>(null)
  const tipRef = useRef<HTMLSpanElement>(null)
  const reposition = () => {
    if (btnRef.current && tipRef.current) positionTip(btnRef.current, tipRef.current)
  }
  /* Carries the internal position-tracking ref AND whatever ref the caller passed, onto
     whichever tag this renders (round-2 sibling: the anchor form needs the same tracking the
     button form already had). */
  const setRef = (node: HTMLButtonElement | HTMLAnchorElement | null) => {
    btnRef.current = node
    if (typeof ref === 'function') ref(node)
    else if (ref) ref.current = node
  }
  const clearTimer = () => {
    if (timer.current !== null) window.clearTimeout(timer.current)
    timer.current = null
  }
  /* A BUTTON THAT STOPS BEING DRAWN TAKES ITS TIP WITH IT. The tip sits on `<body>`, and a button hidden under a still
     pointer (the X of Review's queue drawer, closed by Escape) hears no mouseleave. `display: none` on the button or on a
     box around it takes its size to nothing, which the observer reports. */
  const held = hovering || focusVisible || longPress
  useLayoutEffect(() => {
    const button = btnRef.current
    if (!held || button === null) return
    /* `Popover` marks its anchor while it is open. */
    const readPanel = () => setPanelOpen(button.dataset.panelOpen !== undefined)
    readPanel()
    const marked = new MutationObserver(readPanel)
    marked.observe(button, { attributes: true, attributeFilter: ['data-panel-open'] })
    const observer = new ResizeObserver(() => {
      if (button.getClientRects().length > 0) return
      setHovering(false)
      setFocusVisible(false)
      setLongPress(false)
      setDismissed(false)
    })
    observer.observe(button)
    return () => {
      marked.disconnect()
      observer.disconnect()
    }
  }, [held])
  const classes = ['bn-btn', 'bn-icon-btn', className ?? ''].filter(Boolean).join(' ')
  /* Shared with both the `<button>` and `<a>` forms — the face and the badge never differ by
     tag. No `style` override on `<Icon>` (round 3's own bug): `Icon.tsx` spreads `rest` onto
     the `<svg>` AFTER its own `width`/`height` attributes, and inline CSS beats an SVG
     attribute — a `style={{ width: FACE_PX[size], ... }}` here drew every glyph at the FACE
     size, not GLYPH_PX, filling the whole face. The host's OWN box is already FACE_PX (its own
     inline `style` below) and `.bn-icon-btn`'s flex centring places the smaller glyph inside
     it — nothing here needs to repeat that size. */
  const face = (
    <>
      <Icon name={icon} size={GLYPH_PX[size]} />
      {badge !== undefined && badge !== 0 && badge !== '' ? (
        <span className="bn-icon-count" aria-hidden="true">
          {badge}
        </span>
      ) : null}
      {burst}
      {queued ? <span className="bn-queued-mark" aria-hidden="true"><Icon name="queued" size={12} /></span> : null}
    </>
  )
  /* PORTALLED TO `<body>` (round 3) — see the block comment above `IconButton`. Always
     mounted, like round 2's DOM-child tip was, so `reposition()` can measure it before the
     opacity transition starts; `data-tip-visible` (not a CSS pseudo-class) drives the fade. */
  const tip = createPortal(
    <span
      ref={tipRef}
      id={tipId}
      className="bn-icon-tip"
      aria-hidden="true"
      data-tip-visible={visible ? 'true' : undefined}
    >
      {label}
      {kbd ? <Kbd>{kbd}</Kbd> : null}
    </span>,
    document.body,
  )
  const sharedStyle = { width: FACE_PX[size], height: FACE_PX[size], ...style }
  const handleMouseEnter = (event: ReactMouseEvent<HTMLButtonElement | HTMLAnchorElement>) => {
    if (window.matchMedia('(hover: hover)').matches) setHovering(true)
    reposition()
    onMouseEnter?.(event as ReactMouseEvent<HTMLButtonElement>)
  }
  const handleMouseLeave = (event: ReactMouseEvent<HTMLButtonElement | HTMLAnchorElement>) => {
    setHovering(false)
    setDismissed(false)
    onMouseLeave?.(event as ReactMouseEvent<HTMLButtonElement>)
  }
  const handleFocus = (event: ReactFocusEvent<HTMLButtonElement | HTMLAnchorElement>) => {
    setFocusVisible(event.currentTarget.matches(':focus-visible'))
    reposition()
    onFocus?.(event as ReactFocusEvent<HTMLButtonElement>)
  }
  const handleBlur = (event: ReactFocusEvent<HTMLButtonElement | HTMLAnchorElement>) => {
    setFocusVisible(false)
    setDismissed(false)
    onBlur?.(event as ReactFocusEvent<HTMLButtonElement>)
  }
  const handleClick = (event: ReactMouseEvent<HTMLButtonElement | HTMLAnchorElement>) => {
    /* A queued press is refused here, so Enter and Space on the focused button queue nothing either. */
    if (queued) {
      event.preventDefault()
      return
    }
    setDismissed(true)
    onClick?.(event as ReactMouseEvent<HTMLButtonElement>)
  }
  const handleTouchStart = (event: ReactTouchEvent<HTMLButtonElement | HTMLAnchorElement>) => {
    clearTimer()
    longPressFired.current = false
    timer.current = window.setTimeout(() => {
      longPressFired.current = true
      setLongPress(true)
      reposition()
    }, LONG_PRESS_MS)
    onTouchStart?.(event as ReactTouchEvent<HTMLButtonElement>)
  }
  const handleTouchEnd = (event: ReactTouchEvent<HTMLButtonElement | HTMLAnchorElement>) => {
    clearTimer()
    setLongPress(false)
    /* THE PRESS THAT REVEALED THE TIP NEVER ALSO FIRES THE CLICK/NAVIGATION. A long-press on
       Delete — or on a link — opening its tooltip is reading the control, not choosing it
       (round-2 review). */
    if (longPressFired.current) event.preventDefault()
    longPressFired.current = false
    onTouchEnd?.(event as ReactTouchEvent<HTMLButtonElement>)
  }
  const handleTouchCancel = (event: ReactTouchEvent<HTMLButtonElement | HTMLAnchorElement>) => {
    clearTimer()
    setLongPress(false)
    longPressFired.current = false
    onTouchCancel?.(event as ReactTouchEvent<HTMLButtonElement>)
  }
  if (href !== undefined) {
    return (
      <a
        ref={setRef}
        href={href}
        target={target}
        rel={rel}
        className={classes}
        style={sharedStyle}
        aria-label={name ?? label}
        aria-pressed={pressed}
        aria-keyshortcuts={kbd}
        data-tone={tone}
        data-busy={queued ? 'queued' : busy ? 'true' : undefined}
        aria-busy={queued ? 'true' : undefined}
        aria-disabled={queued ? 'true' : undefined}
        data-tip-open={longPress ? 'true' : undefined}
        data-tip-id={tipId}
        onMouseEnter={handleMouseEnter}
        onMouseLeave={handleMouseLeave}
        onFocus={handleFocus}
        onBlur={handleBlur}
        onClick={handleClick}
        onTouchStart={handleTouchStart}
        onTouchEnd={handleTouchEnd}
        onTouchCancel={handleTouchCancel}
      >
        {face}
        {tip}
      </a>
    )
  }
  return (
    <button
      ref={setRef}
      type={type}
      className={classes}
      style={sharedStyle}
      aria-label={name ?? label}
      aria-pressed={pressed}
      aria-keyshortcuts={kbd}
      data-tone={tone}
      data-busy={queued ? 'queued' : busy ? 'true' : undefined}
      data-tip-open={longPress ? 'true' : undefined}
      data-tip-id={tipId}
      onMouseEnter={handleMouseEnter}
      onMouseLeave={handleMouseLeave}
      onFocus={handleFocus}
      onBlur={handleBlur}
      onClick={handleClick}
      onTouchStart={handleTouchStart}
      onTouchEnd={handleTouchEnd}
      onTouchCancel={handleTouchCancel}
      {...rest}
      {...(queued ? { 'aria-busy': 'true', 'aria-disabled': 'true' } : null)}
      disabled={queued ? undefined : disabled}
    >
      {face}
      {tip}
    </button>
  )
}

/* ---- PageUndo -------------------------------------------------------------------- */
/** THE ONE UNDO CONTROL (`docs/specs/undo.md` §11.3, UN-10), passed to `Page`'s own `undo`
 *  prop, never `actions` — `docs/specs/undo.md` keeps it off a screen's own primary press
 *  (Send, Fetch), which is the whole reason `Page` gives it a separate slot rather than
 *  folding it into the header. `size="lg"` is 40px or more once a thumb is the pointer
 *  (`tokens.css`'s own media query, D117), so this is the door UN-9 counts on: reachable and
 *  40px wide before any per-row control has to be. `label` names the write; `Undo` alone is
 *  the READ ("What was undone" is the receipt's job, not this button's). Null where there is
 *  nothing to undo — `Page` draws nothing for it either. */
export function PageUndo({
  label = 'Undo',
  onPress,
  busy,
}: {
  readonly label?: string
  readonly onPress: () => void
  readonly busy?: boolean
}) {
  return (
    <Button size="lg" variant="ghost" icon="undo" kbd={UNDO_KEY_LABEL} onClick={onPress} disabled={busy}>
      {label}
    </Button>
  )
}

/* ---- Kbd ------------------------------------------------------------------------ */
export function Kbd({ children, className }: { readonly children: ReactNode; readonly className?: string }) {
  return (
    <kbd className={['bn-kbd', className].filter(Boolean).join(' ')} aria-hidden="true">
      {children}
    </kbd>
  )
}

/* ---- KeyHint ---------------------------------------------------------------------- */
/** A PHRASE THAT NAMES KEYS, as one unit: "<KeyHint>Press <Kbd>,</Kbd> then a letter to jump</KeyHint>".
 *  On a touch screen the whole phrase hides, so no sentence is left with a hole where its key
 *  was (UX-040). A bare `Kbd` in running text never hides by itself: wrap the phrase instead. */
export function KeyHint({ children, className }: { readonly children: ReactNode; readonly className?: string }) {
  return <span className={['bn-keyhint', className].filter(Boolean).join(' ')}>{children}</span>
}

/* ---- Pill ------------------------------------------------------------------------- */
export type PillTone = 'default' | 'accent' | 'ok' | 'warn' | 'danger' | 'live'
export function Pill({
  tone = 'default',
  size = 'md',
  icon,
  mono,
  outline,
  className,
  title,
  roomFor,
  onRemove,
  removeLabel,
  children,
}: {
  /** The full text, for a row that clips the pill. */
  readonly title?: string
  /** A pill the person may take off: it draws a cross, named `removeLabel`, and cuts a long word. */
  readonly onRemove?: () => void
  readonly removeLabel?: string
  /** A longer word this icon pill may come to say: the pill holds that width now, so the change moves nothing (D313). */
  readonly roomFor?: string
  readonly tone?: PillTone
  /** `sm` (18px) is the pill inside a button, a tab or a dense row. */
  readonly size?: 'sm' | 'md'
  readonly icon?: IconName
  readonly mono?: boolean
  readonly outline?: boolean
  readonly className?: string
  readonly children: ReactNode
}) {
  const classes = [
    'bn-pill',
    tone !== 'default' ? `bn-pill-${tone}` : '',
    size === 'sm' ? 'bn-pill-sm' : '',
    mono ? 'bn-pill-mono' : '',
    outline ? 'bn-pill-outline' : '',
    onRemove === undefined ? '' : 'bn-pill-removable',
    className ?? '',
  ]
    .filter(Boolean)
    .join(' ')
  const pill = (
    <span className={classes} title={title}>
      {icon ? <Icon name={icon} size={size === 'sm' ? 10 : 12} /> : null}
      {onRemove === undefined ? (
        children
      ) : (
        <>
          <span className="bn-pill-text">{children}</span>
          <IconButton icon="x" size="sm" label={removeLabel ?? 'Remove'} onClick={onRemove} />
        </>
      )}
    </span>
  )
  if (roomFor === undefined) return pill
  return (
    <span className="bn-pill-room" data-room={roomFor}>
      {pill}
    </span>
  )
}

/* ---- ShipTo ----------------------------------------------------------------------- */
/** THE PARCEL LINE, DRAWN ONE WAY ON EVERY SCREEN (D193). "Ship To" and the name on the first
 *  line; "Bought By" and the buyer on a second line only when `by` is set, which the caller does
 *  only where the buyer is someone else and not already the heading. `bare` keeps the label for a
 *  screen reader only, where a legend above the list says it once. `children` ride on the second
 *  line (the Fulfiller's order number). Names are drawn as given, under `data-typed`. */
export function ShipTo({
  name,
  by = null,
  bare,
  className,
  id,
  children,
}: {
  readonly name: ReactNode
  readonly by?: ReactNode
  readonly bare?: boolean
  readonly className?: string
  readonly id?: string
  readonly children?: ReactNode
}) {
  return (
    <div className={['bn-shipto', className].filter(Boolean).join(' ')} id={id}>
      <p className="bn-shipto-to">
        <span className={bare ? 'bn-sr' : 'bn-shipto-label'}>Ship To</span>{' '}
        <span className="bn-shipto-name" data-typed>{name}</span>
      </p>
      {by === null && children == null ? null : (
        <p className="bn-shipto-by">
          {by === null ? null : (
            <span>
              Bought By <span data-typed>{by}</span>
            </span>
          )}
          {children}
        </p>
      )}
    </div>
  )
}

/* ---- Slot ------------------------------------------------------------------------- */
/** A PLACE THAT ALWAYS TAKES ITS ROOM (D313). Content that mounts later (a pill, a chip, a note, a
 *  receipt) goes inside a `Slot`; while `show` is false the slot draws nothing and still holds the
 *  block size of what it will hold, so its siblings never move when the content arrives.
 *  The slot holds one text line (`1lh`) at least; a caller whose content is taller names it in its
 *  own class (`min-block-size`), or passes a `ghost`.
 *  A hidden slot is `aria-hidden` and empty, so a screen reader hears nothing for it. `ghost` is a
 *  stand-in drawn with `visibility: hidden` while the slot is empty, for content whose height is
 *  not a plain line or pill: the slot then holds exactly what the real content would. */
export function Slot({
  show = true,
  as: Tag = 'div',
  className,
  ghost,
  role,
  children,
}: {
  readonly show?: boolean
  readonly as?: 'div' | 'span' | 'p'
  readonly className?: string
  readonly ghost?: ReactNode
  /** For a slot that is its own live region: the region is drawn before its words arrive. */
  readonly role?: 'status'
  readonly children?: ReactNode
}) {
  return (
    <Tag className={['bn-slot', className].filter(Boolean).join(' ')} role={role} aria-hidden={show ? undefined : true}>
      {show ? children : ghost === undefined ? null : <span className="bn-slot-ghost">{ghost}</span>}
    </Tag>
  )
}

/* ---- Meter --------------------------------------------------------------------------- */
/** A count against a ceiling: one cell for each unit the ceiling allows, filled up to `filled`,
 *  and an end label that says what the ceiling is ("Cap 5"). Over the ceiling it draws every cell
 *  filled and NO cell past the ceiling, and the caller's end label carries the excess
 *  (`tone="warn"`). `label` is the spoken form, since the cells are drawn and never read.
 *  By default a cell is at most 14px, so a ceiling in the dozens draws a long strip that wraps. A
 *  caller that must hold one width gives the meter a fixed track and lets the cells share it
 *  (`.browse-hero-fig-live` in `BoxBrowse.css`). */
export function Meter({
  cells,
  filled,
  end,
  label,
  tone,
  className,
}: {
  readonly cells: number
  readonly filled: number
  readonly end: ReactNode
  readonly label: string
  readonly tone?: 'warn'
  readonly className?: string
}) {
  const total = Math.max(0, Math.floor(cells))
  const on = Math.min(total, Math.max(0, Math.floor(filled)))
  return (
    <span className={['bn-meter', className ?? ''].filter(Boolean).join(' ')} role="img" aria-label={label}>
      <span className="bn-meter-cells" aria-hidden="true">
        {Array.from({ length: total }, (_, i) => (
          <span key={i} className={i < on ? 'is-on' : undefined} />
        ))}
      </span>
      <span className="bn-meter-end" data-tone={tone}>
        {end}
      </span>
    </span>
  )
}

/* ---- Chip ---------------------------------------------------------------------------- */
/** A toggle chip: choose one of a set, filter a list. `pressed` draws the ink fill; `count`
 *  draws the figure in its own badge; `dot` puts a tone dot before the label. */
export type ChipProps = ButtonHTMLAttributes<HTMLButtonElement> & {
  readonly ref?: Ref<HTMLButtonElement>
  readonly pressed?: boolean
  readonly icon?: IconName
  readonly count?: number | string
  readonly dot?: 'default' | 'ok' | 'warn' | 'danger' | 'live' | 'accent'
}
export function Chip({ pressed, icon, count, dot, className, children, type = 'button', ...rest }: ChipProps) {
  return (
    <button type={type} className={['bn-chip', className].filter(Boolean).join(' ')} aria-pressed={pressed === undefined ? undefined : pressed} {...rest}>
      {dot ? <span className={dot === 'default' ? 'bn-dot' : `bn-dot bn-dot-${dot}`} /> : null}
      {icon ? <Icon name={icon} size={14} /> : null}
      {children}
      {count !== undefined ? <span className="bn-chip-count">{count}</span> : null}
    </button>
  )
}

/* ---- Page header ------------------------------------------------------------------ */
export function PageHeader({
  title,
  icon,
  lede,
  actions,
  className,
}: {
  readonly title: ReactNode
  readonly icon?: IconName
  readonly lede?: ReactNode
  readonly actions?: ReactNode
  readonly className?: string
}) {
  return (
    <header className={['bn-head', className].filter(Boolean).join(' ')}>
      <div className="bn-head-text">
        <h1 className="bn-title">
          {icon ? <Icon name={icon} size={22} /> : null}
          {title}
        </h1>
        {lede ? <p className="bn-lede">{lede}</p> : null}
      </div>
      {actions ? <div className="bn-head-actions">{actions}</div> : null}
    </header>
  )
}

/* ---- Empty frame -------------------------------------------------------------------- */
/** The block an empty or lone state sits in: fills the frame to `--bn-empty-w`, centered
 *  (D309). A screen keeps no cap of its own. */
export function EmptyFrame({
  as: Tag = 'div',
  className,
  children,
}: {
  readonly as?: 'div' | 'section'
  readonly className?: string
  readonly children?: ReactNode
}) {
  return <Tag className={['bn-empty-frame', className].filter(Boolean).join(' ')}>{children}</Tag>
}

/* ---- Did you mean ------------------------------------------------------------------- */
/** The hint line for a search that found nothing (D271). `EmptyState` draws it through its
 *  `didYouMean` prop. A screen whose zero result is a sentence rather than an `EmptyState`
 *  draws it directly. The line holds its height with or without a name (D313). */
export function DidYouMean({
  name,
  onPick,
}: {
  readonly name: string | null | undefined
  readonly onPick: (name: string) => void
}) {
  return (
    <div className="bn-empty-hint">
      {name ? (
        <Button variant="tint" size="lg" onClick={() => onPick(name)}>
          Did you mean {name}?
        </Button>
      ) : null}
    </div>
  )
}

/* ---- Empty state -------------------------------------------------------------------- */
export function EmptyState({
  icon = 'sparkles',
  title,
  body,
  actions,
  didYouMean,
  className,
}: {
  readonly icon?: IconName
  readonly title: ReactNode
  readonly body?: ReactNode
  readonly actions?: ReactNode
  /** The ONE home of "Did you mean" (D271) for a search that found nothing. Pass it on a
   *  search's empty state: `name` is the near name or null, `onPick` runs that search. The
   *  line holds its height whether or not there is a name, so its arrival moves nothing
   *  (D313). */
  readonly didYouMean?: { readonly name: string | null | undefined; readonly onPick: (name: string) => void }
  readonly className?: string
}) {
  return (
    <div className={['bn-empty', className].filter(Boolean).join(' ')}>
      <div className="bn-empty-art">
        <Icon name={icon} size={24} />
      </div>
      <p className="bn-empty-title">{title}</p>
      {body ? <p className="bn-empty-body">{body}</p> : null}
      {didYouMean === undefined ? null : <DidYouMean {...didYouMean} />}
      {actions ? <div className="bn-empty-actions">{actions}</div> : null}
    </div>
  )
}

/* ---- Notice ---------------------------------------------------------------------------- */
/** Inside this, the server's words open as a named region that takes the focus, so the keyboard scrolls them. A surface
 *  that sticks to the window needs it, because page scroll does not bring the end of a long answer into view. The
 *  surface's own stylesheet gives the region its height (`app/src/Pricing.css` `.pricing-bar`). */
export const SaidRegion = createContext(false)

/** THE ONE CLOSED "What the server said" (D269): the only place raw machine text may stand, closed until pressed.
 *  `Notice` draws it for its `code` and `detail`, and a notice whose failure belongs to one line of its body draws
 *  it in that line. A command's log or a receipt id outside a notice passes itself as `children`, with
 *  `className="bn-said-alone"`. With nothing to say, nothing is drawn. */
export function ServerSaid({
  code,
  detail,
  children,
  className,
  onToggle,
}: {
  readonly code?: string
  readonly detail?: ReactNode
  readonly children?: ReactNode
  readonly className?: string
  readonly onToggle?: (open: boolean) => void
}) {
  const region = useContext(SaidRegion)
  if (!code && !detail && !children) return null
  return (
    <details
      className={['bn-notice-said', 'bn-said', className ?? ''].filter(Boolean).join(' ')}
      onToggle={onToggle === undefined ? undefined : (event) => onToggle(event.currentTarget.open)}
    >
      <summary>What the server said</summary>
      {children}
      {code || detail ? (
        <div className="bn-notice-said-body" {...(region ? { role: 'region', 'aria-label': 'What the server said', tabIndex: 0 } : {})}>
          {detail ? <div>{detail}</div> : null}
          {code ? <code className="bn-notice-code">{code}</code> : null}
        </div>
      ) : null}
    </details>
  )
}

/** The class `tight` writes: `kit.css` holds its rule. */
const TIGHT_NOTICE = 'bn-notice-tight'

/** A refusal, a warning, a standing condition. The sentence is the person's; the machine's own
 *  words — the `code`, and any server text with a path or a command in it (`detail`) — sit
 *  behind "What the server said", closed by default (D269, amends D196). They are
 *  one press away for a bug report and never in plain view (UX-038).
 *
 *  `compact` draws one line that fits `StatusSlot`, and the disclosure opens OVER the page, so
 *  the answer to a press moves nothing below it (D313). `action` is one control beside the
 *  sentence: a retry, a way forward. `actionUnder` gives `action` a row of its own under the
 *  sentence, for presses that would squeeze a long sentence beside them. Such a notice is not one
 *  line, so `actionUnder` overrides `compact`. */
export function Notice({
  tone = 'info',
  title,
  code,
  detail,
  action,
  actionUnder,
  compact,
  tight,
  children,
  className,
}: {
  readonly tone?: 'info' | 'warn' | 'danger' | 'ok'
  readonly title?: ReactNode
  readonly code?: string
  readonly detail?: ReactNode
  readonly action?: ReactNode
  readonly actionUnder?: boolean
  readonly compact?: boolean
  /** In a tight room a notice with a sentence to say keeps it whole, and its `NoticePress` draws the mark alone. */
  readonly tight?: boolean
  readonly children?: ReactNode
  readonly className?: string
}) {
  /* A read the app dropped itself (`describeFailure`'s `aborted`) has nothing to say: no Notice, for any caller. */
  if (code === 'aborted') return null
  const icon: IconName = tone === 'danger' ? 'alert' : tone === 'warn' ? 'alert' : tone === 'ok' ? 'check' : 'info'
  return (
    <div
      className={['bn-notice', tone !== 'info' ? `bn-notice-${tone}` : '', compact && !actionUnder ? 'bn-notice-compact' : '', actionUnder ? 'bn-notice-under' : '', tight ? TIGHT_NOTICE : '', className ?? ''].filter(Boolean).join(' ')}
      role={tone === 'danger' ? 'alert' : 'status'}
    >
      <Icon name={icon} size={16} />
      <div className="bn-notice-text">
        {title ? <div className="bn-notice-title">{title}</div> : null}
        {children ? <div className="bn-notice-body">{children}</div> : null}
      </div>
      <ServerSaid code={code} detail={detail} />
      {action ? <div className="bn-notice-action">{action}</div> : null}
    </div>
  )
}

/** The press of a notice that reads again. Its word is an element of its own, so a tight notice can draw the mark
 *  alone (`kit.css`). While busy it stays enabled and takes no press: a button that turns off drops the keyboard's
 *  focus to the page. */
export function NoticePress({
  children,
  title,
  busy,
  disabled,
  tabIndex,
  onPress,
}: {
  readonly children: ReactNode
  readonly title?: string
  readonly busy?: boolean
  /** The press is off without being busy. */
  readonly disabled?: boolean
  readonly tabIndex?: number
  readonly onPress: () => void
}) {
  return (
    <Button
      size="sm"
      icon="refresh"
      title={title}
      tabIndex={tabIndex}
      busy={busy}
      disabled={disabled && !busy}
      aria-busy={busy ? 'true' : undefined}
      aria-disabled={busy ? 'true' : undefined}
      onClick={busy ? undefined : onPress}
    >
      <span className="bn-notice-word">{children}</span>
    </Button>
  )
}

/* ---- Refusal and Retry ------------------------------------------------------------------- */
/* TWO SHAPES FOR "THAT DID NOT WORK", AND THEY ARE NOT THE SAME THING (UX-041). A REFUSAL is a
   permanent "no" from this place: it says it cannot be done here and offers no retry, because
   pressing again gets the same answer. A RETRY is a failure that may pass: it offers "Try Again",
   and the button shows that it is trying. Both draw next to the control that caused them. */

/** It cannot be done here. One sentence, and a way forward if there is one. Never a retry. */
export function Refusal({
  title,
  children,
  code,
  detail,
  action,
  compact,
  className,
}: {
  readonly title: ReactNode
  readonly children?: ReactNode
  readonly code?: string
  readonly detail?: ReactNode
  /** A way FORWARD (another screen, another press), never the same press again. */
  readonly action?: ReactNode
  readonly compact?: boolean
  readonly className?: string
}) {
  return (
    <Notice tone="warn" title={title} code={code} detail={detail} action={action} compact={compact} className={['bn-refusal', className].filter(Boolean).join(' ')}>
      {children}
    </Notice>
  )
}

/** It failed and may pass on a second try. "Try again" spins while it tries and keeps its size. */
export function Retry({
  title,
  children,
  code,
  detail,
  onRetry,
  busy,
  disabled,
  retryLabel = 'Try Again',
  retryTabIndex,
  compact,
  className,
}: {
  readonly title: ReactNode
  readonly children?: ReactNode
  readonly code?: string
  readonly detail?: ReactNode
  readonly onRetry: () => void
  readonly busy?: boolean
  /** The press is off without being busy: something else holds it, and says why. */
  readonly disabled?: boolean
  readonly retryLabel?: string
  /** `-1` where the surface takes no tab stop (the history card a price field opened). */
  readonly retryTabIndex?: number
  readonly compact?: boolean
  readonly className?: string
}) {
  return (
    <Notice
      tone="danger"
      title={title}
      code={code}
      detail={detail}
      compact={compact}
      className={['bn-retry', className].filter(Boolean).join(' ')}
      action={
        <NoticePress tabIndex={retryTabIndex} busy={busy} disabled={disabled} onPress={onRetry}>
          {retryLabel}
        </NoticePress>
      }
    >
      {children}
    </Notice>
  )
}

/** The shape `server.ts:describeFailure` says a failure is: a refusal or a retry. The server's
 *  own text is NEVER the title (D196, D269): the title is a plain sentence, the one
 *  passed, or a default that says only whether trying again can help. The server's words and its
 *  code sit behind "What the server said". A full disk and a damaged store are the exception: their
 *  sentence says what to do, so it stands in sight (`storeFaultSentence`), once. `saidAbove` is the fault sentence an
 *  earlier notice on the same panel already draws: this one then draws its title and press alone. */
export function FailureNotice({
  failure,
  title,
  onRetry,
  busy,
  disabled,
  compact,
  retryLabel,
  retryTabIndex,
  className,
  saidAbove,
  tight,
}: {
  readonly failure: { readonly code: string; readonly message: string; readonly kind?: 'refusal' | 'retry' }
  readonly saidAbove?: string | null
  readonly tight?: boolean
  readonly title?: ReactNode
  readonly onRetry?: () => void
  readonly busy?: boolean
  /** The retry is off without being busy (`Retry`'s own). */
  readonly disabled?: boolean
  readonly compact?: boolean
  readonly retryLabel?: string
  readonly retryTabIndex?: number
  readonly className?: string
}) {
  const fault = storeFaultSentence(failure)
  const said = fault === title || fault === saidAbove ? null : fault
  const classes = [tight ? TIGHT_NOTICE : '', className ?? ''].filter(Boolean).join(' ')
  if (failure.kind === 'retry' && onRetry !== undefined) {
    return (
      <Retry title={title ?? 'That did not go through.'} code={failure.code} detail={failure.message} onRetry={onRetry} busy={busy} disabled={disabled} compact={compact} retryLabel={retryLabel} retryTabIndex={retryTabIndex} className={classes}>
        {said}
      </Retry>
    )
  }
  return <Refusal title={title ?? 'That cannot be done here.'} code={failure.code} detail={failure.message} compact={compact} className={classes}>{said}</Refusal>
}

/** A part that could not be read, said in one line with its press, where a notice would move what is under it. */
export function UnreadLine({ words, onRetry, busy, tabIndex }: { readonly words?: ReactNode; readonly onRetry: () => void; readonly busy?: boolean; readonly tabIndex?: number }) {
  return (
    <span className="bn-unread" role="status">
      {words === undefined ? null : <span className="bn-unread-words">{words}</span>}{' '}
      <button type="button" className="bn-filtercount-clear" tabIndex={tabIndex} data-busy={busy ? 'true' : undefined} disabled={busy} aria-busy={busy ? 'true' : undefined} onClick={onRetry}>
        Try Again
      </button>
    </span>
  )
}

/* ---- Reload ---------------------------------------------------------------------------------- */
/** THE ONE RELOAD CONTROL (UX-056): one place (the page's actions), one label, one key, one busy
 *  state. It spins and refuses a second press while the read is in flight, and `R` presses it
 *  from anywhere on the page that is not a field. `hotkey={false}` for a second one on a page. */
export function ReloadButton({
  onReload,
  busy,
  label = 'Reload',
  hotkey = true,
  className,
}: {
  readonly onReload: () => void
  /** `'queued'` is a reload taken that waits for the writes before it (D329). */
  readonly busy?: boolean | 'queued'
  readonly label?: string
  readonly hotkey?: boolean
  readonly className?: string
}) {
  const latest = useRef({ onReload, busy })
  useEffect(() => {
    latest.current = { onReload, busy }
  })
  useScreenKeys(
    (event) => {
      if (!hotkey || (event.key !== 'r' && event.key !== 'R') || event.defaultPrevented) return
      if (latest.current.busy) return
      event.preventDefault()
      latest.current.onReload()
    },
    { repeats: true },
  )
  return (
    <IconButton
      icon="refresh"
      label={label}
      kbd={hotkey ? 'R' : undefined}
      busy={busy}
      disabled={busy === true}
      aria-busy={busy ? 'true' : undefined}
      onClick={onReload}
      className={['bn-reload', className].filter(Boolean).join(' ')}
    />
  )
}

/* ---- Segmented ---------------------------------------------------------------------------- */
export function Segmented<T extends string>({
  value,
  options,
  onChange,
  label,
  size,
  className,
}: {
  readonly value: T
  readonly options: readonly { readonly value: T; readonly label: ReactNode; readonly icon?: IconName; readonly kbd?: string; readonly title?: string }[]
  readonly onChange: (next: T) => void
  readonly label?: string
  /** `'sm'` matches a 28px row of search/select controls (S10) — see kit.css's own note on
   *  why this is two same-weight classes, container and item, never a descendant selector. */
  readonly size?: 'sm'
  readonly className?: string
}) {
  return (
    <div className={['bn-seg', size === 'sm' ? 'bn-seg-sm' : '', className].filter(Boolean).join(' ')} role="group" aria-label={label}>
      {options.map((option) => (
        <button
          key={option.value}
          type="button"
          className={['bn-seg-item', size === 'sm' ? 'bn-seg-item-sm' : ''].filter(Boolean).join(' ')}
          aria-pressed={option.value === value}
          title={option.title}
          onClick={() => onChange(option.value)}
        >
          {option.icon ? <Icon name={option.icon} size={14} /> : null}
          {option.label}
          {option.kbd ? <Kbd>{option.kbd}</Kbd> : null}
        </button>
      ))}
    </div>
  )
}

/* ---- SectionPicker ------------------------------------------------------------------------- */
/** One item of a box's `sections_detail`, the part `SectionPicker` needs. */
export type SectionPickerOption = {
  readonly div: string
  readonly section: number
  readonly name: string | null
  readonly count: number
}

/**
 * A box has no auto default (D300, the owner's ruling: "i need to
 * specify where it goes there no auto default"). Every Move-to-box path shows this list once
 * a destination box is chosen — a box with one section still shows its single choice, so the
 * owner confirms it rather than a screen deciding quietly. `value` is a divider key
 * (`sections_detail[].div`), never an index or an ordinal — the same key a capture, an S, a
 * U and a Move-to-box all aim with (`docs/specs/subbox-capture.md` 1). The first row is
 * tagged "back" and the last "front" (D260: card 1 sits at the far back).
 */
export function SectionPicker({
  sections,
  value,
  onChange,
  label = 'Section',
  disabled,
}: {
  readonly sections: readonly SectionPickerOption[]
  readonly value: string | null
  readonly onChange: (div: string) => void
  readonly label?: string
  /** No row can be picked: the press this list feeds cannot work. */
  readonly disabled?: boolean
}) {
  /* F7 — A REAL RADIO GROUP, THE ARIA ROVING-TABINDEX PATTERN: one Tab stop for the whole
   * group, and the arrow keys both move focus and pick (the native behaviour a real
   * `<input type="radio">` group already has). Only the checked row is a Tab stop; with
   * nothing checked yet, the first row is, so a first Tab always lands somewhere real. */
  const refs = useRef<Array<HTMLButtonElement | null>>([])
  const checkedIndex = sections.findIndex((option) => option.div === value)
  const tabbableIndex = checkedIndex >= 0 ? checkedIndex : 0
  const focusAndPick = (index: number) => {
    const at = sections[index]
    if (at === undefined) return
    refs.current[index]?.focus()
    onChange(at.div)
  }
  return (
    <div className="bn-section-pick" role="radiogroup" aria-label={label}>
      {sections.map((option, i) => (
        <button
          key={option.div}
          ref={(el) => {
            refs.current[i] = el
          }}
          type="button"
          role="radio"
          aria-checked={option.div === value}
          tabIndex={i === tabbableIndex ? 0 : -1}
          className="bn-section-pick-item"
          disabled={disabled}
          onClick={() => onChange(option.div)}
          onKeyDown={(event) => {
            if (event.key === 'ArrowDown' || event.key === 'ArrowRight') {
              event.preventDefault()
              focusAndPick((i + 1) % sections.length)
            } else if (event.key === 'ArrowUp' || event.key === 'ArrowLeft') {
              event.preventDefault()
              focusAndPick((i - 1 + sections.length) % sections.length)
            } else if (event.key === 'Home') {
              event.preventDefault()
              focusAndPick(0)
            } else if (event.key === 'End') {
              event.preventDefault()
              focusAndPick(sections.length - 1)
            }
          }}
        >
          <span className="bn-section-pick-main">
            <span className="bn-section-pick-num">Section {option.section}</span>
            {option.name ? <span className="bn-section-pick-name">{option.name}</span> : null}
          </span>
          <span className="bn-section-pick-meta">
            {/* F4 — A BOX OF ONE SECTION NAMES NO EDGE: "back" and "front" (D260) distinguish
                one section from another, and there is nothing to distinguish it from. */}
            {sections.length > 1 && i === 0 ? <span className="bn-section-pick-tag">back</span> : null}
            {sections.length > 1 && i === sections.length - 1 ? <span className="bn-section-pick-tag">front</span> : null}
            <span className="bn-section-pick-count">{option.count === 1 ? '1 card' : `${option.count} cards`}</span>
          </span>
          {option.div === value ? <Icon name="check" size={16} /> : <span className="bn-section-pick-spacer" />}
        </button>
      ))}
    </div>
  )
}

/* ---- Stat ------------------------------------------------------------------------------------ */
export function Stat({
  value,
  label,
  size,
  money,
  className,
  valueClassName,
  press,
  pending,
}: {
  readonly value: ReactNode
  readonly label: ReactNode
  /** The value is a dollar figure: it takes `.bn-money`'s mono face (D221). `.bn-stat-value`
   *  draws the display face, so without this a money `Stat` broke D221 by construction. */
  readonly money?: boolean
  /** `'sm'` reads at Orders' own 14:11 (`.orders-index-figure`); `'xs'` reads at Inventory's
   *  own 11:11, un-bolded (`.browse-boxcell-count` beside `.browse-boxcell-meta`) (S9). The
   *  base size (omitted) is unchanged at 22:12. */
  readonly size?: 'sm' | 'xs'
  readonly className?: string
  /** Extra classes on the figure itself, for `.bn-live-count` where it may gain a digit. */
  readonly valueClassName?: string
  /** A figure that opens something: the whole tile becomes ONE real `button` (40px or more), the number above its label,
   *  with a chevron at the label's end so a count reads as a door before the hand is on it. The tile keeps its size. */
  readonly press?: {
    readonly onPress: () => void
    /** Set while the thing it opens is open. */
    readonly expanded: boolean
    readonly popup?: 'dialog' | 'menu'
    readonly disabled?: boolean
  }
  /** The figure has not answered yet: its room is held and its digits are not drawn (D313). */
  readonly pending?: boolean
}) {
  const figure = (
    <>
      <span
        className={['bn-stat-value', money ? 'bn-money' : '', pending ? 'bn-stat-pending' : '', valueClassName].filter(Boolean).join(' ')}
      >
        {value}
      </span>{' '}
      <span className="bn-stat-label">
        {label}
        {press === undefined ? null : <Icon name="chevronRight" size={12} className="bn-stat-go" />}
      </span>
    </>
  )
  return (
    <div className={['bn-stat', size ? `bn-stat-${size}` : '', press === undefined ? '' : 'bn-stat-pressable', className].filter(Boolean).join(' ')}>
      {press === undefined ? (
        figure
      ) : (
        <button
          type="button"
          className="bn-stat-press"
          aria-haspopup={press.popup ?? 'dialog'}
          aria-expanded={press.expanded}
          disabled={press.disabled}
          onClick={press.onPress}
        >
          {figure}
        </button>
      )}
    </div>
  )
}

/* ---- Tile ------------------------------------------------------------------------------------ */
export type TileTone = 'ok' | 'warn' | 'accent' | 'info' | 'idle'

/** A status tile: a mark, a one-line title and a note, in a tone. It reads where a thing stands and
 *  offers at most one action (a `Button` inside `children`). `room` is the longest note the tile can
 *  carry: the note holds that text's height at the tile's width, so no state moves it, and `pending`
 *  holds the same room with skeleton lines and says nothing (D313). Any `data-*` attribute reaches
 *  the tile unchanged, so a screen can name its tiles. */
export function Tile({
  icon,
  title,
  tone = 'ok',
  pending,
  room,
  children,
  className,
  ...dataProps
}: {
  readonly icon: IconName
  readonly title: ReactNode
  readonly tone?: TileTone
  readonly pending?: boolean
  /** The longest note this tile can carry, as plain text. It is never drawn; it sizes the note. */
  readonly room?: string
  /** The note under the title. */
  readonly children?: ReactNode
  readonly className?: string
  readonly [dataAttr: `data-${string}`]: string | undefined
}) {
  return (
    <div className={['bn-tile', className].filter(Boolean).join(' ')} data-tone={pending ? 'idle' : tone} aria-busy={pending ? 'true' : undefined} {...dataProps}>
      <span className="bn-tile-mark" aria-hidden="true">
        <Icon name={icon} size={16} />
      </span>
      {pending ? (
        <>
          <p className="bn-tile-lead">
            <span className="bn-skeleton bn-tile-line" aria-hidden="true" />
          </p>
          <div className="bn-tile-note" data-room={room}>
            <span className="bn-tile-say">
              <span className="bn-skeleton bn-tile-line" aria-hidden="true" />
            </span>
          </div>
        </>
      ) : (
        <>
          <p className="bn-tile-lead">{title}</p>
          {/* A SPACE BETWEEN THE TWO, so the tile's text reads as sentences to a reader of its text. */}{' '}
          <div className="bn-tile-note" data-room={room}>
            <span className="bn-tile-say">{children}</span>
          </div>
        </>
      )}
    </div>
  )
}

/* ---- Logo --------------------------------------------------------------------------------------- */
export { Lockup } from './Lockup'
export type { LogoVariant }
export { VARIANTS } from './markPalettes'

/** The Banchi mark. `docs/specs/logo.md` is the state of record and `scripts/build-mark.mjs`
 *  generates the geometry and the palettes out of that spec's own generator — neither is
 *  hand-written here, and `make docs-audit`'s `logo parity` row reconciles the palettes against
 *  section 9 in both directions.
 *
 *  TWO OPTICAL CUTS, PICKED BY SIZE (section 3, swept in section 11). Below 64px the taper is
 *  removed and the stroke thickens, because a 1.7 stroke is a scratch at 32px and absent at 16px;
 *  the marbling goes too, because at these sizes it loses to a flat prism gradient. Every call
 *  site in this app is below 64px, so the small cut is what ships and `DISPLAY` is what
 *  `#/gallery` shows.
 *
 *  FIXED DARK IN BOTH THEMES, ON PURPOSE (section 12). The placeholder this replaced was drawn in
 *  `--bn-ink` on `--bn-bg` and so inverted with the theme. The mark is an object rather than an
 *  ink color — an app icon does not invert when the phone does — and a light ground was derived
 *  and lost: a near-white tile on a near-white page has no silhouette at any size this app draws.
 *
 *  `aria-hidden`, always. Every call site names itself on the wrapper. */
export function Logo({
  size = 28,
  variant = DEFAULT_VARIANT,
  className,
  part = 'tile',
  glint = false,
}: {
  readonly size?: number
  /** THE PALETTE HOOK: any of the six locked marks (markPalettes.ts). A caller that wants the
   *  mark coloured by something (a rarity, later) passes it here and nowhere else. */
  readonly variant?: LogoVariant
  readonly className?: string
  /** `both` is the card inside its two brackets with no tile, cropped to them, drawn at
   *  `size` HEIGHT (the neighbour row's marker). `tile` is the app icon. */
  readonly part?: 'tile' | 'both'
  /** A one-shot sheen across the card, played on mount (`.logo-glint`, PlaceNeighbors.css). */
  readonly glint?: boolean
}) {
  // Per instance, because the sidebar, the mobile drawer and a crash page can all be mounted at
  // once and each mark's gradients are referenced by id. The sheet gets away with a module
  // counter; a component cannot, and two marks sharing `url(#bk)` is silent — both references
  // resolve, to the first one's gradient.
  const id = useId().replace(/:/g, '')
  const mark = MARKS[variant]
  const small = size < 64
  const vb: readonly [number, number, number, number] = part === 'both' ? [21, 14.5, 58, 71] : [0, 0, 100, 100]

  const bracket = small ? (
    <path
      d={SMALL_BRACKET}
      fill="none"
      stroke={`url(#${id}b)`}
      strokeWidth={SMALL_STROKE}
      strokeLinecap="round"
    />
  ) : (
    <>
      <path d={DISPLAY_BRACKET} fill={`url(#${id}b)`} />
      {DISPLAY_CAPS.map(([cx, cy, r]) => (
        <circle key={`${cx},${cy}`} cx={cx} cy={cy} r={r} fill={`url(#${id}b)`} />
      ))}
    </>
  )

  return (
    <svg className={className} width={(size * vb[2]) / vb[3]} height={size} viewBox={vb.join(' ')} aria-hidden="true">
      <defs>
        <linearGradient id={`${id}g`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor={mark.ground[0]} />
          <stop offset="1" stopColor={mark.ground[1]} />
        </linearGradient>
        <linearGradient id={`${id}b`} x1=".75" y1=".067" x2=".25" y2=".933">
          {mark.bracket.map((c, i) => (
            <stop key={c + i} offset={[0, 0.33, 0.67, 1][i]} stopColor={c} />
          ))}
        </linearGradient>
        <linearGradient id={`${id}s`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#FFFFFF" stopOpacity={SHEEN} />
          <stop offset="1" stopColor="#FFFFFF" stopOpacity="0" />
        </linearGradient>
        <linearGradient id={`${id}p`} x1=".671" y1=".030" x2=".329" y2=".970">
          {mark.prism.map((c, i) => (
            <stop key={c + i} offset={i / 4} stopColor={c} />
          ))}
        </linearGradient>
        <clipPath id={`${id}t`}>
          <path d={TILE} />
        </clipPath>
        {!small && (
          <>
            <filter id={`${id}f`} x="-30%" y="-30%" width="160%" height="160%">
              <feTurbulence
                type="fractalNoise"
                baseFrequency={HOLO.baseFrequency}
                numOctaves={HOLO.octaves}
                seed={HOLO.seed}
                result="t"
              />
              <feDisplacementMap
                in="SourceGraphic"
                in2="t"
                scale={HOLO.displacement}
                xChannelSelector="R"
                yChannelSelector="G"
              />
            </filter>
            <clipPath id={`${id}c`}>
              <rect x={CARD.x} y={CARD.y} width={CARD.w} height={CARD.h} rx={CARD.r} />
            </clipPath>
          </>
        )}
      </defs>

      {part === 'tile' && (
        <>
          <path d={TILE} fill={`url(#${id}g)`} />
          <g clipPath={`url(#${id}t)`}>
            <rect width="100" height={SHEEN_HEIGHT} fill={`url(#${id}s)`} />
          </g>
        </>
      )}
      <g className="logo-brackets">
        {bracket}
        <g transform="rotate(180 50 50)">{bracket}</g>
      </g>
      <rect x={CARD.x} y={CARD.y} width={CARD.w} height={CARD.h} rx={CARD.r} fill={mark.base} />
      {small ? (
        <rect x={CARD.x} y={CARD.y} width={CARD.w} height={CARD.h} rx={CARD.r} fill={`url(#${id}p)`} />
      ) : (
        <g clipPath={`url(#${id}c)`} filter={`url(#${id}f)`}>
          <rect
            x={HOLO_RECT.x}
            y={HOLO_RECT.y}
            width={HOLO_RECT.w}
            height={HOLO_RECT.h}
            fill={`url(#${id}p)`}
          />
        </g>
      )}
      {glint && (
        <>
          <clipPath id={`${id}k`}>
            <rect x={CARD.x} y={CARD.y} width={CARD.w} height={CARD.h} rx={CARD.r} />
          </clipPath>
          <linearGradient id={`${id}w`} x1="0" y1="0" x2="1" y2="0">
            <stop offset="0" stopColor="#FFFFFF" stopOpacity="0" />
            <stop offset="0.5" stopColor="#FFFFFF" stopOpacity="0.9" />
            <stop offset="1" stopColor="#FFFFFF" stopOpacity="0" />
          </linearGradient>
          <g clipPath={`url(#${id}k)`}>
            <rect
              className="logo-glint"
              x={CARD.x - CARD.w}
              y={CARD.y}
              width={CARD.w}
              height={CARD.h}
              fill={`url(#${id}w)`}
            />
          </g>
        </>
      )}
    </svg>
  )
}

/* ---- Leave ---------------------------------------------------------------------------------------- */
/** Keeps an overlay mounted for one beat after `open` turns false, with `leaving` true, so the
 *  kit's `[data-leaving]` animation can run before the node goes. Render while `mounted`;
 *  put `data-leaving={leaving ? 'true' : undefined}` on the scrim and the sheet/dialog. */
export function useLeave(open: boolean, ms = 140): { readonly mounted: boolean; readonly leaving: boolean } {
  const [mounted, setMounted] = useState(open)
  const [leaving, setLeaving] = useState(false)
  const was = useRef(open)
  useEffect(() => {
    if (open) {
      was.current = true
      setMounted(true)
      setLeaving(false)
      return
    }
    if (!was.current) return
    was.current = false
    setLeaving(true)
    const timer = window.setTimeout(() => {
      setMounted(false)
      setLeaving(false)
    }, ms)
    return () => window.clearTimeout(timer)
  }, [open, ms])
  return { mounted, leaving }
}

/* ---- Held frame --------------------------------------------------------------------------------- */
/** THE HELD FRAME (D313, class B): the last settled `value` while a read is out. A press that
 *  needs a read keeps the old content on screen until the new content can be drawn whole, so the
 *  area never draws a frame of another size in between. Dim the held content and mark it
 *  `aria-busy` and `inert`: it is a transition, never a claim about what the press chose.
 *
 *  `pending` is true from the render that sees the press until the render that holds the answer.
 *  The held value is state, written during render, so the first frame of the press already holds. */
export function useHeld<T>(value: T, pending: boolean): T {
  const [held, setHeld] = useState(value)
  if (!pending && !Object.is(held, value)) setHeld(value)
  return pending ? held : value
}

/* ---- Crop --------------------------------------------------------------------------------------- */
/* A RIG PHOTOGRAPH IS MOSTLY STAND, and every screen that draws one small has the same problem:
   the card's edges sit at [126, 741, 1770, 3038] inside a 2160x3840 frame, so nearly a fifth of
   the height above it is bracket and desk. `POST /pipeline/crop-preview` returns the rectangle the
   pipeline's own detector found, and this is the arithmetic that turns that rectangle into a
   picture of the card. It is here rather than on a screen because it was written twice — the
   Home hero and the Pricing thumbnails — and the maths is the half that is subtly wrong in
   silence. WHAT IS NOT HERE is the fetching: the hero asks once for one card, the worklist asks
   for the rows a scroll brings into view, and those are policies, not geometry. */
export type Crop = {
  readonly frame: readonly [number, number]
  /** The card's box as `identify/images.py` `crop_rect` cuts it: four edges, not a corner and a size. */
  readonly rect: readonly [left: number, top: number, right: number, bottom: number]
}

/** How many times wider than its window a cropped photograph is drawn: the frame's width over the
 *  card's. 1 for no crop. A screen that asks for a file of the drawn size multiplies by it. */
export function cropZoom(crop: Crop | null): number {
  if (crop === null) return 1
  const [fw] = crop.frame
  const [left, , right] = crop.rect
  return fw > 0 && right > left ? fw / (right - left) : 1
}

/** Scale the photograph so the card's WIDTH fills its window, and put `focus` — a share of the
 *  card's own height — at the window's centre. The window is usually squarer than a card, so
 *  only part of the height can show, and `focus` chooses which part: 0.5 centres the card,
 *  lower rides up towards the art and the name. The offsets are percentages of the image's own
 *  box, which is what a percentage `translate` resolves against, so no pixel size is needed.
 *  Returns `undefined` for no crop, which leaves the element's own framing alone: a refusal
 *  must never be worse than no request at all. Pair it with `.bn-crop` (kit.css). */
export function cropStyle(crop: Crop | null, focus = 0.34): CSSProperties | undefined {
  if (crop === null) return undefined
  const [fw, fh] = crop.frame
  const [left, top, right, bottom] = crop.rect
  const width = right - left
  const height = bottom - top
  if (fw <= 0 || fh <= 0 || width <= 0 || height <= 0) return undefined
  const dx = ((left + width / 2) / fw - 0.5) * 100
  const dy = ((top + height * focus) / fh - 0.5) * 100
  return {
    width: `${cropZoom(crop) * 100}%`,
    transform: `translate(calc(-50% - ${dx.toFixed(3)}%), calc(-50% - ${dy.toFixed(3)}%))`,
  }
}

/* ---- Theme --------------------------------------------------------------------------------------
   THE STORAGE ITSELF IS IN `deviceMemory.ts`, WHICH IS THE ONE FILE THIS APP KEEPS BROWSER
   PREFERENCES IN — the argument for keeping it there, and the eslint exception that makes it
   the only place, are both written at the top of that file. */
export type { Theme } from '../deviceMemory'

export function readTheme(): Theme {
  return storedTheme() ?? (window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light')
}

/** Stamps the attributes and nothing else: light is NO attribute, dark is `data-theme="dark"`, and a
 *  palette is dark plus `data-palette`, so every dark rule keeps reading `data-theme`. */
export function stampTheme(theme: Theme): void {
  const root = document.documentElement
  const entry = THEMES.find((t) => t.id === theme)
  if (theme === 'light') root.removeAttribute('data-theme')
  else root.setAttribute('data-theme', 'dark')
  if (entry && 'palette' in entry) root.setAttribute('data-palette', entry.palette)
  else root.removeAttribute('data-palette')
}

/** Point every theme-color meta at the page background, so the browser chrome follows the in-app theme. */
export function syncThemeColor(): void {
  const bg = getComputedStyle(document.body).backgroundColor
  document.querySelectorAll('meta[name="theme-color"]').forEach((m) => m.setAttribute('content', bg))
}

/** The theme the attributes on <html> show right now. */
export function appliedTheme(): Theme {
  const root = document.documentElement
  const palette = root.getAttribute('data-palette')
  const named = THEMES.find((t) => 'palette' in t && t.palette === palette)
  if (named) return named.id
  return root.hasAttribute('data-theme') ? 'dark' : 'light'
}

export function applyTheme(theme: Theme): void {
  stampTheme(theme)
  rememberTheme(theme)
}

/* ---- the page scaffold and the overlays ----------------------------------------------------
   Every screen imports these from here and never from the files behind them, so one import line
   is how a new screen inherits every other screen's frame (D272). */
export { Page, PageRouteContext, usePageRoute, Verdict, Toolbar, StatusSlot, Loading, Skeleton, SkeletonText, Section } from './Page'
export type { PageProps, PageRoute } from './Page'
export { Sheet, Modal, Popover, ConfirmSheet, SheetHost, useFocusTrap, useReturnFocus, useOverlayLayer, overlayOpen, layersFull, useInOverlay, listenScreenKeys, useScreenKeys, PHONE_WIDTH, type OwnLayer, type ScreenKeyRules } from './overlay'
export type { OverlayLayerOptions } from './overlay'

/* ---- the data primitives and the sheet registry (kit-data) ---------------------------------
   Screens import these from here, never from `./data` or `./sheets` directly. */
export {
  Money, MONEY_CLASS, Count, CheckTable, FilterCount, PickPanel, Select, FilterChips, ClearAll, SortControl, StatusBadge, STATUS_TONES, CardLine, CardThumb, BoxLabel, Sep,
  ProductLink, OrderLink, LineLink, WayFact, WayLink, WayPress, ButtonLink, Location, boxesMostRecentFirst, countText,
} from './data'
export type {
  BoxRecency, StatusKind, StatusTone, CardThumbSize, PickOption, FilterFacet, FilterValue, SortOption, SortValue,
} from './data'
export { registerSheet, openSheet, closeSheet, useOpenSheet, sheetHref, hasSheet } from './sheets'
export type { SheetProps, SheetKind, OpenSheet, SheetHostProps } from './sheets'
export { matchQuery, didYouMean } from './match'

/* ---- the filter bar, and the URL view state it is built to sit in (kit-filtering) -----------
   Screens import these from here too, never from `./filters` or `./viewState` directly. */
export { FactFilter, FilterBar, HideToggle, SortHeader, type FactChoice } from './filters'
export type { CheckLine } from './data'
export type { FilterBarProps, FilterBarSearch, FilterBarSort, FilterBarHide, FilterBarCount } from './filters'
export { countFacets, filterRows, withCounts } from './facets'
export type { FacetValueOf } from './facets'
export { Highlight, matchSpans } from './highlight'
export type { HighlightKind } from './highlight'
export { useViewQuery, patchViewQuery, useViewParam, useViewFlag, useFacetParams, useSortParam } from './viewState'

/* ---- the settings sheet's parts (kit-settings) ----------------------------------------------
   Screens import these from here, never from `./settings` directly. */
export { SettingsOp, SettingsGroup, SettingsFigures, SettingsCensus, SettingsEditor, SettingsTrouble, CardPicker, Switch, Checkbox, InlineField, WrapInput, useSheetWrite, count } from './settings'
export type { PickGroup } from './settings'
