"""What each way of pointing at a chart mark, a table cell and a word does on a Leaf page.

Serve point.html with the Leaf under test, then give this script the page's address and its
`events.jsonl`. The first table says what the page shows after each press; the second, what a
comment sent that way reached the agent as.

    leaf page init PAGE --package default; cp point.html PAGE/index.html; leaf server start PAGE
    uv run python point.py URL PAGE/events.jsonl
"""

import json
import sys

from playwright.sync_api import sync_playwright

url, log = sys.argv[1:3]
OF = """([host, part, i]) => {
  const root = document.querySelector(host).shadowRoot ?? document.querySelector(host);
  const path = root.querySelector(part), m = path.getScreenCTM();
  const [x, y] = path.getAttribute("d").match(/[-\\d.]+,[-\\d.]+/g)[i].split(",").map(Number);
  return [x * m.a + m.e, y * m.d + m.f];
}"""
MID = """([host, part]) => {
  const root = document.querySelector(host).shadowRoot ?? document.querySelector(host);
  const box = root.querySelector(part).getBoundingClientRect();
  return [box.x + box.width / 2, box.y + box.height / 2];
}"""
WORD = """([host, words]) => {
  const node = document.querySelector(host).firstChild, range = document.createRange();
  range.setStart(node, node.data.indexOf(words));
  range.setEnd(node, node.data.indexOf(words) + words.length);
  const box = range.getBoundingClientRect();
  return [box.x + box.width / 2, box.y + box.height / 2];
}"""
TIP = """() => [...document.querySelectorAll("lf-chart")].some((host) => {
  const mark = (host.shadowRoot ?? host).querySelector(".lf-chart-at");
  return mark && mark.getAttribute("display") !== "none";
})"""
MARKS = {
    "a line's point": (OF, ["#line", '[data-lf-plot="line"] path', 3]),
    "a bar": (MID, ["#bars", '[data-lf-plot="bar"] rect']),
    "a table's cell": (MID, ["#tab", "tbody td"]),
    "-0.59 in a sentence": (WORD, ["#says", "0.59"]),
    "2018-03 in a sentence": (WORD, ["#says", "2018"]),
}
WAYS = ([], ["click"], ["double-click"], ["c"], ["click", "c"])

with sync_playwright() as play:
    browser = play.chromium.launch()
    for name, (where, what) in MARKS.items():
        for way in WAYS:
            page = browser.new_page(viewport={"width": 1280, "height": 800})
            page.goto(url)
            page.wait_for_timeout(1200)
            x, y = page.evaluate(where, what)
            page.mouse.move(x - 5, y + 2)
            page.mouse.move(x, y)
            page.wait_for_timeout(400)
            for act in way:
                if act == "click":
                    page.mouse.down()
                    page.mouse.up()
                elif act == "double-click":
                    page.mouse.dblclick(x, y)
                else:
                    page.keyboard.press(act)
                page.wait_for_timeout(400)
            did = " then ".join(way) or "hover"
            chosen = page.evaluate("String(getSelection())")
            print(
                f"{name:22} {did:13} figures shown: {page.evaluate(TIP)!s:5} selected: {chosen!r}"
            )
            if way and way[-1] == "c":
                page.keyboard.type(f"{name}, {did}")
                page.keyboard.press("Enter")
                page.wait_for_timeout(700)
            page.close()
    browser.close()

print()
for line in open(log):
    event = json.loads(line)
    if event.get("kind") == "comment":
        print(
            f"{event['text']:36} reached the agent on: {json.dumps(event.get('anchor'))}"
        )
