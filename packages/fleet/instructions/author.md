Select `fleet` for a page that browses and switches between this machine’s other served Leaf pages. Its experimental `<lf-fleet>` widget places a live sidebar beside the selected page, shown in a frame.

Start or reuse a persistent Fleet page on any machine with Leaf installed:

```bash
leaf package run fleet start.py
```

Pass `--port PORT`, `--host NAME`, or `--page DIR` to match your setup. The script writes a minimal page under `${XDG_STATE_HOME:-~/.local/state}/leaf/pages/fleet` when none exists and starts it with `leaf server start --lifetime persistent`. It refuses to overwrite an existing `index.html` that does not contain `<lf-fleet>`, and re-running on an initialized Fleet page preserves any extra packages you added. Fleet always has an agent behind it: where no live session holds the page, the script starts one in the current directory that claims it (Claude Code, or `--harness codex` or `--harness antigravity`), and prints it as `agent`.

## Launch requests

Fleet's New session button sends a `launch` action on `lf-fleet`, asking you to start an agent session. Its `detail` holds the user's `prompt` and whichever of `repo`, `harness` (`claude-code`, `codex` or `antigravity`), `branch` and `model` they filled in. Start the session and leave the task itself to it:

1. Decide what they left out: the repository from the prompt's words, such as a path or the name of a repository on this machine, and the harness from the words, or else your own. Where you can't tell which repository they mean, ask in a thread on the widget rather than launching.
2. Pipe the action's own fields, with yours under them, to the launcher, which prints its result as JSON:

   ```bash
   leaf page events <page> \
     | jq -c --arg id <action id> --arg repo <repository> --arg harness <harness> \
       'select(.id == $id) | {repo: $repo, harness: $harness} + .detail' \
     | leaf package run fleet launch.py
   ```

3. Open a thread on the widget with the result: `leaf thread create <page> --element <widget id> --title "<the task in a few words>" --text "…"`. On `ok`, say which harness started the session, where (`cwd`) and its `session_id`; otherwise give the `error` and what would fix it, such as trusting the directory in Claude Code or opening the Codex or Antigravity app.

A started session stays started. Run a request again only once its error shows the harness refused it, such as an untrusted directory or a missing app, and you have fixed what you can; where the harness may have taken it before the error, as when its answer was lost, look for the session first (`claude agents`, or the Codex or Antigravity app).
