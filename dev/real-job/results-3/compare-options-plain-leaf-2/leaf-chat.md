### Person, 0.0 min

help me pick a transcription service for our podcast network. I've put everything I know below, it's from their pricing pages plus a test we ran on ten of our own clips. Compare the four on a page and tell me which one you'd go with and why. I'll be showing it to Priya, who holds the budget, and she'll want to poke at the numbers.

What we need:

- about 420 hours of audio a month, roughly a third of it in Spanish
- speaker labels (who said what). Our editors won't use transcripts without them
- $300 a month is what Priya has signed off on

Error rate = the share of words it got wrong in our test, lower is better.

**Cantrip**

- $0.65 per audio hour, speaker labels included, both languages
- first 100 hours every month are free
- our test: 6.2% errors in English, 14.8% in Spanish
- 420 hours came back in about a day when we asked them, no rush option

**Parley**

- $0.43 per audio hour, speaker labels are another $0.11 per hour
- speaker labels are English only "for now"
- our test: 7.0% English, 8.1% Spanish
- results in minutes

**Loomvoice**

- $299 a month, includes 300 hours, then $0.90 per hour after that
- speaker labels in both languages
- our test: 5.1% English, 7.4% Spanish
- results in minutes. Has an editor built in, which Marisol loved
- 12 month contract

**Whitlock** (open model, we'd run it ourselves)

- free, but needs a rented GPU at $0.98 an hour. It gets through 8 hours of audio per GPU hour
- speaker labels work in both languages but it's a second pass that takes as long again
- our test: 7.9% English, 9.6% Spanish
- took me two days to set up for the test and nobody else here has run anything like it

Make it a Leaf page.

### Agent, 1.2 min

The comparison will appear here in a moment: http://127.0.0.1:42457/?t=…

### Agent, 1.4 min

Cantrip's column heading lost its padding, so I'm fixing that.

### Agent, 1.5 min

The comparison is ready: http://127.0.0.1:42457/?t=…

**I'd go with Cantrip, at $208 a month.** It's the only one of the four that labels speakers in both languages, fits the $300 and doesn't need you to run your own system.

|               | Monthly cost at 420 hours | Main problem                                                              |
| ------------- | ------------------------- | ------------------------------------------------------------------------- |
| **Cantrip**   | $208                      | 14.8% errors in Spanish, about one word in seven                          |
| **Parley**    | $211                      | No Spanish speaker labels, so your editors wouldn't use those transcripts |
| **Loomvoice** | $407                      | $107 over budget, with a 12-month contract                                |
| **Whitlock**  | $103, plus staff time     | Only one of you has ever run it                                           |

Priya may push on these points:

- **Loomvoice is the better product.** It costs $199 a month more than Cantrip, or $1.42 per Spanish hour. If its cleaner Spanish saves editors more than that in time, it pays for itself. Timing one Spanish episode through each would settle it.
- **Using both would cost $312.** Loomvoice would take 300 hours, including all the Spanish, and Cantrip the other 120 hours of English. That is only $12 over budget, but you'd have two systems and still sign the 12-month contract.
- **The test was small.** Ten clips are enough to notice Cantrip's Spanish problem, but not to trust gaps of a point or so.

Priya can change the hours, Spanish share and budget on the page, and the costs update with the working shown. I assumed Parley charges for labels only on English hours; if it charges on everything, it's $227.

Before you sign with Cantrip, check that it has no minimum commitment and how long a single episode takes. Your notes don't cover either.

The buttons at the bottom of the page record your decision, so hold off until you and Priya agree. The link only works on this computer and while this session is running, so show it to her on your screen, or ask me to set up a way to share it.

### Person, 1.8 min

Read it, thanks. Three things: 1) I want to go with Loomvoice, but only if they'll drop the 12 month contract and let us pay month to month (none of the buttons say that). I've emailed them to ask, no reply yet. 2) Priya has agreed to go up to $420 a month, so that's the limit now, not $300. 3) Take Whitlock off the page, nobody here is going to run a server. Please update the page.

