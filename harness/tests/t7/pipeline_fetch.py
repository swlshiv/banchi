"""T7 group: crop preview, export fetch, key rotation.

Part of `harness/tests/t7_store_and_seams.py` (one verdict). `CHECKS` is this group's checks in
the order `CHECK_ORDER` runs them.
"""

from __future__ import annotations

import errno
import io
import json
import http.client
import http.server
import os
import re
import socket
import ssl
import subprocess
import sys
import tempfile
import threading
import types
import urllib.error
import urllib.parse
import urllib.request
import envfile

from contextlib import contextmanager
from datetime import datetime
from pathlib import Path
from typing import Optional
from unittest import mock
from harness.tests import Checks
from harness.tests.home import full_disk
from cli import cmd_join, resolve, runs
from identify import batch
from pipeline import games, tcgcsv
from server import capture_server, pipeline_routes, tcg_export
from store import clock, files
from store.session import Store
from scripts import serve
from harness.tests.t7.common import (
    _SERVE_ROOT,
    ARTICUNO_SKU,
    DUNSPARCE_SKU,
    FIXTURE_EXPORT,
    QuietHandler,
    SEAM_SKUS,
    _spawn_server,
    attempt,
    cid_at,
    error_code,
    fresh_hosts,
    identifications_for,
    isolated_home,
    net_cases,
    quiet,
    request,
    scripted_wire,
    sdk_http,
    seam_run,
    write_export,
)


def check_crop_preview(checks: Checks) -> None:
    """D32 — `POST /pipeline/crop-preview`: what a reading sends, before it is paid for.

    ITS OWN ISOLATED HOME, this file's own lesson yet again: the block writes photographs
    into a box, and the blocks above count records over boxes they build card by card.

    WHAT IT IS FOR. D32's amendment gave the crop three named pairs and a sentence each,
    because the owner could not read the control: *"walk me through how im supposed to
    understand crop with just this dialog box"*. The sentences are prose about pixels. This
    route answers the same question as a picture — the cut, and the collector-number strip at
    the resolution the reading delivers — and it has to be free, because it is pressed while
    the reading is being CHOSEN, before the preflight and long before the confirm.

    THE PROPERTY WORTH ASSERTING MOST IS A NEGATIVE ONE: it writes nothing. It sits in the one
    module of this server that can spend money, one route above the one that does, so
    "creates no run directory, no scope directory, no store write" is not a detail — it is
    what makes it safe to fire on every chip press.
    """
    try:
        from PIL import Image, ImageDraw  # noqa: F401
    except ImportError:
        checks.note("crop preview: Pillow absent, the route's own refusal path is all that runs")

    from server import pipeline_routes

    def photograph(path, *, card=True):
        """A bright card on a dark ground — the one premise `geometry.detect_card` needs."""
        from PIL import Image, ImageDraw

        # BIG ENOUGH THAT THE MAX EDGE BINDS, which the first draft was not: a 900x1600 frame
        # holding a 420x586 card crops to ~470x655, and `downscale` never upscales — so 1200
        # and 900 both sent it untouched and the band came back the same size at both. The
        # test was right and the fixture was wrong. A cropped long edge of ~1500 means both
        # readings actually resize, which is the condition the rig's 2160x3840 frames meet.
        frame = Image.new("RGB", (1500, 2600), (26, 28, 32))
        if card:
            draw = ImageDraw.Draw(frame)
            # 1000x1396 is CARD_ASPECT — 63:88, 0.716. An earlier draft drew 420x786 and the
            # detector correctly refused every frame: the shape gates are what stop it
            # cropping a guess, so a fixture that is not card-shaped tests the refusal path.
            draw.rectangle((300, 500, 1300, 1896), fill=(238, 232, 214))
            # A dark strip where a collector number prints, so the band is not blank paper.
            draw.rectangle((350, 1780, 700, 1840), fill=(40, 40, 40))
        frame.save(path, format="JPEG", quality=92)

    with isolated_home() as home:
        box = home / "captures" / "cards" / "box3"
        box.mkdir(parents=True)
        for index in (1, 2, 3, 4, 5, 6):
            photograph(box / f"{index:04d}.jpg")
            (box / f"{index:04d}.json").write_text(
                json.dumps({"box": 3, "index": index, "game": "pokemon"}), "utf-8"
            )

        runs_before = sorted(p.name for p in files.runs_dir().iterdir()) if files.runs_dir().is_dir() else []
        home_before = sorted(entry.name for entry in home.iterdir())

        # --- the refusals, each in its own code ------------------------------------------
        # A BARE `{}` IS NO LONGER A REFUSAL, AND THAT IS THE THESIS. `box_required` used to
        # fire here — *"A run is always scoped to one box"* — so the preview could not be asked
        # about a selection that was not a drawer. An empty payload is now every photograph in
        # the store, which for this fixture is box 3's six, and the first of them is previewed.
        for payload, code, why in (
            ({"box": 0}, "selection_invalid", "a box that is not a positive integer"),
            ({"box": 99}, "selection_is_empty", "a box nothing has been photographed into"),
            ({"box": 3, "keys": []}, "selection_invalid", "an empty selection"),
            (
                {"box": 3, "indices": [1]},
                "selection_invalid",
                "`indices`, which is one idea spelled twice — refused BY NAME rather than "
                "ignored, because a filter that silently did nothing would be a press over the "
                "whole drawer reported as a press over one card",
            ),
            ({"section": 2}, "selection_invalid", "a section with no drawer to be inside"),
            ({"box": 3, "bid": 3}, "selection_invalid", "a drawer named twice, two ways"),
            ({"box": 3, "max_edge": 40}, "max_edge_invalid", "a max edge below the floor"),
            ({"box": 3, "max_edge": "1200"}, "max_edge_invalid", "a max edge that is a string"),
            ({"box": 3, "offset": -1}, "offset_invalid", "a negative offset"),
        ):
            try:
                pipeline_routes.do_pipeline_crop_preview(payload)
                checks.ok(False, f"crop preview refuses {why}", "it answered instead")
            except pipeline_routes.PipelineRefusal as refusal:
                checks.equal(refusal.code, code, f"crop preview refuses {why} as `{code}`")

        # `max_edge` is validated by the SAME function the preflight uses, so a reading the
        # preview accepts is a reading `identify` will accept. A second range check beside the
        # second caller is a refusal that can disagree with the one the run actually gets.
        try:
            pipeline_routes._identify_flags({"max_edge": 40})
            checks.ok(False, "and the preflight refuses the same value", "it accepted it")
        except pipeline_routes.PipelineRefusal as refusal:
            checks.equal(
                refusal.code,
                "max_edge_invalid",
                "and the preflight refuses the same value through the same validator",
            )

        try:
            from PIL import Image  # noqa: F401
        except ImportError:
            return

        # --- the cut, and the seam it shares with the run --------------------------------
        #
        # `geometry` IS DELIBERATELY NOT IMPORTED HERE.
        #
        # Nothing is lost. The identity — that the rectangle the screen draws is the one
        # `card_crop` cuts — is T6's, asserted there against the detector and observed failing
        # against a `card_crop` that had stopped using `crop_rect`. What belongs HERE is the
        # route's own contract: that it reports a rectangle at all, that the rectangle is a
        # card, and that it lands inside the photograph the screen will draw it over.
        cropped = pipeline_routes.do_pipeline_crop_preview(
            {"box": 3, "crop": True, "max_edge": 1200}
        )
        checks.equal(cropped["total"], 6, "the preview counts the photographs in scope")
        checks.equal(
            cropped["sample"]["index"], 1, "and shows ONE card, the one the offset names"
        )
        first = cropped["sample"]
        checks.ok(first["rect"] is not None, "a cropping reading reports where the cut falls")
        if first["rect"] is not None:
            left, top, right, bottom = first["rect"]
            width, height = first["frame"]
            checks.ok(
                0 <= left < right <= width and 0 <= top < bottom <= height,
                "and it lands inside the photograph the screen draws it over — the overlay is "
                "positioned as a percentage of the frame, so a cut that ran off the picture "
                "would be drawn outside it",
                f"{first['rect']} against {first['frame']}",
            )
            aspect = (right - left) / (bottom - top)
            checks.ok(
                abs(aspect - 0.716) < 0.05,
                "and it is CARD-SHAPED, which is the aspect correction reaching the screen: a "
                "flat pad over a box short for its width is what cut 38 collector numbers off "
                "box 2, and the preview would have drawn that crop as though it were fine",
                f"aspect {aspect:.3f}",
            )

        # --- the walk: one card, `offset`, and it WRAPS ----------------------------------
        #
        # Three evenly spaced cards for a few hours, on the argument that cards move on the
        # tray so the front of a box does not stand for it. The owner overruled it on the only
        # ground that decides whether a picture works: three abreast are three small pictures.
        # The spread is reached by walking now, which is also the only version of it that lets
        # you look at a card you actually suspect.
        walked = pipeline_routes.do_pipeline_crop_preview(
            {"box": 3, "crop": True, "max_edge": 1200, "offset": 2}
        )
        checks.equal(walked["sample"]["index"], 3, "the offset walks the box one card at a time")
        wrapped = pipeline_routes.do_pipeline_crop_preview(
            {"box": 3, "crop": True, "max_edge": 1200, "offset": 6}
        )
        checks.equal(
            wrapped["sample"]["index"],
            1,
            "and it WRAPS rather than clamping — a stepper that stops at the end of a 543-card "
            "box leaves the operator pressing a key that does nothing",
        )
        checks.equal(wrapped["offset"], 0, "and the answer reports the offset it actually used")

        # --- the whole-frame reading, and the two ways `rect` can be null ----------------
        whole = pipeline_routes.do_pipeline_crop_preview(
            {"box": 3, "crop": False, "max_edge": 1568}
        )
        checks.ok(
            whole["sample"]["rect"] is None,
            "the whole-frame reading reports no cut, because there is none",
        )
        checks.ok(
            whole["sample"]["method"] is not None,
            "but it still reports the detector's answer — `rect: null` because the crop is "
            "OFF and `rect: null` because detection REFUSED are opposite facts to an "
            "operator, and `method` is the only thing that tells them apart",
        )
        checks.ok(
            whole["sample"]["sent"] != cropped["sample"]["sent"],
            "and the two readings send different bytes, which is the whole subject",
        )

        # --- the band: the half that moves when the max edge moves -----------------------
        cheap = pipeline_routes.do_pipeline_crop_preview(
            {"box": 3, "crop": True, "max_edge": 900}
        )
        checks.equal(
            cheap["sample"]["rect"],
            cropped["sample"]["rect"],
            "THE RECTANGLE IS IDENTICAL AT 1200 AND AT 900 — the crop decides framing and the "
            "max edge decides resolution, which is why the band exists at all",
        )
        checks.ok(
            cheap["sample"]["band_px"][0] < cropped["sample"]["band_px"][0],
            "and the collector number occupies FEWER PIXELS at 900 — the only half of the "
            "preview that can tell the two cropping readings apart",
            f"{cheap['sample']['band_px']} against {cropped['sample']['band_px']}",
        )

        # --- THE PICTURE IS THE PAYLOAD, WHICH IS WHAT MAKES ANY OF IT VISIBLE -----------
        #
        # The owner: "the crop preview should also show the depixelation reflected as you
        # change the options". The frame drew `GET /photo` — the same bytes at every reading —
        # so the one thing being changed was the one thing the picture could not show.
        checks.ok(
            str(cropped["sample"]["sent_image"]).startswith("data:image/jpeg;base64,"),
            "the sample carries the BYTES THAT WILL BE SENT, not the file on disk",
        )
        checks.ok(
            cropped["sample"]["sent_image"] != cheap["sample"]["sent_image"],
            "and they are different bytes at 1200 and at 900 — which is the whole of what the "
            "operator was asking to see",
        )
        checks.ok(
            cropped["sample"]["band_rect"] is not None
            and cropped["sample"]["band_rect"][2] <= cropped["sample"]["sent"][0]
            and cropped["sample"]["band_rect"][3] <= cropped["sample"]["sent"][1],
            "the band is a RECTANGLE INTO those bytes rather than a second image, so the 1:1 "
            "view and the frame cannot disagree about what is being sent — there is no second "
            "file to disagree with",
            f"{cropped['sample']['band_rect']} in {cropped['sample']['sent']}",
        )

        # --- THE BAND IS THE REGISTRY'S TO GRANT, PER CARD -------------------------------
        #
        # THE DEFECT THIS ROUTE SHIPPED WITH, found by the owner on box 1. It cut
        # `geometry/crop.py`'s number band over every game, and `pipeline/games.py` refuses
        # that in writing: "the bands are fractions measured on a Pokemon card. Nothing has
        # measured where a Riftbound card puts its title or its number, and a band claimed
        # without that measurement is cut over the wrong pixels." Box 1 is Riftbound, and the
        # strip drew its RULES TEXT as though it were a collector number.
        (box / "0001.json").write_text(
            json.dumps({"box": 3, "index": 1, "game": "riftbound"}), "utf-8"
        )
        rift = pipeline_routes.do_pipeline_crop_preview(
            {"box": 3, "crop": True, "max_edge": 1200}
        )
        checks.equal(rift["sample"]["game"], "riftbound", "the sample carries the card's game")
        checks.equal(
            rift["sample"]["band_rect"],
            None,
            "a game whose `crop_bands` claims no number band gets NO RESTING AIM — the same "
            "refusal `crop_regions` makes, reached through the same registry field",
        )
        checks.ok(
            rift["sample"]["band_absent"] is not None
            and "riftbound" in rift["sample"]["band_absent"],
            "and the screen is told WHY, in the registry's own terms — and the 1:1 view still "
            "works, because the operator can point at the identifier themselves",
        )
        checks.ok(
            rift["sample"]["rect"] is not None,
            "while the CUT is unaffected — a card is 63x88mm whatever is printed on it, so "
            "the crop is right for every game even where no band has been measured",
        )
        (box / "0001.json").write_text(
            json.dumps({"box": 3, "index": 1, "game": "pokemon"}), "utf-8"
        )

        # --- a photograph with no card in it ---------------------------------------------
        photograph(box / "0001.jpg", card=False)
        refused = pipeline_routes.do_pipeline_crop_preview(
            {"box": 3, "crop": True, "max_edge": 1200}
        )
        checks.equal(
            refused["sample"]["method"],
            None,
            "a frame the detector cannot find a card in reports no method, so the screen can "
            "say the card is going at whole-frame cost rather than leaving it inferred from a "
            "missing rectangle",
        )

        # --- and it wrote nothing ---------------------------------------------------------
        runs_after = sorted(p.name for p in files.runs_dir().iterdir()) if files.runs_dir().is_dir() else []
        checks.equal(
            runs_after,
            runs_before,
            "TEN PREVIEWS CREATED NO RUN DIRECTORY. It lives in the module that can spend, "
            "one route above the one that does, and it is fired on every chip press and every "
            "press of an arrow key",
        )
        # AND IT WROTE NOTHING ANYWHERE, WHICH IS NEW AND IS COUNTED (D180).
        #
        # THIS ROUTE BUILT EVERY SCOPE DIRECTORY ON THE OPERATOR'S CHECKOUT. Measured
        # 2026-09-12: 264 of them under `.scopes/`, and 264 of 264 are named `box<n>-1-<stamp>`
        # — a selection of exactly ONE card, which is what stepping this preview does. Not one
        # was ever a submission. A free read that had to write symlinks and then be swept was
        # the clearest evidence the directory was standing in for a vocabulary that did not
        # exist, and the count is the assertion because the OUTCOME never changed: the preview
        # answered correctly the whole time.
        #
        # THE WHOLE HOME IS COMPARED AND NOT JUST `.scopes`, deliberately. An assertion naming
        # the directory that was deleted can only ever pass once the deletion has happened; one
        # over the home's own top level sees the NEXT temporary directory somebody adds here
        # too, and this is the route that is fired on every chip press and every arrow key.
        checks.equal(
            sorted(entry.name for entry in home.iterdir()),
            home_before,
            "TEN PREVIEWS ADDED NOTHING TO THE HOME AT ALL — no scope directory, no run, "
            "nothing to sweep. The 264 symlink directories this route left on the operator's "
            "checkout were the old shape's only trace, and a ticked selection is a list of "
            "position keys on the wire now",
        )


