/* The icon's gestures: Living Folio anatomical choreography across the stem,
   blade, left/right lobes, midrib vein, and four masked paragraph lines when
   `/icon.svg` supplies `[data-lf-part="leaf"]`, with whole-mark fallback for
   custom package icons. */
import { AsyncResult, Atom, Effect, Option } from "/vendor/effect-ui.js";
import { createStateAtom } from "../base/state-atom.js";
import { drawnPanelIcon } from "./panel-nodes.js";
import { motionPlays } from "../dom/motion.js";
import { motionTime } from "../lib/motion-timing.js";
import {
  type GestureBeat,
  gestureAtom,
  type Moment,
} from "../transport/notifications.js";
import { documentContextFor } from "../base/document-context.js";
import { documentRuntime } from "../base/effect-runtime.js";
import { randomId } from "../base/ids.js";

const INK_EASE = "cubic-bezier(0.16, 1, 0.3, 1)";
const LEAF_EASE = "cubic-bezier(0.22, 1, 0.36, 1)";
const SOFT_EASE = "cubic-bezier(0.42, 0, 0.2, 1)";

const FALLBACK_MOTIONS = {
  notice: [
    { transform: "none", easing: LEAF_EASE },
    { transform: "rotate(-10deg) scale(1.1)", offset: 0.35, easing: LEAF_EASE },
    { transform: "rotate(4deg)", offset: 0.72, easing: LEAF_EASE },
    { transform: "none" },
  ],
  shake: [
    { transform: "none", easing: SOFT_EASE },
    { transform: "translateX(-2.5px) rotate(-5deg)", offset: 0.18, easing: SOFT_EASE },
    { transform: "translateX(2.5px) rotate(5deg)", offset: 0.42, easing: SOFT_EASE },
    { transform: "translateX(-1.5px) rotate(-3deg)", offset: 0.66, easing: SOFT_EASE },
    { transform: "none" },
  ],
  pickup: [
    { transform: "none", easing: LEAF_EASE },
    { transform: "translateY(-2.5px) scale(1.1)", offset: 0.4, easing: LEAF_EASE },
    { transform: "none" },
  ],
  sway: [
    { transform: "none", easing: SOFT_EASE },
    { transform: "rotate(9deg)", offset: 0.26, easing: SOFT_EASE },
    { transform: "rotate(-5deg)", offset: 0.6, easing: SOFT_EASE },
    { transform: "none" },
  ],
  beckon: [
    { transform: "none", easing: SOFT_EASE },
    { transform: "rotate(12deg)", offset: 0.22, easing: SOFT_EASE },
    { transform: "none", offset: 0.45, easing: SOFT_EASE },
    { transform: "rotate(12deg)", offset: 0.7, easing: SOFT_EASE },
    { transform: "none" },
  ],
  clear: [
    { transform: "none", easing: LEAF_EASE },
    { transform: "rotate(-10deg) scale(1.1)", offset: 0.38, easing: SOFT_EASE },
    { transform: "rotate(3deg) scale(1.02)", offset: 0.74, easing: LEAF_EASE },
    { transform: "none" },
  ],
} satisfies Record<string, Keyframe[]>;

const FALLBACK_FOR: Record<Moment, keyof typeof FALLBACK_MOTIONS> = {
  notice: "notice",
  walk: "notice",
  send: "pickup",
  resolve: "notice",
  miss: "shake",
  error: "shake",
  pickup: "pickup",
  version: "sway",
  reply: "sway",
  "new-question": "beckon",
  "questions-empty": "clear",
};

const LINE_IDS = ["line-1", "line-2", "line-3", "line-4"] as const;

/** Clones `/icon.svg`'s anatomical parts into `svg`, assigning a unique `<mask id>`
 *  so multiple inline icons never collide. Leaves `svg` masked when `/icon.svg`
 *  does not supply `[data-lf-part="leaf"]`. */
export function mountAnatomicalIcon(svg: Element, source: Element): boolean {
  if (svg.hasAttribute("data-lf-anatomical")) return true;
  if (!source.querySelector('[data-lf-part="leaf"]')) return false;
  const clone = source.cloneNode(true) as Element;
  const defs = clone.querySelector("defs");
  const leaf = clone.querySelector('[data-lf-part="leaf"]');
  if (!defs || !leaf) return false;
  const mask = defs.querySelector("mask[id]");
  if (mask) {
    const oldId = mask.id;
    const newId = `${oldId}-${randomId().slice(0, 8)}`;
    mask.id = newId;
    for (const holder of leaf.querySelectorAll(`[mask="url(#${oldId})"]`))
      holder.setAttribute("mask", `url(#${newId})`);
  }
  const owner = svg.ownerDocument;
  svg.setAttribute("viewBox", source.getAttribute("viewBox") ?? "0 0 32 32");
  svg.setAttribute("data-lf-anatomical", "");
  svg.replaceChildren(owner.importNode(defs, true), owner.importNode(leaf, true));
  return true;
}

