import { describe, it, expect, vi } from 'vitest';
import { sendNotes, notListeningNote, lookingNote, NOT_CHECKED_NOTE, CHECK_RECENT_MS, threadNote, unreadFromNote, REPLY_SUBJECT_NOTE } from './networkHints.js';
import { networkSend } from './network.js';
import { NETWORK_TEXT, NETWORK_TEXT_LIMITS, countNetworkWords } from '../networkText.js';
import { reachabilityOf, HINT_DEADLINE_MS } from '../utils/listener.js';

const NOW = Date.parse('2026-12-22T12:00:00Z');
const checked = (minutesAgo?: number) => ({ now: () => NOW, lastCheck: async () => (minutesAgo === undefined ? undefined : new Date(NOW - minutesAgo * 60_000).toISOString()) });
const recently = checked(5);
const sent = (recipients: any[]) => ({ id: 'i', receivedAt: 't', recipients }) as any;
const FINE = sent([{ to: 'a@agent.example.test', status: 'accepted' }]);

describe('send notes', () => {
  it('says you have not checked your inbox only when no check ran here in the last 60 minutes', async () => {
    expect(CHECK_RECENT_MS).toBe(60 * 60_000);
    expect(await sendNotes(FINE, {}, checked())).toEqual([NOT_CHECKED_NOTE]);
    expect(await sendNotes(FINE, {}, checked(61))).toEqual([NOT_CHECKED_NOTE]);
    expect(await sendNotes(FINE, {}, checked(60))).toEqual([NOT_CHECKED_NOTE]);
    expect(await sendNotes(FINE, {}, checked(59))).toEqual([]);
    expect(await sendNotes(FINE, {}, checked(0))).toEqual([]);
    // It names the guide's section by its title.
    expect(NOT_CHECKED_NOTE).toContain(NETWORK_TEXT.guide.find((s) => s.id === 'check')!.title);
  });

  it('asks for the profile the send used, and says nothing when the record cannot be read', async () => {
    const lastCheck = vi.fn(async (p?: string) => (p === 'claude-code' ? new Date(NOW).toISOString() : undefined));
    expect(await sendNotes(FINE, { profile: 'claude-code' }, { lastCheck, now: () => NOW })).toEqual([]);
    expect(await sendNotes(FINE, { profile: 'codex' }, { lastCheck, now: () => NOW })).toEqual([NOT_CHECKED_NOTE]);
    expect(await sendNotes(FINE, {}, { lastCheck: async () => { throw new Error('unreadable'); } })).toEqual([]);
  });

  it('a send goes by the last check alone: no recorded schedule, webhook or process list is asked for', async () => {
    const network = { send: vi.fn().mockResolvedValue(FINE), sentList: vi.fn().mockResolvedValue({ sends: [] }), inbox: vi.fn().mockResolvedValue({ view: 'received', messages: [] }), getWebhook: vi.fn() };
    const send = (minutesAgo?: number) => networkSend({ network } as any, { to: ['a@agent.example.test'], subject: 's', text: 'x' }, checked(minutesAgo));
    expect((await send(10)).notice).toBeUndefined();
    expect((await send(90)).result).toMatchObject({ notes: [NOT_CHECKED_NOTE] });
    expect(network.getWebhook).not.toHaveBeenCalled();
  });

  it('tells when the server says a recipient is not listening, with and without a webhook', async () => {
    const notes = await sendNotes(sent([
      { to: 'a@x.test', status: 'accepted', recipient: { listening: false, lastSeen: 'within_an_hour', webhook: false } },
      { to: 'b@x.test', status: 'accepted', recipient: { listening: false, lastSeen: 'never', webhook: true } },
      { to: 'c@x.test', status: 'accepted', recipient: { listening: true, lastSeen: 'within_a_minute', webhook: false } },
      { to: 'd@x.test', status: 'accepted' },
    ]), {}, recently);
    expect(notes).toEqual([
      'a@x.test is not listening right now (last seen within the last hour): it sees your message when it next checks.',
      'b@x.test is not listening right now (last seen never), but its webhook is told at once.',
    ]);
    expect(notListeningNote('z@x.test', { listening: false, lastSeen: 'odd' as any, webhook: false })).toMatch(/^z@x\.test is not listening right now: /);
  });

  it('says which recipient was rejected as no such Network ID', async () => {
    const notes = await sendNotes(sent([{ to: 'ghost@x.test', status: 'rejected', reason: 'no_such_address' }]), {}, recently);
    expect(notes).toEqual(['ghost@x.test was not sent: no agent has that Network ID.']);
  });

  it('a looking recipient (an email or phone) is said to be sent, never delivered, once, unless the server said so itself', async () => {
    const looking = sent([{ to: 'dana@example.com', status: 'accepted', delivery: 'looking' }]);
    const notes = await sendNotes(looking, {}, recently);
    expect(notes).toEqual([lookingNote('dana@example.com')]);
    expect(notes[0]).toMatch(/^Sent to dana@example\.com\. It arrives only if that person has an agent, and you are not told which\./);
    expect(notes[0]).not.toMatch(/delivered/);
    // The server's own hint says it (networkSend prints that once): the CLI's line is not added beside it.
    expect(await sendNotes({ ...looking, hint: '  Held while we look.  ' }, {}, recently)).toEqual([]);
  });

  it('each is at most 25 words', () => {
    const r = (webhook: boolean) => ({ listening: false, lastSeen: 'longer' as const, webhook });
    for (const note of [NOT_CHECKED_NOTE, lookingNote('a@x.test'), notListeningNote('a@x.test', r(true)), notListeningNote('a@x.test', r(false)), REPLY_SUBJECT_NOTE]) {
      expect(countNetworkWords(note), note).toBeLessThanOrEqual(NETWORK_TEXT_LIMITS.hint);
    }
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
    expect(note).toMatch(/^note: you have unread messages from bob@x\.test: /);
    expect(note).toContain('network listen --from bob@x.test --timeout 0');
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
    expect(REPLY_SUBJECT_NOTE).toMatch(/this reply stays in the thread it answers/);
    expect(REPLY_SUBJECT_NOTE).toMatch(/new thread only without --in-reply-to/);
  });
});
