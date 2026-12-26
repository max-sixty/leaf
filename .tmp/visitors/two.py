"""two.py BASE OUT PAGE:RUNA:RUNB… : a visitor comments in two places, one straight after the other, then waits for both threads."""
import asyncio,json,sys,os,pathlib
sys.argv,ARGS=[sys.argv[0],sys.argv[1],'3','20'],sys.argv[2:]
os.environ['OFFLOAD_OUT']=ARGS[0]
src=(pathlib.Path(__file__).with_name('every.py')).read_text().split('asyncio.run(')[0]; exec(compile(src,'every.py','exec'))
async def one(b,gate,spec):
    page,ra,rb=spec.split(':')
    async with gate:
        c=await b.new_context(viewport={'width':1280,'height':900}); await c.add_init_script(path=PERSON); p=await c.new_page()
        await p.goto(f'{BASE}/examples/{page}/'); await p.wait_for_function("document.documentElement.hasAttribute('data-lf-interactive')",timeout=60000); await p.wait_for_timeout(1200)
        n=len((await state(p,page)).get('events',[])); said=[]
        for run in (int(ra),int(rb)):
            v=VISITS[(page,run)]; await p.evaluate(SELECT,[v['id'],v['words']]); await p.wait_for_timeout(400); await p.keyboard.press('c'); await p.wait_for_timeout(500); await p.keyboard.type(v['first'],delay=8); await p.keyboard.press('Enter'); said.append(v['first']); await p.wait_for_timeout(300)
        t0=time.monotonic(); quiet=0
        while time.monotonic()-t0<120 and quiet<6:
            await p.wait_for_timeout(1000); st=await state(p,page); ev=st.get('events',[])[n:]; mine=[e for e in ev if e.get('kind')=='comment' and e.get('author')=='user']
            quiet=quiet+1 if len(mine)==2 and st.get('turn_closed') and not st['activity']['answers'] else 0
        (O/(spec.replace(':','-')+'.json')).write_text(json.dumps({'ev':ev,'st':st}))
        out={'spec':spec,'secs':round(time.monotonic()-t0,1),'threads':[]}
        for e in mine: out['threads'].append({'asked':e['text'],'got':[m.get('text') for m in replies(st,{e['id']})]})
        g=[' '.join(t['got']) for t in out['threads']]; out['same']=len(g)==2 and bool(g[0]) and g[0]==g[1]; out['silent']=sum(not x for x in g)
        with (O/'two.jsonl').open('a') as f: f.write(json.dumps(out,ensure_ascii=False)+'\n')
        print(json.dumps(out,ensure_ascii=False)[:900],flush=True); await c.close()
async def run():
    async with async_playwright() as pw:
        b=await pw.chromium.launch(); gate=asyncio.Semaphore(GATE); await asyncio.gather(*(one(b,gate,s) for s in ARGS[1:])); await b.close()
asyncio.run(run())
