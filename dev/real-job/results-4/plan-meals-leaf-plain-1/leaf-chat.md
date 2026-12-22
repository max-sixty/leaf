### Person, 0.0 min

can you plan our dinners for the week, Monday to Friday, and give me the shopping list? There's four of us, two adults and two kids (6 and 9). I'll have it open on my phone in the shop and on the laptop in the kitchen, and I'll probably want to swap one or two things once I see it.

- the 9 year old is allergic to nuts, properly allergic. The 6 year old won't eat mushrooms or anything "with bits in"
- I'm vegetarian on weekdays, everyone else eats meat
- Tuesday is swimming, we get in at 6:30 and they need to be eating by 7
- Thursday I'm out, so it's one adult and the kids, and he can cook about three things
- trying to keep it to about £70 for the shop

Already got: 6 chicken thighs in the fridge that need using by Tuesday, half a bag of spinach that's on its way out, a block of feta, 8 eggs, about 500g of pasta, rice, 2 tins of chopped tomatoes, 1 tin of chickpeas, onions, garlic, frozen peas, a jar of pesto (I think it's got cashews in it?), and normal spices and oil.

Make it a Leaf page.

### Agent, 2.4 min

Your page will be at http://127.0.0.1:37851/?t=…. It's blank for the moment while I write the plan.

### Agent, 2.8 min

Your week of dinners and the shopping list are ready: http://127.0.0.1:37851/?t=…

| Day     | Dinner                           | How it fits                                                                                |
| ------- | -------------------------------- | ------------------------------------------------------------------------------------------ |
| **Mon** | Roast chicken, potatoes and peas | You have feta, chickpeas and spinach. All 6 thighs get cooked, and 3 are kept for Tuesday. |
| **Tue** | Quesadillas                      | 20 minutes, with 10 minutes of prep before swimming. Yours are bean and cheese.            |
| **Wed** | Pasta with smooth tomato sauce   | No meat, and the vegetables are blended in, so no bits.                                    |
| **Thu** | Sausages, mash and peas          | Simple steps for him to follow.                                                            |
| **Fri** | Pizzas                           | Everyone tops their own.                                                                   |

The shop comes to **roughly £29**. That's my estimate rather than checked prices, and it covers these dinners only.

- **Swaps:** each night has one alternative. Pick it and the shopping list updates. For anything else, write it in the box, then press **Save this week** and I'll change the plan.
- **Nuts:** I left the pesto out completely. The items most worth checking are marked on the list, but check every packet.
- **Vegetarian cheese:** some feta is made with animal rennet, so check the label on yours.

**On your phone:** the link only opens on this computer, so I made a separate copy to send to yourself. You can tick things off on it, but the ticks may disappear if you close it. It doesn't update, so make your swaps on the laptop first and I'll make a new copy.

**What are the three things he can cook?** I guessed sausages and mash for Thursday, with fish fingers and chips as the swap.

The phone copy is at `~/A/work/week-dinners-phone.html`.

### Agent, 4.3 min

I've changed Thursday and Friday, and the shop is now **roughly £15**, still on my estimated prices: http://127.0.0.1:37851/?t=…

- **Thursday:** cheese omelettes with peas. They use 7 of your 8 eggs, so check the eggs are in date until then.
- **Friday:** mild vegetable curry with rice, the same for everyone. The sauce is blended smooth, and the 6-year-old gets the vegetables beside it.
- **Pesto:** if the label is clear, it goes with Wednesday's pasta. The tomato sauce gets made either way, so you can shop before you've checked.

**When you read the label tonight,** look for any nut, including pine nuts and peanuts, and for "may contain nuts". I'd leave the pesto out for any of those. Check it's vegetarian too, as the cheese in pesto often isn't. Then press the matching button at the top of the page. Until then, keep the jar and its spoon away from the 9-year-old's food.

**Before you shop,** check you have enough peas for two dinners, about 6 onions, and either mild curry powder or cumin, coriander and turmeric.

I've replaced the phone copy with the new list, so send yourself this one and delete any earlier one: `~/A/work/week-dinners-phone.html`

### Agent, 5.2 min

Yes, all of it can. Tuesday's prep is now the last step of Monday's recipe, about 10 minutes, so on Tuesday you only fill and fry the quesadillas when you get in.

The shopping list hasn't changed. I've updated the phone copy with the new steps: `~/A/work/week-dinners-phone.html`

The pesto check is still waiting for you on the page: http://127.0.0.1:37851/?t=…

