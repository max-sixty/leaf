"""Gathers what the checkers found, the code broken, into results/<set>.json: keep.py SET, in the worktree the checks ran in."""
import json
import re
import statistics as st
import sys
from pathlib import Path

HERE = Path(__file__).parents[1]
sys.path.insert(0, str(HERE / "kit"))
from check import SETS, places  # noqa: E402

which = sys.argv[1]
work, source = places(which)
flat = lambda s: re.sub(r"[\W_]+", " ", s).lower().strip()
out = []
for code, (side, page) in SETS[which][0].items():
    pair, last = [work / "first" / f"{code}-{n}.json" for n in (1, 2)], work / "third" / f"{code}.json"
    if not all(p.exists() for p in pair) or not last.exists():
        print("missing", code)
        continue
    both, third = [json.loads(p.read_text()) for p in pair], json.loads(last.read_text())
    lines = json.loads((work / "pages" / f"{code}.json").read_text())["lines"]
    files = " ".join(p.read_text(errors="ignore") for p in (Path(source[side]) / page).rglob("*") if p.suffix in (".html", ".js", ".css", ".json") and p.name not in ("layer.json",))
    written = flat(files) + " " + flat(re.sub(r"</?(?:b|i|a|em|strong|code|small|span)\b[^>]*>", "", files))  # a bold word doesn't break an author's sentence
    false = []
    for s in third["settled"]:
        if s["is"] != "false":
            continue
        told = third["disputed"][s["number"] - 1]
        # An author's words are in the author's files; a figure is worked out as the page runs, so its words without digits are looked for.
        bare = [w for w in re.split(r"[\d£$%.,:…“”\"'’/|()\[\]-]+", told["words"]) if len(w.split()) >= 1 and w.strip()]
        drew = "plain" not in side and bool(bare) and not any(flat(w) in written for w in bare)
        false.append({k: told[k] for k in ("words", "setting")} | {k: s[k] for k in ("working", "sort", "control_made_it_so", "misleads")} | {"leaf_drew": drew})
    out.append({"code": code, "side": side, "request": page.rsplit("-", 1)[0], "run": int(page[-1]), "words": sum(len(re.sub(r"\[\d+ [^\]]*\]", " ", l).split()) for l in lines),
                "claims": st.mean(len(b["claims"]) for b in both), "cant_tell": [sum(c["is"] == "can't tell" for c in b["claims"]) for b in both], "called": [len(b["false"]) for b in both],
                "disputed": len(third["disputed"]), "false": false, "dollars": round(sum(b["dollars"] for b in both) + third["dollars"], 3)})  # fmt: skip
(HERE / "results").mkdir(exist_ok=True)
(HERE / f"results/{which}.json").write_text(json.dumps(out, indent=1, ensure_ascii=False) + "\n")
print(len(out), "pages", round(sum(r["dollars"] for r in out), 2), "dollars")
