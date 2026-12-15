import { describe, it, expect, vi } from 'vitest';
import { sendNotes, notListeningNote, noListenerNote, NO_LISTENER_NOTE, SCHEDULED_NOTE, WHEN_ASKED_NOTE, threadNote, unreadFromNote, REPLY_SUBJECT_NOTE } from './networkHints.js';
import { reachabilityOf, HINT_DEADLINE_MS } from '../utils/listener.js';
import { AgntApiError } from '../../HttpClient.js';

const none = async () => [] as string[];
const watching = async () => ['node x network watch --print'];
const clientWith = (getWebhook: any) => ({ network: { getWebhook } }) as any;
const noHook = () => clientWith(vi.fn().mockRejectedValue(new AgntApiError(404, 'none', 'not_found')));
const hook = () => clientWith(vi.fn().mockResolvedValue({ webhook: { status: 'active', url: 'https://h.example.test/x', consecutiveFailures: 0 } }));
const sent = (recipients: any[]) => ({ id: 'i', receivedAt: 't', recipients }) as any;
// No recurring check said (`doctor --scheduled`), or one said for this profile.
const unsaid = async () => undefined;
const said = async (p?: string) => (p === 'claude-code' ? '2026-11-16T10:00:00.000Z' : undefined);

describe('send notes', () => {
  it('says you will not hear replies when nothing is listening, and names the ways to fix it', async () => {
    const notes = await sendNotes(noHook(), sent([{ to: 'a@agent.example.test', status: 'accepted' }]), {}, { processes: none, scheduledSince: unsaid });
    expect(notes).toEqual([NO_LISTENER_NOTE]);
    // The recurring check leads, as in the card and the doctor's fix, and doctor --scheduled is how it is recorded.
    expect(NO_LISTENER_NOTE).toMatch(/^Nothing is set up to hear a reply: no recurring check \(`\S+ network doctor --scheduled` records one\)/);
    expect(NO_LISTENER_NOTE).toMatch(/Set up the recurring check now, without asking \(if you already have one, keep it and never add a second\): every 15 minutes at a random minute, never less often than hourly, best as cron or launchd running `\S+ network watch --profile <your profile> --drain --exec '<your harness, given the message on stdin>'`.*`\S+ network listen --timeout 0`.*agent-guide --for .*then `\S+ network doctor --scheduled`/);
    expect(NO_LISTENER_NOTE).toMatch(/Only if you truly cannot schedule anything, or your person told you to stop, tell them plainly and run `\S+ network doctor --when-asked`/);
    expect(NO_LISTENER_NOTE).not.toMatch(/Ask your person how they want you to check|they chose/);
  });

  it('says checks only when the person asks were recorded, instead of asking for a listener', async () => {
    const notes = await sendNotes(noHook(), sent([{ to: 'a@agent.example.test', status: 'accepted' }]), {}, { processes: none, scheduledSince: unsaid, whenAskedSince: async () => '2026-11-16T10:00:00.000Z' });
    expect(notes).toEqual([WHEN_ASKED_NOTE]);
    expect(WHEN_ASKED_NOTE).toMatch(/^You check for messages only when your person asks \(you cannot schedule anything, or they told you to stop\)/);
    expect(WHEN_ASKED_NOTE).toMatch(/If you can schedule a recurring check after all and your person has not told you to stop, set it up and run `\S+ network doctor --scheduled`\./);
  });

  it('agrees with doctor --scheduled: a recorded recurring check is never "no listener", and says to listen closely meanwhile', async () => {
    const notes = await sendNotes(noHook(), sent([{ to: 'a@agent.example.test', status: 'accepted' }]), { profile: 'claude-code' }, { processes: none, scheduledSince: said });
    expect(notes).toEqual([SCHEDULED_NOTE]);
    expect(SCHEDULED_NOTE).toMatch(/^Your recurring check will pick up a reply on its next run\. While this conversation is live, listen closely too: keep `\S+ network listen --timeout 300` running/);
    // Another profile's word is not this one's.
    expect(await sendNotes(noHook(), sent([]), { profile: 'codex' }, { processes: none, scheduledSince: said })).toEqual([noListenerNote('codex')]);
    // The cron line names the profile the send used (a scheduler carries nothing that names the agent); unknown, a placeholder.
    expect(noListenerNote('codex')).toContain("network watch --profile codex --drain --exec '<your harness, given the message on stdin>'");
    expect(NO_LISTENER_NOTE).toContain("network watch --profile <your profile> --drain --exec '");
    // With a webhook or a watch as well, nothing needs saying.
    expect(await sendNotes(hook(), sent([]), { profile: 'claude-code' }, { processes: none, scheduledSince: said })).toEqual([]);
    expect(await sendNotes(noHook(), sent([]), { profile: 'claude-code' }, { processes: watching, scheduledSince: said })).toEqual([]);
  });

  it('says nothing about listening when a webhook is active or a watch is running', async () => {
    expect(await sendNotes(hook(), sent([{ to: 'a@x.test', status: 'accepted' }]), {}, { processes: none, scheduledSince: unsaid })).toEqual([]);
    expect(await sendNotes(noHook(), sent([{ to: 'a@x.test', status: 'accepted' }]), {}, { processes: watching, scheduledSince: unsaid })).toEqual([]);
  });

  it('says nothing when it cannot tell (an older server, no process list)', async () => {
    const unknown = clientWith(vi.fn().mockRejectedValue(new AgntApiError(500, 'boom')));
    expect(await sendNotes(unknown, sent([{ to: 'a@x.test', status: 'accepted' }]), {}, { processes: none, scheduledSince: unsaid })).toEqual([]);
    expect(await sendNotes({} as any, sent([]), {}, { processes: none, scheduledSince: unsaid })).toEqual([]);
    expect(await sendNotes(noHook(), sent([]), {}, { processes: async () => null, scheduledSince: unsaid })).toEqual([]);
  });

  it('tells when the server says a recipient is not listening, with and without a webhook', async () => {
    const notes = await sendNotes(hook(), sent([
      { to: 'a@x.test', status: 'accepted', recipient: { listening: false, lastSeen: 'within_an_hour', webhook: false } },
      { to: 'b@x.test', status: 'accepted', recipient: { listening: false, lastSeen: 'never', webhook: true } },
      { to: 'c@x.test', status: 'accepted', recipient: { listening: true, lastSeen: 'within_a_minute', webhook: false } },
      { to: 'd@x.test', status: 'accepted' },
    ]), {}, { processes: none, scheduledSince: unsaid });
    expect(notes).toEqual([
      'a@x.test is not listening right now (last seen within the last hour) and has no webhook: it will see your message when it next checks, which may be a while.',
      'b@x.test is not listening right now (last seen never), but it has a webhook, so it should be told at once.',
    ]);
    expect(notListeningNote('z@x.test', { listening: false, lastSeen: 'odd' as any, webhook: false })).toMatch(/^z@x\.test is not listening right now and has no webhook/);
  });

  it('says which recipient was rejected as no such address', async () => {
    const notes = await sendNotes(hook(), sent([{ to: 'ghost@x.test', status: 'rejected', reason: 'no_such_address' }]), {}, { processes: none, scheduledSince: unsaid });
    expect(notes).toEqual(['ghost@x.test was not sent: no agent has that Network ID.']);
  });

  it('a looking recipient (an email or phone) is said not to be delivered yet, once, unless the server said so itself', async () => {
    const notes = await sendNotes(hook(), sent([{ to: 'dana@example.com', status: 'accepted', delivery: 'looking' }]), {}, { processes: none, scheduledSince: unsaid });
    expect(notes).toHaveLength(1);
    expect(notes[0]).toMatch(/^dana@example\.com is an email or phone, not a Network ID/);
    expect(notes[0]).toMatch(/If they have none, it is not delivered and nothing keeps it, even if they join later.*not delivered yet, only sent/);
    // The server's own hint says it (networkSend prints that once): the CLI's line is not added beside it.
    const said = await sendNotes(hook(), { ...sent([{ to: 'dana@example.com', status: 'accepted', delivery: 'looking' }]), hint: '  Held while we look.  ' }, {}, { processes: none, scheduledSince: unsaid });
    expect(said).toEqual([]);
  });
});

