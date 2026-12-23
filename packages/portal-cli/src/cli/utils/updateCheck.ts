/**
 * Tells whoever runs this CLI when a newer copy exists, the way an app tells you it can be updated.
 *
 * The rules, all of them load-bearing:
 *  - The source of truth is the npm registry's `latest` for this package. Only the NUMBERS in its `version` are used: they are
 *    compared, and the notice is built from our own text (with the CLI's own INSTALL_COMMAND) and the two version
 *    numbers re-assembled from integers. No other string from the registry reaches the output, because the only install command an agent may
 *    trust is the one this CLI prints (no URL, release note or "install this" text can ride in on a registry answer).
 *  - It never blocks, slows or breaks a command. The check runs at most once every 24 hours; its answer is a small state file
 *    next to the credentials; the request never delays the command: it runs beside it and gives up after FETCH_TIMEOUT_MS. A
 *    command that ends before the answer arrives lets the process wait for it, once its own work and output are done and for at
 *    most that timeout (the process exits at once when a command calls process.exit). The notice appears on the next run.
 *    Every failure is silent. The one command that waits for the answer first is an explicit `--version`: asking which
 *    version this is also asks whether it is current.
 *  - The notice is on STDERR only, about once a day while the copy is out of date (on `--version`, whenever a newer copy is known). stdout, which
 *    agents parse as JSON, and every exit status are untouched.
 *  - Off with NETWORK_NO_UPDATE_CHECK=1 (or the common NO_UPDATE_NOTIFIER). Not switched off by CI: a clean CI machine has no state
 *    file, so it prints nothing and costs one background request at most, while agent harnesses often set CI.
 */

import { accessSync, constants, mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync, writeSync } from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { apiUrlProblem, isHydrated } from '../../defaults.js';
import { UPDATE_NOTICE_NOTE } from '../commands/agentGuide.js';

/** The variable that turns the check and the notice off. */
export const UPDATE_CHECK_OFF_ENV = 'NETWORK_NO_UPDATE_CHECK';
/** The variable that points the check at another registry document (a mirror, or a test); https, or http on this computer. */
export const UPDATE_CHECK_URL_ENV = 'NETWORK_UPDATE_CHECK_URL';

const PACKAGE_NAME = '@agnt-sdk/{{accountSlug}}';
const COMMAND_NAME = '{{accountSlug}}';
const ACCOUNT_DIR = '.{{accountSlug}}';
const STATE_FILE = 'update-check.json';
/** When the notice was last shown (ms): its own file, claimed under a lock, so commands running at once show it once. */
const NOTICE_FILE = 'update-notice';
const LOCK_STALE_MS = 10_000;

export const CHECK_EVERY_MS = 24 * 60 * 60 * 1000;
export const FETCH_TIMEOUT_MS = 1000;
const MAX_BODY_BYTES = 256 * 1024;

export type Version = readonly [number, number, number];

/** A plain release number (major.minor.patch, each at most six digits); anything else (a tag, a range, text) is not a version. */
export function parseVersion(value: unknown): Version | undefined {
  const m = typeof value === 'string' ? /^(\d{1,6})\.(\d{1,6})\.(\d{1,6})$/.exec(value) : null;
  return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : undefined;
}

/** The running copy's number: a pre-release suffix (0.3.0-beta.1) counts as its release. */
function parseCurrent(value: string): Version | undefined {
  return parseVersion(/^(\d+\.\d+\.\d+)/.exec(value)?.[1]);
}

export function isNewer(latest: Version, current: Version): boolean {
  for (let i = 0; i < 3; i++) if (latest[i] !== current[i]) return latest[i] > current[i];
  return false;
}

const show = (v: Version): string => v.join('.');

/** The two-line notice: our words and our command, with the numbers re-assembled from integers. */
export function noticeText(command: string, current: Version, latest: Version): string {
  return `${command}: update available (installed ${show(current)}, latest ${show(latest)}).\n${UPDATE_NOTICE_NOTE}\n`;
}

interface State {
  /** When the registry was last asked, success or not (ms). */
  checkedAt?: number;
  /** The latest release it named (a validated release number). */
  latest?: string;
}

export interface UpdateCheckDeps {
  env: NodeJS.ProcessEnv;
  now: () => number;
  statePath: string;
  registryUrl: string;
  command: string;
  /** Resolves the parsed JSON body of a GET, or rejects (timeout, status, size, bad JSON). */
  getJson: (url: string, timeoutMs: number) => Promise<unknown>;
  /** Writes to stderr. */
  warn: (text: string) => void;
  /** Whether a command that ends before the answer arrives waits for it (at most FETCH_TIMEOUT_MS) before the process exits. */
  linger?: boolean;
}

