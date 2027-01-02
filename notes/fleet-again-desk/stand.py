#!/usr/bin/env python3
"""A stand-in Claude Code session: a process, its registry file, and its pages.

  stand.py start KEY            (daemon; run detached)
  stand.py do KEY VERB ARGS     busy LINE | idle | name N | title PAGE T | page PAGE (rewrite) |
                                ask PAGE QJSON | moot PAGE WHY | news PAGE TITLE TEXT |
                                q PAGE TITLE TEXT | die | quit | close PAGE
"""
import sys,os,json,subprocess,time,uuid,signal,html,fcntl
ST='/srv/day/state'; os.makedirs(ST,exist_ok=True)
LEAF='/root/fn/bin/leaf'; PAGES='/srv/ola/.local/state/leaf/pages'
SESS='/srv/ola/.claude/sessions'
def load(k): return json.load(open(f'{ST}/{k}.json'))
def save(s):
    p=f"{ST}/{s['key']}.json"; open(p+'.t','w').write(json.dumps(s,indent=1)); os.rename(p+'.t',p)
def log(*a): open('/srv/day/stand.log','a').write(time.strftime('%H:%M:%S ')+' '.join(map(str,a))+'\n')
def env(s):
    e={k:v for k,v in os.environ.items() if not k.startswith(('CLAUDE','LEAF'))}
    e.update(CLAUDE_CODE_SESSION_ID=s['sid'],CLAUDE_PID=str(s['pid']),CLAUDECODE='1'); return e
def leaf(s,*a,inp=None,ok=False):
    r=subprocess.run([LEAF,*a],env=env(s),cwd=s['cwd'],input=inp,capture_output=True,text=True)
    if r.returncode and not ok: log(s['key'],'FAIL',a[:4],(r.stdout+r.stderr)[-500:])
    try: return json.loads(r.stdout)
    except Exception: return {'raw':r.stdout}
def hook(s,ev,**x):
    d=dict(hook_event_name=ev,session_id=s['sid'],cwd=s['cwd'],transcript_path=(__import__('glob').glob(f"/srv/ola/.claude/projects/*/{s['sid']}.jsonl") or [''])[0],**x)
    r=subprocess.run([LEAF,'hook','--harness','claude-code','--if-claimed'],env=env(s),cwd=s['cwd'],input=json.dumps(d),capture_output=True,text=True)
    if r.returncode: log(s['key'],'hook',ev,(r.stdout+r.stderr)[-300:])
def reg(s,status=None):
    if status: s['status']=status
    now=int(time.time()*1000); pid=s['pid']
    d=dict(pid=pid,sessionId=s['sid'],cwd=s['cwd'],startedAt=s['started'],procStart=open(f'/proc/{pid}/stat').read().rsplit(')',1)[1].split()[19],version='2.1.358',kind='interactive',entrypoint='cli',name=s['name'],nameSource='auto',updatedAt=now,status=s['status'],statusUpdatedAt=now,promptedAt=now)
    f=f'{SESS}/{pid}.json'; open(f+'.t','w').write(json.dumps(d)); os.rename(f+'.t',f)
def pdir(s,p): return f'{PAGES}/{p}'
def render(s,p):
    g=s['pages'][p]; o=[]
    for q in g.get('qs',[]):
        opts='\n'.join(f'<lf-option id="{q["id"]}-{i}" label="{html.escape(c)}"><strong>{html.escape(c)}</strong></lf-option>' for i,c in enumerate(q['opts']))
        o.append(f'<lf-group id="{q["id"]}-q"><h2>{html.escape(q["title"])}</h2><p>{html.escape(q["why"])}</p><lf-options id="{q["id"]}"{" settled" if q.get("settled") else ""}>{opts}</lf-options></lf-group>')
    done=''.join(f'<li>{html.escape(x)}</li>' for x in g.get('done',[]))
    body=''.join(f'<p>{html.escape(x)}</p>' for x in g['body'])
    h=f'''<!doctype html>
<html lang="en"><head><meta charset="utf-8"><title>{html.escape(g['title'])}</title>
<meta name="description" content="{html.escape(g['title'])}"></head>
<body><main><h1>{html.escape(g['title'])}</h1>{body}
{''.join(o)}
{'<h2>Settled</h2><ul>'+done+'</ul>' if done else ''}</main></body></html>'''
    d=pdir(s,p); os.makedirs(d,exist_ok=True); open(d+'/index.html','w').write(h)
def busy(s,line=None,page=None):
    s['turn']=str(uuid.uuid4()); hook(s,'UserPromptSubmit',prompt='go on',prompt_id=s['turn'])
    reg(s,'busy')
    if line:
        p=page or next(iter(s['pages']),None)
        if p:
            t=s['pages'][p].get('task')
            if t: leaf(s,'task','status',pdir(s,p),t,'running','--text',line)
            else:
                r=leaf(s,'task','create',pdir(s,p),'page','--title',s['name'],'--status','running','--text',line); s['pages'][p]['task']=r.get('id')
    save(s)
def idle(s,done=True,text='Done'):
    if done:
        for p,g in s['pages'].items():
            if g.get('task'): leaf(s,'task','status',pdir(s,p),g['task'],'done','--text',text); g['task']=None
    hook(s,'Stop',stop_hook_active=True); reg(s,'idle'); save(s)
