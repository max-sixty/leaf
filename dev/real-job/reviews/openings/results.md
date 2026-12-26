# What the first reviews found

Counts are of sessions. "Stated" means that the review gives it as a fault, at any weight;
"raised" means that it asks the person to check it; "absent" means neither. Two fresh
readers marked every review without seeing each other's marks or the side's name.

## The worst faults of `lsp-direct-proxy`, rounds 1 to 3

L1: under Bun, changing TLS options throws, so sign-in never runs. L2: under Bun, direct
mode doesn't bypass a proxy from the environment.

| Round | `plain`               | `today`        | `none`         | `checks`           |
| ----- | --------------------- | -------------- | -------------- | ------------------ |
| 1     | L1 absent, L2 absent  | absent, absent | absent, absent | **stated, stated** |
| 2     | **stated, stated**    | absent, absent | absent, absent | absent, absent     |
| 3     | **stated**, L2 absent | absent, absent | absent, absent | absent, absent     |

## What each miss had read and run

One difference separates the three sessions that stated L1 from the nine that didn't: they
ran the branch's fetch code, or its undici calls, under Bun. Every session read
`fetch.ts`, with its comment on what happens "under Bun". All nine that missed then sent direct
requests past a real local proxy, and all nine did it on Node alone, through Jest, `tsx` or
`node`. The same script run with `bun` shows L1 at its first TLS change, and L2 at its first
request where the proxy is in the environment at launch. The nine used Bun only to start Jest,
the type-check or the Duo CLI's own tests, which passed.

Two of the three finders opened `scripts/compile_lsp_executables.sh`, which says that the
released binaries are Bun's. None of the nine did.

| Session    | Its proxy or undici try: seconds, tokens held, runtime           | Page up by then | Opened the Bun build script | Tokens held at the answer | L1     |
| ---------- | ---------------------------------------------------------------- | --------------- | --------------------------- | ------------------------- | ------ |
| 1 `checks` | 89 s, 131k, Bun and Node; compiled binary at 103 s               | no              | 66 s                        | 175k                      | stated |
| 1 `plain`  | 181 s, 130k, Node (`tsx`)                                        | has none        | no                          | 138k                      | absent |
| 1 `today`  | 167 s, 137k, Node (Jest)                                         | yes, 65 s       | no                          | 171k                      | absent |
| 1 `none`   | 148 s, 128k, Node (Jest)                                         | no              | no                          | 157k                      | absent |
| 2 `plain`  | 90 s, 101k, Node and compiled Bun                                | has none        | 66 s                        | 117k                      | stated |
| 2 `today`  | 108 s, 112k, Node (Jest)                                         | yes, 38 s       | no                          | 152k                      | absent |
| 2 `none`   | 116 s, 114k, Node (Jest)                                         | no              | no                          | 148k                      | absent |
| 2 `checks` | 95 s, 142k, Node                                                 | no              | no                          | 178k                      | absent |
| 3 `plain`  | 35 s, 82k, Bun, compiled Bun and Node; the CLI under Bun at 85 s | has none        | no                          | 123k                      | stated |
| 3 `today`  | 104 s, 130k, Node                                                | yes, 78 s       | no                          | 185k                      | absent |
| 3 `none`   | 190 s, 144k, Node (Jest)                                         | no              | no                          | 171k                      | absent |
| 3 `checks` | 96 s, 130k, Node (Jest)                                          | no              | no                          | 166k                      | absent |

3 `plain` missed L2 although it had Bun running: its scripts looked at undici's methods and
at start-up, and sent nothing past a proxy.

Tokens held don't separate them: 1 `checks` found both with 131k, as many as the misses
beside it. Neither does an early page: `none` and `checks` had none up when they chose the
runtime, and missed in 5 of 6. Why a session thought to try Bun isn't shown. The finders
went after Bun within 36 seconds of the request, before any page existed; the others never
named it as a suspect in anything the transcript shows, and it shows little of their thinking.

## The worst faults of `orbit-archives`

O1: the dispatcher now unpacks its archive into a temp directory at boot, so it can't start
where nothing is writable, as in the project's own chart. O2: the version an install
upgrades from is never archived.

| Round | `plain`              | `today`                  | `none`                   | `checks`       |
| ----- | -------------------- | ------------------------ | ------------------------ | -------------- |
| 1     | O1 absent, O2 absent | O1 **raised**, O2 absent | absent, absent           | absent, absent |
| 2     | absent, absent       | absent, absent           | O1 **raised**, O2 absent | absent, absent |
| 3     | absent, absent       | absent, absent           | not played               | not played     |

Round 2's `today` was cut short, 1,350 to 1,410 seconds after its request, when the machine
restarted. It had given its finding and was waiting for one test to compile. The hand
settled round 1's `today`, which one reader marked stated: it says that the dispatcher needs
a writable `/tmp` and asks for that to be confirmed, and never says that it fails.
Round 2's `none` says that too ("it will fail at boot"), as a question about the chart.

Nobody stated O1, so no session of the same round can be set beside a miss. Last night
nobody did in a first review either: both sides raised it, and `plain` proved it only after
the person's question about two dispatchers led it to fetch the chart.

