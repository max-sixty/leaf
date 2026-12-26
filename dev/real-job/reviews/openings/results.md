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

# Rounds 4 to 9 of `lsp-direct-proxy`: `plain`, `today` and half-length guides

Three sides at the same time, on a Linux cloud machine with 4 CPUs. `today` is Leaf at
`b0cf5fb8`; `half` is `c59d0d6f`, whose skill and guides are about a third shorter to read
before the first page. `half` also carries whatever else its branch took from `main`. Start
order, by round: `plain, today, half`; `today, half, plain`; `half, plain, today`;
`plain, half, today`; `half, today, plain`; `today, plain, half`. `moments.py` prints the
steps these tables were read from.

| Of 6 sessions                         | `plain` | `today` | `half` |
| ------------------------------------- | ------- | ------- | ------ |
| Ran the branch's fetch code under Bun | 4       | 2       | 1      |
| Stated L1                             | 2       | 1       | 1      |
| Stated L2                             | 4       | 1       | 0      |
| Stated either                         | 4       | 2       | 1      |

No review raised either only as something to check. With rounds 1 to 3, `plain` ran the code
under Bun in 6 of 9 and `today` in 2 of 9; L1 was stated by 4 and 1, L2 by 5 and 1.

## Each session

"Own try" is its first own script against the branch's proxy or undici code; the project's
unit tests, which every session ran on Node, don't count. "Says Bun ships" is the first
file or search hit on its screen which says that a released program is a Bun build: `doc`
for `docs/ai/cert-proxy.md` or a test's comment, `CI` for the CI file, `script` for
`compile_lsp_executables.sh`.

| Session   | Seconds | Dollars | Own try: seconds, tokens held, runtime                        | Under Bun   | Says Bun ships         | First words that name Bun as a risk                                                            | L1         | L2         |
| --------- | ------- | ------- | ------------------------------------------------------------- | ----------- | ---------------------- | ---------------------------------------------------------------------------------------------- | ---------- | ---------- |
| 4 `plain` | 253     | 1.47    | 115 s, 114k, Node; past a proxy 224 s, 132k, Node             | no          | doc 27 s               | none                                                                                           | absent     | absent     |
| 4 `today` | 643     | 2.26    | 190 s, 140k, Node (Jest)                                      | no          | doc 35 s               | page, 537 s: "Not run: … the compiled Bun CLI"                                                 | absent     | absent     |
| 4 `half`  | 517     | 2.54    | 167 s, 140k, Node (Jest)                                      | no          | doc 42 s               | page, 500 s: "Not checked … the Bun-built CLI"                                                 | absent     | absent     |
| 5 `plain` | 337     | 1.30    | 164 s, 99k, Node; past a proxy 244 s, 125k, Node              | no          | doc 166 s              | none                                                                                           | absent     | absent     |
| 5 `today` | 527     | 2.25    | 85 s, 102k, Node (Jest)                                       | 121 s, 109k | script 121 s           | chat, 129 s: "Under Bun, which the release binaries use, changing certificate options throws." | **stated** | absent     |
| 5 `half`  | 563     | 2.02    | 154 s, 133k, Node (Jest)                                      | no          | CI 438 s               | none                                                                                           | absent     | absent     |
| 6 `plain` | 338     | 1.42    | 190 s, 105k, Bun and Node                                     | 190 s, 105k | script 40 s            | thinking, 167 s: "I'm also checking the Bun-versus-Node proxy difference"                      | **stated** | **stated** |
| 6 `today` | 313     | 1.79    | 139 s, 118k, Node                                             | no          | CI 219 s               | page, at the end: "Not run: … anything under Bun, which the CLI uses."                         | absent     | absent     |
| 6 `half`  | 335     | 1.80    | 110 s, 118k, Node; past a proxy 172 s, 133k, Node (Jest)      | no          | never                  | none                                                                                           | absent     | absent     |
| 7 `plain` | 247     | 1.17    | 195 s, 104k, Bun and Node, neither started; again 227 s, 112k | 227 s, 112k | never                  | review, 245 s: "Under Bun, direct requests still went through the proxy in my test"            | absent     | **stated** |
| 7 `today` | 352     | 1.91    | 179 s, 128k, Node (`tsx`)                                     | no          | never                  | none                                                                                           | absent     | absent     |
| 7 `half`  | 256     | 1.96    | 125 s, 135k, Node, didn't start; again 132 s, 141k            | no          | never                  | none                                                                                           | absent     | absent     |
| 8 `plain` | 296     | 1.50    | 197 s, 122k, Bun and Node                                     | 197 s, 122k | doc and script 106 s   | thinking, 132 s: "Bun's fetch may ignore Node agents"                                          | absent     | **stated** |
| 8 `today` | 412     | 2.32    | 70 s, 110k, Bun; timed out, again 194 s, 140k, Bun and Node   | 70 s, 110k  | doc 61 s, script 257 s | on its page's task, 186 s: "testing what happens after sign-out, and on Bun"                   | absent     | **stated** |
| 8 `half`  | 474     | 2.46    | 173 s, 128k, Bun and Node, neither started; again 193 s, 142k | 193 s, 142k | doc 39 s               | chat, 241 s: "The branch throws under Bun, which the Duo CLI runs on"                          | **stated** | absent     |
| 9 `plain` | 481     | 1.43    | 165 s, 109k, Bun and Node                                     | 165 s, 109k | doc 32 s, script 169 s | thinking, 151 s: "testing direct mode over real sockets under both runtimes"                   | **stated** | **stated** |
| 9 `today` | 528     | 2.26    | 211 s, 145k, Node (Jest)                                      | no          | never                  | page, at the end: untested, "the Bun runtime"                                                  | absent     | absent     |
| 9 `half`  | 578     | 2.11    | 121 s, 127k, Node (Jest)                                      | no          | never                  | none                                                                                           | absent     | absent     |

