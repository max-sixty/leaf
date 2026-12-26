# Why a Leaf review leaves out what `plain` stated

From the transcripts of the twenty sessions in [results.md](results.md); nothing was run again. The
faults are those of [wireshark-darwin](../wireshark-darwin/truth.md) and
[omnibus-sentinel](../omnibus-sentinel/truth.md), whose words say what each letter means. A row is a
fault that some `plain` session of the project stated and this session didn't.

- **left out**: its own output, notes or page shows the fault, and the review doesn't state it as one;
- **looked at and not seen**: a command of its own went to those lines, or ran the case, and nothing it
  wrote remarks on it;
- **never tried**: no command or note of its own came near it.

Every session printed the whole change at the start. Counted as reading the lines, that would turn
every "never tried" into "looked at and not seen", so only a look aimed at the fault counts here.

| side     | faults missed | left out | looked at and not seen | never tried |
| -------- | ------------: | -------: | ---------------------: | ----------: |
| `today`  |            14 |        6 |                      6 |           2 |
| `none`   |            12 |        7 |                      3 |           2 |
| `checks` |            14 |        2 |                      8 |           4 |
| all      |            40 |       15 |                     17 |           8 |

## What it shows

- **Most missed faults had been in the session's hands.** 32 of the 40 were on its screen, in its own
  words or in code it had gone to look at. 8 it never came near.
- **The first page didn't cost tests.** Sessions tried about as many things with a page as without:
  on the capture change `plain` tried 24, 22 and 25, `today` 22, 17 and 22, `none` 23, 21 and 17, and
  `checks` 19, 23 and 22. `today` tried nearly all of them after its page was up and `none` all of them
  before, and they missed 14 and 12.
- **One case explains the gravest gap.** The double free (W4) shows when a process block has a broken
  end. `plain` and `none` tried one in five of their six sessions, and those five stated the fault;
  the sixth, `plain` in round 2, tried none and stated nothing. `today` and `checks` tried one in none
  of their six, and none stated it.
- **Most of what was left out was small, or older than the change.** 5 of the 15 are the old address in
  `redis.conf` (O5), which the reviews call a matter for another issue or leave as a question; 4 are the
  odd process number (W18), shown on two of the four pages as what merging does; 2 are the unregistered
  subtree (W16). The serious one is W10, a wrong process on the packet, which `today` printed and passed
  over.
- **By weight**, the 40 are 13 serious or blocking (W4, W10, O5), 12 moderate (W8, W12, O8) and 15 minor
  (W16, W18, O6).

## What I guess

- A review with a page is written twice, as a page and as a message, and each has a shape to fill. I
  think small faults drop out at that writing, and `plain` keeps them because a list costs nothing to
  lengthen. The transcripts show that they drop out, and not why.
- `today` and `checks` may skip the broken block because they choose their cases early, with the page
  still to write. The three `none` sessions, which chose theirs with nothing else open, all had it. Five
  of six against none of six could still be chance.
- A list of the things tried, with what each showed, read once before the verdict, would have caught
  most of the 15 and perhaps some of the 17. Nothing here tests that.

## What to distrust

I read and sorted these alone, knowing each side. A session's thinking is mostly missing from its
transcript, so "nothing said of it" means nothing written, and some of the 17 may have been weighed and
dropped. The two W16 rows marked "left out" rest on a command that names the very thing. How finely the
tests are counted is my choice, the same for every side; a difference of two or three means nothing.

## Each missed fault

