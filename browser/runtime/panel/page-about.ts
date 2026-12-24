/* About this page: what a user who meets a problem copies to say which page and which Leaf
 * they are on, and the dialog that shows it. It names the page's access link, the agent
 * session its comments reach, the developer preview serving it, the page version it
 * shows, the Leaf version serving it, and the website's session reference. Each fact
 * stands in the one row it is about, so a number such as the page's revision never reads
 * as Leaf's own (the glossary's "Versions and identities" names each).
 * Each is one row of the page's controls (base/page-controls.js) whose press copies
 * its text, derived from the state reading where it is read, so a presentation follows
 * the reading. */
import {
  Atom,
  Command,
  Component,
  Effect,
  Html,
  HtmlCommand,
  Schema,
  UiAtom,
  UiSchema,
} from "/vendor/effect-ui.js";
import {
  DELIVERY,
  SHARE_ROOT,
  runtime,
  runtimeAtoms,
  shareUrl,
} from "../state/context.js";
import {
  PAGE_CONTROL_RANK,
  readPageControls,
  registerPageControl,
  type PageControlFact,
} from "../base/page-controls.js";
import { documentRuntime } from "../base/effect-runtime.js";
import { readAtom } from "../base/state-atom.js";
import { focused } from "../dom/focus.js";
import { handBack } from "../dom/focus-layers.js";
import { KEY_SCOPE } from "../dom/keyboard/key-location.js";
import type { KeyScope } from "../dom/keyboard/key-reading.js";
import { KeyScopeRows } from "../dom/keyboard/key-scopes.js";
import { clockTime } from "../lib/clock-time.js";
import { actionPress } from "../lib/controls.js";
import { elementRef, noop } from "../lib/effect-helpers.js";
import { TitleWhereCut } from "../lib/tooltip.js";
import { capitalized } from "../lib/words.js";
import { handOn } from "../records/dialog-opening.js";
import { PAGE_PROTOCOL } from "../state/kernel-facts.js";
import { PresentCopy } from "../transport/copy-control.js";

type AboutOpening = { readonly returnTo: Element | null };

export const aboutOpening = Atom.make<AboutOpening | null>(null).pipe(Atom.keepAlive);

export const openAbout = () =>
  documentRuntime.registry.set(aboutOpening, { returnTo: focused(readAtom) });

registerPageControl({
  key: "about",
  rank: PAGE_CONTROL_RANK.about,
  label: "About this page",
  group: "page",
  press: openAbout,
});

const pageUrl = () => {
  const url = new URL(location.href);
  url.searchParams.delete("t");
  return String(url);
};

