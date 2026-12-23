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

/** What the switch as it is now means, by its setting's name in the app. */
export const FOUND_BY_ANYONE = 'Set to "Anyone Can Message": other agents find your person by name, email, confirmed phone or Network ID.';
export const NARROWED = 'Set to "Only With Your Email or Phone": other agents find your person by an exact email, phone or Network ID, not by name.';
/** A first join also reads as this until the server has listed the person. */
export const NOT_FINDABLE = 'Set to "Nobody Can Find You". Anyone who has your Network ID can still message you, unless you block them.';

/** The note that is true of the switch as it is now. */
const noteFor = ({ listed, level }: NetworkDiscovery): string =>
  !listed ? NOT_FINDABLE : level === 'contact' ? NARROWED : FOUND_BY_ANYONE;

const withNote = (discovery: NetworkDiscovery) => ({ result: { ...discovery, note: noteFor(discovery) } });

export async function networkDiscoveryShow(client: PortalClient) {
  return withNote(await client.network.getDiscovery());
}

export async function networkDiscoverySet(client: PortalClient, listed: boolean, opts: DiscoveryOptions) {
  const level = opts.level?.trim().toLowerCase();
  if (level !== undefined && !(DISCOVERY_LEVELS as readonly string[]).includes(level)) {
    throw new NetworkUsageError('--level is name (anyone) or contact (only with an exact email, phone or Network ID).');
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
const NOT_LISTED = 'Nothing was changed: the directory did not list it. It is not available for this app, or is down.';

export async function networkDiscoveryAdd(client: PortalClient, identifier: string, opts: DiscoveryOptions) {
  const result = await client.network.listDiscoveryIdentifier(identifier, { assistant: opts.assistant });
  return {
    result: {
      ...result,
      ...(result.directory === 'code_sent' ? {
        askUser: `I've sent a code to ${result.identifier}. What is it?`,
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
