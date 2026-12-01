# Nightly: model and harness releases

Keep Leaf's model defaults current and find upstream capabilities worth adopting.
Each nightly run, scan the
[Claude Platform release notes](https://platform.claude.com/docs/en/release-notes/overview),
[OpenAI API changelog](https://developers.openai.com/api/docs/changelog),
[Gemini API changelog](https://aistudio.google.com/docs/changelog.md),
[Claude Code changelog](https://github.com/anthropics/claude-code/blob/main/CHANGELOG.md),
[Codex releases](https://github.com/openai/codex/releases),
[Codex product changelog](https://developers.openai.com/codex/changelog/),
[Antigravity changelog](https://antigravity.google/docs/changelog.md), and
[Pi releases](https://github.com/earendil-works/pi/releases).
Read entries since the last successful `tend-nightly` run, with a day's overlap;
on the first run, read the past week. Report a source that cannot be read in the
run summary rather than treating it as having no changes. Search open and closed
issues and pull requests first, and skip changes already covered, adopted, or
declined.

## Model defaults

Compare the current defaults with each provider's current stable models
(including [Antigravity models](https://antigravity.google/docs/models.md) for
per-plan availability), even when a release predates the scan window. `MODELS`
in `dev/leaf_dev/arms.py` owns the eval agents, judges and simulated user;
`src/leaf/agents/inference/` owns each harness's cheap inference model; the
website adapter in `worker/leaf_website/` owns its hosted default; and
`.config/tend.yaml` owns Tend's. Change these owners, not model names
throughout the tree.

Prepare a pull request upgrading a default to its suitable stable successor,
preserving each role's purpose and weighing quality, latency and cost; a newer model
in a different tier is a candidate to evaluate, not an automatic replacement.
Bump prospectively: check the exact id against the provider's current models
page, run whatever eval or journey for the affected role the session can reach
(including grading when a judge changes), and land the bump without waiting on a
check that needs a harness or login the session lacks; the role's own runs after
landing, such as `publish-site`'s hosted journey, validate it, and a failure there
comes back as a CI report. Record the old and new models, upstream sources, the
validation that ran and the validation left to those runs, and keep model pins the
same across arms in a Leaf comparison. Regenerate Tend workflows from its config
when Tend's default changes, and follow **Landing** in `../SKILL.md` for changes
requiring the control-plane owner's approval. If a material tradeoff prevents a
bump, report what remains to establish.

## Harness opportunities

Look for concrete, material opportunities or incompatibilities in Leaf's current
code or agent workflow, including new capabilities that could simplify Leaf or
improve its user experience, and check the affected implementation and upstream
documentation before deciding. Releases touch Leaf's harness integration through
hooks, waking agents, background work, plugins, MCP and permissions, but a release
that mentions one does not by itself justify an issue.
Claude Code's `asyncWake` is the calibration example: a harness capability that
could improve Leaf's comment-to-agent wake loop warrants investigation. Routine
fixes, cosmetic changes, and speculative relevance do not. Expect a qualifying
finding on roughly 5% of days; this is a relevance threshold, not a quota or a reason
to withhold an important finding, and it does not limit model-default bumps.

For a qualifying finding, open an issue here rather than implementing it as part of
the scan. Include the upstream version or date and source link, the affected Leaf
code or workflow, the concrete benefit or breakage, and a proposed next step, and
distinguish confirmed behavior from an integration hypothesis. When nothing
qualifies, keep the result in the run summary; do not post a digest.
