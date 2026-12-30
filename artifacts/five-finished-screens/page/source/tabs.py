"""tabs.py: put the small parts, the colors and the open work on the design page as tabs (ref/*.html). Run it after make_index.py."""
import os
H = os.path.dirname(os.path.abspath(__file__)); p = H + '/index.html'; t = open(p, encoding='utf-8').read()


def sub(a, b):
    global t
    assert t.count(a) == 1, (t.count(a), a[:70])
    t = t.replace(a, b)


sub('<title>Banchi, five finished screens</title>', '<title>Banchi Design</title>')
sub('.top .state{', '''.tabs{display:flex;gap:4px;overflow-x:auto;scrollbar-width:none}
.tabs button{height:36px;padding:0 14px;border-radius:18px;font-weight:600;font-size:15px;color:var(--soft);white-space:nowrap;flex:none}
.tabs button[aria-pressed=true]{background:var(--ink);color:var(--bg)}
@media(max-width:1000px){.top .where,.top .state{display:none}.tabs{flex:1}.top .name{flex:none}}
#ref{display:none;border:0;width:100%;height:100%;background:var(--bg)}
body[data-ref]{display:grid;grid-template-rows:auto minmax(0,1fr);height:100dvh}
body[data-ref] #ref{display:block}
body[data-ref]>main,body[data-ref]>.strip,body[data-ref] .where,body[data-ref] .state{display:none}
.top .state{''')
sub('<b class="name">Five finished screens</b>', '<b class="name">Design</b><span class="tabs" role="group" aria-label="Pages"><button type="button" data-ref="">Five Screens</button><button type="button" data-ref="parts">Small Parts</button><button type="button" data-ref="colors">Colors</button><button type="button" data-ref="work">Open Work</button></span>')
sub('<main id="main"></main>', '<main id="main"></main>\n<iframe id="ref" title=""></iframe>')
sub('$(\'shut\').onclick', '''/* The other pages stand in one frame. Only the five screens take marks. */
const tabs = [...document.querySelectorAll('.tabs button')];
function tab(name) {
  const b = tabs.find((x) => x.dataset.ref === name) ?? tabs[0], f = $('ref');
  tabs.forEach((x) => press(x, x === b));
  if (b.dataset.ref) { document.body.dataset.ref = b.dataset.ref; f.title = b.textContent; if (f.dataset.at !== b.dataset.ref) { f.dataset.at = b.dataset.ref; f.src = 'ref/' + b.dataset.ref + '.html'; } }
  else delete document.body.dataset.ref;
}
tabs.forEach((b) => { b.onclick = () => tab(b.dataset.ref); });
tab('');
$('shut').onclick''')
sub("if (e.metaKey || e.ctrlKey || e.altKey || $('big').open", "if (document.body.dataset.ref || e.metaKey || e.ctrlKey || e.altKey || $('big').open")
open(p, 'w', encoding='utf-8').write(t); print('tabs in')
