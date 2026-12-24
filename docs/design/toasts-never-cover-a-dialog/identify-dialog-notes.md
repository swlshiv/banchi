# Toasts never cover a dialog

Mockup: `identify-dialog.html` in this folder. Designer kind: informed. It opens from disk with no server.
Source read: `app/src/kit/toast.tsx` `Toaster`, `app/src/kit.css` `.bn-toasts`, `app/src/kit/overlay.tsx` `Dialog`
and `OverlayFrame`, `app/src/RunsComposer.tsx` `RunsComposer`, `app/src/CaptureScreen.css`.

Deep links: `#s=<one|two|three|confirm|gone>&w=<1440|820>&t=<light|dark|abyssal-bloom|carnival-midway>&v=<both|new|today>`.
`w` also takes a size such as `820x800`. Under each frame the page reads which controls a toast covers and how many
of the dialog's boxes moved. It reads both from the frame it drew, not from the app.

## Choices

1. **The stack stays one element at the window.** It stays in its corner while the corner crosses no part of the
   dialog. Otherwise it stands over the dialog's body, right above the foot, 16px inside the dialog's right edge,
   as wide as `.bn-toasts` is today (less in a narrow dialog). Gain: the head, the foot and the dialog's size never
   change, and no toast is rebuilt. Loss: it covers words of the body until they are scrolled clear. Pick: this.

2. **"The corner is free" means the stack crosses no part of the dialog, not only no control.** Gain: one test,
   and no toast on a dialog's edge. Loss: at 820x1180 with three toasts, today's stack covers no control and it
   still moves over the body. A standing toast moves on that arrival, with no press. Pick: this.

3. **Over a dialog the toasts share one cell, the newest in front.** Three toasts in a column cover the Spend button
   at 1440x900. `app/src/CaptureScreen.css` already stacks toasts in one cell on a narrow window. Each toast keeps
   its place: the oldest on the foot, each newer one 8px higher, with a hairline so the edges show. Gain: it fits
   under the Spend button at every size, the toast is unchanged, and a dismissed toast uncovers the next one in
   place. Loss: an older toast cannot be read until the newer ones go, and a receipt's Undo can time out behind a
   newer refusal. Departs from: the column in `app/src/kit.css` `.bn-toasts`. Pick: this.
   Not taken: a narrower column beside the button (no room at 820), and a stack that scrolls (it hides the newest).

4. **A button or a tick box that stands in that place lifts the stack above it** (`.bn-btn`, `.bn-check` in the
   body). No lift happens at the five sizes of the lane brief. It does at 1440x660 and at 820x700. Loss: if such a
   control arrives late, the stack moves once. Pick: this.

5. **The body gets room at its end that lengthens its scroll and never its size.** In the mockup it is an
   absolutely placed spacer, as tall as the distance from the stack's top to the foot. A spacer in the flow moved
   10 boxes, so it must stay out of the flow. The room never shrinks past where the scroll stands. Gain: a toast
   that goes moves nothing. Loss: after a scroll to the end, an empty band stays where the toast was. Pick: this.

6. **Once over a dialog, the stack stays there until the dialog goes.** Gain: the next toast is uncovered under
   the pointer. Loss: it stays over even when the corner would now be free. Pick: this.

## What the builder also needs

- The place over a dialog must win over each screen's own stack rule (`app/src/CaptureScreen.css`,
  `app/src/BoxBrowse.css`, `app/src/Pricing.css`, `app/src/Codes.css`, `app/src/kit/dialog.css`): set `position`,
  `top` and `left` there too.
- Dialog: `.bn-dialog`. Foot: `.runs-composer-foot`, `.inv-dialog-foot`, `.bn-overlay-foot`. A dialog with no foot:
  its bottom edge.
- Place the stack again when the toast list changes, when the dialog or its content changes size, and when the
  window does. Never on a scroll.
- The "started" toast: `app/src/RunsComposer.tsx` `doStart` raises none while the dialog shows the Started stage.
  A start that answers after the dialog closed still raises it. This is an absence, so no state is drawn.
- Not drawn and not measured: a window under 640px (DEBT77), and sheets (`.bn-sheet`), such as Manage box.
