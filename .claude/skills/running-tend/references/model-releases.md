# Nightly: model and harness releases

Keep Leaf's model defaults current across every harness and provider Leaf
supports, and surface upstream harness changes worth adopting or reacting to.
Check recent releases since the last successful `tend-nightly` run (skipping
anything already covered in issues or PRs), and note any source you could not
read in the run summary.

Starting links (not exhaustive — follow provider model docs as needed):

- **Models**: [Claude Platform](https://platform.claude.com/docs/en/release-notes/overview),
  [OpenAI API](https://developers.openai.com/api/docs/changelog),
  [Gemini API](https://aistudio.google.com/docs/changelog.md)
- **Harnesses**: [Claude Code](https://github.com/anthropics/claude-code/blob/main/CHANGELOG.md),
  [Codex](https://github.com/openai/codex/releases) ([changelog](https://developers.openai.com/codex/changelog/)),
  [Antigravity](https://antigravity.google/docs/changelog.md),
  [Pi](https://github.com/earendil-works/pi/releases)

## Model defaults

Keep every configured model default in the repo (for example, eval pins in
`dev/leaf_dev/arms.py` and harness inference defaults in
`src/leaf/agents/inference/`) on a current stable model that fits its role and
tier — quality, latency, cost, and availability. Look beyond
the scan window for already-stale defaults, and update the owning defaults
rather than historical references in prose or tests.

Open a PR for a clear same-tier successor; report cross-tier moves or material
tradeoffs instead of bumping automatically. Bump prospectively: verify the exact
id against the provider's docs, run the checks this runner can reach, and land
without waiting on harnesses or logins it lacks (downstream runs such as
`publish-site` validate the rest and return failures as CI reports). Keep
comparison arms on matching pins, regenerate Tend workflows when
`.config/tend.yaml` changes, and follow **Landing** in `../SKILL.md` for
control-plane edits.

## Harness opportunities

When an upstream release introduces a concrete capability or breakage that
materially affects Leaf's harness integration (for example, Claude Code's
`asyncWake` for the wake loop), verify it against the affected code and open an
issue with the upstream link, impact, and proposed next step rather than
implementing it during nightly. Keep the bar high (routine fixes and speculative
ideas stay out; roughly 5% of days qualify), and record quiet runs only in the
summary.
