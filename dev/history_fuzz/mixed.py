"""Mixed histories: random ones that put every condition the other players tried apart into
one, played on the Leaf that `mixed.sh` checks out. `mixed.md` says how it works.

    python dev/history_fuzz/mixed.py --leaf TREE[,TREE] --histories 60 --seed 1 --jobs 4 --out DIR
    python dev/history_fuzz/mixed.py --leaf TREE --replay FILE [--times 3] [--shrink 120]"""

import argparse
import json
import multiprocessing
import os
import random
import re
import shutil
import signal
import sys
import tempfile
import time
import traceback
from collections import Counter
from contextlib import suppress
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))

STEPS = {"act": 11, "both": 4, "asleep": 2, "dropped": 2, "refused": 2, "clash": 1, "keys": 1, "aimed": 2, "undone": 2, "digits": 1, "agent": 2, "undo": 1, "trouble": 2, "reload": 1, "rest": 2}
STATE: dict = {}
# What a history did, among the lines it says.
ACT = re.compile(r" (types|presses|ends|trouble:|the agent writes:|loads the page) ?")


def generate(seed):
    rng = random.Random(seed)
    from mixed_page import DRAWN, PARTS, PLACE

    devices = []
    for _ in range(2 if rng.random() < 0.7 else 1):
        engine = rng.choice(["chromium", "firefox", "webkit"])
        devices.append([engine, rng.choices(["mouse", "touch", "keys"], [5, 3, 2])[0]])
    parts = rng.sample(list(PARTS), rng.randint(3, 6))
    ids = {"letter": "dr", "form": "pg", "table": "rows", "board": "bd", "said": "s1", "file": "ed", **DRAWN}
    if "file" not in parts and rng.random() < 0.34:
        # The file editor is new, so half the pages have one.
        parts.append("file")
    about = "file" if "file" in parts and rng.random() < 0.5 else rng.choice(parts)
    hot = ids.get(about) or rng.choice([q for q, part in PLACE.items() if part == about])
    if rng.random() < 0.15:
        hot = "p1"
    steps = [[rng.choices(list(STEPS), list(STEPS.values()))[0], [rng.randrange(10**6) for _ in range(24)]] for _ in range(rng.randint(8, 16))]
    if rng.random() < 0.6:
        steps.insert(0, ["thread", [rng.randrange(10**6) for _ in range(24)]])
    return {"player": "mixed", "seed": seed, "setup": {"devices": devices, "parts": parts, "hot": hot}, "steps": steps}


def browsers(engine):
    """The browser of an engine that this worker keeps."""
    from playwright.sync_api import sync_playwright

    if "playwright" not in STATE:
        STATE["playwright"] = sync_playwright().start()
    if engine not in STATE or not STATE[engine].is_connected():
        STATE[engine] = getattr(STATE["playwright"], engine).launch()
    return STATE[engine]


def drop():
    with suppress(Exception):
        STATE["playwright"].stop()
    STATE.clear()


def play(history):
    """Play a history through, and say how it ended."""
    from mixed_play import Play, Stop

    root = Path(tempfile.mkdtemp(prefix="mx", dir="/tmp")).resolve()
    began, h, result = time.monotonic(), None, {"history": history, "rule": None, "at": None}

    def late(*_):
        raise TimeoutError("the history takes too long")

    signal.signal(signal.SIGALRM, late)
    signal.alarm(300)
    n = -1
    try:
        h = Play(root / "w", history["setup"], browsers)
        h.start()
        for n, (name, numbers) in enumerate([*history["steps"], ["rest", []]]):
            h.say(f"-- {n} {name}")
            h.step(name, numbers)
    except Stop as stop:
        result.update(rule=stop.rule, at=n, what=json.loads(json.dumps(stop.what, default=str)))
    except BaseException as error:  # noqa: BLE001 the player's own trouble is told apart
        if isinstance(error, KeyboardInterrupt):
            raise
        result.update(rule="player: " + re.sub(r"\s+", " ", str(error))[:90], at=n, what=[traceback.format_exc()[-2500:]])
        result["drop"] = isinstance(error, TimeoutError) or "closed" in str(error)
    finally:
        signal.alarm(0)
        if h:
            result.update(counts=dict(h.counts), log=h.log, typed=h.typed, errors=[e for d in h.devices for e in d.errors])
            with suppress(Exception):
                h.close()
        shutil.rmtree(root, ignore_errors=True)
        if result.pop("drop", False):
            drop()
    result["seconds"] = round(time.monotonic() - began, 1)
    if result["rule"]:
        plain = lambda what: json.loads(json.dumps(what, default=str))
        faults = [named(x.rule, plain(x.what)) for x in (h.found if h else [])] or [named(result["rule"], result["what"])]
        result.update(fault=faults[0], faults=sorted(set(faults)))
    return result


