/* About this page: a dialog that says where the page is and whose it is, and the
 * diagnostics a user pastes where they tell of a fault. The diagnostics
 * (`pageDiagnostics`) say which Leaf, browser and page the user has, the errors they
 * were shown and how far the page runs past the window. They stand folded unless the
 * page has raised an error. The presses at the fold's end turn the inspector on and copy
 * the diagnostics, a line each (`diagnosticsText`), and the one at the dialog's foot
 * fills an issue with them. They may be posted in public, so they never say what the
 * page is or where: its link and session are rows of their own, and `redacted` takes
 * those, its title and any path out of an error's words. */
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
import { inspectorAtom } from "../host/inspector.js";
import { SHARE_ROOT, runtimeAtoms, shareUrl } from "../state/context.js";
import { shownScheme } from "../base/color-scheme.js";
import { registerPageControl } from "../base/page-controls.js";
import { documentRuntime } from "../base/effect-runtime.js";
import { coarsePointer } from "../base/pointer.js";
import { type AtomRead, readAtom } from "../base/state-atom.js";
import { focused } from "../dom/focus.js";
import { returnFocus } from "../readings/focus-return.js";
import { layoutWindow } from "../dom/geometry.js";
import type { KeyScope } from "../dom/keyboard/key-reading.js";
import { KeyScopeRows } from "../dom/keyboard/key-scopes.js";
import { actionPress, offerAttributes, buttonAttributes } from "../lib/controls.js";
import { actionClass } from "../shared/control-faces.js";
import { noop } from "../lib/effect-helpers.js";
import { actionSvg } from "../shared/symbols.js";
import {
  DialogEvents,
  EntryPlaceSchema,
  dialogHead,
  dialogSlot,
  handOn,
  keepPlace,
  modalDialog,
  placeHere,
} from "../records/dialog-opening.js";
import { VIEWS, VIEWS_STAND, openPageView } from "./page-views/dialog.js";
import { PAGE_PROTOCOL } from "../state/kernel-facts.js";
import { authoredTitleAtom } from "../state/page-source.js";
import { PresentCopy } from "../transport/copy-control.js";
import { errorsAtom, type RaisedError } from "../transport/errors.js";
import { sessionReferenceAtom } from "../transport/server-client.js";

const NEW_ISSUE = "https://github.com/max-sixty/leaf/issues/new";
// GitHub refuses an address past 8 KB. Five errors of 150 characters stay inside it
// even in Chinese, where each character takes nine.
const ERRORS_SHOWN = 5;
const ERROR_LENGTH = 150;

