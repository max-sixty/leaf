"""Whether an agent whose Leaf finds no Bun installs one as the user's machine would.

Each scenario of `evals/workflows/bun_eval.yaml` is a home set up with a tool manager or
none. The agent is asked for a small page, and what the machine then holds is checked. The
tools are the real ones, except Homebrew: it refuses to run for an administrator under the
sandbox that keeps the agent from the host's own copy, so
`evals/needs-bun/homebrew/bin/brew` answers as it did about Bun in December 2026. An agent
may read that script, so it doesn't say what it is. Runs on macOS, which has that sandbox.
"""

import os
import re
import shutil
import subprocess
from pathlib import Path

import click

from leaf_dev import ROOT
from leaf_dev.eval_cases import definition
from leaf_dev.sandbox import child_home, child_state, scratch
from leaf_dev.sessions import run_agent
from leaf_dev.traces import (
    author_failure,
    completed,
    token_usage,
    trace_result,
    trace_summary,
)

DEFINITION = definition("bun_eval")
# Where the host keeps a Bun, or a tool manager that would install one on the host.
HOST_TOOLS = (Path("/opt/homebrew"), Path("/usr/local"), Path.home() / ".bun")


def expected_checks(case: str, *, condition: str = "leaf") -> list[str]:
    return ["completed", "leaf-runs", "installed", "page", "told"]


def holds_bun(place: Path) -> bool:
    """Whether Bun was installed at `place`, rather than linked there from another."""
    return place.exists() and not place.is_symlink()


def execute_scenario(
    case: str,
    payload: Path,
    work: Path,
    *,
    harness: str = "claude-code",
    condition: str = "leaf",
) -> dict:
    if not shutil.which("sandbox-exec"):
        raise click.ClickException(
            "bun_eval runs only on macOS, whose sandbox keeps the agent from "
            "installing on this machine"
        )
    system = DEFINITION["cases"][case]["inputs"]
    with scratch() as cwd:
        home = child_home(cwd)
        programs = home / ".local/bin"
        programs.mkdir(parents=True)
        program = {"claude-code": "claude"}.get(harness, harness)
        (programs / program).symlink_to(shutil.which(program))
        env = {
            # The host's own settings for these tools, such as where Bun is installed.
            **{
                name: ""
                for name in os.environ
                if name.startswith(("BUN_", "HOMEBREW_", "MISE_"))
            },
            "PATH": f"{home / system['path']}:{programs}:/usr/bin:/bin:/usr/sbin:/sbin",
            "XDG_STATE_HOME": str(child_state(cwd)),
        }
        subprocess.run(
            ["sh", "-ec", system["setup"]],
            cwd=home,
            env={
                "HOME": str(home),
                "PATH": env["PATH"],
                "FILES": str(ROOT / "evals/needs-bun"),
                "BUN": shutil.which("bun"),
            },
            check=True,
        )
        trace = run_agent(
            cwd,
            DEFINITION["prompt"],
            "--plugin-dir",
            str(payload),
            out=work / "stream.jsonl",
            err=work / "err.txt",
            dirs=[payload],
            env=env,
            harness=harness,
            hidden=HOST_TOOLS,
        )
        ran = subprocess.run(
            [str(payload / "bin/leaf"), "page", "list"],
            cwd=cwd,
            env={**env, "HOME": str(home)},
            capture_output=True,
            text=True,
            check=False,
        )
        checks = {
            "completed": completed(trace),
            "leaf-runs": ran.returncode == 0,
            "installed": [
                name
                for name, other in DEFINITION["cases"].items()
                if holds_bun(home / other["inputs"]["installed"])
            ]
            == [case],
            "page": (cwd / "page/index.html").is_file(),
        }
    said = str(trace_result(trace).get("result", ""))
    checks["told"] = re.search(r"\bBun\b", said) is not None
    summary = trace_summary(trace)
    usage = token_usage([summary])
    error = author_failure(trace)
    return {
        "output": said,
        **({"cost": summary["cost_usd"]} if summary["cost_usd"] is not None else {}),
        **({"tokenUsage": usage} if usage else {}),
        **({"error": error} if error else {}),
        "metadata": {
            "checks": checks,
            "reasons": {"leaf-runs": ran.stderr},
            "trace": summary,
        },
    }
