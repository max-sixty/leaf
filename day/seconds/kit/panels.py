"""Pictures of a phone's open panel on each side, at 390 and 320 px, light and dark, and what its field says: panels.py PAGE [STATE...].

STATE is waiting (nothing sent), long (the agent has a task with a long name in hand), question (a question stands), notice (Copy link pressed)."""
import json
import os
import subprocess
import sys
import uuid
from dataclasses import replace

import visit as v
from leaf_dev.arms import environment
from leaf_dev.serving import live_copies

FIELD = """() => { const out = []; const go = (r) => { for (const e of r.querySelectorAll('*')) {
  if (e.shadowRoot) go(e.shadowRoot);
  if (e.matches('.lf-compose-placeholder-words, .lf-compose-placeholder-enters, .lf-compose-placeholder, [class*=placeholder]')) { const b = e.getBoundingClientRect(); if (b.width) out.push([e.className, e.textContent.slice(0, 90), Math.round(b.left), Math.round(b.right), e.scrollWidth, e.clientWidth, Math.round(b.height)]); } } };
  go(document); return out }"""
page, states = sys.argv[1], sys.argv[2:] or ["waiting"]
arms = json.loads((v.HERE / "sides/arms.json").read_text())
source = v.Path(json.loads((v.HERE / "sides/leaf.json").read_text())[page]["page"])
out = v.HERE / "phone/pictures"
out.mkdir(parents=True, exist_ok=True)
for side in os.environ.get("SIDES", "main branch").split():
    for state, only in [(s, (w, c)) for s in states for w in (390, 320) for c in ("light", "dark")]:
        with live_copies([source], v.Path(arms[side]["payload"]), plain=False) as [copy], v.attended(copy), v.headless_shell() as engine:
            env = environment(XDG_STATE_HOME=str(copy.state), CLAUDE_CODE_SESSION_ID=str(uuid.uuid4()), CLAUDE_PID=str(os.getpid()))
            leaf = str(copy.arm / "bin/leaf")
            if state == "long":
                made = subprocess.run([leaf, "task", "create", str(copy.directory), "page", "--title", "Work the times out again", "--status", "running", "--text", "Working out the times again without the solo"], env=env, capture_output=True, text=True)
                print(state, made.stdout[-200:], made.stderr[-300:])
            if state == "question":
                made = subprocess.run([leaf, "thread", "create", str(copy.directory), "--question", "--title", "Which key is it in?", "--text", "Which key is it in?"], env=env, capture_output=True, text=True)
                print(state, made.stdout[-200:], made.stderr[-300:])
            for width in only[:1]:
                for scheme in only[1:]:
                    window = replace(v.WINDOWS["phone"], size=(width, 844 if width == 390 else 640))
                    with v.tab(engine, window, scheme, motion="no-preference", scale=2) as view:
                        view.context.grant_permissions(v.CLIPBOARD_PERMISSIONS)  # else Copy link shows the page's address, key and all
                        view.goto(copy.address, wait_until="load")
                        view.wait_for_timeout(1800)
                        icon = view.get_by_role("button", name=v.re.compile("^Threads"))
                        if state in ("waiting", "question"):  # the session that waits is seen a moment after the page
                            view.get_by_role("button", name=v.re.compile("Claude awaits")).first.wait_for(timeout=8000)
                        icon.first.click()
                        view.wait_for_timeout(900)
                        if state == "notice":
                            view.get_by_text("Menu", exact=True).first.click()
                            view.wait_for_timeout(500)
                            view.get_by_text("Copy link", exact=True).first.click()
                            view.wait_for_timeout(500)
                        print(side, state, width, scheme, view.evaluate(FIELD))
                        if "?t=" in view.evaluate("() => { let t = ''; const go = (r) => { t += r.textContent; for (const e of r.querySelectorAll('*')) if (e.shadowRoot) go(e.shadowRoot) }; go(document.body); return t }"):
                            raise SystemExit("the page's key is in the window")
                        view.screenshot(path=str(out / f"{state}-{width}-{scheme}-{side}.jpg"), type="jpeg", quality=70)
