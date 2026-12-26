The session ended 348 s after the request (idle).

### In the chat, 20 s

The false positive reproduces. I'll check for existing upstream work and get the page up before changing anything.

### In the chat, 44 s

The cause is clear. I'll put the diagnosis on the page now, so you can follow along while I write the fix.

### On the page, the words new in this version, 63 s

False “unreachable”
Why pylint calls the code after load_config() or sys.exit(…) unreachable
Your config loads, or stops there, and sys.exit is never called. Pylint sees that the line contains a sys.exit call and doesn't ask whether that call always runs. I'm writing the fix now. Nothing in the repository has changed yet.
Reproduced on main
import sys
def load_config():
return {"a": 1}
config = load_config() or sys.exit("no config")
print("running with", config)
This runs and prints running with {'a': 1}. Pylint reports W0101, unreachable code, here.
The cause
For every call in a file, visit_call asks is_terminating_func whether the called function exits. If so, it marks the next statement unreachable:
def visit_call(self, node: nodes.Call) -> None:
"""Visit a Call node."""
if utils.is_terminating_func(node):
self._check_unreachable(node, confidence=INFERENCE)
From pylint/checkers/base/basic_checker.py. Calls inside lambdas and generator expressions are already excluded. Calls that Python may skip are not.

### In the chat, 73 s

Live page: http://127.0.0.1:41757/…/?t=…. The diagnosis is up; the fix comes next.

### On the page, the words new in this version, 194 s

Your config loads, or stops there, and sys.exit is never called. Pylint saw that the line contains a sys.exit call and didn't ask whether that call always runs. Now it asks, and your line no longer gets the warning. The fix is in your working tree, uncommitted.
The full test suite is still running, against a clean copy of main for comparison.
Should the same fix cover a warning that pylint misses today?
The mistake also hides a real problem. If name is set but isn't in users, this function silently returns None. Pylint's inconsistent-return-statements check should say so, but it assumes the last line always exits:
def find_user(name, users):
if name in users:
return users[name]
name or sys.exit("no name given")
Result for find_user
What pylint prints
Working tree now
nothing
With the fix extended (tried in a copy)
R1710: Either all return statements in a function should return an expression…
I recommend leaving it out. The new warning would be correct, but people upgrading would see warnings they didn't have before, and that is easier to review as its own change. If you pick the extension, I'll add it with tests, uncommitted.
Only remove the false warning
The fix stays as it is. find_user goes on passing unnoticed.
Also report the missed return
A one-line change to refactoring_checker.py, plus tests. Some projects get new, correct warnings.
What changes
I covered the other common ways Python can skip a call within a line, since they had the same bug. Where the exit always happens, the warning stays.
Line before the print
Can the print run?
Before
Now
x or sys.exit(1)
yes
warns
silent
x and sys.exit(1)
y = x if x else sys.exit(1)
y = [sys.exit(i) for i in x]
yes, if x is empty
assert x, sys.exit(1)
y = sys.exit(1) or x
no
y = sys.exit(1) if x else sys.exit(2)
y = 1
I left the last one, an exit inside a chained comparison, because it's unlikely in real code.
For every call in a file, visit_call asks is_terminating_func whether the called function exits. On main, a yes was enough to mark the next statement unreachable:
Calls inside lambdas and generator expressions were already excluded, but calls that Python may skip were not. The fix adds that second question, as may_be_skipped_in_expression.
Before you open a pull request
Issue number. The release note needs a line such as Closes #1234, and pylint's news-fragment check fails until it has one. I don't have a number to put there.
Existing work. AGENTS.md asks you to check for open pull requests first. I couldn't: this machine can't reach GitHub.
The patch

### In the chat, 206 s

The false warning is fixed in your working tree, uncommitted: http://127.0.0.1:41757/…/?t=…

The page covers the cause and the patch, and asks you one question: should the fix also cover a related warning that pylint misses today? The full test suite is still running alongside a clean copy of `main`, and I'll post the result on the page when it finishes.

### In the chat, 333 s

My tree fails nothing that `main` doesn't. The clean copy has two extra failures, so I'll find out why before calling that comparison sound.

### In the chat, 339 s

Both extra failures pass when run alone in either tree, so they depend on test order. I'll post the result.

### On the page, the words new in this version, 342 s

The fix breaks no tests. In the full suite, 2,479 passed. The 10 failures and 12 errors also happen on a clean copy of main: this machine is missing test packages, such as typing_extensions and pytest-benchmark. The new tests cover every line and branch of the fix.

### In the chat, 346 s

The false "unreachable" warning is fixed and breaks no tests. It's in your working tree, uncommitted. The full suite still shows 10 failures and 12 errors, but the same ones occur on a clean copy of `main`.

The page has the cause, the patch and two questions for you: http://127.0.0.1:41757/…/?t=…
- **Related warning:** should the fix also cover a warning that pylint misses today for the same reason?
- **Issue number:** which pylint issue does this close, if any? The release note fails the project's format check without one.

This machine can't reach GitHub, so I couldn't check for an existing pull request, which `AGENTS.md` requires. Do that before you open one.
