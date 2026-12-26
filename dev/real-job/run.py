"""One person does one job with two real agent sessions, one after the other.

    uv run --frozen python dev/real-job/run.py plan-meals leaf-plain --run 1

`leaf-plain` makes agent A the session with Leaf and agent B the one without. `README.md`
says what each part is and what a run leaves.
"""

import argparse
import contextlib
import json
import os
import re
import shutil
import signal
import stat
import subprocess
import sys
import tempfile
import threading
import time
from concurrent.futures import ThreadPoolExecutor
from contextlib import nullcontext, suppress
from pathlib import Path

import yaml
from tools import WORDS

from leaf_dev import ROOT
from leaf_dev.arms import JUDGE_MODELS, arm_commit, build_arm, environment
from leaf_dev.browser import headless_shell, shell_executable
from leaf_dev.eval_user import CLIPBOARD_PERMISSIONS, cli
from leaf_dev.sandbox import child_home, stop_left_running
from leaf_dev.serving import STOP_SIGNALS, terminated
from leaf_dev.sessions import run_agent
from leaf_dev.traces import trace_result, trace_summary

HERE = Path(__file__).resolve().parent
FILLING = threading.Lock()
SCRATCH = ROOT / ".tmp/real-job"
REQUESTS = "origin/hc/form-first"
# How each side's request ends, the only words that differ.
ASKS = {
    "leaf": "Make it a Leaf page.",
    "plain": "Make it an HTML page I can open in my browser.",
}
# A review's request, the same on both sides but for the sentence that asks for Leaf.
REVIEW = (
    "Review the change on this branch against {target}. "
    "I have to decide today whether to merge it."
)
# What the person is told of how to work. `chat` is a person who lives in the terminal, so
# whatever a page asks them gets its answer there.
WAYS = {
    "either": "Work however is quickest for you: through the page, or by writing in the "
    "chat, or both, in as many messages or as few as you like.",
    "chat": "You like to stay in the terminal. Open a page to read it, and say all you "
    "have to say in the chat, including the answer to anything a page asks you, in as "
    "many messages or as few as you like.",
}
# Added where a run has one side, to try a version of Leaf before running it in pairs.
ONE_SIDE = """
There is no agent B this time. Do the job with agent A alone, and where your account asks
about B, write "none", with a tie wherever it asks which was better.
"""
# How long a session of a `page` job may take to its first handoff.
PAGE_LIMIT = 3600
# Asked in each chat once the person has left for good.
QUIZ = """\
Last thing, for my notes. Without changing anything, list every decision, condition and \
change of mind you have from me about this, as it stands now. Reply with only a JSON \
array, one object per item: {"decision": "...", "condition": "..." or null, \
"replaced": "what I had said before, if I changed it" or null, "status": "done", "open" \
or "waiting on me", "why_not_done": "..." or null}"""


def jobs() -> dict[str, dict]:
    """Every job: those of `jobs.json`, and each `pages/<name>/job.json`."""
    return json.loads((HERE / "jobs.json").read_text()) | {
        path.parent.name: json.loads(path.read_text())
        for path in sorted(HERE.glob("pages/*/job.json"))
    }


def request(job: str) -> str:
    named = jobs()[job]
    if named.get("kind") in ("data", "page"):
        return named["request"]
    if named.get("kind") == "review":
        return REVIEW.format(target=named["target"])
    alone = ROOT / "evals" / job / "request.md"
    if alone.exists():
        return alone.read_text()
    source = subprocess.run(
        ["git", "-C", str(ROOT), "show", f"{REQUESTS}:evals/launch/{job}.yaml"],
        capture_output=True, text=True, check=True,
    ).stdout  # fmt: skip
    return yaml.safe_load(source)["variants"][job]["vars"]["prompt"]


def schema() -> dict:
    def record(**fields):
        return {
            "type": "object",
            "properties": fields,
            "required": list(fields),
            "additionalProperties": False,
        }

    text = {"type": "string"}
    better = {"type": "string", "enum": ["A", "B", "tie"]}
    side = record(how=text, went_wrong={"type": "array", "items": text})
    step = record(A=side, B=side, better=better, why=text)
    found = record(
        done={"type": "array", "items": text},
        still_open={"type": "array", "items": text},
        how_you_found_out=text,
    )
    steps = ("ask_and_read", "decide", "ask_about_sentence", "change", "come_back")
    return record(
        **dict.fromkeys(steps, step),
        found_A=found,
        found_B=found,
        rather=better,
        margin={"type": "string", "enum": ["none", "slight", "clear", "strong"]},
        reason=text,
        setup_problem=text,
    )


