/* Compiled from widget-services.ts by build/typescript.mjs; edit that file. */ /* What a widget written as an Effect UI component asks of or reads from Leaf, as
   Command services (`Command.Service`) and read-only shared Atoms (`UiAtom.Shared`).
   A component issues a Command service with `$.run(X.make(args))`, and reads a shared
   Atom through `reads` (or a derived `Atom` / `UiAtom.family`). The element
   `defineWidget` defines provides the live implementations (`host/leaf-services.js`,
   `base/effect-runtime.js`) so calls and reads reach the Leaf that hosts that element.
   A test or a story provides fakes instead (`X.toLayer(fn)`, `.shared(X, value)`), with
   no page.

   This module and the services it re-exports load in any document (portable-api.js),
   so a portable widget draws on a page without Leaf: `host/leaf-services.js` says what
   they may import and what each does there.

   Each service makes one of the widget protocol's calls (module-widgets.md) or
   does what a function of Leaf's does, as its entry says:

   - `RecordAction` is `lf-action`. Its success is the delivery Leaf gives the event:
     `admitted` once the server admits it, `refused` where the server refuses it and
     Leaf sets the server's state again, and `unrecorded` where nothing recorded it,
     because the verb is unavailable or the page runs without Leaf. Leaf has set the
     new `state` before the Command runs to its end, so a component that draws from
     `state` maps the delivery to nothing.
   - `SendDraft` records `verb` and `detail` as `RecordAction` does, for the words
     the draft named `draft` holds (records/draft-delivery.js, `draft`). The action goes under
     the attempt of the draft's current words, so a resend after a reload is the same
     gesture, and the draft reads empty while the action travels. It succeeds with
     `admitted` once the server admits the action, which settles those words; with
     `refused` where the draft holds words to send again afterwards, as the words a
     refusal gave back or newer ones; and with `unrecorded` where the draft holds
     none, as once another tab sent or discarded them, or off Leaf.
   - `TakeBack` is `lf-undo`: it takes back the action in force for `verb`, or for
     one of its units, and succeeds with the delivery as `RecordAction` does.
   - `Navigate` takes the user to `to`, which is one of:
     - `{obligation: id}`: the obligation with that id, where it is answered, as a
       row of On Me does: an update or a to-do at its row, a question asked in words
       at its message, and any other where the On Me walk would arrive. An obligation
       the page no longer holds opens nothing.
     - `{nextOnMeIn: region}`: the next obligation waiting on the user inside the
       element `region`, as `m` steps through On Me.
     - `{datum, reference, success, missing, focus?}`: the datum `datum` names through
       the element's reference attribute `reference` (features/anchor-travel.js,
       `navigateToDatum`), announcing `success` or `missing`. Focus stays where the
       user is, unless `focus` takes it to the datum, as a followed link takes it to
       its destination.
   - `Announce` is `lf-announce`: words a listener should hear now.
   - `KeepInTab` keeps `value` for this tab under `name`, a name of the element's own
     (state/tab-store.js, `widgetKey`), or clears it with null. The widget's inputs read
     it back with `keptInTab(element, name)`.
   - `OpenThread` opens the thread `thread` names, by its id or its `key`, where Leaf
     opens it, as a margin mark does: inline, in the page's primary reader or in
     Threads. `part` puts the user on the thread (`"thread"`) or in its reply box
     (`"reply"`); a reader that draws no box for it leaves them on the thread. A
     thread Threads no longer lists opens nothing.
   - `StartThread` starts a thread with `text`, about `anchor` (`events.md`,
     "Anchors"), or about the whole page without one, and leaves the user on it as a
     send from Leaf's own comment box does, with the page where it stands. It
     succeeds with the delivery as `RecordAction` does, `unrecorded` where Leaf
     started nothing, as for empty `text` or off Leaf.
   - `ReplyInThread` replies `text` in the thread `thread` names, by its id or its
     `key`, as a send from its reply box does, which reopens a resolved thread.
     `attempt` is a draft's, as for `RecordAction`. It succeeds with the delivery as
     `RecordAction` does, `unrecorded` where Leaf sent nothing, as for empty `text`, a
     thread the page doesn't hold, or off Leaf.
   - `ResolveThread` resolves the thread `thread` names, or reopens it where
     `resolved` is false, as its Resolve and Reopen do. It succeeds with the delivery
     as `RecordAction` does, `unrecorded` where Leaf sent nothing, as for a thread
     that already stands as asked.
   - `ReactToMessage` puts the reaction `emoji` on the message whose `key` is
     `message` in the thread `thread` names, or takes it off where `on` is false: the
     state asked for, not a toggle, so a control drawn from a stale reading can't
     undo another change. It succeeds with the delivery as `RecordAction` does,
     `unrecorded` where Leaf sent nothing, as for a reaction that already stands as
     asked or one the message doesn't take.
   - `ShowHeld` shows what the element's `HeldReading`s hold back, since the reader
     asked to see it (held-news.js, `showHeldReadings`).

   Four services ask the page's server for an answer and send once, never retrying,
   since a request may have had its effect, as a generation its charge. Each
   succeeds with the answer, and fails in the error channel with an `Error` whose
   message says why in words a widget can show, as where the page isn't live or Leaf
   doesn't serve it:

   - `Generate` asks the host's model for a response to `input`, under
     `instructions`, matching the JSON Schema `schema` (llm-api.js).
   - `FetchFromConnection` reads `path` from the origin the host granted the page as
     `connection`, and succeeds with the upstream's `{status, headers, body}`, an
     HTTP error included (http-api.js).
   - `ReadFile` reads the file the page binds as `binding` (file-api.js, `readFile`).
   - `SaveFile` writes `text` to that file only while it is still at `revision`. A
     refusal in the server's words, which wrote nothing, is a success,
     `{refused, current}`, and a failure means the save may have reached the file
     (file-api.js, `saveFile`).

   Shared read-only Effect UI Atoms (`UiAtom.Shared`), backed by the document's
   `AtomRegistry` (base/effect-runtime.js), which widgets list in `reads` or
   compose with `Atom.make` / `UiAtom.family`:

   - `PageSearch` carries the document's live page search state
     (`{open, query, finding, active, matches}`, with one `StaticRange` per match
     in reading order, 1:1 with `active`; matches crossing a shadow boundary are
     cross-tree `StaticRange`s; state/page-search.js). */
export {
  Announce,
  FetchFromConnection,
  Generate,
  KeepInTab,
  Navigate,
  OpenThread,
  ReactToMessage,
  ReadFile,
  RecordAction,
  ReplyInThread,
  ResolveThread,
  SaveFile,
  SendDraft,
  ShowHeld,
  StartThread,
  TakeBack,

} from "./host/leaf-services.js";
export { PageSearch,                      } from "./state/page-search.js";
