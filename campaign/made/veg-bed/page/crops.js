// Half-month steps: 0 = early January 2027, 9 = late May, 15 = late August, 29 = late March 2028.
// n usual number, step for the buttons, s usual spacing (cm), min: closer than this is tight,
// spread: full-grown width (cm), in/full/from/to/out: planted, full size, first pick, last pick, cleared.
// y per plant over the season; one: a plant gives one item however close it stands.
const c = (id, name, group, n, step, s, min, spread, when, y, unit, glyph, extra = {}) => {
  const [inn, full, from, to, out] = when;
  return { id, name, group, n, step, s, min, spread, in: inn, full, from, to, out, y, unit, glyph, ...extra };
};
const F = "Fruit and pods", L = "Leaves", R = "Roots and bulbs";
export const CROPS = [
  c("tomato", "Tomatoes", F, 4, 1, 50, 45, 52, [9, 14, 14, 18, 18], 2.5, "kg", "tomato", { tall: 1 }),
  c("courgette", "Courgettes", F, 1, 1, 90, 75, 92, [9, 13, 12, 18, 18], 16, "", "courgette"),
  c("climbing", "Climbing beans", F, 10, 2, 20, 15, 26, [9, 13, 13, 17, 18], 0.4, "kg", "bean", { tall: 1 }),
  c("dwarf", "Dwarf beans", F, 12, 2, 20, 15, 24, [9, 13, 13, 15, 16], 0.15, "kg", "bean"),
  c("peas", "Peas, in pods", F, 30, 5, 10, 5, 14, [5, 10, 11, 12, 12], 0.08, "kg", "pea", { tall: 1, short: "Peas" }),
  c("broad", "Broad beans", F, 12, 2, 20, 15, 25, [4, 10, 11, 12, 12], 0.25, "kg", "pea", { tall: 1 }),
  c("cucumber", "Outdoor cucumbers", F, 2, 1, 60, 45, 60, [10, 14, 14, 17, 17], 8, "", "cucumber", { short: "Cucumbers" }),
  c("corn", "Sweetcorn", F, 9, 1, 35, 30, 42, [9, 14, 15, 17, 17], 1, "", "corn", { tall: 1, one: 1, item: "cobs" }),
  c("squash", "Winter squash", F, 1, 1, 100, 90, 120, [10, 15, 18, 18, 18], 3, "", "courgette", { short: "Squash" }),
  c("strawberry", "Strawberries", F, 6, 1, 35, 30, 34, [5, 11, 11, 12, 29], 0.25, "kg", "strawberry"),
  c("lettuce", "Lettuces", L, 8, 1, 25, 20, 27, [7, 10, 10, 12, 12], 1, "", "lettuce", { one: 1 }),
  c("leaves", "Salad leaves", L, 12, 2, 15, 10, 17, [6, 9, 8, 12, 12], 0.15, "kg", "lettuce"),
  c("spinach", "Spring spinach", L, 12, 2, 15, 10, 18, [5, 9, 8, 11, 11], 0.15, "kg", "spinach", { short: "Spinach" }),
  c("chard", "Chard", L, 4, 1, 30, 25, 34, [8, 12, 12, 21, 21], 0.6, "kg", "chard"),
  c("kale", "Kale", L, 2, 1, 45, 40, 50, [13, 18, 18, 28, 28], 0.8, "kg", "kale"),
  c("broccoli", "Broccoli", L, 4, 1, 40, 35, 44, [8, 13, 13, 15, 15], 1, "", "broccoli", { one: 1, item: "heads" }),
  c("cabbage", "Winter cabbage", L, 4, 1, 45, 35, 46, [12, 18, 20, 24, 24], 1, "", "cabbage", { one: 1, short: "Cabbage" }),
  c("winterleaves", "Autumn salad leaves", L, 12, 2, 20, 15, 20, [15, 18, 17, 21, 21], 0.12, "kg", "spinach", { short: "Autumn leaves" }),
  c("carrot", "Carrots", R, 50, 10, 8, 6, 12, [7, 12, 13, 18, 19], 0.07, "kg", "carrot"),
  c("beetroot", "Beetroot", R, 24, 4, 10, 8, 14, [7, 11, 12, 17, 17], 1, "", "beetroot", { one: 1 }),
  c("radish", "Radishes", R, 30, 10, 5, 4, 7, [5, 8, 8, 9, 9], 1, "", "beetroot", { one: 1 }),
  c("parsnip", "Parsnips", R, 12, 2, 15, 12, 20, [6, 14, 20, 28, 28], 1, "", "carrot", { one: 1 }),
  c("onion", "Onions, from sets", R, 30, 5, 10, 8, 13, [5, 11, 14, 14, 14], 1, "", "onion", { one: 1, short: "Onions" }),
  c("garlic", "Garlic", R, 16, 4, 15, 10, 16, [3, 10, 12, 12, 12], 1, "", "onion", { one: 1, item: "bulbs" }),
  c("leek", "Leeks", R, 24, 4, 15, 10, 17, [13, 19, 20, 28, 28], 1, "", "leek", { one: 1 }),
  c("potato", "Early potatoes", R, 4, 1, 40, 35, 48, [6, 10, 11, 12, 12], 0.7, "kg", "potato", { short: "Potatoes" }),
];
export const GROUPS = [F, L, R];
export const STARTER = ["tomato", "courgette", "climbing", "peas", "lettuce", "kale", "carrot", "beetroot", "garlic", "leek"];
