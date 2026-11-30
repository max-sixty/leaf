"""Every owner the browser's question index names is an export of the module it names,
and every `AGENTS.md` top contents index matches that file's actual headings.

The index ("One answer for each question" in `browser/runtime/AGENTS.md`) is
where an author looks before writing a predicate, so a row naming an owner that was
renamed or removed sends them to write a second copy. A rename fails here and points
at the row.
"""

import json
import re

from interact_support import PLUGIN_ROOT, js_facts, shipped_payload

ASSETS = PLUGIN_ROOT / "browser"


def _github_slug(heading: str) -> str:
    s = heading.strip().lower()
    s = re.sub(r"[`*_~]", "", s)
    s = re.sub(r"[^a-z0-9\s-]", "", s)
    return re.sub(r"\s+", "-", s)


def test_each_owner_in_the_question_index_is_exported_by_its_module():
    text = (ASSETS / "runtime" / "AGENTS.md").read_text()
    index = text.split("### One answer for each question", 1)[1].split("\n### ", 1)[0]
    rows = [
        line.split("|")[2]
        for line in index.splitlines()
        if line.startswith("| ") and not line.startswith(("| ---", "| Question"))
    ]
    named = [
        [code.split("(")[0] for code in re.findall(r"`([^`]+)`", owner)]
        for owner in rows
    ]
    owned = [
        (names[0], names[1:]) for names in named if names and names[0].endswith(".js")
    ]
    assert owned, "the question index lists no owners"
    modules = sorted({ASSETS / "runtime" / module for module, _ in owned})
    exported = json.loads(js_facts("exports", modules))
    missing = [
        f"{module} {name}"
        for module, names in owned
        for name in names
        if name not in exported[str(ASSETS / "runtime" / module)]["names"]
        and not name.startswith("$")
    ]
    assert not missing, (
        f"the question index names owners its modules don't export: {missing}"
    )


def test_every_agents_contents_index_matches_its_headings():
    indexed = [
        path
        for path in shipped_payload()
        if path.name == "AGENTS.md"
        and "\n## Contents\n" in path.read_text(encoding="utf-8")
    ]
    assert indexed, "no AGENTS.md with a Contents index found"
    for path in indexed:
        text = path.read_text(encoding="utf-8")
        contents_block = text.split("\n## Contents\n", 1)[1].split("\n## ", 1)[0]
        listed = [
            (len(m.group(1)) // 2 + 2, m.group(2), m.group(3))
            for line in contents_block.splitlines()
            if (m := re.match(r"^( *)- \[(.+)\]\(#([^)]+)\)$", line))
        ]
        actual = []
        for line in text.splitlines():
            if line.startswith("## ") and line.strip() != "## Contents":
                title = line[3:].strip()
                actual.append((2, title, _github_slug(title)))
            elif line.startswith("### "):
                title = line[4:].strip()
                actual.append((3, title, _github_slug(title)))
        assert listed == actual, (
            f"stale Contents index in {path.relative_to(PLUGIN_ROOT)}"
        )
