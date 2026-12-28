/** The one focus-ring reader, over `dev/leaf_dev/in_page/focus_rings.ts`: browser tests
 *  read it through `rings.ts`, and `leaf-dev stills` directly. A caller waits for the
 *  page to have rendered first, each with its own wait. */
import type { CDPSession, Page } from "playwright/test";
import type * as FocusRings from "../../../dev/leaf_dev/in_page/focus_rings.ts";
import { inPage } from "./in-page.ts";

export type DrawnRing = FocusRings.DrawnRing;

export const focusRingsInPage = inPage<typeof FocusRings>(
  "dev/leaf_dev/in_page/focus_rings.js",
);

/** A pseudo-element wears a ring in an engine whose DevTools can't measure its box. */
export class PseudoRingUnmeasured extends Error {
  override readonly name = "PseudoRingUnmeasured";

  constructor() {
    super("measures a pseudo-element's ring through Chromium's DevTools protocol");
  }
}

const ringSessions = new WeakMap<Page, Promise<CDPSession>>();

function ringSession(page: Page): Promise<CDPSession> {
  const existing = ringSessions.get(page);
  if (existing) return existing;
  const created = (async () => {
    const cdp = await page.context().newCDPSession(page);
    await cdp.send("DOM.enable");
    return cdp;
  })();
  ringSessions.set(page, created);
  created.catch(() => {
    if (ringSessions.get(page) === created) ringSessions.delete(page);
  });
  return created;
}

interface RingBoxEdges {
  readonly left: number;
  readonly right: number;
  readonly top: number;
  readonly bottom: number;
}

async function pseudoRectangles(
  page: Page,
  candidates: readonly { readonly pseudo: "after" | null }[],
): Promise<(RingBoxEdges | null)[]> {
  if (!candidates.some((c) => c.pseudo)) {
    await page.evaluate(() => {
      delete (globalThis as { __lfRingBoxes?: unknown }).__lfRingBoxes;
    });
    return candidates.map(() => null);
  }
  if (page.context().browser()?.browserType().name() !== "chromium") {
    throw new PseudoRingUnmeasured();
  }
  const cdp = await ringSession(page);
  await cdp.send("DOM.getDocument", { depth: 0 });
  const group = { objectGroup: "lf-rings" };
  const evaluated = (await cdp.send("Runtime.evaluate", {
    expression: "globalThis.__lfRingBoxes",
    ...group,
  })) as { result: { objectId: string } };
  await cdp.send("Runtime.evaluate", { expression: "delete globalThis.__lfRingBoxes" });
  const listed = (await cdp.send("Runtime.getProperties", {
    objectId: evaluated.result.objectId,
    ownProperties: true,
  })) as { result: readonly { name: string; value?: { objectId?: string } }[] };
  const ids = new Map<number, string>();
  for (const prop of listed.result) {
    if (/^\d+$/.test(prop.name) && prop.value?.objectId) {
      ids.set(Number(prop.name), prop.value.objectId);
    }
  }

  const rectangles: (RingBoxEdges | null)[] = [];
  for (let i = 0; i < candidates.length; i += 1) {
    const candidate = candidates[i]!;
    if (!candidate.pseudo) {
      rectangles.push(null);
      continue;
    }
    const { nodeId } = (await cdp.send("DOM.requestNode", {
      objectId: ids.get(i)!,
    })) as { nodeId: number };
    const { node } = (await cdp.send("DOM.describeNode", { nodeId })) as {
      node: {
        pseudoElements?: readonly { pseudoType: string; backendNodeId: number }[];
      };
    };
    const pseudoNode = node.pseudoElements?.find(
      (p) => p.pseudoType === candidate.pseudo,
    );
    if (!pseudoNode) {
      throw new Error(`missing pseudo-element ${candidate.pseudo} for node`);
    }
    const { model } = (await cdp.send("DOM.getBoxModel", {
      backendNodeId: pseudoNode.backendNodeId,
    })) as { model: { border: readonly number[] } };
    const xs = [model.border[0]!, model.border[2]!, model.border[4]!, model.border[6]!];
    const ys = [model.border[1]!, model.border[3]!, model.border[5]!, model.border[7]!];
    rectangles.push({
      left: Math.min(...xs),
      right: Math.max(...xs),
      top: Math.min(...ys),
      bottom: Math.max(...ys),
    });
  }
  await cdp.send("Runtime.releaseObjectGroup", group);
  return rectangles;
}

/** Every visible focus ring on `page`, with what cuts or covers it. It opens Chromium's
 *  DevTools only where a pseudo-element wears the ring, so the rest reads in Firefox,
 *  where that one ring throws `PseudoRingUnmeasured`. */
export async function readRings(page: Page): Promise<DrawnRing[]> {
  const candidates = await focusRingsInPage.call("ringCandidates", page);
  if (candidates.length === 0) return [];

  const rectangles = await pseudoRectangles(page, candidates);
  const immediate = await focusRingsInPage.call("ringsDrawn", page, rectangles);
  if (immediate !== null) return immediate;

  const shot = await page.screenshot();
  return focusRingsInPage.call(
    "confirmRings",
    page,
    Buffer.from(shot.buffer, shot.byteOffset, shot.byteLength).toString("base64"),
    page.viewportSize()?.width ?? null,
  );
}