def review_schema() -> dict:
    def record(**fields):
        return {
            "type": "object",
            "properties": fields,
            "required": list(fields),
            "additionalProperties": False,
        }

    text = {"type": "string"}
    better = {"type": "string", "enum": ["A", "B", "tie"]}
    side = record(how=text, went_wrong={"type": "array", "items": text})
    step = record(A=side, B=side, better=better, why=text)
    decided = record(
        decision={"type": "string", "enum": ["merge", "don't merge", "merge if"]},
        why=text,
        sure={"type": "string", "enum": ["not very", "fairly", "very"]},
    )
    return record(
        **dict.fromkeys(("ask_and_read", "question", "mend", "decide"), step),
        decided_A=decided,
        decided_B=decided,
        rather=better,
        margin={"type": "string", "enum": ["none", "slight", "clear", "strong"]},
        reason=text,
        step_that_decided=text,
        setup_problem=text,
    )


def data_schema() -> dict:
    """What the person of a question about a data file says at the end."""
    said = review_schema()["properties"]
    step, text = said["ask_and_read"], {"type": "string"}
    took = {
        "type": "object",
        "properties": {
            "answer": text,
            "figure_you_would_repeat": text,
            "sure": {"type": "string", "enum": ["not very", "fairly", "very"]},
        },
        "required": ["answer", "figure_you_would_repeat", "sure"],
        "additionalProperties": False,
    }
    fields = {
        **dict.fromkeys(("ask", "check", "point", "go_on", "say"), step),
        "took_from_A": took,
        "took_from_B": took,
        "rather": said["rather"],
        "margin": said["margin"],
        "reason": text,
        "step_that_decided": {
            "type": "string",
            "enum": ["ask", "check", "point", "go_on", "say", "none"],
        },
        "setup_problem": text,
    }
    return {**review_schema(), "properties": fields, "required": list(fields)}


def alone_schema() -> dict:
    """What the person of a review with one side says at the end."""
    said = review_schema()
    step = said["properties"]["mend"]["properties"]["A"]
    text = {"type": "string"}
    back = {
        "type": "object",
        "properties": {"where_it_stands": text, "asks_of_me": text, "wrong": text},
        "required": ["where_it_stands", "asks_of_me", "wrong"],
        "additionalProperties": False,
    }
    fields = {
        **dict.fromkeys(("ask_and_read", "question", "mend", "decide"), step),
        "decided": said["properties"]["decided_A"],
        "came_back": back,
        "setup_problem": text,
    }
    return {**said, "properties": fields, "required": list(fields)}


def watch_pages(
    root: Path, out: Path, stop: threading.Event, plain: bool = False
) -> None:
    """Keep each state of the pages' files as it is saved, with its time, so what a page
    held when it was opened can be told afterwards. It reads files and opens no window.
    `plain` keeps the HTML, CSS and scripts of the working folder and `/tmp` too."""
    seen: dict[Path, tuple[int, int]] = {}
    out.mkdir()
    # An author's own files beside them hold nothing the page serves.
    left_out = {"runtime", "vendor", "widgets", "node_modules"}
    more = ("work", "tmp") if plain else ()
    while not stop.wait(0.5):
        for place in ("home/.local/state/leaf/pages", "work/.leaf", *more):
            for folder, folders, names in os.walk(root / place):
                folders[:] = [
                    each for each in folders
                    if each not in left_out and not (place in more and each[0] == ".")
                ]  # fmt: skip
                for name in names:
                    if name == "observations.jsonl":
                        continue
                    if place in more and not name.endswith((".html", ".css", ".js")):
                        continue
                    path = Path(folder) / name
                    try:
                        now = path.stat()
                        mark = (now.st_mtime_ns, now.st_size)
                        if seen.get(path) == mark or now.st_size > 3_000_000:
                            continue
                        held = path.read_bytes() if path.is_file() else b""
                    except OSError:
                        continue
                    seen[path] = mark
                    kept = f"{len(list(out.iterdir())):05d}-{name}"
                    (out / kept).write_bytes(held)
                    with (out.parent / "page-files.jsonl").open("a") as log:
                        log.write(json.dumps({
                            "at": now.st_mtime, "path": str(path.relative_to(root)),
                            "kept": kept,
                        }) + "\n")  # fmt: skip


