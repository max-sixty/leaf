from probe import *
P=Pick([0]*50)
import random
def fn(h,t):
    n=0; R=random.Random(int(sys.argv[3]))
    reqs=[]
    t.page.on("request",lambda r: r.method=="POST" and reqs.append((round(time.monotonic()-T0,2),r.url.split("/")[-1][:40],(r.post_data or "")[:700])))
    while time.monotonic()-T0<85:
        n+=1
        g=[R.choice([0,60,200]) for _ in range(6)]
        t.mode=R.choice([0.05,0.05,0.15,"pass"]); 
        reqs.clear(); c=h.act_comment(t,P); h.pump(g[0]); w=c["text"]
        h.some_thread=lambda *_:{"id":None,"text":w,"at":c.get("at"),"fresh":True} if False else None
        del h.some_thread
        r=h.act_reply(t,P); h.pump(g[1]); h.undo(t); h.pump(g[2]); h.undo(t); h.pump(g[3])
        before=[d["text"] for d in h.drafts().values()]
        m=t.mode
        if True:
            try: h.leave(t,P,"reload")
            except Fault as f:
                x=str(f); a=[z["text"] for z in h.drafts().values()]; h.pump(2500); print("RES CAUGHT",m,g,w,r and r.get("text"),"BEFORE",before,"AT",a,"LATER",[z["text"] for z in h.drafts().values()],t.js("fz.said"),reqs,x[:60],flush=True)
                h.leave=type(h).leave.__get__(h)
        t.mode="pass"; h.pump(1200)
        d=[x["text"] for x in h.drafts().values()]
        rr=r and r.get("text"); ok=[any(w in x for x in d) for w in (w,rr or w)]
        print("RES",m,g,r and r["sign"],w,rr,ok,[] if all(ok) else (before,d,t.js("fz.said"),h.log[-7:],reqs),flush=True)
        t.quiet(); h.stack.clear()
T0=time.monotonic()
run(fn,*sys.argv[1:3])
