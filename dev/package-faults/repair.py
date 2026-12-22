"""Break one package of a page in each way it can break, and read whether the prompt hook
hands over each page's comment, whether it tells the agent of the broken page, and
whether the comment arrives at the prompt after the repair the message names.

Built on `matrix.py` of dev/package-faults at 4eec4222da, whose cases and page it uses.

    LEAF_TREE=<checkout> python repair.py [case ...]

SAY=1 prints what each hook said. REPAIR=empty repairs with an empty package of the same
name, as where the source is gone, and REPAIR=drop by selecting the page's packages again
without the broken one, then, where that is refused, by the message's repair.
"""

import json
import os
import re
import shutil
import sys
import uuid
from pathlib import Path

HERE = Path(__file__).resolve().parent
FAULTS = Path(os.environ.get("FAULTS", HERE.parents[1] / "dev/package-faults"))
sys.path.insert(0, str(FAULTS))
asked = sys.argv[1:]
sys.argv = [sys.argv[0], "control"]

import matrix
from lab import BASE, NOTE, leaf, package

from leaf.records.revisioning import activate_source

SAY = os.environ.get("SAY")
REPAIR = os.environ.get("REPAIR", "source")


def heard(session, event="UserPromptSubmit", **more):
    done = matrix.hook(session, event, **({"prompt": "go"} | more))
    said = ""
    if done.stdout.strip():
        output = json.loads(done.stdout)
        said = output.get("hookSpecificOutput", {}).get(
            "additionalContext"
        ) or json.dumps(output)
    return done, said


def told(said, page):
    """The attention line naming `page`, with what it says is wrong."""
    return next(
        (line for line in said.splitlines() if line.startswith(f"- {page}:")), None
    )


def run(case):
    os.environ["CLAUDE_CODE_SESSION_ID"] = session = str(uuid.uuid4())
    name = "again-" + re.sub(r"\W", "-", case)
    broken, healthy = BASE / name / "broken", BASE / name / "healthy"
    sources = BASE / name / "src"
    package(sources / "fine", NOTE, "")
    shutil.copytree(matrix.VERDICT, sources / "verdict")
    verdict = f"./{(sources / 'verdict').relative_to(BASE)}"
    installed = case in matrix.INSTALLED
    if installed:
        leaf("package", "install", sources / "verdict", check=True)
    fine = f"./{(sources / 'fine').relative_to(BASE)}"
    selected = ["reading", "verdict" if installed else verdict, fine]

    def init(page, packages):
        flags = [flag for each in packages for flag in ("--package", each)]
        return leaf("page", "init", *flags, page)

    chosen = (broken, selected), (healthy, ["reading"])
    for page, packages in chosen:
        init(page, packages)
        body = matrix.MARKUP
        if page == healthy:
            body = body.split("<lf-note-x")[0] + "</main></body></html>"
        (page / "index.html").write_text(body)
    if case == "page declaration owned by its widget":
        (broken / "page").mkdir()
        (broken / "page" / "registry.json").write_text(
            json.dumps(
                {
                    "lf-mine": {
                        "description": "Mine.",
                        "example": "<lf-mine></lf-mine>",
                        "owners": ["lf-verdict"],
                    }
                }
            )
        )
    for page, _ in chosen:
        activated = activate_source(page)
        assert activated.error is None, activated.error
        leaf("page", "claim", "--alongside", page, check=True)
    matrix.append(
        broken,
        {
            "kind": "action",
            "widget": "v",
            "verb": "decide",
            "detail": {"value": "ship"},
            "answered": True,
        },
    )
    matrix.append(broken, {"kind": "comment", "text": matrix.BROKEN})
    matrix.append(healthy, {"kind": "comment", "text": matrix.HEALTHY})
    copies = [p for p in broken.rglob("verdict") if p.is_dir()]
    matrix.CASES[case](copies[0] if copies else None, broken)

    first, said = heard(session)
    line = told(said, broken)
    if SAY:
        print(f"--- {case}: {line or first.stderr.strip()[-900:]}")
    boundary, _ = heard(session, "PostToolBatch", tool_calls=[])
    stop, _ = heard(session, "Stop")
    log = leaf("page", "events", broken).stdout
    source, chosen = sources / "verdict", selected
    if REPAIR == "empty":
        source = BASE / name / "empty" / "verdict"
        package(
            source,
            {
                "lf-verdict": {
                    "description": "Gone.",
                    "example": '<lf-verdict id="v"></lf-verdict>',
                }
            }
            if case.startswith("page declaration")
            else {},
        )
        chosen = ["reading", f"./{source.relative_to(BASE)}", fine]
    if REPAIR == "drop":
        body = matrix.MARKUP.replace('<lf-verdict id="v"></lf-verdict>', "")
        (broken / "index.html").write_text(body)
        shutil.rmtree(broken / "page", ignore_errors=True)
        repaired = init(broken, ["reading", fine])
        if repaired.returncode:  # does the repair still work once that was refused?
            _, refused = heard(session)
            assert told(refused, broken), refused
            (broken / "index.html").write_text(matrix.MARKUP)
            if installed:
                leaf("package", "install", source, check=True)
            repaired = init(broken, selected)
    elif installed:
        repaired = leaf("package", "install", source)
    else:
        repaired = init(broken, chosen)
    if repaired.returncode and case.startswith("page declaration"):
        # The refusal names page/registry.json's own mention of the lost widget.
        (broken / "page" / "registry.json").write_text(
            json.dumps(
                {"lf-mine": {"description": "Mine.", "example": "<lf-mine></lf-mine>"}}
            )
        )
        repaired = init(broken, chosen)
    after, again = heard(session)
    if SAY:
        print(f"--- after: {told(again, broken) or after.stderr.strip()[-900:]}")
    rows.append(
        [
            case,
            first.returncode,
            matrix.BROKEN in said,
            matrix.HEALTHY in said,
            line is not None,
            matrix.BROKEN in log,
            f"{boundary.returncode}/{stop.returncode}",
            repaired.returncode,
            matrix.BROKEN in said or matrix.BROKEN in again,
            '"verb": "decide"' in said or '"verb": "decide"' in again,
        ]
    )


rows = []
cases = asked or [case for case in matrix.CASES]
for case in cases:
    try:
        run(case)
    except Exception as error:  # a reproduction reports what stopped it
        rows.append(
            [case, f"stopped: {type(error).__name__}: {str(error)[-300:]}"] + [""] * 8
        )
print()
heads = [
    "damage",
    "exit",
    "own now",
    "other now",
    "told now",
    "in `page events`",
    "boundary/stop",
    "repair exit",
    "own by repair",
    "pick by repair",
]
print(f"repair: {REPAIR}\n\n| " + " | ".join(heads) + " |")
print("|" + " --- |" * len(heads))
for row in rows:
    said = [
        {True: "yes", False: "no"}.get(x, x) if isinstance(x, bool) else x for x in row
    ]
    print("| " + " | ".join(map(str, said)) + " |")
