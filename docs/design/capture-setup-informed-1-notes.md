# Capture setup, informed 1: notes

**Idea.** Today's Capture, one line per fact. A tight column, one line under Capture that says what is next or missing, and every stop as one slim red bar in a kept place beside the title.

**Gives up.** The server's words are one press away. The header loses "next card". A stop is read in the header, not next to the column.

**At 820.** The bar stays in the title row with its presses on a second line. The picture sits left, the column right, the last capture under the column, Recent below.

**States** (`#s=`, with `&t=dark` or `&t=light`): `off`, `choose`, `ready`, `running`, `stopped`, `narrow`. More: `no-dispenser`, `ask`, `missed`, `camera-stop`, `section-stop`, `stops` (every stop sentence).

## Changes

`CaptureScreen` is `app/src/CaptureScreen.tsx` and `app/src/CaptureScreen.css`. The kit is `app/src/kit/index.tsx` and `app/src/kit.css`.

| Was | Is | Drawn by |
|---|---|---|
| Box: small label, name, "next card ?" | One line. The name once; no "Box" label when the name starts with Box | `CaptureScreen` `Row`, `boxSentence`, `boxNextText`; rule from `app/src/PositionLabel.tsx` `boxPart` |
| Section: two lines, empty foot | One line, "Section 4 of 4" | `CaptureScreen` `Row` |
| Section to choose again, nothing running: a "Captures stopped" overlay | The tile asks: Keep 2, Use Last. No stop | `capture-halt`, the Section `Row` |
| Setup list, "next card ?", dealer "Not connected", stage-foot box and next card | One line under Capture: Box, camera, Section, dispenser, else "Next: Card 38 in Section 4" | `capture-block`, `capture-dealer-said`, `capture-stage-foot` |
| Kept two-line note cell under the Section press | Gone. Its words go in that one line or the bar | `capture-section-cell` |
| Press "Section"; "Shooting" label | "New Section"; no label | `CaptureScreen` |
| Review bolt icon; larger uneven gaps | Inbox icon; one gap, one larger gap before Review | `CaptureScreen.css` |
| Halt, unsaved, stage warning and carried notices, over the page | One bar in `Page` `actions`, beside the counts: one sentence, one or two presses, red or amber | `capture-halt`, `capture-unsaved`, `capture-stage-warn`, `capture-carried`; kit `Notice` needs a solid fill |
| "What the server said" | "Details", which pushes the page down. It holds today's long sentence and code | kit `Notice` `detail` |
| "next card" count; "N recent"; "Written" | Gone; gone; "Saved". Recent tiles show the number only. Smallest type 13px | `capture-odometer`, `capture-film`, `capture-last`, kit sizes |
| Camera-off sentence on the stage | The icon and Turn On Camera press. The words go under Capture | `CaptureScreen` stage |

Unchanged: every key, the picture's size, Undo, the per-box split under the counts in a sitting that spans boxes (not drawn).

## Owner grants

1. **Owner grant: yes.** "Camera is off" shows under Capture. Today an owner ruling hides that reason when the camera is the only thing missing (`app/src/CaptureScreen.tsx` `quietWhy`).

## Least sure

1. The bar in the title row, away from the column. It also has a solid fill, where the kit `Notice` uses a tint. With the side menu open the bar is narrower and a sentence can take two lines.
2. Dropping "next card" from the counts. The same number stands under Capture at 18px.
3. A camera that is off shows two presses: one on the stage, one in the line under Capture.

## Still weak

- Toasts still sit over the last capture, as today. The held, unsaved photo is not in Recent, as today.
- Disabled presses are faint in Light. Every Recent tile has a trash press, as today.
