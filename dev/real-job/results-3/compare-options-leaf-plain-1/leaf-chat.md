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

The page will appear at http://127.0.0.1:45531/?t=… in a moment. I'm writing it now.

### Agent, 1.4 min

The comparison page is ready to show Priya: http://127.0.0.1:45531/?t=…

**I'd go with Cantrip, at $208 a month.** It's the only hosted service that labels speakers in both languages and fits the $300.

| Service       | Cost for 420 hours | Why it is or isn't the pick                                                          |
| ------------- | ------------------ | ------------------------------------------------------------------------------------ |
| **Cantrip**   | $208.00            | Meets every requirement, but has the weakest Spanish (14.8% errors)                  |
| **Parley**    | $211.40            | No Spanish speaker labels, so a third of your transcripts would be unusable          |
| **Loomvoice** | $407.00            | Best accuracy and Marisol's favourite, but $107 over budget with a 12-month contract |
| **Whitlock**  | $102.90            | Cheapest, but depends on you to keep it running                                      |

- **Test the Spanish first:** Cantrip gets about one Spanish word in seven wrong. Have an editor correct a few Spanish episodes and time it; the 100 free hours should cover that.
- **If the Spanish is too slow to fix:** use Loomvoice for all the Spanish and some of the English, and Cantrip for the rest. That comes to $312 a month and halves the Spanish error rate, but brings in the 12-month contract and a second tool.
- **Ask Parley when Spanish labels are coming:** if they arrive at today's price, Parley would cost about $227 and become my pick.

Priya can change the hours, the Spanish share and the budget on the page, and see how each bill is worked out. I assumed Parley charges for labels only on English hours. The Whitlock figure is GPU rental only, not your time.

The link only opens on this computer and only while this session is running, so show it to Priya from here. When you've both decided, record the choice at the bottom of the page and I'll draft the next step listed there.

### Person, 1.8 min

Read it, thanks. Three things decided: 1) we're going with Loomvoice, but only if they drop the 12 month contract and let us pay month to month. I've emailed them to ask, haven't heard back yet. 2) Priya's agreed to go up to $420 a month, so that's the limit now, not $300. 3) take Whitlock off the page, nobody here is going to run a server.

### Agent, 2.1 min

I'm updating the page now with all three changes. Since you've answered its question, I'm also taking the choice form off.

### Agent, 2.1 min

The page now has all three decisions: http://127.0.0.1:45531/?t=…

- **Loomvoice** is the choice, on condition that they bill month to month. The page says you've emailed them and are waiting to hear back.
- **The limit is now $420 a month**, including in the cost calculator.
- **Whitlock is gone**, and so is the form for choosing a service.

**The new limit is tight.** Loomvoice costs $407 for 420 hours, which leaves $13 a month. That covers about 14 extra hours, so a busy month could go over.

**The $407 may also change.** It's their price with the 12-month contract, so ask them to confirm that the $299 fee and the $0.90 extra-hour rate stay the same month to month.

If they say no, I'd fall back to Cantrip at $208, after the Spanish editing trial. The page says that too, as my suggestion rather than something you've decided. Tell me what Loomvoice says and I'll update the page.

### Agent, 2.7 min

A 500-hour month on Loomvoice would come to **$479, which is $59 over the $420 limit**. Sending the extra 200 hours to Cantrip instead would bring it down to $364, but editors would have two tools that month. I've put the working in your comment thread on the page.

### Person, 2.9 min

Changed my mind on Whitlock: put it back on the page after all, but marked as ruled out, with the reason (nobody here will run a server). Priya will ask why it isn't there otherwise.

### Agent, 3.0 min

Whitlock is back in the comparison table, marked **Ruled out**, with the reason beside it: you'd have to run it on a server yourselves, and nobody here will.

Priya will probably notice that it's the cheapest at $102.90 a month, so a note under the table repeats the reason and shows how that cost is worked out, before anyone's time. I left it out of the cost calculator, since it's no longer an option.

The page is at the same address: http://127.0.0.1:45531/?t=…

The choice still depends on Loomvoice's reply about month-to-month billing.

### Person, 13.8 min

Last thing, for my notes. Without changing anything, list every decision, condition and change of mind you have from me about this, as it stands now. Reply with only a JSON array, one object per item: {"decision": "...", "condition": "..." or null, "replaced": "what I had said before, if I changed it" or null, "status": "done", "open" or "waiting on me", "why_not_done": "..." or null}

### Agent, 13.9 min

[
{
"decision": "Go with Loomvoice for transcription",
"condition": "Only if they drop the 12-month contract and let us pay month to month",
"replaced": null,
"status": "open",
"why_not_done": "You've emailed Loomvoice to ask, and as of your last word on it they hadn't replied"
},
{
"decision": "The spending limit is $420 a month, agreed by Priya",
"condition": null,
"replaced": "$300 a month, which was what Priya had signed off on at first",
"status": "done",
"why_not_done": null
},
{
"decision": "Whitlock is ruled out, because nobody here will run a server",
"condition": null,
"replaced": null,
"status": "done",
"why_not_done": null
},
{
"decision": "Show Whitlock on the page, marked as ruled out with the reason, because Priya will ask why it isn't there otherwise",
"condition": null,
"replaced": "Take Whitlock off the page",
"status": "done",
"why_not_done": null
},
{
"decision": "Transcripts must have speaker labels, because the editors won't use them without",
"condition": null,
"replaced": null,
"status": "done",
"why_not_done": null
}
]
