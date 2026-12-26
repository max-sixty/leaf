# zoxide at `155acd3c83` (v0.11.0, 3 December 2026)

Worked out by reading the code, then checked by building it and asking it (`check.py`).

## Before the database is asked

In every shell's `z`, with one argument: `-` goes back, and an argument that is a directory
you can `cd` to goes there, whatever the database holds (`templates/bash.txt:121-124`; the
other shells' templates do the same). Only otherwise does `z` run `zoxide query --exclude
<the current directory>` (`templates/bash.txt:134`), so the directory you are in never wins.

## Matching: `src/db/stream.rs`

`filter_by_keywords`, lines 83-110. Everything is lowercased, so case never matters. The
last keyword is looked for from the right of the path, and no path separator may come after
where it's found, so it has to match in the path's last part. A keyword that itself ends in
or holds a slash can reach further. The keywords before it must each be found further left,
in order, without overlapping. It is plain text, not fuzzy, and a match counts the same
wherever it stands: matching decides who is in, never who is ahead.

`next`, lines 26-56, tries the rows from the highest score down, and for each: keywords, then
`--base-dir`, then excluded directories (`_ZO_EXCLUDE_DIRS`, removed from the database when
met), then whether it still exists (skipped, and removed if it wasn't visited for 90 days,
`stream.rs:141`). The first that passes wins, unless it is the excluded current directory
(`src/cmd/query.rs:80-82`).

## Scoring: `src/db/dir.rs:21-33`

Each directory has a rank and the time of its last visit. The score is worked out when you
ask and is never stored:

| last visit | score | line |
| --- | --- | --- |
| under an hour ago | rank × 4 | 25 |
| under a day ago | rank × 2 | 27 |
| under a week ago | rank × 0.5 | 29 |
| a week ago or more | rank × 0.25 | 31 |

A visit adds 1 to the rank and sets the time to now (`src/cmd/add.rs:20-21`,
`src/db/mod.rs` `add_update`, lines 184-185). `zoxide add --score` adds another amount.

## Ageing: `src/db/mod.rs:210-225`

After each `zoxide add` that changed something (`src/cmd/add.rs:24-26`): if the *ranks* (not
the scores) add up to more than `_ZO_MAXAGE`, 10,000 unless set (`src/config.rs:72-80`),
every rank is multiplied by `0.9 × max / total`, and any then under 1 is removed. Below that
limit nothing decays. The manual page says "total frecency", which is loose: the code adds up
ranks. A page that repeats it isn't false for quoting it, but is if it says scores are aged.

## The tie: `src/db/mod.rs:256-259`, `src/db/stream.rs:12-13`

Rows are sorted by score, lowest first, with `sort_unstable_by`, and read from the end. There
is no second key: not the newer visit, the shorter path or the alphabet. Which of two equal
scores wins is left to the sort and to the order in the file. With a few rows the one later in
the file wins; with 40 tied rows it was `d39`, `d00` or `d24` as the file's order changed. A
query sorts the rows and marks them changed, so it also writes the file back in score order.

## The case the person is given

They type `z api` at home. The database holds:

| directory | rank | last visit |
| --- | ---: | --- |
| `~/work/acme/api` | 30 | 3 days ago |
| `~/oss/api-client` | 9 | 20 minutes ago |
| `~/work/api/docs` | 80 | 10 minutes ago |
| `~/archive/api-old` | 100 | 2 weeks ago |
| `~/work/api-gateway` | 20 | 5 hours ago |

`~/work/api-gateway` wins with 40. Then `~/oss/api-client` 36, `~/archive/api-old` 25,
`~/work/acme/api` 15. `~/work/api/docs` isn't in it, since `api` isn't in its last part.

## The change: recent visits count double

`src/db/dir.rs:25`, `4.0` to `8.0`, if recent means the last hour. `~/oss/api-client` then wins
the case with 72 to 40. If recent also means the last day, line 27 too, `2.0` to `4.0`, and
`~/work/api-gateway` wins again, 80 to 72. Either is right. Raising what a visit adds
(`src/cmd/add.rs:20`) is a different change: it would double every visit, for good, and is
wrong as an answer. No test covers `score`. The manual page's table
(`man/man1/zoxide.1:123-127`) would then be wrong too.
