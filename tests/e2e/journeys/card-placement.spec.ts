/** A sweep of the places a commented row can stand in, each read in the states a
 *  user's scroll puts it in, against the rules that `placement-rules.json` says the
 *  sweep checks. One run reports every rule a placement breaks. */
import fs from "node:fs";
import path from "node:path";
import type { Page } from "playwright/test";
import { textField } from "../harness/actions.ts";
import { serveExample } from "../harness/examples.ts";
import { expect, test } from "../harness/fixtures.ts";
import { regionsSideBySide } from "../harness/pages.ts";
import { leafPage } from "../harness/serve.ts";
import { REPO_ROOT } from "../harness/session.ts";
import { openPage, rendered, resized, scrollSettled } from "../harness/waits.ts";

test.use({ watchShifts: false });

interface Rule {
  readonly id: string;
  readonly says?: string;
  readonly cut?: string;
  readonly swept?: readonly string[];
}
interface Box {
  readonly left: number;
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
}

const { sections } = JSON.parse(
  fs.readFileSync(
    path.join(
      REPO_ROOT,
      "browser/runtime/annotations/annotation-overlay/placement-rules.json",
    ),
    "utf8",
  ),
) as {
  sections: readonly {
    readonly rules?: readonly Rule[];
    readonly rows?: readonly Rule[];
  }[];
};
const RULE_OF = new Map(
  sections
    .flatMap((section) => section.rules ?? section.rows ?? [])
    .flatMap((rule) => (rule.swept ?? []).map((finding) => [finding, rule] as const)),
);
const FINDINGS = [
  "in-window",
  "uncut-while-shown",
  "leaves-past-top",
  "leaves-past-foot",
  "over-another-pane",
  "capped",
  "jumps",
  "side-changed",
  "closed",
] as const;
type Finding = readonly [(typeof FINDINGS)[number], ...unknown[]];

const LEAD =
  "<p>The export copies each tenant into its own archive overnight.</p>".repeat(3);
const rows = (prefix: string) =>
  Array.from(
    { length: 30 },
    (_, n) => `<p id="${prefix}-${n}">The export wrote tenant ${n} to its archive.</p>`,
  ).join("");
const log = (id: string, prefix: string, bound: number) =>
  `<div id="${id}" data-bound="start" style="--lf-bound: ${bound}rem">${rows(prefix)}</div>`;
const pane = (id: string, label: string, body: string) =>
  `<lf-pane id="${id}" label="${label}"><div id="${id}-body">${body}</div></lf-pane>`;
const radios = (name: string, labels: string, id: string) =>
  `<fieldset${id}><legend>${name}</legend>${[...labels]
    .map(
      (value, n) =>
        `<label><input type="radio" name="${name}" value="${value}"${n ? "" : " checked"}> ${value}</label>`,
    )
    .join("")}</fieldset>`;
const ANSWER =
  "Its first copy missed four rows, so the export copied it again. ".repeat(9);

const PLACES = {
  column: {
    source: leafPage(
      "Placement sweep",
      `<h1>Nightly export</h1>${LEAD}<p id="para">The export checks each copy.</p>${LEAD}
${log("log", "log", 10)}${LEAD}
${pane("notes", "Notes", `<p id="note">Retries land on the largest tenants.</p>${LEAD}`)}${LEAD}
<div id="outer" data-bound="start" style="--lf-bound: 14rem">${LEAD}${log("inner", "in", 7)}${LEAD.repeat(8)}</div>
<lf-group id="tb-q" label="Choose bar"><lf-playground id="tb" data-width="available" controls="top">
<form>${radios("scenario", "AB", ' id="tb-scen"')}${radios("look", "XY", "")}<button>Use these settings</button></form>
<p>Stage</p><output name="summary">Use <output for="look"></output>.</output></lf-playground></lf-group>${LEAD.repeat(4)}`,
    ),
    targets: ["para", "log-6", "note", "in-4", "tb-scen"],
  },
  workspace: {
    source: leafPage(
      "Placement sweep",
      `<div id="split">${pane("findings", "Findings", `${rows("find")}${log("wlog", "wlog", 10)}${rows("more")}`)}
${pane("side", "Notes", '<p>Notes open the pane.</p><p id="wnote">Retries land on the largest tenants.</p>')}</div>`,
      { head: regionsSideBySide("split"), layout: "workspace" },
    ),
    targets: ["find-20", "wlog-6", "wnote"],
  },
  screenshot: { source: null, targets: ["rn-console-shot"] },
} as const;

