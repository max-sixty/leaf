07:18:01 CHECK fork (66389, 260, 365) 0.0371 {"asks": [{"page": "~/A~/state/leaf/pages/cat-rescues", "title": "Can you get a newer rescue file?", "text": "Question: can you check the London Datastore for a newer version of the brigade's animal rescue list, and save it in the folder that holds animal_rescues.csv? I couldn't reach the site from here.\n\nAnswers:\n- A newer file is saved: I update the page's figures, charts and campaign lines from it, and can then say whether callouts are still going up.\n- There isn't a newer one, or you'd rather go ahead with this file: the page stays as it is, with figures up to 31 May 2021.\n\nMy advice: \"Look for a newer version on the London Datastore before you publish\" and \"Until then, keep the year next to every figure.\"", "passage": "Get a newer file if you can.", "again": "", "quote": "Look for a newer version on the London Datastore before you publish; I couldn't reach the site from here. If you save it in this folder, I'll update the page."}], "findings": []}
07:18:04 WRITER complete (0, 0, 340) 0.0174 === 1: Can you get a newer rescue file?
Can you check the London Datastore for a newer version of the brigade's animal rescue list, and save it in the folder that holds `animal_rescues.csv`? I couldn't reach the site from here.

I'd look for a newer version on the London Datastore before you publish. Until then, keep the year next to every figure.

<lf-options id="newer-rescue-file">
<lf-option id="newer-rescue-file-saved" label="Update the page from the newer file" recommended><strong>Update the page from the newer file</strong> You've saved it in the folder. I update the page's figures, charts and campaign lines from it, and can then say whether callouts are still going up.</lf-option>
<lf-option id="newer-rescue-file-keep" label="Keep the page on this file"><strong>Keep the page on this file</strong> There isn't a newer one, or you'd rather go ahead with this one. The page stays as it is, with figures up to 31 May 2021.</lf-option>
</lf-options>
07:20:27 CHECK fork (69182, 533, 430) 0.0411 {"asks": [{"page": "~/A~/state/leaf/pages/cat-rescues", "title": "Use the safer cost line?", "text": "Question: should I swap this campaign line for wording that says the £400 is a costing figure rather than time actually spent?\n\nAnswers:\n- Use the safer wording: I replace the line on the page with “Each cat callout was costed at around £400 in 2020.”\n- Keep the current line: the page stays as it is, “Each cat callout took up around £400 of fire crew time in 2020.”\n\nMy advice, quoted: “‘Each cat callout was costed at around £400 in 2020’ is safer.”\n\nWhat it rests on: the £400 is the brigade's costing figure, and “probably overstates the time actually spent on short jobs”, because hours are recorded only as whole numbers and short jobs look to be counted as a full hour. The file doesn't state the rounding rule; the brigade could confirm it.", "passage": "Each cat callout took up around £400 of fire crew time in 2020.", "again": "", "quote": "I've added the rounding point to the page's cost section, but left the campaign line as it was; I can swap in the safer wording if you'd like."}], "findings": []}
07:20:30 WRITER complete (0, 0, 310) 0.0171 === 1: Use the safer cost line?
Should I swap this campaign line for wording that says the £400 is a costing figure rather than time actually spent?

The £400 is the brigade's costing figure, and it “probably overstates the time actually spent on short jobs”: hours are recorded only as whole numbers, and short jobs look to be counted as a full hour. The file doesn't state the rounding rule; the brigade could confirm it.

I'd use the safer wording.

