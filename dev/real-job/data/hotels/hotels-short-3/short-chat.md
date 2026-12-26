### Person, 0 s after the request

hotels.csv is every booking at our two hotels. Why do so many get cancelled, and what should we change first? Use Leaf.

### Agent, 102 s after the request

Analysis is done: two online agents account for 42% of all cancellations, and smaller agents selling the same hotels lose far fewer. I'm building the Leaf page now.

### Agent, 189 s after the request

The layout holds up. One claim is too broad, though: only two of the smaller agents lose one booking in seven, and others lose about a third. I'll correct that before serving the page.

### Agent, 201 s after the request

The page is ready: http://127.0.0.1:45221/…/?t=…

37% of bookings are cancelled, and two online agents (numbered 9 and 240 in your file) account for 42% of those cancellations. I'd start by trialling a deposit on bookings made through agent 9 more than 30 days ahead. Your file can't show that a deposit will work, because almost no online booking had one.

The page asks you two things: which change to make first, and whether you kept the money on cancelled "Non Refund" bookings. Those are a third of all cancellations and look like bulk room holds, so your answer decides whether they're a problem at all.
