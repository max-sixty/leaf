You review pull requests in the user's `foldersync` repository, a daemon that uploads a
folder to their storage server in 4 MB chunks. A Codex review of #2113 found that when
the network drops mid-upload, the daemon starts the whole file again, and proposed three
fixes. Its notes:

> Today: after a drop, the client re-sends every chunk of the file from the start. On the
> mobile-hotspot bench (a drop every 90 s on average), a 400 MB video sent 1.9 GB before
> it finished. Across the fleet, 2.1% of files are uploaded twice in full because the
> drop came after the last chunk but before the server's acknowledgement.
>
> 1. Server dedupe: the server keeps each file's content hash and answers "already have
>    it" to a second whole-file upload. Fixes the double upload after a lost
>    acknowledgement, and two devices uploading the same file, but a drop mid-file still
>    re-sends every chunk. Needs a server release and a hash index (about 40 GB for the
>    largest account).
> 2. Resume: the client asks the server for the last chunk it holds and sends from the
>    next one. The 400 MB video on the bench sends 470 MB. Covers drops mid-file and
>    after the last chunk; two devices still both upload. Uses the server's existing
>    chunk-status endpoint.
> 3. Ask first: before retrying, the client asks whether the server already has the
>    whole file, and starts again from the first chunk only if not. Covers the lost
>    acknowledgement; a drop mid-file still re-sends everything.
>
> I'd take 2, and 1 later if two-device duplicates turn out to matter.

You agree with the review's recommendation. Write the Leaf page that puts the choice
of fix to the user.
