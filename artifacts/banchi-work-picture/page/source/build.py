"""build.py: the one picture of banchi's work, from work.json (words, by hand) and merged-since.json (GitHub's list, by merged_since.py).

Writes index.html beside this file and review/sessions/open-work.md. It stops when a merged pull request stands in no group, or in two.
"""
import html
import json
import os
import re
import subprocess

HERE = os.path.dirname(os.path.abspath(__file__))
S = '/private/tmp/claude-501/s/107436253024/scratchpad/'
W = json.load(open(HERE + '/work.json', encoding='utf-8'))
M = {p['n']: p for p in json.load(open(S + 'merged-since.json', encoding='utf-8'))}
NOW = subprocess.run([os.path.expanduser('~/.claude/bin/now-central')], capture_output=True, text=True).stdout.strip()
e = lambda t: html.escape(t, quote=True)
url = lambda n: f'https://github.com/swlshiv/banchi/pull/{n}'
ASK = 'https://claude.ai/artifact/DCs2UMoFfYKWR4rxKLqv9N'

placed = [n for ns in W['merged'].values() for n in ns]
assert len(placed) == len(set(placed)), 'a pull request stands in two groups'
landed = {g: [n for n in ns if n in M] for g, ns in W['merged'].items()}
landed['tests'] = [n for n in M if n not in placed]
waiting_to_land = {i.get('pr') for i in W['now']}
odd = [n for n in placed if n not in M and n not in waiting_to_land]
assert not odd, f'not on main and not at work: {odd}'
now = [i for i in W['now'] if i.get('pr') not in M]


def says(n):
    first = (M[n]['body'].strip().split('\n') or [''])[0].strip()
    title = re.sub(r'^\w+(\([^)]*\))?: ', '', M[n]['title'])
    ok = 24 < len(first) < 260 and not first.startswith(('#', '*', '-', '<', '`')) and first.endswith('.')
    text = re.sub(r'`([^`]*)`', r'\1', first if ok else title)
    return text[0].upper() + text[1:]


total, mine = len(M), sum(p['mine'] for p in M.values())
NAMES = dict(W['groups'])
rows = []
for g, name in W['groups']:
    n_now, n_next = [i for i in now if i['g'] == g], [i for i in W['next'] if i['g'] == g]
    ticks = ''.join(f'<i title="{e(says(n))}"></i>' for n in sorted(landed.get(g, [])))
    ticks += ''.join(f'<i class="n" title="Being finished: {e(i["t"])}"></i>' for i in n_now)
    ticks += ''.join(f'<i class="q" title="In line: {e(i["t"])}"></i>' for i in n_next)
    rows.append(f'<div class="box"><b>{e(name)}</b><span class="num">{len(landed.get(g, []))}</span><div class="comb">{ticks}</div></div>')

link = lambda i: f' <a href="{url(i["pr"])}">#{i["pr"]}</a>' if i.get('pr') else ''
part = lambda items, cls, body: f'<ul class="{cls}">' + ''.join(f'<li>{body(i)}</li>' for i in items) + '</ul>'
NOW_HTML = part(now, 'cards', lambda i: f'<b>{e(i["t"])}{link(i)}</b><p>{e(i["s"])}</p>')
NEXT_HTML = part(W['next'], 'rows', lambda i: f'<b>{e(i["t"])}</b><span>{"After " + e(i["w"]) if i["w"] else "Can start now"}</span>')
DESIGN_HTML = '<ol class="path">' + ''.join(f'<li{" class=done" if i.get("done") else ""}><b>{e(i["t"])}</b><p>{e(i["s"])}</p></li>' for i in W['design']) + '</ol>'
WORD_HTML = part(W['word'], 'word', lambda i: f'<b>{e(i["t"])}{" <small>" + e(i["p"]) + "</small>" if i.get("p") else ""}</b><p>{e(i["r"])}</p>')
APART_HTML = part(W['apart'], 'rows wide', lambda i: f'<b>{e(i["t"])}{link(i)}</b><span>{e(i["s"])}</span>')
OLD_HTML = ''.join(f'<div><strong>{e(i["n"])}</strong><b>{e(i["t"])}</b><p>{e(i["s"])}</p></div>' for i in W['old'])
DONE_HTML = ''.join(
    f'<details><summary><b>{e(name)}</b><span>{len(landed.get(g, []))}</span></summary><ul>' +
    ''.join(f'<li>{e(says(n))} <a href="{url(n)}">#{n}</a></li>' for n in sorted(landed.get(g, []), reverse=True)) + '</ul></details>'
    for g, name in W['groups'])

MOST = max(r.count('<i ') for r in rows)

