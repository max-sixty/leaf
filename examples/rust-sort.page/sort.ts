// The sort film's engine: a faithful JavaScript port of the merge sort that shipped in
// Rust 1.15 (rust-lang/rust#38192, src/libcollections/slice.rs), instrumented so every
// comparison and every element move becomes a step. trace() runs the port once and
// records each step's whole state; frame(film, t) finds the step at time t and eases
// every element from where the previous step left it. The painter draws a frame, so
// playing, scrubbing and stepping are all just a new t.
//
// The port keeps the Rust code's shape: the same backwards scan for natural runs, the
// same insert_head with a lifted tmp and a travelling hole, the same collapse() on the
// top four runs, and the same merge that copies the shorter run into buf. Each step names
// the source line it executes (`line`), and LINES gives that name's numbers in slice.rs,
// which the film holds as its playhead.
// One liberty: MIN_RUN is 6 rather than 32, and the short-slice path (len <= 64: plain
// insertion sort) is not taken, so a 40-element slice shows the run and merge structure.

export const N = 40;
const MIN_RUN = 6;

type Lane = "v" | "tmp" | "buf";
type Address = { lane: Lane; idx: number };
type Run = { start: number; len: number };
type Window = { lo: number; mid: number; hi: number };
type Focus = { start: number; end: number };
type Clause = { key: string; fires: boolean; detail: string; evaluated?: boolean };
type Place = { lane: Lane; slot: number };
type NotePart = string | { tag: "code" | "strong"; text: string };
type Note = string | readonly NotePart[];

const code = (text: string): NotePart => ({ tag: "code", text });
const strong = (text: string): NotePart => ({ tag: "strong", text });

type Actions = {
  pair?: readonly Address[];
  wrote?: Address;
  ptr?: Record<string, Address>;
};

type Reading = {
  kind: keyof typeof PHASE;
  line: keyof typeof LINES | null;
  note: Note;
  phase: Phase;
  v: readonly (number | null)[];
  buf: readonly (number | null)[];
  bufAt: number;
  tmp: { id: number; at: number } | null;
  runs: readonly Run[];
  focus: Focus | null;
  win: Window | null;
  checks: { list: readonly Clause[]; r: number | null } | null;
  cmp: number;
  moves: number;
} & Actions;

type Step = Reading & { start: number; dur: number };
type Phase = "scan" | "insert" | "stack" | "merge" | "done";

export type Film = Readonly<{
  steps: readonly Step[];
  total: number;
  val: readonly number[];
  n: number;
  comparisons: number;
  moves: number;
}>;

export const INPUTS = {
  random: "Random",
  nearly: "Nearly sorted",
  reversed: "Reversed",
  sawtooth: "Sawtooth",
};

export type Input = keyof typeof INPUTS;

export function isInput(value: string): value is Input {
  return Object.hasOwn(INPUTS, value);
}

function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function makeInput(kind: Input, seed = 7) {
  const r = rng(seed);
  const sorted = Array.from({ length: N }, (_, i) => i + 1);
  if (kind === "reversed") return sorted.reverse();
  if (kind === "sawtooth") {
    const tooth = N / 4;
    return sorted.map((_, i) => (i % tooth) * 4 + Math.floor(i / tooth) + 1);
  }
  if (kind === "nearly") {
    const v = sorted.slice();
    for (let k = 0; k < 3; k++) {
      const i = Math.floor(r() * (N - 1));
      const j = Math.min(N - 1, i + 1 + Math.floor(r() * 4));
      [v[i], v[j]] = [v[j]!, v[i]!];
    }
    return v;
  }
  const v = sorted.slice();
  for (let i = N - 1; i > 0; i--) {
    const j = Math.floor(r() * (i + 1));
    [v[i], v[j]] = [v[j]!, v[i]!];
  }
  return v;
}

// A textbook top-down merge sort's comparison count, for the same input: what the sort
// does when it never looks for order already present.
export function plainMergeComparisons(values: readonly number[]) {
  let count = 0;
  const sort = (a: number[]): number[] => {
    if (a.length < 2) return a;
    const m = a.length >> 1;
    const l = sort(a.slice(0, m));
    const r = sort(a.slice(m));
    const out: number[] = [];
    let i = 0;
    let j = 0;
    while (i < l.length && j < r.length) {
      count++;
      out.push(l[i]! <= r[j]! ? l[i++]! : r[j++]!);
    }
    return out.concat(l.slice(i), r.slice(j));
  };
  sort(values.slice());
  return count;
}

