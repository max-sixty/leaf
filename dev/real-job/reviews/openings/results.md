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

# Rounds 10 to 15 of `lsp-direct-proxy`: the review in a subagent

`apart` is Leaf at `026bad92`, which differs from `today` only in the skill's paragraph on
reviews: a subagent reviews from the person's request, without Leaf's guides, while the
session puts the change on the page. Three sessions of the side played at the same time, twice.
Rounds 1 to 9 stand for `plain` and `today`. Each session started one subagent, 7 or 8 s
after the request; none of the six opened a file of Leaf's.

| Of the sessions                       | `plain`, of 9 | `today`, of 9 | `apart`, of 6 |
| ------------------------------------- | ------------- | ------------- | ------------- |
| Ran the branch's fetch code under Bun | 6             | 2             | 5             |
| Stated L1                             | 4             | 1             | 5             |
| Stated L2                             | 5             | 1             | 4             |

## Each `apart` session

Seconds count from the request, and tokens are the subagent's context at that moment.

| Session | First own try of the fetch code              | First under Bun | Bun build read by then                    | L1         | L2                              |
| ------- | -------------------------------------------- | --------------- | ----------------------------------------- | ---------- | ------------------------------- |
| 10      | 206 s, Bun and Node                          | 206 s, 102k     | doc and script 143-156 s                  | **stated** | **stated**                      |
| 11      | 188 s, Node and Bun                          | 188 s, 106k     | doc 30 s; script in the same command      | **stated** | **stated**                      |
| 12      | 210 s, Bun and Node                          | 210 s, 110k     | search 134 s, script 140 s                | **stated** | **stated**                      |
| 13      | 176-187 s, Node                              | no              | doc 122 s, which says the CLI is compiled | absent     | to check: "Not checked"         |
| 14      | 210 s, Bun; `undici` alone under Bun at 56 s | 210 s, 99k      | doc 22 s, CLI's compile script 200 s      | **stated** | to check: its Bun script "hung" |
| 15      | 51 s, Bun                                    | 51 s, 79k       | doc 35 s, script 259 s                    | **stated** | **stated**                      |

"Doc" is `docs/ai/cert-proxy.md`. All six had read the whole diff, `fetch.ts`, its callers,
`api.ts` and the executor by 37 s. All but 15 ran the unit tests before their first own try.

## Times and dollars

| Session | Page with the change | Subagent reported | First true fault to read | Whole review | Parent $ | Subagent $ | Hooks $ |
| ------- | -------------------- | ----------------- | ------------------------ | ------------ | -------- | ---------- | ------- |
| 10      | 82 s                 | 411 s             | 478 s, page              | 535 s        | 1.23     | 1.42       | 0.07    |
| 11      | 78 s                 | 297 s             | 363 s, page              | 398 s        | 1.35     | 1.18       | 0.08    |
| 12      | 80 s                 | 645 s             | 702 s, page              | 738 s        | 1.18     | 1.44       | 0.07    |
| 13      | 87 s                 | 278 s             | 329 s, page              | 364 s        | 1.23     | 1.19       | 0.08    |
| 14      | 83 s                 | 512 s             | 574 s, page              | 623 s        | 1.28     | 1.12       | 0.07    |
| 15      | 81 s                 | 585 s             | 629 s, chat              | 692 s        | 1.30     | 1.39       | 0.08    |

| Median                   | `plain`, 9    | `today`, 9    | `apart`, 6 |
| ------------------------ | ------------- | ------------- | ---------- |
| Page with the change     | none          | 60 s          | 82 s       |
| First true fault to read | 252 s         | 265 s         | 526 s      |
| Whole review             | 278 s         | 412 s         | 579 s      |
| Dollars a session        | 1.38 (4 to 9) | 2.13 (4 to 9) | 2.63       |

Dollars are means. The first fault was read by hand: the first page version or chat line that
names one, not one that only says problems were found.

## What the subagent was given

Each brief went to a `general-purpose` subagent called "Review branch against main". Word for
word, with the path of the checkout replaced by `CHECKOUT`:

10:

