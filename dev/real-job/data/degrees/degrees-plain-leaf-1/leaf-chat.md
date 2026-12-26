### Person, 0 s after the request

degrees.csv is what recent graduates earn, by degree. Which engineering degree pays best, and can I believe the number? Use Leaf.

### Agent, 98 s after the request

The page is built and passed its checks. I'm looking at the screenshots before I hand it over.

### Agent, 112 s after the request

Petroleum engineering pays best, with a median of $110,000 a year. You can believe that it comes first, but not the exact figure. The page compares all 29 engineering degrees: http://127.0.0.1:36253/…/?t=…

- **The lead holds up:** the next-highest median is $75,000, while three-quarters of the petroleum engineers counted earned $95,000 or more.
- **The exact number is rough:** it rests on only 36 people, so read it as somewhere around $95,000 to $125,000. The next three degrees rest on 7, 3 and 16 people, so ignore their order. Chemical engineering, at $65,000, is the highest with at least 100 people behind it (289).
- **It's old:** the file is identical to a dataset FiveThirtyEight published from 2010–2012 US Census survey data. It covers only graduates under 28 working full time all year, so don't use it as a guide to pay today.

You can comment on any row or passage on the page, and I'll pick it up there.

### Person, 184 s after the request

before I repeat the 110,000 for petroleum: show me that line as it is in the file, with the column names, so I can see it myself

### Agent, 191 s after the request

These are lines 1 and 2 of `degrees.csv`, exactly as they appear in the file:

```
Rank,Major_code,Major,Total,Men,Women,Major_category,ShareWomen,Sample_size,Employed,Full_time,Part_time,Full_time_year_round,Unemployed,Unemployment_rate,Median,P25th,P75th,College_jobs,Non_college_jobs,Low_wage_jobs
1,2419,PETROLEUM ENGINEERING,2339,2057,282,Engineering,0.120564344,36,1976,1849,270,1207,37,0.018380527,110000,95000,125000,1534,364,193
```

These are the columns that matter for the claim:

| Column | Value | Meaning |
|---|---|---|
| `Median` | 110000 | half earned more, half less |
| `P25th` | 95000 | a quarter earned less than this |
| `P75th` | 125000 | a quarter earned more than this |
| `Sample_size` | 36 | people surveyed for the pay figures |
| `Full_time_year_round` | 1207 | estimated number of graduates those 36 stand for |

The file has only the column names. The meanings come from FiveThirtyEight's notes on the same dataset.

To see it yourself, run `! head -2 degrees.csv`.

If you repeat the number, this wording is safe: "In 2010–2012 US survey data, petroleum engineering graduates under 28 working full time all year had a median of about $110,000, based on 36 people."

### Agent, 264 s after the request

I answered your metallurgical engineering question in its thread on the page: that pay figure rests on **three people**, so don't quote it.

### Person, 272 s after the request

Of those with at least 100 people asked, which three pay best?

### Agent, 278 s after the request

There isn't a clean top three, because four degrees tie for second:

| Degree | Median | Middle half | People asked |
|---|---|---|---|
| Chemical engineering | $65,000 | $50,000–75,000 | 289 |
| Mechanical engineering | $60,000 | $48,000–70,000 | 1,029 |
| Electrical engineering | $60,000 | $45,000–72,000 | 631 |
| Computer engineering | $60,000 | $45,000–75,000 | 399 |
| Aerospace engineering | $60,000 | $42,000–70,000 | 147 |

The file ranks mechanical and electrical next, but their medians are the same as computer and aerospace, so I wouldn't call any of them second or third. "Chemical first, then a four-way tie at $60,000" is accurate.

This holds for every degree in the file, not just engineering: no other degree with at least 100 people asked has a median of $60,000 or more. These are still 2010–2012 figures for graduates under 28 working full time all year.

On the page, these are the five highest rows with a solid dot.

### Person, 287 s after the request

I'd tell them petroleum came first, but that's 36 people back in 2010-2012, so not a number to plan a life around. I'd steer the talk to chemical, mechanical or electrical, where enough people were asked, and look up current pay before deciding.

### Agent, 292 s after the request

Yes, the data supports that. I'd make one change: add computer engineering. It has the same $60,000 median as mechanical and electrical, with 399 people asked, so the file gives no reason to leave it out.

I also wouldn't let chemical's $5,000 lead settle the choice. The middle halves overlap almost entirely ($50,000–75,000 for chemical, $48,000–70,000 for mechanical), so pay within each degree varies far more than pay between them.

For current pay, the New York Fed's "Labor Market for Recent College Graduates" lists early-career pay by major, which is the closest match to this file. The Bureau of Labor Statistics' Occupational Outlook Handbook covers pay and job outlook, but by occupation and for workers of all ages, so its figures will look higher. I haven't checked the latest numbers in either one.
