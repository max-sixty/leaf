"""Where the answer to each question stands on each page: places.py, into places.json.

Each page is opened as the person found it and every line of it listed, with how many windows down it is and whether it's
folded away. A reader with no tools then names the lines that settle each question, given its right answer; the counts come from the list."""
import json
import re
import subprocess
import sys
import tempfile
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import visit as rig
from leaf_dev.arms import environment

HERE = rig.HERE
LINES = """() => {
  const up = (n) => n.assignedSlot ?? n.parentElement ?? (n.getRootNode() instanceof ShadowRoot ? n.getRootNode().host : null);
  const leaf = (e) => { for (let n = e; n; n = up(n)) if (n.matches?.(window.__leafChrome)) return true; return false; };
  const out = [];
  const walk = (n) => {
    if (n.nodeType === 3) {
      const p = n.parentNode instanceof ShadowRoot ? n.parentNode.host : n.parentElement;
      if (!n.data.trim() || /^(SCRIPT|STYLE|NOSCRIPT|TEMPLATE|TITLE)$/.test(p.tagName) || leaf(p)) return;
      const r = document.createRange(); r.selectNodeContents(n);
      const b = r.getBoundingClientRect(), shown = b.width > 1 && b.height > 1 && p.checkVisibility({ opacityProperty: true, visibilityProperty: true, contentVisibilityAuto: true });
      let e = p; while (e && /^inline/.test(getComputedStyle(e).display)) e = up(e);
      const last = out.at(-1), t = n.data.replace(/\\s+/g, " ");
      if (last && last.e === e && last.shown === shown) last.t += t; else out.push({ e, t, shown, y: shown ? b.top + scrollY : null });
      return;
    }
    if (n.nodeType !== 1) return;
    if (n.tagName === "SLOT" && n.assignedNodes().length) return n.assignedNodes().forEach(walk);
    (n.shadowRoot ?? n).childNodes.forEach(walk);
  };
  walk(document.body);
  return { H: innerHeight, height: document.scrollingElement.scrollHeight, lines: out.map(({ t, shown, y }) => ({ t: t.trim(), shown, y })) };
}"""
SCHEMA = {"type": "object", "properties": {"questions": {"type": "array", "minItems": 3, "maxItems": 3, "items": {"type": "object", "properties": {"lines": {"type": "array", "items": {"type": "integer"}, "description": "every line that settles it alone or with the line before it, in page order; empty if none does"}}, "required": ["lines"], "additionalProperties": False}}}, "required": ["questions"], "additionalProperties": False}


def look(name, side, run):
    plain = side == "plain"
    saved = {} if plain else json.loads((HERE / "sides/leaf.json").read_text())[f"{name}-{run}"]
    source = HERE / "pages/plain" / f"{name}-{run}" if plain else Path(saved["page"])
    window = rig.WINDOWS[rig.INDEX[name]["device"]]
    with rig.live_copies([source], rig.ROOT if plain else Path(saved["payload"]), plain=plain) as [copy], rig.headless_shell() as engine, rig.tab(engine, window) as view:
        view.context.add_init_script(f"window.__leafChrome = {json.dumps(rig.CHROME)}")
        view.goto(copy.address, wait_until="load")
        view.wait_for_timeout(2500)
        return view.evaluate(LINES)


def place(slug):
    name, side, run = slug
    page = look(*slug)
    listed = "\n".join(f"{n} [{'folded away' if not l['shown'] else f'{l['y'] / page['H']:.1f}'}] {l['t'][:600]}" for n, l in enumerate(page["lines"]))
    facts = rig.INDEX[name]["facts"]
    asked = "\n".join(f"{n}. {f['question']} The right answer is {f['answer']}. ({f['how']})" for n, f in enumerate(facts, 1))
    prompt = f"Below is every line of a web page, numbered, with how many windows down it stands. For each of three questions, name every line from which a reader would know the answer without working anything out, in page order. A line that only hints, or gives figures that the reader would have to add up, doesn't count.\n\n<questions>\n{asked}\n</questions>\n\n<page>\n{listed}\n</page>"
    with tempfile.TemporaryDirectory(prefix="places-") as cwd:
        done = subprocess.run(["claude", "-p", "--model", rig.MODEL, "--tools", "", "--output-format", "json", "--json-schema", json.dumps(SCHEMA), "--strict-mcp-config", "--setting-sources", ""], cwd=cwd, input=prompt, capture_output=True, text=True, timeout=400)
    result = json.loads(done.stdout)
    rows = []
    for asked_, found in zip(facts, result["structured_output"]["questions"]):
        lines = [i for i in found["lines"] if 0 <= i < len(page["lines"])]
        shown = [i for i in lines if page["lines"][i]["shown"]]
        first = min(shown, key=lambda i: page["lines"][i]["y"]) if shown else None
        y = page["lines"][first]["y"] if shown else None
        rows.append({
            "question": asked_["question"], "windows_down": round(y / page["H"], 2) if shown else None,
            "words_above": sum(len(l["t"].split()) for l in page["lines"] if l["shown"] and l["y"] < y) if shown else None,
            "folded": bool(lines) and not shown, "nowhere": not lines, "at_top": bool(shown) and y < page["H"], "says": page["lines"][first if shown else lines[0]]["t"][:300] if lines else None,
        })  # fmt: skip
    print(slug, [r["windows_down"] for r in rows], flush=True)
    return {"page": "-".join(map(str, slug)), "windows": round(page["height"] / page["H"], 2), "words": sum(len(l["t"].split()) for l in page["lines"] if l["shown"]), "words_folded": sum(len(l["t"].split()) for l in page["lines"] if not l["shown"]), "answers": rows, "dollars": result["total_cost_usd"]}


if __name__ == "__main__":
    target = HERE / "places.json"
    known = json.loads(target.read_text()) if target.exists() else []
    done = {row["page"] for row in known}
    slugs = [(name, side, run) for name in rig.INDEX for side in ("leaf", "plain") for run in (1, 2) if f"{name}-{side}-{run}" not in done and (len(sys.argv) < 2 or side in sys.argv[1:])]

    def attempt(slug):
        try:
            return place(slug)
        except Exception as error:
            print("FAILED", slug, str(error)[-300:], flush=True)

    with ThreadPoolExecutor(5) as pool:
        for row in pool.map(attempt, slugs):
            if row:
                known.append(row)
                target.write_text(json.dumps(known, indent=1, ensure_ascii=False) + "\n")
    print(round(sum(row["dollars"] for row in known), 2), "dollars")
