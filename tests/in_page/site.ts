/* What tests/journeys/test_site.py reads inside the page, and the page's client of its
   server (transport/server-client.ts, `ServerClient`) it drives. */
import {
  PAGE_SCOPE,
  chromeRest,
  documentRuntime,
  effectiveScroller,
  getService,
  readApplication,
  readAtom,
  tabValue,
  unconcealedReadingRegions,
} from "/runtime/check-api.js";
import { ServerClient } from "/runtime/transport/server-client.js";
import { scopedMediaUrl } from "/runtime/widget-api.js";
import type { ServedState, ServedViewResponse } from "../../browser/types/contract.js";

const client = () => getService(ServerClient);

/** Whether a workspace example's reading regions each scroll on their own: the page
 *  itself has nothing to scroll, and every region in the workspace scrolls in a box of
 *  the workspace's that scrolls. */
export function workspaceRegionsScrollAlone(): boolean {
  const page = document.documentElement;
  const main = document.querySelector("body > main.layout-workspace");
  if (!main) return false;
  const regions = unconcealedReadingRegions().filter((region) =>
    main.contains(region.host),
  );
  return (
    page.scrollHeight === page.clientHeight &&
    regions.length > 0 &&
    regions.every((region) => {
      const scroller = effectiveScroller(region);
      return main.contains(scroller) && getComputedStyle(scroller).overflowY === "auto";
    })
  );
}

/** The natural width of each image `urls` names, loaded under the page's own media as a
 *  widget loads it (`scopedMediaUrl`), or 0 for one that fails to load. */
export function loadedWidths(urls: string[]): Promise<number[]> {
  return Promise.all(
    urls.map(
      (url) =>
        new Promise<number>((resolve) => {
          const image = new Image();
          image.onload = () => resolve(image.naturalWidth);
          image.onerror = () => resolve(0);
          image.src = scopedMediaUrl(url);
        }),
    ),
  );
}

let activations = 0;

/** Count each time the page's session becomes active from now on, for
 *  `sessionActivations`. */
export function countActivations(): void {
  activations = 0;
  client().onSessionActive(() => void (activations += 1));
}

/** How many times the session became active since `countActivations`. */
export function sessionActivations(): number {
  return activations;
}

/** Have the page's client admit an answer with `status` from its server that says the
 *  session is active, as one does once an agent's session claims the page. */
export function admitActiveSession(status: number): void {
  client().admitResponse(
    new Response(null, { status, headers: { "Leaf-Session": "active" } }),
  );
}

/** Whether the page's client reads its session as active. */
export function sessionIsActive(): boolean {
  return client().sessionIsActive();
}

/** What a sample's opaque document keeps, whose browser refuses it web storage: whether
 *  the storage is refused, whether a value kept for the tab reads back, whether the
 *  user's preference for where the chrome rests changes, the one it held before, and an
 *  image uploaded from it, by the path the server gave it, the address it loads from
 *  and whether it shows its two pixels. */
export async function sampleKeeps(): Promise<{
  denied: boolean;
  retained: boolean;
  preferred: boolean;
  rest: string;
  path: string | null;
  url: string;
  shown: boolean;
}> {
  const denied = (["localStorage", "sessionStorage"] as const).every((name) => {
    try {
      void window[name];
      return false;
    } catch {
      return true;
    }
  });
  const kept = tabValue("isolation-test");
  documentRuntime.registry.set(kept, "child");
  const retained = readAtom(kept) === "child";
  const rest = readAtom(chromeRest);
  documentRuntime.registry.set(chromeRest, rest === "mark" ? "row" : "mark");
  const preferred = readAtom(chromeRest) !== rest;
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 2;
  canvas.getContext("2d")?.fillRect(0, 0, 2, 2);
  const bytes = await new Promise<Blob | null>((resolve) =>
    canvas.toBlob(resolve, "image/png"),
  );
  if (!bytes) throw new Error("the canvas gave no bytes");
  const path = await client().uploadMedia(
    new File([bytes], "practice.png", { type: bytes.type }),
  );
  const image = document.createElement("img");
  image.src = scopedMediaUrl(path ?? "");
  document.body.append(image);
  await image.decode();
  return {
    denied,
    retained,
    preferred,
    rest,
    path,
    url: image.src,
    shown: image.naturalWidth === 2 && image.naturalHeight === 2,
  };
}

/** Whether a reset left the sample's document with nothing kept for the tab and the
 *  chrome resting where it did before (`rest`). */
export function sampleReset(rest: string): boolean {
  return (
    readAtom(tabValue("isolation-test")) === undefined && readAtom(chromeRest) === rest
  );
}

/** Whether a contained document's tab store keeps a value and lets it go, whether the
 *  page reads its document as live, and the scope its stores are kept under. */
export function containedStore(): { liveRoot: boolean; pageScope: string } {
  const kept = tabValue("isolation-test");
  documentRuntime.registry.set(kept, "kept");
  if (readAtom(kept) !== "kept")
    throw new Error("the tab store did not retain sample working state");
  documentRuntime.registry.set(kept, undefined);
  if (readAtom(kept) !== undefined)
    throw new Error("the tab store did not clear its retained state");
  return { liveRoot: readApplication().document.live === true, pageScope: PAGE_SCOPE };
}

// The state the page's server serves at `path`.
const served = async (path: string) =>
  (await (await fetch(path)).json()) as ServedState;

/** The revision the server at `path` serves as active, by its number, version, address
 *  and label, and each version it lists. */
export async function servedVersions(path: string): Promise<{
  active: {
    revision: number;
    version: number | null;
    url: string;
    label: string;
  } | null;
  versions: { version: number; revision: number; url: string }[];
}> {
  const { active, versions } = await served(path);
  return {
    active: active && {
      revision: active.revision,
      version: active.version,
      url: active.url,
      label: active.label,
    },
    versions: versions.map(({ version, revision, url }) => ({
      version,
      revision,
      url,
    })),
  };
}

/** Who the served state says the page is published by, whether any view it serves
 *  holds a promised task, whether an agent's session is alive and whether one listens. */
export async function servedClaim(): Promise<{
  publication: { agent: string } | null;
  promised: boolean;
  sessionAlive: boolean | null;
  listening: boolean;
}> {
  const state = await served("api/state");
  if (!state.browser) throw new Error("the served state holds no browser reading");
  return {
    publication: state.publication ?? null,
    promised: Object.values(state.browser.views).some((view) =>
      view.tasks.some((task) => task.source.kind === "promise"),
    ),
    sessionAlive: state.session_alive,
    listening: state.listening,
  };
}

/** The page's server's answer to the projection the runtime asks for, the view of the
 *  active revision through the browser's basis: its status and the revision the view's
 *  document draws. */
export async function viewAnswer(): Promise<{ status: number; revision: number }> {
  const state = await served("api/state");
  const revision = state.active?.revision;
  const through = state.browser?.basis.through_seq;
  if (revision === undefined || through === undefined)
    throw new Error("the served state names no active revision or basis");
  const response = await fetch(`api/view?revision=${revision}&through_seq=${through}`);
  const view = (await response.json()) as ServedViewResponse;
  return { status: response.status, revision: view.document.revision };
}
