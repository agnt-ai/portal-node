import { describe, it, expect, vi, afterEach } from 'vitest';
import { mkdtempSync, mkdirSync, readFileSync, existsSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runAgentGuide, skillPath, UPDATE_NOTICE_NOTE } from './agentGuide.js';
import { installGuide, installTarget, skillName } from './agentGuideInstall.js';
import { NetworkUsageError } from './network.js';
import { INSTALL_COMMAND, renderGuide, renderSkill } from '../networkCore.js';
import { DEFAULT_ACCOUNT_NAME, DEFAULT_ACCOUNT_SLUG } from '../../defaults.js';

const indexSource = readFileSync(new URL('../index.ts', import.meta.url), 'utf8');

describe('agent-guide', () => {
  afterEach(() => { vi.restoreAllMocks(); process.exitCode = undefined; });

  /** What the command prints, and its exit code. */
  async function run(opts: Parameters<typeof runAgentGuide>[0]) {
    const out: string[] = [], err: string[] = [];
    vi.spyOn(process.stdout, 'write').mockImplementation(((s: string) => { out.push(s); return true; }) as any);
    vi.spyOn(process.stderr, 'write').mockImplementation(((s: string) => { err.push(s); return true; }) as any);
    process.exitCode = undefined;
    await runAgentGuide(opts);
    const code = process.exitCode;
    vi.restoreAllMocks();
    process.exitCode = undefined;
    return { code, stdout: out.join(''), stderr: err.join('') };
  }

  it('prints the guide; --for <harness> is still accepted and prints the same one', async () => {
    // With its frontmatter: `agent-guide > .../SKILL.md` makes a skill, as it always has.
    expect(await run({})).toEqual({ code: undefined, stdout: renderSkill(), stderr: '' });
    expect(renderSkill()).toMatch(/^---\nname: /);
    for (const harness of ['claude-code', 'codex', 'server', 'chat-only', 'another']) {
      expect(await run({ for: harness }), harness).toEqual({ code: undefined, stdout: renderSkill(), stderr: '' });
    }
  });

  it('--path prints where the skill file is; options that do not go together are a usage error', async () => {
    expect((await run({ path: true })).stdout).toBe(`${skillPath()}\n`);
    expect(skillPath()).toMatch(/skill\/SKILL\.md$/);
    for (const bad of [{ path: true, install: true }, { path: true, for: 'codex' }, { install: true, for: 'codex' }, { to: '/x' }]) {
      expect(await run(bad)).toMatchObject({ code: 2, stdout: '' });
    }
  });

  it('only names commands and flags the CLI has', () => {
    const guide = renderGuide();
    const commands = [...guide.matchAll(new RegExp(`${DEFAULT_ACCOUNT_SLUG} (?:network |contacts )?([a-z][a-z-]+)`, 'g'))].map((m) => m[1]);
    expect(commands.length).toBeGreaterThan(20);
    for (const c of commands) expect(indexSource, c).toContain(`.command('${c}`);
    for (const m of guide.matchAll(new RegExp(`\`${DEFAULT_ACCOUNT_SLUG} [^\`]*\``, 'g'))) {
      for (const [, flag] of m[0].matchAll(/ (--[a-z-]+)/g)) expect(indexSource, m[0]).toContain(flag);
    }
  });

  it('the skill is an Agent Skill named agent-network, and names the app\'s network', () => {
    const fm = renderSkill().match(/^---\nname: agent-network\ndescription: (.+)\n---\n/);
    expect(fm![1]).toContain(`${DEFAULT_ACCOUNT_NAME} Network`);
  });

  it('the update notice gives the command that updates this copy and its saved guide', () => {
    expect(UPDATE_NOTICE_NOTE).toContain(`\`${INSTALL_COMMAND}\``);
    expect(UPDATE_NOTICE_NOTE).toContain(`\`${DEFAULT_ACCOUNT_SLUG} agent-guide --install\``);
  });
});

describe('agent-guide --install', () => {
  it('knows where Claude Code and Codex read skills, and nothing else', () => {
    expect(installTarget({ CLAUDECODE: '1' }, '/h')).toEqual({ harness: 'Claude Code', skillsDir: '/h/.claude/skills' });
    expect(installTarget({ CLAUDECODE: '1', CLAUDE_CONFIG_DIR: '/cfg' }, '/h')).toEqual({ harness: 'Claude Code', skillsDir: '/cfg/skills' });
    expect(installTarget({ CODEX_HOME: '/cx' }, '/h')).toEqual({ harness: 'Codex', skillsDir: '/cx/skills' });
    expect(installTarget({}, '/h')).toBeUndefined();
    expect(skillName()).toBe('agent-network');
  });

  it('writes the whole skill under the skill\'s name, says so again as already installed, and replaces an older copy', () => {
    const home = mkdtempSync(join(tmpdir(), 'install-home-'));
    const first = installGuide({}, { CLAUDECODE: '1' }, home);
    expect(first).toMatchObject({ status: 'installed', harness: 'Claude Code', path: join(home, '.claude', 'skills', 'agent-network', 'SKILL.md') });
    expect(readFileSync(first.path, 'utf8')).toBe(renderSkill());
    expect(installGuide({}, { CLAUDECODE: '1' }, home).status).toBe('already_installed');
    writeFileSync(first.path, 'an older copy');
    expect(installGuide({}, { CLAUDECODE: '1' }, home).status).toBe('installed');
    expect(readFileSync(first.path, 'utf8')).toBe(renderSkill());
  });

  it('Codex gets its folder and a note about AGENTS.md; an unknown harness must say where with --to', () => {
    const home = mkdtempSync(join(tmpdir(), 'install-home-'));
    mkdirSync(join(home, 'cx'));
    const codex = installGuide({}, { CODEX_HOME: join(home, 'cx') }, home);
    expect(existsSync(join(home, 'cx', 'skills', 'agent-network', 'SKILL.md'))).toBe(true);
    expect(codex.note).toMatch(/AGENTS\.md/);
    expect(() => installGuide({}, {}, home)).toThrow(NetworkUsageError);
    expect(() => installGuide({}, {}, home)).toThrow(/pass --to/);
    const to = installGuide({ to: join(home, 'mine') }, {}, home);
    expect(to.path).toBe(join(home, 'mine', 'agent-network', 'SKILL.md'));
  });
});
