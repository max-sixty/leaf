"""What someone who starts on a Leaf page before its author has finished loses.

    uv run --frozen python dev/real-job/early.py RUN_DIRECTORY [LEAF]

On a copy, it opens the page's first version, answers and types in what it finds there,
opens each fold and scrolls, all with the pointer and the keyboard, then saves each
later version up to the one that stood when the first turn ended, and says which fields,
folds and place changed.
"""

import json
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

from playwright.sync_api import TimeoutError as PlaywrightTimeout
from playwright.sync_api import sync_playwright
from score import at, lines, page_log

from leaf_dev.browser import shell_executable

READ = """() => { const main = document.querySelector("main") || document.body, out = {};
  [...main.querySelectorAll("input,textarea,select")].forEach((e) => { if (e.type === "submit" || e.type === "button") return;
    const key = (e.id || e.name || "?") + (["radio","checkbox"].includes(e.type) ? "=" + e.value : "");
    out[key] = ["radio","checkbox"].includes(e.type) ? e.checked : e.value });
  [...main.querySelectorAll("details")].forEach((d, i) => { out["fold " + (d.id || i)] = d.open });
  return out }"""
# The element at the top of the window, by its words, and where it stands.
PLACE = """() => { const main = document.querySelector("main") || document.body;
  const e = [...main.querySelectorAll("h2,h3,p,li,td")].find(e => e.checkVisibility() && e.getBoundingClientRect().top >= 60);
  return e && [e.innerText.slice(0, 60), Math.round(e.getBoundingClientRect().top)] }"""


def number(version: Path) -> int:
    return int(version.name[1:].split("-")[0])


def act(page) -> None:
    """Pick, tick and type as a person would: each radio group's last choice, one box,
    and a word in each field that shows."""
    main = page.locator("main")
    for fold in main.locator("details:not([open]) > summary").all():
        if fold.is_visible():
            fold.click()
    for fold in main.locator("button[aria-expanded=false]").all():
        if fold.is_visible():
            fold.click()
    names = {
        r.get_attribute("name") for r in main.locator("input[type=radio]:visible").all()
    }
    for name in names:
        main.locator(f'input[type=radio][name="{name}"]:visible').last.click()
    if main.locator("input[type=checkbox]:visible").count():
        main.locator("input[type=checkbox]:visible").first.click()
    for field in main.locator(
        "textarea:visible, input[type=text]:visible, input:not([type]):visible"
    ).all():
        field.fill("typed early")
    for field in main.locator("input[type=number]:visible").all():
        field.press("ArrowUp")


def main(run_dir: Path, leaf: str) -> dict:
    side = next(
        run_dir / label for label in "AB" if (run_dir / label / "pages").exists()
    )
    # The page the person opened, not a copy its author tried.
    ids = {e["id"] for e in page_log(run_dir, side.name)}
    source = next(
        p.parent for p in (side / "pages").glob("*/events.jsonl")
        if ids & {e["id"] for e in lines(p)}
    )  # fmt: skip
    states = lines(side / "desk/states.jsonl")
    began = next(at(s["at"]) for s in states if s["state"] == "busy")
    ended = next(
        at(s["at"]) for s in states if s["state"] == "idle" and at(s["at"]) > began
    )
    root = Path(tempfile.mkdtemp(prefix="early-"))
    page_dir = root / "page"

    def run(*args):
        return subprocess.run([leaf, *args], capture_output=True, text=True).stdout

    events = lines(source / "events.jsonl")
    went_live = {
        e["revision"]: at(e["ts"]) for e in events if e["kind"] == "activation"
    }
    early = sorted(
        (
            f for f in source.glob("revisions/r*.html")
            if went_live.get(number(f), f.stat().st_mtime) <= ended
        ),
        key=number,
    )  # fmt: skip
    found = {"versions": [f.name.split("-")[0] for f in early], "saves": []}
    run("page", "init", "--package", "playground", str(page_dir))
    if (files := early[0].with_suffix("") / "page").exists():
        shutil.copytree(files, page_dir / "page", dirs_exist_ok=True)
    (page_dir / "index.html").write_text(early[0].read_text())
    url = json.loads(
        run("server", "start", "--lifetime", "persistent", str(page_dir)).splitlines()[
            0
        ]
    )["url"]
    try:
        with sync_playwright() as p:
            browser = p.chromium.launch(executable_path=shell_executable())
            page = browser.new_page(viewport={"width": 1280, "height": 800})
            page.goto(url)
            page.wait_for_selector("body[data-lf-presented]")
            page.wait_for_timeout(1200)
            untouched = page.evaluate(READ)
            act(page)
            page.wait_for_timeout(500)
            found["did"] = {
                k: v for k, v in page.evaluate(READ).items() if untouched.get(k) != v
            }
            # Out of the last field, since Leaf holds a newer version while the user types.
            page.locator("h1").first.click()
            page.mouse.wheel(0, 700)
            page.wait_for_timeout(800)
            for version in early[1:]:
                before, place = page.evaluate(READ), page.evaluate(PLACE)
                saved = version.read_text()
                if (files := version.with_suffix("") / "page").exists():
                    shutil.copytree(files, page_dir / "page", dirs_exist_ok=True)
                (page_dir / "index.html").write_text(
                    saved.replace(
                        "</main>", f"<i id='at-{version.name[:3]}'></i></main>"
                    )
                )
                try:
                    page.wait_for_selector(
                        f"#at-{version.name[:3]}", state="attached", timeout=8000
                    )
                except PlaywrightTimeout:
                    found["held"] = found.get("held", []) + [version.name[:3]]
                    page.get_by_text("Open latest").first.click()
                    page.wait_for_selector(f"#at-{version.name[:3]}", state="attached")
                page.wait_for_timeout(1500)
                after = page.evaluate(READ)
                found["saves"].append({
                    "to": version.name.split("-")[0],
                    "changed": {k: [v, after.get(k, "gone")] for k, v in before.items() if after.get(k, "gone") != v},
                    "reading": [place, page.evaluate(PLACE)],
                })  # fmt: skip
            # Words whose field a save took away, wherever Leaf put them.
            page.wait_for_timeout(500)
            found["typed words left on the page"] = (
                page.evaluate("""() => { const all = []; const walk = (root) => {
              for (const e of root.querySelectorAll("*")) { if (e.shadowRoot) walk(e.shadowRoot);
                if (typeof e.value === "string" && e.value.includes("typed early")) all.push((e.closest("main") ? "page " : "Leaf ") + (e.id || e.name || e.localName)) } };
              walk(document); return all }""")
            )
            browser.close()
    finally:
        run("server", "stop", str(page_dir))
        shutil.rmtree(root, ignore_errors=True)
    return found


if __name__ == "__main__":
    launcher = sys.argv[2] if len(sys.argv) > 2 else "bin/leaf"
    print(
        json.dumps(
            main(Path(sys.argv[1]).resolve(), str(Path(launcher).resolve())),
            indent=1,
            ensure_ascii=False,
        )
    )