// Seconds each kind of step takes at 1×. Comparisons and single moves are quick; the
// steps that change the structure (a run found, a push, a stack check, a copy into buf)
// hold long enough to read.
const DUR = {
  begin: 0.3,
  compare: 0.12,
  reverse: 0.9,
  run: 0.8,
  extend: 0.45,
  lift: 0.32,
  shift: 0.14,
  drop: 0.34,
  push: 0.8,
  collapse: 1.5,
  choose: 1.0,
  "to-buf": 0.7,
  copy: 0.12,
  rest: 0.5,
  merged: 0.7,
  done: 2.5,
};

// Which part of the algorithm a step belongs to, for the timeline strip and the heading.
const PHASE = {
  begin: "scan",
  compare: null,
  reverse: "scan",
  run: "scan",
  extend: "insert",
  lift: "insert",
  shift: "insert",
  drop: "insert",
  push: "stack",
  collapse: "stack",
  choose: "merge",
  "to-buf": "merge",
  copy: "merge",
  rest: "merge",
  merged: "merge",
  done: "done",
} satisfies Record<keyof typeof DUR, Phase | null>;

export function trace(values: readonly number[]): Film {
  const n = values.length;
  const val = values.slice();
  const v: (number | null)[] = values.map((_, i) => i);
  const buf = new Array<number | null>(Math.floor(n / 2)).fill(null);
  let bufAt = 0;
  let tmp: Reading["tmp"] = null;
  const runs: Run[] = [];
  let focus: Focus | null = null;
  let win: Window | null = null;
  let checks: Reading["checks"] = null;
  let phase: Phase = "scan";
  let cmp = 0;
  let moves = 0;
  const readings: Reading[] = [];

  const emit = (
    kind: Reading["kind"],
    line: Reading["line"],
    note: Note,
    extra: Actions & { win?: Window } = {},
  ) => {
    phase = PHASE[kind] ?? phase;
    readings.push({
      kind,
      line,
      note,
      phase,
      v: v.slice(),
      buf: buf.slice(),
      bufAt,
      tmp: tmp && { ...tmp },
      runs: runs.map((r) => ({ ...r })),
      focus: focus && { ...focus },
      win: win && { ...win },
      checks,
      cmp,
      moves,
      ...extra,
    });
  };
  // compare(a, b) == Greater, counted.
  // A comparison only reads occupied slots. A hole is moved or filled before
  // the port advances a pointer to its next operand.
  const value = (id: number | null | undefined) => val[id!]!;
  const gt = (a: number | null | undefined, b: number | null | undefined) => {
    cmp++;
    return value(a) > value(b);
  };
  const at = (lane: Lane, idx: number): Address => ({ lane, idx });

  // insert_head(&mut v[s..e]): v[s] goes into the sorted v[s+1..e].
  const insertHead = (s: number, e: number) => {
    const g = gt(v[s], v[s + 1]);
    emit(
      "compare",
      "ih-test",
      g
        ? [
            code(`v[${s}]`),
            ` = ${value(v[s])} is greater than `,
            code(`v[${s + 1}]`),
            ` = ${value(v[s + 1])}, so it has to move right.`,
          ]
        : [
            code(`v[${s}]`),
            ` = ${value(v[s])} is not greater than `,
            code(`v[${s + 1}]`),
            ": already in place.",
          ],
      { pair: [at("v", s), at("v", s + 1)] },
    );
    if (!g) return;
    tmp = { id: v[s]!, at: s };
    v[s] = null;
    moves++;
    emit("lift", "ih-tmp", [
      `Copy ${value(tmp.id)} out into `,
      code("tmp"),
      ". Its slot is now the hole.",
    ]);
    v[s] = v[s + 1]!;
    v[s + 1] = null;
    tmp.at = s + 1;
    moves++;
    emit(
      "shift",
      "ih-first",
      ["Slide ", code(`v[${s + 1}]`), " left into the hole; the hole moves right."],
      { wrote: at("v", s) },
    );
    for (let i = s + 2; i < e; i++) {
      const g2 = gt(tmp.id, v[i]);
      emit(
        "compare",
        "ih-cmp",
        g2
          ? [code("tmp"), ` ${value(tmp.id)} > ${value(v[i])}: keep sliding.`]
          : [code("tmp"), ` ${value(tmp.id)} ≤ ${value(v[i])}: stop here.`],
        { pair: [at("tmp", 0), at("v", i)] },
      );
      if (!g2) break;
      v[i - 1] = v[i]!;
      v[i] = null;
      tmp.at = i;
      moves++;
      emit("shift", "ih-shift", `Slide ${value(v[i - 1])} left; the hole follows.`, {
        wrote: at("v", i - 1),
      });
    }
    const landed = tmp.at;
    v[landed] = tmp.id;
    tmp = null;
    moves++;
    emit(
      "drop",
      "ih-drop",
      [
        code("hole"),
        " is dropped, and its Drop copies ",
        code("tmp"),
        " into the hole.",
      ],
      { wrote: at("v", landed) },
    );
  };

  // merge(&mut v[lo..hi], mid - lo, buf): the shorter run goes to buf.
  const merge = (lo: number, mid: number, hi: number) => {
    const L = mid - lo;
    const R = hi - mid;
    win = { lo, mid, hi };
    emit(
      "choose",
      "m-choose",
      L <= R
        ? [
            `The left run (${L}) is the shorter: copy it into `,
            code("buf"),
            " and merge forwards, smallest first.",
          ]
        : [
            `The right run (${R}) is the shorter: copy it into `,
            code("buf"),
            " and merge backwards, largest first.",
          ],
    );
    if (L <= R) {
      bufAt = lo;
      for (let k = 0; k < L; k++) {
        buf[k] = v[lo + k]!;
        v[lo + k] = null;
      }
      moves += L;
      emit("to-buf", "m-copy-left", [
        `${L} elements into `,
        code("buf"),
        ". ",
        code(`v[${lo}..${mid}]`),
        " is now the hole the merge fills.",
      ]);
      let left = 0;
      let right = mid;
      let out = lo;
      const ptr = () => ({
        left: at("buf", left),
        right: at("v", right),
        out: at("v", out),
      });
      while (left < L && right < hi) {
        const g = gt(buf[left], v[right]);
        emit(
          "compare",
          "m-fwd-cmp",
          g
            ? [
                strong(`${value(buf[left])} > ${value(v[right])}`),
                ": take from the right run.",
              ]
            : [
                strong(`${value(buf[left])} ≤ ${value(v[right])}`),
                ": take from ",
                code("buf"),
                " (ties go left, so the sort is stable).",
              ],
          { pair: [at("buf", left), at("v", right)], ptr: ptr() },
        );
        let id: number | null;
        if (g) {
          id = v[right]!;
          v[right] = null;
          right++;
        } else {
          id = buf[left]!;
          buf[left] = null;
          left++;
        }
        v[out] = id;
        out++;
        moves++;
        emit(
          "copy",
          "m-fwd-copy",
          [`Copy ${value(id)} to `, code("out"), ", and advance."],
          {
            ptr: ptr(),
            wrote: at("v", out - 1),
          },
        );
      }
      if (left < L) {
        for (let k = left; k < L; k++) {
          v[out++] = buf[k]!;
          buf[k] = null;
        }
        moves += L - left;
        emit("rest", "m-drop", [
          "The right run ran out first. Dropping ",
          code("hole"),
          " copies what is left of ",
          code("buf"),
          " into place.",
        ]);
      }
    } else {
      bufAt = mid;
      for (let k = 0; k < R; k++) {
        buf[k] = v[mid + k]!;
        v[mid + k] = null;
      }
      moves += R;
      emit("to-buf", "m-copy-right", [
        `${R} elements into `,
        code("buf"),
        ". ",
        code(`v[${mid}..${hi}]`),
        " is now the hole the merge fills.",
      ]);
      let left = mid;
      let right = R;
      let out = hi;
      const ptr = () => ({
        left: at("v", left - 1),
        right: at("buf", right - 1),
        out: at("v", out - 1),
      });
      while (lo < left && 0 < right) {
        const g = gt(v[left - 1], buf[right - 1]);
        emit(
          "compare",
          "m-bwd-cmp",
          g
            ? [
                strong(`${value(v[left - 1])} > ${value(buf[right - 1])}`),
                ": take from the left run.",
              ]
            : [
                strong(`${value(v[left - 1])} ≤ ${value(buf[right - 1])}`),
                ": take from ",
                code("buf"),
                " (ties go right, so the sort is stable).",
              ],
          { pair: [at("v", left - 1), at("buf", right - 1)], ptr: ptr() },
        );
        let id: number | null;
        if (g) {
          left--;
          id = v[left]!;
          v[left] = null;
        } else {
          right--;
          id = buf[right]!;
          buf[right] = null;
        }
        out--;
        v[out] = id;
        moves++;
        emit(
          "copy",
          "m-bwd-copy",
          [`Copy ${value(id)} to `, code("out"), ", and step back."],
          {
            ptr: ptr(),
            wrote: at("v", out),
          },
        );
      }
      if (right > 0) {
        for (let k = 0; k < right; k++) {
          v[left + k] = buf[k]!;
          buf[k] = null;
        }
        moves += right;
        emit("rest", "m-drop", [
          "The left run ran out first. Dropping ",
          code("hole"),
          " copies what is left of ",
          code("buf"),
          " into place.",
        ]);
      }
    }
    win = null;
  };

  // collapse(&runs), with every clause evaluated so the page can show which one fired.
  const collapse = (): {
    r: number | null;
    list: readonly Clause[];
    line: "c-none" | "c-pick";
  } => {
    const k = runs.length;
    const len = (i: number) => runs[k - i]!.len;
    const list: Clause[] = [];
    if (k >= 2) {
      list.push({
        key: "start0",
        fires: runs[k - 1]!.start === 0,
        detail: `starts at ${runs[k - 1]!.start}`,
      });
      list.push({
        key: "inv1",
        fires: len(2) <= len(1),
        detail: `${len(2)} <= ${len(1)}`,
      });
      if (k >= 3)
        list.push({
          key: "inv2",
          fires: len(3) <= len(2) + len(1),
          detail: `${len(3)} <= ${len(2)} + ${len(1)}`,
        });
      if (k >= 4)
        list.push({
          key: "inv3",
          fires: len(4) <= len(3) + len(2),
          detail: `${len(4)} <= ${len(3)} + ${len(2)}`,
        });
    }
    const first = list.findIndex((c) => c.fires);
    // `||` short-circuits: clauses after the first that fires are never evaluated.
    list.forEach((c, i) => (c.evaluated = first < 0 || i <= first));
    if (first < 0) return { r: null, list, line: "c-none" };
    const r = k >= 3 && len(3) < len(1) ? k - 3 : k - 2;
    return { r, list, line: "c-pick" };
  };

  emit(
    "begin",
    "loop",
    "Walk the slice from the end, cutting it into natural runs: stretches that are already in order.",
  );
  let end = n;
  while (end > 0) {
    let start = end - 1;
    focus = { start, end };
    if (start > 0) {
      start -= 1;
      focus = { start, end };
      const desc = gt(v[start], v[start + 1]);
      emit(
        "compare",
        "desc-test",
        desc
          ? `${value(v[start])} > ${value(v[start + 1])}: this run is strictly descending.`
          : `${value(v[start])} ≤ ${value(v[start + 1])}: this run is ascending.`,
        { pair: [at("v", start), at("v", start + 1)] },
      );
      if (desc) {
        while (start > 0) {
          const g = gt(v[start - 1], v[start]);
          emit(
            "compare",
            "desc-scan",
            g
              ? `${value(v[start - 1])} > ${value(v[start])}: still descending.`
              : `${value(v[start - 1])} ≤ ${value(v[start])}: the descending run ends.`,
            {
              pair: [at("v", start - 1), at("v", start)],
            },
          );
          if (!g) break;
          start -= 1;
          focus = { start, end };
        }
        const seg = v.slice(start, end).reverse();
        seg.forEach((id, k) => (v[start + k] = id));
        moves += end - start;
        emit(
          "reverse",
          "reverse",
          `Reverse the ${end - start} descending elements in place: one pass, and they form an ascending run.`,
        );
      } else {
        while (start > 0) {
          const g = gt(v[start - 1], v[start]);
          emit(
            "compare",
            "asc-scan",
            !g
              ? `${value(v[start - 1])} ≤ ${value(v[start])}: still ascending.`
              : `${value(v[start - 1])} > ${value(v[start])}: the ascending run ends.`,
            {
              pair: [at("v", start - 1), at("v", start)],
            },
          );
          if (g) break;
          start -= 1;
          focus = { start, end };
        }
      }
    }
    emit("run", "loop", [
      "A natural run ",
      code(`v[${start}..${end}]`),
      `, ${end - start} long.`,
    ]);
    while (start > 0 && end - start < MIN_RUN) {
      emit("extend", "extend", [
        `The run is ${end - start} long, under `,
        code("MIN_RUN"),
        ` (${MIN_RUN}). Insertion sort pulls in the next element.`,
      ]);
      start -= 1;
      focus = { start, end };
      insertHead(start, end);
    }
    runs.push({ start, len: end - start });
    focus = null;
    emit("push", "push", [
      "Push the run ",
      code(`v[${start}..${end}]`),
      " onto the stack of runs waiting to be merged.",
    ]);
    end = start;
    for (;;) {
      const c = collapse();
      checks = { list: c.list, r: c.r };
      emit(
        "collapse",
        c.line,
        c.r === null
          ? runs.length < 2
            ? "One run on the stack: nothing to merge yet."
            : "Every invariant holds, so the stack stays as it is and the scan continues."
          : [
              "A clause fired, so merge ",
              code(`runs[${c.r}]`),
              " with ",
              code(`runs[${c.r + 1}]`),
              ".",
            ],
      );
      if (c.r === null) break;
      const left = runs[c.r + 1]!;
      const right = runs[c.r]!;
      emit(
        "choose",
        "merge-call",
        [
          "Merge ",
          code(`runs[${c.r + 1}]`),
          ` (${left.len}) and `,
          code(`runs[${c.r}]`),
          ` (${right.len}): `,
          code(`v[${left.start}..${right.start + right.len}]`),
          ".",
        ],
        {
          win: {
            lo: left.start,
            mid: left.start + left.len,
            hi: right.start + right.len,
          },
        },
      );
      merge(left.start, left.start + left.len, right.start + right.len);
      runs[c.r] = { start: left.start, len: left.len + right.len };
      runs.splice(c.r + 1, 1);
      emit(
        "merged",
        "merged-run",
        `One run of ${left.len + right.len} replaces the two.`,
      );
    }
    checks = null;
  }
  emit("done", null, `Sorted, with ${cmp} comparisons.`);

  let t = 0;
  const steps = readings.map((reading) => {
    const step = { ...reading, start: t, dur: DUR[reading.kind] };
    t += step.dur;
    return step;
  });
  return { steps, total: t, val, n, comparisons: cmp, moves };
}

