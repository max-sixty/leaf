"""How much of a thread its card shows on arrival, main beside head, over the
`leaf-dev placement cards` corpus with each case's subject stood at several heights
in the window.

    uv run python .tmp/survey/survey.py SHARD COUNT OUT

Each case in `cards.CASES` (phone cases left out) runs in each of its windows:
once by its own route, and once at each height in `AT`, opened by its margin marker,
or for a thread the reader starts, by its comment, after which the agent answers.
The reading is taken as the card arrives and, for a comment, once the answer has
arrived, before any press: how many pixels of its messages show in the window and
transcript, of how many, and whether the last message shows whole or waits behind a
notice."""

import json
import os
import sys
import traceback
from pathlib import Path
from tempfile import TemporaryDirectory

from playwright.sync_api import Page

from leaf_dev.arms import choose_arms
from leaf_dev.browser import launch, screenshot, settle
from leaf_dev.commands.placement import cards
from leaf_dev.in_page import card_placement
from leaf_dev.states import State
from leaf_dev.visits import said, visits

AT = (0.2, 0.45, 0.7, 0.85)
REPLY = " ".join(cards.REASONS[:3])

SHOWN = """() => {
  const card = document.querySelector('.lf-margin-preview:not([hidden])');
  const root = card ?? document.querySelector('.lf-fp-opened');
  if (!root) return null;
  const t = root.querySelector('.lf-thread-transcript');
  const r = t.getBoundingClientRect();
  const top = Math.max(r.top, 0), bottom = Math.min(r.bottom, innerHeight);
  const msgs = [...t.querySelectorAll('.lf-msg')].filter((m) => m.checkVisibility()
    && !m.parentElement.closest('.lf-msg'));
  let total = 0, seen = 0, whole = 0;
  const part = (b) => Math.max(0, Math.min(b.bottom, bottom) - Math.max(b.top, top));
  for (const m of msgs) {
    const b = m.getBoundingClientRect();
    total += b.height; seen += part(b); if (part(b) >= b.height - 1) whole++;
  }
  const last = msgs.at(-1)?.getBoundingClientRect();
  const news = [...root.querySelectorAll('.lf-new-reply, [data-lf-news]')]
    .some((n) => n.checkVisibility());
  const c = (card ?? root).getBoundingClientRect();
  return {
    side: card?.getAttribute('data-lf-thread-placement') ?? 'panel',
    seen: Math.round(seen), total: Math.round(total), whole, count: msgs.length,
    last: last ? +(part(last) / last.height).toFixed(2) : 0,
    news, card: [Math.round(c.top), Math.round(c.bottom)], scrollY: Math.round(scrollY),
  };
}"""

STAND = """async ([subject, quote, at]) => {
  const cp = await import('/runtime/annotations/annotation-overlay/comment-placement.js');
  const block = document.getElementById(subject);
  let box = block.getBoundingClientRect();
  if (quote) {
    const walker = document.createTreeWalker(block, NodeFilter.SHOW_TEXT);
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      const i = n.data.indexOf(quote);
      if (i >= 0) { const r = document.createRange(); r.setStart(n, i);
        r.setEnd(n, i + quote.length); box = r.getClientRects()[0]; break; }
    }
  }
  cp.commentBoundary({ context: block }).scroller.scrollBy(0, box.top - innerHeight * at);
}"""

