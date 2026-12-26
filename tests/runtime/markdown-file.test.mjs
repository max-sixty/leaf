/* A Markdown file's reading for its preview (`markdownFileFragment`, the default
   package's widgets/markdown-file.js) reads as CommonMark does, and writes the host's
   links and pictures after the rendering, so a host that moves a picture into an element
   of its own, as a Leaf page does with its media, gets that element in the picture's
   place. */
import assert from "node:assert/strict";
import test from "node:test";

import { markdownFileFragment } from "/widgets/markdown-file.js";

test("a host's picture stands where the file's picture stood", () => {
  const fragment = markdownFileFragment("Before ![Chart](chart.png) after.", {
    picture: (image) => {
      const press = image.ownerDocument.createElement("button");
      press.append(image);
      return press;
    },
  });
  assert.equal(
    fragment.firstElementChild?.innerHTML,
    'Before <button><img src="chart.png" alt="Chart"></button> after.',
  );
});

test("a file's `__words__` are bold, where a draft's or a message's stay as typed", () => {
  assert.equal(
    markdownFileFragment("Read __this__ first.", {}).firstElementChild?.innerHTML,
    "Read <strong>this</strong> first.",
  );
});