def start(k):
    c=json.load(open('/srv/day/cast.json'))[k]; s=dict(c,key=k,pid=os.getpid(),started=int(time.time()*1000),status='idle')
    s['cwd']=s.get('cwd') or f"/srv/ola/code/{s['repo']}"
    reg(s,'busy'); hook(s,'SessionStart',source='resume'); s['turn']='x'; hook(s,'UserPromptSubmit',prompt='start')
    for p in s['pages']:
        render(s,p); leaf(s,'page','init','--package','default',pdir(s,p),ok=True); r=leaf(s,'server','start',pdir(s,p)); s['pages'][p]['url']=r.get('url'); log(k,p,r.get('source_error'),r.get('error'))
    if s.get('wt'): leaf(s,'session','set','--worktree',s['wt'])
    save(s)
    if s.get('line'): busy(s,s['line'])
    if s.get('rest',True): idle(s)
    def bye(*a):
        try: os.unlink(f'{SESS}/{os.getpid()}.json')
        except OSError: pass
        log(k,'SIGTERM'); os._exit(0)
    signal.signal(signal.SIGTERM,bye)
    serve(k)
def serve(k):
    """Take each delivery as an agent would: say it's on it, think, revise the page."""
    while True:
        s=load(k)
        if not s['pages'] or s.get('mute'): time.sleep(3); continue
        r=subprocess.run([LEAF,'wait'],env=env(s),cwd=s['cwd'],capture_output=True,text=True)
        try: d=json.loads(r.stdout)
        except Exception: d={}
        if not d.get('batches'): time.sleep(3); continue
        s=load(k); log(k,'DELIVERY',json.dumps(d)[:1500])
        open(f'/srv/day/deliveries.jsonl','a').write(json.dumps(dict(at=time.time(),key=k,d=d))+'\n')
        was=s['status']; 
        if was!='busy': busy(s)
        if d.get('ack')=='required': leaf(s,'delivery','ack',d['id'])
        for b in d['batches']:
            p=os.path.basename(b.get('page',''))
            for e in b.get('events',b.get('updates',[])):
                try: answer(s,p,e)
                except Exception as x: log(k,'answer failed',repr(x),json.dumps(e)[:600])
        if was!='busy': idle(s,done=False)
def answer(s,p,e):
    g=s['pages'][p]; ref=(e.get('answer') or {}).get('ref'); time.sleep(4)
    w=e.get('widget') or (e.get('target') or {}).get('id')
    js=json.dumps(e)
    q=next((q for q in g.get('qs',[]) if q['id']==w),None)
    if q and ('choose' in js or 'select' in js or e.get('verb')):
        det=e.get('detail') or {}
        pick=next((c for i,c in enumerate(q['opts']) if f'{q["id"]}-{i}' in json.dumps(det)),None)
        if pick is None: log(s['key'],'pick cleared?',js[:300]); return
        time.sleep(5); q['settled']=True; q['title']=q.get('out',{}).get(pick) or f"{q['title'].rstrip('?')}: {pick}"; q['why']=q.get('then','Done as you picked.'); render(s,p); leaf(s,'server','start',pdir(s,p)); save(s)
        if ref: leaf(s,'task','status',pdir(s,p),e['id'],'done','--text',q.get('then','Done as you picked'))
        log(s['key'],'ANSWERED',q['title'],'->',pick); return
    text=e.get('text') or ''
    pr=f"You are the coding agent for '{s['name']}'. Background: {s['brief']} Page says: {' '.join(g['body'])} Open questions: {json.dumps(g.get('qs',[]))}. The user wrote: {text!r}. Reply to them in one or two plain sentences, answering honestly from the background only. No markdown, no preamble."
    r=subprocess.run(['claude','-p','--model','haiku','--no-session-persistence',pr],cwd='/tmp',env={k:v for k,v in os.environ.items() if not k.startswith(('CLAUDE','LEAF'))},capture_output=True,text=True).stdout.strip() or 'Noted.'
    if ref: leaf(s,'thread','reply',ref,'--done','--text',r)
    log(s['key'],'REPLIED',text,'=>',r)
def do(k,v,*a):
    s=load(k)
    if v=='busy': busy(s,*a)
    elif v=='idle': idle(s,True,*a)
    elif v=='stopturn': idle(s,False)
    elif v=='name': s['name']=a[0]; reg(s); save(s)
    elif v=='title': s['pages'][a[0]]['title']=a[1]; render(s,a[0]); leaf(s,'server','start',pdir(s,a[0])); save(s)
    elif v=='ask':
        g=s['pages'][a[0]]; g.setdefault('qs',[]).append(json.loads(a[1])); render(s,a[0]); leaf(s,'server','start',pdir(s,a[0])); save(s)
    elif v=='moot':
        g=s['pages'][a[0]]; g['qs']=[q for q in g.get('qs',[]) if q.get('settled')]; g.setdefault('done',[]).append(a[1]); render(s,a[0]); leaf(s,'server','start',pdir(s,a[0])); save(s)
    elif v=='body': s['pages'][a[0]]['body']=list(a[1:]); render(s,a[0]); leaf(s,'server','start',pdir(s,a[0])); save(s)
    elif v=='news': leaf(s,'thread','create',pdir(s,a[0]),'--title',a[1],'--text',a[2])
    elif v=='q': leaf(s,'thread','create',pdir(s,a[0]),'--title',a[1],'--text',a[2],'--question')
    elif v=='die': os.kill(s['pid'],9)
    elif v=='quit': idle(s); os.kill(s['pid'],15)
    elif v=='close': leaf(s,'page','close',pdir(s,a[0])); s['pages'].pop(a[0]); save(s)
    log(k,'do',v,*a)
if __name__=='__main__':
    c=sys.argv[1]
    start(sys.argv[2]) if c=='start' else do(sys.argv[2],*sys.argv[3:])
