"""The outbound call to the seller admin host, and the only place allowed to make it.

IT SAID "THE ONE OUTBOUND CALL THIS SERVER MAKES" UNTIL 2026-08-30, AND IT IS NOW ONE OF
TWO. `server/order_transport.py` is the other (D69), against a different host. The
guarantee that actually mattered was never the count — it is that an outbound call lives
in its OWN MODULE, names ONE host, reads its credential AT CALL TIME, and never lets that
credential into a return value. That holds for both files, and it is restated below in
that form rather than being deleted along with the number that went stale.

`server/capture_server.py` said for months that this process "holds no API key and makes no
outbound call". D33 broke half of that already — a route there can START A CHILD that spends
money — and rewrote the sentence rather than leaning on its letter. This file breaks the
other half literally: it reads a secret out of `.env`, and it opens a socket to a host on the
internet. Pretending otherwise by qualifying the promise to "no socket TO ANTHROPIC" is
exactly the technicality-narrowing D16 exists to catch, so the promise is replaced instead.

WHAT REPLACES IT, since a guarantee deleted and not replaced is a regression:

  - **One host, two methods, three routes**, each one a constant in this file:

        POST /admin/pricing/downloadexportcsv      the catalogue export, scoped (D65)
        GET  /Admin/Pricing/DownloadMyExportCSV    the live inventory, unscoped (D104)
        GET  /admin/pricing/getjsonfilters         one category's filter vocabulary

    All three are `store.tcgplayer.com`, and nothing else is reachable from here. The
    URLs are constants — `DEFAULT_URL`, `LIVE_URL`, `FILTERS_URL` — rather than anything
    a request can name, with one override that refuses to carry the cookie anywhere but
    https or loopback, and which the other two follow by SWAPPING THE LAST SEGMENT rather
    than taking it verbatim, so a test that redirects the download cannot leave a second
    request pointed at TCGplayer with the operator's session attached. One redirect hop is
    followed, deliberately, and the cookie is not re-sent across a host change: a redirect
    is a destination somebody else chose.

    IT SAID "ONE HOST, ONE METHOD, ONE ROUTE" UNTIL 2026-09-06, AND IT WAS TRUE FOR ABOUT
    A DAY. It was written on 2026-08-30 over a single GET, and D65 landed the same day —
    the download became a POST against a different route, and the filter vocabulary
    became a second real call rather than the probe it appears as in the measurement
    table below. D104 then added the live download on 2026-09-06. Three route changes,
    two methods, and the promise above them did not move once. **That is not ordinary doc
    drift on this file**: this is the module that reads a bearer credential, these four
    bullets are the REPLACEMENT for a guarantee deleted rather than qualified, and a
    replacement nobody maintains is the qualification arriving late. `make docs-audit`'s
    `transport promise` row reads this block against the constants and the request
    construction now, in both directions, so the next route cannot land quietly either.
  - **It cannot cause a charge.** All three routes READ: two of them download the
    operator's own Pricing tab and the third reads a filter list. Nothing here writes
    anything at TCGplayer — no listing, no price, no quantity — and the POST is a POST
    because that is the verb the portal's own Export Filtered CSV button sends, not
    because anything is being submitted. `POST /pipeline/identify` is still the only route
    in this server that can put a number on an invoice, and these are beside `join` — free
    and re-runnable.
  - **The secret never leaves this module.** It is read at call time, it is put in one
    header, and it is in no return value, no refusal message, no log line and no run
    directory. `CLAUDE.md`'s opsec rule for code cards is the same rule: a bearer instrument
    does not go in a file anyone else reads.
  - **Every anticipated failure has its own code** — thirteen of them, all `tcg_*` —
    because `docs/specs/capture-server.md` requires one and because the three that matter
    here — an expired session, a WAF block and a login page served as a 200 — are
    indistinguishable to a caller that only sees "the fetch failed". **The login page and
    the redirect share `tcg_session_expired` on purpose**, because they are one failure
    found two ways; what does NOT share it is `tcg_request_rejected`, and that separation
    was a defect before it was a code — see `_check_body`, where reading every HTML body
    as a login page reported this module's own malformed request as the operator's
    credential going stale.

WHY THIS EXISTS. `runs -> join` is otherwise autonomous: `identify` spawns detached (D33),
`join`, `emit` and `reconcile` are free and re-runnable, and the queues, the pricing table
and the import files are all reachable from a screen. The one step nobody could automate was
the operator going to TCGplayer, pressing Export Filtered CSV, waiting for the download and
uploading the file back. That is the manual step this removes, and D65 is the decision entry
— including the part it does NOT remove, which is that one fetch answers for one game.

STDLIB ONLY, like the rest of the server. `urllib.request` and not `requests`:
`requirements.txt` names that absence on purpose, and one more fetch is not a reason to
spend the dependency it was refused for.

THE AUTHENTICATION IS A COOKIE SESSION, WHICH WAS MEASURED RATHER THAN ASSUMED. Every seller
admin route answers `302 -> /admin/account/logon` unauthenticated:

    GET  /Admin/Pricing/DownloadMyExportCSV   302 -> /admin/account/logon?ReturnUrl=...
    GET  /admin/pricing/getjsonfilters        302 -> /admin/account/logon?ReturnUrl=...
    POST /admin/pricing/productsearch         302 -> /admin/account/logon?ReturnUrl=...

so a plain client carrying the portal's session cookies satisfies it. This is NOT the
order-management API, which lives on another host and answers `www-authenticate: Bearer` —
the two were conflated once while this was being scoped, and reached the wrong conclusion.

THAT LAST CLAUSE WAS MEASURED FALSE ON 2026-08-30 AND IS CORRECTED HERE RATHER THAN
DELETED (D69). `order-management-api.tcgplayer.com` answers NO `www-authenticate` header on
any path probed; it is a COOKIE SESSION authenticated by the same `TCGAuthTicket_Production`
cookie `_session()` below reads, because that cookie is scoped to `.tcgplayer.com` and both
hosts sit under it. The portal's own XHR sets no `Authorization` header either. The
sentence stands because the CONFLATION it warns about was real and the two hosts genuinely
are different — what was wrong was the scheme it attributed to the second one.

WHAT GENUINELY DOES NOT TRANSFER BETWEEN THE TWO HOSTS IS THE BODY CONVENTION, NOT THE
AUTH. This host needs Knockout's `postJson` form — `model=<json>`, form-urlencoded, which
is D65's shape — and the order host takes a plain JSON document. A client carrying this
file's request shape over there fails, and it fails in a way that reads like an auth
problem. That is the trap this paragraph exists to keep somebody out of.
"""

