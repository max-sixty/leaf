"""Whether a finished Leaf page still does what putting it on Leaf is for.

    uv run --frozen python dev/real-job/holds.py PAGE_DIRECTORY [LEAF]

On a copy with an empty log, of the last revision that asks for an answer, it answers each form on the page and reads the page's
words after sending, after a reload and after taking the answer back. Then it types a
note it doesn't send, saves the page and looks for the note. LEAF is the launcher to serve it with.
"""

import json
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

from playwright.sync_api import sync_playwright

from leaf_dev.browser import shell_executable

SENT = "data-lf-playground-chosen"
WORDS = """() => { const kept = document.querySelector("main") || document.body;
  return kept.innerText.split("\\n").map(x => x.trim()).filter(Boolean) }"""
FIELDS = """(form) => [...form.elements].filter(e => e.name && e.type !== "submit")
  .map(e => [e.name, e.type, e.type === "radio" || e.type === "checkbox" ? e.checked : e.value])"""


def differs(old: list[str], new: list[str]) -> dict:
    return {
        "gone": [x[:160] for x in old if x not in new][:8],
        "new": [x[:160] for x in new if x not in old][:8],
    }


def main(source: Path, leaf: str) -> dict:
    root = Path(tempfile.mkdtemp(prefix="holds-"))
    page_dir = root / "page"

    def run(*args):
        return subprocess.run([leaf, *args], capture_output=True, text=True).stdout

    run("page", "init", "--package", "playground", str(page_dir))
    asking, files = source / "index.html", source / "page"
    for kept in sorted(
        source.glob("revisions/r*.html"), key=lambda f: int(f.name[1:].split("-")[0])
    ):
        if "<lf-playground" in kept.read_text():
            asking, files = kept, kept.with_suffix("") / "page"
    shutil.copy(asking, page_dir / "index.html")
    if files.exists():
        shutil.copytree(files, page_dir / "page", dirs_exist_ok=True)
    served = run("server", "start", "--lifetime", "persistent", str(page_dir))
    url = json.loads(served.splitlines()[0])["url"]
    found = {"revision": asking.name, "errors": [], "forms": []}
    try:
        with sync_playwright() as p:
            browser = p.chromium.launch(executable_path=shell_executable())
            page = browser.new_page(viewport={"width": 1280, "height": 800})
            page.on("pageerror", lambda e: found["errors"].append(str(e)[:200]))

            def ready():
                page.wait_for_selector("body[data-lf-presented]")
                page.wait_for_timeout(1200)

            page.goto(url)
            ready()
            ids = page.evaluate(
                """() => [...document.querySelectorAll("lf-playground")]
                .filter(w => w.querySelector("button:not([type]),button[type=submit],input[type=submit]"))
                .map(w => w.id)"""
            )
            for name in ids:
                holder = page.locator(f'[id="{name}"]')
                # Change each kind of field by script, as a user's event would.
                changed = holder.evaluate("""(w) => { const did = [];
                  const say = e => { for (const t of ["input","change"]) e.dispatchEvent(new Event(t, {bubbles:true})) };
                  const seen = new Set();
                  for (const form of w.querySelectorAll("form")) for (const e of form.elements) {
                    if (!e.name || e.disabled) continue;
                    if (e.type === "radio") { if (seen.has(e.name) || e.checked) continue;
                      seen.add(e.name); e.checked = true; say(e); did.push(e.name + "=" + e.value) }
                    else if (e.tagName === "TEXTAREA" || e.type === "text") { e.value = "holds test"; say(e); did.push(e.name) }
                  } return did }""")
                page.wait_for_timeout(500)
                before = page.evaluate(WORDS)
                button = holder.locator(
                    "button:not([type=reset]):not([type=button]),input[type=submit]"
                ).first
                button.click()
                try:
                    page.wait_for_function(
                        f'document.getElementById({json.dumps(name)}).hasAttribute("{SENT}")',
                        timeout=8000,
                    )
                except Exception:
                    found["forms"].append(
                        {"id": name, "sent": False, "changed": changed}
                    )
                    continue
                page.wait_for_timeout(800)
                sent = page.evaluate(WORDS)
                fields = holder.locator("form").first.evaluate(FIELDS)
                page.reload()
                ready()
                again = page.evaluate(WORDS)
                kept = holder.locator("form").first.evaluate(FIELDS)
                button = holder.locator(
                    "button:not([type=reset]):not([type=button]),input[type=submit]"
                ).first
                button.click()
                page.wait_for_timeout(1500)
                back = page.evaluate(WORDS)
                found["forms"].append(
                    {
                        "id": name,
                        "sent": True,
                        "changed": changed,
                        "says after sending": differs(before, sent),
                        "after a reload": differs(sent, again),
                        "fields kept": fields == kept,
                        "taken back": not holder.evaluate(
                            f'(w) => w.hasAttribute("{SENT}")'
                        ),
                        "after undo, beside before": differs(before, back),
                    }
                )
            html = (page_dir / "index.html").read_text()
            notes = page.locator("main textarea:visible, main input[type=text]:visible")
            if notes.count():
                notes.first.fill("typed and not sent")
                page.wait_for_timeout(300)
                (page_dir / "index.html").write_text(
                    html.replace("</main>", "<p>One more line.</p></main>")
                )
                page.get_by_text("One more line.").wait_for(timeout=15000)
                page.wait_for_timeout(1000)
                found["note kept through a save"] = (
                    notes.first.input_value() == "typed and not sent"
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
