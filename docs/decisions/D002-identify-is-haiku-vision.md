# D2 — Identification is Haiku vision, end to end

**Identification is Claude Haiku vision over the Batch API, owned end to end. The owner picks the engine for each run, Haiku or marqo-b.** The default pick is the free read.

The second engine is a stock-photo matcher. It runs an open image-embedding model (Marqo ecommerce-B on onnxruntime). It ranks a card's photo against the stock photos of the cards the run could hold. `docs/specs/identify-engine-pick.md` is the design. It is built in the runs sheet and the identify command.

**Both engines are owned in this repo. Both write the same record.** A run, its collect, its join and its emit are one path for either engine. D180 says a press names the cards it covers. D33 says every pipeline step is reachable from a screen. The pick is one term of the press and one field of the run record.

**The matcher never guesses, and Haiku reads only the cards it does not accept.** The free matcher runs first. Cards under the accuracy threshold get a second look from Haiku, then reach the queue. So Haiku does not read every card.

One press runs the matcher over every selected card. A card is accepted only when its margin is at least 0.04. The floor must hold. The best answer must share no card name with a printing that has no stock image. The pool must be complete. Every other card goes to a Haiku batch in the same press.

Haiku's answer is never saved on its own. It goes to the review queue with the photo, Haiku's answer and the matcher's top pick. The press states the free count, the second-look count and the cost before any spend. It needs the paid confirm (D180).

**This Mac reads the printed set code and collector number, free, before Review asks** (owner, 2026-12-28 00:22 CST, page item 323). `identify/printread.py` reads them off the top card with macOS text recognition, on Riftbound cards only. OCR was rejected as the identifier at about 85-90% accuracy, and it is still not one: the print never names a card alone. Measured: where it read a card and a name agreed, it matched 192 of 192 of the owner's answers. On a run of 262 cards it read 250, all equal to the paid read.

- It may settle a card that would be asked about its two readers, an unsure paid read or a set tie. The printed set and number are one catalog card, and a name agrees: one of the free reader's top three, or the name printed on the card. The join then takes that card as if both readers had named it, and binds it as `print`, so no send holds it for the paid read's name.
- It never settles a number that a promo or bundle set also sells, a number with a signature twin, a card he answered, a card whose claim he corrected after capture, a card against his set hint, or a game other than Riftbound.
- A card about to be stored as another card than it prints goes to Review, with both cards offered and the printed one first. Where the printed name fits the stored card and not the printed number's card, the number was misread, and nothing is asked. A name printed below the number is another card's, and counts for nothing. A sideways card is not read.
- The paid read is bought as before. The print never takes its place.
- The print is kept on the card as `read_print`, so a later join, send and queue refresh say the same. It is never the set hint or `read_set_code` (D333).

**What stays true of Haiku.** Haiku costs about a tenth of a cent a card through the Batch API. That is negligible, so cost is not the reason the matcher exists. The set hint is an optional accelerator that the capture app records. Identification works without it. What it adds is unmeasured. A T1 run with `BANCHI_T1_SET_HINT=1` measures it.

**The free read may also run in the background.** It reads captured cards that have no answer. It writes one identification row and never changes card state. It never spends. A card it cannot accept waits for a press. A paid press over cards it matched asks every time, and the default answer is skip. The design is `docs/specs/identify-engine-pick.md`, section 8.

**Haiku does two things the matcher cannot.** It reads the printed collector number on a card of any game and on any system. It reports a finish, which feeds D3 (variants resolve by a fixed ladder).

**TCGplayer Scan & Identify was evaluated and rejected as a pipeline component.** It is UI-only with no API contract. It inserts a manual browser step into an autonomous flow. It does not guarantee a per-image mapping to position. It couples identification to one platform. No integration code is written, ever.

**It is also not a precondition for anything.** A sub-floor T1 is worked directly. Comparing T1 with Scan & Identify is DEBT63 (T1 never compared with Scan & Identify), an optional reference point. It answers one question: is the task hard, or is our prompt weak?

**Perceptual hashing stays rejected as an engine.** Measured on 500 real photographs, a 256-bit perceptual hash ranks the right card first for 51% of them. The matcher does so for 99%. No hash layer, not even as a cross-check, is added without a decision that argues it.

Evaluate any future third-party integration on five questions. Is it an API or a UI? Does it return the data the core depends on? Does the cost it replaces matter? Does it add a manual step? Does it couple us to one platform?
