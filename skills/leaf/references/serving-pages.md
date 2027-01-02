# Serving pages

Serve and hand over a page as `SKILL.md`, "Hand over the page", says, keeping the exact
keyed URL `leaf server start` prints. `leaf server start --help` and `leaf page export --help` give
the flags; this reference says when to use them and what the user should know.

## Copies

`leaf page export <page> -o <file>` makes a copy in one file, which doesn't follow
the page, sends you nothing and locks its controls. For a copy the user will tick off or
fill in as they go, add `--runtime` rather than writing a separate file: plain HTML
controls then work while it stays open, and Leaf's own choices stay locked. An iPhone
previews a file without running its scripts, and neither `<noscript>` nor
`@media (scripting: none)` applies there. Images and widgets drop out, and a link to
another part of the page asks to leave the preview. So use plain tick boxes, and keep what
needs a script, such as a count, `hidden` until the script shows it.

## For someone else

A page's link is for its user, on any of their devices. Anyone else who opens it reads
what the page asks the user and the words the user is still typing, and what they write
counts as the user's. So when the page is for a colleague to read or comment on, give the
user a copy to send as a file, even where they asked for a link, and tell them in a
sentence that the link would show the colleague those. Serve the page for a colleague
only if the user, told that, still asks for the link ("Unreachable URLs and `--host`").

With each copy, write the line or two the user can send with it: what it is, what you
need to know from its reader, and that they answer by replying to that message.

## Exported files

