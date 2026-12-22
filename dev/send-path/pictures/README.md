# A pick on a connection that dies without a word

Chromium, 1000 x 700 at 1x, in the same state on `main` and on this branch: 4 s and 20 s
after the pick, and once the network is back. `../pictures.py` takes them.

- `main-banner-4s.png`: nothing on screen says the pick is still on its way.
- `branch-banner-4s.png`: the same as main: the banner names only the agent, and the menu says the rest.
- `main-banner-20s.png`: still nothing, though the pick has gone nowhere.
- `branch-banner-20s.png`: the banner says the connection is lost and to keep the tab open so the pick saves.
- `main-banner-reconnected.png`: nothing says so, but the log is still empty and the pick is never sent.
- `branch-banner-reconnected.png`: the pick is in the log, and the arrow beside the question is its margin row.
- `main-menu-4s.png`: the menu says "Updates are saved." with an empty log.
- `branch-menu-4s.png`: the menu says "Updates are still being sent.".
- `main-menu-20s.png`: the menu says the page is closed.
- `branch-menu-20s.png`: the same words as main, with a red dot on the Leaf icon for the error the banner says.
- `main-menu-reconnected.png`: 90 s after the network came back the menu still says the page is closed, and the log is empty.
- `branch-menu-reconnected.png`: 1.4 s after the network came back the page had reconnected; the pick is in the log and the menu says "Updates are saved.".