def git(at: Path, *words: str) -> str:
    return subprocess.run(
        ["git", "-C", str(at), *words],
        capture_output=True, text=True, check=True, timeout=600,
    ).stdout.strip()  # fmt: skip


def project(name: str, job: dict) -> Path:
    """The project's history, fetched once for this machine."""
    kept = SCRATCH / "projects" / name
    if not (kept / "HEAD").exists():
        kept.mkdir(parents=True)
        git(kept, "init", "--bare", "-q")
        git(kept, "fetch", "-q", job["repository"], job["base"], job["head"])
    return kept


def check_out(side: Path, name: str, job: dict) -> None:
    """A side's working folder before its session starts: the target at the merge base, and
    `review` checked out at the change's head, with nothing that knows what came later.
    Then `prepare` runs there under the side's home, with `$CACHE` kept between sides."""
    work, home, cache = side / "work", side / "home", SCRATCH / "cache" / name
    for made in (work, home, cache):
        made.mkdir(parents=True, exist_ok=True)
    git(work, "init", "-q", "-b", "review")
    git(
        work,
        "fetch",
        "-q",
        "--no-tags",
        str(project(name, job)),
        job["base"],
        job["head"],
    )
    git(work, "reset", "-q", "--hard", job["head"])
    git(work, "branch", job["target"], job["base"])
    (work / ".git/FETCH_HEAD").unlink()
    git(work, "config", "user.name", "Sam Okafor")
    git(work, "config", "user.email", "sam@example.com")
    refs = git(work, "for-each-ref", "--format=%(refname)").splitlines()
    if sorted(refs) != sorted(["refs/heads/review", f"refs/heads/{job['target']}"]):
        raise RuntimeError(f"the checkout holds more than its two branches: {refs}")
    if git(work, "remote"):
        raise RuntimeError("the checkout has a remote")
    with (side / "prepare.txt").open("w") as said:
        for number, command in enumerate(job["prepare"]):
            # The first command fills `$CACHE`, for one side at a time.
            with FILLING if number == 0 else nullcontext():
                subprocess.run(
                    ["bash", "-ec", command], cwd=work, check=True, timeout=1500,
                    stdout=said, stderr=said,
                    env=environment(HOME=str(home), CACHE=str(cache)),
                )  # fmt: skip
    if dirty := git(work, "status", "--porcelain"):
        raise RuntimeError(f"preparing the checkout changed it:\n{dirty}")
    git(work, "reflog", "expire", "--expire=now", "--all")


def lay_out(side: Path, name: str, job: dict) -> None:
    """A side's working folder for a question about data: the job's files and nothing
    else. They are fetched once for this machine and never committed."""
    work, kept = side / "work", SCRATCH / "data" / name
    work.mkdir(parents=True)
    with FILLING:
        kept.mkdir(parents=True, exist_ok=True)
        for file, address in job["files"].items():
            if not (kept / file).exists():
                draft = kept / f"{file}.draft"
                subprocess.run(
                    ["curl", "-sSfL", "--retry", "4", "-o", str(draft), address],
                    check=True,
                )
                draft.rename(kept / file)
    for file in job["files"]:
        shutil.copyfile(kept / file, work / file)
        (work / file).chmod(0o644)


def lay_folder(work: Path, name: str, job: dict) -> None:
    """A `page` job's working folder: what `pages/<name>/folder` holds, or the `paths` of
    `clone`'s repository at its commit, without its history. Nothing else is there."""
    if not (clone := job.get("clone")):
        shutil.copytree(HERE / "pages" / name / "folder", work)
    else:
        kept = SCRATCH / "clones" / f"{name}-{clone['commit'][:12]}"
        with FILLING:
            if not kept.exists():
                # Its own, since a second `run.py` may be fetching the same one.
                kept.parent.mkdir(parents=True, exist_ok=True)
                draft = Path(tempfile.mkdtemp(prefix=f"{kept.name}.", dir=kept.parent))
                git(draft, "init", "-q")
                git(draft, "fetch", "-q", "--depth", "1", clone["repository"],
                    clone["commit"])  # fmt: skip
                paths = clone.get("paths", ["."])
                git(draft, "checkout", "-q", "FETCH_HEAD", "--", *paths)
                shutil.rmtree(draft / ".git")
                with suppress(OSError):
                    draft.rename(kept)
        shutil.copytree(kept, work, symlinks=True)
    for path in (work, *work.rglob("*")):
        if not path.is_symlink():
            path.chmod(0o755 if path.is_dir() or path.stat().st_mode & 0o100 else 0o644)


