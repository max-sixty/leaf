"""every.py BASE AT_ONCE ANSWERS_A_MINUTE SPEC… : visit example pages as a person would, press every control or talk, and record what came of it.
SPEC is page@size:kind:run, with size desk|phone and kind press|talk. Results go to $OFFLOAD_OUT/every.jsonl with a picture of each answer."""
import asyncio,json,os,pathlib,re,sys,time
from playwright.async_api import async_playwright
import leaf_dev.browser
PERSON=pathlib.Path(leaf_dev.browser.__file__).with_name('person.js'); O=pathlib.Path(os.environ.get('OFFLOAD_OUT','.tmp/every')); O.mkdir(parents=True,exist_ok=True)
BASE,GATE,RATE=sys.argv[1].rstrip('/'),int(sys.argv[2]),float(sys.argv[3])
V=pathlib.Path(os.environ.get('VISITS') or pathlib.Path(__file__).with_name('visits.json')); VISITS={(v['page'],v['visit']):v for v in json.loads(V.read_text())} if V.exists() else {}
SEEN='''e=>{const r=e.getBoundingClientRect(),n=20;let k=0;for(let j=0;j<n;j++){const y=r.top+(j+.5)*r.height/n,x=r.left+Math.min(r.width/2,60);let h=y>=0&&y<innerHeight?document.elementFromPoint(x,y):null;while(h?.shadowRoot){const i=h.shadowRoot.elementFromPoint(x,y);if(!i||i===h)break;h=i}let a=h;while(a&&a!==e)a=a.parentNode||a.host;if(a===e)k++}return Math.round(100*k/n)}'''
TEXT='''()=>{const o=[];const w=r=>{for(const n of r.childNodes){if(n.nodeType===3){const t=n.data.replace(/\\s+/g,' ').trim();if(t)o.push(t)}else if(n.nodeType===1&&!['SCRIPT','STYLE','LEAF-FLOATING-PANEL'].includes(n.nodeName)&&!n.id?.startsWith('lf-'))w(n)}};w(document.querySelector('main')||document.body);return o}'''
CHART="()=>{const e=document.querySelector('lf-planet-explorer');return e&&Object.fromEntries(['x','y','color','dots','filters','labels'].filter(a=>e.hasAttribute(a)).map(a=>[a,e.getAttribute(a)]))}"
last=[0.0]; turn=asyncio.Lock()
async def pace():
    async with turn:
        wait=last[0]+60/RATE-time.monotonic()
        if wait>0: await asyncio.sleep(wait)
        last[0]=time.monotonic()
def put(r): 
    with (O/'every.jsonl').open('a') as f: f.write(json.dumps(r,ensure_ascii=False)+'\n')
    print(r['spec'],r.get('what','')[:40],r['out'],r.get('secs'),'s','seen',r.get('seen'),'|',(r.get('answer') or r.get('why') or '')[:110].replace('\n',' '),flush=True)
async def state(p,page):
    return await (await p.context.request.get(f'{BASE}/examples/{page}/api/state')).json()
def busy(t): return 'busy right now' in t or 'take longer' in t
async def settle(p,page,since,limit=90):
    """Wait until the agent has answered what was just sent; the state then, how it ended, the seconds, and its reply's words."""
    t0=time.monotonic(); st={}; owed=False; ids=[]
    while time.monotonic()-t0<limit:
        await p.wait_for_timeout(600); st=await state(p,page); ids=[e['id'] for e in st.get('events',[])[since:] if e.get('author')=='user']; dt=time.monotonic()-t0
        if not ids:
            if dt>75: return st,'not sent',dt,''
            continue
        views=st['browser']['views']; v=list(views.values())[-1] if isinstance(views,dict) else views[-1]
        for t in v['thread']['threads']:
            for m in t['msgs']:
                if m.get('author')=='agent' and m.get('responds') in ids and not m.get('ephemeral'):
                    return st,'failed' if m.get('failure') else 'done',dt,m.get('text') or ''
        now=st['activity']['answers']
        if ids[-1] in now: owed=True
        elif owed: return st,'done',dt,''
        elif dt>12: return st,'none owed',dt,''
    return st,'nothing',time.monotonic()-t0,''
