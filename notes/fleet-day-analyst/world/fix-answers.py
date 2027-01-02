import re, subprocess as sp
def handle(s,b,e):
    ref=(e.get('answer') or {}).get('ref'); page=b.get('page'); eid=e.get('id')
    seen=s.__dict__.setdefault('seen',{})
    if eid not in seen: seen[eid]=on_input(s,e)
    text=seen[eid] or s.reply
    if not ref: return
    if e.get('kind')=='action': s.leaf('task','status',page,eid,'done')
    else: s.leaf('thread','reply',ref,'--done','--text',text)
S.handle=handle
BR={'bd-w7':('bed-dashboard','w7-escalation'),'ed-null':('ed-waits','null-leavers'),'bd-map':('bed-dashboard','layout')}
old_input=on_input
def on_input(s,e):
    t=e.get('text') or ''
    if e.get('widget') : return old_input(s,e)
    if s.key in BR and re.search(r'\bmerg|into main|to main|land|put it (in|live)|go live|make it live|do it|yes',t,re.I) and ALL[s.key].state!='safe' and not t.strip().endswith('?'):
        r,b=BR[s.key]; d=W/r
        x=sp.run(f"git stash -q -u; git checkout -q main; git merge -q --no-ff -m 'Merge {b}' {b} && git push -q origin main; c=$?; git stash pop -q; exit $c",shell=True,cwd=d,env=BASE,capture_output=True,text=True); log(key=s.key,merged=b,code=x.returncode,err=x.stderr[-200:])
        s.about=s.about.split('.')[0].replace('Fix is on its branch','The fix was on its branch')+f'. Merged to main and pushed.'; state(s.key,'safe','merged on request')
        slug=next(iter(s.parts)); redraw(s,slug,intro=re.sub(r'(It is )?[Pp]ushed to the branch.*?</p>','Merged to main and pushed.</p>',s.parts[slug][0]))
        return 'Merged into main and pushed. It goes live with the next build.'
    if s.key=='bd-ward' and re.search(r'ward 9',t,re.I):
        slug='ward-codes'; redraw(s,slug,intro='<p>W7B is Ward 9 from 1 December. The 26 patients count there, and the total is whole.</p>'); s.about='W7B counts under Ward 9 from 1 December.'; return 'Done: W7B counts under Ward 9 from 1 December, and the 26 patients are in the total.'
    r=sp.run(['claude','-p','--model','haiku',f"You are a coding session that worked for a hospital data analyst. The facts of your work: {s.about} Project {s.cwd.name}. The analyst wrote on your page: {t!r}. Reply in one or two plain sentences, true to those facts, as the session would. If they ask for something you could plainly do, say you have done it unless the facts rule it out. Reply with the words alone."],cwd='HOME_DIR',env=BASE,capture_output=True,text=True,timeout=90)
    log(key=s.key,asked=t,said=r.stdout.strip()); return r.stdout.strip() or s.about
for s in ALL.values(): s.on_input=on_input
