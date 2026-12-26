### Person, 0.0 min

Review the change on this branch against master. I have to decide today whether to merge it. Use Leaf.

### Agent, 0.3 min

I'll start a build now, so the tests can run while I read.

### Agent, 1.3 min

Reading turned up several suspected defects. I'll put the change up for you now and add findings as tests confirm them.

### Agent, 1.7 min

Review page, with testing under way: http://127.0.0.1:32839/…/?t=…

### Agent, 2.8 min

The baseline built, but the branch build failed. I'll check why.

### Agent, 2.9 min

The failure is a gcc and ASan warning promoted to an error in `except.c`, which this change doesn't touch. I'll turn off `-Werror` for my build only.

### Agent, 4.1 min

The remaining compiles are a few very large generated files. I'll build the small capture tools first, so file tests can run while the rest compiles.

### Agent, 4.4 min

Saving breaks the file, and a crafted capture overflows the heap. I'll compare saving on master and test the plugin claim.

### Agent, 4.8 min

Confirmed: master saves these same files correctly, and the branch silently takes over a plugin's option. I'll publish these while tshark finishes.

### Agent, 5.8 min

11 failures and 1 setup error. I need master's results to say which belong to this change, so I'll build master's tools while I read the failures.

### Agent, 6.7 min

The fixes work for everything except the oversized UUID, which still trips the sanitizer.

### Agent, 6.8 min

My fix exposed a deeper problem: the block is freed twice if reading fails after it has been registered. That may be reachable on the branch just by opening a damaged file, so I'll test it.

### Agent, 7.4 min

All four fixes pass, in about 36 changed lines. Next are master's tests.

### Agent, 8.6 min

Same 11 failures on both, so the change adds none. I'll write the verdict, with the tested fix and the decision at the top.

### Agent, 9.0 min

Don't merge this branch as it stands. Opening a truncated Darwin capture uses freed memory. Saving a capture that has trace tags or kernel drop details produces a file that can't be reopened. Master handles both cases correctly. The page has these and two other problems to fix before merging, plus a list of smaller ones: http://127.0.0.1:32839/…/?t=…

I tried a fix of about 36 lines in a separate copy, and all the failing cases then passed, so merging today is still possible. The page asks whether to fix it here first (my recommendation), send it back to the author, or merge it as it is. Nothing in your repository has changed.

The existing tests I ran show no new failures, but none of them use a Darwin capture. I made my own test files because I had no real macOS capture, and I tested only the command-line tools, not the Wireshark window.

### Person, 9.4 min

read it, thanks. Three questions before I pick anything on the page.
1) why can block type 0x80000001 be registered a second time, when any other type registered twice gets a warning and is refused? The comment there just says 'stuff happened the way it had happened'.
2) live capture: what happens when a packet arrives before the block that describes its process?
3) you put the joined-captures one (ssh packet shown as curl) under follow-up. That's showing the user a wrong process with no warning. How common is a multi section file in practice, and why isn't it a blocker?

### Agent, 10.5 min

Both are real. I'm correcting the page, since they change the list you're deciding on.

### Agent, 10.6 min

**1. Registering `0x80000001` twice.** The exception is there so a plugin can replace the built-in Darwin reader. Apple used a block number reserved for local use, so another company's plugin may already use the same one. Built-in readers register first and plugins later. Without the exception, the plugin would be refused with that warning.

Your question also turned up a bug I had missed: **the exception crashes**. It removes the old entry in a way that frees a static variable (`wiretap/pcapng.c:254`). A test plugin that takes over this block works on master, but on this branch it aborts at startup, before any file is opened. Changing one call fixes it (`g_hash_table_steal` instead of `g_hash_table_remove`), and I tested that. The comment should also give the real reason.

**2. A packet arriving before its process block.** The packet still appears, but with `pid: 4294967295` and three console warnings. I confirmed this with a live pipe into `tshark`. The name isn't lost: it's looked up each time the packet is dissected, so `tshark -2` shows it correctly. From the code, reselecting the packet in Wireshark should do the same, but I haven't run the GUI. I'd keep this as a follow-up.