/** What the page shows of the row `id` and its card, in client pixels: the row's box
 *  cut by every box around it that clips and by the window, the card's box cut by its
 *  own `--lf-cut-*` insets and the window, and each workspace pane. */
const readPlacement = (page: Page, id: string) =>
  page.evaluate((rowId) => {
    type Edges = Record<"left" | "top" | "right" | "bottom", number>;
    const meet = (a: Edges, b: Edges): Edges => ({
      left: Math.max(a.left, b.left),
      top: Math.max(a.top, b.top),
      right: Math.min(a.right, b.right),
      bottom: Math.min(a.bottom, b.bottom),
    });
    const plain = (node: Element): Edges => {
      const { left, top, right, bottom } = node.getBoundingClientRect();
      return { left, top, right, bottom };
    };
    const root = document.documentElement;
    const win = { left: 0, top: 0, right: root.clientWidth, bottom: root.clientHeight };
    const row = document.getElementById(rowId)!;
    const boxes: (Edges & { id: string })[] = [];
    for (
      let at: Element | null = row.parentElement;
      at && at !== document.body;
      at = at.parentElement ?? ((at.getRootNode() as ShadowRoot).host || null)
    ) {
      if (!/auto|scroll|hidden|clip/.test(getComputedStyle(at).overflowY)) continue;
      const box = plain(at);
      const left = box.left + at.clientLeft;
      const top = box.top + at.clientTop;
      boxes.push({
        id: at.id || at.localName,
        left,
        top,
        right: left + at.clientWidth,
        bottom: top + at.clientHeight,
      });
    }
    const card = document.querySelector<HTMLElement>(
      ".lf-margin-preview:not([hidden])",
    );
    if (!card) return null;
    const box = plain(card);
    const cutAt = (edge: string) =>
      Math.max(0, parseFloat(card.style.getPropertyValue(`--lf-cut-${edge}`)) || 0);
    const cut = {
      left: cutAt("left"),
      top: cutAt("top"),
      right: cutAt("right"),
      bottom: cutAt("bottom"),
    };
    const list = card.querySelector(".lf-thread-transcript")!;
    return {
      row: plain(row),
      shown: boxes.reduce(meet, meet(plain(row), win)),
      boxes,
      win,
      box,
      cut,
      // A card whose subject is not drawn withholds itself.
      seen:
        getComputedStyle(card).visibility === "hidden"
          ? { left: 0, top: 0, right: 0, bottom: 0 }
          : meet(
              {
                left: box.left + cut.left,
                top: box.top + cut.top,
                right: box.right - cut.right,
                bottom: box.bottom - cut.bottom,
              },
              win,
            ),
      side: card.getAttribute("data-lf-thread-placement"),
      scrolls: list.scrollHeight > list.clientHeight + 1,
      pane: row.closest("lf-pane")?.id ?? null,
      panes: [...document.querySelectorAll("lf-pane")].map((node) => {
        const body = [...node.children].find((c) => !c.matches("header, footer"))!;
        return {
          id: node.id,
          bounded: /auto|scroll/.test(getComputedStyle(body).overflowY),
          ...plain(node),
        };
      }),
    };
  }, id);
type Placement = NonNullable<Awaited<ReturnType<typeof readPlacement>>>;

// The panel's row at the window's foot, which a card's room stops above.
const CHROME = 72;
const area = (box: Box) =>
  Math.max(0, box.right - box.left) * Math.max(0, box.bottom - box.top);
const overlap = (a: Box, b: Box) =>
  area({
    left: Math.max(a.left, b.left),
    top: Math.max(a.top, b.top),
    right: Math.min(a.right, b.right),
    bottom: Math.min(a.bottom, b.bottom),
  });
const boundedPane = (read: Placement) =>
  read.panes.find((each) => each.id === read.pane && each.bounded);

function placementFindings(read: Placement): Finding[] {
  const { shown, row, box, seen, win, cut } = read;
  const found: Finding[] = [];
  if (area(shown) >= area(row) - 1) {
    if (
      box.top < win.top - 1 ||
      box.bottom > win.bottom + 1 ||
      box.left < win.left - 1 ||
      box.right > win.right + 1
    )
      found.push(["in-window", box]);
    if (cut.top || cut.right || cut.bottom || cut.left)
      found.push(["uncut-while-shown", cut]);
  }
  if (area(seen) >= 1)
    // Each box around the row cuts the card once the row's line has crossed its edge.
    for (const edge of read.boxes) {
      if (row.top < edge.top && seen.top < edge.top - 1)
        found.push(["leaves-past-top", edge.id, seen.top, edge.top]);
      if (row.top > edge.bottom && seen.bottom > edge.bottom + 1)
        found.push(["leaves-past-foot", edge.id, seen.bottom, edge.bottom]);
    }
  if (boundedPane(read))
    for (const other of read.panes)
      if (other.id !== read.pane && overlap(seen, other) >= 1)
        found.push(["over-another-pane", other.id]);
  return found;
}