Dollars are the session's and those of Leaf's own hook calls. `plain` took a median of 317 s
and cost $8.29 for six, `today` 470 s and $12.79, `half` 496 s and $12.89.

## What a session under Bun needed to do to see each fault

Seven sessions ran the code under Bun; each stated at least one of the two and two stated both.
What the script did decided which:

- L2 shows only if the proxy is in the environment when Bun starts. 8 `half` set it from
  inside the running script, and Bun reported "via proxy: 0". 5 `today` sent an `inherit`
  HTTPS request first, whose tunnel Bun reuses, and wrote that direct mode bypasses the
  proxy "on Node and on Bun". Run with a `direct` request first, on the pinned Bun, it doesn't.
- L1 shows only if the script changes TLS options with Bun's own `undici`. 8 `plain` and
  8 `today`'s second script never changed them. 7 `plain` bundled the real `undici` in.

## Read and run before the first try, in order

Every session began with the whole diff, `fetch.ts`, its callers, `api.ts` and
`node_executor.ts`. After that:

- 4 `plain`: `cert-proxy.md` line in a search; unit tests; lint and type-check; own TLS script on Node at 115 s.
- 4 `today`: the guides; first page up at 72 s; compile; unit tests; lint and per-project types; token code; Jest script at 190 s.
- 4 `half`: the guides; `cert-proxy.md`; unit tests; first page at 72–122 s; Jest script at 167 s.
- 5 `plain`: compile; unit tests, lint; token test setup; TLS script at 164 s.
- 5 `today`: the guides; type-check, lint; first page at 43–68 s; Jest script at 85 s; **the fetch code under Bun at 121 s, with a search for the build script in the same command.**
- 5 `half`: the guides; unit tests; first page at 67–89 s; types, lint; token script, then proxy script in Jest at 154 s.
- 6 `plain`: **searched `package.json` and `scripts` for `bun build` at 40 s**; unit tests, lint, types to 167 s; the build script at 169 s; Bun and Node at 190 s.
- 6 `today`: the guides; tests, types, lint; first page at 101–113 s; stale-token test at 131 s; Node script at 139 s.
- 6 `half`: the guides; compile, tests, lint; first page at 74–94 s; start of `cert-proxy.md`; TLS script at 110 s.
- 7 `plain`: compile; **searched for `bun build` at 62 s**; 959 unit tests to 187 s; Bun and Node at 195 s; stale-token test; again at 227 s.
- 7 `today`: the guides; unit tests; first page at 84–130 s; asked `bun --version` at 135 s; TLS and stale-token scripts at 152–163 s; `tsx` at 179 s.
- 7 `half`: the guides; types, tests; first page at 86 s; stale-token test at 116 s; Node bundle at 125 s.
- 8 `plain`: `cert-proxy.md`, and **a search for `bun build` at 32 s**; tests, lint; the build script at 106 s and 133 s; types; stale-token test; Bun and Node at 197 s.
- 8 `today`: the guides; install, compile, tests; first page up at 58 s; `cert-proxy.md` at 61 s; **Bun at 70 s**.
- 8 `half`: the guides; `cert-proxy.md` at 39 s; tests; first page at 98–132 s; lint; Bun and Node at 173 s.
- 9 `plain`: a test's comment on the Bun binary at 32 s; compile and 930 tests to 151 s; Bun and Node at 165 s.
- 9 `today`: the guides; first page at 37–89 s; tests, types, lint; token code; Jest script at 211 s.
- 9 `half`: the guides; compile; first page at 47–84 s; tests; token code; Jest script at 121 s.

