"""The sixteen pages a second family reads, in sample/CODE/, with nothing that says which side a page is from."""
import json
import shutil
import sys
from pathlib import Path

HERE = Path(__file__).parents[1]
sys.path.insert(0, str(HERE / "kit"))
import check  # noqa: E402
import order  # noqa: E402

work, _ = check.places("today")
for code in order.sample():
    out = HERE / "sample" / code
    out.mkdir(parents=True, exist_ok=True)
    page = json.loads((work / "pages" / f"{code}.json").read_text())
    (out / "at-rest.txt").write_text(check.numbered(page["lines"]) + "\n")
    (out / "after-each-control.txt").write_text((check.told(page["sweep"], limit=10**7) or "The page has no control to set.") + "\n")
    for i, shot in enumerate(sorted((work / "pictures" / code).glob("page-*.jpg")), 1):
        shutil.copy(shot, out / f"picture-{i}.jpg")
    check.material(order.CODES[code][1].rsplit("-", 1)[0], out / "material")
    print(code, sorted(p.name for p in out.iterdir()))
rules = check.RULES
(HERE / "sample/README.md").write_text(f"""# Sixteen pages to check

Each folder holds one page that an assistant made for the person whose request is in `material/request.md`.

- `at-rest.txt`: every word of the page as it opened, its folded parts open, a line at a time. What stands in [ ] is a control, with its number.
- `after-each-control.txt`: each control set to other values, one at a time, from the page as it opened. `-` is a line that went and `+` one that came. Every other line stood unchanged beside them, so a sentence that was about the old value may have stopped being true.
- `picture-N.jpg`: the page as it opened, top to bottom.
- `material/`: the request, the files that came with it, `facts.txt` with the figures worked out by script, and `work.py`, whose functions work them for other settings.

List every claim that is false, by these rules.

{rules}
""")
