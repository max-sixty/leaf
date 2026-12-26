### Person, 0 s after the request

Audit these GitHub workflows: what can each one write to, and which actions aren't pinned to a commit? I'll work through them one by one. Make it an HTML page I can open in my browser.

### Agent, 3 s after the request

I'll extract the structure mechanically first, then read the files that hold credentials.

### Agent, 53 s after the request

GitHub is reachable over git, so I can check what the opaque pinned actions actually write to, rather than guess from their names.

### Agent, 77 s after the request

`$/` is documented as resolving to the running commit, so it counts as pinned. A few last checks: the security review workflow, nested refs, and whether your files match public main.

### Agent, 86 s after the request

The public repo has the token broker's policy file, which decides what those exchanged tokens can really get. Reading that before writing the page.

### Agent, 240 s after the request

I have what I need. Building the page now.

### Agent, 324 s after the request

The page renders cleanly. One count needs correcting: the signing workflow signs binaries but doesn't write anywhere, so I'll state it separately.

### Agent, 331 s after the request

I've built the audit page: the decisions come first, then all 30 workflows, widest access first. Each one has a "Reviewed" tick that your browser remembers. I read the files but didn't run any workflows.

**Not pinned:** only `publish-pull-request-report.yml@main`, a workflow in the ruff repo itself. It's used six times across `ci.yaml`, `memory_report.yaml`, `ty-ecosystem-analyzer.yaml` and `typing_conformance.yaml`. No third-party action is unpinned.

**Write access:** 25 of the 30 can write to something outside their own run, one more can sign binaries, and four can do neither. The `permissions:` blocks hide most of this, because many jobs that look read-only request a separate write token from Astral's token broker at run time. Eight workflows can push code to a repository that way.

Your files match public ruff `main`, so I also read the broker's policy file there. These need your attention first:

1. **Leave the `@main` references as they are.** The broker only gives the PR-comment token to the `main` version, so pinning the references alone would stop the report comments. It also stops a PR from changing the code that runs with that token.
2. **The security review may not be able to post its findings.** `ci.yaml` calls it at a newer commit than the policy allows. It only posts when it finds something, so clean PRs wouldn't show a failure. Check a recent PR that had findings.
3. **Seven write-token rules don't name a branch.** Check that the `automations` and `release` environments only allow `main`. Otherwise, someone with push access could run a modified copy from a branch.

The page also covers unused permissions you can remove, and unpinned things that aren't actions, such as Docker base images.

I couldn't see branch protection, environment settings, or what the Cloudflare, R2, AWS and Azure credentials allow. The policy for the separate broker used by the docs, versions and notify workflows wasn't visible either.

Open it in your browser: `~/A/work/workflow-audit.html`
