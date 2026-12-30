/**
 * Allow Pi Roam's web shell to frame local Leaf page servers. Each Leaf page
 * listens on its own loopback port (a distinct browser origin from Pi Roam) and
 * its keyed URL permits framing by local shells (`server/source/validation.md`).
 */
import { contribute, defineFacet } from "@earendil-works/pi-roam/v1";
import { Http } from "@earendil-works/pi-roam/v1/server";
import { leafPlugin } from "./plugin.ts";

const FRAME_CSP: Readonly<Record<string, readonly string[]>> = {
  "frame-src": ["http://127.0.0.1:*", "http://localhost:*"],
};

export default defineFacet((host) => {
  contribute(host, leafPlugin.id("frame-csp"), (self) =>
    self.contribute(Http, { csp: FRAME_CSP }),
  );
});
