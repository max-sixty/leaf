"""One page open in a browser, for a checker who mustn't know what made it: everything folded is opened, every word is read, controls are pressed and set.

`Desk` holds a disposable copy of the page. `sweep` sets each control to two other values (one where it has only one) and keeps
the words that changed, going back to the page as it opened between one control and the next."""
import base64
import datetime as dt
import difflib
import json
import os
import re
import time
from contextlib import ExitStack
from pathlib import Path

from leaf_dev import ROOT, plain_html
from leaf_dev.browser import WINDOWS, headless_shell, tab
from leaf_dev.serving import live_copies

READER = (Path(__file__).parent / "reader.js").read_text()
# Leaf's own bar, icon, panel and cards: its runtime's surfaces, and the marks it seats in the page's margin.
CHROME = ".lf-chrome, [data-lf-runtime], .lf-floating-panel, lf-leaf-icon, .lf-margin-projection, .lf-margin-preview, .lf-anchored-comment-box, .lf-writing-beacon, .lf-margin-bars, .lf-drawings, button[data-lf-gen]:has(> svg[data-lf-icon='comment'])"
COVER = "(() => { const s = new CSSStyleSheet(); s.replaceSync(%s); document.adoptedStyleSheets = [...document.adoptedStyleSheets, s]; window.print = () => {}; })()"
HIDE = f":is({CHROME}) {{ visibility: hidden !important; pointer-events: none !important; }} html[data-lf-live] {{ --lf-rail: 0px !important; }}"
MASK = [(re.compile(r"\bLeaf\b(?!let)"), "the page"), (re.compile(r"\bClaude\b"), "the assistant")]
PHONES = {"dog-pills", "raised-beds", "cabin-split", "dads-train"}


class Fresh(plain_html.StaticHandler):
    def end_headers(self):
        self.send_header("Cache-Control", "no-store")
        super().end_headers()


plain_html.StaticHandler = Fresh


def masked(text):
    for was, now in MASK:
        text = was.sub(now, text)
    return text


