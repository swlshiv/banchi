---
id:
title: The live export follows a same-host redirect to plain http with the cookie
---
## DEBT-export-redirect-plain-http — The live export follows a same-host redirect to plain http with the cookie

**What.** `server/tcg_export.py` `fetch_live` follows one redirect and compares only the host (`netloc`) of the new URL with the old one, so a redirect from https to `http://` on the same host is followed and sends the session cookie in plain text.

- **Seen.** In `fetch_live`, `same_host` is `urlparse(following).netloc == urlparse(url).netloc`, and the scheme check accepts `https` and `http`. `endpoint()` refuses a plain-http override that is not loopback, but a redirect from the real host is not held to it. Found in review of the `banchi session` branch; the code is older than that branch and is not in its diff. A search of the decisions, debts and notes (`bin/item-search`) found no record of this gap.
- **Not fixed because** it is outside the session command's lane and was not in its diff.
- **The fix.** Follow a redirect with the cookie only when the new URL is https, or loopback in a test, as `endpoint()` does; send none otherwise.
- **Closes when** a test shows a same-host `http://` redirect is refused or sent without the cookie.

**Outcome at risk.** The owner's TCGplayer session could cross the network unencrypted if the host ever redirects the live export to http.
