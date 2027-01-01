/* Plays a recording in a box, with rrweb's replayer: for the page's own view
   (`browser/runtime/panel/playback-view.ts`), and for a downloaded playback, which holds
   this bundle whole (`playback-file.ts` beside it) and so needs nothing of Leaf's.

   rrweb draws the recording in a frame that runs no script. What it doesn't draw, this
   does: a popover the recorder said was open is shown in the frame's top layer, in the
   order they opened. */
import { Replayer } from "@rrweb/replay";
import type { eventWithTime, serializedNodeWithId } from "@rrweb/types";

// `POPOVER_OPEN` of `browser/runtime/shared/recording.ts`.
const POPOVER_OPEN = "data-lf-popover-open";

export type Player = Readonly<{
  play: () => void;
  pause: () => void;
  /** Stands still at `time`, in ms from the start. */
  stand: (time: number) => void;
  close: () => void;
}>;

type Brought = {
  readonly node: serializedNodeWithId;
  readonly adds: readonly { readonly node: serializedNodeWithId }[];
};
/** Each element the events bring: those in the picture and those added later. */
export function* recordedElements(events: readonly eventWithTime[]) {
  const roots: serializedNodeWithId[] = [];
  for (const { data } of events as readonly { data: Partial<Brought> }[]) {
    if (data.node) roots.push(data.node);
    if (data.adds) roots.push(...data.adds.map(({ node }) => node));
  }
  while (roots.length) {
    const node = roots.pop()!;
    if ("attributes" in node) yield node;
    if ("childNodes" in node) roots.push(...node.childNodes);
  }
}

function showPopovers(doc: Document) {
  const order = (node: Element) => Number(node.getAttribute(POPOVER_OPEN));
  for (const node of doc.querySelectorAll<HTMLElement>(":popover-open"))
    if (!node.hasAttribute(POPOVER_OPEN)) node.hidePopover();
  for (const node of [
    ...doc.querySelectorAll<HTMLElement>(`[popover][${POPOVER_OPEN}]`),
  ].toSorted((a, b) => order(a) - order(b))) {
    if (node.matches(":popover-open")) continue;
    // The recording says when it closes, and nothing else may.
    node.popover = "manual";
    node.showPopover();
  }
}

/** Opens `events`, whose sheets are in them (playback-file.ts, `withSheets`), in `box`, standing at the start, and tells `onTime` the time as it plays
 *  and `onEnd` as it runs out. */
export async function openPlayer(
  box: HTMLElement,
  events: eventWithTime[],
  { onTime, onEnd }: { onTime: (time: number) => void; onEnd: () => void },
): Promise<Player> {
  const replayer = new Replayer(events, {
    root: box,
    mouseTail: false,
    // Focus in the frame would take the user's from the controls.
    triggerFocus: false,
    showWarning: false,
    // rrweb's quicker way to skip ahead makes its elements in this document, where a
    // recorded `leaf-text` would come up as a working field of Leaf's.
    useVirtualDom: false,
    // Nothing records what a canvas or a frame of another origin holds, so each shows as
    // an empty place rather than as a blank the user might take for the fault.
    insertStyleRules: [
      "canvas, iframe { outline: 1px dashed GrayText; outline-offset: -1px; }",
    ],
  });
  const { wrapper, iframe } = replayer;
  wrapper.classList.add("lf-playback-page");
  wrapper.querySelector(".replayer-mouse")?.classList.add("lf-playback-pointer");
  iframe.title = "The page as it was";
  iframe.tabIndex = -1;

  const fit = () => {
    const width = Number(iframe.getAttribute("width"));
    const height = Number(iframe.getAttribute("height"));
    if (!width || !height) return;
    const scale = Math.min(box.clientWidth / width, box.clientHeight / height, 1);
    Object.assign(wrapper.style, {
      width: `${width}px`,
      height: `${height}px`,
      translate: `${(box.clientWidth - width * scale) / 2}px 0`,
      scale: String(scale),
    });
  };
  const sizes = new ResizeObserver(fit);
  sizes.observe(box);
  replayer.on("resize", fit);

  let telling = false;
  const tellPopovers = () => {
    if (telling) return;
    telling = true;
    // After the events played together, and the replayer's own draw of them.
    queueMicrotask(() => {
      telling = false;
      if (iframe.contentDocument) showPopovers(iframe.contentDocument);
    });
  };
  replayer.on("event-cast", (event) => {
    tellPopovers();
    // rrweb leaves the last selection standing when the user ends it.
    const { data } = event as { data: { ranges?: readonly unknown[] } };
    if (data.ranges?.length === 0)
      iframe.contentDocument?.getSelection()?.removeAllRanges();
  });
  replayer.on("flush", tellPopovers);

  let frame = 0;
  const tick = () => {
    onTime(replayer.getCurrentTime());
    frame = requestAnimationFrame(tick);
  };
  const still = () => cancelAnimationFrame(frame);
  replayer.on("finish", () => {
    still();
    onEnd();
  });

  await new Promise((resolve) => replayer.on("fullsnapshot-rebuilded", resolve));
  // rrweb makes the changes before the time it is given, and at 0 not even the picture.
  const stand = (time: number) => {
    still();
    replayer.pause(time + 1);
  };
  stand(0);
  return {
    play() {
      still();
      replayer.play(replayer.getCurrentTime());
      tick();
    },
    pause() {
      still();
      replayer.pause();
    },
    stand,
    close() {
      still();
      sizes.disconnect();
      replayer.destroy();
    },
  };
}
