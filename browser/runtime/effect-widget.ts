/* A widget written as an Effect UI component, on the protocol any custom element has
   with its host (extending-leaf.md): properties in, events out.

   `defineWidget(tag, component, options)` defines `tag` as a plain custom element that
   mounts `component` with `mountRoot` (`readings/effect-root.ts`). The authored children stay where
   the author put them, for Leaf's revisions and for `inputs` to read, and the root
   draws beside them:

   - By default it draws in a box of its own before the authored children: a
     `display: contents` `div` marked as words the source lacks (`data-lf-gen`), so
     what it draws comes first in reading and focus order, as a tab strip comes before
     its panels. The box passes on the height the widget is told to fill
     (`--lf-full-height`), so what the view draws fills it as the widget would. A
     widget that draws its authored children in their place hides them from its
     stylesheet while it draws. lf-gloss.js decorates its authored children from
     here: `inputs` hands it the author's nodes, and a Mount listens to them and tells
     `update` what the user and the browser did to them. A view that shows all the
     author's children in one place among what it draws, as a shadow root's `<slot>`
     would, places `authored(h)` there (below), as lf-options.js places its options
     between its settled row and its add cell. One that places chosen children in
     several places, as lf-playground.js places the author's fields in the regions of
     the `<form>` it draws, names each set by their places among the author's children
     in an `Outlet` (below). Either way they stay the
     author's words for every reading though the box is generated.
   - With `shadow: true` it draws in an open shadow root of its own, mounted inside an
     unmarked `display: contents` `div` appended beside `<style data-lf-gen="1">` (so
     Effect UI's mount clears only its own box and leaves the theme `<style>` sibling
     intact; shadow stylesheets should therefore use descendant combinators rather than
     `:host >` against the view root). A `<slot>` the view draws shows the authored
     children in place, and a bare slot shows them while a connection waits for its root.
     A widget that draws on both sides of those children, or around them, draws its
     controls around the slot and exposes them to the theme as shadow parts
     (`part=` / `::part`). A page's own stylesheets stay in the document, so a widget in a page's
     `page/` styles what its root draws through those parts or `options.styles` (CSS text
     compiled once per tag and adopted into each instance's shadow root before first
     paint).

   The slotted children stay in the document's tree, and what the root draws stands in
   another, so nothing the browser keeps within one tree crosses between them: a
   selection stops at the slot (Firefox selects only the slotted node, and Leaf can
   quote another range than the one painted), a `<form>` the root draws owns no
   slotted field, and an id the root names, as `for` or `aria-labelledby` does, finds no
   authored node. So a widget whose drawing and the author's nodes must share one tree,
   as a selection across both does, or a tab whose `aria-controls` names an authored
   panel, draws in the light box. Where its drawing also wraps or interleaves those
   nodes, as a `<form>` around the author's fields does, it places them in an `Outlet`,
   as lf-code.ts places its authored notes between the lines it draws.

   Props. The component's Model holds only what the user is doing in the widget, such
   as a drag under way or the panel they opened, and belongs to the root. A move keeps
   the root, but an element still out of the document a microtask after it left
   closes its root, and its next connection mounts a fresh one from `init` (Lifecycle,
   below), as a reload does, and as a thread view's close and reopen do for the widgets
   in an agent's message. So a widget keeps how the user set it to look, such as an
   open panel, a step or a filter's words, in the tab, and the next root starts from
   it (extending-leaf.md, "Where a widget keeps its state"): it marks the member that gives
   the choice `kept` (Members, below), and its `init` starts the Model from the `kept`
   prop, as lf-code.ts does with its wrap. What Leaf knows arrives as props:

   - `state`, the reading Leaf sets on a widget whose tag declares `verbs`, as the
     `state` property every widget gets (`widgetProps`). A new reading reaches the
     component even when its fields have the same values as the previous reading.
     Leaf owns the element's `state` property, so `inputs`, `properties` and `members`
     name none.
   - `kept`, what the tab held for the widget's kept members as the root started, by
     member (`widgetProps`), and nothing for a member the tab held nothing for. The
     root holds it for its whole life, so what Leaf keeps meanwhile draws nothing.
   - What `options.inputs(element, { get, reread, signal })` returns. It is read
     through one atom, so a reader it calls with `get`, such as `readObligations`,
     gives the component new props when what it read moves. It reads the element's
     attributes too: `init`, `update` and `view` know the element only through what it
     returns (extending-leaf.md). `reread()` asks for it to be read again, for a change
     no atom carries in what it reads, such as an authored node's attribute.
     `extending-leaf.md`, "Connection and Effect lifetimes", describes when to use the signal. To
     hold a reading while its growth would be seen, use `HoldReading` (below).
     It returns data and no DOM node but the element itself: props compare by
     `Equal.equals`, which would walk any other node through what its properties
     reach, and the element, which `defineWidget` marks to compare by reference,
     compares as itself.
   - `options.properties`, names of properties the page's own code sets on the
     element, which keeps what is set. Each is a prop of that name. An assigned
     object is the same prop value only as itself.

   Members. `options.members` names the properties of the element that give a value
   of the widget's to what stands around it, each `{ set?, kept? }` under its name. A
   member is the one way a widget names such a value: an output another widget binds
   (extending-leaf.md, "Coordination and server commands"), a value a page's script reads or sets, and
   what the tab keeps. The component reports their values, as one record by name, to
   `Members`, an owner `defineWidget` puts over it in a root of its own (below):

     reads: {
       members: {
         owner: Members,
         optional: true,
         report: (model, props) => ({ text: model.held ?? props.saved }),
       },
     },

   `optional` lets the component stand with no owner, as in a Story test. The record
   holds a value for each name `options.members` lists, and the element reads no
   other; `defineWidget` throws for a widget with members whose component reads no
   `Members`. A component with a writable member lists `MemberSets()` in its
   `subscriptions`, the way a set reaches it.

   - Reading one gives what the latest report gave. A value equal to the one before
     is that one's object (`share`), so a reader told of a `change` reads nothing into
     a member that didn't move. Out of the document a member gives what the closed
     root last gave.
   - Effect UI runs the report in the flush that draws a change to the Model or the
     props, a microtask after the change, so code that reads a member in the task
     that changed it, as a script reading back its own set does, reads the value from
     before the change. An event the component emits reaches the element after that
     flush, a microtask after the update that emitted it, so a listener reads each
     member as the event says, as Leaf does for a verb that records a property
     (extending-leaf.md, "Verbs, `state`, obligations, and bound data"). Where one task makes several changes,
     each of their events reads the last.
   - Setting one sends the component the message its `set` returns, through its
     `MemberSets`. A `set` throws a value the widget won't take, which the script
     hears at its assignment; a message the Model ignores would tell it nothing. A
     member with no `set` is read-only: assigning it throws in strict code, as
     assigning any getter does. A set made while no root stands, or before its
     `MemberSets` starts, waits for them, and the component takes the waiting sets in
     the order they were made. A property or member the page set before the tag was
     defined counts, so either module may load first.
   - A member with neither `set` nor `kept` is an output. The element says `change` on
     itself, an event that doesn't bubble, once a report has given one of them another
     value, and a microtask after its root first stands where one gives a value.
     `change` says that the value moved, which may be before the draw that shows it
     commits. A member a script sets says nothing as it moves: the script that set it
     knows, and what the user did to it the component says with an event of its own.
     Nor does a kept member, whose reader is the tab. So lf-motion.ts's `currentTime`,
     which moves at every frame of a playback, tells no reader of each frame, and
     lf-diff.ts's kept filter tells none of each keystroke. Where a reader should hear
     of an output less often than the Model moves, the report gives the coarser value.
   - A `kept` member is what the tab keeps for the element's next root: its value, as
     JSON, whenever a report gives another one. A report that gives `undefined` keeps
     what the tab holds, as lf-motion.ts's clock does while it plays, which is kept as
     it comes to rest. A record is kept an entry to a key, so a member that gives a
     record of many entries, as lf-file-editor.ts gives a draft for each file, writes
     only the entries that changed (state/tab-store.js). What a root starts with, the
     report of its first draw, is not written: it is the widget's default or what the
     tab already holds, and keeping a default would hide a later version's from this
     tab. A set a script made before the root stood reaches it after that first draw,
     so it is kept. A kept value that reads a prop is kept as the prop moves it, as
     lf-activity.ts's presentation follows the history, so a member that should keep
     only what the user chose reads the Model alone, and gives `undefined` until they
     choose, as lf-code.ts's `wrap` does. An element with no id keeps nothing.
   - A change made in the task that removes the element is kept, before the removal
     or after it. Its report reaches the element in the flush that change queued, so
     an element with members closes its root two microtasks after it leaves the
     document, past that flush, where one with none closes it after one (Lifecycle,
     below). This relies on Effect UI queuing its flush with `queueMicrotask` as the
     change is made and reporting inside it; the runtime test of a change made as the
     widget leaves fails where it doesn't.

   The decisions behind this form, for a later change to weigh again:

   - The component reports its members, the way Effect UI has a component tell an
     owner above it a value. Reading each member's `get` off the Model after every
     update that Effect UI's development message log records rests on a hook a
     production build may drop. Effect UI's host `update` would have Leaf run a second
     update after every message, and would split every widget with members into a
     logic and a view; Atoms the widget writes would ask a write at every update that
     changes one. The report costs each widget a second list of its members' names,
     where `options.members` gives their options, and `MemberSets` where Leaf sets
     one, since a message Leaf sends the root reaches only `Members`' root and not the
     component under it.
   - `change` follows `set` and `kept`, with no key of its own. Each reader of an
     output in the tree, Leaf's binding (host/data.js) and a page's own listener,
     reads a value it never sets and the tab doesn't keep, and a key saying so would
     be one more thing each author gets right or wrong. A value that is both kept and
     an output is two members the report gives the same value.
   - A record is kept an entry to a key, where keeping it whole would move every
     file's draft at each keystroke in one (root AGENTS.md, "Responsiveness"). The
     member's author writes nothing for it.

   `options.statics` are the class's static members Leaf reads off a widget's class,
   such as `lfPatch` (extending-leaf.md, "Connection and Effect lifetimes") and `answered`
   (extending-leaf.md).

   Calls to Leaf. What the component asks of Leaf, such as recording a gesture, it
   issues as a Command of Leaf's services (Services, below), which the mount provides
   for this element. A Command starts in the task that issued it, so a
   gesture's Command lands before the browser's next frame. The component's
   events are for the page around it: each is a bubbling, composed `CustomEvent` named
   by its lowercased tag, with the event as `detail`, as `BrowserHost.defineElement`
   dispatches one.

   Services. This module also exports what a widget asks of or reads from Leaf, as
   Command services (`Command.Service`) and read-only shared Atoms (`UiAtom.Shared`).
   A component issues a Command service with `$.run(X.make(args))`, and reads a shared
   Atom through `reads` (or a derived `Atom` / `UiAtom.family`). The element
   `defineWidget` defines provides the live implementations (`host/leaf-services.js`,
   `base/effect-runtime.js`) so calls and reads reach the Leaf that hosts that element.
   A test or a story provides fakes instead (`X.toLayer(fn)`, `.shared(X, value)`), with
   no page.

   The services load in any document (portable-api.js), as this module does, so a
   portable widget draws on a page without Leaf: `host/leaf-services.js` says what
   they may import and what each does there.

   Each service makes one of the widget protocol's calls (extending-leaf.md) or
   does what a function of Leaf's does, as its entry says:

   - `RecordAction` is `lf-action`. Its success is the delivery Leaf gives the event:
     `admitted` once the server admits it, `refused` where the server refuses it and
     Leaf sets the server's state again, and `unrecorded` where nothing recorded it,
     because the verb is unavailable or the page runs without Leaf. Leaf has set the
     new `state` before the Command runs to its end, so a component that draws from
     `state` maps the delivery to nothing. Pass either `attempt` (for an explicit
     idempotent attempt id) or `draft` (the draft key in `records/draft-delivery.js`,
     never both): with `draft`, the action travels under the draft's own attempt so a
     resend after a reload is the same gesture, the draft reads empty while the action
     travels, `refused` means the draft still holds words to retry, and `unrecorded`
     means the draft holds none (such as after another tab sent or discarded them, or
     off Leaf).
   - `TakeBack` is `lf-undo`: it takes back the action in force for `verb`, or for
     one of its units, and succeeds with the delivery as `RecordAction` does.
   - `Navigate` takes the user to `to`, which is one of:
     - `{obligation: id}`: the obligation with that id, where it is answered, as a
       row of On Me does: an update or a to-do at its row, a question asked in words
       at its message, and any other where the On Me walk would arrive. An obligation
       the page no longer holds opens nothing.
     - `{nextOnMeIn: region}`: the next obligation waiting on the user inside the
       element the address `region` names, read from the widget's element as
       `elementById` reads it, as `m` steps through On Me.
     - `{datum, reference, success, missing, focus?}`: the datum `datum` names through
       the element's reference attribute `reference` (features/anchor-travel.js,
       `navigateToDatum`), announcing `success` or `missing`. Focus stays where the
       user is, unless `focus` takes it to the datum, as a followed link takes it to
       its destination.
   - `Announce` is `lf-announce`: words a listener should hear now.
   - `ShowHeld` shows what the element's `HoldReading` mounts hold back, since the
     reader asked to see it (held-news.js, `showHeldReadings`).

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
     cross-tree `StaticRange`s; state/page-search.js).
   - `Clock` carries the document's calibrated clock in epoch milliseconds
     (state/presence.js). Off Leaf it samples local time on first read with no
     background timer. Derive displayed labels or predicates through `UiAtom.family`
     or `Atom.make` so a widget redraws only when its displayed reading changes.

   Held readings. `HoldReading(args, { current, shown?, regions?, moves? })` defines
   a Mount factory that holds a region's reading while growth would move what the
   reader sees (records/thread/held-news.js) and emits `{ shown, pending }` as args,
   viewport visibility, or `ShowHeld` change. Off Leaf it emits
   `{ shown: current(args), pending: false }`.

   Types. `defineWidget` takes the component's own types, so the type check holds a
   widget to the props and calls above. `inputs` returns every prop except `state`,
   and `kept`, as the `props` Schema types them, and may leave out only optional ones,
   such as the `properties`. A prop named in `properties` that the Schema requires
   still comes from `inputs`. A widget may have no `inputs` where every prop is
   optional. A member's `set` returns a message. A member named as a property every element has, such as `id`, or as one
   `declare` sets, would hide it from every reader of the element, Leaf's included, so
   `defineWidget` throws for one. Each Command and
   Mount whose requirement the component's type carries asks only for Leaf's services
   or `Html.Host`. The check misses a prop `inputs` returns that the component lacks,
   and it trusts the component's own type for `state`.

   A part of the component typed `any` drops its requirement from the component's
   type. So `view` infers its `h` from the component, and a separate view function
   takes its `h` as `Html.H<Msg>`. An update over an empty Model that returns
   `$.model` in one branch and a step in another drops the step's requirement too: a
   step is a `{}`, so the union keeps only the Model. Such an update returns `$` where
   nothing changes.

   Effects on its own nodes. The component focuses, scrolls, measures or selects a
   node its view drew with Effect UI's `HtmlCommand`, on an `Html.ref` the view
   attached, which runs once the draw its update caused has committed. The element
   mounts the component as every Effect UI view in Leaf is mounted
   (readings/effect-root.ts), with Leaf's `Html.Host`, so `HtmlCommand.focus` puts the
   user there as `focusDestination(node, "move")` does, which never scrolls the page,
   lends a stop to a node that takes none and tells every reader of where the user is,
   and `HtmlCommand.scrollIntoView` brings the node into view as Leaf's
   `scrollIntoView` does, within this document. Effect UI's own host does the rest.

   Declarations. A widget's keys, a scope, and its margin entries, a contribution whose
   entries Leaf draws beside its element (extending-leaf.md, "Threads, visual parts, and margin contributions"), are what its view states with `Contribute` (below), from its Model,
   and its outputs are members (Members, above). It sets each other member Leaf reads off its
   element with `declare(node, declarations)` from a Mount, where `node` is one its view
   drew. `DECLARED` lists those members, and `declare` refuses any other key. Each stands
   on the element until the returned cleanup runs or the root closes, and a cleanup
   withdraws only keys that call still owns, so an older Mount closing after a replacement
   leaves the replacement intact. A Mount on a node the view drew for another widget, such
   as a child widget's element, declares for this widget. Each call says `lf-layout`, so
   Leaf reads them again, except `lfPreview`, which Leaf reads at each aim: `lf-layout`
   would wake every geometry reader on the page for nothing, and `lf-preview` would show a
   preview under a pointer that hasn't moved, so a widget whose standing preview changes
   says `lf-preview` itself. A widget gives the Mount, as its args, what its declarations
   read, and declares on each change of them (the Mount's `changes`), the one hook Effect
   UI gives on a draw the component's own Model starts. After the draws the adapter starts,
   from sets of `state`, an input or a member (Drawing, below), an element that declares
   parts also says `lf-layout`. No draw is said to the keyboard: a row reads what the
   view drew through `get`, as a row's selector follows the control it names through
   every draw (`drawnControls`).
   A member Leaf reads off a node the view draws, such as a row's `lfPreview`, the view
   sets on that node with `.prop`.

   Thread seats. The view draws each outlet a widget seats threads in as an empty element
   with `ThreadSeat` (`runtime/threads.js`): Effect UI empties a node whose drawn children
   all go, which would take Leaf's cards and the user's comment box with them. Unmounting
   the seat or closing the root rescues any seated composer or reply editors synchronously
   before the outlet node leaves the document.

   Drawing follows the protocol's "Drawing" rule. The root mounts once the element has
   connected and the host has made its sets for this connection, so its first props hold
   them all: as `connectedCallback` returns where no host cancels `lf-connect` or the
   host made its sets inside it, and otherwise at the end of the host's pass that sets
   `state`, a microtask later, which the pass waits on through the `pending-task` the
   element dispatches for the mount. A property set earlier, as a sibling connecting
   first may set one, waits for that mount. A later set of `state` or a property, or a
   new reading of the inputs, that gives the props a field with a new value
   (`Object.is`) starts a draw, which it announces with a `pending-task` as it is made,
   so the host's pass that made the set waits for the draw. The root is given its props
   once the publication that made the set has made all it makes (base/batched.js), so it
   is given what one publication moves in one set of props, and the `pending-task`
   settles once that set has drawn. A set made outside a publication, as a page script's
   is, gives them at once. No draw starts on a failed root. Effect UI draws the set in
   its flush, a microtask later and before the next frame, where the props differ, field
   by field by `Equal.equals`, from those the root holds; where it finds the new field
   equal, as a fresh but equal array an inputs reading returns, it draws nothing, and
   the adapter's work after that draw runs for nothing. A member's message starts a draw
   of its own. Effect UI draws every set made before its flush in that one flush, and a
   later one in the next, so the adapter's work for its draws runs once, after the
   latest of them has committed: it puts the user back where they stood at the latest of
   those draws that found them in the widget (Focus, typed words and moves, below), and
   says the draws (Declarations, above). A set or an input a Mount of the first draw
   moves, as a declaration that registers the widget's thread surface moves the opener
   its inputs read, reaches the root once it stands.

   Focus, typed words and moves. A draw patches the nodes it keeps, so focus, a field's
   words and its caret stay where they are, and a keyed node moved among its parent's
   children moves with `moveBefore`, which keeps them too (the selection in a
   contenteditable collapses, in every engine). A keyed node is matched only among its
   parent's children, so a node a draw moves to another parent is a new node there,
   with no focus or words, and a removed node takes focus with it. So:

   - Around the draws it starts (Drawing, above), the adapter holds the user's place
     by the key of the drawn datum they are in (`data-lf-datum`, extending-leaf.md,
     "Verbs, `state`, obligations, and bound data"), which the widget declares: where they last stood, if that
     stands again, as where a nested widget's hold put them back; else on their own
     node where it survived the draw; else on the datum now carrying that key among
     the widget's own, else on the nearest one still drawn. It lands on the datum
     itself, a stop lent where it is no control, never on a control in it chosen by its
     look nor on the first one a boxless datum draws; where a datum takes no focus, it
     tries the next node its key marks, then the next key's (`holdFocus`,
     `alike: false`). The last
     place it tries is the widget's own element, with a stop lent, as where a removal
     empties its list or the user's node stood in none of the widget's datums. It puts
     the user back only while their focus is lost, so a nested widget's hold and this
     one need no order between them.
   - A row the widget moves to another parent, and whose user should stay on their
     control with their words and caret, it binds with `Component.childMany` and places through `h.children`. Its nodes
     move with it, and the hold puts the user back on theirs.
   - A draw the component's own message starts has no hold (Effect UI's limits,
     below), so where it removes or moves the user's row, the update that does it
     says where the user goes, with `HtmlCommand.focus` on a ref to the control they
     go to (`.ref(Row.at(key))`). Without it they land on the body.
   - On a retained move, the adapter restores the selection of a focused Leaf
     editor inside the widget. The browser keeps focus and collapses the native
     selection, so the editor writes back the caret it holds.
   - A native disclosure's `open` is the browser's until a gesture makes the fold part
     of the page's state (root AGENTS.md). The view writes `open` as an attribute that
     doesn't change, which Effect UI writes only as the element arrives. A Mount hears
     each fold with `toggle` and makes the widget's own folds through the node
     (lf-call-diff.js, lf-toc.js). Leaf keeps the fold for the tab where the view
     gives the disclosure `data-lf-open-key` (extending-leaf.md, "Where a widget keeps its state").

   Failure. A root that fails, or inputs that throw, report the failure as the
   element's `error` and show Leaf's failure box beside the authored children, which
   stay visible: a shadow root that failed shows them through a bare slot. A later
   successful reading of the inputs removes the box, and mounts the root where no
   reading had succeeded yet; a failed root stands failed until
   the element connects again. A failure the widget's own drawing reports, as a Mount
   does with `failSoft`, stands until the adapter starts the next draw, from a set of
   `state`, a property, an input or a member, which is the widget's next attempt: the
   box goes as that draw starts, and comes back if it fails too.

   Lifecycle. The element dispatches `lf-connect` each time it connects with no root, so
   Leaf dresses its shadow root and makes its sets first; where Leaf cancels the event,
   the element mounts once Leaf has set `state` for this connection. A connection that
   finds a root standing, or still drawing its first view, keeps that root and
   dispatches nothing. A descendant's `lf-connect` reads `inputs` again, since a
   revision may have replaced the members they read. Moving the element keeps its root
   (`connectedMoveCallback`), and leaving the document closes it a microtask later, as
   `defineElement`'s elements do, or two for an element with members (Members, above).

   Effect UI's limits that shape this module:

   - Each element mounts its own root on the document's shared `BrowserHost.layer`
     (`readings/effect-root.ts`). `defineElement` clears the element's children and knows
     nothing of `lf-connect`, `inputs` or `members`, so Leaf defines its widgets here
     instead.
   - A root gives its owner no hook on a flush: `Renderer.Root`'s `send` and
     `setProps` return nothing, the per-flush `commit` is the host's own, and Effect
     UI's hooks on a commit, `Renderer.Refs` and an `HtmlCommand` on a ref, reach only
     the component's own Commands and Mounts. So the adapter tells which of its sets
     draw from what Effect UI compares and waits for them with the keeper that holds
     the user's place across them (`keepAcross`, Drawing, above). It holds the user's
     place and says the widget's layout only around the draws it starts, and a
     draw from the component's own messages is said by the widget's Mount
     (Declarations), and holds the user's place by no key. So the component says where
     the user goes (Focus, typed words and moves, above). The report that reaches the
     adapter at every flush of a widget with members (Members, above) could start both
     for every draw, and doesn't: the hold reads every keyed row the widget draws while the user is in
     one, and saying `lf-layout` wakes the readers that measure the widget, so each
     would run at every keystroke in a widget that hears typing.
     A report says nothing of when its flush commits, so work that reads what a draw
     left would also still wait as the keeper does.
     A bound row that asks to move issues `HtmlCommand.focus` on its own control,
     since a ref reaches only the instance that issues the Command.
   - `HtmlCommand` reaches its node through a ref, so it can't name the widget's
     element or a node a Mount built; a Mount puts the user on those with
     `focusDestination`. Its focus takes only `preventScroll`, so every focus it makes
     is a `move`, a return included. Its reveal takes only `block`, `inline` and
     `behavior`, so a reveal kept within one box (`within`) or taking in more than the
     node (`including`), as a tab strip's is, goes through `scrollIntoView` from the
     widget's own Command, which finds the node through `Renderer.Refs` once its
     update's draw has committed (lf-tabs.js).
   - A bound child moved to another parent keeps its nodes and the words in them,
     but focus in it drops to the body: the kernel takes the nodes out of the old
     parent before it puts them in the new one, and `insert` uses `moveBefore` only
     within one parent. The adapter's hold puts the user back for a draw it starts;
     for the component's own move, only the row's own `HtmlCommand.focus` does.
   - A datum that is a host whose shadow root delegates focus hands the hold's focus to
     its first control, open root or closed, as on main: the hold can't see past it.
   - Where no datum takes focus, as where every row is boxless (`display: contents`),
     the hold leaves the user on the widget's own element.
   - Where a widget's own draw hides the user's node and a nested widget's later draw
     in the same pass draws it anew, the outer hold runs first and leaves the user on
     the outer widget or its row, one Tab from their control. Landing them on it would
     take holds that restore after every draw of the pass, innermost first.
   - A render that changes a node's attributes removes the ones it drops before it
     sets the new ones (`patchAttrs`), so an `<a>` that trades `href` for `tabindex`
     loses focusability for an instant and Chromium blurs it. A widget keeps such a
     node focusable across both states (lf-activity.js, a row's target). */
