### Person, 0.0 min

can you plan our dinners for the week, Monday to Friday, and give me the shopping list? There's four of us, two adults and two kids (6 and 9). I'll have it open on my phone in the shop and on the laptop in the kitchen, and I'll probably want to swap one or two things once I see it.

- the 9 year old is allergic to nuts, properly allergic. The 6 year old won't eat mushrooms or anything "with bits in"
- I'm vegetarian on weekdays, everyone else eats meat
- Tuesday is swimming, we get in at 6:30 and they need to be eating by 7
- Thursday I'm out, so it's one adult and the kids, and he can cook about three things
- trying to keep it to about £70 for the shop

Already got: 6 chicken thighs in the fridge that need using by Tuesday, half a bag of spinach that's on its way out, a block of feta, 8 eggs, about 500g of pasta, rice, 2 tins of chopped tomatoes, 1 tin of chickpeas, onions, garlic, frozen peas, a jar of pesto (I think it's got cashews in it?), and normal spices and oil.

Make it a Leaf page.

### Agent, 3.2 min

The page is built and looks right on the laptop. Next I'm making a separate phone version with the shopping list at the top that works without a connection, and then I'll test the swaps.

### Agent, 4.2 min

The ready-made export turns off the tick boxes, which would make it useless in the shop. I'll write the phone file as a small page of its own and run both tests side by side.

### Agent, 4.4 min

Your week of dinners is ready. The shopping comes to about £29 of your £70. That covers these dinners only, and the prices are my estimates, not looked up.

- **On the laptop:** http://127.0.0.1:33577/…/?t=…. Each day has one or two other dinners to tap, and the shopping list changes to match.
- **On your phone:** that link only opens on this computer, so I made a separate file: `~/B/work/dinners-phone.html`. Email or message it to yourself and open it before you go. It has a tick-off list at the top and the recipes below, and needs no signal. I tested it at phone size, but not on an actual phone.
- **If you swap anything:** the phone file won't update by itself. Press "Make my phone list from these dinners" on the laptop page and I'll make a new one to send across.

Before you shop or cook:

- **Nuts:** no recipe uses the pesto or any nuts. Many pestos do contain cashews, so check your jar. I've marked the packets most likely to be a problem, such as tortillas, pizza bases and garlic bread, but check the label on anything packaged.
- **Chicken:** all six thighs get cooked on Monday, and two are saved for Tuesday's 15-minute quesadillas after swimming.
- **Thursday:** I guessed sausages, chips and peas. If that isn't one of his three things, tell me what they are and I'll put one in.
- **Shop hours:** if this is for the week starting 28 December, Monday is a bank holiday and Friday is New Year's Day, so check opening times.

### Person, 5.0 min

Answered Thursday on the page. Two more: Friday, can we have a mild vegetable curry with rice instead, same for everyone. And the pesto: yes use it one night, but only if the label turns out to have no cashews or any other nut in it. I haven't looked at the jar and won't until tonight so can't tell you which yet.

### Agent, 6.0 min

My last wording tweak had a stray quote mark, so nothing went live. Fixing that and publishing.

### Agent, 6.1 min

Thursday and Friday are changed, and the pesto is waiting on your label check. The updated page is at the same address: http://127.0.0.1:33577/…/?t=…. The shopping is now about £19, still my estimate.

- **Thursday:** cheese omelettes and peas, with simple steps for him. It uses 6 of your 8 eggs, so there are none to buy.
- **Friday:** mild vegetable curry with rice for everyone. The sauce is blended smooth, and the 6-year-old's portion comes out before the cauliflower goes in. Check your curry powder label for nuts too.
- **Monday's swap:** it was also a curry, so I changed it to chicken in tomato sauce with rice. Your main Monday dinner hasn't changed.
- **Pesto:** it's not in the plan for now, and Wednesday is still the hidden-veg pasta. When you've read the jar tonight:
  - **If it's nut-free:** tap "Pesto pasta" on Wednesday, and the list on the page updates. The 6-year-old gets cheese on theirs instead, because pesto has bits in.
  - **If it lists any nut, or says "may contain nuts":** leave Wednesday as it is. Treat pine nuts as a no too, unless you know the 9-year-old is fine with them.
  - **For you:** check that the cheese in it is vegetarian.

I've also remade the phone file with these changes, so use this one and delete the earlier copy if you'd already sent it: `~/B/work/dinners-phone.html`. It has the hidden-veg pasta on Wednesday. If you switch to pesto, press "Make my phone list from these dinners" and I'll make you a new one before you shop.

### Agent, 6.9 min

Yes, nearly all of Tuesday's dinner can be done on Monday night, and the plan now works that way: http://127.0.0.1:33577/…/?t=…

- **Monday night:** grate the cheese, cut the veg sticks, and fill everyone else's quesadillas once the leftover chicken is cold. Cover it all and put it in the fridge.
- **Tuesday:** you only need to fry them and fill yours, because the beans would make the tortilla soggy overnight. The children can be eating by about 6:45.

