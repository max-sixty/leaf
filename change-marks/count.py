"""Count what the comparison's new rule marks that the old one left unmarked.

    uv run python change-marks/count.py PAGES PICTURES [--old REV]

PAGES is a folder of page directories. Each pair of consecutive stored revisions goes
through `changedSince` twice in one headless browser: this checkout's, and REV's, which
git holds. It prints numbers and element names only; a widget no bundled package ships
is "other widget". PICTURES gets a before and after of up to 40 gained marks, with
`index.html` to look through them.

It reads a temporary copy of each page and serves that copy on this machine alone, under
a state home of its own, and the browser can reach nothing off it.
"""

import argparse
import os
import shutil
import subprocess
import sys
import tempfile
from collections import Counter
from itertools import pairwise
from pathlib import Path
from urllib.parse import urljoin

ROOT = Path(__file__).resolve().parent.parent
MODULE = "browser/runtime/features/version-comparison.js"
PICTURED = 40

COMPARE = r"""
async ([before, after, registry, files]) => {
  const load = (path) => import(`/runtime/${path}`);
  const [now, old, { buildPageSource }, { adoptRegistry }] = await Promise.all([
    load("features/version-comparison.js"),
    load("features/version-comparison-old.js"),
    load("records/leaf-root.js"),
    load("state/registry.js"),
  ]);
  if (registry) adoptRegistry(registry);
  const none = new Map();
  const body = (html) => new DOMParser().parseFromString(html, "text/html").body;
  const base = now.paintedSource(buildPageSource(body(before)), none);
  const current = now.paintedSource(buildPageSource(body(after)), none);
  const live = new Map();
  for (const el of current.root.querySelectorAll("*")) {
    const source = current.sourceOf.get(el);
    if (source) live.set(source, el);
  }
  const gaps = (found) =>
    [found.gapBefore, found.gapAfter, found.gapIn].flatMap((each) => [...each]);
  const marks = (found) => new Set([
    ...found.changed,
    ...gaps(found).filter(([at, { gone }]) => gone.length && !found.changed.has(at))
      .map(([, { at }]) => at),
  ]);
  const started = performance.now();
  const was = old.changedSince(old.paintedSource(body(before), none), current, live);
  const between = performance.now();
  const is = now.changedSince(base, current, live);
  const ended = performance.now();
  const [wasMarks, isMarks] = [marks(was), marks(is)];
  // What a gained mark replaced: the block of its id, else the next of its tag taken out.
  const gone = gaps(is).flatMap(([, { gone }]) => gone);
  const from = (el) => {
    const same = el.id && base.doc.getElementById(el.id);
    if (same) return same;
    const i = gone.findIndex((each) => each.localName === el.localName);
    return i < 0 ? null : gone.splice(i, 1)[0];
  };
  // A source node's place in its document, whose keys one walk counts up.
  const place = (source) => Number(source?.key.slice(1));
  // An element's markup with some edits undone, each of which nobody sees, so two
  // sources that agree here differ only by those.
  const HUSHED = /^(loading|decoding|fetchpriority|class|role|alt|title|tabindex|aria-.*)$/;
  const hushed = (el, digests, undo) => {
    const held = [el, ...el.querySelectorAll("*")]
      .filter((each) => !(undo.has("ids") && each.closest("metadata")));
    const ids = new Map(held.flatMap(({ id }, i) => (id ? [[id, `~${i}`]] : [])));
    const read = (text) => {
      let out = text.replace(/\s+/g, "").replace(/\/revisions\/\w+(?=\/)/g, "");
      if (undo.has("ids"))
        out = out.replace(/#([\w:.-]+)/g, (all, id) => (ids.has(id) ? ids.get(id) : all));
      if (undo.has("files"))
        out = out.replace(/\/(?:page|media)\/[^\s"'(),]+/g, (path) => digests[path] ?? path);
      return out;
    };
    return held.map((each) => {
      const own = [...each.childNodes].map((node) => (node.nodeType === 3 ? node.data : "|"));
      const attrs = [...each.attributes]
        .filter(({ name }) => !(undo.has("attributes") && HUSHED.test(name)))
        .map(({ name, value }) =>
          `${name}=${name === "id" && undo.has("ids") ? ids.get(value) : read(value)}`);
      if (undo.has("order")) attrs.sort();
      return `${each.localName} ${attrs.join(" ")}>${read(own.join(""))}`;
    }).join("<");
  };
  const EDITS = {
    "attributes in another order": ["order"],
    "an id renamed, as a drawing tool does anew": ["ids"],
    "a class, a label or a loading hint": ["attributes"],
    "a file renamed with the same bytes": ["files"],
    "several of these": ["order", "ids", "attributes", "files"],
  };
  const unseen = (was, el) => was && Object.keys(EDITS).find((edit) => {
    const undo = new Set(EDITS[edit]);
    return hushed(was, files[0], undo) === hushed(el, files[1], undo);
  });
  const seat = (side, el) => el && {
    tag: el instanceof HTMLUnknownElement ? "other element" : el.localName,
    place: place(side.sourceOf.get(el)) - place(side.sourceOf.get(side.root.firstElementChild)),
  };
  return {
    old: wasMarks.size,
    lost: [...wasMarks].filter((el) => !isMarks.has(el)).length,
    ms: [between - started, ended - between],
    gained: [...isMarks].filter((el) => !wasMarks.has(el)).map((el) => {
      const gap = !is.changed.has(el);
      const replaced = gap ? null : from(el);
      return {
        gap,
        unseen: unseen(replaced, el) ?? null,
        after: seat(current, el),
        before: seat(base, replaced),
      };
    }),
  };
}
"""