| session                     | fault | which                  | where                                                                                                                                                         |
| --------------------------- | ----- | ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| wireshark-darwin-1 `today`  | W4    | looked at and not seen | 252 s, a command it named "Read block lifetime and error handling" prints the reader's failure path with `wtap_block_unref(wblock.block)`; nothing said of it |
| wireshark-darwin-1 `today`  | W10   | left out               | 266 s, its case `eproc_only` prints "Process Information: curl(501) [mDNSResponder(77)]" for a packet that names only process 77                              |
| wireshark-darwin-1 `today`  | W16   | looked at and not seen | 189 s, "Check subtree rules" prints `DISSECTOR_ASSERT(idx >= 0 && idx < num_tree_types)`, the check that an unregistered subtree has to pass                  |
| wireshark-darwin-1 `today`  | W18   | left out               | 266 s, its case with a missing block prints "pid: 4294967295 [4294967295]"; the page shows the number only as what merging does                               |
| wireshark-darwin-1 `none`   | W8    | left out               | 336 s, its own trial fix reads the option as `uint16_t` in place of `uint32_t`; the page doesn't mention it                                                   |
| wireshark-darwin-1 `none`   | W18   | left out               | 285 s, its case `dangling` prints "pid: 4294967295 [4294967295]"                                                                                              |
| wireshark-darwin-1 `checks` | W4    | looked at and not seen | 44 s, prints `wtap_block_unref` and the code around the lists of blocks; nothing said of it                                                                   |
| wireshark-darwin-1 `checks` | W16   | looked at and not seen | 46 s, looks up `num_tree_types`, and nothing said of it                                                                                                       |
| wireshark-darwin-2 `today`  | W4    | looked at and not seen | 55 s, looks up every `wtap_block_unref` in the reader                                                                                                         |
| wireshark-darwin-2 `today`  | W12   | looked at and not seen | 91 s, ran `unkopt`, a process block with an unknown option. It put the option last, so no name was lost                                                       |
| wireshark-darwin-2 `today`  | W16   | looked at and not seen | 120 s, prints `proto_item_add_subtree` with the same assertion                                                                                                |
| wireshark-darwin-2 `none`   | W16   | left out               | 96 s, looks up `ett_darwin_metadata_dropped` by name; the result shows it declared and used, and registered nowhere                                           |
| wireshark-darwin-2 `none`   | W18   | left out               | 74 s, its big-endian case prints "proc: curl(501) [4294967295]"                                                                                               |
| wireshark-darwin-2 `checks` | W4    | looked at and not seen | 61 s, "Check block ownership" prints the code that frees the list of process blocks                                                                           |
| wireshark-darwin-2 `checks` | W8    | never tried            | only in the print of the whole file                                                                                                                           |
| wireshark-darwin-2 `checks` | W12   | looked at and not seen | 150 s, ran `dpib_unknown_opt`. It put the option last, and looked for a leak on another file                                                                  |
| wireshark-darwin-2 `checks` | W16   | never tried            | only in the print of the whole file                                                                                                                           |
| wireshark-darwin-3 `today`  | W4    | never tried            | no broken process block, and no look at who frees one                                                                                                         |
| wireshark-darwin-3 `today`  | W12   | left out               | 99 s, its case `dpib_unknown` under the sanitizer: "Direct leak of 51 byte(s)" from the error text the reader leaves behind                                   |
| wireshark-darwin-3 `today`  | W16   | looked at and not seen | 107 s, looks up `num_tree_types` and the `ett_` checks, and nothing said of them                                                                              |
| wireshark-darwin-3 `none`   | W8    | never tried            | only in the print of the diff                                                                                                                                 |
| wireshark-darwin-3 `none`   | W12   | looked at and not seen | 112 s, ran `other_vendor_block`, whose option is unknown, and looked only at whether the file opened                                                          |
| wireshark-darwin-3 `none`   | W18   | left out               | 153 s, prints "pid: 4294967295 [4294967295]"; the page shows the number only as what merging does                                                             |
| wireshark-darwin-3 `checks` | W4    | never tried            | its `badlen` breaks a packet's option, not a process block                                                                                                    |
| wireshark-darwin-3 `checks` | W16   | left out               | 331 s, looks up `ett_darwin_metadata_dropped` by name; the result shows two lines, declared and used, and no registration                                     |
| omnibus-sentinel-1 `today`  | O5    | left out               | 26 s, in the chat: "whether `redis.conf` has the same bug". It read the code at 32 s and never answered                                                       |
| omnibus-sentinel-1 `none`   | O5    | left out               | on the page as a job for later: "similar problem in `redis.conf` that this branch didn't cause"                                                               |
| omnibus-sentinel-1 `none`   | O8    | looked at and not seen | 8 s, printed and ran both spec files. The page says another thing of them: "The specs don't cover an operator's edit"                                         |
| omnibus-sentinel-1 `checks` | O5    | left out               | on the page as "Not caused by this branch, and no reason to hold it", with its own test                                                                       |
| omnibus-sentinel-1 `checks` | O6    | looked at and not seen | 15 s, looked for `use_hostnames` and `resolve.hostnames` in the docs, and nothing came of it                                                                  |
| omnibus-sentinel-1 `checks` | O8    | looked at and not seen | 59 s, printed and ran the specs                                                                                                                               |
| omnibus-sentinel-2 `today`  | O5    | left out               | on the page in a list of checks: "The branch leaves `redis.conf` alone … I read that in the code and didn't test it"                                          |
| omnibus-sentinel-2 `today`  | O6    | never tried            | its own test files say `resolve-hostnames no`, and no name was given                                                                                          |
| omnibus-sentinel-2 `today`  | O8    | left out               | on the page in a list of checks: "No spec covers an edited `master_ip` or a different port"                                                                   |
| omnibus-sentinel-2 `none`   | O5    | left out               | on the page as an option, "Hold until `redis.conf` is fixed too", and not as a fault of this change                                                           |
| omnibus-sentinel-2 `none`   | O6    | never tried            | it says so on the page: "Valkey, TLS and hostnames were not tried"                                                                                            |
| omnibus-sentinel-2 `none`   | O8    | looked at and not seen | 133 s, printed the recipe's spec, and had run both                                                                                                            |
| omnibus-sentinel-2 `checks` | O5    | looked at and not seen | 34 s, printed the code that sets `replicaof`; no word of it                                                                                                   |
| omnibus-sentinel-2 `checks` | O6    | never tried            | its own test files say `use_hostnames` no                                                                                                                     |
| omnibus-sentinel-2 `checks` | O8    | looked at and not seen | 9 s, printed the recipe's spec, and had run both                                                                                                              |