import {
  Atom,
  type AtomRegistry,
  Cause,
  Command as UiCommand,
  Component,
  Effect,
  Equal,
  Exit,
  Html,
  Mount,
  Option,
  Queue,
  Schema,
  Scope,
  Stream,
  Subscription,
  UiSchema,
} from "/vendor/effect-ui.js";
import { placeFocusedEditorSelection } from "./annotations/editor-view.js";
import { AUTHORED } from "./base/ui-marks.js";
import { move } from "./dom/dom-move.js";
import { adoptNodes, keepAcross, mountRoot } from "./readings/effect-root.js";
import { afterCommit, listenEvents, strictRef } from "./lib/effect-helpers.js";
import { failSoft, placesFailure, reportFailure } from "./lib/failure.js";
import { keeps } from "./lib/keeps.js";
import { PendingTaskEvent } from "./lib/pending-task.js";
import { COMMANDS, CONNECT, layoutChanged } from "./lib/widget-events.js";
import { leafServices, type LeafServices } from "./host/leaf-services.js";
import { mounted } from "./host/mounted.js";
import { owe } from "./base/batched.js";
import {
  claimViewExit,
  ensurePrepaintReveal,
  finishViewExit,
  subscribeViewReveal,
} from "./base/view-reveals.js";
import { sameFields, share } from "./base/snapshot.js";
import { keepMember, keptMembers } from "./state/tab-store.js";
import { documentRuntime } from "./base/effect-runtime.js";
import { createStateAtom, type AtomRead } from "./base/state-atom.js";
import { authoredHolder, drawsInto, holdsAuthored } from "./base/widget-roots.js";
import type { Renderer } from "effect/ui";
import type { WidgetState } from "../types/domain.js";
import type { ScopeOptions } from "./base/command-declaration.js";
import type { Command } from "./dom/keyboard/bindings.js";
import type { EntryInput, ReadingOptions } from "./features/contribution-controls.js";

