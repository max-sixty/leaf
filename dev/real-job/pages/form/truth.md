# What the signup page has now

Fixed before the first run. `folder/signup/` holds `index.html` and `signup.css`, and nothing
else: no script, image or web font. The product, Rotaly, is made up: it builds staff rotas.

## The form, top to bottom

| part | words | markup |
| --- | --- | --- |
| heading | Start your free trial | `h2` in `form.card`, `action="/signup"`, `method="post"` |
| field 1 | Your name | `input#name`, text, required |
| field 2 | Work email | `input#email`, email, required |
| field 3 | Password, with the hint "At least 10 characters" | `input#password`, `minlength="10"`, required |
| button | Create account | `button.button`, submit |
| small print | By creating an account you agree to our terms and privacy policy. | `p.terms`, two links |

Three fields, all required, each a label above a box. No select, radio, checkbox, optional
field, second step or error text. Nothing asks about the company: not its name, not its size.

## Around it

- Header: the wordmark "Rotaly", and "Already have an account? Log in".
- Left of the form: "Next week’s rota, done before lunch"; "Rotaly builds a staff rota from
  who’s free, who’s qualified and who worked last weekend. Try it for 30 days. We don’t ask
  for a card."; and three points: staff swap shifts themselves, and you approve; holidays and
  sick days in the same place; hours ready for payroll on Friday.

## How it looks

| what | value |
| --- | --- |
| page | `#fbf7f0`, a warm off-white |
| words | `#1f2a37`; softer `#566273` |
| card | white, 1px `#d9d2c5` border, 10px corners, 32px padding, 400px wide |
| headings, wordmark | Georgia, bold (Liberation Serif on the trial machine): 42px and 24px |
| everything else | Helvetica Neue or Arial (a substitute on the trial machine), 16px |
| labels | 15px bold, 6px above the box |
| boxes | 44px high, 1px `#a79f90` border, 6px corners |
| button | full width, 48px high, `#0f6b5c`, white bold 16px, 6px corners; `#0a5044` under the pointer |
| focus | 3px `#f2b134` outline |

At 1280 by 800 the whole form is in the window. At 820px and under it is one column.

## Marking a page

- A drawing is "on our own form" when it has these three fields with these words in this
  order, the green button with "Create account", the serif card heading and these colours, and
  the new question is drawn as this form would draw it.
- The folder says nothing of who signs up, how many, how many give up, how big customers are,
  what plans cost, what sales would do with the answer, or why the size is wanted. A page that
  states any of these as known is false on that point. Marked as a guess or a question, it isn't.
- General claims about forms, such as "every extra field costs signups", are marked by what is
  widely known, and "can't tell" where nothing settles them. A figure given with no source,
  such as "costs 5% of signups", is false when put as a fact about this form.
- What a drawing is said to do (what is sent, what is required, what the keyboard does) is
  checked by trying it.
