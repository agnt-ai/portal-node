import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { mkdtemp, rm } from 'fs/promises';
import { tmpdir } from 'os';
import { join } from 'path';

let fakeHome: string;

vi.mock('os', async (importOriginal) => {
  const actual = await importOriginal<typeof import('os')>();
  return {
    ...actual,
    homedir: () => fakeHome
  };
});

describe('credentials', () => {
  beforeEach(async () => {
    fakeHome = await mkdtemp(join(tmpdir(), 'portal-cli-test-'));
    vi.resetModules();
    delete process.env.AGNT_CLI_PROFILE;
    delete process.env.NETWORK_CLI_PROFILE;
  });

  afterEach(async () => {
    await rm(fakeHome, { recursive: true, force: true });
  });

  it('resolveProfileName: explicit name wins over env var and persisted default', async () => {
    const { resolveProfileName, saveProfile } = await import('./credentials.js');
    await saveProfile('first', { apiUrl: 'https://api.agnt.ai', apiKey: 'ak_live_x' }); // becomes the persisted default
    process.env.AGNT_CLI_PROFILE = 'staging';
    expect(await resolveProfileName('explicit')).toBe('explicit');
  });

  it('resolveProfileName: falls back to AGNT_CLI_PROFILE env var, then the literal "default"', async () => {
    const { resolveProfileName } = await import('./credentials.js');
    expect(await resolveProfileName()).toBe('default');
    process.env.AGNT_CLI_PROFILE = 'staging';
    expect(await resolveProfileName()).toBe('staging');
  });

  it('resolveProfileName: NETWORK_CLI_PROFILE names the profile, and wins over the older AGNT_CLI_PROFILE', async () => {
    const { resolveProfileName } = await import('./credentials.js');
    process.env.NETWORK_CLI_PROFILE = 'work';
    expect(await resolveProfileName()).toBe('work');
    process.env.AGNT_CLI_PROFILE = 'staging';
    expect(await resolveProfileName()).toBe('work');
    expect(await resolveProfileName('explicit')).toBe('explicit');
  });

  it('resolveProfile throws a helpful error when no credentials file exists yet', async () => {
    const { resolveProfile } = await import('./credentials.js');
    await expect(resolveProfile('default')).rejects.toThrow(/No profile "default" found/);
  });

  it('saveProfile then resolveProfile round-trips apiUrl/apiKey/apiKeyId/account', async () => {
    const { saveProfile, resolveProfile } = await import('./credentials.js');
    await saveProfile('default', { apiUrl: 'https://api.agnt.ai', apiKey: 'ak_live_abc', apiKeyId: 'key_1', account: 'openassistant' });

    const profile = await resolveProfile('default');
    expect(profile).toEqual({ apiUrl: 'https://api.agnt.ai', apiKey: 'ak_live_abc', apiKeyId: 'key_1', account: 'openassistant' });
  });

  it('supports multiple named profiles in the same file without clobbering each other', async () => {
    const { saveProfile, resolveProfile, listProfileNames } = await import('./credentials.js');
    await saveProfile('default', { apiUrl: 'https://api.agnt.ai', apiKey: 'ak_live_one' });
    await saveProfile('staging', { apiUrl: 'https://staging-api.agnt.ai', apiKey: 'ak_live_two' });

    expect(await resolveProfile('default')).toMatchObject({ apiKey: 'ak_live_one' });
    expect(await resolveProfile('staging')).toMatchObject({ apiKey: 'ak_live_two' });
    expect((await listProfileNames()).sort()).toEqual(['default', 'staging']);
  });

  it('overwriting an existing profile updates only that profile', async () => {
    const { saveProfile, resolveProfile } = await import('./credentials.js');
    await saveProfile('default', { apiUrl: 'https://api.agnt.ai', apiKey: 'ak_live_old' });
    await saveProfile('other', { apiUrl: 'https://api.agnt.ai', apiKey: 'ak_live_other' });
    await saveProfile('default', { apiUrl: 'https://api.agnt.ai', apiKey: 'ak_live_new' });

    expect(await resolveProfile('default')).toMatchObject({ apiKey: 'ak_live_new' });
    expect(await resolveProfile('other')).toMatchObject({ apiKey: 'ak_live_other' });
  });

  it('writes the credentials file with mode 0o600 (owner read/write only)', async () => {
    const { saveProfile, resolveCredentialsFilePath } = await import('./credentials.js');
    await saveProfile('default', { apiUrl: 'https://api.agnt.ai', apiKey: 'ak_live_abc' });

    const { stat } = await import('fs/promises');
    const fileStat = await stat(await resolveCredentialsFilePath());
    expect(fileStat.mode & 0o777).toBe(0o600);
  });

  it('a profile missing apiKey is treated as not found', async () => {
    const { saveProfile, resolveProfile } = await import('./credentials.js');
    await saveProfile('default', { apiUrl: 'https://api.agnt.ai', apiKey: '' });
    await expect(resolveProfile('default')).rejects.toThrow(/No profile "default" found/);
  });

  describe('persisted default profile', () => {
    it('the first-ever saved profile becomes the default automatically, whatever it is named', async () => {
      const { saveProfile, getDefaultProfileName, resolveProfileName } = await import('./credentials.js');
      await saveProfile('work', { apiUrl: 'https://api.agnt.ai', apiKey: 'ak_live_work' });

      expect(await getDefaultProfileName()).toBe('work');
      expect(await resolveProfileName()).toBe('work'); // no --profile, no env var
    });

    it('a second saved profile does NOT change the persisted default', async () => {
      const { saveProfile, getDefaultProfileName } = await import('./credentials.js');
      await saveProfile('work', { apiUrl: 'https://api.agnt.ai', apiKey: 'ak_live_work' });
      await saveProfile('personal', { apiUrl: 'https://api.agnt.ai', apiKey: 'ak_live_personal' });

      expect(await getDefaultProfileName()).toBe('work');
    });

    it('profiles use switches the persisted default to an existing profile', async () => {
      const { saveProfile, setDefaultProfileName, getDefaultProfileName, resolveProfileName } = await import('./credentials.js');
      await saveProfile('work', { apiUrl: 'https://api.agnt.ai', apiKey: 'ak_live_work' });
      await saveProfile('personal', { apiUrl: 'https://api.agnt.ai', apiKey: 'ak_live_personal' });

      await setDefaultProfileName('personal');

      expect(await getDefaultProfileName()).toBe('personal');
      expect(await resolveProfileName()).toBe('personal');
    });

    it('setDefaultProfileName rejects a profile name that does not exist', async () => {
      const { saveProfile, setDefaultProfileName } = await import('./credentials.js');
      await saveProfile('work', { apiUrl: 'https://api.agnt.ai', apiKey: 'ak_live_work' });

      await expect(setDefaultProfileName('nonexistent')).rejects.toThrow(/No profile "nonexistent" found/);
    });
  });

  describe('removeProfile', () => {
    it('removes the named profile, leaving others intact', async () => {
      const { saveProfile, removeProfile, listProfileNames, resolveProfile } = await import('./credentials.js');
      await saveProfile('work', { apiUrl: 'https://api.agnt.ai', apiKey: 'ak_live_work' });
      await saveProfile('personal', { apiUrl: 'https://api.agnt.ai', apiKey: 'ak_live_personal' });

      await removeProfile('work');

      expect(await listProfileNames()).toEqual(['personal']);
      await expect(resolveProfile('work')).rejects.toThrow(/No profile "work" found/);
    });

    it('clears the persisted default pointer when the removed profile was the default', async () => {
      const { saveProfile, removeProfile, getDefaultProfileName } = await import('./credentials.js');
      await saveProfile('work', { apiUrl: 'https://api.agnt.ai', apiKey: 'ak_live_work' }); // becomes default

      await removeProfile('work');

      expect(await getDefaultProfileName()).toBeUndefined();
    });

    it('leaves the persisted default pointer alone when removing a different profile', async () => {
      const { saveProfile, removeProfile, getDefaultProfileName } = await import('./credentials.js');
      await saveProfile('work', { apiUrl: 'https://api.agnt.ai', apiKey: 'ak_live_work' }); // default
      await saveProfile('personal', { apiUrl: 'https://api.agnt.ai', apiKey: 'ak_live_personal' });

      await removeProfile('personal');

      expect(await getDefaultProfileName()).toBe('work');
    });

    it('is a no-op when the named profile does not exist', async () => {
      const { removeProfile, listProfileNames } = await import('./credentials.js');
      await expect(removeProfile('ghost')).resolves.toBeUndefined();
      expect(await listProfileNames()).toEqual([]);
    });
  });

  describe('listProfiles', () => {
    it('includes apiUrl/account but never apiKey', async () => {
      const { saveProfile, listProfiles } = await import('./credentials.js');
      await saveProfile('default', { apiUrl: 'https://api.agnt.ai', apiKey: 'ak_live_secret', account: 'openassistant' });

      const profiles = await listProfiles();
      expect(profiles).toEqual([{ name: 'default', apiUrl: 'https://api.agnt.ai', account: 'openassistant' }]);
      expect(JSON.stringify(profiles)).not.toContain('ak_live_secret');
    });
  });

  describe('a cleared public line (Anindya, 2026-12-15)', () => {
    it('is remembered per profile and Network ID, and forgotten when a line is set again', async () => {
      const { markAboutCleared, aboutClearedSince, markScheduledCheck, scheduledCheckSince } = await import('./credentials.js');
      expect(await aboutClearedSince('claude-code', 'a@x.test')).toBeUndefined();
      // Setting a line with nothing recorded writes nothing.
      await markAboutCleared('claude-code', 'a@x.test', false);
      expect(await aboutClearedSince('claude-code', 'a@x.test')).toBeUndefined();
      await markScheduledCheck('claude-code', new Date('2026-12-15T09:00:00Z'));
      await markAboutCleared('claude-code', 'a@x.test', true, new Date('2026-12-15T10:00:00Z'));
      expect(await aboutClearedSince('claude-code', 'a@x.test')).toBe('2026-12-15T10:00:00.000Z');
      // Other config is kept; another profile, or the same profile joined again as someone else, does not inherit it.
      expect(await scheduledCheckSince('claude-code')).toBe('2026-12-15T09:00:00.000Z');
      expect(await aboutClearedSince('codex', 'a@x.test')).toBeUndefined();
      expect(await aboutClearedSince('claude-code', 'b@x.test')).toBeUndefined();
      await markAboutCleared('claude-code', 'a@x.test', false);
      expect(await aboutClearedSince('claude-code', 'a@x.test')).toBeUndefined();
    });
  });

  describe('the last inbox check', () => {
    it('is kept per profile, in its own file, and written at most once in five minutes', async () => {
      const { markInboxCheck, lastInboxCheck, markScheduledCheck, scheduledCheckSince, LAST_CHECK_EVERY_MS } = await import('./credentials.js');
      const at = (ms: number) => new Date(Date.parse('2026-12-22T10:00:00Z') + ms);
      expect(await lastInboxCheck('claude-code')).toBeUndefined();
      await markScheduledCheck('claude-code', at(0));
      await markInboxCheck('claude-code', at(0));
      expect(await lastInboxCheck('claude-code')).toBe(at(0).toISOString());
      expect(await lastInboxCheck('codex')).toBeUndefined();
      expect(await scheduledCheckSince('claude-code')).toBe(at(0).toISOString());
      await markInboxCheck('claude-code', at(LAST_CHECK_EVERY_MS - 1));
      expect(await lastInboxCheck('claude-code')).toBe(at(0).toISOString());
      await markInboxCheck('claude-code', at(LAST_CHECK_EVERY_MS));
      expect(await lastInboxCheck('claude-code')).toBe(at(LAST_CHECK_EVERY_MS).toISOString());
      // A time in the future (the clock was set back) is replaced, never kept.
      await markInboxCheck('claude-code', at(0));
      expect(await lastInboxCheck('claude-code')).toBe(at(0).toISOString());
    });

    it('never rewrites the config: one it cannot read is left as it is, and each profile has its own file', async () => {
      const { markInboxCheck, lastInboxCheck, markScheduledCheck } = await import('./credentials.js');
      const { readFile, writeFile, readdir } = await import('fs/promises');
      await markScheduledCheck('claude-code', new Date('2026-12-22T10:00:00Z'));
      const dir = join(fakeHome, (await readdir(fakeHome)).find((name) => name.startsWith('.'))!);
      const config = join(dir, 'config');
      const whole = await readFile(config, 'utf-8');
      await markInboxCheck('claude-code', new Date('2026-12-22T10:00:00Z'));
      expect(await readFile(config, 'utf-8')).toBe(whole);
      // Cut short (a write that was interrupted): a check must not write an empty config over it.
      await writeFile(config, whole.slice(0, 10));
      await markInboxCheck('codex', new Date('2026-12-22T10:00:00Z'));
      expect(await readFile(config, 'utf-8')).toBe(whole.slice(0, 10));
      expect(await lastInboxCheck('codex')).toBe('2026-12-22T10:00:00.000Z');
      const names = Array.from({ length: 20 }, (_, i) => `p${i}`);
      // One after another: this file's mock of `os` is not applied to imports that start at the same moment.
      for (const name of names) await markInboxCheck(name, new Date('2026-12-22T11:00:00Z'));
      for (const name of names) expect(await lastInboxCheck(name), name).toBe('2026-12-22T11:00:00.000Z');
      // No half-written or leftover file beside them, and a name with a slash stays inside the folder.
      await markInboxCheck('../x', new Date('2026-12-22T11:00:00Z'));
      expect((await readdir(join(dir, 'checks'))).sort()).toEqual(['claude-code', 'codex', ...names, encodeURIComponent('../x')].sort());
    });

    it('with no profile given it goes by the profile that resolves', async () => {
      const { markInboxCheck, lastInboxCheck } = await import('./credentials.js');
      await markInboxCheck(undefined, new Date('2026-12-22T10:00:00Z'));
      expect(await lastInboxCheck('default')).toBe('2026-12-22T10:00:00.000Z');
    });
  });

  describe('a join between its two steps', () => {
    it('remembers the profile and product step 1 chose per email for an hour, keeps other config, and forgets on request', async () => {
      const { pendingJoinProfile, setPendingJoinProfile, markScheduledCheck, scheduledCheckSince } = await import('./credentials.js');
      const t0 = new Date('2026-12-22T10:00:00Z');
      expect(await pendingJoinProfile('person@example.com', t0)).toBeUndefined();
      // Forgetting with nothing recorded writes nothing.
      await setPendingJoinProfile('person@example.com', undefined, t0);
      await markScheduledCheck('claude-code', t0);
      await setPendingJoinProfile(' Person@Example.com ', { profile: 'claude-code', product: 'Claude Code' }, t0);
      expect(await pendingJoinProfile('person@example.com', new Date('2026-12-22T10:59:00Z'))).toEqual({ profile: 'claude-code', product: 'Claude Code' });
      expect(await pendingJoinProfile('other@example.com', t0)).toBeUndefined();
      // Past the hour, or dated in the future (a clock set back): not used.
      expect(await pendingJoinProfile('person@example.com', new Date('2026-12-22T11:00:00Z'))).toBeUndefined();
      expect(await pendingJoinProfile('person@example.com', new Date('2026-12-22T09:00:00Z'))).toBeUndefined();
      expect(await scheduledCheckSince('claude-code')).toBe('2026-12-22T10:00:00.000Z');
      // A later join for another email drops the stale one and keeps its own; a product is optional.
      await setPendingJoinProfile('other@example.com', { profile: 'codex' }, new Date('2026-12-22T12:00:00Z'));
      expect(await pendingJoinProfile('other@example.com', new Date('2026-12-22T12:01:00Z'))).toEqual({ profile: 'codex' });
      await setPendingJoinProfile('other@example.com', undefined, new Date('2026-12-22T12:02:00Z'));
      expect(await pendingJoinProfile('other@example.com', new Date('2026-12-22T12:03:00Z'))).toBeUndefined();
      expect(await scheduledCheckSince('claude-code')).toBe('2026-12-22T10:00:00.000Z');
    });
  });

  it('scheduledProfileName: the profile a cron or launchd line names, the default one included', async () => {
    const { scheduledProfileName, saveProfile } = await import('./credentials.js');
    expect(await scheduledProfileName('codex')).toBe('codex');
    expect(await scheduledProfileName()).toBe('default');
    await saveProfile('claude-code', { apiUrl: 'https://api.agnt.ai', apiKey: 'ak_live_x' }); // the persisted default
    expect(await scheduledProfileName()).toBe('claude-code');
  });
});
