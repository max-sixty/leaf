/* Plays a recording: the page as it was, with the user's pointer on it, over a strip that
   says what the user and Leaf did and when. rrweb's replayer draws the page, in a frame
   that runs no script, so playing repeats nothing the user did.

   The page's own view (`browser/runtime/panel/page-views/playback.ts`) and the file it
   downloads both open this one player, and the file holds this bundle and nothing else of
   Leaf's. So the player draws its controls itself, in a shadow root on the box it is
   given, where Leaf's tokens reach it and a file without them has the system's colors.
   What the box already holds stands beside the controls.

   The strip's playhead is a native range input's thumb, as tall as the rows, so pressing
   or dragging anywhere on the strip scrubs, and the arrow keys step a tenth of a second. */
import { Replayer } from "@rrweb/replay";
import {
  EventType,
  IncrementalSource,
  MouseInteractions,
  type eventWithTime,
} from "@rrweb/types";
import style from "./player.css";
import { POPOVER_OPEN, ROWS } from "./shared.js";

export { STATES } from "./shared.js";

const STEP_MS = 100;
// It opens standing this long before the end, with what came before there to drag back to.
const OPENS_MS = 30_000;
// Moves, scrolls or letters this close together are one stretch.
const GAP_MS = 700;

type Row = keyof typeof ROWS;
type Cast = {
  readonly attributes?: readonly { id: number; attributes: Record<string, unknown> }[];
  readonly ranges?: readonly unknown[];
};
type Mark = { row: Row; at: number; until: number; label: string; runs: boolean };

/** What the strip shows, at its time in ms from the start. */
function marksOf(events: readonly eventWithTime[]) {
  const start = events[0]!.timestamp;
  const marks: Mark[] = [];
  const add = (row: Row, at: number, until: number, label = "") => {
    const last = marks.findLast((mark) => mark.row === row);
    const runs = label.length < 2;
    if (last && runs && last.runs && at - last.until <= GAP_MS) {
      last.until = until;
      last.label += label;
    } else marks.push({ row, at, until, label, runs });
  };
  for (const { type, data, timestamp } of events) {
    const at = timestamp - start;
    if (at <= 0) continue;
    if (type === EventType.Custom) {
      if (data.tag in ROWS) add(data.tag as Row, at, at, String(data.payload));
    } else if (type !== EventType.IncrementalSnapshot) continue;
    else if ("positions" in data)
      add("pointer", Math.max(0, at + (data.positions[0]?.timeOffset ?? 0)), at);
    else if (data.source === IncrementalSource.Scroll) add("scroll", at, at);
    else if (
      data.source === IncrementalSource.MouseInteraction &&
      data.type === MouseInteractions.Click
    )
      add("pointer", at, at, "Press");
  }
  return marks;
}

const element = <K extends keyof HTMLElementTagNameMap>(
  name: K,
  className: string,
  ...children: (Node | string)[]
) => {
  const node = document.createElement(name);
  node.className = className;
  node.append(...children);
  return node;
};

