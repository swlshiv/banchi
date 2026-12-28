"""make_index.py: make index.html of the five finished screens from the page of the picture walk (../pick/index.html)."""
P = '/Users/shivinate/Developer/banchi-design-review/pages/'
t = open(P + 'pick/index.html').read()


def sub(a, b, n=1):
    global t
    assert t.count(a) == n, (t.count(a), a[:70])
    t = t.replace(a, b)


sub('<title>Pick a direction for Banchi</title>', '<title>Banchi, five finished screens</title>')
i = t.index('<meta name="claude:search"')
j = t.index('\n', i)
t = t[:i] + '<meta name="claude:search" content="Five finished screen designs of a card-selling app, one for each job: orders, pricing, one card, capture and the side jobs. Each has pictures and a live copy to press, three marks (like it, some of it, not for me) and a note, then a few short questions and a press that sends the marks to Claude. Similar to a design review or a clickable prototype.">' + t[j:]
sub('<b class="name">Pick a direction</b>', '<b class="name">Five finished screens</b>')
sub("  { kind: 'taste', group: 'Your taste', id: 'taste', items: P.taste },\n", '')
sub("'banchi-pick-3', SAVED_BEFORE = 'banchi-pick-2'", "'banchi-five-1', SAVED_BEFORE = 'banchi-five-0'")
sub("let look = 'light';", "let look = 'dark';")
sub("textContent: at === steps.length - 1 ? 'Done' : steps[at].kind === 'taste' ? 'More Drawings' : 'Next', onclick: () => at === steps.length - 1 ? say('That is all. Claude reads your marks.') : go(at + 1) }));",
    "textContent: at === steps.length - 1 ? 'Send to Claude' : 'Next', onclick: () => at === steps.length - 1 ? send() : go(at + 1) }));\n" + """
/* His marks are saved as he makes them. This press only tells Claude that they are there: one comment on the page, in one thread. */
const words = { like: 'like it', some: 'some of it', no: 'not for me' };
let sending = false;
async function send() {
  if (sending) return;
  const list = steps.filter((s) => marks[s.id]?.v || marks[s.id]?.note);
  if (!list.length) { say('Mark a screen or an answer first'); return; }
  sending = true; say('Sending');
  for (const [id, timer] of [...waiting]) { clearTimeout(timer); waiting.delete(id); push(id); }
  const text = ('My marks on the five screens. ' + list.map((s) => {
    const m = marks[s.id], what = s.kind === 'question' ? s.options.find((o) => o.key === m.v)?.label : words[m.v];
    return (s.kind === 'question' ? s.ask : s.screen) + ': ' + [what, m.note?.trim()].filter(Boolean).join('. ');
  }).join(' | ')).slice(0, 3500);
  try {
    const c = await window.claude?.use?.('comments');
    if (!c || await c.canSendToClaude() !== 'available') throw new Error('off');
    let id = null, r = null;
    try { id = localStorage.getItem('banchi-five-thread'); } catch {}
    if (id) { try { r = await c.sendToClaude({ threadId: id, text }); } catch {} }
    r ??= await c.sendToClaude({ anchor: await c.anchorFor(document.querySelector('.top .name')), text });
    try { localStorage.setItem('banchi-five-thread', r.threadId); } catch {}
    say('Sent to Claude');
  } catch { say(db ? 'Saved, but Claude was not told. Say so in the chat.' : 'Not sent. Tell Claude in the chat.'); }
  sending = false;
}
""")
t = t[:t.index('function taste(t) {')] + t[t.index('function draw() {'):]
sub("s.kind === 'sketch' ? sketch(s) : s.kind === 'question' ? question(s) : taste(s)", "s.kind === 'sketch' ? sketch(s) : question(s)")
sub("const done = (s) => s.kind === 'taste' ? (s.items.every((r) => marks['taste-' + r.id]?.v) ? 'done' : null)\n  : s.kind === 'question'", "const done = (s) => s.kind === 'question'")
sub("textContent: 'Try It Live'", "textContent: 'Press It Yourself'")
sub("s.title ?? s.ask ?? 'Your taste'", 's.title ?? s.ask')
open(P + 'five/index.html', 'w').write(t)
print('index.html', len(t))
