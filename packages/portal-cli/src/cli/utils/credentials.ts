/**
 * Profile-based credentials — ~/.{{accountSlug}}/credentials
 *
 * AWS-CLI-style named profiles, mirroring @agnt-sdk/studio's
 * ~/.agnt/credentials — a separate file/namespace per account (not a single
 * shared ~/.agnt-portal/credentials) since this repo is a generic template:
 * a user could have more than one of these CLIs installed at once (e.g. this
 * account's and a different app's), each built from the same
 * source with a different {{accountSlug}} baked in — they must not collide
 * on the same credentials file.
 *
 *   [default]
 *   apiUrl = https://api.agnt.ai
 *   apiKey = ak_live_...
 *   apiKeyId = 651f...
 *   account = {{accountSlug}}
 *
 * A sibling ~/.{{accountSlug}}/config file (JSON) tracks which profile is
 * the persisted default — the first profile ever created (via `login` or
 * `configure`) becomes the default automatically; `profiles use <name>`
 * changes it later. This is separate from the *name* "default": a user's
 * very first profile is the default pointer's target even if they named it
 * something else with --profile.
 */

import * as nodeOs from 'node:os';
import * as nodePath from 'node:path';
import { envProfileName } from '../../defaults.js';

/**
 * This CLI's own settings folder (~/.{{accountSlug}}): the credentials file with the API key, and the config. Synchronous, for
 * the one check that must never send a file from inside it.
 */
export function accountConfigDir(): string {
  return nodePath.join(nodeOs.homedir(), '.{{accountSlug}}');
}

export interface Profile {
  apiUrl: string;
  apiKey: string;
  apiKeyId?: string;
  account?: string;
}

const PROFILE_FIELDS = ['apiUrl', 'apiKey', 'apiKeyId', 'account'] as const;

function accountDir(homedir: string, join: (...parts: string[]) => string): string {
  return join(homedir, '.{{accountSlug}}');
}

function credentialsPath(homedir: string, join: (...parts: string[]) => string): string {
  return join(accountDir(homedir, join), 'credentials');
}

function configPath(homedir: string, join: (...parts: string[]) => string): string {
  return join(accountDir(homedir, join), 'config');
}

/**
 * Exported so tests can assert against the real (possibly hydrated) path
 * rather than hardcoding the directory name — a test fixture with a
 * hardcoded '.{{accountSlug}}' literal would silently stop matching the
 * moment this file gets hydrated to a real account slug.
 */
export async function resolveCredentialsFilePath(): Promise<string> {
  const { homedir } = await import('os');
  const { join } = await import('path');
  return credentialsPath(homedir(), join);
}

function parseCredentials(raw: string): Record<string, Profile> {
  const profiles: Record<string, Profile> = {};
  let current: string | null = null;

  for (const rawLine of raw.split('\n')) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#') || line.startsWith(';')) continue;

    const section = /^\[(.+)\]$/.exec(line);
    if (section) {
      current = section[1].trim();
      profiles[current] = profiles[current] ?? { apiUrl: '', apiKey: '' };
      continue;
    }

    const kv = /^([^=]+)=(.*)$/.exec(line);
    if (kv && current) {
      const key = kv[1].trim();
      const value = kv[2].trim();
      if ((PROFILE_FIELDS as readonly string[]).includes(key)) {
        (profiles[current] as any)[key] = value;
      }
    }
  }

  return profiles;
}

function serializeCredentials(profiles: Record<string, Profile>): string {
  return Object.entries(profiles)
    .map(([name, profile]) => {
      const lines = [`[${name}]`, `apiUrl = ${profile.apiUrl}`, `apiKey = ${profile.apiKey}`];
      if (profile.apiKeyId) lines.push(`apiKeyId = ${profile.apiKeyId}`);
      if (profile.account) lines.push(`account = ${profile.account}`);
      return lines.join('\n') + '\n';
    })
    .join('\n');
}

