---
id: DEBT133
title: The export redirect gap is closed, and its record waits on one test comment
---
## DEBT133 — The export redirect gap is closed, and its record waits on one test comment

**What.** Both export downloads now refuse a redirect to plain http, and this entry stays only because a test comment still cites its number.

- **Fixed in** `server/tcg_export.py` `_follow_once`, which both downloads use, and `pipeline/net.py` `login_may_go`, the one answer to which URL a login may go to.
- **Not deleted because** `make docs-audit` fails a cite of a debt that has no entry, and the comment in `harness/tests/t7/pipeline_fetch.py` `_export_redirect_cases` is a test edit.
- **Closes when** that comment no longer cites DEBT133. Delete the entry then.

**Outcome at risk.** None. The sign-in goes to a redirect only over https, or to this machine in a test.
