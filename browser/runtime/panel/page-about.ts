/* About this page: the report a user pastes where they tell of a fault, and the dialog
 * that shows it as it is copied. The report (`aboutReport`) says which Leaf, browser and
 * page they have, the errors they were shown and how far the page runs past the window.
 * It may be posted in public, so it never says what the page is or where: its link,
 * title and session stand below it, and `redacted` takes them out of an error's words. */
import {
  Atom,
  Command,
  Component,
  Effect,
  Html,
  HtmlCommand,
  Schema,
  UiSchema,
} from "/vendor/effect-ui.js";
import { SHARE_ROOT, runtimeAtoms, shareUrl } from "../state/context.js";
import { shownScheme } from "../base/color-scheme.js";
import { PAGE_CONTROL_RANK, registerPageControl } from "../base/page-controls.js";
import { documentRuntime } from "../base/effect-runtime.js";
import { coarsePointer } from "../base/pointer.js";
import { type AtomRead, readAtom } from "../base/state-atom.js";
import { focused } from "../dom/focus.js";
import { handBack } from "../readings/let-go.js";
import { layoutWindow } from "../dom/geometry.js";
import type { KeyScope } from "../dom/keyboard/key-reading.js";
import { KeyScopeRows } from "../dom/keyboard/key-scopes.js";
import { actionPress, offerAttributes, pressAttributes } from "../lib/controls.js";
import { actionClass } from "../lib/control-faces.js";
import { elementRef, noop } from "../lib/effect-helpers.js";
import { actionSvg } from "../lib/symbols.js";
import { counted } from "../lib/words.js";
import {
  DialogEvents,
  EntryPlaceSchema,
  dialogSlot,
  handOn,
  keepPlace,
  modalDialog,
  placeHere,
} from "../records/dialog-opening.js";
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

/** An error's words without any of `names`, a link or a path. Where a path's end can't
 *  be told from the words after it, they go too. Words such as "image/png" stay. */
