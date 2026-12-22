The labels on our seed packets go wrong when a variety has a long name. We print them ourselves, 62 × 29 mm stickers, and they go on the packets people pick up off the rack in the shop. My nephew wrote the label program and he's sent me three ways to fix it, with the code. Can you make me a page to choose from?

> `NAME_CHARS` is 22 because that's what fits across at 14 pt. Anything longer gets `slice`d.
> 31 of the 186 names in `seeds.json` are over. Three ways to go:
>
> **A. `ellipsis()`**: `slice(0, 21) + "…"` so it's obvious it was cut. One-liner.
> **B. `fitPt()`**: scale `pt` by `22 / name.length`, floor of 6. One-liner, no reflow.
> **C. `wrapName()`**: break on words into up to 2 rows. ~10 lines. `ROWS` stays 4 because
> 29 mm won't take a fifth.
>
> I'd do C, it's the proper fix.

`labels.js` as it is now:

```js
const NAME_CHARS = 22; // fits across 62 mm at 14 pt
const NAME_PT = 14;
const BODY_PT = 9;
const ROWS = 4; // all that fits in 29 mm

export function label(seed) {
  const rows = [
    { text: seed.name.slice(0, NAME_CHARS), pt: NAME_PT },
    { text: seed.latin, pt: BODY_PT, italic: true },
    { text: `Sow ${seed.sow}`, pt: BODY_PT },
    { text: `${seed.count} seeds · £${seed.price}`, pt: BODY_PT },
  ];
  return rows.slice(0, ROWS);
}
```

His three versions:

```js
// A
const ellipsis = (name) =>
  name.length > NAME_CHARS ? name.slice(0, NAME_CHARS - 1) + "…" : name;
// name row becomes { text: ellipsis(seed.name), pt: NAME_PT }

// B
const fitPt = (name) =>
  Math.max(6, Math.min(NAME_PT, Math.floor((NAME_PT * NAME_CHARS) / name.length)));
// name row becomes { text: seed.name, pt: fitPt(seed.name) }

// C
function wrapName(name) {
  const lines = [""];
  for (const word of name.split(" ")) {
    const line = `${lines.at(-1)} ${word}`.trim();
    if (line.length <= NAME_CHARS) lines[lines.length - 1] = line;
    else lines.push(word);
  }
  return lines.slice(0, 2);
}
// name row becomes ...wrapName(seed.name).map((text) => ({ text, pt: NAME_PT }))
```

Some of the long ones from `seeds.json`:

```json
[
  { "name": "Climbing French Bean Cobra", "latin": "Phaseolus vulgaris", "sow": "Apr–Jul", "count": 40, "price": "2.95" },
  { "name": "Climbing French Bean Cosse Violette", "latin": "Phaseolus vulgaris", "sow": "Apr–Jul", "count": 40, "price": "3.25" },
  { "name": "Climbing French Bean Blauhilde", "latin": "Phaseolus vulgaris", "sow": "Apr–Jul", "count": 35, "price": "3.25" },
  { "name": "Winter Squash Crown Prince F1", "latin": "Cucurbita maxima", "sow": "Apr–May", "count": 8, "price": "3.95" },
  { "name": "Nasturtium Tip Top Alaska Raspberry Ripple Mixed", "latin": "Tropaeolum majus", "sow": "Mar–Jun", "count": 25, "price": "2.75" }
]
```
