/* What a user who meets a problem copies to say which page and which Leaf they are on:
 * the page's access link, the agent session its comments reach, a developer preview's
 * diagnostics, the Leaf version the page runs, and the website's session reference.
 * Each is one row of the page's controls
 * (base/page-controls.js) whose press copies its text, derived from the state reading where
 * it is read, so a presentation follows the reading. */
import { pageIdentity } from "../state/page-identity.js";
import {
  SHARE_ROOT,
  runtime,
  runtimeAtoms,
  shareUrl,
} from "../state/context.js";
import {
  PAGE_CONTROL_RANK,
  registerPageControl,
} from "../base/page-controls.js";
import type { AtomRead } from "../base/state-atom.js";
import { retainUserIntent } from "../dom/user-intent.js";
import { raiseError } from "../transport/errors.js";
import { Atom, Component } from "/vendor/effect-ui.js";
import type { About } from "./page-inspection.js";

/** About this page's opening while About stands open, null while it doesn't: what the
 *  opening captured, keyed so each opening draws afresh. The document's root draws
 *  `AboutView` from it (document-root.js). */
export const aboutOpening = Atom.make<{
  key: number;
  props: Component.Props<typeof About>;
} | null>(null).pipe(Atom.keepAlive);

/** About's view, from its own chunk, which loads as About first opens. */
export const AboutView = Component.lazy("About", () =>
  import("./page-inspection.js").then((module) => module.About),
);
import type { ServedProvenance, ServedReading } from "../../types/contract.js";

registerPageControl({
  key: "inspection",
  rank: PAGE_CONTROL_RANK.inspection,
  label: "About this page",
  group: "page",
  press: () => {
    const intent = retainUserIntent();
    void import("./page-inspection.js")
      .then(({ openPageInspection }) => openPageInspection(intent))
      .catch((error) =>
        raiseError(
          `About this page could not open: ${error.message}. Open the menu to retry.`,
        ),
      );
  },
});

// When a Leaf payload was made, so a user who meets a problem can tell whether it
// predates the fixes since. A payload read from Git carries its commit's date; a harness's
// plugin cache, which drops `.git`, carries the time it copied the commit, one update
// sweep after it landed (`layer.payload_provenance`).
const payloadDateLines = (provenance: ServedProvenance) =>
  Object.entries({
    committed: provenance.committed,
    installed: provenance.installed,
  })
    .filter(([, value]) => value)
    .map(([kind, value]) => `${kind}: ${value}`);
// A payload's commit as a row names it, `+` marking uncommitted changes.
const shortCommit = (provenance: ServedProvenance) =>
  provenance.commit
    ? `${provenance.commit.slice(0, 8)}${provenance.dirty ? "+" : ""}`
    : "unknown";

if (SHARE_ROOT) {
  const root = SHARE_ROOT;
  registerPageControl({
    key: "share",
    rank: PAGE_CONTROL_RANK.share,
    label: "link",
    title: "Grants access to all Leaf pages on this machine.",
    copies: () => shareUrl(root),
    group: "page",
  });
}

// The agent session that holds the page, which the user's comments reach: the name
// its harness gives it, its id and the directory it works in, so a user with several
// sessions open can tell which one to turn to (`presence.page_list` lists the same for
// every page). A session that ended still holds the page until another claims it, so
// the row says so rather than going.
export function claimantDiagnostics(state: ServedReading) {
  return [
    "Agent session",
    `agent: ${state.agent}`,
    ...(state.session_name ? [`name: ${state.session_name}`] : []),
    `id: ${state.claim_session}`,
    ...(state.session_cwd ? [`directory: ${state.session_cwd}`] : []),
    `running: ${state.session_alive !== false}`,
  ].join("\n");
}
const claimed = (get: AtomRead) => {
  const state = get(runtimeAtoms.state);
  return state?.claim_session ? state : null;
};
registerPageControl({
  key: "claimant",
  rank: PAGE_CONTROL_RANK.claimant,
  label: "agent session",
  copies: (get) => {
    const state = claimed(get);
    return state ? claimantDiagnostics(state) : "";
  },
  offered: (get) => !!claimed(get),
  group: "about",
});

