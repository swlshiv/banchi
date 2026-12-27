"""square_photos.py [--all] [--sheet N]: cut every photo that the drawings use to its card, straight, in one size and one light.

The photos of the public demo are 360 by 540 with the tray around the card, a little tilted, under a violet or a warm lamp. banchi's own
card finder gives the box; the four edges are then followed line by line, the card is laid flat to 330 by 461 (63 by 88 mm), and the
darkest and the lightest tones are pulled to the same place in each picture. A card whose edges do not agree keeps the finder's box.

Reads the photos from the branch design-real-cards by git, writes out/square/<box>/<index>.jpg and out/square/how.json.
Run with banchi's own Python: /Users/shivinate/Developer/banchi/.venv/bin/python square_photos.py
"""
import io
import json
import os
import re
import subprocess
import sys

import numpy as np
from PIL import Image

REPO = '/Users/shivinate/Developer/banchi'
HERE = os.path.dirname(os.path.abspath(__file__))
OUT = HERE + '/out/square/'
W, H = 330, 461
sys.path.insert(0, REPO)
from geometry import locate_card  # noqa: E402


def wanted():
    out = set()
    for f in ('pull', 'pricing', 'inventory'):
        out |= set(re.findall(r'"photo":\s*"(\d+/\d+)"', open(f'{HERE}/out/{f}.js').read()))
    return sorted(out, key=lambda k: tuple(map(int, k.split('/'))))


def photos(keys):
    """Every photo in one git process."""
    ask = ''.join(f'origin/design-real-cards:demo-assets/mirror/photos/{k}.jpg\n' for k in keys)
    raw = subprocess.run(['git', '-C', REPO, 'cat-file', '--batch'], input=ask.encode(), capture_output=True, check=True).stdout
    at, out = 0, {}
    for k in keys:
        end = raw.index(b'\n', at)
        head = raw[at:end].decode()
        at = end + 1
        if head.endswith('missing'):
            continue
        n = int(head.split()[-1])
        out[k] = raw[at:at + n]
        at += n + 1
    return out


def follow(g, axis, at, lo, hi, reach):
    """The straight line of one edge: at `at` along `axis`, seen from lo to hi of the other axis. (slope, offset) or None."""
    rows = np.linspace(lo, hi, 60).astype(int)
    pts = []
    for r in rows:
        line = g[r, :] if axis == 'x' else g[:, r]
        a, b = max(1, int(at - reach)), min(len(line) - 2, int(at + reach))
        if b - a < 4:
            continue
        d = np.abs(line[a + 1:b + 1] - line[a - 1:b - 1])
        near = 1 - 0.5 * np.abs(np.arange(a, b) - at) / reach
        i = int(np.argmax(d * near))
        if d[i] > 7:
            pts.append((r, a + i))
    if len(pts) < 24:
        return None
    p = np.array(pts, float)
    for _ in range(6):
        k, c = np.polyfit(p[:, 0], p[:, 1], 1)
        off = np.abs(p[:, 1] - (k * p[:, 0] + c))
        keep = off <= max(1.2, 1.6 * np.median(off))
        if keep.all():
            break
        p = p[keep]
        if len(p) < 20:
            return None
    return (k, c) if np.abs(p[:, 1] - (k * p[:, 0] + c)).mean() < 1.6 and abs(k) < 0.07 else None


def meet(v, h):
    """Where the upright line x = k*y + c meets the level line y = m*x + d."""
    k, c = v
    m, d = h
    y = (m * c + d) / (1 - m * k)
    return k * y + c, y


def warp(im, quad):
    dst = [(0, 0), (W, 0), (W, H), (0, H)]
    a = []
    b = []
    for (x, y), (u, v) in zip(dst, quad):
        a += [[x, y, 1, 0, 0, 0, -u * x, -u * y], [0, 0, 0, x, y, 1, -v * x, -v * y]]
        b += [u, v]
    return im.transform((W, H), Image.PERSPECTIVE, np.linalg.solve(np.array(a, float), np.array(b, float)).tolist(), Image.BICUBIC)


def tone(im):
    """One black and one white for every picture: the violet haze of the tray lamp goes, the art keeps its color."""
    x = np.asarray(im, np.float32)
    inner = x[6:-6, 6:-6].reshape(-1, 3)
    low = np.clip(np.percentile(inner, 1.2, axis=0), 0, 46)
    top = np.percentile(inner, 99.2, axis=0).max()
    gain = float(np.clip(244 / max(top - low.min(), 60), 1.0, 1.45))
    y = np.clip((x - low * 0.86) * gain + 5, 0, 255) / 255
    y = y ** 0.94
    return Image.fromarray((y * 255 + 0.5).astype(np.uint8))


