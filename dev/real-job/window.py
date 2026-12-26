#!/usr/bin/env python3
"""Browser windows that a model uses as a person does, by looking and pressing.

`page.py` starts `serve(config)` in a process of its own, outside the model's sandbox. The
model's commands are copies of this file under the windows' names, such as `left`, each of
which sends its arguments to that process and prints what comes back. A window shows itself
only as a picture: no command lists what can be pressed, runs a script or names the page's
address, since a person has none of these. A phone's window is pressed by touch.

Every command goes to `acts.jsonl` with its time, what lay under the finger, whether the
window looked any different afterwards, and where the page was scrolled to.
"""

import json
import pathlib
import socket
import sys
import time

HERE = pathlib.Path(__file__).resolve().parent
SIZES = {
    "desktop": {"viewport": {"width": 1440, "height": 900}, "device_scale_factor": 1},
    "phone": {
        "viewport": {"width": 390, "height": 844},
        "device_scale_factor": 2,
        "has_touch": True,
        "is_mobile": True,
    },
}
# What lies at a point, through shadow roots, and whether a control holds it.
UNDER = """([x, y]) => {
  let at = document.elementFromPoint(x, y);
  while (at?.shadowRoot?.elementFromPoint(x, y) &&
         at.shadowRoot.elementFromPoint(x, y) !== at)
    at = at.shadowRoot.elementFromPoint(x, y);
  // Into a page shown in a frame, at the frame's own scale.
  while (at?.localName === "iframe" && at.contentDocument) {
    const box = at.getBoundingClientRect(), scale = box.width / at.offsetWidth || 1;
    x = (x - box.left) / scale - at.clientLeft;
    y = (y - box.top) / scale - at.clientTop;
    const inner = at.contentDocument.elementFromPoint(x, y);
    if (!inner) break;
    at = inner;
  }
  if (!at) return null;
  const up = (from, test) => {
    for (let el = from; el; el = el.parentElement ?? el.getRootNode().host)
      if (test(el)) return el;
  };
  const control = up(at, (el) => el.matches(
    "a[href], button, input, select, textarea, summary, label, [role=button], [role=tab]," +
    "[role=option], [role=checkbox], [role=radio], [role=switch], [role=menuitem]," +
    "[contenteditable]:not([contenteditable=false]), [tabindex], [onclick]"));
  const named = control ?? at;
  const chrome = up(at, (el) => /\\blf-/.test(el.getAttribute("class") ?? "") ||
    /^leaf-/.test(el.localName));
  return {
    tag: named.localName, control: !!control,
    type: named.getAttribute("type"), of: chrome?.localName + "." +
      (chrome?.getAttribute("class") ?? ""),
    says: (named.getAttribute("aria-label") || named.innerText || named.value || "")
      .trim().slice(0, 80),
    options: named.localName === "select"
      ? [...named.options].map((o) => o.label.trim()) : undefined,
  };
}"""
WHERE = """() => ({top: Math.round(scrollY),
  whole: document.documentElement.scrollHeight, window: innerHeight})"""
