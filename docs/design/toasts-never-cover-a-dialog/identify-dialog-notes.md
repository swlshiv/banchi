# Toasts never cover a dialog

Mockup: `identify-dialog.html` in this folder. Designer kind: informed. It opens from disk with no server.
Source read: `app/src/kit/toast.tsx` `Toaster`, `app/src/kit.css` `.bn-toasts`, `app/src/kit/overlay.tsx` `Dialog`
and `OverlayFrame`, `app/src/RunsComposer.tsx` `RunsComposer`, `app/src/CaptureScreen.css`.

Deep links: `#s=<one|two|three|confirm|gone>&w=<1440|820>&t=<light|dark|abyssal-bloom|carnival-midway>&v=<both|new|today>`.
`w` also takes a size such as `820x800`. Under each frame the page reads which controls a toast covers and how many
of the dialog's boxes moved. It reads both from the frame it drew, not from the app. The mockup counts any part of
the dialog, so it stands over the body in more states than the app does.

## Choices

1. **The stack stays one element at the window.** It stands in its corner, or in the window beside the dialog, or
   over the dialog's body right above the foot, 16px inside the dialog's right edge, as wide as `.bn-toasts` is today
   (less in a narrow dialog). Beside, it is at the dialog's right, else at its left, at least 250px wide. The mockup
   does not draw it beside. Gain: the head, the foot and the dialog's size never change, and no toast is rebuilt.
   Loss: over the body it covers words until they are scrolled clear. Pick: this.

2. **The stack takes the place that hides least: its corner, beside the dialog, or over the body. In each it is a
   column, one cell, or one cell with a receipt's Undo apart under it. On a tie the corner and the space beside come
   before the body, and there the column, then apart, then one cell.** The title,
   Close, stage and foot buttons count first, then a receipt's Undo behind a newer toast, then the body's presses (a
   body that scrolls under a corner counts as one at least), then pictures and words. Pick: this.

3. **In one cell the newest toast is in front, and at most the edges of the two oldest show under it, so it fits
   where a column does not, and an older toast cannot be read until the newer ones go. A receipt whose Undo still
   works can stand apart under the cell, because its Undo runs out.** The mockup does not draw it apart.
   Departs from: the column in `app/src/kit.css` `.bn-toasts`. Pick: this.

4. **Over the body, a press that stands in the stack's place lifts the stack above it, and a place that would reach
   above the body's top is out.** Where no height clears every press, only a `.bn-btn` or a `.bn-check` lifts it.
   Pick: this.

5. **The body gets room at its end that lengthens its scroll and never its size.** In the mockup it is an
   absolutely placed spacer, as tall as the distance from the stack's top to the foot. A spacer in the flow moved
   10 boxes, so it must stay out of the flow. The room never shrinks past where the scroll stands. Gain: a toast
   that goes moves nothing. Loss: after a scroll to the end, an empty band stays where the toast was. Pick: this.

6. **The place is chosen anew when a toast arrives, when the dialog on top changes, when the window, the dialog or
   what it holds changes size or ends an animation, and when the dialog gains or loses an element.** A dismissal by
   itself leaves the stack where it is, so the next one is uncovered in the same place. Pick: this.

## What the builder also needs

- The place over a dialog must win over each screen's own stack rule (`app/src/CaptureScreen.css`,
  `app/src/BoxBrowse.css`, `app/src/Pricing.css`, `app/src/Codes.css`, `app/src/kit/dialog.css`): set `position`,
  `top` and `left` there too.
- Dialog: `.bn-dialog`. Foot: `.runs-composer-foot`, `.inv-dialog-foot`, `.bn-overlay-foot`. A dialog with no foot:
  its bottom edge.
- Choose the place at the times choice 6 names. Never on a scroll.
- The "started" toast: `app/src/RunsComposer.tsx` `doStart` raises none while the dialog shows the Started stage.
  A start that answers after the dialog closed still raises it. This is an absence, so no state is drawn.
- Not drawn and not measured: a window under 640px (DEBT77), and sheets (`.bn-sheet`), such as Manage box.
