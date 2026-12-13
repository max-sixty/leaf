/* What a user who meets a problem copies to say which page and which Leaf they are on:
 * the page's access link, the agent session its comments reach, a developer preview's
 * diagnostics, the Leaf version the page runs, and the website's session reference.
 * Each is one row of the page's controls (base/page-controls.js) whose press copies
 * its text, derived from the state reading where it is read, so a presentation follows
 * the reading. Multi-field rows build their facts once and derive both About this
 * page's structured display (`facts`) and the plain-text clipboard block (`copies`) from
 * that one table. */
import { Atom, Component } from "/vendor/effect-ui.js";
import { pageIdentity } from "../state/page-identity.js";
import { SHARE_ROOT, runtime, runtimeAtoms, shareUrl } from "../state/context.js";
import {
  PAGE_CONTROL_RANK,
  registerPageControl,
  type PageControlFact,
} from "../base/page-controls.js";
import { documentRuntime } from "../base/effect-runtime.js";
import type { AtomRead } from "../base/state-atom.js";
import { retainUserIntent } from "../dom/user-intent.js";
import type { ServedProvenance, ServedReading } from "../../types/contract.js";

export type AboutOpening = {
  readonly key: number;
  readonly intent: ReturnType<typeof retainUserIntent>;
};

type AboutField = PageControlFact & { readonly key: string };

let openings = 0;

/** About this page's opening while About stands open, null while it doesn't: each
 *  opening increments `key` and retains the click's intent until `PageInspection`
 *  finishes measuring. The document's root draws `AboutView` from it
 *  (document-root.js). */
export const aboutOpening = Atom.make<AboutOpening | null>(null).pipe(Atom.keepAlive);

/** About's view, from its own chunk, which loads as About first opens. */
export const AboutView = Component.lazy("About", () =>
  import("./page-inspection.js").then((module) => module.PageInspection),
);

registerPageControl({
  key: "inspection",
  rank: PAGE_CONTROL_RANK.inspection,
  label: "About this page",
  group: "page",
  press: () => {
    documentRuntime.registry.set(aboutOpening, {
      key: ++openings,
      intent: retainUserIntent(),
    });
  },
});

const field = (key: string, label: string, value: string): AboutField => ({
  key,
  label,
  value,
});

const formatDiagnostics = (heading: string, fields: readonly AboutField[]) =>
  [heading, ...fields.map(({ key, value }) => `${key}: ${value}`)].join("\n");

// When a Leaf payload was made, so a user who meets a problem can tell whether it
// predates the fixes since. A payload read from Git carries its commit's date; a harness's
// plugin cache, which drops `.git`, carries the time it copied the commit, one update
// sweep after it landed (`layer.payload_provenance`).
const payloadDateFields = (provenance: ServedProvenance): AboutField[] => [
  ...(provenance.committed
    ? [field("committed", "Committed", provenance.committed)]
    : []),
  ...(provenance.installed
    ? [field("installed", "Installed", provenance.installed)]
    : []),
];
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
function claimantFields(state: ServedReading): AboutField[] {
  return [
    field("agent", "Agent", state.agent),
    ...(state.session_name ? [field("name", "Name", state.session_name)] : []),
    field("id", "ID", state.claim_session ?? ""),
    ...(state.session_cwd ? [field("directory", "Directory", state.session_cwd)] : []),
    field("running", "Running", String(state.session_alive !== false)),
  ];
}
export function claimantDiagnostics(state: ServedReading) {
  return formatDiagnostics("Agent session", claimantFields(state));
}
const claimed = (get: AtomRead) => {
  const state = get(runtimeAtoms.state);
  return state?.claim_session ? state : null;
};
const toFacts = (fields: readonly AboutField[]): PageControlFact[] =>
  fields.map(({ label, value }) => ({ label, value }));

registerPageControl({
  key: "claimant",
  rank: PAGE_CONTROL_RANK.claimant,
  label: "agent session",
  copies: (get) => {
    const state = claimed(get);
    return state ? claimantDiagnostics(state) : "";
  },
  facts: (get) => {
    const state = claimed(get);
    return state ? toFacts(claimantFields(state)) : null;
  },
  offered: (get) => !!claimed(get),
  group: "about",
});

// The developer preview's identity: which checkout is serving this page. A user preview
// claims the page, so every press on it, the agent's own screenshots included, comes
// back to the session as user input; that is the mode worth marking.
const preview = (get: AtomRead) => get(runtimeAtoms.state)?.preview ?? null;
function previewFields(reading: NonNullable<ServedReading["preview"]>): AboutField[] {
  const identity = pageIdentity();
  const producer = identity.layer?.producer ?? {};
  const { example, checkout, interaction, started } = reading;
  return [
    field("example", "Example", example),
    field("checkout", "Checkout", checkout),
    field("interaction", "Interaction", interaction),
    ...(producer.commit ? [field("commit", "Commit", producer.commit)] : []),
    ...(producer.dirty !== undefined
      ? [field("dirty", "Dirty", String(producer.dirty))]
      : []),
    ...payloadDateFields(producer),
    field("started", "Started", started),
    ...runtimeFields(),
    field("layer generation", "Layer generation", String(identity.layer?.generation)),
    ...(identity.layer?.fingerprint
      ? [field("layer fingerprint", "Layer fingerprint", identity.layer.fingerprint)]
      : []),
    ...(runtime.currentRevision
      ? [field("revision", "Revision", String(runtime.currentRevision))]
      : []),
    field("event sequence", "Event sequence", String(runtime.lastEventSeq ?? 0)),
    field("url", "URL", identity.url),
  ];
}
function previewDiagnostics(reading: NonNullable<ServedReading["preview"]>) {
  return formatDiagnostics("Leaf preview", previewFields(reading));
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
  facts: (get) => {
    const reading = preview(get);
    if (!reading) return null;
    get(runtimeAtoms.revision);
    return toFacts(previewFields(reading));
  },
  offered: (get) => Boolean(preview(get)),
  group: "about",
});

// The runtime this document runs, which the server serving it supplied
// (`runtime_selection.py`); a website release names it instead.
function runtimeFields(): AboutField[] {
  const { delivery } = pageIdentity();
  return delivery.runtime ? [field("runtime", "Runtime", delivery.runtime)] : [];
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
  return Boolean(identity.layer && !identity.preview && layerIdentity(identity));
};
function layerFields(): AboutField[] {
  const identity = pageIdentity();
  const producer = identity.layer?.producer ?? {};
  const fingerprint = identity.layer?.fingerprint;
  return [
    ...(producer.commit ? [field("commit", "Commit", producer.commit)] : []),
    ...(producer.dirty !== undefined
      ? [field("dirty", "Dirty", String(producer.dirty))]
      : []),
    ...payloadDateFields(producer),
    ...(fingerprint ? [field("fingerprint", "Fingerprint", fingerprint)] : []),
    field("generation", "Generation", String(identity.layer?.generation)),
    ...runtimeFields(),
    ...(runtime.currentRevision
      ? [field("revision", "Revision", String(runtime.currentRevision))]
      : []),
    field("url", "URL", identity.url),
  ];
}
function layerDiagnostics() {
  return formatDiagnostics("Leaf layer", layerFields());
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
  facts: (get) => {
    if (!layerShown(get)) return null;
    get(runtimeAtoms.revision);
    return toFacts(layerFields());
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