# What a person selects by holding a word and dragging, given the words.
SELECT = """(wanted) => {
  const squash = (s) => s.replace(/\\s+/g, " ");
  const nodes = [];
  const walk = (node) => {
    if (node.nodeType === 3) {
      const box = node.parentElement;
      if (box?.checkVisibility?.()) nodes.push(node);
      return;
    }
    if (/^(SCRIPT|STYLE|TEMPLATE)$/.test(node.nodeName)) return;
    for (const child of node.childNodes) walk(child);
    if (node.shadowRoot) walk(node.shadowRoot);
  };
  walk(document.body);
  let text = "", at = [];
  for (const node of nodes)
    for (let n = 0; n < node.data.length; n++) {
      const c = /\\s/.test(node.data[n]) ? " " : node.data[n];
      if (c === " " && text.endsWith(" ")) continue;
      text += c; at.push([node, n]);
    }
  const tries = [];
  for (let from = text.indexOf(squash(wanted).trim()); from >= 0;
       from = text.indexOf(squash(wanted).trim(), from + 1)) tries.push(from);
  for (const from of tries) {
    const range = document.createRange();
    range.setStart(...at[from]);
    const [last, n] = at[from + squash(wanted).trim().length - 1];
    range.setEnd(last, n + 1);
    const box = range.getBoundingClientRect();
    if (box.bottom < 0 || box.top > innerHeight) continue;
    const first = document.createRange();
    first.setStart(...at[from]); first.setEnd(at[from][0], at[from][1] + 1);
    const word = first.getBoundingClientRect();
    globalThis.__held = range;
    const ends = document.createRange();
    ends.setStart(last, n); ends.setEnd(last, n + 1);
    const end = ends.getBoundingClientRect();
    return {finger: [word.x + word.width / 2, word.y + word.height / 2],
      from: [word.x + 0.5, word.y + word.height / 2],
      to: [end.right - 0.5, end.y + end.height / 2]};
  }
  return null;
}"""
# The same in a text field, whose words no page can reach: a field that is being typed in
# says its own words and takes a selection, as Leaf's own field does.
IN_FIELD = """(wanted) => {
  let at = document.activeElement;
  while (at?.shadowRoot?.activeElement) at = at.shadowRoot.activeElement;
  if (typeof at?.value !== "string" || !at.setSelectionRange) return false;
  const words = wanted.trim().split(/\\s+/)
    .map((w) => w.replace(/[.*+?^${}()|[\\]\\\\]/g, "\\\\$&"));
  const found = at.value.match(new RegExp(words.join("\\\\s+")));
  if (!found) return false;
  at.setSelectionRange(found.index, found.index + found[0].length);
  return true;
}"""
# The browser's own find: every place the words stand, folded parts included, which it opens
# as Chromium does. It marks the one it goes to.
FIND = """([wanted, nth]) => {
  const nodes = [], shut = (el) => el.localName === "details" && !el.open;
  const up = (el) => el.assignedSlot ?? el.parentElement ?? el.getRootNode().host;
  const reads = (el) => {
    if (getComputedStyle(el).visibility !== "visible") return false;
    for (; el; el = up(el)) if (getComputedStyle(el).display === "none") return false;
    return true;
  };
  const walk = (node) => {
    if (node.nodeType === 3) {
      const box = node.parentElement ?? node.getRootNode().host;
      if (box && reads(box)) nodes.push(node);
      return;
    }
    if (/^(SCRIPT|STYLE|TEMPLATE)$/.test(node.nodeName)) return;
    for (const child of node.childNodes) walk(child);
    if (node.shadowRoot) walk(node.shadowRoot);
  };
  walk(document.body);
  let text = "", at = [];
  for (const node of nodes)
    for (let n = 0; n < node.data.length; n++) {
      const c = /\\s/.test(node.data[n]) ? " " : node.data[n].toLowerCase().slice(0, 1);
      if (c === " " && text.endsWith(" ")) continue;
      text += c; at.push([node, n]);
    }
  const words = wanted.trim().replace(/\\s+/g, " ").toLowerCase(), found = [];
  for (let from = text.indexOf(words); words && from >= 0;
       from = text.indexOf(words, from + words.length)) found.push(from);
  CSS.highlights.delete("found");
  if (!found.length) return [0, 0];
  const place = (nth - 1) % found.length, range = document.createRange();
  range.setStart(...at[found[place]]);
  const [last, n] = at[found[place] + words.length - 1];
  range.setEnd(last, n + 1);
  const held = range.startContainer.parentElement;
  for (let el = held; el; el = up(el))
    if (shut(el) && !el.querySelector(":scope > summary")?.contains(held)) el.open = true;
  if (!globalThis.__found) {
    globalThis.__found = new CSSStyleSheet();
    __found.replaceSync("::highlight(found) { background: #ff9632; color: #000 }");
    document.adoptedStyleSheets.push(__found);
  }
  CSS.highlights.set("found", new Highlight(range));
  held?.scrollIntoView({ block: "center", behavior: "instant" });
  return [place + 1, found.length];
}"""
HELD = """() => { const r = globalThis.__held; delete globalThis.__held;
  // `addRange` refuses words inside a shadow root, which a finger can select.
  getSelection().setBaseAndExtent(r.startContainer, r.startOffset,
    r.endContainer, r.endOffset); }"""
# What the page hands to the system: copies, and on a phone the share sheet.
SPY = """(() => {
  const told = (kind, text) => globalThis.__told?.(kind, String(text));
  const clip = navigator.clipboard;
  if (clip?.writeText) {
    const write = clip.writeText.bind(clip);
    clip.writeText = (text) => (told("copied", text), write(text));
  }
  if (clip?.write) {
    const write = clip.write.bind(clip);
    clip.write = async (items) => {
      for (const item of items) if (item.types.includes("text/plain"))
        told("copied", await (await item.getType("text/plain")).text());
      return write(items);
    };
  }
  document.addEventListener("copy", (event) => {
    const field = document.activeElement;
    told("copied", event.clipboardData?.getData("text/plain") ||
      (field && "selectionStart" in field && field.value != null
        ? field.value.slice(field.selectionStart, field.selectionEnd)
        : getSelection() ?? ""));
  });
  if (PHONE && isSecureContext && !navigator.share) {
    navigator.canShare = () => true;
    navigator.share = async (what) => told("shared", JSON.stringify(what));
  }
})()"""


