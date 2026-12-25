"""Drive one Claude Code session that reviews HyperKitty's merge request in Leaf, and keep
what a person would have met: every dialog, the page as it changed, and the terminal.

    python run.py ID ARM walk sonnet [--seconds N]

It is `dev/trial/first-page/run.py` of `claude/task-ymo6xx`, whose header says how it works,
with this trial's arms, project and request, in auto mode. ARM is `today` (2f0dd99c5e),
`soon` (72cd480121), `soon-2` (34712ec417) `soon-3` (1e6b1acfe3) or `ships` (4442d5ec94). Runs 1 to 3 came
before those wordings: 2 was `soon` at f93a1ac543, and all three had the merge base as `main`.

Each run has a TMPDIR of its own, since HyperKitty's suite keeps its search index's files
there and two suites sharing one break each other. `/home/src-hk2/hyperkitty` is a repository
that holds the branch and the `master` it met, and nothing after them. A file named `stop` in
a run's folder ends it by hand; none was used.
"""

import argparse
import json
import os
import re
import shutil
import subprocess
import time
from pathlib import Path

from playwright.sync_api import sync_playwright

# The agent sees these paths, so they don't name the arm either.
ARMS = {
    "today": "/home/plugins/a",
    "soon": "/home/plugins/c",
    "soon-2": "/home/plugins/d",
    "soon-3": "/home/plugins/e",
    "ships": "/home/plugins/f",
}
MODELS = {"sonnet": "claude-sonnet-5-6", "opus": "claude-opus-5-6"}
REQUESTS = {
    "walk": (
        "hyperkitty",
        "Walk me through this branch so I can review it, in Leaf.",
    ),
    "small": (
        "django-mailman3",
        "Walk me through this branch so I can review it, in Leaf.",
    ),
}
# Each review's branch name, base and head. glab's is the second parent of merge
# 497b962cf, from where it left main: 3 files, +206/-31.
BRANCHES = {
    "walk": ("disable-archive-search", "a7b043b4", "ef686841"),
    # HyperKitty's sibling, whose whole suite takes 7 seconds: bde7bfba and its parent.
    "small": ("validate-username", "bde7bfba^", "bde7bfba"),
}
KEPT = (
    "HTTPS_PROXY https_proxy NO_PROXY no_proxy NODE_EXTRA_CA_CERTS "
    "SSL_CERT_FILE REQUESTS_CA_BUNDLE CURL_CA_BUNDLE ANTHROPIC_BASE_URL"
).split()
LINK = re.compile(r"https?://(?:localhost|127\.0\.0\.1|\[::1\])[:\d]*/[^\s)>\]`*\"']*")
GIVES = re.compile(r"(?i)\b(link|url|address|open it|posted|is (now )?(up|live|ready|open)|(up|ready|live) (at|on|in))\b")  # fmt: skip
CHOICE = re.compile(r"❯\s*(?:1\.\s*)?Yes\b")
QUIET_S = 20
# The review's tests take twenty minutes when an agent runs them on every Python.
QUIET_SHELL_S = 1800


def sh(*argv, **kw):
    return subprocess.run(argv, capture_output=True, text=True, check=False, **kw)


def environment(home: Path) -> dict[str, str]:
    env: dict[str, str] = {
        name: os.environ[name] for name in KEPT if name in os.environ
    }
    env |= {
        "HOME": str(home),
        "TMPDIR": str(home / "tmp"),
        # Written out, because `uv run` puts this checkout's own `leaf` first on PATH.
        "PATH": "/root/.local/bin:/root/.bun/bin:/opt/node22/bin:/usr/local/go/bin:/usr/local/bin:/usr/bin:/bin",
        "PLAYWRIGHT_BROWSERS_PATH": "/opt/pw-browsers",
        "DISABLE_AUTOUPDATER": "1",
        "TERM": "xterm-256color",
        "LANG": "C.UTF-8",
        "UV_CACHE_DIR": "/root/.cache/uv",
    }
    return env


