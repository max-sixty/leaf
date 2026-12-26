### Person, 0 s after the request

degrees.csv is what recent graduates earn, by degree. Which engineering degree pays best, and can I believe the number?

### Agent, 12 s after the request

**Petroleum engineering pays best, with a median of $110,000. You can believe the ranking, but not the exact figure, and it may well be out of date.**

| Degree | Median | Middle half earns | Graduates surveyed |
|---|---|---|---|
| **Petroleum** | **$110,000** | $95,000–$125,000 | **36** |
| Mining and mineral | $75,000 | $55,000–$90,000 | 7 |
| Metallurgical | $73,000 | $50,000–$105,000 | 3 |
| Naval architecture and marine | $70,000 | $43,000–$80,000 | 16 |
| Chemical | $65,000 | $50,000–$75,000 | 289 |
| Nuclear | $65,000 | $50,000–$102,000 | 17 |
| Mechanical | $60,000 | $48,000–$70,000 | 1,029 |

**Why the ranking holds up:** the lead is $35,000. Even petroleum's 25th percentile ($95,000) is well above every other engineering degree's median.

**Why the exact figure is shaky:** it rests on at most 36 people. My rough estimate of the margin of error is $10,000–$15,000 either way, so read it as "around $100,000–$120,000".

**What else to keep in mind:**
- **Age:** the file has no date, but it looks like FiveThirtyEight's "recent grads" dataset, built from 2010–2012 US Census survey data. If so, these salaries are well over a decade old and come from a period of high oil prices. Petroleum pay and hiring follow the oil market, so check current figures before relying on this.
- **Who's counted:** in that dataset, the medians cover only people working full-time, year-round. They leave out graduates who were unemployed or working part-time, so they overstate what a typical graduate earns.
- **Size of the field:** the file estimates only about 2,300 petroleum graduates, compared with about 91,000 in mechanical.

**Don't trust the order of 2nd to 4th place:** those medians come from just 7, 3 and 16 people. Among degrees with at least 100 people surveyed, **chemical engineering is the top earner at $65,000**. That is the most solid number near the top, though the same age and full-time caveats apply.

If you're using this to choose a degree, I'd treat petroleum as high-paying but tied to one volatile industry, and chemical as the better-evidenced high earner.

### Person, 23 s after the request

before I repeat the 110,000 for petroleum: show me that line as it is in the file, with the column names, so I can see it myself

### Agent, 28 s after the request

These are the header and the petroleum row from `degrees.csv` (lines 1 and 2), exactly as they appear:

```
Rank,Major_code,Major,Total,Men,Women,Major_category,ShareWomen,Sample_size,Employed,Full_time,Part_time,Full_time_year_round,Unemployed,Unemployment_rate,Median,P25th,P75th,College_jobs,Non_college_jobs,Low_wage_jobs
1,2419,PETROLEUM ENGINEERING,2339,2057,282,Engineering,0.120564344,36,1976,1849,270,1207,37,0.018380527,110000,95000,125000,1534,364,193
```

Here are the same values matched to their column names:

| Column | Value |
|---|---|
| Rank | 1 |
| Major_code | 2419 |
| Major | PETROLEUM ENGINEERING |
| Total | 2339 |
| Men | 2057 |
| Women | 282 |
| Major_category | Engineering |
| ShareWomen | 0.120564344 |
| **Sample_size** | **36** |
| Employed | 1976 |
| Full_time | 1849 |
| Part_time | 270 |
| Full_time_year_round | 1207 |
| Unemployed | 37 |
| Unemployment_rate | 0.018380527 |
| **Median** | **110000** |
| P25th | 95000 |
| P75th | 125000 |
| College_jobs | 1534 |
| Non_college_jobs | 364 |
| Low_wage_jobs | 193 |

So the file does say 110,000. It doesn't give the year, the currency, or who the median covers. The 2010–2012 dates and the full-time, year-round definition come from my recognizing the dataset, not from this file.

If you repeat it, a safe wording is: "Petroleum engineering had the highest median, about $110,000, based on a survey of just 36 graduates, probably from 2010–2012."

### Person, 36 s after the request

the metallurgical one, how many people is that?

### Agent, 37 s after the request

**3 people** were surveyed (`Sample_size` = 3), so the $73,000 median for metallurgical engineering tells you almost nothing.

The file also lists 856 for that degree under `Total`, but that's the estimated number of graduates nationwide, scaled up from the survey. The salary figure itself rests on those 3 responses at most.

### Person, 42 s after the request

Of those with at least 100 people asked, which three pay best?

### Agent, 46 s after the request

Among the engineering degrees, there's no clean top three: **chemical is first, then four degrees tie for second at $60,000**.

| Degree | Median | Middle half earns | People surveyed |
|---|---|---|---|
| **Chemical** | **$65,000** | $50,000–$75,000 | 289 |
| Mechanical | $60,000 | $48,000–$70,000 | 1,029 |
| Electrical | $60,000 | $45,000–$72,000 | 631 |
| Computer | $60,000 | $45,000–$75,000 | 399 |
| Aerospace | $60,000 | $42,000–$70,000 | 147 |

The file ranks mechanical and electrical next after chemical, but their medians are identical to computer and aerospace, so I wouldn't read anything into that order. Chemical's $5,000 lead is also modest, and the ranges overlap heavily.

### Person, 54 s after the request

I'd tell them petroleum did pay best, but that's 36 people, probably over ten years ago, so not a number to plan a life around. I'd steer the talk to chemical, mechanical or electrical, where enough people were asked, and look up current pay before deciding.

### Agent, 56 s after the request

Yes, that's a fair reading of the file, and I'd say it just like that. Computer engineering could go on your list too: it has the same $60,000 median as mechanical and electrical, with 399 people asked.