from __future__ import annotations

import json
import sys
import urllib.error
import urllib.request
from pathlib import Path
from dataclasses import dataclass
from typing import Any, Dict, Optional, Tuple
from urllib.parse import urlencode, urljoin, urlparse

REPO_ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(REPO_ROOT))

import envfile  # noqa: E402
from pipeline import setnames  # noqa: E402
from server import portal_http  # noqa: E402

# The seller portal's own download. A constant rather than something a request can name: a
# route that fetched any URL a client sent, carrying the operator's session cookie, would be
# a credential-forwarding primitive guarded by an origin header.
DEFAULT_URL = "https://store.tcgplayer.com/admin/pricing/downloadexportcsv"

# THE OPERATOR'S ENTIRE LIVE INVENTORY, WHICH IS A DIFFERENT ENDPOINT AND A DIFFERENT METHOD.
# Captured off the portal's own `Export From Live` button, whose tooltip reads "Export your
# entire Live inventory": a GET, two query parameters, and no scope of any kind.
#
# D65 FOUND THIS ENDPOINT AND CORRECTLY REJECTED IT — FOR THE OTHER PATH. Its comment records
# that `DownloadMyExportCSV` "ignores every parameter: eight different spellings returned
# byte-identical output". That is fatal to a JOIN, which must ask for a named scope and check
# what arrived (D65's whole argument). It is exactly right for a live inventory, which HAS no
# scope: unscoped is the answer, not the bug.
LIVE_URL = "https://store.tcgplayer.com/Admin/Pricing/DownloadMyExportCSV"

# The filter vocabulary for one category: its sets, rarities, printings and conditions with
# the ids the export scopes on. A GET, and the only other call this module makes.
FILTERS_URL = "https://store.tcgplayer.com/admin/pricing/getjsonfilters"

# The cookie is a BEARER INSTRUMENT and lives in `.env` and nowhere else — gitignored, and
# denied to an agent by `.claude/settings.json`.
#
# READ THROUGH `envfile.get_live` AND NOT `envfile.get`, WHICH IS NOT A DETAIL: this session
# EXPIRES, and `tcg_session_expired` tells the operator to sign in again and replace the value
# in `.env`. `get` caches per process and, worse, cannot replace a value it already lifted out
# of the file — so under D138's supervisor, which runs for days and does not watch `.env`, that
# printed remedy would not have worked and the refusal would have repeated forever over a
# cookie the operator had already fixed. A bare name rather than a
# `BANCHI_` one, which is this repo's existing split: knobs are prefixed, secrets are not
# (`ANTHROPIC_API_KEY`, `POKEMONTCG_API_KEY`).
COOKIE_ENV = portal_http.COOKIE_ENV

# Two knobs, and each exists because a named refusal points at it. The URL is how T7 aims
# this at a local socket instead of at TCGplayer; the agent is the first thing to try when
# the WAF refuses.
URL_ENV = "BANCHI_TCG_EXPORT_URL"
AGENT_ENV = portal_http.AGENT_ENV

