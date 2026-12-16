"""Capture real Leaf UI views for the control-legibility experiment.

Run directly (`uv run python evals/control-legibility/views.py`) before Promptfoo
(`package.json`, `eval:legibility`). Each view opens a real authored example from this
working tree through `leaf_dev.visits` and `leaf_dev.states`, captures two aligned
screenshots of the same region — a clean unnumbered image for cold task discovery and a
magenta-numbered image for in-place control reading — and derives every control's truth
directly from the live rendered DOM's accessible names.

Writes PNGs and `tests.json` into `.tmp/control-legibility/` (or `--out` /
`LEGIBILITY_OUT`).
"""

import argparse
import json
import os
import tempfile
from collections.abc import Callable
from dataclasses import dataclass
from pathlib import Path

from playwright.sync_api import Page

from leaf_dev import ROOT
from leaf_dev.arms import Arm, arm_commit
from leaf_dev.browser import WINDOWS, Window, launch, panel_view
from leaf_dev.example_data import named_source
from leaf_dev.states import (
    State,
    card_reply_empty,
    floating_thread,
    leaf_folded,
    page_search,
)
from leaf_dev.visits import visits

SCALE = 2
DEFAULT_OUT = ROOT / ".tmp" / "control-legibility"


@dataclass(frozen=True)
class DiscoveryTask:
    """One lay-user goal tested on the unnumbered view, anchored to a live DOM control."""

    id: str
    ask: str
    # Case-insensitive substring that must match at least one live control's DOM
    # accessible name in the captured view, so capture fails if the control disappears.
    target: str


@dataclass(frozen=True)
class View:
    """One real Leaf UI surface to capture for both numbered reading and task discovery."""

    name: str
    source: str
    drive: Callable[[Page], None] | None
    window: Window
    # CSS selector scoping which controls are numbered (`None` = whole captured clip).
    control_root: str | None
    # CSS selector framed into the screenshot (`None` = whole viewport).
    clip_selector: str | None
    # Padding (left, top, right, bottom) in CSS pixels around `clip_selector`.
    clip_pad: tuple[int, int, int, int]
    context: str
    tasks: tuple[DiscoveryTask, ...]


APP_BLURB = (
    "This is a screenshot from a web app where an AI agent writes pages and reports "
    "for a human to review, comment on, and make decisions on."
)


def _card_rewrite(page: Page) -> None:
    """Open the first margin thread card and start editing the user's message."""
    card_reply_empty(page)
    page.keyboard.press("ArrowUp")
    page.locator(".lf-msg-editor leaf-text").wait_for(state="visible")
    page.keyboard.insert_text(" Verify no child process remains.")


def _open_on_me(page: Page) -> None:
    """Open On Me via pointer click on the leaf, matching a mouse reader (no key chips)."""
    page.locator(".lf-fp-leaf").click()
    page.locator(panel_view("queue")).wait_for(state="visible")


def _find_highlighted(page: Page) -> None:
    """Open page search for a word present in the paragraph directly above the bar."""
    page_search(page)
    box = page.get_by_role("searchbox", name="Search page text")
    box.fill("runner")
    page.locator(".lf-page-search-status").wait_for(state="visible")


