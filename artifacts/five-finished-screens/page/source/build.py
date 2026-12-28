"""build.py: write data.js of the page with the five finished screens, and copy its pictures into img/ as JPEG. Run live.py with the five names first."""
import json
import os
import shutil
import struct
import subprocess
import sys
from concurrent.futures import ThreadPoolExecutor

HERE = os.path.dirname(os.path.abspath(__file__))
SHOTS = HERE + '/raw/'
NOTE = 'Your real cards and photos. Buyers and sales are made up.'
LOOKS = [('dark', 'Your Look'), ('light', 'Light')]
FIVE = [
    dict(name='orders-head-directed-8', screen='Orders', title='Pull every sold card in one flip',
         fresh='Orders stays one screen. Start Walk goes through each section once: the card in your hand stands between its two real neighbors, with who gets it. Space sells it and moves on, and U takes it back.',
         against='The walk shows only the copy it takes. Not Here skips a card but writes nothing to your stock.',
         states=[('first', 'Orders'), ('several', 'The Walk Starts'), ('mid', 'Halfway'), ('missing', 'Not There'), ('done', 'All Picked'), ('filter', 'Filter'), ('add', 'Add Orders'), ('refused', 'A Refused Sale')],
         pics=[('first', 'dark', 'Orders'), ('mid', 'dark', 'The Walk'), ('done', 'dark', 'All Picked'), ('mid', 'light', 'Light')]),
    dict(name='pricing-directed-8', screen='Pricing', title='Settle 95 prices as walls of cards',
         fresh='The cards that need you stand in six groups of whole cards. One press settles a group into a thin strip with Undo. Press a card, and it opens in place with your price drawn across its 60 days.',
         against='The cards in a settled strip are small, and Hold on a card shows only when you point at it.',
         states=[('first', '95 Wait'), ('one', 'One Card'), ('typed', 'A Typed Price'), ('many', 'Two Groups Settled'), ('ready', 'Before Send'), ('sent', 'Sent'), ('rows', 'The Other 976')],
         pics=[('first', 'dark', '95 Wait'), ('one', 'dark', 'One Card'), ('ready', 'dark', 'Before Send'), ('first', 'light', 'Light')]),
    dict(name='open-card-directed-8', screen='One Card', title='See each copy where it stands in the box',
         fresh='Each copy is a gap in its section, with the two real cards beside it under a large card number. You sell it, move it or retire it right there.',
         against='Up to 7 copies stand side by side. From 8 on they become rows, and that reads as a second layout.',
         states=[('first', '7 Copies'), ('sold', 'After a Sale'), ('price', 'Price History'), ('many', '16 Copies'), ('box', 'Manage Box'), ('search', 'A Search')],
         pics=[('first', 'dark', '7 Copies'), ('sold', 'dark', 'After a Sale'), ('price', 'dark', 'Price History'), ('first', 'light', 'Light')]),
    dict(name='capture-setup-directed-8', screen='Capture', title='Next card, camera, saved, in one line',
         fresh='The next card number and the last saved one stand in very large type on each side of the camera. A stop colors the frame and says in one bar what to do, and it covers nothing.',
         against='In a window under 1280 wide the motion meter is hidden. Recent mixes this run with older cards of the box, told apart by gray numbers.',
         states=[('off', 'Camera Off'), ('choose', 'Choose a Box'), ('ready', 'Ready'), ('running', 'Running'), ('stopped', 'Stopped'), ('section-stop', 'A New Section'), ('missed', 'A Missed Card')],
         pics=[('running', 'dark', 'Running'), ('stopped', 'dark', 'Stopped'), ('ready', 'dark', 'Ready'), ('running', 'light', 'Light')]),
    dict(name='side-job-directed-8', screen='Side Jobs', title='What a press opens stays with the press',
         fresh='Fetch orders, hold a card, move or delete a box: each opens in the page, joined to its press by one outline. It turns red round the photos when there is no Undo. Nothing comes in from the side.',
         against='Judge only what opens: the pages behind it are plain stand-ins. Two cards, Vilemaw and one Rift Herald, have no whole photo in your store, so they look cut.',
         states=[('rest', 'At Rest'), ('orders', 'Add Orders'), ('hold', 'Hold a Card'), ('cost', 'Paid Reads'), ('move', 'Move a Box'), ('delete', 'Delete a Box'), ('signin', 'Sign In')],
         pics=[('orders', 'dark', 'Add Orders'), ('hold', 'dark', 'Hold a Card'), ('box', 'dark', 'A Box'), ('orders', 'light', 'Light')]),
]
ASK = [
    dict(id='q-next-buyer', ask="After a buyer's last card, how should your number keys wait?",
         why='Orders moves on to the next buyer by itself. A key pressed too soon would sell a card of the wrong buyer.', guess='wait',
         options=[dict(key='wait', label='Wait 1.2 seconds', how='The keys do nothing for a moment, then work as always.'),
                  dict(key='arm', label='First press only wakes them', how='No waiting, but the first number after each buyer sells nothing.')]),
    dict(id='q-neighbors', ask='With only one or two copies, how large should the neighbors be?',
         why='On Orders the card you sell already shows large. Its neighbors can use the free room, or stay a small row.', guess='large',
         options=[dict(key='large', label='Large', how='You see the cards beside it at a glance.'),
                  dict(key='small', label='Small row', how='The same row as for a card with many copies.')]),
]


def wide(path):
    with open(path, 'rb') as f:
        return struct.unpack('>I', f.read(24)[16:20])[0]


img = HERE + '/img'
shutil.rmtree(img, ignore_errors=True)
os.makedirs(img)
out, jobs = [], []
for s in FIVE:
    live = f"live/{s['name']}.html"
    page = open(f'{HERE}/{live}').read()
    pics = []
    for i, (state, look, label) in enumerate(s['pics'], 1):
        src = f"{SHOTS}{s['name']}/{state}-{look}.png"
        if wide(src) != 1440:
            sys.exit('not 1440 wide: ' + src)
        jobs.append((src, f"{img}/{s['name']}-{i}.jpg"))
        pics.append(dict(src=f"img/{s['name']}-{i}.jpg", label=label, state=state, look=look))
    gone = [k for k, _ in s['states'] if k not in page]
    if gone:
        sys.exit(f"{s['name']} has no state {gone}")
    out.append(dict(id=s['name'].replace('-directed-8', ''), group='Screens', live=live, looks=LOOKS, note=NOTE, pics=pics,
                    **{k: s[k] for k in ('screen', 'title', 'fresh', 'against', 'states')}))
with ThreadPoolExecutor(8) as ex:
    for r in ex.map(lambda j: subprocess.run(['sips', '-s', 'format', 'jpeg', '-s', 'formatOptions', '86', j[0], '--out', j[1]], capture_output=True, text=True), jobs):
        if r.returncode:
            sys.exit('a picture failed: ' + r.stderr[-200:])
open(HERE + '/data.js', 'w').write('window.PICK = ' + json.dumps(dict(sketches=out, questions=ASK), indent=1, ensure_ascii=False) + ';\n')
print(len(out), 'screens,', len(jobs), 'pictures,', len(ASK), 'questions')