# AN HONEST AGENT RATHER THAN A DISGUISED ONE, and the measurement is why it can be. AWS WAF
# sits on `store.tcgplayer.com` and blocks by request signature, so a block was a plausible
# outcome this build had to survive — but the stdlib default `Python-urllib/3.x` reaches the
# endpoint unblocked (302 to logon, identical to a browser UA), measured 2026-08-30 while
# unauthenticated. So there is no evidence that a disguise is needed, and this is the
# operator's own tooling against the operator's own account. If an AUTHENTICATED request is
# scored differently, `tcg_blocked` names `AGENT_ENV` as the remedy.
DEFAULT_AGENT = portal_http.DEFAULT_AGENT

# Generous, because the portal builds the CSV before it sends it and a large catalog is not a
# failure — bounded, because a request that never answers is worse than one that refuses.
# `server/pipeline_routes.py` makes the same trade one constant over for a free step.
TIMEOUT_S = 120

# The widest export this project has ever read is ~1.5 MB (riftbound, 10,078 rows). Thirty-two
# megabytes is far past anything real and is a backstop against a body that never ends, not a
# judgement about how large an export may be.
MAX_BYTES = 32 * 1024 * 1024


# ------------------------------------------------- THE FIELDS THAT ARE NOT A PER-REQUEST CHOICE
#
# THREE STANDING INSTRUCTIONS, HOISTED OUT OF THE REQUEST BODY SO THEY CAN BE GUARDED (D76).
# They used to be three literals among fourteen in `Scope.model` with a comment beside each,
# which is exactly the shape a value gets changed in without anybody noticing: the body is
# copied from the portal's own submit, so the next person to re-capture it will paste over all
# fourteen and the three that are DECISIONS will go with the eleven that are not.
#
# `ExcludeListos` — EXCLUDE LISTINGS WITH PHOTOS. TRUE, and it is the owner's standing
# instruction (2026-08-31). It shipped `False` because D65 captured the body off the owner's
# browser and took whatever that checkbox happened to be set to; nothing recorded it as a
# choice. WHAT IT CHANGES IN THE FILE IS NOT MEASURED — see D76, which records that as an open
# measurement rather than reasoning past it. Do not flip this back on a reading of the field
# name; it is the owner's instruction and it goes back to the owner.
#
# AND NOTHING DOWNSTREAM CAN EVER CHECK IT, WHICH IS WHY THE GUARD IS HERE. D65 measured
# `Photo URL` empty in all eleven exports, filtered and unfiltered: this axis leaves NO trace
# in the file. A wrong value produces a clean join, a clean reconcile and a green
# `make check`, forever.
#
# `MyInventory` — the CATALOG rather than the operator's current listings. With it true the
# same request returns only what is already listed, which is useless to a join whose whole job
# is listing cards that are not.
#
# `PrintingIds` — All Printings, always. A number stocked in several finishes must arrive with
# all of them, or D3 rung 2 decides it from whichever one survived.
#
# `scripts/docs-audit.py`'s `export request` row reads this dict and blocks the commit on any
# value that has moved, naming the instruction rather than the literal. A comment is what this
# already had.
STANDING_FILTERS = {
    "MyInventory": False,
    "PrintingIds": ["0"],
    "ExcludeListos": True,
}

# ------------------------------------------------ AND THE LIVE INVENTORY'S OWN TWO, MEASURED
#
# CAPTURED OFF THE PORTAL, NOT DESIGNED. `Export From Live` sends
# `GET /Admin/Pricing/DownloadMyExportCSV?type=Pricing&exportLowestListingNotMe=true` — read out
# of the page's own network log on 2026-09-06 — and that is the whole request. No category, no
# sets, no conditions, no `MyInventory`, no `ExcludeListos`, no POST body.
#
# THE FIRST BUILD OF THIS PATH GUESSED A POST BODY AND WAS SILENTLY WRONG. It sent the FILTERED
# request with `MyInventory: True` and `CategoryId: "0"`, on the reasoning that `"0"` is how the
# portal spells "all of them" for every other field. It is not: the portal's own category select
# carries 77 options and — alone among the six selects on that form — HAS NO `0=All` ROW. The
# request was accepted and returned a valid CSV header with ZERO rows. Measured, against the
# owner's account: `CategoryId: "0"` → 0 rows; `CategoryId: "3"` → 333 rows.
#
# SO THE "LOUD FAILURE" THE FIRST BUILD RELIED ON DOES NOT EXIST HERE. A wrong scope is not
# refused with `System Error`; it is answered with an empty file. That is why `fetch_live`
# refuses an export with no rows rather than reporting a successful fetch of nothing.
#
# `type=Pricing` — the Live tab rather than Staged. `Export From Staged` is the same endpoint
# with the other value, and the two are different documents (D87 reconciles against the LIVE
# one).
# `exportLowestListingNotMe=true` — the portal's own default, checked on that form as "If me,
# show next lowest". It changes a column this pipeline reads and is transcription, not a
# decision, but it is pinned here for the reason every other transcribed field is: the next
# person to re-capture this URL will paste over both.
LIVE_QUERY = {
    "type": "Pricing",
    "exportLowestListingNotMe": "true",
}


