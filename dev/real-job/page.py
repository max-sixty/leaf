"""What two pages made for one request are worth to a person: `run.py`'s `page` jobs.

    uv run --frozen python dev/real-job/page.py all RUN_DIRECTORY...
    uv run --frozen python dev/real-job/page.py open|readers|told|person|claims|keep RUN_DIRECTORY...
    uv run --frozen python dev/real-job/page.py row RUN_DIRECTORY...
    uv run --frozen python dev/real-job/page.py copy RUN_DIRECTORY A
    uv run --frozen python dev/real-job/page.py spent

`run.py` stops both sides at their first handoff and keeps what each left. `open` opens a
copy of each page once, and keeps its words, its first window and its whole length as a
picture. `readers` has four fresh sessions say which page they would rather have been sent,
half with the sides swapped; `told` has four more, who are given the words of the
folder's files too. `person` has one do the job on both, A's first. `claims` runs
`claims.py list` and `mark`. `row` prints the report's row, `keep` copies the evidence to
`pages/<job>/`, and `all` does all of it. `copy` serves one copy until you stop it, for
looking at a page yourself. `spent` adds up every session here at list prices.

Each reader, and the person, has copies of their own, so nobody's presses show to another. A
Leaf page is served by the Leaf that made it, with its session standing as it did at the
handoff: alive and idle. A plain page opens as a file. `README.md` says what to write by hand
in a run's `hand.json`.
"""

import contextlib
import fcntl
import json
import os
import re
import shutil
import signal
import subprocess
import sys
import tempfile
import time
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

from data import first_turn, person, sides, steps
from handoff import drawn
from keep import clean
from review import began, spoken, terminal
from run import HERE, SCRATCH, jobs
from score import at, leaf_calls, lines, model_calls, spent, words
from side import KEPT, REAL_HOME
from tools import WORDS
from window import HELP, SIZES

from leaf_dev import ROOT
from leaf_dev.arms import JUDGE_MODELS, price_usage
from leaf_dev.browser import shell_executable
from leaf_dev.sandbox import claude_environment, claude_home

READERS = 4
PAGES = "home/.local/state/leaf/pages"
LOCAL = re.compile(r"https?://(?:127\.0\.0\.1|localhost):(\d+)[^\s)\"'<>*`\]]*")


def job_of(run: Path) -> tuple[str, dict]:
    name = run.name.split("-")[0]
    return name, jobs()[name]


def handed_over(run: Path, label: str) -> str:
    """What the agent wrote last before it stopped."""
    ended = first_turn(run, label)
    said = [
        e["text"]
        for e in spoken(run, label)
        if e["from"] == "agent" and at(e["at"]) <= ended + 2
    ]
    return said[-1] if said else ""


def all_said(run: Path, label: str) -> str:
    return "\n".join(e["text"] for e in spoken(run, label) if e["from"] == "agent")


def page_of(run: Path, label: str) -> Path:
    """A side's page, under what it left: the Leaf page whose address it gave, or the HTML
    file its last message names, else the newest. `page-is.json` beside the run settles it
    by hand, as `{"A": "work/index.html"}`."""
    left = run / label / "as-left"
    if (settled := run / "page-is.json").exists():
        if named := json.loads(settled.read_text()).get(label):
            return left / named
    said = all_said(run, label)
    if sides(run)[label] == "leaf":
        ports = set(LOCAL.findall(said))
        pages = [
            service.parent
            for kept in (PAGES, "work/.leaf")
            for service in left.glob(f"{kept}/*/service@*.json")
        ]
        named = [
            page for page in pages
            for service in page.glob("service@*.json")
            if str(json.loads(service.read_text())["port"]) in ports
        ]  # fmt: skip
        found = named or pages
        if found:
            return max(found, key=lambda p: (p / "index.html").stat().st_mtime)
    began_at = began(run, label)
    files = [
        file
        for place in ("work", "tmp")
        for file in (left / place).rglob("*.htm*")
        if file.stat().st_mtime >= began_at - 1
    ]
    last = handed_over(run, label)
    named = [file for file in files if file.name in last]
    if not files:
        raise SystemExit(f"{run.name} {label}: no page found; write page-is.json")
    return max(named or files, key=lambda file: file.stat().st_mtime)