export {
  Announce,
  FetchFromConnection,
  Generate,
  Navigate,
  ReadFile,
  RecordAction,
  SaveFile,
  ShowHeld,
  TakeBack,
  type LeafServices,
} from "./host/leaf-services.js";
export { PageSearch, type PageSearchState } from "./state/page-search.js";
export { Clock } from "./state/presence.js";

export type { WidgetState };

const isWidgetState = (value: unknown): value is WidgetState =>
  value !== null && typeof value === "object";

// What the tab held for a widget's kept members as its root started, by member.
type Kept = Readonly<Record<string, unknown>>;

const isKept = (value: unknown): value is Kept =>
  value !== null && typeof value === "object";

/** The props every widget component gets: Leaf's reading of it, undefined until Leaf
 *  sets one and off a Leaf page, and what the tab kept for its kept members (Members,
 *  above), undefined where it declares none. A component's own `props` Schema extends
 *  it. */
export const widgetProps = {
  state: Schema.optional(strictRef<WidgetState>(isWidgetState)),
  kept: Schema.optional(strictRef<Kept>(isKept)),
};

// What a component's Commands, Mounts, and shared `UiAtom`s may ask for: Leaf's
// services, the `Html.Host`, and the document's `AtomRegistry` (readings/effect-root.ts).
type Provided = LeafServices | Html.Host | AtomRegistry.AtomRegistry;

// What `inputs` returns: every prop except `state` and `kept`, which Leaf sets, for
// each member of a union of props.
type Inputs<Props> = Props extends unknown
  ? Omit<Props, "state" | "kept"> & { state?: never; kept?: never }
  : never;

// The options of a widget whose component takes `Props` and hears `Msg`.
// `inputs` may leave out optional props, such as the `properties`, which the page's
// code may set. No member is named `state`, whose setter Leaf's sets reach.
type WidgetOptions<Props, Msg> = {
  shadow?: boolean;
  styles?: string;
  statics?: Record<string, unknown>;
  inputs: (
    element: HTMLElement,
    reading: { get: AtomRead; reread: () => void; signal: AbortSignal },
  ) => NoInfer<Inputs<Props>>;
  properties?: readonly Exclude<keyof Props & string, "state" | "kept">[];
  members?: Record<string, { set?: (value: unknown) => Msg; kept?: boolean }> & {
    state?: never;
  };
};

// A widget leaves its options out, or `inputs` out of them, only where every prop is
// optional, since nothing else gives a required one.
type Options<Props, Msg> = {} extends Props
  ? [options?: Partial<WidgetOptions<Props, Msg>>]
  : [options: WidgetOptions<Props, Msg>];

// Every member Leaf reads off a widget's element (runtime-globals.d.ts).
const DECLARED = [
  "lfParts",
  "lfPreview",
  "lfCopy",
  "lfBar",
  "lfWord",
  "lfSays",
  "lfRevealDatum",
  "lfElementsFor",
  "lfDataDatum",
  "lfDatumLabel",
] as const;

/** What a widget states on its element for Leaf to read. */
export type Declarations = Partial<Pick<HTMLElement, (typeof DECLARED)[number]>>;

let mounts = 0;

// Each standing root's container, a light or shadow box, to its element, which
// `declare` finds from a node the root drew.
const elementOf = new WeakMap<Node, HTMLElement>();
// Each live widget element's latest pending draw promise (`keepAcross.committed`), so
// `HoldReading` waits for an owner's commit before settling a `ShowHeld` wake.
const committedOf = new WeakMap<Element, () => Promise<void>>();
// Each declared member on an element to the token of the call that last installed it,
// so a Mount's cleanup withdraws only what it still owns and root close clears the rest.
const declaredOn = new WeakMap<HTMLElement, Map<PropertyKey, symbol>>();

// The widget whose root drew the nodes at `at` and below.
const drawerOf = (at: Node | null) => {
  while (at && !elementOf.has(at)) at = at.parentNode;
  return at ? elementOf.get(at) : undefined;
};

/** A row of the keys a view draws with `Contribute`: a command row as the keyboard
 *  reads one (dom/keyboard/bindings.js), whose press the view names as data, since it
 *  holds no node to close over. `message` is a message of the component's own, which
 *  a press sends to the instance whose view drew the row, as a click's message
 *  reaches it; `control` and `bindingBadge` may each be a selector, read as the first
 *  element at or under the node `Contribute` stands on (`drawnControls`); and `when` may be
 *  the boolean the Model gives, or a predicate that reads what it depends on through
 *  `get`. A row names one of `message`, `run` and `runKey` at most. */
export type DrawnRow<Msg> = Omit<
  Command,
  "control" | "bindingBadge" | "when" | "run" | "runKey"
> & {
  control?: Command["control"] | string;
  bindingBadge?: Command["bindingBadge"] | string;
  when?: boolean | ((get: AtomRead) => boolean);
} & (
    | { message: Msg; run?: never; runKey?: never }
    | { message?: never; run: () => unknown; runKey?: never }
    | { message?: never; run?: never; runKey: (binding: string) => unknown }
    | { message?: never; run?: never; runKey?: never }
  );
export type DrawnKeys<Msg> = ScopeOptions & {
  title: string | null;
  rows: readonly DrawnRow<Msg>[];
};

// The controls and badges a `Contribute`'s rows name by selector: for each, the first
// element at or under `node` that it matches, read through `get`. Any draw may replace
// one, whatever starts the draw, the component's own messages included, so the browser's
// report of the changes beneath `node` (a MutationObserver) checks each selector again,
// and `drawn` moves when one names another node: a reading of the rows follows the
// controls they name and reads again only then. Leaf reads every row's control on each
// reading of the scope, so a query per read would cost a scope of n rows n searches of
// its n controls. The element found answers again while it still stands under `node` and
// still matches; one that left or changed is searched for afresh.
const drawnControls = (node: Element) => {
  const named = new Map<string, Element | null>();
  const drawn = createStateAtom(0);
  const find = (selector: string) => {
    const found = named.get(selector);
    if (found?.isConnected && found.matches(selector) && node.contains(found))
      return found;
    return node.matches(selector) ? node : node.querySelector(selector);
  };
  const changed = new MutationObserver(() => {
    let moved = false;
    for (const [selector, was] of named) {
      const now = find(selector);
      if (now === was) continue;
      named.set(selector, now);
      moved = true;
    }
    if (moved) drawn.set(drawn.peek() + 1);
  });
  changed.observe(node, { childList: true, subtree: true, attributes: true });
  return {
    at: (selector: string) => (get: AtomRead) => {
      get(drawn.atom);
      const found = find(selector);
      named.set(selector, found);
      return found;
    },
    stop: () => changed.disconnect(),
  };
};

// The rows Leaf reads, each bound to the node `Contribute` stands on, through `controls`,
// and to the instance that sends its messages.
const bound = (
  keys: DrawnKeys<unknown>,
  node: Element,
  controls: () => ReturnType<typeof drawnControls>,
  send: (message: unknown) => void,
) => ({
  ...keys,
  rows: keys.rows.map((written) => {
    const { message, control, bindingBadge, when, ...row } = written;
    if ([message !== undefined, row.run, row.runKey].filter(Boolean).length > 1)
      throw new TypeError(
        `leaf: ${row.id} names more than one of message, run and runKey`,
      );
    // A malformed selector is refused here, with the scope, not at a press.
    for (const selector of [control, bindingBadge])
      if (typeof selector === "string") node.matches(selector);
    return {
      ...row,
      ...(message !== undefined && { run: () => send(message) }),
      ...(when !== undefined && {
        when: typeof when === "boolean" ? () => when : when,
      }),
      ...(control !== undefined && {
        control: typeof control === "string" ? controls().at(control) : control,
      }),
      ...(bindingBadge !== undefined && {
        bindingBadge:
          typeof bindingBadge === "string" ? controls().at(bindingBadge) : bindingBadge,
      }),
    };
  }),
});

