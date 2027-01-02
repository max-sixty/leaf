# Serving pages

Serve and hand over pages per `SKILL.md`, "Hand over the page", always keeping the exact
keyed URL from `leaf server start`. Run `leaf server start --help` or
`leaf page export --help` for flags.

## Copies

`leaf page export <page> -o <file>` bundles the page into one standalone HTML file. It
does not follow the live page, takes no answers, and cannot export a page with a live
sample. A question's options read as content there, with its picks marked, and "This page
isn’t live." stands under each one still open.

- **Default export**: carries no script, locks the controls that need one, and expands every
  tab and deck card sequentially so everything reads in one scroll.
- **`--runtime`** (~5 MB): when the reader should operate client-side controls (such as
  plain HTML controls or playgrounds) in a real browser, add `--runtime` rather than
  writing a separate file.
- **iPhone preview caveat**: iOS file previews block scripts without triggering
  `<noscript>` or `@media (scripting: none)`, and prompt on in-page links. A `--runtime`
  file loses its widgets and images there, and a default export keeps them but locks its
  checkboxes. For a checklist, use plain checkboxes and `--runtime`, and keep
  script-driven elements such as counts `hidden` until script reveals them.
- **When `$ARGUMENTS` asks for `--export`**: finish checks (`SKILL.md`, "Check and
  review"), export into the project's user-files location, and return the `file://` URL
  without starting a server or waiting. Exporting a live page does not end its session.
- **Linked files**: a link to a bound file (`/files/ID`) needs the page's server, so a copy
  locks it. Send the file beside the copy.
- **Privacy**: exports strip all conversation records—threads, attachments, tasks, plan,
  and version notes—but keep the user's picks and edits and everything in page markup and
  bound data, so remove private context before sharing.

## For someone else

Whoever holds a page's link can read every Leaf page this machine serves, with its
questions, threads and unsent words, and act as the user. So when someone else will read
a page or comment on it, give the user a file to send, even where they asked for a link,
and with it the line or two to send, which says they can just reply in their own words.
Someone who reads or comments gets a copy. For people who are to answer set questions,
write a small HTML file. Until its script runs, it is plain text, with no box or button
around an answer: the questions, and a line asking for the answers in a reply. Its
script then gives them answers to tap and a button that writes the message they send
back, with their name in it (“iPhone preview caveat”). The user still has a page of
their own, to check the questions before they go out and see the answers you add as they
come back.

## Address and authentication

The URL's key sets a browser cookie valid for every Leaf page on this machine. Once set,
the bare URL or host and port reopens the page. If the user sees “Key required”, send the
`user_url` from `leaf page list`. Leaf opens no public tunnel.

A new page binds to `host` in `~/.config/leaf/config.toml`, else the address an SSH
session arrived at over a private network, on that network only, else loopback. A hostname set there or with `--host` listens on every interface,
except that `localhost` or a loopback address opens it to no network. Pages retain their
host and port across restarts so URLs stay stable. `leaf server start` and
`leaf page list` give the user's link, with `127.0.0.1` in place of an address that their
computer can't reach over your session's connection. A program on this machine uses
`local_url` from `leaf page list`.

Behind a loopback reverse proxy, Leaf honors `X-Forwarded-Proto`, `X-Forwarded-Host`, and
`X-Forwarded-Prefix`. Path-mounting proxies must strip the prefix and send
`X-Forwarded-Prefix`; proxies that cannot, such as `tailscale serve --set-path`, must serve
each page at the root of its own port. Ensure the proxy streams `/api/stream` without
buffering, as nginx does.

## Unreachable URLs and `--host`

- **SSH or a container**: where the user's browser may be on another computer, or outside
  your container, `leaf server start` says what opens the page there. Say so in the
  message that gives the link. Run `leaf server start` again if the user has moved, such
  as from the office to home: it answers for your session's connection now. A Claude Code
  that started before the move, as in `tmux`, still has the old one.
- **Change host**: where no tunnel will do, restart with
  `leaf server start <page> --host <reachable-name>`. Overlay names work even if
  unresolved locally, and a container with a published port uses its host's name. Ask
  first, because anyone on that network with the link can then use it ("For someone
  else"). Users with a permanent host can set `host = "<reachable-name>"` in
  `~/.config/leaf/config.toml`. Export if no route works.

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
   OAuth client secret, and set the setup script below. Note that Claude may ask the user
   to sign in again before saving, **Done** in the variables box does not save until
   **Save changes**, and its warning against secrets refers to others who share the
   environment. Anyone reading `TS_AUTHKEY` can add machines to the network only as
   `tag:leaf`, which cannot reach the user's devices.

   ```bash
   set -o pipefail
   curl -fsSL https://raw.githubusercontent.com/max-sixty/leaf/main/skills/leaf/scripts/claude-cloud.sh | bash
   ```

Pages stay reachable while the cloud machine runs. It stops about five minutes after idle,
and a new message wakes it so the agent can serve its pages at the same links.

## Leaf updates

Running servers keep their starting Leaf version, and go on taking the user's input, until
restarted—on the holding session's next prompt when the page is not on screen, or via
`leaf server start <page>`. Run `leaf server start <page>` directly to pick up new
features or restart a persistent page; Codex waits until updated hooks are trusted.

When a Leaf update raises the page protocol, the next turn or write command upgrades the
page in place, and older Leaf versions can no longer open it. Where Leaf refuses
instead—as for a page whose log it can't read, that another live session holds, or that a
later Leaf saved—the refusal says what to do. Run `leaf page check` after an update to
catch breaking changes.

## Page lifetime

In an agent session, a new page starts with `session` lifetime and later starts keep its
current lifetime; it stops when no live session holds it, and running
`leaf server start <page>` later restores all recorded state, so no warning is needed.
Outside a session, a start leaves a running server's lifetime alone and otherwise serves
as `persistent`, running until `leaf server stop <page>`. Pass
`--lifetime session|persistent` to change lifetime without restarting: `session` claims
the page and needs an agent session, whereas `persistent` claims nothing, so tell the user
when handing one over that input reaches an agent only if a session holds or claims the
page. While the holding session's watcher runs, it restarts a dead enabled server at the
same URL; a server that dies with no watcher running stays down until the watcher runs
again or `leaf server start <page>` restarts it.

Logs and revisions are never compacted. If history noticeably slows loads on a long-lived
page, act on pending user choices, carry open work and standing outcomes into a fresh
page's markup—widget state and threads do not transfer—link the old page for history,
serve the new one with the same lifetime, and close and stop the old one.

## Working on a page another session holds

The user's input goes to the session that holds the page, and the page shows only the work
any other session declares. So before you start your part, open a task for it there with
`--status running` (`SKILL.md`, "Author the page"), write its line anew within every 15
minutes, which is how long a line counts, and end the task when the part is up.

## Taking up a page from another session

1. Find it with `leaf page list`. It leaves out closed pages. Its `closed` counts those in
   the directory it names, and one kept in a project stands in that project's `.leaf/`.
2. Run `leaf server start <page>` before any other work. It serves the page and claims it
   from any session the user has closed, though `leaf page list` shows that session as
   `session_alive`, since a comment can still wake it. It refuses where the other session
   is still open: tell the user so, and take the page with `leaf page claim <page>` once
   they want it here.
3. Read `leaf page state <page>` and `active.file` (`authoring-revisions.md`, "Read before
   editing").