@dataclass(frozen=True)
class Scope:
    """What to ask TCGplayer for. Empty tuples mean "all of them", as the portal encodes it.

    THE POINT OF ASKING RATHER THAN INSPECTING (D65). An export's completeness cannot be read
    off its contents — three filters narrow it and one leaves no trace in the file — but a
    file fetched to a scope this names is complete WITHIN that scope by construction. So the
    check downstream becomes "did I get the sets I asked for", which is a fact, rather than an
    inference about what might be missing.
    """

    category_id: int
    set_ids: Tuple[int, ...] = ()
    rarity_ids: Tuple[int, ...] = ()
    condition_ids: Tuple[int, ...] = ()

    def model(self) -> dict:
        """The request body, field for field as `main-built.js` builds it.

        READ OFF THE PORTAL'S OWN BUNDLE rather than guessed, and the types are the part that
        matters — the bundle gives the field names and not the shapes.

        THREE OF THE FOURTEEN FIELDS ARE DECISIONS AND THE OTHER ELEVEN ARE TRANSCRIPTION.
        The three live in `STANDING_FILTERS` above, spread in last, and are guarded by
        `scripts/docs-audit.py`. Read that comment before changing anything here: the reason
        they are hoisted is that a re-capture of this body would otherwise paste over them.
        """
        def ids(chosen):
            # "ALL OF THEM" IS `["0"]` AND NOT THE EMPTY LIST, which is the single detail that
            # cost the most. An empty array answers `System Error` — a 200 carrying an HTML
            # error page — and reads exactly like a rejected session unless you look at the
            # title. `0` is the "All Set Names" / "All Rarities" option's own id, so the
            # portal is asking for a filter that matches everything rather than for no filter.
            return [str(int(v)) for v in chosen] or ["0"]

        # EVERY VALUE IS A STRING AND THE TYPES ARE NOT NEGOTIABLE. Captured off the portal's
        # own submit in the owner's browser on 2026-08-30 rather than inferred from the
        # bundle: `PricingType` is the literal `"Pricing"` and not an enum ordinal, the ids
        # are strings, and the three price fields carry values even when comparison is off.
        # Guessing produced a body that was structurally plausible and answered `System Error`
        # five different ways.
        return {
            "PricingType": "Pricing",
            "CategoryId": str(int(self.category_id)),
            "SetNameIds": ids(self.set_ids),
            "ConditionIds": ids(self.condition_ids),
            "RarityIds": ids(self.rarity_ids),
            "LanguageIds": ["1"],
            # All Printings, always. A number stocked in several finishes must arrive with all
            # of them or D3 rung 2 decides it from whichever one survived.
            "PrintingIds": ["0"],
            "CompareAgainstPrice": False,
            "PriceToCompare": 3,
            "ValueToCompare": 1,
            "PriceValueToCompare": None,
            "ExportLowestListingNotMe": True,
            # SPREAD LAST, AND THE POSITION IS THE POINT: a key re-added above by somebody
            # re-capturing the portal's body is overwritten by the standing instruction rather
            # than silently winning over it. See STANDING_FILTERS for what each one is.
            **STANDING_FILTERS,
        }


class FetchRefusal(Exception):
    """A refusal with its own code, carried out of this module in place of the reason.

    `server/pipeline_routes.py` converts it to a 502 on the two download routes — the
    failure is at TCGplayer or in the credential this machine holds for it, which is a
    gateway answer and not a bad request — and `GET /pipeline/games/<game>/sets` carries
    the code out on a 200 instead, because a filter list that cannot be fetched is a
    missing convenience mid-capture rather than a failed capture.

    A private exception rather than `capture_server.BadRequest` or `PipelineRefusal`,
    because importing either would make this module depend on a file that imports it. The
    seam is one `except` clause at the one call site.

    THE MESSAGE NEVER CARRIES THE COOKIE. Every string built here is composed from a status
    code, a header this module chose, or a constant — never from the credential and never
    from a response body, which is where a portal would echo one back.
    """

    def __init__(self, code: str, message: str, status: Optional[int] = None):
        super().__init__(message)
        self.code = code
        self.message = message
        # The HTTP status the portal answered, when it answered one. A write's caller reads it
        # to tell a request TCGplayer turned away (4xx) from one it may have done (5xx).
        self.status = status


