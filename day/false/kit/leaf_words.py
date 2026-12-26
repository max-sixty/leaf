"""What Leaf itself draws on a page a session is waiting on: at rest, with its panel open, after an answer, after a comment, and after a reload.
leaf_words.py PAGES OUT [PAGE...]. Beside the words it keeps what the log then holds, so each can be checked."""
import importlib.util
import json
import sys
import time
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path

HERE = Path(__file__).parent
sys.path.insert(0, str(HERE))
from desk import CHROME, Desk  # noqa: E402

from leaf_dev import ROOT  # noqa: E402

DRAWN = """(chrome) => { const out = [], seen = new Set();
  const vis = (e) => e.checkVisibility({opacityProperty: true, visibilityProperty: true});
  const walk = (n, inside) => {
    if (n.nodeType === 3) { const p = n.parentElement ?? n.getRootNode().host; if (inside && n.data.trim() && p && vis(p)) { const r = document.createRange(); r.selectNodeContents(n); const b = r.getBoundingClientRect(); if (b.width > 1) out.push(n.data.trim().replace(/\\s+/g, ' ')); } return; }
    if (n.nodeType !== 1 || /^(SCRIPT|STYLE)$/.test(n.tagName)) return;
    const now = inside || n.matches(chrome) || n.matches('.lf-ui');
    if (now && vis(n)) { const l = n.getAttribute('aria-label') || n.title; if (l && n.getBoundingClientRect().width > 1) out.push('{' + l.replace(/\\s+/g, ' ') + '}'); if (n.matches('textarea,input') && n.value) out.push('=' + n.value); }
    for (const c of (n.shadowRoot ?? n).childNodes) walk(c, now);
    if (n.shadowRoot) for (const c of n.childNodes) walk(c, now);
  };
  walk(document.body, false); return [document.title, ...out]; }"""


def one(job):
    source, out, name = job
    spec = importlib.util.spec_from_file_location("visit", ROOT / "day/seconds/kit/visit.py")
    visit = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(visit)
    shots = out / "pictures"
    shots.mkdir(parents=True, exist_ok=True)
    kept = {}
    with Desk(source / name, False, name.rsplit("-", 1)[0], chrome=True) as desk, visit.attended(desk.copy):
        view = desk.view
        log = lambda: [json.loads(l) for l in (desk.copy.directory / "events.jsonl").read_text().splitlines()]

        def keep(step, picture=True):
            kept[step] = {"words": view.evaluate(DRAWN, CHROME), "log": [{k: e.get(k) for k in ("kind", "author", "text", "value", "widget", "verb") if e.get(k) is not None} for e in log()[-4:]], "events": len(log())}
            if picture:
                view.screenshot(path=str(shots / f"{name}-{step.replace(' ', '-')}.jpg"), type="jpeg", quality=60)

        keep("before a session waits", picture=False)
        for _ in range(60):  # the stand-in session takes a moment to start waiting
            if "Away" not in " ".join(w for w in view.evaluate(DRAWN, CHROME) if "Threads" in w):
                break
            view.wait_for_timeout(500)
        keep("at rest")
        pick = view.query_selector("main [role=checkbox]:not([aria-disabled=true]), main [role=radio]:not([aria-disabled=true]), main lf-options button, main lf-form button[type=submit]")
        if pick:
            pick.scroll_into_view_if_needed()
            pick.click()
            view.wait_for_timeout(150)
            keep("just after an answer")
            view.wait_for_timeout(4000)
            keep("after an answer")
        icon = view.query_selector("lf-leaf-icon")
        if icon:
            icon.click()
            view.wait_for_timeout(900)
            keep("panel open")
        view.keyboard.press("Escape")
        view.keyboard.press("Escape")
        view.wait_for_timeout(200)
        view.keyboard.press("c")
        view.wait_for_timeout(500)
        view.keyboard.type("Can you say where this comes from?")
        view.wait_for_timeout(300)
        keep("comment typed")
        had = len(log())
        view.keyboard.press("Enter")
        view.wait_for_timeout(200)
        if len(log()) == had:  # on a phone Enter starts a line
            for button in view.query_selector_all("button[aria-label=Send]"):
                if button.is_visible():
                    button.click()
                    break
            view.wait_for_timeout(200)
        keep("just after a comment")
        view.wait_for_timeout(4500)
        keep("after a comment")
        view.reload(wait_until="load")
        view.wait_for_timeout(2500)
        keep("after a reload")
    (out / f"{name}.json").write_text(json.dumps(kept, indent=1, ensure_ascii=False))
    print(name, {k: v["events"] for k, v in kept.items()}, flush=True)


if __name__ == "__main__":
    source, out = map(Path, sys.argv[1:3])
    out.mkdir(parents=True, exist_ok=True)
    (ROOT / ".tmp/seconds").mkdir(parents=True, exist_ok=True)
    names = sys.argv[3:] or sorted(p.name for p in source.iterdir())
    with ProcessPoolExecutor(3) as pool:
        for job in [pool.submit(one, (source, out, n)) for n in names]:
            try:
                job.result()
            except Exception as error:
                print("FAILED", type(error).__name__, str(error)[:300], flush=True)
