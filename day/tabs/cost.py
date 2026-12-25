import json,glob,collections
P={'in':5,'out':25,'cr':.5,'cw5':6.25,'cw1':10}
tot=0
for h in glob.glob('/srv/day/home*'):
    seen={}
    for p in glob.glob(h+'/.claude/projects/**/*.jsonl',recursive=True):
        for l in open(p):
            try: d=json.loads(l)
            except: continue
            m=d.get('message') or {}
            u=m.get('usage') if isinstance(m,dict) else None
            if u and m.get('id'): seen[m['id']]=(u,m.get('model'))
    c=0
    for u,mod in seen.values():
        k=.2 if 'haiku' in (mod or '') else 1
        cc=u.get('cache_creation') or {}
        c+=k*(u['input_tokens']*P['in']+u['output_tokens']*P['out']+u.get('cache_read_input_tokens',0)*P['cr']+cc.get('ephemeral_5m_input_tokens',0)*P['cw5']+cc.get('ephemeral_1h_input_tokens',0)*P['cw1'])/1e6
    print(h,len(seen),round(c,2)); tot+=c
print('total $',round(tot,2),'(opus at 5/25 a million)')