def endpoint() -> str:
    """The URL this fetch will use, and the check that the cookie may go there.

    HTTPS OR LOOPBACK, NOTHING ELSE. The override exists so T7 can point this at a socket it
    controls; the guard exists because a knob that redirects a session cookie is an
    exfiltration channel wearing a test seam. `http://127.0.0.1` is permitted because it
    cannot leave the machine, which is the same reason `store/files.py` trusts a local path.
    """
    override = (envfile.get_live(URL_ENV) or "").strip()
    if not override:
        return DEFAULT_URL
    parsed = urlparse(override)
    loopback = parsed.hostname in ("127.0.0.1", "::1", "localhost")
    if parsed.scheme == "https" or (parsed.scheme == "http" and loopback):
        return override
    raise FetchRefusal(
        "tcg_url_invalid",
        f"{URL_ENV} must be an https URL, or http on 127.0.0.1 for a local test. "
        f"The session cookie is not sent over plain http to anywhere else.",
    )


def _filters_endpoint() -> str:
    """Where the filter list is read from. Follows `endpoint()`'s override so a test that
    redirects the download does not leave this one pointed at TCGplayer."""
    override = (envfile.get_live(URL_ENV) or "").strip()
    if not override:
        return FILTERS_URL
    endpoint()  # re-uses its https-or-loopback refusal rather than restating it
    return override.rstrip("/").rsplit("/", 1)[0] + "/getjsonfilters"


def _session() -> str:
    """The `Cookie:` header value, or the refusal that says where to put one."""
    value, problem = portal_http.read_cookie("export")
    if problem == "missing":
        raise FetchRefusal(
            "tcg_cookie_missing",
            "TCGplayer is not signed in on this Mac. Sign in at store.tcgplayer.com in your browser, open the pricing page, and copy the Cookie header of any request in the browser's network tab. Paste it into the Mac's settings file (the .env file in the app's folder), keeping it private, then try again." + portal_http.SESSION_HINT,
        )
    if problem == "malformed":
        raise FetchRefusal(
            "tcg_cookie_malformed",
            "The saved TCGplayer session in the Mac's settings file (the .env file in the app's folder) is not a valid cookie. Copy the whole Cookie header value from your browser, not just part of it." + portal_http.SESSION_HINT,
        )
    return value


def _open(
    url: str,
    *,
    cookie: Optional[str],
    data: Optional[bytes] = None,
    content_type: str = "",
    idempotent: bool = True,
) -> Tuple[int, dict, bytes]:
    """One request. Returns (status, headers, body) and raises only for a dead socket.

    A READ RETRIES through the one home (D319). `idempotent=False` is for a write that changes the
    operator's listings: it retries only a connect failure before send."""
    request = urllib.request.Request(url, data=data, method="POST" if data else "GET")
    if content_type:
        request.add_header("Content-Type", content_type)
    request.add_header("User-Agent", portal_http.agent())
    request.add_header("Accept", "text/csv, application/octet-stream, */*")
    if cookie:
        request.add_header("Cookie", cookie)
    host = urlparse(url).netloc
    return portal_http.send(
        request,
        timeout=TIMEOUT_S,
        max_bytes=MAX_BYTES,
        unreachable=lambda caught: FetchRefusal(
            "tcg_unreachable",
            f"Could not reach {host}: {caught.reason}.",
        ),
        # EVERY OTHER WAY THE SOCKET CAN FAIL: a timeout, a dropped connection (`RemoteDisconnected`,
        # `IncompleteRead`), a reset. No answer it can read.
        #
        # THE MESSAGE SAYS WHAT IS KNOWN AND NO MORE. On a read, nothing was fetched. On a
        # write, the other end may have done the work before it went quiet — so this sentence
        # does not say "nothing was written", and `server/tcg_import.py`'s callers decide what
        # an unanswered write means.
        dropped=lambda: FetchRefusal(
            "tcg_unreachable",
            f"{host} did not answer within {TIMEOUT_S}s, or dropped the connection.",
        ),
        idempotent=idempotent,
    )


