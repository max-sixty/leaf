"""Fill an isolated state home: N sessions files, claims, pages, 50 registry records."""
import json, os, secrets, sys, subprocess
from pathlib import Path
home=Path(os.environ["XDG_STATE_HOME"])
import leaf.base.state as st
from leaf.base.state import now_iso, session_file, page_key
from leaf.base.sessions import SESSION, SESSION_SUFFIX
from leaf.base.claims import CLAIM, claim_path, session_claims
from leaf.base.page_listings import PAGE_LISTING, page_listing_path
from leaf.base import sessions as S
h=st.state_home(); (h/"pages").mkdir(exist_ok=True); st.sessions_home().mkdir(exist_ok=True); 
(h/"claims").mkdir(exist_ok=True)
n=0
pages=[]
for i in range(800):
    p=h/"pages"/f"old-{i}"; p.mkdir(exist_ok=True); (p/"events.jsonl").write_text(""); (p/"index.html").write_text("x"); pages.append(p)
ext=home/"elsewhere"; ext.mkdir(exist_ok=True)
for i in range(700):
    p=ext/f"p-{i}"; p.mkdir(exist_ok=True); (p/"events.jsonl").write_text(""); pages.append(p)
import inspect
for i,p in enumerate(pages):
    sid=f"old-session-{i}"
    f=SESSION.file(session_file(sid,SESSION_SUFFIX))
    rec={"id":sid,"generation":secrets.token_hex(8),"owner":{"pid":999999},"began":now_iso(),"turn":"t","turn_opened":now_iso(),"turn_closed":now_iso(),"ended":now_iso()}
    try: SESSION.write(session_file(sid,SESSION_SUFFIX),rec)
    except Exception as e: print("session",e); print(SESSION); raise
    claim={"page":str(p),"ts":now_iso(),"id":sid,"generation":rec["generation"],"acquisition":secrets.token_hex(16),"harness":"claude-code","agent":"Claude","cwd":"/tmp"}
    CLAIM.write(claim_path(p),claim)
    d=session_claims(sid); d.mkdir(exist_ok=True)
    l=d/CLAIM.file(claim_path(p)).name
    if not l.is_symlink(): l.symlink_to(Path("..")/l.name)
have=len(list(st.sessions_home().iterdir()))
for i in range(5400-have):
    session_file(f"s-{i}","wait").write_text("111")
print(len(list(st.sessions_home().iterdir())), len(list((h/"claims").glob("*.json"))), len(list((h/"pages").iterdir())))
cc=Path(os.environ["CLAUDE_CONFIG_DIR"])/"sessions"; cc.mkdir(parents=True,exist_ok=True)
for i in range(50):
    (cc/f"{900000+i}.json").write_text(json.dumps({"pid":os.getpid(),"sessionId":f"peer-{i}","cwd":"/tmp","status":"idle","statusUpdatedAt":1,"name":f"peer {i}"}))