class Window:
    def __init__(self, browser, name, place, address, size, log) -> None:
        self.name, self.place, self.log, self.size = name, place, log, size
        self.scale = SIZES[size]["device_scale_factor"]
        self.notes, self.count = [], 0
        self.context = browser.new_context(
            **SIZES[size], permissions=["clipboard-read", "clipboard-write"],
            accept_downloads=True,
        )  # fmt: skip
        self.context.expose_binding("__told", self.told)
        self.context.add_init_script(
            SPY.replace("PHONE", "true" if size == "phone" else "false")
        )
        self.context.on("page", self.opened)
        self.address, self.tab = address, None
        self.tab = self.context.new_page()
        self.tab.goto(address, wait_until="load")
        self.tab.wait_for_timeout(2500)

    def told(self, _source, kind, text):
        words = text if len(text) < 1500 else text[:1500] + "…"
        self.notes.append(f"The page {kind} this:\n<<<\n{words}\n>>>")

    def opened(self, tab):
        tab.on("dialog", self.dialog)
        tab.on("download", lambda d: self.notes.append(
            f"A file was downloaded: {d.suggested_filename}"))  # fmt: skip
        tab.on("request", self.asked)
        if self.tab is not None:
            self.notes.append("Another tab opened, and is in front (`back` closes it).")
            self.tab = tab

    def asked(self, request):
        """Links that open another app, which this browser has none of."""
        scheme = request.url.split(":")[0]
        if scheme not in ("http", "https", "file", "data", "blob", "about", "ws"):
            self.notes.append(f"This would open another app: {request.url[:600]}")

    def dialog(self, dialog):
        said = f"A box asked: “{dialog.message}”"
        if dialog.type == "prompt":
            said += f" and you left its answer as “{dialog.default_value}”"
        self.notes.append(said + ". You pressed OK.")
        dialog.accept(dialog.default_value or "")

    def picture(self) -> bytes:
        return self.tab.screenshot()

    def cursor(self):
        """Where typing would go, which blinks and so stays out of the comparison."""
        try:
            return self.tab.evaluate("""() => {
              let at = document.activeElement;
              while (at?.shadowRoot?.activeElement) at = at.shadowRoot.activeElement;
              const s = getSelection();
              return [at?.localName, at?.id, at?.className, s.anchorOffset, s.focusOffset,
                s.anchorNode?.data, at?.selectionStart].join("|");
            }""")
        except Exception:
            return None

    def under(self, x, y):
        try:
            return self.tab.evaluate(UNDER, [x, y])
        except Exception:
            return None

    def finger(self, x, y, seconds):
        cdp = self.context.new_cdp_session(self.tab)
        point = [{"x": x, "y": y}]
        cdp.send(
            "Input.dispatchTouchEvent", {"type": "touchStart", "touchPoints": point}
        )
        self.tab.wait_for_timeout(seconds * 1000)
        cdp.send("Input.dispatchTouchEvent", {"type": "touchEnd", "touchPoints": []})
        cdp.detach()

    def swipe(self, x, y, to, down):
        """Put the finger down, move it and lift it once it is still, so nothing coasts."""
        cdp, steps = self.context.new_cdp_session(self.tab), 14
        for n in range(steps + 1):
            point = {"x": x + (to - x) * n / steps, "y": y + (down - y) * n / steps}
            cdp.send("Input.dispatchTouchEvent", {
                "type": "touchMove" if n else "touchStart", "touchPoints": [point],
            })  # fmt: skip
            self.tab.wait_for_timeout(16)
        self.tab.wait_for_timeout(120)
        cdp.send("Input.dispatchTouchEvent", {"type": "touchEnd", "touchPoints": []})
        cdp.detach()

    def scroll(self, down, x, y):
        if self.size == "phone":
            x = 195 if x is None else x
            while abs(down) > 1:
                once = max(-500, min(500, down))
                # From where the finger was asked to be, if it has room to go that far.
                start = 700 if once > 0 else 200
                if y is not None:
                    start = min(max(y, once + 30, 30), 814 + min(once, 0))
                self.swipe(x, start, x, start - once)
                down -= once
        else:
            self.tab.mouse.move(
                x if x is not None else 720, y if y is not None else 450
            )
            self.tab.mouse.wheel(0, down)

    def act(self, what, args):
        tab, phone = self.tab, self.size == "phone"
        spot = [float(a) / self.scale for a in args[:4] if number(a)]
        under = None
        high = SIZES[self.size]["viewport"]["height"]
        if what in ("tap", "click", "hold", "dblclick", "hover", "drag"):
            if len(spot) < (4 if what == "drag" else 2):
                raise ValueError(f"{what} needs a place in the picture: {what} X Y")
            under = self.under(*spot[:2])
        if what == "look":
            pass
        elif what in ("tap", "click"):
            if phone:
                tab.touchscreen.tap(*spot[:2])
            else:
                tab.mouse.click(*spot[:2], delay=40)
            if under and under.get("options"):
                self.notes.append(
                    "The system's list opened: " + " | ".join(under["options"])
                    + "\nPick one with: pick \"…\""
                )  # fmt: skip
            elif under and under.get("type") in ("date", "time", "month", "color",
                                                 "datetime-local", "range"):  # fmt: skip
                self.notes.append(
                    f'It is a {under["type"]} control. Set it with: pick "value", '
                    "such as 2026-01-31 for a date or 40 for a slider"
                )
        elif what == "hold" and phone:
            self.finger(*spot[:2], 0.8)
        elif what == "dblclick" and not phone:
            tab.mouse.dblclick(*spot[:2])
        elif what == "hover" and not phone:
            tab.mouse.move(*spot[:2])
        elif what == "drag":
            if phone:
                self.swipe(*spot)
            else:
                tab.mouse.move(*spot[:2])
                tab.mouse.down()
                tab.mouse.move(*spot[2:4], steps=12)
                tab.mouse.up()
        elif what == "select" and tab.evaluate(IN_FIELD, args[0]):
            pass
        elif what == "select":
            at = tab.evaluate(SELECT, args[0])
            if not at:
                raise ValueError("those words aren't in the window as you typed them")
            under = self.under(*at["finger"])
            if phone:
                self.finger(*at["finger"], 0.8)
                # The press may have drawn the words anew.
                if tab.evaluate(SELECT, args[0]):
                    tab.evaluate(HELD)
            else:
                tab.mouse.move(*at["from"])
                tab.mouse.down()
                tab.mouse.move(*at["to"], steps=12)
                tab.mouse.up()
        elif what == "scroll":
            way = -1 if args and args[0] == "up" else 1
            much = float(args[1]) if len(args) > 1 else 0.8
            at = [float(a) / self.scale for a in args[2:4]] or [None, None]
            self.scroll(way * much * high, *at)
        elif what == "type":
            for n, line in enumerate(args[0].split("\n")):
                if n:
                    tab.keyboard.press("Enter")
                tab.keyboard.insert_text(line) if phone else tab.keyboard.type(line)
        elif what == "clear":
            tab.keyboard.press("ControlOrMeta+a")
            tab.keyboard.press("Backspace")
        elif what == "find":
            nth, many = tab.evaluate(FIND, [args[0], int((args[1:] or ["1"])[0])])
            self.notes.append(f"The browser's find: {nth} of {many}")
        elif what == "key":
            for each in args:
                if each.lower() in ("control+f", "meta+f", "controlormeta+f"):
                    raise ValueError('for the browser\'s own find: find "some words"')
                tab.keyboard.press(each)
        elif what == "pick":
            field = tab.evaluate_handle("""() => { let at = document.activeElement;
              for (;;) {
                const inner = (at?.shadowRoot ?? at?.contentDocument)?.activeElement;
                if (!inner) return at;
                at = inner;
              } }""").as_element()
            if field.evaluate("(el) => el.localName") == "select":
                field.select_option(label=args[0])
            else:
                field.fill(args[0])
        elif what == "back":
            if len(self.context.pages) > 1:
                tab.close()
                self.tab = self.context.pages[-1]
            else:
                tab.go_back()
                if tab.url == "about:blank":
                    # Nothing came before the page, so a person would open it again.
                    tab.goto(self.address, wait_until="load")
                    self.notes.append("That left the page, and you opened it again.")
        elif what == "reload":
            tab.reload()
        else:
            raise ValueError(
                f"there is no command {what!r}; ./{self.name} help lists them"
            )
        return under

    def do(self, words):
        what, args, started = words[0], words[1:], time.time()
        before, said, under, wrong = (self.picture(), self.cursor()), "", None, None
        try:
            under = self.act(what, args)
        except Exception as error:
            wrong = str(error).split("\n")[0][:300]
        if what != "look":
            self.tab.wait_for_timeout(900)
        # A window still moving, such as one that scrolls to its place, is let finish.
        after = self.picture()
        for _ in range(8):
            if what == "look" or (now := self.picture()) == after:
                break
            after = now
            self.tab.wait_for_timeout(250)
        self.count += 1
        path = self.place / "pictures" / f"{self.name}-{self.count:03d}.png"
        # As the person sees it, with the cursor the comparison leaves out.
        path.write_bytes(self.tab.screenshot(caret="initial"))
        notes, self.notes = self.notes, []
        try:
            where = self.tab.evaluate(WHERE)
        except Exception:
            where = None
        with self.log.open("a") as log:
            log.write(json.dumps({
                "window": self.name, "at": started, "until": time.time(), "act": what,
                "args": args, "under": under, "changed": (after, self.cursor()) != before, "error": wrong,
                "notes": notes, "scroll": where, "picture": path.name,
            }, ensure_ascii=False) + "\n")  # fmt: skip
        if wrong:
            said += f"That didn't work: {wrong}\n"
        said += "".join(f"{note}\n" for note in notes)
        return f"{said}The window now: pictures/{path.name}"


