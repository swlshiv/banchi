import { overlayOpen, useScreenKeys, type OwnLayer } from './overlay'
import { pressUndoToast } from './toast'

/* THE ONE `U` PRIMITIVE (`docs/specs/undo.md` §11.3, UN-10). Five screens each wrote their own
 * copy of this listener — repeat/modifier/editable-target guards, a ref so a key pressed
 * between a write and its effect never closes over stale data, `window`-level so a phone
 * reaches it the same as a keyboard. This is that copy, once. A screen that still binds `U`
 * itself is what `make kit-adoption` fails (UN-10's own check).
 *
 * SAME LETTER, SAME MEANING EVERYWHERE: the newest reversible write on the screen, wherever one
 * stands (`docs/specs/undo.md` §3). Nothing about WHICH write that is lives here — that is the
 * screen's own receipt or session stack, read fresh through `getUndo`. */
export const UNDO_KEY = 'u'
export const UNDO_KEY_LABEL = 'U'

/** Arms `U` for the newest reversible write on this screen.
 *
 *  `getUndo` returns the function to call, or `null` when there is nothing to undo right now. It is
 *  read on every keypress, so the key always sees this render's freshest answer. Where there is
 *  nothing to undo, the key does nothing: no beep, no navigation. A screen key (`useScreenKeys`):
 *  it yields to a repeat, a modifier and typing.
 *
 *  UNDER A LAYER, `U` TAKES BACK ONLY WHAT A TOAST ON SCREEN OFFERS. The screen's newest write is
 *  behind the layer, where the person cannot see it reverse. A toast draws above every layer and
 *  says what its "Undo" takes back, so `U` presses that and never asks `getUndo`. With no such
 *  toast it does nothing. `ownLayer` names a layer that is the screen itself. */
export function useUndoHotkey(getUndo: () => (() => void) | null, ownLayer?: OwnLayer): void {
  useScreenKeys(
    (event) => {
      if (event.key.toLowerCase() !== UNDO_KEY) return
      if (overlayOpen(ownLayer)) {
        /* Two hooks can stand on one screen: the first press is the only one. */
        if (!event.defaultPrevented && pressUndoToast()) event.preventDefault()
        return
      }
      const fire = getUndo()
      if (fire === null) return
      event.preventDefault()
      fire()
    },
    { underLayers: true },
  )
}
