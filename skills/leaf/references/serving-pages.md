# Serving pages

Serve a page with `leaf server start`, which returns once it is up, rather than
`leaf server run`, which would hold your turn open. `leaf page claim <page>` holds a page
this session didn't serve. This reference covers offline export, host binding, Leaf
updates, lifetimes, and resuming a page.

## Exported files

When `$ARGUMENTS` asks for `--export`, build the page as a finished record,
reviewed as `page-checkpoints.md` says, then run `leaf page export <page> -o <file>` (see `--help`
for `--version` and `--draft`). Hand back the `file://` URL without starting a server
or waiting; write the file where the project keeps user files. Exporting a live page
does not end its loop, and a page with a live sample cannot be exported.

The default static export draws the page in the host's browser (as `page check --render`
needs) with widgets in their recorded state, every tab, under its name, and every deck card
shown one after another, disclosures openable, and images/fonts embedded, with no script
— small enough to attach, though controls do not respond. Add `--runtime` (~11 MB) when
the reader should operate controls such as a playground; recording new Leaf choices,
updates, and Undo still require a served page (though not an active agent).

**Privacy boundary**: An export omits all conversation records on screen and in its
source — no threads, attachments, tasks, plan, or version notes. Everything written into
the page markup or its bound data stays, so keep private context out of a page meant to
be shared.

## Address and authentication

For a new page with no service record yet, Leaf serves on `host` from
`~/.config/leaf/config.toml` (binding every interface as `--host` does), else the SSH
destination in an SSH session, else loopback. The URL's key (kept in a browser cookie)
covers every page on the machine, so sharing one page's URL gives access to all of them.
Leaf opens no public tunnel; binding beyond loopback exposes the port to that network.

A page keeps its host and port in its directory's service record, so restarting,
changing packages, and reviving keep the same URL. `--host` changes the hostname and
keeps the port. `--port` chooses a specific port, restarting a running server in place
when changed, and serving refuses if another listener already holds that port. Behind a
reverse proxy connecting over loopback, the server honors `X-Forwarded-Proto`,
`X-Forwarded-Host`, and `X-Forwarded-Prefix`; for path-mounted pages, the proxy must
strip the mount prefix and send `X-Forwarded-Prefix` (proxies that strip the prefix
without sending that header, such as `tailscale serve --set-path`, need one port per
page instead). A visible page holds `/api/news` open as a stream of its updates, so the
proxy must pass that answer through as it arrives; nginx does, since the server asks
it to with `X-Accel-Buffering: no`.

## Unreachable URLs and `--host`

When a server binds only loopback, `server start` notes that it does (`loopback-only`,
the default for non-SSH or background sessions without `host` configured). If you see it and
the user is not at this machine, ask for a reachable hostname or export the page.

Otherwise only the user can report an unreachable URL. Where it is on the address an SSH
session arrived at, as on a cloud machine behind NAT, offer them a forward to run on
their own machine: `ssh -N -L 127.0.0.1:PORT:ADDRESS:PORT HOST`, with the URL's port and
address and the HOST they connect to. While it runs, the URL opens there with
`127.0.0.1` in place of its address. Or restart in place on a hostname their browser can
reach (binds every interface; overlay-network hostnames work without local resolution;
in a container with a published port, the name of the machine running the container),
or export if no route works. `--host localhost` or a loopback address keeps the page on
this machine, or in this container, open to no network:

```bash
leaf server start <page> --host <reachable-name>
```

A user who always opens pages by the same name can set `host = "<reachable-name>"` once
in `~/.config/leaf/config.toml`.

## Leaf updates

A running server keeps the Leaf it started under until the holding session loads an
update, the harness updates its copy in place (Codex, Pi, Antigravity), or
`leaf server start` runs from another Leaf — restarting at the same URL and reloading
open tabs.

After a page protocol change, Leaf upgrades the page for the holding session at its next
turn or write command (read-only commands such as `leaf page state` leave it at the old
protocol), keeping its log and source. A page held by another live session, or
initialized by a newer Leaf, is refused with its recovery command. Run `leaf page check`
(with `--render` for page widgets) to catch schema or API changes after an update.
`page init` restarts a running server at the same URL when packages or protocol change
(a stopped server or dead holder stays stopped).

## Page lifetime

The first serve sets a page's lifetime (`--lifetime session` default vs `--lifetime
persistent`; see `leaf server start --help`). Session pages stop when no live session
holds them (terminal harness exit, or desktop Codex chat archived or deleted).
Persistent pages claim no session, prepare no agent delivery, and run until
`leaf server stop <page>` — tell the user when handing one over.

While the holding session's watcher runs, it restarts a dead enabled server at the
same URL. A server that dies while no watcher runs, as when the harness retires an idle
session's process, stays down until the watcher runs again or `leaf server start
<page>` restarts it. `leaf server stop <page>` disables the server while a watcher
keeps watching until `leaf page close <page>` (`page-checkpoints.md`, "Ending").

A page's event log and revisions are append-only and never compacted. If a long-running
persistent page accumulates enough history that loads or state reads become noticeably
slow, roll over to a fresh page directory at a clean boundary: act on or settle pending
user choices first, carry any still-needed outcomes and open work into the new page's
initial markup, and link the old page for history, since a fresh directory starts with an
empty log and does not carry over recorded widget state or open threads. Serve the new
page (`--lifetime persistent`, or `--alongside` if claiming it while this session still
holds the old page), hand the user its URL, then close and stop the old page
(`leaf page close` and `leaf server stop`).

## Resuming a persistent or foreign page

Resume a page from one session only:

1. Run `leaf page list` to find the page and check `session_name` and `session_alive`
   before claiming it.
2. Read `leaf page state <page>`, `active.file`, open questions and tasks, threads, and
   `measurement_lag` (`authoring-revisions.md`, "Read before editing").
3. Run `leaf page claim <page>` (add `--alongside` if this session already holds another
   page) to transfer ownership and prepare delivery without starting or stopping the
   server.
