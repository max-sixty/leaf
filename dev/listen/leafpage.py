"""Keep pages of two Leafs on the Linux side of the Windows machine (`check.py`).

leafpage.py setup BUILD=COMMIT…     fetch each commit of Leaf, and Bun. `BUILD=COMMIT+TRIAL`
                                    also swaps in one of `TRIALS`
leafpage.py new BUILD NAME          make a page, serve it, and print where it is
leafpage.py leaf ARGUMENTS          run a build's `leaf`; ARGUMENTS is base64 of a JSON
                                    list, since Windows would mangle a line break
"""

import base64
import json
import os
import re
import subprocess
import sys
from pathlib import Path

HOME = Path(os.environ.get("LISTEN_HOME", "/root/listen"))
BUN = "https://registry.npmjs.org/@oven/bun-linux-x64/-/bun-linux-x64-1.5.0.tgz"
# Forms the space between a row's parts could take, each in place of the build's own.
TRIED = re.compile(r"[^}]*\.lf-fp-label \+ \.lf-fp-value::before \{[^}]*\}")
TRIALS = {
    "inline": """
.lf-row-lead + .lf-fp-label::before,
.lf-row-lead + .lf-row-main > .lf-fp-label::before,
.lf-row-main:has(+ .lf-row-end)::after,
.lf-fp-label:has(+ .lf-fp-value)::after {
  content: "\\a0";
  font-size: 0;
  line-height: 0;
}
""",
    "option": """
.lf-row-lead + .lf-fp-label::before,
.lf-row-lead + .lf-row-main > .lf-fp-label::before,
:not([role="option"]) > .lf-row-main:has(+ .lf-row-end)::after,
.lf-fp-label:has(+ .lf-fp-value)::after {
  content: "\\a0";
  font-size: 0;
  line-height: 0;
}
""",
}
PAGE = """<!doctype html>
<html lang="en">
<head><meta charset="utf-8"><title>Village supper</title></head>
<body>
<h1 id="top">Village supper</h1>
<p id="hall">The hall is booked for the third.</p>
<p id="food">The caterer wants a number by Friday.</p>
<p id="band">The band plays at nine.</p>
<lf-group id="where"><h2 id="where-h">Which hall?</h2>
<p id="tables">It holds eighty people at tables.</p>
<lf-options id="halls"><lf-option id="corn">Corn Hall</lf-option><lf-option id="barn">The barn</lf-option><lf-option id="school">The school</lf-option></lf-options></lf-group>
<lf-group id="rooms"><h2 id="rooms-h">Which rooms?</h2>
<lf-table id="rows" answers="Keep, Drop"><table><thead><tr><th>Room</th><th>Piano</th></tr></thead><tbody><tr id="r1"><td>Main</td><td>Has one<small style="display: block">not known whether tuned</small></td></tr><tr id="r2"><td>Side</td><td>None</td></tr></tbody></table></lf-table></lf-group>
<lf-group id="music"><h2 id="music-h">The piano</h2>
<p id="piano">The piano is out of tune.</p></lf-group>
<h2 id="letter-h">The letter</h2>
<lf-draft id="letter"><pre>Dear all, please come.</pre></lf-draft>
<p id="end">The doors open at seven.</p>
</body>
</html>
"""


def environment(build: str) -> dict[str, str]:
    return {
        "HOME": str(HOME),
        "PATH": f"{HOME}/bun:/usr/local/bin:/usr/bin:/bin",
        "XDG_STATE_HOME": f"{HOME}/state-{build}",
        "LANG": "C.UTF-8",
        # The agent whose messages the page shows.
        "CLAUDECODE": "1",
        "CLAUDE_CODE_SESSION_ID": f"listen-{build}",
    }


def leaf(build: str, *arguments: str) -> dict:
    done = subprocess.run(
        [HOME / build / "bin/leaf", *arguments],
        env=environment(build),
        capture_output=True,
        text=True,
        cwd=HOME,
        check=False,
    )
    if done.returncode:
        raise SystemExit(f"leaf {arguments[:2]} failed: {done.stdout}{done.stderr}")
    return json.loads(done.stdout or "{}")


def setup(*builds: str) -> None:
    HOME.mkdir(parents=True, exist_ok=True)
    (HOME / "bun").mkdir(exist_ok=True)
    fetch = (
        f"curl -fsSL {BUN} | tar xz --strip-components 2 -C {HOME}/bun package/bin/bun"
    )
    subprocess.run(["bash", "-o", "pipefail", "-c", fetch], check=True)
    for each in builds:
        build, commit = each.split("=")
        commit, _, trial = commit.partition("+")
        (HOME / build).mkdir(exist_ok=True)
        fetch = f"curl -fsSL https://codeload.github.com/max-sixty/leaf/tar.gz/{commit}"
        unpack = f"tar xz --strip-components 1 -C {HOME / build}"
        subprocess.run(
            ["bash", "-o", "pipefail", "-c", f"{fetch} | {unpack}"], check=True
        )
        if trial:
            sheet = HOME / build / "browser/styles/components/controls.css"
            css, swapped = TRIED.subn(
                lambda _, form=TRIALS[trial]: form,
                sheet.read_text(encoding="utf-8"),
            )
            if swapped != 1:
                raise SystemExit(f"{build} has no such rule")
            sheet.write_text(css, encoding="utf-8")
        print(build, commit, trial)


def new(build: str, name: str) -> None:
    page = HOME / f"pages-{build}" / name
    leaf(build, "page", "init", str(page), "--package", "table")
    (page / "index.html").write_text(PAGE, encoding="utf-8")
    served = leaf(build, "server", "start", str(page), "--lifetime", "persistent")
    if served.get("source_error"):
        raise SystemExit(f"the page is broken: {served['source_error']}")
    print(json.dumps({"url": served["url"], "page": str(page)}))


command, *rest = sys.argv[1:]
if command == "setup":
    setup(*rest)
elif command == "new":
    new(*rest)
else:
    print(json.dumps(leaf(*json.loads(base64.b64decode(rest[0])))))
