# Building Leaf on a Claude cloud machine

As of December 2026, a Claude cloud machine (Ubuntu 24.04 as root, 4 CPUs, 15 GB of
memory) runs a builder's whole loop from a fresh clone: setup, lint, `pnpm run check`,
the Python tests, browser tests in Chromium and Firefox, `leaf-dev stills` and `probe`,
`leaf page check --render`, and authoring evals with Claude as author and judge.

## What a builder meets there

- **Browsers.** The network refuses Playwright's download host but allows its container
  image, `mcr.microsoft.com/playwright:v<version>-noble`, at the Playwright version that
  `uv.lock` pins. The image's last three layers hold Chromium, Firefox and WebKit under
  `ms-playwright/`. Once they are unpacked where Playwright looks for its browsers,
  `leaf-dev setup` succeeds.
- **Proxy.** A test that requests `[::1]` goes through the machine's proxy unless
  `NO_PROXY` is set as the `cloud` alias in `.config/wt.toml` sets it.
- **Commands.** `wt` isn't installed, so a builder runs the commands that
  `.config/wt.toml` gives its aliases. `gh pr` is refused, so the builder pushes a branch
  and someone opens its pull request from another machine.
- **Approval prompts.** Claude Code asks before some commands, such as `rm` with a
  wildcard, `rm` of a file directly under `/`, or `sed` on a tool result saved under
  `~/.claude`. Nobody is there to answer and `timeout` doesn't end the wait, so the
  builder stops without telling whoever started it. A builder avoids these prompts by
  deleting a whole, literal path inside the checkout, and by reading a saved tool result
  with the Read tool.
- **Sound.** Firefox's audio and video test (`tests/journeys/test_render_export.py`)
  fails without a sound output. It passes once PulseAudio is started as the
  `test-firefox` job in `.github/workflows/ci.yaml` starts it.
- **Load.** Two agents at once each ran a 12-test browser file about as fast as one agent
  alone. With three, each run took about 70% longer.

## What stays on a Mac

- Changes to macOS's sandbox or to dual-stack IPv6, whose tests skip on the cloud
  machine, and anything in Safari or the iPhone simulator.
- Evals with Codex or Antigravity as author or judge, which need their sign-ins.
- Work that reads leaf.page, which the network refuses.
- Work that needs someone to approve a command or answer a question partway.
