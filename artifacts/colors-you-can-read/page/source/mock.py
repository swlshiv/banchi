"""mock.py <folder>: the three small pictures for question 311, one file per option, drawn at 390 wide with made-up buyers.
The colors are the tokens of the two looks: today's, those of the branch design-grounds-and-colors, and those of option b.
build.py takes `panel` and CSS for the page with the pictures of the real screens."""
import os
import sys

LOOKS = {
    'carnival-midway': dict(name='Carnival Midway', bg='#0f0817', surface='#1c0f28', ink='#f8f1ff', quiet='#ad95c6', line='rgba(248,241,255,.10)', accent='#ffcc33',
                            ok='#4dff9e', red=('#ff4a72', '#ff6480', '#ff1a63'), mark='#ff1a63'),
    'abyssal-bloom': dict(name='Abyssal Bloom', bg='#050d14', surface='#0a1c2c', ink='#eaf7ff', quiet='#8bb3c4', line='rgba(234,247,255,.10)', accent='#35e4ff',
                          ok='#4dffb8', red=('#ff5f81', '#ff728d', '#ff2e6d'), mark='#ff2e6d'),
}
# key: file, title, share of the accent in the chosen row, which red, the label over the drawing
OPTIONS = {
    'a': ('quieter-row', 'A quieter chosen row, and the red a little lighter', 10, 0, 'New: the ground of the chosen row, and the red words'),
    'b': ('lighter-red', 'The chosen row of today, and a lighter red', 16, 1, 'New: the red words'),
    'today': ('as-today', 'Both as they are today', 16, 2, 'Today: the chosen row and the red words'),
}
ROWS = [('Ada Park', '3 cards', 'Ready', False), ('Sam Rivera', '5 cards', '2 Short', True), ('Lee Morgan', '1 card', '1 Short', False)]
BANG = ('<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">'
        '<path d="M12 4 2.8 20h18.4L12 4Z"/><path d="M12 10v4.5M12 17.4v.1"/></svg>')
CSS = '''.drawn { background: var(--bg); color: var(--ink); font: 14px/1.35 Inter, system-ui, sans-serif }
.drawn .list { background: var(--surface); border: 1px solid var(--rule); border-radius: 10px; padding: 4px }
.drawn .row { display: flex; align-items: center; justify-content: space-between; padding: 5px 10px 5px 14px; border-radius: 7px; position: relative }
.drawn .row.here { background: var(--here) }
.drawn .row.here::before { content: ""; position: absolute; left: 5px; top: 9px; bottom: 9px; width: 3px; border-radius: 2px; background: var(--accent) }
.drawn .row small { display: block; font-size: 12px; color: var(--soft) }
.drawn .row em { font-style: normal; font-weight: 600; font-size: 13px }
.drawn .ok { color: var(--ok) }
.drawn .bad, .drawn .line b { color: var(--red) }
.drawn .line { margin: 6px 0 0; display: flex; align-items: center; gap: 7px }
.drawn .line i { color: var(--mark); display: inline-flex }
'''


def panel(look, option, line=True):
    c, (_, _, share, red, _) = LOOKS[look], OPTIONS[option]
    rows = ''.join(f'<div class="row{" here" if here else ""}"><span><b>{who}</b><small>{what}</small></span>'
                   f'<em class="{"ok" if state == "Ready" else "bad"}">{state}</em></div>' for who, what, state, here in ROWS)
    style = (f'--bg:{c["bg"]};--surface:{c["surface"]};--ink:{c["ink"]};--soft:{c["quiet"]};--rule:{c["line"]};--accent:{c["accent"]};--ok:{c["ok"]};'
             f'--red:{c["red"][red]};--mark:{c["mark"]};--here:color-mix(in srgb, {c["accent"]} {share}%, {c["surface"]})')
    under = f'<p class="line"><i>{BANG}</i><span><b>Unfillable</b>, 4 cards in 2 orders</span></p>' if line else ''
    return f'<div class="drawn" style="{style}"><div class="list">{rows}</div>{under}</div>'


def main(out):
    os.makedirs(out, exist_ok=True)
    for key, (name, title, _, _, label) in OPTIONS.items():
        panels = ''.join(f'<section style="background:{c["bg"]}"><h2 style="color:{c["quiet"]}">{c["name"]}</h2>{panel(look, key)}</section>' for look, c in LOOKS.items())
        page = f'''<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>{title}</title>
<style>
* {{ box-sizing: border-box }}
body {{ margin: 0; width: 390px; background: #fff; color: #111; font: 14px/1.35 Inter, system-ui, sans-serif }}
[data-sample] {{ margin: 0; padding: 5px 14px; background: #eceef2; font-size: 11px }}
.tag {{ margin: 6px 14px; padding: 3px 8px; border: 1px dashed #8a8f99; border-radius: 6px; font-size: 11px }}
section {{ padding: 7px 14px 9px }}
h2 {{ margin: 0 0 5px; font-size: 12px; font-weight: 600 }}
{CSS}</style>
</head>
<body>
<p data-sample>Sample: the buyers and counts are made up</p>
<p class="tag">{label}</p>
{panels}
</body>
</html>
'''
        with open(f'{out}/{name}.html', 'w', encoding='utf-8') as f:
            f.write(page)
        print(name, len(page))


if __name__ == '__main__':
    main(sys.argv[1])
