# Codex Cloud

In a Codex Cloud task, your commands run on a machine that the user's browser can't reach
and that can't start a turn for you. The user opens the page through one of the task's
HTTP previews, and their updates reach you only while `leaf wait` runs in your turn.

1. **Keep Leaf's records in the workspace.** The sandbox stops `leaf` from writing
   anywhere else, so set `XDG_STATE_HOME=<workspace>/.leaf/state` for every `leaf`
   command. The records hold the key to the page, so first hide them from Git:
   `mkdir -p .leaf/state && echo '*' > .leaf/state/.gitignore`.
2. **Find a preview port.** The environment's status lists each HTTP preview with its
   port and `url`. If it lists none that is free, ask the user to add port 3000 under
   **Edit Environment → HTTP Previews** and choose **Apply to this chat**. Don't show them
   the page in the cloud desktop's browser instead.
3. **Serve the page there**, outside the sandbox, which would end the server with the
   command: `leaf server start <page> --port <port> --host <the preview's host name>`.
4. **Send the user the link in a message, without ending your turn.** The link is the
   `url` that `leaf server start` prints, with `https://<the preview's host name>` in place
   of its `http://…:<port>`.
5. **Wait.** Run `timeout 290 leaf wait || true` in unified exec and poll it with
   `write_stdin` until it ends. If it prints a delivery, confirm it with `leaf delivery ack
   <id>` and answer it. Either way, run it again: a pick or a comment is seldom the user's
   last. Leaf can't see your turn end, and the page says you are listening for as long as a
   wait runs, which is why each one stops by itself.

End the turn once the user says they are done, or when they have been silent for long,
such as an hour. Say in your last message that you have stopped watching the page, and that
what they do there from now on reaches you once they write in this chat.

Begin that later turn with `leaf server start <page>`, in case the machine slept, and then
`timeout 5 leaf wait || true`, which prints at once what came in between. Answer that along
with what they wrote, then go on waiting as before.
