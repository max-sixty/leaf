"""Stand-in Claude Code sessions: each has a process, a registry record, hooks and a watch."""
import json, os, pathlib, subprocess, threading, time, uuid, html, datetime as dt
LEAF='LEAF_CHECKOUT/bin/leaf'; HOME=pathlib.Path('HOME_DIR'); W=HOME/'work'
PAGES=HOME/'.local/state/leaf/pages'; REG=HOME/'.claude/sessions'; REG.mkdir(parents=True,exist_ok=True)
SIM=pathlib.Path('SIM')
DOMAIN=json.load(open('OWN_SESSION_RECORD'))['pidDomain']
T0=time.time()
LOG=open(SIM/'world.jsonl','a',buffering=1)
def log(**k): LOG.write(json.dumps(dict(at=dt.datetime.now().strftime('%H:%M:%S'),t=round(time.time(),1),**k))+'\n')
BASE={k:os.environ[k] for k in ('HTTPS_PROXY','NO_PROXY','SSL_CERT_FILE','NODE_EXTRA_CA_CERTS') if k in os.environ}
BASE.update(HOME=str(HOME),USER='ana',LANG='C.UTF-8',TERM='dumb',IS_SANDBOX='1',PATH='BUN/bin:/usr/local/bin:/opt/node22/bin:/usr/bin:/bin')
GATE=threading.Semaphore(4)
class S:
    def __init__(s,key,repo,name,branch=None):
        s.key,s.name=key,name; s.cwd=W/(repo+(f'.{branch}' if branch else '')) if repo else HOME
        s.sid=str(uuid.uuid5(uuid.NAMESPACE_DNS,'day-'+key)); s.proc=None; s.pages={}; s.on={}; s.alive=False; s.waitp=None; s.status='idle'; s.queue=[]
        s.reply="Done — I've updated the page."; s.lock=threading.RLock()
    def env(s): return {**BASE,'CLAUDE_CODE_SESSION_ID':s.sid,'CLAUDE_PID':str(s.proc.pid),'LEAF_DELIVERS':str(s.proc.pid),'CLAUDECODE':'1'}
    def leaf(s,*a,stdin=None,ok=True):
        with GATE: r=subprocess.run([LEAF,*map(str,a)],env=s.env(),cwd=s.cwd,input=stdin,capture_output=True,text=True,timeout=180)
        if r.returncode and ok: log(key=s.key,leaf=a,code=r.returncode,err=(r.stderr+r.stdout)[-600:])
        return r.stdout
    def hook(s,ev,**k): return s.leaf('hook','--harness','claude-code','--if-claimed',stdin=json.dumps(dict(hook_event_name=ev,session_id=s.sid,cwd=str(s.cwd),**k)))
    def rec(s,status=None,name=None):
        if status and status!=s.status: log(key=s.key,status=status)
        s.status=status or s.status; s.name=name or s.name; now=int(time.time()*1000)
        p=REG/f'{s.proc.pid}.json'; t=p.with_suffix('.tmp')
        t.write_text(json.dumps(dict(pid=s.proc.pid,sessionId=s.sid,cwd=str(s.cwd),startedAt=s.start,procStart=s.pst,version='2.1.358',peerProtocol=1,kind='interactive',entrypoint='cli',messagingSocketPath=s.sock,pidDomain=DOMAIN,name=s.name,nameSource='auto',updatedAt=now,status=s.status,statusUpdatedAt=now))); t.rename(p)
    def begin(s):
        s.proc=subprocess.Popen(['bash','-c','exec -a claude sleep infinity'],cwd=s.cwd,env=BASE); time.sleep(.2)
        s.pst=open(f'/proc/{s.proc.pid}/stat').read().split()[21]; s.start=int(time.time()*1000); s.alive=True; s.listen(); s.rec('busy'); threading.Thread(target=s.mind,args=(s.proc,),daemon=True).start(); return s
    def page(s,slug,title,body,packages=()):
        d=PAGES/slug; new=not (d/'index.html').exists()
        if new: s.leaf('page','init',*[x for p in packages for x in('--package',p)],d)
        s.pages[slug]=d; s.write(slug,title,body)
        s.leaf('server','start',d); return s
    def write(s,slug,title,body):
        (PAGES/slug/'index.html').write_text(f'<!doctype html>\n<html lang="en">\n<head><meta charset="utf-8"><title>{html.escape(title)}</title></head>\n<body><main>\n<h1 id="title">{html.escape(title)}</h1>\n{body}\n</main></body></html>\n'); s.cur=(title,body)
        log(key=s.key,wrote=slug,title=title)
    def stop(s):  # the turn ends and the session waits
        s.hook('Stop'); s.rec('idle')
        if s.pages and not s.waitp: threading.Thread(target=s.watch,daemon=True).start()
    def turn(s): s.rec('busy'); s.hook('UserPromptSubmit',prompt='go on')
    def watch(s):
        while s.alive:
            s.waitp=p=subprocess.Popen([LEAF,'wait'],env=s.env(),cwd=s.cwd,stdout=subprocess.PIPE,stderr=subprocess.PIPE,text=True)
            out,err=p.communicate()
            if not s.alive: return
            if p.returncode: log(key=s.key,wait=p.returncode,err=(out+err)[-300:]); time.sleep(5); continue
            try: d=json.loads(out)
            except Exception: log(key=s.key,badwait=out[:300]); continue
            s.rec('busy'); s.hook('UserPromptSubmit',prompt='Leaf input')
            for b in d['batches']:
                for e in b['events']:
                    log(key=s.key,got={k:e.get(k) for k in('kind','verb','widget','text','detail','excerpts')},page=b.get('page'))
                    try: s.handle(b,e)
                    except Exception as x: log(key=s.key,handler=repr(x))
            s.hook('Stop'); s.rec('idle')
        s.waitp=None
    def handle(s,b,e):
        ref=(e.get('answer') or {}).get('ref')
        text=s.on_input(s,e) if hasattr(s,'on_input') else s.reply
        if ref: s.leaf('thread','reply',ref,'--done','--text',text or s.reply)
    def mind(s,proc):  # someone else ended the process
        proc.wait()
        if s.alive and s.proc is proc:
            s.alive=False; log(key=s.key,ended_by='fleet or other'); s.waitp and s.waitp.kill(); (REG/f'{proc.pid}.json').unlink(missing_ok=True); s.state='gone'
    def listen(s):  # the socket other sessions message it through
        import socket
        s.sock=f'/tmp/ana-{s.proc.pid}.sock'; tok=uuid.uuid4().hex; (REG/f'{s.proc.pid}.{tok}.key').write_text(json.dumps({'peerToken':tok}))
        srv=socket.socket(socket.AF_UNIX); srv.bind(s.sock); srv.listen()
        def run():
            while True:
                c,_=srv.accept(); data=b''
                while x:=c.recv(65536): data+=x
                for line in data.decode().splitlines():
                    m=json.loads(line)
                    if m.get('type')=='user':
                        t=m['message']['content']; log(key=s.key,told=t[:600])
                        threading.Thread(target=s.told,args=(t,),daemon=True).start()
        threading.Thread(target=run,daemon=True).start()
    def told(s,t):
        s.turn()
        if 'page close' in t:
            for slug,d in list(s.pages.items()):
                if str(d) in t or slug in t: log(key=s.key,closed=slug); s.leaf('page','close',d); s.pages.pop(slug)
        elif not s.pages:
            time.sleep(8); s.page(s.key,{'x-sql':'Counting visits per day in SQL','x-scratch':'Scratch notes'}.get(s.key,s.name),f'<p>{s.about}</p>',('reading',))
        s.stop()
    def die(s):  # the process goes without a word
        s.alive=False; log(key=s.key,died=True); s.proc.kill(); s.proc.wait()
        if s.waitp: s.waitp.kill()
        (REG/f'{s.proc.pid}.json').unlink(missing_ok=True)
    def end(s): log(key=s.key,ended=True); s.leaf('session','end',s.sid); s.die()
def q(id,head,why,opts,settled=None,other=True):
    o='\n'.join(f'<lf-option id="{id}-{i}" label="{html.escape(t)}"{" selected" if settled==i else ""}><strong{" class=lf-recommended" if r else ""}>{html.escape(t)}</strong><p>{html.escape(c)}</p></lf-option>' for i,(t,c,r) in enumerate(opts))
    return f'<lf-group id="{id}-q"><h2>{html.escape(head)}</h2>\n<p>{html.escape(why)}</p>\n<lf-options id="{id}"{" settled" if settled is not None else ""}>\n{o}\n</lf-options></lf-group>'
