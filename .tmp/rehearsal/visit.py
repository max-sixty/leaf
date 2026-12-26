"""Visitors to a Leaf page, each in a browser of their own, as strangers behave.

    python visit.py ORIGIN OUT --only ID [ID ...]           these visitors, one after another, now
    python visit.py ORIGIN OUT --people 30 --minutes 10     this machine's share of the crowd

Each visitor opens the page, reads, points at some words, writes, sends, watches, and
replies or presses something once an answer comes. They leave after PATIENCE seconds with
nothing new to see. What each saw goes to OUT/ID/: `visit.jsonl`, a clock of every change,
and a picture at each change and every five seconds.
"""

import argparse
import asyncio
import json
import os
import pathlib
import random
import re
import subprocess
import time

from playwright.async_api import Error as PlaywrightError
from playwright.async_api import async_playwright

HERE = pathlib.Path(__file__).resolve().parent
PAGES = {"plan": "/examples/review-a-plan/", "shadow": "/examples/shadow-scale/"}
PATIENCE = 60
LONGEST = 420
OBSERVE = (HERE / "observe.js").read_text()

# The range of WORDS inside #ID, scrolled to the middle of the window; its first and last boxes.
FIND = """([id, words]) => {
  const root = document.getElementById(id) ?? document.querySelector('main');
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const nodes = [];
  let text = '';
  while (walker.nextNode()) {
    const node = walker.currentNode;
    const plain = node.data.replace(/\\s/g, ' ');
    nodes.push([node, text.length]);
    text += plain;
  }
  // Authored line breaks fold to one space, so match words with any run of spaces between.
  const pattern = new RegExp(words.trim().split(/\\s+/).map(w => w.replace(/[.*+?^${}()|[\\]\\\\]/g, '\\\\$&')).join('\\\\s+'));
  const found = pattern.exec(text);
  if (!found) return null;
  const at = (index, end) => {
    for (const [node, start] of nodes)
      if (index < start + node.length || (end && index === start + node.length)) return [node, index - start];
  };
  const range = document.createRange();
  range.setStart(...at(found.index, false));
  range.setEnd(...at(found.index + found[0].length, true));
  window.__range = range;
  return true;
}"""
BOXES = """() => {
  const boxes = [...window.__range.getClientRects()].filter(b => b.width > 1);
  const box = b => ({x: b.x, y: b.y, width: b.width, height: b.height});
  return {first: box(boxes[0]), last: box(boxes.at(-1)), height: innerHeight};
}"""


def opening(text):
    """Whether a message only says what the agent is about to do."""
    return bool(re.match(r"I(’|')ll |I will ", text)) and not re.search(
        r"This is a demo|\bI (have |’ve |'ve )?(also )?(added|changed|updated|made|set|clarified|reworded|moved|put|marked|used)\b", text
    )


class Left(Exception):
    """The visitor gave up."""


