# Nightly tasks

Leaf-specific checks for `/tend-ci-runner:nightly`.

## Issues waiting on a person

A pull request that settles an issue Tend assigned to a person sends Tend no event.
Each nightly run checks every open issue Tend assigned to a person (cause issues
included, skipping `backlog` and `etc`) against `main` and closes any that a merged
change settled — whether the person's change answered its question or any change
removed its cause — naming the change in a comment. This supplies the closing
authorization `/tend-ci-runner:nightly`, **Resolved issues**, leaves to repository
instructions.

## Regular maintenance

During the rolling survey, apply `.claude/skills/developing-leaf/references/removals.md`
to each reviewed file. Open an issue for the maintainer when a removal takes a feature
away; consolidate or delegate directly when behavior stays the same.

A note under `notes/` that no longer matches the code, such as one citing a function a
change renamed, usually describes a design that has since landed or been dropped. When
the survey or the review of recent commits finds such a note, decide for the note, or
for each stale section, whether it still holds research or a plan for a design not yet
built. Delete what describes shipped or abandoned work, point each citation of it at
the code or the commit that acted on it, and correct references only in what remains.

## Guides that have grown

Every agent who works in an area reads its guides whole, and each incident adds a
clause, until a guide is a list of cases. Rewriting it around the goals those clauses
share shortens it for all of them. Splitting it helps only the agents who can skip a
part.

So look at what the `AGENTS.md` files, skills, references and packages' `instructions/`
have gained since each was last rewritten, and weigh it by who reads them: root
`AGENTS.md` reaches every session. When one has outgrown its last rewrite, rewrite what
grew, unless another such rewrite still waits for the maintainer, who approves each.
Most nights none has.

Before dropping a rule, read the commit that added it, since the mistake it answers
still has to be prevented. Score the old and new text on situations from those commits
(`.claude/skills/developing-leaf/references/instruction-changes.md`, "Score an
instruction change"). The pull request gives the words before and after, the scores, and
the dropped rule likeliest to be missed.

An agent can lose the end of a long file without knowing, so some have a limit, and one
over it is brought under that night, whatever else waits. Where a rewrite isn't enough
or has to wait, move out what few readers need, and update routing and citations.

- **`SKILL.md` files that long sessions hold** (`developing-leaf`, `running-tend` and
  `skills/leaf/SKILL.md`): 18,000 bytes, as Claude Code cuts a skill off at 20,000
  characters after a compaction.
- **References and package instructions**: 25,000 characters, as one read can stop at
  30,000. `.claude/skills/developing-leaf/references/glossary.md`, which agents search,
  may reach 30,000 and stays one file.

## Model and harness releases

Keep Leaf's model defaults current across every harness and provider Leaf supports, and
surface upstream harness changes worth adopting or reacting to. Check recent releases
since the last successful `tend-nightly` run (skipping anything already covered in
issues or PRs), and note any source you could not read in the run summary.

Starting links (not exhaustive — follow provider model docs as needed):

- **Models**: [Claude Platform](https://platform.claude.com/docs/en/release-notes/overview),
  [OpenAI API](https://developers.openai.com/api/docs/changelog),
  [Gemini API](https://aistudio.google.com/docs/changelog.md)
- **Harnesses**: [Claude Code](https://github.com/anthropics/claude-code/blob/main/CHANGELOG.md),
  [Codex](https://github.com/openai/codex/releases) ([changelog](https://developers.openai.com/codex/changelog/)),
  [Antigravity](https://antigravity.google/docs/changelog.md),
  [Pi](https://github.com/earendil-works/pi/releases)

### Model defaults

Keep every configured model default in the repo (for example, eval pins in
`dev/arms.json` and harness inference defaults in
`server/agents/inference/`) on a current stable model that fits its role and
tier — quality, latency, cost, and availability. Look beyond the scan window for
already-stale defaults, and update the owning defaults rather than historical
references in prose or tests.

Open a PR for a clear same-tier successor; report cross-tier moves or material
tradeoffs instead of bumping automatically. Bump prospectively: verify the exact id
against the provider's docs, run the checks this runner can reach, and land without
waiting on harnesses or logins it lacks (downstream runs such as `publish-site`
validate the rest and return failures as CI reports). Keep comparison arms on matching
pins, regenerate Tend workflows when `.config/tend.yaml` changes, and follow
**Landing** in `../SKILL.md` for control-plane edits.

### Harness opportunities

When an upstream release introduces a concrete capability or breakage that materially
affects Leaf's harness integration, verify it against the affected code and open an issue with the upstream link,
impact, and proposed next step rather than implementing it during nightly. Keep the bar
high (routine fixes and speculative ideas stay out; roughly 5% of days qualify), and
record quiet runs only in the summary.
