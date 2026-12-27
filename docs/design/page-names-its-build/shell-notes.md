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

1. **The offer is one toast of the kit, and it lives as long as a receipt.** `app/src/kit/toast.tsx` `toast`: kind
   `status`, icon `refresh`, `ttlMs: 20000` and no `keep`. It comes once for a build, on the next screen that he
   opens (`app/src/newerBuild.tsx` `useNewerBuildOffer`), never at the first load. Capture and `#/runs` take none,
   and no screen does under an open layer: it waits for the next screen.
   Gain: one toast stack already holds its place under D313 (nothing moves unless the person moved it), and the
   offer lies over nothing for longer than a receipt does.
   An offer posted on the screen before goes on arrival at Capture, its build counts as not offered yet, and the next
   screen offers it.
   Loss: he can miss it. Only an offer that Capture took down comes back for that build.
   Refused: the offline banner (its red says a fault) and a sidebar row (an icon alone at 820).
   Pick: the toast.

2. **The words.** Title "A newer Banchi is ready". Line "This page still runs the old one." Press "Reload".
   Gain: each sentence is true when the two build names differ. None says what changed, which the page cannot know.
   Loss: after a rollback the server's build is older code, though it was built later.
   Pick: these words.

3. **The unsaved state is a second line in the same box.** `ToastLine` lays both lines in one cell: "This page
   still runs the old one." and, with a warning icon, "Not saved yet. Reload asks first." Each line is one line long
   at both widths, and both share one Reload, a `ToastPress`.
   The second line shows while something counts as unsaved (`app/src/useLeaveWarning.ts` `useUnsavedWork`): a held
   photo, a typed value that is not saved, a draft of box moves, a read shipping export, and what `useLeaveWarning`
   guards, which takes in a photo, a new section and a price save that are still on their way. So the line of an offer
   that is up can change while he works. The line returns to the first one when nothing counts as unsaved. A write that
   only holds the page (`holdUnload`) does not change the line. A press on a button of a message leaves the focus in a
   typed field, so Reload leaves the field first.
   Gain: the box and the press keep their place in both states. He reads the risk before he presses.
   Loss: the line names no one thing.
   Departure inside the kit: Reload is not the toast's `action` slot, because a press there dismisses the toast
   (`pressToastAction`). After he cancels, the offer stays for what is left of its time.
   Pick: the second line.

4. **Reload warns, as leaving does today. It does not go dead.** The press reloads. While something holds the
   page, the press asks first (`app/src/useLeaveWarning.ts` `reloadAfterAsking`). It asks by itself because Safari
   on iPhone and iPad shows no question of its own. Each of these holds the page:
   - what `app/src/useLeaveWarning.ts` `useLeaveWarning` guards: unsaved prices and a price save, a pasted order,
     and on Capture a held photo and a photo or a new section that is still saving;
   - a typed value that is not saved, a draft of box moves, and on Capture a typed note (`useHoldUnsavedWork`);
   - a read shipping export that the server still holds and that has an order (`app/src/OrdersHubStore.ts` `setHub`);
   - a write that is out (`app/src/server.ts` `request`);
   - a write that waits in a line (`app/src/writeLine.ts` `queueWrite`);
   - the Undo of a move between boxes, while it is out (`app/src/Inventory.tsx`, `holdUnload`).
   Only `useLeaveWarning` also asks on a move to another screen. A yes to the press's question covers that reload
   alone. If he stops the reload by hand, the next reload or tab close asks again.
   Gain: the offer's Reload and the browser's own reload behave alike.
   Loss: he can still accept the question and lose it.
   Refused: a Reload that does nothing until all is saved. A typed value never saves by itself, so the press would
   be dead.
   Pick: warn.

5. **Once for one build.** A build whose offer was posted is not offered again, pressed, closed or run out. An
   offer that arrival at Capture took down counts as not posted. A later
   build that is named before the offer is posted takes its place. One named while an offer is up adds nothing to
   it, because Reload takes the newest one: it is offered on a screen opened after. A server that names no build (the
   demo, the dev server, an old server) shows nothing.

6. **The restart toast says "Server restarted" and nothing more.** Same icon, same five seconds.
   Gain: no claim about the code the tab runs.
   Loss: the toast is one line shorter and no longer reassures. If a newer build follows, the offer says so.
   Pick: the title alone.

7. **Not drawn.** Widths under 640, which the brief does not ask for. The Fulfiller's screen has no shell and no
   toast stack (`app/src/App.tsx`, the branch without chrome), so it gets no offer in this lane.