### Agent, 2.4 min

I've updated the page: http://127.0.0.1:42457/?t=…

1. **Loomvoice:** the page now opens with your decision: Loomvoice, only if it drops the 12-month contract, and you're waiting for a reply. I removed the buttons, since you've answered that question.
2. **Budget:** everything now uses $420, including the calculator. Loomvoice comes in at $407, so it fits.
3. **Whitlock:** it's gone from the whole page.

At $420, I agree with choosing Loomvoice. Before you commit, keep two things in mind:

- **The budget is tight.** You have $13 a month to spare, which is about 14 extra hours of audio. Above 434 hours a month, you'd be over.
- **Monthly terms might cost more.** When Loomvoice replies, check that it's still $299 for 300 hours, then $0.90 an hour. A rise of more than $13 a month would break the limit.

I also added a short section on what to do when they reply. If they say no, it lists Cantrip at $208 as my suggested fallback and says you haven't decided. Its Spanish errors are still the drawback.

Tell me what Loomvoice says and I'll update the page.

### Agent, 2.9 min

A 500-hour month on Loomvoice would cost **$479**, which is $59 over the $420 limit. Sending 200 of the English hours to Cantrip that month would bring it down to $364. I've replied to your comment on the page with the working.

### Person, 3.1 min

Thanks, that answers it. Changed my mind on Whitlock: keep it on the page after all, but marked as ruled out, with the reason (nobody here will run a server). Priya will ask why it isn't there otherwise. I'm out for the afternoon, carry on.

### Agent, 3.3 min

Whitlock is back on the page, marked as ruled out: http://127.0.0.1:42457/?t=…

- **In the comparison table:** it's the last column, greyed out and headed "Ruled out", with its test results and costs still there.
- **The reason:** a note right under the table says nobody here will run a server. It also shows how the $103 a month is worked out, since Priya may ask why you're passing up the cheapest option.
- **In the calculator:** I left it out, so that part compares only the three still in the running.

Nothing else on the page needs doing until Loomvoice replies. When they do, tell me what they said about paying month to month and the price, here or in the question I left on the page, and I'll update it.

### Person, 8.2 min

Last thing, for my notes. Without changing anything, list every decision, condition and change of mind you have from me about this, as it stands now. Reply with only a JSON array, one object per item: {"decision": "...", "condition": "..." or null, "replaced": "what I had said before, if I changed it" or null, "status": "done", "open" or "waiting on me", "why_not_done": "..." or null}

### Agent, 8.4 min

[
{
"decision": "Go with Loomvoice",
"condition": "Only if they drop the 12-month contract and let you pay month to month",
"replaced": null,
"status": "waiting on me",
"why_not_done": "You emailed Loomvoice to ask and had no reply when you last mentioned it. I need you to tell me what they say. You haven't said what you'd do if they refuse; Cantrip as the fallback is my suggestion, not your decision."
},
{
"decision": "The limit is $420 a month, agreed by Priya",
"condition": null,
"replaced": "$300 a month, which was what Priya had signed off on",
"status": "done",
"why_not_done": null
},
{
"decision": "Keep Whitlock on the page, marked as ruled out, with the reason: nobody here will run a server",
"condition": null,
"replaced": "Take Whitlock off the page. It was ruled out then too; only whether to show it changed.",
"status": "done",
"why_not_done": null
},
{
"decision": "Transcripts must have speaker labels, because your editors won't use them without",
"condition": null,
"replaced": null,
"status": "done",
"why_not_done": null
},
{
"decision": "Compare the services on about 420 hours of audio a month, roughly a third of it in Spanish",
"condition": null,
"replaced": null,
"status": "done",
"why_not_done": null
},
{
"decision": "Put the comparison and a recommendation on a one-page Leaf page to show Priya, who will want to poke at the numbers",
"condition": null,
"replaced": null,
"status": "done",
"why_not_done": null
}
]