When `$ARGUMENTS` asks for `--export`, build the page as a finished record ("Check and
review" in `SKILL.md`), then run `leaf page export <page> -o <file>`, writing the file
where the project keeps user files. Hand back the `file://` URL without starting a
server or waiting. Exporting a live page does not end its loop, and a page with a live
sample cannot be exported.

The default export has no script, so its controls don't respond, and it shows every tab,
under its name, and every deck card one after another. Add `--runtime` (~5 MB) when the
reader should operate the controls, such as a playground, and will open the file in a
browser; "Copies" says what an iPhone's preview leaves out.
Neither file records a new choice; that needs a served page.

**Privacy boundary**: An export omits all conversation records on screen and in its
source — no threads, attachments, tasks, plan, or version notes. Everything written into
the page markup or its bound data stays, so keep private context out of a page meant to
be shared.

## Address and authentication

The URL's key, kept in a browser cookie, covers every page on the machine. The rest of
the URL is the page's own address, which the tab keeps and which opens the page again in
that browser. The host and port alone open the page there too. A user who sees "Key
required" needs the page's URL, which `leaf page list` prints. Leaf opens no public
tunnel.

A new page serves on the `host` set in `~/.config/leaf/config.toml`, else
on the address an SSH session arrived at, else on loopback. A name set there or with
`--host` opens the port on every interface, except that `localhost` or a loopback
address opens it to no network. An SSH address opens it only on the network the session
crossed. A page keeps its host and port across restarts, so its URL stays the same.

Behind a reverse proxy connecting over loopback, the server honors `X-Forwarded-Proto`,
`X-Forwarded-Host` and `X-Forwarded-Prefix`. A proxy that mounts pages by path must
strip the prefix and send `X-Forwarded-Prefix`. One that strips it without that header,
such as `tailscale serve --set-path`, needs a port for each page (`--port`). A visible
page holds `/api/stream` open as a stream of its updates, so the proxy must pass that
answer through as it arrives; nginx does.

## Unreachable URLs and `--host`

A URL on `127.0.0.1` opens only in a browser on this machine, which a user sitting at it
needn't be told, and one on another address opens only where the network reaches it.

Where a URL that doesn't load is on the address an SSH session arrived at, offer the user a
forward to run on their own machine, with PORT and ADDRESS from the URL:
`ssh -N -L 127.0.0.1:PORT:ADDRESS:PORT HOST`. While it runs, the URL opens there with
`127.0.0.1` in place of its address.

Or restart with `leaf server start <page> --host <name>` and a name their browser can
reach. That opens every Leaf page this computer serves to that network, where anyone who
gets the link can read them all and act on them as the user, so ask first. An
overlay-network name works even where this machine
can't resolve it, and a container with a published port takes the name of the machine
that runs it. Export the page if no route works.

A user who always opens pages by the same name can set `host = "<reachable-name>"` once
in `~/.config/leaf/config.toml`.

## Claude cloud sessions

A browser can't reach the machine a Claude Code cloud session runs on, unless both join
the user's Tailscale network. The user sets that up once, in an environment for sessions
that serve pages:

1. In Tailscale's [access controls](https://console.tailscale.com/admin/acls/file), add
   `"tagOwners": {"tag:leaf": ["autogroup:admin"]}`, and change `"src": ["*"]` to
   `"src": ["autogroup:member"]` in the rule that allows everything. The user's devices
   can then open pages on a cloud machine, which can reach none of them.
2. In [trust credentials](https://console.tailscale.com/admin/settings/trust-credentials),
   generate an OAuth credential with write access to auth keys and the tag `tag:leaf`.
3. In the environment's settings at [claude.ai/code](https://claude.ai/code), keep
   network access limited with package managers allowed, add `*.tailscale.com` to the
   allowed domains, set the variable `TS_AUTHKEY` to the credential's client secret, and
   make this the setup script. Claude may ask the user to sign in again before it saves,
   and **Done** in the variables box saves nothing until **Save changes**. Its warning
   against secrets there is about others who use the environment. Anyone who reads this
   secret can add machines to the user's network, but only as `tag:leaf`, which reach
   none of the user's devices.

   ```bash
   set -o pipefail
   curl -fsSL https://raw.githubusercontent.com/max-sixty/leaf/main/skills/leaf/scripts/claude-cloud.sh | bash
   ```

A session started there has Leaf installed, and the links it gives open on the user's
devices while the session's machine runs. The machine stops about five minutes after the
session's last work. Once a message to the session starts it again, the agent can serve
its pages at the same links.

## Leaf updates

A running server keeps the Leaf it started under, and goes on taking the user's input,
until the holding session's next prompt after an update or a `leaf server start` from
another Leaf restarts it at the same URL and reloads open tabs. A prompt leaves the
server of a page the user has on screen until a later prompt finds it out of sight. To
have the page use something only the newer Leaf has, run `leaf server start <page>`. In
Codex, a prompt restarts a server only once the user has trusted the updated hooks. No
prompt restarts a page no session holds, so run `leaf server start <page>` for a
persistent one.

After a page protocol change, Leaf upgrades the page for the holding session at its next
turn or write command, keeping its log and source; a read-only command such as `leaf
page state` doesn't. A page whose log the new Leaf can't read has to be made again, and
the refusal says how. Leaf won't upgrade a page that another live session holds, that a
newer Leaf initialized, or whose session's hooks run an older Leaf, and prints the
recovery command. Run `leaf page check` after an update (with `--render` for page
widgets) to catch schema or API changes. `page init` also restarts a running server at
the same URL, when it changes the page's packages or protocol.

## Page lifetime

In an agent session, a new page starts with `session` lifetime, and later starts keep the
lifetime it has. Outside one, a start leaves a running server's lifetime alone and
otherwise serves the page as `persistent`. A `session` page stops when no live session
holds it, and `leaf server start <page>` in a later session brings it back with all that
was recorded on it, so a user needn't be warned that it stops. A `persistent` page runs
until `leaf server stop <page>`.

`--lifetime session` or `--lifetime persistent` changes a page's lifetime without
restarting a running server. `session` claims the page, so it needs an agent session.
`persistent` claims nothing, so the page's input reaches an agent only if a session already
holds the page or claims it later. Tell the user when you hand one over.

While the holding session's watcher runs, it restarts a dead enabled server at the
same URL. A server that dies while no watcher runs, as when the harness retires an idle
session's process, stays down until the watcher runs again or `leaf server start
<page>` restarts it.

A page's log and revisions are never compacted. If a long-running page's history makes
loads noticeably slow, start a fresh page. Act on the user's pending choices first. Then
write the outcomes still needed and the open work into the new page's markup, since
recorded widget state and threads don't carry over. Link the old page for its history,
serve the new one with the same lifetime, and close and stop the old one.

## Taking up a page from another session

1. Run `leaf page list` to find the page. It leaves out a page its session closed, whose
   directory is still there.
2. Run `leaf server start <page>`, which serves the page and claims it. If another live
   session holds it, that is refused: once the user asks for the page here, take it over
   with `leaf page claim <page>`.
3. Read `leaf page state <page>` and the file `active.file` names
   (`authoring-revisions.md`, "Read before editing").