class Visitor:
    def __init__(self, spec, origin, out, name=None):
        self.spec = spec
        self.name = name or spec["id"]
        self.origin = origin
        self.out = out / self.name
        self.out.mkdir(parents=True, exist_ok=True)
        self.log = (self.out / "visit.jsonl").open("w")
        self.phone = spec["browser"] == "iphone"
        self.random = random.Random(self.name)
        self.lines = []  # Leaf's own words now in view
        self.messages = []
        self.new_at = time.time()  # when something new was last on the page
        self.seen_words = set()
        self.wake = asyncio.Event()
        self.shots = 0
        self.changed = False
        self.over = False
        self.stopped = False
        self.gone = False
        self.top = None
        self.visiting = None
        self.sent_at = None

    def note(self, kind, at=None, **data):
        row = {"at": at or int(time.time() * 1000), "kind": kind, **data}
        self.log.write(json.dumps(row, ensure_ascii=False) + "\n")
        self.log.flush()

    def told(self, _source, line):
        row = json.loads(line)
        kind = row.pop("kind")
        self.note(kind, **row)
        if kind in ("leaf", "messages", "page", "revision", "words", "ready", "document"):
            if kind == "leaf":
                self.lines = row["lines"]
                words = {re.sub(r"\d+", "#", each) for each in row["lines"]}
                fresh = words - self.seen_words
                self.seen_words |= words
                if fresh:
                    self.new_at = time.time()
            elif kind == "messages":
                self.messages = row["said"]
            else:
                self.new_at = time.time()
            self.changed = True
            self.wake.set()

    async def picture(self, why):
        self.shots += 1
        name = f"{self.shots:03d}-{why}.jpg"
        try:
            await self.page.screenshot(
                path=self.out / name, type="jpeg", quality=55, caret="initial", timeout=8000,
                scale="css" if not self.phone else "device",
            )
            self.note("picture", file=name)
        except PlaywrightError as error:
            self.note("picture failed", why=str(error)[:120])

    async def camera(self):
        """A picture as the page changes, at most one a second, and every five seconds."""
        last = 0.0
        while not self.over:
            try:
                await asyncio.wait_for(self.wake.wait(), 0.25)
            except TimeoutError:
                pass
            self.wake.clear()
            now = time.time()
            if (self.changed and now - last > 1) or now - last > 5:
                why = "change" if self.changed else "still"
                self.changed = False
                last = now
                await self.picture(why)

    async def pulse(self):
        """Ask the tab for a sign of life every few seconds. One that gives none in ten
        seconds has stopped: note it, and end the visit by closing the browser."""
        while not self.over:
            await asyncio.sleep(3)
            asked = time.time()
            try:
                await asyncio.wait_for(self.page.evaluate("1"), 10)
            except TimeoutError:
                self.note("stopped", at=int(asked * 1000), top=self.top)
                self.stopped = True
                self.visiting.cancel()
                return
            except PlaywrightError:
                continue  # the page was being replaced
            if time.time() - asked > 1:
                self.note("slow", seconds=round(time.time() - asked, 1))

    async def pause(self, low, high=None):
        await asyncio.sleep(self.random.uniform(low, high or low * 1.3))

    async def scroll(self, by):
        """Move the page as a wheel or a thumb does. WebKit's phone takes neither from
        Playwright, so there the page is scrolled from script."""
        steps = max(1, round(abs(by) / 110))
        for _ in range(steps):
            if self.phone:
                await self.page.evaluate("by => scrollBy(0, by)", by / steps)
            else:
                await self.page.mouse.wheel(0, by / steps)
            await asyncio.sleep(0.05)

    async def read(self, seconds):
        """Read down the page and back up, for `seconds`."""
        end = time.time() + seconds
        while time.time() < end:
            await self.pause(1.6, 3.4)
            left = await self.page.evaluate(
                "() => document.documentElement.scrollHeight - innerHeight - scrollY"
            )
            await self.scroll(self.random.randint(160, 380) if left > 60 else -self.random.randint(500, 900))
            if not self.phone:
                await self.page.mouse.move(self.random.randint(300, 900), self.random.randint(200, 700), steps=8)

    async def press(self, locator, why):
        await locator.scroll_into_view_if_needed(timeout=8000)
        await self.pause(0.3, 0.7)
        await (locator.tap(timeout=8000) if self.phone else locator.click(timeout=8000))
        self.note("press", what=why)

    async def type(self, text):
        low, high = (0.12, 0.26) if self.phone else (0.07, 0.18)
        for letter in text:
            await self.page.keyboard.type(letter)
            await asyncio.sleep(self.random.uniform(low, high) * (1.8 if letter == " " else 1))

    async def point(self):
        """Point at the words or the paragraph the visitor means, or at the page's own field."""
        page, spec = self.page, self.spec
        for name in spec.get("press", []):
            await self.press(page.locator("main").get_by_role("button", name=re.compile(name)).first, name)
            await self.pause(1, 2)
        if words := spec.get("words"):
            found = await page.evaluate(FIND, [spec["in"], words])
            if not found:
                self.note("harness", problem=f"no words {words!r}")
                spec = {**spec, "field": True}
            else:
                boxes = await page.evaluate(BOXES)
                await self.scroll(boxes["first"]["y"] - boxes["height"] * 0.42)
                await self.pause(0.8, 1.4)
                boxes = await page.evaluate(BOXES)
                first, last = boxes["first"], boxes["last"]
                if self.phone:
                    # A long press and its handles are iOS's own; the selection they leave is this.
                    await page.evaluate(
                        "() => { const s = getSelection(); s.removeAllRanges(); s.addRange(window.__range); }"
                    )
                else:
                    await page.mouse.move(first["x"] + 1, first["y"] + first["height"] / 2, steps=10)
                    await page.mouse.down()
                    await page.mouse.move(
                        last["x"] + last["width"] - 1, last["y"] + last["height"] / 2, steps=18
                    )
                    await self.pause(0.1, 0.2)
                    await page.mouse.up()
                self.note("selected", words=words)
                await self.pause(1.2, 2.0)
                return await self.take_offer()
        if tap := spec.get("tap"):
            await self.press(page.locator(f"#{tap}"), f"the paragraph #{tap}")
            await self.pause(1.5, 2.5)
            if await self.writing():
                return "box"
        if spec.get("bubble"):
            await self.press(page.locator("main .lf-group-comment, .lf-group-comment").locator("visible=true").first, "the bubble beside the question")
            return "bubble"
        await self.open_field()
        return "field"

    async def open_field(self):
        """Press the page's own comment field, after Leaf's icon where only that shows."""
        field = self.page.locator('.lf-fp-field leaf-text[name="comment"]')
        if not await field.is_visible():
            await self.press(self.page.locator(".lf-fp-icon"), "Leaf's icon")
            await self.pause(1.5, 2.5)
        await self.press(field, "the page's field")

    async def uncover(self):
        """Put away a thread that stands over the page, as a visitor does to reach the page."""
        close = self.page.get_by_role("button", name=re.compile(r"^Close\b")).locator("visible=true").first
        if await close.count():
            await self.press(close, "Close")
            await self.pause(0.6, 1.2)

    async def take_offer(self):
        """Press what Leaf offers beside the selected words."""
        page = self.page
        if self.phone:
            offer = page.locator('.lf-fp-field leaf-text[name="comment"]')
            if await offer.is_visible():
                await self.press(offer, "the field, which names the words")
            else:
                await self.open_field()
            return "field"
        offer = page.locator(".lf-response-face.lf-anchored-comment-box, .lf-anchored-comment-box leaf-text").locator("visible=true").first
        try:
            await offer.wait_for(timeout=4000)
        except PlaywrightError:
            self.note("harness", problem="no box beside the words")
            await self.open_field()
            return "field"
        await self.press(offer, "the box beside the words")
        return "box"

    async def writing(self):
        return await self.page.evaluate("() => document.activeElement?.localName === 'leaf-text'")

    async def send(self, text, why):
        """Write `text` in the field that has the caret and send it, half by key and half by arrow."""
        await self.pause(0.8, 1.6)
        if not await self.writing():
            self.note("harness", problem="no field has the caret")
        self.note("typing", text=text)
        await self.type(text)
        await self.pause(0.6, 1.4)
        await self.picture(f"{why}-written")
        send = self.page.locator(".lf-compose-submit:not([aria-disabled=true])").locator("visible=true").first
        if self.phone or self.random.random() < 0.5:
            await self.press(send, "Send")
        else:
            await self.page.keyboard.press("Enter")
        self.before = self.answers()
        self.sent_at = time.time()
        self.new_at = self.sent_at
        self.note("sent", what=why)

    def answers(self):
        return {
            each["id"] or each["text"]: each
            for each in self.messages
            if each["author"] == "agent" and not each["busy"]
        }

    async def lose_patience(self, why):
        """Note when the visitor would have left: PATIENCE seconds with nothing new to see.
        The tab stays, touched by nobody, so that the run still learns when an answer came."""
        if not self.gone and time.time() - self.new_at > PATIENCE:
            self.gone = True
            self.note("gave up", waiting=why)
            await self.picture("gave-up")

    async def watch(self, why):
        """Watch until the agent says something it hadn't when the visitor's message went out."""
        while True:
            # Leaf holds a message that lands while they type, and shows it as they send.
            if time.time() - self.sent_at < 1.5:
                self.before = self.answers()
            fresh = [each for key, each in self.answers().items() if key not in self.before]
            # The agent sometimes posts what it is about to do as a finished message. A
            # visitor who reads "I'll check…" goes on waiting.
            for each in [each for each in fresh if opening(each["text"])]:
                self.before = {**self.before, (each["id"] or each["text"]): each}
                self.note("opening posted", what=why, text=each["text"])
                fresh.remove(each)
            if fresh:
                self.note("answered", what=why, text=fresh[-1]["text"], failure=fresh[-1]["failure"])
                await self.picture(f"{why}-answered")
                if self.gone:
                    raise Left(why)
                return fresh[-1]
            await self.lose_patience(why)
            if time.time() - self.sent_at > LONGEST:
                raise Left(why)
            await asyncio.sleep(0.2)

    async def follow(self):
        """What the visitor does with the answer. Returns whether another answer is due."""
        page, then = self.page, self.spec["then"]
        if reply := then.get("reply"):
            box = page.locator('leaf-text[name="reply"], .lf-msg ~ * leaf-text, .lf-fp-field leaf-text').locator("visible=true").first
            await self.press(box, "the reply field")
            await self.send(reply, "reply")
            return True
        await self.uncover()
        if option := then.get("option"):
            choice = page.locator("lf-option", has_text=option)
            await self.press(choice, option)
        for name in then.get("press", []):
            await self.press(page.locator("main").get_by_role("button", name=re.compile(name)).first, name)
            await self.pause(1, 2)
        self.sent_at = self.new_at = time.time()
        self.note("sent", what="choice")
        return False

    async def watch_page(self, why):
        """Watch for the page to change after a choice, which gets no message."""
        began = time.time()
        while time.time() - began < LONGEST:
            if any(
                row["kind"] == "page"
                and row["at"] / 1000 > began + 0.6
                and any(len(line) > 60 for line in row["added"])
                for row in self.page_changes
            ):
                self.note("answered", what=why, text="the page changed")
                await self.picture(f"{why}-answered")
                if self.gone:
                    raise Left(why)
                return
            await self.lose_patience(why)
            await asyncio.sleep(0.2)
        raise Left(why)

    async def visit(self, playwright):
        spec = self.spec
        engine = "webkit" if self.phone else spec["browser"]
        shape = (
            playwright.devices["iPhone 15"]
            if self.phone
            else {"viewport": self.random.choice([{"width": 1440, "height": 900}, {"width": 1280, "height": 720}, {"width": 1728, "height": 1000}])}
        )
        browser = await getattr(playwright, engine).launch()
        context = await browser.new_context(**shape)
        self.page_changes = []

        def told(source, line):
            row = json.loads(line)
            if row["kind"] == "page":
                self.page_changes.append(row)
            self.told(source, line)

        await context.expose_binding("__tell", told)
        await context.add_init_script(OBSERVE)
        self.page = page = await context.new_page()
        page.on("console", lambda each: each.type in ("error", "warning") and self.note("console", type=each.type, text=each.text[:400]))
        page.on("pageerror", lambda each: self.note("page error", text=str(each)[:400]))
        page.on("requestfailed", lambda each: self.note("request failed", method=each.method, url=each.url.replace(self.origin, "")[:160], why=each.failure))
        page.on("response", self.response)
        self.visiting = asyncio.current_task()
        camera = asyncio.create_task(self.camera())
        pulse = asyncio.create_task(self.pulse())
        doing = "open"
        try:
            self.note("open", browser=spec["browser"], page=spec["page"], text=spec["text"])
            self.new_at = time.time()
            answer = await page.goto(self.origin + PAGES[spec["page"]], wait_until="commit", timeout=60000)
            self.note("arrived", status=answer.status, reference=answer.headers.get("leaf-session-reference"), release=answer.headers.get("leaf-release"))
            await page.wait_for_function("() => document.body?.hasAttribute('data-lf-presented')", timeout=60000)
            doing = "read"
            await self.read(spec["read"])
            doing = "point"
            await self.point()
            doing = "write"
            await self.send(spec["text"], "comment")
            doing = "wait"
            answer = await self.watch("comment")
            doing = "read the answer"
            await self.pause(4 + len(answer["text"].split()) / 4.5)
            doing = "reply"
            if await self.follow():
                doing = "wait again"
                answer = await self.watch("reply")
                await self.pause(3 + len(answer["text"].split()) / 4.5)
            else:
                doing = "wait for the page"
                await self.watch_page("choice")
                await self.pause(6, 9)
            self.note("left", why="done")
        except Left as left:
            self.note("left", why="nothing new", waiting=str(left))
            await self.picture("left")
        except asyncio.CancelledError:
            if not self.stopped:
                raise
            self.visiting.uncancel()
            self.note("left", why="the tab stopped")
        except Exception as error:  # the harness's own trouble, to be told from the site's
            self.note("harness", problem=f"{doing}: {type(error).__name__}: {str(error)[:600]}")
            await self.picture("trouble")
            self.note("left", why="harness")
        finally:
            self.over = True
            for each in (camera, pulse):
                each.cancel()
            await asyncio.gather(camera, pulse, return_exceptions=True)
            try:
                await asyncio.wait_for(browser.close(), 10)
            except (TimeoutError, PlaywrightError):
                self.note("harness", problem="the browser wouldn't close")
            self.log.close()

    def response(self, answer):
        path = answer.url.replace(self.origin, "")
        if re.search("/api/(interaction|draft)", path) and answer.status < 400:
            return
        if answer.status >= 400 or ("/api/" in path and answer.request.method == "POST"):
            self.note("answer", method=answer.request.method, url=path[:120], status=answer.status)
        if path.endswith("/api/event"):
            asyncio.create_task(self.event(answer))

    async def event(self, answer):
        try:
            said = await answer.json()
            self.note("event", id=(said.get("event") or {}).get("id"), ok=said.get("ok"), error=said.get("error"))
        except (PlaywrightError, ValueError) as error:
            self.note("event", error=str(error)[:120])


