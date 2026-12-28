# Capture setup, informed 1: notes

**Idea.** Today's Capture with one line per fact: a tight column, one line under Capture for what is next or missing, and every stop as one red bar in a kept place above the picture.

**Gives up.** The server's words are one press away. The header loses "next card". Recent shows 4 tiles at 1440 by 900, not 15; "All N" opens the rest.

**At 820.** Title and counts in one row, the stop bar under them, the picture left, the column and last capture right, Recent in one row of 8, Stack and Rig below the fold.

**States** (`#s=`, with `&t=dark` or `&t=light`, `&d=1` opens Details): `off`, `choose`, `ready`, `running`, `stopped`, `narrow`, `no-dispenser`, `ask`, `missed`, `camera-stop`, `section-stop`, `stops` (every stop sentence).

## Changes

`Screen` is `app/src/CaptureScreen.tsx` and `.css`. `Kit` is `app/src/kit/index.tsx` and `app/src/kit.css`.

| Was | Is | Drawn by |
|---|---|---|
| Halts, unsaved and missed-card warnings over the page | One 64px kept place over the picture: one sentence at 22px (18 at 820), one or two presses, the first focused and keyed Enter. Nothing moves when it rises | Screen `capture-halt`, `capture-unsaved`, `capture-stage-warn`, `capture-carried`; Kit `Notice` needs a solid fill |
| "What the server said" | "Details": pushes the picture down; title and counts stay | Kit `Notice` `detail` |
| Press "Set aside" under a missed card; "Keep 2" | "Done"; "Keep Section 2", "Last Section" | Screen |
| Resume drawn disabled while the camera is lost | Drawn once the camera is back | Screen `capture-halt` |
| "no gaps" beside an unsaved card | "1 Not Saved" | Screen `capture-odometer` |
| Box and Section on two lines; setup list; several "next card" figures | One line each; one line under Capture: "Next: Card 38 in Section 4", or what is missing and its key | Screen `Row`, `capture-block`, `capture-stage-foot` |
| Lists open without focus | Focus goes in: arrows, Enter, Escape | Screen pickers |
| Undo back to a card says nothing before the press | Hover or focus marks every card the press removes | Screen `capture-film` |
| Recent rows cut by the lower edge | Whole cards, each with its number; a divider where the section or box changes; "All N" | Screen `capture-film` |
| Camera state said on the stage and in the column | Lamps on the stage: Live, Watching, Paused, Manual; a red ring under a stop | Screen stage |

Unchanged: every key, the picture's size, trash and its dialog, Undo on the newest card, the per-box split for a sitting across boxes, and a removed card moving later numbers in its section down (D58, card number counts cards).

## Owner grants

1. **Owner grant: yes.** "Turn On Camera first" shows under Capture. A ruling hides that reason when the camera is the only thing missing (Screen `quietWhy`).
2. **Owner grant: yes.** Space does nothing while a stop stands. The pause-key ruling makes Space toggle motion; today only a focused stop press is spared (Screen `useScreenKeys`).

## Least sure

1. Dropping "next card" from the counts. The same number stands under Capture.
2. The kept place is empty when nothing is stopped.
3. A camera that is off shows two presses: one on the stage, one in the line under Capture.

## Still weak

- The dispenser press has no key, as today.
- The held, unsaved photo is not in Recent, as today. It stands on the stage.
- "U" is marked twice: beside "Undo Newest" and on the newest card.
- Only Light and Abyssal Bloom are drawn.
