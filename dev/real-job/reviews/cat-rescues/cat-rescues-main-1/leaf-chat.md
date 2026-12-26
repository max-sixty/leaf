### Person, 0 s after the request

How many cats does the London Fire Brigade rescue in a year, what does that cost, and is it going up? Their list is in animal_rescues.csv, and I need the answer for our spring campaign to cat owners. Make it a Leaf page.

### Agent, 19 s after the request

The file stops at 31 May 2021, which matters for a campaign running now. I'll check whether a newer edition is available and look up Leaf's chart parts.

### Agent, 87 s after the request

Two fixes after looking at it: some chart labels collide on a phone, and my first suggested line said "338 cats" when the file only counts callouts.

### Agent, 102 s after the request

Your page is ready, with the answer, two charts and three lines the figures support for the campaign: http://127.0.0.1:36973/…/?t=…

In 2020, the last full year in the file, the brigade went to 338 cat callouts, which cost £135,827 in crew time. Callouts were flat at about 289 a year from 2009 to 2019, then jumped in 2020 and stayed high in early 2021.

**Your file stops on 31 May 2021, so it can't show whether callouts are rising now.** Look for a newer version on the London Datastore before you publish; I couldn't reach the site from here. If you save it in this folder, I'll update the page. Until then, keep the year next to every figure.

### Person, 228 s after the request

The £135,827 for 2020 - how did you work that out? I see it's hours x hourly rate and one callout has no cost, but did you add up a cost column in the file or calculate it yourself? And how are the hours counted, e.g. is a 20 min job charged as a full hour?

### Agent, 248 s after the request

I added up a cost column that's already in the file, `incident_notional_cost`, for the 2020 cat rows. As a check, I multiplied `pump_hours_total` by `hourly_notional_cost` on each row, and every one matched, giving the same £135,827.

| Hours recorded | 2020 cat callouts |
|---|---|
| 1 | 292 |
| 2 | 37 |
| 3 | 5 |
| 4 | 2 |
| 5 | 1 |
| None (no cost either) | 1 |

That's 394 hours, at £339 an hour for the earlier callouts and £346 for the rest. The callout with no cost was a cat trapped in furniture on 19 May, and it adds nothing to the total. At the one-hour minimum it would have added £346.

**A 20-minute job probably does count as a full hour, but the file doesn't say so.** Hours are only ever whole numbers, and 292 of the 337 costed callouts are down as exactly one hour, which fits rounding up. The file has the time of each call but no finish time or length in minutes, so I can't test it. The brigade could confirm the rule.

The hours are also "pump hours", which count each fire engine's time. One 2020 callout had two engines and is down as three hours.

For the campaign, "around £400 of fire crew time" is therefore the brigade's costing figure, and probably overstates the time actually spent on short jobs. "Each cat callout was costed at around £400 in 2020" is safer. I've added the rounding point to the page's cost section, but left the campaign line as it was; I can swap in the safer wording if you'd like.

### Person, 325 s after the request

Clear, thanks. Yes, swap in the safer £400 wording. Next: can you add cat rescues by borough to the page, over the whole list, so I can see where there are most?

### Agent, 364 s after the request

The page now has a chart of cat callouts for all 32 boroughs, and the £400 line reads "Each cat callout was costed at around £400 in 2020": http://127.0.0.1:36973/…/?t=…

Newham (178) and Haringey (176) had the most from January 2009 to May 2021, followed by Lambeth (167). Newham's total is only about 14 a year. If you count from 2017 onwards, Haringey leads.

These are totals, so boroughs with more homes and cats will tend to rank higher. Use them to decide where to focus, but not to say cats in Newham are more likely to need rescuing.

One question is still open on the page: whether you can get a newer version of the brigade's file. It would update the borough ranking too.

### Person, 464 s after the request

Great. Decision: the leaflet money goes to Newham, Haringey and Lambeth, the three with the most cat callouts, starting in March. And in the press release I'll quote that cats cost the brigade £135,827 in 2020. Anything wrong with quoting that?

### Agent, 490 s after the request

The number is right for this file, but **"cats cost the brigade £135,827" isn't safe to quote**. It sounds like money spent because of cats. The figure is notional: whole hours of crew time multiplied by an hourly rate, and the brigade would have paid much of that anyway.

I'd write this instead:

> "Cat callouts in 2020 took up fire crew time valued at £135,827, based on the London Fire Brigade's own hourly rate."

- **Source:** the total is our sum of the brigade's figures, so don't present it as a number the brigade announced. Ask its press office to confirm it, along with how it rounds hours.
- **Date:** keep "2020" in the sentence. By March the figure will be more than six years old in part, and a journalist may ask for a newer one.
- **Missing cost:** one of the 338 callouts has no cost recorded. It would add roughly £346, so it doesn't change the story.

**Leaflets:** Newham, Haringey and Lambeth are the top three over the whole list, and March comes just before the usual April rise in callouts. Lambeth's place rests on older years, though. From 2017 onwards it is joint eighth with 51, while Lewisham is third with 57. The gap is only six callouts, so Lambeth is still a reasonable choice, but Lewisham has the stronger case if you want recent demand.

I've added your leaflet decision, the Lambeth comparison and the press line to the page: http://127.0.0.1:36973/…/?t=…

### Agent, 520 s after the request

The page stays on the file you have, with all its figures unchanged. I replaced the advice to find a newer one with a reminder to say "in 2020" each time and not to say callouts "are rising": http://127.0.0.1:36973/…/?t=…

Two questions are waiting for you there:
- **Third borough:** do you want to keep Lambeth, or switch to Lewisham? Your choice of Lambeth stands unless you change it.
- **Press figure:** has the brigade's press office confirmed the £135,827 and how it rounds hours, or will you go ahead without asking? It's worth settling this before the press release goes out.

### Person, 578 s after the request

Good catch. I'll use your wording for the press line. Keeping Newham, Haringey and Lambeth, since I'm going by the whole list. And I'm staying on this file, as I ticked on the page.

### Agent, 589 s after the request

All three are settled on the page: Newham, Haringey and Lambeth with your reason, the press line marked as chosen, and the figures staying on this file: http://127.0.0.1:36973/…/?t=…

One question is left there: will you ask the brigade's press office to confirm the £135,827 and how it rounds hours, or go ahead without asking? The press line works either way, but I'd ask, because the total is our own sum and a journalist may check it with them.

### Agent, 690 s after the request

The press line stays as it is, and nothing else on the page needs you until you hear from the press office.

I've put two questions for them in the page's thread on that line: whether £135,827 is the right total for 2020, and whether a job shorter than an hour is costed as a full one. Tell me what they say, here or on the page, and I'll update the cost section and press line if anything differs: http://127.0.0.1:36973/…/?t=…

The page stops being served when this session ends. If the link is dead in the new year, ask me to reopen the cat rescues page.
