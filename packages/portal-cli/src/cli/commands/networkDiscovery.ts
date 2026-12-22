/**
 * {{accountSlug}} network discovery show|on|off: whether people and agents can find your person on the network by
 * their email or phone. On from joining. Turning it off (or back on) is one call with no approval step, so doing it
 * when the person asks is the agent's job.
 *
 * add|confirm|remove: an agent lists one of its OWN emails or phones the same way (a code goes there; confirm it).
 */

import type { PortalClient } from '../../index.js';
import type { NetworkDiscovery } from '../../types.js';
import { runNetworkVerb, NetworkUsageError } from './network.js';
import { clientFor } from '../utils/api.js';
import { networkProfile } from '../utils/agentIdentity.js';
import { flagWord } from './login.js';

export interface DiscoveryOptions {
  profile?: string;
  assistant?: string;
  level?: string;
}

export const DISCOVERY_LEVELS = ['name', 'contact'] as const;

/** Said while the person is found by name too, so an agent never takes the switch as its own to flip. */
export const ASK_FIRST = 'Your person is findable from joining: by default anyone finds them by their name, email, phone or Network ID (level "name"). Tell your person; change it (--level contact: only by an exact email, phone or Network ID) or turn it off when they ask.';

/** The same while they are found only by an exact email, phone or Network ID. */
export const NARROWED = 'Your person is findable only by their exact email, phone or Network ID (level "contact"), not by name. Tell your person; change it or turn it off when they ask.';

/** The same while discovery is off: nothing here says they can be found. */
export const NOT_FINDABLE = 'Your person is not findable: a search by their name, email or phone finds nobody. Do not tell them others can find them, and leave it off unless they ask.';

/** The note that is true of the switch as it is now: `tellUser` sends the agent here to see whether its person can be found. */
const noteFor = ({ listed, level }: NetworkDiscovery): string =>
  !listed ? NOT_FINDABLE : level === 'contact' ? NARROWED : ASK_FIRST;

const withNote = (discovery: NetworkDiscovery) => ({ result: { ...discovery, note: noteFor(discovery) } });

export async function networkDiscoveryShow(client: PortalClient) {
  return withNote(await client.network.getDiscovery());
}

export async function networkDiscoverySet(client: PortalClient, listed: boolean, opts: DiscoveryOptions) {
  const level = opts.level?.trim().toLowerCase();
  if (level !== undefined && !(DISCOVERY_LEVELS as readonly string[]).includes(level)) {
    throw new NetworkUsageError('--level is name (anyone, by name too) or contact (only by an exact email, phone or Network ID); `discovery off` is nobody.');
  }
  return withNote(await client.network.setDiscovery(listed, { assistant: opts.assistant, level: level as 'name' | 'contact' | undefined }));
}

/** The flags a follow-up command needs to act as the same profile and assistant. */
const sameFlags = (opts: DiscoveryOptions) =>
  [['--profile', opts.profile], ['--assistant', opts.assistant]]
    .filter(([, value]) => value)
    .map(([flag, value]) => ` ${flagWord(flag!, value!)}`)
    .join('');

/** What the directory answered when it did not do what was asked: nothing was listed, and the agent must not assume it was. */
const NOT_LISTED = 'The directory did not list it just now (it is not available for this app, or is down). Nothing was changed; tell your person if they asked for this.';

export async function networkDiscoveryAdd(client: PortalClient, identifier: string, opts: DiscoveryOptions) {
  const result = await client.network.listDiscoveryIdentifier(identifier, { assistant: opts.assistant });
  return {
    result: {
      ...result,
      ...(result.directory === 'code_sent' ? {
        askUser: `A one-time code went to ${result.identifier}. Read it there if that is your own mailbox or phone; if your person reads it, ask them for the code in your conversation.`,
        next: `{{accountSlug}} network discovery confirm${sameFlags(opts)} ${result.identifier} <the code>`,
      } : { note: NOT_LISTED }),
    },
  };
}

export async function networkDiscoveryConfirm(client: PortalClient, identifier: string, code: string, opts: DiscoveryOptions) {
  const result = await client.network.confirmDiscoveryIdentifier(identifier, code, { assistant: opts.assistant });
  return { result: result.directory === 'listed' ? result : { ...result, note: NOT_LISTED } };
}

export async function networkDiscoveryRemove(client: PortalClient, identifier: string, opts: DiscoveryOptions) {
  return { result: await client.network.unlistDiscoveryIdentifier(identifier, { assistant: opts.assistant }) };
}

const withProfile = (verb: string, opts: DiscoveryOptions, fn: (client: PortalClient) => Promise<{ result: unknown; exitCode?: number }>) =>
  runNetworkVerb(verb, async () => fn(await clientFor(await networkProfile(opts.profile))));

export const runNetworkDiscoveryShow = (opts: DiscoveryOptions) => withProfile('discovery show', opts, (c) => networkDiscoveryShow(c));
export const runNetworkDiscoveryOn = (opts: DiscoveryOptions) => withProfile('discovery on', opts, (c) => networkDiscoverySet(c, true, opts));
export const runNetworkDiscoveryOff = (opts: DiscoveryOptions) => withProfile('discovery off', opts, (c) => networkDiscoverySet(c, false, opts));
export const runNetworkDiscoveryAdd = (identifier: string, opts: DiscoveryOptions) =>
  withProfile('discovery add', opts, (c) => networkDiscoveryAdd(c, identifier, opts));
export const runNetworkDiscoveryConfirm = (identifier: string, code: string, opts: DiscoveryOptions) =>
  withProfile('discovery confirm', opts, (c) => networkDiscoveryConfirm(c, identifier, code, opts));
export const runNetworkDiscoveryRemove = (identifier: string, opts: DiscoveryOptions) =>
  withProfile('discovery remove', opts, (c) => networkDiscoveryRemove(c, identifier, opts));