def replies(st,ids):
    """The agent's messages that came after the user's `ids`, in the threads those are in."""
    views=st['browser']['views']; v=list(views.values())[-1] if isinstance(views,dict) else views[-1]; out=[]
    for t in v['thread']['threads']:
        on=False
        for m in t['msgs']:
            if m.get('id') in ids: on=True
            elif on and m.get('author')=='agent' and not m.get('ephemeral'): out.append(m)
    return out
async def finish(p,page,since,st,text,secs,limit=60):
    """An agent may answer first and edit second: wait for its turn to end; the state then, all it said, the seconds to there and the tasks it left open."""
    t0=time.monotonic()
    while not st.get('turn_closed') and time.monotonic()-t0<limit: await p.wait_for_timeout(500); st=await state(p,page)
    await p.wait_for_timeout(1200); st=await state(p,page)
    said=replies(st,{e['id'] for e in st.get('events',[])[since:] if e.get('author')=='user'}); c=st['activity']['counts']
    return st,'\n\n'.join(e.get('text') or '' for e in said) or text,round(secs+time.monotonic()-t0,1),c['running']+c['waiting']+c['stalled']
def changed(a,b):
    import difflib
    out=[];g=[]
    for op,i1,i2,j1,j2 in difflib.SequenceMatcher(None,a,b,autojunk=False).get_opcodes():
        if op!='equal': g+=a[i1:i2]; out+=b[j1:j2]
    return {'gone':' / '.join(g)[:900],'new':' / '.join(out)[:1800]}
