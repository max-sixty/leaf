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

### Agent, 1.5 min

The page will appear here: http://127.0.0.1:45723/?t=…. I'm writing it now.

### Agent, 1.7 min

The comparison page is up, and I'd go with **Cantrip at $208 a month**: http://127.0.0.1:45723/?t=…

It's the only one of the four that labels speakers in both languages, fits the $300, and doesn't need you to run a server.

|               | Cost for 420 hours a month | Why or why not                                                                     |
| ------------- | -------------------------- | ---------------------------------------------------------------------------------- |
| **Cantrip**   | $208                       | Meets every requirement, but has the worst Spanish: 14.8% errors                   |
| **Parley**    | $211.40                    | No Spanish speaker labels, so your editors couldn't use a third of the transcripts |
| **Loomvoice** | $407                       | Most accurate, but $107 over budget with a 12-month contract                       |
| **Whitlock**  | $102.90 plus your time     | Cheapest bill, but only you have ever run it                                       |

**If Spanish accuracy matters more:** you could split the work for **$312 a month**, $12 over budget. Loomvoice would take all the Spanish plus 160 English hours, which uses up its 300 included hours. Cantrip would take the other 120 English hours, mostly on its free tier. That halves the Spanish errors, but you'd be using two services and still signing Loomvoice's contract.

Priya can change the total hours, Spanish hours and budget on the page and see each cost worked out. There's also a form at the bottom to record the decision, which comes back to me.

The link only works on this computer and while this session is running, so show it to Priya on your screen, or tell me if they need to open it themselves.

Before you commit:

- **Does anyone correct the Spanish transcripts by hand?** If so, I'd lean towards asking Priya for the extra $12.
- **How many of the ten clips were Spanish?** If it was only a few, test more before signing a year with Loomvoice.
- **Does Cantrip have a contract?** Your notes don't mention one, so check that you can leave at any time.

### Person, 2.0 min

Read it, thanks. Three decisions: 1) We're going with Loomvoice, but only if they'll drop the 12 month contract and let us pay month to month. I've emailed them to ask, haven't heard back yet. 2) Priya has agreed to go up to $420 a month, so that's the limit now, not $300. 3) Take Whitlock off the page, nobody here is going to run a server. Please update the page.

### Agent, 2.6 min

I've updated the page with all three decisions: http://127.0.0.1:45723/?t=…

- **Loomvoice:** it's now the choice at the top, on condition that they let you pay month to month. The page says you've emailed them and are waiting to hear back.
- **Budget:** the limit is $420 throughout, including the calculator.
- **Whitlock:** it's gone from the page.

I also removed the decision form, since you've decided.

**The new budget is tight.** Loomvoice costs $407 for 420 hours, which leaves $13 a month. You'd go over the limit at about 435 hours, or if they charge more than $13 extra for dropping the contract. When they reply, check that the $299 plan and the $0.90 per extra hour still apply month to month.

**You haven't said what happens if Loomvoice says no.** The page says that's undecided and suggests Cantrip at $208 as the fallback, because it's the only other one that labels speakers in both languages. If you'd rather do something else, tell me and I'll change it.

Send me Loomvoice's answer when it comes and I'll update the page.

### Agent, 3.1 min

A 500-hour month on Loomvoice would come to **$479**, which is $59 over the $420 limit. I've replied to your comment on the page with the working, plus a way to bring it down to $364 by sending some of the English to Cantrip.

### Person, 3.2 min

Changed my mind on Whitlock: keep it on the page after all, but marked as ruled out, with the reason (nobody here will run a server). Priya will ask why it isn't there. I'm out for the afternoon, back later.

### Agent, 3.5 min

Whitlock is back on the page, marked **Ruled out**: http://127.0.0.1:45723/?t=…

- **In the comparison table:** it's the last row, greyed out, with its cost and test results. The drawback reads "Nobody here will run a server".
- **Under "Why Loomvoice":** a short entry gives the reason in full. It also explains why the lowest bill of the four, $102.90 a month, doesn't win, since Priya may well ask that next.
- **In the calculator:** I left it out, and a line there says why.

Two questions are waiting on the page for when you're back, and neither is urgent:

1. **What did Loomvoice say** about paying month to month, and do the prices stay the same?
2. **What do you want to use if they refuse?** I've suggested Cantrip.

### Person, 8.4 min

Last thing, for my notes. Without changing anything, list every decision, condition and change of mind you have from me about this, as it stands now. Reply with only a JSON array, one object per item: {"decision": "...", "condition": "..." or null, "replaced": "what I had said before, if I changed it" or null, "status": "done", "open" or "waiting on me", "why_not_done": "..." or null}

### Agent, 8.5 min

[
{"decision": "Make the comparison of the four services a one-page Leaf page to show Priya, with a recommendation and reasons", "condition": null, "replaced": null, "status": "done", "why_not_done": null},
{"decision": "Only use a service with speaker labels, because the editors won't use transcripts without them (about 420 hours a month, roughly a third in Spanish)", "condition": null, "replaced": null, "status": "done", "why_not_done": null},
{"decision": "Go with Loomvoice", "condition": "Only if they drop the 12-month contract and let you pay month to month", "replaced": null, "status": "open", "why_not_done": "You emailed Loomvoice to ask and, when you last mentioned it, hadn't heard back. You haven't said what to use if they refuse; Cantrip is only my suggestion."},
{"decision": "The budget limit is $420 a month, as agreed by Priya", "condition": null, "replaced": "$300 a month was what Priya had signed off on", "status": "done", "why_not_done": null},
{"decision": "Keep Whitlock on the page, marked as ruled out, with the reason that nobody here will run a server, because Priya will ask why it isn't there", "condition": null, "replaced": "Take Whitlock off the page. It was ruled out for the same reason then; only whether to show it changed.", "status": "done", "why_not_done": null}
]
