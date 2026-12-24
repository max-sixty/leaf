"""Browser tests of comment marks, Go-to addresses and keyboard navigation, with the
page constants and helpers their modules share."""

import io
import math
import struct
from collections import Counter

from in_page import walk_words
from PIL import Image, ImageCms
from render_harness import leaf_page, regions_side_by_side

READING_REGIONS_PAGE = leaf_page(
    "reading region navigation",
    """
  <header><h1>Reading workspace</h1></header>
  <div id="reading-split">
    <lf-pane id="left-reading" label="Left reading">
      <header><button id="left-head">Left header</button></header>
      <div>
        <p id="left-start">Left start with enough words to preserve this landmark.</p>
        <div style="height: 260px"></div>
        <p id="left-landmark">The current left reading has a stable semantic landmark.</p>
        <div style="height: 800px"></div>
        <p id="left-end">Left end</p>
      </div>
      <footer><button id="left-foot">Left footer</button></footer>
    </lf-pane>
    <lf-pane id="right-reading" label="Right reading">
      <header><button id="right-head">Right header</button></header>
      <div>
        <p id="right-start">Right start with enough words to preserve this landmark.</p>
        <div style="height: 320px"></div>
        <p id="right-landmark">The current right reading has a stable semantic landmark.</p>
        <div style="height: 740px"></div>
        <p id="right-end"><button id="right-subject">Right subject</button></p>
      </div>
    </lf-pane>
  </div>
""",
    head=regions_side_by_side("reading-split"),
    layout="workspace",
)

WORDS_BOX = """([id, words]) => {
  const walker = document.createTreeWalker(document.getElementById(id), NodeFilter.SHOW_TEXT);
  let node = walker.nextNode();
  while (!node.data.includes(words)) node = walker.nextNode();
  node.parentElement.scrollIntoView({block: 'center', behavior: 'instant'});
  const range = new Range();
  range.setStart(node, node.data.indexOf(words));
  range.setEnd(node, node.data.indexOf(words) + words.length);
  const b = range.getBoundingClientRect();
  return {box: {x: Math.round(b.x), y: Math.round(b.y),
                width: Math.round(b.width), height: Math.round(b.height)},
          own: getComputedStyle(node.parentElement).color.match(/\\d+/g).slice(0, 3)
            .map(Number)};
}"""
SEEN_APART = 2.3
_TO_LAB = ImageCms.buildTransform(
    ImageCms.createProfile("sRGB"), ImageCms.createProfile("LAB"), "RGB", "LAB"
)


def _apart(one, other):
    """How far apart two sRGB colours look in CIELAB."""
    lab = ImageCms.applyTransform(
        Image.frombytes("RGB", (2, 1), bytes([*one, *other])), _TO_LAB
    )
    assert lab is not None
    l1, a1, b1, l2, a2, b2 = struct.unpack("BbbBbb", lab.tobytes())
    return math.hypot((l1 - l2) * 100 / 255, a1 - a2, b1 - b2)


def _drawn(page, passage):
    """The ground behind a passage's words, their glyph ink, and their computed colour."""
    words = page.evaluate(WORDS_BOX, list(passage))
    box = words["box"]
    shot = Image.open(io.BytesIO(page.screenshot(clip=box))).convert("RGB")
    raw = shot.tobytes()
    counts = Counter(tuple(raw[i : i + 3]) for i in range(0, len(raw), 3))
    ground = counts.most_common(1)[0][0]
    far = {colour: math.dist(colour, ground) for colour in counts}
    top = max(far.values())
    ink = max((n, c) for c, n in counts.items() if far[c] >= 0.85 * top)[1]
    return ground, ink, tuple(words["own"])


def walk_position(page):
    """The keyboard walk's position in words, as the panel says it in its field's place
    (records/walk-position.js, `walkPosition`), such as "Question 1 of 4", or None
    with no walk under way."""
    return walk_words.position(page)


def expect_walk_position(page, text):
    """Wait until the walk says `text` ("Question 1 of 4"), or, with None, until no walk
    is under way."""
    walk_words.position_is.wait(page, text)
