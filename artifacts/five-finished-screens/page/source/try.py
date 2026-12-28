"""try.py OUT: press the page on a copy: open the live view, then mark, note, answer and send with a stand-in for claude.ai. Two pictures in OUT."""
import os, subprocess, sys
from concurrent.futures import ThreadPoolExecutor
P = os.path.dirname(os.path.abspath(__file__))
t = open(P + '/index.html').read()
STUB = """<script>window.__sent=[];window.claude={use:async(n)=>n==='comments'?{canSendToClaude:async()=>'available',anchorFor:async()=>({}),sendToClaude:async(x)=>{window.__sent.push(x);return{threadId:'t1'}}}:null}</script>"""
DRIVE = """<script>(async()=>{const w=(n)=>new Promise(r=>setTimeout(r,0));await w(300);
document.querySelector('.marks [data-v=like]').click();const n=document.querySelector('#note');n.value='Keep the walk';n.dispatchEvent(new Event('input'));
for(let i=0;i<5;i++){document.querySelector('.next').click();await w(60)}
document.querySelectorAll('.opts button')[1].click();document.querySelector('.next').click();await w(60);document.querySelectorAll('.opts button')[0].click();document.querySelector('.next').click();await w(300);
const d=document.createElement('pre');d.style='position:fixed;top:60px;left:0;background:#fff;color:#000;font-size:18px;z-index:9;white-space:pre-wrap;max-width:1400px';d.textContent=JSON.stringify(window.__sent)+' | '+document.getElementById('state').textContent;document.body.append(d)})()</script></body>"""
pages = {'live': t.replace('</body>', "<script>document.querySelector('.try').click()</script></body>"),
         'send': t.replace('<head>', '<head>' + STUB).replace('</body>', DRIVE)}


def one(name):
    f = f'{P}/try-{name}.html'
    open(f, 'w').write(pages[name])
    r = subprocess.run([os.path.expanduser('~/.claude/bin/shoot'), '--url', 'file://' + f, '--no-full-page', '--width', '1540', '--height', '900', '--theme', 'dark', '--out', f'{sys.argv[1]}/{name}'], capture_output=True, text=True)
    os.remove(f)
    return r.stdout.strip()[-160:]


with ThreadPoolExecutor(2) as ex:
    print('\n'.join(ex.map(one, pages)))
