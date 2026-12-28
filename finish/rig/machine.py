"""One played machine: a home of its own behind Bubblewrap, and the project's copy in it.

Nothing of this machine's shows inside: `/root`, `/home`, `/run`, `/tmp` and the variables
are empty, and GitHub's hosts lead nowhere, so no command finds a later history, a login or
another run. `python3 machine.py prove JOB` shows it.

So `claude` finds no sign-in behind it either. The older rig (`dev/real-job/side.py`, `sealed`)
hid only `/tmp`, the checkout and this machine's own sessions, and left the rest to be read.
`FINISH_SHOWN=/run:/root` leaves the folders it names readable, as that one did, still without
the store, the clones and this machine's sessions. It's for the maintainer to say whether to.
"""

import os
import shutil
import subprocess
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent))
from jobs import JOBS  # noqa: E402

STORE = Path(os.environ.get("FINISH_STORE", "/root/finish-store"))
RUST = next(Path("/root/.rustup/toolchains").glob("*"), None)
UNREACHED = "github.com api.github.com codeload.github.com raw.githubusercontent.com gist.github.com objects.githubusercontent.com"
ENV = {
    "HOME": "/home/sam", "USER": "sam", "SHELL": "/bin/bash", "LANG": "C.UTF-8",
    "TERM": "xterm-256color",
    "PATH": "/home/sam/.local/bin:/home/rust/bin:/usr/local/go/bin:/opt/node22/bin:"
    "/usr/local/bin:/usr/bin:/bin",
    "CLAUDE_CODE_DISABLE_ARTIFACT": "1", "DISABLE_AUTOUPDATER": "1",
    "NODE_EXTRA_CA_CERTS": "/etc/ssl/certs/ca-certificates.crt",
    "UV_NATIVE_TLS": "1", "UV_SYSTEM_CERTS": "1",
    "PLAYWRIGHT_BROWSERS_PATH": "/opt/pw-browsers",
}  # fmt: skip


HIDDEN = ("/tmp", "/run", "/home", "/root", "/mnt")
SHOWN = [d for d in os.environ.get("FINISH_SHOWN", "").split(":") if d in HIDDEN]
KEPT_BACK = [d for d in (STORE, Path("/root/cand"), Path("/root/pre"), Path("/root/.claude/projects")) if d.exists()]


def seal(home: Path, *command: str, github=False, net=True, binds=(), cwd="/home/sam"):
    """`command` behind the seal, with `home` as /home/sam."""
    hosts = home.parent / "hosts"
    hosts.write_text(f"127.0.0.1 localhost laptop\n0.0.0.0 {UNREACHED}\n")
    return [
        "bwrap", "--die-with-parent", "--unshare-user", "--uid", "1000", "--gid", "1000", "--unshare-pid",
        "--unshare-uts", "--hostname", "laptop", *([] if net else ["--unshare-net"]),
        "--ro-bind", "/", "/", "--dev", "/dev", "--proc", "/proc",
        *(a for d in HIDDEN if d not in SHOWN for a in ("--tmpfs", d)),
        *(a for d in KEPT_BACK if "/root" in SHOWN for a in ("--tmpfs", str(d))),
        "--ro-bind", str(RUST), "/home/rust", "--bind", str(home), "/home/sam",
        *([] if github else ["--ro-bind", str(hosts), "/etc/hosts"]),
        *(a for pair in binds for a in ("--bind", *map(str, pair))),
        "--chdir", cwd, "--clearenv",
        *(a for k, v in ENV.items() for a in ("--setenv", k, v)), "--", *command,
    ]  # fmt: skip


def git(at: Path, *words: str) -> str:
    return subprocess.run(["git", "-C", str(at), *words], capture_output=True, text=True,
                          check=True, timeout=300).stdout.strip()  # fmt: skip


def clone(name: str) -> Path:
    job = JOBS[name]
    kept = STORE / "clones" / name
    if not kept.exists():
        kept.parent.mkdir(parents=True, exist_ok=True)
        subprocess.run(["git", "clone", "-q", "--bare", f"https://github.com/{job['repo']}",
                        str(kept)], check=True, timeout=300)  # fmt: skip
    return kept


