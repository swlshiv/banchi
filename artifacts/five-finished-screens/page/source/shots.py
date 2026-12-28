"""shots.py: picture each state that build.py shows, from the live pages, at 1440 by 900, into raw/<name>/<state>-<look>.png. Four at a time."""
import ast, glob, os, shutil, subprocess, tempfile
from concurrent.futures import ThreadPoolExecutor
HERE = os.path.dirname(os.path.abspath(__file__))
tree = ast.parse(open(HERE + '/build.py').read())
FIVE = next(eval(compile(ast.Expression(n.value), 'b', 'eval'), {'dict': dict}) for n in tree.body if isinstance(n, ast.Assign) and n.targets[0].id == 'FIVE')


def one(job):
    name, state, look = job
    tmp = tempfile.mkdtemp()
    r = subprocess.run([os.path.expanduser('~/.claude/bin/shoot'), '--url', f'file://{HERE}/live/{name}.html#s={state}&t={look}', '--no-full-page', '--width', '1440', '--height', '900', '--theme', look, '--out', tmp], capture_output=True, text=True)
    got = glob.glob(tmp + '/*.png')
    if got:
        os.makedirs(f'{HERE}/raw/{name}', exist_ok=True)
        shutil.move(got[0], f'{HERE}/raw/{name}/{state}-{look}.png')
    shutil.rmtree(tmp)
    return job, bool(got), r.stdout.strip()[-120:]


shutil.rmtree(HERE + '/raw', ignore_errors=True)
jobs = [(s['name'], state, look) for s in FIVE for state, look, _ in s['pics']]
with ThreadPoolExecutor(4) as ex:
    done = list(ex.map(one, jobs))
print(sum(ok for _, ok, _ in done), 'of', len(jobs), 'pictures', [j for j, ok, _ in done if not ok])
