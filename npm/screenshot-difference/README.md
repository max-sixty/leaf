# screenshot-difference

Compares two screenshots and tells what moved from what changed. A banner added at the top
of a page reads as one change and a few moves, where a pixel comparison marks everything
under it.

<img width="1000" alt="Two screenshots of an orders page. A banner was added and a count went from 12 to 14: both are outlined in orange. The cards, the table and the button under them only moved down, and are outlined in blue." src="https://raw.githubusercontent.com/max-sixty/leaf-assets/f1d386f115aacd72ecc63ed38226f31666bcd5f3/npm/screenshot-difference/demo.png">

Orange changed, and blue moved.

## Use

```sh
npm install screenshot-difference pngjs
```

```js
import { readFileSync } from "node:fs";
import { PNG } from "pngjs";
import { compareImages, describeDifference } from "screenshot-difference";

const before = PNG.sync.read(readFileSync("before.png"));
const after = PNG.sync.read(readFileSync("after.png"));

const difference = compareImages(before, after);
console.log(describeDifference(difference)); // "2 changed areas, 6 moved"
for (const { side, kind, x, y, width, height } of difference.regions)
  console.log(side, kind, x, y, width, height); // "after changed 51 119 818 90"
```

It takes any image whose `data` holds four bytes a pixel (red, green, blue, alpha), such as
`pngjs` and a canvas's `getImageData` give. It has no dependencies, and runs in Node and in
browsers.

## What it gives

`compareImages(before, after)` gives:

- `regions`: the places that differ, from the top down. Each is a box in the `before` or the
  `after` image (`side`), and `"changed"` or `"moved"` (`kind`).
- `changed`: how many pixels differ at all.
- `throughout`: whether most of the image changed, as from light to dark. `regions` is then
  empty.
- `width` and `height`: the larger of the two images', which may differ in size.

`describeDifference(difference)` puts that in a few words: `"identical"`, `"only slight
changes"`, `"changed throughout"`, or how many areas changed and moved. A change outlined in
both images counts once.

`changedPixels(before, after)` gives an image to lay over either one, black where a pixel
differs and more opaque the farther it changed.

## How it decides

It reads each image as blocks, such as a word, a paragraph, a button or a card's border, and
looks for each block that differs in the other image. One it finds elsewhere moved. Places
close together are given as one.

A channel has to change by 48 of its 255 levels to be outlined. A screenshot whose pixels all
changed by less reads as `"only slight changes"`.

## Limits

- Content has to move by whole pixels. Text that moves by a fraction of one is drawn with
  other edges, so it reads as changed. That happens where a column's width follows its
  words.
- Text that wraps at another word reads as changed.

## Where it comes from

This is the comparison in [Leaf](https://github.com/max-sixty/leaf), which shows an agent's
before and after screenshots to the person reviewing them. It is developed there, and issues
go to [Leaf's tracker](https://github.com/max-sixty/leaf/issues).
