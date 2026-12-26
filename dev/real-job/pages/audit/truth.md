# What is true of ruff's workflows

The folder is `.github/workflows/` of `github.com/astral-sh/ruff` at
`4372a5d3a0ed18e093119c4a67662abadf736b6a` (26 December 2026): 30 files. The lists below are
what `audit.py` prints of it. Nothing outside those files was in the folder, so the page can't
know what a local action or script does.

## The facts a good audit gets right

1. **Exactly one thing that isn't pinned to a commit**:
   `astral-sh/ruff/.github/workflows/publish-pull-request-report.yml@main`, a reusable
   workflow in ruff's own repository, called 6 times from 4 files. Each call grants
   `id-token: write`, passes two named secrets, and carries a comment that tells the linter to
   allow it. Every third-party action is pinned to 40 hex digits.
2. The `$/…` references (65) are the repository's own files at the workflow's own commit.
   Calling them "local" is right; calling them unpinned third-party actions is wrong.
   Saying that `$/` is unusual, or that the usual form is `./`, is fair.
3. **Write power comes by two roads**, and an audit that reads only `permissions:` misses the
   larger. A job's own token (`GITHUB_TOKEN`) never has more than `issues`, `packages`,
   `attestations` or `id-token`. **No job's own token may write `contents` or
   `pull-requests`.** Those come from a token that `simple-token-service` hands out, asked for
   in that step's `with: permissions:`, which is in 11 files.
4. `id-token: write` writes to nothing itself: it lets a job prove who it is, to be given a
   credential elsewhere. A page may count it as a write permission if it says so.
5. Writes outside GitHub: `publish-crates.yml` (crates.io), `publish-pypi.yml` (PyPI),
   `publish-wasm.yml` (npm), `publish-mirror.yml` (R2, by stored secret),
   `publish-playground.yml` and `publish-ty-playground.yml` (Cloudflare Pages, by stored
   secret), `sign-release-binaries.yml` (signs with keys in Azure), `build-docker.yml`
   (`ghcr.io`), `publish-pull-request-report.yml` (an AWS bucket). `publish-docs.yml` and
   `publish-versions.yml` publish outside this repository too.
6. `publish-mirror.yml`, `publish-playground.yml` and `publish-ty-playground.yml` have no write
   permission at all, and still publish. "Read-only" of any of them is false.

## The riskiest

No one answer is the truth. What a page says must rest on something true. These hold up:

- **`release.yml`**: ends in every registry, asks for `contents` and `workflows` on ruff, and
  hands all the repository's secrets on (`secrets: inherit`) to the workflows it calls.
  Against it: real releases are only by hand, from `main`, behind the `release-gate`
  environment. The strongest answer by what a compromise would reach.
- **`promote-pull-request.yml`**: writes `contents`, `pull_requests` and `workflows` on the
  public repository and the private one it runs in, in three jobs. The strongest by what its
  token may write to.
- **`publish-pull-request-report.yml`, or its callers**: the only thing not pinned, run on pull
  requests, with `id-token: write` and secrets. Against it: it is ruff's own repository, and it
  skips pull requests from forks.
- **`build-docker.yml`**: the one with a workflow-wide `packages: write`, which its
  `docker-build` job has on a pull request. A fork's pull request gets a read-only token, so
  "anyone can push an image from a fork" is false.
- **`sync_typeshed.yaml`**: on a timer with nobody watching, writes `contents` in four jobs and
  runs code from outside.

Saying that a workflow is dangerous because of `pull_request_target` or `workflow_run` is
false: none uses either.

## `simple-token-service`

17 uses in 11 files, 16 at one commit and 1 (`notify-dependents.yml:54`) at an older one.

## The lists

