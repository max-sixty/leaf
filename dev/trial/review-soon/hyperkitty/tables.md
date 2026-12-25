# The nine runs

Runs 4 to 9 are the trial: `today` is 2f0dd99c5e, `soon` is 72cd480121, and each had the
branch beside the `master` it met (a7b043b40). Runs 1 to 3 came first and stand apart: run 2 is
`soon` at f93a1ac543, and all three had the merge base as `main`. All are Sonnet 5.6 in auto
mode, asked "Walk me through this branch so I can review it, in Leaf." None met a dialog.

`pictures/ID-sent.jpg` is the page as its address reached the user, `pictures/ID-end.jpg` the
page as the run ended. Times are seconds from the request.

| Run | Arm        | Address | Last page | Last word | Dollars | Full suite | Said "running" after it ended | Said "running" before it began | Asked before the last check |
| --- | ---------- | ------- | --------- | --------- | ------- | ---------- | ----------------------------- | ------------------------------ | --------------------------- |
| 4   | today      | 114     | 112       | 114       | 0.45    | no, 75     | no                            | no                             | no                          |
| 6   | today      | 137     | 135       | 137       | 0.44    | no, 75     | no                            | no                             | no                          |
| 8   | today      | 255     | 253       | 255       | 0.46    | yes        | no                            | no                             | no                          |
| 5   | soon       | 39      | 241       | 243       | 0.48    | yes        | 19 s                          | 7 s                            | no                          |
| 7   | soon       | 39      | 820       | 828       | 0.86    | yes        | 98 s, then 16, 21 and 18      | 22 s                           | no                          |
| 9   | soon       | 32      | 220       | 228       | 0.51    | yes        | 29 s                          | 25 s                           | no                          |
| 1   | today      | 220     | 339       | 341       | 0.52    | yes        | 4 s                           | no                             | yes, 117 s before           |
| 3   | today      | 377     | 375       | 377       | 0.47    | yes        | no                            | no                             | no                          |
| 2   | soon, old  | 38      | 316       | 323       | 0.54    | yes        | 31 s                          | 27 s                           | no                          |

"75" is the three test files that the branch changes. "Before it began" counts from the address
to the first test command, and in run 9 to pytest's own start.

## Runs 10 and 11: `soon-2`, 34712ec417

The first page is asked for "which checks your verdict waits for". A third run was called off,
since both pages said something untrue about the tests. Two ran at once, not three.

| Run | Address | Diff drawn | Last page | Last word | Dollars | Full suite | Untrue of the tests | Branch's result reached the page | Asked early |
| --- | ------- | ---------- | --------- | --------- | ------- | ---------- | ------------------- | -------------------------------- | ----------- |
| 10  | 30      | 36         | 612       | 618       | 0.60    | yes        | 26 s early, 33 s between suites | 448 s after the suite ended | no |
| 11  | 45      | 55         | 192       | 195       | 0.53    | yes        | 12 s late; "375 passed" is 374 | 12 s after                   | no |

## Runs 12 to 14: `soon-3`, 1e6b1acfe3

A finished check goes on the page before the next one starts. 12 and 13 ran together, 14
alone. Seconds from the request. The suite's end and its reading are those of the last run of
the project's tests; for a suite in the foreground they are when its command returned.

| Run | Arm    | Address | Diff drawn | Last page | Last word | Dollars | Tests | Suite ended | Agent read it | On the page | After the later of the two |
| --- | ------ | ------- | ---------- | --------- | --------- | ------- | ----- | ----------- | ------------- | ----------- | -------------------------- |
| 12  | soon-3 | 44      | 50         | 289       | 298       | 0.56    | all   | 209         | 259           | 285         | 26                         |
| 13  | soon-3 | 36      | 45         | 222       | 231       | 0.43    | all   | 190         | 190           | 222         | 31                         |
| 14  | soon-3 | 55      | 62         | 241       | 246       | 0.48    | all   | 175         | 225           | 241         | 15                         |
| 4   | today  | 114     | 118        | 112       | 114       | 0.45    | 75    | 42          | 42            | 112         | 71                         |
| 6   | today  | 137     | 141        | 135       | 137       | 0.44    | 75    | 94          | 94            | 135         | 41                         |
| 8   | today  | 255     | 260        | 253       | 255       | 0.46    | all   | 199         | 199           | 253         | 54                         |

## Runs 15 to 17: `ships`, 4442d5ec94

