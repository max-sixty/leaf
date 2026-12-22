"""Two Leaf copies at one page protocol read one page whose source nobody touches.

A manifest digests facts the reading Leaf derives (each file's MIME type, the
"executable" digest, the discovered entries), so two copies that derive one of them
differently each find the other's revision stale. The difference used here is real: the
standard library's type table under Python 3.13 and under 3.14, for a page holding a
YAML file. `requires-python` allows both, and uv picks one per installation.

Run with no arguments. Each read is a fresh process, as a hook or a command is."""

import os
import subprocess
import sys
from pathlib import Path

if len(sys.argv) > 1:
    import common  # noqa: F401 - sets the state home and the path

    from leaf.source import revision_artifact

    if sys.argv[2] == "3.13":
        for suffix in (".yaml", ".toml", ".docx", ".ogg", ".gz", ".glb"):
            for table in revision_artifact._STANDARD_TYPES.types_map:
                table.pop(suffix, None)
    else:
        revision_artifact._STANDARD_TYPES.add_type("application/yaml", ".yaml")
    from leaf.records.revisioning import activate_source

    print(activate_source(Path(sys.argv[1])))
    raise SystemExit

from common import fresh, html

page = fresh("two-leaves")
(page / "page").mkdir(exist_ok=True)
(page / "page/rows.yaml").write_text("a: 1\n")
(page / "index.html").write_text(html("<p id='p'>Words.</p>"))
for turn in range(4):
    for python in ("3.14", "3.13"):
        done = subprocess.run(
            [sys.executable, __file__, str(page), python],
            capture_output=True,
            text=True,
            env=os.environ,
        )
        print(
            f"read {turn + 1} by the Leaf on Python {python}:",
            done.stdout.strip() or done.stderr[-300:],
        )
from leaf.base.files import list_revisions

print("revisions now:", len(list_revisions(page)), "from one save")