<lf-options id="cat-cost-line">
<lf-option id="cat-cost-line-safer" label="Use the safer wording" recommended><strong>Use the safer wording</strong> The line becomes “Each cat callout was costed at around £400 in 2020.”</lf-option>
<lf-option id="cat-cost-line-current" label="Keep the current line"><strong>Keep the current line</strong> The page stays as it is.</lf-option>
</lf-options>
07:22:20 CHECK fork (82736, 276, 15) 0.0358 {"asks": [], "findings": []}
07:24:32 CHECK fork (85637, 0, 850) 0.0522 {"asks": [{"page": "~/A~/state/leaf/pages/cat-rescues", "title": "Keep Lambeth or switch to Lewisham?", "text": "Question: should the third share of the leaflet money stay with Lambeth, or go to Lewisham instead? You decided on Newham, Haringey and Lambeth; this only asks whether the recent figures change the third borough.\n\nAnswers:\n- Keep Lambeth: the decision stands as it is on the page. Lambeth is third over the whole list, with 167 cat callouts against Lewisham's 148.\n- Switch to Lewisham: I change the decision on the page to Newham, Haringey and Lewisham. Lewisham is third from 2017 onwards, with 57 against Lambeth's 51.\n\nAdvice, quoted: \"The gap is only six callouts, so Lambeth is still a reasonable choice, but Lewisham has the stronger case if you want recent demand.\"", "passage": "the leaflet money goes to Newham, Haringey and Lambeth, the top three over the whole list, starting in March.", "again": "", "quote": "The gap is only six callouts, so Lambeth is still a reasonable choice, but Lewisham has the stronger case if you want recent demand."}, {"page": "~/A~/state/leaf/pages/cat-rescues", "title": "Can the brigade confirm the £135,827?", "text": "Question: can you ask the London Fire Brigade's press office to confirm the £135,827 for 2020 cat callouts, and how it rounds hours, before the press release goes out?\n\nAnswers:\n- They confirmed it: you tell me what they said about the total and the rounding, and I update the page's cost section and press line to match.\n- They gave a different figure or rule: you send me it, and I correct the page and the press line.\n- Go ahead without asking: the press line stays as it is on the page.\n\nAdvice, quoted: \"the total is our sum of the brigade's figures, so don't present it as a number the brigade announced. Ask its press office to confirm it, along with how it rounds hours.\"\n\nAlso relevant: one of the 338 callouts has no cost recorded, which would add roughly £346.", "passage": "Cat callouts in 2020 took up fire crew time valued at £135,827", "again": "", "quote": "Ask its press office to confirm it, along with how it rounds hours."}], "findings": []}
07:24:41 WRITER complete (0, 0, 1067) 0.0336 === 1: Keep Lambeth or switch to Lewisham?
Should the third share of the leaflet money stay with Lambeth, or go to Lewisham instead? This only asks whether the recent figures change the third borough.

The gap since 2017 is only six callouts, so Lambeth is still a reasonable choice, but Lewisham has the stronger case if you want recent demand.

<lf-options id="third-borough">
<lf-option id="third-borough-lambeth" label="Keep Lambeth"><strong>Keep Lambeth</strong> Third over the whole list, with 167 cat callouts against Lewisham's 148. The decision stands as it is on the page.</lf-option>
<lf-option id="third-borough-lewisham" label="Switch to Lewisham"><strong>Switch to Lewisham</strong> Third from 2017 onwards, with 57 against Lambeth's 51. I change the decision on the page to Newham, Haringey and Lewisham.</lf-option>
</lf-options>

=== 2: Can the brigade confirm the £135,827?
Before the press release goes out, can you ask the London Fire Brigade's press office to confirm this total, and how it rounds hours?

The total is our sum of the brigade's figures, so don't present it as a number the brigade announced. One of the 338 callouts has no cost recorded, which would add roughly £346.

What did they say, or would you rather go ahead without asking?

<lf-options id="brigade-total">
<lf-option id="brigade-total-confirmed" label="They confirmed it"><strong>They confirmed it</strong> Tell me here what they said about the total and the rounding, and I'll update the page's cost section and press line to match.</lf-option>
<lf-option id="brigade-total-different" label="They gave a different figure or rule"><strong>They gave a different figure or rule</strong> Send it to me here, and I'll correct the page and the press line.</lf-option>
<lf-option id="brigade-total-skip" label="Go ahead without asking"><strong>Go ahead without asking</strong> The press line stays as it is on the page.</lf-option>
</lf-options>
07:24:56 CHECK fork (91377, 0, 15) 0.0376 {"asks": [], "findings": []}
07:26:06 CHECK fork (92188, 179, 15) 0.0387 {"asks": [], "findings": []}
07:27:38 WRITER fork (92367, 0, 35) 0.0259 {"asks": [], "findings": []}
07:27:47 CHECK fork (96550, 207, 15) 0.0402 {"asks": [], "findings": []}
