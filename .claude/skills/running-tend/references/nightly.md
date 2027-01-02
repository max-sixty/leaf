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

## What changed on screen

Small layout faults, such as a name off the middle of its row, mostly show in a picture
of the change that brought them in. They merge anyway and last for weeks, because
whoever makes or reviews a change looks for what it set out to do. Find them the night
they land.

`dev/leaf-dev stills --base <commit>`, given the commit the last successful nightly ran
on, crops each state that changed since then into a before and an after. Run it at the
default window and again with `--viewport phone --touch`, since many faults show only on a
phone. Give the after crops to fresh subagents that read nothing else, and ask each what
is placed, sized, clipped or aligned in a way its makers wouldn't have intended and a
person could notice.

They report most of the faults, along with more things that are as intended, so check
each one: measure it, and read the code and its history for a reason. The cause of a real
one is usually in a part that several surfaces share, or in a surface that draws its own
version of that part. Fix it there, since a patch to the one surface leaves the others
wrong. Put the night's fixes in one pull request, with before and after pictures.

## Skill file sizes

Check the sizes of skill markdown files so daytime PRs never hit hard compaction or
single-read ceilings without headroom:

- **Long-session `SKILL.md` files** (`.claude/skills/developing-leaf/SKILL.md`,
  `.claude/skills/running-tend/SKILL.md`, `skills/leaf/SKILL.md`): keep each at or
  below **18,000 bytes** (leaving ~2,000 bytes of headroom below Claude Code's
  20,000-character post-compaction re-attachment limit). When one crosses 18,000 bytes,
  move occasion-specific procedures into `references/` and open a PR.
- **Skill reference and instruction files** (`skills/**/*.md`, `.claude/skills/**/*.md`
  under `references/` or `instructions/`): keep each at or below **25,000 characters**
  (leaving 5,000 characters of headroom below single-read limits). When one crosses
  25,000 characters, trim or split it along a cohesive topic boundary, update
  `SKILL.md` routing and inbound citations, and open a PR. Exception:
  `.claude/skills/developing-leaf/references/glossary.md` is a single-file alphabetical
  lookup table consulted by search (already excluded from formatting in
  `oxfmt.config.ts`); keep it at or below 30,000 characters as one file rather than
  splitting it.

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