# The live element drawn from the source node at a place in its document.
SEATED = """
async (place) => {
  const { drawnFrom } = await import("/runtime/base/ui-marks.js");
  const drawn = [...document.body.querySelectorAll("*")]
    .map((el) => [el, Number(drawnFrom(el)?.key.slice(1))])
    .filter(([, key]) => !Number.isNaN(key));
  const found = drawn.find(([, key]) => key - drawn[0][1] === place)?.[0];
  if (!found) return null;
  for (let at = found; at; at = at.parentElement)
    if (at.localName === "details") at.open = true;
  found.scrollIntoView({ block: "center" });
  return found;
}
"""


def quiet() -> None:
    """Give way to whatever the person at this machine is doing."""
    if sys.platform == "darwin" and os.environ.get("CHANGE_MARKS_QUIET") != "1":
        os.environ["CHANGE_MARKS_QUIET"] = "1"
        policy = "/usr/sbin/taskpolicy"
        os.execv(policy, [policy, "-b", sys.executable, *sys.argv])
    os.nice(19)


def arguments():
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("pages", type=Path)
    parser.add_argument("pictures", type=Path)
    parser.add_argument(
        "--old", default="3a81cf3327", help="the revision of the old rule"
    )
    return parser.parse_args()


def delivered(page: Path, number: int) -> tuple[str, dict | None, dict[str, str]]:
    """The document a tab is sent for one revision, the registry it is read by, or None
    where its packages don't resolve here, and the digest of each file it holds."""
    from leaf.base.refusals import Refused
    from leaf.serving.revision_delivery import DeliveryAddress, rebase_document
    from leaf.source.revision_artifact import read_revision

    reading = read_revision(page, number)
    try:
        registry = reading.registry
    except Refused:
        registry = None
    address = DeliveryAddress("", f"/revisions/{number:016x}")
    source = reading.document.data.decode()
    files = {
        path: held["digest"] for path, held in reading.manifest["resources"].items()
    }
    return rebase_document(source, address, registry=registry), registry, files


def picture(tab, seat, to: Path) -> bool:
    """Draw the element of `seat` in the revision `tab` shows, false where it shows none."""
    from playwright.sync_api import Error

    try:
        found = tab.evaluate_handle(SEATED, seat["place"]).as_element()
        box = found and found.bounding_box()
        if not box or not box["width"] or not box["height"]:
            return False
        clip = {
            "x": max(box["x"] - 12, 0),
            "y": max(box["y"] - 12, 0),
            "width": min(box["width"] + 24, 700),
            "height": min(box["height"] + 24, 440),
        }
        tab.screenshot(path=to, clip=clip)
        return True
    except Error:
        return False


def pictures_of(page: Path, wanted: list, context, address: str, to: Path, shown: list):
    """Draw each wanted mark's two sides, each revision opened once."""
    from playwright.sync_api import Error

    from leaf.base.files import revision_path
    from leaf.source.render_probes import wait_until_ready

    tabs = {}

    def opened(number: int):
        if number not in tabs:
            tabs[number] = tab = context.new_page()
            tab.set_default_timeout(8_000)
            try:
                tab.goto(
                    urljoin(root, f"/revisions/{revision_path(page, number).name}")
                )
                wait_until_ready(tab, timeout_ms=4_000)
            except (Error, TimeoutError):
                pass  # The picture shows as much of the page as drew.
        return tabs[number]

    first = context.new_page()
    first.goto(address, wait_until="commit")
    root = first.url
    first.close()
    for before, after, mark in wanted:
        stem = f"{len(shown) + 1:02d}"
        sides = ((before, mark["before"], "before"), (after, mark["after"], "after"))
        shown.append(
            (
                stem,
                *(
                    bool(seat and seat["place"] is not None)
                    and picture(opened(number), seat, to / f"{stem}-{side}.png")
                    for number, seat, side in sides
                ),
            )
        )
    for tab in tabs.values():
        tab.close()


