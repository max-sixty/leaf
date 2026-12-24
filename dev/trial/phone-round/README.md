# Three pages for the phone round

Each request in `requests/messages.json` was typed, word for word, into a fresh Claude Code
session with Leaf from `main` at 6cd9df8cd as its plugin. The session's working folder held
the files in `requests/<name>/` and nothing else (`helpdesk-page` had those of `helpdesk`).
All of it is invented. The four pictures in `requests/trail-signs/` are drawings standing in
for photos (`draw_photos.py`).

The `helpdesk` page comes from a changed request, `helpdesk-page` in `messages.json`. As first
worded, `helpdesk` got a plan in the terminal from both its sessions, in about 20 seconds, and
no page. The maintainer then had "on a Leaf page" and the names of its two files added, and one
more session ran. `snag-list` is its second session's page, because the first made a plain
HTML file of its own. `no-page/` holds what the three sessions without a page gave.

| Session | Leaf page | Packages selected | Words | Until the link | Cost |
|---|---|---|---|---|---|
| helpdesk, 1 | none, a plan in the terminal | | 844 | 22 s to the reply | $0.11 |
| helpdesk, 2 | none, a plan in the terminal | | 731 | 21 s to the reply | $0.09 |
| helpdesk-page, 1 | `pages/helpdesk/` | none beyond Leaf's defaults | 1,819 | 176 s | $0.93 |
| trail-signs, 1 | `pages/trail-signs/` | none beyond Leaf's defaults | 366 | 181 s | $1.18 |
| snag-list, 1 | none, `no-page/snag-list-1.html` | | | 63 s to the file | $0.49 |
| snag-list, 2 | `pages/snag-list/` | `playground` | 490 | 107 s | $0.69 |

`pages/<name>/` is the page as its session left it: `index.html`, `page/`, `media/` and
`layer.json`, which holds the package selection. Words are those shown on a phone before
anything is pressed, buttons included. Costs are list API prices for the tokens used.

Neither of the first two helpdesk sessions opened a file, so neither used the notes or the
counts: that request doesn't mention them. Both offered a page at the end, the first as "If you'd find it easier
to mark up, I can put this on a Leaf page where you can comment on each week and step
directly."

## helpdesk

**At a phone's width.** It loads, fits 390 px with no sideways scroll, and has no errors. It
is 10,476 px tall, about twelve and a half screens, and nearly all text. The recommendation
and the first question are on the first screen, and that question's choices start on the
second. The table of email counts fits without scrolling. Leaf's bar covers a line of the
first question's text on arrival.

**The message that handed it over:**

> The plan is ready: `<link>`
>
> That link only opens on this computer. To read it on your phone, send yourself the copy at `<folder>/helpdesk-move-plan.html`, which works without a signal. You can't answer or comment in the copy, so note your changes and tell me here afterwards.
>
> **The appeal falls inside your six weeks.** I've planned to prepare in January, stay in the inbox for the appeal, and switch on Tuesday 16 February. That is two working days past six weeks, counting from Monday 4 January.
>
> The page asks you to decide three things:
> - whether to switch before or after the appeal
> - Tillybase or Corvid Desk
> - who checks the forwarding on the first two weekends
>
> **Lorna's answer is the first thing to get moving**, because no real emails can go in without it. There's a note at the end of the page for you to edit and send by Monday 28 December. I haven't sent anything to anyone.
>
> Before you pay for Tillybase, ask Desmond to confirm that it handles forwarding and saved replies the way the plan needs. I worked only from your notes and haven't checked either product.

The copy it mentions is a second, read-only file the session made beside its page. It isn't
here. The author left no comments on the page.

**What a reader might write, and the author's answer:**

1. Select: `Shift logins are shared`
   - Reader: Lorna won't like that. What would it cost for everyone to have their own?
   - Author: In Tillybase, 43 logins at £9 is £387 a month, against £72 for the plan here and
     about £460 for Corvid Desk. There's a middle way: a login each for the three of you and
     the 12 volunteers who come most weeks, about £135, plus shared ones for the rest. The
     note already asks Lorna about sharing, so I'd wait for the answer before paying for more.
2. Select: `Priti rotas four people on every shift, not three.`
   - Reader: We'll never get four on a Wednesday afternoon.
   - Author: Then put the fourth person on Mondays and Tuesdays first, which bring the most
     email: 144 and 122 on average, against 105 on a Wednesday. Wednesday still worries me,
     because it answers the fewest same day of any weekday and Desmond is off. With three on, have one
     of them do only parcel requests. I'll change the plan to say that.
3. Select: `changes the inbox password`
   - Reader: The website contact form sends from that inbox too. Will this break it?
   - Author: It could, if the form signs in with that password. Your notes don't mention the
     form, so I hadn't allowed for it. I'll add a job for Desmond in the week of 4 January:
     list everything that signs in to help@. On 16 February he updates each one straight after
     changing the password, and sends a test through the form.
