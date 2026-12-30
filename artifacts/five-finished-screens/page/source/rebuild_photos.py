"""rebuild_photos.py PHOTOS OUT: make the photo packs of the page "Banchi, five finished screens" again (live/photos-*.js).

The packs are left out of git, because they only repeat photos that the repository holds, cut to the card by square_photos.py.
PHOTOS is the folder that script writes (README.md, beside this file). OUT is the `files/live` folder of the page. packs.json, beside this file, names each pack, its photos
in order, and the SHA-256 of the pack as the page served it. Prints how many packs come out byte for byte the same.
A newer Pillow may write other bytes for the same picture: then the count is lower and the page still works.

    python3 rebuild_photos.py <folder>/out/square ../files/live
"""
import base64
import hashlib
import io
import json
import os
import sys
from concurrent.futures import ThreadPoolExecutor

from PIL import Image

HERE = os.path.dirname(os.path.abspath(__file__))
photos, out = sys.argv[1], sys.argv[2]
packs = json.load(open(HERE + '/packs.json', encoding='utf-8'))


def picture(job):
    """One photo as the page carries it: 330 px wide in a pack of drawn states, 200 px in a pack of the rest."""
    key, more = job
    wide, quality = (200, 60) if more else (330, 70)
    one = Image.open(f'{photos}/{key}.jpg').convert('RGB')
    if one.width > wide:
        one = one.resize((wide, round(one.height * wide / one.width)), Image.LANCZOS)
    got = io.BytesIO()
    one.save(got, 'JPEG', quality=quality, optimize=True, progressive=True, subsampling=2)
    return base64.b64encode(got.getvalue()).decode()


os.makedirs(out, exist_ok=True)
same = 0
with ThreadPoolExecutor(8) as ex:
    for pack in packs:
        made = dict(zip(pack['photos'], ex.map(picture, [(k, '-more-' in pack['file']) for k in pack['photos']])))
        text = 'addPhotos(' + json.dumps(made, separators=(',', ':')) + ');\n'
        open(f"{out}/{pack['file']}", 'w', encoding='utf-8').write(text)
        same += hashlib.sha256(text.encode()).hexdigest() == pack['sha256']
print(f'{len(packs)} packs written, {same} byte for byte as the page served them')
