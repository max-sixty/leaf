import {
  arr,
  bool,
  int,
  nul,
  obj,
  plugin,
  Session,
  SessionId,
  type Static,
  str,
  union,
} from "@earendil-works/pi-roam/v1";

export const leafPlugin = plugin("leaf.page");

/** The session side-pane id shared by `web.tsx` (`sidePart`) and `worker.ts` (`Shows.showPart`). */
export const LEAF_PANE_PART = leafPlugin.id("pane");

/** One live Leaf page held by a session, from `leaf hook --pages`. */
export const LeafPageRow = obj({
  pageKey: str(),
  url: str(),
  /** Private forwarded HTTPS URL via `pi.ports`, when remote forwarding is active. */
  remoteUrl: union([str(), nul()]),
  title: str(),
  questions: int({ min: 0 }),
  unread: int({ min: 0 }),
  openThreads: int({ min: 0 }),
  preview: bool(),
});

export type LeafPageRow = Static<typeof LeafPageRow>;

/**
 * The live Leaf pages held by `session`, served on its worker. Requires `send`
 * on the session's agent thing because `url` and `remoteUrl` carry the page's
 * handover key.
 */
export const LeafPages = leafPlugin.remote("pages", {
  version: 1,
  params: { session: SessionId },
  hostAddress: ({ session }) => Session({ session }),
  admission: obj({}),
  state: { pages: arr(LeafPageRow) },
  ticks: { send: { gives: ["pages"] } },
});