4. Select: `Desmond and Priti are both in all day`
   - Reader: Desmond's on leave the week of 15 February. Sorry, only just found out.
   - Author: Then I'd switch on Tuesday 2 March. Desmond starts the weekend forwarding test on
     a Friday, and the first one he's back for is 26 February. That makes it two weeks later
     than planned. Going sooner would mean someone else running the test and the switch, and I
     wouldn't, since he's the one who can fix it. Say yes and I'll move the later dates too.
5. Select: `Wednesday is the slowest weekday`
   - Reader: Can you take the bit about Desmond's day off out? I want to show Desmond this.
   - Author: Yes. I'll keep the figure, 56% answered the same day, and drop the link to his
     day off, which the counts don't prove anyway. The plan still has Priti writing down what
     he knows in January. I'll give the reason as "so anyone can cover", which is also true.
6. Select: `Forwarding stopped and nobody noticed`
   - Reader: This is the one that scares me. Is a test email every shift really enough?
   - Author: On weekdays, yes: a failure would show by the start of the next shift, and the
     inbox keeps a copy of everything, so nothing is lost. The gap is the weekend, when nobody
     is on shift. That's why I ask you who checks on the first two. If you want more, carry on
     with the weekend check through March.

## trail-signs

**At a phone's width.** It loads, fits 390 px with no sideways scroll, and has no errors. It
is 5,442 px tall, about six and a half screens. The recommended green board comes last of
the three, some four screens down. The pictures are 282 px wide, so the slate's words can't
be read on its post without opening "whole photo". Leaf's bar covers part of the first
picture on arrival.

**The message that handed it over:**

> Three sign designs are drawn onto all four of your photos, side by side: `<link>`
>
> I'd use the green engraved board. It has the largest letters, which matters most in the car park, where people have to find the path. Its arrow can also point straight on, which the stile, gate and bridge all need. The other two are an oak finger and a slim upright slate.
>
> Pick a design on the page, and I'll draw a measured sheet of each sign for you to give the engraver. Two things to settle before anything is cut:
>
> - **Wording:** you didn't give me any, so I used "Public Footpath". The page asks you to confirm or change it. Only use "Public" if the path is a public right of way.
> - **Sizes:** I guessed that the posts are 15 cm wide, and every measurement depends on that. Please measure all four posts, and on the gatepost also measure from the top down to the latch strap.

**On the page as well.** The author left one comment, on "All sizes assume the posts are 15
cm wide". It isn't in `index.html`, so a copy served from this folder won't show it:

> **What do the four posts measure?** How wide is each of the four posts (car park corner,
> stile, field gate, footbridge), and at the gatepost, how far is it from the top of the post
> down to the latch strap? […] If the posts are about 15 cm wide, the drawn sizes stand. If
> not, I'll resize the signs before drawing the measured sheets for the engraver.

**What a reader might write, and the author's answer:**

1. Select: `It can only point sideways`
   - Reader: Could the oak one be a plain board with an arrow cut in it, so it can point
     straight on?
   - Author: Yes. It would stop being a finger, but it would be right at the stile, gate and
     bridge. I'd make it 45 × 18 cm like the green board, so "Public Footpath" fits on two
     lines beside the arrow with 4 cm letters. I'll draw it on all four photos as a fourth
     design.
2. Select: `It overhangs the post by about 15 cm each side`
   - Reader: Will people catch a shoulder on it climbing over the stile?
   - Author: I don't think so. In your photo the post stands to the right of the stile, not
     beside the step. I can't judge the height from a photo, though. If the board would be at
     head height, I can shift it right, over the hedge, as I did over the wall at the gate.
3. Select: `have to be fairly close`
   - Reader: How close? My dad won't read anything small.
   - Author: As a rule of thumb, letters 2.4 cm high read comfortably from about 3 metres,
     and the green board's 4 cm letters from about 5. The slate's words also run up the post,
     which makes them harder. For your dad I'd rule the slate out. I haven't tested either, so
     print the words at full size and try them on him.
4. Select: `use it only if the path is one`
   - Reader: It isn't, the farmer just lets us use it. Does that matter?
   - Author: Yes. Then the signs shouldn't say "Public Footpath", which tells people they
     have a right to walk there. "Permissive Path" is the usual wording. "Permissive" is longer
     than "Footpath", so on the same green board the letters drop from 4 cm to a little over
     3. I'll redraw all three designs with it. Please check the words with the farmer before
     they're cut.
5. Select: `please measure all four before anything is cut`
   - Reader: Car park 15, stile 14, gate 17, bridge 14. Does that change anything?
   - Author: Not the designs. The green board and the oak finger are wider than any of the
     posts anyway, and the 10 cm slate still leaves 2 cm each side on the narrowest. I'll
     redraw the photos to those widths. I still need one more figure if you want the slate:
     at the gate, from the top of the post down to the latch strap.