def number(text) -> bool:
    try:
        float(text)
    except ValueError:
        return False
    return True


def serve(config: dict) -> None:
    from playwright.sync_api import sync_playwright

    place = pathlib.Path(config["place"])
    (place / "pictures").mkdir(exist_ok=True)
    log = pathlib.Path(config["log"])
    with sync_playwright() as playwright:
        browser = playwright.chromium.launch(
            executable_path=config["browser"], chromium_sandbox=False
        )
        windows = {
            name: Window(browser, name, place, address, config["size"], log)
            for name, address in config["windows"].items()
        }
        door = socket.socket(socket.AF_UNIX)
        door.bind(str(place / ".door"))
        door.listen()
        door.settimeout(0.02)
        while True:
            try:
                caller, _ = door.accept()
            except TimeoutError:
                next(iter(windows.values())).tab.wait_for_timeout(80)
                continue
            with caller, caller.makefile("rw") as line:
                asked = json.loads(line.readline())
                try:
                    said = windows[asked["window"]].do(asked["words"])
                except Exception as error:
                    said = f"The window broke: {str(error)[:300]}"
                line.write(json.dumps(said) + "\n")
                line.flush()


HELP = {
    "phone": """\
  look                    a picture of the window as it is now
  tap X Y                 tap there; X and Y are pixels in the last picture (780 by 1688)
  hold X Y                keep the finger down there for a moment
  select "some words"     hold a word and drag until exactly these words are selected
  scroll down|up [N]      swipe by N windows (0.8 unless you say); add X Y to swipe over there
  drag X Y X2 Y2          put the finger down, move it and lift it
  type "text"             type with the phone's keyboard, wherever the cursor is
  clear                   select all in the field you are in, and delete it
  key Enter|Backspace …   press keys of the phone's keyboard
  pick "value"            choose in the system's own list or date picker, once it is open
  back                    the phone's back button""",
    "desktop": """\
  look                    a picture of the window as it is now
  click X Y               click there; X and Y are pixels in the last picture (1440 by 900)
  dblclick X Y, hover X Y
  drag X Y X2 Y2          press, move and let go, as to select words
  select "some words"     drag over exactly these words
  scroll down|up [N]      scroll by N windows (0.8 unless you say); add X Y to scroll what is there
  type "text"             type, wherever the cursor is
  clear                   select all in the field you are in, and delete it
  key NAME …              press keys, such as Tab, Enter or Escape
  find "words" [N]        the browser's own find: how many there are, and go to the Nth
  pick "value"            choose in the system's own list or date picker, once it is open
  back                    the browser's back button""",
}


def main() -> None:
    name = pathlib.Path(sys.argv[0]).name
    told = json.loads((HERE / "told.json").read_text())
    words = sys.argv[1:]
    if not words or words[0] in ("help", "--help"):
        sys.exit(f"./{name} COMMAND, where COMMAND is one of:\n{HELP[told['size']]}")
    if words[0] in ("chat", "say") and "chat" in told:
        with (HERE / "said.jsonl").open("a") as log:
            log.write(json.dumps(
                {"window": name, "act": words[0], "args": words[1:], "at": time.time()},
                ensure_ascii=False) + "\n")  # fmt: skip
        print(told["chat"][name] if words[0] == "chat" else "Sent.")
        return
    with socket.socket(socket.AF_UNIX) as door:
        door.connect(str(HERE / ".door"))
        with door.makefile("rw") as line:
            line.write(json.dumps({"window": name, "words": words}) + "\n")
            line.flush()
            print(json.loads(line.readline()))


if __name__ == "__main__":
    if sys.argv[1:2] == ["serve"] and len(sys.argv) == 3:
        serve(json.loads(pathlib.Path(sys.argv[2]).read_text()))
    else:
        main()