VIEWS: tuple[View, ...] = (
    View(
        name="thread-panel",
        source="ship-review",
        drive=floating_thread,
        window=WINDOWS["macbook"],
        control_root=".lf-floating-panel",
        clip_selector=".lf-floating-panel",
        clip_pad=(48, 48, 48, 16),
        context=(
            f"{APP_BLURB} The user has opened one comment thread inside a floating "
            "panel over the document."
        ),
        tasks=(
            DiscoveryTask(
                id="jump-to-passage",
                ask="Jump to the passage on the page that this comment thread is about",
                target="Show on page",
            ),
            DiscoveryTask(
                id="copy-reply",
                ask="Copy the assistant's 9:58 AM reply (with the follow-up choices) to your clipboard",
                target="Copy as Markdown",
            ),
            DiscoveryTask(
                id="widen-panel",
                ask="Make this thread panel wider to read more comfortably",
                target="Expand",
            ),
            DiscoveryTask(
                id="finish-thread",
                ask="Mark this comment thread as resolved / finished",
                target="Resolve thread",
            ),
        ),
    ),
    View(
        name="thread-card-edit",
        source="review-a-plan",
        drive=_card_rewrite,
        window=WINDOWS["macbook"],
        control_root=".lf-margin-preview",
        clip_selector=".lf-margin-preview",
        clip_pad=(200, 48, 48, 24),
        context=(
            f"{APP_BLURB} A comment thread card is open in the right margin beside the "
            "document, and the user is currently editing their own message inside it."
        ),
        tasks=(
            DiscoveryTask(
                id="discard-edit",
                ask="Throw away your unsaved edits to your message",
                target="Discard",
            ),
            DiscoveryTask(
                id="save-edit",
                ask="Save your edited message",
                target="Save",
            ),
            DiscoveryTask(
                id="open-larger",
                ask="Move this margin thread card into the larger floating panel",
                target="Open in panel",
            ),
            DiscoveryTask(
                id="close-card",
                ask="Close this thread card without throwing away your edit",
                target="Dismiss thread view",
            ),
        ),
    ),
    View(
        name="on-me-panel",
        source="ship-review",
        drive=_open_on_me,
        window=WINDOWS["macbook"],
        control_root=".lf-floating-panel",
        clip_selector=".lf-floating-panel",
        clip_pad=(48, 48, 48, 16),
        context=(
            f"{APP_BLURB} The user has opened the floating bottom panel showing items "
            "that need their attention."
        ),
        tasks=(
            DiscoveryTask(
                id="locate-item",
                ask="Jump to where the first item stands on the page",
                target="Show",
            ),
            DiscoveryTask(
                id="next-item",
                ask="Step to the next item waiting for your input",
                target="Next On Me",
            ),
            DiscoveryTask(
                id="arrange-items",
                ask="Change how the items in this list are grouped or sorted",
                target="Group On Me",
            ),
            DiscoveryTask(
                id="view-threads",
                ask="Switch to the list of all comment threads",
                target="Threads",
            ),
        ),
    ),
    View(
        name="find-bar",
        source="review-a-plan",
        drive=_find_highlighted,
        window=WINDOWS["macbook"],
        control_root=".lf-floating-panel",
        clip_selector=".lf-floating-panel",
        clip_pad=(80, 220, 80, 16),
        context=(
            f"{APP_BLURB} The user is searching the page for the word 'runner' using "
            "the floating bar at the bottom."
        ),
        tasks=(
            DiscoveryTask(
                id="next-match",
                ask="Jump to the next search match on the page",
                target="Next match",
            ),
            DiscoveryTask(
                id="prev-match",
                ask="Jump back to the previous search match on the page",
                target="Previous match",
            ),
            DiscoveryTask(
                id="close-find",
                ask="Close the search bar",
                target="Close search",
            ),
            DiscoveryTask(
                id="page-menu",
                ask="Open the page menu",
                target="Page menu",
            ),
        ),
    ),
    View(
        name="page-surface",
        source="ship-review",
        drive=leaf_folded,
        window=Window((1160, 840)),
        control_root=None,
        clip_selector=None,
        clip_pad=(0, 0, 0, 0),
        context=(
            f"{APP_BLURB} The user is reading a review page with choices, margin marks, "
            "and a collapsed corner button."
        ),
        tasks=(
            DiscoveryTask(
                id="open-waiting",
                ask="Open the panel showing items waiting on you",
                target="On Me",
            ),
            DiscoveryTask(
                id="open-comment",
                ask="Open the comment thread attached to the reconnect stall item",
                target="One reconnect in about 40",
            ),
            DiscoveryTask(
                id="comment-decision",
                ask="Start a new comment on the patch decision box",
                target="Comment",
            ),
            DiscoveryTask(
                id="change-choice",
                ask="Switch the patch decision to hold the patch for a native fix",
                target="Hold the patch",
            ),
        ),
    ),
)

# Compute the screenshot clip rectangle in viewport CSS pixels.
CLIP_SCRIPT = """({ selector, pad }) => {
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  if (!selector) return { x: 0, y: 0, width: vw, height: vh };
  const target = document.querySelector(selector);
  if (!target) throw new Error(`clip selector not found: ${selector}`);
  const r = target.getBoundingClientRect();
  const [left, top, right, bottom] = pad;
  const x1 = Math.max(0, Math.floor(r.left - left));
  const y1 = Math.max(0, Math.floor(r.top - top));
  const x2 = Math.min(vw, Math.ceil(r.right + right));
  const y2 = Math.min(vh, Math.ceil(r.bottom + bottom));
  return { x: x1, y: y1, width: x2 - x1, height: y2 - y1 };
}"""

