/* The garden as garden.md gives it, and the arithmetic of what fits where. Lengths are cm;
   x runs east from the west board, y runs south from the north board. */
export const BEDS = [
  { id: "long", name: "Long bed", w: 300, h: 90, fact: "Full sun" },
  {
    id: "square", name: "Square bed", w: 120, h: 120, fact: "Full sun",
    fixed: { name: "Rhubarb", x: 0, y: 60, w: 60, h: 60 },
  },
  { id: "bath", name: "Old bath", w: 55, h: 150, fact: "35 cm deep, dries out fast" },
  { id: "shed", name: "Shed bed", w: 60, h: 240, fact: "Shade until about 2 pm" },
];
// gap: between plants; row: between rows; plants: the patch it starts as.
export const PACKETS = [
  { id: "broad-bean", name: "Broad bean", kind: "Aquadulce", gap: 20, row: 45, plants: 5, family: "pod", when: "February–March", note: "Dislikes onions and garlic." },
  { id: "pea", name: "Pea", kind: "Kelvedon Wonder", gap: 5, row: 60, plants: 20, family: "pod", when: "March–June", note: "Dislikes onions and garlic. Wants something to climb." },
  { id: "runner-bean", name: "Runner bean", kind: "Scarlet Emperor", gap: 25, row: 60, plants: 4, family: "pod", when: "May", note: "Dislikes onions and beetroot. 2 m tall, so it shades whatever is north of it." },
  { id: "carrot", name: "Carrot", kind: "Nantes", gap: 5, row: 20, plants: 20, family: "root", when: "April–June", note: "Likes being near onions. Dislikes dill. Long root.", longRoot: true },
  { id: "parsnip", name: "Parsnip", kind: "Tender and True", gap: 15, row: 30, plants: 6, family: "root", when: "March", note: "In the ground until winter. Long root. The packet is from 2022, and parsnip seed doesn't keep.", longRoot: true },
  { id: "beetroot", name: "Beetroot", kind: "Boltardy", gap: 10, row: 25, plants: 10, family: "root", when: "April–July", note: "Dislikes runner beans." },
  { id: "onion", name: "Onion", kind: "Ailsa Craig", gap: 15, row: 25, plants: 6, family: "onion", when: "January indoors, out in April", note: "Dislikes peas and every kind of bean." },
  { id: "leek", name: "Leek", kind: "Musselburgh", gap: 15, row: 30, plants: 6, family: "onion", when: "March, moved in June", note: "Dislikes peas and beans. Can follow the broad beans once they're out, so it may lie over them here." },
  { id: "lettuce", name: "Lettuce", kind: "Little Gem", gap: 20, row: 20, plants: 5, family: "leaf", when: "March–August", note: "Fine in shade.", shadeOk: true },
  { id: "chard", name: "Chard", kind: "Bright Lights", gap: 30, row: 30, plants: 3, family: "leaf", when: "April–July", note: "Fine in shade.", shadeOk: true },
  { id: "courgette", name: "Courgette", kind: "Defender", gap: 90, row: 90, plants: 1, family: "fruit", when: "April indoors, out in late May", note: "One plant is plenty." },
  { id: "tomato", name: "Tomato", kind: "Gardener's Delight", gap: 45, row: 45, plants: 1, family: "fruit", when: "March indoors, out in June", note: "Dislikes fennel and anything in the cabbage family." },
  { id: "kale", name: "Kale", kind: "Nero di Toscana", gap: 45, row: 60, plants: 1, family: "cabbage", when: "April–May", note: "Cabbage family. Dislikes tomatoes and runner beans." },
  { id: "fennel", name: "Fennel", kind: "Romanesco", gap: 30, row: 30, plants: 1, family: "fennel", when: "June", note: "Dislikes nearly everything: keep it 60 cm away from any other plant." },
];
const DISLIKES = [
  ["onion", "broad-bean"], ["onion", "pea"], ["onion", "runner-bean"],
  ["leek", "broad-bean"], ["leek", "pea"], ["leek", "runner-bean"],
  ["runner-bean", "beetroot"], ["runner-bean", "kale"], ["tomato", "kale"],
];
export const STEP = 5;
/** Nearer than this counts as neighbours. The notes give the figure for fennel only. */
const NEAR = 60;

export const packetOf = (id) => PACKETS.find((each) => each.id === id);
export const bedOf = (id) => BEDS.find((each) => each.id === id);
const pair = (a, b, x, y) => (a === x && b === y) || (a === y && b === x);

export const sizeOf = ({ packet, plants, rows, turned }) => {
  const { gap, row } = packetOf(packet);
  const along = plants * gap;
  const across = rows * row;
  return turned ? { w: across, h: along } : { w: along, h: across };
};
export const metres = (cm) => (cm >= 100 ? `${cm / 100} m` : `${cm} cm`);
export const sizeWords = (patch) => {
  const { w, h } = sizeOf(patch);
  return `${metres(w)} × ${metres(h)}`;
};
export const countWords = ({ plants, rows }) =>
  `${plants * rows} plant${plants * rows === 1 ? "" : "s"}`;
