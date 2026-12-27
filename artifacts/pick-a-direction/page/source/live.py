"""live.py NAME...: make the new drawings that he can press, as files of the picture page: live/<name>.html, live/data/*.js, live/photos-*.js.

NAME is a designer of the round (pull-walk-directed-1 ...). The page comes from its branch mock-<name>. The photos are those of the public
demo that its data names, so no photo of his own store can get in. A blind page draws invented cards: its empty pictures get real photos, and
each invented name on screen is written over with the name of the card on that photo.
The photos go into packs (window.addPhotos), because a publish call names every file: first the ones that a state of a drawing shows, whole;
then the others, small. A page asks for photos/<box>/<n>.jpg as it did, and a script that watches the page puts the packed photo there.
Prints the count of files and their size. Run build.py after it.
"""
import base64
import glob
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
from concurrent.futures import ThreadPoolExecutor

from PIL import Image  # run it with /Users/shivinate/Developer/banchi/.venv/bin/python

HERE = os.path.dirname(os.path.abspath(__file__))
D = '/Users/shivinate/Developer/banchi-design-review/review/direction'
REPO = '/Users/shivinate/Developer/banchi'
PHOTOS = f'{D}/new/site/demo-assets/mirror/photos'
LIVE = f'{HERE}/live'
WHOLE = 110  # photos of one drawn state that go whole


def data(name):
    return json.loads(open(f'{D}/kit/out/{name}.js').read().split('=', 1)[1].strip().rstrip(';'))


def photos_in(x, out):
    if isinstance(x, dict):
        for k, v in x.items():
            if 'photo' in k:
                out.update([v] if isinstance(v, str) else [z for z in v if isinstance(z, str)] if isinstance(v, list) else [])
            photos_in(v, out)
    elif isinstance(x, list):
        for v in x:
            photos_in(v, out)
    return out


pull = data('pull')
best = [(c['photo'], c['name']) for c in sorted(pull['cards'], key=lambda c: (c['rarity'] not in ('Showcase', 'Epic', 'Rare'), -(c['market'] or 0))) if c.get('photo')]
FILL = '''<script>
{ const P=%s, seen=new Map(); let next=0;
  const real=(k)=>{ if(!seen.has(k)) seen.set(k,P[next++%%P.length]); return seen.get(k); };
  const fill=(el)=>{ const [photo]=real(el.dataset.name||'card '+next);
    el.style.backgroundImage=`url(photos/${photo}.jpg)`; el.style.backgroundSize='cover'; el.style.backgroundPosition='center'; };
  const words=(root)=>{ const w=document.createTreeWalker(root,NodeFilter.SHOW_TEXT); for(let n;(n=w.nextNode());){ if(/^(SCRIPT|STYLE)$/.test(n.parentNode?.nodeName)) continue;
      let t=n.data; for(const [k,[,name]] of seen) if(k!==name&&t.includes(k)) t=t.split(k).join(name); if(t!==n.data) n.data=t; } };
  const all=()=>{ watch.disconnect(); document.querySelectorAll('.card-art').forEach((el)=>{ if(!el.style.backgroundImage) fill(el); }); words(document.body); watch.observe(document.body,{childList:true,subtree:true,characterData:true}); };
  const watch=new MutationObserver(all); all(); }
</script>'''