// Whether a draw wrote the same keys or entries, as Leaf's snapshots compare
// (`share`): data by value, so a view that draws them as data again states nothing,
// and a function or a node by itself, since comparing a node by its properties would
// walk the document.
const sameDrawn = (a: unknown, b: unknown) => share(a, b) === a;

/** A margin contribution a view draws with `Contribute`: what extending-leaf.md,
 *  "Threads, visual parts, and margin contributions", says a contribution reads, whose presses the view names as
 *  data. An entry's or a reading's `message` is a message of the component's own, which
 *  a press of it sends to the instance whose view drew it. */
export type DrawnContribution<Msg> = Omit<ReadingOptions, "entries" | "readings"> & {
  entries?: readonly (Omit<EntryInput, "scope" | "activation"> & { message?: Msg })[];
  readings?: readonly (Omit<
    NonNullable<ReadingOptions["readings"]>[number],
    "activate"
  > & {
    message?: Msg;
  })[];
};

// Names a contribution whose widget has no id, which no other names.
let unnamed = 0;
// The widgets whose margin contribution a `Contribute` states. Leaf names a widget's
// contribution, so it states one; a second would share the first's name.
const margined = new WeakSet<Element>();

type Contributed = {
  keys?: DrawnKeys<unknown> | undefined;
  margin?: DrawnContribution<unknown> | undefined;
};
const Drawn = Schema.optional(Schema.Any.annotate({ toEquivalence: () => sameDrawn }));

const ContributeMount = Mount.makeStream(
  "Contribute",
  { args: { keys: Drawn, margin: Drawn } },
  (
    node: Element,
    args: Contributed,
    changes: Stream.Stream<Contributed>,
  ): Stream.Stream<any, never, Scope.Scope> =>
    Stream.callback((queue: any) =>
      Effect.gen(function* () {
        const send = (message: unknown) => Queue.offerUnsafe(queue, message);
        // The view's own node stands for the whole widget, its element included, so
        // the keys it draws there answer wherever the user is in the widget.
        const at = elementOf.get(node.parentNode as Node) ?? node;
        let installed: Element["lfCommands"] = null;
        // Watched once a row names a control by selector, until the Mount closes.
        let watched: ReturnType<typeof drawnControls> | null = null;
        const controls = () => (watched ??= drawnControls(node));
        const say = () =>
          at.dispatchEvent(
            new CustomEvent(COMMANDS, { bubbles: true, composed: true }),
          );
        // Withdraws the scope this Mount stated, and none another stated since.
        const withdrawKeys = () => {
          if (!installed || at.lfCommands !== installed) return;
          at.lfCommands = installed = null;
          say();
        };
        const stateKeys = (scope: DrawnKeys<unknown> | undefined) => {
          if (!scope) return withdrawKeys();
          try {
            installed = bound(
              scope,
              node,
              controls,
              send,
            ) as unknown as Element["lfCommands"];
          } catch (error) {
            // Refused, the scope standing stays, and the next draw is read again.
            reportFailure(at, error);
            return;
          }
          at.lfCommands = installed;
          say();
        };

        // Off Leaf no application stands, and nothing draws a margin; a widget
        // quoted in an exhibit offers nothing to act on.
        const element = drawerOf(node.parentNode);
        const register = mounted()?.registerContribution;
        const margins =
          !!element && !!register && !element.matches("[data-lf-exhibit] *");
        let drawn: DrawnContribution<unknown> = {};
        let registration: ReturnType<NonNullable<typeof register>> | null = null;
        // What Leaf reads of the contribution: the drawn one, with each press its
        // message.
        const read = (): ReadingOptions => {
          const { entries = [], readings = [], ...fields } = drawn;
          return {
            ...fields,
            entries: entries.map(({ message, ...entry }) => {
              // A press of an entry with no message would do nothing.
              if (message === undefined && entry.behavior !== "status")
                throw new TypeError(`leaf: margin entry ${entry.key} sends no message`);
              return entry;
            }),
            readings: readings.map(({ message, ...reading }) =>
              message === undefined
                ? reading
                : { ...reading, activate: () => send(message) },
            ),
          };
        };
        const withdrawMargin = () => {
          if (!registration) return;
          margined.delete(element!);
          registration.unregister();
          registration = null;
        };
        const stateMargin = (contribution: DrawnContribution<unknown> | undefined) => {
          if (!margins) return;
          if (!contribution) return withdrawMargin();
          if (!registration && margined.has(element!)) {
            reportFailure(
              element!,
              new TypeError("leaf: a widget states one margin contribution"),
            );
            return;
          }
          const standing = drawn;
          drawn = contribution;
          try {
            if (registration) registration.update();
            else {
              registration = register!({
                key: `${element!.localName}#${element!.id || `unnamed-${++unnamed}`}`,
                target: element!,
                read,
                activate: (_, { entry }) => {
                  const message = drawn.entries?.find(
                    ({ key }) => key === entry.key,
                  )?.message;
                  if (message !== undefined) send(message);
                },
              });
              margined.add(element!);
            }
          } catch (error) {
            // Refused, the contribution standing stays, and the next draw is read again.
            drawn = standing;
            reportFailure(element!, error);
          }
        };

        yield* Effect.addFinalizer(() =>
          Effect.sync(() => {
            withdrawKeys();
            withdrawMargin();
            watched?.stop();
          }),
        );
        let stated: Contributed = {};
        const state = (next: Contributed) => {
          if (!sameDrawn(stated.keys, next.keys)) stateKeys(next.keys);
          if (!sameDrawn(stated.margin, next.margin)) stateMargin(next.margin);
          stated = next;
        };
        // The Mount starts once its first draw has committed, so that draw's keys and
        // entries stand at once; a later draw's wait for its commit.
        state(args);
        yield* Stream.runForEach(Stream.drop(changes, 1), (next) =>
          Effect.andThen(
            afterCommit,
            Effect.sync(() => state(next)),
          ),
        );
      }),
    ),
);

/** States a widget's keys, its margin entries, or both, from a node its view draws:
 *  `h.div.onMount(Contribute({ keys, margin }))`, each built from the Model on each
 *  draw.
 *
 *  - `keys` is the scope of keys that apply in the node, its `lfCommands` as
 *    extending-leaf.md, "Commands and keyboard routes", gives it, with each row a
 *    `DrawnRow`. On the view's own node it stands for the widget, its element included;
 *    on any other node, for that node.
 *  - `margin` is the widget's margin entries, a `DrawnContribution`, which Leaf draws
 *    beside the widget's element, in its margin cluster and in Page Map, wherever the
 *    Mount stands. A widget states one margin contribution, named by its element's
 *    tag and id, so an element with that id that replaces it, as a revision's may,
 *    names the same entries; another node's is refused while the first stands. A
 *    widget quoted in an exhibit states none.
 *
 *  `Contribute` states each once the draw has committed, and again on each draw
 *  where it differs (`sameDrawn`), so rows and entries written as data state nothing
 *  while they read the same, and a row holding a function made in the view states
 *  itself on every draw. A draw that leaves one out withdraws it, and both leave with
 *  the Mount. */
export const Contribute = ContributeMount as unknown as <Msg>(args: {
  readonly keys?: DrawnKeys<Msg> | undefined;
  readonly margin?: DrawnContribution<Msg> | undefined;
}) => Mount.Issued<Msg, never, Element>;

// The boxes the adapter puts among a light widget's children: the one its view draws
// in and Leaf's failure box. They are told by identity, since an author's node may be
// marked generated too, as a playground's output is once a script writes its words.
const boxes = new WeakSet<Node>();

// The order the author wrote each widget's children in, by the widget's element: each
// child's place in it, and the outlets standing in the element's view.
const authoredOrders = new WeakMap<
  Element,
  { places: Map<Node, number>; outlets: number }
>();

const placeIn = (places: Map<Node, number>, node: Node) => places.get(node) ?? Infinity;

/** An element a view drew for some of the author's children:
 *  `h.div.onMount(Outlet({ children }))`, where `children` are their places among the
 *  children the author wrote, in the order `authoredChildren` gives them, which
 *  `inputs` reads. It makes them the outlet's only children, follows them as each draw
 *  changes which, and gives them back to the widget's element as it leaves, each where
 *  the author wrote it among the children standing there. The view draws nothing inside an
 *  outlet, and an outlet that starts with children throws: Effect UI empties an
 *  element whose drawn children all go, which would drop the author's nodes and the
 *  words typed in them. The outlet marks itself the author's, so what it holds, bare
 *  words included, reads as the author's words for every reading though the box the
 *  view draws in is generated (readings/passages.js, `generatedOver`). It places them
 *  as Leaf's chrome adopts a retained node (readings/effect-root.ts, `adoptNodes`). */
export const Outlet = Mount.make(
  "Outlet",
  { args: { children: Schema.Array(Schema.Number) } },
  (outlet: Element, _args, changes) =>
    Effect.gen(function* () {
      const element = drawerOf(outlet.parentNode);
      if (!element) throw new Error("Outlet: the outlet stands in no widget's root");
      if (outlet.firstChild)
        throw new Error(
          "Outlet: the view drew inside an outlet, which holds only the author's nodes",
        );
      const order = authoredOrders.get(element) ?? { places: new Map(), outlets: 0 };
      const { places } = order;
      yield* Effect.acquireRelease(
        Effect.sync(() => {
          outlet.toggleAttribute(AUTHORED, true);
          order.outlets += 1;
          authoredOrders.set(element, order);
        }),
        () =>
          Effect.sync(() => {
            outlet.removeAttribute(AUTHORED);
            order.outlets -= 1;
            if (!order.outlets) authoredOrders.delete(element);
          }),
      );
      // The nodes at the places each draw names, read as it names them.
      const nodes = Stream.map(changes, ({ children }) => {
        const authored = authoredChildren(element);
        return { nodes: children.flatMap((place) => authored[place] ?? []) };
      });
      return yield* adoptNodes(outlet, nodes, {
        // The order the author wrote the element's children in, recorded before the
        // outlet takes any.
        placing: () => {
          for (const node of element.childNodes)
            if (!boxes.has(node) && !places.has(node)) places.set(node, places.size);
        },
        release: (held) => {
          for (const node of held) {
            if (node.parentNode !== outlet) continue;
            const place = placeIn(places, node);
            const after = [...element.childNodes].find(
              (child) => !boxes.has(child) && placeIn(places, child) > place,
            );
            move(element, node, after ?? null);
          }
        },
      });
    }),
);

/** What a view states on the children `authored` places, by each child's id: the
 *  attributes it writes, `undefined` taking one away, and the properties it sets, as a
 *  host sets `state`. A name a child isn't given is the author's, and stays as written. */
export type AuthoredStates = {
  readonly attrs?: Readonly<
    Record<string, Readonly<Record<string, string | undefined>>>
  >;
  readonly props?: Readonly<Record<string, Readonly<Record<string, unknown>>>>;
};

// What a child was last given of each property, so a draw that gives it the same data
// sets nothing, and a child that arrives, as a revision's replacement does, is given all.
const given = new WeakMap<Element, Map<string, unknown>>();

const stateChild = (child: Element, { attrs, props }: AuthoredStates) => {
  for (const [name, value] of Object.entries(attrs?.[child.id] ?? {}))
    keeps(child, name, value);
  const had = given.get(child) ?? new Map<string, unknown>();
  given.set(child, had);
  for (const [name, value] of Object.entries(props?.[child.id] ?? {})) {
    if (had.has(name) && share(had.get(name), value) === had.get(name)) continue;
    had.set(name, value);
    (child as unknown as Record<string, unknown>)[name] = value;
  }
};

