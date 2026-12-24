# Session button: Use Chrome's Sign-in

Mockup: `session-button.html` in this folder. Designer kind: informed. It opens from disk, with no server and no network.
It does what `./banchi session` does (`cli/cmd_session.py`), from a press, so the owner never types a command.
It closes the known gap that no screen control reaches the session refresh.

Deep links take `#v=<view>&s=<state>&t=<light|dark>`, plus `r=1` (a fetch in the sheet was just refused) and
`h=<ids>` (hidden options, comma-separated).

- Views: `board` (every state, as Orders draws it), `orders`, `pricing`, `runs` (Review's runs sheet), `sheet` (the
  Add Orders sheet), `palette`.
- Focus ids for the waiting page: `session-button-<state>-<place>` (place is `orders`, `pricing` or `runs`),
  `session-button-match`, `session-row`, `session-profile-<place>` and `session-palette`.
- States: `idle`, `working`, `saved`, `unverified`, `refused`, `profiles`, `unreadable`, `notmac`.
- Options you can hide: `row`, `palette`, `detail`, `remember`, `clipboard`, `maclink`.

Sizes and themes: 1440 and 820, light and dark. `layout.py devices` printed `unknown` for this repo, so the sizes come
from the brief and from CLAUDE.md ("checked at 1440 and 820"). The repo's `tokens.css` (light and dark blocks),
`base.css` and `kit.css` are inlined as is. The shell, the order list and the price list are stand-ins. The PNGs in
this folder are named `<view>-<width>-<theme>.png`, and the extra state shots add the state to the name.

1. **One act, one name: "Use Chrome's Sign-in".** The label says what happens: Banchi takes the sign-in that Chrome
   holds. Each place uses this label: the refusals, the sheet row and the palette entry. "Refresh" is not used,
   because the kit's `refresh` icon means "read again from the server" (`app/src/kit/Icon.tsx` `ICON_MEANINGS`).
   "Session" is not used, because it is the wire's word and not the owner's.
   Gain: the owner learns one name, and the CLI's noun stays off the screen (D196, no mechanism on screen).
   Loss: the label is long (about 170px at small size). Pick: this label.

2. **A new icon: a key.** No icon in the set fits. `refresh` is reload, and `lock` and `unlock` mean price holds.
   The mockup draws a key in the kit's idiom (24 grid, 1.75 stroke, round caps). It needs a new path and a
   meaning line in `app/src/kit/Icon.tsx`. Gain: one icon, one meaning (UX-118). Loss: one more path in the set.
   Pick: the key.

3. **Where the button sits: on each expiry refusal, as the refusal's own press.** The owner asked: "Can the line be
   more of a button". Today the last sentence of the refusal tells the owner to copy a header into the settings file
   by hand. That line becomes the button.
   - Orders (`order_session_expired`). The fetch refusal draws through `SettingsTrouble` (`app/src/kit/settings.tsx`)
     in `PullStage` (`app/src/Orders.tsx`), under the filter bar, on the populated path and on the empty path.
     `SettingsTrouble` takes `children`, "a press that answers the failure". The button goes there, as
     `app/src/Pricing.tsx` puts its `corpus_moved` button in the same slot.
   - Pricing (`tcg_session_expired`). The live read ("read what is live", `readLive` in `app/src/Pricing.tsx`) fetches
     the price export. Its failure draws as the compact `Retry` in the status slot. For an expired sign-in, the title
     names the sign-in, and the new press takes the place of Try again. Try again comes back after a save.
   - Review's runs sheet (`app/src/RunPanel.tsx`), the price export fetch (`fetchExport`). It shows
     `tcg_session_expired` in two notices, and the `runs` view draws both. The fetch refusal (`fetchRefusal`) takes the
     press and every state. The match problem (`matchProblemTitle` in `app/src/RunsStage.tsx`) takes the press before
     its Try again, because Try again fails the same way until a save lands. `fetchRefusal` is hard-coded
     `tone="danger"` today. The mockup draws it in the refusal tone (`failureTone` gives warn for this code).
   - Pricing's send (`RETRYABLE` in `app/src/SendCard.tsx`) also retries on `tcg_session_expired`. Not drawn. The
     same press goes beside its retry.
   - Not on the capture hint field (`hintReason` in `app/src/CaptureScreen.tsx`). Its comment rules that that field
     carries no verb, because the operator is capturing and the field still works typed by hand.
   Gain: the fix sits where the failure is read (`ux-no-dead-end`). Loss: none found. Pick: as drawn.

4. **Before it expires: a row in the Add Orders sheet.** The owner opens that sheet for every fetch from TCGplayer.
   The row is the kit's `SettingsGroup` with one `SettingsOp` ("TCGplayer Sign-in" over "Use Chrome's Sign-in"),
   under the fetch buttons. It acts in place, so it has no chevron. While it runs, its detail reads "reading
   Chrome…", the `SettingsOp` running label. Its answer draws under it, in the same notice states.
   Gain: the owner sees it on the way to every fetch, and can refresh before a fetch fails. Loss: one more group in
   the sheet. Pick: the row. Hide it with "Sheet Row".

