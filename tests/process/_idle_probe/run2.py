"""usage: run.py TREE SECONDS LABEL [refused] -- start each long-lived process, let it settle, count wakes+CPU."""
import psutil, json, os, re, signal, subprocess, sys, time, secrets, urllib.request
from pathlib import Path
tree=Path(sys.argv[1]); secs=float(sys.argv[2]); label=sys.argv[3]; refused="refused" in sys.argv[4:]; keep="keep" in sys.argv[4:]
only=[a[5:] for a in sys.argv[4:] if a.startswith("only=")]
S=Path(__file__).parent.parent
PY=sys.executable
base=dict(os.environ, PYTHONPATH=f"{tree}/src:{tree}/dev")
if refused: base["PYTHONPATH"]=f"{S}/bench/refuse:"+base["PYTHONPATH"]; base["LEAF_BENCH_REFUSE"]="1"
run=secrets.token_hex(3)
state=Path(os.environ["XDG_STATE_HOME"])/"leaf"
cc=Path(os.environ["CLAUDE_CONFIG_DIR"])/"sessions"; cc.mkdir(parents=True,exist_ok=True)
procs={}; cleanup=[]
def leaf(*a, env, input=None, check=True):
    r=subprocess.run([PY,"-P","-m","leaf",*map(str,a)],env=env,input=input,capture_output=True,text=True)
    if check and r.returncode: print(a,r.returncode,r.stdout[-2000:],r.stderr[-2000:]); raise SystemExit('failed '+repr(a)+r.stdout[-900:]+r.stderr[-900:])
    return r.stdout
def session(name):
    sid=f"{run}-{name}"
    owner=subprocess.Popen(["sleep","infinity"]); cleanup.append(owner)
    env=dict(base,CLAUDE_CODE_SESSION_ID=sid,CLAUDE_PID=str(owner.pid),CLAUDE_CODE_ENTRYPOINT="cli")
    def status(s):
        (cc/f"{owner.pid}.json").write_text(json.dumps({"pid":owner.pid,"sessionId":sid,"cwd":"/tmp","status":s,"statusUpdatedAt":int(time.time()*1000),"name":name}))
    status("busy")
    return sid,env,owner,status
def hook(env,sid,event,**kw):
    p={"session_id":sid,"hook_event_name":event,"cwd":"/tmp","leaf_module":True,"transcript_path":str(S/f"t-{sid}.jsonl"),**kw}
    return leaf("hook","--harness","claude-code",env=env,input=json.dumps(p))
def page(name,env,*flags):
    d=state/"pages"/f"bench-{run}-{name}"
    leaf("page","init",d,env=env)
    html=(tree/"examples/ideas-to-implement.html").read_text()
    (d/"index.html").write_text(html)
    if os.environ.get("BIG"):
        subprocess.run([PY,"-P",str(S/"bench/big.py"),str(d)],env=env,check=True)
    out=json.loads(leaf("server","start",*flags,d,env=env))
    pid=None
    return d,out["url"]
def _find(*words):
    for p in psutil.process_iter(["cmdline"]):
        c=p.info["cmdline"] or []
        if all(any(w in x for x in c) for w in words) and "python" in c[0].lower(): return p.pid
def server_pid(d): return _find(str(d),"_serve")
def bg(name,args,env,payload=None):
    f=open(S/f"out-{label}-{name}.txt","w")
    p=subprocess.Popen(args,env=env,stdin=subprocess.PIPE,stdout=f,stderr=f,text=True,start_new_session=True)
    if payload is not None: p.stdin.write(json.dumps(payload)); 
    p.stdin.close(); cleanup.append(p); return p
def worker(pid): return _find("--worker",f"b{run}")
def sample(pid):
    p=psutil.Process(pid); t=p.cpu_times(); return (t.user+t.system)*1000,p.num_ctx_switches().voluntary