// A frame's trim asks each block's parent whether it frames it (base.css,
// `--lf-block-frame`). While the outlet holds every authored child, the box the view
// draws in has the widget's edges, so it passes on the widget's answer, and the trim
// follows the edge down through the view to the outlet as it follows any wrapper.
const FRAME_CLAIMS = [
  "--lf-block-frame",
  "--lf-frame-start",
  "--lf-frame-end",
  "--lf-holds-edge",
];

// It holds them before the draw commits, so a Mount of the view, and focus the draw
// places, find them standing in it. As the root closes they go back to the element,
// before any failure box Leaf placed after them.
const HoldAuthored = Mount.make(
  "Authored",
  { args: { attrs: Schema.Unknown, props: Schema.Unknown }, beforeCommit: true },
  (outlet: Element, args, changes) => {
    let box: Node | null = outlet;
    while (box && !elementOf.has(box)) box = box.parentNode;
    const element = box && elementOf.get(box);
    if (!(box instanceof HTMLElement) || !element)
      throw new Error("authored: the outlet stands in no widget's root");
    const frame = box.style;
    if (outlet.firstChild)
      throw new Error(
        "authored: the view drew inside the outlet, which holds the author's",
      );
    let states = args as AuthoredStates;
    const state = (nodes: Iterable<Node>) => {
      for (const node of nodes) if (node instanceof Element) stateChild(node, states);
    };
    // A child that arrives in the outlet, as a revision's replacement of one does, is
    // given what the latest draw states. One a script adds to the element itself, as
    // `append` does, joins the others at the outlet's end, as a slot would show it.
    const arrivals = new MutationObserver((records) => {
      for (const { target, addedNodes } of records)
        if (target === outlet) state(addedNodes);
        else
          for (const node of addedNodes)
            if (node.parentNode === element && !boxes.has(node)) move(outlet, node);
    });
    return Effect.suspend(() => {
      // Held first, so a widget that reads its children while they move, as a nested
      // widget's arrival asks it to, reads each once (`authoredChildren`).
      holdsAuthored(element, outlet);
      for (const name of FRAME_CLAIMS) frame.setProperty(name, "inherit");
      for (const node of [...element.childNodes])
        if (!boxes.has(node)) move(outlet, node);
      arrivals.observe(outlet, { childList: true });
      arrivals.observe(element, { childList: true });
      state(outlet.childNodes);
      return Stream.runForEach(Stream.drop(changes, 1), (next) =>
        Effect.sync(() => {
          states = next as AuthoredStates;
          state(outlet.childNodes);
        }),
      );
    }).pipe(
      Effect.ensuring(
        Effect.sync(() => {
          arrivals.disconnect();
          holdsAuthored(element, null);
          for (const name of FRAME_CLAIMS) frame.removeProperty(name);
          const failure = [...element.childNodes].find(
            (node) => boxes.has(node) && node !== box,
          );
          for (const node of [...outlet.childNodes])
            move(element, node, failure ?? null);
        }),
      ),
      Effect.as(Component.noop),
    );
  },
);

/** Where a view places the children the author wrote in its widget, as a shadow root's
 *  `<slot>` showed them: `authored(h, states)` is an element the view places, and the
 *  element's authored children stand in it, in their order, while the root stands. It
 *  lays out nothing (`display: contents`), so they lay out as the widget's own children
 *  do, and it marks itself the author's (`data-lf-authored`), so its words read as the
 *  author's though the view's box is generated, and a widget's stylesheet stops its own
 *  rules there (`@scope (tag) to ([data-lf-authored])`). A revision that edits inside
 *  them edits them there, and as the root closes they go back to the element, in order.
 *  `states` names what the view states on each child (`AuthoredStates`), each draw's
 *  reaching every child, one that arrives later included. A view places one such
 *  element. */
export const authored = <Msg>(h: Html.H<Msg>, states: AuthoredStates = {}) =>
  h.div
    .style({ display: "contents" })
    .attr(AUTHORED, "")
    .onMount(HoldAuthored({ attrs: states.attrs ?? {}, props: states.props ?? {} }));

// Internal service `defineWidget` provides so `HoldPresentation` dispatches
// `pending-task` on the widget's element without taking `host` as a prop or adding a
// service requirement to components (Story and Scene tests provide none).
class PresentationHost extends UiCommand.Service<PresentationHost>()(
  "leaf/PresentationHost",
  { args: { complete: Schema.Any } },
) {}

// What the adapter hears of the tree of a widget with members: what the `Members`
// owner collected, each event the component emits, and the component's failure.
type Seat = {
  readonly collected: (reports: ReadonlyArray<Record<string, unknown>>) => void;
  readonly emitted: (event: { readonly _tag: string }) => void;
  readonly failed: (cause: unknown) => void;
};

/** The owner `defineWidget` puts over the component of a widget with members, which
 *  reports their values to it as a record by name:
 *  `reads: { members: { owner: Members, optional: true, report: (model, props) =>
 *  ({ text: ... }) } }`. Each member's options (`kept`, `set`) stay in
 *  `defineWidget`'s `members`, and `optional` lets the component stand with no owner,
 *  as in a Story test (Members, above). */
const Collected = UiSchema.TaggedEnum({
  Collected: { reports: Schema.Array(Schema.Any) },
});
export const Members = Html.component({
  name: "leaf/Members",
  model: Schema.Null,
  message: Collected,
  events: Collected,
  shares: {
    value: () => null,
    schema: Schema.Null,
    collects: {
      schema: Schema.Record(Schema.String, Schema.Unknown),
      onChange: (reports) => Collected.Collected({ reports }),
    },
  },
}).make({
  init: () => null,
  update: { Collected: ($, { reports }) => $.emit(Collected.Collected({ reports })) },
  parts: () => ({}),
});

// The root of a widget with members: the `Members` owner over the widget's component,
// which takes the root's `props`, and the `seat` the adapter hears both through.
const reporting = (tag: string, component: Component.Any, shadow: boolean) => {
  const child = component as unknown as (
    h: unknown,
    options: {
      props: unknown;
      onEmit: (event: { readonly _tag: string }) => undefined;
      fallback: (result: {
        readonly _tag: string;
        readonly cause?: unknown;
      }) => unknown;
    },
  ) => never;
  return Html.component({
    name: `${tag}:members`,
    props: Schema.Struct({ props: Schema.Any, seat: Schema.Any }),
    model: Schema.Null,
    message: Schema.Never,
  }).make({
    init: () => null,
    update: {},
    view: (h) => {
      const seat: Seat = h.props.seat;
      return Members(h, {
        onEmit: ({ reports }) => void seat.collected(reports),
        view: () =>
          child(h, {
            props: h.props.props,
            onEmit: (event) => void seat.emitted(event),
            // Effect UI stands the fallback in the task the component fails in, where
            // its `onFailure` comes a microtask later, so a set made after the failure
            // in that task finds the root failed.
            fallback: (result) => {
              if (result._tag === "Failure") seat.failed(result.cause);
              return shadow ? h.slot : h.span;
            },
          }),
      });
    },
  });
};

// Gives the adapter the way to send the component of a widget with members a message.
class SetsHost extends UiCommand.Service<SetsHost>()("leaf/SetsHost", {
  args: { emit: Schema.Any },
}) {}

/** Takes the messages Leaf sends for a widget's writable members: a component whose
 *  widget has a member with a `set` lists it, `subscriptions: () => [MemberSets()]`.
 *  A set waits until it stands. */
export const MemberSets = (): Subscription.Subscription<never> =>
  Subscription.direct("MemberSets", undefined, undefined, (context, controls) => {
    const host = Effect.runSyncWith(context)(Effect.serviceOption(SetsHost));
    if (Option.isNone(host)) return () => {};
    const tell = (emit: unknown) =>
      Effect.runSync(host.value({ emit }) as Effect.Effect<void>);
    tell(controls.emit);
    return () => tell(undefined);
  });

/** Holds Leaf's presentation or arrival of the page for as long as the component's
 *  `subscriptions` returns it:
 *  `subscriptions: ({ queries }) => [queries.colored.waiting && HoldPresentation()]`.
 *  Pass `key` (one or more `Subscription.Dep` values) when a component holds several
 *  independent preparations at once, such as each file a diff is rendering.
 *  `until: "presented"` (the default) dispatches a `pending-task` on the widget's
 *  element synchronously as the subscription starts; `until: "arrived"` registers a
 *  deferred arrival with Leaf (`readings/presentation.js`, `deferredArrival`) without
 *  blocking presentation (and is a no-op when no Leaf application is mounted). Both
 *  modes have distinct subscription identities so they may coexist under the same key,
 *  settle once the subscription leaves `subscriptions` or the root closes, and ask for
 *  no service off `defineWidget` (such as in a Story or Scene test). */
export const HoldPresentation = (
  key?: Subscription.Deps,
  options?: { readonly until?: "presented" | "arrived" },
): Subscription.Subscription<never> => {
  const until = options?.until ?? "presented";
  const name = until === "arrived" ? "HoldArrival" : "HoldPresentation";
  return Subscription.direct(name, key, undefined, (context) => {
    const hold = Effect.runSyncWith(context)(Effect.serviceOption(PresentationHost));
    if (Option.isNone(hold)) return () => {};
    if (until === "arrived") {
      const defer = mounted()?.deferredArrival;
      if (!defer) return () => {};
      const { promise, resolve } = Promise.withResolvers<void>();
      defer(promise);
      return () => resolve();
    }
    const { promise, resolve } = Promise.withResolvers<void>();
    Effect.runSync(hold.value({ complete: promise }) as Effect.Effect<void>);
    return () => resolve();
  });
};

export type HolderViews = {
  readonly members: readonly Element[];
  opening(fallback?: Element | null): Element | null;
  show(member: Element | null, leaving?: Element | null): () => void;
  readonly reveals: Stream.Stream<Element>;
};

/** Holder-scoped view control for a widget declaring `views` (`extending-leaf.md`,
 *  "Where a widget keeps its state"):
 *
 *  - `members` is a live getter returning the current direct, registry-matched authored
 *    children without mutating DOM. Read it inside `inputs` (which `defineWidget` re-runs
 *    when child elements change, such as on a revision) or on demand — it is not a cached
 *    snapshot.
 *  - `opening(fallback?)` returns prepaint's choice (fragment or tab's saved view), else
 *    `fallback` (the first member when omitted; pass `null` to leave none selected).
 *  - `show(member, leaving?)` commits synchronously (recording reading place, updating
 *    history for `data-lf-page-views`, and hiding inactive members with
 *    `hidden="until-found"`). Pass `null` to show no member while keeping the saved one.
 *    Pass `leaving` to keep an outgoing member visible for an exit transition; the
 *    returned idempotent function finishes that exit only (a no-op if a reveal or
 *    another switch superseded it, and falling back to the opening choice if `member`
 *    left membership).
 *  - `reveals` is an Effect `Stream` emitting the owning direct member after Leaf's
 *    authoritative capture listener accepts an external reveal (Find, fragment, travel,
 *    Back/Forward), filtering out reveals superseded before the consumer handles them.
 *    Do not call `show()` from a `reveals` handler: Leaf has already switched the view.
 *
 *  Off Leaf (when neither `mounted()?.views` nor prepaint's `window.lfViews` stands),
 *  degrades to no-ops (`members` empty, `opening` returning `fallback ?? null`, `show` a
 *  no-op, `reveals` empty), matching other `mounted()`-backed features. */
