"""build.py: the private page for question 5, the colors of step 1c. Cuts the crops out of the pictures of the sealed copies
(review/design/colors/: before2 = main, after2 = the branch, variant-b = option b, half-* = 720 wide with a mouse) and writes index.html.
Each crop was looked at: none shows a buyer, a street or an order number."""
import base64
import html
import os
import re
from PIL import Image

import mock

HERE = os.path.dirname(os.path.abspath(__file__))
SRC = '/Users/shivinate/Developer/banchi-design-review/review/design/colors/'
os.makedirs(HERE + '/img', exist_ok=True)


def crop(name, folder, picture, box, zoom=2):
    im = Image.open(f'{SRC}{folder}/look-{picture}.png').convert('RGB').crop(box)
    im = im.resize((int(im.size[0] * zoom), int(im.size[1] * zoom)), Image.LANCZOS)
    im.save(f'{HERE}/img/{name}.png', optimize=True)
    return f'<img src="img/{name}.png" width="{im.size[0] // 2}" height="{im.size[1] // 2}" alt="{html.escape(ALT.get(name.split("--")[0], ""))}">'


ALT = {
    'row': 'The list of boxes in Inventory with one box chosen',
    'word': 'The line on Home that says which copies cannot be filled',
    'trend': 'Two falling prices on Pricing',
}
ROW, WORD, TREND = (266, 119, 571, 252), (268, 133, 676, 194), (776, 698, 910, 742)
LOOKS = [('carnival-midway', 'Carnival Midway'), ('abyssal-bloom', 'Abyssal Bloom')]
PICKS = [('today', 'before2', 'Today'), ('a', 'after2', 'Option A'), ('b', 'variant-b', 'Option B')]
NOTE = {
    ('carnival-midway', 'today'): 'Red words on the chosen row: 3.4 to 1. The floor for reading is 4.5.',
    ('carnival-midway', 'a'): 'The chosen row is quieter and keeps its gold bar. The red moves a little: 4.5 to 1.',
    ('carnival-midway', 'b'): 'The chosen row stays as it is. The red turns lighter, toward pink: 4.5 to 1.',
    ('abyssal-bloom', 'today'): 'Red words on the chosen row: 3.3 to 1.',
    ('abyssal-bloom', 'a'): 'The chosen row is quieter and keeps its blue bar. The red moves a little: 4.5 to 1.',
    ('abyssal-bloom', 'b'): 'The chosen row stays as it is. The red turns lighter, toward pink: 4.5 to 1.',
}

looks = ''
for look, label in LOOKS:
    cells = ''
    for key, folder, title in PICKS:
        pics = ''.join(f'<div class="crop">{crop(f"{kind}--{look}-{key}", folder, f"{pic}-1440-{look}", box)}</div>'
                       for kind, pic, box in (('word', 'home-1', WORD), ('trend', 'pricing-2', TREND), ('row', 'inv-list-1', ROW)))
        cells += f'<figure class="pick" data-pick="{key}"><figcaption><b>{title}</b><span>{NOTE[(look, key)]}</span></figcaption>{mock.panel(look, key, line=False)}<p class="real">Your screens</p>{pics}</figure>'
    looks += f'<section class="look {look}"><h2>{label}</h2><div class="three">{cells}</div></section>'


def pair(name, picture, box, words, folders=('before2', 'after2'), zoom=2):
    ALT[name] = words
    a, b = (crop(f'{name}--{side}', folder, picture, box, zoom) for side, folder in zip(('today', 'then'), folders))
    return (f'<div class="pair"><p>{words}</p><figure><figcaption>Today</figcaption>{a}</figure>'
            f'<figure><figcaption>Then</figcaption>{b}</figure></div>')


light = (pair('tag', 'product-1-1440-light', (452, 676, 690, 718), 'A tag stands on white with its own tint, so its words read on any page.')
         + pair('warn', 'pricing-2-1440-light', (366, 638, 576, 661), 'Orange words are a shade darker.')
         + pair('label', 'review-1-1440-light', (704, 324, 850, 358), 'A small label is no longer half see-through.'))
half = pair('half', 'pricing-1-720-light', (64, 0, 720, 1000), 'Pricing in half of your screen, with a mouse. The presses take their desk size, so the list starts about 70 pixels higher. On a touch screen they keep their finger size.',
            ('half-before', 'half-after'), 1.5)

page = open(HERE + '/page.html', encoding='utf-8').read()
for key, value in (('{{DRAWN}}', mock.CSS), ('{{LOOKS}}', looks), ('{{LIGHT}}', light), ('{{HALF}}', half)):
    assert page.count(key) == 1, key
    page = page.replace(key, value)
open(HERE + '/index.html', 'w', encoding='utf-8').write(page)
print(len(page), 'characters,', len(os.listdir(HERE + '/img')), 'pictures')
# one file for the private page: each picture stands in it
one = re.sub(r'src="(img/[^"]+)"', lambda m: 'src="data:image/png;base64,' + base64.b64encode(open(f'{HERE}/{m[1]}', 'rb').read()).decode() + '"', page)
os.makedirs(HERE + '/out', exist_ok=True)
open(HERE + '/out/index.html', 'w', encoding='utf-8').write(one)
print(len(one), 'characters with the pictures')
