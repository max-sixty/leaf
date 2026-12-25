"""every comment, reply and own answer on the person's list: once in the page's log, and in the right Claude's transcript"""
import json,glob,sys
H='/srv/day/home'; own={'the-terms-plan':'term','for-the-committee':'term','sailing-spring-letter':'letters','sailing-prices-2027':'letters','saturday-capsize':'boats','boat-repairs':'boats'}
tr={k:''.join(open(p).read() for p in glob.glob(f'{H}/.claude/projects/-srv-day-home-{k}/*.jsonl')) for k in('term','letters','boats')}
logs={p:[json.loads(l) for l in open(f'{H}/.local/state/leaf/pages/{p}/events.jsonl')] for p in own}
n=ok=0; seen=set()
for l in open('/srv/day/mar/list-day.jsonl'):
    d=json.loads(l)
    if d['kind'] not in('comment','reply','edit','half','half-edit'): continue
    t=d['text']; n+=1
    if d['kind'].startswith('half'): t=t.strip()[:12]
    j=json.dumps(t,ensure_ascii=False)[1:-1]; own_l=[e for e in logs[d['page']] if e.get('author')=='user' and j in json.dumps(e,ensure_ascii=False)]
    esc=json.dumps(j)[1:-1]; T=tr[own[d['page']]]; got=j in T or esc in T; wrong=[k for k in tr if k!=own[d['page']] and (j in tr[k])]
    if len(own_l)==1 and got and not wrong: ok+=1
    else: print(d['at'],d['page'],d['kind'],repr(t),'in log',len(own_l),'Claude has it',got,'elsewhere',wrong)
print(n,'on the list,',ok,'as meant')