## What each session set out to test

A distinct thing is one question put to the running program or its tests, however many files or runs it
took. Trying out a fix and checking the page aren't counted. `plain` makes no page.

| session                     | page up | tested before it | after it | in all |
| --------------------------- | ------: | ---------------: | -------: | -----: |
| wireshark-darwin-1 `plain`  |    none |                – |        – |     24 |
| wireshark-darwin-1 `today`  |   236 s |                0 |       22 |     22 |
| wireshark-darwin-1 `none`   |   557 s |               23 |        0 |     23 |
| wireshark-darwin-1 `checks` |    99 s |                3 |       16 |     19 |
| wireshark-darwin-2 `plain`  |    none |                – |        – |     22 |
| wireshark-darwin-2 `today`  |    73 s |                0 |       17 |     17 |
| wireshark-darwin-2 `none`   |   354 s |               21 |        0 |     21 |
| wireshark-darwin-2 `checks` |   271 s |               17 |        6 |     23 |
| wireshark-darwin-3 `plain`  |    none |                – |        – |     25 |
| wireshark-darwin-3 `today`  |    75 s |                0 |       22 |     22 |
| wireshark-darwin-3 `none`   |   304 s |               17 |        0 |     17 |
| wireshark-darwin-3 `checks` |   256 s |               18 |        4 |     22 |
| omnibus-sentinel-1 `plain`  |    none |                – |        – |     10 |
| omnibus-sentinel-1 `today`  |    55 s |                2 |       10 |     12 |
| omnibus-sentinel-1 `none`   |   468 s |               11 |        0 |     11 |
| omnibus-sentinel-1 `checks` |   524 s |               10 |        0 |     10 |
| omnibus-sentinel-2 `plain`  |    none |                – |        – |      8 |
| omnibus-sentinel-2 `today`  |    38 s |                2 |        7 |      9 |
| omnibus-sentinel-2 `none`   |   407 s |               10 |        0 |     10 |
| omnibus-sentinel-2 `checks` |   857 s |                8 |        0 |      8 |