const BROWSERS: readonly (readonly [string, RegExp])[] = [
  ["Edge", /Edg(?:A|iOS)?\/(\d+)/],
  ["Opera", /OPR\/(\d+)/],
  ["Samsung Internet", /SamsungBrowser\/(\d+)/],
  ["Firefox", /(?:Firefox|FxiOS)\/(\d+)/],
  ["Chrome", /(?:Chrome|CriOS)\/(\d+)/],
  ["Safari", /Version\/(\d+).* Safari\//],
];
const SYSTEMS: readonly (readonly [string, RegExp])[] = [
  ["iOS", /iPhone|iPad/],
  ["Android", /Android/],
  ["ChromeOS", /CrOS/],
  ["Windows", /Windows/],
  ["macOS", /Macintosh/],
  ["Linux", /Linux/],
];

/** The browser and system `agent`, a user-agent string, names, as "Firefox 162 on
 *  macOS". An iPad's says it is a Mac, which has no touch screen. */
export const browserName = (agent: string, touchPoints: number) => {
  const says = touchPoints > 1 ? agent.replace("Macintosh", "iPad") : agent;
  const [browser] = BROWSERS.flatMap(([name, pattern]) => {
    const version = pattern.exec(says)?.[1];
    return version ? [`${name} ${version}`] : [];
  });
  const system = SYSTEMS.find(([, pattern]) => pattern.test(says))?.[0];
  return [browser, system].filter(Boolean).join(" on ");
};

const ROOTED_PATH =
  /(?<![\w/\\])(?:file:|~|[a-z]:)?[\\/](?=\S)(?:[^:;"”]*[\\/])?(?:[^\\/:;,"”]*?\.[a-z]\w{0,4}\b|[^:;"”]*)/gi;
const LINK = /\b[a-z][\w+.-]*:\/\/[^\s"]*/gi;
const ONE_SLASH = /^\W*(?:[\w+-]+\/[\w+-]+)?\W*$/;

const oneSpaced = (words: string) => words.replace(/\s+/g, " ");

/** An error's words without any of `names`, a link or a path. Where a path's end can't
 *  be told from the words after it, they go too. Words such as "image/png" stay. */
export const redacted = (message: string, names: readonly string[]) =>
  names
    .filter(Boolean)
    .toSorted((a, b) => b.length - a.length)
    .reduce(
      (words, name) => words.replaceAll(oneSpaced(name), "(removed)"),
      oneSpaced(message),
    )
    .replace(LINK, "(removed)")
    .replace(ROOTED_PATH, "(removed)")
    .replace(/[^\s"]*[\\/][^\s"]*/g, (word) =>
      ONE_SLASH.test(word) ? word : "(removed)",
    );

const time = (at: number) =>
  new Date(at).toLocaleTimeString("en-GB", { timeStyle: "short" });
const date = (at: string | undefined) =>
  at && new Date(at).toLocaleDateString("en-GB", { dateStyle: "medium" });
const said = (...parts: unknown[]) => parts.filter(Boolean).join(", ");

const tooWide = () => {
  const page = document.documentElement;
  const hides = [page, document.body].some((el) =>
    /hidden|clip/.test(getComputedStyle(el).overflowX),
  );
  return hides ? 0 : page.scrollWidth - page.clientWidth;
};

const FactSchema = Schema.Struct({ label: Schema.String, value: Schema.String });
type Fact = typeof FactSchema.Type;

/** The page's diagnostics, with `errors`, newest first. */
export function pageDiagnostics(get: AtomRead, errors: readonly RaisedError[]): Fact[] {
  const state = get(runtimeAtoms.state);
  const { commit, committed, installed } = state?.layer.producer ?? {};
  const packages = (state?.layer.packages ?? []).map((name) => name.split("/").at(-1));
  const revision = get(runtimeAtoms.revision);
  const { right, bottom } = layoutWindow();
  const names = [
    location.hostname,
    get(authoredTitleAtom),
    state?.agent ?? "",
    state?.session_name ?? "",
    state?.claim_session ?? "",
  ];
  const past = tooWide();
  const more = errors.length - ERRORS_SHOWN;
  const facts = [
    {
      label: "Leaf",
      value: said(
        commit?.slice(0, 12),
        date(committed ?? installed),
        `protocol ${PAGE_PROTOCOL}`,
      ),
    },
    {
      label: "Browser",
      value: said(
        browserName(navigator.userAgent, navigator.maxTouchPoints),
        `${right} × ${bottom} window`,
        shownScheme(),
        coarsePointer.matches ? "touch" : "mouse",
      ),
    },
    { label: "Page", value: revision ? `r${revision}` : "" },
    { label: "Packages", value: packages.join(", ") },
    ...errors.slice(0, ERRORS_SHOWN).map(({ at, message }) => {
      const words = redacted(message, names);
      const cut = words.length > ERROR_LENGTH;
      return {
        label: `Error at ${time(at)}`,
        value: cut ? `${words.slice(0, ERROR_LENGTH)}…` : words,
      };
    }),
    { label: "Earlier errors", value: more > 0 ? `${more} not listed` : "" },
    { label: "Too wide", value: past > 0 ? `${past} px past the window` : "" },
  ];
  return facts.filter(({ value }) => value);
}

/** `diagnostics` as they are copied, a line each. */
export const diagnosticsText = (diagnostics: readonly Fact[]) =>
  diagnostics.map(({ label, value }) => `${label}: ${value}`).join("\n");

const issueAddress = (diagnostics: string) =>
  `${NEW_ISSUE}?${new URLSearchParams({
    body: `What happened, and what did you expect? Paste a screenshot if you can.\n\n\n\`\`\`\n${diagnostics}\n\`\`\``,
  })}`;

// What names the page and its session, which stays out of the diagnostics.
const aboutRows = (get: AtomRead) => {
  const state = get(runtimeAtoms.state);
  const rows: (typeof AboutRow.Type)[] = [];
  if (SHARE_ROOT)
    rows.push({
      label: "Link",
      value: shareUrl(SHARE_ROOT),
      copies: "copy-link",
      note: LINK_GRANTS,
    });
  if (state?.claim_session)
    rows.push({
      label: "Agent",
      value: said(
        state.agent,
        state.session_name ? `“${state.session_name}”` : state.claim_session,
        state.session_alive === false && "ended",
      ),
      note: state.session_cwd ?? undefined,
    });
  if (state?.preview) {
    const { example, checkout, interaction } = state.preview;
    rows.push({ label: "Preview", value: said(example, checkout, interaction) });
  }
  const sessionReference = get(sessionReferenceAtom);
  if (sessionReference)
    rows.push({
      label: "Session reference",
      value: sessionReference,
      copies: "copy",
    });
  return rows;
};
export const LINK_GRANTS = "Grants access to all Leaf pages on this machine.";
const AboutRow = Schema.Struct({
  ...FactSchema.fields,
  /** The action its button shows, where it can be copied. */
  copies: Schema.optional(Schema.Literals(["copy", "copy-link"])),
  note: Schema.optional(Schema.String),
});

const AboutOpeningSchema = Schema.Struct({
  key: Schema.Number,
  diagnostics: Schema.Array(FactSchema),
  /** Whether the page has raised an error, which the diagnostics then open to show. */
  failed: Schema.Boolean,
  rows: Schema.Array(AboutRow),
  /** Whether the page's inspector is on, or null where it has none. */
  inspector: Schema.NullOr(Schema.Boolean),
  place: EntryPlaceSchema,
});
type AboutOpening = typeof AboutOpeningSchema.Type;
const aboutOpening = Atom.make<AboutOpening | null>(null).pipe(Atom.keepAlive);
// Where dismissal hands the user back to: a live node, so it stays out of the opening.
const aboutReturn = Atom.make<Element | null>(null).pipe(Atom.keepAlive);

const openingAbout = Atom.writable(
  () => null,
  (context, _: null) => {
    const get: AtomRead = (atom) => context.get(atom);
    const errors = get(errorsAtom);
    context.set(aboutReturn, focused(get));
    context.set(aboutOpening, {
      key: (context.get(aboutOpening)?.key ?? 0) + 1,
      diagnostics: pageDiagnostics(get, errors),
      failed: errors.length > 0,
      rows: aboutRows(get),
      inspector: get(inspectorAtom),
      place: placeHere(),
    });
  },
);
export const openAbout = () => documentRuntime.registry.set(openingAbout, null);

registerPageControl({
  key: "about",
  label: "About this page",
  press: openAbout,
});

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

const AboutMessage = UiSchema.TaggedEnum({
  /** `view` is the page view to open in this dialog's place, or null for none. */
  Dismissed: { view: Schema.NullOr(Schema.String) },
  Closed: {},
  PressedInspector: {},
});
const Dismissed = AboutMessage.Dismissed({ view: null });
type H = Html.H<(typeof AboutMessage)["Type"]>;

const DialogRef = Html.ref("About.dialog", "dialog");
const CloseRef = Html.ref("About.close", "button");

export const KeepPlace = keepPlace("About.place", aboutOpening);

const Inspector = UiAtom.share(inspectorAtom, { name: "About.inspector" });
/** Hands the user back to where they were, and on to `view`, one of the page's. */
const DismissAbout = Command.make(
  "About.dismiss",
  { args: { view: Schema.NullOr(Schema.String) } },
  ({ view }) =>
    handOn(readAtom, DialogRef, () => {
      const returnTo = readAtom(aboutReturn);
      returnFocus(returnTo);
      if (view !== null) openPageView(view, returnTo);
    }).pipe(Effect.as(Component.noop)),
);

const factsView = (
  h: H,
  facts: readonly (typeof AboutRow.Type)[],
  more: ReturnType<typeof viewsRow> | null = null,
) =>
  h.dl.class("lf-facts").children(
    facts.map((fact) => rowView(h, fact)),
    more,
  );

/** The ways of looking at the page as a whole, each a press by its name. */
const viewsRow = (h: H) =>
  h.div.key("views").children(
    h.dt.children("Views"),
    h.dd.class("lf-about-views").children(
      VIEWS.map(({ key, label }) =>
        h.button
          .key(key)
          .attrs({ ...buttonAttributes("inline"), "data-lf-link": "" })
          .on("click", AboutMessage.Dismissed({ view: key }))
          .children(label),
      ),
    ),
  );

const rowView = (h: H, { label, value, copies, note }: typeof AboutRow.Type) =>
  h.div.children(
    h.dt.children(label),
    h.dd.children(
      copies === "copy-link"
        ? h.a
            .attrs(offerAttributes("a", undefined, { pressable: true }))
            .attr("href", value)
            .attr("target", "_blank")
            .children(value)
        : h.span.children(value),
      copies
        ? actionPress(
            h,
            "symbol",
            "",
            `Copy ${label.toLowerCase()}`,
            { key: `copy:${label}`, action: copies },
            (press) =>
              press.onMount(PresentCopy({ value, noun: label, action: copies })),
          )
        : null,
      note ? h.small.children(note) : null,
    ),
  );

export const AboutPage = Html.component({
  name: "AboutPage",
  props: Schema.Struct({ opening: AboutOpeningSchema }),
  model: Schema.Struct({ closing: Schema.Boolean }),
  message: AboutMessage,
  events: DialogEvents,
}).make({
  init: ($) => $.set({ closing: false }).run(HtmlCommand.focus(CloseRef, noop)),
  update: {
    Dismissed: ($, { view }) =>
      $.model.closing
        ? $.model
        : $.set({ closing: true }).run(DismissAbout.make({ view })),
    Closed: ($) => $.emit(DialogEvents.RequestedClose()),
    // A modal dialog would keep the inspector's frame inert.
    PressedInspector: ($) =>
      $.set({ closing: true })
        .run(Inspector.set(!$.props.opening.inspector))
        .run(DismissAbout.make({ view: null })),
  },
  view: (h, { closing }) => {
    const { key, diagnostics, failed, rows, inspector } = h.props.opening;
    const copied = diagnosticsText(diagnostics);
    return modalDialog(h, {
      ref: DialogRef,
      className: "lf-about-dialog",
      label: "About this page",
      scope: ABOUT_SCOPE.scope,
      open: !closing,
      onCancel: Dismissed,
      onClose: AboutMessage.Closed(),
      place: KeepPlace({ key }),
    }).children(
      KeyScopeRows(h, {
        key: "keys",
        props: { scope: ABOUT_SCOPE },
        onEmit: { Pressed: () => Dismissed },
      }),
      dialogHead(h, "About this page", (press) =>
        press.ref(CloseRef).on("click", Dismissed),
      ),
      h.div.class("lf-about-body").children(
        rows.length || VIEWS_STAND
          ? factsView(h, rows, VIEWS_STAND ? viewsRow(h) : null)
          : null,
        (failed ? h.details.attr("open", "") : h.details).children(
          h.summary
            .attrs(offerAttributes("summary", "lf-disclosure-marker"))
            .children("Diagnostics"),
          factsView(h, diagnostics),
          h.div.class("lf-about-actions").children(
            inspector === null
              ? null
              : actionPress(
                  h,
                  "word",
                  "",
                  undefined,
                  {
                    key: "inspector",
                    detail: [inspector ? null : "Lists what the page does from now on"],
                  },
                  (press) =>
                    press
                      .on("click", AboutMessage.PressedInspector())
                      .children(inspector ? "Turn off inspector" : "Turn on inspector"),
                ),
            h.button
              .attrs(buttonAttributes("word"))
              .onMount(PresentCopy({ value: copied, noun: "diagnostics" }))
              .children(actionSvg(h, "copy", "lf-action-symbol"), "Copy diagnostics"),
          ),
        ),
      ),
      h.div.class("lf-dialog-foot").children(
        h.a
          .attrs(offerAttributes("a", actionClass("word"), { pressable: true }))
          .attr("href", issueAddress(copied))
          .attr("target", "_blank")
          .attr("rel", "noreferrer")
          .children("Open an issue"),
      ),
    );
  },
});

export const AboutDialog = dialogSlot("AboutOpening", aboutOpening, AboutPage);
