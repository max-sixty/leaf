// The sort frame's drawing, in the stage's own pixels. The lanes stretch with the
// pane while labels keep their size. The clauses sit beside the run stack where
// their verdicts fit and below it in a narrower stage.
import type { Html } from "/vendor/effect-ui.js";
import type { frame } from "../sort.js";

type Frame = ReturnType<typeof frame>;
type Step = Frame["step"];

export const colors = {
  card: "var(--lf-card)",
  field: "var(--lf-field)",
  ink: "var(--lf-ink)",
  ink2: "var(--lf-ink-2)",
  muted: "var(--lf-muted)",
  rule: "var(--lf-rule)",
  faint: "color-mix(in srgb, var(--lf-muted) 42%, var(--lf-card))",
  accent: "var(--lf-accent)",
  accentTint: "var(--lf-accent-tint)",
  mark: "var(--lf-series-4)",
  ok: "var(--lf-ok)",
  warn: "var(--lf-warn)",
  warnTint: "var(--lf-warn-tint)",
  danger: "var(--lf-danger)",
  sans: "var(--lf-sans)",
  mono: "var(--lf-mono)",
};
const C = colors;

const CLAUSES = [
  { key: "start0", text: "runs[n-1].start == 0", needs: 2 },
  { key: "inv1", text: "runs[n-2].len <= runs[n-1].len", needs: 2 },
  { key: "inv2", text: "runs[n-3].len <= runs[n-2].len + runs[n-1].len", needs: 3 },
  { key: "inv3", text: "runs[n-4].len <= runs[n-3].len + runs[n-2].len", needs: 4 },
];

const TYPE = 12;
const LINE = 14;
const monoWidth = (chars: number) => chars * TYPE * 0.6;
const X0 = 20;
// The stack and clause comment targets each extend six pixels past their drawing.
const GAP = 14;
const STACK_W = 124;
const STACK_ROWS = 4;
const ROW_H = 26;
const VERDICT_CHARS = 27;

function clauseLines(text: string, width: number) {
  const [left, right] = text.split(" <= ");
  if (!right || monoWidth(text.length) <= width) return [text];
  const rights =
    monoWidth(right.length + 2) <= width ? [right] : right.split(/ (?=\+ )/);
  return [`${left} <=`, ...rights.map((line) => `  ${line}`)];
}

function geometry(width: number) {
  const W = Math.max(280, Math.round(width));
  const laneW = W - 2 * X0;
  const lane = { top: 41, base: 101, maxH: 50, hitTop: 134, scratch: 235 };
  const title = lane.scratch + 22;
  const stack = { x: X0, title, top: title + 10 };
  const besideX = X0 + STACK_W + GAP;
  const room = W - X0 - besideX;
  const clauses =
    room >= monoWidth(VERDICT_CHARS)
      ? { x: besideX, title, width: room }
      : { x: X0, title: stack.top + STACK_ROWS * ROW_H + 16, width: laneW };
  let y = clauses.title + 4;
  const rows = CLAUSES.map((clause) => {
    const lines = clauseLines(clause.text, clauses.width);
    const top = y;
    y += (lines.length + 1) * LINE + 3;
    return { ...clause, lines, top, bottom: y };
  });
  return { ...lane, W, laneW, stack, clauses, rows, H: y + 8 };
}

const runTone = (index: number) => (index % 2 ? C.mark : C.accent);

function targets(id: string, label: string) {
  return { "data-lf-part": id, "aria-label": label };
}

