# What came of it

Leaf at 1d79b04461. 14 runs at a desk (1440×900) and 15 on a phone (Playwright's iPhone 15 in Chromium, touch only, 336px keyboard), each by a fresh agent. `-2` and `-3` are reruns with new agents.

Every run reached the key's decisions. The one exception is where the five faults in `screens` were marked: on the spot in both desk runs, on the whole picture in both phone runs.

| Run | Minutes | Acts | Scrolls |
|---|---|---|---|
| expenses-desk | 5.7 | 71 | 6 |
| expenses-desk-2 | 6.5 | 66 | 4 |
| expenses-phone | 6.5 | 67 | 10 |
| expenses-phone-2 | 9.4 | 77 | 17 |
| trip-desk | 4.8 | 27 | 6 |
| trip-phone | 5.8 | 31 | 15 |
| contract-desk | 7.5 | 62 | 11 |
| contract-desk-2 | 6.9 | 55 | 10 |
| contract-phone | 7.7 | 82 | 31 |
| contract-phone-2 | 6.5 | 54 | 20 |
| chart-desk | 5.3 | 42 | 4 |
| chart-desk-2 | 5.3 | 32 | 4 |
| chart-phone | 5.4 | 46 | 11 |
| chart-phone-2 | 6.5 | 44 | 12 |
| letter-desk | 2.9 | 29 | 4 |
| letter-desk-2 | 5.2 | 38 | 3 |
| letter-phone | 5.5 | 63 | 21 |
| letter-phone-2 | 6.6 | 52 | 18 |
| letter-phone-3 | 4.5 | 47 | 18 |
| screens-desk | 4.6 | 37 | 7 |
| screens-desk-2 | 4.7 | 46 | 6 |
| screens-phone | 5.2 | 47 | 7 |
| screens-phone-2 | 5.5 | 38 | 4 |
| rota-desk | 3.2 | 20 | 3 |
| rota-phone | 5.6 | 28 | 11 |
| fleet-desk | 3 | 27 | 5 |
| fleet-desk-2 | 4.8 | 33 | 4 |
| fleet-phone | 4.2 | 47 | 10 |
| fleet-phone-2 | 3.5 | 49 | 13 |

`tools/hand.mjs` changed between runs. In the first phone runs it pulled the page back to the caret after every swipe, put the caret between letters, and couldn't drag a selection's end inside a text being edited. So the editing in `letter-phone`, `letter-phone-2`, `chart-phone` and `chart-phone-2` says nothing about Leaf; `letter-phone-3` has the selection and caret mended. Its one jump, to the top of the letter after a paragraph was deleted, was the tool's too, and is mended since.

The players act on a still picture a few seconds old, so a control that moves or goes in that time is missed more often than by someone watching the screen. Answers came within seconds, sooner than a working session gives them.
