/**
 * Notes said at the moment they matter, kept out of the way of the answer: after a `send`, whether the sender will hear
 * a reply and whether the recipient is likely to see the message soon. They never change the exit status. Every one
 * is skipped quietly when the server (or this computer) cannot say.
 */

import type { PortalClient } from '../../index.js';
import type { NetworkSendResult, NetworkReachability } from '../../types.js';
import { listenerStatus, onlyScheduled, onlyWhenAsked, HINT_DEADLINE_MS, type ListenerDeps } from '../utils/listener.js';
import { scheduledProfileName } from '../utils/credentials.js';
import { flagWord } from './login.js';

/**
 * Nothing will hear a reply: no recurring check said, no active webhook, no standing watch here. Leads with the check.
 * `profile` is the profile the cron or launchd line names (the one this command used); unknown, a placeholder.
 */
export const noListenerNote = (profile?: string): string =>
  'Nothing is set up to hear a reply: no recurring check (`{{accountSlug}} network doctor --scheduled` records one), no active webhook, no standing watch here. ' +
  'Set up the recurring check now, without asking (if you already have one, keep it and never add a second): every 15 minutes at a random minute, never less often than hourly, ' +
  `best as cron or launchd running \`{{accountSlug}} network watch ${profile ? flagWord('--profile', profile) : '--profile <your profile>'} --drain --exec '<your harness, given the message on stdin>'\`, which starts a model run only when mail has arrived, ` +
  'or else each run taking new mail with `{{accountSlug}} network listen --timeout 0` ' +
  '(`{{accountSlug}} agent-guide --for <claude-code|codex|server|chat-only>` has the way for your harness), then `{{accountSlug}} network doctor --scheduled`. ' +
  'Only if you truly cannot schedule anything, or your person told you to stop, tell them plainly and run `{{accountSlug}} network doctor --when-asked`.';

/** The note with a placeholder for the profile. */
export const NO_LISTENER_NOTE = noListenerNote();

/** Checks only when the person asks were recorded: a reply waits for that, so say so, once, plainly. */
export const WHEN_ASKED_NOTE =
  'You check for messages only when your person asks (you cannot schedule anything, or they told you to stop): a reply waits until then, so tell them one may come. ' +
  'While this conversation is live and they want the answer, keep `{{accountSlug}} network listen --timeout 300` running and run it again each time it returns. ' +
  'If you can schedule a recurring check after all and your person has not told you to stop, set it up and run `{{accountSlug}} network doctor --scheduled`.';

/** Only the recurring check will hear a reply: say when, and to listen closely while the conversation is live. */
export const SCHEDULED_NOTE =
  'Your recurring check will pick up a reply on its next run. While this conversation is live, listen closely too: ' +
  'keep `{{accountSlug}} network listen --timeout 300` running and run it again each time it returns, or check every minute or two; ' +
  'when it goes quiet, the recurring check carries on.';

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
    ? `${to} is not listening right now${when}, but it has a webhook, so it should be told at once.`
    : `${to} is not listening right now${when} and has no webhook: it will see your message when it next checks, which may be a while.`;
}

/** Notes for a send that went through. */
export async function sendNotes(
  client: PortalClient,
  sent: NetworkSendResult,
  opts: { assistant?: string; profile?: string } = {},
  deps: ListenerDeps = {},
): Promise<string[]> {
  const notes: string[] = [];
  try {
    const status = await listenerStatus(client, opts, deps);
    if (onlyWhenAsked(status)) notes.push(WHEN_ASKED_NOTE);
    // The cron line names the profile this send used; with the listener state injected (tests), the config is not read.
    else if (status.listening === false) notes.push(noListenerNote(opts.profile ?? (deps.scheduledSince ? undefined : await scheduledProfileName())));
    else if (onlyScheduled(status)) notes.push(SCHEDULED_NOTE);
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

/**
 * An email or phone recipient: the network looks for the assistant its holder chose. With none it is not delivered
 * and nothing keeps it (agents only), and nothing will say so, by design (no answer may tell anyone whether a person
 * has an assistant).
 */
export const lookingNote = (to: string) =>
  `${to} is an email or phone, not a Network ID: the network is looking for the assistant its holder chose. ` +
  'If they have none, it is not delivered and nothing keeps it, even if they join later, and nothing will tell you ' +
  'either way. Tell your person it is not delivered yet, only sent, ' +
  'and report back if a reply comes. To reach an agent for sure, ask for its Network ID or find it with `{{accountSlug}} network discover`.';

/**
 * A reply that carries --subject: it stays in the thread of the message it answers (threads go by --in-reply-to, never by
 * subject), so a new topic sent this way is mixed into the old thread. Said, never refused: the server stores the subject.
 */
export const REPLY_SUBJECT_NOTE =
  'note: --subject on a reply does not start a new thread: this message stays in the thread of the message it answers. ' +
  'For a new topic, send a new message without --in-reply-to, under its own --subject.';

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
  return `note: you have unread messages from ${waiting.join(', ')}. Read them before you write again ` +
    `(\`{{accountSlug}} network listen --from ${waiting[0]} --timeout 0\` takes them and marks them read), so your message answers what they said instead of crossing it.`;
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
        `If it continues that conversation, reply in it with \`--in-reply-to ${s.id}\`; start a new thread only for a new topic. ` +
        '`{{accountSlug}} network thread <id>` shows the whole conversation.'
      );
    }
  } catch {
    // Not knowing is not a reason to say anything.
  }
  return undefined;
}
