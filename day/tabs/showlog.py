import json,sys
for l in open(f'/srv/day/home/.local/state/leaf/pages/{sys.argv[1]}/events.jsonl'):
    e=json.loads(l)
    if e['ts'][11:19]<sys.argv[2] or e['kind'] in('seen','read'): continue
    print(e['ts'][11:23],e['author'],e['kind'],e.get('widget',''),(e.get('text') or str(e.get('detail') or ''))[:110].replace('\n',' '),e.get('events',''),e.get('through',''),e['id'])
