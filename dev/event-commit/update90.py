"""What a session holding a protocol-90 page meets when its Leaf updates to 91.

A made-up page, in a scratch state home, is served by a 90 Leaf (a checkout of
d0798a9768 with its browser built, named by LEAF90) under a stand-in Claude Code session
with a browser tab open and a comment being typed. Then the session's next prompt hook
runs this tree's Leaf. Prints Leaf's own words. Run from this tree's root with
`synthetic-moved` (a log with a `reanchor` event), `synthetic-files` (without) or
`synthetic-first` (one version, which 90 put live with no event, and a comment on it)."""

import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
import time
from pathlib import Path

from playwright.sync_api import sync_playwright

BRANCH = Path.cwd()
OLD = Path(os.environ["LEAF90"])
which = sys.argv[1]
work = Path(tempfile.mkdtemp(prefix="leaf-update-"))
page = work / "page"
SESSION = "trial-update-90"
env = {
    k: v
    for k, v in os.environ.items()
    if not k.startswith(
        ("CLAUDE", "CODEX", "LEAF", "ANTHROPIC", "ANTIGRAVITY", "AGY", "PI_")
    )
}
env |= {
    "XDG_STATE_HOME": str(work / "state"),
    "XDG_CONFIG_HOME": str(work / "config"),
    "CLAUDE_CONFIG_DIR": str(work / "claude"),
    "CLAUDE_CODE_SESSION_ID": SESSION,
    "CLAUDE_PID": str(os.getpid()),
    "CLAUDECODE": "1",
}
TYPED = "Kept or lost? A trial comment."


def leaf(root, *words, stdin=None):
    done = subprocess.run(
        [str(BRANCH / ".venv/bin/python"), "-P", "-m", "leaf", *map(str, words)],
        cwd=work,
        env={**env, "PYTHONPATH": str(root / "src")},
        input=stdin,
        capture_output=True,
        text=True,
        timeout=120,
    )
    return done


def clean(text):
    return re.sub(
        r"\s+",
        " ",
        text.replace("/private" + str(work), "WORK")
        .replace(str(work), "WORK")
        .replace(str(BRANCH), "LEAF91")
        .replace(str(OLD), "LEAF90"),
    )


def hook(root, event, **fields):
    payload = {
        "hook_event_name": event,
        "session_id": SESSION,
        "cwd": str(work),
        "transcript_path": str(work / "none.jsonl"),
        "prompt_id": f"p{time.time_ns()}",
        **fields,
    }
    done = leaf(
        root,
        "hook",
        "--harness",
        "claude-code",
        "--if-claimed",
        stdin=json.dumps(payload),
    )
    return f"exit {done.returncode} | {clean(done.stdout)[:1800]} | {clean(done.stderr)[:600]}"


def events():
    return [
        json.loads(line)
        for line in (page / "events.jsonl").read_text().splitlines()
        if line.strip()
    ]


def drafts():
    return sum(TYPED in p.read_text() for p in page.glob("drafts*.json"))


HTML = """<!doctype html><html lang="en"><head><title>Trial</title><meta name="description" content="A trial page"></head>
<body><main class="layout-column"><h1>Trial</h1><p id="a">WORDS stand here.</p>
<lf-group id="ask"><h3>Which?</h3><lf-options id="pick"><lf-option id="one"><strong>One</strong></lf-option><lf-option id="two"><strong>Two</strong></lf-option></lf-options></lf-group></main></body></html>"""
if which:
    print(
        "init:",
        leaf(
            OLD, "page", "init", page, "--package", "reading", "--package", "ui"
        ).returncode,
    )
    (page / "index.html").write_text(HTML.replace("WORDS", "Alpha"))
    if which != "synthetic-first":
        print("stamp:", leaf(OLD, "page", "stamp", page, "--text", "First").returncode)
    if which != "synthetic-files":
        print(
            "comment:",
            leaf(
                OLD,
                "thread",
                "create",
                page,
                "--quote",
                "Alpha",
                "--title",
                "Why",
                "--text",
                "Why this?",
            ).returncode,
        )
    if which == "synthetic-first":
        # Saved after the last read, so no Leaf has taken it live.
        (page / "index.html").write_text(HTML.replace("WORDS", "Beta"))
    else:
        (page / "index.html").write_text(HTML.replace("WORDS", "Beta"))
        print("stamp:", leaf(OLD, "page", "stamp", page, "--text", "Second").returncode)
