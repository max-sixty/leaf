import standin, sys as _sys, json as _j, types
def _loads(x,*a,**k):
    d=_j.loads(x,*a,**k)
    if isinstance(d,dict) and d.get('ack')=='required' and 'batches' in d:
        s=_sys._getframe(1).f_locals['s']; s.leaf('delivery','ack',d['id'])
    return d
standin.json=types.SimpleNamespace(loads=_loads,dumps=_j.dumps,load=_j.load)
_told=S.told
def told(s,t):
    if t.startswith('leaf wake:'): return
    _told(s,t)
S.told=told
_on2=on_input
def on_input(s,e):
    det=e.get('detail') or {}; words=' '.join(det.get('words') or []) if isinstance(det.get('words'),list) else str(det.get('words') or '')
    txt=(e.get('text') or '')+' '+words
    if s.key=='bd-ward' and re.search(r'ward 9',txt,re.I): return _on2(s,{'text':txt})
    if words and re.search(r'hold on|keep .*open|later|not sure|don.t know|wait',words,re.I):
        for slug,(intro,asks) in s.parts.items():
            for i,a in enumerate(asks):
                if a[0]==e.get('widget'):
                    n=a[0]+'b'; asks[i]=(n,*a[1:]); s.settled.pop(a[0],None)
        log(key=s.key,putoff=words); s.urg=CAST[s.key][6] if s.key in CAST else 1; state(s.key,'asks','put off'); redraw(s,next(iter(s.parts))); return 'I have kept the question open.'
    return _on2(s,e)
for s in ALL.values(): s.on_input=on_input