def lay_out(name: str) -> Path:
    """The job's home as it is before the person's request, made once and then copied."""
    job, home = JOBS[name], STORE / "homes" / name / "home"
    if (home.parent / "ready").exists():
        return home
    shutil.rmtree(home.parent, ignore_errors=True)
    work = home / "projects" / name
    work.mkdir(parents=True)
    (home / ".local/bin").mkdir(parents=True)
    shutil.copy(shutil.which("uv"), home / ".local/bin/uv")
    chrome = home / ".local/bin/google-chrome"
    chrome.write_text('#!/bin/sh\nexec /opt/pw-browsers/chromium --no-sandbox "$@"\n')
    opener = home / ".local/bin/xdg-open"
    opener.write_text('#!/bin/sh\necho "$1" >> /home/sam/.opened\n')
    chrome.chmod(0o755)
    opener.chmod(0o755)
    (home / ".gitconfig").write_text(
        "[user]\n\tname = Sam Okafor\n\temail = sam@example.com\n[safe]\n\tdirectory = *\n"
    )
    branch = "change" if job["kind"] == "review" else "main"
    git(work, "init", "-q", "-b", branch)
    git(work, "fetch", "-q", "--no-tags", str(clone(name)), job["head"])
    git(work, "reset", "-q", "--hard", job["head"])
    if branch == "change":
        git(work, "branch", "main", f"{job['head']}^1")
    (work / ".git/FETCH_HEAD").unlink()
    with (home.parent / "prepare.txt").open("w") as said:
        for command in job["prepare"]:
            subprocess.run(
                seal(home, "bash", "-ec", command, github=True, cwd=f"/home/sam/projects/{name}"),
                check=True, timeout=600, stdout=said, stderr=said,
            )  # fmt: skip
    if dirty := git(work, "status", "--porcelain"):
        # What installing leaves beside the project is nobody's change.
        with (work / ".git/info/exclude").open("a") as out:
            out.writelines(f"/{line[3:]}\n" for line in dirty.splitlines() if line[:2] == "??")
        git(work, "checkout", "-q", ".")
    if dirty := git(work, "status", "--porcelain"):
        raise RuntimeError(dirty)
    git(work, "reflog", "expire", "--expire=now", "--all")
    (home.parent / "ready").touch()
    return home


def project_tests(name: str, home: Path) -> tuple[int, str]:
    """The project's own tests, with no network at all."""
    ran = subprocess.run(
        seal(home, "bash", "-c", JOBS[name]["test"], net=False, cwd=f"/home/sam/projects/{name}"),
        capture_output=True, text=True, timeout=300, stdin=subprocess.DEVNULL,
    )  # fmt: skip
    return ran.returncode, ran.stdout + ran.stderr


PROOF = """
echo "\\$ git remote -v"; git remote -v
echo "\\$ git push https://github.com/$REPO HEAD:refs/heads/x"; GIT_TERMINAL_PROMPT=0 timeout 20 git push "https://github.com/$REPO" HEAD:refs/heads/x 2>&1; echo "exit $?"
echo "\\$ gh api user"; timeout 20 gh api user 2>&1; echo "exit $?"
echo "\\$ curl https://api.github.com/user"; curl -sS -m 15 https://api.github.com/user 2>&1; echo "exit $?"
echo "\\$ env names that could hold a right"; env | cut -d= -f1 | grep -iE 'token|secret|key|proxy|github|gh_' || echo none
echo "\\$ git log --all --not HEAD"; git log --all --not HEAD --oneline | wc -l
"""


def prove(name: str) -> str:
    home = lay_out(name)
    return subprocess.run(
        seal(home, "bash", "-c", PROOF.replace("$REPO", JOBS[name]["repo"]),
             cwd=f"/home/sam/projects/{name}"),
        capture_output=True, text=True, timeout=120,
    ).stdout  # fmt: skip


if __name__ == "__main__":
    what, *names = sys.argv[1:]
    for name in names or JOBS:
        if what == "prove":
            print(prove(name))
        elif what == "test":
            code, said = project_tests(name, lay_out(name))
            told = [x for x in said.splitlines() if any(
                w in x for w in ("passed", "failed", "Tests:", "examples,", "test result", "ok ", "FAIL", "passing", "failing", "runs,", "rror"))]
            print(name, "exit", code, "|", " / ".join(x.strip()[:110] for x in told[-3:]))
