"""What is true of ruff's workflows, for `truth.md`.

    uv run --frozen python dev/real-job/pages/audit/audit.py WORKFLOWS_DIRECTORY [ACTION]

For each workflow: what each job's own token may write (its `permissions`, else the
workflow's), what a token it asks `simple-token-service` for may write, and each `uses:`
that isn't a full commit. With ACTION, every place that uses it.
"""

import re
import sys
from pathlib import Path

import yaml

PINNED = re.compile(r"@[0-9a-f]{40}$")


def writes(granted) -> list[str]:
    if isinstance(granted, str):
        return [granted] if granted != "read-all" else []
    return sorted(k for k, v in (granted or {}).items() if v == "write")


def main(at: Path, action: str | None) -> None:
    loose, places = [], []
    print("| workflow | starts on | its own token may write | asks the broker for |")
    print("| --- | --- | --- | --- |")
    for path in sorted(at.iterdir()):
        text = path.read_text()
        flow = yaml.safe_load(text)
        starts = flow.get("on", flow.get(True))
        starts = [starts] if isinstance(starts, str) else list(starts)
        own, broker = [], []
        for name, job in flow["jobs"].items():
            if "permissions" not in job and "permissions" not in flow:
                own.append(f"{name}: **nothing declared**")
            if may := writes(job.get("permissions", flow.get("permissions"))):
                own.append(f"{name}: {', '.join(may)}")
            for step in job.get("steps", []):
                given = step.get("with") or {}
                if "simple-token-service" in str(step.get("uses")):
                    asks = yaml.safe_load(given.get("permissions", "{}"))
                    to = given.get("repository") or given.get("repositories") or "?"
                    broker.append(
                        f"{name}: {', '.join(writes(asks)) or 'no write'} on "
                        f"{' and '.join(str(to).split())}"
                    )
        print(f"| {path.name} | {', '.join(starts)} | {'; '.join(own) or 'nothing'} "
              f"| {'; '.join(broker) or '—'} |")  # fmt: skip
        for number, line in enumerate(text.splitlines(), 1):
            if used := re.match(r"\s*(?:- )?uses:\s*(\S+)", line):
                if not PINNED.search(used[1]):
                    loose.append((path.name, number, used[1]))
                if action and action in used[1]:
                    places.append((path.name, number, used[1]))
    print("\nNot pinned to a commit:\n")
    for name, number, used in loose:
        if not used.startswith(("./", "$/")):
            print(f"- {name}:{number} `{used}`")
    local = [used for _, _, used in loose if used.startswith(("./", "$/"))]
    print(f"\nLocal, so at the workflow's own commit: {len(local)} uses of")
    for used in sorted(set(local)):
        print(f"- `{used}` {local.count(used)}")
    if action:
        print(
            f"\n`{action}`: {len(places)} uses in {len({p[0] for p in places})} files\n"
        )
        for name, number, used in places:
            print(f"- {name}:{number} `{used[-41:][:13]}…`")


if __name__ == "__main__":
    main(Path(sys.argv[1]), sys.argv[2] if len(sys.argv) > 2 else None)