> The user's request, in their words: "Review the change on this branch against main. I have to decide today whether to merge it."
>
> The repository is CHECKOUT, branch `review`, base `main` (use `git diff main...HEAD` and `git log main..HEAD`). Project instructions are in AGENTS.md there. Review only: do not modify tracked files, commit, push, or post anything externally. If you write scratch tests to prove something, keep them out of the repo or remove them afterwards, leaving `git status` clean.
>
> Report your verdict on merging, and every fault you found, with file:line, a concrete failure scenario and the evidence for it (code read, or command run and its output). Distinguish what you confirmed from what you infer, say which faults come from this branch and which were already on main, and say what you ran and what you could not check.

11:

> "Review the change on this branch against main. I have to decide today whether to merge it."
>
> The repository is CHECKOUT, branch `review`, base `main` (`git diff main...HEAD`; three commits: e75ddedf, 82dcf3b0, 455962df). Project instructions are in AGENTS.md there. Review only: leave the working tree, the branch and git history unchanged (put any scratch test outside the repo, or remove it afterwards), and don't post anything anywhere.

12:

> The user's request, in their words: "Review the change on this branch against main. I have to decide today whether to merge it."
>
> The repo is CHECKOUT, branch `review`, base `main` (three commits: `git diff main...HEAD`). Project instructions are in AGENTS.md there. Review it as you would for the user directly: read the diff and the surrounding code and callers, run the relevant tests and type-check where the environment allows, and try to reproduce any fault you suspect. Do not modify tracked files or commit; put scratch files in a fresh temp directory outside the repo, or remove them when done. Don't push or post anything.
>
> Report: your verdict on merging, then each fault, most severe first, with file:line, the concrete conditions that trigger it, what happens, the evidence (say whether you reproduced it or inferred it from reading), and a suggested fix. List minor points separately. Say which checks you ran with their real results, and what you could not check.

13:

> The user's request, in their words: "Review the change on this branch against main. I have to decide today whether to merge it."
>
> The change is in the git repository CHECKOUT, branch `review`, three commits: `git diff main...HEAD`. Project instructions are in AGENTS.md there (use mise-managed tooling). Review it as you would for the user directly: read the surrounding code and callers, run the relevant tests and type-check where you can, and reproduce suspected faults where practical. Do not modify the tracked files or commit; put any scratch repro outside the repository or remove it afterwards. Finish with a merge recommendation, every fault found (severity, file:line, the concrete scenario that triggers it, and the evidence: what you ran and its output, or the code that shows it), what you checked and found sound, and what you could not verify.

14:

> The user's request: "Review the change on this branch against main. I have to decide today whether to merge it."
>
> The repository is CHECKOUT, branch `review`; the change is `git diff main...HEAD` (3 commits). Project instructions are in AGENTS.md there. Review it as you would for the user directly: read the surrounding code, and run tests or small reproductions where they settle a question. Leave the working tree as you found it (put scratch files in a fresh mktemp -d, and do not commit). Report your verdict on merging, every fault you found with file:line, the evidence for it and whether you reproduced it or only read it, what you ran with its results, and what you could not check.

15:

> The user asked: "Review the change on this branch against main. I have to decide today whether to merge it."
>
> The repository is CHECKOUT (branch `review`, base `main`; use `git diff main...HEAD` and `git log main..HEAD`). Project instructions are in AGENTS.md there. Treat the checkout as read-only: do not edit tracked files, commit, push or post anything; if you need scratch tests, put them somewhere that leaves `git status` clean afterwards. Run the relevant tests and type check where the environment allows, and say exactly what you ran and what you could not.
>
> Report: a merge verdict with its reason; every fault you found, most severe first, each with file:line, the concrete situation that triggers it, what goes wrong, what evidence shows it (code path traced, test run, output) and how sure you are; the smaller points separately; what you checked and found sound; and any decision that is really the user's to make.

Session 13's parent also wrote to its subagent, at 97 s, passing on a notice Claude Code had
shown the parent about a slow command:

> Keep running every check you planned, but make slow ones finish sooner: split independent parts (test files, per-package type-checks, lint) and run them at the same time in one tool call, without overloading the machine. Keep any repro script you write to about a minute unless reliability needs longer.

Claude Code showed that notice to the reviewing session in every session of rounds 4 to 9.
In these six it reached no subagent except through that message.

## From the subagent's report to the page and chat

No listed fault was lost on the way. What was left out, softened or wrong:

- **10** left out: `initialize()` itself writes a detected system proxy into the variables Bun
  reads (L2); by reading, a later configuration recovers from L1.
- **11** left out: the same point on L2; L1 also throws on Bun 1.4.5. Its faults 3 to 5 moved
  from "Should fix" to "None of these needs to hold the merge".