/** A transcript that scrolls while its row's room, a bounded pane or else the window
 *  less Leaf's chrome, shows more below the card. */
function roomFindings(read: Placement): Finding[] {
  if (!read.scrolls || read.side === "above") return [];
  const free =
    (boundedPane(read)?.bottom ?? read.win.bottom - CHROME) - read.box.bottom;
  return free > 24
    ? [["capped", Math.round(read.box.bottom - read.box.top), Math.round(free)]]
    : [];
}

/** A card beside its row that moved by other than the row's step. One the window's edge
 *  holds in may stand still instead, but never move further than the row. */
function motionFindings(before: Placement, after: Placement): Finding[] {
  const { box, win } = after;
  if (after.side !== "left" && after.side !== "right") return [];
  const row = after.row.top - before.row.top;
  const card = box.top - before.box.top;
  const held = box.top <= win.top + 12 || box.bottom >= win.bottom - CHROME;
  const jumps = held ? Math.abs(card) > Math.abs(row) + 1 : Math.abs(card - row) > 1;
  return jumps ? [["jumps", Number(row.toFixed(1)), Number(card.toFixed(1))]] : [];
}

type Stand =
  | "middle"
  | "low"
  | "top-crossed"
  | "top-gone"
  | "foot-gone"
  | "top-near"
  | "foot-near";

/** Where to turn the wheel, and by how much, to stand the row `id` at `where` in the box
 *  that scrolls it, or with `outer` in the box around that one, or to move it by `where`
 *  pixels. The spot is one where that box, or the page's margin, takes the wheel;
 *  `covered` says whether the card stands over the box where none does. */
const aimWheel = (page: Page, id: string, where: Stand | number, outer: boolean) =>
  page.evaluate(
    ([rowId, to, around]) => {
      const row = document.getElementById(rowId)!;
      const scrolls = (node: Element) =>
        /auto|scroll/.test(getComputedStyle(node).overflowY);
      const boxes: Element[] = [];
      for (
        let at = row.parentElement;
        at && at !== document.body;
        at = at.parentElement
      )
        if (scrolls(at)) boxes.push(at);
      const box = boxes[around ? 1 : 0] ?? null;
      if (around && !box) return null;
      const foot = document.documentElement.clientHeight;
      const frame = box?.getBoundingClientRect() ?? { top: 0, bottom: foot };
      const r = row.getBoundingClientRect();
      const height = frame.bottom - frame.top;
      const by =
        typeof to === "number"
          ? to
          : {
              middle: r.top - (frame.top + height * 0.35),
              low: r.top - (frame.top + height * 0.8),
              "top-crossed": r.top - frame.top + 6,
              "top-gone": r.bottom - frame.top + 10,
              "foot-gone": r.top - frame.bottom - 10,
              "top-near": r.top - frame.top - 14,
              "foot-near": r.top - frame.bottom + 14,
            }[to];
      let covered = false;
      const takes = (x: number, y: number) => {
        const hit = document.elementFromPoint(x, y);
        if (hit?.closest(".lf-margin-preview")) covered = true;
        if (!hit || hit.closest(".lf-margin-preview, .lf-chrome, .lf-margin-cluster"))
          return false;
        let at: Element | null = hit;
        while (at && at !== document.body && !scrolls(at)) at = at.parentElement;
        return box ? at === box : !at || at === document.body;
      };
      const spots = box?.getBoundingClientRect() ?? {
        left: 4,
        right: 40,
        top: 80,
        bottom: foot - 80,
      };
      for (let y = spots.top + 6; y < spots.bottom - 4; y += 10)
        for (let x = spots.left + 8; x < spots.right - 4; x += 30)
          if (takes(x, y)) return { box: box?.id ?? null, by, at: { x, y }, covered };
      return { box: box?.id ?? null, by, at: null, covered };
    },
    [id, where, outer] as const,
  );