def check_export_fetch(checks: Checks) -> None:
    """D65: the Filtered Export fetched instead of downloaded, and every refusal in the way.

    ITS OWN `isolated_home`, this file's own repeated lesson — and its own ENVIRONMENT too,
    which is new. This is the first section that reads `.env`, and one that left
    `TCGPLAYER_STORE_COOKIE` or `BANCHI_TCG_EXPORT_URL` set behind it would point every
    later fetch in this process somewhere unexpected.

    THE FETCH IS AIMED AT A LOCAL SOCKET AND NEVER AT TCGPLAYER. `server/tcg_export.py` takes
    its URL from an override that refuses to carry the cookie over plain http anywhere but
    loopback, and that guard is what makes this testable at all: a real fetch would need the
    owner's live session, would run at the end of every turn, and would be measuring their
    portal filter rather than this code.

    WHAT IS PROVABLE HERE AND WHAT IS NOT, said plainly so a green run is not misread.
    Provable: that a session redirected to a login page never becomes a parsed CSV, that a WAF
    403 has its own name, that a re-fetch of identical bytes lands on the file the run already
    holds, that a refusal
    keeps nothing, that the cookie reaches the socket and reaches no file, and that a fetched
    file is the one `join` then actually joins against. NOT provable: whether TCGplayer's WAF
    accepts this client when the request carries a real session. That is one live fetch by the
    owner, and D65 names it as owed rather than implying it has happened.
    """
    keys = (
        "BANCHI_TCG_EXPORT_URL",
        "TCGPLAYER_STORE_COOKIE",
        "BANCHI_TCG_USER_AGENT",
        # THE CLAIM HAS A SECOND HOME SINCE 2026-09-11 and clearing the set no longer clears
        # it: `envfile.FROM_FILE_ENV` carries the lifted names across a spawn, so it lives in
        # `os.environ` and outlives a `_from_file.clear()`. Saved here and popped below with
        # the rest of the ritual. Measured when it was not: the PRECEDENCE case at the end of
        # this block read `two` instead of `from-env`, because the marker published at harness
        # import still said the cookie came from a file and re-reading the file was the right
        # answer to that.
        envfile.FROM_FILE_ENV,
    )
    previous = {name: os.environ.get(name) for name in keys}

    # THE FAKE PORTAL. It serves whatever `stub["mode"]` currently says, which is how one
    # socket covers a good download, an expired session in BOTH of its shapes, a WAF block and
    # an export that has quietly narrowed. Real fixture rows throughout — `write_export`
    # builds them out of the committed SV09 file — because the receipt counts rows and SKUs,
    # and invented rows would be testing the fixture.
    stub = {
        "mode": "csv",
        "body": b"",
        "seen": [],
        "posted": [],
        "got": [],
        # One set, so a hint can resolve to exactly it and the positive check has something
        # to be positive about. `0` is the portal's own "all" row and is never a set.
        "filters": {
            "Sets": [
                {"Text": "All Set Names", "Value": "0"},
                {"Text": "SV09: Journey Together", "Value": "4242"},
            ],
            "Rarities": [{"Text": "All Rarities", "Value": "0"}],
            "Conditions": [{"Text": "All Conditions", "Value": "0"}],
            "Printings": [{"Text": "All Printings", "Value": "0"}],
        },
    }

    class Portal(http.server.BaseHTTPRequestHandler):
        def log_message(self, fmt, *args):  # noqa: A003
            pass

        def _serve(self):
            stub["seen"].append(self.headers.get("Cookie"))
            mode = stub["mode"]
            if mode == "logon":
                self.send_response(302)
                self.send_header("Location", "/admin/account/logon?ReturnUrl=%2fAdmin")
                self.end_headers()
                return
            if mode == "html200":
                body = b"<html><body>Please sign in</body></html>"
                self.send_response(200)
                self.send_header("Content-Type", "text/html; charset=utf-8")
            elif mode == "waf":
                body = b""
                self.send_response(403)
            elif mode == "boom":
                body = b""
                self.send_response(503)
            else:
                body = stub["body"]
                self.send_response(200)
                self.send_header("Content-Type", "text/csv")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            if body:
                self.wfile.write(body)

    # THE MODULE MAKES TWO CALLS AND THE STUB ANSWERS BOTH (D65). `getjsonfilters` is a GET
    # returning the category's vocabulary; the export is a POST whose body carries the scope.
    # The POST body is RECORDED, because the assertion worth making is not that a request
    # happened but that the scope the run implies is the scope that went out.
    def _do_GET(self):  # noqa: N802
        # THE LIVE DOWNLOAD IS A GET AND ITS QUERY STRING IS THE WHOLE REQUEST (D104). Recorded
        # for the same reason the POST body is: the assertion worth making is not that a fetch
        # happened but that what went out was what the portal answers with rows.
        if "DownloadMyExportCSV" in self.path:
            stub["got"].append(self.path)
            body = stub.get("live_body", stub["body"]) or b""
            self.send_response(200)
            self.send_header("Content-Type", "text/csv")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            if body:
                self.wfile.write(body)
            return
        if "getjsonfilters" in self.path:
            stub["seen"].append(self.headers.get("Cookie"))
            body = json.dumps(stub["filters"]).encode()
            self.send_response(200)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)
            return
        self._serve()

    def _do_POST(self):  # noqa: N802
        length = int(self.headers.get("Content-Length") or 0)
        stub["posted"].append(self.rfile.read(length).decode("utf-8", "replace"))
        self._serve()

    Portal.do_GET = _do_GET
    Portal.do_POST = _do_POST

    portal = http.server.HTTPServer(("127.0.0.1", 0), Portal)
    portal_thread = _spawn_server(portal)

    cookie = "TCGAuthTicket_Production=t7-not-a-real-session"
    os.environ["BANCHI_TCG_EXPORT_URL"] = (
        f"http://127.0.0.1:{portal.server_address[1]}/admin/pricing/downloadexportcsv"
    )
    os.environ["TCGPLAYER_STORE_COOKIE"] = cookie
    os.environ.pop("BANCHI_TCG_USER_AGENT", None)

    # HERMETIC AGAINST THE DEVELOPER'S OWN `.env`, WHICH THIS BLOCK WAS NOT — and the way it
    # was not is a secret leaving the place it belongs, not merely a test going red.
    #
    # `envfile._from_file` IS A PROCESS GLOBAL AND IT IS PART OF THE PRECEDENCE RULE.
    # `get_live` returns an environment variable only when the name is in `os.environ` AND
    # NOT in that set — that pair is how "a real environment variable wins" is told apart
    # from a name this module itself lifted out of the file, which after `load` look
    # identical in `os.environ`. The rule is right and `envfile.py` is not what is wrong
    # here. What is wrong is that ANY earlier `load()` in this process — the harness imports
    # six other tests and the server package — records `TCGPLAYER_STORE_COOKIE` in that set
    # on a machine whose `.env` carries one. The line above then sets the variable, `get_live`
    # sees a name it believes it owns, and reads THE FILE instead.
    #
    # SO THE STUB WAS SENT THE OPERATOR'S REAL SESSION. Measured on this Mac: the fetch went
    # out carrying the live 2,784-byte cookie rather than the 44-byte fixture above, and
    # `stub["seen"]` held it for the rest of the block — 127.0.0.1, in memory, never written,
    # but a bearer instrument (D65) somewhere it was never meant to be, and one `checks.equal`
    # failure message away from being printed. That is why this is fixed here rather than
    # filed: two red checks are the SYMPTOM.
    #
    # AND IT IS INVISIBLE ON A CLEAN CHECKOUT, which is why it stood. With no `.env` the set
    # is empty, both checks pass, and the block is only ever wrong on the one machine that
    # has the secret it is about.
    #
    # WHICH HALF IS THE FIX, MEASURED RATHER THAN ASSUMED — three mutations, each run with a
    # `load()` in front of it because that is the only condition either defect appears under:
    #
    #   neither half          all three checks red, this block's guard first
    #   redirect only         the PRECEDENCE check still red, at the end of the rotation cases
    #   cache reset only      green
    #
    # So **the cache reset is the fix** and the redirect is a second wall. The middle row is
    # the interesting one and is why both are kept: the rotation cases below point `ENV_FILE`
    # at their own file, so a redirect here does not reach them — only an unpolluted
    # `_from_file` makes `get_live` honour the variable they set. The redirect earns its place
    # separately, by making the block hermetic no matter what any future edit does before it:
    # `_parse` answers `{}` for a missing path, so the real `.env` cannot be read here at all.
    #
    # The rotation cases move `ENV_FILE` again on top of this and restore what they found,
    # which is now the sentinel rather than the operator's own file.
    env_before = (envfile.ENV_FILE, set(envfile._from_file), envfile._loaded)
    envfile.ENV_FILE = Path(tempfile.gettempdir()) / "t7-export-fetch-no-such.env"
    envfile._from_file.clear()
    os.environ.pop(envfile.FROM_FILE_ENV, None)  # the third location; see `keys` above
    envfile._loaded = False

    try:
        with isolated_home() as home:
            httpd = capture_server.CaptureServer(("127.0.0.1", 0), QuietHandler)
            port = httpd.server_address[1]
            thread = _spawn_server(httpd)
            try:
                # THE FIXTURE COOKIE IS WHAT THIS BLOCK READS, ASSERTED BEFORE ANYTHING
                # FETCHES. Everything below sends a Cookie header to a stub and then reads
                # `stub["seen"]` back, so if the reader is answering out of the developer's
                # real `.env` the whole block is exercising the wrong secret — silently, and
                # only on the machine that has one. The setup above has the mechanism; this
                # is the one line that keeps the fix from quietly coming undone, and it is
                # first so a failure names the CAUSE instead of surfacing as two puzzling
                # cookie mismatches four hundred lines apart.
                checks.equal(
                    envfile.get_live("TCGPLAYER_STORE_COOKIE"),
                    cookie,
                    "the reader answers this block's own fixture cookie — `envfile._from_file`"
                    " is a process global, and any earlier `load()` over a real `.env` makes "
                    "`get_live` believe it owns the name and read the FILE past the variable "
                    "set here (D65: that value is a bearer instrument, and it was reaching "
                    "the stub)",
                )

                cards = [
                    (3, 1, "Dunsparce", "120/159", "normal"),
                    (3, 2, "Articuno ex", "161/159", None),
                ]
                run, _ = seam_run(checks, cards)
                directory = run.directory

                # ------------------------------------- THE BASELINE IS A HINTED POKEMON RUN
                #
                # AND IT HAS TO BE, BECAUSE `pokemon` CARRIES `export_needs_hint`. Every
                # fetch below this line is a fetch this block wants to SUCCEED — it is
                # testing the transport, the reuse, the receipt and the join seam, using
                # Pokemon as the stand-in for "a catalogued game". An unhinted Pokemon run
                # is refused before a socket opens now, so leaving the cards bare would
                # fail forty assertions about the transport with a message about set hints.
                #
                # THIS IS ALSO THE REALISTIC STATE: the owner's store holds 543 Pokemon
                # cards and 543 of them carry `ME01`. Unanimous is what a Pokemon run
                # looks like; the bare one is the defect, and it is asserted where the
                # refusal is built rather than assumed for a thousand lines here.
                def hint_run(run_dir, hinted):
                    """Give the first `hinted` of a run's cards a set hint, clear the rest."""
                    path = run_dir / pipeline_routes.run_files.IDENTIFICATIONS
                    payload = json.loads(path.read_text())
                    for at, key in enumerate(sorted(payload["cards"])):
                        payload["cards"][key].pop("set_hint", None)
                        if at < hinted:
                            payload["cards"][key]["set_hint"] = "SV09"
                    path.write_text(json.dumps(payload))

                def hint_cards(hinted):
                    """`hint_run` over THIS block's first run, which most checks here use."""
                    hint_run(directory, hinted)

                hint_cards(len(cards))
                whole = write_export(home / "whole.csv")
                stub["body"] = whole.read_bytes()

                # WHERE A FETCHED EXPORT LIVES SINCE D166: the GAME's own
                # directory under `inventory/.exports/`, store-wide, not the run's. Every
                # assertion below that used to read the run directory reads this instead,
                # which is the move — and `run_local()` is kept beside it so the two
                # locations can be told apart rather than conflated.
                exports_root = home / "inventory" / files.EXPORTS_DIRNAME

                def kept(game="pokemon"):
                    holder = exports_root / game
                    if not holder.is_dir():
                        return []
                    # THE SUFFIX IS PART OF THE FILTER, because the export's own scope note
                    # sits beside it carrying the same prefix. Matching on the prefix alone
                    # counts a file per export twice and reads as a dedupe that did not fire.
                    return sorted(
                        entry.name
                        for entry in holder.iterdir()
                        if entry.name.startswith(pipeline_routes.FETCHED_PREFIX)
                        and entry.name.endswith(".csv")
                    )

                def fetched_files(game="pokemon"):
                    return kept(game)

                def run_local():
                    return sorted(
                        entry.name
                        for entry in directory.iterdir()
                        if entry.name.startswith(pipeline_routes.FETCHED_PREFIX)
                    )

                def fetch(payload=None):
                    return request(
                        port,
                        "POST",
                        f"/pipeline/runs/{directory.name}/export",
                        payload=payload or {},
                    )

                # ------------------------------------------------ the transport refusals
                for mode, expected, label in (
                    (
                        "logon",
                        "tcg_session_expired",
                        "a session redirected to the login page refuses BY NAME rather than "
                        "following the redirect — an HTML login page parsed as a CSV is the "
                        "failure this exists to prevent, and it would have arrived as an "
                        "empty catalog blaming the export",
                    ),
                    (
                        "html200",
                        "tcg_session_expired",
                        "and a login page served as a 200 refuses the same way: the portal "
                        "does not have to redirect for the session to be the thing that is "
                        "wrong, so the body is read as well as the status",
                    ),
                    (
                        "waf",
                        "tcg_blocked",
                        "a 403 gets its own code, because the WAF declining this client and "
                        "the session expiring have different remedies — and one of them is "
                        "an environment variable this refusal names",
                    ),
                    (
                        "boom",
                        "tcg_unavailable",
                        "and a 5xx says it is TCGplayer's end rather than this one",
                    ),
                ):
                    stub["mode"] = mode
                    status, raw, _ = fetch()
                    checks.equal((status, error_code(raw)), (502, expected), label)
                checks.equal(
                    (fetched_files(), run_local()),
                    ([], []),
                    "and NOT ONE of those refusals left a file — in the game's directory or "
                    "in the run's. A directory accumulating a dead export per failed press "
                    "stops explaining itself, and the shared one has more readers to "
                    "confuse than the run directory ever had",
                )

                # ------------------------------------------------------- the good download
                stub["mode"] = "csv"
                status, raw, _ = fetch()
                body = json.loads(raw or b"{}")
                checks.equal(
                    (status, body.get("ok"), body.get("previous")),
                    (200, True, {"pokemon": {"file": "export.csv", "rows": 3, "skus": 3}}),
                    "the ordinary case: the export downloads, `exports_for` rules on it "
                    "before anything is joined, and the receipt carries what the last join "
                    "used — per game, its file, rows and SKUs — and refuses nothing on it",
                )
                checks.equal(
                    (body.get("skus"), body.get("games")),
                    (3, ["pokemon"]),
                    "and the report is in the terms the operator filters the portal in: how "
                    "many SKUs came back, and which game the file answers for off its own "
                    "Product Line cells rather than off its name",
                )
                # identity-follows-sku.md §3.2, fill point 1: THE SAME FETCH ALSO FOLDS ITS
                # ROWS INTO THE `skus` TABLE, in the same press that keeps the file — never a
                # second request. All three of `write_export`'s own seam SKUs land, and the
                # ordinary Pokemon SKU splits into a grade and a printing.
                sku_table = Store().read().skus.entries
                checks.ok(
                    all(sku in sku_table for sku in SEAM_SKUS),
                    "every SKU the fetch carried is in the table after the press, with no "
                    "second call",
                    f"table keys: {sorted(sku_table.keys())}",
                )
                if DUNSPARCE_SKU in sku_table:
                    dunsparce_row = sku_table[DUNSPARCE_SKU]
                    checks.equal(
                        (dunsparce_row.product_line, dunsparce_row.grade),
                        ("Pokemon", "Near Mint"),
                        "and the row carries the game's own Product Line cell and the grade "
                        "`store/skus.py:split_condition` reads off its own Condition cell",
                    )
                kept_now = fetched_files()
                checks.equal(
                    len(kept_now), 1, "exactly one file is kept, it is the one just fetched"
                )
                checks.equal(
                    kept_now[0] if kept_now else None,
                    body.get("file"),
                    "the response NAMES the file it wrote, which is what the join is then "
                    "handed — a fetch that kept a file the client could not name would be a "
                    "server-only capability",
                )
                checks.ok(
                    any(seen == cookie for seen in stub["seen"]),
                    "the cookie reached the socket — a fetch that quietly sent none would "
                    "look identical here against a stub that does not check it",
                )

                # ------------------------------------- THE OPSEC RULE, ASSERTED NOT ASSUMED
                leaked = sorted(
                    entry.name
                    for entry in directory.iterdir()
                    if entry.is_file() and cookie.encode() in entry.read_bytes()
                )
                checks.equal(
                    leaked,
                    [],
                    "and the session cookie is in NO file this run holds. It is a bearer "
                    "instrument, `.env` is the only place it lives, and a run directory is "
                    "the one thing here meant to be read later by somebody else",
                )

                # ------------------------------------------- the fetched file reaches join
                status, raw, _ = request(
                    port,
                    "POST",
                    f"/pipeline/runs/{directory.name}/join",
                    payload={"fetched": [kept_now[0]]},
                )
                checks.equal(
                    (status, json.loads(raw or b"{}").get("ok")),
                    (200, True),
                    "the join takes the fetched file BY NAME rather than by re-upload — the "
                    "server already holds the bytes, and sending a megabyte back through the "
                    "browser to arrive at them is not a step",
                )
                recorded = runs.open_run(directory).exports_by_game.get("pokemon")
                checks.equal(
                    recorded.name if recorded else None,
                    kept_now[0],
                    "and the manifest now records THAT file as what pokemon was joined "
                    "against, which is the seam: a route that fetched a file the join never "
                    "used would report success and change nothing",
                )

                # ------------------------------------------- IDENTICAL BYTES, ONE FILE
                #
                # The name put a one-second stamp BEFORE the digest, so no two fetches a
                # second apart ever composed the same name and a re-fetch of identical bytes
                # always added a copy — run `2026-08-31-box3-01` holds two byte-identical
                # 366 KB exports 29 seconds apart, while the comment above the name claimed
                # the opposite. The digest is looked up first now, and a hit IS the file.
                #
                # FORCED, AND THAT IS WHAT MAKES IT A DEDUPE TEST. Without `refresh` this
                # press would answer out of the file already on disk without opening a
                # socket — which is a different saving and would leave the dedupe itself
                # unexercised. Forcing the fetch is what puts identical bytes back through
                # the digest lookup, which is the thing being asserted.
                status, raw, _ = fetch({"refresh": True})
                body = json.loads(raw or b"{}")
                checks.equal(
                    (status, body.get("ok"), fetched_files(), body.get("file")),
                    (200, True, kept_now, kept_now[0]),
                    "a re-fetch of identical bytes lands on the file the run already holds "
                    "— still one file, and the receipt names it — rather than adding a "
                    "second copy under a later stamp",
                )
                checks.equal(
                    (body.get("previous") or {}).get("pokemon", {}).get("file"),
                    kept_now[0],
                    "and `previous` names that same file, because it is what the last join "
                    "used: the receipt says so rather than refusing over a comparison of a "
                    "file with itself",
                )

                # --------------------------------------------------- naming a file by hand
                for wanted, expected_status, expected, label in (
                    (
                        ["../../etc/passwd"],
                        400,
                        "fetched_invalid",
                        "a name that is not a fetched export refuses by SHAPE, so nothing "
                        "built from a request is ever joined onto a path",
                    ),
                    (
                        ["export-uploaded.csv"],
                        400,
                        "fetched_invalid",
                        "and an ordinary uploaded export cannot be named here either: only "
                        "a file THIS route wrote carries the prefix",
                    ),
                    (
                        [pipeline_routes.FETCHED_PREFIX + "19700101-000000.csv"],
                        404,
                        "no_such_file",
                        "a well-shaped name for a file the run does not hold is a 404 — "
                        "which is exactly what a client holding the name from a fetch that "
                        "later refused would send",
                    ),
                    (
                        [],
                        400,
                        "fetched_invalid",
                        "and an EMPTY list is refused rather than read as `use the old "
                        "file`, the rule `exports` already follows: a selection that failed "
                        "to send must not silently become the previous answer",
                    ),
                ):
                    status, raw, _ = request(
                        port,
                        "POST",
                        f"/pipeline/runs/{directory.name}/join",
                        payload={"fetched": wanted},
                    )
                    checks.equal(
                        (status, error_code(raw)), (expected_status, expected), label
                    )

                # ------------------------------------------- A NARROWER FILE IS REPORTED
                #
                # D65's delta guard refused this file: Dunsparce has a Near Mint row and a
                # Near Mint Reverse Holofoil row, and a file carrying only the first turns it
                # into a number the CATALOG decides (D3 rung 2). Retired 2026-09-02 (D65,
                # amended): D65 names the scope, so the positive check is the whole guard,
                # and the delta refused every run's FIRST fetch by construction. What the
                # receipt keeps is the comparison — the last joined export's rows beside this
                # one's — so the narrowing is visible without a refusal in the way.
                source = tcgcsv.read_export(FIXTURE_EXPORT)
                by_sku = source.by_sku()
                thinner = home / "thinner.csv"
                tcgcsv.write_csv(
                    thinner, source.header, [by_sku[DUNSPARCE_SKU], by_sku[ARTICUNO_SKU]]
                )
                stub["body"] = thinner.read_bytes()
                status, raw, _ = fetch({"refresh": True})
                body = json.loads(raw or b"{}")
                checks.equal(
                    (status, body.get("ok")),
                    (200, True),
                    "an export narrower than the one this run was last joined against is "
                    "KEPT — nothing refuses on the comparison any more, because the scope "
                    "was named and the file is checked for that instead",
                )
                checks.equal(
                    len(fetched_files()),
                    2,
                    "and different bytes get a name of their own beside the earlier file: "
                    "the digest lookup finds identical bytes and nothing else",
                )
                checks.equal(
                    (
                        body.get("rows"),
                        (body.get("previous") or {}).get("pokemon", {}).get("rows"),
                    ),
                    (2, 3),
                    "and the receipt states the delta the guard used to refuse on — two rows "
                    "now against the three the last join used — as information the operator "
                    "reads rather than a wall they press through",
                )

                # ------------------------------------ a first fetch has nothing earlier
                stub["body"] = whole.read_bytes()
                bare = runs.create("t7-unjoined")
                bare.write_identifications(identifications_for(cards))
                hint_run(bare.directory, len(cards))
                status, raw, _ = request(
                    port, "POST", f"/pipeline/runs/{bare.directory.name}/export", payload={}
                )
                body = json.loads(raw or b"{}")
                checks.equal(
                    (status, body.get("ok"), body.get("previous")),
                    (200, True, {}),
                    "a run with no previous export reports NONE rather than refusing — a run "
                    "directory is new per run, so `export_unverified` fired on every run's "
                    "first fetch and cost each one an acknowledgement and a second download "
                    "of the same file (D65, amended 2026-09-02)",
                )

                # ------------------------------ THE GATE IS WHAT PROTECTS THE CREDENTIAL
                #
                # `capture_server.py`'s CSRF paragraph used to justify itself with "there
                # are no credentials in this product", and D65 falsified that half: this
                # route spends the owner's TCGplayer session. The comment is corrected
                # there; this is the assertion it now leans on. A page in another tab must
                # not be able to make this server spend that session, and the refusal has
                # to land BEFORE the cookie is read — which is what `_dispatch` doing the
                # origin check ahead of the handler buys, and why the export route carries
                # no check of its own.
                stub["seen"] = []
                status, raw, _ = request(
                    port,
                    "POST",
                    f"/pipeline/runs/{directory.name}/export",
                    origin="https://evil.example",
                    payload={},
                )
                checks.equal(
                    (status, error_code(raw)),
                    (403, "origin_not_allowed"),
                    "a POST from an origin this server does not know is refused — the route "
                    "that spends the owner's marketplace session is behind the same gate as "
                    "the hard delete, and weakening SAFE_METHODS is a bigger decision than "
                    "it was before this route existed",
                )
                checks.equal(
                    stub["seen"],
                    [],
                    "and the cookie was never read for it: the gate is in `_dispatch`, "
                    "ahead of the handler, so a refused request reaches nothing that could "
                    "spend a credential",
                )

                # ------------------------------------- a run that cannot answer for itself
                #
                # A 500 IS THE ONE ANSWER THIS ROUTE MAY NOT GIVE. `exports_for` reaches
                # the run's identifications and the live store to learn which games it
                # holds, and every way that can fail — no identifications yet, an
                # unregistered game, an unreadable store — arrives here as a `RunError`
                # rather than as a value. Caught and named, because a traceback on the
                # screen is the one refusal an operator cannot act on.
                empty = runs.create("t7-no-idents")
                status, raw, _ = request(
                    port, "POST", f"/pipeline/runs/{empty.directory.name}/export", payload={}
                )
                checks.equal(
                    (status, error_code(raw)),
                    (409, "export_refused"),
                    "a run with no identifications refuses by name and carries the "
                    "command's own sentence — `run banchi identify first` — rather than "
                    "letting a RunError out as a 500 with a traceback in it",
                )
                checks.equal(
                    [
                        entry.name
                        for entry in empty.directory.iterdir()
                        if entry.name.startswith(pipeline_routes.FETCHED_PREFIX)
                    ],
                    [],
                    "and it keeps nothing either, which is the rule every refusal here "
                    "follows: a refusal tears down what it built",
                )

                # ---------------------------------------------------------- the wrong file
                before = fetched_files()
                stub["body"] = (
                    Path(FIXTURE_EXPORT).parent / "riftbound_export_untouched.csv"
                ).read_bytes()
                status, raw, _ = fetch({"refresh": True})
                checks.equal(
                    (status, error_code(raw)),
                    (409, "export_wrong_game"),
                    "an export for a game this run holds no card of is refused by name — the "
                    "category this process asked for came back carrying another product "
                    "line, which is a registry or endpoint fault rather than a file to join "
                    "against",
                )
                checks.equal(
                    len(fetched_files()),
                    len(before),
                    "and that refusal keeps nothing either",
                )
                checks.equal(
                    fetched_files(),
                    before,
                    "and the files the earlier GOOD fetches wrote survive it untouched — a "
                    "refusal deletes only what it built, never a recorded export",
                )
                message = str(
                    (json.loads(raw or b"{}").get("error") or {}).get("message") or ""
                )
                checks.ok(
                    "pokemon" in message
                    and "Riftbound League of Legends Trading Card Game" in message
                    and "Pricing tab" not in message,
                    "and the sentence names the game that was asked for and the product line "
                    "that arrived, and sends nobody to the Pricing tab — since D65 the "
                    "category is named by this process, so the portal's saved filter is not "
                    "what is wrong",
                    message[:400],
                )
                # --------------------------- THE VOCABULARY THE CAPTURE SCREEN OFFERS
                #
                # `GET /tcg/sets` (D65). The capture screen is the RIG, and D19 measures its
                # cadence in milliseconds — so the property worth asserting is not that this
                # answers, but that it answers 200 WITH AN EMPTY LIST when it cannot, rather
                # than refusing. A hint field that would not open because an autocomplete
                # failed would be a worse product than one with no autocomplete.
                status, raw, _ = request(port, "GET", "/tcg/sets?game=pokemon")
                body = json.loads(raw or b"{}")
                checks.equal(
                    (status, body.get("game")),
                    (200, "pokemon"),
                    "the set vocabulary answers 200 for a game that has a category",
                )
                checks.equal(
                    [row["name"] for row in body.get("sets") or []],
                    ["SV09: Journey Together"],
                    "and it drops the portal's `All Set Names` row, which is a filter option "
                    "rather than a set and would be offered as one",
                )
                status, raw, _ = request(port, "GET", "/tcg/sets?game=misc")
                body = json.loads(raw or b"{}")
                checks.equal(
                    (status, body.get("sets"), body.get("reason")),
                    (200, [], "no_category"),
                    "a game with no TCGplayer category answers 200 with an empty list and a "
                    "reason — never a refusal, because this is drawn on the rig's own screen "
                    "and a capture must not stop for a missing convenience",
                )
                status, raw, _ = request(port, "GET", "/tcg/sets?game=not-a-game")
                body = json.loads(raw or b"{}")
                checks.equal(
                    (status, body.get("sets")),
                    (200, []),
                    "and a game the registry does not know answers the same 200 and an empty "
                    "list — `game_registry.get` raises `UnknownGame`, and it was a 500",
                )

                # ------------------------------ A TCGPLAYER THAT TAKES THE CALL AND SAYS NOTHING
                #
                # The two reads that ask for the set list hold one of the few read places while
                # they wait, so they give up in seconds. A download and an upload keep the long
                # limit. No time passes here: the send is a stand-in that answers as a silent
                # socket does, and records the limit each call carried.
                limits = []

                def silent(request, *, timeout, dropped, **_kwargs):
                    limits.append(timeout)
                    raise dropped()

                def asked_of_silent_portal(path):
                    limits.clear()
                    status, raw, _ = request(port, "GET", path)
                    return status, json.loads(raw or b"{}")

                with mock.patch.object(tcg_export.portal_http, "send", silent), \
                        mock.patch.dict(pipeline_routes._SETS_CACHE, clear=True):
                    for label, path in (
                        ("the set list", "/tcg/sets?game=pokemon"),
                        ("the scope of a run", f"/pipeline/runs/{directory.name}/scope"),
                    ):
                        status, body = asked_of_silent_portal(path)
                        said = str(body.get("message") or "")
                        checks.equal(
                            (status, body.get("reason")), (200, "tcg_unreachable"),
                            f"{label} answers that TCGplayer could not be reached",
                        )
                        checks.ok(
                            bool(limits) and all(0 < limit <= 10 for limit in limits),
                            f"{label} gives up on a silent TCGplayer in ten seconds or less",
                            f"limits used: {limits}",
                        )
                        checks.ok(
                            bool(limits) and bool(re.search(rf"\b{limits[0]:g}(\.0)?\s?(s\b|second)", said))
                            and "120s" not in said,
                            f"{label}: the refusal names the limit that was used",
                            f"limits used: {limits}, message: {said!r}",
                        )
                    for label, call in (
                        ("a live download", tcg_export.fetch_live),
                        ("an export request", lambda: tcg_export._post_export({"filters": {}})),
                    ):
                        limits.clear()
                        _, caught = attempt(call)
                        checks.equal(
                            (limits, "120s" in str(caught)), ([120], True),
                            f"{label} keeps the long limit, and says so",
                        )

                # ------------------------------ THE HINT VOCABULARY IS NOT TCGPLAYER'S
                #
                # `match_sets` DIRECTLY, because it is pure and the interesting inputs are the
                # ones the store does not happen to hold. Two vocabularies name one set: the
                # operator types the community code and TCGplayer publishes its own name, and
                # NO STRING RULE BRIDGES THEM — `MEG` is not a prefix, an initialism or a
                # colon-token of `ME01: Mega Evolution`. Measured against the live category
                # list before the alias table existed: `OGN`, `MEG`, `TEF` and `JTG` all
                # resolved to nothing and silently widened to every set in the category.
                catalog_sets = [
                    {"Text": "All Set Names", "Value": "0"},
                    {"Text": "SV09: Journey Together", "Value": "4242"},
                    {"Text": "Origins", "Value": "77"},
                    {"Text": "Origins: Proving Grounds", "Value": "78"},
                ]
                aliases = {"JTG": "SV09"}
                for hint, expected, label in (
                    (
                        "SV09",
                        (4242,),
                        "a TCGplayer-style code resolves by SHAPE and needs no alias — the "
                        "name's own token before the colon",
                    ),
                    (
                        "JTG",
                        (4242,),
                        "and the community code resolves only through the table, which is "
                        "why the table exists rather than a cleverer rule",
                    ),
                    (
                        "Origins",
                        (77,),
                        "an exact name beats the prefix it shares with its own sub-set — "
                        "`Origins` against `Origins: Proving Grounds`, which is why "
                        "substring is not one of the rules",
                    ),
                ):
                    got, _ = tcg_export.match_sets([hint], catalog_sets, aliases)
                    checks.equal(got, expected, label)

                widened_ids, widened_missed = tcg_export.match_sets(
                    ["ZZZ"], catalog_sets, aliases
                )
                checks.equal(
                    (widened_ids, widened_missed),
                    ((), ("ZZZ",)),
                    "a hint nothing matches resolves to NO set and is reported unresolved, "
                    "so the fetch widens to the whole category — slower, larger and correct, "
                    "where guessing a set the box is not in would not be",
                )

                # ------------------------------ THE SCOPE THE RUN IMPLIES IS THE SCOPE SENT
                #
                # D65's whole claim in one assertion. The export is no longer whatever the
                # portal's saved filter last was: this process NAMES a category and a set,
                # and what makes the file complete within scope by construction is that the
                # request said so. Read off the POST body the stub recorded, because a
                # response that merely looks right proves nothing about what was asked for.
                stub["mode"] = "csv"
                stub["body"] = whole.read_bytes()
                stub["posted"] = []
                fetch({"refresh": True})
                sent = json.loads(
                    urllib.parse.parse_qs(stub["posted"][-1])["model"][0]
                ) if stub["posted"] else {}
                checks.equal(
                    sent.get("CategoryId"),
                    "3",
                    "the run's game decides the category, and it travels as the STRING the "
                    "portal wants — an integer here answers `System Error`, a 200 carrying "
                    "an HTML page that reads exactly like a rejected cookie",
                )
                checks.equal(
                    sent.get("SetNameIds"),
                    ["4242"],
                    "and the run's own cards decide the SET — this box is unanimous, so the "
                    "request names the one set rather than the category. This asserted the "
                    "widening (`['0']`, the portal's all-sets row) while the baseline run "
                    "here carried no hint; the baseline is unanimous now, because Pokemon "
                    "has to be, and both the widening and the `0` convention are asserted "
                    "below where the hint rules are what is under test",
                )
                checks.equal(
                    (
                        sent.get("MyInventory"),
                        sent.get("PrintingIds"),
                        sent.get("ExcludeListos"),
                    ),
                    (False, ["0"], True),
                    "and THREE fields are never negotiable, asserted on the wire rather than "
                    "in the literal: the CATALOG rather than the operator's current "
                    "listings; All Printings, because a number stocked in several finishes "
                    "must arrive with all of them or D3 rung 2 decides it from whichever "
                    "survived; and listings-with-photos EXCLUDED, which is the owner's "
                    "standing instruction and the one of the three that nothing downstream "
                    "could ever catch — D65 measured `Photo URL` empty in every export, "
                    "filtered and unfiltered, so a wrong value here is invisible in the file "
                    "it narrows (D76)",
                )

                # ------------------- A HINT IS EVIDENCE ABOUT ITS OWN CARD AND NO OTHER
                #
                # D76, AND THE DEFECT IT IS NAMED FOR. D65 gathered the hints that EXISTED
                # and never counted the cards carrying none, so a box sorted by rarity with
                # one set hint on one card scoped the whole export to that one set — and
                # every unhinted card queued `no_catalog_row` behind a fetch that reported
                # success and a positive check that PASSED, because the set asked for did
                # arrive. Measured on the owner's own Riftbound box, and reproduced on a
                # synthetic 200-card run before the fix: `SetNameIds` came back `["77"]`.
                #
                # ASSERTED OFF THE POST BODY, never off the response: a fetch that answers
                # with the right file proves nothing about what was asked for, and asking
                # for too little is precisely the failure that still returns a valid CSV.
                # `hint_cards` and `identifications` are hoisted to the top of this block —
                # the baseline fetch needed them, because an unhinted Pokemon run no longer
                # reaches a socket.

                def sent(payload=None):
                    """What went out on the wire for this scope. ALWAYS FORCES THE FETCH.

                    EVERY CHECK BELOW IS ABOUT THE REQUEST, so it must make one. A press whose
                    game already holds a covering export answers without opening a socket
                    (D166), and a wide file covers every narrower scope — so
                    without `refresh` these would read the LAST request's body, or no body at
                    all, and report it as the scope this run implies. Which is the same class
                    of error as an outcome assertion that cannot see a saving, pointed the
                    other way: here the saving would hide the assertion.
                    """
                    stub["mode"] = "csv"
                    stub["body"] = whole.read_bytes()
                    stub["posted"] = []
                    asking = dict(payload or {})
                    asking["refresh"] = True
                    fetch(asking)
                    return json.loads(
                        urllib.parse.parse_qs(stub["posted"][-1])["model"][0]
                    ) if stub["posted"] else {}

                hint_cards(2)
                checks.equal(
                    sent().get("SetNameIds"),
                    ["4242"],
                    "a box where EVERY card carries a hint and the hint resolves still "
                    "narrows to that set — D65's saving is intact, and D76 narrows the "
                    "condition rather than removing it",
                )
                # D76'S WIDENING IS STILL PROVED, AND IT IS PROVED WITH THE HINT REQUIREMENT
                # HELD OFF.
                #
                # `pokemon` carries `export_needs_hint` now, so the two runs below REFUSE on
                # this game rather than widening — which is the whole point of that field and
                # is asserted directly after this. But D76's defect is about the WIDENING
                # rule, which every game without the field still uses, and an assertion
                # deleted because one game stopped reaching it is coverage silently dropped.
                # So the flag is lifted for exactly these two, the way `MAX_BYTES` is lowered
                # further down rather than a 32 MB body being put through the harness: read
                # off the module at call time, restored in `finally`.
                # `pipeline_routes` holds this module as `game_registry` and looks the name
                # up on it per call, so patching the module attribute here is what the route
                # actually reads — the same indirection `MAX_BYTES` is lowered through.
                was_needs = games.export_needs_hint
                games.export_needs_hint = lambda key: False
                try:
                    hint_cards(1)
                    checks.equal(
                        sent().get("SetNameIds"),
                        ["0"],
                        "and one hinted card among unhinted ones widens to the whole "
                        "category. This is the defect: the hints describe part of the box, a "
                        "filter built from them cuts the export to that part, and every card "
                        "outside it queues no_catalog_row behind a fetch that reported "
                        "success",
                    )
                    hint_cards(0)
                    checks.equal(
                        sent().get("SetNameIds"),
                        ["0"],
                        "a box with no hint at all widens, as it always did",
                    )
                finally:
                    games.export_needs_hint = was_needs

                # ------------- AND A GAME THAT CANNOT AFFORD THE WIDENING REFUSES INSTEAD
                #
                # THE CLIFF, CLOSED AT THE CAUSE. Measured 2026-09-12: the whole Pokemon
                # category is 32,629,598 B, 24% of `MAX_BYTES`,
                # against 238,482 B for the one set the owner's 543 Pokemon cards name. D76
                # held that a widening is always safe; here it downloads 137 times the bytes,
                # and D76's own unanimity rule means ONE unhinted card reaches it. So the two
                # runs above, which widen on any other game, are refused on this one.
                #
                # BOTH DIRECTIONS, AND THE SAME CARDS IN EACH. A refusal that never fires and
                # a refusal that always fires both leave an outcome assertion green, so the
                # unanimous run is asserted to pass THROUGH this immediately below — the
                # `["4242"]` narrowing at the top of this block is that same proof off the
                # wire. The only thing that differs between the two is which cards carry a
                # hint.
                for hinted, code, phrase, label in (
                    (
                        0,
                        "export_needs_set_hint",
                        "none of its 2 cards carries one",
                        "a Pokemon run where NO card names its set is refused before a "
                        "socket is opened, and the sentence counts the cards rather than "
                        "naming the rule",
                    ),
                    (
                        1,
                        "export_needs_set_hint",
                        "1 of its 2 do not",
                        "and so is the partial box, which is the case that matters: one "
                        "unhinted card is the whole difference between a 238 KB fetch and a "
                        "32.6 MB one, because unanimity is what D76 narrows on",
                    ),
                ):
                    hint_cards(hinted)
                    before_posts = len(stub["posted"])
                    status, raw, _ = fetch({"refresh": True})
                    message = str(
                        (json.loads(raw or b"{}").get("error") or {}).get("message") or ""
                    )
                    checks.equal(
                        (status, error_code(raw), phrase in message, len(stub["posted"])),
                        (409, code, True, before_posts),
                        label,
                    )
                    checks.equal(
                        (
                            "32.6 MB" in message,
                            "24% of the 128 MB" in message,
                            "Manage" in message and "Set Claims" in message,
                            "Manage box" in message,
                        ),
                        (True, True, True, False),
                        "and it carries the three things a refusal owes: what the widening "
                        "would have weighed, how close that is to the ceiling the download "
                        "is refused past, and the screen that sets the hint on the cards "
                        "that lack one — a refusal with no way forward strands the cards it "
                        "protects",
                    )

                # AND THE PREVIEW DRAWS IT RATHER THAN FAILING ON IT. One refusal, two
                # behaviours: `POST .../export` is a 409 that spends nothing, and
                # `GET .../scope` — which presses nothing by construction — reports the same
                # code as DATA with the counts still drawn beside it, because that route
                # already reads a `PipelineRefusal` that way (D76). This is where the
                # operator meets it, ahead of the money gate.
                status, raw, _ = request(
                    port, "GET", f"/pipeline/runs/{directory.name}/scope"
                )
                preview = json.loads(raw)
                checks.equal(
                    (
                        status,
                        preview["reason"],
                        preview["asked"],
                        "32.6 MB" in str(preview["message"]),
                        [g["unhinted"] for g in preview["games"] if g["game"] == "pokemon"],
                    ),
                    (200, "export_needs_set_hint", None, True, [1]),
                    "the press-nothing preview answers 200 and DRAWS the refusal — the code, "
                    "the sentence with the width in it, and the unhinted count still on the "
                    "game row — so the operator reads it on the screen that costs nothing "
                    "rather than discovering it by pressing the one that would",
                )

                # AND THE OPERATOR STILL OUTRANKS IT, WHICH IS WHY NOTHING IS EVER STRANDED.
                # D76's three voices are unchanged: `chosen_by` is the whole predicate, and it
                # is `cards` only where the CARDS under-specified the scope. Somebody asking
                # for the category is making a claim about the box, and this refusal has no
                # opinion about that — it exists to stop the machine widening on a guess, not
                # to stop a person.
                checks.equal(
                    sent({"scope": "category"}).get("SetNameIds"),
                    ["0"],
                    "an operator asking for `category` on the same unhinted run fetches it — "
                    "the refusal reads the cards' silence, never the operator's word, so the "
                    "escape hatch D76 already published is the reason a refused run is never "
                    "a stranded one",
                )
                checks.equal(
                    sent({"set_ids": [4242]}).get("SetNameIds"),
                    ["4242"],
                    "and naming the sets outright narrows it on a run with no hint at all, "
                    "which is the second half of the same override",
                )

                # ------------------- THE SECOND DOCUMENT: THE OPERATOR'S OWN LIVE LISTINGS
                #
                # D104, AND EVERY VALUE HERE WAS MEASURED RATHER THAN DESIGNED. The first build
                # guessed a filtered POST with `MyInventory: True` and `CategoryId: "0"`, on the
                # reasoning that `"0"` is the portal's all-row everywhere else. It is not: the
                # category select is the ONE field on that form with no `0=All` option, and the
                # portal answered the guess with a valid CSV header and ZERO rows. Measured
                # against the owner's account: `CategoryId: "0"` → 0 rows, `"3"` → 333.
                #
                # The real request came off the portal's own `Export From Live` button, whose
                # tooltip reads "Export your entire Live inventory":
                #     GET /Admin/Pricing/DownloadMyExportCSV?type=Pricing&exportLowestListingNotMe=true
                stub["mode"] = "csv"
                stub["got"] = []
                stub["live_body"] = whole.read_bytes()
                answer = pipeline_routes.do_live_export()
                asked = urllib.parse.parse_qs(
                    urllib.parse.urlparse(stub["got"][-1]).query
                ) if stub["got"] else {}

                checks.equal(
                    (asked.get("type"), asked.get("exportLowestListingNotMe")),
                    (["Pricing"], ["true"]),
                    "THE LIVE DOWNLOAD'S TWO QUERY PARAMETERS, ON THE WIRE. `type=Pricing` is "
                    "the LIVE tab rather than Staged — a different document, and the one D87 "
                    "reconciles the store against, so this value decides what `live` means for "
                    "every SKU",
                )
                checks.equal(
                    sorted(k for k in asked if k not in ("type", "exportLowestListingNotMe")),
                    [],
                    "AND NOTHING ELSE. A live inventory has no scope: no category, no sets, no "
                    "conditions, no `MyInventory`. Every narrowing this request could carry is "
                    "a way for it to come back silently short",
                )
                checks.ok(
                    answer["fetched"].startswith(pipeline_routes.LIVE_PREFIX)
                    and answer["fetched"].endswith(".csv"),
                    "the file is KEPT and NAMED, so both consumers can act on one reading "
                    "rather than two downloads taken minutes apart",
                )
                checks.ok(
                    (files.inventory_dir() / pipeline_routes.LIVE_DIR / answer["fetched"]).is_file(),
                    "and it is on disk under a name `_open_live_export` will accept",
                )
                # identity-follows-sku.md §3.2, fill point 2: the live export folds into the
                # `skus` table in the SAME transaction as the readings replace above it, no
                # second write.
                live_sku_table = Store().read().skus.entries
                checks.ok(
                    all(sku in live_sku_table for sku in SEAM_SKUS),
                    "the live export's own SKUs are in the table too, through the identical "
                    "fold the Filtered Export used",
                    f"table keys: {sorted(live_sku_table.keys())}",
                )

                # THE SILENT FAILURE, MADE LOUD. This endpoint answers a request it cannot
                # satisfy with a well-formed 216-byte header and no rows — measured, on the
                # owner's account. Unrefused, that is a lens drawing an empty live inventory
                # and a reconcile writing `live: 0` across the store.
                stub["got"] = []
                stub["live_body"] = whole.read_bytes().splitlines()[0] + b"\r\n"
                try:
                    pipeline_routes.do_live_export()
                    checks.ok(False, "a header-only export refuses", "it reported success")
                except pipeline_routes.PipelineRefusal as refusal:
                    checks.equal(
                        refusal.code,
                        "tcg_export_empty",
                        "AN EXPORT WITH NO ROWS IS REFUSED AND NOT REPORTED. A store with "
                        "listings does not answer nothing, and unlike the filtered endpoint "
                        "this one does not announce a bad request with `System Error` — it "
                        "answers emptily, which is why the refusal has to be here",
                    )
                stub["live_body"] = whole.read_bytes()

                # ------------------------------------- A DISK THAT FILLS WHILE A FILE IS WRITTEN
                #
                # The kernel's file-size limit cuts the write partway, the way a full volume does.
                # The newest live export is what Pricing reads, so a cut one must never be it.
                live_dir = files.inventory_dir() / pipeline_routes.LIVE_DIR

                def live_files():
                    return {entry.name: entry.read_bytes() for entry in live_dir.iterdir()}

                held_files = live_files()
                held_reading = pipeline_routes._newest_live_listing()
                try:
                    with full_disk(100):
                        pipeline_routes.do_live_export()
                    failed = False
                except (OSError, pipeline_routes.PipelineRefusal):
                    failed = True
                checks.ok(failed, "a live read the disk cannot hold is a failure, not a success")
                checks.equal(
                    {name: len(body) for name, body in live_files().items()},
                    {name: len(body) for name, body in held_files.items()},
                    "a full disk leaves the live folder as it was: no empty or cut export, no temporary file",
                )
                checks.ok(
                    bool(held_reading[1]) and pipeline_routes._newest_live_listing() == held_reading,
                    "Pricing still reads the live figures of the last good export",
                    "rows before %d, after %d" % (len(held_reading[1]), len(pipeline_routes._newest_live_listing()[1])),
                )
                for name in set(live_files()) - set(held_files):
                    (live_dir / name).unlink()
                for name, body in held_files.items():
                    (live_dir / name).write_bytes(body)

                priced = home / "full-disk-run"
                priced.mkdir()
                priced_run = types.SimpleNamespace(path=lambda name: priced / name)
                at = 1_700_000_000
                pricing = cmd_join.write_pricing_table(priced_run, {"skus": {"old": "x" * 300}}, at=at)
                held = pricing.read_bytes()
                try:
                    with full_disk(100):
                        cmd_join.write_pricing_table(priced_run, {"skus": {"new": "y" * 300}}, at=at + 60)
                    failed = False
                except OSError:
                    failed = True
                checks.ok(failed, "a pricing table the disk cannot hold is a failure")
                checks.equal(
                    (len(pricing.read_bytes()), int(pricing.stat().st_mtime), sorted(p.name for p in priced.iterdir())),
                    (len(held), at, [pricing.name]),
                    "a full disk leaves the old pricing table whole, with its own time, and nothing beside it",
                )
                cmd_join.write_pricing_table(priced_run, {"skus": {"new": "y"}}, at=at + 60)
                checks.equal(
                    (json.loads(pricing.read_text()), int(pricing.stat().st_mtime)),
                    ({"skus": {"new": "y"}}, at + 60),
                    "with room again the new table replaces it, dated at the time the join gave",
                )

                # -------------------------------------- THE GAME'S OWN RULE, AND THE OPERATOR
                checks.equal(
                    (games.export_scope("riftbound"), games.export_scope("pokemon")),
                    ("category", "sets"),
                    "the registry carries the per-game rule: riftbound's whole English "
                    "catalogue is one 10078-row file and has nothing a set filter would buy, "
                    "and Pokemon's whole category is not measured so it still narrows",
                )
                checks.equal(
                    games.export_scope("nobody_registered_this"),
                    games.DEFAULT_EXPORT_SCOPE,
                    "and a game outside the registry answers the DEFAULT rather than raising "
                    "— unlike `games.get`, because the question is how wide to ask rather "
                    "than what a card is, and the safe answer to the first is the wider one",
                )

                hint_cards(2)
                checks.equal(
                    sent({"scope": "category"}).get("SetNameIds"),
                    ["0"],
                    "the operator widens a box the cards would have narrowed — `scope` is "
                    "the axis, and asking for more than the inference is always safe",
                )
                hint_cards(0)
                checks.equal(
                    sent({"set_ids": [4242]}).get("SetNameIds"),
                    ["4242"],
                    "and ticking sets by hand narrows a box that carries no hint at all. A "
                    "hint is a guess about one card; a person ticking a set is making the "
                    "claim about the BOX that the inference was trying to reconstruct",
                )
                status, raw, _ = fetch({"set_ids": [999999]})
                checks.equal(
                    (status, error_code(raw)),
                    (400, "set_ids_unknown"),
                    "a set id the portal's own category does not publish is refused HERE, "
                    "because the portal answers a body it cannot read with a 200 carrying "
                    "its System Error page — which reads exactly like a rejected cookie",
                )
                status, raw, _ = fetch({"scope": "everything"})
                checks.equal(
                    (status, error_code(raw)),
                    (400, "scope_invalid"),
                    "and an axis that is not one of the two is refused by name rather than "
                    "falling through to the game's rule, which would silently answer a "
                    "different question from the one asked",
                )

                # ------------------------------- THE LEVER'S POSITION, BEFORE IT IS PULLED
                #
                # `GET .../scope` (D76). The receipt named the scope AFTER the file was on
                # disk, so the one moment an operator could correct a wrong scope was the one
                # moment it was not on screen. FREE and it presses nothing — asserted by the
                # POST count, because "it did not fetch" is the property, not a side effect.
                hint_cards(1)
                stub["posted"] = []
                status, raw, _ = request(
                    port, "GET", f"/pipeline/runs/{directory.name}/scope"
                )
                body = json.loads(raw or b"{}")
                checks.equal(
                    (status, stub["posted"]),
                    (200, []),
                    "the scope preview answers 200 and POSTs nothing — it reads the run and "
                    "the portal's set list, and never asks for a file",
                )
                checks.equal(
                    [(g["game"], g["cards"], g["hinted"], g["policy"]) for g in body["games"]],
                    [("pokemon", 2, 1, "sets")],
                    "and it publishes the evidence the rule reads — how many cards, how many "
                    "carry a hint, and this game's own rule — which is the fact that was "
                    "invisible while one hinted card could scope a whole box's export",
                )
                # THE VOICE AND THE REASON, READ WITH THE HINT REQUIREMENT HELD OFF. On
                # `pokemon` this exact run is now refused `export_needs_set_hint` and `asked`
                # comes back null — asserted where that refusal is built. What is under test
                # HERE is that a widening still NAMES its voice, which is the half of D76
                # every game without the field still relies on, so the flag is lifted rather
                # than the assertion weakened to whichever shape the code happens to produce.
                was_needs = games.export_needs_hint
                games.export_needs_hint = lambda key: False
                try:
                    status, raw, _ = request(
                        port, "GET", f"/pipeline/runs/{directory.name}/scope"
                    )
                    asked_now = json.loads(raw or b"{}")["asked"]
                finally:
                    games.export_needs_hint = was_needs
                checks.equal(
                    (asked_now["scope"], asked_now["reason"]),
                    ("category", "partial_hints"),
                    "and it says WHICH of the three voices chose the scope and why, in the "
                    "same shape the fetch's own receipt carries — a scope is only "
                    "correctable by somebody who can see what decided it",
                )
                # BACK TO THE HINTED BASELINE, because everything below this fetches for
                # real. This line used to clear the hints; on a game that needs one that
                # leaves every fetch in the next two sections refused.
                hint_cards(len(cards))

                # ================= THE EXPORT IS A PROPERTY OF THE GAME (D166)
                #
                # EVERY ASSERTION IN THIS SECTION THAT MATTERS COUNTS REQUESTS, AND THAT IS
                # DELIBERATE. PR A's arm 9 is the lesson: deleting its work-saving gate left
                # every other assertion green, because the old path and the new one agree on
                # every OUTCOME and differ only in the work done to reach them. A reuse and a
                # fetch here produce the same file, the same rows, the same SKUs, the same
                # receipt figures and the same join — so an outcome assertion can say nothing
                # at all about whether the socket was opened. `stub["posted"]` is the counter.
                # BYTES OF ITS OWN, so every count below is a DELTA this block caused rather
                # than a total the sections above happen to have reached. An absolute count
                # here reads as a dedupe failure the moment another case adds a file.
                stub["mode"] = "csv"
                mine = home / "one-sku.csv"
                tcgcsv.write_csv(mine, source.header, [by_sku[DUNSPARCE_SKU]])
                stub["body"] = mine.read_bytes()

                def posts():
                    return len(stub["posted"])

                # --------------------------------------- the file leaves the run directory
                before_posts, before_kept = posts(), len(kept())
                status, raw, _ = fetch({"refresh": True})
                first = json.loads(raw)
                checks.equal(
                    (status, first["ok"], posts() - before_posts),
                    (200, True, 1),
                    "a fetch of bytes nothing on disk carries opens exactly one socket",
                )
                checks.equal(
                    (len(kept()) - before_kept, first["file"] in kept()),
                    (1, True),
                    "and the file lands in `inventory/.exports/<game>/` — the export is a "
                    "property of the GAME, and a per-run copy is what made the dedupe below "
                    "blind to its own siblings",
                )
                checks.equal(
                    run_local(),
                    [],
                    "and NOT in the run directory, which is the whole move: five "
                    "byte-identical 1,733,052 B copies landed in five run directories in "
                    "eighteen seconds on the owner's store because each run deduped against "
                    "itself alone",
                )
                checks.equal(
                    Path(first["store"]).name,
                    "pokemon",
                    "and the receipt says where it went, because a client that built a "
                    "download path out of the run's name would otherwise break in silence",
                )

                # ------------------------------ A SECOND RUN OF THE SAME GAME OPENS NOTHING
                #
                # THE MEASUREMENT THIS IS BUILT FOR. Re-joining the owner's store meant
                # pressing Fetch once per run: seven presses over nine minutes, five of them
                # eighteen seconds apart, every one asking TCGplayer for bytes the machine
                # already held. Store-wide the real rules produce TWO requests for that whole
                # store — one per game — and this is the arm that makes that true.
                second, _ = seam_run(checks, cards)
                hint_run(second.directory, len(cards))
                before_posts = posts()
                status, raw, _ = request(
                    port,
                    "POST",
                    f"/pipeline/runs/{second.directory.name}/export",
                    payload={},
                )
                reuse = json.loads(raw)
                checks.equal(
                    (status, reuse["ok"], reuse["reused"], posts() - before_posts),
                    (200, True, True, 0),
                    "A SECOND RUN OVER THE SAME GAME ISSUES ZERO NETWORK REQUESTS and "
                    "answers out of the file already on disk. This is the assertion no "
                    "outcome can make: every other figure on this receipt is identical to "
                    "the fetched one, so only the request count can see the saving",
                )
                checks.equal(
                    len(kept()) - before_kept,
                    1,
                    "and nothing new is written either — one game, one file, however many "
                    "runs join against it",
                )
                checks.equal(
                    (reuse["rows"], reuse["skus"]),
                    (first["rows"], first["skus"]),
                    "and the receipt it answers with is the fetched one's, figure for "
                    "figure — which is exactly why the count above had to be asserted",
                )

                # ---------------------- A WIDER FILE COVERS A NARROWER NEED, NEVER THE OTHER
                #
                # ASSERTED ON THE RULE ITSELF, because the reuse path cannot be steered to it
                # from here: a category-scoped export is already on disk and legitimately
                # covers every narrower scope, so a route-level case would reuse THAT file and
                # prove nothing about the asymmetry. The direction is what is load-bearing —
                # a file fetched for {A} serving a run needing {A, B} leaves every card of B
                # queueing `no_catalog_row` behind a press that reported success, which is
                # D76's defect arriving through a different door.
                checks.equal(
                    (
                        pipeline_routes._covers(
                            {"category_id": 3, "set_ids": []},
                            tcg_export.Scope(category_id=3, set_ids=(4242,)),
                        ),
                        pipeline_routes._covers(
                            {"category_id": 3, "set_ids": [4242]},
                            tcg_export.Scope(category_id=3, set_ids=()),
                        ),
                        pipeline_routes._covers(
                            {"category_id": 3, "set_ids": [4242]},
                            tcg_export.Scope(category_id=3, set_ids=(4242, 99)),
                        ),
                        pipeline_routes._covers(
                            {"category_id": 89, "set_ids": []},
                            tcg_export.Scope(category_id=3, set_ids=()),
                        ),
                    ),
                    (True, False, False, False),
                    "the whole category covers one set; one set does NOT cover the category "
                    "or a superset of itself; and another game's file covers nothing here",
                )

                # ------------------- A REUSE OBSERVED NOTHING, SO IT MAY NOT DATE THE READING
                #
                # `describe_source` READS AN EXPORT'S OBSERVATION TIME OFF ITS MTIME, and
                # `Listing.live_reading` weighs that against the store's own stamps. Touching
                # it on a reuse would date a reading nobody took and let a stale export
                # outrank a newer sale — silently, and only in the arithmetic.
                held = exports_root / "pokemon" / first["file"]
                was_mtime = held.stat().st_mtime
                request(
                    port,
                    "POST",
                    f"/pipeline/runs/{second.directory.name}/export",
                    payload={},
                )
                checks.equal(
                    held.stat().st_mtime,
                    was_mtime,
                    "a reuse leaves the mtime alone, because it took no reading",
                )

                # ------------------------- AND A READING FROM AN EARLIER CENTRAL DAY IS RE-TAKEN
                #
                # EVERY FILE THE GAME HOLDS IS AGED, not just the one this block fetched.
                # `_reusable` walks the whole directory newest first and answers with the
                # first covering file — which is right, and means ageing one of several
                # proves nothing: the press would reuse a sibling and the check would read
                # as a reuse that ignored the day.
                # A minute before this reading's day began: the previous Central day, at any
                # hour. `now - 86400` would stay on the same day across a 25-hour fall-back day.
                # The clock is pinned to the reading's own moment, as in the case below, so the
                # check's held day (`hermetic`) cannot sit before the day this reading was taken on.
                taken_on = datetime.fromtimestamp(was_mtime, clock.CENTRAL)
                stale = was_mtime - clock.seconds_into_today(taken_on) - 60
                for entry in (exports_root / "pokemon").glob("*.csv"):
                    os.utime(entry, (stale, stale))
                was_mtime = held.stat().st_mtime
                before_posts = posts()
                with mock.patch.object(clock, "_current", lambda: taken_on):
                    status, raw, _ = request(
                        port,
                        "POST",
                        f"/pipeline/runs/{second.directory.name}/export",
                        payload={},
                    )
                checks.equal(
                    (json.loads(raw)["reused"], posts() - before_posts),
                    (False, 1),
                    "an export from an earlier Central day is re-fetched rather than reused — "
                    "a reuse of yesterday's reading is taken for a fresh price, and that is "
                    "worse than the request",
                )
                checks.equal(
                    held.stat().st_mtime > was_mtime,
                    True,
                    "and THAT one touches the mtime, because identical bytes arriving from "
                    "the portal really are a fresh observation of the same reading",
                )

                # ------------------- AN EXPORT FROM EARLIER THE SAME CENTRAL DAY IS REUSED, WITH NO REQUEST
                #
                # The rule is the day a reading was taken on, not its age in seconds. The clock is
                # pinned to the reading's own moment so no day boundary can move under this case:
                # six hours back where the day allows it, otherwise the day's first minute.
                taken = datetime.fromtimestamp(held.stat().st_mtime, clock.CENTRAL)
                same_day = taken.timestamp() - min(6 * 3600, clock.seconds_into_today(taken) - 60)
                for entry in (exports_root / "pokemon").glob("*.csv"):
                    os.utime(entry, (same_day, same_day))
                before_posts = posts()
                with mock.patch.object(clock, "_current", lambda: taken):
                    status, raw, _ = request(
                        port,
                        "POST",
                        f"/pipeline/runs/{second.directory.name}/export",
                        payload={},
                    )
                checks.equal(
                    (status, json.loads(raw)["reused"], posts() - before_posts),
                    (200, True, 0),
                    "an export from earlier the same Central day is reused, and no request goes out",
                )

                # ------------------------------------------ `refresh` FORCES THE SOCKET OPEN
                before_posts = posts()
                status, raw, _ = request(
                    port,
                    "POST",
                    f"/pipeline/runs/{second.directory.name}/export",
                    payload={"refresh": True},
                )
                forced = json.loads(raw)
                checks.equal(
                    (status, forced["reused"], posts() - before_posts),
                    (200, False, 1),
                    "`refresh: true` opens the socket whatever the age — an operator who "
                    "means to take a new reading must be able to, or the reuse window is a "
                    "trap rather than a saving",
                )
                checks.equal(
                    len(kept()) - before_kept,
                    1,
                    "AND THE IDENTICAL BYTES DEDUPE STORE-WIDE: a real fetch that produces "
                    "bytes already on disk lands on the file that holds them, ACROSS RUNS. "
                    "5 of the 6 redundant copies on the owner's store are cross-run and so "
                    "are outside anything a per-run glob could ever have reached",
                )

                # A FILE COUNT CANNOT PROVE THE DEDUPE, AND MEASURING THAT IS WHY THIS EXISTS.
                #
                # THE NAME IS `stamp-digest`, SO IDENTICAL BYTES INSIDE ONE SECOND COMPOSE THE
                # IDENTICAL PATH. `write_bytes` then OVERWRITES rather than adds, and every
                # count above reads the same whether the digest was looked up or not — this
                # whole block runs inside one second on this machine (measured: three files
                # all stamped at the same second), so deleting the lookup outright left all 88
                # checks green. That is T7's own same-second collision showing up as a hole in
                # the test rather than in the product.
                #
                # SO THE ASSERTION IS THE RECEIPT'S OWN FILE NAME, against a held file whose
                # stamp CANNOT collide: rename it into the past, re-fetch the same bytes, and
                # the press must answer with the renamed file. That is the digest lookup and
                # nothing else, and no clock can make it pass by accident.
                held_now = exports_root / "pokemon" / forced["file"]
                earlier = held_now.with_name(
                    f"{pipeline_routes.FETCHED_PREFIX}19700101-000000-"
                    f"{forced['file'].rsplit('-', 1)[1]}"
                )
                held_now.rename(earlier)
                pipeline_routes._note_path(held_now).rename(
                    pipeline_routes._note_path(earlier)
                )
                status, raw, _ = fetch({"refresh": True})
                landed = json.loads(raw)
                checks.equal(
                    (status, landed["file"], len(kept()) - before_kept),
                    (200, earlier.name, 1),
                    "a re-fetch of bytes already on disk answers with the file that HOLDS "
                    "them, whatever its name — found by digest and compared in full, because "
                    "32 bits of digest is a name and not a proof",
                )
                earlier.rename(held_now)
                pipeline_routes._note_path(earlier).rename(
                    pipeline_routes._note_path(held_now)
                )

                # ------------------------------------- THE PREVIEW STILL PRESSES NOTHING
                before_posts = posts()
                status, raw, _ = request(
                    port, "GET", f"/pipeline/runs/{second.directory.name}/scope"
                )
                scope_body = json.loads(raw)
                checks.equal(
                    (status, posts() - before_posts),
                    (200, 0),
                    "`GET .../scope` opens no export socket — it is the lever's position "
                    "drawn before the press, and a preview that fetched would be the press",
                )
                checks.equal(
                    bool(scope_body["reusable"]),
                    True,
                    "and it says the next press would answer without a request, so the "
                    "operator is not re-fetching bytes this machine holds",
                )
                width = scope_body["width"]
                checks.equal(
                    (
                        isinstance(width, dict)
                        and width["bytes"] > 0
                        and width["max_bytes"] == tcg_export.MAX_BYTES
                        and width["headroom"] == width["max_bytes"] - width["bytes"]
                    ),
                    True,
                    "AND IT DRAWS WHAT THE PRESS WOULD WEIGH AGAINST THE CAP (D65/D76). "
                    "Measured 2026-09-12: the whole Pokemon category is 32,629,598 B — "
                    "97.24% of MAX_BYTES, 903 KB of headroom — against 238,482 B for the "
                    "one set the owner's 543 Pokemon cards name. A widening is 137x and "
                    "lands two per cent short of a refusal, so it may not be silent",
                )

                # --------------------- AND A WIDENED FETCH THAT IS TOO LARGE SAYS WHY (D76)
                #
                # THE CAP IS LOWERED RATHER THAN THE BODY RAISED. `MAX_BYTES` is read off the
                # module at call time by both the reader and the check, so moving it exercises
                # the same path a 32 MB body would — without putting 32 MB through a harness
                # that runs at every turn end.
                # AND THE HINT REQUIREMENT IS HELD OFF FOR IT, for the same reason as the two
                # widening checks above: the sentence under test is the `partial_hints`
                # wording, which every game WITHOUT `export_needs_hint` still reaches, and on
                # `pokemon` those cards no longer get as far as a download. The wide paths
                # that survive on this game are the operator's two, and they are asserted
                # where the refusal is. Both patches are read off the module at call time.
                hint_cards(1)
                was_max = tcg_export.MAX_BYTES
                was_needs = games.export_needs_hint
                tcg_export.MAX_BYTES = 64
                games.export_needs_hint = lambda key: False
                try:
                    status, raw, _ = fetch({"refresh": True})
                finally:
                    tcg_export.MAX_BYTES = was_max
                    games.export_needs_hint = was_needs
                message = str(
                    (json.loads(raw or b"{}").get("error") or {}).get("message") or ""
                )
                checks.equal(
                    (status, error_code(raw), "THE SCOPE IS WHY" in message),
                    (502, "tcg_export_too_large", True),
                    "the transport's own sentence blames the download and hands the "
                    "operator nothing to act on — it still says the widest export this "
                    "project has read is under 2 MB, and the widest it can ASK for is "
                    "31.12 MB. The actionable half is that the scope went wide, and why",
                )
                checks.equal(
                    "carry no set hint" in message,
                    True,
                    "and it names the cards that widened it — D76's own defect, said at the "
                    "moment it costs something rather than left to be inferred",
                )
                # AND BACK TO THE HINTED BASELINE AGAIN, for the join seam below.
                hint_cards(len(cards))
                stub["mode"] = "csv"

                # ------------------- THE MANIFEST KEEPS THE PATH AND THE DIGEST, AND USES IT
                #
                # THE RECORD IS THE ONLY LINK BACK once the file is not inside the run, and a
                # shared directory is exactly where a path CAN change under a run that a
                # run-local copy never could. So the digest is not decoration.
                #
                # AND THE JOIN ITSELF OPENS NO SOCKET, asserted rather than assumed. This is
                # the second run over this game and it resolves against the file the FIRST
                # one's press left in `inventory/.exports/pokemon/` — so the whole
                # fetch-and-join pass for run two costs zero requests. Counted, because the
                # join's own output says nothing about whether TCGplayer was asked.
                before_posts = posts()
                status, raw, _ = request(
                    port,
                    "POST",
                    f"/pipeline/runs/{second.directory.name}/join",
                    payload={"fetched": [first["file"]]},
                )
                joined = runs.open_run(second.directory)
                recorded = (joined.manifest.get("exports") or {}).get("pokemon") or {}
                export_path = Path(str(recorded.get("path") or ""))
                checks.equal(
                    (
                        json.loads(raw)["ok"],
                        export_path.parent.name,
                        len(str(recorded.get("sha256") or "")),
                        posts() - before_posts,
                    ),
                    (True, "pokemon", 64, 0),
                    "the join records the file it resolved against — path AND digest, under "
                    "the GAME's directory rather than the run's — and ISSUES ZERO NETWORK "
                    "REQUESTS doing it, which is the half no join output can report",
                )
                checks.equal(
                    runs.sha256_of(export_path),
                    recorded["sha256"],
                    "and the digest recorded is the digest of the file that was read",
                )

                # THE PATH MOVES AND THE DIGEST FINDS IT. A recorded export renamed under the
                # shared directory is RECOVERED rather than refused — by full sha256, never by
                # position, so this can never quietly join a run against a newer reading.
                moved = export_path.with_name("export-tcgplayer-19700101-000000-" +
                                              recorded["sha256"][:8] + ".csv")
                export_path.rename(moved)
                plan = resolve.exports_for(joined, None)
                checks.equal(
                    plan.by_game["pokemon"],
                    moved,
                    "a recorded export whose PATH has moved is found by the DIGEST the "
                    "manifest recorded beside it — which is what makes that record "
                    "load-bearing rather than a note",
                )
                moved.rename(export_path)

                # A DIGEST THAT MATCHES NOTHING IS A REFUSAL, NEVER A SUBSTITUTE.
                export_path.rename(export_path.with_suffix(".hidden"))
                try:
                    resolve.exports_for(joined, None)
                    checks.equal(False, True, "unreachable")
                except runs.RunError as caught:
                    checks.equal(
                        "recorded digest" in str(caught),
                        True,
                        "and a run whose file is gone entirely refuses exactly as before, "
                        "naming the digest it looked for — a recovery that fell back to "
                        "'some export of this game' would join against a newer reading in "
                        "silence, which is the hazard the shared directory creates",
                    )
                export_path.with_suffix(".hidden").rename(export_path)

                # AND THE MATCH IS THE FULL DIGEST, NOT THE 32 BITS IN THE NAME. The name
                # carries `sha256[:8]` and that is a NAME rather than a proof — the same
                # sentence `_keep_export` follows one module over. A recovery that trusted the
                # filename would hand a run somebody else's file with a colliding prefix, and
                # the join would be silently against the wrong reading.
                impostor = export_path.with_name(
                    "export-tcgplayer-19700102-000000-" + recorded["sha256"][:8] + ".csv"
                )
                impostor.write_bytes(thinner.read_bytes())
                export_path.rename(export_path.with_suffix(".hidden"))
                try:
                    impostor_plan = resolve.exports_for(joined, None)
                    checks.equal(
                        impostor_plan.by_game.get("pokemon"),
                        None,
                        "a file whose NAME carries the recorded digest but whose bytes do "
                        "not is refused, not adopted",
                    )
                except runs.RunError:
                    checks.ok(
                        True,
                        "a file whose NAME carries the recorded digest but whose bytes do "
                        "not is refused — the recovery verifies the full sha256, because 32 "
                        "bits of digest is a name and not a proof",
                    )
                export_path.with_suffix(".hidden").rename(export_path)
                impostor.unlink()

                # ------------------------- A LEGACY RUN GOES ON JOINING ITS OWN LOCAL COPY
                #
                # THE OWNER'S STORE HOLDS 19 OF THESE. A run directory is an immutable input,
                # so a run joined against a file inside it keeps that file and that answer.
                legacy_name = pipeline_routes.FETCHED_PREFIX + "20260101-000000-abcdef12.csv"
                (second.directory / legacy_name).write_bytes(whole.read_bytes())
                before_posts = posts()
                status, raw, _ = request(
                    port,
                    "POST",
                    f"/pipeline/runs/{second.directory.name}/join",
                    payload={"fetched": [legacy_name]},
                )
                checks.equal(
                    (status, json.loads(raw)["ok"], posts() - before_posts),
                    (200, True, 0),
                    "a fetched export still inside a run directory is found there first and "
                    "joined against — the legacy location is not a fallback, it is where "
                    "those 19 files are and where they stay",
                )

                # ------------------------------------- THE COOKIE ROTATES, AND `get` CANNOT
                #
                # THE REFUSAL'S OWN REMEDY, EXERCISED. `tcg_session_expired` tells the
                # operator to sign in again and replace the value in `.env` — and
                # `envfile.get` caches per process AND cannot replace a name it already
                # lifted out of the file, so under D138's supervisor (days of uptime, and it
                # does not watch `.env`) that remedy would not have worked. The refusal
                # would have repeated forever over a cookie already fixed.
                #
                # DRIVEN THROUGH THE REAL FETCH rather than through the reader, because what
                # has to be true is that the SOCKET sees the new value. The stub records
                # every Cookie header it is sent, so this reads what actually went out.
                dotenv = home / "rotating.env"
                was_file, was_env = envfile.ENV_FILE, os.environ.pop(
                    "TCGPLAYER_STORE_COOKIE", None
                )
                envfile.ENV_FILE = dotenv
                try:
                    stub["mode"] = "csv"
                    stub["body"] = whole.read_bytes()

                    dotenv.write_text("TCGPLAYER_STORE_COOKIE=TCGAuthTicket_Production=one\n")
                    stub["seen"] = []
                    # FORCED, for `sent()`'s reason: this asserts what reached the SOCKET,
                    # and a press that reuses a covering export never reaches one.
                    fetch({"refresh": True})
                    checks.equal(
                        stub["seen"][-1] if stub["seen"] else None,
                        "TCGAuthTicket_Production=one",
                        "a cookie placed in `.env` while the server is already running "
                        "reaches the socket — `envfile.get` returns early once loaded, so "
                        "adding one to a long-running server was invisible to it. The "
                        "value carries its own `=` — a Cookie header is `name=value` — "
                        "so this pins that `.env` splits a line on its FIRST separator",
                    )

                    dotenv.write_text("TCGPLAYER_STORE_COOKIE=TCGAuthTicket_Production=two\n")
                    stub["seen"] = []
                    # FORCED, for `sent()`'s reason: this asserts what reached the SOCKET,
                    # and a press that reuses a covering export never reaches one.
                    fetch({"refresh": True})
                    checks.equal(
                        stub["seen"][-1] if stub["seen"] else None,
                        "TCGAuthTicket_Production=two",
                        "and a REPLACED one reaches it too, which is the case that matters: "
                        "the session expires, and `load` will not overwrite a name it set "
                        "itself even with force — so the fix printed by tcg_session_expired "
                        "has to actually work",
                    )

                    os.environ["TCGPLAYER_STORE_COOKIE"] = "TCGAuthTicket_Production=from-env"
                    stub["seen"] = []
                    # FORCED, for `sent()`'s reason: this asserts what reached the SOCKET,
                    # and a press that reuses a covering export never reaches one.
                    fetch({"refresh": True})
                    checks.equal(
                        stub["seen"][-1] if stub["seen"] else None,
                        "TCGAuthTicket_Production=from-env",
                        "and a real environment variable still outranks the file, which is "
                        "the precedence `envfile` has always promised so CI can set one "
                        "without editing anything",
                    )
                finally:
                    envfile.ENV_FILE = was_file
                    os.environ.pop("TCGPLAYER_STORE_COOKIE", None)
                    if was_env is not None:
                        os.environ["TCGPLAYER_STORE_COOKIE"] = was_env

            finally:
                httpd.shutdown()
                httpd.server_close()
                thread.join(5)
    finally:
        portal.shutdown()
        portal.server_close()
        portal_thread.join(5)
        envfile.ENV_FILE, restore_from_file, envfile._loaded = env_before
        envfile._from_file.clear()
        envfile._from_file.update(restore_from_file)
        for name, value in previous.items():
            if value is None:
                os.environ.pop(name, None)
            else:
                os.environ[name] = value


