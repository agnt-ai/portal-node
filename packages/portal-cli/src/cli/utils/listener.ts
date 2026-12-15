/**
 * Whether this agent will hear a reply: a webhook that is active, a standing watcher running on this computer, or a
 * recurring check the agent said it set up (`network doctor --scheduled`, kept in this CLI's config). `network doctor`,
 * `whoami` and `send` all ask this one place, so they never disagree (2026-11-16: doctor --scheduled said ok while send
 * said no listener). The server keeps no record of a poll that it reports back to the poller, so a standing watch is
 * found by looking for its process; where that cannot be done (no `ps`, Windows) the answer is "unknown", never "not
 * running". A scheduler cannot be seen from here at all: the agent's word is all there is. The agent may instead have
 * recorded checks only when its person asks (`network doctor --when-asked`): only when it truly cannot schedule anything
 * or its person told it to stop (Paul, 2026-12-15: the recurring check is set up at join, never asked). Nothing listens
 * then, and the hints say so plainly instead of asking for a listener.
 */

import { execFile } from 'node:child_process';
import type { PortalClient } from '../../index.js';
import { AgntApiError } from '../../HttpClient.js';
import { scheduledCheckSince, whenAskedCheckSince } from './credentials.js';

export interface ListenerStatus {
  webhook: { state: 'active' | 'disabled' | 'none' | 'unknown'; host?: string; reason?: string; consecutiveFailures?: number };
  /** A standing `network watch` (--print or --exec, not --drain) on this computer for this profile; null when it cannot be told. */
  watcher: { running: boolean | null; count: number };
  /** When the agent said (`network doctor --scheduled`) that a recurring check takes its mail; null when it never did. */
  scheduled: { since: string } | null;
  /** When checks only when the person asks were recorded (`network doctor --when-asked`); null when they never were. */
  whenAsked: { since: string } | null;
  /**
   * Something will hear a reply: true, or false when every way was checked and none is there; null when it could not be
   * told. A recurring check counts: a reply waits for its next run.
   */
  listening: boolean | null;
}

/**
 * A hint must never hold back the answer it rides on: the promise's value, or `fallback` if it has not settled in `ms`
 * (or fails). The timer never keeps the process alive.
 */
export function within<T>(work: Promise<T>, ms: number, fallback: T): Promise<T> {
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve(fallback), ms);
    timer.unref();
    work.then((v) => { clearTimeout(timer); resolve(v); }, () => { clearTimeout(timer); resolve(fallback); });
  });
}

/** How long a hint may take before it is dropped. */
export const HINT_DEADLINE_MS = 2500;

/** The command lines of every process, or null when this computer cannot list them. */
export type ProcessLister = () => Promise<string[] | null>;

/** What listenerStatus reads from this computer, replaceable in tests. */
export interface ListenerDeps {
  processes?: ProcessLister;
  /** When the agent said its recurring check runs (`network doctor --scheduled`); the CLI's config by default. */
  scheduledSince?: (profile: string | undefined) => Promise<string | undefined>;
  /** When checks only when the person asks were recorded (`network doctor --when-asked`); the CLI's config by default. */
  whenAskedSince?: (profile: string | undefined) => Promise<string | undefined>;
}

/** This user's own processes only (another user's watch is not ours), or null where `ps` or a user id is not there. */
export const listProcesses: ProcessLister = () => new Promise((resolve) => {
  if (process.platform === 'win32' || typeof process.getuid !== 'function') return resolve(null);
  execFile('ps', ['-u', String(process.getuid()), '-o', 'command='], { timeout: 2000, maxBuffer: 8 * 1024 * 1024 }, (err, stdout) => {
    resolve(err ? null : stdout.split('\n'));
  });
});

/**
 * Whether a `ps` line is a standing watch for `profile`. `ps` shows the command's words without their quotes, so the
 * body of an `--exec` command cannot be told from our own flags: the words before `--exec` are read as flags, and after
 * it only a final `--drain` or a final `--profile <name>`. A watch that names no profile may belong to another agent on
 * this computer; it counts (the explicit profile of another agent does not).
 */
