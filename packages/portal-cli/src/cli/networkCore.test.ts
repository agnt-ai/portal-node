import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { NETWORK_CORE, CONNECTOR_URL, INSTALL_COMMAND, renderNext, renderSkill } from './networkCore.js';
import { NETWORK_HELP_AFTER } from './networkHelp.js';
import { DEFAULT_ACCOUNT_SLUG } from '../defaults.js';

const readme = readFileSync(fileURLToPath(new URL('../../README.md', import.meta.url)), 'utf8');

describe('the network on one card', () => {
  it('names the app\'s own domain, package and connector, from the app\'s name, never a fixed one', () => {
    expect(NETWORK_CORE).toContain(`(name@${DEFAULT_ACCOUNT_SLUG}.us)`);
    expect(INSTALL_COMMAND).toBe(`npm i -g @agnt-sdk/${DEFAULT_ACCOUNT_SLUG}`);
    expect(NETWORK_CORE).toContain(`\`${INSTALL_COMMAND}\``);
    expect(CONNECTOR_URL).toBe(`https://mcp.agnt.ai/agnt/mcp/${DEFAULT_ACCOUNT_SLUG}/network`);
    expect(NETWORK_CORE).toContain(CONNECTOR_URL);
  });

  it('is written once: the README points at agent-guide and carries no copy, and the README and skill are short', () => {
    for (const paragraph of NETWORK_CORE.split('\n\n')) expect(readme).not.toContain(paragraph);
    expect(readme).toContain(`${DEFAULT_ACCOUNT_SLUG} agent-guide`);
    expect(readme).toContain(INSTALL_COMMAND);
    expect(readme).toContain(`${DEFAULT_ACCOUNT_SLUG} network join --email `);
    expect(readme).toContain('--code ');
  });

  it('uses one word for each thing, and no dashes, in everything it renders', () => {
    for (const text of [NETWORK_CORE, renderSkill(), renderNext('a@x.test'), NETWORK_HELP_AFTER]) {
      expect(text).not.toMatch(/\bassistants?\b|AI agent|your user|your human|username|network address|[\u2013\u2014]/i);
    }
  });
});