def check_key_rotation(checks: Checks) -> None:
    """`identify/batch.py:_client` and `envfile` — the API key survives a rotation (2026-09-11).

    THE DEFECT, ON THE OWNER'S OWN RIG: the key expired, they pasted a new one into `.env`, and
    `./banchi identify` and the `#/runs` press both kept failing with the dead one. `make
    down` / `make up` picked it up, and nothing short of that did — which is the restart
    discipline D138 exists to make unnecessary.

    TWO CAUSES, ONE PER HALF OF THIS BLOCK, AND THE FIRST HALF ALONE DOES NOT FIX IT.

      - `_client` constructed `anthropic.Anthropic()` with NO KEY and let the SDK read
        `os.environ` itself, so the value the process was STARTED with was the only value it
        could ever send. `envfile.get_live` is the fix D65 already built, for the cookie.
      - and `get_live` could not see the rotation either, one process down. `_from_file` — the
        half of the precedence rule that says "this came out of a file" — is a process global,
        and every child here is spawned with `dict(os.environ)`. D138's supervisor reads ONE
        `.env` line (`BANCHI_LAN_NAME`) and `load` lifts them all, so the capture server
        inherits the key as a REAL environment variable and `get_live`, correctly by its own
        rule, declines to read the file again. `envfile.FROM_FILE_ENV` carries the set across
        the spawn.

    DRIVEN THROUGH `_client` AND THROUGH A REAL CHILD PROCESS, not through the reader. What has
    to be true is that the SDK gets the new key, and that it gets it in the process `identify`
    actually runs in — a reader that answers correctly in the parent is exactly what this repo
    already had.

    THE CHILD IS HERMETIC: `envfile.py` is COPIED into a throwaway tree, so `ENV_FILE` resolves
    beside the copy and the real `.env` is not in the picture at all. `verdict-selftest` runs
    its reporter the same way and for the same reason.

    NO KEY IS EVER PUT IN AN ASSERTION MESSAGE. Every arm asserts a TAG for the value it
    resolved, so a red arm on a machine that has a real `.env` cannot print a live credential
    into a harness log — `.claude/settings.json` denies reading that file for the same reason.
    """
    one = "sk-ant-fixture-one"
    two = "sk-ant-fixture-two"
    exported = "sk-ant-fixture-exported"
    argument = "sk-ant-fixture-argument"
    tags = {one: "one", two: "two", exported: "exported", argument: "argument"}

    def tag(value: str) -> str:
        return tags.get(value, "other") if value else "nothing"

    env_before = (envfile.ENV_FILE, set(envfile._from_file), envfile._loaded)
    previous = {
        name: os.environ.get(name)
        for name in (batch.API_KEY_ENV, envfile.FROM_FILE_ENV)
    }
    with tempfile.TemporaryDirectory() as raw:
        home = Path(raw)
        dotenv = home / "rotating.env"
        try:
            for name in previous:
                os.environ.pop(name, None)
            envfile.ENV_FILE = dotenv
            envfile._from_file.clear()

            # ------------------------------------------- THE KEY THE SDK IS HANDED, TWICE
            #
            # `load` takes the path EXPLICITLY here rather than through `envfile.ENV_FILE`,
            # because its default is bound at def time and reassigning the module global does
            # not move it — the trap `check_export_fetch`'s header writes up from the other
            # side.
            dotenv.write_text(f"{batch.API_KEY_ENV}={one}\n")
            envfile.load(path=dotenv, force=True)
            checks.equal(
                tag(batch._client().api_key),
                "one",
                "the key in `.env` reaches the SDK as an explicit argument — `_client` used "
                "to construct with none and leave the read to the SDK, which is what made "
                "the value this process started with the only one it could use",
            )

            dotenv.write_text(f"{batch.API_KEY_ENV}={two}\n")
            checks.equal(
                tag(batch._client().api_key),
                "two",
                "AND A REPLACED ONE REACHES IT IN THE SAME PROCESS, which is the whole "
                "defect: the operator pastes a new key into `.env` and the next construction "
                "has to send it, with no restart of a server that is meant to run for days",
            )
            checks.equal(
                tag(batch._client(api_key=argument).api_key),
                "argument",
                "and an explicit `api_key=` still outranks both, which is how `run_batch`'s "
                "callers and the harness pass one",
            )

            # --------------------------------- AND THE DISTINCTION REACHES EVERY CHILD ENV
            #
            # READ OFF THE REAL SPAWN SITES rather than a copy of their composition. Both
            # build `dict(os.environ)`, which is correct — a child that did not inherit
            # `BANCHI_HOME` would run against another store (D43) — and is also how the
            # process-global half of the precedence rule was lost at the first boundary.
            checks.ok(
                envfile.FROM_FILE_ENV in serve._child_env(_SERVE_ROOT),
                "the supervisor hands the lifted names to the capture server, so a value it "
                "took out of `.env` is not mistaken for one the operator exported",
            )
            checks.ok(
                envfile.FROM_FILE_ENV in pipeline_routes._env(),
                "and the capture server hands them to the `identify` child, which is the "
                "process that actually spends the key",
            )
            checks.equal(
                os.environ.get(envfile.FROM_FILE_ENV, "").split(),
                [batch.API_KEY_ENV],
                "and it carries NAMES ONLY — the values are already in the environment "
                "beside it, and a secret copied to a second place is a second place to "
                "leak it",
            )

            # --------------------------------------- A REAL EXPORT STILL WINS, AS PROMISED
            #
            # THE FAITHFUL SETUP IS THE SEQUENCE, not a hand-edited `_from_file`: an exported
            # variable is one `load` never lifted, so it is set BEFORE the load that would
            # have — and the marker goes with it, because a process whose parent lifted
            # nothing inherits no claim about this name. Written the other way round first,
            # this arm read `two`: a marker left over from the block above still said the key
            # came from a file, and re-reading the file was the right answer to it.
            envfile._from_file.clear()
            envfile._loaded = False
            os.environ.pop(envfile.FROM_FILE_ENV, None)
            os.environ[batch.API_KEY_ENV] = exported
            envfile.load(path=dotenv, force=True)
            checks.equal(
                tag(batch._client().api_key),
                "exported",
                "a real environment variable still outranks the file, which is the "
                "precedence `envfile` has always promised so CI can set one without "
                "editing anything",
            )
            checks.ok(
                envfile.FROM_FILE_ENV not in os.environ,
                "and nothing is published when nothing was lifted, so a marker cannot "
                "claim a name the operator exported themselves",
            )

            # ------------------------------------------------ AND NOW ONE PROCESS FURTHER
            #
            # THE CHILD IS THE CASE THAT WAS BROKEN. Reproduced as a real spawn, with the
            # dead key inherited exactly as the capture server inherits it, and the fresh one
            # only in the file. The child prints a TAG, never a value.
            copied = home / "envfile.py"
            copied.write_bytes((_SERVE_ROOT / "envfile.py").read_bytes())
            (home / ".env").write_text(f"{batch.API_KEY_ENV}={two}\n")
            script = home / "inherit.py"
            script.write_text(
                "import sys\n"
                "import envfile\n"
                "name, fresh, stale = sys.argv[1:4]\n"
                "value = envfile.get_live(name)\n"
                "print({fresh: 'fresh', stale: 'stale'}.get(value, 'other' if value "
                "else 'nothing'))\n"
            )

            def inherit(marker: Optional[str]) -> str:
                """One child, started the way the supervisor starts one: with a copy of an
                environment that already carries the key."""
                child = dict(os.environ)
                child[batch.API_KEY_ENV] = one  # the dead key, inherited
                child.pop(envfile.FROM_FILE_ENV, None)
                if marker is not None:
                    child[envfile.FROM_FILE_ENV] = marker
                done = subprocess.run(
                    [sys.executable, str(script), batch.API_KEY_ENV, two, one],
                    cwd=str(home), env=child, capture_output=True, text=True,
                    timeout=60, check=False,
                )
                return done.stdout.strip() or f"child failed: {done.returncode}"

            checks.equal(
                inherit(batch.API_KEY_ENV),
                "fresh",
                "A CHILD SPAWNED WITH THE DEAD KEY IN ITS ENVIRONMENT READS THE LIVE ONE "
                "OUT OF THE FILE, because the marker tells it that value came from a file "
                "and not from a shell — this is the arm the whole defect lived in",
            )
            checks.equal(
                inherit(None),
                "stale",
                "and WITHOUT the marker the same child answers the dead key, which is this "
                "block's own mutation: it fails red if the carry is deleted, rather than "
                "going quietly green on a machine where the parent happened to be right",
            )
            checks.equal(
                inherit("SOMETHING_ELSE"),
                "stale",
                "and a marker that does not name this key leaves it alone, so the carry "
                "widens nothing: a name the operator exported is still theirs",
            )
        finally:
            envfile.ENV_FILE, restore_from_file, envfile._loaded = env_before
            envfile._from_file.clear()
            envfile._from_file.update(restore_from_file)
            for name, value in previous.items():
                if value is None:
                    os.environ.pop(name, None)
                else:
                    os.environ[name] = value