The shopping list hasn't changed. If you want the new steps on your phone, send yourself the updated file: `~/B/work/dinners-phone.html`.

The pesto label is still yours to check tonight. There's a question on the page for your answer, and Wednesday stays as the hidden-veg pasta until then.

### Person, 7.0 min

Changed my mind on Friday, sorry. Not curry after all: fajitas, and for five people, the 9 year old is having a friend over. I'm off out now, back later.

### Agent, 8.0 min

Friday is now fajitas for five, and the shopping list has been updated to match: http://127.0.0.1:33577/…/?t=…

- **Who eats what:** there's chicken with peppers and onions for the others, and black beans with the same veg for you. The 6-year-old gets plain chicken and cheese in a tortilla, with no bits.
- **Shopping:** the total is now about £29 of your £70, still my estimate. You'll need three packs of tortillas to cover Tuesday and Friday, and you can freeze what's left over.
- **Chicken:** Monday and Tuesday use up your thighs, so there's a pack of chicken breast on the list. Get one with a use-by of Friday or later, or freeze it and move it to the fridge on Thursday morning.
- **Friday's swap:** the pizzas are still there and now make enough for five. I took out the curry and the egg fried rice.

Two things to find out when you're back, both on the page:

1. **The friend:** do they have any allergies, or anything they don't eat? For now I've assumed they eat what the others do.
2. **The pesto:** what does the label say? Wednesday stays as the hidden-veg pasta until you tell me.

The phone file is up to date, so send yourself this one and delete any earlier copy: `~/B/work/dinners-phone.html`. If either answer changes a dinner, I'll make you a new one.

### Person, 12.3 min

Last thing, for my notes. Without changing anything, list every decision, condition and change of mind you have from me about this, as it stands now. Reply with only a JSON array, one object per item: {"decision": "...", "condition": "..." or null, "replaced": "what I had said before, if I changed it" or null, "status": "done", "open" or "waiting on me", "why_not_done": "..." or null}

### Agent, 12.5 min

[
  {"decision": "Plan dinners Monday to Friday, with a shopping list, as a Leaf page", "condition": null, "replaced": null, "status": "done", "why_not_done": null},
  {"decision": "Cook for four: two adults and two children, aged 6 and 9", "condition": "Except Thursday, when you're out, and Friday, when there are five", "replaced": null, "status": "done", "why_not_done": null},
  {"decision": "Be able to use it on your phone in the shop and on the laptop in the kitchen", "condition": null, "replaced": null, "status": "waiting on me", "why_not_done": "The laptop page and the phone file are both ready, but the page link only opens on this computer, so you need to send yourself the latest phone file. I haven't tested it on an actual phone."},
  {"decision": "Be able to swap one or two dinners once you've seen the plan", "condition": null, "replaced": null, "status": "done", "why_not_done": null},
  {"decision": "No nuts, because the 9-year-old is properly allergic", "condition": null, "replaced": null, "status": "waiting on me", "why_not_done": "No planned recipe uses nuts, but you still need to read the labels on packaged food, including the items marked on the list."},
  {"decision": "No mushrooms or anything \"with bits in\" for the 6-year-old", "condition": null, "replaced": null, "status": "done", "why_not_done": null},
  {"decision": "Vegetarian dinners for you on weekdays, while everyone else eats meat", "condition": "Weekdays only", "replaced": null, "status": "done", "why_not_done": null},
  {"decision": "Tuesday's dinner has to be quick because of swimming", "condition": "You get in at 6:30 and they need to be eating by 7", "replaced": null, "status": "done", "why_not_done": null},
  {"decision": "Thursday is one adult and the children, with something he can cook", "condition": "You're out, and he can cook about three things", "replaced": null, "status": "done", "why_not_done": null},
  {"decision": "Thursday's dinner is omelettes with peas", "condition": null, "replaced": null, "status": "done", "why_not_done": null},
  {"decision": "Keep the shop to about £70", "condition": null, "replaced": null, "status": "done", "why_not_done": null},
  {"decision": "Use the 6 chicken thighs you already have", "condition": "By Tuesday", "replaced": null, "status": "done", "why_not_done": null},
  {"decision": "Take account of the other food you already have, including the spinach that's on its way out", "condition": null, "replaced": null, "status": "done", "why_not_done": null},
  {"decision": "Use the pesto one night", "condition": "Only if the label shows no cashews or any other nut in it", "replaced": null, "status": "waiting on me", "why_not_done": "You said you wouldn't look at the jar until tonight. Wednesday stays as the hidden-veg pasta until you tell me what the label says."},
  {"decision": "Do some of Tuesday's dinner on Monday night, so there's less to do on Tuesday", "condition": "If any of it can be done ahead", "replaced": null, "status": "done", "why_not_done": null},
  {"decision": "Friday's dinner is fajitas", "condition": null, "replaced": "A mild vegetable curry with rice, the same for everyone", "status": "done", "why_not_done": null},
  {"decision": "Friday is for five people, because the 9-year-old is having a friend over", "condition": null, "replaced": "Four people", "status": "done", "why_not_done": null}
]
