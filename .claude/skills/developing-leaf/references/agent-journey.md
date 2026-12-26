# Run the agent journey

`uv run --project <root> leaf-dev journey run TARGET` runs one user's journey against a
real agent and times each step on the page server's clock. Its `--help` lists the
targets and options, and each target's module header lists its steps and the promises
it checks. A run spends the target's login. Add `--browser` when what the page shows
is part of the change.

The suite only stands in for each harness, and an installed session runs its harness's
copy of Leaf rather than this checkout (`server/agents/session-lifetime.md`, "Which Leaf runs
a session"). So run the journey on the harness a change touches:

- `claude-code` (`dev/ts/commands/_journey/claude-code.ts`): after a change to
  `hooks/hooks.json` or `hooks/claude-code.ts`, or in `server/agents/`, to
  `harnesses/claude-code.ts`, `hooks.ts`, `hook-transport.ts`, the watch between turns
  (`watch.ts`), what wakes it (`wakeInputs` in `delivery.ts`), `forks.ts` or
  `instructions.ts`. Add `--sandbox` after a change to `bridge.ts`, the "Sandboxes"
  settings in `skills/leaf/references/harnesses.md`, or what a `leaf` command needs from
  outside its page directory.
- `codex` (`dev/ts/commands/_journey/codex.ts`): after a change in `server/agents/` to
  `harnesses/codex.ts`, `codex.ts`, `codex-adapter.ts`, `codex-dialog.ts`, `hooks.ts`,
  `hook-transport.ts`, or a session's turn in `sessions.ts`. Add `--sandbox` for a
  change to `mcp.ts` there, the MCP server in `.codex-plugin/plugin.json`, or what a
  `leaf` command needs from outside its page directory.
- `pi` (`dev/ts/commands/_journey/pi.ts`): after a change to `hooks/pi.ts`, or in
  `server/agents/`, to `harnesses/pi.ts`, `hooks.ts`, or the watch between turns
  (`watch.ts`) and what wakes it (`wakeInputs` in `delivery.ts`).
- `antigravity` (`dev/ts/commands/_journey/antigravity.ts`): after a change to the root
  `hooks.json`, or in `server/agents/`, to `harnesses/antigravity.ts`, `hooks.ts` or
  `hook-transport.ts`. Add `--sandbox` for a change to Antigravity's sandbox guidance in
  `skills/leaf/references/harnesses.md`, `sandboxRemedy` (`server/platform/sandbox.ts`),
  or what a `leaf` command needs from outside its page directory.

For the website, `tests/AGENTS.md`, "Selecting checks", says which delivery
checks CI runs, and `worker/README.md`, "Local development", how to reproduce a Worker
or container failure. Only the `publish-site` workflow's journey against the deployed
release reads production.

To try a landed change in Codex, run the update command that `docs/how-it-works.html`
gives (`#machine-update`), start Codex again and trust Leaf's hooks, which it asks about
once after each update. After a change to
`hooks/codex.json` it asks again at the start after that, unless you run
`codex app-server daemon restart` after updating. Run no `leaf` from `~/.codex/leaf`,
since Codex would copy the `.venv` it makes.

To benchmark replies, run each harness's journey a few times, with and without
`--case working`, and tabulate the samples with `leaf-dev journey chart --replies`;
`leaf-dev logs response-times` measures retained pages and sorts each pickup's wait
by what ended it, which shows the waits only long real sessions have
(`dev/ts/lib/page-timings.ts`). The benchmark is the whole reply's time,
which `dev/ts/lib/reply-phases.ts` attributes to Leaf's delivery, commands and hooks,
the harness, the model's wait and generation, and the agent's other tools. Model time
varies widely from run to run, so compare a phase Leaf owns directly, and the whole
reply over enough runs to see past that spread.

To find out what happened to one message, on a real page or in a journey's evidence
directory, run `leaf-dev logs timeline PAGE --message ID`: it lays the page's log and
diagnostics beside the Claude Code session's transcript and debug log, so it shows
what came of the line fork, when Leaf handed the message to the session, and what the
session did meanwhile (`dev/ts/commands/_logs/timeline.ts`).
