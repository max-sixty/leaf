// The narrow composition of the same merge frame. History runs down two lanes,
// followed by worktrees and the terminal. The same transform serves commits,
// edges and refs, and the history height stays fixed throughout a run.
import { Html } from "/vendor/effect-ui.js";
import { FEAT_Y, GRAPH_X, MAIN_Y, STEP_X } from "./film.js";
import type { MergeFilm, MergeFrame } from "./film.js";
import { lineWords, partView, shownPhoneTree, terminalButton } from "./film-view.js";
import type { FilmActions } from "./film-view.js";

const colors: Record<string, string> = {
  main: "--lf-accent",
  feat: "--lf-warn-ink",
  squash: "--lf-series-4",
  ghost: "--lf-border",
  ok: "--lf-ok-ink",
  bad: "--lf-danger-ink",
  warn: "--lf-warn-ink",
  muted: "--lf-muted",
};
const color = (role = "") => `var(${colors[role] ?? "--lf-ink"})`;
export const TerminalLog = Html.ref("merge-film.terminal-log", "div");

export function phoneFilm<M>(
  h: Html.H<M>,
  film: MergeFilm,
  frame: MergeFrame,
  inspected: string | null,
  width: number,
  actions: FilmActions<M>,
  terminalOpen = false,
) {
  const { world } = frame;
  const part = partView(frame, true, inspected, actions);
  const lane = width / 2;
  const point = ({ x, y }: { x: number; y: number }) => ({
    x: 20 + ((y - MAIN_Y) / (FEAT_Y - MAIN_Y)) * lane,
    y: 62 + ((x - GRAPH_X) / STEP_X) * 48,
  });
  const height = point({ x: film.maxCommitX, y: MAIN_Y }).y + 54;
  const fork = world.nodes.m2;

  const edges = Object.entries(world.edges).map(([id, edge]) => {
    const a = world.nodes[edge.a];
    const b = world.nodes[edge.b];
    if (!a || !b) return null;
    const from = point(a);
    const to = point(b);
    const mid = (from.y + to.y) / 2;
    return h.path.key(id).attrs({
      d: `M${from.x},${from.y} C${from.x},${mid} ${to.x},${mid} ${to.x},${to.y}`,
      stroke: color(edge.tone),
      opacity: String(Math.min(edge.o, a.o, b.o)),
      "stroke-dasharray": edge.dash > 0.5 ? "4 4" : "none",
    });
  });

  const commits = Object.entries(world.nodes).map(([id, node]) => {
    const { x, y } = point(node);
    const mark = part(`commit:${id}`);
    const draft = (node.wip ?? 0) > 0.5;
    return h.g
      .key(id)
      .class(mark.picked)
      .attrs({
        ...mark.attrs,
        transform: `translate(${x} ${y})`,
        opacity: String(node.o),
      })
      .on("pointermove", mark.aim)
      .on("click", mark.inspect)
      .children(
        // The hit area stays finger sized without changing the commit symbol.
        h.rect.attrs({
          x: "-18",
          y: "-22",
          width: "110",
          height: "44",
          fill: "transparent",
        }),
        h.circle.attrs({
          r: "8",
          fill: draft ? "var(--lf-card)" : color(node.tone),
          stroke: color(node.tone),
          "stroke-width": node.merge ? "3" : "2",
          "stroke-dasharray": draft ? "3 3" : "none",
        }),
        h.svgText.attrs({ x: "17", y: "5", fill: "var(--lf-ink)" }).children(node.hash),
      );
  });

  const rows = new Map<string, number>();
  const hashes = Object.values(world.nodes)
    .filter((node) => node.o >= 0.3)
    .map((node) => {
      const { x, y } = point(node);
      return { x: x + 17, y: y - 11, w: node.hash.length * 8.5, h: 18 };
    });
  const badges: typeof hashes = [];
  const refs = Object.entries(world.refs).map(([id, ref]) => {
    const mark = part(`ref:${id}`);
    const p = point(ref);
    const label = id === "backup" ? "backup" : ref.label;
    const anchor = `${Math.round(p.x)}:${Math.round(p.y)}`;
    const row = rows.get(anchor) ?? 0;
    if (ref.o >= 0.3) rows.set(anchor, row + 1);
    const x = p.x + 17;
    const w = label.length * 8.5 + 10;
    let y = p.y + 10 + row * 22;
    // Place a ref label in the next gap clear of the moving hashes and other labels.
    for (const box of [...hashes, ...badges].sort((a, b) => a.y - b.y)) {
      if (
        x < box.x + box.w &&
        x + w > box.x &&
        y < box.y + box.h + 3 &&
        y + 20 > box.y - 3
      )
        y = box.y + box.h + 3;
    }
    if (ref.o >= 0.3) badges.push({ x, y, w, h: 20 });
    return h.g
      .key(id)
      .class(mark.picked)
      .attrs({
        ...mark.attrs,
        transform: `translate(${x} ${y})`,
        opacity: String(ref.o),
      })
      .on("pointermove", mark.aim)
      .on("click", mark.inspect)
      .children(
        h.rect.attrs({
          width: String(w),
          height: "20",
          rx: "3",
          fill: "var(--lf-card)",
          stroke: color(ref.tone),
        }),
        h.svgText.attrs({ x: "5", y: "15", fill: "var(--lf-ink)" }).children(label),
      );
  });

  const chips = Object.entries(world.chips).map(([id, chip]) => {
    if (chip.o < 0.02) return null;
    const mark = part(`hook:${id}`);
    return h.p
      .key(`hook:${id}`)
      .class("film-phone-hook", mark.picked)
      .attrs({ ...mark.attrs, "data-tone": chip.state, style: `opacity: ${chip.o}` })
      .on("pointermove", mark.aim)
      .on("click", mark.inspect)
      .children(chip.label);
  });

  const trees = Object.entries(world.trees).map(([id, tree]) => {
    if (!shownPhoneTree(tree)) return null;
    const mark = part(`tree:${id}`);
    const removed = Boolean(tree.gone) && tree.o < 0.1;
    const here = (tree.here ?? 0) > 0.5;
    // The vacated worktree keeps its row, so cleanup is visible without a jump.
    const detail =
      tree.note ||
      (tree.dirty > 0.5 ? `${Math.round(tree.dirty)} uncommitted files` : "clean");
    const summary = removed
      ? "Removed"
      : `[${tree.branch}] · ${detail}${here ? " · you are here" : ""}`;
    return h.div
      .key(`tree:${id}`)
      .class("film-phone-tree", mark.picked)
      .attrs({ ...mark.attrs, "data-here": String(here), "data-gone": String(removed) })
      .on("pointermove", mark.aim)
      .on("click", mark.inspect)
      .children(h.code.children(tree.path), h.span.children(summary));
  });

  const last = frame.lines.at(-1);
  return h.div.class("film-phone").children(
    h.svg
      .attrs({
        role: "img",
        "aria-label": "Commit history, older to newer, in main and feature lanes",
        "font-family": "var(--lf-mono)",
        "font-size": "14",
        viewBox: `0 0 ${width} ${height}`,
      })
      .children(
        h.g.attrs({ fill: "none", "stroke-width": "2" }).children(...edges),
        h.g.children(...commits),
        h.g.children(...refs),
        h.svgText
          .attrs({ x: "20", y: "24", fill: color("main"), "font-size": "16" })
          .children(film.scenario.target),
        h.svgText
          .attrs({
            x: String(20 + lane),
            y: "24",
            fill: color("feat"),
            "font-size": "16",
          })
          .children(film.scenario.branch),
        h.svgText
          .attrs({
            x: String(lane - 24),
            y: String(fork ? point(fork).y - 8 : 0),
            "font-family": "var(--lf-sans)",
            "font-size": "12",
            fill: color("muted"),
          })
          .children(fork ? "fork" : ""),
      ),
    h.div.class("film-phone-context").children(...chips, ...trees),
    h.p.class("film-phone-latest").children(last ? lineWords(last) : ""),
    h.details
      .class("film-phone-terminal")
      .attrs({ "data-lf-scroll-host": "terminal", open: terminalOpen ? "" : undefined })
      .children(
        h.summary.children("Terminal output"),
        h.div
          .ref(TerminalLog)
          .attr("data-lf-scroll", "terminal")
          .children(
            ...frame.lines.map((line) =>
              terminalButton(h, line, "film-phone-line", actions.seek).children(
                lineWords(line),
              ),
            ),
          ),
      ),
  );
}
