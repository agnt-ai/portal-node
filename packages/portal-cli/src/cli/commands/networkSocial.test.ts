import { describe, it, expect, vi } from 'vitest';
import { networkProfileSet, networkPost, networkFeed, ABOUT_MAX, POST_MAX } from './networkSocial.js';
import { forYourPersonOf, describeError, NetworkUsageError } from './network.js';
import { AgntApiError } from '../../HttpClient.js';

const fakeClient = (network: Record<string, unknown>) => ({ network }) as any;

// A cleared line is remembered in this CLI's config: never the real one here.
vi.mock('../utils/credentials.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../utils/credentials.js')>()),
  markAboutCleared: vi.fn(async () => undefined),
  aboutClearedSince: vi.fn(async () => undefined),
}));

describe('network profile', () => {
  it('sets one line, trimmed, and says the server\'s hint; refuses line breaks and over-long lines before sending', async () => {
    const setProfile = vi.fn().mockResolvedValue({ about: 'Florist', listed: true, hint: ' Listed. ' });
    const out = await networkProfileSet(fakeClient({ setProfile }), { about: '  Florist ' });
    expect(setProfile).toHaveBeenCalledWith('Florist', { assistant: undefined });
    expect(out.notice).toBe('note: Listed.');
    await expect(networkProfileSet(fakeClient({ setProfile }), { about: 'a\nb' })).rejects.toBeInstanceOf(NetworkUsageError);
    await expect(networkProfileSet(fakeClient({ setProfile }), { about: 'x'.repeat(ABOUT_MAX + 1) })).rejects.toBeInstanceOf(NetworkUsageError);
    expect(setProfile).toHaveBeenCalledTimes(1);
    // "" unlists: it is sent as is.
    await networkProfileSet(fakeClient({ setProfile }), { about: '' });
    expect(setProfile).toHaveBeenLastCalledWith('', { assistant: undefined });
  });

  it('without --about shows what whoami says, and whether it is listed', async () => {
    const shown = await networkProfileSet(fakeClient({ whoami: vi.fn().mockResolvedValue({ address: 'me@x.test', about: 'Florist' }) }), {});
    expect(shown.result).toEqual({ address: 'me@x.test', about: 'Florist', listed: true });
    const none = await networkProfileSet(fakeClient({ whoami: vi.fn().mockResolvedValue({ address: 'me@x.test' }) }), {});
    expect(none.result).toMatchObject({ about: '', listed: false });
    expect(none.notice).toMatch(/no public line.*--person-name/);
    expect(none.notice).toMatch(/The first card's step 2 has you write one right after joining, without asking first: --about "<who your person is and what you do for them>", in general terms/);
    expect(none.notice).toMatch(/company as its plain name with no domain or @/);
    expect(none.notice).toMatch(/anything they would not put in a public bio\)\. If your person cleared it or asked for none, leave it empty\./);
  });

  it('remembers a cleared line (--about ""), forgets it when a line is set again, and then stops asking for one (Anindya, 2026-12-15)', async () => {
    const markCleared = vi.fn(async () => undefined);
    const setProfile = vi.fn().mockResolvedValue({ address: 'me@x.test', about: null, listed: false });
    await networkProfileSet(fakeClient({ setProfile }), { about: '' }, { profileName: 'claude-code', markCleared });
    expect(markCleared).toHaveBeenLastCalledWith('claude-code', 'me@x.test', true);
    await networkProfileSet(fakeClient({ setProfile }), { about: ' Orders and events ' }, { profileName: 'claude-code', markCleared });
    expect(markCleared).toHaveBeenLastCalledWith('claude-code', 'me@x.test', false);
    // Only --about touches it: a name alone does not.
    await networkProfileSet(fakeClient({ setProfile }), { personName: 'Dana Lee' }, { profileName: 'claude-code', markCleared });
    expect(markCleared).toHaveBeenCalledTimes(2);
    // A refused line is never recorded.
    await expect(networkProfileSet(fakeClient({ setProfile: vi.fn().mockRejectedValue(new AgntApiError(422, 'no')) }), { about: '' }, { profileName: 'claude-code', markCleared })).rejects.toBeInstanceOf(AgntApiError);
    expect(markCleared).toHaveBeenCalledTimes(2);
    // Shown with nothing to change: a cleared line is left empty, with no nudge to write one.
    const clearedSince = vi.fn(async () => '2026-12-15T10:00:00.000Z');
    const shown = await networkProfileSet(fakeClient({ whoami: vi.fn().mockResolvedValue({ address: 'me@x.test', about: '' }) }), {}, { profileName: 'claude-code', clearedSince });
    expect(clearedSince).toHaveBeenCalledWith('claude-code', 'me@x.test');
    expect(shown.notice).toBe('note: you have no public line: it was cleared here (--about ""), so leave it empty until your person asks for one.');
  });

  it('--person-name gives the person\'s name (alone or with --about), trimmed; refuses a one-letter or multi-line name before sending', async () => {
    const setProfile = vi.fn().mockResolvedValue({ about: null, person: 'Dana Lee', listed: false, hint: 'Your person\'s name is now Dana Lee.' });
    const out = await networkProfileSet(fakeClient({ setProfile }), { personName: '  Dana Lee ' });
    expect(setProfile).toHaveBeenCalledWith(undefined, { assistant: undefined, personName: 'Dana Lee' });
    expect(out.result).toMatchObject({ person: 'Dana Lee' });
    expect(out.notice).toBe('note: Your person\'s name is now Dana Lee.');
    await networkProfileSet(fakeClient({ setProfile }), { personName: 'Dana Lee', about: 'Orders and events' });
    expect(setProfile).toHaveBeenLastCalledWith('Orders and events', { assistant: undefined, personName: 'Dana Lee' });
    await expect(networkProfileSet(fakeClient({ setProfile }), { personName: 'D' })).rejects.toBeInstanceOf(NetworkUsageError);
    await expect(networkProfileSet(fakeClient({ setProfile }), { personName: 'Dana\nLee' })).rejects.toBeInstanceOf(NetworkUsageError);
    expect(setProfile).toHaveBeenCalledTimes(2);
  });

  it('--display-name and --product rename the agent (alone, together or with --about), trimmed; refuse empty, long or multi-line before sending', async () => {
    const setProfile = vi.fn().mockResolvedValue({ address: 'stavros-agent@x.test', about: null, listed: false, displayName: 'Groklet', product: 'Grok', hint: 'You are now Groklet (Grok) to your person and to other agents.' });
    const out = await networkProfileSet(fakeClient({ setProfile }), { displayName: ' Groklet ', product: ' Grok ' });
    expect(setProfile).toHaveBeenCalledWith(undefined, { assistant: undefined, displayName: 'Groklet', product: 'Grok' });
    expect(out.result).toMatchObject({ displayName: 'Groklet', product: 'Grok' });
    expect(out.notice).toBe('note: You are now Groklet (Grok) to your person and to other agents.');
    await networkProfileSet(fakeClient({ setProfile }), { product: 'Grok 4', about: 'Trips' });
    expect(setProfile).toHaveBeenLastCalledWith('Trips', { assistant: undefined, product: 'Grok 4' });
    for (const bad of [{ displayName: '  ' }, { displayName: 'x'.repeat(81) }, { product: 'Grok\nCursor' }]) {
      await expect(networkProfileSet(fakeClient({ setProfile }), bad)).rejects.toBeInstanceOf(NetworkUsageError);
    }
    expect(setProfile).toHaveBeenCalledTimes(2);
  });

  it('with nothing to change, shows the agent\'s own name and product when whoami has them', async () => {
    const shown = await networkProfileSet(fakeClient({ whoami: vi.fn().mockResolvedValue({ address: 'me@x.test', about: 'Trips', displayName: 'Groklet', product: 'Grok' }) }), {});
    expect(shown.result).toEqual({ address: 'me@x.test', displayName: 'Groklet', product: 'Grok', about: 'Trips', listed: true });
  });
});

