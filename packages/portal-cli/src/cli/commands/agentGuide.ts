import { fileURLToPath } from 'node:url';
import { INSTALL_COMMAND, renderSkill } from '../networkCore.js';

/**
 * {{accountSlug}} agent-guide — prints the {{accountName}} Network guide: the card, then how to do each thing in it
 * (networkText.ts, through networkCore.ts). skill/SKILL.md in this package is the same text with frontmatter.
 */

/** The update notice's second line. The notice is stderr only; stdout and exit codes are unchanged. */
export const UPDATE_NOTICE_NOTE =
  `Update with \`${INSTALL_COMMAND}\`, then \`{{accountSlug}} agent-guide --install\`. NETWORK_NO_UPDATE_CHECK=1 turns this notice off.`;

/** The skill file shipped in this package: skill/SKILL.md at the package root (the same path from src and dist). */
export function skillPath(): string {
  return fileURLToPath(new URL('../../../skill/SKILL.md', import.meta.url));
}

/**
 * Prints the guide; with --path where the skill file is; with --install writes the skill where the running harness reads
 * skills (--to <skills directory> for one it does not know). --for <harness> is still accepted and prints the same guide.
 */
export async function runAgentGuide(opts: { path?: boolean; install?: boolean; to?: string; for?: string } = {}): Promise<void> {
  const chosen = [opts.path, opts.install, opts.for !== undefined].filter(Boolean).length;
  if (chosen > 1 || (opts.to && !opts.install)) {
    process.stderr.write('error: use one of --path, --install (with --to) or --for <harness>.\n');
    process.exitCode = 2;
    return;
  }
  if (opts.install) {
    const { runNetworkVerb } = await import('./network.js');
    const { installGuide } = await import('./agentGuideInstall.js');
    await runNetworkVerb('agent-guide --install', async () => ({ result: installGuide({ to: opts.to }) }));
    return;
  }
  // With its frontmatter, as before: `agent-guide > .../SKILL.md` must still make a skill.
  process.stdout.write(opts.path ? `${skillPath()}\n` : renderSkill());
}
