---
id: DEBT135
title: The sign-in press has had no live run
---
## DEBT135 — The sign-in press has had no live run

**What.** Nobody has pressed Use Chrome's Sign-in against the real Chrome, Keychain and TCGplayer hosts.

- **Seen.** The press is built (`server/session_routes.py`) and proved against synthetic fixtures (`scripts/session-cookie-selftest.py`). The capture server runs under a launchd job, and whether that process may read Chrome's folder and ask the Keychain is unknown. A browser on the Mac that opens the app by its network name is refused (`server/session_routes.py` `on_mac`).
- **Not fixed because** only the owner's Mac holds the sign-in, and no session reads it.
- **The fix.** The owner presses it once on the Mac. A refusal by the Keychain or by Chrome's folder is then a defect to fix.
- **Closes when** one press on the Mac saves a sign-in, and the next fetch is accepted.

**Outcome at risk.** An expired session sends the owner to a press that cannot read Chrome from the running server.
