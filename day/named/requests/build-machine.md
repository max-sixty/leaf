want a page I can fiddle with to decide whether we buy our own build machine or keep paying for hosted CI minutes.

current state: ~45 builds per working day, 14 min each on the hosted runners, 21 working days a month. plan includes 3,000 min/month, then it's $0.008/min over that. the plan itself we'd keep either way so ignore its price.

proposed box: $1,150 one-off, about $18/month in electricity. same build took 9 min on a colleague's identical machine. it runs one build at a time. I'd guess 2 hours a month of someone looking after it, and we cost our time at $55/hour.

my pitch to our boss Ottoline was that it pays for itself inside a year. she asked me to show it and I realised I'd never put the upkeep time in.

knobs I'd like: builds per day, minutes per build on each side, per-minute price, box price, upkeep hours, hourly rate. also a switch for whether to count the developer waiting time saved, say 25% of the build time difference is time somebody is really sat waiting, and let me change that percentage. pretty sceptical of that number myself so I want it off to begin with.

need to see the break-even month over 3 years, or that there isn't one, and whether one box can even get through a day's builds in 8 working hours. would hate to buy it and then have a queue at 4pm
