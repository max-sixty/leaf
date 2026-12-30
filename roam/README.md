# Leaf

Ask the main agent in a Pi Roam session to “Use Leaf to suggest three improvements
to this project, and do the one I pick.” The page opens in a Leaf pane beside the
conversation when you view Pi Roam on the same machine, and you can also open the
link in a browser tab. Pick an option or comment on a passage. The agent gets your
input between steps or wakes up if it has finished, and its revisions appear live.

## Install

Use Pi Roam 1.12, Bun 1.5 or later, and a local copy of Leaf on macOS or Linux.
From the root of that copy, with Pi Roam running:

```sh
mkdir -p ~/.config/pi/skills
ln -s "$PWD/skills/leaf" ~/.config/pi/skills/
pi-roam plugin install "$PWD/roam"
```

If you use the desktop app without the `pi-roam` command, add the `roam` folder on
the Plugins page instead. Keep the checkout in place. The skill link tells the
plugin which copy of Leaf to run. After updating it, apply plugin changes in Pi Roam.

Use a session working on **This device** with Work permission, Bash, and home folder
skills enabled. The plugin uses the existing Bash tool, not a second shell tool.
The terminal Pi extension is separate and isn't needed.

## Scope

- The session's worker watches its pages even if you close the Roam tab. Closing a
  Leaf page with `leaf page close` releases it and closes its port forward. Closing
  the pane or browser tab doesn't; reopen the pane from the session's `+` menu
  (**Leaf**).
- If the Pi server stops, open the session again to restart its worker and watch.
- Locally, Leaf serves each page on its own loopback port (a separate browser origin
  from Pi Roam) and permits framing for keyed links (`server/source/validation.md`).
- When Pi Roam is signed in to Radius with **Port forwards** enabled for the session,
  the plugin opens a private (`public: false`) forward for each live Leaf page so it
  embeds and opens from another device too, and closes the forward when the page
  closes or the worker stops.
- The plugin doesn't run background model calls for Leaf.

## Test

Run `dev/leaf-dev setup` at the repository root. With Chrome installed, run these
commands here with Node 26.15.1 or later:

```sh
npm install --ignore-scripts
npm run check
npm test
```

The test uses Pi Roam's test server, a scripted model, and real Leaf pages in
Chrome (both standalone and embedded in Pi Roam's Leaf pane). It doesn't install
the plugin in your Pi.