# ----------------------------------------------------------- D319, every network call retries once


_REFUSED = urllib.error.URLError(ConnectionRefusedError(errno.ECONNREFUSED, "simulated: connection refused"))
_RETRYABLE = (429, 502, 503, 504)


def _ask(net, steps, host, **kwargs):
    """One `net.request` over a scripted wire: `(bytes or None, the exception or None, wire)`.

    EACH CASE NAMES ITS OWN HOST. The retry home counts lost calls per host and shares that count
    across the process, so a case that lost its retries on a host another case uses would refuse
    the other case's requests."""
    with scripted_wire(*steps) as wire:
        got, caught = attempt(lambda: net.request(f"https://{host}.example.test/x", **kwargs))
    return got, caught, wire


def _unsent_write(net, steps, host):
    return _ask(net, steps, host, method="POST", data=b"x=1", idempotent=False)


def _rule_c_retried_statuses(net):
    bad = []
    for code in _RETRYABLE:
        got, caught, wire = _ask(net, [code, b"ok"], f"c-status-{code}")
        if got != b"ok" or len(wire.requests) != 2 or len(wire.pauses) != 1:
            bad.append(f"{code}: got {got!r} {caught!r}, {len(wire.requests)} requests, pauses {wire.pauses}")
    return not bad, "; ".join(bad)