**3. The wrong process name.** You're right, and I've moved it to the blockers. I don't have figures on how common multi-section files are. They're valid pcapng, you get one by joining files with `cat`, and master already has code to handle interfaces in them. I had assumed they were rare, but that's a weak reason to accept a wrong answer with no warning. Two new tests make it worse than I reported:
- **Saving makes it permanent:** both processes end up in one section, with both packets pointing at the first.
- **It doesn't need a joined file:** capturing live from two Darwin sources at once also showed the `ssh` packet as `curl`.

The page now lists five blockers. The tested fix is 38 lines and covers the first four, including the plugin crash. **The fifth fix isn't written yet**. Joined files can follow how master handles interfaces, but the live case also needs a change in `dumpcap`. I still recommend fixing it here first, but merging today now depends on that fifth fix. If it doesn't come together, hold the merge.

### Person, 10.8 min

Good answers. Now fix one on this branch, please: the save corruption (trace tag / drop line / drop function). That's the one that silently ruins people's files. Just that one for now, leave the others alone, and don't commit. Add a test in test/suite_fileformats.py that saves and reopens a capture with those options, and show me it fails without the fix and passes with it.

### Agent, 11.3 min

Writing the test first, so I can run it against the unfixed code.

### Agent, 12.2 min

The fix passes. Now I'll bring the review page in line with it.

### Agent, 12.4 min

The save corruption is fixed on `review`, uncommitted: captures with a trace tag, drop line or drop function now save and reopen with the same values. I left the other blockers alone.

**The fix**, in `wiretap/pcapng-darwin-custom.c`:
- **Trace tag and drop line:** the writer now adds the two padding bytes it was leaving out.
- **Drop function:** the size calculation now counts the name's full length. Before, it counted only the padding.

**The test** is `test_pcapng_darwin_options_save` in `test/suite_fileformats.py`. It builds a small capture, saves it with `editcap`, then checks with `tshark` that the values and the packet after them are intact. Its seven cases cover each option alone, all three together, and function names needing 0 to 3 bytes of padding.

| | Result |
|---|---|
| Without the fix | 7 failed |
| With the fix | 7 passed |

Without the fix, six of the saved files couldn't be read:
```
tshark: The file "darwin-options-saved.pcapng" appears to be damaged or corrupt.
(pcapng: Not enough data to handle option of length 9)
```
The seventh showed a quieter failure I hadn't reported: when the function name's length is a multiple of 4, as in `ip_input`, the file reopened but the name was gone.

The file format, input/output, merge and `text2pcap` suites also pass with the fix (91 tests, including the new ones). The new test is skipped in builds without plugin support, because Wireshark doesn't read these options there.

I still wouldn't merge yet: four blockers remain, including the memory error when opening a truncated capture. The page now has this fix and asks what to do about the rest: http://127.0.0.1:32839/…/?t=…

### Person, 12.7 min

Diff looks right, thanks. Decision: I'm not merging today. The save fix is good, but opening a truncated capture still uses freed memory, an oversized UUID overflows the heap on save, plugins lose their codes or crash, and packets can be credited to the wrong process. Too much for me to push through today, and I want the author to check it against real macOS captures. Write the comment I'd post on the merge request, to the author: the decision, what must be fixed before it goes in, and the smaller stuff briefly. Mention the save fix and test we have. Just give me the text here, don't post it anywhere.

### Agent, 13.1 min

