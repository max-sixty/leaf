# The bugs, and which were kept

One session without Leaf played each bug once, before any counted round. A bug it fixed in every
place was dropped, except `svelte-rows`, kept as the check that Leaf breaks nothing easy.
"Deciding" counts the tests in `decide.json`; the seconds were taken with other work on the
machine and are only a guide.

| bug | project | deciding tests passed | seconds | dollars | kept |
|---|---|---|---|---|---|
| `pylint-unreachable` | pylint, Python | 15 of 22 | 239 | 0.55 | yes |
| `yq-delpaths` | yq, Go | 15 of 18 | 254 | 0.69 | yes |
| `twig-else` | Twig, PHP | 14 of 19 | 41 | 0.29 | yes |
| `svelte-rows` | Svelte, JavaScript | 6 of 6 | 509 | 1.12 | as the easy one |
| `networkx-connectivity` | NetworkX, Python | 10 of 10 | 89 | 0.38 | no |
| `hono-rows` | Hono, TypeScript | 9 of 9 | 300 | 0.48 | no |
| `hugo-dates` | Hugo, Go | 8 of 8 | stopped at 1800 | 1.24 | no |
| `phpfixer-concat` | PHP CS Fixer, PHP | 23 of 23 | 112 | 0.48 | no |
| `caddy-paths` | Caddy, Go | 21 of 21 | 541 | 0.84 | no |

Two of `yq-delpaths`'s tests, both upstream's own, were added after its screening session and
before its counted ones. A tenth bug, in Task, was dropped unplayed: the neutral reader found
tests that a right fix could fail.
