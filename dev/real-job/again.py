"""The person of a `page` job once more, who also has the words of the folder's files.

    uv run --frozen python dev/real-job/again.py RUN_DIRECTORY

`person/` of the first time is kept as `person-untold/`.
"""

import sys
from pathlib import Path

import page

run = Path(sys.argv[1]).resolve()
name, job = page.job_of(run)
folder = page.HERE / "pages" / name / "folder"
job["why"] += "".join(
    f"\n\nIn the folder you asked it from is your own `{file.name}`, which you wrote and know:"
    f"\n\n{file.read_text()}"
    for file in sorted(folder.iterdir())
)
page.job_of = lambda _run: (name, job)
if not (run / "person-untold").exists():
    (run / "person").rename(run / "person-untold")
page.do_job(run)
