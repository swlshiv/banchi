"""T7 group: card previews crop to the card (owner ruling after D38's `contain`).

Part of `harness/tests/t7_store_and_seams.py` (one verdict). `CHECKS` is this group's checks in
the order `CHECK_ORDER` runs them.

THE NAMES THE BUILDER FOLLOWS (this file is their spec):
  * `capture_server.do_photo_by_card(cid, if_none_match=None, version=None, crop=False)`: with
    `crop=True` the bytes are the card's region, else the stored bytes. The route spells it
    `GET /photo/by-card/<cid>?crop=card`. A refusal or no box answers the stored bytes.
  * `identify.images.preview_rect(path) -> Optional[(l, t, r, b)]`: the ONE home of the preview
    cut. It finds with `images.card_box_for`, the one guarded box the run also cuts with
    (the model's box, else `detect_card`'s when `crop_refusal` refuses it), and guards the answer
    with `crop_refusal`. Cached per photograph.
  * No new threshold and no second crop rule: `images.SMALL_CROP_AREA`/`MIN_CROP_DETAIL` only.

A SMALL PICTURE LOADS A SMALL FILE. Both photo routes take `width=480` or `width=960`:
  * any other value is a 400. No `width` answers the stored bytes, as before;
  * the answer is a JPEG that DISPLAYS that wide (its orientation tag applied), of the photograph,
    or of its crop when `crop=card` stands beside it, scaled down and never up;
  * `identify.images.SCALE_RULE_VERSION` rides in a scaled answer's ETag, as `CROP_RULE_VERSION`
    does in a crop's, and a scaled answer is cached no longer than a day;
  * a scaling that fails answers the stored bytes, cached for seconds only.
"""

from __future__ import annotations

import io
import re
import time
from contextlib import contextmanager

from harness.tests import Checks
from harness.tests.t7.common import QuietHandler, _spawn_server, isolated_home, request
from server import capture_server
from store import photos
from store.session import Store

FRAME = (900, 1600)  # 9/16, as the rig shoots
CARD_ASPECT = 63 / 88


def _jpeg(image) -> bytes:
    out = io.BytesIO()
    image.save(out, "JPEG", quality=92)
    return out.getvalue()