// The developer preview's identity: which checkout is serving this page. A user preview
// claims the page, so every press on it, the agent's own screenshots included, comes
// back to the session as user input; that is the mode worth marking.
const preview = (get: AtomRead) => get(runtimeAtoms.state)?.preview ?? null;
function previewDiagnostics(preview: NonNullable<ServedReading["preview"]>) {
  const identity = pageIdentity();
  const producer = identity.layer?.producer ?? {};
  const { example, checkout, interaction, started } = preview;
  return [
    "Leaf preview",
    `example: ${example}`,
    `checkout: ${checkout}`,
    `interaction: ${interaction}`,
    ...(producer.commit ? [`commit: ${producer.commit}`] : []),
    ...(producer.dirty !== undefined ? [`dirty: ${producer.dirty}`] : []),
    ...payloadDateLines(producer),
    `started: ${started}`,
    ...runtimeLines(),
    `layer generation: ${identity.layer?.generation}`,
    ...(identity.layer?.fingerprint
      ? [`layer fingerprint: ${identity.layer.fingerprint}`]
      : []),
    ...(runtime.currentRevision
      ? [`revision: ${runtime.currentRevision}`]
      : []),
    `event sequence: ${runtime.lastEventSeq ?? 0}`,
    `url: ${identity.url}`,
  ].join("\n");
}
registerPageControl({
  key: "preview",
  rank: PAGE_CONTROL_RANK.preview,
  label: "preview diagnostics",
  copies: (get) => {
    const reading = preview(get);
    if (!reading) return "";
    get(runtimeAtoms.revision);
    return previewDiagnostics(reading);
  },
  offered: (get) => Boolean(preview(get)),
  group: "about",
});

// The runtime this document runs, which the server serving it supplied
// (`runtime_selection.py`); a website release names it instead.
function runtimeLines() {
  const { delivery } = pageIdentity();
  return delivery.runtime ? [`runtime: ${delivery.runtime}`] : [];
}

// The layer names the Leaf that composed this page's registry, theme and widgets:
// the one serving it, which also supplies its runtime
// (`layer.served_layer`). It can be older than the plugin now installed in
// the harness, since a server keeps the code it started with. Pages built outside Git retain a stable identity through
// the composed layer fingerprint.
function layerIdentity(identity: ReturnType<typeof pageIdentity>) {
  const producer = identity.layer?.producer ?? {};
  const fingerprint = identity.layer?.fingerprint;
  if (producer.commit) return shortCommit(producer);
  return fingerprint
    ? `sha256:${fingerprint.replace(/^sha256:/, "").slice(0, 12)}`
    : null;
}
const layerShown = (get: AtomRead) => {
  get(runtimeAtoms.state);
  const identity = pageIdentity();
  return Boolean(
    identity.layer && !identity.preview && layerIdentity(identity),
  );
};
function layerDiagnostics() {
  const identity = pageIdentity();
  const producer = identity.layer?.producer ?? {};
  const fingerprint = identity.layer?.fingerprint;
  return [
    "Leaf layer",
    ...(producer.commit ? [`commit: ${producer.commit}`] : []),
    ...(producer.dirty !== undefined ? [`dirty: ${producer.dirty}`] : []),
    ...payloadDateLines(producer),
    ...(fingerprint ? [`fingerprint: ${fingerprint}`] : []),
    `generation: ${identity.layer?.generation}`,
    ...runtimeLines(),
    ...(runtime.currentRevision
      ? [`revision: ${runtime.currentRevision}`]
      : []),
    `url: ${identity.url}`,
  ].join("\n");
}
registerPageControl({
  key: "layer",
  rank: PAGE_CONTROL_RANK.layer,
  label: "Leaf version",
  copies: (get) => {
    if (!layerShown(get)) return "";
    get(runtimeAtoms.revision);
    return layerDiagnostics();
  },
  offered: layerShown,
  group: "about",
});

// The public website support handle.
registerPageControl({
  key: "session",
  rank: PAGE_CONTROL_RANK.session,
  label: "session reference",
  copies: () => runtime.sessionReference ?? "",
  offered: () => Boolean(runtime.sessionReference),
  group: "about",
});