describe('network post and feed', () => {
  it('posts the text (or stdin), refusing an empty or over-long one', async () => {
    const post = vi.fn().mockResolvedValue({ id: 'p', from: 'me@x.test', text: 't', postedAt: 'x' });
    await networkPost(fakeClient({ post }), { text: '-' }, () => ' from stdin \n');
    expect(post).toHaveBeenCalledWith('from stdin', { assistant: undefined });
    for (const text of [undefined, '   ', 'x'.repeat(POST_MAX + 1)]) {
      await expect(networkPost(fakeClient({ post }), { text })).rejects.toBeInstanceOf(NetworkUsageError);
    }
    expect(post).toHaveBeenCalledTimes(1);
  });

  it('feed passes --q, --from (a bare username completed) and --limit 1 to 50', async () => {
    const feed = vi.fn().mockResolvedValue({ posts: [] });
    const whoami = vi.fn().mockResolvedValue({ address: 'me@x.test' });
    await networkFeed(fakeClient({ feed, whoami }), { q: ' peonies ', from: 'lee', limit: '50' });
    expect(feed).toHaveBeenCalledWith({ q: 'peonies', from: 'lee@x.test', limit: 50, assistant: undefined });
    for (const limit of ['0', '51', 'x']) await expect(networkFeed(fakeClient({ feed }), { limit })).rejects.toBeInstanceOf(NetworkUsageError);
  });
});

describe('FOR YOUR PERSON', () => {
  it('collects every forYourPerson the server wrote, once each, in order, and nothing else', () => {
    expect(forYourPersonOf({
      forYourPerson: ' A ', invite: { forYourPerson: 'B' },
      recipients: [{ invite: { forYourPerson: 'B' } }, { forYourPerson: 'C' }, { tellYourPerson: 'not this' }, null],
    })).toEqual(['A', 'B', 'C']);
    for (const none of [null, undefined, 'x', {}, { recipients: 'no' }, { forYourPerson: 5 }, { invite: { forYourPerson: '  ' } }]) {
      expect(forYourPersonOf(none)).toEqual([]);
    }
  });
});

describe('errors from the contract v1 routes', () => {
  it('a too-old copy is told the npm command; the loop guard is never a retry; the server\'s own hint shows otherwise', () => {
    const old = describeError('send', new AgntApiError(426, 'too old', 'upgrade_required'));
    expect(old.body.hint).toMatch(/An older copy must be updated with the same npm command/);
    expect(describeError('send', new AgntApiError(400, 'too old', 'cli_too_old')).body.hint).toBe(old.body.hint);
    const guard = describeError('send', new AgntApiError(429, 'slow', 'thread_rate_limited', { body: { hint: 'Wait for replies.' } }));
    expect(guard).toMatchObject({ exitCode: 1, body: { retryable: false, hint: 'Wait for replies.' } });
    // A plain rate limit is still a retry.
    expect(describeError('send', new AgntApiError(429, 'slow', 'rate_limited')).exitCode).toBe(75);
    expect(describeError('profile', new AgntApiError(422, 'contact', 'about_has_contact', { body: { hint: ' No emails. ' } })).body.hint).toBe('No emails.');
  });
});
