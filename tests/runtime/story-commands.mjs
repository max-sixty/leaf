/* Helpers for inspecting and settling keyed-ref HtmlCommand focus/scroll commands
 * and the floating panel's presses in Effect UI Story tests. */
import { Command, Component } from "/vendor/effect-ui.js";
import * as presses from "/runtime/panel/presses.js";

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

const PRESSES = new Set(
  Object.values(presses).filter(Command.isDefinition).map(Command.nameOf),
);

/** Read and settle each pending Command the floating panel's presses run
 *  (panel/presses.ts), returning `[command.name, command.args]` pairs in order.
 *  @param {any} story */
export function settlePresses(story) {
  const named = [];
  for (const { command } of [...story.pending]) {
    if (!PRESSES.has(command.name)) continue;
    named.push([command.name, { ...command.args }]);
    story.resolve(command, Component.noop);
  }
  return named;
}