const boxOf = (patch) => ({ x: patch.x, y: patch.y, ...sizeOf(patch) });
const meets = (a, b) =>
  a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
const apart = (a, b) =>
  Math.round(
    Math.hypot(
      Math.max(0, a.x - b.x - b.w, b.x - a.x - a.w),
      Math.max(0, a.y - b.y - b.h, b.y - a.y - a.h),
    ),
  );
// Leeks are moved in June, into the ground the broad beans leave.
const follows = (a, b) => pair(a.packet, b.packet, "leek", "broad-bean");

/** Everything recorded, read as one plan. */
export function readPlan(state) {
  const sowing = {};
  for (const { id } of PACKETS) sowing[id] = state?.sow?.units?.[id]?.detail?.sowing ?? null;
  const all = Object.values(state?.place?.units ?? {})
    .map((unit) => unit?.detail)
    .filter(Boolean);
  const patches = all
    .filter(({ packet, bed }) => bed && bedOf(bed) && sowing[packet] === "yes")
    .sort((a, b) => (a.patch < b.patch ? -1 : 1));
  const yes = PACKETS.filter(({ id }) => sowing[id] === "yes");
  const waiting = yes.filter(({ id }) => !patches.some(({ packet }) => packet === id));
  const undecided = PACKETS.filter(({ id }) => !sowing[id]);
  const plan = {
    sowing: yes.map(({ id }) => id),
    notSowing: PACKETS.filter(({ id }) => sowing[id] === "no").map(({ id }) => id),
    withoutAPlace: waiting.map(({ id }) => id),
    patches: patches.map(({ patch, packet, bed, x, y, plants, rows, turned }) => ({
      patch, packet, bed, x, y, plants, rows, turned,
    })),
  };
  const sent = state?.settle?.action ? state.settle.detail : null;
  const key = (p) =>
    JSON.stringify([
      p.sowing, p.notSowing,
      p.patches.map((q) => [q.patch, q.packet, q.bed, q.x, q.y, q.plants, q.rows, q.turned]),
    ]);
  const notes = notesOf(patches, sowing);
  return {
    sowing, all, patches, waiting, undecided, plan, notes,
    overlaps: notes.some(({ tone }) => tone === "clash"),
    everSettled: Boolean(sent),
    settled: Boolean(sent) && key(sent) === key(plan),
  };
}

const freeAt = (patch, others) => {
  const box = boxOf(patch);
  const bed = bedOf(patch.bed);
  if (box.x < 0 || box.y < 0 || box.x + box.w > bed.w || box.y + box.h > bed.h) return false;
  if (bed.fixed && meets(box, bed.fixed)) return false;
  return !others.some(
    (other) =>
      other.patch !== patch.patch && other.bed === patch.bed &&
      !follows(other, patch) && meets(box, boxOf(other)),
  );
};
const snap = (cm) => Math.round(cm / STEP) * STEP;

/** The free place nearest to (cx, cy), the centre asked for, turning the patch only where
 *  it doesn't fit as it is. `reach` is how far it may be put from there. */
export function landing(patch, bedId, cx, cy, others, reach = 60) {
  const bed = bedOf(bedId);
  for (const turned of [patch.turned, !patch.turned]) {
    const { w, h } = sizeOf({ ...patch, turned });
    if (w > bed.w || h > bed.h) continue;
    // Measured from the nearest place inside the boards, so an edge is no distance.
    const wantX = Math.min(Math.max(snap(cx - w / 2), 0), bed.w - w);
    const wantY = Math.min(Math.max(snap(cy - h / 2), 0), bed.h - h);
    let best = null;
    let least = reach + 0.1;
    for (let y = 0; y <= bed.h - h; y += STEP)
      for (let x = 0; x <= bed.w - w; x += STEP) {
        const far = Math.hypot(x - wantX, y - wantY);
        if (far >= least) continue;
        const at = { ...patch, bed: bedId, x, y, turned };
        if (freeAt(at, others)) [best, least] = [at, far];
      }
    if (best) return best;
  }
  return null;
}
/** The first free place anywhere in the bed, from its north-west corner. */
export const firstPlace = (patch, bedId, others) =>
  landing(patch, bedId, 0, 0, others, 1000);