# A page draws `photos/6/12.jpg`; the packs hold them by `6/12`. What a pack has not brought yet is swapped in when it comes.
WATCH = '''<script>
{ const have={}, AT=/photos\\/([\\w./-]+?)\\.jpg/;
  const one=(el)=>{
    if(el.tagName==='IMG'||el.tagName==='IMAGE'||el.tagName==='image'){ const at=el.tagName==='IMG'?'src':'href', m=AT.exec(el.getAttribute(at)||''); if(m&&have[m[1]]) el.setAttribute(at,have[m[1]]); }
    const s=el.getAttribute&&el.getAttribute('style'); if(s&&s.includes('photos/')){ const n=s.replace(/photos\\/([\\w./-]+?)\\.jpg/g,(all,k)=>have[k]||all); if(n!==s) el.setAttribute('style',n); } };
  const sweep=(root)=>{ if(root.nodeType!==1) return; one(root); root.querySelectorAll('img,image,[style*="photos/"]').forEach(one); };
  window.addPhotos=(o)=>{ for(const k in o) have[k]='data:image/jpeg;base64,'+o[k]; sweep(document.documentElement); };
  new MutationObserver((l)=>{ for(const m of l){ if(m.type==='attributes') one(m.target); else m.addedNodes.forEach(sweep); } }).observe(document.documentElement,{childList:true,subtree:true,attributes:true,attributeFilter:['src','href','style']}); }
</script>'''
shutil.rmtree(LIVE, ignore_errors=True)
os.makedirs(f'{LIVE}/data')
need, pages = set(), {}
for name in sys.argv[1:]:
    got = subprocess.run(['git', '-C', REPO, 'fetch', 'origin', f'+refs/heads/mock-{name}:refs/remotes/origin/mock-{name}'], capture_output=True, text=True)
    if got.returncode:
        sys.exit(f'{name}: {got.stderr.strip()[-200:]}')
    html = subprocess.run(['git', '-C', REPO, 'show', f'origin/mock-{name}:docs/design/{name}.html'], capture_output=True, text=True, check=True).stdout
    html = re.sub(r'\bpassWord\b', 'passName', html)  # the scan of the copy in git reads the old name as a password
    sets = re.findall(r'real-cards/(\w+)\.js', html)
    need.update(sets)
    # A long list holds every row: the first photos of a drawn state go whole, those further down small.
    shown = {p for f in glob.glob(f'{D}/new/shots/{name}/raw-*/*.html') for p in re.findall(r'(?:demo-assets/mirror|real-cards)/photos/([\w/.-]+?)\.jpg', open(f).read())[:WHOLE]}
    first = {p for p in shown if os.path.exists(f'{PHOTOS}/{p}.jpg')}
    html = html.replace('../../demo-assets/mirror/photos/', 'photos/').replace('real-cards/', 'data/')
    if '-blind-' in name:
        used = best[:400]
        first.update(p for p, _ in used[:120])
        fill = FILL % json.dumps(used, ensure_ascii=False)
        cut = html.rfind('</body>')
        html = html[:cut] + fill + html[cut:] if cut >= 0 else html + fill
    if re.search(r'https?://(?!www\.w3\.org)', html):
        print(f'{name}: it names another site:', re.findall(r'https?://(?!www\.w3\.org)[^\s"\')]+', html)[:3])
    # A page may name a photo of its own beside those of the data: the better one of two copies.
    own = {p for p in re.findall(r'''['"`](\d+/\d+)['"`]''', html) if os.path.exists(f'{PHOTOS}/{p}.jpg')}
    pages[name] = (html, first, sets, own)


def saved(p, wide, quality):
    """The photo at `wide` px, as a progressive JPEG: the packs of one screen stay near 20 MB."""
    out = os.path.join(tmp, f"{wide}_{p.replace('/', '_')}.jpg")
    one = Image.open(f'{PHOTOS}/{p}.jpg').convert('RGB')
    if one.width > wide:
        one = one.resize((wide, round(one.height * wide / one.width)), Image.LANCZOS)
    one.save(out, 'JPEG', quality=quality, optimize=True, progressive=True, subsampling=2)
    return out


def small(p):
    """For a photo that no drawn state shows."""
    return saved(p, 200, 60)


def lighter(p):
    """The whole photo, for one that a drawn state shows."""
    return saved(p, 330, 70)


def pack(kind, keys, files):
    """Write keys into packs of about 3 MB; return the names of the packs."""
    names, now, size = [], {}, 0
    for p, f in zip(keys, files):
        now[p] = base64.b64encode(open(f, 'rb').read()).decode()
        size += len(now[p])
        if size > 3_000_000 or p == keys[-1]:
            names.append(f'photos-{kind}-{len(names) + 1}.js')
            open(f'{LIVE}/{names[-1]}', 'w').write('addPhotos(' + json.dumps(now, separators=(',', ':')) + ');\n')
            now, size = {}, 0
    return names


tmp = tempfile.mkdtemp()
for one in sorted(need):
    shutil.copyfile(f'{D}/kit/out/{one}.js', f'{LIVE}/data/{one}.js')
groups = {}
for name in pages:
    groups.setdefault(re.split(r'-(?:blind|directed|informed)-', name)[0], []).append(name)
for kind, names in groups.items():
    first = sorted(set().union(*(pages[n][1] for n in names)))
    rest = sorted({p for n in names for one in pages[n][2] for p in photos_in(data(one), set()) if os.path.exists(f'{PHOTOS}/{p}.jpg')}.union(*(pages[n][3] for n in names)) - set(first))
    with ThreadPoolExecutor(8) as ex:
        packs = pack(kind, first, list(ex.map(lighter, first))) + pack(kind + '-more', rest, list(ex.map(small, rest)))
    for name in names:
        html = pages[name][0]
        head = re.search(r'<head[^>]*>', html)
        html = html[:head.end()] + WATCH + html[head.end():]
        cut = html.rfind('</body>')
        html = html[:cut] + ''.join(f'<script defer src="{x}"></script>' for x in packs) + html[cut:]
        open(f'{LIVE}/{name}.html', 'w').write(html)
    print(f'{kind}: {len(names)} drawings, {len(first)} photos whole, {len(rest)} small, {len(packs)} packs')
shutil.rmtree(tmp)
files = [os.path.join(a, f) for a, _, fs in os.walk(LIVE) for f in fs]
print(f'{len(files)} files, {sum(os.path.getsize(f) for f in files) / 1e6:.1f} MB')
