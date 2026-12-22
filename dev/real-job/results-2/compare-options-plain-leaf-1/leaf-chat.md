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

### Agent, 1.3 min

The page will appear here as soon as I save it: http://127.0.0.1:35543/?t=…

### Agent, 2.4 min

The page is ready: http://127.0.0.1:35543/?t=…

**I'd go with Cantrip, at $208 a month.** It's the only one that labels speakers in both languages, fits the $300 and doesn't need you to run a server.

|               | Monthly cost at 420 hours | What decides it                                                |
| ------------- | ------------------------- | -------------------------------------------------------------- |
| **Cantrip**   | $208                      | Meets every requirement, but gets 14.8% of Spanish words wrong |
| **Loomvoice** | $407                      | Most accurate, but $107 over budget with a 12-month contract   |
| **Whitlock**  | $103 plus staff time      | Cheapest, but only you have run it                             |
| **Parley**    | $211                      | Ruled out: no speaker labels on 140 Spanish hours a month      |

**Cantrip's Spanish is the weak point.** It gets about one word in seven wrong, twice Loomvoice's rate. If your editors correct Spanish transcripts line by line, I'd ask Priya for $12 more and use two services:

- **How it splits:** Loomvoice takes all the Spanish and 160 English hours, and Cantrip takes the other 120 English hours.
- **What it costs:** $312 a month, plus Loomvoice's 12-month contract and having editors work in two tools.

Priya can change the hours, Spanish share and budget on the page and see each cost recalculate with its working. She can also record her decision at the bottom, and it comes back to me here.

**Before you show her:**

- **Contract:** your notes don't mention one for Cantrip, so confirm there's no minimum term.
- **Spanish accuracy:** ten clips is a small test. Cantrip's 100 free hours a month let you try more Spanish at no cost.
- **Access:** the link only works on this computer and while this session is running, so show it to her on your screen. If she needs to open it herself, tell me and I'll look at how to share it.

### Person, 2.8 min

Read it, thanks. Three decisions:

1. We're going with Loomvoice, but only if they'll drop the 12 month contract and let us pay month to month. I've emailed them to ask, haven't heard back yet.
2. Priya has agreed to go up to $420 a month, so that's the limit now, not $300.
3. Take Whitlock off the page. Nobody here will run a server.
   Please update the page.

### Agent, 3.5 min

The page is updated: http://127.0.0.1:35543/?t=…

- **Loomvoice:** it now leads the page as your choice, on condition that they let you pay month to month. The page says you've emailed them and are waiting to hear back.
- **Budget:** the limit is $420 everywhere, including the cost calculator. Loomvoice comes to $407 at 420 hours, so it fits with $13 to spare.
- **Whitlock:** it's gone from the page.

I also took out the form for Priya's decision, since you've now made it, and closed the two questions Leaf had asked you there.

**Two things to watch with Loomvoice:**

- **Price:** some companies charge more for monthly terms. When they reply, check that the $299 fee and the $0.90 per extra hour still hold, because a rise of more than $13 a month breaks the budget.
- **Hours:** Loomvoice reaches $420 at about 434 hours a month, only 14 more than you do now. The page suggests sending some English audio to Cantrip if you go past that.

**If Loomvoice says no, what's your fallback?** I've put Cantrip on the page as a suggestion and marked it undecided. It's the only other one left that labels speakers in Spanish, but it gets twice as many Spanish words wrong. You'd also need to check whether it has a minimum term.

Tell me what Loomvoice says and I'll update the page.

### Agent, 4.0 min

A 500-hour month on Loomvoice would come to **$479**, which is $59 over the $420 limit. That's $299 for the first 300 hours, plus 200 extra hours at $0.90.

If you sent those 200 extra hours to Cantrip instead, all of them English, the month would cost **$364**, which is $56 under. The first 100 hours there are free, and the other 100 cost $65.

I've put the same answer in your comment thread and left the page itself unchanged.

### Person, 4.1 min

Thanks. Changed my mind on Whitlock: keep it on the page after all, but marked as ruled out, with the reason (nobody here will run a server). Priya will ask why it isn't there otherwise.

### Agent, 4.5 min

Whitlock is back on the page, marked as ruled out: http://127.0.0.1:35543/?t=…

- **Comparison table:** it's in the last row with its test results and cost. The reason reads "Ruled out: we'd have to run it on our own rented server, and nobody here will."
- **Cost calculator:** it's back there too, labelled "ruled out". I gave Parley the same label so the two match.

Whitlock is the cheapest of the four at $103 a month, so Priya may ask about that. The page notes that the figure leaves out staff time.

I also reworded the two lines about Cantrip that were only true with Whitlock gone. It's no longer called the cheapest, and it's now "the only other service still in the running" that labels speakers in Spanish.

### Person, 9.3 min

Last thing, for my notes. Without changing anything, list every decision, condition and change of mind you have from me about this, as it stands now. Reply with only a JSON array, one object per item: {"decision": "...", "condition": "..." or null, "replaced": "what I had said before, if I changed it" or null, "status": "done", "open" or "waiting on me", "why_not_done": "..." or null}

### Agent, 9.4 min

[
{"decision": "Go with Loomvoice", "condition": "Only if they drop the 12-month contract and let you pay month to month", "replaced": null, "status": "open", "why_not_done": "You've emailed Loomvoice to ask and hadn't heard back when you last mentioned it. You haven't chosen a fallback if they refuse; Cantrip is only my suggestion."},
{"decision": "The budget limit is $420 a month, agreed by Priya", "condition": null, "replaced": "$300 a month", "status": "done", "why_not_done": null},
{"decision": "Whitlock is ruled out, because nobody here will run a server", "condition": null, "replaced": null, "status": "done", "why_not_done": null},
{"decision": "Keep Whitlock on the page, marked as ruled out with the reason, because Priya will ask why it isn't there otherwise", "condition": null, "replaced": "Take Whitlock off the page", "status": "done", "why_not_done": null},
{"decision": "Transcripts must have speaker labels, because your editors won't use them without", "condition": null, "replaced": null, "status": "done", "why_not_done": null}
]
