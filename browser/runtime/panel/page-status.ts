/* The page status, presented by the floating panel (floating-panel.js).
 *
 * The status says how the server answered the page's latest read (`reach`) and what the
 * reading it adopted says, in the words state/activity-words.js gives it (`statusEntryAtom`). It
 * paints the tab's icon in its tone and announces a change after the first status
 * reading. Provisional interface readiness gives a status without establishing that
 * announcement baseline; saved state or a failed read does.
 */
import {
  Atom,
  Effect,
  Equal,
  HttpClient,
  Query,
  Schema,
  Stream,
  Subscription,
  UiAtom,
} from "/vendor/effect-ui.js";
import { pageStatus, statusModel } from "../state/activity-words.js";
import { DocumentConfig, runtimeAtoms } from "../state/context.js";
import { type AtomRead, createStateAtom } from "../base/state-atom.js";
import { Notifications } from "../transport/notifications.js";
import { agentAtom, reachAtom } from "../state/semantic-state.js";
import { UPGRADE } from "../readings/presentation.js";
import { onUserCountAtom, queuesAtom } from "../state/queue-api.js";
import { authoredTitleAtom } from "../state/page-source.js";
import { Errors } from "../transport/errors.js";

// ---------- status ----------
// Upgrade opens new comments before the buffered saved reading is applied.
const LOADING_LINE =
  "The page is ready for reading and new comments. Saved comments and choices are still loading; new comments go through once they have.";
const LOADING = Object.freeze({
  kind: "loading",
  tone: "",
  summary: "Loading comments and choices…",
  explanation: LOADING_LINE,
  adds: LOADING_LINE,
});

// Before any answer the status says nothing until upgrade has opened the page, and then
// that saved state is loading.
const upgraded = createStateAtom(false);
// The status with its words (`statusModel`), or null before there is one to say. It is
// derived where it is read, so a presentation of it says the same words in the same tone
// and follows the same inputs, including `upgraded` when the page opens, and the clock
// only as far as the ages it says.
function computeStatus(get: AtomRead) {
  const answer = get(reachAtom);
  if (answer.reach === "waiting" && !get(upgraded.atom)) return null;
  const status =
    answer.reach === "waiting"
      ? LOADING
      : pageStatus(get, get(runtimeAtoms.state), answer);
  return { status, model: statusModel(status, get(queuesAtom), get(agentAtom)) };
}
type StatusEntry = NonNullable<ReturnType<typeof computeStatus>>;
export const statusEntryAtom: Atom.Atom<StatusEntry | null> = Atom.make(
  computeStatus,
).pipe(Atom.withEquality(Equal.equals));

// ---------- the tab's icon ----------
// The judgment's third seat. A user keeps a leaf in a tab for days and looks at six of
// them; the tab strip is the whole of what the browser shows about a page nobody has
// open, so the state that decides whether to go there belongs in it. The document root
// draws the icon (document-root.js): Leaf's icon.svg, with its one `lf-tone` element
// painted in the colour the panel's leaf wears for the agent's state (`TabTone`), read
// off the leaf rather than mapped from kind to token again, so a project overriding
// --lf-ok overrides the tab with it. Until both have come, the tab wears the mark as it
// is.

/** icon.svg's words, which an exported page, served from no server, goes without. */
export class TabIcon extends Query.Service<TabIcon>()("leaf/TabIcon", {
  args: {},
  success: Schema.String,
  error: Schema.String,
  staleTime: "Infinity",
}) {}
export const tabIconLayer = TabIcon.toLayer(
  Effect.gen(function* () {
    const config = yield* DocumentConfig;
    const client = HttpClient.filterStatusOk(yield* HttpClient.HttpClient);
    return () =>
      config.offlineInteractive
        ? Effect.fail("an exported page has no server")
        : client.get(config.runtimeResource("/icon.svg")).pipe(
            Effect.flatMap((response) => response.text),
            Effect.mapError(String),
          );
  }),
);
/** The colour the panel's leaf wears for the agent's state (panel-view.js, `LeafTone`). */
export const tabToneAtom = Atom.make<string | null>(null).pipe(Atom.keepAlive);
export const TabTone = UiAtom.share(tabToneAtom, { name: "TabTone" });
/** The mark with one colour written over it. A style element last in the mark outranks
 *  the file's own rules, the dark-scheme block included, since a media query carries no
 *  specificity of its own, so this knows nothing about the icon beyond that class. */
