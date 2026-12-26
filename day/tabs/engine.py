"""engine.py, run through ./w lab after V, SEED, SECS are set: the person at six tabs, checked against the log as they go"""
import random,subprocess
R=random.Random(SEED); pre=f'e{SEED}-'; SRC=dict(plan='the-terms-plan',letter='sailing-spring-letter',sat='saturday-capsize',prices='sailing-prices-2027',boats='boat-repairs',com='for-the-committee')
HOME=f'/srv/day/lab-{V}'; PG={k:pre+k for k in SRC}; HALF={}; N={}; BAD=[]; SENT=[]; VALSET=None
VAL="const o={};document.querySelectorAll('#price-form input').forEach(e=>{if(e.type==='radio'){if(e.checked)o[e.name]=e.value}else o[e.name]=e.value});return o"
OPT="const o={};document.querySelectorAll('lf-options[id]').forEach(q=>{});return o"
for i,(k,s) in enumerate(SRC.items(),1):
    if len(f.order())<i: f.key('ctrl+t'); sleep(.6)
    f.key(f'alt+{i}'); sleep(.3); f.follow(); lab(V,s,pre+k); CUR['t']=k
AG=subprocess.Popen(['python3','/srv/day/bin/agent.py',V,pre,str(SECS),str(SEED)],stdout=open(f'/srv/day/mar/agent-{SEED}-{V}.txt','w'),stderr=subprocess.STDOUT)
def uev(k): return [e for e in log(PG[k]) if e.get('author')=='user' and e['kind'] not in('read','seen')]
def bad(kind,msg):
    BAD.append((kind,CUR['t'],msg)); print('!!',now(),kind,CUR['t'],str(msg)[:420])
    try: f.pic(f'/srv/day/pics/e{SEED}{V}-{len(BAD)}.png')
    except Exception: pass
def inlog(k,t,secs=4):
    t0=time.time()
    while time.time()-t0<secs:
        m=[e for e in uev(k) if t in json.dumps(e,ensure_ascii=False)]
        if m: break
        sleep(.15)
    sleep(.2); m=[e for e in uev(k) if t in json.dumps(e,ensure_ascii=False)]
    if len(m)!=1: bad('log',f'{t!r} in the log {len(m)} times')
    return m[0] if m else None
Q=dict(plan=['Booking opens on Monday','We have enough boats','Up to 12 teenagers','What we own'],sat=['Eleven two-person dinghies','the wind recorder on the clubhouse mast','The forecast at the noon briefing','knocked flat'],boats=['worth considering','Together they need','A fault that could bring the mast down'],com=['Five questions for the meeting','Nine members have asked','Last spring, two families'],prices=['Move a price and see','Sibling discount','Summer weeks'],letter=['Our oldest group, the Gannets','a towel and a full change of clothes','There will be soup','Tell us too about any asthma'])
W=['can we do the back room first','ask the harbour master about the key','the last quote was lower than this','who pays if it goes over','put the date in the title please','I would rather wait until March']
TABOF={'Booking opens on Monday':'Courses','We have enough boats':'Boats','What we own':'Boats','Up to 12 teenagers':'Staff'}
def expect(want,kind):
    a=foc(); 
    if (a[2] or '').rstrip()!=want.rstrip(): 
        sleep(1.0); b=foc()
        bad(kind,f'box held {a} then {b}, not {want!r}; boxes {boxes()}'); return False
    return True
