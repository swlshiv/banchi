"""build.py: write data.js of the page where the owner marks sketches, and copy the pictures it shows into img/.

Reads words.json (the questions and the list of taste) and SKETCHES below. Stops when a quote is not in his own messages word for word,
when a picture is missing, or when one is not 1440 wide. Pictures of sketches hold invented data only.
NEW holds the drawings of the round of December 25: their pictures come from new/shots as JPEG, and live.py makes the pages that he can press.
Run live.py first: a drawing with no live page stops this.
"""
import glob
import json
import os
import shutil
import struct
import subprocess
import sys
from concurrent.futures import ThreadPoolExecutor

HERE = os.path.dirname(os.path.abspath(__file__))
REVIEW = '/Users/shivinate/Developer/banchi-design-review/review/direction'
CLEAN = REVIEW + '/sketches/clean/'
OLD = 'An old sketch with made-up cards. Judge the idea, not the colors.'
L, D = 'Light', 'Dark'
SHOTS = REVIEW + '/new/shots/'
REAL = 'A new drawing with your real cards and photos. Buyers and sales are made up.'
SECOND = 'Second round: the best parts of the first round, joined in one page. Your real cards and photos. Buyers and sales are made up.'
BLIND = 'Drawn without a look at Banchi. The photos are yours. Names, prices, places and buyers are made up.'
STATES = {
    'pull-walk': [('first', 'The Start'), ('mid', 'Halfway'), ('sold', 'After a Sale'), ('missing', 'Not There'), ('done', 'The End')],
    'pricing': [('first', 'The Start'), ('one', 'One Card'), ('many', 'Many at Once'), ('ready', 'Ready to Send'), ('sent', 'Sent')],
    'open-card': [('first', 'The Card'), ('sold', 'After a Sale'), ('price', 'Price History'), ('search', 'A Search')],
}
SCREEN = {'pull-walk': 'Pulling Cards', 'pricing': 'Pricing', 'open-card': 'One Card'}
LOOKS = [('light', 'Light'), ('dark', 'Dark')]
FIRST = 3  # so many drawings of a screen stand before the questions, the rest after them
ORDER = ['1st', '2nd', '3rd', '4th', '5th', '6th', '7th', '8th']

