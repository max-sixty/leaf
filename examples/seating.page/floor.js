/* The barn from above: what stands still. Shapes are [tag, class, attributes]. */
import { POSTS, ROOM } from "./plan.js";

const { w: W, h: H } = ROOM;
const line = (d, cls = "ink") => ["path", cls, { d }];
const rect = (x, y, w, h, cls, rx = 0) => [
  "rect",
  cls,
  { x, y, width: w, height: h, rx },
];
const round = (cx, cy, r, cls = "ink") => ["circle", cls, { cx, cy, r }];

const boards = Array.from({ length: 19 }, (_, n) => {
  const y = (n + 1) * 45;
  // Each row of boards breaks somewhere else.
  const breaks = [0, 1, 2].map((k) => ((n * 367 + k * 391) % 1000) + 40);
  return `M0 ${y}H${W}${breaks.map((x) => `M${x} ${y}v-45`).join("")}`;
}).join("");
const parquet = Array.from({ length: 36 }, (_, n) => {
  const [x, y] = [712 + (n % 6) * 31, 328 + Math.floor(n / 6) * 31];
  const lines = [6, 12, 18, 24].map((o) =>
    (n + Math.floor(n / 6)) % 2 ? `M${x} ${y + o}h31` : `M${x + o} ${y}v31`,
  );
  return `M${x} ${y}h31v31h-31z${lines.join("")}`;
}).join("");
const windows = [180, 440, 700]
  .map((x) => `M${x} -5h80M${x} -8.5h80M${x} -1.5h80`)
  .join("");
const posts = POSTS;

export const FLOOR = [
  rect(-12, -12, W + 24, H + 24, "wall"),
  rect(0, 0, W, H, "ground"),
  line(boards, "board"),
  // The low January sun through the windows.
  ...[180, 440, 700].map((x) => line(`M${x} 0h80l70 150h-104z`, "daylight")),
  // The windows, the two doors and the hatch are breaks in the wall.
  line(windows, "gap"),
  rect(-13, 690, 14, 110, "gap-fill"),
  line("M0 690H-54A54 54 0 0 0 0 745A54 54 0 0 0 -54 800H0", "swing"),
  rect(915, -13, 140, 14, "gap-fill"),
  line("M915 -6h140", "swing"),
  ...posts.map(([x, y]) => rect(x - 4, y - 4, 8, 8, "post")),
  // The dance floor.
  line(parquet, "parquet"),
  rect(712, 328, 186, 186, "edge"),
  // The stage: drums, double bass, piano and somebody's guitar.
  rect(925, 325, 155, 194, "stage"),
  round(1034, 383, 15),
  round(1052, 409, 9),
  round(1016, 409, 9),
  round(1050, 359, 8),
  round(1012, 361, 7),
  round(1034, 383, 11, "thin"),
  round(1056, 386, 5),
  line(
    "M952 349c9-9 20-2 17 8c-2 6 3 8 1 15c-3 11-20 12-24 1c-3-8 3-11 2-16c-1-4 1-6 4-8zM961 359l10-26",
  ),
  line(
    "M945 448h46v18c0 14-12 12-18 20c-6 9-28 10-28-4zM945 454h46M951 448v6M957 448v6M963 448v6M969 448v6M975 448v6M981 448v6",
    "ink",
  ),
  round(968, 436, 7),
  line(
    "M1022 467c7-6 14-2 13 5c7 0 10 9 4 13c-7 6-17 0-14-8c-5-2-6-7-3-10zM1040 463l20-19",
    "ink",
  ),
  // The stove, with its logs.
  rect(416, 832, 48, 24, "iron", 4),
  round(440, 844, 7),
  line("M475 840h20M475 846h20M475 852h20M478 837v18M492 837v18"),
  // The cake, by itself.
  round(650, 840, 13),
  round(650, 840, 8, "thin"),
  round(650, 840, 3.5, "thin"),
  // Coats, on both sides of the door.
  line("M14 654v24M8 658h12M8 664h12M8 670h12M8 676h12"),
];
export const LABELS = [
  ["the band", 1002, 541],
  ["dance floor", 805, 426],
  ["kitchen", 985, 20],
  ["stove", 440, 826],
  ["door", -34, 820],
];
/** Where people without a chair stand, just inside the door. On the small map, where their
 *  names need the room, a few of them stand further apart. */
export const waitingSpot = (n, mapped = 0) =>
  mapped && mapped < 5
    ? { x: 36, y: 668 + n * 43, named: true }
    : { x: 34 + Math.floor(n / 5) * 84, y: 700 + (n % 5) * 26 };