def one(raw):
    im = Image.open(io.BytesIO(raw)).convert('RGB')
    w, h = im.size
    box = locate_card(im)
    if box is None:
        l, t, r, b, how = w * 0.06, h * 0.08, w * 0.94, h * 0.94, 'whole'
    else:
        l, t, r, b, how = box.left * w, box.top * h, box.right * w, box.bottom * h, 'box'
        if abs(box.angle) > 0.01:
            how = 'box, turned'
        if (r - l) > 0.985 * w or (b - t) > 0.985 * h or (r - l) / (b - t) > 0.80:
            how = 'cut'
    g = np.asarray(im.convert('L'), np.float32)
    g = (g + np.roll(g, 1, 0) + np.roll(g, -1, 0) + np.roll(g, 1, 1) + np.roll(g, -1, 1)) / 5
    cw, ch = r - l, b - t
    left = follow(g, 'x', l, t + ch * 0.12, min(h - 2, b - ch * 0.12), cw * 0.05)
    right = follow(g, 'x', min(r, w - 3), t + ch * 0.12, min(h - 2, b - ch * 0.12), cw * 0.05)
    top = follow(g, 'y', max(t, 2), l + cw * 0.12, r - cw * 0.12, ch * 0.035)
    bot = follow(g, 'y', min(b, h - 3), l + cw * 0.12, r - cw * 0.12, ch * 0.035)
    flat = (0.0, l), (0.0, r), (0.0, t), (0.0, b)
    lines = [a or f for a, f in zip((left, right, top, bot), flat)]
    quad = [meet(lines[0], lines[2]), meet(lines[1], lines[2]), meet(lines[1], lines[3]), meet(lines[0], lines[3])]
    side = lambda p, q: float(np.hypot(p[0] - q[0], p[1] - q[1]))
    wide = (side(quad[0], quad[1]) + side(quad[3], quad[2])) / 2
    tall = (side(quad[0], quad[3]) + side(quad[1], quad[2])) / 2
    found = sum(x is not None for x in (left, right, top, bot))
    if not 0.672 <= wide / tall <= 0.758 or found < 3:
        # the finder's box, brought to the card's own shape around its middle
        cx, cy = (l + r) / 2, (t + b) / 2
        tall = min(ch, cw / 0.7159)
        wide = tall * 0.7159
        quad = [(cx - wide / 2, cy - tall / 2), (cx + wide / 2, cy - tall / 2), (cx + wide / 2, cy + tall / 2), (cx - wide / 2, cy + tall / 2)]
        how += ', plain'
    else:
        how += f', {found} edges'
    inset = 0.004
    mx, my = sum(p[0] for p in quad) / 4, sum(p[1] for p in quad) / 4
    quad = [(x + (mx - x) * inset, y + (my - y) * inset) for x, y in quad]
    return tone(warp(im, quad)), how


def every():
    names = subprocess.run(['git', '-C', REPO, 'ls-tree', '-r', '--name-only', 'origin/design-real-cards', 'demo-assets/mirror/photos'], capture_output=True, text=True, check=True).stdout.split()
    return sorted((m.group(1) for n in names if (m := re.search(r'photos/(\d+/\d+)\.jpg$', n))), key=lambda k: tuple(map(int, k.split('/'))))


def keep(item):
    k, raw = item
    im, how = one(raw)
    im.save(f'{OUT}{k}.jpg', quality=88)
    return k, how


if __name__ == '__main__':
    from collections import Counter
    from multiprocessing import Pool
    keys = every() if '--all' in sys.argv else wanted()
    if '--sheet' in sys.argv:
        n = int(sys.argv[sys.argv.index('--sheet') + 1])
        keys = [keys[int(i)] for i in np.linspace(0, len(keys) - 1, n)]
        raw = photos(keys)
        sheet = Image.new('RGB', (12 * 168, -(-len(keys) // 12) * 236), '#dfe3ee')
        how = {}
        for i, k in enumerate(keys):
            im, how[k] = one(raw[k])
            sheet.paste(im.resize((160, 224), Image.LANCZOS), (i % 12 * 168 + 4, i // 12 * 236 + 6))
        sheet.save(HERE + '/out/square-sheet.png')
    else:
        for box in {k.split('/')[0] for k in keys}:
            os.makedirs(OUT + box, exist_ok=True)
        raw = photos(keys)
        with Pool(5) as pool:
            how = dict(pool.imap_unordered(keep, list(raw.items()), chunksize=20))
        json.dump(dict(sorted(how.items())), open(OUT + 'how.json', 'w'), indent=0)
    print(len(how), 'photos;', Counter(how.values()).most_common())