SIDES = """async ([subjects, ats]) => {
  const cp = await import('/runtime/annotations/annotation-overlay/comment-placement.js');
  const { resolveAnchor } = await import('/runtime/check-api.js');
  const frame = () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
  const out = [];
  for (const [subject, quote] of subjects) {
    const t = resolveAnchor(quote ? { element: subject, quote } : { element: subject });
    const target = t?.kind === 'passage' ? t.place : t?.element;
    if (!target) { out.push({ subject, quote, error: 'unresolved' }); continue; }
    for (const at of ats) {
      const scroller = cp.commentBoundary({ context: target }).scroller;
      const box = (t.kind === 'passage' && t.segments[0]
        ? (() => { const r = document.createRange(); const s = t.segments[0];
            r.setStart(s.node, s.start); r.setEnd(s.node, s.end);
            return r.getClientRects()[0]; })()
        : target.getBoundingClientRect());
      scroller.scrollBy(0, box.top - innerHeight * at);
      await frame();
      const near = cp.attachmentClearance(target);
      if (!near) { out.push({ subject, quote, at, error: 'undrawn' }); continue; }
      const boundary = cp.commentBoundary({
        context: target, at: { x: near.extent.left, y: near.extent.top } });
      const side = cp.commentSide({ clear: near.clear, extent: near.extent,
        room: near.room, boundary, width: cp.cardMinimum(),
        scroller: boundary.scroller, element: near.element, coarse: false });
      out.push({ subject, quote, at, side, top: Math.round(near.extent.top),
        scrollTop: Math.round(scroller.scrollTop) });
    }
  }
  return out;
}"""


def phase1(browser, arms, built: Path, out: Path) -> set[str]:
    """The keys whose side the arms choose differently, read in one page per layout
    and window by each arm's own `commentSide`."""
    combos = {}
    for case in cards.CASES:
        if case.part:
            continue
        for window in case.windows:
            if window.touch:
                continue
            combos.setdefault((case.layout, window), set()).add((case.subject, case.quote))
    sides = {}
    for (layout, window), subjects in combos.items():
        source = built / f"fixture-{layout}.html"
        source.write_text(cards.fixture(layout))
        name = f"sides-{layout}-{window.size[0]}x{window.size[1]}"

        def run(page, subjects=sorted(subjects, key=str)):
            settle(page)
            return page.evaluate(SIDES, [subjects, list(AT)])

        with visits(
            browser, arms, State(name, str(source), window=window), source,
            built / name, window=window, scheme="light", motion="reduce",
            read=lambda arm, visit: None, run=run,
        ) as each:
            for arm, visit in each:
                if visit.error:
                    print(name, arm, "failed", said(visit.error), flush=True)
                    continue
                for row in visit.reading.get("result") or []:
                    sides[(layout, window.size, row["subject"], row["quote"],
                           row.get("at"), arm)] = row
    flipped = set()
    with (out / "sides.jsonl").open("w") as lines:
        for (layout, size, subject, quote, at, arm), row in sides.items():
            lines.write(json.dumps({"layout": layout, "window": size, "arm": arm, **row}) + "\n")
            if arm != "head":
                continue
            base = sides.get((layout, size, subject, quote, at, "base"))
            if base and base.get("side") != row.get("side"):
                flipped.add((layout, size, subject, quote, at))
    keys = set()
    for case in cards.CASES:
        for window in case.windows:
            if window.touch:
                continue
            ats = [at for at in AT if (case.layout, window.size, case.subject, case.quote, at) in flipped]
            if case.part:
                ats = list(AT)
            for at in ([None, *ats] if ats else []):
                keys.add(f"{case.name}-{window.size[0]}x{window.size[1]}-{at or 'own'}")
    print(f"phase 1: {len(flipped)} subject positions flip; {len(keys)} keys to run", flush=True)
    return keys


