# Codex handoff and delivery

Use this reference for Codex in the desktop app, an IDE, a terminal or a host that
runs it for you.

## Full Leaf handoff

Run `leaf server start <page>` and keep the exact keyed URL it prints. When Codex offers
`open_in_codex`, open that URL as a browser target beside this task. For the final
chat response, including when the page is already open beside the chat, follow
`conversation-loop.md`, "Page availability and handoff".

`server start` connects delivery before it prints the URL, even when the server is
already running; if it refuses, follow its message before handing the page over. If
this task already runs `leaf wait` itself, serving leaves that in place. A host that
starts the task on the page has already handed the page over.

## Delivery

`leaf server start` and `leaf server run` start, or join, a background adapter that
watches every page this task owns, and keeps running when a turn ends. Serving a page
again restarts an adapter that stopped. To connect delivery for a page you claim
without serving it, run `leaf page claim <page>`, which prepares the adapter before
it takes ownership.

While your turn runs, Leaf's hooks offer new input between steps. The hook carries
the complete delivery as a block of JSON, or a pointer when it exceeds Codex's
context limit (`event-batches.md`, "Handle the input"). Follow the delivery's
`acknowledge` instruction before handling the input.

When the task is idle, or a hook's input wasn't confirmed before the turn ended, the
adapter queues a `leaf-delivery` pointer as the task's next user message. In a chat
the desktop app has open, and in a task a host runs, a turn starts with a
`leaf_delivery` tool output instead.
Leaf acknowledges input it queues or starts. A pointer still needs complete reading
and its confirmation (`event-batches.md`, "Handle the input"); inline tool output
needs no acknowledgement command.
Run no `leaf wait`.
The same delivery id can come back in a later turn; its `leaf delivery ack` then says an earlier turn already picked it up and
names any answer it still owes. Don't redo that turn's work.

A Codex without `codex queue` refuses a queue connection because it can't receive
later turns.

## Replies

Follow every event's `handling`, and post each thread reply with
`leaf thread reply <answer.ref>`. Your final message stays in the Codex chat and
never reaches the page.

## Sandbox

In Codex's `workspace-write` sandbox, run `leaf` commands with the `run` tool of the
`leaf` MCP server, which runs them outside the sandbox. Your own edits to a page
stay inside it, and it lets them write a page in Leaf's state home only once the
user adds the state home's `pages` directory to Codex's writable roots ("Agent
sandboxes" in Leaf's `README.md`). Where that is missing, the tool's first result
in a task says so and gives the line; pass it to the user.

## Routes without the adapter

Two routes bring input without the adapter. On both, answer with
`leaf thread reply <answer.ref>`.

- This task runs `leaf wait` in unified exec, polls it with `write_stdin`, and
  acknowledges each batch with `leaf delivery ack <delivery-id> && leaf wait`, which
  then waits for the next. The turn stays open as long as the page is live.
- A separate watcher task runs the wait and forwards each batch into this task as a
  background follow-up; this task runs no wait. Use it only when the user allows a
  visible watcher task, and follow `codex-watcher.md`.
