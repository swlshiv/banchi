"""build.py: the private page of the small parts, today beside then, from the sheet in git (origin/design-parts-sheet).
It numbers the rows, names the groups in plain words and routes on one plain hash (a page of claude.ai passes no `key=value`)."""
import re, subprocess
OUT = '/Users/shivinate/Developer/banchi-design-review/pages/parts/index.html'
t = subprocess.run(['git', '-C', '/Users/shivinate/Developer/banchi', 'show', 'origin/design-parts-sheet:docs/design/design-system/parts.html'], capture_output=True, text=True, check=True).stdout


def swap(a, b, n=1):
    global t
    assert t.count(a) == n, (a[:80], t.count(a))
    t = t.replace(a, b)


swap('<title>Small Parts</title>', '<title>Banchi small parts</title>\n<meta name="claude:search" content="A sheet of the small parts of the Banchi app, each drawn as it is today and as it will be: buttons, links, fields, notices, numbers, status words, formats and page heads. A person flips between groups of parts and four looks. It looks like a design system gallery.">')
swap('<h1>Small Parts</h1>', '<h1>Small Parts</h1>\n  <p class="say">Left, Today, is how Banchi looks now. Right, New, is where it is headed, on every screen at once. Nothing waits for you here. If you do not like one, tell me its number.</p>')
for a, b in (('Button and IconButton', 'Buttons'), ('TextLink', 'Links'), ('Tick, Field and FilePick', 'Ticks, Fields and Files'), ('Notice and Loaded', 'Notices'), ('Stat', 'Numbers'), ('Status', 'Status Words'), ('Formats', 'Dates and Amounts'), ('Page and Group', 'Page Heads')):
    t, n = re.subn(r'(data-nav="[a-z]+">|<h2 id="h-[a-z]+">)' + re.escape(a) + r'(</a>|</h2>)', lambda m: m.group(1) + b + m.group(2), t)
    assert n == 2, (a, n)
# he read Today and Then as a riddle (16:54 CST, December 27): the right side is called New
swap('<span class="side-name">Then</span>', '<span class="side-name">New</span>', 160)
swap('<span>Today</span><span>Then</span>', '<span>Today</span><span>New</span>', 8)
count = 0


def number(m):
    global count
    count += 1
    return f'{m.group(1)}<b class="no">{count}</b> '


t = re.sub(r'(<h3 class="state">)', number, t)
swap('.top h1 {', '.say { flex-basis: 100%; order: 2; margin: 0; font-size: 14px; line-height: 1.45; color: var(--bn-ink-2); max-width: 78ch; }\n.no { display: inline-block; min-width: 1.6em; font-variant-numeric: tabular-nums; color: var(--bn-ink); }\n.top h1 {')
swap("const q = new URLSearchParams(location.hash.slice(1));", "const q = new URLSearchParams(location.hash.slice(1).replace(/^look-([a-z-]+?)--([a-z]+)$/, 't=$1&p=$2'));")
swap("a.href = '#p=' + a.dataset.nav + '&t=' + theme;", "a.href = '#look-' + theme + '--' + a.dataset.nav;")
swap("a.href = '#t=' + a.dataset.look + '&p=' + part;", "a.href = '#look-' + a.dataset.look + '--' + part;")
open(OUT, 'w', encoding='utf-8').write(t)
print(count, 'rows', len(t.encode()), 'bytes')
