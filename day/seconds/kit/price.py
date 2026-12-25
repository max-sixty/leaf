"""What each visit's steps cost, in both accounts. `load()` gives the visits; each step has `machine` and `person` seconds, and `part`, 1 up to the last answer."""
import json
from pathlib import Path

HERE = Path(__file__).parents[1]
PRICES = json.loads((HERE / "prices.json").read_text())
INDEX = json.loads((HERE / "requests/index.json").read_text())
CAUSES = ["page's words", "scrolling", "opening", "Leaf's own surfaces", "writing", "waiting", "page's controls"]
OPENS = {"opener", "tab"}


def person(step, prices=PRICES):
    """Seconds by cause. The page's words and Leaf's are read at one price, and what is done to Leaf's surfaces is counted apart."""
    out = dict.fromkeys(CAUSES, 0.0)
    out["page's words"] = step["new"]["page_n"] * prices["word"]
    out["Leaf's own surfaces"] = step["new"]["leaf_n"] * prices["word"]
    do, args, target = step["do"], step["args"], step["target"] or {}
    acts = "Leaf's own surfaces" if target.get("leaf") else "page's controls"
    if step["windows"]:
        out["scrolling"] += max(prices["window_least"], step["windows"] * prices["window"])
    if step["trouble"] and do != "look" and not target:
        return out
    if do == "click":
        opened = target.get("kind") in OPENS or "closed" in target.get("state", "")
        if opened and acts == "page's controls":
            out["opening"] += prices["open"]
        else:
            out[acts] += prices["open"] if opened else prices["press"]
    elif do == "hover":
        out[acts] += prices["press"]
    elif do == "choose":
        out[acts] += 2 * prices["press"]
    elif do == "mark":
        out["writing"] += prices["drag"]
    elif do == "type":
        out["writing" if len(" ".join(args).split()) > 3 else "page's controls"] += len(" ".join(args).split()) * prices["typed_word"]
    elif do == "press":
        out["page's controls"] += prices["key"]
    elif do == "say":
        out["writing"] += prices["press"] + prices["key"] + len(" ".join(args).split()) * prices["typed_word"]
    elif do in ("reload", "back"):
        out["page's controls"] += prices["press"]
    elif do == "wait":
        out["waiting"] += min(float(args[0]) if args else 1, 20)
    out["waiting"] += max(0, step["settled_s"] - prices["settle_free"])
    return out


def load(folder="visits"):
    visits = []
    for path in sorted((HERE / folder).glob("*.json")):
        visit = json.loads(path.read_text())
        first = {"do": "open", "args": [], "target": None, "trouble": None, "new": visit["opened"], "windows": 0, "settled_s": 0, "t0": 0, "t1": 0}
        visit["steps"].insert(0, first)
        part, last = 1, 0.0
        # Said twice, as when a player first ran the brief's example as it stood, the last is the answer.
        given = max(i for i, s in enumerate(visit["steps"]) if s["do"] == "answers")
        facts = next(e["facts"] for e in INDEX if e["name"] == visit["request"])
        visit["answers"] = visit["steps"][given]["args"]
        visit["right"] = [a.strip().lower() == f["answer"] for a, f in zip(visit["answers"], facts)]
        for i, step in enumerate(visit["steps"]):
            step["part"] = part
            step["think"], step["tool"], last = step["t0"] - last, step["t1"] - step["t0"], step["t1"]
            step["machine"] = step["think"] + step["tool"]
            if i == given:
                part = 2
        visits.append(visit)
    return visits
