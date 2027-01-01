/* What a document does while nobody touches it, armed and read by `atRest`
   (tests/e2e/journeys/render-check-readings.ts): its writes, the frames it asks for, counted where they are
   asked for, each time the focus lands in it, and each animation it runs without end. */

/** A write the document made, as the write watcher (tests/write_watch.js) or this
 *  module's own observer records it. */
interface Write {
  type: MutationRecordType;
  attribute: string | null;
  target: string[];
}

/** Each frame site's count of frames run, and how often the focus moved. */
interface Rest {
  frames: Record<string, number>;
  focus: number;
}

// What `arm` started and `read` reads: the counts, and the observer standing in for the
// write watcher where it is absent.
let rest: Rest | null = null;
let fallback: {
  observer: MutationObserver;
  capture: (records: MutationRecord[]) => void;
} | null = null;

// The write watcher appends each write to `window.lfWrites` while that is an array
// (tests/write_watch.js), a window global because the watcher is an init script.
const writes = (): unknown => Reflect.get(window, "lfWrites");

/** Start counting what the document does: its writes, the frames it asks for, and each
 *  time the focus lands in it. */
export function arm(): void {
  Object.assign(window, { lfWrites: [], lfWriteStep: null });
  const counts: Rest = (rest = { frames: {}, focus: 0 });
  // Page init scripts do not reach every nested srcdoc frame. When the shared
  // write watcher is absent, observe this frame's document for the rest pass.
  if (typeof Reflect.get(window, "lfUnwatched") !== "function") {
    const capture = (records: MutationRecord[]) => {
      for (const record of records) {
        const list = writes();
        if (Array.isArray(list))
          list.push({
            type: record.type,
            attribute: record.attributeName,
            target: [
              record.target instanceof Element
                ? record.target.localName
                : record.target.nodeName,
            ],
          } satisfies Write);
      }
    };
    const observer = new MutationObserver(capture);
    observer.observe(document, {
      subtree: true,
      attributes: true,
      childList: true,
      characterData: true,
    });
    fallback = { observer, capture };
  }
  const request = window.requestAnimationFrame;
  window.requestAnimationFrame = (callback) => {
    // The first caller past the runtime's scheduler, which is whose loop it is.
    const site =
      (new Error().stack ?? "")
        .split("\n")
        .slice(2)
        .find(
          (line) => !/\/runtime\/(?:base\/rendering|lib\/frame-pass)\.js/.test(line),
        )
        ?.trim() ?? "";
    return request.call(window, (time) => {
      counts.frames[site] = (counts.frames[site] ?? 0) + 1;
      callback(time);
    });
  };
  document.addEventListener("focusin", () => counts.focus++, { capture: true });
}

/** What the document did since `arm`, and the animations it runs without end now. */
export function read(): Partial<Rest> & { writes: unknown; endless: string[] } {
  fallback?.capture(fallback.observer.takeRecords());
  fallback?.observer.disconnect();
  const written = writes();
  Object.assign(window, { lfWrites: null });
  const endless = document
    .getAnimations()
    .filter(
      (animation) =>
        animation.playState === "running" &&
        animation.effect?.getComputedTiming().iterations === Infinity,
    )
    .map((animation) => {
      const target =
        animation.effect instanceof KeyframeEffect ? animation.effect.target : null;
      return (
        `${animation instanceof CSSAnimation ? animation.animationName : animation.id} on ` +
        `${target?.localName}.${[...(target?.classList ?? [])].join(".")}`
      );
    });
  return { writes: written, ...rest, endless };
}