const field = (
  label: string,
  value: string,
  kind?: PageControlFact["kind"],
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
  group: "about",
  facts: (get) => {
    const revision = get(runtimeAtoms.revision);
    const label =
      get(runtimeAtoms.currentLabel) ??
      (revision && get(runtimeAtoms.revisionLabels)?.[revision]);
    return [
      field("URL", pageUrl(), "code"),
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
        : [field("Dirty", String(producer.dirty), "boolean")]),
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

export const AboutRows = UiAtom.share(
  Atom.make((get) =>
    readPageControls(get)
      .filter(({ copies }) => copies)
      .sort((a, b) => Number(Boolean(a.facts)) - Number(Boolean(b.facts))),
  ),
  { name: "AboutRows" },
);
type AboutRow = ReturnType<typeof readPageControls>[number];

const ABOUT_SCOPE: KeyScope = {
  scope: "about",
  title: "In About this page",
  stands: "around",
  rows: [
    {
      command: "about.close",
      title: "close About this page",
      keys: ["Escape"],
      does: "runs",
    },
  ],
};

export const AboutMessage = UiSchema.TaggedEnum({ Dismissed: {}, Closed: {} });
export const AboutEvents = UiSchema.TaggedEnum({ RequestedClose: {} });
type H = Html.H<(typeof AboutMessage)["Type"]>;

const DialogRef = Html.ref("About.dialog", "dialog");
const CloseRef = Html.ref("About.close", "button");
const ReturnTo = Schema.NullOr(elementRef());

export const DismissAbout = Command.make(
  "About.dismiss",
  { args: { returnTo: ReturnTo } },
  ({ returnTo }) =>
    handOn(readAtom, DialogRef, () => handBack(returnTo)).pipe(
      Effect.as(Component.noop),
    ),
);

const copyPress = (
  h: H,
  label: string,
  value: string,
  role: "symbol" | "mark" = "symbol",
) =>
  actionPress(
    h,
    role,
    role === "mark" ? "lf-about-fact-copy" : "",
    `Copy ${label}`,
    { key: `copy:${label}`, action: "copy" },
    (press) =>
      press.onMount(
        PresentCopy({
          value,
          success: `${capitalized(label)} copied`,
          error: `${capitalized(label)} not copied · select the text to copy`,
        }),
      ),
  );

const factValue = (h: H, { value, kind }: PageControlFact) => {
  if (kind === "code") return h.code.class("lf-about-fact-value").children(value);
  if (kind === "time")
    return h.time
      .class("lf-about-fact-value")
      .attr("datetime", value)
      .attr("title", value)
      .children(clockTime(value));
  return h.span
    .class("lf-about-fact-value")
    .children(kind === "boolean" ? (value === "true" ? "Yes" : "No") : value);
};

const rowView = (h: H, { key, label, copies, title, facts }: AboutRow) => {
  const name = capitalized(label);
  const heading = h.h2.class("lf-about-heading").children(name);
  const copy = copyPress(h, name, copies);
  return h.section
    .key(key)
    .class("lf-about-row")
    .children(
      facts
        ? [
            h.div.class("lf-about-row-head").children(heading, copy),
            h.dl
              .class("lf-facts lf-about-facts")
              .attr("aria-label", name)
              .children(
                facts.map((fact) =>
                  h.div
                    .key(fact.label)
                    .children(
                      h.dt.children(fact.label),
                      h.dd.children(
                        factValue(h, fact),
                        fact.kind === "code"
                          ? copyPress(h, fact.label, fact.value, "mark")
                          : null,
                      ),
                    ),
                ),
              ),
          ]
        : [
            heading,
            h.div
              .class("lf-about-field")
              .attr("data-lf-focus-face", "")
              .children(
                h.pre
                  .attr("tabindex", "0")
                  .attr("aria-label", name)
                  .attr("data-lf-focus-face", "control")
                  .onMount(TitleWhereCut({}))
                  .children(copies),
                copy,
              ),
          ],
      title ? h.p.class("lf-about-caption").children(title) : null,
    );
};

export const AboutPage = Html.component({
  name: "AboutPage",
  props: Schema.Struct({ returnTo: ReturnTo }),
  model: Schema.Struct({ closing: Schema.Boolean }),
  message: AboutMessage,
  events: AboutEvents,
  reads: { rows: AboutRows },
}).make({
  init: ($) => $.set({ closing: false }).run(HtmlCommand.focus(CloseRef, noop)),
  update: {
    Dismissed: ($) =>
      $.model.closing
        ? $.model
        : $.evolve({ closing: true }).run(
            DismissAbout.make({ returnTo: $.props.returnTo }),
          ),
    Closed: ($) => $.emit(AboutEvents.RequestedClose()),
  },
  view: (h, { closing }) =>
    h.dialog
      .ref(DialogRef)
      .class("lf-ui lf-about-dialog")
      .attr("aria-label", "About this page")
      .modal(!closing)
      .on("cancel", AboutMessage.Dismissed(), { preventDefault: "always" })
      .on("close", AboutMessage.Closed())
      .attr(KEY_SCOPE, ABOUT_SCOPE.scope)
      .children(
        KeyScopeRows(h, {
          key: "keys",
          props: { scope: ABOUT_SCOPE },
          onEmit: { Pressed: () => AboutMessage.Dismissed() },
        }),
        h.div.class("lf-dialog-head").children(
          h.strong.class("lf-dialog-title").children("About this page"),
          actionPress(
            h,
            "symbol",
            "",
            "Close About this page",
            { key: "close", action: "close" },
            (press) => press.ref(CloseRef).on("click", AboutMessage.Dismissed()),
          ),
        ),
        h.div
          .class("lf-about-body")
          .children(h.reads.rows.map((row) => rowView(h, row))),
      ),
});