def _check_response(status: int, headers: dict, url: str) -> Optional[str]:
    """Turn a status into a refusal, or into the one URL worth following. None means keep it.

    Returns a URL to follow once, or None if the response is the body itself.
    """
    kind = portal_http.classify(status, headers)
    if kind in ("logon", "redirect"):
        location = str(headers.get("Location") or "")
        if kind == "logon":
            print(f"export: {COOKIE_ENV} has expired", file=sys.stderr, flush=True)
            raise FetchRefusal(
                "tcg_session_expired",
                "TCGplayer sent the download to its sign-in page, so the saved session has expired. Sign in again, copy the fresh Cookie header into the Mac's settings file (the .env file in the app's folder), then try again. Nothing was written." + portal_http.SESSION_HINT,
            )
        if not location:
            raise FetchRefusal(
                "tcg_unexpected_response",
                f"TCGplayer answered {status} with no Location header. Nothing was written.",
            )
        return urljoin(url, location)
    if kind == "unauthorized":
        print(f"export: {COOKIE_ENV} was refused", file=sys.stderr, flush=True)
        raise FetchRefusal(
            "tcg_session_expired",
            "TCGplayer refused the saved session as not authorised. Sign in again and replace the saved session in the Mac's settings file (the .env file in the app's folder). Nothing was written." + portal_http.SESSION_HINT,
        )
    if kind == "forbidden":
        print(f"export: HTTP 403; set {AGENT_ENV} in the settings file", file=sys.stderr, flush=True)
        raise FetchRefusal(
            "tcg_blocked",
            "TCGplayer refused the request as forbidden. Either the session lost its permissions, or TCGplayer is declining this app's browser signature. Set the browser signature in the Mac's settings file (the .env file in the app's folder) to match your browser and try again. If it keeps refusing, download the export by hand. Nothing was written.",
        )
    if kind == "unavailable":
        raise FetchRefusal(
            "tcg_unavailable",
            f"TCGplayer answered {status}. That is their end, not this one — try again "
            f"later. Nothing was written.",
        )
    if kind != "ok":
        raise FetchRefusal(
            "tcg_unexpected_response",
            f"TCGplayer answered {status} rather than sending a file. Nothing was written.",
        )
    return None


def _is_html(body: bytes, headers: dict) -> bool:
    """A web page where a file or JSON was expected: the header says HTML, or the body opens with `<`.
    `_check_body` and `filters` share this one test."""
    kind = str(headers.get("Content-Type") or "").lower()
    return "html" in kind or body.lstrip()[:400].lower().startswith(b"<")


def _check_body(body: bytes, headers: dict) -> bytes:
    """The body is a CSV, or it is a refusal that says which kind of not-a-CSV it is."""
    if len(body) > MAX_BYTES:
        raise FetchRefusal(
            "tcg_export_too_large",
            f"The download passed {MAX_BYTES // (1024 * 1024)} MB and was abandoned. The "
            f"widest export this project has read is under 2 MB, so this is not one.",
        )
    if not body.strip():
        raise FetchRefusal(
            "tcg_export_empty",
            "TCGplayer sent an empty file. That is what the Pricing tab returns when its "
            "filter matches nothing — check the filter in the portal. Nothing was written.",
        )
    if b"system error" in body[:4000].lower() or b"<title>system error" in body[:4000].lower():
        # NOT AN EXPIRED SESSION, AND SAYING SO WAS A REAL DEFECT. The portal answers a
        # malformed request with HTTP 200 carrying an HTML page titled `System Error`, and the
        # branch below read any HTML as a login page — so a body this code got wrong was
        # reported as the operator's credential being stale. That sends them to re-copy a
        # cookie that was working. Measured while D65 was being built: five different bad
        # request bodies, every one reported as `tcg_session_expired`.
        raise FetchRefusal(
            "tcg_request_rejected",
            "TCGplayer rejected the request and returned its System Error page. The session "
            "is fine — this is the export request itself being malformed, which is a defect "
            "here rather than anything to fix in the portal. Nothing was written.",
        )
    if _is_html(body, headers):
        # A LOGIN PAGE SERVED AS A 200 IS THE THIRD WAY A SESSION FAILS, and it is the one
        # that would otherwise be parsed as a CSV. The header is checked as well as the body
        # because either alone is defeatable: a portal can send HTML as octet-stream, and a
        # CSV whose first cell begins with `<` is not a thing TCGplayer writes.
        raise FetchRefusal(
            "tcg_session_expired",
            f"TCGplayer sent a web page rather than a file, which is what the login page "
            f"looks like when it is served without a redirect. The session in {COOKIE_ENV} "
            f"has most likely expired. Nothing was written.",
        )
    first = body.split(b"\n", 1)[0]
    if b"," not in first:
        # The same cheapest-possible check `_store_upload` makes of an uploaded file, and it
        # earns its place here for the same reason: the alternative is `join` refusing an
        # empty catalog several seconds later with a message about product lines.
        raise FetchRefusal(
            "tcg_not_csv",
            "What TCGplayer sent has no comma in its first line, so it is not an export. "
            "Nothing was written.",
        )
    return body