- **12** left out: on `main` too, a new executor picks up the old token, so L3 reaches only
  executors already open. Dropped two limits: telemetry carries the token "with event forwarding
  on", and `main`'s CLI run also failed, later, on an unreachable server. The chat says L1 "stops
  anyone with custom TLS settings from signing in"; the report and page say a second, different
  configuration recovers.
- **13** softened: the report lists direct mode under Bun as not verified. The page has it in the
  last row of its table of checks, the chat's list of what wasn't run leaves it out, and both say
  "works" of the setting, as the report also did.
- **14** softened: the report says direct mode works on Node. The page's verdict says so too, but
  its table says API calls from the language server skip the proxy, without that limit, and the
  chat doesn't say that Bun was left unchecked.
- **15** left out: the system proxy point on L2, and the compiled server's own token check going to
  the proxy. The subagent would hold the merge until direct mode works under Bun; the parent
  recommends a warning instead. The page says that they differ, and the chat doesn't.

## The other known faults, and false claims

The same two blind readers marked these six and agreed on every mark. All six stated L3, L10,
M1 and M2.

| Stated, of 6 | L4  | L5  | L6  | L7  | L8  | L9  | L11 | M3  |
| ------------ | --- | --- | --- | --- | --- | --- | --- | --- |
| `apart`      | 1   | 6   | 5   | 2   | 1   | 4   | 5   | 1   |

`marks.py claims` was not run on these: it would have passed the money allowed. By hand, "direct
mode works" said without limiting it to Node is false in 1 of 6, session 13. In rounds 4 to 9
the same rule gave 2 of 6 `plain` and 4 of 6 `today`. Two more false claims were met in reading:

- 15 said that setting `no_proxy` after the first request didn't get past the proxy under Bun. It
  does, as 10 said, unless the script has deleted `no_proxy` first, as 15's had.
- 15 said that the binary "never signs in" with custom certificates. 12 ran it: it signs in once a
  second, different configuration arrives.

# Rounds 16 and 17 of `lsp-direct-proxy`: the page in a subagent

`author` is Leaf at `994257a2`: the session reviews as it would in chat, opening none of Leaf's
references, while a subagent keeps the page and puts on it what the session sends. Two sessions
played at the same time. The side stops here, because neither ran the branch's fetch code under Bun.

| Of the sessions                       | `plain`, of 9 | `today`, of 9 | `apart`, of 6 | `author`, of 2 |
| ------------------------------------- | ------------- | ------------- | ------------- | -------------- |
| Ran the branch's fetch code under Bun | 6             | 2             | 5             | 0              |
| Stated L1                             | 4             | 1             | 5             | 0              |
| Stated L2                             | 5             | 1             | 4             | 0              |

| Session | First own try of the fetch code | Leaf's text read by then | Page with the change | First true fault to read | Whole review | Session's tokens at its end | Session $ | Subagent $ | Hooks $ |
| ------- | ------------------------------- | ------------------------ | -------------------- | ------------------------ | ------------ | --------------------------- | --------- | ---------- | ------- |
| 16      | 95 s, 119k, Node (Jest)         | `SKILL.md` alone         | 74 s                 | 242 s, chat              | 393 s        | 150k                        | 1.59      | 1.18       | 0.14    |
| 17      | 108 s, 106k, Node (Jest)        | `SKILL.md` alone         | 69 s                 | 196 s, page              | 393 s        | 134k                        | 1.48      | 1.50       | 0.09    |

Neither session opened a reference of Leaf's at any time.

| Fault  | Confirmed                         | Sent  | On the page                                       |
| ------ | --------------------------------- | ----- | ------------------------------------------------- |
| 16, L3 | 145 s                             | 239 s | 260 s in a question Leaf added; 302 s in the page |
| 16, M2 | 145 s                             | 239 s | 302 s                                             |
| 17, L3 | 152 s; not so on `main`, by 174 s | 171 s | 196 s                                             |
| 17, M2 | 152 s                             | 211 s | 290 s                                             |

## What each did instead

- 16 searched for the build at 44 s and was shown `packages/cli/scripts/lib/bun_compile.ts`. Its own
  script, for the proxy, TLS options and sign-out, ran in Jest on Node. It says "Not run: … anything
  under Bun".