def _clear_card_frame(tilt: float = 0.0):
    """A card filling 56% of a tall frame on a flat mat, white number band at its foot."""
    from PIL import Image, ImageDraw

    frame = Image.new("RGB", FRAME, (28, 30, 34))
    w, h = 760, 1060
    card = Image.new("RGB", (w, h), (238, 232, 214))
    pen = ImageDraw.Draw(card)
    pen.rectangle([8, 8, w - 9, h - 9], outline=(40, 40, 40), width=6)
    pen.rectangle([int(w * .06), int(h * .03), int(w * .94), int(h * .15)], fill=(210, 190, 120))
    pen.rectangle([int(w * .08), int(h * .86), int(w * .34), int(h * .95)], fill=(255, 255, 255))
    if tilt:
        card = card.rotate(tilt, expand=True, fillcolor=(28, 30, 34))
    frame.paste(card, ((FRAME[0] - card.width) // 2, (FRAME[1] - card.height) // 2))
    return frame


def _noisy_frame_with_tiny_card():
    """Texture everywhere EXCEPT a 200x280 card: a box on the card keeps little of the detail."""
    import numpy
    from PIL import Image, ImageDraw

    rng = numpy.random.default_rng(3)
    frame = Image.fromarray(rng.integers(0, 255, (FRAME[1], FRAME[0], 3), dtype=numpy.uint8))
    ImageDraw.Draw(frame).rectangle([100, 100, 299, 379], fill=(238, 232, 214))
    return frame


def _store_photo(blob: bytes) -> str:
    cid = photos.sha256_of_bytes(blob)
    photos.write(cid, blob)
    with Store().write() as snapshot:
        snapshot.inventory.allocate_capture(1, game="pokemon", cid=cid)
    return cid


@contextmanager
def _counting_finders():
    """Count every call of `images.card_box_for`, the one home of the card box that the preview
    and the run both read. The finders behind it are its business, so the cache is asserted by
    how often the home is asked."""
    from identify import images

    calls = {"home": 0}
    real = images.card_box_for

    def counted(*a, **k):
        calls["home"] += 1
        return real(*a, **k)

    images.card_box_for = counted
    try:
        yield calls
    finally:
        images.card_box_for = real


def _cropped(cid):
    """`do_photo_by_card(..., crop=True)` bytes, or None when the seam does not exist yet."""
    try:
        blob, _ = capture_server.do_photo_by_card(cid, crop=True)
        return blob
    except TypeError:
        return None


def check_preview_crop_yields_card(checks: Checks) -> None:
    """The photo with `crop` is the card: card aspect, number band inside, smaller than frame."""
    from PIL import Image

    checks.note("")
    checks.note("PREVIEW CROP — A CLEAR CARD COMES BACK AS THE CARD")
    with isolated_home():
        original = _jpeg(_clear_card_frame())
        cid = _store_photo(original)
        blob = _cropped(cid)
        checks.ok(blob is not None, "do_photo_by_card accepts crop=True (the builder's seam)")
        if blob is None:
            return
        image = Image.open(io.BytesIO(blob)).convert("RGB")
        w, h = image.size
        checks.ok(w < FRAME[0] and h < FRAME[1], f"the crop is smaller than the frame ({w}x{h})")
        checks.ok(
            h > w and abs(w / h - CARD_ASPECT) < 0.08,
            # D125: the finder's box is the card as the model sees it (0.778 here), never reshaped
            # to CARD_ASPECT. So check portrait and near card aspect, not the corrected aspect.
            f"the crop is card-shaped: portrait, near geometry.CARD_ASPECT ({w / h:.3f})",
        )
        band = image.crop((int(w * .05), int(h * .80), int(w * .40), h))
        white = sum(1 for p in band.getdata() if min(p) > 245) / (band.width * band.height)
        checks.ok(white > 0.05, f"the number band is inside the crop ({white:.2f} white)")
        checks.ok(
            capture_server.do_photo_by_card(cid)[0] == original,
            "without crop the stored bytes are untouched",
        )


def check_preview_crop_refused_sends_whole_photo(checks: Checks) -> None:
    """A refused model box gets `card_box_for`'s answer, the same cut the run makes: the
    `detect_card` box when it finds the card, the stored bytes when it finds nothing too."""
    import geometry
    from PIL import Image

    checks.note("")
    checks.note("PREVIEW CROP: A REFUSED MODEL BOX GETS THE RUN'S CUT (`card_box_for`)")
    with isolated_home():
        # A model box over the lower part of a clear card: the guard refuses it, `detect_card`
        # finds the whole card.
        original = _jpeg(_clear_card_frame())
        cid = _store_photo(original)
        found = geometry.detect_card(Image.open(io.BytesIO(original)))
        part = geometry.CardBox(
            angle=0.0, left=found.left, right=found.right,
            top=found.top + (found.bottom - found.top) * 0.55, bottom=found.bottom,
            fill=0.9, aspect=0.5, method="dfine",
        )
        real = geometry.locate_card
        geometry.locate_card = lambda *a, **k: part
        try:
            blob = _cropped(cid)
        finally:
            geometry.locate_card = real
        checks.ok(blob is not None, "do_photo_by_card accepts crop=True (the builder's seam)")
        checks.ok(blob != original, "a refused model box with a `detect_card` box answers that crop, not the whole photo")
        if blob is not None and blob != original:
            w, h = Image.open(io.BytesIO(blob)).size
            checks.ok(h > w and w < FRAME[0] and h < FRAME[1], f"and the crop is the card ({w}x{h})")

        # Refused model box and `detect_card` finds nothing: no box, the whole stored photo.
        tiny = _jpeg(_noisy_frame_with_tiny_card())
        cid = _store_photo(tiny)
        wrong = geometry.CardBox(0.0, 0.11, 0.06, 0.33, 0.24, 0.9, CARD_ASPECT, "dfine")
        real, real_detect = geometry.locate_card, geometry.detect_card
        geometry.locate_card = lambda *a, **k: wrong
        geometry.detect_card = lambda *a, **k: None
        try:
            blob = _cropped(cid)
        finally:
            geometry.locate_card, geometry.detect_card = real, real_detect
        checks.ok(blob == tiny, "a refused model box and a `detect_card` that finds nothing answer the whole stored photo")

        blank = _jpeg(Image.new("RGB", FRAME, (40, 40, 40)))
        cid = _store_photo(blank)
        checks.ok(_cropped(cid) == blank, "no box found answers the whole stored photo")


def check_preview_finder_runs_once_per_photo(checks: Checks) -> None:
    """Listing does not ask `card_box_for`; N crop reads of one photo ask it at most once."""
    checks.note("")
    checks.note("PREVIEW CROP: `card_box_for` IS NOT IN THE LISTING PATH AND RUNS ONCE PER PHOTO")
    with isolated_home():
        cids = [_store_photo(_jpeg(_clear_card_frame(tilt=0.2 * n))) for n in range(3)]
        with _counting_finders() as calls:
            capture_server.do_inventory()
            capture_server.do_boxes()
            checks.equal(calls["home"], 0, "listing a box of cards runs no card box")
            for _ in range(3):
                _cropped(cids[0])
            checks.ok(
                calls["home"] == 1,
                f"three crop reads of one photo run `card_box_for` exactly once ({calls['home']})",
            )


def _ex(cid, **kw):
    """`do_photo_by_card_ex` on a versioned crop read: (bytes, etag, final)."""
    return capture_server.do_photo_by_card_ex(cid, version=kw.pop("version", "v1"), crop=True, **kw)


@contextmanager
def _clean_preview_cache():
    """Run with an empty preview cache and a fresh model-load state; put back the cap, the rule
    version and `card_box`'s load state after. A failed load earlier in the process would otherwise
    keep `final` False for `RETRY_AFTER` and fail a check that has nothing wrong."""
    from geometry import card_box
    from identify import images

    saved = (images.PREVIEW_CACHE_BYTES, images.CROP_RULE_VERSION)
    saved_box = (card_box._session, card_box._failed_at)
    card_box._session, card_box._failed_at = None, 0.0
    images._preview_cache.clear()
    images._preview_cache_bytes = 0
    try:
        yield images
    finally:
        images.PREVIEW_CACHE_BYTES, images.CROP_RULE_VERSION = saved
        card_box._session, card_box._failed_at = saved_box
        images._preview_cache.clear()
        images._preview_cache_bytes = 0


def check_preview_busy_finder_answers_whole_photo(checks: Checks) -> None:
    """A busy finder is never waited on: whole photo, an ETag ending `p`, not final (no long cache)."""
    checks.note("")
    checks.note("PREVIEW CROP — A BUSY FINDER ANSWERS THE WHOLE PHOTO AT ONCE")
    with isolated_home(), _clean_preview_cache() as images:
        original = _jpeg(_clear_card_frame(tilt=0.3))
        cid = _store_photo(original)
        with _counting_finders() as calls:
            images._finder_lock.acquire()
            try:
                blob, etag, final = _ex(cid)
            finally:
                images._finder_lock.release()
            checks.ok(blob == original, "a busy finder answers the whole stored photo")
            checks.ok(etag.endswith('p"'), f"its ETag ends in p ({etag})")
            checks.ok(final is False, "the answer is not final, so the route sends no long cache")
            checks.equal(calls["home"], 0, "a busy finder runs no `card_box_for`")
            blob, etag, final = _ex(cid)
            checks.ok(blob is not None and blob != original, "the next read, finder free, is the crop")
            checks.ok(final is True and not etag.endswith('p"'), "the crop is final and its ETag is not a p ETag")


def check_preview_failures_are_never_cached(checks: Checks) -> None:
    """A raising finder or a failed model load is served whole but runs `card_box_for` again next time."""
    import geometry

    checks.note("")
    checks.note("PREVIEW CROP — A FAILURE IS SERVED BUT NEVER CACHED")
    with isolated_home(), _clean_preview_cache():
        original = _jpeg(_clear_card_frame(tilt=0.4))
        cid = _store_photo(original)
        real = geometry.locate_card
        runs = {"n": 0}

        def raising(*a, **k):
            runs["n"] += 1
            raise RuntimeError("finder broke")

        geometry.locate_card = raising
        try:
            first = _ex(cid)
            second = _ex(cid)
        finally:
            geometry.locate_card = real
        checks.ok(first[0] == original and first[2] is False, "a raising finder answers the whole photo, not final")
        checks.equal(runs["n"], 2, "a raising finder is asked again on the next request")
        checks.ok(second[1].endswith('p"'), "and its ETag still ends in p")

        cid = _store_photo(_jpeg(_clear_card_frame(tilt=0.5)))
        real_failed = geometry.card_box.model_failed
        geometry.card_box.model_failed = lambda: True
        try:
            with _counting_finders() as calls:
                a = _ex(cid)
                b = _ex(cid)
        finally:
            geometry.card_box.model_failed = real_failed
        checks.ok(a[2] is False and b[2] is False, "a failed model load is never final")
        checks.equal(calls["home"], 2, "a failed model load runs `card_box_for` again on the next request")
        with _counting_finders() as calls:
            ok = _ex(cid)
            _ex(cid)
        checks.ok(ok[2] is True and calls["home"] == 1, "once the model loads, the answer is final and cached")


def check_preview_cache_is_byte_bounded(checks: Checks) -> None:
    """The cut-crop cache drops its oldest entry past the byte cap."""
    checks.note("")
    checks.note("PREVIEW CROP — THE BYTE CAP EVICTS OLD CROPS")
    with isolated_home(), _clean_preview_cache() as images:
        cids = [_store_photo(_jpeg(_clear_card_frame(tilt=0.6 + 0.1 * n))) for n in range(3)]
        one = len(_cropped(cids[0]))
        images._preview_cache.clear()
        images._preview_cache_bytes = 0
        images.PREVIEW_CACHE_BYTES = int(one * 1.5)  # room for one crop, not two
        with _counting_finders() as calls:
            for cid in cids:
                _cropped(cid)
            checks.equal(calls["home"], 3, "three photos run `card_box_for` three times")
            _cropped(cids[2])
            checks.equal(calls["home"], 3, "the newest crop is still cached")
            _cropped(cids[0])
            checks.equal(calls["home"], 4, "the oldest crop was evicted, so `card_box_for` runs again")
        checks.ok(
            images._preview_cache_bytes <= images.PREVIEW_CACHE_BYTES * 1.5 and len(images._preview_cache) <= 2,
            f"the cache holds at most what the cap allows ({images._preview_cache_bytes} bytes)",
        )


def check_preview_rule_version_changes_etag(checks: Checks) -> None:
    """CROP_RULE_VERSION rides in the crop's ETag: a bump leaves no 304 for an old ETag."""
    checks.note("")
    checks.note("PREVIEW CROP — A NEW RULE VERSION GIVES A NEW ETAG")
    with isolated_home(), _clean_preview_cache() as images:
        cid = _store_photo(_jpeg(_clear_card_frame(tilt=0.7)))
        # A browser that stored a crop cut under rule "1", which lost collector numbers, must not keep it.
        current = images.CROP_RULE_VERSION
        images.CROP_RULE_VERSION = "1"
        _, stored, _ = _ex(cid)
        images.CROP_RULE_VERSION = current
        resent, _, _ = _ex(cid, if_none_match=stored)
        checks.ok(resent is not None, "a crop stored under rule 1 is sent again, not answered 304")
        blob, old, _ = _ex(cid)
        checks.ok(blob is not None, "the first read sends bytes")
        again, same, _ = _ex(cid, if_none_match=old)
        checks.ok(again is None and same == old, "the same rule version answers 304 to its own ETag")
        images.CROP_RULE_VERSION = images.CROP_RULE_VERSION + "-next"
        fresh, new, _ = _ex(cid, if_none_match=old)
        checks.ok(fresh is not None, "a changed rule version does not 304 the old ETag")
        checks.ok(new != old, "a changed rule version gives a new ETag")


RIG_FRAME = (2160, 3840)  # the size the rig stores
DAY = 86400
STOPGAP_SECONDS = 60


@contextmanager
def _serving():
    """A throwaway server on the routes themselves. Yields `get(path, etag=None)`."""
    httpd = capture_server.CaptureServer(("127.0.0.1", 0), QuietHandler)
    port = httpd.server_address[1]
    thread = _spawn_server(httpd)

    def get(path, etag=None):
        return request(port, "GET", path, extra_headers=None if etag is None else {"If-None-Match": etag})

    try:
        yield get
    finally:
        httpd.shutdown()
        httpd.server_close()
        thread.join(timeout=10)


def _rig_frame(tilt: float = 0.0) -> bytes:
    """The clear card at the size the rig stores."""
    return _jpeg(_clear_card_frame(tilt).resize(RIG_FRAME))


def _picture(body: bytes):
    """What a browser shows for these bytes: decoded, with the orientation tag applied."""
    from PIL import Image, ImageOps

    return ImageOps.exif_transpose(Image.open(io.BytesIO(body))).convert("RGB")


def _size_is(checks: Checks, answer, width: int, height: float, label: str) -> None:
    status, body, headers = answer
    if status != 200:
        checks.ok(False, f"{label}: answers 200 ({status})")
        return
    w, h = _picture(body).size
    checks.ok(w == width and abs(h - height) <= 2, f"{label}: a picture {width} wide and about {height:.0f} high ({w}x{h})")
    checks.equal(headers.get("Content-Type"), "image/jpeg", f"{label}: and it says it is a JPEG")


def _max_age(headers) -> int:
    found = re.search(r"max-age=(\d+)", headers.get("Cache-Control") or "")
    return int(found.group(1)) if found else 0


def _short_lived(checks: Checks, headers, label: str) -> None:
    control = headers.get("Cache-Control")
    checks.ok(
        "immutable" not in (control or "") and _max_age(headers) <= STOPGAP_SECONDS,
        f"{label}: is not cached for long ({control})",
    )


def check_photo_width_scales_down_on_both_routes(checks: Checks) -> None:
    """A real-size photograph asked for by card and by place comes back at the width asked, and never larger than it is."""
    checks.note("")
    checks.note("PHOTO WIDTH: BOTH ROUTES SCALE DOWN, AND NEVER UP")
    with isolated_home():
        original = _rig_frame()
        cid = _store_photo(original)
        small = _jpeg(_clear_card_frame(tilt=0.2))  # 900 wide
        small_cid = _store_photo(small)
        with _serving() as get:
            for name, path in (
                ("by card", f"/photo/by-card/{cid}?v=v1"),
                ("by card, no version", f"/photo/by-card/{cid}?"),
                ("by place", "/photo/1/1?v=v1"),
            ):
                checks.ok(get(path)[1] == original, f"{name}: with no width the stored bytes are untouched")
                for width in (480, 960):
                    started = time.monotonic()
                    answer = get(f"{path}&width={width}")
                    # A note and no verdict: the figure is read from the log, never asserted.
                    checks.note(f"{name}, {width}: one answer took {(time.monotonic() - started) * 1000:.0f} ms")
                    _size_is(checks, answer, width, width * RIG_FRAME[1] / RIG_FRAME[0], f"{name}, width={width}")
                    checks.ok(len(answer[1]) < len(original), f"{name}, width={width}: a smaller file than the photo")
            path = f"/photo/by-card/{small_cid}?v=v1"
            _size_is(checks, get(f"{path}&width=480"), 480, 480 * 1600 / 900, "a 900 wide photo, width=480")
            _size_is(checks, get(f"{path}&width=960"), 900, 1600, "a 900 wide photo, width=960, is not enlarged")


def check_photo_width_refuses_other_numbers(checks: Checks) -> None:
    """Two widths and no others, so nobody can ask for a thousand sizes."""
    checks.note("")
    checks.note("PHOTO WIDTH: ANY OTHER NUMBER IS A BAD REQUEST")
    with isolated_home():
        cid = _store_photo(_jpeg(_clear_card_frame()))
        with _serving() as get:
            for path in (f"/photo/by-card/{cid}?v=v1", "/photo/1/1?v=v1"):
                checks.equal(get(f"{path}&width=480")[0], 200, f"{path}: width=480 is answered")
                for bad in ("1000", "479", "0", "-480", "4800", "480.5", "wide"):
                    checks.equal(get(f"{path}&width={bad}")[0], 400, f"{path}: width={bad} is a bad request")


def check_photo_width_keeps_a_turned_photo_turned(checks: Checks) -> None:
    """A photo stored on its side with an orientation tag shows the same way up after scaling."""
    from PIL import Image, ImageDraw

    checks.note("")
    checks.note("PHOTO WIDTH: A TURNED PHOTO STAYS TURNED")
    upright = Image.new("RGB", (1800, 3200), (28, 30, 34))
    ImageDraw.Draw(upright).rectangle([0, 0, 599, 599], fill=(230, 20, 20))  # top left, as shown
    exif = Image.Exif()
    exif[274] = 6  # turn a quarter clockwise to show
    out = io.BytesIO()
    upright.transpose(Image.Transpose.ROTATE_90).save(out, "JPEG", quality=92, exif=exif)
    stored = out.getvalue()
    with isolated_home():
        cid = _store_photo(stored)
        with _serving() as get:
            for path in (f"/photo/by-card/{cid}?v=v1", "/photo/1/1?v=v1"):
                checks.ok(get(path)[1] == stored, f"{path}: with no width the stored bytes keep their tag")
                answer = get(f"{path}&width=480")
                _size_is(checks, answer, 480, 480 * 3200 / 1800, f"{path}: the turned photo, width=480")
                if answer[0] != 200:
                    continue
                shown = _picture(answer[1])
                red = shown.getpixel((40, 40))
                other = shown.getpixel((shown.width - 40, shown.height - 40))
                checks.ok(red[0] > 180 and red[1] < 80, f"{path}: the mark is still top left ({red})")
                checks.ok(other[0] < 80, f"{path}: and nowhere else ({other})")


def check_photo_width_scales_the_crop(checks: Checks) -> None:
    """`crop=card` beside a width answers the card at that width, not the whole frame."""
    checks.note("")
    checks.note("PHOTO WIDTH: THE CROP IS SCALED")
    with isolated_home(), _clean_preview_cache():
        cid = _store_photo(_rig_frame(0.1))
        with _serving() as get:
            status, crop, _ = get(f"/photo/by-card/{cid}?v=v1&crop=card")
            cw, ch = _picture(crop).size
            checks.ok(status == 200 and cw > 960 and abs(cw / ch - CARD_ASPECT) < 0.08, f"the unscaled crop is the card ({cw}x{ch})")
            for name, path in (("by card", f"/photo/by-card/{cid}?v=v1&crop=card"), ("by place", "/photo/1/1?v=v1&crop=card")):
                for width in (480, 960):
                    _size_is(checks, get(f"{path}&width={width}"), width, width * ch / cw, f"{name}, the crop at {width}")


def check_photo_width_stopgap_is_scaled_and_short_lived(checks: Checks) -> None:
    """A busy finder's whole-photo answer is scaled too, and is replaced by the crop on a later view."""
    checks.note("")
    checks.note("PHOTO WIDTH: A STOPGAP IS SCALED AND NEVER CACHED FOR LONG")
    with isolated_home(), _clean_preview_cache() as images:
        cid = _store_photo(_rig_frame(0.3))
        path = f"/photo/by-card/{cid}?v=v1&crop=card&width=480"
        with _serving() as get:
            images._finder_lock.acquire()
            try:
                busy = get(path)
            finally:
                images._finder_lock.release()
            _size_is(checks, busy, 480, 480 * RIG_FRAME[1] / RIG_FRAME[0], "a busy finder, width=480: the whole frame")
            _short_lived(checks, busy[2], "the stopgap")
            later = get(path, etag=busy[2].get("ETag"))
            checks.equal(later[0], 200, "the stopgap's ETag does not stop the crop from arriving")
            if later[0] == 200:
                w, h = _picture(later[1]).size
                checks.ok(w == 480 and abs(w / h - CARD_ASPECT) < 0.08, f"the next view is the crop at 480 ({w}x{h})")
            checks.ok(later[2].get("ETag") != busy[2].get("ETag"), "the crop and the stopgap carry different ETags")


def check_photo_width_etag_names_width_and_rule(checks: Checks) -> None:
    """Each size has its own ETag, a new scaling rule changes it, and no scaled answer is kept for more than a day."""
    from identify import images

    checks.note("")
    checks.note("PHOTO WIDTH: THE ETAG NAMES THE WIDTH AND THE SCALING RULE")
    with isolated_home(), _clean_preview_cache():
        cid = _store_photo(_rig_frame(0.4))
        with _serving() as get:
            for path in (f"/photo/by-card/{cid}?v=v1", "/photo/1/1?v=v1", f"/photo/by-card/{cid}?v=v1&crop=card"):
                asks = (path, f"{path}&width=480", f"{path}&width=960")
                tags = [get(ask)[2].get("ETag") for ask in asks]
                checks.ok(len(set(tags)) == 3 and all(tags), f"{path}: whole, 480 and 960 have three ETags ({tags})")
                for ask, tag in zip(asks[1:], tags[1:]):
                    checks.equal(get(ask, etag=tag)[0], 304, f"{ask}: its own ETag answers 304")
                    checks.equal(get(ask, etag=tags[0])[0], 200, f"{ask}: the whole photo's ETag does not")
            scaled = get(f"/photo/by-card/{cid}?v=v1&width=480")[2]
            checks.ok(
                "immutable" not in (scaled.get("Cache-Control") or "") and STOPGAP_SECONDS < _max_age(scaled) <= DAY,
                f"a scaled answer is cached, for a day at most ({scaled.get('Cache-Control')})",
            )
            checks.ok("immutable" in get(f"/photo/by-card/{cid}?v=v1")[2].get("Cache-Control", ""), "the whole photo keeps its long cache")
            for path in (f"/photo/by-card/{cid}?width=480", "/photo/1/1?width=480"):
                checks.equal(get(path)[2].get("Cache-Control"), "no-cache", f"{path}: an address with no version revalidates")
            rule = getattr(images, "SCALE_RULE_VERSION", None)
            checks.ok(rule is not None, "identify.images names the scaling rule `SCALE_RULE_VERSION`")
            if rule is None:
                return
            path = f"/photo/by-card/{cid}?v=v1&width=480"
            old = get(path)[2].get("ETag")
            images.SCALE_RULE_VERSION = rule + "-next"
            try:
                status, _, headers = get(path, etag=old)
            finally:
                images.SCALE_RULE_VERSION = rule
            checks.ok(status == 200 and headers.get("ETag") != old, "a new scaling rule does not 304 the old ETag")


def check_photo_width_failed_scaling_answers_whole_photo(checks: Checks) -> None:
    """A file that cannot be scaled is still shown, and the whole answer is not kept as the small one."""
    checks.note("")
    checks.note("PHOTO WIDTH: A SCALING THAT FAILS ANSWERS THE WHOLE PHOTO")
    broken = b"\xff\xd8\xff" + b"not a picture" * 20
    with isolated_home(), _clean_preview_cache():
        cid = _store_photo(broken)
        with _serving() as get:
            for path in (f"/photo/by-card/{cid}?v=v1&width=480", f"/photo/by-card/{cid}?v=v1&crop=card&width=960"):
                status, body, headers = get(path)
                checks.ok(status == 200 and body == broken, f"{path}: answers the stored bytes ({status})")
                _short_lived(checks, headers, path)
            status, body, _ = get("/photo/1/1?v=v1&width=480")
            checks.ok(status == 200 and body == broken, f"by place: answers the stored bytes ({status})")


CHECKS = (
    check_preview_crop_yields_card,
    check_preview_crop_refused_sends_whole_photo,
    check_preview_finder_runs_once_per_photo,
    check_preview_busy_finder_answers_whole_photo,
    check_preview_failures_are_never_cached,
    check_preview_cache_is_byte_bounded,
    check_preview_rule_version_changes_etag,
    check_photo_width_scales_down_on_both_routes,
    check_photo_width_refuses_other_numbers,
    check_photo_width_keeps_a_turned_photo_turned,
    check_photo_width_scales_the_crop,
    check_photo_width_stopgap_is_scaled_and_short_lived,
    check_photo_width_etag_names_width_and_rule,
    check_photo_width_failed_scaling_answers_whole_photo,
)
