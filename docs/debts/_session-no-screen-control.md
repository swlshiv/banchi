---
id:
title: No screen control reaches the session refresh
---
## DEBT-session-no-screen-control — No screen control reaches the session refresh

**What.** `./banchi session` refreshes the TCGplayer session cookie in `.env`, and no screen has a control that runs it.

- **Seen.** The owner asked for one command to run after signing in to TCGplayer in Chrome. The command is built (`cli/cmd_session.py`). When a session expires, the screens show the refusal `tcg_session_expired` or `order_session_expired`, and its remedy still says to copy the Cookie header by hand.
- **Not fixed because** the owner asked for a command, and a screen button was named out of scope.
- **The fix.** A control on the screen that shows the refusal, calling a route that runs the same read from Chrome, and a refusal remedy that names the command.
- **Closes when** a screen that shows `tcg_session_expired` or `order_session_expired` carries a control that refreshes the session, or the owner rules the command alone is enough.

**Outcome at risk.** An expired session sends the owner to a screen whose remedy says to copy a header by hand, and the command that does it for them is never found.