// ---------------------------------------------------------------------------------
// Frame: t → the step, its eased progress, and every element's position.

const ease = (p: number) => (p < 0.5 ? 2 * p * p : 1 - (-2 * p + 2) ** 2 / 2);

export function stepAt(film: Film, t: number) {
  let lo = 0;
  let hi = film.steps.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (film.steps[mid]!.start <= t) lo = mid;
    else hi = mid - 1;
  }
  return lo;
}

// Where each element is in a step: in v, in buf (drawn under the slot it was copied
// from), or in tmp (drawn under the hole it will drop into).
function places(step: Step, n: number) {
  const out = new Array<Place>(n);
  step.v.forEach((id, i) => id !== null && (out[id] = { lane: "v", slot: i }));
  step.buf.forEach(
    (id, k) => id !== null && (out[id] = { lane: "buf", slot: step.bufAt + k }),
  );
  if (step.tmp) out[step.tmp.id] = { lane: "tmp", slot: step.tmp.at };
  return out;
}

export function frame(film: Film, t: number) {
  t = Math.max(0, Math.min(film.total - 1e-6, t));
  const i = stepAt(film, t);
  const step = film.steps[i]!;
  const prev = film.steps[Math.max(0, i - 1)]!;
  const p = ease(Math.min(1, (t - step.start) / step.dur));
  const a = places(prev, film.n);
  const b = places(step, film.n);
  const elems = b.map((to, id) => ({ id, value: film.val[id]!, from: a[id], to, p }));
  return { i, step, elems, t, p };
}

// Each line name a step uses, as the source line numbers it stands for in
// slice.rs at 1.15.0. The quoted excerpts answer to those numbers.
export const LINES = {
  "asc-scan": "1561",
  "c-none": "1627",
  "c-pick": "1621",
  "desc-scan": "1556",
  "desc-test": "1555",
  extend: "1569,1571",
  "ih-cmp": "1351",
  "ih-drop": "1357",
  "ih-first": "1348",
  "ih-shift": "1354",
  "ih-test": "1313",
  "ih-tmp": "1332",
  loop: "1550",
  "m-bwd-cmp": "1455",
  "m-bwd-copy": "1460",
  "m-choose": "1414",
  "m-copy-left": "1416",
  "m-copy-right": "1440",
  "m-drop": "1463,1464",
  "m-fwd-cmp": "1431",
  "m-fwd-copy": "1436",
  "merge-call": "1586",
  "merged-run": "1589",
  push: "1575",
  reverse: "1559",
};
