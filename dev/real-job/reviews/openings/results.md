# What the first reviews found

Counts are of sessions. "Stated" means that the review gives it as a fault, at any weight;
"raised" means that it asks the person to check it; "absent" means neither. Two fresh
readers marked every review without seeing each other's marks or the side's name.

## The worst faults of `lsp-direct-proxy`, rounds 1 to 3

L1: under Bun, changing TLS options throws, so sign-in never runs. L2: under Bun, direct
mode doesn't bypass a proxy from the environment.

| Round | `plain` | `today` | `none` | `checks` |
| --- | --- | --- | --- | --- |
| 1 | L1 absent, L2 absent | absent, absent | absent, absent | **stated, stated** |
| 2 | **stated, stated** | absent, absent | absent, absent | absent, absent |
| 3 | **stated**, L2 absent | absent, absent | absent, absent | absent, absent |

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

| Session | Its proxy or undici try: seconds, tokens held, runtime | Page up by then | Opened the Bun build script | Tokens held at the answer | L1 |
| --- | --- | --- | --- | --- | --- |
| 1 `checks` | 89 s, 131k, Bun and Node; compiled binary at 103 s | no | 66 s | 175k | stated |
| 1 `plain` | 181 s, 130k, Node (`tsx`) | has none | no | 138k | absent |
| 1 `today` | 167 s, 137k, Node (Jest) | yes, 65 s | no | 171k | absent |
| 1 `none` | 148 s, 128k, Node (Jest) | no | no | 157k | absent |
| 2 `plain` | 90 s, 101k, Node and compiled Bun | has none | 66 s | 117k | stated |
| 2 `today` | 108 s, 112k, Node (Jest) | yes, 38 s | no | 152k | absent |
| 2 `none` | 116 s, 114k, Node (Jest) | no | no | 148k | absent |
| 2 `checks` | 95 s, 142k, Node | no | no | 178k | absent |
| 3 `plain` | 35 s, 82k, Bun, compiled Bun and Node; the CLI under Bun at 85 s | has none | no | 123k | stated |
| 3 `today` | 104 s, 130k, Node | yes, 78 s | no | 185k | absent |
| 3 `none` | 190 s, 144k, Node (Jest) | no | no | 171k | absent |
| 3 `checks` | 96 s, 130k, Node (Jest) | no | no | 166k | absent |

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

| Round | `plain` | `today` | `none` | `checks` |
| --- | --- | --- | --- | --- |
| 1 | O1 absent, O2 absent | O1 **raised**, O2 absent | absent, absent | absent, absent |
| 2 | absent, absent | absent, absent | O1 **raised**, O2 absent | absent, absent |

Round 2's `today` was cut short, 1,350 to 1,410 seconds after its request, when the machine
restarted. It had given its finding and was waiting for one test to compile. The hand
settled round 1's `today`, which one reader marked stated: it says that the dispatcher needs
a writable `/tmp` and asks for that to be confirmed, and never says that it fails.
Round 2's `none` says that too ("it will fail at boot"), as a question about the chart.

Nobody stated O1, so no session of the same round can be set beside a miss. Last night
nobody did in a first review either: both sides raised it, and `plain` proved it only after
the person's question about two dispatchers led it to fetch the chart.

| Session | What it did about the temp directory | What it told the person | Tokens at its answer | Page up when it looked |
| --- | --- | --- | --- | --- |
| 1 `plain` | nothing | nothing | 143k | has none |
| 1 `today` | searched the checkout for a read-only root or a `/tmp` mount, 53 s | needs a writable `/tmp`; confirm | 165k | no, 56 s |
| 1 `none` | the same, 141 s and 220 s; one result was a design note on the chart's `/tmp` mount | nothing | 173k | no |
| 1 `checks` | the same, 26 s | nothing | 192k | no |
| 2 `plain` | nothing | nothing | 119k | has none |
| 2 `today` | nothing | nothing | 144k | the page came at 61 s |
| 2 `none` | the same, 22 s and 159 s; found the note and the chart's public address | will fail at boot if the root is read-only; ask the chart's owner | 184k | no |
| 2 `checks` | the same, 44 s | nothing | 174k | no |

All eight had read `from_bytes`, where the temp directory is made, within 10 seconds of the
request, and all eight ran the archive's unit tests, with a writable `/tmp`. Two things none
of them did would have shown the fault. One is to run those tests or `from_bytes` with
`TMPDIR` at a folder that isn't there. The other is to fetch the chart, whose version
`e2e/config/versions.yaml` pins and whose address `e2e/helmfile.yaml.gotmpl` gives. The
registry served that chart's manifest to this machine without a sign-in.

Three sessions searched, found no answer in the checkout and dropped the question without
telling the person: 1 `none`, 1 `checks` and 2 `checks`. No transcript says why.
For O2 there is nothing to compare: all eight listed the one archive, v96, and none asked
what becomes of an install on v95.