# In the order of three judges (the job at the box, his taste, the craft): the mean of their scores. pics: state, look; STATES holds the words.
NEW = [
    dict(name='pull-walk-directed-4', title='One flip through each section', note=SECOND,
         fresh='A section lies at the foot as it stands in your hand, and you turn it once, from back to front. The screen says how far to the next card, its number, and how many to take.',
         against='It goes by place, so the same card can come up again later in the section. No total shows during the walk, and 18 cards to take in one section look busy.',
         words=('it makes one of the neighbors for the second card stale/hard to follow', 'September 19'),
         states=[('first', 'The Start'), ('mid', 'Halfway'), ('sold', 'After a Sale'), ('missing', 'Not There'), ('box', 'The Next Box'), ('buyer', 'What a Buyer Lacks'), ('done', 'The End')],
         pics=[('mid', 'light'), ('mid', 'dark'), ('missing', 'light'), ('box', 'light')]),
    dict(name='pull-walk-directed-5', title='Shelf, card, envelope', note=SECOND,
         fresh='You start at your boxes, drawn as shelves. The walk is one large card between its two neighbors, and a sold card goes into the envelope of its buyer.',
         against='The envelopes take the bottom sixth of the screen. The other copies of a card are one key away and have no picture.',
         words=('I get to view not by the order numbers but by names', 'September 13'),
         states=[('first', 'The Start'), ('mid', 'Halfway'), ('sold', 'After a Sale'), ('missing', 'Not There'), ('box', 'The Next Box'), ('buyer', 'What a Buyer Lacks'), ('done', 'The End')],
         pics=[('first', 'light'), ('mid', 'light'), ('sold', 'dark'), ('done', 'light')]),
    dict(name='pull-walk-directed-2', title='One card, as large as it goes', note=REAL,
         fresh='The card to take stands in the middle between its two neighbors, with Take 4 and its card number in huge type. Space marks it sold, and the next cards wait at the foot.',
         against='The buyers wait behind a button, and the other copies are only small numbers. It goes card by card, so you pass one section more than once.',
         words=('the walk is/should be listing the location of every copy of whichever cards were ordered?', 'September 29'),
         pics=[('mid', 'light'), ('mid', 'dark'), ('missing', 'light'), ('done', 'light')]),
    dict(name='pull-walk-informed-1', title='Sections as shelves of cards', note=REAL,
         fresh='Every section is a shelf with its cards on it, the fullest first. Open one, and each copy stands between its two neighbors with its own Mark Sold.',
         against='It is the busiest of the six. Each copy has its own key, so the whole walk takes about 30 more presses than the others.',
         words=('Even though I asked to sort by section density??', 'September 19'),
         pics=[('first', 'light'), ('mid', 'light'), ('sold', 'light'), ('first', 'dark')]),
    dict(name='pull-walk-directed-3', title='Envelopes that fill up', note=REAL,
         fresh='Each buyer is an envelope, and the big orders are boxes. A card you mark sold slides into the right one, and a full one gets a seal.',
         against='28 envelopes take the top third of the screen, and their names are small. It too goes card by card.',
         words=('When we had the envelope walk, you provided me an interactive UI almost exactly as the inventory screen UI', 'September 17'),
         pics=[('mid', 'light'), ('first', 'light'), ('missing', 'dark'), ('done', 'light')]),
    dict(name='pull-walk-directed-1', title='Your boxes are the screen', note=REAL,
         fresh='Each box is a strip, and each card to take stands up out of it at its real depth. Press a section, and its cards unfold in the order they stand in the box.',
         against='The list of orders leaves the left side. Buyers become envelopes at the foot, and each one fills as you sell.',
         words=('can you now add a sorting rule that shows me the largest quantity of whatever i searched by section is the order?', 'September 11'),
         pics=[('first', 'light'), ('mid', 'dark'), ('missing', 'light'), ('done', 'light')]),
    dict(name='pull-walk-blind-1', title='One card at a time, large', note=BLIND,
         fresh='The card to take stands between its two neighbors, and Space takes it. Unrolled, at the top, lays out the whole section instead.',
         against='You press once for each card, and the section itself shows only as a thin ruler.',
         words=('scanning my eyes faster across the page to determine the in between location cards?', 'August 30'),
         pics=[('first', 'light'), ('sold', 'light'), ('done', 'light'), ('first', 'dark')]),
    dict(name='pull-walk-blind-2', title='The open box, seen from the side', note=BLIND,
         fresh='The section lies at the foot, with a thread from each card to its place in it. It goes through a box once, from back to front.',
         against='Many numbers and colors on one screen. When a card is not there, one key can send you to another box too early.',
         words=('left or right arrowr you go to the cards next to you in the box', 'September 1'),
         pics=[('mid', 'light'), ('first', 'light'), ('done', 'light'), ('mid', 'dark')]),

    dict(name='pricing-directed-4', title='One card in hand, its group beside it', note=SECOND,
         fresh='The dearest card of a reason lies large in front of you, with the rest of its group dealt beside it. One press settles the group. Each price says on how many of 60 days the market met it.',
         against='A group of 34 cards takes four presses. On hand and live show only for the card in hand, and the last screen before a send is full.',
         words=('they ought to be processsed in pricing at the same time', 'September 1'),
         states=[('first', 'The Start'), ('one', 'One Card'), ('typed', 'A Typed Price'), ('many', 'Many at Once'), ('ready', 'Ready to Send'), ('sent', 'Sent')],
         pics=[('first', 'light'), ('first', 'dark'), ('many', 'light'), ('ready', 'light')]),
    dict(name='pricing-directed-5', title='Your price runs through its 60 days', note=SECOND,
         fresh="The card in hand is large, and your price is a line across the card's own 60 days that runs into the price field. A dashed line is a suggestion, a solid one goes out. Every other card is one short row.",
         against='Five cards show at a time, so a group of 29 takes five pages before its one press works. Pictures in the waiting rows are small.',
         words=('see all the graphs/charts and such and price with the UI im used to', 'September 5'),
         states=[('first', 'The Start'), ('one', 'One Card'), ('typed', 'A Typed Price'), ('many', 'Many at Once'), ('ready', 'Ready to Send'), ('sent', 'Sent')],
         pics=[('first', 'light'), ('first', 'dark'), ('one', 'light'), ('sent', 'light')]),
    dict(name='pricing-directed-1', title='Settle prices by reason', note=REAL,
         fresh='The cards that need you come in six groups, most money first. One press settles a group. The bar at the foot always says what the send will do.',
         against='Big pictures, so a group of 34 cards takes four screens. A settled group folds away and the page closes up.',
         words=("it means i have hundreds of rows that don't need pricing / for me to work with", 'September 7'),
         pics=[('first', 'light'), ('many', 'light'), ('ready', 'dark'), ('sent', 'light')]),
    dict(name='pricing-informed-1', title='Your price, drawn on the market', note=REAL,
         fresh="Each row shows the card's own 60 days, with your price as a line across them. One sentence says if the market ever reached it.",
         against='Only five or six rows fit. The six reasons have no keys, so each group costs a trip with the mouse.',
         words=('Can we use this blank space in pricing between card and market to load and show the daily + weekly graphs that T loads?', 'August 31'),
         pics=[('first', 'light'), ('many', 'light'), ('one', 'dark'), ('sent', 'light')]),
    dict(name='pricing-blind-2', title='A wall of cards, sized by money', note=BLIND,
         fresh='The more money your choice moves, the larger the card. You price the few big ones by hand, and take the small ones a group at a time.',
         against='A card has no name until you point at it, and the small ones are hard to know. The colors shout.',
         words=("I'd be happy to have the stock photos show as the main view on say set view or pricing", 'September 26'),
         pics=[('first', 'light'), ('many', 'dark'), ('one', 'light'), ('ready', 'light')]),
    dict(name='pricing-directed-3', title='Ask your cards, then ink the price', note=REAL,
         fresh='You ask in plain words, and the rows sort themselves. A suggested price is a dashed pencil figure, and one press turns it into ink.',
         against='Pencil and Ink are new words to learn. Ink All writes over prices you typed, and leaves no trace of them.',
         words=('use the textbox to type anything', 'October 17'),
         pics=[('first', 'light'), ('one', 'light'), ('many', 'dark'), ('sent', 'light')]),
    dict(name='pricing-directed-2', title='Two edges on a chart', note=REAL,
         fresh='Every price change is a point on one chart. You drag two gold edges, and only the cards past them ask for your word.',
         against='The chart takes the top of the screen, so four rows show. There is no press for a whole reason.',
         words=('what about measuring theta / gamma / other option/derivative variables to attempt trend analysis?', 'August 31'),
         pics=[('first', 'dark'), ('one', 'light'), ('many', 'light'), ('ready', 'light')]),
    dict(name='pricing-blind-1', title='A map of your prices', note=BLIND,
         fresh='A card stands higher the more you ask over the market, and further right the dearer it is. The line is your rule. Six Hands, at the top, is a calmer version.',
         against='Cards overlap where prices are close, and there is no list. It asks you to learn a picture.',
         words=('send one more pricing session that is more or less technical analysis for card pricings', 'October 27'),
         pics=[('first', 'light'), ('one', 'light'), ('ready', 'light'), ('first', 'dark')]),

    dict(name='open-card-directed-4', title='One large card, a lane for each copy', note=SECOND,
         fresh='One large picture names the card. Each copy is a lane that holds only what differs: the box, a very large card number, both neighbors, Mark Sold. A sold copy keeps its place and says where to put it back.',
         against='Your own photo of each copy is small. A card with 16 copies takes two views, and the typeface is new.',
         words=('if I search certain cards like Mind Rune or Rengar and such there\'s multiple variants', 'September 17'),
         states=[('first', 'The Card'), ('many', '16 Copies'), ('sold', 'After a Sale'), ('price', 'Price History'), ('search', 'A Search')],
         pics=[('first', 'dark'), ('first', 'light'), ('many', 'light'), ('search', 'dark')]),
    dict(name='open-card-directed-3', title='Neon night, one lane for each copy', note=REAL + ' Your words were about a dark neon drawing in September.',
         fresh='Each lane reads the way your hand works: photo, box, a very large card number, the section, the neighbors, Mark Sold. Gold is always money.',
         against='No single big photo, but a press enlarges one. The typeface is new. Price history pushes Mark Sold off the screen.',
         words=('This version of H is absolute fire.', 'September 27'),
         looks=LOOKS + [('abyssal', 'Abyssal'), ('carnival', 'Carnival')],
         pics=[('first', 'dark'), ('first', 'light'), ('sold', 'dark'), ('first', 'carnival')]),
    dict(name='open-card-blind-1', title='Each box has its own color', note=BLIND,
         fresh='Copies stand in their own box, each between its neighbors. Two copies in one section share a row, so it is one reach.',
         against='Strong colors, six figures and a chart compete with the cards. A card with more than seven copies is not drawn.',
         words=('immediately knowing how many sections from the back or front a sectino is, before and afters, etc', 'September 23'),
         pics=[('first', 'light'), ('search', 'dark'), ('sold', 'light'), ('first', 'dark')]),
    dict(name='open-card-directed-1', title='The card lights the page', note=REAL,
         fresh='The big photo gives the page its color. Each copy shows its own photo, its place and its two neighbors, with Mark Sold right under it.',
         against='The list shows cards, not boxes and sections, and the buttons are no longer blue.',
         words=('we have images of all cards ykwim? and it should be easier to see period', 'December 21'),
         pics=[('first', 'light'), ('first', 'dark'), ('sold', 'light'), ('price', 'light')]),
    dict(name='open-card-informed-1', title="Every copy in your logo's brackets", note=REAL,
         fresh='Each copy stands in the brackets of your logo, between its two real neighbors. Sell it, and the brackets stay, empty, with Undo in them.',
         against='No large picture of the card, and your own photos are small.',
         words=('we dont do chosen copies, mark sold needs to be uniform for all rows', 'September 29'),
         pics=[('first', 'light'), ('sold', 'light'), ('price', 'light'), ('first', 'dark')]),
    dict(name='open-card-directed-2', title='A trading desk for one card', note=REAL,
         fresh='The price history fills the top, with each of your sales on it. Below, each copy is one line: box, card number, neighbors, Mark Sold.',
         against='It reads like a table. The photos of the copies and of their neighbors are tiny.',
         words=('imagine like when u google a stock etc', 'September 19'),
         pics=[('first', 'light'), ('price', 'dark'), ('sold', 'light'), ('first', 'dark')]),
]

