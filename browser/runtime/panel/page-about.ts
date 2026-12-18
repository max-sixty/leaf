/* What a user who meets a problem copies to say which page and which Leaf they are on:
 * the page's access link, the agent session its comments reach, the developer preview
 * serving it, the page version it shows, the Leaf version serving it, and the website's
 * session reference. Each fact stands in the one row it is about, so a number such as the
 * page's revision never reads as Leaf's own (the glossary's "Versions and identities"
 * names each).
 * Each is one row of the page's controls (base/page-controls.js) whose press copies
 * its text, derived from the state reading where it is read, so a presentation follows
 * the reading. A multi-field row declares its facts once (`registerFacts`), from which
 * come both About this page's structured display (`facts`) and the plain-text clipboard
 * block (`copies`). */
import { Atom, Component } from "/vendor/effect-ui.js";
import { pageIdentity } from "../state/page-identity.js";
import {
  DELIVERY,
  SHARE_ROOT,
  runtime,
  runtimeAtoms,
  shareUrl,
} from "../state/context.js";
import {
  PAGE_CONTROL_RANK,
  registerPageControl,
  type PageControlFact,
  type PageControlFactKind,
} from "../base/page-controls.js";
import { documentRuntime } from "../base/effect-runtime.js";
import type { AtomRead } from "../base/state-atom.js";
import { retainUserIntent } from "../dom/user-intent.js";
import { capitalized } from "../lib/words.js";
import { PAGE_PROTOCOL } from "../state/kernel-facts.js";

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

/** Register a row of About made of facts, offered while it has any: its heading names
 *  both the block About draws and the text its Copy copies. */
function registerFacts(
  key: "claimant" | "preview" | "page" | "leaf",
  label: string,
  facts: (get: AtomRead) => readonly PageControlFact[],
) {
  registerPageControl({
    key,
    rank: PAGE_CONTROL_RANK[key],
    label,
    group: "about",
    offered: (get) => facts(get).length > 0,
    facts,
    copies: (get) =>
      [
        capitalized(label),
        ...facts(get).map(({ label, value }) => `${label.toLowerCase()}: ${value}`),
      ].join("\n"),
  });
}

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
registerFacts("claimant", "agent session", (get) => {
  const state = get(runtimeAtoms.state);
  if (!state?.claim_session) return [];
  return [
    field("Agent", state.agent),
    ...(state.session_name ? [field("Name", state.session_name)] : []),
    field("ID", state.claim_session, "code"),
    ...(state.session_cwd ? [field("Directory", state.session_cwd, "code")] : []),
    field("Running", String(state.session_alive !== false), "boolean"),
  ];
});

// The developer preview serving this page: which example, from which checkout. A user
// preview claims the page, so every press on it, the agent's own screenshots included,
// comes back to the session as user input; that is the mode worth marking.
registerFacts("preview", "preview", (get) => {
  const preview = get(runtimeAtoms.state)?.preview;
  if (!preview) return [];
  return [
    field("Example", preview.example, "code"),
    field("Checkout", preview.checkout, "code"),
    field("Interaction", preview.interaction),
    field("Started", preview.started, "time"),
  ];
});

// What this document shows of the page: the version as Versions names it, the revision
// of the page's source, the protocol its log is written in, and how far into that log the
// tab has read.
registerFacts("page", "page version", (get) => {
  const revision = get(runtimeAtoms.revision);
  const label = revision && get(runtimeAtoms.revisionLabels)?.[revision];
  const sequence = get(runtimeAtoms.seq);
  return [
    field("URL", pageIdentity().url, "code"),
    ...(label ? [field("Version", label)] : []),
    ...(revision ? [field("Revision", String(revision))] : []),
    field("Protocol", String(PAGE_PROTOCOL)),
    ...(sequence === null ? [] : [field("Event sequence", String(sequence), "number")]),
  ];
});

// The Leaf serving this page, which supplies its runtime and composes its layer. It can be
// older than the plugin now installed in the harness, since a server keeps the code it
// started with. Its commit carries a date, so a user who meets a problem can tell whether
// it predates the fixes since: the commit's own in a Git checkout, and in a harness's
// plugin cache, which drops `.git`, the time the cache copied it, one update sweep after
// it landed (`layer.payload_provenance`). Its runtime is a digest of the files it serves
// (`runtime_selection.py`), which tells apart two trees at one commit or at none; a
// website release names no runtime.
registerFacts("leaf", "Leaf version", (get) => {
  const producer = get(runtimeAtoms.state)?.layer.producer ?? {};
  return [
    ...(producer.commit ? [field("Commit", producer.commit, "code")] : []),
    ...(producer.dirty === undefined
      ? []
      : [field("Dirty", String(producer.dirty), "boolean")]),
    ...(producer.committed ? [field("Committed", producer.committed, "time")] : []),
    ...(producer.installed ? [field("Installed", producer.installed, "time")] : []),
    ...(DELIVERY.runtime ? [field("Runtime", DELIVERY.runtime, "code")] : []),
  ];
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