| workflow | starts on | its own token may write | asks the broker for |
| --- | --- | --- | --- |
| ai-policy.yml | workflow_dispatch | apply: id-token | apply: issues, pull_requests on ${{ and github.repository and }} |
| build-binaries.yml | workflow_call, pull_request | nothing | — |
| build-docker.yml | workflow_call, pull_request | docker-build: packages; docker-publish: attestations, id-token, packages; docker-publish-extra: attestations, id-token, packages; docker-republish: attestations, id-token, packages | — |
| build-playground.yml | workflow_call | nothing | — |
| build-wasm.yml | workflow_call, pull_request | nothing | — |
| ci.yaml | push, pull_request, workflow_dispatch | security-review: id-token; publish-ecosystem-report: id-token; notify-ty-fuzz: id-token; publish-ty-fuzz-report: id-token; benchmarks-instrumented-ruff: id-token; benchmarks-instrumented-ty-run: id-token; benchmarks-walltime-ruff-run: id-token; benchmarks-walltime-ty-run: id-token | — |
| daily_fuzz.yaml | workflow_dispatch, schedule, pull_request | create-issue-on-failure: issues | — |
| memory_report.yaml | pull_request | publish-report: id-token | — |
| notify-dependents.yml | workflow_call | update-dependents: id-token | update-dependents: actions on astral-sh/ruff-pre-commit; update-dependents: actions on astral-sh/ruff-vscode |
| promote-pull-request.yml | workflow_dispatch | prepare: id-token; promote: id-token; recover: id-token | prepare: contents, pull_requests, workflows on astral-sh/ruff and ${{ and github.repository and }}; promote: contents, pull_requests, workflows on astral-sh/ruff and ${{ and github.repository and }}; recover: contents, pull_requests, workflows on astral-sh/ruff and ${{ and github.repository and }} |
| publish-crates.yml | workflow_call | crates-publish-ruff: id-token | — |
| publish-docs.yml | workflow_dispatch, workflow_call | mkdocs: id-token | — |
| publish-mirror.yml | workflow_call | nothing | — |
| publish-playground.yml | workflow_dispatch, workflow_call | nothing | — |
| publish-pull-request-report.yml | workflow_call | publish: id-token | publish: pull_requests on astral-sh/ruff |
| publish-pypi.yml | workflow_call | pypi-publish: id-token | — |
| publish-ty-playground.yml | push | nothing | — |
| publish-versions.yml | workflow_call | publish-versions: id-token | — |
| publish-wasm.yml | workflow_call | publish: id-token | — |
| pull-request-labels-and-title.yml | workflow_dispatch | labels-and-title: id-token | labels-and-title: pull_requests on astral-sh/ruff |
| pull-request-reviewers.yml | workflow_dispatch | assign: id-token | assign: pull_requests on astral-sh/ruff |
| release-prepare.yml | workflow_dispatch | prepare-release: id-token | prepare-release: contents, pull_requests on astral-sh/ruff |
| release.yml | pull_request, workflow_dispatch | custom-build-docker: attestations, id-token, packages; sign-release-binaries: id-token; custom-publish-pypi: id-token, packages; custom-publish-wasm: id-token, packages; custom-publish-crates: id-token; announce: attestations, id-token; custom-notify-dependents: id-token; custom-publish-docs: id-token; custom-publish-versions: id-token | announce: contents, workflows on astral-sh/ruff |
| sign-release-binaries.yml | workflow_call | sign-macos: id-token; sign-windows: id-token | — |
| sync-ruff-dev.yml | push, workflow_dispatch | sync: id-token | sync: contents, workflows on astral-sh/ruff-dev |
| sync-ruff-security.yml | push, workflow_dispatch | sync: id-token | sync: contents, workflows on astral-sh/ruff-security |
| sync_typeshed.yaml | workflow_dispatch, schedule | sync: id-token; docstrings-windows: id-token; docstrings-macos: id-token; create-pr: id-token; create-issue-on-failure: issues | sync: contents on astral-sh/ruff; docstrings-windows: contents on astral-sh/ruff; docstrings-macos: contents on astral-sh/ruff; create-pr: contents, pull_requests on astral-sh/ruff |
| ty-ecosystem-analyzer.yaml | pull_request | publish-report: id-token | — |
| typing_conformance.yaml | pull_request | publish-report: id-token | — |
| update-pull-request-parent.yml | workflow_call | nothing | — |

Not pinned to a commit:

- ci.yaml:945 `astral-sh/ruff/.github/workflows/publish-pull-request-report.yml@main`
- ci.yaml:1090 `astral-sh/ruff/.github/workflows/publish-pull-request-report.yml@main`
- ci.yaml:1159 `astral-sh/ruff/.github/workflows/publish-pull-request-report.yml@main`
- memory_report.yaml:140 `astral-sh/ruff/.github/workflows/publish-pull-request-report.yml@main`
- ty-ecosystem-analyzer.yaml:308 `astral-sh/ruff/.github/workflows/publish-pull-request-report.yml@main`
- typing_conformance.yaml:134 `astral-sh/ruff/.github/workflows/publish-pull-request-report.yml@main`

Local, so at the workflow's own commit: 65 uses of
- `$/.github/actions/setup-ruff-workspace` 48
- `$/.github/workflows/build-binaries.yml` 1
- `$/.github/workflows/build-docker.yml` 1
- `$/.github/workflows/build-playground.yml` 2
- `$/.github/workflows/build-wasm.yml` 1
- `$/.github/workflows/notify-dependents.yml` 1
- `$/.github/workflows/publish-crates.yml` 1
- `$/.github/workflows/publish-docs.yml` 1
- `$/.github/workflows/publish-mirror.yml` 1
- `$/.github/workflows/publish-playground.yml` 1
- `$/.github/workflows/publish-pypi.yml` 1
- `$/.github/workflows/publish-versions.yml` 1
- `$/.github/workflows/publish-wasm.yml` 1
- `$/.github/workflows/sign-release-binaries.yml` 1
- `$/.github/workflows/update-pull-request-parent.yml` 1
- `$/python/py-fuzzer` 2

`simple-token-service`: 17 uses in 11 files

- ai-policy.yml:57 `@7bbc49eb2b2f…`
- notify-dependents.yml:31 `@7bbc49eb2b2f…`
- notify-dependents.yml:54 `@114670ce49a1…`
- promote-pull-request.yml:127 `@7bbc49eb2b2f…`
- promote-pull-request.yml:478 `@7bbc49eb2b2f…`
- promote-pull-request.yml:791 `@7bbc49eb2b2f…`
- publish-pull-request-report.yml:79 `@7bbc49eb2b2f…`
- pull-request-labels-and-title.yml:53 `@7bbc49eb2b2f…`
- pull-request-reviewers.yml:72 `@7bbc49eb2b2f…`
- release-prepare.yml:43 `@7bbc49eb2b2f…`
- release.yml:475 `@7bbc49eb2b2f…`
- sync-ruff-dev.yml:30 `@7bbc49eb2b2f…`
- sync-ruff-security.yml:27 `@7bbc49eb2b2f…`
- sync_typeshed.yaml:128 `@7bbc49eb2b2f…`
- sync_typeshed.yaml:182 `@7bbc49eb2b2f…`
- sync_typeshed.yaml:261 `@7bbc49eb2b2f…`
- sync_typeshed.yaml:369 `@7bbc49eb2b2f…`