SKETCHES = [
    dict(id='nov21-pull-directed-2', screen='Pulling Cards, an old sketch', title='A route drawn on your boxes', note=OLD,
         fresh="The walk is a line across your boxes. One stop is open beside it, and a bar at the foot counts each buyer's cards.",
         against='Stops run box by box, not fullest section first. One copy comes picked, and each pull belongs to one buyer.',
         words=('some easy way of knowing the right maount to need and the right process to follow?', 'September 26'),
         pics=[('nov21-pull-directed-2/nov21-pull-directed-2-route-1440-light.png', 'The route'),
               ('nov21-pull-directed-2/nov21-pull-directed-2-sold-1440-light.png', 'After a sale'),
               ('nov21-pull-directed-2/nov21-pull-directed-2-envelopes-1440-light.png', 'Envelopes'),
               ('nov21-pull-directed-2/nov21-pull-directed-2-route-1440-dark.png', D)]),
    dict(id='nov21-pull-blind-1', screen='Pulling Cards, an old sketch', title='All your boxes on one screen', note=OLD,
         fresh='Every box is one strip, with a dot at the depth of each card to take.',
         against='It walks box by box, each dot is one copy for one buyer, and a press opens a side sheet. Front is on the left.',
         words=('immediately knowing how many sections from the back or front a sectino is', 'September 23'),
         pics=[('nov21-pull-blind-1/nov21-pull-blind-1-shelf-map-named-1440-light.png', L)]),
    dict(id='nov21-pull-informed-1', screen='Pulling Cards, an old sketch', title='The whole job beside the open card', note=OLD,
         fresh='Envelope names stand by each card, and an envelope check ends the job.',
         against='Where there is a choice, no photo shows until you press a place. Neighbors read "Between X and Y", which you turned down.',
         words=("it's not then clear that I need to pick a fourth", 'November 21'),
         pics=[('nov21-pull-informed-1/nov21-pull-informed-1-chosen-1440-light.png', 'A place chosen'),
               ('nov21-pull-informed-1/nov21-pull-informed-1-first-1440-light.png', 'Before'),
               ('nov21-pull-informed-1/nov21-pull-informed-1-not-in-box-1440-light.png', 'Not in the box'),
               ('nov21-pull-informed-1/nov21-pull-informed-1-done-1440-light.png', 'The end')]),
    dict(id='dec16-pricing-blind-1', screen='Pricing, an old sketch', title='Only what needs you, grouped by why', note=OLD,
         fresh='Rows are grouped by why they wait, and one press answers most groups. Send stays in view.',
         against='The rest of your stock hides behind the right column. No count to list, no trend graphs, and price history takes a press.',
         words=('how from this screen i can get an idea of what the 133 are', 'October 5'),
         pics=[('dec16-pricing-blind-1/loaded-1440-light.png', L), ('dec16-pricing-blind-1/loaded-1440-dark.png', D)]),
    dict(id='dec20-pricing-chat', screen='Pricing, an old sketch', title='Ask in plain words, and the rows answer', note=OLD,
         fresh='A chat filters your list, says why a price is suggested, and drafts prices on the real rows. You apply them.',
         against='It opens at the side, the style you called ugly, and it squeezes the rows. Each question is a paid call.',
         words=('a little more AI native all throughout', 'December 19'),
         pics=[('dec20-pricing-chat/draft-1440-light.png', 'A draft'), ('dec20-pricing-chat/applied-1440-light.png', 'Applied'), ('dec20-pricing-chat/draft-1440-dark.png', D)]),
    dict(id='nov21-pricing-blind-1', screen='Pricing, an old sketch', title='Every price change as a dot', note=OLD,
         fresh='You drag two edges to say which changes may go without a look. Press a dot to see its card.',
         against='No card pictures, cards that keep their price are left off, and every send opens a sheet first.',
         words=('more of the thinkorswim style analysis?', 'December 16'),
         pics=[('nov21-pricing-blind-1/band-1440-light.png', L), ('nov21-pricing-blind-1/band-one-dot-pressed-1440-light.png', 'One dot pressed'), ('nov21-pricing-blind-1/band-1440-dark.png', D)]),
    dict(id='review-blind-1', screen='Review, an old sketch', title='The choices stay, your photo moves', note=OLD,
         fresh='Look-alike photos come in a pile. The possible printings stay on top, and one key drops each photo on its printing.',
         against='Each photo still takes a press, there is no search for another card, and it numbers the boxes.',
         words=("i like all the shortcutting you've made by the keyboard", 'August 23'),
         pics=[('review-blind-1/table/review-blind-1.html-1440-light.png', L), ('review-blind-1/table-eight/review-blind-1.html-1440-light.png', 'Eight printings'), ('review-blind-1/table/review-blind-1.html-1440-dark.png', D)]),
]