def filters(category_id: int, *, cookie: Optional[str] = None) -> Dict[str, Any]:
    """One category's filter vocabulary: `Sets`, `Rarities`, `Conditions`, `Printings`.

    Each entry is `{Text, Value, Selected, ...}` and `Value` is the id the export scopes on.
    WITHOUT A CATEGORY THIS ANSWERS ALMOST NOTHING — measured 2026-08-30, the bare call returns
    one "All Set Names" row and one "All Rarities" row, because the portal populates those
    lists from whichever category is picked. Passing `categoryId=89` returns Riftbound's 13
    sets, 8 rarities and 3 printings. That is why this takes the argument rather than being a
    constant read once.

    `cookie` CHECKS A SESSION BEFORE IT IS SAVED (`banchi session`): the header it is given is
    sent instead of the saved one. This is the one cheap authenticated read on this host.
    """
    url = f"{_filters_endpoint()}?categoryId={int(category_id)}"
    status, headers, body = _open(url, cookie=_session() if cookie is None else cookie)
    if _check_response(status, headers, url) is not None:
        raise FetchRefusal(
            "tcg_unexpected_response",
            "TCGplayer redirected the filter list. Nothing was read.",
        )
    if _is_html(body, headers) and b"system error" not in body[:4000].lower():
        # THE LOGIN PAGE SERVED AS A 200, as `_check_body` reads it. Without this the filter
        # list answered `tcg_filters_unreadable`, which `banchi session` could not tell from a
        # changed page, and a dead session looked unverified.
        raise FetchRefusal(
            "tcg_session_expired",
            f"TCGplayer sent a web page rather than the filter list, which is what the login page "
            f"looks like when it is served without a redirect. The session in {COOKIE_ENV} "
            f"has most likely expired. Nothing was read."
            + portal_http.SESSION_HINT,
        )
    try:
        parsed = json.loads(body.decode("utf-8", "replace"))
    except ValueError:
        raise FetchRefusal(
            "tcg_filters_unreadable",
            "TCGplayer's filter list could not be read. It may have changed. Nothing was fetched.",
        ) from None
    if not isinstance(parsed, dict) or "Sets" not in parsed:
        raise FetchRefusal(
            "tcg_filters_unreadable",
            "TCGplayer's filter list is not in the shape this app reads. Nothing was fetched.",
        )
    return parsed


def match_sets(hints, sets, aliases=None) -> Tuple[Tuple[int, ...], Tuple[str, ...]]:
    """Capture-time set hints -> TCGplayer set ids. Returns (matched ids, hints that missed).

    THE HINT IS THE OPERATOR'S SHORTHAND AND THE SET NAME IS TCGPLAYER'S, and nothing
    guarantees they are the same string. The ladder that bridges them lives in
    `pipeline/setnames.py` and is SHARED WITH THE JOIN, which used to answer this same
    question by its own different rules — so a hint could scope the export correctly and then
    fail to narrow the very rows it fetched. Read that module for the rules, for why an
    ambiguous hint is a miss rather than a guess, and for what a three-letter set code does.

    WHAT THIS FUNCTION STILL OWNS IS THE ID. The portal's request takes set ids and the
    resolver answers in names, so the mapping back is here. The `All Set Names` row (`0`) is
    dropped BEFORE resolution rather than after: dropped after, it would make a real set look
    ambiguous and silently widen the very fetch it was excluded from.
    """
    by_id = [
        (str(entry.get("Text") or ""), str(entry.get("Value") or ""))
        for entry in sets
        if str(entry.get("Value") or "") != "0"
    ]
    names = [text for text, _value in by_id]
    matched, missed = [], []
    for hint in hints:
        if not str(hint or "").strip():
            continue
        chosen = setnames.resolve(hint, names, aliases)
        if chosen is None:
            missed.append(str(hint))
            continue
        matched.extend(int(value) for text, value in by_id if text == chosen)
    return tuple(dict.fromkeys(matched)), tuple(dict.fromkeys(missed))


def live_endpoint() -> str:
    """Where the live-inventory download comes from. Follows `endpoint()`'s override.

    `_filters_endpoint`'s RULE AND ITS EXACT SHAPE: swap the last path segment rather than take
    the override verbatim. A test that redirects the download must not leave this one pointed at
    TCGplayer with the operator's cookie attached — and the segment has to survive, because it
    is what tells the two requests apart at the other end.
    """
    override = (envfile.get_live(URL_ENV) or "").strip()
    if not override:
        return LIVE_URL
    endpoint()  # re-uses its https-or-loopback refusal rather than restating it
    return override.rstrip("/").rsplit("/", 1)[0] + "/DownloadMyExportCSV"