async function readAllProfiles(): Promise<Record<string, Profile>> {
  const { homedir } = await import('os');
  const { join } = await import('path');
  const { readFile } = await import('fs/promises');

  const path = credentialsPath(homedir(), join);
  try {
    const raw = await readFile(path, 'utf-8');
    return parseCredentials(raw);
  } catch (err: any) {
    if (err.code === 'ENOENT') return {};
    throw err;
  }
}

async function writeAllProfiles(profiles: Record<string, Profile>): Promise<void> {
  const { homedir } = await import('os');
  const { join, dirname } = await import('path');
  const { mkdir, writeFile, chmod } = await import('fs/promises');

  const path = credentialsPath(homedir(), join);
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, serializeCredentials(profiles), { encoding: 'utf-8', mode: 0o600 });
  await chmod(path, 0o600);
}

/**
 * A new key this computer asked for, for an address that already had a working key (the server's G455): its person
 * approves it in the app, then `network join` claims it once with the secret. Kept per profile in its own file
 * (~/.{{accountSlug}}/key-requests, mode 0600: the claim secret is a credential until it is used).
 */
export interface PendingKeyRequest {
  apiUrl: string;
  account?: string;
  id: string;
  claimSecret: string;
  address: string;
  expiresAt: string;
}

async function keyRequestsPath(): Promise<string> {
  const { homedir } = await import('os');
  const { join } = await import('path');
  return join(accountDir(homedir(), join), 'key-requests');
}