function drawStack<M>(
  h: Html.H<M>,
  G: ReturnType<typeof geometry>,
  step: Step,
  n: number,
  paused: M,
) {
  const S = G.stack;
  const K = G.clauses;
  const pick = step.checks?.r;
  const { win } = step;
  const label = (x: number, y: number, value: string) =>
    h.svgText
      .attrs({
        x: String(x),
        y: String(y),
        fill: C.muted,
        "font-family": C.sans,
        "font-size": String(TYPE),
      })
      .children(value);
  const hit = (x: number, y: number, width: number, height: number) =>
    h.rect.attrs({
      x: String(x),
      y: String(y),
      width: String(width),
      height: String(height),
      fill: "#000",
      "fill-opacity": "0",
    });

  return [
    h.g
      .attrs(targets("stack:all", "the run stack"))
      .on("click", paused)
      .children(
        hit(
          S.x - 6,
          S.title - LINE,
          STACK_W + 12,
          S.top + STACK_ROWS * ROW_H - (S.title - LINE),
        ),
        label(S.x, S.title, "runs, top first"),
        step.runs.toReversed().map((run, index) => {
          const i = step.runs.length - 1 - index;
          const y = S.top + index * ROW_H;
          const hot =
            (win && run.start >= win.lo && run.start < win.hi) ||
            (pick != null && (i === pick || i === pick + 1));
          return h.g.key(String(i)).children(
            h.rect.attrs({
              x: String(S.x),
              y: String(y),
              width: String(STACK_W),
              height: String(ROW_H - 6),
              rx: "4",
              fill: hot ? C.accentTint : C.field,
              stroke: hot ? C.accent : C.rule,
            }),
            h.rect.attrs({
              x: String(S.x),
              y: String(y + ROW_H - 9),
              width: String((STACK_W * run.len) / n),
              height: "3",
              fill: runTone(i),
            }),
            label(S.x + 8, y + 13, `runs[${i}]`).attrs({
              "font-family": C.mono,
              fill: runTone(i),
            }),
            label(S.x + STACK_W - 8, y + 13, `len ${run.len}`).attrs({
              "font-family": C.mono,
              "text-anchor": "end",
              fill: C.ink2,
            }),
          );
        }),
        step.runs.length === 0 &&
          label(S.x, S.top + 13, "empty").attr("font-style", "italic"),
        label(K.x, K.title, "collapse(): merge if one is true"),
      ),
    h.g.children(
      G.rows.map((row) => {
        const result = step.checks?.list.find((clause) => clause.key === row.key);
        const color = !result?.evaluated ? C.faint : result.fires ? C.danger : C.muted;
        const verdict = result
          ? `${result.evaluated ? (result.fires ? "true → merge" : "false") : "not reached"}  ${result.detail}`
          : step.checks
            ? `not checked: needs ${row.needs} runs`
            : "·";
        return h.g
          .key(row.key)
          .attrs(targets(`check:${row.key}`, `collapse() clause ${row.text}`))
          .on("click", paused)
          .children(
            hit(K.x - 6, row.top + 2, K.width + 6, row.bottom - row.top - 1),
            h.svgText
              .attrs({
                fill: result?.evaluated ? C.ink2 : C.faint,
                "font-family": C.mono,
                "font-size": String(TYPE),
              })
              .children(
                row.lines.map((line, i) =>
                  h.tspan
                    .attrs({ x: String(K.x), y: String(row.top + (i + 1) * LINE) })
                    .children(line),
                ),
              ),
            label(K.x, row.top + (row.lines.length + 1) * LINE, verdict).attrs({
              fill: color,
              "font-family": C.mono,
            }),
          );
      }),
    ),
  ];
}

