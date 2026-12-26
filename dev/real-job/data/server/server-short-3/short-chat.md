### Person, 0 s after the request

cpu.csv is the average CPU of one of our machine groups, every five minutes. When did it go wrong? Use Leaf.

### Agent, 98 s after the request

The onset is clear: 01:19 on Saturday 12 July 2014. The Leaf page is built and passes its check, so I'm now looking at how it renders before I hand it over.

### Agent, 213 s after the request

Desktop and dark mode look right. The text says 12% where the table rounds to 13%, so I'm making those match, then checking the phone view and serving the page.

### Agent, 231 s after the request

It went wrong at **01:19 on Saturday 12 July 2014**, and CPU stayed high until 19:54 on Monday 14 July. The charts are here: http://127.0.0.1:41053/…/?t=…

Monday's drop wasn't a return to normal: CPU settled well below its usual level and was still there when the file ends on Tuesday. The file shows when this happened but not why, so check what changed between 01:14 and 01:19 that Saturday, and again around 19:55 on Monday. The file doesn't name a time zone, so confirm which one it uses before matching these times to your logs.
