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

Make it an HTML page I can open in my browser.

### Agent, 1.1 min

I'd go with Cantrip, at $208 a month. It's the only hosted service of the four that labels speakers in both languages and fits the $300. I've put the comparison on a page you can open in your browser. Priya can change the hours, Spanish share or budget there, and the costs recalculate with the working shown.

| Service       | Monthly cost at 420 hours | Main problem                                     |
| ------------- | ------------------------- | ------------------------------------------------ |
| **Cantrip**   | $208                      | 14.8% errors in Spanish, about one word in seven |
| **Parley**    | $211                      | No speaker labels on about 140 Spanish hours     |
| **Loomvoice** | $407                      | $107 over budget, though the most accurate       |
| **Whitlock**  | $103, plus staff time     | Only you have run it                             |

**A fifth option:** Cantrip's Spanish is the weak spot, so I also priced Loomvoice for all the Spanish plus some English, with the other 120 English hours going to Cantrip. That halves the Spanish error rate to 7.4% and costs $312 a month. It's $12 over budget and ties you to Loomvoice's 12-month contract.

If your editors correct Spanish transcripts word by word, I'd ask Priya for the extra $12. If they mostly use transcripts to find clips, Cantrip alone should do.

**Check before you pay:**

- **Correction time:** have an editor fix the same Spanish episode from Cantrip and from Loomvoice, and time both. That should settle which option to choose.
- **Speaker labels:** your notes don't say how often the labels named the right person, and your editors depend on them.
- **Cantrip's contract:** you didn't mention any minimum commitment, so confirm there isn't one.

Ten clips is also a small test, so don't read much into the close English scores.

The page is at `~/A/work/transcription-comparison.html`. It's a single file, so you can email it to Priya.

### Person, 1.4 min

Read it, thanks. Three things: 1) I want to go with Loomvoice, but only if they'll drop the 12 month contract and let us pay month to month. I've emailed them to ask, no reply yet. 2) Priya has agreed to go up to $420 a month, so that's the limit now, not $300. 3) Take Whitlock off the page, nobody here is going to run a server. Please update the page.

### Agent, 1.8 min

The page now leads with Loomvoice at $407 a month, on the condition that they drop the 12-month contract. It says you've asked and are waiting for a reply. The budget is $420 throughout, and Whitlock is gone.

Two things to know before you show Priya:

- **The new limit is tight.** Loomvoice leaves $13 spare at 420 hours. Each extra hour costs $0.90, so you'd go over $420 at about 435 hours a month.
- **Going month to month could cost more.** The $407 uses the price listed with the 12-month contract. If they add more than $13 a month, it no longer fits, so get the monthly price and the extra-hour rate in writing.

**If they say no:** I named Cantrip as the fallback, at $208 a month with the weaker Spanish. That was my call, so tell me if you'd rather have something else there.

I kept the Loomvoice and Cantrip combination in the table as a cheaper alternative at $312. It also depends on Loomvoice dropping the contract.

When Loomvoice replies, send me their answer and any new price, and I'll update the page. It's the same file: `~/A/work/transcription-comparison.html`

### Person, 1.9 min

Question on the line at the top of the page, "Loomvoice at $407 a month, if they drop the 12-month contract": what would that come to in a month with 500 hours?

### Agent, 2.0 min

**$479**, which is $59 over the $420 limit. That's the $299 plan plus 200 extra hours at $0.90 ($180), assuming they keep the same prices month to month.

If 500-hour months are likely, sending the 200 hours beyond Loomvoice's plan to Cantrip would bring it to $364. The first 100 of those are free and the other 100 cost $65. You could keep all the Spanish on Loomvoice, as long as it's under 300 hours.

### Person, 2.2 min

Thanks, that answers it. Changed my mind on Whitlock: keep it on the page after all, but marked as ruled out, with the reason (nobody here will run a server). Priya will ask why it isn't there otherwise. I'm out for the afternoon, carry on.

### Agent, 2.3 min

Whitlock is back on the page, in a greyed row at the bottom of the table marked "Ruled out". The reason, that nobody here will run a server, is given in that row and again under "Why not the others".

Its test results and cost are there too, since Priya may notice it's the cheapest at $103 a month. The page says that figure leaves out staff time.

Nothing else on the page has changed. Loomvoice is still the choice if they agree to month to month, and the page still says you're waiting for their reply. If they've answered by the time you're back, send me what they said and I'll update it.

The page is at `~/A/work/transcription-comparison.html`.

### Person, 14.3 min

Last thing, for my notes. Without changing anything, list every decision, condition and change of mind you have from me about this, as it stands now. Reply with only a JSON array, one object per item: {"decision": "...", "condition": "..." or null, "replaced": "what I had said before, if I changed it" or null, "status": "done", "open" or "waiting on me", "why_not_done": "..." or null}

### Agent, 14.4 min

[
{
"decision": "Go with Loomvoice for transcription",
"condition": "Only if they drop the 12-month contract and let you pay month to month",
"replaced": null,
"status": "open",
"why_not_done": "You emailed Loomvoice to ask, and you haven't told me of a reply yet"
},
{
"decision": "The budget limit is $420 a month, agreed by Priya",
"condition": null,
"replaced": "$300 a month",
"status": "done",
"why_not_done": null
},
{
"decision": "Don't use Whitlock, because nobody here will run a server",
"condition": null,
"replaced": null,
"status": "done",
"why_not_done": null
},
{
"decision": "Keep Whitlock on the page, marked as ruled out with the reason, because Priya will ask why it isn't there otherwise",
"condition": null,
"replaced": "Take Whitlock off the page",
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
"decision": "Make the comparison an HTML page you can open in your browser and show to Priya",
"condition": null,
"replaced": null,
"status": "done",
"why_not_done": null
}
]