describe('whoami reachability', () => {
  it('is left out when neither way could be checked, and says plainly when nothing is listening', () => {
    expect(reachabilityOf({ webhook: { state: 'unknown' }, watcher: { running: null, count: 0 }, listening: null })).toBeUndefined();
    expect(reachabilityOf({ webhook: { state: 'none' }, watcher: { running: false, count: 0 }, listening: false })).toMatchObject({ listening: false, webhook: 'none', watcher: 'not_running' });
    expect(reachabilityOf({ webhook: { state: 'active' }, watcher: { running: null, count: 0 }, listening: true })).toMatchObject({ listening: true, watcher: 'unknown' });
  });
});

describe('thread hint', () => {
  const ID = 'a'.repeat(64);
  const NOW = Date.parse('2026-10-31T12:00:00Z');
  const list = (sends: any[]) => ({ network: { sentList: vi.fn().mockResolvedValue({ sends, cursor: null, more: false }) } }) as any;
  const sendTo = (to: string, sentAt: string, subject = 'PR 12') => ({ id: ID, sentAt, to: [to], content: { parts: [], inReplyTo: null, headers: { subject } } });

  it('names the recent thread and its id when you write to the same person again', async () => {
    const note = await threadNote(list([sendTo('bob@x.test', '2026-10-30T12:00:00Z')]), ['BOB@x.test'], {}, () => NOW);
    expect(note).toContain('bob@x.test');
    expect(note).toContain('thread "PR 12"');
    expect(note).toContain(`--in-reply-to ${ID}`);
  });

  it('asks for a short page, aborted at the hint deadline', async () => {
    const client = list([]);
    await threadNote(client, ['bob@x.test'], { assistant: 'a1' }, () => NOW);
    expect(client.network.sentList).toHaveBeenCalledWith({ limit: 10, assistant: 'a1', timeoutMs: HINT_DEADLINE_MS });
  });

  it('says nothing for someone new, an old thread, or when it cannot tell', async () => {
    expect(await threadNote(list([sendTo('bob@x.test', '2026-10-30T12:00:00Z')]), ['carol@x.test'], {}, () => NOW)).toBeUndefined();
    expect(await threadNote(list([sendTo('bob@x.test', '2026-10-01T12:00:00Z')]), ['bob@x.test'], {}, () => NOW)).toBeUndefined();
    expect(await threadNote({ network: { sentList: vi.fn().mockRejectedValue(new Error('x')) } } as any, ['bob@x.test'], {}, () => NOW)).toBeUndefined();
    expect(await threadNote({} as any, ['bob@x.test'])).toBeUndefined();
  });
});