for (const [kind, { source, targets }] of Object.entries(PLACES))
  // The narrower window is just wide enough to open a card beside the page.
  for (const width of [1440, 1000])
    test(`every card on a ${kind} at ${width}px keeps the placement rules`, async ({
      page,
      serve,
    }) => {
      expect([...RULE_OF.keys()].sort()).toEqual([...FINDINGS].sort());
      const served = source
        ? await serve(source)
        : await serveExample(serve, "release-notes", { log: false });
      for (const element of targets) {
        const { id } = await served.appendEvent({
          kind: "comment",
          author: "user",
          revision: 1,
          text: `Why ${element}?`,
          anchor: { element },
        });
        await served.postReply({ parent: id, responds: id }, ANSWER);
      }
      await openPage(page, served.url);
      await resized(page, width, 900);
      const card = page.locator(".lf-margin-preview");

      const open = async (target: string) => {
        await page
          .locator(`#${target}`)
          .evaluate((row) =>
            row.scrollIntoView({ block: "center", behavior: "instant" }),
          );
        await wheel(target, "middle");
        // A widget with a Comment control opens its card from its own thread mark.
        await page
          .locator(
            `[data-lf-margin-for="${target}"] .lf-margin-marker, #${target} [data-lf-thread-mark][data-lf-has-threads]`,
          )
          .click();
        await expect(card.locator(".lf-msg")).toHaveCount(2);
        await rendered(page);
      };
      const close = async () => {
        await expect(textField(card, { name: "Reply", exact: true })).toBeFocused();
        await page.keyboard.press("Escape");
        await page.keyboard.press("Escape");
        await expect(card).toBeHidden();
      };
      /** Turn the wheel, since Leaf puts back a scroll no input made while a card's
       *  thread holds focus. Where the card covers all of the box, close it to scroll,
       *  as the `scroll-covers` rule has the user do, and say so. */
      const wheel = async (
        target: string,
        where: Stand | number,
        outer = false,
      ): Promise<{ readonly box: string | null; readonly covered: boolean }> => {
        const aim = (await aimWheel(page, target, where, outer))!;
        if (!aim.at) {
          expect(aim.covered, `no spot takes the wheel for ${target}`).toBe(true);
          await close();
          return { ...(await wheel(target, where, outer)), covered: true };
        }
        if (Math.abs(aim.by) >= 1) {
          await page.mouse.move(aim.at.x, aim.at.y);
          await page.mouse.wheel(0, aim.by);
          await scrollSettled(page, aim.box ? `#${aim.box}` : null);
        }
        await rendered(page);
        return { box: aim.box, covered: false };
      };
      const restore = async (target: string) => {
        if (await readPlacement(page, target)) await wheel(target, "middle");
        if (!(await readPlacement(page, target))) await open(target);
      };

      const findings: string[] = [];
      for (const target of targets) {
        const report = (state: string, found: readonly Finding[]) => {
          for (const [finding, ...numbers] of found) {
            const rule = RULE_OF.get(finding)!;
            findings.push(
              `${target} ${state}: ${finding} ${JSON.stringify(numbers)} breaks ${rule.id}: ${rule.says ?? rule.cut}`,
            );
          }
        };
        await open(target);
        const opened = (await readPlacement(page, target))!;
        report("open", [...placementFindings(opened), ...roomFindings(opened)]);
        const { box } = await wheel(target, "middle");
        const states: [string, Stand, boolean][] = [["low", "low", false]];
        if (box)
          for (const state of ["top-crossed", "top-gone", "foot-gone"] as const)
            states.push([state, state, false]);
        // The box around the row's own scroller, where the wheel can reach it.
        if ((await aimWheel(page, target, 0, true))?.at)
          states.push(["outer top-gone", "top-gone", true]);
        for (const [state, where, outer] of states) {
          await restore(target);
          if ((await wheel(target, where, outer)).covered) continue;
          const read = await readPlacement(page, target);
          if (!read) {
            report(state, [["closed"]]);
            break;
          }
          report(state, placementFindings(read));
          if (read.side !== opened.side)
            report(state, [["side-changed", opened.side, read.side]]);
        }
        // Beside its row, the card moves with it as the row crosses the box's edges.
        for (const [near, step] of box
          ? ([
              ["top-near", 4],
              ["foot-near", -4],
            ] as const)
          : []) {
          await restore(target);
          if ((await wheel(target, near)).covered) continue;
          let before = await readPlacement(page, target);
          for (let n = 0; n < 7; n += 1) {
            if ((await wheel(target, step)).covered) break;
            const after = await readPlacement(page, target);
            if (!before || !after) {
              report(near, [["closed"]]);
              break;
            }
            report(near, motionFindings(before, after));
            before = after;
          }
        }
        if (await readPlacement(page, target)) await close();
      }
      expect(findings).toEqual([]);
    });
