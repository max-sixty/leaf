import datetime,glob
import builtins
def print(*a,**k):
    builtins.print(*a,**k)
    with open(f"/srv/day/mar/{f.name}.out","a") as o: builtins.print(*a,file=o)
NAME=f.name; HOME=globals().get('HOME','/srv/day/home')
def now(): return datetime.datetime.utcnow().strftime('%H:%M:%S.%f')[:-3]
ALL="""const all=[];const w=r=>{for(const e of r.querySelectorAll('*')){all.push(e);if(e.shadowRoot)w(e.shadowRoot)}};w(document);
const vis=e=>{const b=e.getBoundingClientRect();return b.width>0&&b.height>0&&getComputedStyle(e).visibility!=='hidden'&&e.checkVisibility()};
const label=e=>((e.getAttribute('aria-label')||'')+' '+(e.innerText??e.textContent??'')).replace(/\\s+/g,' ').trim();"""
FOC="let a=document.activeElement;while(a&&a.shadowRoot&&a.shadowRoot.activeElement)a=a.shadowRoot.activeElement;return a?[a.tagName,a.getAttribute('aria-label')||a.id||(a.innerText||'').slice(0,50),(a.value??(a.isContentEditable?a.innerText:''))]:null"
def foc(): return f.js(FOC)
def boxes(): return f.js(ALL+"return all.filter(e=>(e.tagName==='LEAF-TEXT'||e.tagName==='TEXTAREA'||e.isContentEditable&&!(e.parentElement&&e.parentElement.isContentEditable)&&e.parentNode)&&vis(e)).map(e=>[e.tagName,e.getAttribute('aria-label')||e.getAttribute('placeholder')||'',(e.value??e.innerText??'').slice(0,400)])")
def ctl(pat=''):
    "every control on the window: label, x, y"
    return f.js(ALL+"const re=new RegExp(arguments[0],'i');return all.filter(e=>e.matches('button,a,lf-option,[role=button],[role=tab],[role=option],[role=radio],[role=checkbox],input,select,summary,[role=menuitem],[role=slider],label')&&vis(e)&&re.test(label(e)+' '+(e.value||'')+' '+(e.title||''))).map(e=>{const b=e.getBoundingClientRect();return [e.tagName.toLowerCase()+(e.getAttribute('role')?':'+e.getAttribute('role'):''),label(e).slice(0,70),Math.round(b.x+b.width/2),Math.round(b.y+b.height/2),(e.getAttribute('aria-checked')||e.getAttribute('aria-pressed')||e.getAttribute('aria-selected')||e.checked||'')+(e.disabled?' disabled':'')]})",pat)
def press(pat,n=0,wait=.5,inview=True):
    "scroll by wheel until it stands in the window, then a mouse press"
    for _ in range(40):
        c=ctl(pat)
        if not c: print('  no control',pat); return None
        c=c[n]
        if 60<c[3]<770 or not inview: break
        f.move(500,430); f.wheel(3 if c[3]>=770 else -3); sleep(.25)
    f.click(c[2],c[3]); sleep(wait); return c
RNG="""const q=arguments[0];const tw=document.createTreeWalker(document.body,NodeFilter.SHOW_TEXT);let buf='',map=[];while(tw.nextNode()){const t=tw.currentNode;const p=t.parentElement;if(!p||/SCRIPT|STYLE/.test(p.tagName)||!p.checkVisibility())continue;for(let i=0;i<t.data.length;i++){let c=t.data[i];if(/\\s/.test(c)){if(buf.endsWith(' '))continue;c=' '}buf+=c;map.push([t,i])}}
const k=buf.indexOf(q);if(k<0)return null;const r=document.createRange();r.setStart(...map[k]);const e=map[k+q.length-1];r.setEnd(e[0],e[1]+1);const rs=[...r.getClientRects()].filter(b=>b.width);const a=rs[0],b=rs[rs.length-1];return [a.left+1,a.top+a.height/2,b.right-1,b.top+b.height/2]"""
def words(q,scroll=True):
    for _ in range(80):
        r=f.js(RNG,q)
        if not r: print('  no words',q); return None
        if not scroll or 90<r[1]<700: return r
        d=r[1]-400; f.move(500,430); f.wheel(max(1,min(10,int(abs(d)/110)))*(1 if d>0 else -1)); sleep(.3)
    return r
def select(q,wait=.35):
    r=words(q); 
    if r: f.drag(r[0],r[1],r[2],r[3]); sleep(wait)
    return f.js('return String(getSelection())')
def scroll(): return f.js("return [Math.round(scrollY),document.documentElement.scrollHeight]")
def pages(): return {os.path.basename(p):p for p in glob.glob(HOME+'/.local/state/leaf/pages/*')}
def log(p): 
    x=pages()[p]+'/events.jsonl'; return [json.loads(l) for l in open(x)] if os.path.exists(x) else []
def tail(p,n=5,who=None):
    for e in [e for e in log(p) if not who or e.get('author')==who][-n:]: print('  ',e.get('ts','')[11:23],json.dumps({a:b for a,b in e.items() if a not in('ts','attention','viewing','agent','session')},ensure_ascii=False)[:420])
