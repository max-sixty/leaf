"""Break one package of a page in each way it can break, and read what the session's
prompt and Stop hooks hand the agent, from that page and from a healthy one.

The page selects the bundled `reading`, a healthy package of its own (`fine`) and the one
that breaks (`verdict`, a question widget). Its log holds the user's press on that widget
and a comment. Each case runs both hooks in processes of their own, as a harness does.

    LEAF_TREE=<checkout> python matrix.py [case ...]
"""

import json
import os
import shutil
import subprocess
import sys
import uuid

from lab import BASE, NOTE, TREE, leaf, package

os.environ["CLAUDE_PID"] = os.environ["LEAF_DELIVERS"] = str(os.getpid())

from leaf.log.event_log import read_events
from leaf.records import event_contracts
from leaf.records.revisioning import activate_source
from leaf.records.transaction import PageTransaction

BROKEN = "Change the second paragraph."
HEALTHY = "Change the healthy page's title."
VERDICT = TREE / "tests/fixtures/packages/verdict"
MARKUP = (
    '<!doctype html><html lang="en"><head><title>T</title></head><body><main>'
    '<h1 id="t">T</h1><p id="p">Words.</p><lf-note-x id="n">A note.</lf-note-x>'
    '<lf-group id="g" label="Ship today?"><lf-verdict id="v"></lf-verdict></lf-group>'
    "</main></body></html>"
)


def registry(edit):
    def damage(copy, _page):
        path = copy / "registry.json"
        declared = json.loads(path.read_text())
        edit(declared)
        path.write_text(json.dumps(declared))

    return damage


def declares_on_the_package(copy, _page):
    shutil.rmtree(copy)


def a_file_for_a_directory(copy, _page):
    shutil.rmtree(copy / "widgets")
    (copy / "widgets").write_text("no directory")


def instructions_not_utf8(copy, _page):
    (copy / "instructions").mkdir(exist_ok=True)
    (copy / "instructions" / "author.md").write_bytes(b"\xff\xfe\xfa")


STORE = BASE / "state/leaf/packages/names/verdict"
CASES = {
    "control": lambda copy, page: None,
    "missing copy": lambda copy, page: shutil.rmtree(copy),
    "broken JSON": lambda copy, page: (copy / "registry.json").write_text("{ no"),
    "not UTF-8": lambda copy, page: (copy / "registry.json").write_bytes(b"\xff\xfe"),
    "not an object": lambda copy, page: (copy / "registry.json").write_text("[]"),
    "entry not an object": registry(lambda d: d.update({"lf-verdict": 3})),
    "malformed verb": registry(lambda d: d["lf-verdict"]["verbs"].update(decide=3)),
    "malformed record": registry(
        lambda d: d["lf-verdict"]["verbs"]["decide"].update(record=3)
    ),
    "awaits no such verb": registry(
        lambda d: d["lf-verdict"].update(awaits={"value": "nope"})
    ),
    "awaits not an object": registry(lambda d: d["lf-verdict"].update(awaits=3)),
    "malformed handling": registry(
        lambda d: d.update({"$events": {"handling": {"comment": 3}}})
    ),
    "malformed languages": registry(lambda d: d.update({"$languages": {"paths": 3}})),
    "visual not an object": registry(lambda d: d["lf-verdict"].update(visual=3)),
    "a file for a directory": a_file_for_a_directory,
    "instructions not UTF-8": instructions_not_utf8,
    "page declaration owned by its widget": declares_on_the_package,
    "uninstalled name": lambda copy, page: STORE.unlink(),
    "deleted snapshot": lambda copy, page: shutil.rmtree(STORE.resolve()),
}
INSTALLED = {"uninstalled name", "deleted snapshot"}


def append(page, event):
    with PageTransaction(page) as transaction:
        event_contracts.append_admitted(
            transaction, {"author": "user", "revision": 1, **event}
        )


def hook(session, event, **more):
    done = subprocess.run(
        [sys.executable, "-m", "leaf", "hook", "--harness", "claude-code"],
        input=json.dumps({"hook_event_name": event, "session_id": session, **more}),
        capture_output=True,
        text=True,
        cwd=BASE,
    )
    return done


def run(case):
    os.environ["CLAUDE_CODE_SESSION_ID"] = session = str(uuid.uuid4())
    name = case.replace(" ", "-")
    broken, healthy = BASE / name / "broken", BASE / name / "healthy"
    sources = BASE / name / "src"
    package(sources / "fine", NOTE, "")
    shutil.copytree(VERDICT, sources / "verdict")
    selected = f"./{(sources / 'verdict').relative_to(BASE)}"
    if case in INSTALLED:
        leaf("package", "install", sources / "verdict", check=True)
        selected = "verdict"
    fine = f"./{(sources / 'fine').relative_to(BASE)}"
    chosen = (broken, ["reading", selected, fine]), (healthy, ["reading"])
    for page, packages in chosen:
        flags = [flag for each in packages for flag in ("--package", each)]
        leaf("page", "init", *flags, page, check=True)
        body = MARKUP if page == broken else MARKUP.split("<lf-note-x")[0] + "</main>"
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
    append(
        broken,
        {
            "kind": "action",
            "widget": "v",
            "verb": "decide",
            "detail": {"value": "ship"},
            "answered": True,
        },
    )
    append(broken, {"kind": "comment", "text": BROKEN})
    append(healthy, {"kind": "comment", "text": HEALTHY})
    copies = [p for p in broken.rglob("verdict") if p.is_dir()]
    CASES[case](copies[0] if copies else None, broken)
    assert read_events(broken)[-1]["text"] == BROKEN
    for event, more in (("UserPromptSubmit", {"prompt": "go"}), ("Stop", {})):
        done = hook(session, event, **more)
        heard = done.stdout
        rows.append(
            f"{case:38} {event:16} exit {done.returncode}"
            f"  comment {BROKEN in heard!s:5}"
            f"  healthy page {HEALTHY in heard!s:5}"
            f"  names verdict as broken {"can't draw this page until" in heard}"
        )
        if done.returncode or os.environ.get("SAY"):
            rows.append("    " + (done.stderr.strip() or heard.strip())[-1500:])
    state = leaf("page", "state", broken)
    rows.append(f"{case:38} page state       exit {state.returncode}")


rows = []
for case in sys.argv[1:] or CASES:
    try:
        run(case)
    except Exception as error:  # a reproduction reports what stopped it
        rows.append(f"{case:38} stopped: {type(error).__name__}: {str(error)[-300:]}")
print("\n".join(["", *rows]))
