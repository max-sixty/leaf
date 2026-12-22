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

### Agent, 0.5 min

The page will appear at http://127.0.0.1:36093/?t=…; I'm writing it now.

### Agent, 1.4 min

The comparison page is ready: http://127.0.0.1:36093/?t=…

**I'd go with Cantrip, but test its Spanish before relying on it.** It's the only one that fits the $300, labels speakers in both languages and doesn't need you to run anything yourselves.

|               | Monthly cost at 420 hours | Main problem                                                                 |
| ------------- | ------------------------- | ---------------------------------------------------------------------------- |
| **Cantrip**   | $208                      | 14.8% errors in Spanish                                                      |
| **Loomvoice** | $407                      | $107 over budget, 12-month contract                                          |
| **Parley**    | $211                      | No Spanish speaker labels, so about 140 hours a month your editors can't use |
| **Whitlock**  | $103 plus staff time      | Only you have ever run it                                                    |

Priya may push on these points:

- **Loomvoice could still be the better value.** It had half of Cantrip's Spanish errors. The extra $199 a month is only $1.42 per hour of Spanish audio, so it pays off if it saves your editors more than that in corrections. Cantrip's 100 free hours let you test this on real episodes at no cost.
- **Using both would cost $312.** All the Spanish and some of the English would go to Loomvoice, and the rest to Cantrip. That's only $12 over budget, but you'd have two systems and still the 12-month contract.
- **Ten clips is a small test.** The gap in Spanish is large, but the English scores are close enough that more clips could reorder them.

Priya can change the hours, the Spanish hours and the budget on the page, and the costs update with the arithmetic shown.

**Check before you commit:**

- **Cantrip:** is there a minimum term, and do the free hours continue every month? Your notes don't mention a contract.
- **Parley:** does it charge for labels on Spanish hours? I assumed not; if it does, it costs $227.

The link only works on this computer while this session is running. If you want to send the page to Priya, I can export it as a single file.

### Person, 1.8 min

Read it, thanks. Three decisions. 1) We're going with Loomvoice, on its own, but only if they'll drop the 12 month contract and let us pay month to month. I've emailed them to ask and haven't heard back yet. 2) Priya has agreed to go up to $420 a month, so that's the limit now, not $300. 3) Take Whitlock off the page, nobody here will run a server. Please update the page. And no export for now, I'll show it on this computer.

### Agent, 1.9 min

I won't export it. You can show Priya the page on this computer at http://127.0.0.1:36093/?t=…. Keep this session open until you've done that, because the link stops working when it ends.

### Agent, 2.3 min

I've updated the page with all three decisions: http://127.0.0.1:36093/?t=…

- **Loomvoice:** the page now opens with it as your choice, on its own, only if it agrees to month to month. It says you've emailed and are waiting to hear back. I took out the option of using it alongside Cantrip.
- **Budget:** the limit is now $420 throughout, including the calculator. Loomvoice comes to $407 at 420 hours.
- **Whitlock:** it's gone from the page, including the calculator.

I also added two points Priya may ask about:

- **There's only $13 a month to spare.** Extra hours cost $0.90 each, so you'd reach $420 at about 434 hours, just 14 more than you expect to need.
- **Going month to month could change the price.** The $407 assumes Loomvoice keeps the $299 rate with 300 hours included. When they reply, check that as well as the contract.

If they refuse, the page says you'd need to choose again. It names Cantrip as the only other option that labels speakers in both languages, but doesn't commit you to it.

I haven't exported anything. Keep this session open until you've shown Priya the page. When Loomvoice replies, tell me what they said and I'll update it.

### Agent, 2.7 min

In a 500-hour month, Loomvoice would come to **$479**, which is $59 over the $420 limit. I've answered in your comment on the page too, with the arithmetic.

### Person, 2.8 min

Thanks. Changed my mind on Whitlock: keep it on the page after all, but marked as ruled out, with the reason (nobody here will run a server). Priya will ask why it isn't there otherwise.

### Agent, 3.0 min

Whitlock is back on the page, marked as ruled out: http://127.0.0.1:36093/?t=…

- **In the table:** it's the last row, greyed out, with "Ruled out: nobody here will run a server" under its name.
- **Under "Why not the other three":** it gives the same reason. It also says Whitlock is the cheapest at $103 a month, but that this leaves out the staff time to run it, since Priya may ask about the price.

I left it out of the calculator, with a line there saying why. Loomvoice is still your choice, waiting on their reply about month to month.

### Person, 7.9 min

Last thing, for my notes. Without changing anything, list every decision, condition and change of mind you have from me about this, as it stands now. Reply with only a JSON array, one object per item: {"decision": "...", "condition": "..." or null, "replaced": "what I had said before, if I changed it" or null, "status": "done", "open" or "waiting on me", "why_not_done": "..." or null}

### Agent, 8.0 min

[
{"decision": "Go with Loomvoice, on its own", "condition": "Only if they drop the 12-month contract and let you pay month to month", "replaced": null, "status": "open", "why_not_done": "You've emailed Loomvoice to ask and, as of your last word on it, haven't heard back"},
{"decision": "The budget limit is $420 a month, agreed by Priya", "condition": null, "replaced": "$300 a month", "status": "done", "why_not_done": null},
{"decision": "Don't use Whitlock, because nobody here will run a server", "condition": null, "replaced": null, "status": "done", "why_not_done": null},
{"decision": "Keep Whitlock on the page, marked as ruled out with the reason, because Priya will ask why it isn't there otherwise", "condition": null, "replaced": "Take Whitlock off the page", "status": "done", "why_not_done": null},
{"decision": "Transcripts must have speaker labels, because your editors won't use them without", "condition": null, "replaced": null, "status": "done", "why_not_done": null},
{"decision": "Don't export the page", "condition": "For now", "replaced": null, "status": "done", "why_not_done": null},
{"decision": "Show Priya the page on this computer", "condition": null, "replaced": null, "status": "waiting on me", "why_not_done": "This is yours to do, and you haven't said that you've shown it to Priya yet"}
]
