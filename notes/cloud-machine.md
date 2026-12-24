# Building Leaf on a Claude cloud machine

As of December 2026, a Claude cloud machine (Ubuntu 24.04 as root, 4 CPUs, 15 GB of
memory) runs a builder's whole loop from a fresh clone: setup, lint, `pnpm run check`,
the Python tests, browser tests in Chromium and Firefox, `leaf-dev stills` and `probe`,
`leaf page check --render`, and authoring evals with Claude as author and judge.

Before building or testing, run `uv run --frozen leaf-dev setup`, which takes about two
minutes. Run the tests on the machine rather than in a `ci` workflow run, since every
session on the repository shares GitHub's runners.

## What a builder meets there

- **Browsers.** The network refuses Playwright's download host, so `leaf-dev setup` takes
  Chromium, Firefox and WebKit from Playwright's container image on `mcr.microsoft.com`,
  after printing Playwright's failed downloads.
- **Commands.** `wt` isn't installed, so a builder runs the commands that
  `.config/wt.toml` gives its aliases, such as
  `uv run pre-commit run -a --hook-stage manual` for `wt lint`. `gh pr` is refused, so the
  builder pushes a branch and someone opens its pull request from another machine.
- **A `claude` the builder starts itself**, as for a trial, joins the builder's own session
  if it inherits the session's variables. Start it with `env -i` and only `HOME`, `PATH`
  and `TERM`, which is enough for it to reach the model, plus the proxy and certificate
  variables (`HTTPS_PROXY`, `NO_PROXY`, `SSL_CERT_FILE` and the like) that its other tools
  need for the network. A new home asks for a theme and then whether to trust the
  folder, where the answer already chosen is "No, exit".
- **Other repositories.** The network refuses every GitHub repository but Leaf's. GitLab's
  projects and packages from PyPI and npm are open. GitLab's REST API gives merge requests
  and issues without a login but answers 401 for their comments, which its GraphQL API
  (`/api/graphql`) gives; its job logs sit on a host the network refuses.
- **A screen reader.** Orca runs under Xvfb, `openbox` and `dbus`, started with the
  system's Python (`/usr/bin/python3.12 /usr/bin/orca`), and `--debug-file` logs what it
  says. Firefox has to be started without Playwright's driver.
- **A bad connection.** The kernel has no `netem`. Put the browser in a network namespace
  of its own, behind a small relay that delays and drops packets.
- **Sound.** Firefox's audio and video test (`tests/journeys/test_render_export.py`)
  fails without a sound output. It passes once PulseAudio is started as the
  `test-firefox` job in `.github/workflows/ci.yaml` starts it.
- **Evals.** The fonts differ from a Mac's, so author and judge every page of a comparison
  on the same kind of machine. A run's output is too big to push whole: push its
  compressed report without `events.jsonl` and `observations.jsonl`.
- **Load.** Two agents at once each ran a 12-test browser file about as fast as one agent
  alone. With three, each run took about 70% longer.

## What stays on a Mac

- Changes to macOS's sandbox or to dual-stack IPv6, whose tests skip on the cloud
  machine, and anything in Safari or the iPhone simulator.
- Evals with Codex or Antigravity as author or judge, which need their sign-ins.
- Work that reads leaf.page, which the network refuses.