PAGE = f'''<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>Banchi work picture</title>
<meta name="claude:search" content="One picture of the open work on an app called Banchi: what is on main, what is being finished, what stands in line, the redesign, what waits for a word, and whole features that are set apart. Rows of card edges on top, plain lists below. A status board or project overview.">
<meta name="viewport" content="width=device-width, initial-scale=1">
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600&family=Manrope:wght@700;800&display=swap">
<style>
:root{{color-scheme:light dark;--bg:light-dark(#fff,#07090c);--band:light-dark(#12173a,#0c0f22);--on:#eef0ff;--dim:#9aa3d8;--ink:light-dark(#0f1217,#eef0f4);--soft:light-dark(#4a515c,#b0b7c2);
--line:light-dark(#d9dce6,#2a2f38);--go:light-dark(#3d5af1,#7f90ff);--lit:#6df0ff;--ask:light-dark(#b45309,#f5a524)}}
:root[data-theme=light]{{color-scheme:light}}:root[data-theme=dark]{{color-scheme:dark}}
*{{box-sizing:border-box;min-width:0}}
body{{margin:0;background:var(--bg);color:var(--ink);font:16px/1.5 Inter,system-ui,sans-serif;overflow-x:clip}}
b,strong,h1,h2{{font-family:Manrope,Inter,sans-serif}}
a{{color:var(--go);text-underline-offset:3px}}
:focus-visible{{outline:3px solid var(--go);outline-offset:2px}}
.wrap{{max-width:1240px;margin:0 auto;padding-inline:max(20px,env(safe-area-inset-left,0px))}}
header{{background:var(--band);color:var(--on);padding-block:30px 34px}}
h1{{font-weight:800;font-size:clamp(30px,4.2vw,50px);line-height:1.06;margin:0;max-width:21ch;text-wrap:balance}}
.when{{color:var(--dim);margin:10px 0 24px}}
.box{{display:grid;grid-template-columns:190px 44px minmax(0,1fr);gap:14px;align-items:end;padding-block:7px;border-bottom:1px solid #2b3366}}
.box b{{font-weight:700;font-size:16px;line-height:1.2;padding-bottom:3px}}
.num{{font:800 26px/1 Manrope,Inter,sans-serif;text-align:end;font-variant-numeric:tabular-nums}}
.comb{{display:grid;grid-template-columns:repeat({MOST},minmax(0,1fr));gap:clamp(2px,.45vw,6px);align-items:end;min-height:38px}}
.comb i{{height:26px;border-radius:2px 2px 0 0;background:#5563c4}}
.comb i:hover{{background:#fff}}
.comb .n{{height:38px;background:var(--lit);box-shadow:0 0 14px #6df0ff66}}
.comb .q{{height:32px;background:none;border:2px solid var(--dim);border-bottom:0}}
.key{{display:flex;flex-wrap:wrap;gap:6px 26px;margin:20px 0 0;font-size:16px}}
.key span{{display:flex;align-items:end;gap:9px}}.key i{{width:9px;height:20px;border-radius:2px 2px 0 0;background:#5563c4}}
.key .n{{background:var(--lit)}}.key .q{{background:none;border:2px solid var(--dim);border-bottom:0}}
section{{padding-block:34px 8px}}
h2{{font-weight:800;font-size:28px;line-height:1.1;margin:0 0 14px}}
h2 small{{color:var(--soft);font-weight:700;margin-inline-start:8px}}
ul,ol{{list-style:none;margin:0;padding:0}}p{{margin:0}}
.cards{{display:grid;grid-template-columns:repeat(auto-fill,minmax(min(100%,340px),1fr));gap:0 34px}}
.cards li{{padding-block:13px;border-top:1px solid var(--line)}}
.cards b,.word b{{display:block;font-size:17px;line-height:1.3;margin-bottom:3px}}
.cards p,.word p,.path p{{color:var(--soft)}}
.rows li{{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,300px);gap:18px;padding-block:10px;border-top:1px solid var(--line)}}
.rows.wide li{{grid-template-columns:minmax(0,1fr) minmax(0,1.15fr)}}
.rows span{{color:var(--soft)}}
.path{{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:22px 26px}}
.path li{{border-top:6px solid var(--go);padding-top:12px}}.path .done{{border-color:light-dark(#0f1217,#eef0f4)}}
.path li:nth-child(n+3){{border-top-style:dotted}}
.path b{{font-size:18px}}
.word{{display:grid;grid-template-columns:repeat(auto-fill,minmax(min(100%,340px),1fr));gap:0 34px}}
.word li{{padding-block:13px;border-top:3px solid var(--ask)}}
.word small{{font:500 14px Inter,sans-serif;color:var(--soft)}}
.note{{color:var(--soft);margin-top:14px;max-width:70ch}}
.old{{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,280px),1fr));gap:26px}}
.old strong{{display:block;font-weight:800;font-size:58px;line-height:1}}.old b{{font-size:18px}}.old p{{color:var(--soft);margin-top:4px}}
details{{border-top:1px solid var(--line)}}
summary{{display:flex;gap:12px;align-items:center;min-height:52px;cursor:pointer;font-size:18px}}
summary span{{margin-inline-start:auto;font:800 20px Manrope,Inter,sans-serif;font-variant-numeric:tabular-nums}}
details li{{padding:7px 0 7px 18px;border-top:1px solid var(--line);max-width:92ch}}
footer{{padding-block:26px 40px;color:var(--soft)}}
@media(max-width:820px){{.path{{grid-template-columns:1fr}}.box{{grid-template-columns:minmax(0,1fr) auto}}.box .comb{{grid-column:1/-1}}.rows li,.rows.wide li{{grid-template-columns:1fr;gap:2px}}}}
</style>
</head>
<body>
<header><div class="wrap">
<h1>{len(now)} fixes are being finished, {len(W['next'])} stand in line</h1>
<p class="when">Banchi, read at {e(NOW)}, December 26. Since December 22, 23:00 CST, {total} pull requests went to main, {mine} of them from this review.</p>
{''.join(rows)}
<p class="key"><span><i></i>On main</span><span><i class="n"></i>Being finished</span><span><i class="q"></i>In line</span></p>
</div></header>
<main class="wrap">
<section><h2>Being finished<small>{len(now)}</small></h2>{NOW_HTML}</section>
<section><h2>The redesign</h2>{DESIGN_HTML}</section>
<section><h2>Waits for your word<small>one holds up a fix</small></h2>{WORD_HTML}<p class="note"><a href="{ASK}">Answer on the questions page</a>. {e(W['word_rest'])}</p></section>
<section><h2>In line<small>{len(W['next'])}</small></h2>{NEXT_HTML}</section>
<section><h2>Whole features, set apart<small>{len(W['apart'])}</small></h2>{APART_HTML}</section>
<section><h2>What the old chats and pull requests gave</h2><div class="old">{OLD_HTML}</div></section>
<section><h2>On main since December 22<small>{total}</small></h2>{DONE_HTML}</section>
</main>
<footer class="wrap">The words are kept by hand, the list of merged work comes from GitHub.</footer>
</body>
</html>
'''
open(HERE + '/index.html', 'w', encoding='utf-8').write(PAGE)