# Discover every visible, unoccluded interactive control inside `rootSelector` within
# `clip`, read its canonical DOM accessible name and visible label, and return them in
# top-to-bottom, left-to-right reading order.
EXTRACT_SCRIPT = """({ rootSelector, clip }) => {
  const root = rootSelector ? document.querySelector(rootSelector) : document.body;
  if (!root) throw new Error(`control root not found: ${rootSelector}`);
  const selector = [
    "button",
    "[role='button']",
    "a[href]",
    "summary",
    "select",
    "[role='tab']",
    "[role='radio']",
    "[role='checkbox']",
  ].join(", ");

  const intersect = (a, b) => {
    const left = Math.max(a.left, b.left);
    const top = Math.max(a.top, b.top);
    const right = Math.min(a.right, b.right);
    const bottom = Math.min(a.bottom, b.bottom);
    return { left, top, right, bottom, width: right - left, height: bottom - top };
  };

  const clipRect = {
    left: clip.x,
    top: clip.y,
    right: clip.x + clip.width,
    bottom: clip.y + clip.height,
  };

  const visibleBox = (el) => {
    const raw = el.getBoundingClientRect();
    if (raw.width <= 0 || raw.height <= 0) return null;
    let vis = intersect(raw, clipRect);
    for (let p = el.parentElement; p && p !== document.documentElement; p = p.parentElement) {
      const s = getComputedStyle(p);
      if (
        ["hidden", "clip", "scroll", "auto"].includes(s.overflowX) ||
        ["hidden", "clip", "scroll", "auto"].includes(s.overflowY)
      ) {
        vis = intersect(vis, p.getBoundingClientRect());
      }
    }
    if (vis.width < 4 || vis.height < 4) return null;
    const areaRatio = (vis.width * vis.height) / (raw.width * raw.height);
    if (areaRatio < 0.5) return null;
    return vis;
  };

  const visibleText = (el) => {
    const parts = [];
    const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const text = node.data.trim();
      if (!text) continue;
      const host = node.parentElement;
      if (!host) continue;
      let hidden = false;
      for (let cur = host; cur && cur !== el.parentElement; cur = cur.parentElement) {
        const s = getComputedStyle(cur);
        const r = cur.getBoundingClientRect();
        if (
          s.display === "none" ||
          s.visibility === "hidden" ||
          Number(s.opacity) === 0 ||
          parseFloat(s.fontSize) === 0 ||
          s.clipPath === "inset(50%)" ||
          s.clip === "rect(0px, 0px, 0px, 0px)" ||
          (r.width <= 1 && r.height <= 1)
        ) {
          hidden = true;
          break;
        }
      }
      if (!hidden) parts.push(text);
    }
    return parts.join(" ").replace(/\\s+/g, " ").trim();
  };

  const accessibleName = (el, visText) => {
    const aria = el.getAttribute("aria-label")?.trim();
    if (aria) return aria;
    const labelledBy = el.getAttribute("aria-labelledby")?.trim();
    if (labelledBy) {
      const text = labelledBy
        .split(/\\s+/)
        .map((id) => document.getElementById(id)?.textContent?.trim() ?? "")
        .filter(Boolean)
        .join(" ");
      if (text) return text;
    }
    const title = el.getAttribute("title")?.trim();
    if (title) return title;
    if (visText) return visText;
    return (el.textContent || "").replace(/\\s+/g, " ").trim();
  };

  const raw = [...root.querySelectorAll(selector)];
  const kept = [];
  for (const el of raw) {
    // Custom-faced native <select> overlays keep opacity:0 over a visible parent face.
    const visibleHost = el.tagName === "SELECT" && el.parentElement ? el.parentElement : el;
    if (!visibleHost.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })) continue;
    const vis = visibleBox(el);
    if (!vis) continue;
    const cx = vis.left + vis.width / 2;
    const cy = vis.top + vis.height / 2;
    const hit = document.elementFromPoint(cx, cy);
    if (!hit || (!el.contains(hit) && !hit.contains(el))) continue;
    const visText = el.tagName === "SELECT" ? "" : visibleText(el);
    const name = accessibleName(el, visText);
    if (!name) continue;
    const iconHost = el.tagName === "SELECT" && el.parentElement ? el.parentElement : el;
    kept.push({ el, iconHost, vis, visText, name });
  }

  // Drop controls nested inside another kept control so every click target appears once.
  const deduped = kept.filter(
    (item) => !kept.some((other) => other !== item && other.el.contains(item.el)),
  );

  // Reading order: top-to-bottom in 14px row bands, then left-to-right.
  deduped.sort((a, b) => {
    const rowDiff = Math.round(a.vis.top / 14) - Math.round(b.vis.top / 14);
    return rowDiff || a.vis.left - b.vis.left;
  });

  return deduped.map(({ el, iconHost, vis, visText, name }, idx) => ({
    n: idx + 1,
    name,
    visible_text: visText,
    has_word_label: /[A-Za-z]{2,}/.test(visText),
    tag: el.tagName.toLowerCase(),
    role: el.getAttribute("role") || (el.tagName === "BUTTON" ? "button" : null),
    icon: iconHost.querySelector("svg[data-lf-icon]")?.getAttribute("data-lf-icon") ?? null,
    box: {
      left: Math.round(vis.left),
      top: Math.round(vis.top),
      right: Math.round(vis.right),
      bottom: Math.round(vis.bottom),
      width: Math.round(vis.width),
      height: Math.round(vis.height),
    },
  }));
}"""

