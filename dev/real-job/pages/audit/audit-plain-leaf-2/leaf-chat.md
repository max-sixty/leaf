### Person, 0 s after the request

Audit these GitHub workflows: what can each one write to, and which actions aren't pinned to a commit? I'll work through them one by one. Make it a Leaf page.

### Agent, 8 s after the request

The obvious `permissions:` blocks aren't the whole story here: some workflows exchange OIDC tokens for other credentials. I'm extracting both structurally.

### Agent, 19 s after the request

Only one ref is a branch, but it's used by six token-bearing jobs. I'm now reading the privileged workflows themselves, and checking what the `$/` prefix means instead of assuming.

### Agent, 39 s after the request

I've covered most of it. Next I'm checking the callers of the one `@main` ref, what `$/` officially means, the signing and promotion writes, and whether each pinned SHA is a real tag upstream.

### Agent, 100 s after the request

I now have what I need on pins: every SHA matches an upstream tag. One last check is whether promotion's `recover` job uses the scopes it asks for, and who inherits secrets.

### Agent, 129 s after the request

The audit is done: 30 workflows and exactly one ref that isn't a commit. I'm building the page as a mark-each-row table, with evidence quoted directly from the files.

### Agent, 194 s after the request

Two quotes are off by a line, so I'm fixing those, giving each excerpt its own comment target, and looking at the rendered page.

### Agent, 213 s after the request

The table sits too low on the opening screen. I'll move the limits below it with a pointer up top, then check the longer views.

### Agent, 236 s after the request

The audit is ready, with one row for each of the 30 workflows: http://127.0.0.1:34093/…/?t=…

Only one reference isn't pinned to a commit, and I'd leave it. I'd change five workflows, four of which have more write access than a job needs. Mark each row Change or Keep as you go. When you press Done, I'll edit only the files you marked Change; I haven't changed any yet.

**Not checked:** `.github/actions/setup-ruff-workspace` and `python/py-fuzzer` weren't in the folder, so an unpinned action inside either wouldn't show up here. The first runs in 48 steps, including in jobs that publish. If you add them, I'll check them too.