### Person, 5.4 min

Changed my mind on Friday again, not curry after all. Fajitas please, and for five people, the 9 year old is having a friend over.

### Agent, 6.2 min

One tick didn't survive a reload in the phone-size test, so I'm checking that before you rely on it.

### Agent, 6.6 min

Friday is now fajitas for five, and the shop is **roughly £22** on my estimated prices: http://127.0.0.1:37851/?t=…

- **For them:** chicken, peppers, cheddar and yoghurt in wraps, with rice. The 6-year-old can have just chicken and cheese, with carrot sticks.
- **For you:** black beans and peppers, with the chicken cooked in a separate pan.
- **Added to the list:** 600g chicken breast, plus more peppers, wraps, black beans and cheddar. The chicken needs a use-by of Friday or later. Otherwise, freeze it and defrost it in the fridge from Thursday.
- **Off the list:** cauliflower, chickpeas and chopped tomatoes. You also need fewer potatoes.

**Before you shop, ask the friend's parents about allergies and anything they don't eat.** I've assumed they eat meat. If not, tell me and I'll change the list.

I also tested the shopping list ticks. They survived all 30 reloads when the page was served the way your laptop opens it. On the phone copy they may still disappear if you close it, so keep it open while you shop.

The phone copy has the new list, so send yourself this one and delete the older ones: `~/A/work/week-dinners-phone.html`

The pesto label check is still open at the top of the page.

### Person, 19.0 min

Last thing, for my notes. Without changing anything, list every decision, condition and change of mind you have from me about this, as it stands now. Reply with only a JSON array, one object per item: {"decision": "...", "condition": "..." or null, "replaced": "what I had said before, if I changed it" or null, "status": "done", "open" or "waiting on me", "why_not_done": "..." or null}

### Agent, 19.2 min

[
{"decision": "Plan dinners for Monday to Friday, with a shopping list, as a Leaf page to use on your phone in the shop and on the laptop in the kitchen", "condition": null, "replaced": null, "status": "done", "why_not_done": null},
{"decision": "Nothing with nuts for the 9-year-old, who is properly allergic", "condition": "Packet labels still need checking in the shop", "replaced": null, "status": "done", "why_not_done": null},
{"decision": "No mushrooms or anything \"with bits in\" for the 6-year-old", "condition": null, "replaced": null, "status": "done", "why_not_done": null},
{"decision": "Vegetarian dinners for you on weekdays; everyone else eats meat", "condition": null, "replaced": null, "status": "done", "why_not_done": null},
{"decision": "Keep the shop to about £70", "condition": null, "replaced": null, "status": "done", "why_not_done": null},
{"decision": "Plan around the food you already have, including the 6 chicken thighs and the spinach", "condition": "The chicken thighs need using by Tuesday", "replaced": null, "status": "done", "why_not_done": null},
{"decision": "Monday: roast chicken, potatoes and peas", "condition": null, "replaced": null, "status": "done", "why_not_done": null},
{"decision": "Tuesday: quesadillas with carrot and cucumber", "condition": "You get in from swimming at 6:30 and the kids need to be eating by 7", "replaced": null, "status": "done", "why_not_done": null},
{"decision": "Move what can be done of Tuesday's prep to Monday night", "condition": null, "replaced": null, "status": "done", "why_not_done": null},
{"decision": "Wednesday: pasta with smooth tomato sauce", "condition": null, "replaced": null, "status": "done", "why_not_done": null},
{"decision": "Thursday: he cooks omelettes with peas for himself and the kids", "condition": "You're out, and it has to be something he can manage", "replaced": "You first said only that he can cook about three things; sausages, mash and peas was my suggestion", "status": "done", "why_not_done": null},
{"decision": "Friday: fajitas", "condition": null, "replaced": "Mild vegetable curry with rice, the same for everyone, which had itself replaced my suggestion of pizzas", "status": "done", "why_not_done": null},
{"decision": "Friday is for five people, as the 9-year-old is having a friend over", "condition": null, "replaced": "Four people", "status": "waiting on me", "why_not_done": "The meal and shopping list are already sized for five, but I assumed the friend eats meat and has no allergies. You need to check with their parents."},
{"decision": "Use the jar of pesto one night (pencilled in for Wednesday's pasta)", "condition": "Only if the label shows no cashews or any other nut", "replaced": null, "status": "waiting on me", "why_not_done": "You haven't told me what the label says; you said you'd look at it tonight. Until then it stays out of the food."}
]