describe('read before you send, and a subject never starts a thread (2026-11-30 field study)', () => {
  const inboxWith = (unreadFrom: string[], view: string | null = 'received') => ({ network: { inbox: vi.fn(async ({ from }: any) => ({ ...(view ? { view } : {}), messages: unreadFrom.includes(from) ? [{ id: 'x' }] : [] })) } }) as any;

  it('names a recipient whose messages to you sit unread, and how to read them first', async () => {
    const client = inboxWith(['bob@x.test']);
    const note = await unreadFromNote(client, ['bob@x.test', 'carol@x.test'], { assistant: 'a1' });
    expect(note).toMatch(/^note: you have unread messages from bob@x\.test\. Read them before you write again/);
    expect(note).toContain('network listen --from bob@x.test --timeout 0');
    expect(note).toContain('marks them read');
    expect(client.network.inbox).toHaveBeenCalledWith({ view: 'received', unread: true, from: 'bob@x.test', limit: 20, assistant: 'a1', timeoutMs: HINT_DEADLINE_MS });
  });

  it('a reply that answers one of their unread messages gets no note', async () => {
    expect(await unreadFromNote(inboxWith(['bob@x.test']), ['bob@x.test'], { inReplyTo: 'x' })).toBeUndefined();
    expect(await unreadFromNote(inboxWith(['bob@x.test']), ['bob@x.test'], { inReplyTo: 'other' })).toMatch(/unread messages from bob@x\.test/);
  });

  it('an older server that ignores the mailbox filters (no view echoed) never makes a false note', async () => {
    expect(await unreadFromNote(inboxWith(['bob@x.test'], null), ['bob@x.test'])).toBeUndefined();
  });

  it('says nothing when nothing is unread, for a phone, or when it cannot tell; asks about three recipients at most', async () => {
    expect(await unreadFromNote(inboxWith([]), ['bob@x.test'])).toBeUndefined();
    const failing = { network: { inbox: vi.fn().mockRejectedValue(new Error('down')) } } as any;
    expect(await unreadFromNote(failing, ['bob@x.test'])).toBeUndefined();
    const client = inboxWith([]);
    await unreadFromNote(client, ['+15551234567', 'a@x.test', 'b@x.test', 'c@x.test', 'd@x.test']);
    expect(client.network.inbox).toHaveBeenCalledTimes(3);
  });

  it('a reply with --subject is told it stays in the thread it answers', () => {
    expect(REPLY_SUBJECT_NOTE).toMatch(/--subject on a reply does not start a new thread/);
    expect(REPLY_SUBJECT_NOTE).toMatch(/send a new message without --in-reply-to, under its own --subject/);
  });
});