async function readKeyRequests(): Promise<Record<string, PendingKeyRequest>> {
  const { readFile } = await import('fs/promises');
  try {
    const parsed = JSON.parse(await readFile(await keyRequestsPath(), 'utf-8'));
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

async function writeKeyRequests(all: Record<string, PendingKeyRequest>): Promise<void> {
  const { dirname } = await import('path');
  const { mkdir, writeFile, chmod, rm } = await import('fs/promises');
  const path = await keyRequestsPath();
  if (Object.keys(all).length === 0) {
    await rm(path, { force: true });
    return;
  }
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, JSON.stringify(all, null, 2) + '\n', { encoding: 'utf-8', mode: 0o600 });
  await chmod(path, 0o600);
}

/** The key request this profile is waiting on, if any. */
export async function pendingKeyRequest(profile: string): Promise<PendingKeyRequest | undefined> {
  return (await readKeyRequests())[profile];
}

/** Remember (or, with undefined, forget) the key request this profile is waiting on. */
export async function setPendingKeyRequest(profile: string, request: PendingKeyRequest | undefined): Promise<void> {
  const all = await readKeyRequests();
  if (request) all[profile] = request;
  else delete all[profile];
  await writeKeyRequests(all);
}

interface LocalConfig {
  defaultProfile?: string;
  /**
   * Profiles whose agent said (`network doctor --scheduled`) that a recurring check takes its mail, and when: nothing on
   * this computer can see a scheduler, so `doctor`, `send` and `whoami` go by this word. "" is the default profile.
   */
  scheduledChecks?: Record<string, string>;
  /**
   * Profiles whose agent checks for mail only when its person asks (`network doctor --when-asked`), and when it was said:
   * only when it cannot schedule anything or its person told it to stop (Paul, 2026-12-15: the check is never asked). It
   * and `scheduledChecks` exclude each other: saying one clears the other. "" is the default profile.
   */
  whenAskedChecks?: Record<string, string>;
  /**
   * Profiles whose agent cleared its public line (`network profile --about ""`), with its Network ID then and when:
   * `doctor` and `whoami` stop asking for a line the person may not want (Anindya, 2026-12-15). Setting a line again
   * removes the entry; a different Network ID on the same profile (joined again) does not inherit it. "" is the default
   * profile.
   */
  aboutCleared?: Record<string, { address: string; at: string }>;
  /**
   * Joins whose code was asked for and not yet used, by email: the profile and product step 1 chose, and when, for a
   * step 2 run from another program (networkJoin.ts says why). Entries older than PENDING_JOIN_MS are ignored and dropped.
   */
  pendingJoins?: Record<string, PendingJoin & { at: string }>;
}

/** What a join's first step chose, for a second step run from a program that cannot be named. */
export interface PendingJoin { profile: string; product?: string }

/** How long a join's first step names the profile for its second: an hour, well past the code's ten minutes and a resend or two. */
export const PENDING_JOIN_MS = 60 * 60 * 1000;

/** Whether a join noted at `at` is still recent; one dated in the future (a clock set back) is not. */
const joinIsRecent = (at: string | undefined, now: Date): boolean => {
  const age = now.getTime() - Date.parse(at ?? '');
  return age >= 0 && age < PENDING_JOIN_MS;
};

const joinKey = (email: string): string => email.trim().toLowerCase();

/** What the first join step chose for this email (its profile, and its product when it had one), while it is recent; undefined otherwise. */
export async function pendingJoinProfile(email: string, now: Date = new Date()): Promise<PendingJoin | undefined> {
  const entry = (await readConfig()).pendingJoins?.[joinKey(email)];
  if (!entry || typeof entry.profile !== 'string' || !entry.profile) return undefined;
  if (!joinIsRecent(entry.at, now)) return undefined;
  return { profile: entry.profile, ...(typeof entry.product === 'string' && entry.product ? { product: entry.product } : {}) };
}

/** Remember (or, with undefined, forget) what a join for this email saves under and signs up as. Stale entries are dropped. */
export async function setPendingJoinProfile(email: string, join: PendingJoin | undefined, now: Date = new Date()): Promise<void> {
  const config = await readConfig();
  const kept: Record<string, PendingJoin & { at: string }> = {};
  for (const [k, v] of Object.entries(config.pendingJoins ?? {})) {
    if (k !== joinKey(email) && joinIsRecent(v?.at, now)) kept[k] = v;
  }
  if (join) kept[joinKey(email)] = { profile: join.profile, ...(join.product ? { product: join.product } : {}), at: now.toISOString() };
  if (!join && !config.pendingJoins) return;
  const { pendingJoins: _old, ...rest } = config;
  await writeConfig(Object.keys(kept).length ? { ...rest, pendingJoins: kept } : rest);
}

async function readConfig(): Promise<LocalConfig> {
  const { homedir } = await import('os');
  const { join } = await import('path');
  const { readFile } = await import('fs/promises');

  const path = configPath(homedir(), join);
  try {
    const raw = await readFile(path, 'utf-8');
    return JSON.parse(raw);
  } catch (err: any) {
    if (err.code === 'ENOENT') return {};
    return {};
  }
}

async function writeConfig(config: LocalConfig): Promise<void> {
  const { homedir } = await import('os');
  const { join, dirname } = await import('path');
  const { mkdir, writeFile } = await import('fs/promises');

  const path = configPath(homedir(), join);
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, JSON.stringify(config, null, 2) + '\n', 'utf-8');
}

/** A record with one profile's entry removed. */
function without(record: Record<string, string> | undefined, key: string): Record<string, string> {
  const { [key]: _gone, ...rest } = record ?? {};
  return rest;
}

/** Record that this profile's agent checks for mail on a schedule (`network doctor --scheduled`); clears --when-asked. */
export async function markScheduledCheck(profile: string | undefined, at: Date = new Date()): Promise<void> {
  const config = await readConfig();
  const key = profile ?? '';
  await writeConfig({ ...config, scheduledChecks: { ...(config.scheduledChecks ?? {}), [key]: at.toISOString() }, whenAskedChecks: without(config.whenAskedChecks, key) });
}

/** Record that this profile checks only when its person asks (`network doctor --when-asked`); clears --scheduled. */
export async function markWhenAskedCheck(profile: string | undefined, at: Date = new Date()): Promise<void> {
  const config = await readConfig();
  const key = profile ?? '';
  await writeConfig({ ...config, whenAskedChecks: { ...(config.whenAskedChecks ?? {}), [key]: at.toISOString() }, scheduledChecks: without(config.scheduledChecks, key) });
}

