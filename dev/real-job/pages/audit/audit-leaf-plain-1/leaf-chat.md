### Person, 0 s after the request

Audit these GitHub workflows: what can each one write to, and which actions aren't pinned to a commit? I'll work through them one by one. Make it a Leaf page.

### Agent, 13 s after the request

The grep gives the raw lines, but not which job holds which token or why. I'll resolve permissions per job next, then read the write paths themselves.

### Agent, 155 s after the request

Evidence complete. The table suits this: one row per workflow, in the order to work through them, with a proposed answer to confirm or overturn and the source lines inside each row.

### Agent, 224 s after the request

Page check passes. Reading the excerpts against my claims turned up a few that need tightening. I'll fix those, then look at the render.

### Agent, 245 s after the request

The headings and the table don't share a left edge. I'll use my own layout so everything lines up, and take the phone and dark shots with headless Chromium directly.

### Agent, 267 s after the request

Desktop reads well now. My phone rule makes the page scroll sideways, so I'll remove it and use the installed Playwright for the phone and dark views.

### Agent, 300 s after the request

All three views read cleanly. Serving it.

### Agent, 306 s after the request

The audit of all 30 workflows is ready: http://127.0.0.1:43381/…/?t=…

- **Not pinned:** only `publish-pull-request-report.yml`, called at `@main` six times from four workflows. It lives in this repository, so I'd leave it.
- **Write access:** 26 workflows can write outside their own run, and most get that access from tokens requested while they run, so their `permissions` blocks don't show it. I'd change six, starting with `promote-pull-request.yml`, where the job that handles rejected promotions can push code to two repos but only edits a pull request.

Each workflow has a row with its source lines and a Change or Keep choice, with the ones I'd change first. I left `publish-playground.yml` without a recommendation because it depends on whether its deploy environment only allows `main`. When you press Done, I'll edit the files you marked Change, and I won't commit or push anything.

I only read the files. Settings such as environment rules, branch protection and the token service's own policy aren't in them, and could limit access further than the page shows.