class Desk:
    def __init__(self, source: Path, plain: bool, request: str, *, numbers=None, chrome=False):
        self.source, self.plain, self.window, self.chrome = source, plain, WINDOWS["phone" if request in PHONES else "desktop"], chrome
        self.numbers, self.notes = numbers if numbers is not None else {}, []
        self.engine = None

    def __enter__(self):
        self.whole = ExitStack().__enter__()
        self.engine = self.whole.enter_context(headless_shell())
        self.stack = None
        self.fresh()
        return self

    def __exit__(self, *error):
        self.stack.__exit__(None, None, None)
        self.whole.__exit__(None, None, None)

    def fresh(self):
        """A new copy of the page in a new window, everything folded opened."""
        if self.stack:
            self.stack.__exit__(None, None, None)
        self.stack = ExitStack().__enter__()
        [copy] = self.stack.enter_context(live_copies([self.source], ROOT, plain=self.plain))
        self.copy = copy
        self.view = self.stack.enter_context(tab(self.engine, self.window, motion="reduce"))
        self.view.context.grant_permissions(["clipboard-read", "clipboard-write"])
        self.view.on("dialog", lambda d: (self.notes.append(f'(the browser asked: "{d.message}"; answered yes)'), d.accept()))
        self.view.context.on("page", lambda p: self.notes.append("(a new tab opened)"))
        if not self.chrome:
            self.view.context.add_init_script(COVER % json.dumps(HIDE))
        self.view.goto(copy.address, wait_until="load")
        self.settle(700 if self.plain else 1500)
        self.open_all()
        self.last = self.read()

    def settle(self, ms=0):
        self.view.wait_for_timeout(ms)
        was, same = None, 0
        for _ in range(40):
            now = self.view.evaluate("document.body.innerText.length + '|' + document.scrollingElement.scrollHeight + '|' + document.body.innerText")
            same = same + 1 if now == was else 0
            if same >= 2:
                return
            was = now
            self.view.wait_for_timeout(60)

    def read(self):
        said = self.view.evaluate(READER.strip(), {"numbers": self.numbers, "hidden": None if self.chrome else CHROME})
        self.numbers.update(said["numbers"])
        said["lines"] = [masked(l) if not self.chrome else l for l in said["lines"]]
        return said

    def open_all(self):
        """Open every disclosure, those inside others too. Tabs are controls, pressed in the sweep."""
        for _ in range(4):
            shut = self.view.evaluate("""(hidden) => { let n = 0; const deep = (r) => { for (const e of r.querySelectorAll('*')) { if (e.shadowRoot) deep(e.shadowRoot); if (e.closest(hidden)) continue;
                if (e.tagName === 'DETAILS' && !e.open) { e.removeAttribute('name'); e.open = true; n++; } } }; deep(document); return n; }""", CHROME)
            for handle in self.view.query_selector_all("[aria-expanded=false]:not(select):not([role=combobox]):not([aria-haspopup])"):
                if handle.is_visible() and not handle.evaluate("(e, h) => !!e.closest(h) || e.closest('details') && e.tagName === 'SUMMARY'", CHROME):
                    try:
                        handle.click(timeout=800)
                        shut += 1
                    except Exception:
                        pass
            if not shut:
                break
            self.settle(150)

    def control(self, n):
        found = next((c for c in self.last["controls"] if c["n"] == n), None)
        if not found:
            raise ValueError(f"no control {n} is on the page now")
        self.read()
        return found, self.view.evaluate_handle("(n) => window.__els.get(n)", n).as_element()

    def do(self, n, value=None, times=1):
        """Press control `n`, or set it; the lines that then differ."""
        control, handle = self.control(n)
        if "greyed out" in control["state"]:
            raise ValueError(f"control {n} is greyed out")
        for _ in range(times):
            if value is None:
                try:
                    handle.scroll_into_view_if_needed(timeout=800)
                    handle.click(timeout=1200)
                except Exception:
                    handle.evaluate("e => (e.labels?.[0] ?? e).click()")
            elif control["options"] is not None:
                want = next((i for i, o in enumerate(control["options"]) if o == value), None)
                want = want if want is not None else next((i for i, o in enumerate(control["options"]) if value.lower() in o.lower()), None)
                if want is None:
                    raise ValueError(f"it offers {control['options']}")
                handle.select_option(index=want)
            elif control["type"] in ("range", "color"):
                handle.evaluate("(e, v) => { const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set; set.call(e, v); e.dispatchEvent(new Event('input', {bubbles: true, composed: true})); e.dispatchEvent(new Event('change', {bubbles: true, composed: true})); }", value)
            else:
                handle.fill(value, timeout=2000)
                handle.evaluate("e => e.dispatchEvent(new Event('change', {bubbles: true}))")
                if control["tag"] == "input":
                    handle.press("Tab")
            if control["kind"] in ("button", "radio", "checkbox", "tab", "option", "switch"):  # leave it, as a reader's eye does
                self.view.evaluate("document.activeElement?.blur()")
                self.view.mouse.move(1, 1)
            self.settle(120)
        self.open_all()
        before, self.last = self.last, self.read()
        notes, self.notes = self.notes, []
        return notes + changed(before["lines"], self.last["lines"])

    def pictures(self, folder: Path, stem: str, most=4):
        """The whole page in up to `most` pictures, top first."""
        width, height = self.window.size[0], self.view.evaluate("document.scrollingElement.scrollHeight")
        tall = max(1100 if width > 600 else 1700, -(-height // most))
        devtools = self.view.context.new_cdp_session(self.view)
        out = []
        for i in range(min(most, -(-height // tall))):
            clip = {"x": 0, "y": i * tall, "width": width, "height": min(tall, height - i * tall), "scale": 1 if tall < 1800 else 1800 / tall}
            data = devtools.send("Page.captureScreenshot", {"format": "jpeg", "quality": 72, "clip": clip, "captureBeyondViewport": True})["data"]
            path = folder / f"{stem}-{i + 1}.jpg"
            path.write_bytes(base64.b64decode(data))
            out.append(path)
        return out


def changed(before, after):
    out = []
    for op, a, b, c, d in difflib.SequenceMatcher(None, before, after, autojunk=False).get_opcodes():
        if op != "equal":
            out += [f"- {l}" for l in before[a:b]] + [f"+ {l}" for l in after[c:d]]
    return out


def other_values(c):
    """Two values other than the one it holds, as a person might try; one for a tick."""
    v, kind = c["value"].strip(), c["type"]
    if c["options"] is not None:
        rest = [o for o in c["options"] if o != v]
        return rest[:1] + rest[-1:] if len(rest) > 1 else rest
    if kind == "date":
        day = dt.date.fromisoformat(v) if v else dt.date(2027, 1, 11)
        return [str(day + dt.timedelta(n)) for n in (1, 7)]
    clock = re.fullmatch(r"(\d\d?):(\d\d)", v)
    if kind == "time" or clock:
        m = int(clock[1]) * 60 + int(clock[2]) if clock else 120
        return [f"{(m + n) % 1440 // 60:02d}:{(m + n) % 1440 % 60:02d}" for n in (45, -60)]
    if kind in ("number", "range") or re.fullmatch(r"[£$]?[\d,]+(\.\d+)?", v):
        x = float(re.sub(r"[£$,]", "", v)) if v else 0.0
        step = float(c["step"]) if re.fullmatch(r"[\d.]+", c["step"]) else 1.0
        low, high = (float(c[k]) if re.fullmatch(r"-?[\d.]+", c[k]) else None for k in ("min", "max"))
        far = max(step, round(abs(x) * .25 / step) * step)
        got = []
        for y in (x + far, x - far, x + 2 * far, x - 2 * far):
            y = min(high, y) if high is not None else y
            y = max(low if low is not None else (0 if x >= 0 else y), y)
            text = f"{y:.4f}".rstrip("0").rstrip(".")
            if abs(y - x) > 1e-9 and text not in got:
                got.append(text)
        return got[:2]
    return []


def sweep(desk: Desk, most=60):
    """Each control's other values and the words that change; and the words of the page as it opens."""
    base, began = desk.last, time.monotonic()
    rows, left_out = [], []
    todo = [c for c in base["controls"] if "greyed out" not in c["state"]]
    seen_groups = {}
    done = {c["n"] for c in base["controls"]}
    late = 0
    while todo and len(rows) < most:
        c = todo.pop(0)
        if c["kind"] == "opener" or c["kind"] == "link" or (c["kind"] == "button" and re.search(r"^(print|download)\b", c["name"], re.I)):
            continue
        typed = c["options"] is not None or c["tag"] in ("input", "textarea", "div", "span", "p") and c["type"] not in ("checkbox", "radio", "button", "submit") and c["kind"] not in ("button", "tab", "radio", "option", "checkbox", "switch", "menuitem", "link")
        if c["kind"] == "radio" and c["group"]:  # one choice of several is one control: two of its other values
            others = [o["n"] for o in base["controls"] if o["group"] == c["group"] and o["kind"] == "radio" and "on" not in o["state"].split(",")]
            if c["n"] not in (others[:1] + others[-1:]):
                continue
        tries = other_values(c) if typed else [None] if c["kind"] in ("radio", "tab", "checkbox", "option", "switch") else [None, None]
        if not tries:
            left_out.append(c["n"])
            continue
        got = []
        for value in tries:
            try:
                got.append({"value": value, "changed": desk.do(c["n"], value)})
            except Exception as error:
                got.append({"value": value, "trouble": str(error).split("\n")[0][:200]})
        if os.environ.get("DESK_LOG"):
            print(round(time.monotonic() - began, 1), c["n"], c["kind"], c["name"][:40], tries, flush=True)
        rows.append({"n": c["n"], "kind": c["kind"], "name": c["name"], "was": c["value"] or c["state"], "tries": got})
        for new in desk.last["controls"]:  # a control that only this one shows, such as another tab's
            if new["n"] not in done and late < 12:
                done.add(new["n"])
                late += 1
                rows[-1].setdefault("brings", []).append(new["n"])
        # Back to the page as it opened: put a value back where that brings the same words, else open it anew.
        if desk.last["lines"] != base["lines"] or not desk.plain:
            was_on = next((o["n"] for o in base["controls"] if o["kind"] == c["kind"] and c["group"] and o["group"] == c["group"] and "on" in o["state"].split(",")), None)
            back = (c["n"], c["value"]) if typed and c["value"] else (c["n"], None) if c["kind"] in ("checkbox", "switch") else (was_on, None) if was_on else None
            if back and desk.last["lines"] != base["lines"]:
                try:
                    desk.do(*back)
                except Exception:
                    pass
            if desk.last["lines"] != base["lines"]:
                desk.fresh()
                if desk.last["lines"] != base["lines"]:
                    rows[-1]["reopened differently"] = changed(base["lines"], desk.last["lines"])[:6]
    return {"title": masked(base["title"]), "lines": base["lines"], "sweep": rows, "text_boxes": left_out, "not_swept": [c["n"] for c in todo if c["kind"] not in ("opener", "link")]}