def fetch_live() -> bytes:
    """The operator's entire live inventory, as bytes, or a `FetchRefusal` naming what went wrong.

    A GET, AND NO SCOPE AT ALL — captured off the portal's own `Export From Live` button rather
    than designed. See `LIVE_QUERY` for the measurement, and for what the first build of this
    got wrong: it guessed a filtered POST with `CategoryId: "0"`, which the portal answered with
    a valid CSV header and zero rows.

    NO ARGUMENT, BECAUSE THERE IS NOTHING TO ASK FOR. D65's rule is that a fetch names its scope
    so completeness becomes "did I get what I asked for" — and the answer here is "everything I
    have listed", which is the one scope that needs no expression. A `LiveScope` parameter would
    have been a type whose only value is its default.

    IT REFUSES AN EMPTY EXPORT. A store with listings does not answer zero rows, so an empty file
    is a wrong request or a session that is no longer whole — and unlike the filtered endpoint,
    this one does NOT announce that with `System Error`. Reporting a successful fetch of nothing
    would let a lens draw an empty live inventory and let a reconcile write `live: 0` across the
    store.
    """
    url = live_endpoint()
    if "?" not in url:
        url = f"{url}?{urlencode(LIVE_QUERY)}"
    status, headers, body = _open(url, cookie=_session())
    following = _check_response(status, headers, url)
    if following is not None:
        same_host = urlparse(following).netloc == urlparse(url).netloc
        if urlparse(following).scheme not in ("https", "http"):
            raise FetchRefusal(
                "tcg_unexpected_response",
                "TCGplayer redirected the download somewhere this will not follow. "
                "Nothing was written.",
            )
        status, headers, body = _open(following, cookie=_session() if same_host else None)
        if _check_response(status, headers, following) is not None:
            raise FetchRefusal(
                "tcg_unexpected_response",
                "TCGplayer redirected the download twice. One hop is followed; a chain is "
                "not. Nothing was written.",
            )
    checked = _check_body(body, headers)
    # THE HEADER-ONLY ANSWER, WHICH IS THIS ENDPOINT'S SILENT FAILURE MODE. Measured: a request
    # the portal cannot satisfy comes back 200 with a well-formed 216-byte header and no rows.
    if len(checked.splitlines()) < 2:
        raise FetchRefusal(
            "tcg_export_empty",
            "TCGplayer answered with an export header and no rows. A store with listings does "
            "not answer nothing, so this is a request it could not satisfy or a session that is "
            "no longer whole — not an empty inventory. Nothing was kept.",
        )
    return checked


def fetch(scope: Scope) -> bytes:
    """The catalog export for `scope`, as bytes, or a `FetchRefusal` naming what went wrong.

    A POST, AND THE METHOD IS THE WHOLE CORRECTION (D65). This module shipped against
    `/Admin/Pricing/DownloadMyExportCSV` with the scope on the query string, and that endpoint
    ignores every parameter: eight different spellings returned byte-identical output, because
    it is a different, unscoped endpoint that serves whatever the portal's saved filter last
    was. What the Export Filtered CSV button actually sends — captured off the wire in the
    owner's own browser — is a POST to `/admin/pricing/downloadexportcsv`.

    THE BODY IS KNOCKOUT'S `postJson` SHAPE, which is a form whose fields are JSON strings
    rather than a JSON document. `ko.utils.postJson(url, {model: {...}})` builds a hidden form
    with one field named `model` holding `JSON.stringify(model)` and submits it. A plain JSON
    body is what a reader would write first and it answers 500.

    One deliberate redirect hop, as before: the cookie is not re-sent across a host change,
    because a redirect is a destination somebody else chose.
    """
    return _post_export(scope.model())


def _post_export(model: dict) -> bytes:
    """One export request, whatever scope built the body. The transport, and nothing else.

    EXTRACTED SO THE LIVE PATH CANNOT DRIFT FROM THE CATALOGUE ONE. The redirect rule below is
    the part that would rot in a copy: one hop is followed, the cookie is NOT re-sent across a
    host change because a redirect is a destination somebody else chose, and a chain is refused.
    A second implementation of that would be a second place to get it wrong, on the one call in
    this repo that carries the operator's session.
    """
    url = endpoint()
    cookie = _session()
    payload = urlencode({"model": json.dumps(model)}).encode("utf-8")
    status, headers, body = _open(
        url,
        cookie=cookie,
        data=payload,
        content_type="application/x-www-form-urlencoded",
    )
    following = _check_response(status, headers, url)
    if following is not None:
        same_host = urlparse(following).netloc == urlparse(url).netloc
        if urlparse(following).scheme not in ("https", "http"):
            raise FetchRefusal(
                "tcg_unexpected_response",
                "TCGplayer redirected the download somewhere this will not follow. "
                "Nothing was written.",
            )
        status, headers, body = _open(following, cookie=cookie if same_host else None)
        if _check_response(status, headers, following) is not None:
            raise FetchRefusal(
                "tcg_unexpected_response",
                "TCGplayer redirected the download twice. One hop is followed; a chain is "
                "not. Nothing was written.",
            )
    return _check_body(body, headers)