md = [f'# One picture of banchi\'s open work, read at {NOW}, December 26, 2026', '',
      f'Since December 22, 23:00 CST, {total} pull requests went to main, {mine} of them from this session. Made by `pages/open-work/build.py` from `work.json` and GitHub\'s own list; change the words there, not here.', '',
      f'## Being finished ({len(now)})', ''] + [f'- **{i["t"]}**{" (#" + str(i["pr"]) + ")" if i.get("pr") else ""}. {i["s"]}' for i in now]
md += ['', f'## In line ({len(W["next"])})', ''] + [f'- {i["t"]}: {"after " + i["w"] if i["w"] else "can start now"}.' for i in W['next']]
md += ['', '## The redesign', ''] + [f'- {i["t"]}{" (done)" if i.get("done") else ""}: {i["s"]}' for i in W['design']]
md += ['', '## Waits for his word', ''] + [f'- {i["t"]}{" (" + i["p"] + ")" if i.get("p") else ""}. {i["r"]}' for i in W['word']] + ['', W['word_rest']]
md += ['', f'## Whole features, set apart ({len(W["apart"])})', ''] + [f'- {i["t"]}{" (#" + str(i["pr"]) + ")" if i.get("pr") else ""}: {i["s"]}' for i in W['apart']]
md += ['', '## What the old chats and pull requests gave', ''] + [f'- {i["n"]} {i["t"]}. {i["s"]}' for i in W['old']]
md += ['', f'## On main since December 22 ({total})', '']
for g, name in W['groups']:
    md += [f'### {name} ({len(landed.get(g, []))})', ''] + [f'- #{n}: {says(n)}' for n in sorted(landed.get(g, []), reverse=True)] + ['']
open('/Users/shivinate/Developer/banchi-design-review/review/sessions/open-work.md', 'w', encoding='utf-8').write('\n'.join(md))
print(total, 'merged,', mine, 'mine |', {g: len(landed.get(g, [])) for g, _ in W['groups']}, '| now', len(now), '| next', len(W['next']), '|', os.path.getsize(HERE + '/index.html') // 1024, 'KB')
