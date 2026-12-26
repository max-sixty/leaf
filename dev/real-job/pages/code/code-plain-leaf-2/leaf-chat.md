### Person, 0 s after the request

How does zoxide decide which directory I meant? I'm about to change the ranking, so I need to know where everything happens. Make it a Leaf page.

### Agent, 31 s after the request

The ranking code is all read. Next I'll build a copy, so your tree stays untouched, and check the less obvious behaviours against the real binary.

### Agent, 56 s after the request

Built. Now the experiments against the real binary.

### Agent, 101 s after the request

Two of my probes were malformed: the `work` keyword isn't in the last path component, and clap rejected `-99`. I'll rerun them, plus one aging edge case that matters for the change.

### Agent, 107 s after the request

Every claim is now confirmed by a run, except the fzf ones: fzf isn't installed here. Writing the page.

### Agent, 175 s after the request

The assertion tripped on bash's own `{{`. The 23 mismatches come from my harness: "p" matches the real `/tmp` prefix that the page shows as `~`. I'll fix both and rerun.

### Agent, 193 s after the request

The explorer and the real binary agree on all 819 queries. Now the pictures.

### Agent, 223 s after the request

Every control works, and the final check is clean. Serving it now.

### Agent, 228 s after the request

The page is ready: http://127.0.0.1:37137/…/?t=…

Your keywords only filter directories. Among the ones that match, the highest visits × recency score wins, and how well the name matches never counts. The page has a query you can try, each step with its file and line, and a table of what to edit for each kind of ranking change.

Before you start:
- **Tests:** no existing test covers scoring, sort order or aging, so a broken ranking would still pass.
- **Not run:** I checked the scoring, filtering and aging against a scratch build. `fzf` isn't installed here, so the two notes about `zi` come from reading the code only.

I haven't changed your source. If you tell me which ranking change you have in mind, here or as a comment on the page, I can work out exactly what it would touch.
