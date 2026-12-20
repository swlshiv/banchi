# D300 — Capture fills the picked section

**The owner's ruling.** Capture fills the section the operator picks. If the operator is in section 1 and captures away, section 1 keeps growing. If the operator selects section 2, the capture fills section 2, like a subbox.

The owner's answers to the plan's three questions:

- S after a picked section goes right after that section. This was the recommended option.
- The pick lasts until the sitting ends.
- When the pick expires, Capture stops until the operator chooses a section, on a press and on a page load. Built: `app/src/CaptureScreen.tsx` `haltIfPickExpired` raises the section halt for a capture and for S alike, and Keep or Use waits for a new press. A gone pick keeps its note.
- Move to box has no default destination. The operator names the destination each time.

`docs/specs/subbox-capture.md` holds the wire contract and the screen's rules.

### The premise that no longer holds

D10 (the inventory model) said the next captured card goes on the end of the stack. That was the only way a card entered a box at capture. D294 (a card's place is an order key apart from its index) already lets a placement go between two cards. This entry lets a capture do the same, into the picked section.

### The rule

**The client names a section by its divider key. The store chooses the key of the card.** So no request carries an index or an order key. `store/master.py:Inventory.section_tail_key` is the one rule. A capture, an S after a section and a Move-to-box all read it.

- The last section takes `next_key`, the rule before this entry. A capture that names no section, or the last section, is the same capture as before. A box that nothing was placed into stays the identity: every key equals its index.
- An empty section takes its divider's own key. D10's empty-last-section rule does the same.
- Otherwise the card takes `int(lo) + 1` while that is below the next divider. `lo` is the highest key of any record in the section.
- Otherwise the card takes `lo + (hi - lo) / 1024`. When that falls below `KEY_EPSILON`, the box is re-spaced once.

**Whole numbers come first because of a planned divider.** `pipeline/join.py:Position` counts the unfilled slots before a divider as whole numbers. On a box with dividers `[1, 51]` and five cards, a capture into section 1 with key 6 keeps section 2 at card 51. With a fractional key, section 2 starts at card 52.

**The step is 1/1024, not a half.** A half, which `Inventory.place` uses, reaches `KEY_EPSILON` after about 20 captures into one gap. Then the whole box is re-spaced, which writes every card key in it. At the feeder's pace that is about once every 12 seconds. A 1/1024 step gives about 7,000 captures before a re-space.

### What this protects, and what protects it now

A wrong key files a card where the hand did not put it, and nothing reports it (D10's named cost). Three things guard it.

1. `harness/tests/t7_box_map.py:check_capture_into_section` holds one named case for each invariant in the spec's section 4, and a fuzz. The fuzz captures, presses S and U, and moves cards into random sections against a physical model of each box. Each mutation in the spec's section 4 turns it red.
2. Every aim carries the box's layout token, a hash of its divider keys. A re-space gives the dividers new keys, and an old key can equal another section's new key. So a token that is not the box's current one is refused with `section_gone` (409), and nothing is written. A key the box does not have is refused the same way.
3. The Capture screen always shows the picked section (Lane B).

### S after a picked section

S with `after` puts one new divider directly behind the last record of that section. No card key changes. The later sections move up one number, and their card numbers stay the same. This is the one number that moves. A section that holds no record refuses with `section_empty`, as S on the last section does. U after such an S names the divider by its key (`DELETE /boxes/<box>/sections?div=`). It removes that divider only, and only while the box's newest layout change is that S. After an editor save, the divider stays.

### Move to box

A move has no default destination. So each Move-to-box route takes `section`, and the card goes to the tail of that section by the same rule. The server refuses a Move to box with no `section` (400 `section_required`), so a caller that forgets the field fails loudly. The Map's drag and a move undo name their own place, so the rule does not reach them. The spec's section 1.5 lists every caller checked.

A move undo used to refuse when any divider stood behind the transplant. A card moved to the tail of a middle section always has the next section's divider behind it, so that undo always refused. The question is when a divider went in. So a move now records the target box's layout on its own arrival line. The undo refuses only a divider behind the card that the recorded layout did not hold. A divider from before the move never refuses. A divider added after it always does.

### What does not change

A remove, a sale, an unsell and a move undo write what they wrote before. A capture undo still deletes the newest index, in any section. The Map's drag still names an exact gap. `Inventory.positions_for_sku` and `Inventory.in_state` sort by the order key now, because a card captured mid-box has a high index and a middle key.