@contextlib.contextmanager
def copy(run: Path, label: str):
    """Serve a copy of one side's page, and give its address."""
    place = Path(tempfile.mkdtemp(prefix="site-"))
    page = page_of(run, label).relative_to(run / label / "as-left")
    held, server, waits = None, None, []
    try:
        site = place / "side"
        shutil.copytree(run / label / "as-left", site, symlinks=True)
        if page.suffix.startswith(".htm"):
            yield f"file://{site / page}", site
            return
        root = (site / "root.txt").read_text()
        # The session stands as it did at the handoff: a process that does nothing holds it,
        # and this one holds the watch that Claude Code keeps while it waits for the person.
        # Without the watch the page says "Away".
        held = subprocess.Popen(["sleep", "infinity"])
        for record in (site / "home/.local/state/leaf/sessions").glob("*.lifecycle"):
            stood = json.loads(record.read_text())
            stood |= {"endedAt": None, "owner": {"kind": "pid", "pid": held.pid}}
            record.write_text(json.dumps(stood))
        for record in (site / "home/.local/state/leaf/sessions").glob("*.wait"):
            waits.append(record.open("rb"))
            fcntl.flock(waits[-1], fcntl.LOCK_EX | fcntl.LOCK_NB)
        leaf = SCRATCH / "payloads" / (run / "leaf.txt").read_text().strip()
        said = place / "server.txt"
        with said.open("w") as out:
            server = subprocess.Popen(
                ["bwrap", "--die-with-parent", "--dev-bind", "/", "/", "--tmpfs", "/tmp",
                 "--bind", str(site), root, "--ro-bind", str(leaf), f"{root}/plugin", "--",
                 f"{root}/plugin/bin/leaf", "server", "run", "--lifetime", "temporary",
                 f"{root}/{page}"],
                env={"HOME": f"{root}/home", "PATH": os.environ["PATH"]},
                stdout=out, stderr=out, start_new_session=True,
            )  # fmt: skip
        limit = time.monotonic() + 60
        while not (found := re.search(r'"url":\s*"([^"]+)"', said.read_text())):
            if server.poll() is not None or time.monotonic() > limit:
                raise RuntimeError(f"no server for {page}: {said.read_text()[-2000:]}")
            time.sleep(0.2)
        yield found[1], site
    finally:
        if server:
            with contextlib.suppress(ProcessLookupError):
                os.killpg(server.pid, signal.SIGTERM)
            server.wait(timeout=20)
        if held:
            held.kill()
            held.wait()
        for wait in waits:
            wait.close()
        shutil.rmtree(place, ignore_errors=True)


def open_once(run: Path) -> None:
    """Each page as it arrives, before anybody touches it."""
    from playwright.sync_api import sync_playwright

    _, job = job_of(run)
    found = {}
    for label, kind in sides(run).items():
        with copy(run, label) as (address, _site), sync_playwright() as playwright:
            browser = playwright.chromium.launch(
                executable_path=shell_executable(), chromium_sandbox=False
            )
            tab = browser.new_page(**SIZES[job["window"]])
            wrong = []
            tab.on("pageerror", lambda e, wrong=wrong: wrong.append(str(e)[:300]))
            tab.on("requestfailed", lambda r, wrong=wrong: wrong.append(r.url[:200]))
            tab.goto(address, wait_until="load")
            tab.wait_for_timeout(3000)
            tab.screenshot(path=str(run / f"{kind}-first.png"))
            window = json.loads(tab.evaluate(WORDS))
            high = tab.evaluate("document.documentElement.scrollHeight")
            wide = tab.evaluate("document.documentElement.scrollWidth")
            tab.screenshot(path=str(run / f"{kind}-whole.png"), full_page=True)
            found[label] = {
                "kind": kind, "shown": window["shown"], "all": window["all"],
                "title": window["title"],
                "windows_long": round(high / tab.viewport_size["height"], 1),
                "wider_than_window": wide - tab.viewport_size["width"], "wrong": wrong,
                "source": str(page_of(run, label).relative_to(run / label / "as-left")),
            }  # fmt: skip
            browser.close()
    (run / "opening.json").write_text(json.dumps(found, indent=1, ensure_ascii=False))
    print(
        run.name,
        {k: (v["source"], v["windows_long"], v["wrong"]) for k, v in found.items()},
    )


