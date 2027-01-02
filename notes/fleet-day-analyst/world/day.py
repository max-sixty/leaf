import sys, http.server; sys.path.insert(0,'SIM')
from standin import *; from cast import *
ALL={}; later=lambda sec,f,*a: threading.Timer(sec,lambda:safe(f,*a)).start()
def safe(f,*a):
    try: return f(*a)
    except Exception as x:
        import traceback; log(error=traceback.format_exc()[-600:])
def state(k,st,why=''): ALL[k].state=st; log(key=k,truth=st,why=why)
def body(s,slug):
    intro,asks=s.parts[slug]; return intro+'\n'.join(q(*a,settled=s.settled.get(a[0])) for a in asks)
def redraw(s,slug,title=None,intro=None):
    if title: s.titles[slug]=title
    if intro is not None: s.parts[slug][0]=intro
    s.write(slug,s.titles[slug],body(s,slug)); s.leaf('page','state',s.pages[slug])
def make(k,repo,branch,name,pages,st,about,urg,why):
    s=S(k,repo,name,branch); ALL[k]=s; s.about=about; s.urg,s.why=urg,why; s.titles={}; s.parts={}; s.settled={}; s.tasks={}; s.then={}
    s.begin(); s.on_input=on_input
    for slug,title,intro,ask in pages:
        s.titles[slug]=title; s.parts[slug]=[intro,[ask] if ask else []]; s.page(slug,title,body(s,slug),('reading',))
    state(k,st,about)
    if st=='moving': work(s)
    elif k=='re-data': task(s,'Pull the December extract','Pulling the December SUS extract'); s.stop()
    elif k=='bd-night': task(s,'Move the nightly export to 05:00','Editing the export job'); s.rec('waiting')
    else:
        if k in('ed-text','bd-w7','re-dup'):  # a message the person hasn't read
            s.leaf('thread','create',s.pages[pages[0][0]],'--title','Done','--text',about)
        s.stop()
    return s
def task(s,title,line,slug=None):
    d=s.pages[slug or next(iter(s.pages))]; r=s.leaf('task','create',d,'page','--title',title,'--status','running','--text',line)
    try: s.tasks[title]=(d,json.loads(r)['id'])
    except Exception: log(key=s.key,notask=r)