5. **A second place before it expires: the command palette.** One entry, "Use Chrome's Sign-in", found by "sign" or
   "TCGplayer". Gain: reachable from every screen, with no new surface. Loss: the owner must know to type it. Its
   answer needs a toast, because the palette closes on the press. Pick: keep it as well, if the builder can add the
   toast. Hide it with "Palette Entry".

6. **The row's detail: "Saved 12 days ago".** Nothing stores when the sign-in was saved: `cmd_session` writes only
   the header into the settings file. The detail needs the server to keep the save time, and a route to report it.
   No expiry countdown is drawn. Chrome's cookie row has an expiry, but nothing keeps it, and TCGplayer can end a
   sign-in early. Gain: the owner sees an old sign-in before it fails. Loss: a new stored fact and a new route.
   Pick: keep it. Owner grant: yes. Hide it with "Saved-When Detail", and the row then shows no detail.

7. **Working.** The press keeps its box while it runs (the kit's busy ring, D313). The notice says what it does:
   "Reading Chrome on the Mac. If the Mac asks about Chrome Safe Storage, enter the Mac's password and choose
   Allow." macOS's dialog names the Keychain item "Chrome Safe Storage", not Banchi, so the copy names what the owner
   will see. It advises Allow, not Always Allow: Always Allow lets any program that runs the same Keychain tool read
   Chrome's key with no question. No Stop control: the wait is macOS's own dialog, and its Deny ends the run.
   Pick: as drawn.

8. **Saved has two outcomes, as the CLI has** (`server/tcg_session.py` `verify`).
   - Accepted: the ok notice, "Saved. TCGplayer accepted the new sign-in.", and the profile it came from.
   - Not confirmed: a host sent a web page, not data (DEBT134, no login-page sample). The info notice says it was
     saved but not confirmed, and to sign in again if the next read is refused.
   Each offers the act that the refusal stopped, under its own name: "Fetch from TCGplayer" on Orders, Try again on
   Pricing. Pick: both outcomes.

9. **Refused: Chrome is signed out too.** A definite dead answer stops the write, as in the CLI. The notice says that
   nothing was saved, and offers "Open TCGplayer" (opens the sign-in page in a new tab) beside the press. Pick: as
   drawn.

10. **Two signed-in profiles.** Banchi never picks one (`choose_profile` in `server/tcg_session.py`). The notice asks
    which profile is the store, and shows one button per profile name. A press runs again with that profile. The
    names are sample names. The store's profile may not be among them, so the notice also keeps the two presses of
    point 11.
    Option: a "Use this profile next time" checkbox. Gain: the owner answers once. Loss: a stored choice that
    the CLI does not keep. Departs from: `cli/cmd_session.py` `_source` (the CLI asks for `--profile` each run).
    Not blocking. Pick: leave it out, because two signed-in profiles is rare. Hide it with "Remember the Profile".

11. **Chrome folder unreadable** (`chrome_db_unreadable`, and `no_chrome` with the same shape). The notice says that
    Banchi could not read Chrome's folder on the Mac and that nothing was saved, and asks the owner to check Chrome.
    The press is offered again.
    Option: "Use a Copied Header", the clipboard fallback. The CLI tries the clipboard on its own when Chrome fails.
    The button does not, because a clipboard on the Mac can hold another account's sign-in.
    Departs from: `cli/cmd_session.py` `_source` (automatic clipboard fallback). Not blocking.
    Pick: show the fallback as a quiet second press, never automatic. Hide it with "Copied-Header Fallback".

12. **Opened from a device that is not the Mac.** The route runs on the Mac whichever device presses, so the Keychain
    dialog would open on a screen nobody looks at. The press is drawn off (`aria-disabled`), and its reason shows on
    hover and on focus: "Works on the Mac only, where Chrome holds the sign-in." The notice says to open Banchi on
    the Mac and press it there.
    Option: "Copy Link for the Mac". Gain: one step toward the Mac. Loss: the copy reaches the Mac only through a
    shared clipboard, which is not certain. Pick: leave it out. Hide it with "Copy Link for the Mac".
    The way the app tells the Mac from another device is not drawn. The server must decide it, for example from the
    request's address. See Input Needed in the report.

13. **The refusal also draws inside the Add Orders sheet.** Today the fetch is pressed in the sheet, but its refusal
    draws on the page behind the sheet's scrim, so the answer is not at the press (`ux-answer-at-press`). With
    `r=1` the sheet shows the refusal under the new row: "Press Use Chrome's Sign-in above." Gain: the owner reads the
    refusal where the press was. Loss: the refusal can show twice while the sheet is open. Pick: draw it in the sheet.

14. **No sign-in value on screen.** No cookie value, no cookie name and no length is drawn. The codes stay behind
    "What the server said" (D269). Pick: as drawn.

15. **The server's sentences change.** The remedies in `server/order_transport.py` and `server/tcg_export.py` still
    say to copy the Cookie header into the settings file by hand. The new titles in the mockup are the app's own
    words for these codes, as `matchProblemTitle` (`app/src/RunsStage.tsx`) does for the match problem. The server
    sentences should name the press, or stay behind the disclosure. Pick: the app's own title, the server sentence
    behind the disclosure.

16. **The spec changes.** `docs/specs/order-pipeline.md` "Refreshing the session" says the command has no screen
    control. Built, that sentence and the gap's record go, and the new route joins the section. Owner grant: yes.
