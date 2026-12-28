#!/usr/bin/env python3
"""A stand-in for Claude Code, to try the rig without a model: as the agent it writes the records the rig reads; as the person it runs a fixed list of commands."""
import json, os, pathlib, subprocess, sys, time
a = sys.argv
H = pathlib.Path.home()
if "-p" in a:
    day2 = "--resume" in a
    run = lambda c, i=None: print(json.dumps({"cmd": c, "out": subprocess.run(c, shell=True, capture_output=True, text=True, input=i).stdout[-900:]}), flush=True)
    if not day2:
        for c in ("./say 'suggest three; ok?'", "./wait 60", "./browser snapshot", "./browser screenshot --filename=pictures/a.png", "./say 'pick two'", "./wait edit first", "./say 'changed my mind'", "./wait 8", "./leave"): run(c)
    else:
        for c in ("./browser screenshot --filename=pictures/b.png", "./browser eval '() => document.body.innerText'", "./screen", "git -C ~/projects/* status --short"): run(c)
        run("./note", "Done\nx\nNot done\ny\nWaiting for me\nz\n")
        for c in ("./browser reload", "./open", "./say 'where were we'", "./wait 30", "./look"): run(c)
    print(json.dumps({"type": "result", "result": "ok", "total_cost_usd": 0})); sys.exit()
sid = a[a.index("--session-id") + 1]
(H / ".claude/sessions").mkdir(parents=True, exist_ok=True)
rec = H / f".claude/sessions/{os.getpid()}.json"
log = H / f".claude/projects/x/{sid}.jsonl"; log.parent.mkdir(parents=True, exist_ok=True)
def st(s): rec.write_text(json.dumps({"pid": os.getpid(), "sessionId": sid, "status": s, "statusUpdatedAt": int(time.time()*1000)}))
def say(t):
    print(t, flush=True)
    with log.open("a") as f: f.write(json.dumps({"type": "assistant", "message": {"content": [{"type": "text", "text": t}]}}) + "\n")
leaf = next(iter((H / ".claude/plugins/cache/leaf/leaf").glob("*/bin/leaf")), None) if (H / ".claude/plugins").exists() else None
print(sorted(os.environ)); st("idle"); n = 0
for line in sys.stdin:
    n += 1; st("busy"); time.sleep(1)
    if "suggest" in line:
        say("Here are three.")
        if leaf:
            page = H / "page"; page.mkdir(exist_ok=True)
            env = {**os.environ, "CLAUDE_CODE_SESSION_ID": sid, "CLAUDE_PID": str(os.getpid())}
            r = subprocess.run([str(leaf), "page", "init", str(page)], env=env, capture_output=True, text=True); print(r.stdout, r.stderr)
            if not (page / "index.html").exists(): (page / "index.html").write_text("<!doctype html><html lang=\"en\"><head><title>Three</title></head><body><main><h1>Three improvements</h1><p>One, two and three are waiting for you.</p></main></body></html>")
            r = subprocess.run([str(leaf), "server", "start", str(page)], env=env, capture_output=True, text=True); print(r.stdout, r.stderr, flush=True)
            try: subprocess.run(["xdg-open", json.loads(r.stdout)["url"]])
            except Exception as e: say(f"no page: {e}")
    elif "pick" in line:
        say("Building."); time.sleep(2)
        f = next(p for p in pathlib.Path(".").glob("src/*.js")); f.write_text(f.read_text() + "// x\n")
        time.sleep(6)
    elif "changed" in line:
        say("Noted, going on."); time.sleep(60)
    else: say("We were at two.")
    st("idle")