async def press(p,spec,page,run):
    lists=await p.evaluate('''()=>[...document.querySelectorAll('lf-options,lf-playground,lf-draft,lf-suggestion,lf-file-editor,lf-table[answers]')].filter(e=>!e.closest('template')).map(e=>({tag:e.localName,id:e.id,submit:e.localName!=='lf-playground'||!!e.querySelector('button:not([type=button],[type=reset])')})).filter(x=>x.submit)''')
    for c in lists:
        e=p.locator('#'+c['id']) if c['id'] else p.locator(c['tag']).first; what=f"{c['tag']}#{c['id']}"; r=dict(spec=spec,what=what)
        try:
            if not await e.count(): put({**r,'out':'GONE'}); continue
            if not await e.is_visible(): await p.evaluate("i=>{location.hash='#'+i}",c['id']); await p.wait_for_timeout(900)
            if not await e.is_visible(): put({**r,'out':'NOT SHOWN'}); continue
            before=await p.evaluate(TEXT); n=len((await state(p,page)).get('events',[])); prior=await p.locator(':is(#demo-choice,.demo-choice):not([hidden])').all_inner_texts()
            await pace()
            if c['tag']=='lf-options':
                o=e.locator('lf-option:visible'); k=run%max(1,await o.count()); sel=await o.nth(k).get_attribute('selected')
                if sel is not None and await o.count()>1: k=(k+1)%await o.count()
                await o.nth(k).evaluate("e=>e.scrollIntoView({block:'center'})"); await p.wait_for_timeout(300); r['pressed']=(await o.nth(k).inner_text())[:200]; await o.nth(k).click(position={'x':24,'y':20}); await p.wait_for_timeout(700)
                d=e.get_by_role('button',name='Done')
                if await d.count() and await d.first.is_visible(): await d.first.click()
            elif c['tag']=='lf-playground':
                pre=e.locator('lf-playground-preset:visible')
                if await pre.count(): await pre.nth(run%await pre.count()).click()
                else:
                    s=e.locator('input[type=range]:visible, input[type=radio]:visible, [role=slider]:visible').nth(run)
                    if await s.count(): await s.focus(); await p.keyboard.press('ArrowRight')
                await p.wait_for_timeout(400); s=e.locator('button[data-lf-playground-submit], button:not([type=button]):not([type=reset])').first; r['pressed']=await s.inner_text(); await s.click()
            elif c['tag']=='lf-suggestion':
                await e.scroll_into_view_if_needed(); y=(await e.bounding_box())['y']; near=[]
                for x in await p.get_by_role('button',name=re.compile('Accept|Reject',re.I)).all():
                    z=await x.bounding_box()
                    if z: near.append((abs(z['y']-y),z['x'],x))
                near=sorted(near,key=lambda q:q[:2])[:2]
                if not near: put({**r,'out':'NO BUTTON'}); continue
                s=near[run%len(near)][2]; r['pressed']=await s.get_attribute('aria-label') or await s.inner_text(); await s.click()
            elif c['tag']=='lf-draft':
                s=e.get_by_role('button',name=re.compile('Edit',re.I)); 
                if not await s.count(): put({**r,'out':'NO BUTTON'}); continue
                await e.hover(); await s.first.click(); await p.wait_for_timeout(600); await p.keyboard.press('ControlOrMeta+End'); await p.keyboard.type(' Thanks for reading.'); await p.wait_for_timeout(300); await p.keyboard.press('ControlOrMeta+Enter'); r['pressed']='an edit'
            else: put({**r,'out':'SKIPPED'}); continue
            st,how,secs,_=await settle(p,page,n,75); await p.wait_for_timeout(1500)
            ans=p.locator(':is(#demo-choice,.demo-choice):not([hidden])'); now=[t for t in await ans.all_inner_texts() if t not in prior]; text=now[0] if now else ''; r.update(secs=round(secs,1),answer=text,change=changed(before,await p.evaluate(TEXT)))
            if text: a=ans.filter(has_text=text[:60]).first; r['seen']=await a.evaluate(SEEN) if await a.is_visible() else 0
            sent=[x['kind']+':'+str(x.get('verb') or x.get('action') or '') for x in st.get('events',[])[n:]]; err=st.get('source_error') or ''
            r['out']='ANSWERED' if text and how=='done' else 'REFUSED' if err else {'done':'DONE, NO WORDS','failed':'FAILED','nothing':'NOTHING','not sent':'NOT SENT','none owed':'NONE OWED'}[how]
            if r['out']!='ANSWERED': r['why']=err+' '+' '.join(sent)+' '+str([str(x.get('text') or x.get('detail') or '')[:80] for x in st.get('events',[])[-4:]])
            shot=f"{spec.replace(':','-')}-{c['id'] or c['tag']}.png"; await p.screenshot(path=str(O/shot)); r['shot']=shot; put(r)
        except Exception as x: put({**r,'out':'ERROR','why':repr(x)[:300]}); await p.keyboard.press('Escape')
        await p.keyboard.press('Escape'); await p.wait_for_timeout(300)
