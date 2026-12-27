"""merged_since.py: every pull request merged to banchi's main since Dec 22, 2026, 23:00 CST, from the REST list, into merged-since.json; prints counts and titles."""
import json
import os
import subprocess

S = '/private/tmp/claude-501/s/107436253024/scratchpad/'
SINCE = '2026-12-23T05:00:00Z'
MINE = 'local_f59ea19b-ee02-4068-8092-fa2b2f4eeec4'
env = dict(os.environ)
env['GH_TOKEN'] = subprocess.run(['gh', 'auth', 'token', '-u', 'shivinate7'], capture_output=True, text=True).stdout.strip()
out = []
for page in range(1, 8):
    r = subprocess.run(['gh', 'api', f'repos/swlshiv/banchi/pulls?state=closed&sort=updated&direction=desc&per_page=100&page={page}'], capture_output=True, text=True, env=env)
    rows = json.loads(r.stdout)
    for p in rows:
        if p['merged_at'] and p['merged_at'] >= SINCE:
            out.append({'n': p['number'], 'title': p['title'], 'at': p['merged_at'], 'mine': MINE in (p['body'] or ''), 'branch': p['head']['ref'], 'body': p['body'] or ''})
    if not rows or rows[-1]['updated_at'] < SINCE:
        break
out.sort(key=lambda p: p['at'])
json.dump(out, open(S + 'merged-since.json', 'w'), ensure_ascii=False)
print(len(out), 'merged,', sum(p['mine'] for p in out), 'of this session')
for p in out:
    print(('* ' if p['mine'] else '  ') + f"{p['n']} {p['at'][5:16]} {p['title'][:110]}")