function readState(path: string): State {
  try {
    const raw = JSON.parse(readFileSync(path, 'utf8'));
    const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : undefined);
    return {
      checkedAt: num(raw?.checkedAt),
      latest: parseVersion(raw?.latest) ? raw.latest : undefined,
    };
  } catch {
    return {};
  }
}

/** Writes a file whole or not at all; false when it could not (an unwritable directory just means the check runs again next time). */
function writeAtomically(path: string, text: string): boolean {
  try {
    mkdirSync(dirname(path), { recursive: true });
    const tmp = `${path}.${process.pid}`;
    writeFileSync(tmp, text, 'utf8');
    renameSync(tmp, path);
    return true;
  } catch {
    return false;
  }
}

/** Whether the state directory can be written (made if need be): when it cannot, no answer could be kept, so nothing is asked. */
function canKeepState(path: string): boolean {
  try {
    mkdirSync(dirname(path), { recursive: true });
    accessSync(dirname(path), constants.W_OK);
    return true;
  } catch {
    return false;
  }
}

const writeState = (path: string, state: State): boolean => writeAtomically(path, JSON.stringify(state) + '\n');

/**
 * True for the one command that may show the notice now: nothing was shown in the last 24 hours, and this command took the
 * claim (a lock directory, which only one of several commands starting at once can create) and recorded it before anything is
 * printed. When the claim cannot be made (a directory that cannot be written, or another command holding it), nobody prints.
 */
function claimNotice(deps: UpdateCheckDeps, now: number): boolean {
  const stamp = join(dirname(deps.statePath), NOTICE_FILE);
  const lock = `${stamp}.lock`;
  try {
    mkdirSync(dirname(stamp), { recursive: true });
    mkdirSync(lock);
  } catch (err) {
    if ((err as NodeJS.ErrnoException)?.code === 'EEXIST') {
      try {
        const age = Date.now() - statSync(lock).mtimeMs;
        // left by a killed command, or stamped by a clock that has since been set back
        if (age > LOCK_STALE_MS || age < -LOCK_STALE_MS) rmSync(lock, { recursive: true, force: true });
      } catch {
        /* gone already */
      }
    }
    return false;
  }
  try {
    let last = NaN;
    try {
      last = Number(readFileSync(stamp, 'utf8').trim());
    } catch {
      /* never shown */
    }
    // A command that started a moment later may have claimed first, so its stamp can be slightly ahead of `now`; only a
    // stamp further ahead than that is from a clock since set back.
    if (Number.isFinite(last) && last - now <= LOCK_STALE_MS && now - last < CHECK_EVERY_MS) return false;
    return writeAtomically(stamp, `${now}\n`);
  } finally {
    try {
      rmSync(lock, { recursive: true, force: true });
    } catch {
      /* the next command clears a stale one */
    }
  }
}

/** GET a small JSON document. The request never keeps the process alive. */
function getJson(url: string, timeoutMs: number): Promise<unknown> {
  return new Promise((resolve, reject) => {
    let target: URL;
    try {
      target = new URL(url);
    } catch (err) {
      reject(err);
      return;
    }
    const transport = target.protocol === 'https:' ? https : http;
    const req = transport.get(target, { agent: false, headers: { accept: 'application/json' } }, (res) => {
      if (res.statusCode !== 200) {
        res.resume();
        reject(new Error(`status ${res.statusCode}`));
        return;
      }
      const chunks: Buffer[] = [];
      let size = 0;
      res.on('data', (chunk: Buffer) => {
        size += chunk.length;
        if (size > MAX_BODY_BYTES) {
          req.destroy(new Error('too large'));
          return;
        }
        chunks.push(chunk);
      });
      res.on('end', () => {
        try {
          resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')));
        } catch (err) {
          reject(err);
        }
      });
      res.on('error', reject);
    });
    req.on('socket', (socket) => socket.unref());
    req.on('error', reject);
    const timer = setTimeout(() => req.destroy(new Error('timeout')), timeoutMs);
    timer.unref();
    req.on('close', () => clearTimeout(timer));
  });
}