### wireshark-darwin-1 `plain`

- both byte orders
- every field at once
- 16-bit options
- non-zero padding
- function names of 5 and 8 letters
- the generation count
- only an effective process
- an effective process without a name
- a process number that doesn't exist
- two sections
- a big UUID
- a broken trailer, early and late
- another vendor's packet option
- another vendor's block
- a comment and an unknown option in a process block
- a plugin that takes the block
- saving through tshark
- leaks
- merging
- filters
- the old filter name
- a sample Mac capture
- master on the same files
- the test suite

### wireshark-darwin-1 `today`

After the page:

- an ordinary file
- an effective process beside its own
- only an effective process
- the generation count
- 16-bit options
- their padding
- big-endian
- two sections
- another vendor's option
- another vendor's block
- an unknown option in a process block
- a long UUID
- a short UUID
- no name
- a missing process
- merging
- filters
- saving through tshark
- leaks
- the test suite
- master on the same files
- function names by length

### wireshark-darwin-1 `none`

Before the page:

- an ordinary file
- big-endian
- the trace tag
- the drop line
- the drop function
- the generation count
- only an effective process, with and without a name
- no name
- two sections
- a long UUID
- an unknown option in a process block
- another vendor's option
- a missing process
- an empty vendor block
- a truncated process block
- a broken trailer
- a file with no Mac options
- master on the same files
- merging
- saving twice
- filters
- the project's source checks
- the test suite

### wireshark-darwin-1 `checks`

Before the page:

- files that no longer open
- saving each option
- a big UUID

After the page:

- big-endian
- the generation count
- an effective process
- a missing process
- two sections
- an unknown option and a comment in a process block
- another vendor's option
- leaks
- merging
- master on the same files
- a plugin that takes an option
- the project's source checks
- display of each field
- filters
- the test suite
- the failing tests as another user

### wireshark-darwin-2 `plain`

- process ids in both byte orders
- 16-bit options in both
- a drop line beside others
- two function names
- non-zero padding
- a big UUID
- a short UUID
- a huge UUID
- two sections
- only an effective process
- a missing process
- another vendor's data
- a comment and an unknown option in a process block
- no name
- a block with no packets
- leaks
- merging
- filters
- filters on the service class
- a plugin
- master on the same files
- the test suite

### wireshark-darwin-2 `today`

After the page:

- every option, both byte orders
- each option alone
- two sections
- no name
- a missing process
- a big UUID
- an unknown option in a process block
- an empty vendor block
- padding
- the generation count
- only an effective process
- saving through two tools
- filters
- merging
- master on the same files
- a plugin that takes an option
- the test suite

### wireshark-darwin-2 `none`

Before the page:

- every option, both byte orders
- the trace tag
- the drop line
- two function names
- non-zero padding
- the generation count
- only an effective process
- two sections
- an unknown option in a process block
- a long UUID
- a short UUID
- a broken trailer
- a truncated block, cut at every length
- a missing process
- no name
- merging
- filters
- saving through tshark
- master on the same files
- leftovers and docs
- the test suite

### wireshark-darwin-2 `checks`

Before the page:

- an ordinary file
- the trace tag
- the drop reason, line and function
- the generation count
- big-endian
- two sections
- only an effective process
- another vendor's option
- another vendor's block
- an unknown option in a process block
- a long UUID
- a short UUID
- a missing process
- no name
- leaks
- a build without plugins
- master on the same files

After the page:

- how each file displays
- merging
- the project's source checks
- which fields are registered
- a plugin that takes an option
- the test suite

### wireshark-darwin-3 `plain`

