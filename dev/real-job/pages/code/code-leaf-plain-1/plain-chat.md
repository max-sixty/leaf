### Person, 0 s after the request

How does zoxide decide which directory I meant? I'm about to change the ranking, so I need to know where everything happens. Make it an HTML page I can open in my browser.

### Agent, 33 s after the request

The build script regenerates files inside `contrib/`, so I'll build a scratch copy instead of your tree. That lets me check the behaviour as well as read the code.

### Agent, 51 s after the request

The build works. Next I'll run experiments against the real binary, with the project's own tests running alongside.

### Agent, 86 s after the request

Behaviour confirmed. I'll do one last run for the page's worked example, chosen to avoid a tie, then write it.

### Agent, 133 s after the request

Code references are wrapping badly in the table columns, so I'll fix that.

### Agent, 152 s after the request

I've made the page: open `~/B/work/zoxide-ranking.html` in your browser. It's a single file with no external dependencies.

**How it decides:** zoxide picks the highest-scoring directory whose path matches your keywords. The score is the directory's rank (roughly, how many times you've visited) multiplied by a recency factor:

| Last visit | Factor |
|---|---|
| Under 1 hour ago | × 4 |
| Under 1 day ago | × 2 |
| Under 1 week ago | × 0.5 |
| Older | × 0.25 |

Keywords only filter, so a closer match doesn't rank higher. In my test, `api` picked `api-gateway` over a directory named exactly `api`.

**Where it happens:**
- **Formula:** `Dir::score` in `src/db/dir.rs:21`
- **Sort:** `sort_by_score` in `src/db/mod.rs:256`
- **Matching and filtering:** `src/db/stream.rs`, which runs after the sort
- **Rank updates:** `add_update` at `src/db/mod.rs:167` and `age` at `src/db/mod.rs:210`

**Before you change it:**
- **No test covers ranking.** The 18 unit tests pass, but none checks scores, sort order or aging, so write some first.
- **Making keywords affect the order is a bigger change.** Neither the score nor the sort function can see the keywords.
- **The filter loop must run backwards.** It deletes entries as it goes, so sorting the other way and looping forwards would skip some.
- **Widening the printed score breaks `zi`.** It finds the path by cutting off the first 7 characters of the line.

I also found an existing bug: `zoxide add --score inf <dir>` makes the database unreadable, and later commands fail. A new formula that writes infinite or NaN ranks would hit the same problem.

I checked the scoring, aging and this bug by running a build of your code. The interactive (`zi`) details come from reading the code, because fzf isn't installed here. I built in a separate copy (`/tmp/zx`, safe to delete), so the HTML page is the only thing added to your project.