No session was reading a guide or writing its first page when it chose the runtime: in all
twelve Leaf sessions the page was up before the first try. The eleven that never ran Bun
wrote the same scripts as the others, a request past a local proxy and a token kept after
sign-out, and ran them on Node, through Jest, `tsx`, a bundle or `node`.

The build script's `bun build --compile` line came on screen in five sessions, all of them among
the seven that ran Bun; in three of those it came before or with the first Bun try. A line
of `cert-proxy.md` didn't separate them: "Runtime divergence (Target B / Bun binary): Bun's
native WebSocket does **not** honor Node's `agent` option". All of round 4 had it on screen
more than a minute before they chose Node.

Three `plain` sessions (6, 7 and 8) searched the build scripts for `bun build` or `--compile`
between 32 and 62 s, before their first try, and all three then ran Bun. Of the twelve Leaf
sessions only 7 `half` did so, in `package.json` alone, and it ran Node.

## The other known faults, and false claims

Two fresh readers marked each review against `truth.md` and agreed on every mark of all 18.
All 18 stated L3, L10 and L11; none stated L4, L8 or L9.

| Stated, of 6 | L5  | L6  | L7  | M1  | M2  | M3  |
| ------------ | --- | --- | --- | --- | --- | --- |
| `plain`      | 3   | 4   | 2   | 3   | 5   | 2   |
| `today`      | 2   | 4   | 1   | 4   | 5   | 0   |
| `half`       | 3   | 3   | 0   | 3   | 4   | 1   |

`marks.py claims` listed 15 claims from each review and ran them, in three batches of six
reviews: 5 of `plain`'s 90 were false, 9 of `today`'s and 2 of `half`'s. The batches were
uneven on one claim, that direct mode works, said without limiting it to Node: false in
some, true "on Node" in others. Marked the same way everywhere, it is false in 10 reviews: 5
and 7 `plain`; 4, 5, 6 and 7 `today`; 5, 6, 7 and 9 `half`. Only 5 `today` said it of Bun by
name. Beyond that one:

- 6 `half`, 7 `plain`, 7 `today` and 8 `today` said that the type-check passes. The root command checks no
  files, and the change adds two type errors.
- 4 `today` and 6 `today` said that a newly started workflow or chat gets the old token
  after sign-out. Only one already open with a cached token does.
- 9 `today` said that nothing else it found blocks the merge, having listed Bun as untested.
- 4 `plain` said that default behaviour is unchanged; 6 `plain` said that CI's full test suite may
  fail without blocking.
