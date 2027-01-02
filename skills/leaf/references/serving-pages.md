# Serving pages

Serve and hand over pages per `SKILL.md`, "Hand over the page", always keeping the exact
keyed URL from `leaf server start`. Run `leaf server start --help` or
`leaf page export --help` for flags.

## Copies

`leaf page export <page> -o <file>` bundles the page into one standalone HTML file. It
does not follow the live page, records no new answers, and cannot export a page with a
live sample.

- **Default export**: carries no script, locks interactive controls, and expands every tab
  and deck card sequentially so everything reads in one scroll.
- **`--runtime`** (~5 MB): keeps client-side interactivity working, such as plain HTML
  controls and playgrounds, when opened in a real browser while Leaf's own choices stay
  locked.
- **iPhone preview caveat**: iOS file previews block scripts without triggering
  `<noscript>` or `@media (scripting: none)`, drop widgets and images, and prompt on
  in-page links. Use plain checkboxes for checklists and keep script-driven elements such
  as counts `hidden` until script reveals them.
- **When `$ARGUMENTS` asks for `--export`**: finish checks (`SKILL.md`, "Check and
  review"), export into the project's user-files location, and return the `file://` URL
  without starting a server or waiting. Exporting a live page does not end its session.
- **Privacy**: exports strip all conversation records—threads, attachments, tasks, plan,
  and version notes—but keep everything in page markup and bound data, so remove private
  context before sharing.

## Address and authentication

The URL's key sets a browser cookie valid for every Leaf page on this machine. Once set,
the bare URL or host and port reopens the page. If the user sees “Key required”, send the
full keyed URL from `leaf page list`. Leaf opens no public tunnel.

A new page binds to `host` in `~/.config/leaf/config.toml`, else the SSH connection's
address on that network only, else loopback. A hostname or `--host` listens on all
interfaces except `localhost` and loopback. Pages retain their host and port across
restarts so URLs stay stable.

Behind a loopback reverse proxy, Leaf honors `X-Forwarded-Proto`, `X-Forwarded-Host`, and
`X-Forwarded-Prefix`. Path-mounting proxies must strip the prefix and send
`X-Forwarded-Prefix`; proxies that cannot, such as `tailscale serve --set-path`, need one
`--port` per page. Ensure the proxy streams `/api/stream` without buffering, as nginx
does.

## Unreachable URLs and `--host`

A `127.0.0.1` URL opens only on this machine; other addresses open only on reachable
networks.

- **SSH forward**: for an unreachable SSH address, give the user
  `ssh -N -L 127.0.0.1:PORT:ADDRESS:PORT HOST` and have them open the URL with
  `127.0.0.1` in place of `ADDRESS`.
- **Change host**: restart with `leaf server start <page> --host <reachable-name>`.
  Overlay names work even if unresolved locally, and containers use their host's name. Ask
  first, because this exposes every Leaf page served on this machine to that network,
  where anyone with the link can read and act as the user. Users with a permanent host can
  set `host = "<reachable-name>"` in `~/.config/leaf/config.toml`. Export if no route
  works.

## Claude cloud sessions

Cloud sessions are reachable only if both the cloud box and the user's devices share
Tailscale. One-time environment setup:

1. In Tailscale [access controls](https://console.tailscale.com/admin/acls/file), add
   `"tagOwners": {"tag:leaf": ["autogroup:admin"]}` and narrow the allow-all rule from
   `"src": ["*"]` to `"src": ["autogroup:member"]` so user devices reach `tag:leaf`
   machines without exposing devices back.
2. In [trust credentials](https://console.tailscale.com/admin/settings/trust-credentials),
   create an OAuth credential with write access to auth keys tagged `tag:leaf`.
3. In [claude.ai/code](https://claude.ai/code) environment settings, keep limited network
   access with package managers allowed, allow `*.tailscale.com`, set `TS_AUTHKEY` to the
   OAuth client secret, and set the setup script below. Note that **Done** in the
   variables box does not save until **Save changes**. Anyone reading `TS_AUTHKEY` can add
   machines to the network only as `tag:leaf`, which cannot reach the user's devices.

   ```bash
   set -o pipefail
   curl -fsSL https://raw.githubusercontent.com/max-sixty/leaf/main/skills/leaf/scripts/claude-cloud.sh | bash
   ```

Pages stay reachable while the cloud machine runs. It stops about five minutes after idle,
and a new message wakes it so the agent can serve its pages at the same links.

## Leaf updates

Running servers keep their starting Leaf version until restarted—on the holding session's
next prompt when the page is not on screen, or via `leaf server start <page>`. Run
`leaf server start <page>` directly to pick up new features or restart a persistent page;
Codex waits until updated hooks are trusted.

When a Leaf update raises the page protocol, the next turn or write command upgrades the
page in place, and older Leaf versions can no longer open it. Refusals explain conflicts.
Run `leaf page check`, with `--render` for widgets, after an update to catch breaking
changes.

## Page lifetime

Pages started inside an agent session default to `session` lifetime and stop when no live
session holds them. Running `leaf server start <page>` in a later session restores all
recorded state, so no warning is needed. Outside a session, new pages default to
`persistent` and run until `leaf server stop <page>`. Pass
`--lifetime session|persistent` to change lifetime without restarting. Because
`persistent` claims nothing, tell the user when handing one over that input reaches an
agent only if a session holds or claims the page. While a session's watcher runs, it
restarts crashed servers at the same URL.

Logs and revisions are never compacted. If history noticeably slows loads on a long-lived
page, act on pending user choices, carry open work and standing outcomes into a fresh
page's markup—widget state and threads do not transfer—link the old page for history,
serve the new one with the same lifetime, and close and stop the old one.

## Taking up a page from another session

1. Find it with `leaf page list`; closed pages are omitted though their directories
   remain.
2. Run `leaf server start <page>` to serve and claim it. If another live session holds it,
   take over with `leaf page claim <page>` once the user asks.
3. Read `leaf page state <page>` and `active.file` (`authoring-revisions.md`, "Read before
   editing").
