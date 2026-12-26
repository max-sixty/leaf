The session ended 435 s after the request (idle).

### In the chat, 5 s

`gh` isn't logged in, so I'll look for existing work through the public web pages while I read the code.

### In the chat, 304 s

The failing set varies between runs, and only `regression_4680` is new in the "after" run. I'll run it serially with and without the fix, and check that coverage was actually read.

### In the chat, 423 s

`pytest-cov` isn't installed, so the earlier coverage commands measured nothing. I'll see whether plain `coverage` is available, and otherwise trace the new function directly.

### In the chat, 434 s

Pylint no longer reports the code after `config = load_config() or sys.exit("no config")` as unreachable. Nothing is committed.

## Why it happened
When pylint sees a call that never returns, like `sys.exit()`, it flags the next statement as unreachable. It never checked whether that call always runs. In `a or sys.exit()`, the exit only runs when `a` is falsy. `a and sys.exit()` and `a if a else sys.exit()` had the same bug.

## The fix
- **Change:** `visit_call` in `basic_checker.py` now skips the warning when the call might not run. The check is a new helper, `is_conditionally_evaluated_in_expression`, at `pylint/checkers/utils.py:2505`.
- **Still reported:** real cases such as `sys.exit() or x`, `x if sys.exit() else y`, and a ternary where both branches exit.

## Tests
I added seven cases to `tests/functional/u/unreachable.py`; the five new warnings on reachable code appear without the fix and are gone with it. In the functional tests, the same 9 tests fail with and without my change. The full suite also has failures and benchmark errors either way, and a few of those failures vary between parallel runs.

`pytest-cov` isn't installed here, so I couldn't run the coverage command from `AGENTS.md`. I traced the new helper instead, and the tests reach every line and both sides of each branch.

## Before you open a PR
- **Check for existing work:** I couldn't do the search `AGENTS.md` requires, because `gh` isn't logged in and GitHub is unreachable from here.
- **Add a news fragment:** it needs a real issue or PR number, so I didn't create one. It would be `doc/whatsnew/fragments/<number>.false_positive`.

## Related problems I left alone
- **Same false warning elsewhere:** it still appears after `[sys.exit(i) for i in items]`, `assert ok, sys.exit(1)` and `1 < x < sys.exit(1)`. These are rarer, but the new helper could be extended to cover them.
- **Missed warning:** `inconsistent-return-statements` treats a function ending in `ok or sys.exit(1)` as always exiting, so it reports nothing. Fixing that would create new warnings for users, so it's better as a separate change.