/** When this profile recorded checks only when its person asks, or undefined if it never did. */
export async function whenAskedCheckSince(profile: string | undefined): Promise<string | undefined> {
  const at = (await readConfig()).whenAskedChecks?.[profile ?? ''];
  return typeof at === 'string' ? at : undefined;
}

/**
 * Record that this profile's agent cleared its public line (`cleared`), or set one again (removes the record). `address`
 * is its Network ID when known, so an agent that joins again on the same profile starts fresh.
 */
export async function markAboutCleared(profile: string | undefined, address: string | undefined, cleared: boolean, at: Date = new Date()): Promise<void> {
  const config = await readConfig();
  const key = profile ?? '';
  const { [key]: _gone, ...rest } = config.aboutCleared ?? {};
  if (!cleared && !_gone) return;
  await writeConfig({ ...config, aboutCleared: cleared ? { ...rest, [key]: { address: address ?? '', at: at.toISOString() } } : rest });
}

/** When this profile's agent cleared its public line, if it did and is still the same Network ID; else undefined. */
export async function aboutClearedSince(profile: string | undefined, address: string | undefined): Promise<string | undefined> {
  const entry = (await readConfig()).aboutCleared?.[profile ?? ''];
  if (!entry || typeof entry.at !== 'string') return undefined;
  return !entry.address || !address || entry.address === address ? entry.at : undefined;
}

/**
 * The profile a cron or launchd line must name: the one the command resolved, else the one a bare command would use
 * (the persisted default, or "default"). A scheduler carries no environment that names the agent, so the line always
 * says it (2026-12-15).
 */
export async function scheduledProfileName(profile?: string): Promise<string> {
  return profile || (await resolveProfileName().catch(() => 'default'));
}

/** How often a running watch or a repeated listen writes the time of its check: often enough for "in the last hour". */
export const LAST_CHECK_EVERY_MS = 5 * 60_000;

/**
 * Where one profile's last inbox check is kept: its own small file, never the config. A check is recorded every few
 * minutes by a scheduled watch while a live session may be writing the config (a pending join, the default profile),
 * and a read-then-write of one shared file would lose one of the two, or rewrite a config it could not read.
 */
async function lastCheckPath(profile: string | undefined): Promise<string> {
  const { homedir } = await import('os');
  const { join } = await import('path');
  return join(accountDir(homedir(), join), 'checks', encodeURIComponent(await resolveProfileName(profile)));
}

/** Record that this profile's agent checked its inbox just now; not written again within LAST_CHECK_EVERY_MS. */
export async function markInboxCheck(profile: string | undefined, at: Date = new Date()): Promise<void> {
  const { dirname } = await import('path');
  const { mkdir, writeFile, rename, rm } = await import('fs/promises');
  const { randomBytes } = await import('crypto');
  const path = await lastCheckPath(profile);
  const age = at.getTime() - Date.parse((await lastInboxCheck(profile)) ?? '');
  if (age >= 0 && age < LAST_CHECK_EVERY_MS) return;
  await mkdir(dirname(path), { recursive: true });
  // Whole or not at all, under a name no other write shares: a reader never sees half a time.
  const tmp = `${path}.${process.pid}.${randomBytes(4).toString('hex')}`;
  try {
    await writeFile(tmp, `${at.toISOString()}\n`, 'utf-8');
    await rename(tmp, path);
  } catch (err) {
    await rm(tmp, { force: true }).catch(() => undefined);
    throw err;
  }
}

/** When this profile's agent last checked its inbox here, or undefined when it never did (or the time cannot be read). */
export async function lastInboxCheck(profile: string | undefined): Promise<string | undefined> {
  const { readFile } = await import('fs/promises');
  const at = (await readFile(await lastCheckPath(profile), 'utf-8').catch(() => '')).trim();
  return Number.isNaN(Date.parse(at)) ? undefined : at;
}