def a_half():
    k=R.choice([x for x in SRC if x not in HALF] or [None]); 
    if not k: return
    go(k,R.uniform(.25,.9)); clear(); t=f'{N["n"]}h {R.choice(W)}'; c=R.randint(4,len(t)-2)
    if k=='letter' and R.random()<.6:
        q=R.choice(Q['letter']); r=words(q); f.move(r[0]+60,r[1]+6); sleep(.25); cs=sorted([x for x in ctl('^Edit')],key=lambda x:abs(x[3]-r[1]+10)); 
        up=[x for x in cs if x[3]<=r[1]+6]; f.click(up[0][2],up[0][3]); sleep(.35); f.key('ctrl+End'); b=foc()
        if b[1]!='Edit the draft': bad('edit',f'pressing Edit gave {b}'); return
        f.type(' '+t[:c]); HALF[k]=dict(have=b[2]+' '+t[:c],rest=t[c:],full=t,edit=1); return expect(b[2]+' '+t[:c],'typed')
    if R.random()<.7:
        q=R.choice(Q[k])
        if k=='plan': press('^'+TABOF[q],wait=.35)
        s=select(q)
        if s!=q: bad('select',f'{s!r} for {q!r}'); return
        f.key('c')
    else: q=None; f.key('g'); f.key('shift+c')
    sleep(.35); b=foc()
    if b[0]!='LEAF-TEXT' or b[2]: bad('open',f'c on {q!r} gave {b}'); f.key('ctrl+a'); f.key('BackSpace')
    f.type(t[:c]); HALF[k]=dict(have=t[:c],rest=t[c:],full=t,q=q); expect(t[:c],'typed')
def a_finish():
    if not HALF: return a_half()
    k=R.choice(list(HALF)); h=HALF[k]; go(k,R.uniform(.2,.8))
    if h.get('closed'):
        f.key('g'); f.key('i'); sleep(.6)
    if not expect(h['have'],'back'):
        HALF.pop(k); clear(); return
    f.type(h['rest']); expect(h['have']+h['rest'],'finish'); HALF.pop(k); f.key('ctrl+Return' if h.get('edit') else 'Return'); e=inlog(k,h['full'])
    if e and h.get('q') and (e.get('anchor')or{}).get('quote')!=h['q']: bad('place',f"{h['q']!r} became {e.get('anchor')}")
    if e and not h.get('q') and not h.get('edit') and (e.get('anchor') or e['kind']!='comment'): bad('place',f"page comment became {e}")
def a_pick():
    k=R.choice(['com','plan']); 
    if k in HALF and not HALF[k].get('closed'): return
    go(k,R.uniform(.2,.7)); clear(); n0=len(uev(k)); f.key('q'); sleep(.5); b=foc()
    if b[0] not in('LF-GROUP','LF-OPTIONS') or 'course plans' in b[1]: 
        return
    ds=[R.choice('12') for _ in range(R.choice([1,1,2]))]
    if len(ds)==2 and ds[0]==ds[1]: ds=ds[:1]
    for d in ds: f.key(d); sleep(R.uniform(.05,.4))
    sleep(1.2); m=[e for e in uev(k)[n0:] if e['kind']=='action']
    if len(m)!=len(ds): bad('pick',f'{ds} on {b[1]!r} gave {[(e.get("widget"),e.get("detail")) for e in m]}')
    if R.random()<.4:
        f.key('ctrl+z'); sleep(1); 
        if uev(k)[-1]['kind']!='undo': bad('undo',uev(k)[-1])
def a_reply():
    k=R.choice([x for x in SRC if x not in HALF and any(e['kind']=='comment' for e in uev(x))] or [None])
    if not k: return
    go(k,R.uniform(.2,.7)); clear(); f.key('t'); sleep(.6); b=foc(); f.key('c'); sleep(.35); b2=foc()
    if not (b2[1] or '').startswith('Reply'): bad('reply',f't gave {b}, c gave {b2}') if 'draft' not in str(b) else 0; clear(); return
    if b2[2]: bad('reply',f'box held {b2}'); return
    t=f'{N["n"]}r {R.choice(W)}'; f.type(t); expect(t,'reply typed'); f.key('Return'); e=inlog(k,t)
    if e and e['kind']!='reply': bad('place',f'reply became {e["kind"]}')
