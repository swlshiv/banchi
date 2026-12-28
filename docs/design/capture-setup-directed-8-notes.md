# Capture, directed 8

Designer kind: directed. Direction: finish the page that stands, keep its idea.

**Idea.** One line of work: Next, the camera, Saved. Both ends stand on the bare page in the same rows, so two very large card numbers share one line, one on each side of the picture. A stop colors the camera's frame, the one bar, and the number of the card that is missing.

**Gives up.** The camera is a middle column, not a full stage. "All" and the larger photo each take the right column while open.

**At 820.** The column stays beside the camera; below them the saved card stands beside the counts and Recent. Under 1200 wide this fold applies.

**Heights.** Drawn at 900. At 800 high nothing is cut at 1280 or 1440 wide; a shorter window scrolls.

## Least sure

1. **Details sits in the camera's head**, not in the bar. Gain: the bar keeps one height and its whole instruction, and nothing moves or is covered. Loss: the press stands below the bar it explains; it wears the stop's color.
2. **The Capture press stands under the picture**, with Tuning beside it, not in the set-up column. Gain: the column fits a short window. Loss: it is farther from Box and Section. Departs from: the column's Capture.
3. **With no box and nothing captured, the right column is empty.** Gain: no dead rows or frames. Loss: a bare third until a Box is chosen.

## Choices

Each keeps today's behaviour (`app/src/CaptureScreen.tsx`) unless it says "Departs from".

1. **Heads** are words, not tracked capitals. "Saved" replaces the head and its tag. The card's claims are plain text, not tags. Departs from: `app/src/kit.css` `.bn-label`. Owner grant: yes
2. **One solid press.** Under a stop only the bar's press is solid; else Start Dispenser, or Capture in Manual. Chosen segments are a tint. Departs from: `app/src/kit.css` `.bn-seg-item` in Abyssal Bloom. Owner grant: yes
3. **Pause is Manual**, as today (`switchTrigger`): the Trigger row reads Manual, and Capture is lit with its C key.
4. **Held photo:** Box, Section, New Section, Clear, Undo, trash and Recent are drawn off, and a press says "Retry Saving First" on itself. Departs from: today's line by the undo note.
5. **What was saved** names its section, and its box, when the next card goes elsewhere.
6. **Gaps** counts a card not taken as well as one not saved, in the stop's color. **A section answer does not take the card**: the bar asks for it with one press. Under a section stop the Card row shows its number.
7. **Before the first capture** the right column shows the card at the front of the section, the box and section totals, and the cards behind it, none of them pressable. A new section shows its divider card. Departs from: an empty Last Capture. Owner grant: yes
8. **After the first capture** Captured, Matched and Gaps always stand (Matched reads a dash with the switch off). Departs from: rows that hide.
9. **One fact once:** an off camera is a glyph; a dispenser stop's press lives in the bar only, and New Section takes the row; no Manual lamp beside the Trigger row; phase and fires are in Tuning. Departs from: "Camera is off", the dead press, the foot's words.
10. **All** shows every card at least as large as before, fills the column, scrolls under a bar that is always drawn, and keeps Undo in its head.
11. **An open claim** takes the other rows of its panel; a long Rarity list takes Stack and Rig. With no box, the Card row closes up.
12. **Keys and names:** `]` also answers Last Section; `[` does nothing while a section is asked (departs from `stepSection`). "New Section" for "Section". The carried-over warning gets "Done". Held photo words read "Photo kept. Nothing after it was sent."