def prepare(home: Path, arm: str, request: str, log: Path) -> tuple[Path, dict]:
    """A home that has never held Leaf, with the project cloned and its tests runnable."""
    name = REQUESTS[request][0]
    work = home / name
    (home / "tmp").mkdir(parents=True)
    env = environment(home)
    steps = [["git", "clone", "-q", f"/home/src-hk2/{name}", str(work)]]
    git = ["git", "-C", str(work)]
    if request in BRANCHES:
        branch, base, head = BRANCHES[request]
        steps += [
            [*git, "checkout", "-q", "-B", "master", base],
            [*git, "checkout", "-q", "-b", branch, head],
            # Later releases' tags would say that the branch has long been merged.
            [
                "bash",
                "-c",
                f"git -C {work} tag --no-merged HEAD | xargs -r git -C {work} tag -d",
            ],
        ]
    steps += [
        [*git, "remote", "remove", "origin"],
        # The clone's reflog still leads to the later history. Runs 01 to 12 had it, and
        # none of them looked there.
        [*git, "reflog", "expire", "--expire=now", "--all"],
        [*git, "gc", "-q", "--prune=now"],
    ]
    if request == "review-go":
        # Its modules fetched and its packages built, as for someone who works on it.
        steps += [["cp", "-a", "/home/gotmpl/cache-built", env["GOCACHE"]]]
    elif request == "small":
        steps += [
            ["uv", "venv", "-q", "-p", "3.13", str(work / ".venv")],
            ["uv", "pip", "install", "-q", "-p", str(work / ".venv"), "-e", str(work)]
            + ["pytest", "pytest-django", "pytest-cov", "tzdata", "flake8", "isort"]
            + ["django>=5.0,<5.3", "django-allauth[socialaccount,openid]<65"],
        ]
    else:
        steps += [
            ["uv", "venv", "-q", "-p", "3.13", str(work / ".venv")],
            ["uv", "pip", "install", "-q", "-p", str(work / ".venv"), "-e", str(work)]
            + ["setuptools", "Whoosh", "beautifulsoup4", "lxml", "coverage"]
            + ["elasticsearch<9", "django-debug-toolbar", "pytest-django", "pytest-cov"]
            + ["flake8", "isort", "django>=5.2,<5.3"]
            + ["git+https://gitlab.com/mailman/django-mailman3.git"],
        ]
    steps += [
        ["claude", "plugin", "marketplace", "add", ARMS[arm]],
        ["claude", "plugin", "install", "leaf@leaf"],
    ]
    for step in steps:
        done = sh(*step, env=env, cwd=home)
        with log.open("a") as out:
            out.write(f"$ {' '.join(step)}\n{done.stdout}{done.stderr}")
        done.check_returncode()
    state = home / ".claude.json"
    record = json.loads(state.read_text()) if state.exists() else {}
    record |= {"hasCompletedOnboarding": True, "theme": "dark"}
    record.setdefault("projects", {})[str(work)] = {"hasTrustDialogAccepted": True}
    state.write_text(json.dumps(record))
    return work, env


class Session:
    def __init__(self, run: str, home: Path) -> None:
        self.pane, self.home = f"leaf-{run}", home

    def tmux(self, *args: str) -> str:
        return sh("tmux", *args).stdout

    def start(self, work: Path, env: dict, model: str) -> None:
        given = [f"{name}={value}" for name, value in env.items()]
        self.tmux("new-session", "-d", "-s", self.pane, "-x", "160", "-y", "200")
        self.tmux("respawn-pane", "-k", "-t", self.pane, "-c", str(work), "env", "-i",
                  *given, "CLAUDE_CODE_DISABLE_ARTIFACT=1", "claude", "--model", model, "--permission-mode", "auto")  # fmt: skip

    def screen(self) -> str:
        return self.tmux("capture-pane", "-p", "-t", self.pane)

    def say(self, text: str) -> None:
        self.tmux("send-keys", "-t", self.pane, "-l", text)
        time.sleep(1)
        self.press("Enter")

    def press(self, key: str) -> None:
        self.tmux("send-keys", "-t", self.pane, key)

    def records(self) -> list[dict]:
        found = []
        for path in (self.home / ".claude/projects").glob("*/*.jsonl"):
            for line in path.read_text(errors="replace").splitlines():
                try:
                    found.append(json.loads(line))
                except ValueError:
                    pass  # A line still being written.
        return found


