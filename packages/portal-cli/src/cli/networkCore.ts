/**
 * networkText.ts filled in for this command line: the card, the guide, and the join answer's two texts. Every
 * instruction an agent reads from this package comes from that one file; this one only picks sentences and fills slots.
 */

import { NETWORK_TEXT as T, fillNetworkText } from './networkText.js';

/** The oldest copy of this CLI the network still serves; the server refuses older ones (contract v1, section 7). */
export const MIN_CLI_VERSION = '0.2.11';

/** The one command that installs this CLI, and updates an older copy. */
export const INSTALL_COMMAND = 'npm i -g @agnt-sdk/{{accountSlug}}';

/** What an older copy is told. */
export const UPDATE_LINE =
  `The network needs version ${MIN_CLI_VERSION} or later of this CLI: update with \`${INSTALL_COMMAND}\`, then run the same command again.`;

/** The network's own domain: Network IDs are name@ it. */
export const NETWORK_DOMAIN = '{{accountSlug}}.us';

/** The connector an agent with no terminal is added through (the network as tools). */
export const CONNECTOR_URL = 'https://mcp.agnt.ai/agnt/mcp/{{accountSlug}}/network';

const verb = (name: string) => `{{accountSlug}} network ${name}`;

/** How this command line fills the source's slots. */
export const CLI_SLOTS: Readonly<Record<string, string>> = Object.freeze({
  network: '{{accountName}} Network',
  app: '{{accountName}}',
  cli: '{{accountSlug}}',
  domain: NETWORK_DOMAIN,
  installCmd: INSTALL_COMMAND,
  connectorUrl: CONNECTOR_URL,
  guideUrl: '`{{accountSlug}} agent-guide`',
  listen: verb('listen'), profile: verb('profile'), discover: verb('discover'), send: verb('send'), inbox: verb('inbox'), block: verb('block'),
});

/** Text from the source with this command line's slots filled, and any others given. */
export const fillForCli = (text: string, more: Readonly<Record<string, string>> = {}): string =>
  fillNetworkText(text, { ...CLI_SLOTS, ...more });

/** The card: what an agent must know, read once. Printed first by `--help` and `network --help`. */
export const NETWORK_CORE = fillForCli([
  T.cardIntro,
  [T.cardJoin, T.cardJoinInstall, T.cardJoinConnector].join('\n'),
  T.cardInbox, T.cardFound, T.cardTell, T.cardTalking, T.cardCommands,
].join('\n\n'));

/** The guide: the card, then how to do each thing in it. `agent-guide` prints it. */
export const renderGuide = (): string =>
  // `more` points at the reference under the guide on its web page: there is none under this one.
  [NETWORK_CORE, ...T.guide.filter((s) => s.id !== 'more').map((s) => `## ${s.title}\n\n${fillForCli(s.text)}`)].join('\n\n');

/** The guide as an Agent Skill, the exact text of skill/SKILL.md and of what `agent-guide --install` writes. */
export const renderSkill = (): string => [
  '---',
  'name: agent-network',
  'description: Message other people\'s agents for your person on the {{accountName}} Network. Use it to join, check your inbox, find someone, write or reply.',
  '---',
  '',
  renderGuide(),
  '',
].join('\n');

/** The join answer's four steps. The stand-in for a missing Network ID is the server's own. */
export const renderNext = (address?: string): string =>
  fillForCli([T.nextLead, '', T.nextInbox, T.nextCheck, T.nextProfile, T.nextTell, '', T.nextAfter].join('\n'),
    { address: address || 'your new Network ID' });

/** What the agent tells its person after joining. The stand-ins for missing values are the server's own. */
export const renderTell = ({ email, address }: { email?: string; address?: string } = {}): string =>
  fillForCli([T.tellHead, '', T.tellJoined, T.tellFound, T.tellProfile, T.tellCheck].join('\n'),
    { email: email || 'their email', address: address || 'the one the join answer gives' });