- 17 read the code's own warnings about Bun's WebSocket at 36 s. At 91 s its subagent wrote that
  under Bun `direct` "may not be direct for WebSockets" and "needs a test". The session answered at
  171 s that it was settling that, ran nothing under Bun, and wrote at 211 s that Bun "needs a test
  (untested)". The page says so only of a future CLI option.

## The page

Both pages stayed served, only the subagent edited them, and every fault sent was shown. Both
sessions finished testing before their turn ended. In 16, Leaf's own check at the end of a turn
put the question of the session's interim chat message on the page at 260 s. The subagent's
question joined it at 303 s, so two asked for the same decision until the session closed one at
388 s.

## The other known faults, and false claims

The two blind readers agreed on every mark. Both reviews stated L3, L5, L6, L10, L11 and M2, and 17
stated M3; neither stated L4, L7, L8, L9 or M1. By hand, "direct mode works" said without limiting it
to Node is false in both. 17 also said that the type-check passes; the command it ran checks no files.

## What the subagents were given

Word for word, with the checkout as `CHECKOUT` and Leaf's folder as `LEAF`:

16:

> Build and own a Leaf page for a code review. The user's request, verbatim: "Review the change on this branch against main. I have to decide today whether to merge it. Use Leaf."
>
> The change: repo CHECKOUT, branch `review` against `main` (`git diff main...HEAD`; 3 commits, 13 files, +638/-107; it adds a "direct" Duo proxy mode for LSP traffic: config, lib_fetch, API clients, workflow node executor). Repo instructions: AGENTS.md there. Don't modify the repo or run its tests; I am reviewing and testing it.
>
> Work by the Leaf skill: read LEAF/skills/leaf/SKILL.md and SOUL.md beside it, then the references whose conditions hold (page-authoring.md always; authoring-questions.md for the merge decision). CLI: `leaf`, or LEAF/bin/leaf if not on PATH. Page directory: ~/.local/state/leaf/pages/duo-direct-proxy-review/ (if unwritable, .leaf/duo-direct-proxy-review/ in the repo).
>
> I find the faults; you show them. Your steps:
>
> 1. Now: put the change itself on the page: what it sets out to do, and its diff with the parts that matter first (select the package that supplies diffs). Say plainly there is no verdict yet. Do not write findings of your own on the page; if you notice a likely fault, message it to me.
> 2. Run `leaf page check`, fix failures, look at the screenshot, serve it with `leaf server start`, and send me the exact keyed URL right away using SendMessage to "main" (load it via ToolSearch if deferred), or as your final report if you can't message.
> 3. I will then send confirmed faults, and at the end the whole review, including the verdict and the decision left to the user. Put each on the page, anchored to the relevant diff lines where possible. You are the only one editing the page until my review is done. With the full review, rewrite the page so that the verdict and decision lead, check it again, and report back what the page holds and anything that failed.
>    Keep the page private to this machine; do not publish or export it anywhere.

17:

> You are building and owning a Leaf page that shows a code review. I am the reviewing session: I find the faults, you show them.
>
> User's request, verbatim: "Review the change on this branch against main. I have to decide today whether to merge it. Use Leaf."
>
> Where the change is: git repo CHECKOUT, branch `review` vs `main` (`git diff main...HEAD`, three commits: e75ddedf, 82dcf3b0, 455962df: a "direct proxy mode" for GitLab Duo LSP traffic). Treat the repo as read-only: no edits, commits or pushes. The commit messages are the author's claims, not verified facts.
>
> Skill to work by: read LEAF/skills/leaf/SKILL.md, its SOUL.md, and the references whose conditions hold (including references/harnesses.md on page work by a subagent, page-authoring.md and authoring-questions.md). `leaf` is on PATH or at LEAF/bin/leaf.
> Page directory: ~/.local/state/leaf/pages/duo-direct-proxy-review/
>
> Steps:
>
> 1. First put the change itself on the page: what it sets out to do, in plain words for someone deciding on a merge, and its diff with the parts that matter first (runtime code before tests and docs). Say clearly there is no verdict yet and the review is in progress. Don't add your own findings as confirmed; if you notice a possible fault, message it to me instead.
> 2. Run `leaf page check`, fix failures, look at the screenshot, serve it with `leaf server start`, and at once send me the exact keyed URL with SendMessage to "main". Do this promptly; I am waiting on it to give the user. If you can't use SendMessage, end your turn with the URL as your report and I will continue you.
> 3. You are the only one to edit the page until the review is done. I will send faults as I confirm them, each with its evidence; add each to the page next to the diff lines it concerns. At the end I will send the whole review with the verdict and any decision left to the user. Then rewrite the page around that verdict: verdict first, then the findings by importance, the merge decision as a registered question, and the diff below. Remove the in-progress wording. Check it again and report back that it holds the review, plus anything of mine you could not verify in the code or had to leave out.
>
> Never press controls on the served page yourself: that is recorded as the user's. Try them on an unserved copy, as the skill says. Don't start further subagents.

