---
id:
title: No TCGplayer login-page sample tells a login page from a maintenance page
---
## DEBT-login-page-sample — No TCGplayer login-page sample tells a login page from a maintenance page

**What.** Neither TCGplayer host's 200 web page can be told apart as a login page or a maintenance page, because the repo holds no real login-page sample.

- **Seen.** The app reads any HTML 200 as a dead session: `server/order_transport.py` `_parse` answers `order_session_expired`, and `server/tcg_export.py` `_check_body` answers `tcg_session_expired` (its `filters` answers `tcg_filters_unreadable`). A maintenance page reads the same way. `banchi session` reads that page as unclear: it prints "not verified live" and writes the cookie. Only a redirect to the logon page or a 401 stops the write.
- **Not fixed because** no sample of either host's login page is on record, so any marker chosen for it would be a guess.
- **The fix.** Keep one real login-page body from each host, and have both hosts' readers and the session command match its marker, so a login page reads as dead and any other page as unclear. The owner's first live run with an expired session is where a sample comes from.
- **Closes when** a login-page sample is stored in the repo's fixtures and a case shows it read as dead while a maintenance page reads as unclear.

**Outcome at risk.** A dead cookie that comes back as a login page is written to `.env` and the owner learns it only on the next fetch.