# Place collision-free magenta number pills outside every control, with thin white-cased
# leader lines pointing to each control's nearest outer edge so icons stay unobstructed.
ANNOTATE_SCRIPT = """({ controls, clip }) => {
  document.getElementById("legibility-overlay")?.remove();
  const overlay = document.createElement("div");
  overlay.id = "legibility-overlay";
  overlay.style.cssText =
    "position:fixed;inset:0;pointer-events:none;z-index:2147483647;";

  const SVG_NS = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(SVG_NS, "svg");
  svg.setAttribute("width", String(window.innerWidth));
  svg.setAttribute("height", String(window.innerHeight));
  svg.style.cssText = "position:fixed;inset:0;overflow:visible;";
  overlay.append(svg);

  const bounds = {
    left: clip.x + 4,
    top: clip.y + 4,
    right: clip.x + clip.width - 4,
    bottom: clip.y + clip.height - 4,
  };

  const overlaps = (a, b, pad = 0) =>
    a.left < b.right + pad &&
    a.right > b.left - pad &&
    a.top < b.bottom + pad &&
    a.bottom > b.top - pad;

  const insideBounds = (b) =>
    b.left >= bounds.left &&
    b.right <= bounds.right &&
    b.top >= bounds.top &&
    b.bottom <= bounds.bottom;

  // Segment-vs-box intersection so a leader line never cuts across another control.
  const segmentHitsBox = (x1, y1, x2, y2, box) => {
    let t0 = 0;
    let t1 = 1;
    const dx = x2 - x1;
    const dy = y2 - y1;
    const checks = [
      [-dx, x1 - box.left],
      [dx, box.right - x1],
      [-dy, y1 - box.top],
      [dy, box.bottom - y1],
    ];
    for (const [p, q] of checks) {
      if (p === 0) {
        if (q < 0) return false;
      } else {
        const r = q / p;
        if (p < 0) {
          if (r > t1) return false;
          if (r > t0) t0 = r;
        } else {
          if (r < t0) return false;
          if (r < t1) t1 = r;
        }
      }
    }
    return t0 <= t1;
  };

  const controlBoxes = controls.map((c) => c.box);
  const placed = [];

  for (let i = 0; i < controls.length; i++) {
    const control = controls[i];
    const r = control.box;
    const cx = (r.left + r.right) / 2;
    const cy = (r.top + r.bottom) / 2;
    const bw = control.n >= 10 ? 22 : 18;
    const bh = 18;
    const candidates = [];
    // Wide buttons (e.g. full-width Done) sit directly under option text, so place their
    // badges on the left/right rail first; compact icons prefer above, left, right, below.
    const wide = r.width >= 120;
    for (const gap of [8, 22, 36, 52]) {
      if (wide) {
        candidates.push([r.left - gap - bw / 2, cy]);
        candidates.push([r.right + gap + bw / 2, cy]);
        candidates.push([cx, r.top - gap - bh / 2]);
        candidates.push([cx, r.bottom + gap + bh / 2]);
      } else {
        candidates.push([cx, r.top - gap - bh / 2]);
        candidates.push([r.left - gap - bw / 2, cy]);
        candidates.push([r.right + gap + bw / 2, cy]);
        candidates.push([cx, r.bottom + gap + bh / 2]);
      }
      for (const shift of [-18, 18, -36, 36]) {
        candidates.push([cx + shift, r.top - gap - bh / 2]);
        candidates.push([cx + shift, r.bottom + gap + bh / 2]);
      }
      for (const shift of [-18, 18]) {
        candidates.push([r.left - gap - bw / 2, cy + shift]);
        candidates.push([r.right + gap + bw / 2, cy + shift]);
      }
    }

    let chosen = null;
    for (const [px, py] of candidates) {
      const box = {
        left: px - bw / 2,
        top: py - bh / 2,
        right: px + bw / 2,
        bottom: py + bh / 2,
      };
      if (!insideBounds(box)) continue;
      if (controlBoxes.some((cb) => overlaps(box, cb, 2))) continue;
      if (placed.some((pb) => overlaps(box, pb, 3))) continue;
      const tx = Math.min(Math.max(px, r.left), r.right);
      const ty = Math.min(Math.max(py, r.top), r.bottom);
      const crossesOther = controlBoxes.some(
        (cb, j) => j !== i && segmentHitsBox(px, py, tx, ty, cb),
      );
      if (crossesOther) continue;
      chosen = { px, py, box };
      break;
    }

    if (!chosen) {
      // Fallback inside clip closest to the control's top-left corner.
      const px = Math.min(Math.max(cx, bounds.left + bw / 2), bounds.right - bw / 2);
      const py = Math.min(
        Math.max(r.top - 12 - bh / 2, bounds.top + bh / 2),
        bounds.bottom - bh / 2,
      );
      chosen = {
        px,
        py,
        box: {
          left: px - bw / 2,
          top: py - bh / 2,
          right: px + bw / 2,
          bottom: py + bh / 2,
        },
      };
    }
    placed.push(chosen.box);

    // Closest point on the control's outer border, pulled back 2px so the icon stays clean.
    const tx = Math.min(Math.max(chosen.px, r.left), r.right);
    const ty = Math.min(Math.max(chosen.py, r.top), r.bottom);
    const dx = chosen.px - tx;
    const dy = chosen.py - ty;
    const dist = Math.hypot(dx, dy) || 1;
    const ex = tx + (dx / dist) * Math.min(2, dist / 2);
    const ey = ty + (dy / dist) * Math.min(2, dist / 2);

    for (const [stroke, width] of [
      ["#ffffff", "3"],
      ["#c0007a", "1.4"],
    ]) {
      const line = document.createElementNS(SVG_NS, "line");
      line.setAttribute("x1", chosen.px.toFixed(1));
      line.setAttribute("y1", chosen.py.toFixed(1));
      line.setAttribute("x2", ex.toFixed(1));
      line.setAttribute("y2", ey.toFixed(1));
      line.setAttribute("stroke", stroke);
      line.setAttribute("stroke-width", width);
      line.setAttribute("stroke-linecap", "round");
      svg.append(line);
    }

    const badge = document.createElement("span");
    badge.textContent = String(control.n);
    badge.style.cssText = [
      "position:fixed",
      `left:${(chosen.px - bw / 2).toFixed(1)}px`,
      `top:${(chosen.py - bh / 2).toFixed(1)}px`,
      `width:${bw}px`,
      `height:${bh}px`,
      "border-radius:9px",
      "background:#c0007a",
      "color:#ffffff",
      "font:700 11px/18px system-ui,-apple-system,sans-serif",
      "text-align:center",
      "box-shadow:0 0 0 1.5px #ffffff, 0 1px 2px rgba(0,0,0,0.28)",
    ].join(";");
    overlay.append(badge);
  }

  document.body.append(overlay);
}"""


