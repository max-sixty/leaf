# Change to your task: try the smaller design before you harden this one

Your branch now adds about 100 lines to `src/`, against the 40 your design named, and most of the growth is one new path: `renew_claims` and `_renewable` in `reconnect.py`, run from every hook. Two things have changed since your brief:

- The batch of changes on 25 December doesn't touch the claim record (`since` stays 68). So 25 December is no deadline. It should still be on `main` before 31 December, because only claims made after it lands have the new kind of link.
- The claim record has changed shape about once since November.

**Try this first.** `reconnect.serve_again` already takes back each page a session still means to serve whose ownership is down, at the next prompt, with its own locks, deadline and claim. Have `to_serve` also name the pages `claims.pages_at_another_shape` finds, with the checks it already makes for the others (not a preview, initialized, service enabled), and remove `renew_claims`, `_renewable` and the call from `cmd_hook`. That should be about 30 lines, with no new path and no new time at which a page changes hands.

**Then run your three comments again:** during a turn, between turns, and after a typed prompt, each way round. What I need to know for each is whether the comment arrives, when, and on what event. A comment that waits for the next prompt or for the wake it causes itself is acceptable. One that waits with nothing coming to deliver it isn't. In particular, does the wake that the first comment causes run the prompt hook in Claude Code? If it does, the smaller design covers the case from 2 December by itself.

**Pick the smaller one unless a comment is left with nothing to deliver it.** If one is, say which, and add only what that case needs. Keep the contract you wrote for the link (its directory, its name and its target).

Commit what you have before you start, so that the two can be compared, and put both sizes and both results tables in the report. Keep to your original three hours. The rest of the brief stands.