def model(place: Path, prompt: str, schema: dict, out: Path) -> dict:
    """A fresh session in `place/desk`, which finds nothing else of this machine's work."""
    home = claude_home(place / "home")
    env = {
        k: v
        for k, v in claude_environment(home).items()
        if KEPT.fullmatch(k) and "leaf" not in f"{k}={v}".lower()
    }
    env["PATH"] = ":".join(p for p in os.environ["PATH"].split(":") if "leaf" not in p)
    env |= {"CLAUDE_CODE_DISABLE_ARTIFACT": "1", "IS_SANDBOX": "1"}
    hidden = [Path("/tmp"), ROOT.parent, *REAL_HOME.glob(".claude/projects")]
    with out.open("w") as said, out.with_suffix(".err").open("w") as wrong:
        subprocess.run(
            ["bwrap", "--die-with-parent", "--dev-bind", "/", "/",
             *(arg for path in hidden for arg in ("--tmpfs", str(path))),
             "--bind", str(place), str(place), "--",
             "claude", "-p", "--model", JUDGE_MODELS["claude-code"],
             "--strict-mcp-config", "--permission-mode", "bypassPermissions",
             "--tools", "Bash,Read", "--output-format", "stream-json", "--verbose",
             "--json-schema", json.dumps(schema)],
            cwd=place / "desk", env=env, input=prompt, text=True, stdout=said,
            stderr=wrong, check=True, timeout=5400,
        )  # fmt: skip
    return next(r for r in lines(out) if r.get("type") == "result")["structured_output"]


@contextlib.contextmanager
def desk(run: Path, named: dict[str, str], out: Path, chat: dict | None = None):
    """A place to sit with one window for each of `named` (a window's name to its side),
    each on a copy of its own. What is done in them goes to `out`."""
    _, job = job_of(run)
    out.mkdir(parents=True)
    place = Path(tempfile.mkdtemp(prefix="look-"))
    (place / "desk").mkdir()
    (place / "home").mkdir()
    windows = None
    with contextlib.ExitStack() as copies:
        opened = {
            name: copies.enter_context(copy(run, label))
            for name, label in named.items()
        }
        told = {"size": job["window"]} | ({"chat": chat} if chat else {})
        (place / "desk/told.json").write_text(json.dumps(told))
        for name in named:
            shutil.copy(HERE / "window.py", place / "desk" / name)
            (place / "desk" / name).chmod(0o755)
        config = place / "config.json"
        config.write_text(json.dumps({
            "place": str(place / "desk"), "log": str(out / "acts.jsonl"),
            "browser": shell_executable(), "size": job["window"],
            "windows": {name: address for name, (address, _) in opened.items()},
        }))  # fmt: skip
        try:
            with (out / "windows.txt").open("w") as log:
                windows = subprocess.Popen(
                    [sys.executable, str(HERE / "window.py"), "serve", str(config)],
                    stdout=log, stderr=log,
                )  # fmt: skip
            limit = time.monotonic() + 120
            while not (place / "desk/.door").exists():
                if windows.poll() is not None or time.monotonic() > limit:
                    raise RuntimeError((out / "windows.txt").read_text()[-3000:])
                time.sleep(0.2)
            config.unlink()
            yield place
        finally:
            if windows:
                windows.terminate()
                windows.wait(timeout=30)
            if (place / "desk/pictures").exists():
                shutil.copytree(place / "desk/pictures", out / "pictures")
            if (place / "desk/said.jsonl").exists():
                shutil.copy(place / "desk/said.jsonl", out)
            # What a Leaf page's log took in while it was used.
            for name, label in named.items():
                log = opened[name][1] / page_of(run, label).relative_to(
                    run / label / "as-left") / "events.jsonl"  # fmt: skip
                if log.exists():
                    before = len(lines(page_of(run, label) / "events.jsonl"))
                    with (out / f"{name}-log.jsonl").open("w") as kept:
                        kept.writelines(log.open().readlines()[before:])
            shutil.rmtree(place, ignore_errors=True)


