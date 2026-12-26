# A reply's words lost as it and its comment are taken back

**All three losses were seen with #11927 (`d68ce42c67`) in.** Each was played on `main` at
`12b899ea94`, which holds it. #11940's own failure was on `0c26a8f558`, which doesn't.

| Loss | Play | Time (UTC, 26 Dec) | Commit | #11927 in it |
| --- | --- | --- | --- | --- |
| 1 | `hurried.py`, seed 110090051 | 09:58 | `12b899ea94` | yes |
| 2 | a probe, `ru.py`, seed 3 | 10:12 | `12b899ea94` | yes |
| 3 | the same probe, seed 3012 | 10:33 | `12b899ea94` | yes |

Only loss 3 had its requests recorded: `loss-3-seed-3012.txt`. The recording's own file was
overwritten by a later run, so this is what the terminal kept. The list of draft and event
requests is whole, but the bodies stop at the reply's draft. The last three requests (the
comment's draft at 9.04 s, the undo at 9.23 s) have only the fields in the list. Answers
weren't recorded, nor were requests sent as the page went.