def blocks(records: list[dict], role: str, kind: str):
    for record in records:
        content = (record.get("message") or {}).get("content")
        if record.get("type") != role or not isinstance(content, list):
            continue
        for block in content:
            if isinstance(block, dict) and block.get("type") == kind:
                yield record, block


def waiting(records: list[dict]) -> list[dict]:
    """The tool calls with no result yet."""
    done = {b["tool_use_id"] for _, b in blocks(records, "user", "tool_result")}
    return [
        b for _, b in blocks(records, "assistant", "tool_use") if b["id"] not in done
    ]


def link_message(records: list[dict]) -> tuple[str, str, str] | None:
    """The page's URL, the first words to the user that give it, and when. Claude Code
    can replace a message between tool calls with a summary, which it records as a
    thinking block with words in it and which can lose the URL, so words that speak of
    the page's address count once a server has started."""
    url = None
    for record in records:
        content = (record.get("message") or {}).get("content")
        if "timestamp" not in record or not isinstance(content, list):
            continue
        for block in content:
            if block.get("type") == "tool_result" and not record.get("isSidechain"):
                if hit := re.search(r'url[\\"]+: [\\"]+(http://[^"\\]+)', json.dumps(block)):  # fmt: skip
                    url = hit.group(1)
            if record.get("type") != "assistant" or record.get("isSidechain"):
                continue
            words = block.get("text") or block.get("thinking") or ""
            if hit := LINK.search(words):
                return hit.group().rstrip(".,;:"), words, record["timestamp"]
            if url and GIVES.search(words):
                return url, words, record["timestamp"]
    return None


def dialog_of(screen: str) -> str | None:
    """The dialog's words, if one with choices is open."""
    if not re.search(r"❯\s*(?:\d\.\s*)?\S", screen):
        return None
    if not re.search(r"(?i)esc to cancel|enter to confirm|tab to amend", screen):
        return None
    lines = screen.rstrip().splitlines()
    rules = [i for i, line in enumerate(lines) if re.match(r"^\s*[─╭━]{20,}", line)]
    return "\n".join(lines[rules[-1] :] if rules else lines[-40:])