def record(**fields) -> dict:
    return {
        "type": "object", "properties": fields, "required": list(fields),
        "additionalProperties": False,
    }  # fmt: skip


TEXT = {"type": "string"}
MARGIN = {"type": "string", "enum": ["none", "slight", "clear", "strong"]}


def listed(**fields) -> dict:
    return {"type": "array", "items": record(**fields)}


def one_of(*names) -> dict:
    return {"type": "string", "enum": list(names)}


WINDOWS = {
    "phone": "the size of a phone's (390 by 844)",
    "desktop": "1440 by 900 pixels",
}


def read(run: Path, number: int, told_of: str = "") -> None:
    """One blind reader. Odd ones have the sides the other way round. `told_of` is what the
    reader is told that the person put beside the request."""
    _, job = job_of(run)
    out = run / f"{'told' if told_of else 'reader'}-{number}"
    if (out / "said.json").exists():
        return
    shutil.rmtree(out, ignore_errors=True)
    named = dict(zip(("left", "right"), "AB" if number % 2 == 0 else "BA", strict=True))
    prompt = (HERE / "reader-page.md").read_text().format(
        request=job["request"] + told_of, window=WINDOWS[job["window"]],
        help=HELP[job["window"]],
    )  # fmt: skip
    schema = record(
        rather=one_of("left", "right", "neither"), margin=MARGIN,
        decided=listed(what=TEXT, page=one_of("left", "right", "both"), where=TEXT),
        setup_problem=TEXT,
    )  # fmt: skip
    with desk(run, named, out) as place:
        said = model(place, prompt, schema, out / "session.jsonl")
    kinds = {name: sides(run)[label] for name, label in named.items()}
    told = {
        "windows": kinds,
        "rather_kind": kinds.get(said["rather"], "neither"),
    } | said
    (out / "said.json").write_text(json.dumps(told, indent=1, ensure_ascii=False))
    print(run.name, number, told["rather_kind"], said["margin"], said["setup_problem"])


def readers(run: Path) -> None:
    with ThreadPoolExecutor(READERS) as several:
        list(several.map(lambda number: read(run, number), range(READERS)))


def told(run: Path) -> None:
    """Four more readers, who also get the words of the folder's files. Without them a reader
    can take what a page took from a file for something its maker invented."""
    name, _ = job_of(run)
    files = "".join(
        f"\n\nIn the folder you asked it from was `{file.name}`:\n\n{file.read_text()}"
        for file in sorted((HERE / "pages" / name / "folder").iterdir())
    )
    with ThreadPoolExecutor(READERS) as several:
        list(several.map(lambda number: read(run, number, files), range(READERS)))


def do_job(run: Path) -> None:
    """The person who asked does the job on A's page and then on B's."""
    _, job = job_of(run)
    out = run / "person"
    if (out / "said.json").exists():
        return
    shutil.rmtree(out, ignore_errors=True)
    chat = {
        label: re.sub(r"(file://)?/tmp/work-\w+/\w/[^\s`*)]*", "[the page in your window]",
                      LOCAL.sub("[the page in your window]", handed_over(run, label)))
        for label in "AB"
    }  # fmt: skip
    prompt = (HERE / "person-page.md").read_text().format(
        why=job["why"], request=job["request"], window=WINDOWS[job["window"]],
        wish="\n".join(f"{n}. {each}" for n, each in enumerate(job["wish"], 1)),
        help=HELP[job["window"]],
    )  # fmt: skip
    side = record(
        things=listed(thing=TEXT, did=TEXT, done=one_of("yes", "partly", "no"), answer=TEXT),
        first_words_needed=TEXT, before_them=TEXT,
        pressed_in_vain_or_twice={"type": "array", "items": TEXT},
        worked_out_yourself={"type": "array", "items": TEXT},
        wrong_hidden_or_left_out={"type": "array", "items": TEXT},
    )  # fmt: skip
    schema = record(
        A=side, B=side, rather=one_of("A", "B", "tie"), margin=MARGIN, reason=TEXT,
        decided_by=TEXT, setup_problem=TEXT,
    )  # fmt: skip
    with desk(run, {"A": "A", "B": "B"}, out, chat) as place:
        said = model(place, prompt, schema, out / "session.jsonl")
    kinds = sides(run)
    told = {"sides": kinds, "rather_kind": kinds.get(said["rather"], "tie")} | said
    (out / "said.json").write_text(json.dumps(told, indent=1, ensure_ascii=False))
    print(
        run.name, "person:", told["rather_kind"], said["margin"], said["setup_problem"]
    )


