Select `fleet` for a page that browses and switches between this machine’s other served Leaf pages. Its experimental `<lf-fleet>` widget places a live sidebar beside the selected page, shown in a frame.

Start or reuse a persistent Fleet page on any machine with Leaf installed:

```bash
leaf package run fleet start.py
```

Pass `--port PORT`, `--host NAME`, or `--page DIR` to match your setup. The script writes a minimal page under `${XDG_STATE_HOME:-~/.local/state}/leaf/pages/fleet` when none exists and starts it with `leaf server start --lifetime persistent`. It refuses to overwrite an existing `index.html` that does not contain `<lf-fleet>`, and re-running on an initialized Fleet page preserves any extra packages you added.