def main() -> None:
    args = arguments()
    quiet()
    show = ["git", "-C", str(ROOT), "show", f"{args.old}:{MODULE}"]
    old = subprocess.run(show, check=True, capture_output=True, text=True).stdout
    args.pictures.mkdir(parents=True, exist_ok=True)
    folders = sorted({found.parent for found in args.pages.glob("**/revisions")})

    with tempfile.TemporaryDirectory(prefix="change-marks-") as made:
        scratch = Path(made)
        for name in list(os.environ):
            if name.startswith(("CLAUDE", "CODEX", "LEAF", "AI_AGENT")):
                del os.environ[name]
        for name in ("STATE", "CONFIG", "CACHE"):
            os.environ[f"XDG_{name}_HOME"] = str(scratch / name.lower())
        run(folders, args.pictures, old, scratch)


def run(folders: list[Path], pictures: Path, old: str, scratch: Path) -> None:
    from leaf.base.files import list_revisions
    from leaf_dev.browser import headless_shell, load
    from leaf_dev.page_fixtures import leaf_in_process
    from leaf_dev.serving import serving

    bundled = [
        p.parent.name for p in sorted((ROOT / "packages").glob("*/package.json"))
    ]
    bundled = bundled or [
        p.name for p in sorted((ROOT / "packages").iterdir()) if p.is_dir()
    ]
    host = scratch / "host"
    selection = [part for name in bundled for part in ("--package", name)]
    leaf_in_process("page", "init", *selection, str(host))
    (host / "index.html").write_text(
        "<!doctype html><html lang=en><head><meta charset=utf-8><title>Host</title>"
        "</head><body><main><h1>Host</h1></main></body></html>"
    )
    leaf_in_process("page", "stamp", str(host), "--text", "host")

    totals, kinds, unseen, spent = Counter(), Counter(), Counter(), [0.0, 0.0]
    shown: list[tuple[str, bool, bool]] = []
    # Every request outside this machine goes to a proxy that isn't there.
    nowhere = {"server": "http://127.0.0.1:9", "bypass": "127.0.0.1"}
    with (
        headless_shell(proxy=nowhere) as browser,
        serving(ROOT, scratch / "state", host) as address,
    ):
        context = browser.new_context(viewport={"width": 1000, "height": 900})
        tab = context.new_page()
        tab.route(
            "**/version-comparison-old.js*",
            lambda route: route.fulfill(content_type="text/javascript", body=old),
        )
        load(tab, address)
        known = set(
            tab.evaluate(
                "async () => Object.keys((await import('/runtime/state/registry.js')).registry)"
            )
        )

        for folder in folders:
            page = scratch / "copy" / "page"
            shutil.rmtree(page, ignore_errors=True)
            totals["pages"] += 1
            wanted = []
            try:
                shutil.copytree(folder, page, ignore=shutil.ignore_patterns("*.sock"))
                numbers = list_revisions(page)
            except Exception:
                totals["pages not read"] += 1
                continue
            for before, after in pairwise(numbers):
                totals["pairs"] += 1
                try:
                    one, _, was = delivered(page, before)
                    two, registry, now = delivered(page, after)
                    found = tab.evaluate(COMPARE, [one, two, registry, [was, now]])
                except Exception:
                    totals["pairs not compared"] += 1
                    continue
                spent = [a + b for a, b in zip(spent, found["ms"], strict=True)]
                totals["marks under the old rule"] += found["old"]
                totals["marks lost"] += found["lost"]
                totals["marks gained"] += len(found["gained"])
                totals["pairs that gain marks"] += bool(found["gained"])
                for mark in found["gained"]:
                    if mark["unseen"]:
                        unseen[mark["unseen"]] += 1
                    tag = mark["after"]["tag"]
                    named = tag if "-" not in tag or tag in known else "other widget"
                    kinds[
                        f"{named}, one taken out beside it" if mark["gap"] else named
                    ] += 1
                    wanted.append((before, after, mark))
            wanted = wanted[: PICTURED - len(shown)]
            if wanted:
                try:
                    with serving(
                        ROOT, scratch / f"state-{totals['pages']}", page
                    ) as at:
                        pictures_of(page, wanted, context, at, pictures, shown)
                except Exception:
                    totals["pages not pictured"] += 1

    cells = "".join(
        f"<tr><th>{stem}"
        + "".join(
            f'<td><img src="{stem}-{side}.png">' if drew else "<td>not drawn"
            for side, drew in (("before", before), ("after", after))
        )
        for stem, before, after in shown
    )
    (pictures / "index.html").write_text(
        "<!doctype html><meta charset=utf-8><title>Gained marks</title><style>img"
        "{max-width:46vw;border:1px solid #ccc}</style><table><tr><th><th>Before<th>After"
        + cells
    )
    for name in ("pages", "pairs", "pairs not compared", "marks under the old rule",
                 "marks lost", "marks gained", "pairs that gain marks"):  # fmt: skip
        print(f"{totals[name]:6}  {name}")
    for name, count in kinds.most_common():
        print(f"{count:6}    {name}")
    print(f"{unseen.total():6}  false marks: gained for an edit nobody sees")
    for name, count in unseen.most_common():
        print(f"{count:6}    {name}")
    print(
        f"{spent[0]:6.0f}  ms comparing, old rule\n{spent[1]:6.0f}  ms comparing, new rule"
    )


if __name__ == "__main__":
    main()