export function viewsOf(holder: Element): HolderViews {
  const leafViews = () => mounted()?.views;
  const hasPrepaint = () =>
    typeof window.lfViews === "object" && window.lfViews !== null;
  const opening = (fallback?: Element | null): Element | null => {
    const host = leafViews();
    if (host) return host.opening(holder, fallback);
    if (!hasPrepaint()) return fallback ?? null;
    ensurePrepaintReveal(holder);
    return window.lfViews.opening(holder, fallback) ?? null;
  };
  return {
    get members() {
      const host = leafViews();
      if (host) return host.members(holder);
      if (!hasPrepaint()) return [];
      ensurePrepaintReveal(holder);
      return window.lfViews.members(holder);
    },
    opening,
    show(member: Element | null, leaving: Element | null = null) {
      const host = leafViews();
      if (host) return host.show(holder, member, leaving);
      if (!hasPrepaint()) return () => {};
      ensurePrepaintReveal(holder);
      const finish = claimViewExit(holder, leaving, member, () => {
        finishViewExit(holder, member);
      });
      window.lfViews.keep(holder, member, leaving);
      return finish;
    },
    get reveals() {
      if (!leafViews() && !hasPrepaint()) return Stream.empty;
      return listenEvents<Element>((send) => {
        const host = leafViews();
        if (host) return host.onReveal(holder, send);
        ensurePrepaintReveal(holder);
        return subscribeViewReveal(holder, send);
      }).pipe(Stream.filter((member) => opening(null) === member));
    },
  };
}

let nextHoldReading = 0;

export type HeldReadingOptions<Args, T> = {
  readonly current: (args: Args) => T;
  readonly shown?: (args: Args) => T | null;
  readonly regions?: (mount: Element, args: Args) => readonly Element[];
  readonly moves?: (shown: T, current: T, args: Args) => boolean;
};

export type HeldReadingState<T> = {
  readonly shown: T;
  readonly pending: boolean;
};

const afterOwnerCommit = (owner: Element) =>
  Effect.flatMap(afterCommit, () => {
    const committed = committedOf.get(owner);
    return committed ? Effect.promise(committed) : Effect.void;
  });

/** Define a Mount factory that holds a region's reading while growth would move what
 *  the reader sees (records/thread/held-news.js), emitting `{ shown, pending }` as
 *  args, viewport visibility, or `ShowHeld` change.
 *
 *  Define once per widget at module scope and map its result with `Mount.map` at the
 *  call site. Omit `shown` to let the Mount remember its last accepted value (waiting
 *  until the page's first answer is applied before holding); supply `shown` when the
 *  component's Model already owns what is drawn, such as tab-restored rows (eligible
 *  once the page's state is ready, with `null` admitting `current` immediately).
 *  `regions` defaults to `[mount]`, resolved once Effect UI commits the draw, and
 *  `moves` defaults to `shown !== current`. Off Leaf, emits
 *  `{ shown: current(args), pending: false }`. */
export function HoldReading<const In extends UiCommand.ArgsInput, T>(
  args: In,
  options: HeldReadingOptions<UiCommand.ArgsOf<In>, T>,
): Mount.Factory<UiCommand.ArgsOf<In>, HeldReadingState<T>, Element> {
  type Args = UiCommand.ArgsOf<In>;
  const { current, shown: readShown, regions, moves } = options;
  const hasShown = readShown !== undefined;
  // Preserve each owner's last accepted implicit baseline across disconnect/reconnect
  // teardown so returning an element keeps its held reading until unseen or released.
  const rememberedBy = new WeakMap<Element, { readonly value: T }>();
  return Mount.makeStream(
    `HoldReading:${++nextHoldReading}`,
    { args },
    (node: Element, initial: Args, changes: Stream.Stream<Args>) =>
      Stream.callback<HeldReadingState<T>>((queue) =>
        Effect.gen(function* () {
          const create = mounted()?.createHeldReading;
          if (!create) {
            yield* Stream.runForEach(changes, (next) =>
              Effect.sync(() => {
                Queue.offerUnsafe(queue, { shown: current(next), pending: false });
              }),
            );
            return;
          }
          let latest = initial;
          const owner = drawerOf(node.parentNode) ?? node;
          const wakes = yield* Queue.sliding<undefined>(1);
          let wakePending = false;
          let releasePending = false;
          const handle = yield* Effect.acquireRelease(
            Effect.sync(() =>
              create<T>(
                owner,
                () => (regions ? regions(node, latest) : [node]),
                (reason) => {
                  wakePending = true;
                  if (reason === "show") releasePending = true;
                  Queue.offerUnsafe(wakes, undefined);
                },
                hasShown ? undefined : rememberedBy.get(owner),
              ),
            ),
            (held) =>
              Effect.sync(() => {
                if (!hasShown) {
                  const accepted = held.baseline();
                  if (accepted.set) rememberedBy.set(owner, { value: accepted.value });
                }
                held.dispose();
              }),
          );
          let hasLast = false;
          let lastShown: T | undefined;
          let lastCurrent: T | undefined;
          let lastPending = false;
          const evaluate = (next: Args, released: boolean) => {
            latest = next;
            const value = current(next);
            const decision = handle.hold(value, {
              hasShown,
              released,
              ...(hasShown && { shown: readShown(next) }),
              ...(moves && {
                moves: (shownValue, currentValue) =>
                  moves(shownValue, currentValue, next),
              }),
            });
            if (!hasShown) {
              const accepted = handle.baseline();
              if (accepted.set) rememberedBy.set(owner, { value: accepted.value });
            }
            if (
              hasLast &&
              Object.is(decision.shown, lastShown) &&
              Object.is(value, lastCurrent) &&
              decision.pending === lastPending
            )
              return;
            hasLast = true;
            lastShown = decision.shown;
            lastCurrent = value;
            lastPending = decision.pending;
            Queue.offerUnsafe(queue, decision);
          };
          yield* Effect.forkScoped(
            Stream.runForEach(Stream.fromQueue(wakes), () =>
              Effect.flatMap(afterOwnerCommit(owner), () =>
                Effect.sync(() => {
                  if (!wakePending) return;
                  wakePending = false;
                  const released = releasePending;
                  releasePending = false;
                  evaluate(latest, released);
                }),
              ),
            ),
          );
          yield* Stream.runForEach(changes, (next) =>
            Effect.sync(() => {
              wakePending = false;
              const released = releasePending;
              releasePending = false;
              evaluate(next, released);
            }),
          );
        }),
      ),
  );
}

/** The child nodes the author wrote in `element`, in the order they wrote them: those
 *  `authored` holds, then any still standing in the element, else its own children but
 *  the box its view draws in and Leaf's failure box, with each node an `Outlet` holds
 *  back in its place. A widget's `inputs`
 *  reads its children so, since it reads again after a draw placed them in its outlets.
 *
 *  Each change of an outlet records the order of the children it finds standing in the
 *  element before it takes any, so the first change of the first outlet records every
 *  child the author wrote. A child added since, as a script may add one, comes after
 *  every child recorded before it, here and as an outlet gives its nodes back. The
 *  order lasts while an outlet stands: as the element leaves the document its root
 *  closes and its outlets give every node back in that order, and a revision replaces
 *  a widget that declares no `lfPatch`, so the next root records the order again. */
export function authoredChildren(element: Element): Node[] {
  const children: Node[] = [...element.childNodes].filter((node) => !boxes.has(node));
  const holder = authoredHolder(element);
  if (holder !== element) return [...holder.childNodes, ...children];
  const places = authoredOrders.get(element)?.places;
  if (!places) return children;
  const held = [...places.keys()].filter(
    (node) =>
      node.parentNode !== element &&
      node.parentElement?.hasAttribute(AUTHORED) &&
      element.contains(node),
  );
  return [...children, ...held].sort((a, b) => {
    const [x, y] = [placeIn(places, a), placeIn(places, b)];
    return x === y ? 0 : x < y ? -1 : 1;
  });
}

/** State `declarations` on the widget whose root drew `node`, until the returned
 *  cleanup runs or that root closes, and say them, so Leaf reads them again. Each key
 *  the cleanup withdraws is cleared only if this call still owns it, so an older Mount
 *  closing after a replacement leaves the replacement intact. */
export function declare(node: Node, declarations: Declarations): () => void {
  const element = drawerOf(node.parentNode);
  if (!element) throw new Error("declare: the node stands in no widget's root");
  // Every own key, symbols included, since `Object.assign` copies those too.
  const keys = Reflect.ownKeys(declarations);
  const unread = keys.find(
    (key) => !(DECLARED as readonly PropertyKey[]).includes(key),
  );
  if (unread !== undefined)
    throw new TypeError(`declare: Leaf reads no ${String(unread)} off an element`);
  Object.assign(element, declarations);
  const declared = declaredOn.get(element) ?? new Map<PropertyKey, symbol>();
  const owner = Symbol("declare");
  for (const key of keys) declared.set(key, owner);
  declaredOn.set(element, declared);
  if (keys.some((key) => key !== "lfPreview")) layoutChanged(element);
  return () => {
    const current = declaredOn.get(element);
    if (!current) return;
    const own = element as unknown as Record<PropertyKey, unknown>;
    let layout = false;
    for (const key of keys) {
      if (current.get(key) !== owner) continue;
      current.delete(key);
      own[key] = undefined;
      if (key !== "lfPreview") layout = true;
    }
    if (current.size === 0) declaredOn.delete(element);
    if (layout) layoutChanged(element);
  };
}

/** Define `tag` as a widget that draws `component`, an Effect UI HTML component whose
 *  props hold `state`, what `inputs` returns and the `properties`. */