def named(rule, what):
    """A fault by its rule and by what it was that met."""
    entry = next((x for x in what if isinstance(x, dict) and "place" in x), None)
    owed = next((x for x in what if isinstance(x, dict) and "press" in x), None)
    if entry:
        return f"{rule}: {entry['kind']}, {entry.get('cause') or entry['trouble']}"
    if owed:
        return f"{rule}: {owed['press']}, {owed['trouble']}"
    return rule


def shrink(history, rule, budget):
    """The same fault with fewer steps, then fewer devices and parts."""
    until, best = time.monotonic() + budget, history

    def holds(steps, setup=None):
        nonlocal best
        if time.monotonic() > until:
            return False
        tried = {**best, "steps": steps, "setup": setup or best["setup"]}
        result = play(tried)
        if result["rule"] != rule:
            return False
        best = {**tried, "steps": steps[: result["at"] + 1] if result["at"] < len(steps) else steps}
        return True

    size = max(1, len(best["steps"]) // 2)
    while time.monotonic() < until:
        at, shorter = 0, False
        while at < len(best["steps"]) and time.monotonic() < until:
            steps = best["steps"][:at] + best["steps"][at + size :]
            if holds(steps):
                shorter = True
            else:
                at += size
        if size == 1 and not shorter:
            break
        size = max(1, size // 2)
    return best


def slug(words):
    return re.sub(r"[^a-z0-9]+", "-", words.lower()).strip("-")[:80]


def one(task):
    seed, out, budget = task
    signal.signal(signal.SIGINT, signal.SIG_IGN)
    history = generate(seed)
    result = play(history)
    if result["rule"] and not result["rule"].startswith("player"):
        steps = result["history"]["steps"][: result["at"] + 1] if result["at"] < len(history["steps"]) else history["steps"]
        result["history"] = {**history, "steps": steps}
        path = out / "stopped" / f"{slug(result['fault'])}-{seed}.json"
        path.write_text(json.dumps(result, indent=1))
        # Two of a kind are enough to shrink: the rest are kept as they were played.
        if budget and len(list(path.parent.glob(slug(result["fault"]) + "-*.json"))) <= 2:
            result["history"] = {**shrink(result["history"], result["rule"], budget), "rule": result["rule"]}
            path.write_text(json.dumps(result, indent=1))
    elif result["rule"]:
        (out / "player" / f"{seed}.json").write_text(json.dumps(result, indent=1))
    acts = [re.sub(r"[0-9a-f]{8}", "id", line.split(maxsplit=1)[1]) for line in result.pop("log", None) or [] if ACT.search(line)]
    line = {"seed": seed, "outcome": "passed", "acts": acts}
    if result["rule"]:
        judged = not result["rule"].startswith("player")
        kept = f"stopped/{path.name}" if judged else f"player/{seed}.json"
        line.update(outcome="failed" if judged else "not judged", kinds=result["faults"] if judged else [result["rule"]], history=kept)
    with open(out / "seeds.jsonl", "a") as f:
        f.write(json.dumps(line) + "\n")
    with open(out / "results.jsonl", "a") as f:
        f.write(json.dumps(result) + "\n")
    return result


def table(results, out, seconds):
    counts, faults, own = Counter(), {}, Counter()
    met: Counter = Counter()
    for r in results:
        counts.update(r.get("counts") or {})
        met.update((r.get("counts") or {}).keys())
        if r["rule"] and r["rule"].startswith("player"):
            own[r["rule"]] += 1
        elif r["rule"]:
            for fault in r["faults"]:
                faults.setdefault(fault, []).append(r)
    steps = sum(len(r["history"]["steps"]) for r in results)
    lines = [f"{len(results)} histories, {steps} steps, {seconds / 60:.0f} minutes, {len(results) / max(seconds, 1) * 3600:.0f} histories an hour", ""]
    lines += ["| what came up | times | histories |", "| --- | --- | --- |"]
    lines += [f"| {k} | {n} | {met[k]} |" for k, n in sorted(counts.items())]
    lines += ["", "| fault | histories | shortest that shows it |", "| --- | --- | --- |"]
    for fault, rs in sorted(faults.items(), key=lambda x: -len(x[1])):
        best = min(rs, key=lambda r: len(r["history"]["steps"]))
        lines.append(f"| {fault} | {len(rs)} | {out}/stopped/{slug(best['fault'])}-{best['history']['seed']}.json ({len(best['history']['steps'])} steps) |")
    if not faults:
        lines.append("| none | 0 | |")
    if own:
        lines += ["", "The player's own troubles, which say nothing of Leaf:"] + [f"- {n} × {k}" for k, n in own.items()]
    return "\n".join(lines)


def compare(one, other):
    """How far two runs of the same seeds agree, and which seeds ended otherwise."""
    runs = [{r["seed"]: r for r in map(json.loads, (d / "seeds.jsonl").read_text().splitlines())} for d in (one, other)]
    seeds = sorted(runs[0].keys() & runs[1].keys())
    ends = lambda r: (r["outcome"], r.get("kinds"))
    same = [s for s in seeds if runs[0][s]["acts"] == runs[1][s]["acts"]]
    first = lambda a, b: next((n for n, (x, y) in enumerate(zip(a, b)) if x != y), min(len(a), len(b)))
    shared = sum(first(runs[0][s]["acts"], runs[1][s]["acts"]) for s in seeds)
    acts = sum(max(len(r[s]["acts"]) for r in runs) for s in seeds)
    differ = [s for s in seeds if ends(runs[0][s]) != ends(runs[1][s])]
    print(f"{len(seeds)} seeds in both: {len(same)} did the same acts throughout, and {shared} of {acts} acts came before the first that differed")
    print(f"{len(seeds) - len(differ)} ended alike")
    for s in differ:
        print(f"seed {s}:", " | ".join(f"{r[s]['outcome']} {'; '.join(r[s].get('kinds', []))} {r[s].get('history', '')}".strip() for r in runs))


def main():
    ask = argparse.ArgumentParser()
    ask.add_argument("--leaf", help="the Leaf to play, and one to update to, with a comma between")
    ask.add_argument("--histories", type=int, default=60)
    ask.add_argument("--seed", type=int, default=1)
    ask.add_argument("--jobs", type=int, default=4)
    ask.add_argument("--out", type=Path)
    ask.add_argument("--shrink", type=int, default=120)
    ask.add_argument("--replay", type=Path)
    ask.add_argument("--times", type=int, default=1)
    ask.add_argument("--compare", nargs=2, type=Path, metavar="DIR", help="say how two runs of the same seeds differ")
    options = ask.parse_args()
    if options.compare:
        return compare(*options.compare)
    if options.leaf:
        os.environ["MIXED_LEAF"] = ",".join(str(Path(p).resolve()) for p in options.leaf.split(","))
    if options.replay:
        saved = json.loads(options.replay.read_text())
        history, stopped = saved.get("history", saved), 0
        for _ in range(options.times):
            result = play(history)
            print("\n".join(result.get("log") or []))
            print("STOPPED" if result["rule"] else "HELD", result["rule"] or "", json.dumps(result.get("what"), indent=1) if result["rule"] else "", flush=True)
            stopped += bool(result["rule"])
        print(f"{stopped} of {options.times}")
        drop()
        sys.exit(bool(stopped))
    out = (options.out or Path(tempfile.mkdtemp(prefix="mixed-"))).resolve()
    for name in ("stopped", "player"):
        (out / name).mkdir(parents=True, exist_ok=True)
    for name in ("seeds.jsonl", "results.jsonl"):
        # Another run into the same folder starts these files again.
        (out / name).unlink(missing_ok=True)
    began, results = time.monotonic(), []
    tasks = [(options.seed + n, out, options.shrink) for n in range(options.histories)]
    with multiprocessing.get_context("spawn").Pool(options.jobs) as pool:
        for result in pool.imap_unordered(one, tasks):
            results.append(result)
            print(f"{len(results)}/{len(tasks)} seed {result['history']['seed']} {result['seconds']} s {'; '.join(result.get('faults') or ['held'])}", flush=True)
            (out / "table.md").write_text(table(results, out, time.monotonic() - began))
    print((out / "table.md").read_text())
    sys.exit(any(r["rule"] and not r["rule"].startswith("player") for r in results))


if __name__ == "__main__":
    main()