SELECT='''([id,words])=>{const root=document.getElementById(id)||document.querySelector('main')||document.body,w=document.createTreeWalker(root,4);let n;const f=words.replace(/\\s+/g,' ').trim();while(n=w.nextNode()){const m=n.data.replace(/\\s+/g,' '),i=m.indexOf(f);if(i<0||!n.parentElement.checkVisibility())continue;const map=[];let prev=false;for(let j=0;j<n.data.length;j++){const s=/\\s/.test(n.data[j]);if(!(s&&prev))map.push(j);prev=s}map.push(n.data.length);n.parentElement.scrollIntoView({block:'center'});const r=document.createRange();r.setStart(n,map[i]);r.setEnd(n,map[i+f.length]);const g=getSelection();g.removeAllRanges();g.addRange(r);return true}return false}'''
async def talk(p,spec,page,run,phone):
    v=VISITS.get((page,run)) or dict(id='',words='',first='What is the main point of this page?',then='Can you make that clearer on the page?')
    found=bool(v['words']) and await p.evaluate(SELECT,[v['id'],v['words']]); await p.wait_for_timeout(700)
    for step,words in (('first',v['first']),('then',v['then'])):
        if not words: continue
        r=dict(spec=spec,what=step,pressed=words,on=v['words'] if found else '(the page)')
        try:
            before=await p.evaluate(TEXT); r['chart0']=await p.evaluate(CHART); n=len((await state(p,page)).get('events',[])); await pace()
            if phone:
                if step=='first':
                    q=p.get_by_role('button',name=re.compile('^Comment'))
                    if await q.count() and await q.last.is_visible(): await q.last.tap(timeout=8000)
                    else:
                        if not await p.locator('leaf-composition-field:visible').count(): await p.locator(':is(.lf-fp-leaf,.lf-fp-icon):visible').last.tap(timeout=8000); await p.wait_for_timeout(1200)
                        await p.locator('leaf-composition-field:visible').last.tap(timeout=8000)
                else: await p.locator('leaf-text:visible').last.tap(timeout=8000)
            else: await p.keyboard.press('c')
            await p.wait_for_timeout(600); await p.keyboard.type(words,delay=25); await p.wait_for_timeout(300); r['typed']=await p.evaluate("()=>{let a=document.activeElement;while(a?.shadowRoot?.activeElement)a=a.shadowRoot.activeElement;return a?.localName+' '+(a?.value??a?.innerText??'').slice(0,80)}")
            if phone: await p.locator('leaf-composition-field button:visible').last.tap(timeout=8000)
            else: await p.keyboard.press('Enter')
            st,how,secs,text=await settle(p,page,n,100); st,text,r['over'],r['owes']=await finish(p,page,n,st,text,secs) if text else (st,text,secs,0); await p.wait_for_timeout(2500); ev=st.get('events',[])[n:]; r['chart1']=await p.evaluate(CHART)
            r.update(secs=round(secs,1),answer=text,change=changed(before,await p.evaluate(TEXT)),out={'done':'ANSWERED','failed':'FAILED','nothing':'NOTHING','not sent':'NOT SENT','none owed':'NONE OWED'}[how])
            if text:
                key=re.sub(r'[*`_\\[\\]]','',re.split(r'(?<=[.!?])\s|\n|`|\*|\[',text.strip())[0])[:50]; a=p.get_by_text(key).last
                r['seen']=await a.evaluate(SEEN) if key and await a.count() and await a.is_visible() else 0
            if r['out']!='ANSWERED': r['why']=(st.get('source_error') or '')+' '+str([(x['kind'],x.get('author'),str(x.get('text') or x.get('failure') or '')[:90]) for x in ev[-4:]])
            shot=f"{spec.replace(':','-')}-{step}.png"; await p.screenshot(path=str(O/shot)); r['shot']=shot; put(r)
            if r['out']=='NOT SENT': return
        except Exception as x: await p.screenshot(path=str(O/f"{spec.replace(':','-')}-{step}-error.png")); put({**r,'out':'ERROR','why':repr(x)[:300]}); return
async def visit(b,gate,spec):
    where,kind,run=spec.split(':'); page,size=where.split('@'); phone=size=='phone'
    async with gate:
        c=await b.new_context(**(dict(viewport={'width':390,'height':844},has_touch=True,is_mobile=True,device_scale_factor=2) if phone else dict(viewport={'width':1280,'height':900}))); await c.add_init_script(path=PERSON); p=await c.new_page()
        try:
            await p.goto(f'{BASE}/examples/{page}/'); await p.wait_for_function("document.documentElement.hasAttribute('data-lf-interactive')",timeout=60000); await p.wait_for_timeout(1200)
            await (press(p,spec,page,int(run)) if kind=='press' else talk(p,spec,page,int(run),phone))
        except Exception as x: put(dict(spec=spec,out='ERROR',why=repr(x)[:300]))
        await c.close()
async def main():
    async with async_playwright() as pw:
        b=await pw.chromium.launch(); gate=asyncio.Semaphore(GATE); await asyncio.gather(*(visit(b,gate,s) for s in sys.argv[4:])); await b.close()
asyncio.run(main())
