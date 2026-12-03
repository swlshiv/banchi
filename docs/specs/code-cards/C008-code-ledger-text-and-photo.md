# C8 — The code ledger: every code's text beside its photograph, for the dispute that will come

Ratified by the owner. Code cards live in the arbitrary box of code cards, ideally sorted by set. The owner also ruled that
both the code card image and an image-to-text CSV must be saved. If a customer says a code did not work, the
code is checked against its image. The likely cause is an image-to-text error.

**The dispute flow is the spec.** A buyer says a code did not work. The owner checks the code, opens the
photograph it was read from, and re-reads it by eye. The likeliest failure is the image-to-text step. C6
already rules the remedy: replace, not refund. Everything below exists to make that lookup two taps.

**The mechanism rides what the singles track already built.** `pokemon_code` gets a real prompt profile.
Its job is transcription: the printed code, exactly as printed. The extracted code lands on the card
record, the way every identification does. The existing search then finds it with zero new UI. Type the
code, get the card, tap the photo. The ledger file is the fork's export: code text keyed to box/index and
photo path.

**A LEDGER OF UNREDEEMED CODES IS A FILE OF BEARER INSTRUMENTS.** That sentence decides its storage. It
lives under the store beside `inventory.json`. It is gitignored like everything there, and it never enters
a commit. The commit-time opsec rules and the re-enabled PreToolUse guard both fire on a code literal. A file
like this must never cross them. The runtime writing codes into a gitignored file is the sanctioned path. An
agent pasting one into a tracked file is what the guards exist to stop.

**BUILT.** The profile is `pokemon_code_v1`: `{code, name, confidence}`. It carries uncertainty per character.
A `?` marks a character outside the printed alphabet, so the owner's re-read knows which character was doubtful.
The 3-4-3-3 layout is described in words, because a literal example would trip the commit guard on the prompt's
own source. The code lands in the record's `number`. That is free, because this game joins by name. The existing
search then serves as the dispute lookup, with zero new UI. It was demonstrated over real HTTP against a scratch
store. The ledger is two files with two jobs. `inventory/codes.jsonl` is a standing index, upserted by position,
so one line per card stays literally true across re-identifications. `runs/<run>/codes.jsonl` is the run's
deletable export. Both were verified gitignored (`git check-ignore -v`) before a byte was written.
Transcription accuracy is unmeasured. It cannot be measured without paid runs. The dispute flow is the
corrective loop by design.

**Sorted by set is a capture convention, not a schema.** The set hint field already carries it. The
code-card box is its own box, by the same owner ruling (recorded in D24). A pooled card in a located box
knowingly consumes a slot number. The convention is what keeps the located boxes' denominators honest.