export function drawSort<M>(
  h: Html.H<M>,
  fr: Frame,
  n: number,
  width: number,
  paused: M,
) {
  const { step } = fr;
  const G = geometry(width);
  const slotWidth = G.laneW / n;
  const barWidth = slotWidth - 3;
  const x = (slot: number) => X0 + slot * slotWidth;
  const across = { x1: String(X0 - 4), x2: String(X0 + G.laneW + 4) };
  const baseline = (y: number) =>
    h.line.attrs({
      ...across,
      y1: String(y + 0.5),
      y2: String(y + 0.5),
      stroke: C.rule,
    });
  const laneLabel = (y: number, words: string) =>
    h.svgText
      .attrs({
        x: String(X0),
        y: String(y),
        fill: C.muted,
        "font-family": C.sans,
        "font-size": String(TYPE),
      })
      .children(words);

  // A tint behind each active window, with the merge midpoint marked.
  const band = (from: number, to: number, fill: string, top: number, bottom: number) =>
    h.rect.attrs({
      x: String(x(from) - 1),
      y: String(top),
      width: String((to - from) * slotWidth + 2),
      height: String(bottom - top),
      fill,
      rx: "4",
    });
  const { win, focus, tmp } = step;
  const midpoint = win && String(x(win.mid) - 1);
  const window = win
    ? [
        band(win.lo, win.hi, C.accentTint, G.top, G.base + 2),
        h.line.attrs({
          x1: midpoint ?? undefined,
          x2: midpoint ?? undefined,
          y1: String(G.top),
          y2: String(G.base + 2),
          stroke: C.accent,
          "stroke-dasharray": "4 3",
        }),
      ]
    : focus && band(focus.start, focus.end, C.field, G.top, G.base + 2);
  const scratchWindow = tmp
    ? band(tmp.at, tmp.at + 1, C.warnTint, 175, G.scratch + 2)
    : win &&
      (step.buf.some((id) => id !== null) || step.kind === "choose") &&
      band(
        step.bufAt,
        step.bufAt + Math.min(win.mid - win.lo, win.hi - win.mid),
        C.field,
        175,
        G.scratch + 2,
      );

  // Which run on the stack each occupied slot belongs to.
  const owner = new Array<number>(n).fill(-1);
  step.runs.forEach((run, i) => owner.fill(i, run.start, run.start + run.len));
  const compared = new Set((step.pair ?? []).map((at) => `${at.lane}:${at.idx}`));
  const written = step.wrote && `${step.wrote.lane}:${step.wrote.idx}`;
  const done = step.kind === "done";
  const bars = fr.elems.map(({ id, value, from, to, p }) => {
    const start = from ?? to;
    const top = 10 + (value / n) * G.maxH;
    const fromY = start.lane === "v" ? G.base : G.scratch;
    const toY = to.lane === "v" ? G.base : G.scratch;
    const at =
      to.lane === "tmp"
        ? "tmp:0"
        : `${to.lane}:${to.lane === "buf" ? to.slot - step.bufAt : to.slot}`;
    const stackIndex = owner[to.slot] ?? -1;
    const comparing = compared.has(at);
    const writing = at === written;
    let fill = C.faint;
    if (done || writing) fill = C.ok;
    if (!done && comparing) fill = C.warn;
    if (!done && !comparing && !writing) {
      if (to.lane !== "v" || (win && to.slot >= win.lo && to.slot < win.hi))
        fill = C.ink2;
      else if (stackIndex >= 0) fill = runTone(stackIndex);
      else if (focus && to.slot >= focus.start && to.slot < focus.end) fill = C.ink2;
    }
    return h.rect.key(String(id)).attrs({
      rx: "2",
      x: String(x(start.slot) + (to.slot - start.slot) * slotWidth * p + 1.5),
      y: String(fromY + (toY - fromY) * p - top),
      width: String(barWidth),
      height: String(top),
      fill,
      opacity:
        stackIndex >= 0 && to.lane === "v" && !done && !comparing && !writing
          ? "0.7"
          : "1",
    });
  });
  const holes = step.v.map(
    (id, slot) =>
      id === null &&
      h.rect.key(String(slot)).attrs({
        x: String(x(slot) + 1.5),
        y: String(G.base - 18),
        width: String(barWidth),
        height: "18",
        rx: "2",
        fill: "none",
        stroke: C.danger,
        "stroke-dasharray": "3 2",
      }),
  );

  // A bracket names its run if all names fit. The stack always names every run.
  const bracket = (start: number, len: number, color: string, name: string) => {
    const left = x(start) + 1;
    const right = x(start + len) - 2;
    const y = G.base + 14;
    return h.g.children(
      h.path.attrs({
        d: `M${left},${y - 5} V${y} H${right} V${y - 5}`,
        fill: "none",
        stroke: color,
        "stroke-width": "1.5",
      }),
      h.svgText
        .attrs({
          x: String((left + right) / 2),
          y: String(y + 15),
          "text-anchor": "middle",
          fill: color,
          "font-family": C.mono,
          "font-size": String(TYPE),
        })
        .children(name),
    );
  };
  const names = step.runs.map((run, i) => `runs[${i}] · ${run.len}`);
  const named = step.runs.every(
    (run, i) => monoWidth(names[i]!.length) <= run.len * slotWidth - 3,
  );
  const brackets = step.runs.map((run, i) =>
    bracket(run.start, run.len, runTone(i), named ? names[i]! : String(run.len)).key(
      String(i),
    ),
  );

  // A pointer's name stands over its slot. Move the names apart in each lane so
  // neighboring pointers remain readable.
  const pointers = Object.entries(step.ptr ?? {}).flatMap(([name, at]) => {
    const slot = at.lane === "buf" ? step.bufAt + at.idx : at.idx;
    return slot < 0 || slot >= n
      ? []
      : [
          {
            name,
            lane: at.lane,
            cx: x(slot) + slotWidth / 2,
            y: at.lane === "v" ? 39 : 173,
            fill: name === "out" ? C.ok : C.ink2,
          },
        ];
  });
  const pointerLabels = ["v", "buf"].flatMap((lane) => {
    let right = -Infinity;
    const ordered = pointers
      .filter((pointer) => pointer.lane === lane)
      .sort((a, b) => a.cx - b.cx);
    const labels = ordered.map((pointer) => {
      const width = monoWidth(pointer.name.length);
      const left = Math.max(pointer.cx - width / 2, right + 6);
      right = left + width;
      return { ...pointer, left, width };
    });
    let left = X0 + G.laneW;
    for (const label of labels.toReversed()) {
      label.left = Math.max(X0, Math.min(label.left, left - label.width));
      left = label.left - 6;
    }
    return labels;
  });

  return (
    h.svg
      .attrs({
        role: "img",
        "aria-label": "The slice, the scratch buffer and the run stack at this step",
        viewBox: `0 0 ${G.W} ${G.H}`,
      })
      // Keep a stable height in the frame before a resized pane delivers its width.
      .style({ height: `${G.H}px` })
      .children(
        h.rect.attrs({ width: String(G.W), height: String(G.H), fill: C.card }),
        laneLabel(13, "v — the slice being sorted"),
        laneLabel(
          147,
          tmp
            ? "tmp — the element being inserted"
            : "buf — scratch for the shorter run",
        ),
        baseline(G.base),
        baseline(G.scratch),
        h.g.children(window, scratchWindow),
        h.g.children(holes),
        h.g.children(bars),
        h.g.children(
          brackets,
          focus &&
            !done &&
            bracket(
              focus.start,
              focus.end - focus.start,
              C.ink2,
              String(focus.end - focus.start),
            ),
        ),
        h.g.children(
          pointers.map(({ name, cx, y, fill }) =>
            h.path
              .key(name)
              .attrs({
                d: `M${cx - 5},${y - 8} L${cx + 5},${y - 8} L${cx},${y} z`,
                fill,
              }),
          ),
          pointerLabels.map(({ name, left, y, fill }) =>
            h.svgText
              .key(name)
              .attrs({
                x: String(left),
                y: String(y - 12),
                fill,
                "font-family": C.mono,
                "font-size": String(TYPE),
              })
              .children(name),
          ),
        ),
        drawStack(h, G, step, n, paused),
        h.g.attrs({ fill: "#000", "fill-opacity": "0" }).children(
          Array.from({ length: n }, (_, i) =>
            h.rect
              .key(String(i))
              .attrs({
                ...targets(`v:${i}`, `v[${i}]`),
                role: "img",
                x: String(x(i)),
                y: String(G.top),
                width: String(slotWidth),
                height: String(G.hitTop - G.top),
              })
              .on("click", paused),
          ),
          h.rect
            .attrs({
              ...targets("lane:scratch", "the scratch lane (buf and tmp)"),
              role: "img",
              x: String(X0 - 4),
              y: String(G.hitTop),
              width: String(G.laneW + 8),
              height: String(G.scratch - G.hitTop + 6),
            })
            .on("click", paused),
        ),
      )
  );
}