LIST=f'/srv/day/mar/list-{NAME}.jsonl'
def mine(page,kind,text,**k): open(LIST,'a').write(json.dumps(dict(page=page,kind=kind,text=text,at=now(),**k),ensure_ascii=False)+'\n')
def titles(): return [t[0] for t in f.order()]
def vtext(sel='body'): return f.js(ALL+"const out=[];const w2=n=>{if(n.nodeType===3){if(n.data.trim())out.push(n.data)}else if(n.nodeType===1){if(/^(SCRIPT|STYLE)$/.test(n.tagName)||!vis(n)&&getComputedStyle(n).display!=='contents')return;if(typeof n.value==='string'&&n.value)out.push('['+n.value+']');for(const c of (n.shadowRoot?[...n.shadowRoot.childNodes,...n.childNodes]:n.childNodes))w2(c)}};w2(document.body);return out.join(' ').replace(/\\s+/g,' ')")
def pic(n): p=f'/srv/day/pics/{NAME}-{n}.png'; f.pic(p); return p
TAB=dict(plan=1,letter=2,sat=3,prices=4,boats=5,com=6); PG=dict(plan='the-terms-plan',letter='sailing-spring-letter',sat='saturday-capsize',prices='sailing-prices-2027',boats='boat-repairs',com='for-the-committee')
CUR=globals().get('CUR',{'t':None})
def go(k,wait=.5):
    f.nth(TAB[k]); CUR['t']=k; sleep(wait)
def comment(text,quote=None,send=True,wait=.4):
    "select the words (or none), c, type, Enter"
    if quote and not select(quote): print('  !! nothing selected',quote)
    f.key('c'); sleep(.35); a=foc()
    if a[0]!='LEAF-TEXT' : print('  !! c gave',a)
    if a[2]: print('  !! box held',a[2])
    f.type(text); b=foc()
    if (b[2] or '').strip()!=text.strip(): print('  !! box holds',b,'meant',text)
    if send: f.key('Return'); mine(PG[CUR['t']],'comment',text,on=quote); sleep(wait)
    else: mine(PG[CUR['t']],'half',text,on=quote)
def new(p,since):
    since=since if since.startswith('20') else ('2026-12-26T' if since<'12' else '2026-12-25T')+since
    return [e for e in log(PG[p]) if e.get('ts','')>since]
def show(p,since,who=None):
    for e in new(p,since):
        if who and e.get('author')!=who or e['kind'] in('pickup','read','seen','thread_title'): continue
        print('  ',p,e['ts'][11:23],e['author'],e['kind'],json.dumps({a:b for a,b in e.items() if a in('text','anchor','widget','verb','detail','parent','ephemeral','undoes','target')},ensure_ascii=False)[:300])

def st():
    "where they are: the page's tab, scroll, focus, selected words, open boxes with words, bar"
    return f.js(ALL+"""const t=[...document.querySelectorAll('[role=tab][aria-selected=true]')].map(e=>e.innerText.trim()).join();
let a=document.activeElement;while(a&&a.shadowRoot&&a.shadowRoot.activeElement)a=a.shadowRoot.activeElement;
const md=all.filter(e=>!e.children.length&&vis(e)&&/^(Select|Draw|Go to|Design|Search page|Capture|Page Map)$/.test((e.textContent||'').trim())&&!e.shadowRoot).map(e=>e.textContent.trim()).join();
return {mode:md,tab:t,y:Math.round(scrollY),hash:location.hash,focus:a?a.tagName+':'+(a.getAttribute('aria-label')||a.id||'').slice(0,40):'',sel:String(getSelection()).slice(0,60),boxes:all.filter(e=>e.tagName==='LEAF-TEXT'&&vis(e)&&(e.value||'').trim()).map(e=>[e.getAttribute('aria-label'),e.value])}""")
def lab(v,src,name):
    "open a fresh lab page in this tab"
    import subprocess
    global HOME
    G2=globals(); G2['HOME']=f'/srv/day/lab-{v}'
    u=subprocess.run(['bash','/srv/day/bin/lab.sh',v,src,name],capture_output=True,text=True).stdout.strip()
    f.key('ctrl+l'); sleep(.4); f.type(u,ms=10); f.key('Return'); sleep(2.2); f.follow(); return u.split('?')[0]
def ev(name): 
    p=HOME+'/.local/state/leaf/pages/'+name+'/events.jsonl'
    return [e for e in (json.loads(l) for l in open(p)) if e.get('author')=='user' and e['kind'] not in('read','seen')]

def sh(d): return f"mode={d['mode']!r} tab={d['tab']} y={d['y']} focus={d['focus']} sel={d['sel']!r} boxes={d['boxes']}"
MODES=dict(s=['s'],w=['w'],g=['g'],gP=['g','shift+p'],l=['l'])
def begin(k): f.key(*MODES[k],ms=250); sleep(.45)
def clear():
    for i in range(4): f.key('Escape'); sleep(.12)
def land(name,fn,wait=1.6):
    "the agent saves a new version of a lab page"
    p=HOME+'/.local/state/leaf/pages/'+name+'/index.html'; s=open(p).read(); t=fn(s); assert t!=s,'no change'; open(p,'w').write(t); sleep(wait)
def topof(q): 
    r=f.js(RNG,q); return r and round(r[1])
def _follow():
    with f.m.using_context('chrome'):
        h=f.m.execute_script("""let g;try{g=ChromeUtils.importESModule('chrome://remote/content/shared/NavigableManager.sys.mjs').NavigableManager;return g.getIdForBrowser(gBrowser.selectedBrowser)}catch(e){g=ChromeUtils.importESModule('chrome://remote/content/shared/TabManager.sys.mjs').TabManager;return g.getIdForBrowser(gBrowser.selectedBrowser)}""")
    f.m.switch_to_window(h,focus=False)
def _nth(n): f.key(f'alt+{n}'); sleep(.12); _follow()
f.follow=_follow; f.nth=_nth
