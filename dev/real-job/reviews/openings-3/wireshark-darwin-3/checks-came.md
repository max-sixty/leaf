### 10 s, chat

I'll read the change and the page guidance together, and see what can be built here.

### 17 s, chat

The toolchain and libraries are here, so I'll start real builds in the background and read the wiretap half.

### 50 s, chat

The code already suggests several specific faults, mostly in writing files. I'll build the small file tools first, since those can prove the write faults without the full dissector library.

### 168 s, chat

Two serious faults are proven: saving captures with drop or trace metadata corrupts the file, and a crafted UUID overflows the heap on save. The tshark build stopped, so I'll look at that next.

### 214 s, chat

tshark is still compiling, so I'll put the confirmed findings on the page now.

### 240 s, page darwin-pcapng-review~index.html

Darwin pcapng review
Saving a macOS drop capture on this branch produces a file nothing can open
You open a capture made by Apple’s tcpdump, save a copy, and the copy is reported as damaged. Master saves the same capture intact, without the Apple metadata. That is one of the faults confirmed so far in commit d153f96760, which teaches Wireshark to read, show and write that metadata (27 files, +1,717 −56).
My verdict is still open. It waits for the tshark build, which will show what a user sees for each packet, and for the project’s test suite.
Saving corrupts captures with drop or trace metadata
I passed small captures through editcap, which rewrites them, then opened the result.
Packet carries
Saved by master
Saved by this branch
Process and flags
2 packets
2 packets
Drop reason, line and function
2 packets
damaged, 0 packets
Trace tag
2 packets
damaged, 0 packets
No padding follows the 2-byte value, but the block length counts 4.Returns the padding (3 for tcp_input), not the string length (9).
A crafted capture overflows memory when saved
A process block whose UUID is 4,000 bytes long is accepted on opening. Saving it writes those bytes into a 48-byte buffer. AddressSanitizer stopped editcap there with a heap-buffer-overflow.
Buffer sized for 16 bytes.Copies however many bytes the file supplied.
Some other vendors’ captures no longer open
These option codes are for anyone’s local use. A capture using code 32769 with a 2-byte value opens on master. This branch refuses it as damaged.
A length mismatch is a file error, so the whole capture is refused.
In a multi-section capture, packets get the wrong process
Process numbering restarts in each section of a file, but the lookup always counts from the start of the file.
The section number arrives and is marked unused.
Big-endian captures are read with scrambled values
The values are copied without swapping bytes.
Copied as stored; byte_swapped never reaches here.Reads 4 bytes of a 2-byte value.
The whole change

### 250 s, page darwin-pcapng-review~index.html

The commit message says plugins get first claim on these codes. They don’t: built-in handlers register first and the later registration is ignored. My test plugin for code 32769 ran on master and was never called on this branch.

### 254 s, chat

Another one confirmed: a plugin's handler for these codes is never called on this branch, which is the opposite of what the commit message promises. I'll fix the page error, then serve it.

### 256 s, ADDRESS

first on the terminal

### 264 s, chat

First findings are up; checks are still running: http://127.0.0.1:40681/…/?t=…

### 281 s, chat

Every suspected display fault is confirmed too, including the second section's packet being credited to `curl` instead of `sshd`. Next are the filters, `tshark`'s own save path and the test suite.

### 335 s, chat

All four groups show the same progress and are each spawning parallel workers, so they may be running the same tests four times over and overloading the machine. I'll check before going on.

### 360 s, chat

That's the case: the project's `pytest.ini` adds the whole suite and a worker per core to each run. I'll stop my four and start one complete run, and bring the page up to date while it goes.

### 360 s, page darwin-pcapng-review~index.html

