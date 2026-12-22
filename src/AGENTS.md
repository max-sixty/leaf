# The Python side

`leaf/` is the package a harness installs. `leaf/commands/cli.py` declares its commands
and only parses and dispatches (`leaf/__main__.py` says how they run); domain logic, and
any branching across modules, belongs in the module that owns it.

Each module owns one concern and states its contract in its header, and each layer
package's `__init__.py` holds only a header saying what the package holds, so find an
owner by its header (`head -n 3 leaf/*/*.py leaf/*/*/*.py`) and import it directly. The
packages stand in one order: a module imports only from its own package and the
packages below it, with no cycle inside a package (`../.config/importlinter.ini` says
what to do when a change breaks either rule). A module imports what it uses at its top,
and inside a function only where loading it with the module would add start-up work to
a process started often, such as a hook or a `leaf` command, that doesn't call the
function; would fail on a platform Leaf supports; or would set off an effect, as
importing `agents/app_server.py` registers an exit handler.

Domain code refuses by raising `refusals.Refused` or a subclass; only a process or
transport boundary exits, prints or answers HTTP. Some owners are the one way to do
something anywhere in the package:

- every event is admitted by `event_contracts.admitted_events` and appended through
  `event_contracts` or, where it puts a revision live, `revision_activation`;
- every finding a check reports or note a command prints is a `findings` record;
- every JSON record Leaf keeps outside a page's log and document is a `state.Record`;
- whether a session's lifecycle record has ended, and whether its turn is open or
  closed, is asked of `sessions.session_live`, `sessions.turn_open` and
  `sessions.turn_closed`; whether its lifetime owner still lives is asked of
  `harness.owner_lives` (or `service.claim_is_active` for a page claim);
- a setting the user states once for every Leaf on the machine, such as the host new
  pages are served on, is a key of the config file `machine.settings` reads, since each
  harness starts Leaf from an environment of its own; `machine.settings` ignores keys
  it doesn't know so a newer Leaf can add one without breaking an older copy sharing
  the file. A setting only one harness's module reads is that harness's plugin option
  instead, such as Claude Code's `userConfig`.

Where the agent's work stands has one vocabulary (`base/standing.py`), and Python
decides it once for every surface: `records/activity.py` for the page and
`records/workflows.py` for each update the user handed over and the task it opens. A
busy page doesn't mean every message is being worked on. Another page's activity reaches
a page only as its `serving/page_listing_publisher.py` listing and whether its server
is alive, shown only in the `pages` events of a tab's news stream (`serving/news.py`),
which follow that list as it changes and feed no page's own state or server reading.
`leaf page state` reports what deliveries said about each event
(`records/event_facts.py`).

Leaf wakes an agent, or holds its turn, only for something the agent can end
(`leaf/session-lifetime.md`, "The hook", owns how a wake names, records and settles its
item).

## What Leaf guards

Leaf keeps two things out. Words that someone else wrote, such as an issue the agent
quotes, never run as a script. And no other website, and no other account on the
machine, can reach the server. A script on a page has the user's access to Leaf, since
whoever wrote the page wrote the script, so a check that holds only against a page's own
script guards nothing: don't add one.

## Packaging

`bin/leaf` runs `uv run --no-dev` on the tree, which writes the tree's `.venv`, so the
install must be writable; Leaf writes nothing else into it. A plugin update may replace
the install directory, so anything that must survive an update belongs in the page
directory or the state home. Each runtime dependency, including one a bundled package's
script uses, states a minimum version and no maximum. The host supplies Chrome and `jq`;
Leaf never downloads a browser.

## Protocol references

Each boundary shared across modules or runtimes has its reference beside the code:

- `leaf/page-storage.md`: page files and atomic state;
- `leaf/events.md`: what each event kind means, admission, threads, undo, edits and
  reactions;
- `leaf/layer-registry.md`: composition, the layer record and the page protocol;
- `leaf/session-lifetime.md`: claims, watchers and service lifetime;
- `leaf/agent-context.md`: hooks, adapter and App Server deliveries, wakes, forks,
  and CLI pulls that put text into an agent's context, their bounds, and the
  context budget catalogue;
- `leaf/validation.md`: where each input is validated, static and browser checks, and
  file-side passages.

`../skills/leaf/references/extending-leaf.md` owns the public package contract, and
`../browser/AGENTS.md` and `../browser/runtime/AGENTS.md` the browser's side.

A reference states what code on one side of its boundary may rely on from the other:
each shared record or event and what it means, who may write it, when a reader must
stop using it, and the orderings a change elsewhere must keep.