want=lambda n: not only or n in only
try:
    keepopen=[]
    if want("live"):
        sid,env,o,st=session("live"); hook(env,sid,"UserPromptSubmit",prompt="hi",prompt_id="p1")
        d,u=page("live",env); procs["server, session live"]=server_pid(d)
    for tab in ("idle","tab"):
        if not want(tab): continue
        sid,env,o,st=session(tab); hook(env,sid,"UserPromptSubmit",prompt="hi",prompt_id="p1")
        d,u=page(tab,env); hook(env,sid,"Stop"); st("idle")
        procs[f"server, session idle{', visible tab' if tab=='tab' else ''}"]=server_pid(d)
        if tab=="tab":
            b,_,q=u.partition("?"); 
            keepopen.append(subprocess.Popen(["curl","-sN","--noproxy","*",b+"api/news?pages&"+q],stdout=open(S/f"news-{label}.txt","w"))); cleanup.append(keepopen[-1])
        else:
            pl=lambda e:{"session_id":sid,"hook_event_name":e,"cwd":"/tmp","leaf_module":True,"transcript_path":str(S/f"t-{sid}.jsonl")}
            procs["follower (--pages), idle"]=bg("follower",[PY,"-P","-m","leaf","hook","--harness","claude-code","--pages"],env,pl("SessionStart")).pid
            procs["watch (--watch), idle"]=bg("watch",[PY,"-P","-m","leaf","hook","--harness","claude-code","--watch"],env,pl("Stop")).pid
    if want("gone"):
        sid,env,o,st=session("gone")
        nos={k:v for k,v in base.items() if not k.startswith("CLAUDE_CODE_S") and k!="CLAUDE_PID"}
        d,u=page("gone",nos,"--lifetime","persistent"); leaf("page","claim",d,env=env); leaf("hook","--harness","claude-code",env=env,input=json.dumps({"session_id":sid,"hook_event_name":"Stop","cwd":"/tmp","leaf_module":True})); procs["server, persistent, session gone"]=server_pid(d)
        os.kill(o.pid,9)
    if want("preview"):
        env=dict(base); 
        p=bg("preview",[PY,"-m","leaf_dev.commands.preview","ideas-to-implement","--slot",f"b{run}","--runtime",str(tree)],env); time.sleep(12)
        procs["leaf-dev preview, idle"]=worker(p.pid)
    time.sleep(25)
    a={n:sample(p) for n,p in procs.items()}; t=time.time()
    if keep: print(json.dumps(procs)); 
    time.sleep(secs)
    el=(time.time()-t)/60
    rows=[]
    for n,p in procs.items():
        try: c,w=sample(p)
        except OSError: rows.append((n,"EXITED",0)); continue
        rows.append((n,round((w-a[n][1])/el,1),round((c-a[n][0])/el,1)))
    other=state/"pages"/"other-busy"; other.mkdir(exist_ok=True)
    def phase(name,write):
        a={n:sample(p) for n,p in procs.items()}; t=time.time(); n=0
        while time.time()-t<20: write(n); n+=1; time.sleep(.1)
        el=time.time()-t
        for n,p in procs.items():
            c,w=sample(p); print("%-52s %-34s wakes/s %6.1f  cpu %% of a core %6.2f"%(name,n,(w-a[n][1])/el,(c-a[n][0])/el/10))
    if not refused:
        phase("10/s appends to another page's observations", lambda i: open(other/"observations.jsonl","a").write("x\n"))
        phase("10/s replacements of a file under sessions/", lambda i: ((state/"sessions/other.tmp").write_text(str(i)), os.replace(state/"sessions/other.tmp",state/"sessions/other.runtime")))
    for r in rows: print("%-40s wakes/min %8s  cpu ms/min %8s"%r)
    (S/f"result-{label}.json").write_text(json.dumps(rows))
    if keep: time.sleep(100000)
finally:
    for d in (state/"pages").glob(f"bench-{run}-*"):
        subprocess.run([PY,"-P","-m","leaf","server","stop",str(d)],env=base,capture_output=True)
    for p in cleanup:
        try: p.terminate()
        except OSError: pass