/** Opens `events` in `box`. Returns the step that closes it. */
export async function openPlayer(box: HTMLElement, events: eventWithTime[]) {
  const length = events.at(-1)!.timestamp - events[0]!.timestamp;
  const marks = marksOf(events);
  const stage = element("div", "stage");
  const press = element("button", "play");
  const clock = element("span", "clock");
  const time = element("input", "time");
  time.type = "range";
  time.step = String(STEP_MS);
  // Its steps reach the very end.
  time.max = String(Math.ceil(length / STEP_MS) * STEP_MS);
  time.ariaLabel = "Time";
  const markView = ({ row, at, until, label }: Mark) => {
    const next = marks.find((mark) => mark.row === row && mark.at > at)?.at ?? length;
    const point = row === "pointer" && label;
    const view = element("span", "mark", point ? "" : label);
    if (point) view.ariaLabel = label;
    view.style.setProperty("--at", String(at / length));
    view.style.setProperty("--for", String((until - at) / length));
    view.style.setProperty("--room", String((next - at) / length));
    if (view.textContent && next === length && at > length * 0.8)
      view.classList.add("last");
    return view;
  };
  const rows = Object.entries(ROWS).map(([row, name]) => {
    const own = marks.filter((mark) => mark.row === row).map(markView);
    return element(
      "div",
      "row",
      element("span", "name", name),
      element("div", "lane", ...own),
    );
  });
  const root = box.shadowRoot ?? box.attachShadow({ mode: "open" });
  root.replaceChildren(
    element("style", "", style),
    stage,
    element("div", "controls", press, clock, element("slot", "")),
    element("div", "strip", ...rows, time),
  );

  const replayer = new Replayer(events, {
    root: stage,
    mouseTail: false,
    // Focus in the frame would take the user's from the controls.
    triggerFocus: false,
    showWarning: false,
    // rrweb's quicker way to skip ahead makes its elements in this document, where a
    // recorded `leaf-text` would come up as a working field of Leaf's.
    useVirtualDom: false,
    // Nothing records what a canvas or a frame of the page's origin holds, so each shows as
    // an empty place rather than as a blank the user might take for the fault.
    insertStyleRules: [
      "canvas, iframe { outline: 1px solid GrayText; outline-offset: -1px; }",
    ],
  });
  const { wrapper, iframe } = replayer;
  iframe.title = "The page as it was";
  iframe.tabIndex = -1;

  let at = 0;
  const show = (now: number) => {
    at = Math.min(now, length);
    time.value = String(at);
    const seconds = (at / 1000).toFixed(1);
    const says = `${seconds} / ${(length / 1000).toFixed(1)} s`;
    if (clock.textContent === says) return;
    clock.textContent = says;
    time.ariaValueText = `${seconds} seconds`;
  };
  let frame = 0;
  let playing = false;
  const setPlaying = (on: boolean) => {
    playing = on;
    const does = on ? "Pause" : "Play";
    if (press.ariaLabel !== does) press.ariaLabel = does;
    cancelAnimationFrame(frame);
  };
  const tick = () => {
    show(replayer.getCurrentTime());
    frame = requestAnimationFrame(tick);
  };
  const pause = () => {
    setPlaying(false);
    replayer.pause();
  };
  const stand = (now: number) => {
    setPlaying(false);
    // rrweb makes the changes before the time it is given, and at 0 not even the picture.
    replayer.pause(Math.min(now, length) + 1);
    show(now);
  };
  const toggle = () => {
    if (playing) return pause();
    if (at >= length) stand(0);
    setPlaying(true);
    replayer.play(at);
    tick();
  };
  press.addEventListener("click", toggle);
  time.addEventListener("input", () => stand(Number(time.value)));
  time.addEventListener("keydown", (event) => {
    if (event.key !== " ") return;
    event.preventDefault();
    toggle();
  });
  replayer.on("finish", () => {
    setPlaying(false);
    show(length);
  });

  const fit = () => {
    const width = Number(iframe.getAttribute("width"));
    const height = Number(iframe.getAttribute("height"));
    // The box of a view the user has turned from has no size.
    if (!stage.clientWidth && playing) pause();
    if (!width || !height) return;
    const scale = Math.min(stage.clientWidth / width, stage.clientHeight / height, 1);
    wrapper.style.translate = `${(stage.clientWidth - width * scale) / 2}px 0`;
    wrapper.style.scale = String(scale);
  };
  const sizes = new ResizeObserver(fit);
  sizes.observe(stage);
  replayer.on("resize", fit);
  replayer.on("event-cast", (event) => {
    const { attributes, ranges } = (event as { data: Cast }).data;
    // rrweb doesn't open a popover, so each opens and closes as the recorder said.
    for (const { id, attributes: now } of attributes ?? []) {
      const popover = replayer.getMirror().getNode(id) as HTMLElement | null;
      if (!(POPOVER_OPEN in now) || !popover?.isConnected) continue;
      // Nothing else closes it.
      popover.popover = "manual";
      popover.togglePopover(now[POPOVER_OPEN] !== null);
    }
    // rrweb leaves the last selection standing when the user ends it.
    if (ranges?.length === 0) iframe.contentDocument?.getSelection()?.removeAllRanges();
  });
  await new Promise((resolve) => replayer.on("fullsnapshot-rebuilded", resolve));
  stand(Math.max(0, length - OPENS_MS));
  return () => {
    setPlaying(false);
    sizes.disconnect();
    replayer.destroy();
  };
}
