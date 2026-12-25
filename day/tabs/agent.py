"""agent.py <new|old> <prefix> <seconds> <seed>: stands in for the three Claudes on the lab's six pages: saves versions and replies in threads"""
import sys,os,json,random,time,subprocess,re,glob
v,pre,secs,seed=sys.argv[1:5]; H=f'/srv/day/lab-{v}'; L=glob.glob(H+'/.claude/plugins/cache/leaf/leaf/*/')[0]; R=random.Random('a'+seed)
env={'HOME':H,'LANG':'C.UTF-8','TERM':'xterm','PATH':H+'/bun/node_modules/.bin:/root/.local/bin:/opt/node22/bin:/usr/local/bin:/usr/bin:/bin'}
t0=time.time(); n=0; C=dict(land=0,reply=0,fail=0)
while time.time()-t0<float(secs):
    time.sleep(R.uniform(.8,3.5)); n+=1; k=R.choice(['plan','letter','sat','prices','boats','com']); Q=f'{H}/.local/state/leaf/pages/{pre}{k}'
    ev=[json.loads(l) for l in open(Q+'/events.jsonl')]; th=[e['id'] for e in ev if e['kind']=='comment' and e['author']=='user']
    if th and R.random()<.5:
        r=subprocess.run([L+'bin/leaf','thread','reply',Q,R.choice(th[-3:]),'--text',f'Agent note {n}. I have looked at this and changed the page to match.'],env=env,capture_output=True,text=True,cwd='/tmp'); C['reply' if r.returncode==0 else 'fail']+=1
        if r.returncode: print(r.stderr[-200:],r.stdout[-200:])
    else:
        p=Q+'/index.html'; s=open(p).read(); ps=[m for m in re.finditer(r'<p(?: [^>]*)?>[^<]{30,}</p>',s)]
        if not ps: continue
        m=R.choice(ps); x=m.group(0); x=re.sub(r' \(rev \d+[^)]*\)','',x).replace('</p>',f" (rev {n}{', with a few more words so that the line wraps on to another one' if R.random()<.4 else ''})</p>"); open(p,'w').write(s[:m.start()]+x+s[m.end():]); C['land']+=1
print(C)
