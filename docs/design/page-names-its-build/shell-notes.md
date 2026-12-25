# A newer Banchi, and a plain restart

Mockup: `shell.html` in this folder. Designer kind: informed. It opens from disk with no server.

Deep links take `#s=<ready|unsaved|asked|restart>&t=<light|dark|abyssal-bloom|carnival-midway>&w=<1440|820>`.
The window is 1440 by 900 or 820 by 1180 (heights assumed). Examples:

- `shell.html#s=ready&t=light&w=1440`
- `shell.html#s=unsaved&t=abyssal-bloom&w=820`
- `shell.html#s=asked&t=dark&w=1440`
- `shell.html#s=restart&t=carnival-midway&w=820`

Sample. The screens behind each state are stand-ins. The sidebar, toast, notice and button classes and the style
sheets are the app's own.

1. **The offer is one toast of the kit.** `app/src/kit/toast.tsx` `toast`: kind `status`, icon `refresh`,
   `ttlMs: 0` and `keep: true`. So it has no timer, the limit of five never takes it, and only Reload or the close
   button ends it.
   Gain: one toast stack already holds its place under D313 (nothing moves unless the person moved it). A newer
   toast stacks above it, and a closed one keeps its box until the others go. Its place on Capture comes from
   Capture's own placement rules (`app/src/CaptureScreen.css`, `.bn-toasts`).
   Loss: a toast that stands lies over whatever is at its corner. On Capture under 1280 it covers the sitting's
   counts until it is closed or pressed. Elsewhere it covers the bottom right of the page until a scroll or the
   close button: the page and a dialog's body scroll their ends clear of it (`app/src/kit/toast.tsx`
   `standClear`). The design review of the built screen must check that it covers no control.
   Refused: the offline banner (its red says a fault) and a sidebar row (an icon alone at 820).
   Pick: the toast.

2. **The words.** Title "A newer Banchi is ready". Line "This page still runs the old one." Press "Reload".
   Gain: each sentence is true when the two build names differ. None says what changed, which the page cannot know.
   Loss: after a rollback the server's build is older code, though it was built later.
   Pick: these words.

3. **The unsaved state is a second line in the same box.** `ToastLine` lays both lines in one cell: "This page
   still runs the old one." and, with a warning icon, "Not saved yet. Reload asks first." Each line is one line long
   at both widths and carries the same Reload as a `ToastPress`.
   The second line shows only for a thing that waits on him: a held photo, or a typed value that is not saved. A save
   that is on its way does not change the line, so it never blinks while cards are dealt. The press still asks for
   such a save (item 4). The line returns to the first one when nothing waits.
   Gain: the box and the press keep their place in both states. He reads the risk before he presses.
   Loss: the line names no one thing.
   One new CSS rule: on Capture under 1280 the line is a row, so Reload takes `margin-inline-start: auto`. Without it
   the press moves sideways with the length of the words.
   Departure inside the kit: Reload is not the toast's `action` slot, because a press there dismisses the toast
   (`pressToastAction`). The offer must still stand after he cancels.
   Pick: the second line.

4. **Reload warns, as leaving does today. It does not go dead.** The press reloads. While something is not saved,
   the page holds unload, and the press asks first (`app/src/useLeaveWarning.ts` `reloadAfterAsking`). It asks by
   itself because Safari on iPhone and iPad shows no question of its own. Today the app holds unload for unsaved
   prices and a pasted order (`app/src/useLeaveWarning.ts` `useLeaveWarning`), for a move between boxes
   (`holdUnload`) and for the Orders walk's line of writes (`app/src/OrdersWalkPane.tsx`).
   The builder must hold unload for these too:
   - a write that is out (`app/src/server.ts` `writeMark` answers null);
   - a write that waits in a line (`app/src/writeLine.ts` `writesInLine`);
   - a photo held or still saving on Capture (`app/src/CaptureScreen.tsx` `heldSaves`, `savesOut`). Today no hold
     covers it, and a browser reload loses the photo with no question;
   - a note typed on Capture and not saved (`noteDraft`).
   Use `holdUnload` for them, so a move to another screen asks nothing new.
   Gain: one behavior for every way out of the page, the browser's own reload included.
   Loss: he can still accept the question and lose it.
   Refused: a Reload that does nothing until all is saved. A typed value never saves by itself, so the press would
   be dead.
   Pick: warn.

5. **Once for one build.** A closed offer does not return for that build name. A later build offers again. A new
   build that lands while the offer stands adds nothing, because Reload takes the newest one. A server that names
   no build (the demo, the dev server, an old server) shows nothing.

6. **The restart toast says "Server restarted" and nothing more.** Same icon, same five seconds.
   Gain: no claim about the code the tab runs.
   Loss: the toast is one line shorter and no longer reassures. If a newer build follows, the offer says so.
   Pick: the title alone.

7. **Not drawn.** Widths under 640, which the brief does not ask for. The Fulfiller's screen has no shell and no
   toast stack (`app/src/App.tsx`, the branch without chrome), so it gets no offer in this lane.