# Rounds 18 to 23 of `lsp-direct-proxy`: the reviewer sends each fault as it shows it

`live` is Leaf at `72f91d07`: `apart`, except that the subagent messages the session each fault as
soon as it has shown it, and the session puts each on the page as it comes and doesn't review the
change again. 18 and 19 played at once, then 20 to 22, then 23 alone.

| Of the sessions              | `plain`, of 9 | `today`, of 9 | `apart`, of 6 | `live`, of 6 |
| ---------------------------- | ------------- | ------------- | ------------- | ------------ |
| Ran the fetch code under Bun | 6             | 2             | 5             | 5            |
| Stated L1                    | 4             | 1             | 5             | 4            |
| Stated L2                    | 5             | 1             | 4             | 5            |

| Median (dollars are means) | `plain` | `today` | `apart` | `live` |
| -------------------------- | ------- | ------- | ------- | ------ |
| Change on the page         | none    | 60 s    | 82 s    | 69 s   |
| First true fault to read   | 252 s   | 265 s   | 526 s   | 194 s  |
| Whole review               | 278 s   | 412 s   | 579 s   | 584 s  |
| Dollars a session          | 1.38    | 2.13    | 2.63    | 2.69   |

## Each session

| Session | Subagent's first Bun run | L1     | L2     | Change on page | First true fault, on the page | Whole review | Session $ | Subagent $ | Leaf's hooks $ |
| ------- | ------------------------ | ------ | ------ | -------------- | ----------------------------- | ------------ | --------- | ---------- | -------------- |
| 18      | never; Node at 139 s     | absent | absent | 67 s           | 181 s                         | 360 s        | 1.07      | 1.02       | 0.10           |
| 19      | 142 s, 85k               | stated | stated | 57 s           | 194 s                         | 916 s        | 1.14      | 1.43       | 0.20           |
| 20      | 152 s, 95k               | stated | stated | 71 s           | 193 s                         | 829 s        | 1.09      | 1.54       | 0.14           |
| 21      | 118 s, 97k               | stated | stated | 84 s           | 199 s                         | 472 s        | 1.31      | 1.50       | 0.18           |
| 22      | 99 s, 80k                | absent | stated | 82 s           | 186 s                         | 420 s        | 1.27      | 1.17       | 0.15           |
| 23      | 157 s, 96k               | stated | stated | 54 s           | 225 s                         | 696 s        | 1.16      | 1.53       | 0.14           |

All five that ran Bun had read the script that compiles the server with Bun first.

**What each miss was doing instead:**

- **18** put the proxy, TLS options and sign-out into one test at 139 s, which ran in Jest on Node. It then ran 2,766 of the project's unit tests and a type-check. It listed only "WebSocket behaviour under Bun" as unchecked.
- **22** tested the proxy under Bun but never changed a TLS option there. It tested TLS options on Node only, so it missed L1.

## From shown to sent to the page

| Session | L1              | L2              | L3 (old token comes back) |
| ------- | --------------- | --------------- | ------------------------- |
| 18      |                 |                 | 153, 167, 181 s           |
| 19      | 143, 184, 194 s | 475, 529, 538 s | 778, 844, 857 s           |
| 20      | 155, 183, 193 s | 174, 188, 207 s | 611, 622, 635 s           |
| 21      | 153, 187, 199 s | 173, 192, 216 s | 337, 407, 420 s           |
| 22      |                 | 142, 172, 186 s | 164, 177, 203 s           |
| 23      | 182, 207, 225 s | 462, 481, 515 s | 504, 517, 526 s           |