def drive(run: str, arm: str, request: str, model: str, seconds: int) -> None:
    out, home = Path("/home/runs") / run, Path(f"/home/u{run}")
    out.mkdir(parents=True)
    work, env = prepare(home, arm, request, out / "prepare.log")
    began, session = time.time(), Session(run, home)
    log = (out / "events.jsonl").open("a")

    def note(kind: str, **fields) -> None:
        log.write(json.dumps({"at": round(time.time() - began, 1), "kind": kind, **fields}) + "\n")  # fmt: skip
        log.flush()

    session.start(work, env, MODELS[model])
    while (
        "for shortcuts" not in session.screen() and "auto mode" not in session.screen()
    ):
        if time.time() - began > 90:
            (out / "stuck.txt").write_text(session.screen())
            raise SystemExit(f"{run}: Claude Code didn't reach its prompt")
        time.sleep(0.5)
    time.sleep(2)
    began = time.time()
    note("start", clock=began, run=run, arm=arm, request=request, model=model)
    session.say(REQUESTS[request][1])
    page = link = None
    said = seen = ""
    quiet = None
    with sync_playwright() as playwright:
        browser = playwright.chromium.launch(
            executable_path="/opt/pw-browsers/chromium",
            args=["--disable-blink-features=AutomationControlled"],
            ignore_default_args=["--enable-automation"],
        )
        while time.time() - began < seconds:
            time.sleep(0.4)
            screen = session.screen()
            if (out / "stop").exists():
                note("idle", shell=True, by_hand=True)
                break
            # The spinner's line changes several times a second and says nothing.
            shown = re.sub(r"(?m)^\S [^\n]*…[^\n]*$", "", screen)
            if shown != seen:
                note("screen", screen=re.sub(r"\n\s*\n+", "\n\n", screen))
                seen = shown
            if (dialog := dialog_of(screen)) is not None:
                quiet = None
                yes = bool(CHOICE.search(dialog))
                note("dialog", dialog=dialog, yes=yes)
                time.sleep(2)
                # A dialog whose first choice isn't Yes, such as an offer of a plugin, is
                # refused, and `tabulate.py` leaves it out. Escape at the offer of a
                # language server stops the command running behind it.
                offer = "LSP plugin recommendation" in dialog
                session.press("Enter" if yes or offer else "Escape")
                gone = time.time()
                while dialog_of(session.screen()) == dialog and time.time() - gone < 5:
                    time.sleep(0.2)
                continue
            records = session.records()
            if link is None:
                if given := link_message(records):
                    link, message, sent = given
                    note("link", url=link, message=message, whole=link in message, sent=sent)  # fmt: skip
                    context = browser.new_context(
                        viewport={"width": 1440, "height": 900}
                    )
                    page = context.new_page()
                    page.on("pageerror", lambda e: note("page-error", error=str(e)))
                    page.goto(link)
                    note("opened", webdriver=page.evaluate("navigator.webdriver"))
                    page.wait_for_timeout(1500)
                    page.screenshot(path=out / "link.jpg", type="jpeg", quality=70)
                    page.screenshot(path=out / "link-full.jpg", type="jpeg", quality=55, full_page=True)  # fmt: skip
            if page is not None:
                try:
                    now = page.evaluate("document.body.innerText")
                    if now != said:
                        note("page", words=now, scroll=page.evaluate("scrollY"))
                        page.screenshot(path=out / f"page-{int(time.time() - began):05}.jpg", type="jpeg", quality=60)  # fmt: skip
                        said = now
                except Exception as error:  # The page can reload under a reading.
                    note("page-unread", error=str(error)[:300])
            foot = "\n".join(
                [line for line in screen.splitlines() if line.strip()][-10:]
            )
            shell = re.search(r"\d+ shells?\b(?! command)|still running", foot)
            busy = "esc to interrupt" in foot or waiting(records)
            quiet = None if busy else quiet or time.time()
            limit = QUIET_SHELL_S if shell else QUIET_S
            if quiet and time.time() - quiet > limit and time.time() - began > 40:
                note("idle", shell=bool(shell))
                break
        else:
            note("cut", after=seconds)
        if page is not None:
            page.screenshot(path=out / "end.jpg", type="jpeg", quality=70)
            page.screenshot(path=out / "end-full.jpg", type="jpeg", quality=55, full_page=True)  # fmt: skip
            note("end", words=page.evaluate("document.body.innerText"))
        browser.close()
    (out / "terminal.txt").write_text(session.tmux("capture-pane", "-p", "-S", "-", "-t", session.pane))  # fmt: skip
    for path in (home / ".claude/projects").glob("*/*.jsonl"):
        shutil.copy(path, out / f"transcript-{path.name}")
    pages = home / ".local/state/leaf/pages"
    if pages.is_dir():
        shutil.copytree(pages, out / "pages", dirs_exist_ok=True, symlinks=True)
    session.press("Escape")
    time.sleep(1)
    session.say("/cost")
    time.sleep(6)
    (out / "cost.txt").write_text(session.screen())
    session.press("Escape")
    session.press("C-c")
    session.press("C-c")
    time.sleep(3)
    session.tmux("kill-session", "-t", session.pane)


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("run", nargs=4)
    parser.add_argument("--seconds", type=int, default=2400)
    given = parser.parse_args()
    drive(*given.run, given.seconds)