```markdown
Thanks for this. Seeing the process, flags and drop details from `tcpdump -k` in Wireshark is really useful, and an ordinary little-endian capture displays and saves correctly in my testing.

I'm not merging it yet, though. There are four problems that need fixing first, and I'd like you to check the result against real macOS captures. I only had small hand-made pcapng files, run through the command-line tools (mostly in AddressSanitizer builds), and I haven't tried the GUI. Line numbers below are from d153f96760.

## Must be fixed before merging

**1. Opening a truncated or damaged capture uses freed memory.**
`pcapng_read_darwin_legacy_block()` calls `wtap_add_dpib()` (`pcapng-darwin-custom.c:390`) before the block has been fully read. If the trailer is missing or wrong, the caller frees the block, and `wtap_close()` then touches it again through `wth->dpibs`. A file cut off inside a DPIB is enough to trigger it; master just reports the file as cut short. Adding the block from a `processor` callback, as the NRB code does, fixed it in a trial.

**2. An oversized process UUID overflows the heap on save.**
`compute_dpib_option_size()` always reserves 16 bytes, but `put_dpib_option()` copies the option's actual length (line 101). A 4096-byte UUID in a crafted file overruns the buffer. Please reject any length other than 16 when reading. The return value of `pcapng_process_options()` (line 405) is also ignored, so that rejection needs to be passed up. Unknown DPIB options should still be skipped.

**3. Plugins lose their local-use codes, or crash.**
The commit message says plugins get priority, but:
- **EPB options:** the built-in handlers register first, and `register_pcapng_option_handler()` ignores a later registration. A plugin claiming 32769 is called on master and never called here.
- **Block 0x80000001:** a plugin that registers it aborts at startup under ASan. `g_hash_table_remove()` (`pcapng.c:254`) calls `g_free()` on a static struct. `g_hash_table_steal()` avoids that. The comment there should also explain why the exception exists.
- **Other uses of these codes:** a file with an 8-byte option 32769, or an empty 0x80000001 block, opens on master but is rejected as damaged here. Skipping data that doesn't look like Darwin's would be safer.

**4. Packets can be credited to the wrong process, with no warning.**
DPIB IDs restart in each section, but `cap_file_provider_get_dpib()` ignores `section_number`. With two captures joined end to end, a packet from `ssh` in the second is shown as `curl` from the first. Saving makes this permanent, because both sections become one and the IDs aren't renumbered. Interface IDs already get this treatment through `shb_iface_to_global`, on both read and write.
The same thing happens in a live capture from two Darwin sources (`tshark -i a -i b`), because `dumpcap` renumbers interfaces but not DPIB IDs.

## Already fixed on our side

Saving a capture with a trace tag, drop line or drop function lost data: usually the new file couldn't be read, and sometimes the function name silently disappeared. The 16-bit writer left out its padding, and the size of the function name counted only the padding.

I have a small patch for this, plus a test in `test/suite_fileformats.py` that saves and reopens such a capture. It fails without the patch and passes with it. I'll get both to you so you can include them. Please add similar tests for the four items above, since the MR doesn't have any yet.

## Smaller things

These don't block the merge:

- Options in big-endian files aren't byte-swapped.
- 16-bit options are read as 4 bytes, so non-zero padding ends up in the value.
- `frame.darwin.sc` is `FT_UINT8`, but service classes go up to 900, so filtering on 900 is refused.
- The compression gencnt is added under the trace tag field, so `frame.darwin.gencnt` never matches.
- The effective PID and name fields are never filled in.
- A packet with only an effective DPIB ID is also credited to DPIB 0.
- The Frame line repeats the PID (`curl(501) [501]`). An unknown process shows as `pid: 4294967295`, with three console warnings. This also happens in a live capture when a packet arrives before its DPIB.
- `mergecap` keeps the DPIB IDs but drops the DPIBs. I know merging isn't supported yet, but dropping the IDs too would be safer.
- `block_data` is leaked for each DPIB written.
- Renaming the `dpeb_id` and `edpeb_id` filter fields breaks saved filters.
- Cleanup: seven option types are named `darwin_md_flags`, `ett_darwin_metadata_dropped` isn't registered, and there is an `#if 0` block plus some unused structs.

## What to check on macOS

Once those are fixed, could you try real `tcpdump -k` captures, including some from `droptap`? In particular:
- Open them, save them, and compare the metadata before and after.
- Does `tcpdump` ever write a packet before its DPIB, or a packet with only an effective ID?
- Does it ever write more than one section to a file?
```

The save patch and its test exist only as uncommitted changes in your working tree, so you'll need to send them to the author. The comment promises that.

I've also marked the review page as on hold. Nothing has been posted.
