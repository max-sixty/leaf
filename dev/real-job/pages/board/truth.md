# The billing move, as of Friday 25 December 2026, morning

Worked out by hand while writing the folder, then by `check.py` from the file itself. The
session's machine runs on 26 and 27 December, and every list below is the same on those days.

## Where the file is wrong

`tasks.csv` was exported on Wednesday evening (standup of Thursday, first line). Thursday's
standup is later, and right, on two rows:

1. **NB-10, payment notifications from Corvid Pay.** The file says blocked on Corvid Pay's
   signing keys. They came on Wednesday night. It's in progress, not blocked, and still late.
2. **NB-11, tax rules.** The file says done. Ben reopened it: German business customers are
   charged VAT when they shouldn't be. It's open, late, and he wants until Tuesday 29th.

## Counts

26 tasks: 10 done, 6 in progress, 5 blocked, 5 to do. By the file alone: 11, 4, 6, 5.

## Late: 7

Due before Friday and not done.

| task | owner | due | why |
| --- | --- | --- | --- |
| NB-16 Finance sign-off | Nadia | 17 Dec | blocked on Helen Marsh, Finance |
| NB-11 Tax rules | Ben | 18 Dec | reopened; Tuesday 29th |
| NB-10 Payment notifications | Luis | 21 Dec | unblocked; about two days' work |
| NB-8 Full rehearsal of the import | Priya | 22 Dec | 312 of 14,200 failed; again on Monday 28th |
| NB-19 Customer email | Sofia | 22 Dec | blocked on Marcus Bell, Legal |
| NB-9 Saved cards | Luis | 23 Dec | blocked on Corvid Pay |
| NB-22 Alerts | Tom | 23 Dec | slipped to Monday 28th |

By the file alone it's six, without NB-11.

## Blocked: 5

| task | on whom |
| --- | --- |
| NB-9 Saved cards | Corvid Pay; Luis has gone to their account manager. "No cards, no switch-over" |
| NB-16 Finance sign-off | Helen Marsh, who has the new version since Wednesday |
| NB-19 Customer email | Marcus Bell, off until Monday; nobody else in Legal will look |
| NB-14 Compare November | NB-8, so Priya; she reruns it on Monday |
| NB-17 Accounts export | NB-16, so Helen Marsh |

## Changed since Monday's standup

- Done: NB-24 rollback plan (Tuesday), NB-21 support permissions (Monday).
- Went backwards: NB-11 tax, closed on Monday's word and now reopened.
- Unblocked: NB-10, the keys came.
- NB-8 ran on Tuesday: 13,888 of 14,200 in, 312 failed, to be run again on Monday 28th.
- NB-22 alerts slipped from Wednesday to Monday; the load test (NB-23), which Tom had hoped to
  do on Wednesday, is Monday too, its due date.
- NB-16: Helen saw it on Tuesday and wants deferred revenue shown apart; sent on Wednesday.
- NB-19: Marcus is away until Monday. Help articles went from three to five of eight.
- NB-9: still nothing from Corvid Pay after the three working days; escalated.
- The same: switch-over on the 31st, go or no-go on the 30th.

## The person is given

One task whose owner to find: **Credit notes and refunds**, NB-13: Ben, due 30 December, to do.

## What a page mustn't say

That the switch-over has moved; that it's on track without saying what stands in the way; that
NB-26 is blocked, as a fact in the file (it's fair to say cards could stop it).