export const toneMark = (mark: string, colour: string) =>
  "data:image/svg+xml," +
  encodeURIComponent(
    mark.replace(/<\/svg>\s*$/, `<style>.lf-tone { fill: ${colour} }</style></svg>`),
  );

// Announcements report the explanation when the page kind changes or current work
// begins waiting for user input or approval, not on every observed work step or poll:
// what has been said (`Said`) is the baseline each status is held to, set by the first
// status that isn't loading. Interface readiness precedes the first saved reading; it
// gives a usable status, but only a state or failed read establishes the baseline. The
// tone turning to working after the first reading is a moment the panel's leaf answers
// (transport/notifications.js, `gesture`). A read that failed says nothing of the agent,
// so the tone it shows is passed over: work the page reconnects to isn't picked up.
type Said = Readonly<{
  kind: string;
  actionableWork: string | null;
  tone: string | undefined;
}> | null;
type StatusNews = Readonly<{
  blocked: string | null;
  announce: StatusEntry["model"]["explanation"] | null;
  pickedUp: boolean;
}>;
function news(said: Said, current: StatusEntry | null): readonly [Said, StatusNews] {
  const blocked =
    current && ["refused", "broken"].includes(current.status.kind)
      ? current.status.summary
      : null;
  const quiet = { blocked, announce: null, pickedUp: false };
  if (!current || current.status.kind === "loading") return [said, quiet];
  const { status, model } = current;
  const { kind } = status;
  const actionableWork = "actionableWork" in status ? status.actionableWork : null;
  const { tone } = model;
  const changed =
    said !== null &&
    (said.kind !== kind ||
      (actionableWork !== null && actionableWork !== said.actionableWork));
  const pickedUp = said?.tone !== undefined && tone === "working" && said.tone !== tone;
  return [
    { kind, actionableWork, tone: tone === "blocked" ? said?.tone : tone },
    { blocked, announce: changed ? model.explanation : null, pickedUp },
  ];
}

/** What the status says to a user who isn't looking at it, for as long as the document
 *  root stands: a change of kind in its own words, the leaf's pickup, and a refused key
 *  or a reading the page could not apply as an error the user sees wherever they are
 *  (transport/errors.js), held while the status says it, since it asks the user to
 *  act. An unreachable server is no such error: the page reconnects on its own, so the
 *  status reports it in its own face, and a change the user sends meanwhile holds its
 *  own error (host/delivery.js). */
export const StatusNews = Subscription.make("leaf/StatusNews", [], () =>
  Effect.gen(function* () {
    const errors = yield* Errors;
    const notifications = yield* Notifications;
    const holdBlocked = yield* Effect.acquireRelease(
      Effect.sync(() => errors.holdingError({ announce: false })),
      (hold) => Effect.sync(() => hold(null)),
    );
    yield* Stream.runForEach(
      Atom.toStream(statusEntryAtom).pipe(
        Stream.mapAccum(
          (): Said => null,
          (said, current) => {
            const [next, told] = news(said, current);
            return [next, [told]] as const;
          },
        ),
      ),
      ({ blocked, announce, pickedUp }) =>
        Effect.sync(() => {
          holdBlocked(blocked);
          if (announce) notifications.announce(announce);
          if (pickedUp) notifications.gesture("pickup");
        }),
    );
  }).pipe(Effect.scoped, Stream.fromEffect, Stream.drain),
);

// The tab's title: the page's authored title, with what waits on the user counted in
// front of it while it is above zero ("(2) Finish the ship review"), which the document
// root draws (document-root.js). The user chose this: someone waiting on the agent has
// the terminal in front of them and the page in a tab, and the favicon says the agent's
// state but not whether anything waits on them. The count is On Me's own
// (`onUserCountAtom`, state/queue-api.js), so the tab and the panel's badge show one
// number.
export const tabTitleAtom = Atom.make((get) => {
  const count = get(onUserCountAtom);
  const title = get(authoredTitleAtom);
  return count > 0 ? `(${count}) ${title}`.trim() : title;
});

/** Start the page status. */
export function mountPageStatus() {
  document.addEventListener(
    UPGRADE,
    () => {
      upgraded.set(true);
    },
    { once: true },
  );
}