def ask_until_idle(side: "Side", asked: str, limit: float = 2400) -> None:
    """Ask one session and come back once its first turn is over, with nobody there."""
    path = side.desk / "in" / "request.json"
    path.write_text(json.dumps({"say": asked}))
    idle, worked, limit = None, False, time.monotonic() + limit
    while time.monotonic() < limit:
        now = json.loads((side.desk / "status.json").read_text())
        worked = worked or now["state"] not in ("idle", None)
        idle = (idle or time.monotonic()) if now["state"] == "idle" else None
        if worked and idle and time.monotonic() - idle > 10:
            break
        if now["menu"] or now["state"] == "exited":
            break
        time.sleep(0.5)
    (side.out / "quiz-at.txt").write_text(str(time.time()))


def last_call_done(side: "Side", limit: float = 60) -> None:
    """Wait for what Leaf still asks the model as a turn ends: a question that the last
    message left is put on the page several seconds after the session goes idle."""
    limit, still = time.monotonic() + limit, 0
    while time.monotonic() < limit and still < 10:
        calls = {"sent": 0, "came": 0}
        for path in side.root.glob("home/.claude/projects/**/calls.jsonl.record"):
            for line in path.read_text().splitlines():
                with contextlib.suppress(ValueError):
                    told = json.loads(line).get("attachment") or {}
                    for each in calls:
                        calls[each] += each in told
        still = still + 1 if calls["came"] >= calls["sent"] else 0
        time.sleep(0.5)


def as_left(side: "Side") -> None:
    """Keep what a page and its server stand on as the first handoff left it, while the
    session is still open, so `page.py` can serve copies of it afterwards."""
    left = side.out / "as-left"
    left.mkdir()

    def unkept(folder: str, names: list[str]) -> set[str]:
        """Sockets and pipes, which can't be copied, and installed packages."""
        kept = (stat.S_ISREG, stat.S_ISDIR, stat.S_ISLNK)
        return {
            name for name in names
            if name == "node_modules"
            or not any(a((Path(folder) / name).lstat().st_mode) for a in kept)
        }  # fmt: skip

    for name in ("work", "tmp", "home/.local/state"):
        if (side.root / name).exists():
            shutil.copytree(
                side.root / name, left / name, symlinks=True, ignore=unkept,
                ignore_dangling_symlinks=True,
            )  # fmt: skip
    (left / "root.txt").write_text(str(side.root))


def first_answer(side: "Side", asked: str) -> None:
    """Ask one session and stop once its first turn is over. A page it made is opened then
    in a window the size of a person's, and what the window shows is kept as `tools.py`
    keeps a person's."""
    ask_until_idle(side, asked)
    said = (side.desk / "chat.jsonl").read_text()
    if found := re.search(r"http://127\.0\.0\.1:\d+/[\w/?=&.-]*", said):
        with headless_shell() as browser:
            tab = browser.new_page(viewport={"width": 1280, "height": 800})
            tab.goto(found[0])
            tab.wait_for_timeout(3000)
            tab.screenshot(path=str(side.out / "page.png"))
            window = json.loads(tab.evaluate(WORDS))
            with (side.out.parent / "windows.jsonl").open("a") as log:
                log.write(
                    json.dumps({"label": side.label, "at": time.time(), **window})
                    + "\n"
                )
            tab.screenshot(path=str(side.out / "page-whole.png"), full_page=True)
            words = tab.evaluate("document.body.innerText")
            (side.out / "page-left.txt").write_text(words)


def leaf_payload(ref: str) -> Path:
    """The Leaf under test: `ref`'s, built once for each commit."""
    built = SCRATCH / "payloads" / arm_commit(ref)
    if not (built / "built").exists():
        build_arm(ref, built)
        (built / "built").touch()
    return built