def a_price():
    global VALSET
    if 'prices' in HALF: return
    go('prices',.4); clear(); v0=f.js(VAL)
    if VALSET and v0!=VALSET: bad('prices',f'stood at {VALSET}, now {v0}')
    r=ctl('^Term fee')
    for _ in range(12):
        if r and 80<r[0][3]<700: break
        f.move(500,400); f.wheel(-5); sleep(.2); r=ctl('^Term fee')
    f.click(r[0][2]+R.randint(-90,90),r[0][3]+14); sleep(.2)
    if R.random()<.5: f.key(*['Right']*R.randint(1,3))
    if R.random()<.5: c=ctl('^(None|10%|20%)$') or ctl('^20%'); c=R.choice(c); f.click(c[2],c[3])
    sleep(.3); VALSET=f.js(VAL)
    if R.random()<.4:
        press('^Send'); sleep(1); m=[e for e in uev('prices') if e['kind']=='action'][-1]['detail'].get('values') or {}
        VALSET=f.js(VAL)
        if str(m.get('fee'))!=VALSET['fee'] or m.get('sibling')!=VALSET['sibling']: bad('prices',f'sent {m}, shows {VALSET}')
def a_search():
    k=R.choice(['plan','sat','boats','letter']); go(k,R.uniform(.2,.6))
    if k in HALF and not HALF[k].get('closed'): f.key('Escape'); sleep(.3); HALF[k]['closed']=1; 
    if k in HALF and HALF[k].get('edit'): f.key('Escape')
    clear(); w=R.choice(dict(plan=['Callum','Feva','Easter'],sat=['Mark 2','sheet','gust'],boats=['Heron','mast','rudder'],letter=['Ruth','boathouse','warm'])[k]); f.key('slash'); sleep(.35); f.type(w); sleep(.3)
    if foc()[2]!=w: bad('search',f'field holds {foc()}')
    f.key('Return'); sleep(.35); s=st()['sel']
    if s.lower()!=w.lower(): bad('search',f'Enter selected {s!r} for {w!r}') 
    for i in range(R.randint(0,3)): f.key('n'); sleep(.3)
    s=st(); f.key('Escape') if R.random()<.6 else f.click(1300,450); sleep(.4); b=st()
    if abs(b['y']-s['y'])>5: bad('search',f'leaving moved the page {s["y"]} to {b["y"]}')
def a_mode():
    k=R.choice(['plan','sat','boats','com']); go(k,R.uniform(.2,.6))
    if k in HALF and not HALF[k].get('closed'): f.key('Escape'); sleep(.3); HALF[k]['closed']=1
    clear(); m=R.choice(list(MODES)); begin(m); s=st()
    if not s['mode'] and k!='boats': bad('mode',f'{m} began nothing: {s}')
    if R.random()<.4: m2=R.choice(['s','w','l']); 
    f.key('Escape'); sleep(.3); s=st()
    if s['mode']: f.key('Escape'); sleep(.3); s=st(); bad('mode',f'Escape left {m} on; again: {s["mode"]!r}')
def a_edit():
    if 'letter' in HALF: return
    a_half_letter()
def a_drop():
    "Escape on a half-typed comment, for later"
    ks=[k for k in HALF if not HALF[k].get('closed') and not HALF[k].get('edit')]
    if not ks: return
    k=R.choice(ks); go(k,.3); 
    if expect(HALF[k]['have'],'back'): f.key('Escape'); sleep(.3); HALF[k]['closed']=1
ACTS=dict(half=(a_half,5),finish=(a_finish,5),pick=(a_pick,3),reply=(a_reply,3),price=(a_price,2),search=(a_search,2),mode=(a_mode,2),drop=(a_drop,1))
t0=time.time(); n=0; C={}
while time.time()-t0<SECS:
    a=R.choices(list(ACTS),[w for _,w in ACTS.values()])[0]; n+=1; N['n']=n; C[a]=C.get(a,0)+1
    try: ACTS[a][0]()
    except Exception as e: import traceback; print('ENGINE',now(),a,CUR['t'],type(e).__name__,str(e)[:200],traceback.format_exc().splitlines()[-3][:150])
while HALF: a_finish()
print('done',V,SEED,'acts',C,'faults',len(BAD)); AG.wait(); print(open(f'/srv/day/mar/agent-{SEED}-{V}.txt').read()[-300:])
