"""The transport both TCGplayer hosts share: one session cookie, one agent, one way to read a status.

`server/tcg_export.py` (the seller portal's CSV) and `server/order_transport.py` (the order API) each
make outbound calls with the same session. The cookie read, the agent, the no-redirect opener, the
socket handling and the status ladder were written twice (DEBT86). They live here once. Each host
keeps what is its own and passes it in: its refusal class and codes, its message text, its stderr
label, its timeout and size cap, and the shape of its own `_check_status` input.

THE OPENER AND ITS RETRIES ARE `pipeline/net.py`'s (D319, every network call retries through one method);
`send` is this module's one door to it.

THE MESSAGE NEVER CARRIES THE COOKIE. Nothing here builds a string from the credential or from a
response body.
"""

from __future__ import annotations

import sys
import urllib.error
import urllib.request
from typing import Callable, Optional, Tuple

import envfile
from pipeline import net

# Read through `envfile.get_live`, never `get`: the session expires, the refusal tells the operator
# to replace the value, and `get` caches per process and could not pick the new one up.
COOKIE_ENV = "TCGPLAYER_STORE_COOKIE"
# What the command adds where it prints a refusal about the session (`cli/cmd_session.py` `with_session_hint`).
# Screens show the refusal itself, so it names no terminal, no `.env` and no network tab.
SESSION_HINT = " Or sign in with Chrome and run ./banchi session in the app's folder."
AGENT_ENV = "BANCHI_TCG_USER_AGENT"
DEFAULT_AGENT = "banchi/1 (+local; python-urllib)"

# What an expired session looks like on either host: a redirect to the portal's logon page.
LOGON_MARKER = "account/logon"
REDIRECTS = (301, 302, 303, 307, 308)


def agent() -> str:
    """The User-Agent: the operator's knob, else the honest default."""
    return (envfile.get_live(AGENT_ENV) or "").strip() or DEFAULT_AGENT


def read_cookie(label: str) -> Tuple[Optional[str], Optional[str]]:
    """The `Cookie:` header value and the problem with it: `(value, None)`, or `(None, "missing")`
    or `(None, "malformed")`. The host raises its own refusal for a problem, with its own code and
    its own words.

    THE WHOLE HEADER VALUE, NOT ONE TICKET. It is not established that `TCGAuthTicket_Production`
    is the only cookie either host requires, so the operator copies the whole header.
    """
    value = envfile.get_live(COOKIE_ENV)
    if not value:
        print(f"{label}: set {COOKIE_ENV} in the settings file", file=sys.stderr, flush=True)
        return None, "missing"
    if "=" not in value:
        print(f"{label}: {COOKIE_ENV} holds no name=value pair", file=sys.stderr, flush=True)
        return None, "malformed"
    return value, None


def send(
    request: urllib.request.Request,
    *,
    timeout: float,
    max_bytes: int,
    unreachable: Callable[[Exception], Exception],
    dropped: Callable[[], Exception],
    idempotent: bool = True,
    budget: float = net.REQUEST_TIMEOUT_SECONDS,
) -> Tuple[int, dict, bytes]:
    """One request through the one retry home (`pipeline/net.py`, D319). Returns (status, headers,
    body) for any HTTP answer and raises only for a dead socket.

    A 3xx IS HANDED BACK, NEVER FOLLOWED (`follow_redirects=False`), with its Location. An expired
    session answers a redirect to the logon page, and following it would return a 200 full of HTML
    and send the Cookie to wherever the redirect points.

    A READ RETRIES (rule C). A WRITE PASSES `idempotent=False`: only a connect failure before send is
    retried (a refused connect, a failed name lookup, an unreachable network). `unreachable(caught)` builds the
    host's refusal for a connection that never opened, and `dropped()` for any other failure of the
    socket, a `net.Dropped` write first: it may have been sent.
    """
    try:
        return net.open(
            request.full_url,
            method=request.get_method(),
            data=request.data,
            headers=dict(request.header_items()),
            timeout=timeout,
            idempotent=idempotent,
            follow_redirects=False,
            max_bytes=max_bytes,
            budget=budget,
        )
    except net.Dropped:
        # A write that may have been sent (a broken pipe on the body, a TLS failure after the connect)
        # is never "could not reach": urllib wraps it in the same `URLError` as a refused connect.
        raise dropped() from None
    except net.NetError as caught:
        cause = caught.__cause__
        if isinstance(cause, urllib.error.URLError):
            raise unreachable(cause) from None
        raise dropped() from None


def classify(status: int, headers: dict) -> str:
    """The one status ladder, as a name: ok, logon, redirect, unauthorized, forbidden, not_found,
    bad_route, rate_limited, unavailable or unexpected. Each host turns a name into its own refusal."""
    if status in REDIRECTS:
        return "logon" if LOGON_MARKER in str(headers.get("Location") or "").lower() else "redirect"
    if status >= 500:
        return "unavailable"
    return {200: "ok", 401: "unauthorized", 403: "forbidden", 404: "not_found",
            405: "bad_route", 429: "rate_limited"}.get(status, "unexpected")