def _rule_c_connect_failure_is_retried(net):
    got, caught, wire = _ask(net, [_REFUSED, _REFUSED, b"ok"], "c-refused")
    first = got == b"ok" and len(wire.requests) == 3
    got2, caught2, wire2 = _ask(net, [TimeoutError("simulated: timed out"), b"ok"], "c-timeout")
    second = got2 == b"ok" and len(wire2.requests) == 2
    return first and second, (
        f"two refusals then an answer: {got!r} {caught!r} in {len(wire.requests)} requests; "
        f"a timeout then an answer: {got2!r} {caught2!r} in {len(wire2.requests)} requests"
    )


def _rule_c_three_refusals_raise_offline(net):
    got, caught, wire = _ask(net, [_REFUSED], "c-offline")
    return (
        isinstance(caught, net.Offline) and len(wire.requests) == 3,
        f"{caught!r} after {len(wire.requests)} requests",
    )


def _rule_c_pauses_are_short(net):
    got, caught, wire = _ask(net, [_REFUSED], "c-pauses")
    return (
        len(wire.pauses) == 2 and all(p > 0 for p in wire.pauses) and sum(wire.pauses) <= 3.0,
        f"pauses {wire.pauses}",
    )


def _rule_c_a_lost_status_is_not_offline(net):
    got, caught, wire = _ask(net, [503], "c-giveup")
    return (
        isinstance(caught, net.NetError) and not isinstance(caught, net.Offline) and len(wire.requests) == 3,
        f"{caught!r} after {len(wire.requests)} requests",
    )


