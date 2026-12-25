# Mended on `claude/bun-mend-wait`

- hold 1: mended in 4d599f4d2f
- hold 2: mended in fdf79f36b3
- hold 3: mended in 388b4ca7eb
- hold 4: mended in 7a553f757a
- hold 8: mended in e2b4b4e43d
- hold 9 (exit code only): mended in 29a83bd671
- hold 11: mended in f9bef53bf8
- hold 2a: left to claude/bun-mend-hooks, which has it as codex 2 and claude 3
- own A (a refused thread title leaves the thread with no title): mended in ba764088c7
- own B (a hook that can't record a delivery or a turn's end says nothing): mended in 41cc69b283
- own C (a wait that cannot read a page says that the session does not hold it): mended in cb30c35af8
- own D (a command that refuses drops what it had noted, so a delivery whose every page has gone names none): mended in f95f5670b6
- hold 2b, 2c, 2d: left to claude/bun-mend-adapter, which has them as codex 6, 5 and 1
- hold 17 (processor time of a command): left; its cause is starting the program, not the files changed here

Left as they are:

- `leaf delivery read` adds no `delivery-acknowledged` finding when every page took the ack: `"ack": "confirmed"` already says so.
- `leaf wait` from a session that ended says `not-owned` with the page's name, where it said `nothing-to-watch`: the name is what the agent needs to claim it again.
- Writes whose failure is still ignored, since nobody acts on hearing it: rows of the page's trace, a wake's back-off, removing temporary and retired files, an untaken reminder (it is given again), and a server moved or revived at resume (the next watch does it, and says why it can't).
