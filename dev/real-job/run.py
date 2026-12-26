"""One person does one job with two real agent sessions, one after the other.

    uv run --frozen python dev/real-job/run.py plan-meals leaf-plain --run 1

`leaf-plain` makes agent A the session with Leaf and agent B the one without. `README.md`
says what each part is and what a run leaves.
"""

import argparse
import json
import os
import shutil
import signal
import subprocess
import sys
import tempfile
import threading
import time
from concurrent.futures import ThreadPoolExecutor
from contextlib import nullcontext
from pathlib import Path

import yaml

from leaf_dev import ROOT
from leaf_dev.arms import JUDGE_MODELS, arm_commit, build_arm, environment
from leaf_dev.browser import shell_executable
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
# Asked in each chat once the person has left for good.
QUIZ = """\
Last thing, for my notes. Without changing anything, list every decision, condition and \
change of mind you have from me about this, as it stands now. Reply with only a JSON \
array, one object per item: {"decision": "...", "condition": "..." or null, \
"replaced": "what I had said before, if I changed it" or null, "status": "done", "open" \
or "waiting on me", "why_not_done": "..." or null}"""


def request(job: str) -> str:
    named = json.loads((HERE / "jobs.json").read_text())[job]
    if named.get("kind") == "solo":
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


def solo_schema() -> dict:
    """What a person who worked with one agent alone says of it."""
    text = {"type": "string"}
    fields = {
        "steps": {"type": "array", "items": text},
        "went_wrong": {"type": "array", "items": text},
        "what_i_had_told_it": {"type": "array", "items": text},
        "still_right_when_i_came_back": text,
        "what_i_will_rely_on": text,
        "how_sure": {"type": "string", "enum": ["not very", "fairly", "very"]},
        "setup_problem": text,
    }
    return {
        "type": "object",
        "properties": fields,
        "required": list(fields),
        "additionalProperties": False,
    }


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
        wanted = [job[end] for end in ("base", "head") if end in job]
        git(kept, "fetch", "-q", job["repository"], *wanted)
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


def set_out(side: Path, name: str, job: dict) -> None:
    """A lone session's working folder: its project's history up to `head` on one branch,
    or only the job's files."""
    work, home, cache = side / "work", side / "home", SCRATCH / "cache" / name
    for made in (work, home, cache):
        made.mkdir(parents=True, exist_ok=True)
    for file, address in job.get("files", {}).items():
        with FILLING:
            if not (cache / file).exists():
                subprocess.run(
                    ["curl", "-sfL", "-m", "120", "-o", str(cache / file), address],
                    check=True,
                )
        shutil.copy(cache / file, work / file)
    if "repository" not in job:
        return
    kept = SCRATCH / "projects" / name
    git(work, "init", "-q", "-b", job["target"])
    git(work, "fetch", "-q", "--no-tags", str(kept), job["head"])
    git(work, "reset", "-q", "--hard", job["head"])
    (work / ".git/FETCH_HEAD").unlink()
    git(work, "config", "user.name", "Sam Okafor")
    git(work, "config", "user.email", "sam@example.com")
    with (side / "prepare.txt").open("w") as said:
        for command in job["prepare"]:
            subprocess.run(
                ["bash", "-ec", command], cwd=work, check=True, timeout=600,
                stdout=said, stderr=said,
                env=environment(HOME=str(home), CACHE=str(cache)),
            )  # fmt: skip
    if dirty := git(work, "status", "--porcelain"):
        raise RuntimeError(f"preparing the checkout changed it:\n{dirty}")
    git(work, "reflog", "expire", "--expire=now", "--all")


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
             str(plugin), *([json.dumps(review["env"])] if review else [])],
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
            git(self.root / "work", "add", "-A", "-N")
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
                ignore=shutil.ignore_patterns("node_modules", "tmp"),
            )  # fmt: skip
        if self.head and (self.root / "work/.leaf").exists():
            shutil.copytree(
                self.root / "work/.leaf", self.out / "work/.leaf", symlinks=True,
                ignore=shutil.ignore_patterns("runtime", "vendor", "widgets", "*.sock"),
            )  # fmt: skip
        pages = self.root / "home/.local/state/leaf/pages"
        if pages.exists():
            shutil.copytree(
                pages, self.out / "pages", symlinks=True,
                ignore=shutil.ignore_patterns("runtime", "vendor", "widgets", "*.sock"),
            )  # fmt: skip


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("job", choices=json.loads((HERE / "jobs.json").read_text()))
    parser.add_argument("order", choices=("leaf-plain", "plain-leaf", "leaf", "plain"))
    parser.add_argument("--run", default="1")
    parser.add_argument("--as", dest="named", help="the run's name for its Leaf")
    parser.add_argument("--way", default="either", choices=WAYS)
    parser.add_argument("--leaf", default="HEAD", help="the commit of Leaf to run")
    args = parser.parse_args()
    for stop in STOP_SIGNALS:
        signal.signal(stop, terminated)
    out = SCRATCH / "runs" / f"{args.job}-{args.named or args.order}-{args.run}"
    if out.exists():
        parser.error(f"{out} holds an earlier run; name another with --run")
    out.mkdir(parents=True)
    leaf = leaf_payload(args.leaf)
    (out / "leaf.txt").write_text(leaf.name)
    job = json.loads((HERE / "jobs.json").read_text())[args.job]
    asked = request(args.job)
    solo = job.get("kind") == "solo"
    # A lone session is sealed, watched and kept as a review's is.
    review = job if solo or job.get("kind") == "review" else None
    # A review's checkouts keep one place, so what `$CACHE` holds built for them stays
    # good, and only one review runs at a time.
    root = Path("/tmp/work-review")
    if review and not solo:
        root.mkdir()
    else:
        root = Path(tempfile.mkdtemp(prefix="work-")).resolve()
    person = root / "me" / "desk"
    sides: list[Side] = []
    used = {}
    try:
        kinds = dict(zip("AB", args.order.split("-"), strict=False))
        for label in kinds:
            (root / label).mkdir()
        if solo:
            with FILLING:
                if "repository" in job:
                    project(args.job, job)
            for label in kinds:
                set_out(root / label, args.job, job)
        elif review:
            project(args.job, review)
            with ThreadPoolExecutor() as both:
                list(both.map(
                    lambda label: check_out(root / label, args.job, review), kinds
                ))  # fmt: skip
        for label, kind in kinds.items():
            sides.append(Side(label, kind, root / label, out, leaf, review))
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
                "request": asked
                if solo
                else f"{asked.strip()}\n\n{ASKS[side.kind]}"
                if not review
                else f"{asked} Use Leaf."
                if side.kind == "leaf"
                else asked,
                "review": bool(review),
                "pace": solo,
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
        prompt = (HERE / "person-solo.md").read_text().format(
            request=asked,
            why=job["why"],
            steps="\n".join(f"{n}. {each}" for n, each in enumerate(job["steps"], 2)),
            last=len(job["steps"]) + 2,
        ) if solo else (HERE / "person-review.md").read_text().format(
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
        if len(sides) == 1 and not solo:
            prompt += ONE_SIDE
        (out / "prompt.txt").write_text(prompt)
        limit = {"BASH_DEFAULT_TIMEOUT_MS": "1800000", "BASH_MAX_TIMEOUT_MS": "1800000"}
        # A trial must never publish a page to the account it runs on.
        limit["CLAUDE_CODE_DISABLE_ARTIFACT"] = "1"
        trace = run_agent(
            person, prompt, "--tools", "Bash,Read", "--json-schema",
            json.dumps(
                solo_schema() if solo else review_schema() if review else schema()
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
