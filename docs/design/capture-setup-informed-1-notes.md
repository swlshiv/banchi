# Capture setup, informed 1: notes

**Idea.** Today's Capture with one line per fact, and the facts he reads at the box set big: the next card in the column, the saved card under its photo, and every stop as one bar that turns the camera window its color.

**Gives up.** The server's words are one press away. The header loses "next card". Recent shows 4 cards at 1440 by 900, not 15; "All N" opens the rest.

**At 820.** Title and counts in one row, the stop bar under them, the picture left, the column and last capture right, Recent in one row of 8, Stack and Rig below the fold.

**States** (`#s=`, with `&t=dark` or `&t=light`, `&d=1` opens Details): `off`, `choose`, `ready`, `running`, `stopped`, `narrow`, `no-dispenser`, `ask`, `missed`, `camera-stop`, `section-stop`, `stops` (every stop sentence).

## Changes

`Screen` is `app/src/CaptureScreen.tsx` and `.css`. `Kit` is `app/src/kit/index.tsx` and `app/src/kit.css`.

| Was | Is | Drawn by |
|---|---|---|
| Halts, unsaved and missed-card warnings over the page | One 64px kept place above the picture: one sentence (28px with one press, 22px with two, 18px in a window near 1280 or at 820), the first press focused and keyed Enter | Screen `capture-halt`, `capture-unsaved`, `capture-stage-warn`, `capture-carried`; Kit `Notice` needs a solid fill |
| Camera frame looks much the same under a stop | The whole camera window tints red under a stop, amber for a missed card; a 2px green ring while it watches | Screen stage |
| "What the server said" | "Details": pushes the picture down; title and counts stay | Kit `Notice` `detail` |
| "Set aside" under a missed card; "Keep 2" | "Done"; "Keep Section 2", "Last Section" with its `]` | Screen. `]` under a section stop must call `answerSectionStop(null)`; today it only moves the pick |
| Resume drawn disabled while the camera is lost | Drawn once the camera is back | Screen `capture-halt` |
| "no gaps" beside an unsaved card | "1 Not Saved" | Screen `capture-odometer` |
| Box and Section on two lines; setup list; several "next card" figures | One line each; one line under Capture, the card number at 36px: "Next: Card **62** in Section 4", or what is missing and its key | Screen `Row`, `capture-block`, `capture-stage-foot` |
| Last capture's label above its photo | The whole frame, top level with the camera window; label, place and a 48px card number under it | Screen `capture-last` |
| Lists open without focus | Focus goes in: arrows, Enter, Escape | Screen pickers |
| Undo back to a card says nothing before the press | Hover or focus marks every card the press removes | Screen `capture-film` |
| Recent rows cut by the lower edge | Whole cards with numbers; a divider where the section or box changes; "All N" | Screen `capture-film` |
| Camera state said on the stage and in the column | Lamps on the stage: Live, Watching, Paused, Manual | Screen stage |

Unchanged: the whole camera frame on screen (D125), trash and its dialog, Undo on the newest card, the per-box split, and a removed card moving later numbers in its section down (D58).

## Owner grants

1. **Owner grant: yes.** "Turn On Camera first" shows under Capture. A ruling hides that reason when the camera is the only thing missing (Screen `quietWhy`).
2. **Owner grant: yes.** Space does nothing while a stop stands. The pause-key ruling makes Space toggle motion; today only a focused stop press is spared (Screen `useScreenKeys`).

## Least sure

1. The red or amber camera window may tint how a card's color reads while he checks it.
2. The kept place is empty when nothing is stopped.
3. A camera that is off shows two presses: one on the stage, one in the line under Capture.

## Still weak

- The dispenser press has no key, as today.
- The held, unsaved photo is not in Recent, as today. It stands on the stage.
- Recent cards are 75px wide, so a card is known by its art, not its name.
- Only Light and Abyssal Bloom are drawn.
