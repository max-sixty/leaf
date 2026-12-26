"""Ask a built zoxide who wins each case in `truth.md`: python check.py PATH_TO_ZOXIDE"""

import os, subprocess, sys, tempfile, time, pathlib
z = sys.argv[1]
H=3600; D=24*H
def run(rows, words, cwd=None, extra=()):
    with tempfile.TemporaryDirectory() as t:
        t=pathlib.Path(t); now=int(time.time()); out=[]
        for p,rank,age in rows:
            (t/p).mkdir(parents=True, exist_ok=True); out.append(f"{now-age:010d}\t{rank:010.2f}\t{t/p}\n")
        d=t/"zdata"; d.mkdir(); (d/"db.txt").write_text("".join(out))
        env={**os.environ,"_ZO_DATA_DIR":str(d)}
        a=[z,"query",*(["--exclude",str(t/cwd)] if cwd else []),*extra,"--",*words]
        r=subprocess.run(a,env=env,capture_output=True,text=True)
        return (r.stdout+r.stderr).replace(str(t)+"/","").strip()
rows=[("work/acme/api",30,3*D),("oss/api-client",9,20*60),("work/api/docs",80,10*60),("archive/api-old",100,14*D),("work/api-gateway",20,5*H)]
print("z api:",run(rows,["api"])); print(run(rows,["api"],extra=("--list","--score")))
print("from gateway:",run(rows,["api"],cwd="work/api-gateway"))
print("tie both orders:",{run([(a,4,60),(b,4,60)],["api"]) for a,b in (("x/api","y/api"),("y/api","x/api"))})
many=[(f"d{i:02}/api",4,60) for i in range(40)]
print("40 tied:",run(many,["api"]),run(many[::-1],["api"]), run(sorted(many,key=lambda r:hash(r[0])),["api"]))
for w,p in ((["work","api"],"work/acme/api"),(["API"],"work/acme/api"),(["api","work"],"work/acme/api")): print(w, run([(p,1,60)],w))
