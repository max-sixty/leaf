# Package state and data

Read with [packages.md](packages.md), which holds the package contract and widget
declarations.

## Widgets working together

Widgets communicate using plain HTML primitives so independent packages interoperate both
on and off Leaf. One widget names another by element `id` in a declared reference attribute
(`for` by convention; "References between widgets"):

| Need                                | Mechanism                                                                                                                          | `page check` verifies                                     |
| ----------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------- |
| Read another widget's current value | Output property + `change` event, bound by contract via `inputs` ("Widget outputs")                                                | Target declares one output of that contract               |
| Ask another widget to act           | HTML invoker command: `commandfor` + `command="--name"` ("Asking another widget to act")                                           | Authored button names an existing element                 |
| Navigate the user to a part of it   | `Navigate` to its datum, or `#id:key` link ([module-reading.md, "Following a reference"](module-reading.md#following-a-reference)) | `refers` attribute names an element (links are unchecked) |

Use navigation when the destination belongs in the URL (Back and reload return there); use
invoker commands when the user stays put while the target mutates its own state. Document
supported invoker commands and datum keys in the shared contract's `producer` instructions.

A recorded answer belongs to one owner widget ("User state")—never record another widget's
verb directly. Other widgets display its value through an output and change it via an
invoker command that the owner records as its own verb, keeping one log entry and one Undo
step (e.g. a board card binds `lf-options`' `choice` output and sends `--choose` on drop).
Off Leaf, the owner simply holds the value locally.

Packages declare no dependencies on each other. Producers and `source`-bound consumers
declare their contract in `$data.contracts` (or use `default`'s); `reference`-only
consumers just name the producer's contract without re-declaring it. If two packages
declare the same contract, their definitions must match word for word; on a page selecting
a package that declares the contract, `leaf page instructions --use` returns its
`producer` instructions for widgets on either side. Test a pair on a page selecting both
packages (and serve it to test recording and Undo interactively):

```bash
leaf page init --package reading --package ./shortlist --package ./finalists <page>
leaf page check <page> --render
```

### Asking another widget to act

A button sends a custom invoker command (`--`-prefixed; built-ins like `show-modal` and
`toggle-popover` target dialogs/popovers) with its `value` as argument (plain string, or
JSON only when multiple fields are needed) and its label as Undo wording. Add
`type="button"` inside forms:

```html
<button commandfor="merge-film" command="--seek" value="squash">Squash</button>
```

```js
const seek = (event) => event.command === "--seek" && hold(event.source.value);
element.addEventListener("command", seek, { signal });
```

Listen from a Mount whose release aborts `signal`. `page check` refuses authored buttons
with missing targets or invalid `command` names; unhandled custom commands are silent
no-ops.

The target owns the outcome—accepting, clamping, or refusing with `event.preventDefault()`.
Askers must always render the target's output, never assume their request succeeded: the
target updates its value in the same task, so Leaf updates the asker's bound input before
paint—or skips updating if the value didn't change (e.g. clamping a slider).

For non-button triggers (drags, drops, typed values), dispatch a cancelable `CommandEvent`
on the target (found via `elementById`) from an off-DOM `<button>` (don't call `.click()`):

```js
const taken = elementById(element.getAttribute("for"), element)?.dispatchEvent(
  new CommandEvent("command", {
    command: "--set-amount",
    source: Object.assign(document.createElement("button"), {
      value: "60",
      textContent: "Set rent to 60",
    }),
    cancelable: true,
  }),
);
```

Light-DOM modules rendering buttons write `commandfor` directly (e.g.
`.attr("commandfor", h.props.target)`), needing no click listener or `lfCommands` row and
working identically off Leaf (commands are no-ops until the target module loads). Inside a
shadow root, `commandfor` cannot cross into the outer tree—dispatch `CommandEvent` from a
click listener instead (using `document.getElementById` off Leaf).

## User state

Widgets record user changes as `action` events in the append-only page log; packages write
no storage or server code. Declare each kind of change under `verbs`. Leaf validates
events, computes current state, passes it to the module, and exposes it under `state` in
`leaf page state`.

A verb with `decides: true` folds per widget and requires a string-enum `outcome` field
that drives member `retired-when` and verb `withdraws`. On other verbs, `outcome` is
ordinary domain data; obligation completion is declared separately with `awaits`.

Example position record (`packages/default/registry.json`):

```json
{
  "verbs": {
    "move": {
      "record": { "kind": "position", "within": "lf-column" }
    }
  }
}
```

Actions are keyed by `[widget, unit, verb]`, with the latest non-undone action winning per
key. `record` maps the state to markup; user decisions persist across revisions unless a
new version sets boolean `restated` on the element to ask again (`$restated`; `events.md`,
"Widget answers"). Exact key schemas are in `$keys` of `browser/registry.json`.

Record kinds fix a closed payload object (all fields required):

- `body`: `{value}` string replacing the widget body.
- `attribute`: `{value}` array of distinct member ids marked by boolean attribute
  `record.attr` (Leaf elements, plus native elements HTML marks with `record.attr`, such
  as `checked` checkboxes and radios). Optional `record.property` (plus `event` if not
  `change`) binds each member's boolean property with no module code (`module-widgets.md`,
  "`record.property`").
- `value` (default when `kind` is omitted, e.g. `{"attr": "verdict"}`): `{value}` matching
  the string or string-enum schema of `record.attr` in `attributes` (numbers are stored as
  digit strings). Optional `record.property` (plus `event` if not `change`) lets Leaf sync
  and record the property with no module code (`module-widgets.md`, "`record.property`").
- `position`: `{unit, value, rank}` — moved child id, destination container id (an element
  with an id whose declared tag matches `record.within`, either the widget itself or a
  child container), and string rank. Authored members rank `"1"`, `"2"`, … in base 36;
  containers sort members lexicographically by rank (`$verbs.record`). `leaf page state`
  exposes the resulting order under `elements.<id>.order`, keyed by position verb and then
  by container. If a new version
  changes container membership or order, prior moves remain in the log but stop placing
  members and can no longer be undone (the new version writes the active order directly).

Recorded verbs omit `unit` (derived from `record`: moved element for `position`, whole
widget otherwise). Recordless verbs declare a `detail` schema containing only `properties`
and `required` (no `if`/`then`; Leaf injects `type: "object"` and
`additionalProperties: false`, [packages.md, "A widget"](packages.md#a-widget)) and fold
per widget unless `unit` names a required string detail field (element id or data key).

Verb modifiers and constraints:

- **`attention: true`** (`$verbs.attention`): notifies the agent on state change without
  putting a question on On Me (e.g. Archive). Use `awaits` for On Me questions.
- **`unsent: true`**: syncs work-in-progress across tabs and `leaf page state` without
  notifying the agent until the user submits or comments (e.g. playground `tune`).
- **Single owner per attribute**: a child's `value` record cannot reuse an attribute owned
  by an ancestor's `attribute` record (refused by `page check` and on move).
- **`creates`**: lets users add child elements (e.g. `lf-options`' `add`:
  `{"child": "lf-option", "words": "text"}`). `unit` names the new id field (must be unused
  in page or thread markup, created members included) and `words` names the inline-Markdown
  text field (`module-reading.md`, "Markdown"); `detail` has only those two fields. Undoing
  removes the child without withdrawing parent actions (re-adding the id restores parent
  selections). The child tag lists the parent in `owners`, requires only `id`, has
  `content: "markup"`, and may have presentation-only modules/shadow roots—never its own
  state, obligations, history, data, or visual parts.
- **`writer: "agent"`**: requires an `attribute` or `value` record; workers write it via
  `leaf page report` (optional `text: true` requires a short human-readable `detail.text`).
  Each verb has one writer. Composition automatically injects `overruled` on widgets with
  agent verbs (letting a version keep authored state over reports) and `restated` on
  single-state user widgets—omit both from package declarations, except on elements targeted
  by another widget's verb (like `lf-card` for `lf-board`'s `move`), which declare
  `restated` themselves.

**Obligations (`awaits`):**

`awaits` puts a widget on the user's On Me list. `awaits.value` names the verb providing
the answer (its recorded value or latest recordless `detail`). Completion is decided by
`static answered(state, element)`—or by default whether `awaits.value` holds a user action
in force (`module-state.md`, "Declared widget state"); authored initial values never answer
an obligation. Only user gestures update completion (a revision adding a step doesn't
reopen it unless marked `restated`). Marking the widget `restated` clears whole-widget
decisions while keeping per-member sets; marking a member removes that member from
decisions. If `when` stops holding, answered obligations stay answered and incomplete ones
are withdrawn.

A flag `when` requires absent, such as `lf-options`' `settled`, lets a revision close an
obligation while keeping the widget visible. Hold the widget in an element whose tag declares
`reading-role: group` (such as `lf-group`) for its On Me question and region
(`authoring-on-me.md`, "On the page"); the innermost group needs no prompt of its own.

Modules draw and record state via `RecordAction`
([module-state.md, "Reading and recording state"](module-state.md#reading-and-recording-state)),
format answers with `static answerWords`
([module-state.md, "Declared widget state"](module-state.md#declared-widget-state)), and
read obligations with `readObligations()`
([module-reading.md, "Reading and opening obligations"](module-reading.md#reading-and-opening-obligations)).

## Instance input contracts

A recordless verb can declare `contract: {"field": "values", "attribute": "contract"}`
(with `contract` declared as a string attribute, where Leaf injects the contract-name
grammar; [packages.md, "A widget"](packages.md#a-widget)). Each element's attribute value
selects a `$data.contracts` schema (often in `page/registry.json`) that validates the whole
`detail[field]` alongside the base schema; omitting the attribute uses only the base
schema.

`page check` rejects unknown contract names. Admission resolves the attribute against the
revision registry (or thread message). Changing a widget's selected contract preserves
earlier actions that satisfy the new schema while the log retains the original action.

## References between widgets

Declare attributes that hold another element's `id` in `refers: {"attr": {}}` (inputs using
`reference` don't need a `refers` entry; `$keys.inputs`). `page check` rejects dangling
ids; semantic range/value checks belong in the widget and `page check --render`.

## Work roles

Map tags onto Leaf's four work roles in `$work.widgets`
([module-reading.md, "Work hierarchies"](module-reading.md#work-hierarchies)):

- `scope`: bounds a hierarchy (reading stops at nested scopes).
- `goal`: unit of work with `state` (attribute of exactly one `value` verb), `done` and
  `stopped` value lists, and optional `stoppedAt` attribute.
- `worker`: agent with `state`, `running` and `retired` value lists, and optional `on`
  (`refers` attribute pointing to a `goal`).
- `evidence`: observed data element.

```json
{
  "$work": {
    "widgets": {
      "lf-atlas-task": {
        "role": "goal",
        "state": "status",
        "done": ["done"],
        "stopped": ["blocked"]
      },
      "lf-atlas-worker": {
        "role": "worker",
        "state": "state",
        "running": ["working"],
        "retired": ["done"],
        "on": "on"
      }
    }
  }
}
```

`page init`, `page check`, and `package check` validate `$work.widgets` against tag
declarations, and `page check` refuses a worker whose `on` names anything but a goal
(`examples/command-hub.page/` is the worked example).

## External or derived data

Live external or derived values (CI status, query results, worktrees) live in replaceable
JSON data sources rather than markup or the event log. Declare reusable schemas in
`$data.contracts`:

```json
{
  "$data": {
    "description": "Reusable build-data contracts.",
    "contracts": {
      "build-status": {
        "description": "Current result keyed by branch.",
        "schema": {
          "type": "object",
          "additionalProperties": { "enum": ["passing", "failing"] }
        }
      }
    }
  }
}
```

Put all structural invariants (e.g. `if`/`then`) in the schema so `leaf data set` rejects
bad payloads before widgets see them. Only Leaf-checked `format`s are allowed (`date-time`
requires timezone, `uri` requires absolute URL; `package check` lists all supported
formats).

Widgets bind data under `inputs`, mapping an input name to `{contract, source?, reference?,
property}` (listing `source`/`reference` declares those attributes via `$keys.inputs`; add
to `required` if mandatory). Document binding in the widget's `instructions` and payload
production in the contract's `instructions` (`packages.md`, "Package contract").

For `content: "data"` widgets with a `property: "value"` input (admitting strings):

- When `value` is unbound, Leaf sets `value` to the inline `<pre>` text so the widget reads
  one property either way (other unbound inputs stay untouched).
- `page check` requires one `<pre>` when unbound, forbids `<pre>` when `value` is bound,
  and allows either when only sibling inputs are bound (e.g. `lf-diff`'s compared texts).
  Report an unexpected `<pre>` as an `error` (`module-widgets.md`, "`error`").

```json
{
  "lf-builds": {
    "description": "The current build result of each branch.",
    "attributes": { "required": ["id", "source"] },
    "content": "empty",
    "inputs": {
      "builds": {
        "contract": "build-status",
        "source": "source",
        "property": "value"
      }
    },
    "instructions": "Bind `source` to the build feed this page should show."
  }
}
```

```html
<lf-builds id="release-builds" source="release-ci"></lf-builds>
```

### Widget outputs

Widgets expose browser-local derived values to other widgets by declaring
`"outputs": {"files": {"contract": "file-list"}}` (the key is a read-only element property
name and cannot collide with built-in element properties like `id`). Return the full value
or `null` when absent, and emit `change` on the element when the value changes. In
`defineWidget`, an output is a member with neither `set` nor `kept`: Leaf reads it after
each update and says `change` for it (`module-widgets.md`, "Members"; a property a verb
records keeps its `set`, "`record.property`"):

```js
defineWidget("lf-review", Review, {
  members: { files: { get: (model, props) => model.files } },
});
```

Consumers bind either a source or another widget's output through the same input:

```json
"inputs": {
  "files": {
    "contract": "file-list",
    "source": "source",
    "reference": "for",
    "property": "value"
  }
}
```

Binding by `reference` (e.g. `for="review"`) matches the target's single output of that
contract regardless of tag or output name. Leaf syncs on first draw, on every producer
`change` (target-only, ignoring bubbling child `change` events—except `record.property`
verbs, which also re-read on their configured event and after Leaf sets the value), and on
producer revision replacement—delivering synchronously before `dispatchEvent` returns so
consumers paint in the same frame.

Consumers receive a cloned value only when it changes; always emit a new object reference
rather than mutating in place (Leaf skips unchanged references, so split fast-changing
selections into a separate small output beside large datasets). Off Leaf, host pages wire
outputs directly (`review.addEventListener("change", () => (tree.value = review.files))`).

`page check --render` and `package check --render` validate every emitted output value
against its contract, including values later replaced or from disposed samples. Because
checks listen at `window`, shadow-nested producers are validated only when their `change`
event is `composed` (`new Event("change")` is not). The live page skips runtime contract
validation. Outputs live only in the browser—use verbs ("User state") for data the agent or
other devices need. See
[module-state.md, "Bound data and projections"](module-state.md#bound-data-and-projections)
for reading and marking bound data.

**Writing sources from the CLI:**

```bash
leaf data set PAGE release-ci --text '{"main":"passing"}'
leaf data set PAGE release-ci --file build-state.json
sed -n '20,44p' CHANGELOG.md | jq -Rs . | leaf data set PAGE release-notes
leaf data clear PAGE release-ci
```

- A source has a contract only once a widget in the page source, a version, or a thread
  message binds it, so write that widget first; `leaf data set` refuses an unbound source.
  `leaf data set` validates against the contract and atomically replaces `data/<id>` (live
  tabs update immediately); `leaf data clear` sends `null` to bound widgets. Schema
  mismatches after contract edits surface as source errors in the browser, `page check`,
  and `page state` (stamped versions keep their stamped contract). `leaf page state` lists
  active bindings under `data_bindings`. Never put secrets or private host state in data
  sources.
- **Bound files**: `leaf file bind` exposes a `text-document` source
  `{key, name, text, revision}` that updates on disk writes (`data set`/`clear` and
  non-`text-document` inputs targeting it are refused).
- **No history**: every revision and thread widget reads the source's current value (bind a
  unique source id for immutable snapshots). Each write carries a `revision` and `run`,
  unordered against the event log.
- **Media URLs (`resources`)**: contracts carrying media URLs list
  [JMESPath](https://jmespath.org/tutorial.html) selectors (e.g. `"images[].url"`); values
  must be `/media/` or HTTP(S) URLs so exports bundle local media.
- **Keyed rows (`records`)**: declare `{"records": {"items": "files", "key": "path"}}` so
  `data set` enforces unique non-empty string keys per row.
- **Producer scripts (`scripts/`)**: packages can ship PEP 723 Python scripts under
  `scripts/` (checked by `package check`), invoked via `leaf package run NAME SCRIPT`:

```bash
git diff main... | leaf package run diff patch_manifest.py | leaf data set PAGE review-patch
```