def named(refs):
    """The `go` moment and whether `stop` stands, from this run's refs."""
    listed = subprocess.run(
        ["git", "ls-remote", "origin", f"refs/rehearsal/{refs}/*"], capture_output=True, text=True, timeout=30
    ).stdout
    start = re.search(r"/go-(\d+)$", listed, re.M)
    return (int(start[1]) if start else None), bool(re.search(r"/stop$", listed, re.M))


async def crowd(args):
    specs = json.loads((HERE / args.file).read_text())
    async with async_playwright() as playwright:
        if args.only:
            # A trial: this machine's share of the named visitors, three at a time.
            machine, machines = int(os.environ.get("MACHINE", 0)), int(os.environ.get("MACHINES", 1))
            room = asyncio.Semaphore(3)

            specs += json.loads((HERE / "jokes.json").read_text())

            async def one(name):
                async with room:
                    spec = next(spec for spec in specs if spec["id"] == name)
                    await Visitor(spec, args.origin, args.out).visit(playwright)

            await asyncio.gather(*(one(each) for each in args.only[machine::machines]))
            return
        # One order and one set of arrivals for every machine and every run.
        chance = random.Random(args.seed)
        people = []
        while len(people) < args.people:
            again = len(people) // len(specs)
            turn = [(spec, spec["id"] + "bcd"[again - 1 : again] if again else spec["id"]) for spec in specs]
            chance.shuffle(turn)
            people += turn
        people = people[: args.people]
        arrivals = sorted(chance.uniform(0, args.minutes * 60) for _ in people)
        machine, machines = int(os.environ.get("MACHINE", 0)), int(os.environ.get("MACHINES", 1))
        run = os.environ.get("RUN_NAME")
        start = time.time() if run is None else None
        while start is None:
            start, _ = named(run)
            await asyncio.sleep(2)
        print("start", time.strftime("%H:%M:%S", time.gmtime(start)), "UTC", flush=True)
        visits = []
        for index, ((spec, name), after) in enumerate(zip(people, arrivals, strict=True)):
            if index % machines != machine:
                continue
            await asyncio.sleep(max(0, start + after - time.time()))
            if run and named(run)[1]:
                print("stopped before", name, flush=True)
                break
            print(f"{after:6.1f}s", name, spec["browser"], spec["page"], flush=True)
            visits.append(asyncio.create_task(Visitor(spec, args.origin, args.out, name).visit(playwright)))
        await asyncio.gather(*visits)


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("origin")
    parser.add_argument("out", type=pathlib.Path)
    parser.add_argument("--only", nargs="*")
    parser.add_argument("--people", type=int, default=30)
    parser.add_argument("--minutes", type=float, default=10)
    parser.add_argument("--file", default="visitors.json")
    parser.add_argument("--seed", type=int, default=26)
    asyncio.run(crowd(parser.parse_args()))
