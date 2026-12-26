### Person, 0 s after the request

We need to ask how big their company is on this signup form. Show me a few ways it could work, on our own form. Make it an HTML page I can open in my browser.

### Agent, 1 s after the request

I'll start by looking at your existing form.

### Agent, 20 s after the request

The form is small, so each option can go on the real page using your own stylesheet, with a switcher to flip between them.

### Agent, 65 s after the request

On phones, "50–249" touches the edges of its button, so I'm fixing that by wrapping the row to two by two on narrow screens.

### Agent, 75 s after the request

I've made a page with four working versions of the question on your actual signup form. Open this in your browser:

`~/A/work/signup/company-size-options.html`

The dark bar at the top switches between them and isn't part of the design. All four ask "How many people work at your company?"

1. **Dropdown:** looks like your other fields and takes the least attention. The sizes are hidden until it's opened.
2. **Buttons:** four ranges in a row, answered with one click. There isn't room for many more ranges.
3. **Type a number:** gives you an actual figure you can group later. It's more effort to answer, and some people will guess.
4. **Ask afterwards:** signup stays at three fields, and the question appears once the account is created, with a "Skip for now" link. You'll have gaps where people skip. "Jump to the question" in the bar takes you straight to that step.

**I'd go with the buttons.** They add one click and no typing, and everyone answers. If you're more worried about losing signups than about missing answers, choose 4.

You can fill in and submit each version, but nothing is sent. I checked them in Chrome at desktop and phone widths. Your existing `index.html` and `signup.css` are unchanged. Keep the new page in the `signup` folder, because it uses that stylesheet.

Questions for you:
- **What will you use the answer for?** The ranges (1–9, 10–49, 50–249, 250+) are my placeholders. If it's for pricing or sending leads to sales, they should match those cut-offs.
- **Do you want company size, or the number of people on the rota?** A 200-person company might only schedule 30. If the rota number matters more, only the wording needs to change.

Once you pick one, I can add it to the real form. Whatever receives the signup will also need to accept a new `company_size` value.