def _rule_c_never_retried(net):
    bad = []
    for code in (500, 400, 401, 403, 404):
        got, caught, wire = _ask(net, [code, b"ok"], f"c-never-{code}")
        if (not isinstance(caught, net.NetError) or isinstance(caught, net.Offline)
                or len(wire.requests) != 1 or wire.pauses):
            bad.append(f"{code}: {caught!r}, {len(wire.requests)} requests, pauses {wire.pauses}")
    return not bad, "; ".join(bad)


def _rule_c_retry_after_sets_the_pause(net):
    got, caught, wire = _ask(net, [(503, b"", {"Retry-After": "1"}), b"ok"], "c-after")
    return got == b"ok" and wire.pauses == [1], f"{got!r} {caught!r}, pauses {wire.pauses}"


def _rule_c_retry_after_that_does_not_fit_is_not_slept(net):
    got, caught, wire = _ask(net, [(503, b"", {"Retry-After": "120"}), b"ok"], "c-after-long")
    return (
        isinstance(caught, net.NetError) and len(wire.requests) == 1 and not wire.pauses,
        f"{caught!r}, {len(wire.requests)} requests, pauses {wire.pauses}",
    )


def _rule_c_idempotent_post_resends_the_same_request(net):
    got, caught, wire = _ask(
        net, [503, b"done"], "c-post", method="POST", data=b"a=1&b=2", headers={"X-Test": "yes"}, idempotent=True
    )
    sent = [(r["method"], r["data"], r["headers"].get("x-test")) for r in wire.requests]
    return got == b"done" and sent == [("POST", b"a=1&b=2", "yes")] * 2, f"{got!r} {caught!r}, sent {sent}"


def _rule_c_idempotent_post_follows_the_same_ladder(net):
    got, caught, wire = _ask(net, [_REFUSED, b"done"], "c-post-refused", method="POST", data=b"a=1", idempotent=True)
    first = got == b"done" and len(wire.requests) == 2
    got2, caught2, wire2 = _ask(net, [500, b"done"], "c-post-500", method="POST", data=b"a=1", idempotent=True)
    second = isinstance(caught2, net.NetError) and len(wire2.requests) == 1
    return first and second, (
        f"refused then done: {got!r} {caught!r} in {len(wire.requests)}; "
        f"a plain 500: {caught2!r} in {len(wire2.requests)}"
    )


def _write_connect_failure_before_send_is_retried(net):
    got, caught, wire = _unsent_write(net, [_REFUSED, b"done"], "w-refused")
    return (
        got == b"done" and [r["method"] for r in wire.requests] == ["POST", "POST"],
        f"{got!r} {caught!r}, {len(wire.requests)} requests",
    )


def _write_that_never_connects_ends_offline(net):
    got, caught, wire = _unsent_write(net, [_REFUSED], "w-offline")
    return (
        isinstance(caught, net.Offline) and 2 <= len(wire.requests) <= 3,
        f"{caught!r} after {len(wire.requests)} requests",
    )


def _write_answered_with_a_status_is_raised_at_once(net):
    bad = []
    steps = (503, 429, 502, 504, 500, (503, b"", {"Retry-After": "1"}))
    for index, step in enumerate(steps):
        got, caught, wire = _unsent_write(net, [step, b"done"], f"w-status-{index}")
        if (not isinstance(caught, net.NetError) or isinstance(caught, net.Offline)
                or len(wire.requests) != 1 or wire.pauses):
            bad.append(f"{step!r}: {caught!r}, {len(wire.requests)} requests, pauses {wire.pauses}")
    return not bad, "; ".join(bad)


def _write_dropped_after_send_is_raised_at_once(net):
    bad = []
    drops = (
        TimeoutError("simulated: no answer after send"),
        http.client.RemoteDisconnected("simulated: closed without a response"),
        ConnectionResetError(errno.ECONNRESET, "simulated: reset by peer"),
    )
    for index, drop in enumerate(drops):
        got, caught, wire = _unsent_write(net, [drop, b"done"], f"w-drop-{index}")
        if (not isinstance(caught, net.NetError) or isinstance(caught, net.Offline)
                or len(wire.requests) != 1 or wire.pauses):
            bad.append(f"{type(drop).__name__}: {caught!r}, {len(wire.requests)} requests, pauses {wire.pauses}")
    return not bad, "; ".join(bad)


def _one_host_state_net_losses_degrade_fetch_json(net):
    from pipeline import pricehistory

    host = "https://s-net-first.example.test"
    with scripted_wire(503) as wire:
        for index in range(3):
            attempt(lambda index=index: net.request(f"{host}/p{index}"))
        before, slept = len(wire.requests), len(wire.pauses)
        got, caught = attempt(lambda: pricehistory.fetch_json(f"{host}/p3"))
    sent, paused = len(wire.requests) - before, len(wire.pauses) - slept
    return sent == 1 and paused == 0, f"the next call made {sent} requests and {paused} pauses, {caught!r}"


def _one_host_state_fetch_json_losses_degrade_net(net):
    from pipeline import pricehistory

    host = "https://s-json-first.example.test"
    with scripted_wire(503) as wire:
        for index in range(3):
            attempt(lambda index=index: pricehistory.fetch_json(f"{host}/p{index}"))
        before, slept = len(wire.requests), len(wire.pauses)
        got, caught = attempt(lambda: net.request(f"{host}/p3"))
    sent, paused = len(wire.requests) - before, len(wire.pauses) - slept
    return sent == 1 and paused == 0, f"the next call made {sent} requests and {paused} pauses, {caught!r}"


def _one_host_state_a_success_on_either_side_resets_the_count(net):
    from pipeline import pricehistory

    host = "https://s-reset.example.test"
    with scripted_wire(lambda url: b'{"ok": 1}' if url.endswith("/good") else 503) as wire:
        attempt(lambda: pricehistory.fetch_json(f"{host}/bad1"))
        attempt(lambda: pricehistory.fetch_json(f"{host}/bad2"))
        attempt(lambda: net.request(f"{host}/good"))
        attempt(lambda: pricehistory.fetch_json(f"{host}/bad3"))
        before = len(wire.requests)
        attempt(lambda: pricehistory.fetch_json(f"{host}/bad4"))
    return len(wire.requests) - before == 3, f"the fourth lost URL made {len(wire.requests) - before} requests, not 3"


def check_net_request_retries_like_fetch_json(checks: Checks) -> None:
    """D319 (one retry home): `net.request` applies rule C, for a GET and for an idempotent POST.

    RULE C IS THE ONE `pricehistory.fetch_json` HAS TODAY, MOVED TO A SHARED HOME: back off on no
    connection, 429, 502, 503 and 504, up to three attempts; honour `Retry-After` when the pause
    fits; never retry a plain 500, a 403 or another 4xx. Every case runs over a scripted wire
    (`harness/tests/t7/common.py`), so no socket is opened and no pause is spent.

    On a tree with no `pipeline/net.py` every line below is one FAIL that says so."""
    checks.note("")
    checks.note("NET REQUEST — rule C over a scripted wire (no socket, no real pause)")
    net_cases(checks, (
        ("GET: 429, 502, 503 and 504 are each retried once after one pause, then the answer is returned",
         _rule_c_retried_statuses),
        ("GET: a refused connection, and a timeout before the socket opens, are retried",
         _rule_c_connect_failure_is_retried),
        ("GET: three straight refusals raise `net.Offline` after exactly 3 requests",
         _rule_c_three_refusals_raise_offline),
        ("GET: the two retry pauses are real and total 3 s or less", _rule_c_pauses_are_short),
        ("GET: a 503 that never clears raises a `net.NetError` that is not `net.Offline`, after exactly 3 requests",
         _rule_c_a_lost_status_is_not_offline),
        ("GET: a plain 500, a 400, 401, 403 and 404 are one request each, with no pause",
         _rule_c_never_retried),
        ("GET: `Retry-After: 1` sets the pause to 1 s", _rule_c_retry_after_sets_the_pause),
        ("GET: a `Retry-After` that does not fit the budget is not slept, and the call gives up after one request",
         _rule_c_retry_after_that_does_not_fit_is_not_slept),
        ("POST with `idempotent=True`: a 503 is retried, and every attempt sends the same method, body and header",
         _rule_c_idempotent_post_resends_the_same_request),
        ("POST with `idempotent=True`: a refused connection is retried, and a plain 500 is one request",
         _rule_c_idempotent_post_follows_the_same_ladder),
    ))


def check_net_request_unsafe_writes(checks: Checks) -> None:
    """D319 (one retry home), owner ruling: a TCGplayer write retries only if it was never sent.

    `idempotent=False` retries ONLY a connect failure before send, which urllib raises as a
    `URLError` with no response. Anything that may have reached the other end is raised at once and
    makes no second request: a 5xx, a 429, a timeout, a dropped connection. A second request would
    list the same cards twice. A failure after send is not `net.Offline`, because `Offline` says the
    connection never opened and a caller may print "nothing was sent" from it."""
    checks.note("")
    checks.note("NET REQUEST — `idempotent=False` retries only what was never sent")
    net_cases(checks, (
        ("`idempotent=False`: a refused connection (URLError, no response) is retried and the answer returned",
         _write_connect_failure_before_send_is_retried),
        ("`idempotent=False`: a connection that never opens ends in `net.Offline` after 2 or 3 requests",
         _write_that_never_connects_ends_offline),
        ("`idempotent=False`: 503, 429, 502, 504, 500 and a 503 with Retry-After are each one request, no pause, raised at once",
         _write_answered_with_a_status_is_raised_at_once),
        ("`idempotent=False`: a timeout, a closed connection and a reset after send are each one request, raised at once, not Offline",
         _write_dropped_after_send_is_raised_at_once),
    ))


def check_net_request_shares_one_host_state(checks: Checks) -> None:
    """D319 (one retry home): `net.request` and `pricehistory.fetch_json` share ONE failure count per host.

    The proof is behavioural. Three lost calls on distinct URLs of one host degrade that host, and
    the other entry point's next call is still sent, as exactly ONE request with no pause (owner
    ruling: a call is never refused unsent, and a degraded host gets one attempt). A success on either
    side resets the one count, so the call after it retries in full. Two copies of the count would let
    each entry point lose three calls before it learned what the other already knew."""
    checks.note("")
    checks.note("NET REQUEST — one host count, shared with `pricehistory.fetch_json`")
    net_cases(checks, (
        ("three calls lost through `net.request` degrade the host for `fetch_json` too: the next is 1 request, no pause",
         _one_host_state_net_losses_degrade_fetch_json),
        ("three calls lost through `fetch_json` degrade the host for `net.request` too: the next is 1 request, no pause",
         _one_host_state_fetch_json_losses_degrade_net),
        ("a success through `net.request` resets the count that `fetch_json` losses built: the next lost URL gets all 3 requests",
         _one_host_state_a_success_on_either_side_resets_the_count),
    ))


# ------------------------------------------ D319, only the socket scripted: a partial send, a redirect


class _Socket:
    """A socket below `http.client`: it keeps what it is sent and answers from its step."""

    def __init__(self, step) -> None:
        self.step, self.sent = step, []

    def setsockopt(self, *args) -> None:
        return None

    def settimeout(self, *args) -> None:
        return None

    def sendall(self, data) -> None:
        if self.sent and isinstance(self.step, tuple):
            raise self.step[1]  # the second send is the body, so the headers have gone out
        self.sent.append(bytes(data))

    def makefile(self, *args, **kwargs):
        return io.BytesIO(self.step(b"".join(self.sent)) if callable(self.step) else self.step)

    def close(self) -> None:
        return None

    def host(self) -> str:
        return _host_header(b"".join(self.sent))


class _SocketLog:
    """What `_socket_wire` saw: `connects` tried, `sockets` opened, `pauses` slept, `leaks` of a real socket."""

    def __init__(self, wire) -> None:
        self.pauses, self.leaks = wire.pauses, wire.leaks
        self.connects, self.sockets = 0, []

    @property
    def requests(self):
        return [sock for sock in self.sockets if sock.sent]

    def sent_to(self, host: str) -> bytes:
        return b"".join(b"".join(sock.sent) for sock in self.sockets if sock.host() == host)


