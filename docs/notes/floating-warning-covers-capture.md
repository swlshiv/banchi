# Loose ends around the dropped-pick warning on Capture

- `applyAnswer` in `app/src/CaptureScreen.tsx` clears the warning without checking which box is on screen. A box switch while a save is out can clear the new box's warning.
- The halt title "Captures stopped — that section is gone." in the same file can read as the section shown near it.
- No check fails when a floating warning covers a control, except on the Section row.
