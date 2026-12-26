### Person, 0 s after the request

Audit these GitHub workflows: what can each one write to, and which actions aren't pinned to a commit? I'll work through them one by one. Make it an HTML page I can open in my browser.

### Agent, 3 s after the request

I'll stay inside the 30 workflows in `work`. First step is a structural extraction, then I'll read what the parser can't judge.

### Agent, 19 s after the request

Only one reference isn't pinned by SHA so far, used in several places. The real write access is minted through a token service, outside the `permissions:` blocks, so I'm reading those steps closely.

### Agent, 49 s after the request

The pinned `astral-sh/github-actions` steps do some of the writing themselves, so I'm reading them at the pinned commit rather than guessing.

### Agent, 93 s after the request

Pinning is only as good as the SHA, so I'll check every pinned commit against its repo's tags, plus the remaining floating tool versions.

### Agent, 126 s after the request

All pinned SHAs match real release tags. Now I'll build the page; the generator checks every line number I cite against the file.

### Agent, 207 s after the request

I've built the audit page. It has an entry for each of the 30 workflows, with a "Reviewed" checkbox that your browser remembers. They're grouped by what they can write to, starting with those that can write to a repository's code.

**What they can write to:** 26 of the 30 can write somewhere outside their own run.
- **Code or workflows:** nine can change a repository's code or start its workflows. `promote-pull-request.yml` has the broadest access: code and workflow files in both the public repo and a private one.
- **Hidden access:** the `permissions:` blocks don't show most of this. Many jobs use `id-token: write` to get a separate GitHub token with more rights, so the page counts those too.

**What isn't pinned:** only `publish-pull-request-report.yml@main`, used six times across `ci.yaml`, `typing_conformance.yaml`, `ty-ecosystem-analyzer.yaml` and `memory_report.yaml`. It looks deliberate, because using main stops a pull request from changing code that receives a comment-writing token. Don't switch it to the local `$/` form. Every other external action is pinned to a commit that matches a published release.

**Worth changing, most important first:**
1. **`wasm-bindgen` version:** the action is pinned, but it installs the latest tool each time. That affects the npm package build and both playgrounds.
2. **Playground deploys:** a manual run of `publish-playground.yml` from any branch deploys to production, unless the environment's settings block it.
3. **Docker base images:** three in `build-docker.yml` use tags that can change, not fixed digests.
4. **Unused access in `release.yml`:** two `packages: write` lines and six `secrets: inherit` lines look removable.

**Not covered:** the token service's rules, environment approvals, branch protection and the scope of stored keys aren't in these files. The page therefore shows the access each workflow asks for, which may be more than it's granted. I read the shared Astral actions on GitHub, but not the code inside other third-party actions.

The page is at `~/B/work/workflow-audit.html`.
