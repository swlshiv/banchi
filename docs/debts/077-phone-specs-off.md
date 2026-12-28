## DEBT77 — every phone-width spec is off

**What.** By the owner's word, no phone case runs. That is all of `app/tests/phone.spec.ts`, the touch-screen block in `app/tests/gallery.spec.ts`, and every case or width in another spec that `setViewport` sizes below 768. The finger-size cases at 640 and 720 in `app/tests/gallery.spec.ts` size their page with `test.use`, and they run. The other cases of that file below 768, the sheet and toast at 720 among them, use `setViewport`, and they do not run. `PHONE_SPECS_ON` in `app/tests/phoneSwitch.ts` is the one switch. No test is deleted.

**Outcome at risk:** a phone layout break goes unseen. CI passes a thumb target under 40px, a sideways scroll at 390, or a sheet that no longer rises from the bottom. Each reaches the owner's phone. No running case presses Mark sold in the card sheet of the phone walk (`app/src/Orders.tsx` `OrderPickPane`).

**Stopgap:** none. The phone views are still drawn by the same CSS. Only the readers are off.

**Cause, unfixed:** the owner does not use the phone view now, and the phone cases cost suite time.

**Closes when:** the owner enables phone again. The fix is one edit, `PHONE_SPECS_ON = true`.

The drawer tap sweep in `app/tests/phone.spec.ts` was fixed from code reading. It is proven only locally with the switch flipped, and has never run or been reproduced on CI.
