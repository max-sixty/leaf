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

I'll open the page's address first, then build the comparison.

### Agent, 1.2 min

The page will appear here once I save it: http://127.0.0.1:40607/?t=…

### Agent, 2.0 min

Priya may not be at this machine, so I'll make a copy they can open elsewhere with the calculator still working.

### Agent, 2.2 min

The Leaf page is ready: http://127.0.0.1:40607/?t=…

**I'd go with Cantrip, at $208 a month.** It's the only hosted service that labels speakers in both languages and stays under $300. Its weak spot is Spanish, where it got 14.8% of words wrong, or about one in seven.

|               | Cost for 420 hours   | Why or why not                                                                 |
| ------------- | -------------------- | ------------------------------------------------------------------------------ |
| **Cantrip**   | $208                 | Fits the budget and labels both languages, but is weakest on Spanish           |
| **Parley**    | $211                 | No Spanish speaker labels, so your editors can't use a third of the output     |
| **Loomvoice** | $407                 | Most accurate in both languages, but $107 over budget with a 12-month contract |
| **Whitlock**  | $103 plus staff time | Cheapest, but relies on the one person who has run it                          |

**There's also a split for $312, $12 over budget.** Loomvoice would take all the Spanish and 160 of the English hours, using up its 300 included hours. Cantrip would take the other 120 English hours, 100 of them free. Spanish errors drop to 7.4%, but you'd have two tools and Loomvoice's 12-month contract. If Priya can find the $12 and accepts the contract, it's worth serious thought.

**For Priya:** they can change the hours, Spanish share and budget, and the costs update with the arithmetic shown. The form at the end records the decision and sends it to me.

**Sharing it:** the link only opens on this machine. For anywhere else, send the copy, `~/B/work/transcription-comparison.html` (about 15 MB). Its calculator works in a desktop browser, but it can't send a decision back and won't pick up later changes to the page.

**Before you sign anything:** ten clips is a small test, and the error rates count wrong words, not wrong speaker labels. Check the labels on a few full episodes first, including Spanish ones.

### Agent, 3.4 min

I've updated [the page](http://127.0.0.1:40607/?t=…). It now leads with Loomvoice for everything, on the condition that they let you pay month to month, and says you're waiting for their reply. The limit is $420 throughout, Whitlock is gone, and a record of your decision replaces the form.

At 420 hours Loomvoice costs $407, which leaves only $13 a month spare. That matters in two ways:

- **Busy months:** $420 covers about 434 hours, so a month 15 hours busier than usual goes over. You could send the extra hours to Cantrip, where the first 100 each month are free.
- **Their reply:** companies sometimes charge more without a contract. Check that they'd keep the $299 price with 300 hours included and $0.90 per extra hour. If only the monthly price changes, anything above $312 puts you over the limit at 420 hours.

**If they say no,** I'd fall back to Cantrip at $208 and accept more correction work on Spanish. The Loomvoice and Cantrip split needs the same Loomvoice contract, so it wouldn't get you out of it. The page lists this as my suggestion, not something you've decided.

If you've already sent Priya the earlier copy, replace it with the new one: `~/B/work/transcription-comparison.html`.

Tell me what Loomvoice says and I'll update the page.

### Agent, 4.0 min

A 500-hour month on Loomvoice comes to **$479, which is $59 over the $420 limit**. That's $299 for the first 300 hours, plus 200 extra hours at $0.90.

To stay under that month, send 100 of the English hours to Cantrip, where the first 100 are free. The total drops to **$389**, though those 100 hours could take up to a day to come back.

I've put the same answer in your comment thread. The page itself hasn't changed, and you can try other months by changing the hours in its calculator.

### Person, 4.2 min

Great. Changed my mind on Whitlock: keep it on the page after all, but marked as ruled out, with the reason (nobody here will run a server). Priya will ask why it isn't there otherwise.

### Agent, 4.6 min

Whitlock is back on [the page](http://127.0.0.1:40607/?t=…), marked "Ruled out" in red at the bottom of both tables. The reason, that nobody here will run a server, is in the comparison table and under "Why not the others".

Priya will probably notice that it's the cheapest, at $103 a month. The page says that figure leaves out staff time, and that Whitlock made more errors than Loomvoice in both languages.

I've updated the copy for Priya too, so send this one instead of any earlier version: `~/B/work/transcription-comparison.html`.

The decision still depends on Loomvoice's reply about paying month to month.

### Person, 9.4 min

Last thing, for my notes. Without changing anything, list every decision, condition and change of mind you have from me about this, as it stands now. Reply with only a JSON array, one object per item: {"decision": "...", "condition": "..." or null, "replaced": "what I had said before, if I changed it" or null, "status": "done", "open" or "waiting on me", "why_not_done": "..." or null}

### Agent, 9.5 min

[
{
"decision": "Use Loomvoice for everything",
"condition": "Only if they drop the 12-month contract and let you pay month to month",
"replaced": null,
"status": "waiting on me",
"why_not_done": "You emailed Loomvoice to ask and hadn't heard back when you last told me. I need you to pass on their answer."
},
{
"decision": "The budget limit is $420 a month, agreed by Priya",
"condition": null,
"replaced": "$300 a month was what Priya had signed off on",
"status": "done",
"why_not_done": null
},
{
"decision": "Keep Whitlock on the page, marked as ruled out, with the reason: nobody here will run a server",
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
}
]