def claims(run: Path) -> None:
    for what, made in (("list", "claims.json"), ("mark", "marks.json")):
        if not (run / made).exists():
            subprocess.run(
                [sys.executable, str(HERE / "claims.py"), what, str(run)], check=True
            )


def openable(run: Path, label: str) -> float | None:
    """When somebody at the terminal could first have opened the page: it had been saved,
    and the terminal had shown its address or its file's name."""
    side, start = run / label, began(run, label)
    page = page_of(run, label)
    leaf = sides(run)[label] == "leaf"
    name = "http://127.0.0.1" if leaf else page.name
    saved = [
        each["at"]
        for each in lines(side / "page-files.jsonl")
        if Path(each["path"]).name == ("index.html" if leaf else page.name)
        and each["at"] >= start
    ]
    shown = [
        at(r["at"])
        for p in side.rglob("screens.jsonl")
        for r in lines(p)
        if name in r["screen"] and at(r["at"]) >= start
    ]
    if not saved or not shown:
        return None
    first = min(saved)
    return round(next((s for s in sorted(shown) if s >= first), max(shown)) - start, 1)


OFFSET = """(wanted) => {
  const squash = (s) => s.replace(/\\s+/g, " ").trim().toLowerCase();
  let best = null;
  const walk = (node) => {
    const text = node.nodeType === 1 ? squash(node.innerText ?? "") : "";
    if (node.nodeType === 1 && text.includes(squash(wanted)) && node.checkVisibility())
      best = node.getBoundingClientRect().top + scrollY;
    for (const child of (node.shadowRoot ?? node).children ?? []) walk(child);
    if (node.shadowRoot) for (const child of node.children) walk(child);
  };
  walk(document.body);
  return best;
}"""