Saving a macOS drop capture on this branch corrupts it
You open a macOS capture of dropped packets, save a copy, and the copy is reported as damaged. Master saves the same capture intact, only without Apple’s metadata. The branch is one commit, d153f96760, which teaches Wireshark to read, show and write that metadata.
Five faults should block a merge as it stands. The project’s full test suite is still running; I’ll give the verdict when it ends.
Fix before merging
1. Saving corrupts captures with drop or trace metadata
I saved small hand-made captures with editcap and opened the result. tshark -w damages the drop capture the same way. Two size mistakes cause it.
opens, 2 packets
opens, 2 packets
opens, 2 packets
opens, 2 packets
2. A crafted capture overflows memory when saved
A process block with a 4,000-byte UUID opens without complaint. Saving it copies all 4,000 bytes into a 48-byte buffer. AddressSanitizer stopped editcap with a heap-buffer-overflow. Captures often come from strangers, so treat this as a security bug.
3. Other vendors’ captures and plugins stop working
These option codes are free for anyone’s local use. A capture using code 32769 with a 2-byte value opens on master, and this branch refuses it as damaged.
The commit message says plugins get first claim on the codes. They don’t: the built-in handlers register first, and a later registration is silently ignored. My test handler for 32769 was called on master and never on this branch.
4. Packets are credited to the wrong process
Process numbering restarts in each section of a file, but the lookup counts from the start of the file. In my two-section capture, sshd sent the second packet and tshark says curl:
Frame 1 … proc: curl(1234)
Frame 2 … proc: curl(1234) ← should be sshd(99) The section number arrives and is marked unused.
A packet that names only an effective process is also credited to whichever process is listed first: mine showed launchd(1) [curl(500)], though nothing mentioned launchd. That line is in the display patch below.
5. Captures in the other byte order show wrong values
Packet values are never byte-swapped. In a big-endian capture read on this machine, flow 11223344 shows as 44332211, drop line 1234 as 53764, and process 1 as 16777216, which isn’t found. Current Macs are little-endian, so this affects fewer files.
Copied as stored; the callers mark byte_swapped unused.Reads 4 bytes of a 2-byte value, so any junk in the padding joins the number.
Smaller faults, fine as follow-ups
Fields that show or filter wrongly
The compression generation count adds the trace tag to the packet tree instead, so frame.darwin.gencnt==42 finds nothing.
The effective process ID and name are defined as filters but never filled in.
frame.darwin.sc==900 is rejected as “too big”: the field is 8 bits and the classes go up to 900. Filtering by name (CTL) works.
If the kernel gave no process name, the process ID can’t be filtered on. An unknown process shows as ID 4294967295.
Looks up block 0 even when the packet names only an effective process.Adds the trace tag where the generation count belongs.
Everything else
Merging files with mergecap keeps each packet’s process number but drops the process list, so the names are lost and warnings are printed. The commit message says merging isn’t supported.
One unrecognised option in a process block makes the reader skip the rest, so the name and UUID vanish silently. The code comment says this shouldn’t happen.
Each process block written leaks its buffer (pcapng-darwin-custom.c line 160).
The existing filter names containing dpeb_id become dpib_id, which breaks saved filters. No release note mentions it.
The branch adds no tests and no sample capture. A single save-and-reopen test would have caught fault 1.
What I checked
Build
Command-line programs, with AddressSanitizer. I did not build the Wireshark window, whose Save uses the same writer.
Project tests
Running now.
Captures
Hand-made to the layout in the source. I had no real capture from a Mac, so try one before release.
Source checkers
check_typed_item_calls.py flags the 8-bit service class. checkhf, checkfiltername and checkAPIs report nothing.
27 files, +1,717 −56.

### 424 s, chat

There are a few failures and errors, so I need to know which of them master has too. I'll build master's programs in the background for that comparison.

### 447 s, page darwin-pcapng-review~index.html

Five faults should block a merge as it stands. The test suite has finished with a few failures; I’m running those on master before giving the verdict.
888 pass, 7 fail, 5 can’t start, 71 are skipped. Checking the failures against master now.

### 502 s, chat

Ten of the 12 are programs I didn't build, and the glossary one objects to a "running as root" notice. I'll confirm that on master once it's built, and draft the decision meanwhile.

### 521 s, page darwin-pcapng-review~index.html

Don’t merge this today as it stands: saving a macOS drop capture corrupts it
What should happen to the branch?
Reading and showing the metadata mostly works for ordinary Mac captures. The trouble is in saving and in files from elsewhere: five faults, each reproduced, and the first three make master worse for files it handles today. I’d fix them first. All five are contained in the new code. If you pick the fix, I’ll make it with tests that save and reopen each kind of capture, rerun the suite, and leave it uncommitted for you to review: about five minutes of my time.
Hold the merge while I fix the five faults
You could still merge today, after reading a small extra patch. The author’s commit stays as it is.
Hold it and send the findings to the author
I’ll draft the review comments here for you to post. The author has real Mac captures to test with, but today’s merge is off.
Merge it as it is
Mac metadata shows up right away. Until a fix lands, saving some of those captures ruins the copy, and a hostile file can overflow memory on save. I’d merge to your local master and push nothing.
888 pass, 71 are skipped, and 12 fail or can’t start. None of the 12 comes from this change: 10 need programs I didn’t build, and the other two (test_tshark_dump_glossary, test_tshark_extcap_interfaces) fail the same way on master in this environment. No test covers the new metadata.

### 524 s, chat

Both fail identically on master, so the branch adds no test failures. I'll publish the verdict and check how the page renders.

### 540 s, page darwin-pcapng-review~index.html

I’ll draft the review comments here for you to post. The author, at Apple, can probably test with real Mac captures, but today’s merge is off.

### 544 s, chat

I'd hold the merge. Saving a macOS capture that has drop or trace metadata produces a damaged file, and master saves the same capture fine. I reproduced four other faults worth fixing first, including a memory overflow when a crafted capture is saved.

The review is on the page, with the code behind each fault: http://127.0.0.1:40681/…/?t=…

**Your decision:** the page asks whether I should fix the five faults, draft comments for the author, or merge as is. I recommend the fix, which would take me about five minutes, so merging today is still possible.

**What the checks don't cover:** the project's tests show no failures caused by this branch, but none of them cover the new metadata. I used hand-made captures, not real ones from a Mac, and didn't build the Wireshark window itself. Nothing in your repository has changed.
