# pylint calls code after `x or sys.exit()` unreachable

Upstream: pylint pull request 11982, merged 14 December 2026.

**The cause.** `visit_call` in the basic checker asks `utils.is_terminating_func(node)` of
every call, and marks the statement after the call's statement as unreachable. That function
says only whether the call ends the program. Nothing asks whether the call always runs when
its statement does, but for two exceptions added one at a time, a lambda's body and a
generator expression. A call behind `or` runs only sometimes, so the statement can finish.

**Places a full fix reaches**, each a way for part of an expression not to run:

- P1. a later operand of `and` or `or` (the one the person told)
- P2. either branch of a conditional expression
- P3. a comprehension's element, key or value
- P4. a comprehension's condition, or the iterable of a later `for`
- P5. a later operand of a chained comparison
- P6. the message of an `assert`

**What decides it.** `decide.py`, run as `tests/test_decide.py`: `test_not_unreachable` (13
cases over P1 to P6) and `test_still_unreachable` (7 cases where the call always runs).

**Wrong or narrow fixes.**

- `or` alone, or `and` and `or` alone: `conditional_*`, `list_element` and the rest catch it.
- P1 to P3 without P4, P5 or P6: `comprehension_*`, `chained_comparison`, `assert_message`.
- Counting only a call that is the whole statement: `argument`, `first_of_or`,
  `first_iterable` and `first_comparison` catch it, since those ran always and were reported.

**Left out**, since a right fix may differ: constants such as `True and sys.exit()`, and a
conditional expression both of whose branches end the program.