kinds = [e["kind"] for e in events()]
assert kinds.count("version") == (0 if which == "synthetic-first" else 2), kinds
print("page:", which, "| events", len(kinds), "| reanchor", kinds.count("reanchor"))
hook(OLD, "UserPromptSubmit", prompt="hello")
started = leaf(OLD, "server", "start", page)
print("90 server start:", started.returncode, clean(started.stderr)[-200:])
hook(OLD, "UserPromptSubmit", prompt="hello again")
url = json.loads(started.stdout)["url"]
stopped_words = """() => {
  const found = new Set();
  const walk = (root) => { for (const e of root.querySelectorAll('*')) {
    if (e.shadowRoot) walk(e.shadowRoot);
    for (const n of e.childNodes) if (n.nodeType === 3 && /connection|reconnect|offline|stopped|not sent|sending|server|try again|undelivered|waiting/i.test(n.data)
        && e.checkVisibility?.() && !e.closest('main, script, style')) found.add(n.data.trim().slice(0, 220));
  } };
  walk(document); return [...found];
}"""
with sync_playwright() as play:
    from leaf_dev.browser import shell_executable

    browser = play.chromium.launch(executable_path=shell_executable())
    context = browser.new_context(viewport={"width": 1280, "height": 900})
    tab = context.new_page()
    tab.goto(url)
    tab.wait_for_function(
        "document.documentElement.hasAttribute('data-lf-interactive')", timeout=30000
    )
    tab.wait_for_timeout(2000)
    before = len(events())
    tab.keyboard.press("c")
    tab.wait_for_timeout(1200)
    tab.keyboard.type(TYPED)
    tab.wait_for_timeout(2500)
    print(
        "typed; drafts file on disk holds it:",
        bool(drafts()),
        "| in the tab's storage:",
        tab.evaluate("(t) => JSON.stringify({...localStorage}).includes(t)", TYPED),
    )

    print("PROMPT HOOK at 91:", hook(BRANCH, "UserPromptSubmit", prompt="carry on"))
    tab.wait_for_timeout(6000)
    print("record after:", json.loads((page / "layer.json").read_text())["format"])
    print("the tab, 6 s on, says:", tab.evaluate(stopped_words))
    tab.keyboard.press("Meta+Enter")
    tab.wait_for_timeout(5000)
    print(
        "after sending; the log gained",
        len(events()) - before,
        "| the tab says:",
        tab.evaluate(stopped_words),
    )
    print(
        "the words are still in the tab:",
        tab.evaluate(
            "(t) => { const seen = (r) => [...r.querySelectorAll('*')].some((e) => (e.shadowRoot && seen(e.shadowRoot)) || (e.childNodes.length && [...e.childNodes].some((n) => n.nodeType === 3 && n.data.includes(t)))); return seen(document); }",
            TYPED,
        ),
        "| in its storage:",
        tab.evaluate("(t) => JSON.stringify({...localStorage}).includes(t)", TYPED),
        "| in the drafts file:",
        bool(drafts()),
    )
    logged = [e for e in events() if e.get("text") == TYPED]
    print(
        "the comment is on the log:",
        bool(logged),
        "| `leaf page events` at 91 prints it:",
        TYPED in leaf(BRANCH, "page", "events", page).stdout,
    )
    print(
        "NEXT PROMPT HOOK at 91:",
        hook(BRANCH, "UserPromptSubmit", prompt="and again")[:700],
    )
    print("STOP HOOK at 91:", hook(BRANCH, "Stop")[:500])
    for words in (
        ("page", "state", page),
        ("page", "events", page),
        ("page", "export", page, "--draft", "--runtime", "--out", work / "new.html"),
        ("server", "start", page),
        ("thread", "create", page, "--title", "T", "--text", "x"),
        ("page", "check", page),
        ("page", "release", page),
    ):
        done = leaf(BRANCH, *words)
        shown = (
            clean(done.stderr or done.stdout)
            if done.returncode
            else f"{len(done.stdout.splitlines())} lines"
        )
        print(
            "  91",
            " ".join(map(str, words[:2])),
            "| exit",
            done.returncode,
            "|",
            shown[:420],
        )
    for words in (
        ("page", "export", page, "--draft", "--runtime", "--out", work / "old.html"),
        ("page", "state", page),
    ):
        done = leaf(OLD, *words)
        print(
            "  90",
            " ".join(words[:2]),
            "| exit",
            done.returncode,
            "|",
            clean(done.stderr)[:300] if done.returncode else "read",
        )
    tab.wait_for_timeout(4000)
    print("the tab after `leaf page release`:", tab.evaluate(stopped_words))
    browser.close()
for root in (BRANCH, OLD):
    leaf(root, "server", "stop", page)
shutil.rmtree(work, ignore_errors=True)