export const redacted = (message: string, names: readonly string[]) =>
  names
    .filter(Boolean)
    .toSorted((a, b) => b.length - a.length)
    .reduce(
      (words, name) => words.replaceAll(name, "(removed)"),
      message.replace(/\s+/g, " "),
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

/** What a user pastes to report a fault, saying `errors`, newest first. */
export function aboutReport(get: AtomRead, errors: readonly RaisedError[]) {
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
  return [
    said(
      commit ? `Leaf ${commit.slice(0, 12)}` : "Leaf",
      date(committed ?? installed),
      `protocol ${PAGE_PROTOCOL}`,
    ),
    said(
      browserName(navigator.userAgent, navigator.maxTouchPoints),
      `${right} × ${bottom} window`,
      shownScheme(),
      coarsePointer.matches ? "touch" : "mouse",
    ),
    said(
      revision && `Page r${revision}`,
      packages.length && `packages: ${packages.join(", ")}`,
    ),
    ...errors.slice(0, ERRORS_SHOWN).map(({ at, message }) => {
      const words = redacted(message, names);
      const cut = words.length > ERROR_LENGTH;
      return `Error at ${time(at)}: ${cut ? `${words.slice(0, ERROR_LENGTH)}…` : words}`;
    }),
    more > 0 && `${counted(more, "earlier error")} not listed`,
    past > 0 && `Too wide: ${past} px past the window`,
  ]
    .filter(Boolean)
    .join("\n");
}

const issueAddress = (report: string) =>
  `${NEW_ISSUE}?${new URLSearchParams({
    body: `What were you doing when this happened?\n\n\n\`\`\`\n${report}\n\`\`\``,
  })}`;

// What names the page and its session, which stays out of the report.
const aboutRows = (get: AtomRead) => {
  const state = get(runtimeAtoms.state);
  const rows: (typeof AboutRow.Type)[] = [];
  if (SHARE_ROOT)
    rows.push({
      label: "Link",
      value: shareUrl(SHARE_ROOT),
      copies: true,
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
      copies: true,
    });
  return rows;
};
const LINK_GRANTS = "Grants access to all Leaf pages on this machine.";
const AboutRow = Schema.Struct({
  label: Schema.String,
  value: Schema.String,
  copies: Schema.optional(Schema.Boolean),
  note: Schema.optional(Schema.String),
});

const ElementRefSchema = elementRef();
const AboutOpeningSchema = Schema.Struct({
  key: Schema.Number,
  report: Schema.String,
  rows: Schema.Array(AboutRow),
  returnTo: Schema.NullOr(ElementRefSchema),
  place: EntryPlaceSchema,
});
type AboutOpening = typeof AboutOpeningSchema.Type;
const aboutOpening = Atom.make<AboutOpening | null>(null).pipe(Atom.keepAlive);

const openingAbout = Atom.writable(
  () => null,
  (context, _: null) => {
    const get: AtomRead = (atom) => context.get(atom);
    const current = context.get(aboutOpening);
    context.set(aboutOpening, {
      key: (current?.key ?? 0) + 1,
      report: aboutReport(get, get(errorsAtom)),
      rows: aboutRows(get),
      returnTo: focused(get),
      place: placeHere(),
    });
  },
);
export const openAbout = () => documentRuntime.registry.set(openingAbout, null);

registerPageControl({
  key: "about",
  rank: PAGE_CONTROL_RANK.about,
  label: "About this page",
  group: "page",
  press: openAbout,
});

if (SHARE_ROOT) {
  const root = SHARE_ROOT;
  registerPageControl({
    key: "share",
    rank: PAGE_CONTROL_RANK.share,
    label: "link",
    title: LINK_GRANTS,
    copies: () => shareUrl(root),
    group: "page",
  });
}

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

const AboutMessage = UiSchema.TaggedEnum({ Dismissed: {}, Closed: {} });
type H = Html.H<(typeof AboutMessage)["Type"]>;

const DialogRef = Html.ref("About.dialog", "dialog");
const CloseRef = Html.ref("About.close", "button");

export const KeepPlace = keepPlace("About.place", aboutOpening);

const DismissAbout = Command.make(
  "About.dismiss",
  { args: { returnTo: Schema.NullOr(ElementRefSchema) } },
  ({ returnTo }) =>
    handOn(readAtom, DialogRef, () => handBack(returnTo)).pipe(
      Effect.as(Component.noop),
    ),
);

const copying = (value: string, name: string) =>
  PresentCopy({
    value,
    success: `${name} copied`,
    error: `${name} not copied · select the text to copy`,
  });

const rowView = (h: H, { label, value, copies, note }: typeof AboutRow.Type) =>
  h.div
    .key(label)
    .children(
      h.dt.children(label),
      h.dd.children(
        h.span.children(value),
        copies
          ? actionPress(
              h,
              "symbol",
              "",
              `Copy ${label}`,
              { key: `copy:${label}`, action: "copy" },
              (press) => press.onMount(copying(value, label)),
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
    Dismissed: ($) =>
      $.model.closing
        ? $.model
        : $.evolve({ closing: true }).run(
            DismissAbout.make({ returnTo: $.props.opening.returnTo }),
          ),
    Closed: ($) => $.emit(DialogEvents.RequestedClose()),
  },
  view: (h, { closing }) =>
    modalDialog(h, {
      ref: DialogRef,
      className: "lf-about-dialog",
      label: "About this page",
      scope: ABOUT_SCOPE.scope,
      open: !closing,
      onCancel: AboutMessage.Dismissed(),
      onClose: AboutMessage.Closed(),
      place: KeepPlace({ key: h.props.opening.key }),
    }).children(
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
      h.div.class("lf-about-body").children(
        h.pre.class("lf-about-report").children(h.props.opening.report),
        h.div.class("lf-about-acts").children(
          h.button
            .attrs(pressAttributes("commit"))
            .onMount(copying(h.props.opening.report, "Report"))
            .children(actionSvg(h, "copy", "lf-action-symbol"), "Copy report"),
          h.a
            .attrs(offerAttributes("a", actionClass("word"), { pressable: true }))
            .attr("href", issueAddress(h.props.opening.report))
            .attr("target", "_blank")
            .attr("rel", "noreferrer")
            .children("Open an issue"),
        ),
        h.props.opening.rows.length
          ? h.dl
              .class("lf-facts lf-about-rows")
              .children(h.props.opening.rows.map((row) => rowView(h, row)))
          : null,
      ),
    ),
});

export const AboutDialog = dialogSlot("AboutOpening", aboutOpening, AboutPage);
