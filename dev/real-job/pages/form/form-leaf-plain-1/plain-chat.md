### Person, 0 s after the request

We need to ask how big their company is on this signup form. Show me a few ways it could work, on our own form. Make it an HTML page I can open in my browser.

### Agent, 64 s after the request

I put four versions of the question on your real signup page, all in one file you can open in your browser:

`~/B/work/company-size-options.html`

The grey bar at the top switches between versions and isn't part of the design. Everything below it uses your own form and styles, and it all works, but nothing gets sent. Your files in `signup/` are unchanged.

| Option | Good for | Cost |
|---|---|---|
| **1. Buttons** | All six sizes are visible and take one tap | Adds the most height to the form |
| **2. Dropdown** | Compact and matches the other fields | Takes two taps, and the sizes are hidden until it's opened |
| **3. Exact number** | Gives you a real headcount you can group however you like later | People have to think of a number, and some will guess |
| **4. Ask after signup** | The signup form stays exactly as it is, and the question gets its own screen | People can skip it, so you'll have gaps |

**I'd go with 1** if you need an answer from everyone. It's the quickest to answer, and the form stays on one screen on a typical laptop or close to it. If you're worried about losing signups, choose 4.

Before you build one, two things to settle:
- **Are these the right size ranges?** I made up 1–9, 10–24, 25–49, 50–99, 100–249 and 250+. If your pricing or sales team already uses set ranges, use those.
- **Do you want company size, or the number of people on the rota?** I asked "How many people work at your company?" A business with 200 staff might only schedule 30 of them. If this is for pricing or setup, "How many people do you schedule?" may be more useful.

Tell me which one you want and I'll add it to the real form. Whatever handles your signups will also need to accept a new `company_size` field.