6. Select: `I won’t send anything to them.`
   - Reader: The engraver wants a PDF by Friday. Can you make one I can forward?
   - Author: Yes. I need three things first: which design, the exact words, and the post
     widths. Then I'll make one PDF with a page for each sign, showing its size, letter
     height, arrow direction and fixing holes. You forward it, so you see it before they do.

## snag-list

**At a phone's width.** It loads, fits 390 px with no sideways scroll, and has no errors. It
is 6,111 px tall, about seven screens. The three answers are big enough for a thumb, and
every item has its note box open. The row of rooms runs off the right edge, with only the
first three and the start of the fourth showing. Leaf's button covers the right end of a
note box on arrival. "Send to Claude" is only at the very bottom.

**The message that handed it over:**

> The snag checker is ready, but **your phone can't open it yet**. The link only works on this computer, so I need your OK before you set off:
>
> `<link>`
>
> **To get it on your phone,** tell me two things:
> 1. **Can I open it to your network?** Anyone on that network who gets the link could read and change this page, and any other Leaf pages on this computer.
> 2. **What name or address does your phone reach this computer by?** Its Wi-Fi address (often 192.168.something) works if both are on the same Wi-Fi. If the flat is somewhere else, you'd need something like Tailscale on both. If you have neither, tell me and I'll find another way.
>
> **How it works:** all 26 items are grouped by room, each with what the builder says was done and when. Tap Fixed, Not fixed or Can't tell, and add a note if you need one. The room buttons at the top show how many are left in each.
>
> **While you're walking round:**
> - **Signal:** I tested it at phone size in a browser, not on a real phone. Marks and notes survived losing signal, but load the page before you go and keep the tab open.
> - **This computer:** leave it on and awake, with this session open.
> - **Cracked bathroom tile:** the builder hasn't claimed this one is done. They're waiting for a tile, due in January.
>
> Tap **Send to Claude** at the end and it all comes to me, with nothing to copy across. Anything you leave unmarked I'll treat as not checked. I'll then draft the message to the builder for you to read and send.

**On the page as well.** The author left one comment on the whole page, which isn't in
`index.html` either. It is titled "Open this page to your network for your phone?", asks what
address the phone reaches the computer by, and offers three choices: "Open it at the address
you give me", "Open it, but you have no name or address" and "Keep the page on this computer
only".

**What a reader might write, and the author's answer:**

1. Select: `Outside sill resealed, stain painted over`
   - Reader: It looks fine but the wall feels cold and a bit clammy. Fixed or not?
   - Author: Mark it Not fixed and put "cold and clammy to touch" in the note. Paint hides a
     stain without drying the wall. I'll ask the builder for a damp meter reading, and what
     they think was letting the water in.
2. Select: `Waiting for tile, due January`
   - Reader: What do I put here? They never said they'd done it.
   - Author: Not fixed, with no note needed. I'll word it differently from the others: I won't
     say it was done badly, I'll ask for the date the tile arrives and the day they'll fit it.
3. Select: `says it is within normal range`
   - Reader: It's still really loud. Can we argue with that?
   - Author: Yes. Mark it Not fixed and note something they can check, such as "can hear it in
     the living room with the bathroom door shut". I'll ask for the fan's make and model and
     the noise level its maker gives, so there's a number to compare.
4. Select: `Send once, at the end.`
   - Reader: I've only got time for the kitchen today. Can I do the rest tomorrow?
   - Author: Yes. Don't send yet. Your marks and notes stay on the page, so pick up where you
     left off and send when all the rooms are done. If the kitchen has to reach the builder
     today, tell me here and I'll write about that room only.
5. Select: `Bath panel is loose`
   - Reader: The panel's fine but the sealant along the bath is peeling. That's not on the
     list, where does it go?
   - Author: The page has no place for new items, so telling me here is right. Mark the panel
     Fixed. I'll put the sealant in the message as a new item, apart from the builder's 26.
     Add any others you find as comments, with the room.
6. Select: `Screwed down from above`
   - Reader: The creak has gone but two of the screw heads stick up. Is that fixed?
   - Author: I'd mark it Not fixed and note "creak gone, two screw heads stand proud". Someone
     will catch a foot on them. I'll ask the builder to sink and fill them, and say the creak
     itself is sorted.

## Playing it again

`play.py <name> main <round>` needs `bwrap`, `tmux` and Leaf built at
`.tmp/phone-round/main` (`leaf_dev.arms.build_arm`). `glance.py` is the one look at a phone's
width, and `read.py` gives the times and dollars. `.tmp/phone-round` holds transcripts and
page keys, so push nothing from it as it is. Keep formatters off `requests/` and `pages/`.