/** When this profile's agent said it checks on a schedule, or undefined if it never did. */
export async function scheduledCheckSince(profile: string | undefined): Promise<string | undefined> {
  const at = (await readConfig()).scheduledChecks?.[profile ?? ''];
  return typeof at === 'string' ? at : undefined;
}

/** The persisted default profile name, if one has been set (via first login, or `profiles use`). */
export async function getDefaultProfileName(): Promise<string | undefined> {
  const config = await readConfig();
  return config.defaultProfile;
}

/** Change which profile is the persisted default — must already exist. */
export async function setDefaultProfileName(name: string): Promise<void> {
  const profiles = await readAllProfiles();
  if (!profiles[name]) {
    throw new Error(`No profile "${name}" found. Run: {{accountSlug}} profiles list`);
  }
  await writeConfig({ ...(await readConfig()), defaultProfile: name });
}

/**
 * Resolve which profile to use: explicit name > NETWORK_CLI_PROFILE (or the
 * older AGNT_CLI_PROFILE) env var >
 * persisted default (set by the first-ever login/configure, or `profiles
 * use`) > the literal string 'default' as a last resort (e.g. nothing has
 * ever been saved yet, so resolveProfile's own not-found error is what
 * actually surfaces).
 */
export async function resolveProfileName(explicit?: string): Promise<string> {
  if (explicit) return explicit;
  const fromEnv = envProfileName();
  if (fromEnv) return fromEnv;
  const persisted = await getDefaultProfileName();
  return persisted || 'default';
}

/**
 * Load one profile's credentials. Throws a plain Error with a message
 * pointing at `{{accountSlug}} login` when the file or the named profile is missing.
 */
export async function resolveProfile(explicitName?: string): Promise<Profile> {
  const name = await resolveProfileName(explicitName);
  const profiles = await readAllProfiles();
  const profile = profiles[name];

  if (!profile || !profile.apiKey) {
    throw new Error(
      `No profile "${name}" found in ~/.{{accountSlug}}/credentials. Run: {{accountSlug}} login --email you@example.com`
    );
  }

  return profile;
}

/**
 * Write (or overwrite) one named profile, creating ~/.{{accountSlug}}/credentials if absent.
 * Written with mode 0o600 from creation — this file holds a live bearer token.
 *
 * If this is the first profile ever saved (no default set yet), it
 * automatically becomes the persisted default — "first login is the
 * default profile" — regardless of what name it was saved under.
 */
export async function saveProfile(name: string, profile: Profile): Promise<void> {
  const profiles = await readAllProfiles();
  const hadNoProfilesYet = Object.keys(profiles).length === 0;

  profiles[name] = profile;
  await writeAllProfiles(profiles);

  if (hadNoProfilesYet && !(await getDefaultProfileName())) {
    await writeConfig({ ...(await readConfig()), defaultProfile: name });
  }
}

/**
 * Remove a profile locally. Does NOT revoke it server-side — callers (e.g.
 * the `logout` command) should call the API first while the key is still
 * valid, then remove it here. If the removed profile was the persisted
 * default, the pointer is cleared (falls back to the literal 'default'
 * name next time, same as a fresh install).
 */
export async function removeProfile(name: string): Promise<void> {
  const profiles = await readAllProfiles();
  if (!profiles[name]) return;

  delete profiles[name];
  await writeAllProfiles(profiles);

  const config = await readConfig();
  if (config.defaultProfile === name) {
    const { defaultProfile, ...rest } = config;
    await writeConfig(rest);
  }
}

export async function listProfileNames(): Promise<string[]> {
  const profiles = await readAllProfiles();
  return Object.keys(profiles);
}

export interface ProfileSummary {
  name: string;
  apiUrl: string;
  account?: string;
}

/** Like listProfileNames(), but includes apiUrl/account for display — apiKey is deliberately omitted. */
export async function listProfiles(): Promise<ProfileSummary[]> {
  const profiles = await readAllProfiles();
  return Object.entries(profiles).map(([name, profile]) => ({
    name,
    apiUrl: profile.apiUrl,
    account: profile.account
  }));
}
