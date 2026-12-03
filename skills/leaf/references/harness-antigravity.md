# Antigravity handoff and delivery

Use this reference for Antigravity in the desktop app or `agy` CLI.

## Launcher and sandbox

When the terminal sandbox is active, it blocks writes to `~/.local/state/leaf` and
connections to localhost. Run `leaf` commands through the `run` tool of the `leaf` MCP
server, which runs outside the sandbox with this conversation's identity. Outside the
sandbox, run `../../bin/leaf` from the directory holding `SKILL.md` (or `leaf` if it is
on `PATH`).

## Serve the page

```bash
leaf server start <page>
```

It prints a JSON object whose `url` is the page's keyed URL, and returns. Follow
`references/conversation-loop.md`, "Page availability and handoff". `leaf server run`
never exits, so you would see nothing it prints and could not end the turn.
`references/serving-pages.md` covers the key, the address the server binds, and a URL the
user cannot reach.

In the Antigravity desktop app, Leaf's sidecar panel embeds the live page beside the
conversation (with a tab strip when the conversation has more than one page, and a list
of other live pages when it has none), and `leaf server start` includes
`"sidecar_url": "sidecar://leaf/leaf/"` in its JSON output. When handing over a page in
the desktop app (or whenever `server start` returns `sidecar_url`), include
`[Leaf](sidecar://leaf/leaf/)` alongside the page's keyed URL so the user gets a
clickable pill in chat to open the panel. Omit the `sidecar://` link in `agy` CLI
sessions (where `sidecar_url` is absent and there is no sidecar panel).

## Delivery

Once the page is handed over, end the turn; do not run `leaf wait`.

Leaf's hooks put each new delivery in your context before your next model step, and
confirm receipt automatically once it fits inline, so `acknowledge` is null and you run
no acknowledgement command. A delivery too large to fit whole arrives as a pointer
instead (`event-batches.md`, "Handle the input"), which you read and acknowledge with
`leaf delivery ack <delivery-id>`. When a turn ends with pending input or an unstarted
obligation, Leaf continues the turn with it.

When the conversation is idle, Leaf wakes it so the next turn starts automatically and
receives the delivery. In a sandboxed `agy` CLI session without the desktop app, idle
wakes are unavailable and new input arrives at the user's next prompt.

To pick up a page this session did not serve, run `leaf page claim <page>`.

## Replies

Follow every event's `handling`, and post each thread reply with
`leaf thread reply <answer.ref>`. Your final chat message stays in the Antigravity
conversation and never reaches the page.

## Subagents

Each Antigravity subagent has its own conversation id. Keep page ownership and
deliveries in this parent conversation, delegate heavy research or drafting to
subagents, and integrate their results into the page and thread replies here.