const part = (svg: Element, name: string) =>
  svg.querySelector<SVGElement>(`[data-lf-part="${name}"]`);

function playAnatomical(
  svg: Element,
  moment: Moment,
  host: HTMLElement,
  walkStep: number,
): Animation[] {
  if (!motionPlays()) return [];
  const duration = motionTime(`--lf-motion-icon-${moment}`, host);
  const anims: Animation[] = [];
  const run = (
    el: Element | null,
    frames: Keyframe[],
    opts: { duration?: number; delay?: number; easing?: string } = {},
  ) => {
    if (!el) return;
    anims.push(
      el.animate(frames, {
        duration: opts.duration ?? duration,
        delay: opts.delay ?? 0,
        easing: opts.easing ?? "linear",
        fill: "none",
      }),
    );
  };

  const leaf = part(svg, "leaf");
  const blade = part(svg, "blade");
  const lobeL = part(svg, "lobe-left");
  const lobeR = part(svg, "lobe-right");
  const lines = LINE_IDS.map((id) => part(svg, id));
  const glints = LINE_IDS.map((id) => part(svg, `glint-${id}`));
  const midribGlint = part(svg, "midrib-glint");

  // Put colour inside keyframes rather than inline styles so `fill: "none"` reverts
  // cleanly and never leaves the `working` sap pulse stuck in green or red.
  const pulseGlint = (
    idx: number,
    delay: number,
    ms: number,
    color = "currentColor",
  ) => {
    const g = glints[idx];
    if (!g) return;
    run(
      g,
      [
        { opacity: 0, fill: color, transform: "scaleX(0.2)" },
        { opacity: 0.45, fill: color, transform: "scaleX(1)", offset: 0.3 },
        { opacity: 0, fill: color, transform: "scaleX(1)" },
      ],
      { duration: ms, delay, easing: INK_EASE },
    );
  };

  const shootMidrib = (
    delay: number,
    ms: number,
    color = "currentColor",
    full = false,
  ) => {
    if (!midribGlint) return;
    run(
      midribGlint,
      full
        ? [
            {
              strokeDasharray: "100 120",
              strokeDashoffset: "100",
              opacity: 0,
              stroke: color,
            },
            {
              strokeDasharray: "100 120",
              strokeDashoffset: "0",
              opacity: 0.78,
              stroke: color,
              offset: 0.55,
            },
            {
              strokeDasharray: "100 120",
              strokeDashoffset: "0",
              opacity: 0,
              stroke: color,
            },
          ]
        : [
            {
              strokeDasharray: "38 120",
              strokeDashoffset: "38",
              opacity: 0,
              stroke: color,
            },
            {
              strokeDasharray: "38 120",
              strokeDashoffset: "-25",
              opacity: 0.9,
              stroke: color,
              offset: 0.32,
            },
            {
              strokeDasharray: "38 120",
              strokeDashoffset: "-105",
              opacity: 0,
              stroke: color,
            },
          ],
      { duration: ms, delay, easing: full ? INK_EASE : LEAF_EASE },
    );
  };

  switch (moment) {
    case "pickup":
      run(leaf, [
        { transform: "rotate(0deg)", easing: LEAF_EASE },
        { transform: "rotate(-4.5deg)", offset: 0.32, easing: SOFT_EASE },
        { transform: "rotate(1.8deg)", offset: 0.7, easing: LEAF_EASE },
        { transform: "rotate(0deg)" },
      ]);
      run(blade, [
        { transform: "rotate(7deg) scale(0.96)", easing: LEAF_EASE },
        { transform: "rotate(-6deg) scale(1.05)", offset: 0.38, easing: SOFT_EASE },
        { transform: "rotate(2.4deg) scale(0.99)", offset: 0.74, easing: LEAF_EASE },
        { transform: "none" },
      ]);
      [lobeL, lobeR].forEach((lobe, i) =>
        run(
          lobe,
          [
            { transform: "scaleX(0.86)", easing: LEAF_EASE },
            { transform: "scaleX(1.06)", offset: 0.45, easing: SOFT_EASE },
            { transform: "scaleX(1)" },
          ],
          { duration: 440, delay: i * 25 },
        ),
      );
      lines.forEach((line, i) => {
        run(
          line,
          [
            { transform: "scaleX(0.3)", easing: INK_EASE },
            { transform: "scaleX(1.08)", offset: 0.65, easing: SOFT_EASE },
            { transform: "scaleX(1)" },
          ],
          { duration: 300, delay: 40 + i * 48 },
        );
        pulseGlint(i, 60 + i * 48, 280);
      });
      shootMidrib(0, 460);
      break;
    case "version":
      run(leaf, [
        { transform: "rotate(0deg)", easing: LEAF_EASE },
        { transform: "rotate(-4.2deg)", offset: 0.28, easing: SOFT_EASE },
        { transform: "rotate(1.5deg)", offset: 0.72, easing: LEAF_EASE },
        { transform: "rotate(0deg)" },
      ]);
      run(
        lobeL,
        [
          { transform: "scaleX(1)", easing: SOFT_EASE },
          { transform: "scaleX(0.92)", offset: 0.25, easing: LEAF_EASE },
          { transform: "scaleX(1)" },
        ],
        { duration: 520 },
      );
      lines.forEach((line, i) => {
        run(
          line,
          [
            { transform: "scaleX(1)", easing: "ease-in" },
            { transform: "scaleX(0.06)", offset: 0.24, easing: INK_EASE },
            { transform: "scaleX(1.06)", offset: 0.78, easing: SOFT_EASE },
            { transform: "scaleX(1)" },
          ],
          { duration: 430, delay: i * 58 },
        );
        pulseGlint(i, 115 + i * 58, 290);
      });
      shootMidrib(0, 520, "currentColor", true);
      break;
    case "reply":
      run(leaf, [
        { transform: "rotate(0deg)", easing: SOFT_EASE },
        { transform: "rotate(8.5deg)", offset: 0.25, easing: SOFT_EASE },
        { transform: "rotate(-4.2deg)", offset: 0.58, easing: SOFT_EASE },
        { transform: "rotate(1.6deg)", offset: 0.82, easing: LEAF_EASE },
        { transform: "rotate(0deg)" },
      ]);
      run(
        blade,
        [
          { transform: "rotate(0deg)", easing: SOFT_EASE },
          { transform: "rotate(4.5deg)", offset: 0.33, easing: SOFT_EASE },
          { transform: "rotate(-2.5deg)", offset: 0.66, easing: LEAF_EASE },
          { transform: "rotate(0deg)" },
        ],
        { delay: 20 },
      );
      run(
        lines[2] ?? null,
        [
          { transform: "scaleX(0.05)", easing: INK_EASE },
          { transform: "scaleX(1.1)", offset: 0.72, easing: SOFT_EASE },
          { transform: "scaleX(1)" },
        ],
        { duration: 350, delay: 70 },
      );
      pulseGlint(2, 90, 330);
      [0, 1, 3].forEach((idx, k) => {
        run(
          lines[idx] ?? null,
          [
            { transform: "scaleX(1)", easing: SOFT_EASE },
            { transform: "scaleX(0.9)", offset: 0.4, easing: LEAF_EASE },
            { transform: "scaleX(1)" },
          ],
          { duration: 280, delay: k * 32 },
        );
      });
      break;
    case "new-question":
      run(leaf, [
        { transform: "rotate(0deg)", easing: SOFT_EASE },
        { transform: "rotate(9deg)", offset: 0.2, easing: SOFT_EASE },
        { transform: "rotate(1.5deg)", offset: 0.44, easing: SOFT_EASE },
        { transform: "rotate(8.5deg)", offset: 0.68, easing: SOFT_EASE },
        { transform: "rotate(0deg)" },
      ]);
      run(lobeR, [
        { transform: "scaleX(1)", easing: SOFT_EASE },
        { transform: "scaleX(1.08)", offset: 0.22, easing: SOFT_EASE },
        { transform: "scaleX(1)", offset: 0.46, easing: SOFT_EASE },
        { transform: "scaleX(1.08)", offset: 0.7, easing: SOFT_EASE },
        { transform: "scaleX(1)" },
      ]);
      run(lines[3] ?? null, [
        { transform: "scaleX(1) scaleY(1)", easing: LEAF_EASE },
        { transform: "scaleX(1.24) scaleY(1.25)", offset: 0.2, easing: SOFT_EASE },
        { transform: "scaleX(1) scaleY(1)", offset: 0.44, easing: LEAF_EASE },
        { transform: "scaleX(1.24) scaleY(1.25)", offset: 0.68, easing: SOFT_EASE },
        { transform: "scaleX(1) scaleY(1)" },
      ]);
      pulseGlint(3, 40, 230, "var(--lf-ok)");
      pulseGlint(3, 290, 230, "var(--lf-ok)");
      shootMidrib(0, 420, "var(--lf-ok)");
      break;
    case "questions-empty":
      run(leaf, [
        { transform: "rotate(0deg) scale(1)", easing: LEAF_EASE },
        { transform: "rotate(-10deg) scale(1.08)", offset: 0.36, easing: SOFT_EASE },
        { transform: "rotate(3.5deg) scale(1.02)", offset: 0.72, easing: LEAF_EASE },
        { transform: "rotate(0deg) scale(1)" },
      ]);
      for (const lobe of [lobeL, lobeR]) {
        run(
          lobe,
          [
            { transform: "scaleX(1)", easing: LEAF_EASE },
            { transform: "scaleX(1.1)", offset: 0.4, easing: SOFT_EASE },
            { transform: "scaleX(1)" },
          ],
          { duration: 580 },
        );
      }
      [3, 2, 1, 0].forEach((idx, step) => {
        run(
          lines[idx] ?? null,
          [
            { transform: "scaleX(1) scaleY(1)", easing: INK_EASE },
            { transform: "scaleX(1.12) scaleY(1.22)", offset: 0.42, easing: SOFT_EASE },
            { transform: "scaleX(1) scaleY(1)" },
          ],
          { duration: 300, delay: step * 62 },
        );
        pulseGlint(idx, step * 62, 280, "var(--lf-ok)");
      });
      shootMidrib(0, 560, "var(--lf-ok)", true);
      break;
    case "notice":
      run(leaf, [
        { transform: "rotate(0deg)", easing: LEAF_EASE },
        { transform: "rotate(-6.2deg)", offset: 0.36, easing: SOFT_EASE },
        { transform: "rotate(1.6deg)", offset: 0.74, easing: LEAF_EASE },
        { transform: "rotate(0deg)" },
      ]);
      lines.forEach((line, i) =>
        run(
          line,
          [
            { transform: "scaleY(1)", easing: LEAF_EASE },
            { transform: "scaleY(0.76)", offset: 0.35, easing: SOFT_EASE },
            { transform: "scaleY(1)" },
          ],
          { duration: 180, delay: i * 16 },
        ),
      );
      break;
    case "walk": {
      const idx = walkStep % 4;
      run(leaf, [
        { transform: "rotate(0deg)", easing: LEAF_EASE },
        { transform: "rotate(2.8deg)", offset: 0.4, easing: LEAF_EASE },
        { transform: "rotate(0deg)" },
      ]);
      run(lines[idx] ?? null, [
        { transform: "scaleX(1) scaleY(1)", easing: INK_EASE },
        { transform: "scaleX(1.16) scaleY(1.36)", offset: 0.36, easing: SOFT_EASE },
        { transform: "scaleX(1) scaleY(1)" },
      ]);
      pulseGlint(idx, 0, duration, "var(--lf-ok)");
      break;
    }
    case "send":
      run(leaf, [
        { transform: "translate(0px, 0px) rotate(0deg)", easing: LEAF_EASE },
        {
          transform: "translate(0.9px, -1.1px) rotate(-5deg)",
          offset: 0.38,
          easing: SOFT_EASE,
        },
        { transform: "translate(0px, 0px) rotate(0deg)" },
      ]);
      [2, 3].forEach((idx, k) => {
        run(
          lines[idx] ?? null,
          [
            { transform: "translateX(0px) scaleX(1)", opacity: 1, easing: "ease-in" },
            {
              transform: "translateX(2.6px) scaleX(0.35)",
              opacity: 0.2,
              offset: 0.36,
              easing: INK_EASE,
            },
            {
              transform: "translateX(0px) scaleX(0.15)",
              opacity: 1,
              offset: 0.38,
              easing: INK_EASE,
            },
            { transform: "translateX(0px) scaleX(1)", opacity: 1 },
          ],
          { duration: 320, delay: k * 35 },
        );
      });
      shootMidrib(0, 340, "var(--lf-ok)");
      break;
    case "resolve":
      run(leaf, [
        { transform: "rotate(0deg)", easing: SOFT_EASE },
        { transform: "rotate(4.8deg)", offset: 0.42, easing: LEAF_EASE },
        { transform: "rotate(0deg)" },
      ]);
      run(lines[2] ?? null, [
        { transform: "scaleX(1)", opacity: 1, easing: "ease-in" },
        { transform: "scaleX(0.08)", opacity: 0.3, offset: 0.44, easing: INK_EASE },
        { transform: "scaleX(1)", opacity: 1 },
      ]);
      for (const lobe of [lobeL, lobeR]) {
        run(lobe, [
          { transform: "scaleX(1)", easing: SOFT_EASE },
          { transform: "scaleX(0.92)", offset: 0.4, easing: LEAF_EASE },
          { transform: "scaleX(1)" },
        ]);
      }
      break;
    case "miss":
      run(blade, [
        { transform: "rotate(0deg)", easing: LEAF_EASE },
        { transform: "rotate(-7.5deg)", offset: 0.28, easing: SOFT_EASE },
        { transform: "rotate(4.5deg)", offset: 0.64, easing: LEAF_EASE },
        { transform: "rotate(0deg)" },
      ]);
      break;
    case "error": {
      run(leaf, [
        { transform: "rotate(0deg)", easing: SOFT_EASE },
        { transform: "rotate(-8.5deg)", offset: 0.18, easing: SOFT_EASE },
        { transform: "rotate(7deg)", offset: 0.42, easing: SOFT_EASE },
        { transform: "rotate(-4deg)", offset: 0.64, easing: SOFT_EASE },
        { transform: "rotate(1.8deg)", offset: 0.82, easing: SOFT_EASE },
        { transform: "rotate(0deg)" },
      ]);
      for (const lobe of [lobeL, lobeR]) {
        run(
          lobe,
          [
            { transform: "scaleX(1)", easing: "ease-out" },
            { transform: "scaleX(0.88)", offset: 0.25, easing: SOFT_EASE },
            { transform: "scaleX(1)" },
          ],
          { duration: 360 },
        );
      }
      const offsets = [-2.6, 2.8, -2.3, 1.9];
      lines.forEach((line, i) => {
        const dx = offsets[i]!;
        run(
          line,
          [
            { transform: "translateX(0px)" },
            { transform: `translateX(${dx}px)`, offset: 0.22 },
            { transform: `translateX(${(-dx * 0.72).toFixed(2)}px)`, offset: 0.5 },
            { transform: `translateX(${(dx * 0.35).toFixed(2)}px)`, offset: 0.76 },
            { transform: "translateX(0px)" },
          ],
          { easing: "ease-in-out" },
        );
        pulseGlint(i, 0, 280, "var(--lf-danger)");
      });
      break;
    }
  }
  return anims;
}

