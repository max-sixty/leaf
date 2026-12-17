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
  type PageControlFactKind,
} from "../base/page-controls.js";
import { documentRuntime } from "../base/effect-runtime.js";
import type { AtomRead } from "../base/state-atom.js";
import { retainUserIntent } from "../dom/user-intent.js";
import type { ServedProvenance, ServedReading } from "../../types/contract.js";

export type AboutOpening = {
  readonly key: number;
  readonly intent: ReturnType<typeof retainUserIntent>;
};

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

const field = (
  label: string,
  value: string,
  kind?: PageControlFactKind,
): PageControlFact => ({ label, value, kind });

const formatDiagnostics = (heading: string, fields: readonly PageControlFact[]) =>
  [
    heading,
    ...fields.map(({ label, value }) => `${label.toLowerCase()}: ${value}`),
  ].join("\n");

// When a Leaf payload was made, so a user who meets a problem can tell whether it
// predates the fixes since. A payload read from Git carries its commit's date; a harness's
// plugin cache, which drops `.git`, carries the time it copied the commit, one update
// sweep after it landed (`layer.payload_provenance`).
const payloadDateFields = (provenance: ServedProvenance): PageControlFact[] => [
  ...(provenance.committed ? [field("Committed", provenance.committed, "time")] : []),
  ...(provenance.installed ? [field("Installed", provenance.installed, "time")] : []),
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
// every page). A session that ended no longer holds the page (`service.page_holder`),
// but its claim still names it until another session claims the page, so the row keeps
// naming it and says it isn't running rather than going.
function claimantFields(state: ServedReading): PageControlFact[] {
  return [
    field("Agent", state.agent),
    ...(state.session_name ? [field("Name", state.session_name)] : []),
    field("ID", state.claim_session ?? "", "code"),
    ...(state.session_cwd ? [field("Directory", state.session_cwd, "code")] : []),
    field("Running", String(state.session_alive !== false), "boolean"),
  ];
}
export function claimantDiagnostics(state: ServedReading) {
  return formatDiagnostics("Agent session", claimantFields(state));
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
  facts: (get) => {
    const state = claimed(get);
    return state ? claimantFields(state) : null;
  },
  offered: (get) => !!claimed(get),
  group: "about",
});

// The developer preview's identity: which checkout is serving this page. A user preview
// claims the page, so every press on it, the agent's own screenshots included, comes
// back to the session as user input; that is the mode worth marking.
const preview = (get: AtomRead) => get(runtimeAtoms.state)?.preview ?? null;
function previewFields(
  reading: NonNullable<ServedReading["preview"]>,
): PageControlFact[] {
  const identity = pageIdentity();
  const producer = identity.layer?.producer ?? {};
  const { example, checkout, interaction, started } = reading;
  return [
    field("Example", example, "code"),
    field("Checkout", checkout, "code"),
    field("Interaction", interaction),
    ...(producer.commit ? [field("Commit", producer.commit, "code")] : []),
    ...(producer.dirty !== undefined
      ? [field("Dirty", String(producer.dirty), "boolean")]
      : []),
    ...payloadDateFields(producer),
    field("Started", started, "time"),
    ...runtimeFields(),
    field("Layer generation", String(identity.layer?.generation), "code"),
    ...(identity.layer?.fingerprint
      ? [field("Layer fingerprint", identity.layer.fingerprint, "code")]
      : []),
    ...(runtime.currentRevision
      ? [field("Revision", String(runtime.currentRevision))]
      : []),
    field("Event sequence", String(runtime.lastEventSeq ?? 0), "number"),
    field("URL", identity.url, "code"),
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
    return previewFields(reading);
  },
  offered: (get) => Boolean(preview(get)),
  group: "about",
});

// The runtime this document runs, which the server serving it supplied
// (`runtime_selection.py`); a website release names it instead.
function runtimeFields(): PageControlFact[] {
  const { delivery } = pageIdentity();
  return delivery.runtime ? [field("Runtime", delivery.runtime, "code")] : [];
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
function layerFields(): PageControlFact[] {
  const identity = pageIdentity();
  const producer = identity.layer?.producer ?? {};
  const fingerprint = identity.layer?.fingerprint;
  return [
    ...(producer.commit ? [field("Commit", producer.commit, "code")] : []),
    ...(producer.dirty !== undefined
      ? [field("Dirty", String(producer.dirty), "boolean")]
      : []),
    ...payloadDateFields(producer),
    ...(fingerprint ? [field("Fingerprint", fingerprint, "code")] : []),
    field("Generation", String(identity.layer?.generation), "code"),
    ...runtimeFields(),
    ...(runtime.currentRevision
      ? [field("Revision", String(runtime.currentRevision))]
      : []),
    field("URL", identity.url, "code"),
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
    return layerFields();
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