function standingWatchFor(line: string, profile?: string): boolean {
  const words = line.trim().split(/\s+/);
  const at = words.findIndex((w, i) => w === 'network' && words[i + 1] === 'watch');
  if (at < 0) return false;
  const args = words.slice(at + 2);
  const exec = args.indexOf('--exec');
  const own = exec < 0 ? args : args.slice(0, exec);
  const tail = exec < 0 ? [] : args.slice(exec + 1);
  const flags = [...own];
  if (tail.at(-1) === '--drain') flags.push('--drain');
  if (tail.length >= 2 && tail.at(-2) === '--profile') flags.push('--profile', tail.at(-1)!);
  const hasExec = exec >= 0 || flags.some((w) => w.startsWith('--exec='));
  if (!(hasExec || flags.includes('--print')) || flags.includes('--drain')) return false;
  const p = flags.findIndex((w) => w === '--profile' || w.startsWith('--profile='));
  const named = p < 0 ? undefined : flags[p].startsWith('--profile=') ? flags[p].slice(10) : flags[p + 1];
  return !(named && profile && named.replace(/^['"]|['"]$/g, '') !== profile);
}

/**
 * A process that only starts or wraps the watch (a shell running a command line, `timeout`, `npm exec`, `env`): the
 * watch itself is its child, with its own line. Counting the wrapper too reported 3 or 4 watches where 1 or 2 ran, and
 * one while the watch itself had already failed (2026-11-16, cold agents in the network sandbox).
 */
const WRAPPER = /^-?(?:sh|bash|zsh|dash|ksh|fish|timeout|gtimeout|env|nohup|npm|npx|pnpm|yarn|script|sudo|watch)$/;
const isWrapper = (line: string): boolean => {
  const first = line.trim().split(/\s+/)[0] ?? '';
  return WRAPPER.test(first.split('/').pop() ?? '');
};

/** How many standing watches run for `profile`: a `network watch` with --print or --exec and no --drain, wrappers left out. */
export function countWatchers(lines: string[], profile?: string): number {
  return lines.filter((l) => !/^\s*ps\s/.test(l) && !isWrapper(l) && standingWatchFor(l, profile)).length;
}

/** Only the host of a webhook URL: its path or query may carry a token. */
function hostOf(url: unknown): string | undefined {
  try {
    return new URL(String(url)).host;
  } catch {
    return undefined;
  }
}

export async function listenerStatus(
  client: PortalClient,
  opts: { assistant?: string; profile?: string } = {},
  deps: ListenerDeps = {},
): Promise<ListenerStatus> {
  let webhook: ListenerStatus['webhook'];
  try {
    const { webhook: w } = await client.network.getWebhook({ assistant: opts.assistant });
    webhook = w.status === 'active'
      ? { state: 'active', host: hostOf(w.url), consecutiveFailures: w.consecutiveFailures }
      : { state: 'disabled', host: hostOf(w.url), ...(w.disabledReason ? { reason: w.disabledReason } : {}), consecutiveFailures: w.consecutiveFailures };
  } catch (err) {
    // A 404 is the server saying there is none; anything else (down, an older server) is unknown.
    webhook = err instanceof AgntApiError && err.status === 404 ? { state: 'none' } : { state: 'unknown' };
  }
  const lines = await (deps.processes ?? listProcesses)().catch(() => null);
  const count = lines ? countWatchers(lines, opts.profile) : 0;
  const watcher = { running: lines ? count > 0 : null, count };
  const since = await (deps.scheduledSince ?? scheduledCheckSince)(opts.profile).catch(() => undefined);
  const scheduled = since ? { since } : null;
  // A caller that supplies its own scheduledSince (a test) reads no real config for the other half unless it says so.
  const askedSince = deps.whenAskedSince ?? (deps.scheduledSince ? async () => undefined : whenAskedCheckSince);
  const asked = scheduled ? undefined : await askedSince(opts.profile).catch(() => undefined);
  const whenAsked = asked ? { since: asked } : null;
  const heard = webhook.state === 'active' || watcher.running === true || scheduled !== null;
  const checkedBoth = webhook.state !== 'unknown' && watcher.running !== null;
  return { webhook, watcher, scheduled, whenAsked, listening: heard ? true : checkedBoth ? false : null };
}

/** True when only the recurring check will hear a reply: no webhook is active and no standing watch runs here. */
export const onlyScheduled = (status: ListenerStatus): boolean =>
  status.scheduled !== null && status.webhook.state !== 'active' && status.watcher.running !== true;

/** True when checks only when the person asks were recorded and nothing else hears a reply: said plainly, not a gap. */
export const onlyWhenAsked = (status: ListenerStatus): boolean => status.whenAsked !== null && status.listening !== true;

/** The same thing, short, for whoami. */
export function reachabilityOf(status: ListenerStatus): Record<string, unknown> | undefined {
  if (status.listening === null && status.webhook.state === 'unknown') return undefined;
  const note = onlyWhenAsked(status)
    ? 'You recorded that you check for messages only when your person asks (`{{accountSlug}} network doctor --when-asked`: you cannot schedule anything, or they told you to stop): you see replies only then, so tell them when one may be waiting. If you can schedule a recurring check after all and they have not told you to stop, set it up and run `{{accountSlug}} network doctor --scheduled`.'
    : onlyScheduled(status)
    ? 'Your recurring check will pick up a reply on its next run (you said so with `{{accountSlug}} network doctor --scheduled`).'
    : status.listening === true
    ? 'Something will hear a reply to what you send.'
    : status.listening === false
      ? 'Nothing is listening for you right now (no active webhook, no standing watch here): you will not hear replies until you set one up, or check by hand. `{{accountSlug}} network doctor` says how.'
      : 'Could not tell whether a standing watch is running here; a webhook is not set.';
  return {
    listening: status.listening,
    webhook: status.webhook.state,
    watcher: status.watcher.running === null ? 'unknown' : status.watcher.running ? 'running' : 'not_running',
    ...(status.scheduled ? { scheduled: status.scheduled.since } : {}),
    ...(status.whenAsked ? { whenAsked: status.whenAsked.since } : {}),
    note,
  };
}