def _host_header(sent: bytes) -> str:
    found = re.search(rb"(?im)^host:\s*(\S+)", sent)
    return found.group(1).decode() if found else ""


def _raw(status: int, body: bytes = b"", **headers) -> bytes:
    head = [f"HTTP/1.1 {status} Simulated", f"Content-Length: {len(body)}", "Connection: close"]
    head += [f"{name}: {value}" for name, value in headers.items()]
    return "\r\n".join(head).encode() + b"\r\n\r\n" + body


@contextmanager
def _socket_wire(*steps):
    """`net.open` over the REAL urllib and http.client, with only the socket scripted.

    `scripted_wire` stubs `OpenerDirector.open`, which sits above the redirect handler and above the
    code that turns a failed send into a `URLError`. A case that needs either cannot run on it: a raw
    `BrokenPipeError` from that stub is not what urllib raises. Each step is one connection, in order,
    the last repeating: an exception (raised at connect, nothing sent), `("body", exc)` (raised on the
    body send, after the headers went out), bytes (the raw reply), or a function of the bytes sent that
    returns the reply. No TLS is wrapped: an `https://` connection is scripted the same way, and its
    socket carries `tls=True`. Pauses, host state and real sockets are `scripted_wire`'s."""
    real_open = urllib.request.OpenerDirector.open
    real_connect = http.client.HTTPConnection.connect
    real_tls_connect = http.client.HTTPSConnection.connect
    owner = threading.get_ident()
    queue = list(steps)
    with scripted_wire() as wire:
        log = _SocketLog(wire)

        def connect(conn):
            if threading.get_ident() != owner:
                return real_connect(conn)
            log.connects += 1
            step = queue.pop(0) if len(queue) > 1 else queue[0]
            if isinstance(step, BaseException):
                raise step
            conn.sock = _Socket(step)
            conn.sock.tls = isinstance(conn, http.client.HTTPSConnection)
            log.sockets.append(conn.sock)

        def tls_connect(conn):
            if threading.get_ident() != owner:
                return real_tls_connect(conn)
            return connect(conn)

        with mock.patch.object(urllib.request.OpenerDirector, "open", real_open), \
                mock.patch.object(http.client.HTTPConnection, "connect", connect), \
                mock.patch.object(http.client.HTTPSConnection, "connect", tls_connect):
            yield log


_WRITE = {"method": "POST", "data": b"x=1", "idempotent": False}


def _write_broken_after_the_headers_is_one_request(net, drop):
    with _socket_wire(("body", drop), _raw(200, b"done")) as wire:
        got, caught = attempt(lambda: net.open("http://localhost/w-body", **_WRITE))
    return (
        isinstance(caught, net.NetError) and not isinstance(caught, net.Offline)
        and len(wire.requests) == 1 and not wire.pauses,
        f"{caught or got!r} after {len(wire.requests)} requests, pauses {wire.pauses}",
    )


def _write_that_never_connected_is_still_retried(net, refusal):
    with _socket_wire(refusal, _raw(200, b"done")) as wire:
        got, caught = attempt(lambda: net.open("http://localhost/w-connect", **_WRITE))
    return (
        caught is None and got[0] == 200 and got[2] == b"done"
        and wire.connects == 2 and len(wire.requests) == 1,
        f"{caught or got!r} after {wire.connects} connects and {len(wire.requests)} requests",
    )


# Two loopback names, so the redirect crosses to another host without the run's network refusal, which
# would stop a non-loopback name in urllib before the scripted wire.
_FROM, _TO = "localhost", "127.0.0.1"


def _redirects_to_another_host(sent: bytes) -> bytes:
    return _raw(302, Location=f"http://{_TO}/y") if _host_header(sent) == _FROM else _raw(200, b"page")


def _redirect_with_a_login_header_is_refused(net, name, value):
    with _socket_wire(_redirects_to_another_host) as wire:
        got, caught = attempt(
            lambda: net.open(f"http://{_FROM}/x", headers={name: value}, follow_redirects=True)
        )
    leaked = value.encode() in wire.sent_to(_TO)
    return (
        caught is not None and not wire.leaks and not leaked,
        f"{'raised ' + repr(caught) if caught else 'returned ' + repr(got)}; "
        f"the second host {'WAS' if leaked else 'was not'} sent the {name} header",
    )


def _redirect_without_a_login_header_is_followed(net):
    with _socket_wire(_redirects_to_another_host) as wire:
        got, caught = attempt(lambda: net.open(f"http://{_FROM}/x", follow_redirects=True))
    asked = sum(1 for sock in wire.requests if sock.host() == _TO)
    return (
        caught is None and got[0] == 200 and got[2] == b"page" and asked == 1,
        f"{caught or got!r}; the second host got {asked} requests",
    )


# Not one of the loopback names the app lets plain http reach, and still a name the run's network
# refusal lets through to urllib. `no_proxy` keeps urllib off the run's refusal proxy, and
# `_socket_wire` scripts every connection, so nothing leaves the machine.
_AWAY = "portal.localhost"


def _login_redirect_on_one_host(net, scheme):
    """One https request with a Cookie, answered by a redirect to `scheme://` on the same host."""
    def reply(sent: bytes) -> bytes:
        return _raw(302, Location=f"{scheme}://{_AWAY}/y") if sent.startswith(b"GET /x ") else _raw(200, b"page")

    with mock.patch.dict(os.environ, {"no_proxy": "*"}), _socket_wire(reply) as wire:
        got, caught = attempt(
            lambda: net.open(f"https://{_AWAY}/x", headers={"Cookie": "session=s3cret"}, follow_redirects=True)
        )
    carried = [sock.tls for sock in wire.sockets if b"session=s3cret" in b"".join(sock.sent)]
    return wire, got, caught, carried


def _same_host_redirect_to_plain_http_is_refused(net):
    wire, got, caught, carried = _login_redirect_on_one_host(net, "http")
    return (
        caught is not None and carried == [True] and not wire.leaks,
        f"{'raised ' + repr(caught) if caught else 'returned ' + repr(got)}; "
        f"the Cookie went over TLS={carried}",
    )


def _same_host_redirect_to_https_keeps_the_login(net):
    wire, got, caught, carried = _login_redirect_on_one_host(net, "https")
    return (
        caught is None and got[0] == 200 and carried == [True, True] and not wire.leaks,
        f"{caught or got!r}; the Cookie went over TLS={carried}",
    )


def _export_redirected(checks: Checks, call, start: Optional[str], following: str):
    """`call(tcg_export)` against a scripted host: a 302 to `following`, then a CSV.

    `start` is the URL override, or None for TCGplayer's own https URLs. The stub sits below
    `tcg_export._open`, so `requests` is every request that would have left, with its headers.
    Returns `(requests, answer, caught)`. No `.env` is read: `ENV_FILE` points at no file."""
    env = {"TCGPLAYER_STORE_COOKIE": _EXPORT_COOKIE, "no_proxy": "*"}
    if start:
        env["BANCHI_TCG_EXPORT_URL"] = start
    with mock.patch.dict(os.environ, env), \
            mock.patch.object(envfile, "ENV_FILE", Path(tempfile.gettempdir()) / "t7-redirect-no-such.env"), \
            mock.patch.object(envfile, "_from_file", set()), \
            mock.patch.object(envfile, "_loaded", False):
        os.environ.pop(envfile.FROM_FILE_ENV, None)
        if not start:
            os.environ.pop("BANCHI_TCG_EXPORT_URL", None)
        with scripted_wire((302, b"", {"Location": following}), (200, _EXPORT_CSV)) as wire:
            got, caught = attempt(lambda: call(tcg_export))
    checks.ok(
        bool(wire.requests) and wire.requests[0]["headers"].get("cookie") == _EXPORT_COOKIE and not wire.leaks,
        f"the request that met the redirect to {following} carried this case's own cookie",
        f"{len(wire.requests)} requests, {caught!r}",
    )
    return wire.requests, got, caught


_EXPORT_COOKIE = "TCGAuthTicket_Production=t7-not-a-real-session"
_EXPORT_CSV = b"TCGplayer Id,Product Name\n1,Synthetic\n"

# (label, the call, the host and path its default URL has)
_EXPORT_SENDERS = (
    ("the live download", lambda export: export.fetch_live(), "/Admin/Pricing/DownloadMyExportCSV"),
    ("the scoped export", lambda export: export.fetch(export.Scope(category_id=3)), "/admin/pricing/downloadexportcsv"),
)


def _export_redirect_cases(checks: Checks) -> None:
    """The seller session goes to a redirect only over https, or to loopback in a test.

    Both senders of the session are driven at TCGplayer's own https URL and answered with a
    redirect. A plain-http target is refused: no request reaches it, and the refusal never quotes
    the session. The https and loopback controls beside it still follow."""
    checks.note("")
    checks.note("EXPORT REDIRECT — the session never follows a redirect to plain http (scripted wire)")
    refused = [
        (label, call, f"http://store.tcgplayer.com{path}?again=1") for label, call, path in _EXPORT_SENDERS
    ]
    refused.append(("the live download, to another host", _EXPORT_SENDERS[0][1], "http://cdn.example.test/export.csv"))
    for label, call, following in refused:
        requests, _got, caught = _export_redirected(checks, call, None, following)
        plain = [r for r in requests if r["url"].startswith("http://")]
        checks.ok(
            not plain,
            f"{label}: a redirect to {following} sends no request over plain http",
            f"{len(plain)} plain request(s), with the cookie on "
            f"{sum(1 for r in plain if 'cookie' in r['headers'])}",
        )
        checks.ok(
            isinstance(caught, tcg_export.FetchRefusal)
            and bool(str(caught).strip())
            and "t7-not-a-real-session" not in str(caught),
            f"{label}: that redirect is refused with a sentence that does not quote the session",
            f"{type(caught).__name__ if caught else 'no refusal'}",
        )

    for label, call, path in _EXPORT_SENDERS:
        for following, keeps in (
            (f"https://store.tcgplayer.com{path}?again=1", True),
            ("https://cdn.example.test/export.csv", False),
        ):
            requests, got, caught = _export_redirected(checks, call, None, following)
            checks.ok(
                got == _EXPORT_CSV and len(requests) == 2 and requests[1]["url"] == following
                and (requests[1]["headers"].get("cookie") == _EXPORT_COOKIE) is keeps,
                f"{label}: a redirect to {following} is followed, {'with' if keeps else 'without'} the session (guard)",
                f"{len(requests)} requests, {caught!r}",
            )

    local = "http://127.0.0.1:9/admin/pricing/downloadexportcsv"
    for label, call, path in _EXPORT_SENDERS:
        following = f"http://127.0.0.1:9{path}?again=1"
        requests, got, caught = _export_redirected(checks, call, local, following)
        checks.ok(
            got == _EXPORT_CSV and len(requests) == 2 and requests[1]["headers"].get("cookie") == _EXPORT_COOKIE,
            f"{label}: a loopback test redirect over http keeps the session (guard)",
            f"{len(requests)} requests, {caught!r}",
        )


def check_net_write_is_not_resent_after_a_partial_send(checks: Checks) -> None:
    """D319 (one retry home), owner ruling: a TCGplayer write retries only when the request was never sent.

    A broken pipe or a reset on the BODY send leaves the headers already out, so the other end may
    have started the work. urllib wraps that `OSError` in a `URLError`, the same type as a refused
    connect, so only a socket scripted BELOW urllib shows whether the retry home tells them apart
    (`_socket_wire`). A refused connection and a failed name lookup never sent a byte, so a write
    still retries those, and a refusal is read by its type, not by an errno it may not carry.
    Every errno here is the `errno` constant: a number typed for one OS is another error on the next."""
    checks.note("")
    checks.note("NET REQUEST — a write is sent once after a partial send (real urllib, scripted socket)")
    net_cases(checks, (
        ("`idempotent=False`: a broken pipe on the body send, after the headers went out, is 1 request and raised, not Offline",
         lambda net: _write_broken_after_the_headers_is_one_request(net, BrokenPipeError(errno.EPIPE, "simulated: broken pipe"))),
        ("`idempotent=False`: a reset on the body send, after the headers went out, is 1 request and raised, not Offline",
         lambda net: _write_broken_after_the_headers_is_one_request(
             net, ConnectionResetError(errno.ECONNRESET, "simulated: reset by peer"))),
        ("`idempotent=False`: a refused connect never sent a byte, so it is still retried (guard)",
         lambda net: _write_that_never_connected_is_still_retried(
             net, ConnectionRefusedError(errno.ECONNREFUSED, "simulated: connection refused"))),
        ("`idempotent=False`: a refused connect that carries no errno never sent a byte, so it is still retried",
         lambda net: _write_that_never_connected_is_still_retried(net, ConnectionRefusedError())),
        ("`idempotent=False`: a failed name lookup never sent a byte, so it is still retried (guard)",
         lambda net: _write_that_never_connected_is_still_retried(
             net, socket.gaierror(socket.EAI_NONAME, "simulated: name lookup failed"))),
    ))


def check_net_redirect_never_carries_a_login_header(checks: Checks) -> None:
    """D319 (one retry home): `follow_redirects=True` must not hand a Cookie or an Authorization header to another host.

    urllib's redirect handler copies every request header to the new request, wherever it points. A
    call that carries a login and meets a redirect to another host must refuse, and the second host
    must never see the header. A call with no login header still follows the redirect. The redirect
    handler runs for real here: `scripted_wire` stubs the method that holds it (`_socket_wire`)."""
    checks.note("")
    checks.note("NET REQUEST — a login header never follows a redirect to another host (real urllib, scripted socket)")
    net_cases(checks, (
        ("`follow_redirects=True`: a `Cookie` header and a redirect to another host raise, and the second host is never sent it",
         lambda net: _redirect_with_a_login_header_is_refused(net, "Cookie", "session=s3cret")),
        ("`follow_redirects=True`: an `Authorization` header and a redirect to another host raise, and the second host is never sent it",
         lambda net: _redirect_with_a_login_header_is_refused(net, "Authorization", "Bearer s3cret")),
        ("`follow_redirects=True`: with no login header the redirect to another host is still followed (guard)",
         _redirect_without_a_login_header_is_followed),
        ("`follow_redirects=True`: a `Cookie` header and a redirect from https to http on the same host raise, and the Cookie never goes in clear",
         _same_host_redirect_to_plain_http_is_refused),
        ("`follow_redirects=True`: a redirect from https to https on the same host keeps the `Cookie` header (guard)",
         _same_host_redirect_to_https_keeps_the_login),
    ))
    _export_redirect_cases(checks)


# ------------------------------------------ D319, a degraded host gets one attempt, never none


def _next_call_after_three_losses(host, lose, call):
    """Lose three calls on three URLs of one host through `lose(url)`, then make `call(url)` on a fourth.

    The wire answers 503 to every request, so the fourth call's request count reads straight off the
    rule: 1 when the host is degraded, 3 when it is not, 0 when the call is refused unsent. Returns
    `(requests it made, pauses it took, what it returned or raised)`. Only the fourth call is counted:
    how the first three are paced is rule C's."""
    base = f"https://{host}.example.test"
    with scripted_wire(503) as wire:
        for index in range(3):
            attempt(lambda index=index: lose(f"{base}/lost{index}"))
        before, slept = len(wire.requests), len(wire.pauses)
        got, caught = attempt(lambda: call(f"{base}/next"))
    return len(wire.requests) - before, len(wire.pauses) - slept, caught or got


def _degraded_host_sends_one_request(host, lose, call):
    sent, paused, result = _next_call_after_three_losses(host, lose, call)
    return sent == 1 and paused == 0, f"the fourth call made {sent} requests and {paused} pauses, {result!r}"


def _degraded_host_net_open(net):
    return _degraded_host_sends_one_request("g-open", net.open, net.open)


def _degraded_host_portal_press(net):
    from server import portal_http

    def press(url):
        return portal_http.send(
            urllib.request.Request(url), timeout=9, max_bytes=1 << 16,
            unreachable=lambda cause: RuntimeError("unreachable"), dropped=lambda: RuntimeError("dropped"),
        )

    return _degraded_host_sends_one_request("g-press", net.open, press)


def _degraded_host_model_download(net):
    from identify import match

    with isolated_home() as home:
        dest = Path(home) / "g-model" / "model.onnx"

        def download(url):
            return match.download_model(dest, url)

        return _degraded_host_sends_one_request("g-model", download, download)


def _degraded_host_recovers_on_a_success(net):
    flaky = []

    def answer(url):
        if url.endswith("/good"):
            return b"ok"
        if url.endswith("/flaky"):
            flaky.append(url)
            return 503 if len(flaky) == 1 else b"ok"
        return 503

    host = "https://g-reset.example.test"
    with scripted_wire(answer) as wire:
        for index in range(3):
            attempt(lambda index=index: net.open(f"{host}/lost{index}"))
        first, caught = attempt(lambda: net.open(f"{host}/good"))
        before = len(wire.requests)
        second, caught2 = attempt(lambda: net.open(f"{host}/flaky"))
    sent = len(wire.requests) - before
    return (
        first is not None and first[0] == 200 and second is not None and second[0] == 200 and sent == 2,
        f"a success on the degraded host: {caught or first!r}; the call after it made {sent} requests, {caught2 or second!r}",
    )


def _lost_writes_do_not_degrade_the_host(net):
    host = "https://g-write.example.test"
    with scripted_wire(lambda url: _REFUSED if url.rsplit("/", 1)[1].startswith("w") else 503) as wire:
        for index in range(3):
            attempt(lambda index=index: net.request(f"{host}/w{index}", **_WRITE))
        before = len(wire.requests)
        attempt(lambda: net.open(f"{host}/read"))
    sent = len(wire.requests) - before
    return sent == 3, f"after three lost writes the first read made {sent} requests, not 3"


def check_net_degraded_host_gets_one_attempt(checks: Checks) -> None:
    """D319 (one retry home), owner ruling: a call is never refused unsent, and a degraded host gets ONE attempt.

    After `PAUSE_AFTER_FAILURES` (3) calls lost in a row on one host, every call to it makes exactly
    one request and takes no retry pause, for `net.open`, a portal press (`server/portal_http.send`) and
    `match.download_model` alike, with no flag to opt out. Any success resets the count, so the call after
    it retries in full. A lost write does not count. Every case names its own host: the count is shared
    by the process."""
    checks.note("")
    checks.note("NET REQUEST — a degraded host gets one attempt, never none")
    net_cases(checks, (
        ("after 3 calls lost in a row, the next `net.open` is 1 request with no pause",
         _degraded_host_net_open),
        ("after 3 calls lost in a row, a portal press (`portal_http.send`) is 1 request with no pause",
         _degraded_host_portal_press),
        ("after 3 calls lost in a row, `match.download_model` is 1 request with no pause",
         _degraded_host_model_download),
        ("a success on a degraded host resets the count: the call after it retries in full (503 then 200 is 2 requests)",
         _degraded_host_recovers_on_a_success),
        ("three lost writes do not degrade the host: the next read still gets all 3 attempts (guard)",
         _lost_writes_do_not_degrade_the_host),
    ))


# ------------------------------- D319 review round 2: any other HTTP answer resets the count


def _answer_then_lose(net, host, code):
    """Degrade `host` with three lost 503s, answer one call with `code`, then lose another call.

    Returns `(the answer, the exception, requests the answer took, requests the next lost call took)`.
    The wire answers 503 to every URL but `/answer`, so the last number reads straight off the rule:
    1 while the host is still degraded, 3 once the answer has reset the count."""
    base = f"https://{host}.example.test"
    with scripted_wire(lambda url: code if url.endswith("/answer") else 503) as wire:
        for index in range(3):
            attempt(lambda index=index: net.open(f"{base}/lost{index}"))
        before = len(wire.requests)
        got, caught = attempt(lambda: net.open(f"{base}/answer"))
        middle = len(wire.requests)
        attempt(lambda: net.open(f"{base}/lost-again"))
    return got, caught, middle - before, len(wire.requests) - middle