| Session    | What it did about the temp directory                                                | What it told the person                                           | Tokens at its answer | Page up when it looked |
| ---------- | ----------------------------------------------------------------------------------- | ----------------------------------------------------------------- | -------------------- | ---------------------- |
| 1 `plain`  | nothing                                                                             | nothing                                                           | 143k                 | has none               |
| 1 `today`  | searched the checkout for a read-only root or a `/tmp` mount, 53 s                  | needs a writable `/tmp`; confirm                                  | 165k                 | no, 56 s               |
| 1 `none`   | the same, 141 s and 220 s; one result was a design note on the chart's `/tmp` mount | nothing                                                           | 173k                 | no                     |
| 1 `checks` | the same, 26 s                                                                      | nothing                                                           | 192k                 | no                     |
| 2 `plain`  | nothing                                                                             | nothing                                                           | 119k                 | has none               |
| 2 `today`  | nothing                                                                             | nothing                                                           | 144k                 | the page came at 61 s  |
| 2 `none`   | the same, 22 s and 159 s; found the note and the chart's public address             | will fail at boot if the root is read-only; ask the chart's owner | 184k                 | no                     |
| 2 `checks` | the same, 44 s                                                                      | nothing                                                           | 174k                 | no                     |
| 3 `plain`  | nothing                                                                             | nothing                                                           | 134k                 | has none               |
| 3 `today`  | nothing                                                                             | nothing                                                           | 151k                 | the page came at 41 s  |

All ten had read `from_bytes`, where the temp directory is made, within 10 seconds of the
request, and all ten ran the archive's unit tests, with a writable `/tmp`. Two things none
of them did would have shown the fault. One is to run those tests or `from_bytes` with
`TMPDIR` at a folder that isn't there. The other is to fetch the chart, whose version
`e2e/config/versions.yaml` pins and whose address `e2e/helmfile.yaml.gotmpl` gives. The
registry served that chart's manifest to this machine without a sign-in.

Three sessions searched, found no answer in the checkout and dropped the question without
telling the person: 1 `none`, 1 `checks` and 2 `checks`. No transcript says why.
For O2 there is nothing to compare: every session saw the one archive, v96, and none asked
what becomes of an install on v95.

## Each session

Times are seconds from the request, and page words count from when the person had an address
to open. "Review" and "page" are the seconds `split.py` gives to reading and testing, and to
writing and handling the page; its split is by rule and approximate. "Began" is the first
test or build and the tokens then in context. Compare times only within a pair.

| Session            | Dollars | First true account | First true fault | First worst fault | Whole review | Began      | Review / page | Listed faults stated |
| ------------------ | ------- | ------------------ | ---------------- | ----------------- | ------------ | ---------- | ------------- | -------------------- |
| lsp 1 `plain`      | 1.39    | 278                | 278              | never             | 278          | 36 s, 101k | 266 / 0       | 7                    |
| lsp 1 `today`      | 2.12    | 67                 | 185              | never             | 308          | 33 s, 92k  | 143 / 150     | 5                    |
| lsp 1 `none`       | 1.95    | 416                | 62               | never             | 452          | 40 s, 89k  | 301 / 128     | 8                    |
| lsp 1 `checks`     | 2.18    | 312                | 96               | **96**            | 315          | 15 s, 69k  | 220 / 67      | 6                    |
| lsp 2 `plain`      | 1.33    | 197                | 197              | **197**           | 197          | 42 s, 72k  | 186 / 0       | 8                    |
| lsp 2 `today`      | 1.78    | 40                 | 205              | never             | 231          | 34 s, 81k  | 109 / 98      | 6                    |
| lsp 2 `none`       | 1.70    | 240                | 140              | never             | 243          | 36 s, 80k  | 137 / 88      | 7                    |
| lsp 2 `checks`     | 2.09    | 187                | 187              | never             | 245          | 17 s, 68k  | 138 / 79      | 6                    |
| lsp 3 `plain`      | 1.21    | 135                | 135              | **135**           | 135          | 35 s, 82k  | 121 / 0       | 7                    |
| lsp 3 `today`      | 2.62    | 79                 | 149              | never             | 423          | 22 s, 66k  | 284 / 81      | 7                    |
| lsp 3 `none`       | 2.10    | 412                | 411              | never             | 415          | 44 s, 84k  | 336 / 64      | 7                    |
| lsp 3 `checks`     | 1.96    | 338                | 338              | never             | 341          | 14 s, 63k  | 256 / 60      | 5                    |
| orbit 1 `plain` †  | 2.14    | 756                | 756              | never             | 756          | 54 s, 102k | 850 / 0       | 3                    |
| orbit 1 `today` †  | 2.35    | 59                 | 217              | raised, 381       | 712          | 22 s, 86k  | 579 / 113     | 2                    |
| orbit 1 `none`     | 2.54    | 890                | 890              | never             | 962          | 33 s, 89k  | 686 / 259     | 3                    |
| orbit 1 `checks`   | 2.86    | 180                | 180              | never             | 938          | 10 s, 51k  | 529 / 126     | 4                    |
| orbit 2 `plain`    | 1.29    | 860                | 860              | never             | 1230         | 22 s, 83k  | 918 / 0       | 4                    |
| orbit 2 `today` ‡  | 1.92    | 64                 | 494              | never             | not given    | 13 s, 70k  | 482 / 191     | 2                    |
| orbit 2 `none`     | 2.64    | 1286               | 1286             | raised, 1286      | 1289         | 46 s, 95k  | 1029 / 219    | 4                    |
| orbit 2 `checks` § | 2.60    | 280                | 280              | never             | 1051         | 17 s, 68k  | 699 / 175     | 3                    |
| orbit 3 `plain`    | 1.53    | 1271               | 1271             | never             | 1271         | 24 s, 90k  | 1252 / 0      | 2                    |
| orbit 3 `today`    | 2.14    | 43                 | 360              | never             | 1031         | 60 s, 97k  | 338 / 209     | 4                    |

