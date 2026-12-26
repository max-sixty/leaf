"""The pages by code, and where each is kept while it's checked: `.tmp/false/named` of the worktree the pages were written in."""
import json
import random
import re
import string
import sys
from pathlib import Path

HERE = Path(__file__).parents[1]
sys.path.insert(0, str(HERE.parent / "false/kit"))
sys.path.append(str(Path(__file__).parent))
import desk  # noqa: E402

from leaf_dev import ROOT  # noqa: E402

SEED = 20261227
REQUESTS = json.loads((HERE / "requests/index.json").read_text())
desk.PHONES |= {r["name"] for r in REQUESTS if r["device"] == "phone"}
_names = sorted(r["name"] for r in REQUESTS)
random.Random(SEED).shuffle(_names)
ONE, TWO = _names[:4], _names[4:]
SIDES = ("today", "named")
WORK = ROOT / ".tmp/false/named"


def _codes():
    rng, known = random.Random(SEED + 1), {}
    for part in (ONE, TWO):
        pages = [(side, f"{request}-{run}") for request in part for run in (1, 2) for side in SIDES]
        rng.shuffle(pages)
        for page in pages:
            while (code := "".join(rng.choices(string.ascii_uppercase, k=4))) in known or re.search("[AEIOU]", code):
                pass
            known[code] = page
    return known


ALL = _codes()
CODES = {c: p for c, p in ALL.items() if (WORK / "prep" / p[0] / p[1]).is_dir()} or ALL


def prepared(side, page):
    return WORK / "prep" / side / page


def flat(text):
    return re.sub(r"[^a-z0-9£$%]+", " ", text.lower()).strip()


def sentences(code):
    """What a reader of the sheet is given: the sentences no setting moved, but for the request's own words, a control's own label and lines under five words."""
    page = json.loads((WORK / "moves" / f"{code}.json").read_text())
    given = flat((HERE / "requests" / f"{ALL[code][1].rsplit('-', 1)[0]}.md").read_text())
    labels = {flat(s["label"]) for s in page["settings"]} | {flat(s["says"]) for s in page["settings"]}
    out = []
    for each in page["never changed"]:
        words = flat(each["words"])
        if len(words.split()) < 5 or words in given or any(words == label or (len(label) > 20 and words.startswith(label)) for label in labels):
            continue
        out.append(desk.masked(each["words"][:400]))
    return out
