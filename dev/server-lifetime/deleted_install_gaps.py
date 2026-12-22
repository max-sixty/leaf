"""E14: what still fails once an install is deleted, and whether a start from another copy
ends it: a page never opened, a first save that adds a JavaScript module, and a version
that selects other packages than the current one."""

import json
import shutil
import time

from lab import Lab, get

lab = Lab("gaps")


def ask(url, path):
    base, _, token = url.partition("/?t=")
    status, _, body = get(f"{base}{path}?t={token}", timeout=60)
    return status, "" if status == 200 else body[:150].decode(errors="replace")


try:
    old, new = lab.copy("old"), lab.copy("new")
    opened, unopened, repacked = (
        lab.page(old, name) for name in ("opened", "unopened", "repacked")
    )
    stamped = lab.leaf(old, "page", "stamp", repacked, "--text", "one")
    print(
        "stamp", stamped.returncode, stamped.stdout[:200] if stamped.returncode else ""
    )
    again = lab.leaf(
        old, "page", "init", repacked, "--package", "reading", "--package", "diff"
    )
    print("init with another package", again.returncode)
    index = repacked / "index.html"
    index.write_text(index.read_text().replace("</main>", "<p>Two.</p></main>"))
    stamped = lab.leaf(old, "page", "stamp", repacked, "--text", "two")
    print(
        "stamp", stamped.returncode, stamped.stdout[:200] if stamped.returncode else ""
    )
    urls = {
        page.name: lab.serve(old, page, "--lifetime", "persistent")["url"]
        for page in (opened, unopened, repacked)
    }
    for name in ("opened", "repacked"):
        for path in ("/", "/api/state"):
            print("before", name, path, ask(urls[name], path))
    shutil.rmtree(old)

    def stage(label):
        print(label, "never opened      ", ask(urls["unopened"], "/"))
        print(label, "current version   ", ask(urls["repacked"], "/"))
        print(label, "older, other pkgs ", ask(urls["repacked"], "/versions/v1.html"))
        base, _, token = urls["opened"].partition("/?t=")
        status, _, body = get(f"{base}/api/state?t={token}", timeout=60)
        said = json.loads(body)
        print(
            label,
            "save with a module",
            status,
            str(said.get("source_error", said.get("error")))[:150],
        )

    (opened / "page").mkdir(exist_ok=True)
    (opened / "page/a.js").write_text("export const a = 1;\n")
    index = opened / "index.html"
    index.write_text(
        index.read_text().replace(
            "</main>", "</main><script type='module' src='/page/a.js'></script>"
        )
    )
    time.sleep(1)
    stage("deleted")
    for page in (opened, unopened, repacked):
        done = lab.leaf(new, "server", "start", page, "--lifetime", "persistent")
        same = (
            json.loads(done.stdout)["url"] == urls[page.name]
            if done.returncode == 0
            else done.stdout[:200]
        )
        print("start from the new copy", page.name, done.returncode, "same url:", same)
    stage("restarted")
finally:
    lab.close()