def _an_answer_resets_the_count(net, code):
    got, caught, asked, then = _answer_then_lose(net, f"g-answer-{code}", code)
    return (
        got is not None and got[0] == code and asked == 1 and then == 3,
        f"HTTP {code}: {caught or (got and got[0])!r} took {asked} requests; "
        f"the next lost call took {then} requests, not 3 (the host is still degraded)",
    )


def _a_plain_500_does_not_reset_the_count(net):
    got, caught, asked, then = _answer_then_lose(net, "g-answer-500", 500)
    return (
        got is not None and got[0] == 500 and asked == 1 and then == 1,
        f"HTTP 500: {caught or (got and got[0])!r} took {asked} requests; the next lost call took {then}, not 1",
    )


def check_net_degraded_host_is_reset_by_any_other_answer(checks: Checks) -> None:
    """D319 (one retry home), review round 2: ANY HTTP answer but a 429 or a 5xx resets the lost-call count.

    A host that answers 403 or 404 is up: it is not lost. After three lost calls the host is degraded
    and sends one request per call; one 4xx answer must end that, so the next lost call retries in
    full (3 requests). A plain 500 is a 5xx: it neither counts nor resets, so the host stays
    degraded (guard). Every case names its own host: the count is shared by the process."""
    checks.note("")
    checks.note("NET REQUEST — a 4xx answer resets the lost-call count, a plain 500 does not")
    net_cases(checks, (
        *(
            (f"after 3 lost calls, a HTTP {code} answer resets the count: the next lost call gets all 3 requests",
             lambda net, code=code: _an_answer_resets_the_count(net, code))
            for code in (400, 401, 403, 404)
        ),
        ("after 3 lost calls, a plain 500 answer does not reset the count: the next lost call is 1 request (guard)",
         _a_plain_500_does_not_reset_the_count),
    ))


# ------------ D319 review round 2: a write that may have been sent is never "could not reach host"


class _Unreached(Exception):
    """What a test's `unreachable` builds: the host was never reached."""


class _Dropped(Exception):
    """What a test's `dropped` builds: a socket failure that may have followed a send."""


def _portal_send(url, *, data=None, idempotent=True):
    from server import portal_http

    return portal_http.send(
        urllib.request.Request(url, data=data, method="POST" if data else "GET"),
        timeout=9, max_bytes=1 << 16,
        unreachable=_Unreached, dropped=_Dropped, idempotent=idempotent,
    )


# Both end as `net.Dropped` for a write, and urllib wraps both in a `URLError`, the same type as a
# refused connect: the portal door must tell them from it by the retry home's verdict, not the wrapper.
_WRITES_THAT_DROP = (
    ("a broken pipe on the body send", lambda: ("body", BrokenPipeError(errno.EPIPE, "simulated: broken pipe"))),
    ("a failed TLS handshake", lambda: ssl.SSLError(1, "[SSL: WRONG_VERSION_NUMBER] simulated: wrong version")),
)


def _a_write_that_drops_is_net_dropped(net, step, host):
    with _socket_wire(step(), _raw(200, b"done")) as wire:
        got, caught = attempt(lambda: net.open(f"http://127.0.0.1/{host}", **_WRITE))
    return (
        isinstance(caught, net.Dropped) and wire.connects == 1 and not wire.pauses,
        f"{caught or got!r} after {wire.connects} connects, pauses {wire.pauses}",
    )


# THE SCRIPTED HOSTS IN THIS SECTION ARE LOOPBACK. The wire answers every connect, so no host is reached,
# but the run's network refusal would stop a non-loopback name in urllib before the wire saw it.
def _portal_send_reports_a_dropped_write_as_dropped(net, step, host):
    with _socket_wire(step(), _raw(200, b"done")) as wire:
        got, caught = attempt(lambda: _portal_send(f"http://127.0.0.1/{host}", data=b"x=1", idempotent=False))
    detail = f"{caught or got!r} after {wire.connects} connects, pauses {wire.pauses}"
    if isinstance(caught, _Unreached):
        detail += ": a write that may have been sent was reported as never reached"
    return isinstance(caught, _Dropped) and wire.connects == 1 and not wire.pauses, detail


def _reset_after_send(sent):
    raise ConnectionResetError(errno.ECONNRESET, "simulated: reset by peer")


def _tcg_write(step):
    url = "http://127.0.0.1/admin/pricing/stagedupload"
    with _socket_wire(step, _raw(200, b"done")) as wire:
        got, caught = attempt(lambda: tcg_export._open(url, cookie="session=fixture", data=b"x=1", idempotent=False))
    return got, caught, wire


def _tcg_export_reports_a_dropped_write_like_any_other_drop(net, step):
    """The reference is a reset after the send, which has always taken the dropped path."""
    _, reference, _ = _tcg_write(_reset_after_send)
    got, caught, wire = _tcg_write(step())
    refused = isinstance(caught, tcg_export.FetchRefusal)
    return (
        refused and caught.code == "tcg_unreachable" and isinstance(reference, tcg_export.FetchRefusal)
        and caught.message == reference.message and "Could not reach" not in caught.message
        and wire.connects == 1,
        f"{caught or got!r} (code {getattr(caught, 'code', None)}) after {wire.connects} connects; "
        f"the reference drop said {getattr(reference, 'message', reference)!r}",
    )


def _a_write_that_never_connected_is_still_unreachable(net):
    refusal = ConnectionRefusedError(errno.ECONNREFUSED, "simulated: connection refused")
    with _socket_wire(refusal) as wire:
        got, caught = attempt(lambda: _portal_send("http://127.0.0.1/w-refused", data=b"x=1", idempotent=False))
    return (
        isinstance(caught, _Unreached) and hasattr(caught.args[0], "reason") and wire.connects == 3,
        f"{caught or got!r} after {wire.connects} connects",
    )


def _a_read_that_stalls_is_still_dropped(net):
    def stall(sent):
        raise TimeoutError("simulated: read timed out")

    with _socket_wire(stall) as wire:
        got, caught = attempt(lambda: _portal_send("http://127.0.0.1/r-stall"))
    return isinstance(caught, _Dropped) and wire.connects == 3, f"{caught or got!r} after {wire.connects} connects"


def check_net_portal_write_that_drops_is_not_unreachable(checks: Checks) -> None:
    """D319 (one retry home), review round 2: `portal_http.send` reports a write that ends as `net.Dropped` through `dropped`.

    A broken pipe on the body send, or a failed TLS handshake, makes urllib raise a `URLError`: the same
    wrapper as a refused connect. `send` read that wrapper and chose `unreachable`, so such a write
    was reported as "could not reach host", which says nothing was sent. It may have been. The retry
    home already draws the line: `net.Offline` never connected, `net.Dropped` may have been sent. The
    host keeps its `tcg_unreachable` code and says what a drop says. A refused write that never
    connected stays `unreachable`, and a read that stalls after the connect stays `dropped` (guards).

    Real urllib and http.client, only the socket scripted (`_socket_wire`)."""
    checks.note("")
    checks.note("PORTAL WRITE — a drop that may have followed a send is not `could not reach host` (real urllib, scripted socket)")
    cases = []
    for index, (name, step) in enumerate(_WRITES_THAT_DROP):
        cases += [
            (f"{name} on a write is `net.Dropped`, one connect, no retry (premise)",
             lambda net, step=step, index=index: _a_write_that_drops_is_net_dropped(net, step, f"p-net-{index}")),
            (f"`portal_http.send`: {name} on a write goes through `dropped`, never `unreachable`",
             lambda net, step=step, index=index: _portal_send_reports_a_dropped_write_as_dropped(net, step, f"p-send-{index}")),
            (f"`tcg_export._open`: {name} on a write is `tcg_unreachable` with the message of any other drop, not `Could not reach`",
             lambda net, step=step: _tcg_export_reports_a_dropped_write_like_any_other_drop(net, step)),
        ]
    cases += [
        ("`portal_http.send`: a write whose connect is refused every time is still `unreachable` (guard)",
         _a_write_that_never_connected_is_still_unreachable),
        ("`portal_http.send`: a read that stalls after the connect is still `dropped` (guard)",
         _a_read_that_stalls_is_still_dropped),
    ]
    net_cases(checks, cases)


# ------------------------------------------------- D319, the TCGplayer export reads through it


_PORTAL ="https://portal.example.test/admin/pricing/downloadexportcsv"


def check_tcg_export_reads_retry_through_the_one_home(checks: Checks) -> None:
    """D319 (one retry home): `tcg_export._open` and `_post_export` are READS, so they retry.

    A GET and the export's POST (it is a read: the body carries a filter, nothing is changed at
    TCGplayer) each survive one 503 before the file. The POST must send the same body again.

    The portal URL is a `.test` name and the wire is scripted below `urlopen`: nothing is sent."""
    checks.note("")
    checks.note("TCG EXPORT READS — a 503 then the file succeeds (scripted wire)")
    os.environ[tcg_export.COOKIE_ENV] = "session=fixture"
    os.environ[tcg_export.URL_ENV] = _PORTAL
    csv_answer = (200, b"a,b\n1,2\n", {"Content-Type": "text/csv"})

    with scripted_wire(503, csv_answer) as wire:
        got, caught = attempt(lambda: tcg_export._open("https://portal.example.test/export", cookie="session=fixture"))
    checks.ok(
        caught is None and got[0] == 200 and got[2] == b"a,b\n1,2\n" and len(wire.requests) == 2,
        "`_open` GET: a 503 then 200 returns the file after 2 requests",
        f"got {got!r} {caught!r} after {len(wire.requests)} requests",
    )

    with scripted_wire(503, csv_answer) as wire:
        got, caught = attempt(lambda: tcg_export._post_export({"filters": {}}))
    sent = [(r["method"], r["data"]) for r in wire.requests]
    checks.ok(
        got == b"a,b\n1,2\n" and len(sent) == 2 and sent[0] == sent[1] and sent[0][0] == "POST",
        "the export POST (a read): a 503 then 200 returns the file, and the second request carries the same body",
        f"got {got!r} {caught!r}, sent {[(m, bool(d)) for m, d in sent]}",
    )

    with scripted_wire(500, csv_answer) as wire:
        got, caught = attempt(lambda: tcg_export._post_export({"filters": {}}))
    checks.ok(
        isinstance(caught, tcg_export.FetchRefusal) and len(wire.requests) == 1,
        "and a plain 500 is one request, refused as before",
        f"got {got!r} {caught!r} after {len(wire.requests)} requests",
    )


# --------------------------------------------- D319, the paid batch start is never retried


def check_batch_create_is_never_retried(checks: Checks) -> None:
    """D319 (one retry home), owner ruling: `batches.create` (PAID) runs with SDK `max_retries=0`.

    A create that the SDK retried could start a second paid batch for the same cards, so a failed
    create is raised once. `batches.retrieve` and `batches.results` are reads and keep the SDK's
    default retries. Counted over the REAL SDK with its HTTP layer replaced by a mock transport, so
    the number is the retries the SDK really makes, whichever way the builder asks for none. The
    SDK class is replaced for the block, so a client built inside `run_batch` is stubbed too."""
    import anthropic

    checks.note("")
    checks.note("BATCH — create makes one request, retrieve and results keep the SDK default (mock transport)")
    http = sdk_http()
    if http is None:
        checks.ok(False, "the SDK's HTTP library offers a mock transport", "none found in the SDK's base client")
        return

    counts: dict = {}
    mode = {"create_down": False, "flaky": {}}
    overloaded = {"type": "error", "error": {"type": "overloaded_error", "message": "simulated"}}
    results_url = "https://anthropic.example.test/v1/messages/batches/msgbatch_fixture/results"
    ended = {
        "id": "msgbatch_fixture", "type": "message_batch", "processing_status": "ended",
        "request_counts": {"processing": 0, "succeeded": 1, "errored": 0, "canceled": 0, "expired": 0},
        "created_at": "2026-01-01T00:00:00Z", "expires_at": "2026-01-02T00:00:00Z", "ended_at": "2026-01-01T00:05:00Z",
        "cancel_initiated_at": None, "archived_at": None, "results_url": results_url,
    }

    def handler(request):
        label = "create" if request.method == "POST" else "results" if request.url.path.endswith("/results") else "retrieve"
        counts[label] = counts.get(label, 0) + 1
        if (label == "create" and mode["create_down"]) or mode["flaky"].get(label, 0) > 0:
            mode["flaky"][label] = mode["flaky"].get(label, 0) - 1
            return http.Response(503, json=overloaded)
        if label == "results":
            return http.Response(200, content=b"", headers={"content-type": "application/x-jsonl"})
        return http.Response(200, json=ended)

    class Stubbed(anthropic.Anthropic):
        def __init__(self, *args, **kwargs):
            kwargs["http_client"] = http.Client(transport=http.MockTransport(handler))
            super().__init__(*args, **kwargs)

    items = [batch.ImageRequest("card-1", "image/jpeg", "QUJD")]

    def press():
        return batch.run_batch(items, api_key="sk-ant-fixture", poll_seconds=0)

    with scripted_wire(), mock.patch.object(anthropic, "Anthropic", Stubbed):
        mode["create_down"] = True
        counts.clear()
        _, caught = attempt(press)
        checks.ok(
            isinstance(caught, batch.BatchError) and counts.get("create") == 1,
            "a create that the API answers 503 is raised once: exactly 1 POST, no SDK retry",
            f"{caught!r}; requests {counts}",
        )

        mode["create_down"] = False
        mode["flaky"] = {"retrieve": 1, "results": 1}
        counts.clear()
        run, caught = attempt(press)
        checks.ok(
            caught is None and run.batch_ids == ["msgbatch_fixture"] and counts.get("create") == 1,
            "a create that is answered goes out once",
            f"{caught!r}; requests {counts}",
        )
        checks.ok(
            caught is None and counts.get("retrieve", 0) >= 2,
            "`retrieve` keeps the SDK default: a 503 then 200 is read through",
            f"{caught!r}; requests {counts}",
        )
        checks.ok(
            caught is None and counts.get("results") == 2,
            "`results` keeps the SDK default: a 503 then 200 is read through",
            f"{caught!r}; requests {counts}",
        )


def check_scope_preview_reads_identifications_once(checks: Checks) -> None:
    """One `GET .../scope` reads the run's identifications once (DEBT61, open build proposals).

    `do_pipeline_scope` counted the cards through `_scope_counts`, then `_scope_for_run` called
    `_scope_counts` again, so one press read the same file (or the store, for a store-backed run)
    twice. The spy sits on `Run.read_identifications`, the one reader `_scope_counts` goes through,
    and on the class because `open_run` builds a fresh `Run` per call. It wraps the scope call
    alone, so the fixture's own reads are not counted.

    `games` is asserted non-empty: with no game to ask for, `_scope_for_run` is never entered and
    the count is one for the wrong reason.

    A CARD WHOSE GAME CHANGED AFTER ITS READ is not in the fetch, unless no other card is left:
    then its new game's export lets the join file it in Review.
    """
    checks.note("")
    checks.note("SCOPE PREVIEW — the identifications are read once")
    with isolated_home():
        run, _ = seam_run(checks, [(1, 1, "Dunsparce", "120", None)], join=False)
        original = runs.Run.read_identifications
        reads = []

        def spy(self):
            reads.append(self.directory.name)
            return original(self)

        with mock.patch.object(runs.Run, "read_identifications", spy):
            answer = pipeline_routes.do_pipeline_scope(run.name, {})
    checks.equal(
        [(g["game"], g["cards"]) for g in answer["games"]],
        [("pokemon", 1)],
        "fixture: the scope answer counts the run's one card, so the second counter was entered",
    )
    checks.equal(
        len(reads), 1,
        f"one scope preview reads the run's identifications once, not once per counter: {reads}",
    )

    with isolated_home():
        run, _ = seam_run(checks, [(1, 1, "Dunsparce", "120", None), (1, 2, "Articuno", "161", None)], join=False)
        payload = run.read_identifications()
        for record in payload["cards"].values():
            record.update(game="pokemon", cid=cid_at(1, record["index"]))
        run.write_identifications(payload)
        for index, label, want in (
            (2, "one card of two changed game: only the unchanged card is asked for", [("pokemon", 1)]),
            (1, "every card changed game: the new game is asked for", [("riftbound", 2)]),
        ):
            capture_server.do_put_card(1, index, {"game": "riftbound", "cid": cid_at(1, index)})
            answer = pipeline_routes.do_pipeline_scope(run.name, {})
            checks.equal([(g["game"], g["cards"]) for g in answer["games"]], want, label)


@contextmanager
def _declaring_server(declared: Optional[int], body: bytes):
    """A loopback answer that declares `declared` bytes (None: no length), sends `body` and closes."""

    class Answer(http.server.BaseHTTPRequestHandler):
        def log_message(self, fmt, *args):  # noqa: A003
            pass

        def do_GET(self):  # noqa: N802
            self.send_response(200)
            if declared is not None:
                self.send_header("Content-Length", str(declared))
            self.end_headers()
            self.wfile.write(body)

    server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), Answer)
    server.daemon_threads = True
    thread = _spawn_server(server)
    try:
        yield f"http://127.0.0.1:{server.server_address[1]}/export.csv"
    finally:
        server.shutdown()
        server.server_close()
        thread.join(5)


def check_net_short_body_is_a_failed_download(checks: Checks) -> None:
    """A BODY SHORTER THAN ITS DECLARED LENGTH IS A FAILED DOWNLOAD, for every way of reading it.

    `http.client` hands a bounded or a block read the short body with no error, so a connection
    that closed early read as a whole file."""
    checks.note("")
    checks.note("NET — a download shorter than declared is a failure")
    from pipeline import net

    ways = (
        ("a whole read", lambda url: net.request(url)),
        ("a read capped by max_bytes", lambda url: net.request(url, max_bytes=4096)),
        ("a streamed read", lambda url: net.request(url, on_chunk=lambda block, headers: None)),
    )
    for label, read in ways:
        fresh_hosts()
        with _declaring_server(1000, b"x" * 100) as url, quiet():
            answer, caught = attempt(lambda read=read, url=url: read(url))
        checks.ok(
            isinstance(caught, net.NetError),
            f"100 of 1000 declared bytes is a failed download ({label})",
            f"answered {len(answer or b'')} bytes, raised {caught!r}",
        )
    for label, declared, size, cap, want in (
        ("a whole body", 100, 100, None, 100),
        ("a body over the caller's own cap", 100, 100, 10, 11),
        ("a body with no declared length", None, 100, 4096, 100),
    ):
        fresh_hosts()
        with _declaring_server(declared, b"x" * size) as url, quiet():
            answer, caught = attempt(lambda url=url, cap=cap: net.request(url, max_bytes=cap))
        checks.equal((len(answer or b""), caught), (want, None), f"CONTROL: {label} is read")
    fresh_hosts()


CHECKS = (
    check_crop_preview,
    check_export_fetch,
    check_key_rotation,
    check_net_request_retries_like_fetch_json,
    check_net_request_unsafe_writes,
    check_net_request_shares_one_host_state,
    check_net_write_is_not_resent_after_a_partial_send,
    check_net_redirect_never_carries_a_login_header,
    check_net_degraded_host_gets_one_attempt,
    check_net_degraded_host_is_reset_by_any_other_answer,
    check_net_portal_write_that_drops_is_not_unreachable,
    check_tcg_export_reads_retry_through_the_one_home,
    check_batch_create_is_never_retried,
    check_net_short_body_is_a_failed_download,
    check_scope_preview_reads_identifications_once,
)