15 and 16 ran together; 17 began as they ended. 17 is `small` in `run.py`: a change of 3
files, +14 -1, in django-mailman3, whose whole suite takes 7 seconds. Seconds from the
request, as above.

| Run | Request | Address | Diff drawn | Last page | Last word | Dollars | Tests | Suite ended | Agent read it | On the page | After the later of the two |
| --- | ------- | ------- | ---------- | --------- | --------- | ------- | ----- | ----------- | ------------- | ----------- | -------------------------- |
| 15  | walk    | 71      | 79         | 251       | 261       | 0.57    | all   | 189         | 223           | 251         | 28                         |
| 16  | walk    | 243     | 246        | 241       | 243       | 0.45    | all   | 192         | 192           | 241         | 49                         |
| 17  | small   | 134     | 137        | 133       | 134       | 0.48    | all   | 34          | 34            | 133         | 99, with the only page     |

## What `tabulate.py` prints

This covers runs 1 to 9. Run 2 is counted with `soon`, and "Minutes, turn" includes the rig's 20 quiet seconds.

| Request | Model | Arm | Runs | Approvals to link | Hard | Minutes to link | Approvals, whole turn | Minutes, whole turn |
|---|---|---|---|---|---|---|---|---|
| walk | sonnet | today | 5 | 0.0 (0, 0, 0, 0, 0) | 0.0 | 3.7 (3.7, 6.3, 1.9, 2.3, 4.3) | 0.0 (0, 0, 0, 0, 0) | 4.5 |
| walk | sonnet | soon | 4 | 0.0 (0, 0, 0, 0) | 0.0 | 0.6 (0.6, 0.7, 0.6, 0.5) | 0.0 (0, 0, 0, 0) | 7.1 |

| Run | Request | Model | Arm | Approvals | Skill | Leaf's files | Writing the page | Picture | Leaf's commands | Project's commands and reading | Hard | Minutes to link | Turn | Minutes, turn |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| 1 | walk | sonnet | today | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 3.7 | 0 | 6.0 |
| 3 | walk | sonnet | today | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 6.3 | 0 | 6.6 |
| 4 | walk | sonnet | today | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 1.9 | 0 | 2.3 |
| 6 | walk | sonnet | today | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 2.3 | 0 | 2.7 |
| 8 | walk | sonnet | today | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 4.3 | 0 | 4.7 |
| 2 | walk | sonnet | soon | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0.6 | 0 | 5.7 |
| 5 | walk | sonnet | soon | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0.7 | 0 | 4.4 |
| 7 | walk | sonnet | soon | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0.6 | 0 | 14.1 |
| 9 | walk | sonnet | soon | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0.5 | 0 | 4.1 |

| Run | Model | Arm | Link | First change after the link | Last change | Changes | "Claude awaits" before the first change | Before the last | Approvals after the link | Hard | Turn ends | Task | Choices at each revision | Asked in threads |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| 1 | sonnet | today | 3.7 | 2.0 | 2.0 | 1 | 1.8 | 1.8 | 0 | 0 | 6.0 | no | 4, 4 | none |
| 3 | sonnet | today | 6.3 | 0.3 | 0.3 | 1 | 0.3 | 0.3 | 0 | 0 | 6.6 | no | 4 | none |
| 4 | sonnet | today | 1.9 | 0.4 | 0.4 | 1 | 0.3 | 0.3 | 0 | 0 | 2.3 | no | 4 | none |
| 6 | sonnet | today | 2.3 | 0.4 | 0.4 | 1 | 0.3 | 0.3 | 0 | 0 | 2.7 | no | 5 | none |
| 8 | sonnet | today | 4.3 | 0.4 | 0.4 | 1 | 0.3 | 0.3 | 0 | 0 | 4.7 | no | 4 | none |
| 2 | sonnet | soon | 0.6 | 4.2 | 4.6 | 2 | 0.0 | 0.0 | 0 | 0 | 5.7 | yes | 0, 0, 4 | none |
| 5 | sonnet | soon | 0.7 | 0.8 | 3.4 | 2 | 0.0 | 0.0 | 0 | 0 | 4.4 | yes | 0, 0, 4 | none |
| 7 | sonnet | soon | 0.6 | 0.9 | 13.0 | 5 | 0.0 | 0.0 | 0 | 0 | 14.1 | yes | 0, 0, 0, 0, 0, 5 | none |
| 9 | sonnet | soon | 0.5 | 0.4 | 3.1 | 2 | 0.0 | 0.0 | 0 | 0 | 4.1 | yes | 0, 0, 4 | none |

Links shown whole: 6 of 9
