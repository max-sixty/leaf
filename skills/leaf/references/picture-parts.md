# Parts of a picture

In SVG, an `id` on each shape is enough. Round a canvas or a photo, put an `lf-` element
under a name no package has, and have the page's script name the part that the pointer
or the arrow keys are on. For a cell of a 120 × 80 board, declare the element in
`page/registry.json`:

```json
{ "lf-cells": { "description": "A board.", "visual": { "prefixes": ["cell:"] } } }
```

Then, in the page:

```html
<style>
  #board:focus #here {
    outline: 2px solid var(--lf-ok);
  }
</style>
<lf-cells id="board" tabindex="0" style="display: inline-grid; position: relative">
  <canvas width="960" height="640"></canvas>
  <div id="marks"></div>
</lf-cells>
<script type="module">
  import { scrollIntoView } from "/runtime/leaf.js";

  let here = { id: "cell:0-0" }; // the cell the arrow keys are on
  let pointer;
  for (const type of ["pointermove", "pointerdown"])
    addEventListener(type, (event) => (pointer = event), true);

  function cell(id, boxId = id) {
    const [, x, y] = id.match(/^cell:(\d+)-(\d+)$/) ?? [];
    if (!(x < 120 && y < 80)) return null;
    const box = document.getElementById(boxId) ?? document.createElement("i");
    if (!box.id) {
      box.id = boxId;
      box.style = `position: absolute; pointer-events: none;
        width: calc(100% / 120); height: calc(100% / 80)`;
      document.getElementById("marks").append(box);
    }
    box.style.left = `calc(${x} * 100% / 120)`;
    box.style.top = `calc(${y} * 100% / 80)`;
    return { id, element: box, label: `Cell ${x}, ${y}` };
  }

  document.addEventListener("lf-page-interface", () => {
    const board = document.getElementById("board");
    const pointed = () => {
      const box = board.getBoundingClientRect();
      const x = Math.floor(((pointer.clientX - box.x) / box.width) * 120);
      const y = Math.floor(((pointer.clientY - box.y) / box.height) * 80);
      return `cell:${x}-${y}`;
    };
    const moveTo = (id) => {
      here = cell(id, "here") ?? here;
      document.getElementById("marks").replaceChildren(here.element);
      board.dispatchEvent(new Event("lf-layout", { bubbles: true }));
    };
    board.onpointerdown = () => moveTo(pointed());
    board.onkeydown = (event) => {
      const [x, y] = here.id.match(/\d+/g).map(Number);
      const right = { ArrowLeft: -1, ArrowRight: 1 }[event.key] ?? 0;
      const down = { ArrowUp: -1, ArrowDown: 1 }[event.key] ?? 0;
      if ((!right && !down) || event.altKey || event.ctrlKey || event.metaKey) return;
      event.preventDefault();
      moveTo(`cell:${x + right}-${y + down}`);
      scrollIntoView(here.element, { block: "nearest" });
    };
    const at = (node) => (node === board ? here : pointer && cell(pointed(), "aim"));
    board.lfParts = { at, find: cell, focus: moveTo };
    moveTo(here.id);
  });
</script>
```

The user comments on a part with an Alt-click, by holding a finger on it and then tapping
Leaf's panel, by picking it in Select mode (`s`, or on a phone Menu, then Select), or
with `c` while the keys are on it.

Leaf calls `at` as the user aims a comment, with the board itself when it has focus. It
calls `find` for each comment it shows and each part the keys rest on, and `focus` to put
the keys on a comment's part. Listen for the pointer on the window in the capture
phase, the `true` here. Leaf keeps a press in Select mode from every other listener, and
after a tap `at` would then name no cell, or the last one.

`at` and `find` may return null. Where `find` does, as for a part drawn only on another
day, the comment's mark stands at the picture's top until `reveal(id)` draws the part as
the user opens the comment. It goes by the name that `label(id)` gives or, without one,
the name the part had when they commented.

A part's record holds:

- **`id`** is all you are told, so have it say which part, without spaces: `cell:12-40`,
  or a place such as `at:-0.7436,0.1318` where the user can zoom. Name a bar or a node for
  what it shows, as `bar:loft`, since a bar added before `bar:9` would take its comments.
  Leaf ignores an id whose prefix `visual` doesn't list.
- **`element`** is the empty box the brackets close on. Leaf asks again after a box
  changes, so change one only when it moves. Boxes pile up unless you clear them before
  sending `lf-layout`, as `moveTo` does. Do both after a zoom too. Leaf scrolls to a
  comment's box, so pan by real scrolling, or pan to the part in `reveal(id)`.
- **`label`** names the part to the user.

A widget's view states `lfParts` (`read`, `label`, `find`, `at`, `focus`) with
`declare(node, { lfParts })` from `/runtime/leaf.js`, and reveals parts drawn over time
by answering `Leaf` `Show` requests instead of `lfParts.reveal` (`extending-verbs.md`,
"Places drawn on demand").