def _resolve_tasks(view: View, controls: list[dict]) -> list[dict]:
    """Bind each discovery task to its live captured DOM control(s), failing fast if missing."""
    resolved = []
    for task in view.tasks:
        needle = task.target.casefold()
        matches = [c for c in controls if needle in c["name"].casefold()]
        if not matches:
            available = ", ".join(f"#{c['n']} {c['name']!r}" for c in controls)
            raise RuntimeError(
                f"{view.name}: discovery task {task.id!r} matched no live control for "
                f"{task.target!r}; visible controls: {available}"
            )
        resolved.append(
            {
                "id": task.id,
                "ask": task.ask,
                "target": task.target,
                "controls": [
                    {
                        "n": c["n"],
                        "name": c["name"],
                        "visible_text": c["visible_text"],
                        "icon": c["icon"],
                    }
                    for c in matches
                ],
            }
        )
    return resolved


def _capture_view(
    view: View, out: Path, arm: dict[str, Arm], browser, scratch: Path
) -> list[dict]:
    """Capture one view's clean/numbered screenshots and build its reading + discovery tests."""
    captured: dict = {}

    def read(_arm: str, visit) -> None:
        page: Page = visit.page
        clip = page.evaluate(
            CLIP_SCRIPT,
            {"selector": view.clip_selector, "pad": list(view.clip_pad)},
        )
        controls = page.evaluate(
            EXTRACT_SCRIPT,
            {"rootSelector": view.control_root, "clip": clip},
        )
        if not controls:
            raise RuntimeError(f"{view.name}: no visible interactive controls found")
        tasks = _resolve_tasks(view, controls)

        clean_path = (out / f"{view.name}-clean.png").resolve()
        numbered_path = (out / f"{view.name}-numbered.png").resolve()
        page.screenshot(path=str(clean_path), clip=clip)
        page.evaluate(ANNOTATE_SCRIPT, {"controls": controls, "clip": clip})
        page.screenshot(path=str(numbered_path), clip=clip)

        captured["clean"] = str(clean_path)
        captured["numbered"] = str(numbered_path)
        captured["controls"] = controls
        captured["tasks"] = tasks

    state = State(view.name, view.source, view.drive, window=view.window)
    with visits(
        browser,
        arm,
        state,
        named_source(view.source),
        scratch / view.name,
        window=view.window,
        scheme="light",
        read=read,
        scale=SCALE,
    ) as each:
        for _arm_name, visit in each:
            if visit.error:
                raise visit.error

    controls = captured["controls"]
    tasks = captured["tasks"]
    return [
        {
            "description": f"{view.name} / reading",
            "vars": {
                "mode": "reading",
                "image": captured["numbered"],
                "context": view.context,
                "count": len(controls),
            },
            "metadata": {
                "mode": "reading",
                "view": view.name,
                "controls": controls,
            },
        },
        {
            "description": f"{view.name} / discovery",
            "vars": {
                "mode": "discovery",
                "image": captured["clean"],
                "context": view.context,
                "tasks": "\n".join(
                    f"{i}. [{t['id']}] {t['ask']}" for i, t in enumerate(tasks, start=1)
                ),
            },
            "metadata": {
                "mode": "discovery",
                "view": view.name,
                "numbered_image": captured["numbered"],
                "controls": controls,
                "tasks": tasks,
            },
        },
    ]


def capture_views(out: Path, views: tuple[View, ...] = VIEWS) -> list[dict]:
    """Capture every view from the current checkout into `out` and write `tests.json`."""
    out.mkdir(parents=True, exist_ok=True)
    tests: list[dict] = []
    arm = {"head": Arm(ROOT, arm_commit(None))}

    with (
        tempfile.TemporaryDirectory(prefix="leaf-legibility-") as built,
        launch("chromium") as browser,
    ):
        scratch = Path(built)
        for view in views:
            tests.extend(_capture_view(view, out, arm, browser, scratch))

    (out / "tests.json").write_text(json.dumps(tests, indent=2) + "\n")
    return tests


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--out",
        type=Path,
        default=Path(os.environ.get("LEGIBILITY_OUT", str(DEFAULT_OUT))),
        help="Directory for captured screenshots and tests.json.",
    )
    args = parser.parse_args()
    tests = capture_views(args.out)
    print(f"Captured {len(tests) // 2} views ({len(tests)} tests) into {args.out}")


if __name__ == "__main__":
    main()
