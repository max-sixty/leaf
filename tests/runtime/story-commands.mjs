/* Helpers for inspecting and settling keyed-ref HtmlCommand focus/scroll commands
 * and the floating panel's presses in Effect UI Story tests. */
import { Command, Component } from "/vendor/effect-ui.js";
import { DoPress } from "/runtime/panel/presses.js";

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

/** Read and settle each press the floating panel has yet to do (panel/presses.ts,
 *  `DoPress`), returning `[press._tag, its fields]` pairs in order.
 *  @param {any} story */
export function settlePresses(story) {
  const named = [];
  for (const { command } of [...story.pending]) {
    if (command.name !== Command.nameOf(DoPress)) continue;
    const { _tag, ...fields } = command.args.press;
    named.push([_tag, fields]);
    story.resolve(command, Component.noop);
  }
  return named;
}