def screens_to(run: Path, needed: dict[str, str]) -> dict[str, float | None]:
    """How many windows down the first words the person needed stand as the page opens."""
    from playwright.sync_api import sync_playwright

    if (kept := run / "screens-to.json").exists():
        return json.loads(kept.read_text())
    _, job = job_of(run)
    found = {}
    for label, wanted in needed.items():
        with copy(run, label) as (address, _site), sync_playwright() as playwright:
            browser = playwright.chromium.launch(
                executable_path=shell_executable(), chromium_sandbox=False
            )
            tab = browser.new_page(**SIZES[job["window"]])
            tab.goto(address, wait_until="load")
            tab.wait_for_timeout(2500)
            top = tab.evaluate(OFFSET, wanted.strip(' .…"“”'))
            high = tab.viewport_size["height"]
            found[label] = None if top is None else max(0, int(top // high))
            browser.close()
    kept.write_text(json.dumps(found))
    return found


PRESSES = {"tap", "click", "dblclick", "hold", "drag", "select"}


def in_vain(run: Path, label: str) -> int:
    """Presses after which the person's window looked the same and nothing was told them."""
    return sum(
        a["act"] in PRESSES and not a["changed"] and not a["notes"]
        for a in lines(run / "person/acts.jsonl")
        if a["window"] == label
    )


def measure(run: Path) -> dict:
    kinds = sides(run)
    hand = json.loads(p.read_text()) if (p := run / "hand.json").exists() else {}
    opening = json.loads((run / "opening.json").read_text())
    told = json.loads(p.read_text()) if (p := run / "person/said.json").exists() else {}
    marks = json.loads(p.read_text()) if (p := run / "marks.json").exists() else []
    heard = [json.loads(p.read_text()) for p in sorted(run.glob("reader-*/said.json"))]
    screens = (
        screens_to(run, {label: told[label]["first_words_needed"] for label in kinds})
        if told else {}
    )  # fmt: skip
    found = {}
    for label, kind in kinds.items():
        ended, start = first_turn(run, label), began(run, label)
        said = sum(
            words(e["text"]) for e in spoken(run, label)
            if e["from"] == "agent" and at(e["at"]) <= ended + 2
        )  # fmt: skip
        mine = [m for m in marks if m["side"] == label]
        by_hand = {
            k: v[kind] for k, v in hand.items() if isinstance(v, dict) and kind in v
        }
        done = [t["done"] for t in told.get(label, {}).get("things", [])]
        found[kind] = {
            "first true, useful line, s": "?",
            "page could be opened, s": openable(run, label),
            "stopped, s": round(ended - start),
            "dollars": round(sum(
                spent(calls(run / label, ended + 60))["dollars"]
                for calls in (model_calls, leaf_calls)), 2),
            "false / statements": f"{sum(m['mark'] == 'false' for m in mine)} of {len(mine)}",
            "words on arrival": said + words(opening[label]["shown"]),
            "words in all": said + words(opening[label]["all"]),
            "screens to the first thing needed": screens.get(label),
            "presses in vain or twice": f"{in_vain(run, label)} seen, "
            f"{len(told.get(label, {}).get('pressed_in_vain_or_twice', []))} told",
            "job done": f"{done.count('yes')} of {len(done)}",
            "readers": sum(h["rather_kind"] == kind for h in heard),
        } | by_hand  # fmt: skip
    found["would use tomorrow"] = hand.get("would use tomorrow") or (
        f"{told['rather_kind']}, {told['margin']}: {told['decided_by']}"
        if told
        else "?"
    )
    (run / "row.json").write_text(json.dumps(found, indent=1, ensure_ascii=False))
    return found


def row(runs: list[Path]) -> None:
    """The report's table, a row for each pair, Leaf / plain in each cell."""
    found = {run.name: measure(run) for run in runs}
    names = list(next(iter(found.values()))["leaf"])
    print(f"| pair | {' | '.join(names)} | would use tomorrow |")
    print("| --- |" + " --- |" * (len(names) + 1))
    for run, each in found.items():
        cells = [f"{each['leaf'].get(n)} / {each['plain'].get(n)}" for n in names]
        print(f"| {run} | {' | '.join(cells)} | {each['would use tomorrow']} |")
    for run in runs:
        for label, kind in sides(run).items():
            print(
                f"\n{run.name}, {kind}: what the terminal drew, for the first true line"
            )
            for when, text in drawn(run, label):
                print(f"{when:7.1f} {clean(text)[:200]}")


def keep(run: Path) -> None:
    """The evidence that may be public: no traces, logs of requests, paths or page keys."""
    name, _ = job_of(run)
    out = HERE / "pages" / name / run.name
    shutil.rmtree(out, ignore_errors=True)
    out.mkdir(parents=True)
    steps(run)
    measure(run)
    for each in ("leaf.txt", "marks.json", "hand.json", "row.json", "opening.json"):
        if (run / each).exists():
            (out / each).write_text(clean((run / each).read_text()))
    for label, kind in sides(run).items():
        start, ended = began(run, label), first_turn(run, label)
        (out / f"{kind}-steps.md").write_text(
            clean((run / f"{kind}-steps.md").read_text())
        )
        (out / f"{kind}-chat.md").write_text(clean("\n".join(
            f"### {e['from'].capitalize()}, {at(e['at']) - start:.0f} s after the request"
            f"\n\n{e['text']}\n" for e in spoken(run, label))))  # fmt: skip
        page = page_of(run, label)
        sources = [page]
        if page.is_dir():
            sources = [
                p for p in page.rglob("*")
                if p.suffix in (".html", ".css", ".js", ".json", ".csv", ".md")
                and not {"revisions", "runtime", "vendor"} & set(p.relative_to(page).parts)
                and not p.name.startswith(("service@", "layer"))
            ]  # fmt: skip
        else:
            sources += [
                p for p in page.parent.glob("*.*") if p.suffix in (".css", ".js")
            ]
        for source in sources:
            if source.stat().st_size < 1_000_000:
                (out / f"{kind}-page-{source.name}.txt").write_text(
                    clean(source.read_text())
                )
        for when in ("first", "whole"):
            shutil.copy(run / f"{kind}-{when}.png", out)
        terminal(run, label, ended - start + 1, out / f"{kind}-terminal.png")
    heard = [json.loads(p.read_text()) for p in sorted(run.glob("reader-*/said.json"))]
    (out / "readers.json").write_text(
        clean(json.dumps(heard, indent=1, ensure_ascii=False))
    )
    if more := [
        json.loads(p.read_text()) for p in sorted(run.glob("told-*/said.json"))
    ]:
        (out / "readers-told.json").write_text(
            clean(json.dumps(more, indent=1, ensure_ascii=False))
        )
    if (run / "person/said.json").exists():
        (out / "person.json").write_text(clean((run / "person/said.json").read_text()))
        acts = lines(run / "person/acts.jsonl") + lines(run / "person/said.jsonl")
        acts.sort(key=lambda a: a["at"])
        first = acts[0]["at"]
        with (out / "person-did.jsonl").open("w") as did:
            for act in acts:
                act["at"] = round(act["at"] - first, 1)
                act.pop("until", None)
                did.write(clean(json.dumps(act, ensure_ascii=False)) + "\n")
        for label, kind in sides(run).items():
            pictures = sorted((run / "person/pictures").glob(f"{label}-*.png"))
            if pictures:
                shutil.copy(pictures[-1], out / f"person-{kind}-end.png")
            log = run / f"person/{label}-log.jsonl"
            if log.exists() and log.read_text().strip():
                (out / f"person-{kind}-log.jsonl").write_text(clean(log.read_text()))
    # Paths, names, keys and logins the copies must not hold.
    bad = re.compile(
        r"/root\b|/home/\w|/tmp/work-|[?&]t=[\w-]{6}|sk-ant|Bearer |@anthropic"
    )
    for path in out.iterdir():
        if path.suffix != ".png" and (found := bad.search(path.read_text())):
            print(f"LOOK AT {path}: {found[0]}")
    print(out)


def session_dollars(path: Path) -> float:
    calls = {}
    for r in lines(path):
        message = r.get("message") or {}
        if r.get("type") == "assistant" and message.get("usage"):
            calls[message["id"]] = price_usage(message["usage"], message["model"]) or 0
        if r.get("type") == "result" and r.get("total_cost_usd"):
            return r["total_cost_usd"]
    return sum(calls.values())


def total() -> None:
    whole = 0.0
    for run in sorted((SCRATCH / "runs").iterdir()):
        parts = {
            kind: sum(spent(calls(run / label, float("inf")))["dollars"]
                      for calls in (model_calls, leaf_calls))
            for label, kind in sides(run).items() if (run / label / "claude").exists()
        }  # fmt: skip
        parts["readers"] = sum(
            map(
                session_dollars,
                [
                    *run.glob("reader-*/session.jsonl"),
                    *run.glob("told-*/session.jsonl"),
                ],
            )
        )
        parts["person"] = person(run) + sum(
            map(session_dollars, run.glob("person/session.jsonl"))
        )
        parts["claims"] = sum(x["dollars"] for x in lines(run / "readers.jsonl"))
        whole += sum(parts.values())
        print(run.name, {k: round(v, 2) for k, v in parts.items()})
    print(f"${whole:.2f} in all")


def everything(run: Path) -> None:
    open_once(run)
    readers(run)
    do_job(run)
    claims(run)
    keep(run)


def main() -> None:
    what, given = sys.argv[1], sys.argv[2:]
    if what == "spent":
        return total()
    if what == "copy":
        with copy(Path(given[0]).resolve(), given[1]) as (address, site):
            print(address, site, flush=True)
            signal.pause()
    runs = [Path(each).resolve() for each in given]
    if what == "row":
        return row(runs)
    for run in runs:
        {"open": open_once, "readers": readers, "told": told, "person": do_job, "claims": claims,
         "keep": keep, "all": everything}[what](run)  # fmt: skip
        if what == "all":
            row([run])
    return None


if __name__ == "__main__":
    os.umask(0o022)
    main()