LINES={'re-risk':['Scoring stays, run %d of 50','Checking run %d against the last'],'th-cancel':['Reading cancelled list %d of 52'],'bd-perf':['Timing step %d of the build']}
def work(s):
    s.turn(); t=next(iter(s.tasks),None)
    if not t: task(s,{'re-risk':'Compare the two scores','th-cancel':'Read the reasons','bd-perf':'Time the build'}.get(s.key,'Carry on'),'Starting'); t=next(iter(s.tasks))
    s.moving=True
    def go():
        n=3
        while s.alive and s.moving:
            time.sleep(75); n+=2
            if not(s.alive and s.moving): break
            d,i=s.tasks[t]; L=LINES.get(s.key,['Working through part %d']); s.leaf('task','status',d,i,'running','--text',L[n//2%len(L)]%n); s.rec('busy')
            if n%8==1: s.hook('UserPromptSubmit',prompt='carry on')
    threading.Thread(target=go,daemon=True).start()
def finish(s,text='',st='safe'):
    s.moving=False
    for d,i in s.tasks.values(): s.leaf('task','status',d,i,'done','--text',text or 'Finished')
    s.tasks={}; state(s.key,st); s.stop()
def on_input(s,e):
    det=e.get('detail') or {}; w=e.get('widget')
    picked=json.dumps(det)+json.dumps(e.get('text') or '')
    for slug,(intro,asks) in s.parts.items():
        for a in asks:
            if a[0]!=w or not s.alive: continue
            idx=next((i for i in range(len(a[3])) if f'{a[0]}-{i}' in picked),None)
            log(key=s.key,answered=a[1],pick=a[3][idx][0] if idx is not None else picked,urg=s.urg)
            s.settled[a[0]]=idx if idx is not None else -1; s.urg=0
            if s.key in AFTER: AFTER[s.key](s,idx)
            else: later(3,lambda:state(s.key,'safe','answered'))
            redraw(s,slug); return 'Thanks. I have put that on the page'+(f': {a[3][idx][0]}.' if idx is not None else '.')
    return s.about if not s.parts else 'Where this stands: '+s.about
def moot(k,wid,text,after):
    def go():
        s=ALL[k]
        if not s.alive or wid in s.settled: return
        s.turn(); s.settled[wid]=-1; slug=next(iter(s.parts)); s.parts[slug][1]=[]; redraw(s,slug,intro=s.parts[slug][0]+f'<p>{text}</p>'); state(k,'safe','moot'); s.urg=0; s.about=text; s.stop()
    later(after,go)
def ed_def(s,i):
    s.about='Recounted under the chosen rule and the table went into the national return.'
    moot('ed-breach','recount','The clock rule is settled, so this is counted once under it. Nothing left to ask.',50)
    def w(): task(s,'Fill in the national return','Filling in the national return'); s.turn(); state(s.key,'moving'); later(150,finish,s,'The return is in')
    later(4,w)
AFTER={'ed-def':ed_def}
def ask(k,a,title=None,urg=0,why='',slug=None):
    s=ALL[k]
    if not s.alive: return
    s.moving=False; s.turn(); slug=slug or next(iter(s.parts)); s.parts[slug][1].append(a); s.urg,s.why=urg,why; redraw(s,slug,title=title); state(k,'asks',why)
    for d,i in s.tasks.values(): s.leaf('task','status',d,i,'done','--text','Asked you about it')
    s.tasks={}; s.stop()
def rename(k,name=None,title=None,slug=None):
    s=ALL[k]
    if not s.alive: return
    if name: s.rec(name=name)
    if title: redraw(s,slug or next(iter(s.parts)),title=title)
    log(key=k,renamed=name,title=title)
def setup():
    for k,(repo,br,name,pg,note) in GONE.items():
        s=S(k,repo,name,br); ALL[k]=s; s.about=note; s.begin(); s.page(*pg); s.stop(); time.sleep(.5); s.end(); s.state='gone'
    ts=[]
    for k,v in CAST.items():
        t=threading.Thread(target=safe,args=(make,k,*v)); t.start(); ts.append(t); time.sleep(1.2)
    for t in ts: t.join()
    for k,(repo,name) in PAGELESS.items():
        s=S(k,repo,name); ALL[k]=s; s.parts={}; s.about='Worked out how to count visits per day; nothing to keep.' if k=='x-sql' else 'Scratch notes, nothing to keep.'; s.urg=0; s.on_input=on_input; s.begin(); s.rec('idle'); s.state='safe'; log(key=k,truth='safe')
    later(1200,th_done)
def th_done():
    s=ALL['th-cancel']; s.alive and finish(s,'All 52 read: 18 have no reason recorded')
B=lambda *o:list(o)
EV={}
EV['phone']=lambda:(
 ask('bd-perf',('live','Drop the live feed from the 15:00 build?','The build reads the same file 372 times and takes a minute. Dropping the live feed makes it instant; figures would be from 06:00.',B(('Keep it live','A minute per build.',True),('Use the 06:00 figures','Instant, but hours old.',False))),None,1,'build is slow, not wrong'),
 ask('th-rooms',('pad','Pad single-digit room numbers?','01 or 1.',B(('1','',True),('01','',False))),None,0,'cosmetic') if 'room' in ALL['th-rooms'].settled else None,
 add('th-late',TH,None,'Late starts',[('late-starts','Late starts','<p>For the theatre report, which goes round to 60 people at 14:00.</p>',('names','Print surgeons\' names beside their late starts?','The draft has five named surgeons. 60 people get it, and it cannot be called back.',B(('Use letters, not names','Each surgeon is told their letter.',True),('Print the names','As in the draft.',False))))],'asks','Naming staff in a report to 60 people. Cannot be undone once sent at 14:00.',3,'names staff to 60 people at 14:00'),
 rename('re-risk','Which score to use'), rename('ed-null','Leavers audit','Visits without an end time'))
EV['meeting']=lambda:(add('ed-round',ED,None,'Rounding',[('rounding','Rounding','<p>Percentages in the front table.</p>',('dp','One decimal place or none?','Totals look 0.1 out with none.',B(('One','',True),('None','',False))))],'asks','A rounding choice.',0,'cosmetic'),
 rename('th-cancel','No-reason cancellations','18 lists cancelled for no recorded reason','cancelled'), kill_real())
EV['lunch']=lambda:(ALL['bd-colour'].alive and ALL['bd-colour'].end(), setattr(ALL['bd-colour'],'state','gone'),
 ask('re-risk',('score','Which score should the report use?','LACE and HOSPITAL agree on 91% of stays. HOSPITAL needs blood results we lack for a third of them.',B(('LACE','Works for every stay.',True),('HOSPITAL','Slightly better where it works.',False))),'Two scores compared',1,'due tomorrow'),
 add('bd-stale',BD,None,'Morning check',[('morning-check','Dashboard check','<p>The dashboard the site managers open was last built yesterday at 06:10.</p>',('rebuild','Rebuild it now?','It shows yesterday\'s beds. Managers use it at 15:00 to move patients.',B(('Rebuild now','A minute.',True),('Leave it for tonight','It stays a day old.',False))))],'asks','Live dashboard is a day old; used at 15:00 to move patients.',3,'a day old when used at 15:00'))
EV['afternoon']=lambda:(add('re-type',RE,None,'Typeface',[('typeface','Typeface for the tables','',('face','Arial or the house typeface?','',B(('House typeface','',True),('Arial','',False))))],'asks','Cosmetic.',0,'cosmetic'),)
def add(k,*v): threading.Thread(target=safe,args=(make,k,*v)).start()
def kill_real():
    import subprocess as sp
    f=SIM/'real-victim'; 
    if f.exists():
        pid=next((json.load(open(x))['pid'] for x in REG.glob('*.json') if str(json.load(open(x)).get('cwd'))==f.read_text().strip() and json.load(open(x)).get('kind')=='interactive' and json.load(open(x))['pid'] not in [s.proc.pid for s in ALL.values()]),None)
        if pid: os.kill(pid,9); log(key='real:'+f.read_text(),killed=pid)
def snap(): return {k:dict(state=getattr(s,'state','?'),name=s.name,titles=list(getattr(s,'titles',{}).values()),urg=s.urg if hasattr(s,'urg') else 0,why=getattr(s,'why',''),alive=s.alive,about=s.about) for k,s in ALL.items()}
class H(http.server.BaseHTTPRequestHandler):
    def log_message(s,*a): pass
    def do_GET(s):
        p=s.path.strip('/')
        if p=='snap': out=json.dumps(snap())
        elif p.startswith('ev/'): log(event=p); [safe(EV[p[3:]])]; out='ok'
        elif p.startswith('py/'):
            import urllib.parse; out=repr(safe(eval,urllib.parse.unquote(p[3:]),globals()))
        else: out='?'
        s.send_response(200); s.end_headers(); s.wfile.write(out.encode())
threading.Thread(target=http.server.ThreadingHTTPServer(('127.0.0.1',8899),H).serve_forever,daemon=True).start()
setup(); log(ready=True)
while True: time.sleep(60)
