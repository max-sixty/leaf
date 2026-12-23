# Serving pages

`leaf server start --help` and `leaf page export --help` give the flags; this reference
says when to use them and what the user should know.

## A reader the address doesn't reach

A URL on `127.0.0.1` opens only in a browser on this machine, which a user sitting at it
needn't be told, and one on another address opens only where the network reaches it.

When the user will read the page where its URL doesn't open, as on their phone, ask
once, as you give them the URL, whether to open it to their network. Say that the link
opens every Leaf page this computer serves to a network, not only this one, so anyone who
gets it there can read them all and act on them as the user. On a yes, run
`leaf server start <page> --host <name>`, with this computer's name on that network, and
give them the new URL in chat. Until then, once the page is ready, give them a copy to
read.

For anyone else, say that you can make a copy, and make it only once the user asks,
since the page will change before then. When nobody will be there to ask, as with a
scheduled report, make it at the first handoff:

```bash
leaf page export <page> --draft -o <file>
```

The copy is one file that opens on a phone or a computer, and prints. It needs no
connection unless the page loads something from another site. It keeps nothing done in
it, such as a pick or a ticked box, so the user makes their choices on the page first.
It doesn't follow the page: say so, and make a new one when a change matters to whoever
reads it. Send the user the file if your harness can. Otherwise write it where they can
get it from the device they're on.

When the user reads a copy, ask them in the chat what the page would ask.

## Exported files

When `$ARGUMENTS` asks for `--export`, build the page as a finished record, reviewed and
stamped (`page-checkpoints.md`, "Review a record"), then run
`leaf page export <page> -o <file>`, writing the file where the project keeps user files.
Hand back the `file://` URL without starting a server or waiting. Exporting a live page does
not end its loop, and a page with a live sample cannot be exported.

The default export has no script, so its controls don't respond, and it shows every tab,
under its name, and every deck card one after another. Add `--runtime` (~15 MB) when the
reader should operate the controls, such as a playground, and will open the file in a
browser. An iPhone opens a file in a preview that runs no script, and there a
`--runtime` file lacks its images and whatever a script draws, which can be the part the
reader needs. Neither file records a new choice; that needs a served page.

**Privacy boundary**: An export omits all conversation records on screen and in its
source — no threads, attachments, tasks, plan, or version notes. Everything written into
the page markup or its bound data stays, so keep private context out of a page meant to
be shared.

## Address and authentication

The URL's key, kept in a browser cookie, covers every page on the machine. Leaf opens no
public tunnel. A new page serves on the `host` set in `~/.config/leaf/config.toml`, else
on the address an SSH session arrived at, else on loopback. A name set there or with
`--host` opens the port on every interface, except that `localhost` or a loopback
address opens it to no network. An SSH address opens it only on the network the session
crossed. A page keeps its host and port across restarts, so its URL stays the same.

Behind a reverse proxy connecting over loopback, the server honors `X-Forwarded-Proto`,
`X-Forwarded-Host` and `X-Forwarded-Prefix`. A proxy that mounts pages by path must
strip the prefix and send `X-Forwarded-Prefix`. One that strips it without that header,
such as `tailscale serve --set-path`, needs a port for each page (`--port`). A visible
page holds `/api/news` open as a stream of its updates, so the proxy must pass that
answer through as it arrives; nginx does.

## Unreachable URLs and `--host`

Where a URL that doesn't load is on the address an SSH session arrived at, offer the user a
forward to run on their own machine, with PORT and ADDRESS from the URL:
`ssh -N -L 127.0.0.1:PORT:ADDRESS:PORT HOST`. While it runs, the URL opens there with
`127.0.0.1` in place of its address.

Or ask, as "A reader the address doesn't reach" says, and restart with `--host` and a
name their browser can reach: an overlay-network name works even where this machine
can't resolve it, and a container with a published port takes the name of the machine
that runs it. Export the page if no route works.

A user who always opens pages by the same name can set `host = "<reachable-name>"` once
in `~/.config/leaf/config.toml`.

## Leaf updates

A running server keeps the Leaf it started under, and goes on taking the user's input,
until the holding session's next prompt after an update or a `leaf server start` from
another Leaf restarts it at the same URL and reloads open tabs. In Codex, a prompt does
that only once the user has trusted the updated hooks. No prompt restarts a page no
session holds, so run `leaf server start <page>` for a persistent one.

After a page protocol change, Leaf upgrades the page for the holding session at its next
turn or write command, keeping its log and source; a read-only command such as `leaf
page state` doesn't. A page whose log the new Leaf can't read has to be made again, and
the refusal says how. Leaf won't upgrade a page that another live session holds, that a
newer Leaf initialized, or whose session's hooks run an older Leaf, and prints the
recovery command. `page init` also restarts a running server at the same URL, when it
changes the page's packages or protocol.

## Page lifetime

The first serve sets a page's lifetime. A session page, the default, stops when no live
session holds it, and `leaf server start <page>` in a later session brings it back with
all that was recorded on it, so a user needn't be warned that it stops. A page served
with `--lifetime persistent` runs until `leaf server stop <page>`. That start claims
nothing, so the page's input reaches an agent only if a session already holds the page
or claims it later. Tell the user when you hand one over.

While the holding session's watcher runs, it restarts a dead enabled server at the
same URL. A server that dies while no watcher runs, as when the harness retires an idle
session's process, stays down until the watcher runs again or `leaf server start
<page>` restarts it.

A page's log and revisions are never compacted. If a long-running page's history makes
loads noticeably slow, start a fresh page. Act on the user's pending choices first. Then
write the outcomes still needed and the open work into the new page's markup, since
recorded widget state and threads don't carry over. Link the old page for its history,
serve the new one with the same lifetime, and close and stop the old one.

## Resuming a persistent or foreign page

Resume a page from one session only:

1. Run `leaf page list` to find the page and check `session_name` and `session_alive`
   before claiming it.
2. Read `leaf page state <page>` and the file `active.file` names
   (`authoring-revisions.md`, "What the file doesn't show").
3. Run `leaf page claim <page>`, with `--alongside` if this session already holds another.
