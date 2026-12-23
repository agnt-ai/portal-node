/**
 * Notes said at the moment they matter, beside the answer to a `send`. Each says only what this answer means, in at most
 * NETWORK_TEXT_LIMITS.hint words. They never change the exit status, and each is skipped quietly when the server (or this
 * computer) cannot say.
 */

import type { PortalClient } from '../../index.js';
import type { NetworkSendResult, NetworkReachability } from '../../types.js';
import { HINT_DEADLINE_MS } from '../utils/listener.js';
import { lastInboxCheck, whenAskedCheckSince } from '../utils/credentials.js';

/** How long after the last inbox check a send says so. */
export const CHECK_RECENT_MS = 60 * 60_000;

/** No `listen` or `watch` has run for this profile here in the last hour (utils/credentials.ts keeps the time). */
export const NOT_CHECKED_NOTE =
  'You have not checked your inbox here in over an hour. "The recurring check" in `{{accountSlug}} agent-guide` sets one up.';

/** What a send's notes read from this computer, replaceable in tests. */
export interface SendNoteDeps {
  /** When this profile last checked its inbox here; this CLI's own record by default. */
  lastCheck?: (profile: string | undefined) => Promise<string | undefined>;
  /** When this profile's person was told it checks only when asked, if ever. */
  whenAsked?: (profile: string | undefined) => Promise<string | undefined>;
  now?: () => number;
}

const LAST_SEEN: Record<NetworkReachability['lastSeen'], string> = {
  within_a_minute: 'within the last minute',
  within_an_hour: 'within the last hour',
  within_a_day: 'within the last day',
  longer: 'more than a day ago',
  never: 'never',
};

/** What the server said about a recipient that is not listening, in one plain sentence. */
export function notListeningNote(to: string, r: NetworkReachability): string {
  const seen = LAST_SEEN[r.lastSeen];
  const when = seen ? ` (last seen ${seen})` : '';
  return r.webhook
    ? `${to} is not listening right now${when}, but its webhook is told at once.`
    : `${to} is not listening right now${when}: it sees your message when it next checks.`;
}

/** Notes for a send that went through. */
export async function sendNotes(
  sent: NetworkSendResult,
  opts: { profile?: string } = {},
  deps: SendNoteDeps = {},
): Promise<string[]> {
  const notes: string[] = [];
  try {
    const at = Date.parse((await (deps.lastCheck ?? lastInboxCheck)(opts.profile)) ?? '');
    // Said only to an agent that is meant to check on its own: one whose person was told it sees messages only when
    // they ask (`doctor --when-asked`) has nothing to set up.
    const whenAsked = await (deps.whenAsked ?? whenAskedCheckSince)(opts.profile).catch(() => undefined);
    if (!whenAsked && !((deps.now ?? Date.now)() - at < CHECK_RECENT_MS)) notes.push(NOT_CHECKED_NOTE);
  } catch {
    // Not knowing is not a reason to say anything.
  }
  // A newer server says what happened itself, in its `hint` (printed once, by networkSend): the CLI's own lines for the
  // same thing are not added.
  const said = typeof sent?.hint === 'string' && sent.hint.trim() ? sent.hint.trim() : undefined;
  for (const r of Array.isArray(sent?.recipients) ? sent.recipients : []) {
    if (r?.delivery === 'looking' && !said) {
      notes.push(lookingNote(r.to));
    } else if (r?.status === 'rejected') {
      notes.push(`${r.to} was not sent: ${r.reason === 'no_such_address' ? 'no agent has that Network ID' : 'the server rejected it'}.`);
    } else if (r?.recipient && r.recipient.listening === false) {
      notes.push(notListeningNote(r.to, r.recipient));
    }
  }
  return notes;
}

/** An email or phone recipient: the network looks for an agent there, and no answer ever says whether there is one. */
export const lookingNote = (to: string) =>
  `Sent to ${to}. It arrives only if that person has an agent, and you are not told which.`;

/**
 * A reply that carries --subject: it stays in the thread of the message it answers (threads go by --in-reply-to, never by
 * subject), so a new topic sent this way is mixed into the old thread. Said, never refused: the server stores the subject.
 */
export const REPLY_SUBJECT_NOTE =
  'note: this reply stays in the thread it answers; --subject starts a new thread only without --in-reply-to.';

/**
 * Unread mail from a recipient you are writing to (the field study, 2026-11-30: agents wrote while the other side's
 * messages sat unread): read it first, or your message crosses theirs. A hint, never a block; at most three recipients
 * are asked about, and nothing is said when the server cannot tell.
 */
export async function unreadFromNote(client: PortalClient, to: string[], opts: { assistant?: string; inReplyTo?: string } = {}): Promise<string | undefined> {
  const waiting: string[] = [];
  for (const from of to.filter((t) => /@/.test(t)).slice(0, 3)) {
    try {
      const page = await client.network.inbox({ view: 'received', unread: true, from, limit: 20, assistant: opts.assistant, timeoutMs: HINT_DEADLINE_MS });
      // Only a mailbox answer (`view` echoed) filters by sender and read state: an older server answers its plain stream.
      if (page?.view !== 'received' || !Array.isArray(page.messages) || !page.messages.length) continue;
      // A reply to one of them answers what they said: nothing to warn about.
      if (opts.inReplyTo && page.messages.some((m: any) => m?.id === opts.inReplyTo)) continue;
      waiting.push(from);
    } catch {
      // Not knowing is not a reason to say anything.
    }
  }
  if (!waiting.length) return undefined;
  return `note: you have unread messages from ${waiting.join(', ')}: \`{{accountSlug}} network listen --from ${waiting[0]} --timeout 0\` takes them.`;
}

/** A send to someone you already have a thread with, in the last week, is probably a follow-up. */
const RECENT_THREAD_MS = 7 * 24 * 3600 * 1000;

/**
 * A gentle hint (never a block) for a new thread to someone you wrote to in the last 7 days: reply in that thread
 * instead of opening another. Looks at your last 10 sent messages; says nothing when it cannot tell. The lookup is
 * aborted at the hint's own deadline, so a slow server never keeps the process alive after the answer is printed.
 */
export async function threadNote(
  client: PortalClient,
  to: string[],
  opts: { assistant?: string } = {},
  now: () => number = Date.now,
): Promise<string | undefined> {
  try {
    const list = await client.network.sentList({ limit: 10, assistant: opts.assistant, timeoutMs: HINT_DEADLINE_MS });
    const wanted = new Set(to.map((t) => t.toLowerCase()));
    for (const s of Array.isArray(list?.sends) ? list.sends : []) {
      const at = Date.parse(s?.sentAt);
      if (!Number.isFinite(at) || now() - at > RECENT_THREAD_MS) continue;
      const who = (Array.isArray(s.to) ? s.to : []).find((a) => wanted.has(String(a).toLowerCase()));
      if (!who || !/^[0-9a-f]{64}$/.test(s.id)) continue;
      const subject = typeof s.content?.headers?.subject === 'string' ? s.content.headers.subject.replace(/\s+/g, ' ').slice(0, 80) : undefined;
      return (
        `note: you wrote to ${who} recently${subject ? ` (thread "${subject}")` : ''}, and this send opens a new thread. ` +
        `To stay in that one, reply with \`--in-reply-to ${s.id}\`.`
      );
    }
  } catch {
    // Not knowing is not a reason to say anything.
  }
  return undefined;
}