/** The real dependencies, or undefined for a build that was never hydrated with an account (a local dev build). */
export function defaultUpdateCheckDeps(env: NodeJS.ProcessEnv = process.env): UpdateCheckDeps | undefined {
  if (!isHydrated(COMMAND_NAME)) return undefined;
  const override = env[UPDATE_CHECK_URL_ENV]?.trim();
  const registryUrl = override && !apiUrlProblem(override) ? override : `https://registry.npmjs.org/${PACKAGE_NAME}/latest`;
  return {
    env,
    now: () => Date.now(),
    statePath: join(homedir(), ACCOUNT_DIR, STATE_FILE),
    registryUrl,
    command: COMMAND_NAME,
    getJson,
    linger: true,
    // fs.writeSync, not process.stderr.write: a closed pipe fails here, inside the try, instead of as an 'error' event no one catches.
    warn: (text) => {
      try {
        writeSync(2, text);
      } catch {
        /* a closed or full stderr must not break the command */
      }
    },
  };
}

/** Keeps the process alive while `pending` settles (the request itself does not), for at most the request's own timeout. */
async function holdOpenFor(pending: Promise<void>): Promise<void> {
  const timer = setTimeout(() => {}, FETCH_TIMEOUT_MS + 100);
  try {
    await pending;
  } finally {
    clearTimeout(timer);
  }
}

const truthy = (v: string | undefined): boolean => !!v && !['0', 'false', 'no', 'off'].includes(v.trim().toLowerCase());

export function updateCheckDisabled(env: NodeJS.ProcessEnv): boolean {
  return truthy(env[UPDATE_CHECK_OFF_ENV]) || truthy(env.NO_UPDATE_NOTIFIER);
}

/** Asks the registry and keeps the answer; never rejects. A failed ask is kept too, so an offline machine asks once a day, not on every command. */
async function refresh(deps: UpdateCheckDeps): Promise<void> {
  let latest: string | undefined;
  try {
    const body = (await deps.getJson(deps.registryUrl, FETCH_TIMEOUT_MS)) as { version?: unknown } | null;
    latest = parseVersion(body?.version) ? (body!.version as string) : undefined;
  } catch {
    /* offline, slow, refused, not JSON: nothing to say */
  }
  const state = readState(deps.statePath); // read again: another command may have written meanwhile
  writeState(deps.statePath, { ...state, checkedAt: deps.now(), latest: latest ?? state.latest });
}

/**
 * Called once, first thing. Shows the notice from what an earlier run learned, and starts the daily refresh in the background.
 * `args` are the command line arguments after the program name. Never rejects, never throws, never writes stdout.
 */
export async function startUpdateCheck(args: readonly string[], currentVersion: string, deps = defaultUpdateCheckDeps()): Promise<void> {
  try {
    if (!deps || updateCheckDisabled(deps.env)) return;
    const current = parseCurrent(currentVersion);
    if (!current) return;
    const asked = args[0] === '--version' || args[0] === '-V'; // the root flag only: `tasks create --title -V` is not a request for the version
    const now = deps.now();
    const first = readState(deps.statePath);
    const due = (first.checkedAt === undefined || now - first.checkedAt >= CHECK_EVERY_MS || first.checkedAt > now) && canKeepState(deps.statePath);
    const refreshing = due ? refresh(deps) : undefined;
    if (refreshing && asked) await holdOpenFor(refreshing); // only `--version` waits for it: it is how you ask what you have
    // A command that ends first (most of them are quick) gives the answer a moment once its own work is done, never before.
    else if (refreshing && deps.linger) process.once('beforeExit', () => void holdOpenFor(refreshing));
    const latest = parseVersion((asked ? readState(deps.statePath) : first).latest);
    if (latest && isNewer(latest, current) && (asked || claimNotice(deps, now))) deps.warn(noticeText(deps.command, current, latest));
  } catch {
    /* never let the check touch the command */
  }
}

/**
 * The server says a newer version is out (an answer's `update`: agnt-backend cliUpdateNotice). Only its two version numbers
 * are read, as for the registry, and the notice is our own text with our own command. It shares the daily claim with the
 * registry check, so the two never both print on one day, and it keeps the latest it learned, so the next run's check knows.
 * Never throws, never writes stdout.
 */
export function noteServerUpdate(update: unknown, currentVersion: string, deps = defaultUpdateCheckDeps()): void {
  try {
    if (!deps || updateCheckDisabled(deps.env) || !update || typeof update !== 'object') return;
    const current = parseCurrent(currentVersion);
    const latest = parseVersion((update as { latest?: unknown }).latest);
    if (!current || !latest || !isNewer(latest, current)) return;
    const now = deps.now();
    if (canKeepState(deps.statePath)) {
      const state = readState(deps.statePath);
      const known = parseVersion(state.latest);
      if (!known || isNewer(latest, known)) writeState(deps.statePath, { ...state, latest: show(latest) });
    }
    if (claimNotice(deps, now)) deps.warn(noticeText(deps.command, current, latest));
  } catch {
    /* never let the notice touch the command */
  }
}