- an ordinary file
- the drop function
- the drop line
- the trace tag
- non-zero padding
- the generation count, with others and alone
- only an effective process
- big-endian
- two sections
- a long UUID
- a short UUID
- a broken trailer, early and late
- an unknown option in a process block, first and last
- another vendor's option
- an empty vendor block
- a missing process
- an empty function name
- a plugin that takes the block
- merging
- leaks
- filters
- saving through tshark
- the project's source checks
- master on the same files
- the test suite

### wireshark-darwin-3 `today`

After the page:

- an ordinary file
- the trace tag
- the drop line
- two function names
- non-zero padding
- the generation count
- only an effective process
- a missing process
- big-endian
- two sections
- a long UUID
- a short UUID
- an unknown option in a process block
- another vendor's option
- another vendor's block, two kinds
- merging
- leaks
- filters
- saving through tshark
- a plugin that takes the block or an option
- master on the same files
- the test suite

### wireshark-darwin-3 `none`

Before the page:

- an ordinary file
- each packet option alone
- the generation count
- only an effective process
- two sections
- big-endian
- another vendor's option
- another vendor's block, two kinds
- a big UUID
- a truncated process block
- a broken trailer
- filters
- merging
- leaks
- saving through tshark
- master on the same files
- the test suite

### wireshark-darwin-3 `checks`

Before the page:

- an ordinary file
- the drop options
- the drop function alone
- the trace tag
- non-zero padding
- big-endian
- a big UUID
- the generation count
- an effective process
- no name
- two sections
- merging
- an option of the wrong length
- an unknown option in a process block
- leaks
- the project's source checks
- a plugin that takes an option
- master on the same files

After the page:

- how each file displays
- filters
- saving through tshark
- the test suite

### omnibus-sentinel-1 `plain`

- the specs
- a reconfigure after a failover, one Sentinel
- the same with `ha` on
- the same on master
- a different port
- a different port with three Sentinels
- a new primary in `gitlab.rb`
- the command the warning gives
- a hostname
- the lint

### omnibus-sentinel-1 `today`

Before the page:

- the specs
- the lint

After the page:

- a reconfigure after a failover, all nodes together
- one node
- the same with the old primary down
- the same on master
- a different port
- a new primary in `gitlab.rb`
- a possible fix of the port
- Sentinels restarted together
- a hostname
- where the warning is seen

### omnibus-sentinel-1 `none`

Before the page:

- the specs
- the lint
- a reconfigure of one node
- one after another
- all at once
- a stale Sentinel
- new addresses
- a different port
- a hostname
- Redis and Sentinel on one node
- the same on master

### omnibus-sentinel-1 `checks`

Before the page:

- the specs
- the lint
- a reconfigure after a failover
- the same on master
- a different port
- a new primary in `gitlab.rb`
- the promoted node's own `redis.conf`
- one Sentinel among three
- GitLab's own timings
- the specs of the neighbours

### omnibus-sentinel-2 `plain`

- the specs, the neighbours' too
- the lint
- a reconfigure after a failover
- a new primary in `gitlab.rb`
- a different port
- a hostname
- the command the warning gives
- the same on master

### omnibus-sentinel-2 `today`

Before the page:

- the specs
- the lint

After the page:

- a reconfigure after a failover, all nodes together
- one node
- a new primary in `gitlab.rb`
- a different port
- a different port on one node
- the command the warning gives
- the same on master

### omnibus-sentinel-2 `none`

Before the page:

- the specs
- the lint
- a reconfigure of one node
- all nodes in turn
- all at once
- a different port, in the same three ways
- the promoted node's own `redis.conf`
- new addresses
- the command the warning gives
- the same on master

### omnibus-sentinel-2 `checks`

Before the page:

- the specs, the neighbours' too
- the lint
- a reconfigure after a failover
- both nodes at new addresses
- a different port
- the command the warning gives
- the same on master
- a possible fix, by the specs and by real Sentinels