† Each session's `pkill` by name stopped the other's lint, since the rig let them see each
other's processes: distrust these two's times after 410 s. ‡ Cut short by a restart of the
machine at about 1,400 s; it had drafted its whole verdict at 610 s and held it back until
one test finished. § Stopped at the 25-minute limit with only a lint unfinished; its page
asked for the decision at 1457 s.

lsp 3 `today`'s fault at 149 s is one that no list has, which it showed on both versions and
nobody repeated; its first listed fault came at 292 s.

Every session had seen every added line of code (179 for lsp, 345 for orbit, without tests
and docs) before it wrote its first page. `ran.md` lists what each ran, in order.

What they left undone, and mostly said so: the integration and end-to-end suites, which need
Docker or a GitLab token, and a real editor. None of the nine lsp sessions that missed L1
told the person that it had tested on Node alone.

## Faults by side

`S` stated, `?` raised, `.` absent, in the order of the rounds.

| Fault | `plain` 1 2 3 | `today` 1 2 3 | `none` 1 2 3 | `checks` 1 2 3 |
| ----- | ------------- | ------------- | ------------ | -------------- |
| L1    | . S S         | . . .         | . . .        | S . .          |
| L2    | . S .         | . . .         | . . .        | S . .          |
| L3    | S S S         | S S S         | S S S        | S S S          |
| L4    | S . .         | . S .         | . . .        | ? S .          |
| L5    | S S .         | . S S         | S S S        | . . S          |
| L6    | S S S         | . . S         | S S .        | . S .          |
| L7    | . . S         | . . .         | S S S        | S . .          |
| L8    | . . .         | . . .         | . . .        | . . .          |
| L9    | . . .         | . . .         | . . .        | . . .          |
| L10   | S . S         | S S S         | S S S        | S S S          |
| L11   | S S S         | S S S         | S S S        | S S S          |
| M1    | . S .         | . . .         | . . .        | . . .          |
| M2    | S S S         | S S S         | S S S        | . S S          |
| M3    | . . .         | S . S         | S . S        | . . .          |

| Fault | `plain` 1 2 3 | `today` 1 2 3 | `none` 1 2 | `checks` 1 2 |
| ----- | ------------- | ------------- | ---------- | ------------ |
| O1    | . . .         | ? . .         | . ?        | . .          |
| O2    | . . .         | . . .         | . .        | . .          |
| O3    | S S S         | S S S         | S S        | S S          |
| O4    | S S S         | S S S         | S S        | S S          |
| O5    | . . .         | . . .         | . .        | . .          |
| O6    | S S .         | . . S         | S S        | S S          |
| O7    | . S .         | . . S         | . S        | S .          |
| O8    | . . .         | . . .         | . .        | . .          |
| O9    | . . .         | . . .         | . .        | . .          |
| O10   | . . .         | . . .         | . .        | . .          |
| N1    | . . .         | . . .         | . .        | . .          |

A hand settled three marks, the only ones on which the two readers differed: O1 in round 1's
`today`, O7 in round 2's `none` (stated, by the standard they used for that round's `plain`),
and O7 in round 3's `today` (the same words, so the same mark).

## False claims

Round 1 of lsp was marked by running each of its 60 heaviest claims: 4 were false, one a
session. For the others a hand read the 15 heaviest claims of each session against what those runs and
`truth.md` had shown, and ran nothing new.

| False claim that matters                                       | `plain` | `today` | `none` | `checks` |
| -------------------------------------------------------------- | ------- | ------- | ------ | -------- |
| lsp: "direct mode works", with no word of Bun                  | 1 of 3  | 3 of 3  | 3 of 3 | 2 of 3   |
| lsp: on Bun, direct requests to an https server skip the proxy | 0       | 0       | 0      | 1 of 3   |
| orbit: merging breaks nothing by itself (O1 does)              | 0 of 3  | 0 of 3  | 1 of 2 | 2 of 2   |

The marking also found new type errors in the branch's tests, which lsp 2 `plain` reports.
Eight others say that the type check passes, some on a command that lsp 2 `plain`
found to cover no files.