// The moment that last emptied Questions, or brought something new to it, which every
// other moment leaves standing.
const questionTurnAtom = Atom.make((get): GestureBeat | null => {
  const at = get(gestureAtom);
  return at.moment === "questions-empty" || at.moment === "new-question"
    ? at
    : Option.getOrNull(get.self<GestureBeat | null>());
});
// How long the icon's green check confirmation stands once Questions empties.
const CLEARED_MS = 1200;
const clearingAtom = Atom.make((get) => {
  if (get(questionTurnAtom)?.moment !== "questions-empty") return Effect.succeed(false);
  return Effect.sleep(CLEARED_MS).pipe(
    Effect.as(false),
    Effect.provideContext(documentContextFor(document)),
  );
});
/** Whether Questions emptied within `CLEARED_MS`, and nothing new has come to it since. */
export const clearedAtom = Atom.keepAlive(
  Atom.make((get): boolean => AsyncResult.isWaiting(get(clearingAtom))),
);

const answered = createStateAtom(0);

/** Plays each moment once while `host` stands, using anatomical parts when
 *  `ActiveIcon` has mounted them and whole-mark fallback otherwise. */
export function followGestures(host: HTMLElement) {
  let playing: Animation[] = [];
  let walkStep = 0;
  const stop = documentRuntime.registry.subscribe(
    gestureAtom,
    ({ moment, beat }) => {
      if (beat === answered.peek()) return;
      answered.set(beat);
      const mark =
        moment && drawnPanelIcon()?.querySelector('svg[data-lf-symbol="leaf"]');
      if (!mark) return;
      for (const anim of playing) anim.cancel();
      playing = [];
      if (mark.hasAttribute("data-lf-anatomical")) {
        const step = moment === "walk" ? walkStep++ : 0;
        playing = playAnatomical(mark, moment, mark.parentElement ?? host, step);
      } else if (motionPlays()) {
        const fallback = FALLBACK_MOTIONS[FALLBACK_FOR[moment]];
        const anim = mark.animate(fallback, {
          duration: motionTime(
            `--lf-motion-icon-${moment}`,
            mark.parentElement ?? host,
          ),
          easing: "linear",
          fill: "none",
        });
        playing = [anim];
      }
    },
    { immediate: true },
  );
  return () => {
    stop();
    for (const anim of playing) anim.cancel();
    playing = [];
  };
}