export function defineWidget<Props extends object, Model, Msg>(
  tag: string,
  component: Component.Component<
    string,
    Props,
    Model,
    Msg,
    { readonly _tag: string },
    Provided,
    Html.Elements,
    unknown
  >,
  ...[
    { shadow = false, styles, statics, inputs, properties = [], members = {} } = {},
  ]: Options<Props, Msg>
) {
  if (styles !== undefined && !shadow)
    throw new TypeError("defineWidget: styles requires shadow: true");
  const named = Object.entries(members);
  // A widget with members mounts a root of the adapter's own, the `Members` owner over
  // its component, which reports them there (Members, above).
  const reported = named.length > 0;
  const reads = (
    component.definition as { reads?: Record<string, { owner?: unknown }> }
  ).reads;
  if (reported && !Object.values(reads ?? {}).some((read) => read.owner === Members))
    throw new TypeError(
      `defineWidget: ${tag} has members, so its component reads Members`,
    );
  const rooted = (
    reported ? reporting(tag, component as unknown as Component.Any, shadow) : component
  ) as typeof component;
  for (const [name] of named)
    if (name in HTMLElement.prototype || (DECLARED as readonly string[]).includes(name))
      throw new TypeError(`defineWidget: every element has a property ${name}`);
  const keptNames = named.flatMap(([name, { kept }]) => (kept ? [name] : []));
  let sheet: CSSStyleSheet | undefined;
  if (styles !== undefined) {
    sheet = new CSSStyleSheet();
    sheet.replaceSync(styles);
  }
  type InputResult =
    | { readonly ok: true; readonly value: Partial<Inputs<Props>> }
    | { readonly ok: false; readonly error: unknown };
  type WatchedInputs = {
    readonly unwatch: () => void;
    inputs: Partial<Inputs<Props>>;
  };
  type LivePhase = {
    readonly tag: "live";
    readonly scope: Scope.Closeable;
    readonly container: HTMLDivElement;
    readonly unwatch: (() => void) | undefined;
    // The root, once its first draw has returned, and the props the adapter last gave
    // it.
    mounted?: { readonly root: Renderer.Root<Model, Msg, Props>; props: Props };
    inputs: Partial<Inputs<Props>>;
    // What keeps the user's place across each draw the adapter starts.
    readonly keeper: ReturnType<typeof keepAcross>;
    unread: boolean;
    failed: boolean;
    announced: boolean;
    // The way to send the component a message while its `MemberSets` stands.
    emit?: ((message: Msg) => void) | undefined;
    // What the root of a widget with members hears its tree through, beside its props.
    seat?: Seat;
  };
  // Each connection is in one of these phases; scheduled and deferred callbacks compare
  // the phase object by identity so a callback from an older connection or root cannot
  // act on a newer one:
  // - `idle`: disconnected, or in the document before `connectedCallback` has run. The
  //   callbacks of a subtree inserted at once run in tree order, so an earlier one may
  //   have the host set this element's `state`. `freshState` records that set, which is
  //   this connection's; the host makes no other.
  // - `connecting`, `waiting-host`, `scheduled`, `waiting-inputs`: handshake and input
  //   readiness before a root stands. `scheduled` may carry an already-running `inputs`
  //   watch recovered from `waiting-inputs`.
  // - `live`: one root-lifetime record, from `Effect.runSync(mountRoot)` drawing the
  //   first view, before `root` stands, to teardown, so one identity covers fallback
  //   errors, deferred disconnects, and teardown.
  type Phase =
    | { readonly tag: "idle"; freshState: boolean }
    | { readonly tag: "connecting"; freshState: boolean }
    | { readonly tag: "waiting-host" }
    | { readonly tag: "scheduled"; watched?: WatchedInputs }
    | { readonly tag: "waiting-inputs"; readonly unwatch: () => void }
    | LivePhase;

  const Widget = class extends HTMLElement {
    static {
      for (const name of properties)
        Object.defineProperty(this.prototype, name, {
          get(this: InstanceType<typeof Widget>) {
            return this.#properties[name];
          },
          set(this: InstanceType<typeof Widget>, value: unknown) {
            // An assigned object can itself be a request, even when its fields match.
            if (value !== null && typeof value === "object")
              Equal.byReferenceUnsafe(value);
            this.#properties = { ...this.#properties, [name]: value };
            if (this.#phase.tag === "live") this.#owe(this.#phase);
          },
        });
      for (const [name, { set }] of named)
        Object.defineProperty(this.prototype, name, {
          get(this: InstanceType<typeof Widget>) {
            return this.#values.get(name);
          },
          ...(set && {
            set(this: InstanceType<typeof Widget>, value: unknown) {
              const message = set(value);
              const phase = this.#phase;
              if (phase.tag === "live" && phase.failed) return;
              if (phase.tag !== "live" || !phase.mounted || !phase.emit)
                this.#held.push(message);
              else {
                phase.emit(message);
                // A message can redraw the view though its update keeps the Model, as
                // a Command it starts does for a view that asks `isRunning`, or fail it.
                this.#redraws(phase);
              }
            },
          }),
        });
    }
    #state: WidgetState | undefined = undefined;
    #properties: Record<string, unknown> = {};
    // What each member gave at the latest report, which is what `change` was last
    // said of, and the object an equal value is given as.
    #values = new Map<string, unknown>();
    // Whether an output has moved since the element last said `change`.
    #moved = false;
    // What the tab held for the kept members as this connection's root started, the
    // root's `kept` prop, and what it holds for each as Leaf last read or wrote it.
    #kept: Kept | undefined = undefined;
    #tab = new Map<string, unknown>();
    // The messages `members` set while no root or `MemberSets` stood, which the next
    // to stand takes.
    #held: Msg[] = [];
    // The failure box standing beside the authored children.
    #failure: HTMLElement | undefined = undefined;
    // The bare slot a shadow root shows while a connection waits for its root.
    #waitingSlot: HTMLSlotElement | undefined = undefined;
    #phase: Phase = { tag: "idle", freshState: false };
    // Reads the inputs of the latest mount again, and nothing once that mount ends.
    #reread = () => {};

    constructor() {
      super();
      // Props that hold the element compare it as itself (`inputs`), never field by
      // field, which would walk what its own properties reach.
      Equal.byReferenceUnsafe(this);
      if (shadow) {
        const root = this.attachShadow({ mode: "open" });
        if (sheet) root.adoptedStyleSheets = [sheet];
      }
      // A page may set a property before this module defines the tag, which leaves an
      // own property hiding the accessor. Each such value goes through its accessor
      // instead, which keeps it for the mount: an element upgraded in the document
      // mounts from `connectedCallback`.
      const own = this as unknown as Record<string, unknown>;
      const settable = named.flatMap(([name, { set }]) => (set ? [name] : []));
      for (const name of ["state", ...properties, ...settable])
        if (Object.hasOwn(this, name)) {
          const value = own[name];
          delete own[name];
          own[name] = value;
        }
      // A `state` set before the upgrade is the page's, not Leaf's.
      this.#phase = { tag: "idle", freshState: false };
      // The box goes beside the authored children, which stay as they are.
      placesFailure(this, (box) => {
        this.#failure?.remove();
        this.#failure = box;
        box.setAttribute("data-lf-gen", "1");
        boxes.add(box);
        this.append(box);
        return true;
      });
      // A listener on a shadow host sees itself as the target of an event from inside
      // its root, so the element that connected is read off the path.
      this.addEventListener(CONNECT, (event) => {
        if (!inputs || event.composedPath()[0] === this) return;
        const phase = this.#phase;
        if (
          phase.tag === "waiting-inputs" ||
          (phase.tag === "scheduled" && phase.watched) ||
          phase.tag === "live"
        )
          this.#reread();
      });
    }

    get state() {
      return this.#state;
    }
    set state(value: WidgetState | undefined) {
      if (value !== null && typeof value === "object") Equal.byReferenceUnsafe(value);
      this.#state = value;
      const phase = this.#phase;
      switch (phase.tag) {
        case "idle":
        case "connecting":
          if (this.isConnected) phase.freshState = true;
          return;
        case "waiting-host":
          if (this.isConnected) this.#schedule();
          return;
        case "scheduled":
        case "waiting-inputs":
          return;
        case "live":
          this.#owe(phase);
          return;
      }
    }

    connectedCallback() {
      const phase = this.#phase;
      if (phase.tag === "live") {
        if (phase.mounted && !phase.announced) this.#drawn(phase);
        return;
      }
      if (phase.tag !== "idle") return;
      const connecting: Phase = { tag: "connecting", freshState: phase.freshState };
      this.#phase = connecting;
      const hosted = !this.dispatchEvent(
        new Event(CONNECT, { bubbles: true, composed: true, cancelable: true }),
      );
      if (this.#phase !== connecting || !this.isConnected) return;
      if (hosted && !connecting.freshState) {
        this.#phase = { tag: "waiting-host" };
        this.#waiting();
        return;
      }
      this.#startMount();
    }

    // With `moveBefore()`, a move calls only this, so the root stays.
    connectedMoveCallback() {
      placeFocusedEditorSelection(this);
      if (
        this.#phase.tag === "waiting-inputs" ||
        (this.#phase.tag === "scheduled" && this.#phase.watched)
      )
        this.#reread();
    }

    disconnectedCallback() {
      const phase = this.#phase;
      switch (phase.tag) {
        case "idle":
          phase.freshState = false;
          return;
        case "connecting":
        case "waiting-host":
          this.#phase = { tag: "idle", freshState: false };
          return;
        case "scheduled": {
          const unwatch = phase.watched?.unwatch;
          this.#phase = { tag: "idle", freshState: false };
          unwatch?.();
          return;
        }
        case "waiting-inputs":
          this.#phase = { tag: "idle", freshState: false };
          phase.unwatch();
          return;
        case "live": {
          const teardown = () => {
            if (this.isConnected || this.#phase !== phase) return;
            this.#teardown(phase);
          };
          // A change made later in this task reports in the flush it queues, after this
          // microtask, so the teardown of a widget with members waits one more, past
          // that flush (Members, above).
          queueMicrotask(reported ? () => queueMicrotask(teardown) : teardown);
          return;
        }
      }
    }

    // What `inputs` reads, or its thrown error: ownership is checked before reporting a
    // failure, so an obsolete read cannot fault its replacement, and a failure stays on
    // this widget rather than failing the atom it is read through, or the publication
    // that moved an atom it reads.
    #readInputs(get: AtomRead, reread: () => void, signal: AbortSignal): InputResult {
      try {
        return { ok: true, value: inputs?.(this, { get, reread, signal }) ?? {} };
      } catch (error) {
        return { ok: false, error };
      }
    }

    #ownsWatch(source: () => void) {
      const phase = this.#phase;
      return (
        (phase.tag === "waiting-inputs" && phase.unwatch === source) ||
        (phase.tag === "scheduled" && phase.watched?.unwatch === source) ||
        (phase.tag === "live" && phase.unwatch === source)
      );
    }

    #inputsChanged(source: () => void, result: InputResult) {
      const phase = this.#phase;
      switch (phase.tag) {
        case "waiting-inputs":
          if (phase.unwatch !== source) return;
          if (!result.ok) {
            failSoft(this, result.error);
            return;
          }
          this.#mended();
          this.#schedule({ unwatch: phase.unwatch, inputs: result.value });
          return;
        case "scheduled":
          if (phase.watched?.unwatch !== source) return;
          if (!result.ok) {
            this.#phase = { tag: "waiting-inputs", unwatch: phase.watched.unwatch };
            this.#waiting();
            failSoft(this, result.error);
            return;
          }
          phase.watched.inputs = result.value;
          this.#mended();
          return;
        case "live":
          if (phase.unwatch !== source) return;
          if (!result.ok) {
            phase.unread = true;
            failSoft(this, result.error);
            return;
          }
          phase.inputs = result.value;
          // A reading after one that failed takes that failure's box away, even where the
          // props it gives draw nothing new.
          if (phase.unread && !phase.failed) this.#mended();
          phase.unread = false;
          this.#owe(phase);
          return;
      }
    }

    #props(currentInputs: Partial<Inputs<Props>>) {
      return {
        ...currentInputs,
        ...this.#properties,
        state: this.#state,
        ...(keptNames.length > 0 && { kept: this.#kept }),
      } as Props;
    }

    // A set the host makes after `lf-connect` returns belongs to a pass of sets that is
    // still running, so the mount waits for its end. Input recovery schedules outside the
    // atom's listener too, so a Mount's first draw can still read the inputs again.
    #schedule(watched?: WatchedInputs) {
      const scheduled: Phase = watched
        ? { tag: "scheduled", watched }
        : { tag: "scheduled" };
      this.#phase = scheduled;
      const mounted = Promise.resolve().then(() => {
        if (this.#phase !== scheduled) return;
        if (scheduled.watched)
          this.#mountRoot(scheduled.watched.inputs, scheduled.watched.unwatch);
        else this.#startMount();
      });
      this.dispatchEvent(new PendingTaskEvent(mounted));
    }

    #startMount() {
      if (!this.isConnected) {
        this.#phase = { tag: "idle", freshState: false };
        return;
      }
      if (!inputs) {
        this.#mountRoot({}, undefined);
        return;
      }
      // The inputs are read through one atom, which reads what they read through `get`:
      // its first build is the reading the mount draws from, and each later one is
      // something it read moving, or `reread`. A build's signal aborts as the next one
      // replaces it, or as the subscription ends with the root. A root waits for a
      // reading that succeeds, since one drawn from none would fail on props it never
      // had.
      const entry = this.#phase;
      const registry = documentRuntime.registry;
      // The latest build's reading, which also ends as the subscription does, since the
      // registry drops the atom's node, and runs its finalizers, only later.
      let reading: AbortController | null = null;
      const inputsAtom = Atom.make((get): InputResult => {
        const built = (reading = new AbortController());
        get.addFinalizer(() => built.abort());
        return this.#readInputs(get, reread, built.signal);
      });
      // `reread` reads this mount's inputs again, and does nothing once the mount has
      // ended, as a listener its inputs left behind may still call it.
      let ended = false;
      const reread = () => {
        if (!ended) registry.refresh(inputsAtom);
      };
      this.#reread = reread;
      // A subscription builds the atom before it listens, so its listener hears only
      // the readings after the first.
      const unsubscribe = registry.subscribe(inputsAtom, (result) => {
        if (this.#ownsWatch(unwatch)) this.#inputsChanged(unwatch, result);
      });
      const unwatch = () => {
        ended = true;
        unsubscribe();
        reading?.abort();
      };
      const first = registry.get(inputsAtom);
      if (this.#phase !== entry || !this.isConnected) {
        unwatch();
        return;
      }
      if (!first.ok) {
        this.#phase = { tag: "waiting-inputs", unwatch };
        this.#waiting();
        failSoft(this, first.error);
        return;
      }
      this.#mountRoot(first.value, unwatch);
    }

    #mountRoot(
      initialInputs: Partial<Inputs<Props>>,
      unwatch: (() => void) | undefined,
    ) {
      this.#mended();
      this.#waitingSlot?.remove();
      this.#waitingSlot = undefined;
      const scope = Scope.makeUnsafe();
      const container = this.#box();
      elementOf.set(container, this);
      this.#kept = keptMembers(this, keptNames);
      this.#tab = new Map(Object.entries(this.#kept));
      const live: LivePhase = {
        tag: "live",
        scope,
        container,
        unwatch,
        inputs: initialInputs,
        keeper: keepAcross(
          this,
          {
            key: "data-lf-datum",
            alike: false,
            owns: (item) => drawerOf(item.parentNode) === this,
            standIns: [this],
          },
          () => {
            if (this.#phase !== live) return;
            if (this.isConnected) this.#drawn(live);
            else live.announced = false;
          },
        ),
        unread: false,
        failed: false,
        announced: false,
      };
      this.#phase = live;
      committedOf.set(this, () => live.keeper.committed());
      // The component's failure, whether its root's own or, under `Members`, its own.
      const fell = (cause: Cause.Cause<unknown>) => {
        if (this.#phase === live) live.failed = true;
        queueMicrotask(() => {
          if (this.#phase === live) failSoft(this, Cause.squash(cause));
        });
      };
      if (reported)
        live.seat = {
          collected: (reports) => {
            if (this.#phase !== live || reports.length === 0) return;
            // What the root starts with, the report of its first draw, is not kept.
            this.#take(Object.assign({}, ...reports), live.mounted !== undefined);
            if (live.mounted) this.#sayMoved();
          },
          // Said past the flush that reports the members (Members, above).
          emitted: (event) => queueMicrotask(() => this.#emit(event)),
          failed: (cause) => fell(cause as Cause.Cause<unknown>),
        };
      let props: Props, root: Renderer.Root<Model, Msg, Props>;
      try {
        props = this.#props(live.inputs);
        root = Effect.runSync(
          mountRoot(rooted, this.#rootProps(live, props), container, {
            key: `${tag}:${mounts++}`,
            onEmit: (event) => this.#emit(event),
            fallback: (failure, h) => {
              fell(failure.cause);
              return this.shadowRoot ? h.slot : h.span;
            },
          }).pipe(
            Scope.provide(scope),
            leafServices(this),
            Effect.provideService(SetsHost, ({ emit }) =>
              Effect.sync(() => {
                live.emit = emit;
                if (emit && live.mounted && this.#sendHeld(live)) this.#redraws(live);
              }),
            ),
            Effect.provideService(PresentationHost, ({ complete }) =>
              Effect.sync(() => {
                this.dispatchEvent(new PendingTaskEvent(complete as Promise<void>));
              }),
            ),
          ),
        );
      } catch (error) {
        if (this.#teardown(live)) {
          this.#waiting();
          failSoft(this, error);
        }
        return;
      }
      live.mounted = { root, props };
      // What the first draw reported is said once the root stands.
      if (reported)
        queueMicrotask(() => {
          if (this.#phase === live) this.#sayMoved();
        });
      // A Mount the first draw started may have moved what the props read before the
      // root stood to take it, and the messages held for the root read those props.
      // Their draw is said once they have all reached the root.
      const moved = this.#give(live);
      const held = this.#sendHeld(live);
      if (this.isConnected) this.#drawn(live);
      if (moved || held) this.#redraws(live);
    }

    // Gives the component the messages `members` set while no root or `MemberSets`
    // stood, in the order they were made, and returns whether there were any.
    #sendHeld(live: LivePhase) {
      if (!live.emit) return false;
      const held = live.failed ? [] : this.#held;
      this.#held = [];
      for (const message of held) live.emit(message);
      return held.length > 0;
    }

    // Returns whether the element stayed idle after cleanup (false if cleanup reattached it).
    #teardown(phase: LivePhase) {
      // Rescue any seated comment composer or live reply editors before removing the
      // container so focus, caret and unsent words survive teardown synchronously.
      mounted()?.releaseThreadSeats?.(phase.container);
      elementOf.delete(phase.container);
      committedOf.delete(this);
      phase.container.remove();
      const own = this as unknown as Record<PropertyKey, unknown>;
      for (const key of declaredOn.get(this)?.keys() ?? []) own[key] = undefined;
      declaredOn.delete(this);
      // Retire this owner before closing its scope and aborting its watch so a
      // reattachment during cleanup connects cleanly once old resources are released.
      const idle: Phase = { tag: "idle", freshState: false };
      this.#phase = idle;
      phase.keeper.cancel();
      Effect.runFork(Scope.close(phase.scope, Exit.void));
      phase.unwatch?.();
      return this.#phase === idle;
    }

    // While a connection waits for its root, its shadow root shows the authored
    // children through a bare slot beside any theme style, as a light widget's stay in
    // view.
    #waiting() {
      if (!this.shadowRoot || this.#waitingSlot?.parentNode === this.shadowRoot) return;
      this.#waitingSlot = document.createElement("slot");
      this.shadowRoot.append(this.#waitingSlot);
    }

    #mended() {
      this.#failure?.remove();
      this.#failure = undefined;
    }

    // The box a widget draws in, since Effect UI empties the container it mounts into.
    // In light DOM it stands first, marked generated (`data-lf-gen="1"`) so revisions,
    // passage readings and frame-edge trims keep it apart from the authored children
    // placed after it (dom/dom-children.js, `order`). In a shadow root it stands beside
    // `<style data-lf-gen="1">` without `data-lf-gen`, so mounts and teardowns leave the
    // shared theme node untouched while the view's own words stay authored and frame-edge
    // trims (`--lf-frame-start`, `--lf-frame-end`) pass through to its slots. It lays
    // nothing out, so it passes on `--lf-full-height` (`layouts.css`).
    #box() {
      const box = document.createElement("div");
      box.style.display = "contents";
      box.style.setProperty("--lf-full-height", "inherit");
      drawsInto(box, this);
      if (this.shadowRoot) this.shadowRoot.append(box);
      else {
        box.setAttribute("data-lf-gen", "1");
        boxes.add(box);
        this.prepend(box);
      }
      return box;
    }

    // Gives the root the props as they stand where they differ from those it holds
    // (Drawing, above), and says whether it did. Until the root stands, its first
    // draw takes them at its end.
    #give(phase: LivePhase) {
      const props = this.#props(phase.inputs);
      const { mounted } = phase;
      // Props that hold the same value in each field (`sameFields`) are props Effect
      // UI, comparing them field by field with `Equal.equals` (its Renderer's
      // "compared shallowly"), draws nothing for. A field it finds equal though its
      // value is new, as an inputs reading of a fresh but equal array, draws nothing
      // too, and the adapter's work for it is spent; `Equal.equals` here would hash
      // whole inputs where Effect UI stops at a differing primitive.
      if (!mounted || phase.failed || sameFields(props, mounted.props)) return false;
      mounted.props = props;
      mounted.root.setProps(this.#rootProps(phase, props));
      return true;
    }

    // What the root takes: the props, or a reporting widget's props beside its seat.
    #rootProps(phase: LivePhase, props: Props) {
      return (phase.seat ? { props, seat: phase.seat } : props) as Props;
    }

    // The draw that sets made since the root was last given its props start, which
    // the first of them announced.
    #owed: PromiseWithResolvers<void> | null = null;

    // A set of `state` or a property, or a new reading of the inputs, that moves the
    // props announces the draw it starts as it is made, inside the host's pass that
    // made it, and the root is given its props once the publication has made all it
    // makes, or at once outside one (Drawing, above).
    #owe(phase: LivePhase) {
      const { mounted } = phase;
      if (this.#owed || !mounted || phase.failed) return;
      if (sameFields(this.#props(phase.inputs), mounted.props)) return;
      const owed = (this.#owed = Promise.withResolvers<void>());
      this.dispatchEvent(new PendingTaskEvent(owed.promise));
      owe(this, "props", () => {
        this.#owed = null;
        // The announced draw settles whatever the pass meets.
        let drawn: Promise<void> | undefined;
        try {
          const now = this.#phase;
          if (now.tag === "live" && this.#give(now)) drawn = this.#started(now);
        } finally {
          owed.resolve(drawn);
        }
      });
    }

    // Takes the members the `Members` owner collected. It notes where an output, a
    // member with neither `set` nor `kept`, gives another value than the report before,
    // for `#sayMoved`. A kept member that gives another value is kept, an entry at a
    // time where it gives a record (state/tab-store.js), unless `keeps` is false, as
    // for the report of a root's first draw (Members, above). A value JSON can't hold
    // is the widget's failure.
    #take(record: Record<string, unknown>, keeps: boolean) {
      try {
        for (const [name, { set, kept }] of named) {
          const was = this.#values.get(name);
          const now = share(was, record[name]);
          if (now === was) continue;
          this.#values.set(name, now);
          this.#moved ||= !set && !kept;
          if (!kept || !keeps || now === undefined) continue;
          // An entry equal to the one the tab holds is that one, and is not written.
          // The tab then holds the member's own objects, so the next report tells an
          // unchanged entry by itself, without reading what it holds.
          const held = this.#tab.get(name);
          const next = share(held, now);
          if (next !== held) keepMember(this, name, held, next);
          this.#tab.set(name, now);
        }
      } catch (error) {
        failSoft(this, error);
      }
    }

    // Says `change` once for the outputs that moved since the element last said it.
    #sayMoved() {
      if (!this.#moved) return;
      this.#moved = false;
      this.dispatchEvent(new Event("change"));
    }

    // The root draws a change in Effect UI's flush, the microtask that `setProps` or
    // `send` queued, and the work after the draws runs once, after the latest. Where
    // those draws take away the node the user is on, they land on the datum now carrying
    // its key, or the nearest one still drawn, and last on the widget's own element,
    // with a stop lent, as where a removal empties the list (Focus, typed words and
    // moves, above; readings/effect-root.js, `keepAcross`).
    #redraws(phase: LivePhase) {
      this.dispatchEvent(new PendingTaskEvent(this.#started(phase)));
    }

    // The work after a draw the adapter has just started, called in the task that
    // started it.
    #started(phase: LivePhase) {
      // A draw the adapter starts is the widget's next attempt, so a failure its drawing
      // reported goes, and one this draw meets stands again (Failure, above).
      if (!phase.failed && !phase.unread) this.#mended();
      // The latest draw's work says the widget's layout (`#drawn`, given the keeper).
      return phase.keeper.drawn();
    }

    // Said on the element, which declares the parts its shadow root draws.
    #drawn(phase: LivePhase) {
      phase.announced = true;
      if (this.lfParts) layoutChanged(this);
    }

    #emit(event: { _tag: string }) {
      this.dispatchEvent(
        new CustomEvent(event._tag.toLowerCase(), {
          detail: event,
          bubbles: true,
          composed: true,
        }),
      );
    }
  };
  Object.assign(Widget, statics);
  customElements.define(tag, Widget);
}
