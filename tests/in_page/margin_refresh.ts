/* Shared in-page viewport refresh observer verifying that repeated resize refreshes
   neither restate unchanged margin attributes, text, children, or layout styles nor leave
   margin clusters outside the projection layer. */

export interface UnchangedWrite {
  readonly on: string;
  readonly wrote: string;
  readonly said: string | null;
}

export interface RefreshReading {
  readonly unchanged: readonly UnchangedWrite[];
  readonly outside: number;
  readonly pageBoxes: number;
}

/** Dispatch `refreshes` viewport resize passes and report any unchanged attribute,
 *  character-data, or child-list write on the margin projection or page boxes, along
 *  with clusters rendered outside `nav.lf-margin-projection`. */
export async function refreshesRestateNothing(refreshes = 5): Promise<RefreshReading> {
  const frame = () =>
    new Promise<void>((resolve) => requestAnimationFrame(() => setTimeout(resolve, 0)));
  const text = (nodes: NodeList) =>
    [...nodes].map((node) => node.textContent ?? "").join("");
  const layer = document.querySelector("nav.lf-margin-projection");
  if (!layer) throw new Error("missing nav.lf-margin-projection");
  const hosts = [...document.querySelectorAll(".lf-margin-cluster")];
  const pageBoxes = [...document.querySelectorAll("main, main *")];
  const roots: Element[] = [
    layer,
    ...document.querySelectorAll(
      "div.lf-ui[data-lf-margin-for]:not(.lf-margin-cluster)",
    ),
  ];
  // Collected in the callback rather than by `takeRecords` alone: awaiting a frame
  // passes a microtask checkpoint that delivers records to the callback and empties
  // the queue a bare `takeRecords` would read.
  const seen: MutationRecord[] = [];
  const observer = new MutationObserver((list) => seen.push(...list));
  for (const root of roots) {
    observer.observe(root, {
      subtree: true,
      childList: true,
      characterData: true,
      characterDataOldValue: true,
      attributes: true,
      attributeOldValue: true,
    });
  }
  for (const box of pageBoxes) {
    observer.observe(box, {
      attributes: true,
      attributeOldValue: true,
      attributeFilter: ["style"],
    });
  }
  const on = (record: MutationRecord) =>
    record.target instanceof Element
      ? record.target.className || record.target.nodeName
      : record.target.nodeName;
  const unchanged: UnchangedWrite[] = [];
  try {
    for (let i = 0; i < refreshes; i += 1) {
      window.dispatchEvent(new Event("resize"));
      // Half of `render` (`scheduleMarginLayout`, `rowsChanged`) runs in a frame
      // callback that synchronous resizes never reach, so wait two frames per pass.
      await frame();
      await frame();
      seen.push(...observer.takeRecords());
      const records = seen.splice(0);
      const opened = new Map<Node, Map<string, string | null>>();
      for (const record of records) {
        if (record.type !== "attributes" || !record.attributeName) continue;
        let byName = opened.get(record.target);
        if (!byName) {
          byName = new Map();
          opened.set(record.target, byName);
        }
        if (!byName.has(record.attributeName)) {
          byName.set(record.attributeName, record.oldValue);
        }
      }
      for (const record of records) {
        if (
          record.type === "attributes" &&
          record.attributeName &&
          record.target instanceof Element
        ) {
          const now = record.target.getAttribute(record.attributeName);
          const opening = opened.get(record.target)?.get(record.attributeName) ?? null;
          if (opening === now) {
            unchanged.push({
              on: on(record),
              wrote: record.attributeName,
              said: opening,
            });
          }
        } else if (
          record.type === "characterData" &&
          record.target instanceof CharacterData
        ) {
          if (record.oldValue === record.target.data) {
            unchanged.push({
              on: on(record),
              wrote: "text",
              said: record.oldValue,
            });
          }
        } else if (
          text(record.removedNodes) === text(record.addedNodes) &&
          record.removedNodes.length > 0
        ) {
          unchanged.push({
            on: on(record),
            wrote: "children",
            said: text(record.addedNodes),
          });
        }
      }
    }
  } finally {
    observer.disconnect();
  }
  return {
    unchanged,
    outside: hosts.filter((host) => !layer.contains(host)).length,
    pageBoxes: pageBoxes.length,
  };
}
