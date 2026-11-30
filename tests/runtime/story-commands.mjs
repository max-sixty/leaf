/* Helpers for inspecting and settling keyed-ref HtmlCommand focus/scroll commands
 * in Effect UI Story tests. */

const HTML_COMMANDS = new Set(["HtmlCommand.focus", "HtmlCommand.scrollIntoView"]);

/** Read and settle each pending `HtmlCommand.focus` and `HtmlCommand.scrollIntoView`
 *  command on `story`, returning `[command.name, command.args.ref.key]` pairs in order.
 *  @param {any} story */
export function settleHtmlCommands(story) {
  const named = [];
  for (const { command } of [...story.pending]) {
    if (!HTML_COMMANDS.has(command.name)) continue;
    named.push([command.name, command.args.ref.key]);
    story.resolve(command, { found: true });
  }
  return named;
}