def size(path):
    with open(path, 'rb') as f:
        head = f.read(24)
    return struct.unpack('>II', head[16:24])


def main():
    said = '\n'.join(open(p).read() for p in sorted(glob.glob(REVIEW + '/words-*.md')))
    words = json.load(open(HERE + '/words.json'))
    bad = [q for q in [s['words'][0] for s in NEW + SKETCHES] + [t['q'] for t in words['taste']] if q not in said]
    if bad:
        sys.exit('not his words: ' + ' | '.join(bad))
    img = HERE + '/img'
    shutil.rmtree(img, ignore_errors=True)
    os.makedirs(img)
    out, jobs, place = [], [], {}
    for s in NEW:
        kind = next(k for k in SCREEN if s['name'].startswith(k))
        live = f"live/{s['name']}.html"
        if not os.path.exists(f'{HERE}/{live}'):
            sys.exit(f"no live page of {s['name']}: run live.py")
        looks, pics = s.get('looks', LOOKS), []
        for i, (state, look) in enumerate(s['pics'], 1):
            src = f"{SHOTS}{s['name']}/{state}-{look}.png"
            if size(src)[0] != 1440:
                sys.exit('not 1440 wide: ' + src)
            jobs.append((src, f"{img}/new-{s['name']}-{i}.jpg"))
            label = dict(s.get('states', STATES[kind]))[state] + ('' if look == s['pics'][0][1] else ', ' + dict(looks)[look])
            pics.append({'src': f"img/new-{s['name']}-{i}.jpg", 'label': label, 'state': state, 'look': look})
        place[kind] = at = place.get(kind, 0) + 1
        of = sum(n['name'].startswith(kind) for n in NEW)
        out.append({'id': 'new-' + s['name'], 'group': ('' if at <= FIRST else 'More: ') + SCREEN[kind], 'screen': SCREEN[kind], 'live': live, 'states': s.get('states', STATES[kind]), 'looks': looks,
                    'rank': f'{ORDER[at - 1]} of {of}', 'late': at > FIRST,
                    **{k: s[k] for k in ('title', 'fresh', 'against', 'note')}, 'words': {'q': s['words'][0], 'd': s['words'][1]}, 'pics': pics})
    with ThreadPoolExecutor(8) as ex:
        for r in ex.map(lambda j: subprocess.run(['sips', '-s', 'format', 'jpeg', '-s', 'formatOptions', '86', j[0], '--out', j[1]], capture_output=True, text=True), jobs):
            if r.returncode:
                sys.exit('a picture failed: ' + r.stderr[-200:])
    for s in SKETCHES:
        pics = []
        for i, (src, label) in enumerate(s['pics'], 1):
            if size(CLEAN + src)[0] != 1440:
                sys.exit('not 1440 wide: ' + src)
            name = f"{s['id']}-{i}.png"
            shutil.copyfile(CLEAN + src, f'{img}/{name}')
            pics.append({'src': 'img/' + name, 'label': label})
        out.append({**s, 'group': 'Old Sketches', 'late': True, 'words': {'q': s['words'][0], 'd': s['words'][1]}, 'pics': pics})
    data = {'sketches': out, 'questions': words['questions'], 'lead': words['lead'], 'taste': words['taste']}
    with open(HERE + '/data.js', 'w') as f:
        f.write('window.PICK = ' + json.dumps(data, indent=1, ensure_ascii=False) + ';\n')
    print(len(NEW), 'new drawings,', len(SKETCHES), 'old sketches,', sum(len(s['pics']) for s in out), 'pictures,', len(words['questions']), 'questions,', len(words['taste']), 'lines of taste')


main()