/** The next free place from `patch` in one direction, over whatever stands between. */
export function nudge(patch, dx, dy, others) {
  const bed = bedOf(patch.bed);
  for (let at = { ...patch }, n = 0; n < 60; n++) {
    at = { ...at, x: at.x + dx * STEP, y: at.y + dy * STEP };
    const { x, y, w, h } = boxOf(at);
    if (x < 0 || y < 0 || x + w > bed.w || y + h > bed.h) return null;
    if (freeAt(at, others)) return at;
  }
  return null;
}
/** `patch` with another size or turn, at its own corner or the nearest place to it. */
export function resized(patch, change, others) {
  const next = { ...patch, ...change };
  if (freeAt(next, others)) return next;
  const { w, h } = sizeOf(next);
  const at = landing(next, patch.bed, patch.x + w / 2, patch.y + h / 2, others);
  return at && at.turned === next.turned ? at : null;
}
export const whyNot = (patch, bedId) => {
  const bed = bedOf(bedId);
  const { w, h } = sizeOf(patch);
  return Math.min(w, h) > Math.min(bed.w, bed.h) || Math.max(w, h) > Math.max(bed.w, bed.h)
    ? `${packetOf(patch.packet).name} needs ${sizeWords(patch)}, more than the ${bed.name.toLowerCase()} has.`
    : `No free ${sizeWords(patch)} there.`;
};

export function notesOf(patches, sowing) {
  const notes = [];
  const add = (tone, words, ...about) =>
    notes.some((note) => note.words === words) || notes.push({ tone, words, about });
  const name = ({ packet }) => packetOf(packet).name;
  const low = (each) => name(each).toLowerCase();
  const inBed = ({ bed }) => `the ${bedOf(bed).name.toLowerCase()}`;
  patches.forEach((a, i) => {
    const boxA = boxOf(a);
    for (const b of patches.slice(i + 1)) {
      if (a.bed !== b.bed) continue;
      const boxB = boxOf(b);
      const over = meets(boxA, boxB);
      const gap = apart(boxA, boxB);
      const how = gap ? `${gap} cm apart` : "side by side";
      if (over && follows(a, b)) {
        add("good", `The leeks go where the broad beans were, in ${inBed(a)}, once the beans are out.`);
        continue;
      }
      if (over) {
        add("clash", `${name(a)} and ${low(b)} are on the same ground in ${inBed(a)}. Move one.`, a.patch, b.patch);
        continue;
      }
      if (a.packet === b.packet) continue;
      const fennel = [a, b].find(({ packet }) => packet === "fennel");
      const other = a === fennel ? b : a;
      if (fennel) {
        if (gap < 60)
          add("warn", `Fennel wants 60 cm clear all round. In ${inBed(a)} the ${low(other)} is ${gap ? `${gap} cm away` : "right beside it"}.`, a.patch, b.patch);
      } else if (gap < NEAR && DISLIKES.some(([x, y]) => pair(a.packet, b.packet, x, y)))
        add("warn", `${name(a)} and ${low(b)} don't get on, and are ${how} in ${inBed(a)}.`, a.patch, b.patch);
      else if (gap < NEAR && pair(a.packet, b.packet, "carrot", "onion"))
        add("good", `Carrots like being near onions, and in ${inBed(a)} they are.`);
    }
    const { fixed } = bedOf(a.bed);
    if (fixed && meets(boxA, fixed))
      add("clash", `${name(a)} is on the rhubarb. Move it.`, a.patch);
    else if (fixed && a.packet === "fennel" && apart(boxA, fixed) < 60)
      add("warn", `Fennel wants 60 cm clear all round. The rhubarb is ${apart(boxA, fixed) || "0"} cm away.`, a.patch);
    if (a.packet === "runner-bean")
      for (const b of patches) {
        const boxB = boxOf(b);
        if (b.bed === a.bed && b.packet !== a.packet && !packetOf(b.packet).shadeOk &&
            boxB.y < boxA.y && boxB.x < boxA.x + boxA.w && boxA.x < boxB.x + boxB.w)
          add("warn", `The runner beans grow 2 m tall and will shade the ${low(b)} north of them in ${inBed(a)}.`, b.patch);
      }
    if (a.bed === "bath" && packetOf(a.packet).longRoot)
      add("warn", `${name(a)} has a long root, and the old bath is only 35 cm deep.`, a.patch);
  });
  const shaded = [...new Set(patches.filter(({ bed, packet }) => bed === "shed" && !packetOf(packet).shadeOk).map(low))];
  if (shaded.length)
    add("info", `The shed bed is in shade until about 2 pm. Your notes call only lettuce and chard fine in shade, not the ${new Intl.ListFormat("en-GB").format(shaded)}.`);
  if (sowing.parsnip === "yes")
    add("warn", "The parsnip packet is from 2022, and parsnip seed doesn't keep. Fresh seed would be safer.");
  if (patches.some(({ bed }) => bed === "bath"))
    add("info", "The old bath dries out fast, so it will want more watering than the beds.");
  const order = ["clash", "warn", "info", "good"];
  return notes.sort((a, b) => order.indexOf(a.tone) - order.indexOf(b.tone));
}
