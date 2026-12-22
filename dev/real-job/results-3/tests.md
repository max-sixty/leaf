# Tests of `71a864223`

Run in a checkout of that commit alone, on Linux, 4 cores, before any session.

- **The build** works and changes no file.
- **Model tests**: 456 passed, 5 failed. Four are the four that failed on `8eeffe426`, with
  the same causes (`results-2/tests.md`). The fifth is new:
  `test_every_skill_file_reads_in_one_command`, because
  `skills/leaf/references/extending-leaf.md` is 30,024 characters, just over the test's
  limit. The file grew when `main` was merged. No session here is likely to open it.
- **Server tests**: 287 passed, 3 skipped, 2 failed. The two are the one that fails for a
  root user.

The other tests are another machine's.
