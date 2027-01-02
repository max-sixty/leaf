Use `lf-slides` for a talk: slides the user edits with you, rehearses in full screen and
prints as a handout. Put it in a `<main>` with no Layout class, so that it takes the
window, and give it `autofocus`, so that the arrow keys work as the page opens.

Each slide is a `<section>` with an `id`, which you keep when you move or reword it, so
that the user stays on their slide and comments follow it. Its design is yours: style
sections in the page's CSS as boxes of 1280 by 720 pixels, with body text of 28px or
more. The package adds the controls, keys, scaling and print rules, so write no script
or `@page` for them. Everything on a slide has to fit its box, since full screen and
paper cut off the rest. So after writing or changing a slide, look at it with a `leaf
page try` script that opens it by its link:
`await page.evaluate(() => { location.hash = "slide-why"; })`.

In a window narrower than 40rem, as on a phone, a slide is an ordinary block as wide
as the window and as tall as its content. Give it smaller type and one column there, in
`@container (width < 40rem)`.

An `<aside>` directly in a section holds the speaker's notes. They show under the slide
on the page, and neither in full screen nor on paper.

The user presses Present, or prints the page for a handout. For a PDF, print the page
yourself in a `leaf page try` script, which takes seconds and always has the page's
latest words: `await page.pdf({ path: "talk.pdf", preferCSSPageSize: true,
printBackground: true })`.