def journey(case, window, at):
    def run(page: Page) -> dict:
        settle(page)
        if len(case.thread) > 1:
            cards.converse(case)
            cards.caught_up(page)
        if at is None:
            if case.route != "m":
                cards.centre(page, case)
            route = cards.ROUTES[case.route]
        else:
            page.evaluate(STAND, [case.subject, case.quote, at])
            settle(page)
            route = cards.by_comment if case.route == "comment" else cards.by_marker
        stood = page.evaluate(
            """([subject]) => {const b = document.getElementById(subject)
              .getBoundingClientRect(); return [Math.round(b.top), Math.round(b.bottom),
              Math.round(scrollY)];}""",
            [case.subject],
        )
        before = route(page, case, window, [])
        settle(page)
        page.mouse.move(0, 0)
        opened = {"scrolled": round(page.evaluate("scrollY") - before)}
        opened["shown"] = page.evaluate(SHOWN)
        out = {"stood": stood, "opened": opened}
        if case.route == "comment":
            cards.answer(case.arrives or REPLY, "--done")
            cards.caught_up(page)
            words = (case.arrives or REPLY)[:40]
            page.locator(".lf-margin-preview .lf-msg", has_text=words).or_(
                page.locator(".lf-margin-preview [data-lf-news] >> visible=true")
            ).first.wait_for()
            settle(page)
            page.mouse.move(0, 0)
            out["answered"] = page.evaluate(SHOWN)
        return out

    return run


def main(shard: int, count: int, out: Path) -> None:
    out.mkdir(parents=True, exist_ok=True)
    runs = [
        (case, window, at)
        for case in cards.CASES
        for window in case.windows
        if not window.touch
        for at in (None, *AT)
    ]
    only = os.environ.get("SURVEY_ONLY")
    runs = [run for run in runs if not only or run[0].name == only][shard::count]
    with (
        launch("chromium") as browser,
        TemporaryDirectory() as built,
        (out / f"survey-{shard}.jsonl").open("w") as lines,
    ):
        arms = choose_arms(os.environ.get("SURVEY_BASE", ""), Path(built))
        try:
            keys = phase1(browser, arms, Path(built), out)
        except Exception:
            traceback.print_exc()
            # Without the side reading, every case where the window leaves no room
            # beside the words: the narrow window and the Layouts without a rail.
            keys = {
                f"{case.name}-{w.size[0]}x{w.size[1]}-{at or 'own'}"
                for case in cards.CASES
                for w in case.windows
                if not w.touch and (case.layout != "column" or w is cards.NARROW)
                for at in (None, *AT)
            }
        runs = [
            run for run in runs
            if f"{run[0].name}-{run[1].size[0]}x{run[1].size[1]}-{run[2] or 'own'}" in keys
        ]
        print(f"phase 2: {len(runs)} runs", flush=True)
        for layout in {case.layout for case, _, _ in runs}:
            (Path(built) / f"fixture-{layout}.html").write_text(cards.fixture(layout))
        for case, window, at in runs:
            key = f"{case.name}-{window.size[0]}x{window.size[1]}-{at or 'own'}"
            log = Path(built) / f"{key}.jsonl"
            log.write_text("".join(json.dumps(x) + "\n" for x in cards.log_lines(case)))
            source = Path(built) / f"fixture-{case.layout}.html"

            def read(arm, visit, key=key, case=case):
                shot = out / f"{key}-{arm}.png"
                shot.write_bytes(screenshot(visit.page))
                visit.reading["placement"] = card_placement.read(
                    visit.page, ".lf-margin-preview", case.subject, case.quote
                )

            with visits(
                browser,
                arms,
                State(key, str(source), window=window),
                source,
                Path(built) / key,
                window=window,
                scheme="light",
                motion="reduce",
                read=read,
                log=log,
                run=journey(case, window, at),
            ) as each:
                for arm, visit in each:
                    record = {"key": key, "case": case.name, "window": window.size,
                              "at": at, "arm": arm}
                    if visit.error:
                        record["failed"] = f"{visit.doing}: {said(visit.error)}"
                        (out / f"{key}-{arm}-error.txt").write_text(
                            "".join(traceback.format_exception(visit.error))
                        )
                    else:
                        record |= visit.reading.get("result") or {}
                        try:
                            record["found"] = cards.findings(visit.reading["placement"])
                        except Exception as error:
                            record["found"] = {"error": str(error)}
                    lines.write(json.dumps(record) + "\n")
                    lines.flush()
                    print(key, arm, record.get("failed") or "ok", flush=True)


if __name__ == "__main__":
    main(int(sys.argv[1]), int(sys.argv[2]), Path(sys.argv[3]))
