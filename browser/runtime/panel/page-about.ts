/* What a user who meets a problem copies to say which page and which Leaf they are on:
 * the page's access link, the agent session its comments reach, the developer preview
 * serving it, the page version it shows, the Leaf version serving it, and the website's
 * session reference. Each fact stands in the one row it is about, so a number such as the
 * page's revision never reads as Leaf's own (the glossary's "Versions and identities"
 * names each).
 * Each is one row of the page's controls (base/page-controls.js) whose press copies
 * its text, derived from the state reading where it is read, so a presentation follows
 * the reading. */
import { Atom, Command, Component, Effect } from "/vendor/effect-ui.js";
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
import { createStateAtom } from "../base/state-atom.js";
import { focusDestination } from "../dom/focus.js";
import { retainUserIntent, type UserIntent } from "../dom/user-intent.js";
import { reveal } from "../dom/widget-elements.js";
import { scrollIntoView } from "../readings/landing-scroll.js";
import { PAGE_PROTOCOL } from "../state/kernel-facts.js";

export type AboutOpening = {
  readonly key: number;
  readonly intent: ReturnType<typeof retainUserIntent>;
};

/** About this page's opening while About stands open, null while it doesn't: a press
 *  while it stands opens it anew under the next `key`, and each opening retains the
 *  click's intent until `PageInspection` finishes measuring. The document's root draws
 *  `AboutView` from it (document-root.js). */
export const aboutOpening = Atom.make<AboutOpening | null>(null).pipe(Atom.keepAlive);

/** What a press on About's Show on page asks the page to show once About has closed:
 *  the element it found standing (`target`) at the revision About captured, while the
 *  press stays the user's latest intent. Host code alone holds it, as a close keeps
 *  where it hands the user on (records/dialog-opening.js, `Leaving`), so About's
 *  messages and the root's carry no live node or function. */
type ShowAsked = { target: Element; revision: number | null; intent: UserIntent };
const showAsked = createStateAtom<ShowAsked | null>(null);

/** Records what a press on Show on page asks to show (page-inspection.js,
 *  `CheckShowTarget`), which `ShowOnPage` takes. */
export const askToShow = (asked: ShowAsked) => showAsked.set(asked);

/** Shows what Show on page asked to show (`askToShow`), while the element still stands
 *  at the revision About captured and the press stays the user's latest intent: reveals
 *  it, lands the user on it and scrolls it to the window's center. The root issues it as
 *  About closes, so it outlives About's view (document-root.js). Only a press that
 *  recorded what to show leads to it, and it takes the record, so no element outlives it. */
export const ShowOnPage = Command.make("About.showOnPage", {}, () =>
  Effect.promise(async () => {
    const asked = showAsked.peek();
    if (!asked) return Component.noop;
    showAsked.set(null);
    const { target, revision, intent } = asked;
    const stands = () => target.isConnected && runtime.currentRevision === revision;
    if (!intent() || !stands()) return Component.noop;
    const exposure = reveal(target, intent);
    await exposure.ready;
    if (!intent() || !stands()) return Component.noop;
    focusDestination(target, "move");
    scrollIntoView(target, { block: "center" });
    return Component.noop;
  }),
);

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
    const intent = retainUserIntent();
    documentRuntime.registry.update(aboutOpening, (standing) => ({
      key: (standing?.key ?? 0) + 1,
      intent,
    }));
  },
});

const field = (
  label: string,
  value: string,
  kind?: PageControlFactKind,
): PageControlFact => ({ label, value, kind });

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
registerPageControl({
  key: "claimant",
  rank: PAGE_CONTROL_RANK.claimant,
  label: "agent session",
  group: "about",
  facts: (get) => {
    const state = get(runtimeAtoms.state);
    if (!state?.claim_session) return [];
    return [
      field("Agent", state.agent),
      ...(state.session_name ? [field("Name", state.session_name)] : []),
      field("ID", state.claim_session, "code"),
      ...(state.session_cwd ? [field("Directory", state.session_cwd, "code")] : []),
      field("Running", String(state.session_alive !== false), "boolean"),
    ];
  },
});

// The developer preview serving this page: which example, from which checkout. A user
// preview claims the page, so every press on it, the agent's own screenshots included,
// comes back to the session as user input; that is the mode worth marking.
registerPageControl({
  key: "preview",
  rank: PAGE_CONTROL_RANK.preview,
  label: "preview",
  group: "about",
  facts: (get) => {
    const preview = get(runtimeAtoms.state)?.preview;
    if (!preview) return [];
    return [
      field("Example", preview.example, "code"),
      field("Checkout", preview.checkout, "code"),
      field("Interaction", preview.interaction),
      field("Started", preview.started, "time"),
    ];
  },
});

// What this document shows of the page: the version as Versions names it, the revision of
// the page's source, and the protocol its log is written in.
registerPageControl({
  key: "page",
  rank: PAGE_CONTROL_RANK.page,
  label: "page version",
  title:
    "A revision is a change to the page that went live. A version is a revision the agent stamped.",
  group: "about",
  facts: (get) => {
    const revision = get(runtimeAtoms.revision);
    const label =
      get(runtimeAtoms.currentLabel) ??
      (revision && get(runtimeAtoms.revisionLabels)?.[revision]);
    return [
      field("URL", pageIdentity().url, "code"),
      ...(label ? [field("Version", label)] : []),
      ...(revision ? [field("Revision", `r${revision}`)] : []),
      field("Protocol", String(PAGE_PROTOCOL)),
    ];
  },
});

// The Leaf serving this page, which supplies its runtime and composes its layer. It can be
// older than the one now installed, since a server keeps the code it started with
// (`layer.payload_provenance`, `runtime_selection.py`).
registerPageControl({
  key: "leaf",
  rank: PAGE_CONTROL_RANK.leaf,
  label: "Leaf version",
  group: "about",
  facts: (get) => {
    const producer = get(runtimeAtoms.state)?.layer.producer ?? {};
    return [
      ...(producer.commit ? [field("Commit", producer.commit, "code")] : []),
      ...(producer.dirty === undefined
        ? []
        : [field("Uncommitted changes", String(producer.dirty), "boolean")]),
      ...(producer.committed ? [field("Committed", producer.committed, "time")] : []),
      ...(producer.installed ? [field("Installed", producer.installed, "time")] : []),
      ...(DELIVERY.runtime ? [field("Runtime", DELIVERY.runtime, "code")] : []),
    ];
  },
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
