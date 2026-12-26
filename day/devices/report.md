**Did anything that matters go wrong today that didn't on last night's Leaf? Yes, one fault, in two forms.** When words of their own were typed on one device and the answer was sent from the other, today's Leaf refuses it as "Not saved — Changed elsewhere". Done didn't go in (3 of 3 tries), and three picks made with no signal were taken off again (2 of 2). On last night's Leaf neither happened (0 of 2 each). `new-widgets/shared-words` mends both, but at 0d4054e32 pressing Done on both devices at once can leave the question with no answer ([check](check/README.md)). It wasn't on main at 01:24 UTC.

Today is 09729e9a8, old is 1469adb64. Laptop: Firefox 1440x900. Phone: WebKit 390x844, then Chromium at an Android phone's size. Claude on Opus wrote four pages.

**What this person would tell a colleague:** "I start a sentence at my desk and finish it on the bus, and it's nearly always there, even after the laptop dies. But look twice after pressing Done on the phone, because it sometimes doesn't take it, and with no signal it tells you it has gone when it hasn't."

## Faults, worst first

| Fault | Today | Old | Cause |
| --- | --- | --- | --- |
| **New.** Done, or picks made with no signal, refused when their own words came from the other device ([Done](done-refused-changed-elsewhere.jpg), [picks](picks-gone-without-words.jpg)). A second press of Done goes in. | 3 of 3, 2 of 2 | 0 of 2, 0 of 2 | `server/records/admission.ts:1160`, `staleDecisionError`, since #11777: it takes the words for another browser's act |
| A sentence typed on the laptop goes from both devices, silently, when they type on the phone in the same letter about a second later ([picture](sentence-typed-on-laptop-gone.jpg)) | 2 of 2 within a second, 0 of 3 from 1.5 s | 1 of 1, 0 of 1 | `packages/playground/widgets/lf-playground.ts:1300`: each save carries the whole letter |
| With no signal, two tabs of one browser pick by turns; the last to deliver replaces the other's whole answer, silently (found in the [check](check/README.md)) | 1 of 1 | 1 of 1 | `staleDecisionError` compares browsers, not tabs |
| With no signal, a sent comment says "Queued for Claude" for about 20 s ([picture](no-signal-says-queued.jpg)). Then the page says "Page offline — ask Claude for it", though only the phone is cut off | 2 of 2 | 1 of 1 | `browser/runtime/records/thread/workflow.ts:105`, `browser/runtime/state/activity-words.ts:320`. #11818 on main covers a failed send, not one with no answer yet |
| Three picks in the table made with no signal, then the phone's browser is thrown out: the notice says "Changed your choice in" and the page's title, so nothing tells them which of twelve rows to do again ([picture](lost-picks-not-named.jpg)) | 2 of 2 | 1 of 1 | `lf-playground.ts:1300`, `record` uses the same words for every change |
| A change they had undone comes back with a new version, and the whole letter fills the comment box, unsent ([picture](undone-change-comes-back.jpg)) | 2 of 2 | 1 of 1 | One press was recorded as two changes and Undo takes back one; not traced further |

Main, read at 01:24 UTC, has no fix for any of these.

## The update and each restart

| What happened (UTC) | Half done | What they saw, and for how long | What came back | What Claude had |
| --- | --- | --- | --- | --- |
| Night: Claude quit, then `--resume` | three things sent from the phone | "Not sent yet", "Page offline" until the resume | all, within 1 s of the phone waking | each once |
| 23:12 update to today's Leaf, about 30 s | an answer of their own, two comments, a reply | the pages reloaded | all the words. The phone lost its place on two pages (2015 px and 700 px down, back to the top); kept in every lab try since, on today's and the old one, so I can't say if it is new | nothing twice |
| 23:55 the cloud machine rebooted by itself, about 2 min | a comment on the laptop, a reply on the phone | pages back at the same addresses 20 s after the resume | both, word for word | each once |
| 00:00:18 the laptop died while they typed on the phone | a comment on each, a pick | "Not sent yet"; the phone was cut off for about 27 s, then "Away" until Claude's first turn | all | each once, 2–4 s after the resume |
| 00:01 to 01:04 the laptop slept with half a reply | the phone finished that reply and sent it, commented on the plan and edited a letter; then its browser was closed | "Queued for Claude", then "Not sent yet". On reopening: "Not sent. Kept as a draft", with Resume writing | all three as unsent drafts, one press from the words; the laptop still showed its shorter reply until the phone's page opened | each once, after they pressed send again |

## What held up

- **Handovers:** over 20 in the middle of something, compared on both screens and in the log. Apart from the faults above, every word, pick, slider, suggestion and settled thread was the same on both.
- **Signal:** five cuts within two minutes on the day's own pages, and three within two minutes on both phones in the lab. Nothing was lost or sent twice.
- **The end of the day:** both devices held the same twelve picks, settings and letter. All 24 comments and replies are in the log once, reached Claude and were answered.
- **The phone alone:** finding what waits, a long reply, editing with the keyboard up, comments on a cell and on a picture, search and zoom all worked. A new version landing under a finger moved nothing.
- **The phone's browser killed**, with a signal, 0.3 s after it went to the back, mid-reply: the words were on the laptop and were finished there. With no signal, 10 s after the last letter, the half reply came back as a draft and was sent once.

## Small things

- The save, undo and copy buttons under an editable letter are 20 px on a phone.
- Picks made with no signal vanish without a word if the browser dies before it goes to the back (both versions).

## What I didn't get to

- A real phone: these are desktop browsers at a phone's size, so real keyboards, suspended tabs and radio weren't tried.
- The 200 acts: the list has 174, with some of the lab's among them, and about 135 signal changes by script.
- Why the phone lost its place at the update.
- Cuts of four to five minutes on the Android phone; the longest there was about 20 s.