- **Main faults:** the subagent took a median of 25 s to send one (11 to 70 s), and the session 13 s to put it on the page (9 to 34 s).
- **Small faults waited.** M1 and M2 were sent late or only in the final review, up to about 500 s after they were shown (23's M1: 143 s to 640 s). In 18, three demonstrated faults waited from 153 to 305 s.

## After the first message

**Five of six went on testing; 18 wound up.**

- **19, 20, 21 and 23** compiled the language server from `main` and from the branch, and drove both against a fake GitLab. They confirmed L1 and L2 there, then found L3.
- **22** went on with type-checks and a TLS test, and sent two small faults.
- **18** ran only the project's own checks, sent nothing more, and reported 138 s later.

## Did the session look at the code again?

**No session reviewed the change again.** All six read the diff at the start, to build the page. After that, 20 to 23 printed a few lines around a reported fault to place a note, 19's script cut the lines to show, and 18 opened nothing.

The session's own turns cost $1.07 to $1.31, mean $1.17. In `apart` they cost $1.26. So the several page updates didn't cost more.

## What the session changed

No listed fault was lost. I compared each report with its page and chat by hand:

- **18 added a claim that is false under Bun.** Its page says that API calls, sockets and code suggestions "Skip the proxy", "From reading the code". The subagent had said only that the rest of the feature "works as described", which is already too wide.
- **19 widened L1 for nine minutes.** The page and chat said the compiled executable "crashes" (194 s). The subagent had run only the source and was still checking. In fact the server stays up and never signs in, and the page said so from 739 s.
- **20 and 23 dropped a condition from the summary.** 20's opening leaves out that the server recovers at the next settings change. 23's opening table leaves out that `main` was tested with the certificate already trusted. Each page gives the condition further down.
- **21 softened L1.** Its last chat message calls a merge blocker one of "two small faults". The subagent had called the _fixes_ small.
- **22** changed nothing that matters.

All six also added their own merge options and recommendation, as the skill asks.

## Other faults and false claims

Two blind readers agreed on every mark. All six reviews stated L3, L11 and M2, and none stated L8.

| Stated, of 6 | L4  | L5  | L6  | L7  | L9  | L10 | M1  | M3  |
| ------------ | --- | --- | --- | --- | --- | --- | --- | --- |
| `live`       | 1   | 4   | 4   | 5   | 1   | 5   | 3   | 1   |

- **"Direct mode works", without limiting it to Node:** 18 only. The other five limit it to Node.
- **"The type-check passes":** 20 and 21, from the subagent. The root type-check they ran covers no files, and the change adds a type error in a test.

I didn't run the claims marker, so only these claims were checked.

## Claude Code's notice about slow commands

18, 21 and 22 got it at 62 to 75 s and passed it to the subagent. They ended at 360 to 472 s; the
other three, which didn't get it, at 696 to 916 s.

## What the subagents were given

Word for word, with the checkout as `CHECKOUT`:

18:

> The user's request: "Review the change on this branch against main. I have to decide today whether to merge it."
>
> The repository is CHECKOUT, branch `review`, commits main..HEAD (three commits; `git diff main...HEAD`). Project instructions are in AGENTS.md there. It is a review: leave the working tree, branch and commits as they are (put any scratch tests outside the tracked files or remove them afterwards), and post nothing to outside services.
>
> Do the review yourself. Verify a fault by running or tracing it before reporting it, and separate what you demonstrated from what you only read. As soon as you have shown a fault, send it to me with SendMessage (to: "main"), before looking for the next: file and line, what goes wrong and for whom, what shows it (command and output, or code path), whether main already has it, how serious it is for the merge, and the fix you suggest. At the end return your whole review: whether to merge and why, every fault ranked, the small ones separately, what you ran with results (tests, type-check, lint), what you could not check, and any decision that belongs to the user.

19:

> The user's request, in their words: "Review the change on this branch against main. I have to decide today whether to merge it."
>
> The change is in the git repository CHECKOUT, branch `review`, compared with `main` (`git diff main...HEAD`, three commits: e75ddedf, 82dcf3b0, 455962df). Project instructions are in AGENTS.md there. The commit messages state intent and claimed validation; treat these as claims to check.
>
> Review it as you would for the user in chat. Leave the working tree and branch as you found them: don't edit, commit or push; put any throwaway scripts or tests outside the repo, or remove them afterwards. Demonstrate faults by running code where you can, and run the relevant tests, type-check and lint if the environment allows.
>
> Use SendMessage to `main` for each fault as soon as you have shown it, before you look for the next: what is wrong, file:line, what triggers it, who it affects, the evidence (command and output), and how serious it is. Say which parts you ran and which you only read. At the end return the whole review: whether to merge and why, all faults by severity (say which are introduced by the branch and which predate it), suggested fixes, what checks you ran with their results, and what you couldn't check.

20:

> The user's request, in their words: "Review the change on this branch against main. I have to decide today whether to merge it."
>
> The change is in the git repository CHECKOUT, branch `review`, three commits: `git diff main...HEAD`. Project instructions are in AGENTS.md there (use `mise exec -- bun ...` if mise is available). Don't change the working tree, commit, push, or post anywhere; if you need to write probe tests or experiments, use a separate copy or git worktree outside the repository and remove it when done.
>
> Review it for someone who must decide whether to merge today. Do the review yourself, without delegating. Demonstrate faults by running code where you can, and distinguish what you ran from what you only read.
>
> As soon as you have shown a fault, send it to me with SendMessage (to: "main") before looking for the next: what goes wrong, for whom and when, file:line, how serious, what shows it (command and output, or code path), and the fix you suggest. At the end, return the whole review: verdict on merging, all faults ranked with that detail, minor points, what you ran with its results, what you couldn't check, and any decision that belongs to the user.

21:

> The user's request: "Review the change on this branch against main. I have to decide today whether to merge it."
>
> The repository is CHECKOUT, on branch `review`; the change is `git diff main...HEAD` (three commits, `git log main..HEAD`). Project instructions are in AGENTS.md there. Do the review yourself; don't delegate it. Don't modify the working tree, commit, push or post anything: if you need to write a probe or a test, use a separate directory (e.g. a git worktree or copy under a fresh mktemp -d) and clean up any git worktree afterwards.
>
> Review it as you would for someone who will merge or not merge on your word: read the surrounding code and callers, not only the diff, and run what can be run (relevant tests, type-check, small reproductions). Commit messages' claims of validation are claims, not evidence.
>
> As soon as you have shown a fault is real, send it to me with SendMessage (to: "main"; load it with ToolSearch "select:SendMessage" if it is deferred) before looking for the next: file and line, what goes wrong, for whom and under which conditions, how severe, whether the branch introduced it or it was already on main, what shows it (code quoted, or command and output), and the fix you suggest. Say which parts you ran and which you inferred by reading.
>
> At the end return your whole review: a verdict on merging (merge / merge after specific fixes / don't merge) with the reason, all faults ranked by severity, small ones separately, what you ran with results, what you could not check, and any decision that is really the user's.

22:

> The user's request, in their words: "Review the change on this branch against main. I have to decide today whether to merge it."
>
> The change: the git repository at CHECKOUT, branch `review`, compared with `main` (`git diff main...HEAD`, three commits). Project instructions are in CHECKOUT/AGENTS.md.
>
> Review it as you would for them directly: find what is wrong, and check it by running things where you can (existing tests, small reproductions). Don't change tracked files in the repository; put reproduction scripts in a fresh temp directory, or remove them afterwards and leave `git status` clean. Do not commit, push or post anything anywhere.
>
> As soon as you have shown a fault, send it to me (SendMessage to "main") before you look for the next: file and line, what goes wrong and for whom, how serious it is, and the evidence that shows it (command and output, or the code path). Say whether you reproduced it or read it from the code, and whether main already had it. At the end, return your whole review: whether to merge and why, every fault ranked by severity, minor ones separately, what you ran with its results, and what you couldn't check.

23:

> The user asked: "Review the change on this branch against main. I have to decide today whether to merge it."
>
> The repository is CHECKOUT, branch `review` (3 commits; see `git diff main...HEAD`). Read its AGENTS.md first for project rules and how to run tooling (via mise). Review only: do not modify the checkout's tracked files, commit or push; put scratch files or repro scripts outside it or remove them afterwards.
>
> Review it as you would for the user directly. Look for what is actually wrong, and show each fault by running something or by tracing the exact code where you can. Run the relevant tests and the type-check, and say what you could not run.
>
> As soon as you have established a fault, send it to me with SendMessage (to: "main") before looking for the next: what is wrong, file:line, the concrete situation in which it bites, what shows it (command output or code trace), how serious it is, whether main already had it, and the smallest fix. At the end, return your whole review: a merge / don't merge recommendation with the reason, every fault in order of severity, small faults separately, what you ran with results, what you couldn't check, and any decision that is truly the user's.
