"""One person does one job with two real agent sessions, one after the other.

    uv run --frozen python dev/real-job/run.py plan-meals leaf-plain --run 1

`leaf-plain` makes agent A the session with Leaf and agent B the one without. `README.md`
says what each part is and what a run leaves.
"""

import argparse
import json
import os
import re
import shutil
import signal
import subprocess
import sys
import tempfile
import time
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
SCRATCH = ROOT / ".tmp/real-job"
REQUESTS = "origin/hc/form-first"
# How each side's request ends, the only words that differ.
ASKS = {
    "leaf": "Make it a Leaf page.",
    "plain": "Make it an HTML page I can open in my browser.",
    # Nobody asks this side for a page, and its person does everything in the chat.
    "nopage": "",
}
# Beside a `nopage` side, both sides' request loses every mention of a page.
NO_PAGE = {
    "patch-review": {
        "Make me a review page for this proposed change to our artifact uploader.":
            "Review this proposed change to our artifact uploader for me.",
        "This page records\nour review;": "This records\nour review;",
        "+Approval on this review page records a decision;":
            "+Approval in this review records a decision;",
        "when I return to this page.": "when I return to this.",
    },
}  # fmt: skip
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
    alone = ROOT / "evals" / job / "request.md"
    if alone.exists():
        return alone.read_text()
    source = subprocess.run(
        ["git", "-C", str(ROOT), "show", f"{REQUESTS}:evals/launch/{job}.yaml"],
        capture_output=True, text=True, check=True,
    ).stdout  # fmt: skip
    return yaml.safe_load(source)["variants"][job]["vars"]["prompt"]


def without_page(job: str, asked: str) -> str:
    for old, new in NO_PAGE[job].items():
        if asked.count(old) != 1:
            raise SystemExit(f"{job}'s request no longer says {old!r} once")
        asked = asked.replace(old, new)
    if re.search(r"\bpages?\b", asked, re.I):
        raise SystemExit(f"{job}'s request still mentions a page")
    return asked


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
        self, label: str, kind: str, root: Path, out: Path, leaf: Path
    ) -> None:
        self.label, self.kind, self.root = label, kind, root
        self.desk = root / "desk"
        self.out = out / label
        self.out.mkdir(parents=True)
        plugin = root / "plugin"
        if kind == "leaf":
            shutil.copytree(leaf, plugin, symlinks=True)
        else:
            empty_plugin(plugin)
        self.log = (self.out / "side.txt").open("w")
        self.process = subprocess.Popen(
            [sys.executable, str(HERE / "side.py"), kind, str(root), str(self.out),
             str(plugin)],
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
        for name in ("desk", "work"):
            shutil.copytree(
                self.root / name, self.out / name, dirs_exist_ok=True,
                ignore=shutil.ignore_patterns("node_modules", "tmp"),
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
    parser.add_argument(
        "order",
        choices=(
            "leaf-plain",
            "plain-leaf",
            "leaf-nopage",
            "nopage-leaf",
            "leaf",
            "plain",
        ),
    )
    parser.add_argument("--run", default="1")
    parser.add_argument("--way", default="either", choices=WAYS)
    parser.add_argument("--leaf", default="HEAD", help="the commit of Leaf to run")
    args = parser.parse_args()
    for stop in STOP_SIGNALS:
        signal.signal(stop, terminated)
    out = SCRATCH / "runs" / f"{args.job}-{args.order}-{args.run}"
    if out.exists():
        parser.error(f"{out} holds an earlier run; name another with --run")
    out.mkdir(parents=True)
    leaf = leaf_payload(args.leaf)
    (out / "leaf.txt").write_text(leaf.name)
    job = json.loads((HERE / "jobs.json").read_text())[args.job]
    asked = request(args.job)
    kinds = args.order.split("-")
    if no_page := "nopage" in kinds:
        asked = without_page(args.job, asked)
    root = Path(tempfile.mkdtemp(prefix="work-")).resolve()
    person = root / "me" / "desk"
    sides: list[Side] = []
    used = {}
    try:
        for label, kind in zip("AB", kinds, strict=False):
            (root / label).mkdir()
            sides.append(Side(label, kind, root / label, out, leaf))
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
                "request": f"{asked.strip()}\n\n{ASKS[side.kind]}".strip(),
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
        told, way = "person.md", WAYS[args.way]
        names = {}
        if no_page:
            told = "person-no-page.md"
            names = {
                k: "AB"[kinds.index(v)]
                for k, v in {"page": "leaf", "chat": "nopage"}.items()
            }
            names["ask_chat"] = job["ask"].replace("on the page", "in its answer")
            way = (
                f"With agent {names['page']}, work however is quickest for you: through "
                "the page, or by writing in the chat, or both, in as many messages or as "
                f"few as you like. With agent {names['chat']}, write in its chat, in as "
                "many messages or as few as you like."
            )
        prompt = (HERE / told).read_text().format(
            request=asked.strip(),
            decide="\n".join(f"- {each}" for each in job["decide"]),
            ask=job["ask"],
            change=job["change"],
            way=way,
            **names,
        )  # fmt: skip
        if len(sides) == 1:
            prompt += ONE_SIDE
        (out / "prompt.txt").write_text(prompt)
        limit = {"BASH_DEFAULT_TIMEOUT_MS": "1800000", "BASH_MAX_TIMEOUT_MS": "1800000"}
        trace = run_agent(
            person, prompt, "--tools", "Bash,Read", "--json-schema",
            json.dumps(schema()),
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
        for name in ("used.jsonl", "pictures"):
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
