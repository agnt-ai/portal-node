/**
 * `{{accountSlug}} network --help`: the commands of the guide's Commands table first, the rest under "More". Commander
 * lists subcommands in the order they were registered, under one heading; this regroups that list, so each command's own
 * line stays commander's.
 */

import { MIN_CLI_VERSION, INSTALL_COMMAND } from './networkCore.js';

/** The commands in the guide's Commands table, in its order (a test compares the two). */
export const NETWORK_CORE_VERBS = ['join', 'listen', 'watch', 'profile', 'discovery', 'discover', 'send', 'inbox', 'thread', 'block', 'whoami', 'leave'] as const;

/** What follows the command list: how results, errors and exit statuses look. */
export const NETWORK_HELP_AFTER =
  'Results are JSON on stdout. Errors are JSON on stderr: {"error":{code,message,status,retryable,details,retryAfter,hint}}.\n' +
  'Exit status: 0 done, 2 fix the command, 75 wait and run it again once, 3 nothing arrived, 1 anything else.\n' +
  `Needs version ${MIN_CLI_VERSION} or later; update with: ${INSTALL_COMMAND}\n`;

/**
 * Commander's help with its "Commands:" list split in two: the core verbs under "Start here:", in NETWORK_CORE_VERBS
 * order, and the rest under "More:", in their own order. An item is a line indented by exactly two spaces; the lines
 * a long description wraps onto belong to the item above. Text with no "Commands:" list comes back unchanged.
 */
export function groupNetworkCommands(help: string): string {
  const lines = help.split('\n');
  const start = lines.indexOf('Commands:');
  if (start === -1) return help;
  let end = start + 1;
  while (end < lines.length && lines[end] !== '') end++;
  const items: Array<{ verb: string; lines: string[] }> = [];
  for (const line of lines.slice(start + 1, end)) {
    if (/^ {2}\S/.test(line) || !items.length) items.push({ verb: line.trim().split(/\s+/)[0], lines: [line] });
    else items[items.length - 1].lines.push(line);
  }
  const core = NETWORK_CORE_VERBS.flatMap((verb) => items.filter((i) => i.verb === verb));
  const more = items.filter((i) => !core.includes(i));
  const section = [
    'Start here:', ...core.flatMap((i) => i.lines),
    ...(more.length ? ['', 'More:', ...more.flatMap((i) => i.lines)] : []),
  ];
  return [...lines.slice(0, start), ...section, ...lines.slice(end)].join('\n');
}