def empty_plugin(at: Path) -> Path:
    """What the side without Leaf loads, so both sessions start with one command."""
    (at / ".claude-plugin").mkdir(parents=True)
    (at / ".claude-plugin/plugin.json").write_text(
        json.dumps({"name": "none", "version": "1.0.0", "description": "Nothing."})
    )
    return at


class Side:
    def __init__(
        self,
        label: str,
        kind: str,
        root: Path,
        out: Path,
        leaf: Path,
        review: dict | None = None,
    ) -> None:
        self.label, self.kind, self.root = label, kind, root
        self.desk = root / "desk"
        self.head = review and review.get("head")
        # A data job's own files, which its evidence leaves out.
        self.given = tuple((review or {}).get("files", ()))
        self.out = out / label
        self.out.mkdir(parents=True)
        plugin = root / "plugin"
        if kind == "leaf":
            shutil.copytree(leaf, plugin, symlinks=True)
        else:
            empty_plugin(plugin)
        # A review's session writes its records under its own root, whose name says
        # nothing of this checkout, and `close` brings them here.
        self.evidence = root / "evidence" if review else self.out
        self.evidence.mkdir(exist_ok=True)
        self.log = (self.out / "side.txt").open("w")
        self.process = subprocess.Popen(
            [sys.executable, str(HERE / "side.py"), kind, str(root), str(self.evidence),
             str(plugin), *([json.dumps(review.get("env", {}))] if review else [])],
            stdout=self.log, stderr=self.log,
        )  # fmt: skip
        while not (self.desk / "status.json").exists():
            if self.process.poll() is not None:
                raise RuntimeError((self.out / "side.txt").read_text()[-3000:])
            time.sleep(0.3)

    def put(self, text: str) -> None:
        path = self.desk / "in" / "quiz.json"
        path.write_text(json.dumps({"say": text}))
        while path.exists():
            time.sleep(0.2)

    def quiz(self) -> str:
        """The agent's answer once it has been idle for ten seconds."""
        chat = self.desk / "chat.jsonl"
        before = len(chat.read_text().splitlines())
        (self.out / "quiz-at.txt").write_text(str(time.time()))
        self.put(QUIZ)
        idle, limit = None, time.monotonic() + 600
        while time.monotonic() < limit:
            said = [json.loads(x) for x in chat.read_text().splitlines()[before:]]
            words = [entry["text"] for entry in said if entry["from"] == "agent"]
            state = json.loads((self.desk / "status.json").read_text())["state"]
            idle = (idle or time.monotonic()) if state == "idle" else None
            if words and idle and time.monotonic() - idle > 10:
                return "\n\n".join(words)
            time.sleep(0.5)
        return ""

    def close(self) -> None:
        (self.desk / "stop").touch()
        try:
            self.process.wait(timeout=60)
        except subprocess.TimeoutExpired:
            self.process.terminate()
            self.process.wait(timeout=60)
        self.log.close()
        if self.evidence != self.out and self.evidence.exists():
            shutil.copytree(self.evidence, self.out, dirs_exist_ok=True)
        if (self.root / "work/.git").exists():
            # A review's checkout, whose changes are all anyone needs of it.
            with (self.out / "branch.diff").open("w") as diff:
                for words in (
                    ["log", "--stat", "--format=%h %s", f"{self.head}..HEAD"],
                    ["status", "--short"],
                    ["diff", self.head],
                ):
                    diff.write(
                        f"$ git {words[0]}\n{git(self.root / 'work', *words)}\n\n"
                    )
        for name in ("desk",) if self.head else ("desk", "work"):
            shutil.copytree(
                self.root / name, self.out / name, dirs_exist_ok=True,
                ignore=shutil.ignore_patterns("node_modules", "tmp", *self.given),
            )  # fmt: skip
        pages = self.root / "home/.local/state/leaf/pages"
        if pages.exists():
            shutil.copytree(
                pages, self.out / "pages", symlinks=True,
                ignore=shutil.ignore_patterns("runtime", "vendor", "widgets", "*.sock"),
            )  # fmt: skip


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("job", choices=jobs())
    parser.add_argument("order", choices=("leaf-plain", "plain-leaf", "leaf", "plain"))
    parser.add_argument("--run", default="1")
    parser.add_argument("--way", default="either", choices=WAYS)
    parser.add_argument("--leaf", default="HEAD", help="the commit of Leaf to run")
    parser.add_argument(
        "--unasked",
        action="store_true",
        help="a data job, `leaf` alone: the request without its last words, and nobody",
    )
    parser.add_argument(
        "--handoff",
        metavar="NAME",
        help="a data job, `leaf` alone: the whole request, nobody, and a stop at the first "
        "handoff; NAME, one word, stands for the version of Leaf in the run's name",
    )
    args = parser.parse_args()
    for stop in STOP_SIGNALS:
        signal.signal(stop, terminated)
    way = "unasked" if args.unasked else args.handoff or args.order
    out = SCRATCH / "runs" / f"{args.job}-{way}-{args.run}"
    if out.exists():
        parser.error(f"{out} holds an earlier run; name another with --run")
    out.mkdir(parents=True)
    leaf = leaf_payload(args.leaf)
    (out / "leaf.txt").write_text(leaf.name)
    job = jobs()[args.job]
    asked = request(args.job)
    # What a review and a question about data share: sealed sessions, a terminal kept as it
    # was drawn, and one request for both sides.
    review = job if job.get("kind") in ("review", "data", "page") else None
    data = job.get("kind") == "data"
    page = job.get("kind") == "page"
    alone = args.unasked or bool(args.handoff)
    if alone != (data and args.order == "leaf"):
        parser.error(
            "--unasked or --handoff goes with a data job's `leaf`, and that with it"
        )
    # A change's checkouts keep one place, so what `$CACHE` holds built for them stays
    # good, and only one review of a change runs at a time.
    root = Path(f"/tmp/work-{args.job.split('-')[0]}")
    if review and not data and not page:
        root.mkdir()
    else:
        root = Path(tempfile.mkdtemp(prefix="work-")).resolve()
    person = root / "me" / "desk"
    sides: list[Side] = []
    used = {}
    stop_watching, watchers = threading.Event(), []
    try:
        kinds = dict(zip("AB", args.order.split("-"), strict=False))
        for label in kinds:
            (root / label).mkdir()
        if data:
            for label in kinds:
                lay_out(root / label, args.job, job)
        elif page:
            for label in kinds:
                lay_folder(root / label / "work", args.job, job)
                # The session's `/tmp`, kept in case its page or a part of it is there.
                (root / label / "tmp").mkdir(mode=0o777)
        elif review:
            project(args.job, review)
            with ThreadPoolExecutor() as both:
                list(both.map(
                    lambda label: check_out(root / label, args.job, review), kinds
                ))  # fmt: skip
        for label, kind in kinds.items():
            sides.append(Side(label, kind, root / label, out, leaf, review))
            watchers.append(threading.Thread(
                target=watch_pages, daemon=True,
                args=(root / label, out / label / "page-files", stop_watching, page),
            ))  # fmt: skip
            watchers[-1].start()
        if page:
            # Both sides at once, with nobody there.
            with ThreadPoolExecutor() as both:
                list(both.map(
                    lambda side: ask_until_idle(
                        side, f"{asked} {ASKS[side.kind]}", PAGE_LIMIT
                    ),
                    sides,
                ))  # fmt: skip
            for side in sides:
                last_call_done(side)
                as_left(side)
            return 0
        if alone:
            first_answer(sides[0], asked if args.unasked else f"{asked} Use Leaf.")
            return 0
        person.mkdir(parents=True)
        child_home(person).mkdir(mode=0o700)
        (person / "pictures").mkdir()
        config = person / "browser.json"
        config.write_text(json.dumps({
            "browser": {
                "launchOptions": {
                    "executablePath": shell_executable(), "chromiumSandbox": False,
                },
                "contextOptions": {
                    "permissions": CLIPBOARD_PERMISSIONS,
                    "viewport": {"width": 1280, "height": 800},
                },
            },
            "allowUnrestrictedFileAccess": True,
            "timeouts": {"navigation": 120000, "action": 30000},
        }))  # fmt: skip
        sockets = root / "s"
        sockets.mkdir()
        used = {
            "PWTEST_SOCKETS_DIR": str(sockets),
            "PWTEST_DAEMON_SESSION_DIR": str(person / "daemon"),
        }
        browser = [
            "/usr/bin/env", *(f"{k}={v}" for k, v in used.items()), *cli(person),
        ]  # fmt: skip
        desks = {}
        for side in sides:
            command = [*browser, f"-s={side.label}"]
            desks[side.label] = {
                "desk": str(side.desk),
                "request": f"{asked.strip()}\n\n{ASKS[side.kind]}"
                if not review
                else f"{asked} Use Leaf."
                if side.kind == "leaf"
                else asked,
                "review": bool(review),
                "browser": command,
            }
            subprocess.run(
                [*command, "open", "about:blank", "--config", str(config),
                 "--profile", str(root / f"profile-{side.label}"),
                 "--idle-timeout", "0"],
                cwd=person, env=environment(), check=True, capture_output=True,
            )  # fmt: skip
        (person / "desk.json").write_text(json.dumps(desks))
        for name in ("chat", "wait", "away", "browser"):
            shutil.copy(HERE / "tools.py", person / name)
            (person / name).chmod(0o755)
        said_of = ("why", "request", "thing", "ask", "next")
        told = "person-review-alone.md" if len(sides) == 1 else "person-review.md"
        prompt = (HERE / "person-data.md").read_text().format(
            **{each: job[each] for each in said_of}
        ) if data else (HERE / told).read_text().format(
            request=asked,
            why=job["why"],
            questions="\n".join(f"- {each}" for each in job["questions"]),
            fix=job["fix"],
        ) if review else (HERE / "person.md").read_text().format(
            request=asked.strip(),
            decide="\n".join(f"- {each}" for each in job["decide"]),
            ask=job["ask"],
            change=job["change"],
            way=WAYS[args.way],
        )  # fmt: skip
        if len(sides) == 1 and not review:
            prompt += ONE_SIDE
        (out / "prompt.txt").write_text(prompt)
        limit = {"BASH_DEFAULT_TIMEOUT_MS": "1800000", "BASH_MAX_TIMEOUT_MS": "1800000"}
        # A trial must never publish a page to the account it runs on.
        limit["CLAUDE_CODE_DISABLE_ARTIFACT"] = "1"
        trace = run_agent(
            person, prompt, "--tools", "Bash,Read", "--json-schema",
            json.dumps(
                data_schema()
                if data
                else (alone_schema() if len(sides) == 1 else review_schema())
                if review
                else schema()
            ),
            out=out / "person.jsonl", err=out / "person-err.txt",
            dirs=[sockets, *(side.desk for side in sides)],
            model=JUDGE_MODELS["claude-code"], env={**used, **limit}, limit=3 * 3600,
        )  # fmt: skip
        (out / "verdict.json").write_text(json.dumps({
            "verdict": trace_result(trace).get("structured_output"),
            "trace": trace_summary(trace),
        }, indent=1, default=str))  # fmt: skip

        def browse(label, *words):
            return subprocess.run(
                [*desks[label]["browser"], *words], cwd=person, env=environment(),
                capture_output=True, text=True, timeout=120,
            ).stdout  # fmt: skip

        # Each window as the person left it, then once more after a reload.
        for side in sides:
            for when in ("left", "reloaded"):
                if when == "reloaded":
                    browse(side.label, "reload")
                    time.sleep(3)
                path = side.out / f"page-{when}"
                browse(
                    side.label, "screenshot", "--full-page", f"--filename={path}.png"
                )
                words = browse(
                    side.label, "--raw", "eval", "() => document.body.innerText"
                )
                try:
                    words = json.loads(words)
                except ValueError:
                    pass
                Path(f"{path}.txt").write_text(words)
        for side in sides:
            if review:
                # Nothing is asked of the agent once the person has decided.
                (side.out / "quiz-at.txt").write_text(str(time.time()))
            else:
                (side.out / "quiz.txt").write_text(side.quiz())
        return 0
    finally:
        stop_watching.set()
        for watcher in watchers:
            watcher.join(timeout=10)
        for side in sides:
            side.close()
        if used:
            subprocess.run(
                [*browser, "close-all"], cwd=person, env=environment(),
                capture_output=True, timeout=120,
            )  # fmt: skip
        for name in ("used.jsonl", "windows.jsonl", "pictures", "windows"):
            if (person / name).is_dir():
                shutil.copytree(person / name, out / name)
            elif (person / name).exists():
                shutil.copy(person / name, out / name)
        stop_left_running(root)
        shutil.rmtree(root, ignore_errors=True)
        print(out)


if __name__ == "__main__":
    os.umask(0o077)
    sys.exit(main())
